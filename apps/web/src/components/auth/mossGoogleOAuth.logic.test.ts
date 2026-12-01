import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  beginMossGoogleOAuth,
  mossGoogleOAuthStartErrorMessage,
  parseMossGoogleOAuthPaste,
  requireSupabaseGoogleAuthorizationUrl,
} from "./mossGoogleOAuth.logic";
import { setActiveLocale } from "~/i18n/catalog";

// These cases read the Chinese copy.
beforeEach(() => setActiveLocale("zh-CN"));
afterEach(() => setActiveLocale("en"));

const flowId = "opaque-flow-value-12345678901234567";
const expiresAt = "2026-08-14T01:00:00.000Z";

function authorizeUrl(overrides: Record<string, string> = {}): string {
  const url = new URL("https://project.supabase.co/auth/v1/authorize");
  const params = {
    provider: "google",
    redirect_to: `moss://auth/callback?flow_id=${flowId}`,
    code_challenge: "challenge-value-1234567890123456789012345678901234567890123",
    code_challenge_method: "s256",
    ...overrides,
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

describe("Moss Google OAuth browser boundary", () => {
  it("accepts only a flow-bound Supabase Google authorize URL without caller state", () => {
    expect(
      requireSupabaseGoogleAuthorizationUrl({
        authorizationUrl: authorizeUrl(),
        flowId,
        expiresAt,
        now: () => Date.parse("2026-08-14T00:00:00.000Z"),
      }),
    ).toBe(authorizeUrl());

    for (const authorizationUrl of [
      "https://accounts.google.com/o/oauth2/v2/auth",
      "https://project.supabase.co.evil.example/auth/v1/authorize?provider=google",
      "http://project.supabase.co/auth/v1/authorize?provider=google",
      authorizeUrl({ provider: "github" }),
      authorizeUrl({
        redirect_to: "moss://auth/callback?flow_id=different-flow-value-123456789012345",
      }),
      authorizeUrl({ redirect_to: `moss://auth/callback/${flowId}` }),
      authorizeUrl({ state: "caller-state-is-forbidden" }),
      authorizeUrl({ code_challenge_method: "plain" }),
    ]) {
      expect(() =>
        requireSupabaseGoogleAuthorizationUrl({
          authorizationUrl,
          flowId,
          expiresAt,
          now: () => Date.parse("2026-08-14T00:00:00.000Z"),
        }),
      ).toThrow("Google sign-in could not be started safely.");
    }
  });

  it("never opens an unsafe or expired authorization result", async () => {
    const openExternal = vi.fn(async () => true);
    const unsafeStart = vi.fn(async () => ({
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      flowId,
      expiresAt,
    }));

    await expect(
      beginMossGoogleOAuth({
        start: unsafeStart,
        openExternal,
        now: () => Date.parse("2026-08-14T00:00:00.000Z"),
      }),
    ).rejects.toThrow("Google sign-in could not be started safely.");
    expect(openExternal).not.toHaveBeenCalled();

    await expect(
      beginMossGoogleOAuth({
        start: async () => ({ authorizationUrl: authorizeUrl(), flowId, expiresAt }),
        openExternal,
        now: () => Date.parse("2026-08-14T02:00:00.000Z"),
      }),
    ).rejects.toThrow("Google sign-in could not be started safely.");
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("opens one validated URL and treats a refused native open as failure", async () => {
    const valid = authorizeUrl();
    const openExternal = vi.fn(async () => true);
    const onFlowOpened = vi.fn();

    await expect(
      beginMossGoogleOAuth({
        start: async () => ({ authorizationUrl: valid, flowId, expiresAt }),
        openExternal,
        onFlowOpened,
        now: () => Date.parse("2026-08-14T00:00:00.000Z"),
      }),
    ).resolves.toBeUndefined();
    expect(openExternal).toHaveBeenCalledOnce();
    expect(openExternal).toHaveBeenCalledWith(valid);
    expect(onFlowOpened).toHaveBeenCalledWith({ flowId, expiresAt });

    await expect(
      beginMossGoogleOAuth({
        start: async () => ({ authorizationUrl: valid, flowId, expiresAt }),
        openExternal: async () => false,
        onFlowOpened,
        now: () => Date.parse("2026-08-14T00:00:00.000Z"),
      }),
    ).rejects.toThrow("Google sign-in could not be opened.");
    expect(onFlowOpened).toHaveBeenCalledOnce();
  });

  it("says in one short line that Google could not be reached", () => {
    expect(mossGoogleOAuthStartErrorMessage({ code: "network_error" })).toBe("连不上 Google。");
    expect(mossGoogleOAuthStartErrorMessage(new Error("opaque"))).toBe(
      "打不开 Google 登录，请重试。",
    );
  });

  it("binds the desktop listener to the flow before the browser opens", async () => {
    const order: string[] = [];
    const loopbackUrl = authorizeUrl({
      redirect_to: `http://127.0.0.1:49152/auth/callback?flow_id=${flowId}`,
    });
    const start = vi.fn(async (options: { readonly loopbackPort?: number }) => {
      order.push(`start:${options.loopbackPort ?? "moss"}`);
      return { authorizationUrl: loopbackUrl, flowId, expiresAt };
    });
    await beginMossGoogleOAuth({
      start,
      loopback: {
        start: async () => {
          order.push("listen");
          return { port: 49_152 };
        },
        expect: async (boundPort, boundFlowId) => {
          order.push(`expect:${boundPort}:${boundFlowId === flowId}`);
          return true;
        },
        close: async () => {
          order.push("close");
        },
      },
      openExternal: async (url) => {
        order.push(`open:${url === loopbackUrl}`);
        return true;
      },
      now: () => Date.parse("2026-08-14T00:00:00.000Z"),
    });
    expect(order).toEqual(["listen", "start:49152", "expect:49152:true", "open:true"]);

    // A lost listener falls back to today's moss:// flow.
    const fallback = vi.fn(async (options: { readonly loopbackPort?: number }) => ({
      authorizationUrl: options.loopbackPort ? loopbackUrl : authorizeUrl(),
      flowId,
      expiresAt,
    }));
    const openExternal = vi.fn(async () => true);
    const close = vi.fn(async () => undefined);
    await beginMossGoogleOAuth({
      start: fallback,
      loopback: { start: async () => ({ port: 49_152 }), expect: async () => false, close },
      openExternal,
      now: () => Date.parse("2026-08-14T00:00:00.000Z"),
    });
    expect(fallback.mock.calls.map(([options]) => options)).toEqual([{ loopbackPort: 49_152 }, {}]);
    expect(openExternal).toHaveBeenCalledWith(authorizeUrl());
    expect(close).toHaveBeenCalledOnce();

    // A loopback redirect for another port is never opened.
    await expect(
      beginMossGoogleOAuth({
        start: async () => ({ authorizationUrl: loopbackUrl, flowId, expiresAt }),
        loopback: { start: async () => ({ port: 49_153 }), expect: async () => true, close },
        openExternal,
        now: () => Date.parse("2026-08-14T00:00:00.000Z"),
      }),
    ).rejects.toThrow("Google sign-in could not be started safely.");
    // A sign-in that failed before the browser opened closes its listener.
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe("pasted Google callback", () => {
  const other = "other-flow-value-1234567890123456789";

  it("accepts a moss:// link, a loopback link or a bare code for the waiting flow", () => {
    expect(
      parseMossGoogleOAuthPaste(` moss://auth/callback?flow_id=${flowId}&code=abc-123 `, flowId),
    ).toEqual({ ok: true, search: { code: "abc-123", flowId } });
    expect(
      parseMossGoogleOAuthPaste(
        `http://127.0.0.1:49152/auth/callback?flow_id=${flowId}&code=abc-123`,
        flowId,
      ),
    ).toEqual({ ok: true, search: { code: "abc-123", flowId } });
    expect(parseMossGoogleOAuthPaste("4f1c2a9e-7d1b-4c55-9a51-2b9d7f0e6a11", flowId)).toEqual({
      ok: true,
      search: { code: "4f1c2a9e-7d1b-4c55-9a51-2b9d7f0e6a11", flowId },
    });
    expect(
      parseMossGoogleOAuthPaste(
        `moss://auth/callback?flow_id=${flowId}&error=access_denied&error_description=No#error=access_denied`,
        flowId,
      ),
    ).toEqual({ ok: true, search: { oauthError: "access_denied", flowId } });
  });

  it("refuses anything when no flow is waiting", () => {
    for (const value of [`moss://auth/callback?flow_id=${flowId}&code=abc`, "abcdefgh-1234"]) {
      expect(parseMossGoogleOAuthPaste(value, null)).toEqual({ ok: false, reason: "no_flow" });
    }
  });

  it("refuses a link from another flow", () => {
    for (const value of [
      `moss://auth/callback?flow_id=${other}&code=abc`,
      `http://127.0.0.1:49152/auth/callback?flow_id=${other}&code=abc`,
    ]) {
      expect(parseMossGoogleOAuthPaste(value, flowId)).toEqual({ ok: false, reason: "wrong_flow" });
    }
  });

  it.each([
    ["a link without a flow id", "moss://auth/callback?code=abc"],
    ["two flow ids", `moss://auth/callback?flow_id=${flowId}&flow_id=${flowId}&code=abc`],
    ["two codes", `moss://auth/callback?flow_id=${flowId}&code=a&code=b`],
    ["no code", `moss://auth/callback?flow_id=${flowId}`],
    ["an extra parameter", `moss://auth/callback?flow_id=${flowId}&code=abc&next=x`],
    ["another moss path", `moss://auth/other?flow_id=${flowId}&code=abc`],
    ["another moss host", `moss://evil/callback?flow_id=${flowId}&code=abc`],
    ["localhost", `http://localhost:49152/auth/callback?flow_id=${flowId}&code=abc`],
    ["another address", `http://127.0.0.2:49152/auth/callback?flow_id=${flowId}&code=abc`],
    ["a privileged port", `http://127.0.0.1:80/auth/callback?flow_id=${flowId}&code=abc`],
    ["another loopback path", `http://127.0.0.1:49152/callback?flow_id=${flowId}&code=abc`],
    ["https", `https://127.0.0.1:49152/auth/callback?flow_id=${flowId}&code=abc`],
    ["user info", `http://u@127.0.0.1:49152/auth/callback?flow_id=${flowId}&code=abc`],
    ["a web page", `https://example.com/auth/callback?flow_id=${flowId}&code=abc`],
    ["a code with spaces", "abc def ghi"],
    ["a short code", "abc"],
    ["empty", "   "],
  ])("refuses %s", (_label, value) => {
    expect(parseMossGoogleOAuthPaste(value, flowId)).toEqual({ ok: false, reason: "invalid" });
  });
});
