import * as Http from "node:http";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createMossGoogleLoopbackManager,
  MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS,
  mossGoogleLoopbackPage,
  resolveMossGoogleLoopbackRequest,
  startMossGoogleLoopbackListener,
  type MossGoogleLoopbackListener,
} from "./mossGoogleLoopback";
import { isMossGoogleOAuthExternalUrl } from "./mossGoogleOAuthExternalUrl";

const flowId = "flow_abcdefghijklmnopqrstuvwxyz-0123456789";
const otherFlowId = "flow_zyxwvutsrqponmlkjihgfedcba-9876543210";
const port = 49_152;
const host = `127.0.0.1:${port}`;

function check(
  target: string,
  overrides: Partial<Parameters<typeof resolveMossGoogleLoopbackRequest>[0]> = {},
) {
  return resolveMossGoogleLoopbackRequest({
    method: "GET",
    target,
    host,
    port,
    expectedFlowId: flowId,
    ...overrides,
  });
}

describe("loopback callback check", () => {
  it("accepts the waiting flow's code and routes like the deep link", () => {
    expect(check(`/auth/callback?flow_id=${flowId}&code=google-code-123`)).toEqual({
      kind: "accepted",
      route: `/auth/callback?code=google-code-123&flowId=${flowId}`,
      oauthError: false,
    });
    expect(
      check(
        `/auth/callback?flow_id=${flowId}&error=access_denied&error_description=Denied+by+user`,
      ),
    ).toEqual({
      kind: "accepted",
      route: `/auth/callback?oauthError=access_denied&flowId=${flowId}`,
      oauthError: true,
    });
  });

  it.each([
    ["another flow", `/auth/callback?flow_id=${otherFlowId}&code=c`],
    ["a longer flow id", `/auth/callback?flow_id=${flowId}x&code=c`],
    ["no flow id", "/auth/callback?code=c"],
    ["two flow ids", `/auth/callback?flow_id=${flowId}&flow_id=${flowId}&code=c`],
    ["two codes", `/auth/callback?flow_id=${flowId}&code=a&code=b`],
    ["no code", `/auth/callback?flow_id=${flowId}`],
    ["an empty code", `/auth/callback?flow_id=${flowId}&code=`],
    ["an extra parameter", `/auth/callback?flow_id=${flowId}&code=c&next=x`],
    ["error parameters beside a code", `/auth/callback?flow_id=${flowId}&code=c&error_code=x`],
  ])("rejects %s with 400", (_label, target) => {
    expect(check(target)).toEqual({ kind: "invalid", counted: true });
  });

  it("rejects a wrong host header and any request before a flow is bound", () => {
    const target = `/auth/callback?flow_id=${flowId}&code=c`;
    for (const wrongHost of [
      "localhost:49152",
      "127.0.0.1",
      "127.0.0.1:49153",
      "attacker.example:49152",
      undefined,
    ]) {
      expect(check(target, { host: wrongHost })).toEqual({ kind: "invalid", counted: false });
    }
    expect(check(target, { expectedFlowId: null })).toEqual({ kind: "invalid", counted: false });
  });

  it.each([
    ["another path", "GET", `/auth/other?flow_id=${flowId}&code=c`],
    ["a trailing slash", "GET", `/auth/callback/?flow_id=${flowId}&code=c`],
    ["the root", "GET", "/"],
    ["an absolute target", "GET", `http://127.0.0.1:${port}/auth/callback?flow_id=${flowId}`],
    ["POST", "POST", `/auth/callback?flow_id=${flowId}&code=c`],
    ["HEAD", "HEAD", `/auth/callback?flow_id=${flowId}&code=c`],
  ])("answers %s with 404", (_label, method, target) => {
    expect(check(target, { method })).toEqual({ kind: "not_found" });
  });

  it("serves a fixed page", () => {
    expect(mossGoogleLoopbackPage(false)).toContain("已登录 Moss，可以回到 Moss 了。");
    expect(mossGoogleLoopbackPage(true)).toContain("登录没有完成，请回到 Moss 再试一次。");
    expect(mossGoogleLoopbackPage(false)).not.toMatch(/<script|src=|href=/u);
  });
});

function get(
  listenerPort: number,
  path: string,
  options: { method?: string; host?: string } = {},
): Promise<{ status: number; body: string; headers: Http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const request = Http.request(
      {
        host: "127.0.0.1",
        port: listenerPort,
        path,
        method: options.method ?? "GET",
        headers: { host: options.host ?? `127.0.0.1:${listenerPort}` },
        agent: false,
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

const expiresAt = () => new Date(Date.now() + 60_000).toISOString();

describe("loopback listener", () => {
  let listener: MossGoogleLoopbackListener | null = null;
  afterEach(() => {
    listener?.close();
    listener = null;
  });

  it("listens on 127.0.0.1, survives bad requests and closes on the first valid callback", async () => {
    const onCallback = vi.fn();
    listener = await startMossGoogleLoopbackListener({ onCallback });
    expect(listener).not.toBeNull();
    const listenerPort = listener!.port;
    expect(listenerPort).toBeGreaterThanOrEqual(1024);
    expect(listener!.expect(flowId, expiresAt())).toBe(true);
    // A listener is bound to one flow only.
    expect(listener!.expect(otherFlowId, expiresAt())).toBe(false);

    const leaked = "secret-looking-value";
    const wrongFlow = await get(
      listenerPort,
      `/auth/callback?flow_id=${otherFlowId}&code=${leaked}`,
    );
    expect(wrongFlow.status).toBe(400);
    expect(wrongFlow.body).not.toContain(leaked);
    const wrongPath = await get(listenerPort, `/x?code=${leaked}`);
    expect(wrongPath.status).toBe(404);
    expect(wrongPath.body).not.toContain(leaked);
    expect(
      (await get(listenerPort, `/auth/callback?flow_id=${flowId}&code=c`, { method: "POST" }))
        .status,
    ).toBe(404);
    expect(
      (await get(listenerPort, `/auth/callback?flow_id=${flowId}&code=c`, { host: "evil.example" }))
        .status,
    ).toBe(400);
    expect(onCallback).not.toHaveBeenCalled();

    const valid = await get(listenerPort, `/auth/callback?flow_id=${flowId}&code=${leaked}`);
    expect(valid.status).toBe(200);
    expect(valid.body).toContain("已登录 Moss，可以回到 Moss 了。");
    expect(valid.body).not.toContain(leaked);
    expect(valid.headers["content-security-policy"]).toBe(
      "default-src 'none'; style-src 'unsafe-inline'",
    );
    expect(valid.headers["cache-control"]).toBe("no-store");
    expect(valid.headers["referrer-policy"]).toBe("no-referrer");
    expect(onCallback).toHaveBeenCalledExactlyOnceWith(
      `/auth/callback?code=${leaked}&flowId=${flowId}`,
    );

    await expect(
      get(listenerPort, `/auth/callback?flow_id=${flowId}&code=again`),
    ).rejects.toThrow();
    expect(onCallback).toHaveBeenCalledOnce();
  });

  it("closes after too many invalid requests, counting only ones aimed at the bound flow", async () => {
    listener = await startMossGoogleLoopbackListener({ onCallback: vi.fn() });
    const listenerPort = listener!.port;
    // Before binding, and with a wrong Host, nothing counts: a port scanner can't end it.
    for (let index = 0; index < MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS + 5; index += 1) {
      expect((await get(listenerPort, "/auth/callback?code=x")).status).toBe(400);
    }
    listener!.expect(flowId, expiresAt());
    for (let index = 0; index < MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS + 5; index += 1) {
      const scan = await get(listenerPort, "/auth/callback?code=x", { host: "scanner.example" });
      expect(scan.status).toBe(400);
    }
    for (let index = 0; index < MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS; index += 1) {
      expect((await get(listenerPort, "/auth/callback?code=x")).status).toBe(400);
    }
    await expect(get(listenerPort, `/auth/callback?flow_id=${flowId}&code=c`)).rejects.toThrow();
  });

  it("closes at the flow's expiry and refuses an expired or malformed flow", async () => {
    listener = await startMossGoogleLoopbackListener({ onCallback: vi.fn() });
    expect(listener!.expect("short", expiresAt())).toBe(false);
    expect(listener!.expect(flowId, "not a date")).toBe(false);
    expect(listener!.expect(flowId, new Date(Date.now() + 50).toISOString())).toBe(true);
    const listenerPort = listener!.port;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await expect(get(listenerPort, `/auth/callback?flow_id=${flowId}&code=c`)).rejects.toThrow();

    const expired = await startMossGoogleLoopbackListener({ onCallback: vi.fn() });
    expect(expired!.expect(flowId, new Date(Date.now() - 1_000).toISOString())).toBe(false);
    expired!.close();
  });
});

describe("loopback manager", () => {
  it("refuses to listen while the loopback switch is off", async () => {
    const startListener = vi.fn(startMossGoogleLoopbackListener);
    const manager = createMossGoogleLoopbackManager({
      enabled: () => false,
      onCallback: vi.fn(),
      startListener,
    });
    await expect(manager.start()).resolves.toBeNull();
    expect(startListener).not.toHaveBeenCalled();
  });

  it("keeps one listener: concurrent starts close the earlier one, binding needs its port", async () => {
    const opened: MossGoogleLoopbackListener[] = [];
    const manager = createMossGoogleLoopbackManager({
      enabled: () => true,
      onCallback: vi.fn(),
      startListener: async (options) => {
        const created = await startMossGoogleLoopbackListener(options);
        if (created) opened.push(created);
        return created;
      },
    });
    try {
      const [first, second] = await Promise.all([manager.start(), manager.start()]);
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      expect(opened).toHaveLength(2);
      expect(manager.activePort()).toBe(second!.port);
      // The first listener is gone; only the second can be bound, and only by its own port.
      await expect(get(first!.port, `/auth/callback?flow_id=${flowId}&code=c`)).rejects.toThrow();
      expect(manager.expect(first!.port, flowId, expiresAt())).toBe(false);
      expect(manager.expect(String(second!.port), flowId, expiresAt())).toBe(false);
      expect(manager.expect(second!.port, flowId, expiresAt())).toBe(true);
      manager.close();
      expect(manager.activePort()).toBeNull();
      expect(manager.expect(second!.port, otherFlowId, expiresAt())).toBe(false);
    } finally {
      manager.close();
      for (const each of opened) each.close();
    }
  });

  it("closes a listener that finishes opening after the sign-in was closed", async () => {
    const gate: { release?: () => void } = {};
    const opening = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const created: MossGoogleLoopbackListener[] = [];
    const manager = createMossGoogleLoopbackManager({
      enabled: () => true,
      onCallback: vi.fn(),
      startListener: async (options) => {
        await opening;
        const listener = await startMossGoogleLoopbackListener(options);
        if (listener) created.push(listener);
        return listener;
      },
    });
    const starting = manager.start();
    await Promise.resolve();
    manager.close();
    gate.release?.();
    await expect(starting).resolves.toBeNull();
    expect(created).toHaveLength(1);
    expect(manager.activePort()).toBeNull();
    await expect(
      get(created[0]!.port, `/auth/callback?flow_id=${flowId}&code=c`),
    ).rejects.toThrow();
  });
});

describe("Google authorize URL check before the browser opens", () => {
  const authUrl = "https://moss-global.supabase.co";
  const authorize = (redirectTo: string) => {
    const url = new URL(`${authUrl}/auth/v1/authorize`);
    url.searchParams.set("provider", "google");
    url.searchParams.set("redirect_to", redirectTo);
    url.searchParams.set("code_challenge", "abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOP");
    url.searchParams.set("code_challenge_method", "s256");
    return url.toString();
  };

  it("accepts the loopback return only for the port being listened on", () => {
    const loopback = authorize(`http://127.0.0.1:${port}/auth/callback?flow_id=${flowId}`);
    expect(isMossGoogleOAuthExternalUrl(loopback, authUrl, port)).toBe(true);
    expect(isMossGoogleOAuthExternalUrl(loopback, authUrl, port + 1)).toBe(false);
    expect(isMossGoogleOAuthExternalUrl(loopback, authUrl)).toBe(false);
    expect(
      isMossGoogleOAuthExternalUrl(
        authorize(`http://localhost:${port}/auth/callback?flow_id=${flowId}`),
        authUrl,
        port,
      ),
    ).toBe(false);
    expect(
      isMossGoogleOAuthExternalUrl(
        authorize(`http://127.0.0.1:${port}/auth/other?flow_id=${flowId}`),
        authUrl,
        port,
      ),
    ).toBe(false);
    expect(
      isMossGoogleOAuthExternalUrl(
        authorize(`moss://auth/callback?flow_id=${flowId}`),
        authUrl,
        port,
      ),
    ).toBe(true);
  });
});
