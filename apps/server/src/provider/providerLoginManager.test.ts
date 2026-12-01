import type { ProviderInstanceId } from "@moss/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  buildClaudeLoginEnvironment,
  buildCodexLoginEnvironment,
  createClaudeBrowserPromptResponder,
  createDevinBrowserMenuResponder,
  makeProviderLoginManager,
  ProviderLoginAlreadyRunningError,
  type ProviderLoginCompletion,
  type ProviderLoginProcessRunner,
} from "./providerLoginManager.ts";

function instanceId(value: string): ProviderInstanceId {
  return value as ProviderInstanceId;
}

function deferred<A>() {
  let resolve!: (value: A) => void;
  const promise = new Promise<A>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe("providerLoginManager", () => {
  it("rechecks a revoked server binding after terminal loading and before PTY spawn", async () => {
    let checks = 0;
    const manager = makeProviderLoginManager();
    const handle = manager.start({
      provider: "claudeAgent",
      instanceId: instanceId("claude_work"),
      executable: process.execPath,
      cwd: process.cwd(),
      env: { HOME: "/fixture/claude" },
      assertStateBindingCurrent: () => {
        if (++checks > 1) throw new Error("Claude 账户绑定已失效，请重新选择账户。");
      },
    });
    await expect(handle.completion).resolves.toEqual({
      status: "failed",
      message: "Claude 账户绑定已失效，请重新选择账户。",
    });
    expect(checks).toBe(2);
    expect(manager.hasRunning()).toBe(false);
  });

  it("removes Moss and Codex direct credentials while retaining account routing", () => {
    const result = buildCodexLoginEnvironment({
      authoritativeAuthHomePath: "/accounts/codex-work",
      environment: {
        PATH: "/bin",
        HOME: "/users/moss",
        CODEX_HOME: "/overlaid/codex-home",
        CODEX_SQLITE_HOME: "/shared-history",
        OPENAI_API_KEY: "direct-openai-secret",
        OPENAI_BASE_URL: "https://relay.invalid/v1",
        CODEX_ACCESS_TOKEN: "direct-codex-token",
        CUSTOM_PROVIDER_TOKEN: "custom-direct-secret",
        MOSS_ACCESS_TOKEN: "server-session-secret",
        MOSS_MODEL_GATEWAY_API_KEY: "server-gateway-secret",
        MOSS_PRODUCTION_CONFIG_VERSION: "2",
        MOSS_MEMFIRE_PHONE_URL: "https://cn-auth.example.test",
        MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY: "cn-publishable-test-key",
        MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL: "https://cn-gateway.example.test",
        MOSS_MEMFIRE_PHONE_REALTIME_RELAY_URL: "https://cn-realtime.example.test",
        MOSS_SUPABASE_GOOGLE_URL: "https://global-auth.example.test",
        MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY: "global-publishable-test-key",
        MOSS_SUPABASE_GOOGLE_AUTH_REDIRECT_URL: "moss://auth/callback",
        MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL: "https://global-gateway.example.test",
        MOSS_SUPABASE_GOOGLE_REALTIME_RELAY_URL: "https://global-realtime.example.test",
      },
    });

    expect(result).toMatchObject({
      PATH: "/bin",
      HOME: "/users/moss",
      CODEX_HOME: "/accounts/codex-work",
      CODEX_SQLITE_HOME: "/accounts/codex-work",
    });
    expect(result.OPENAI_API_KEY).toBeUndefined();
    expect(result.OPENAI_BASE_URL).toBeUndefined();
    expect(result.CODEX_ACCESS_TOKEN).toBeUndefined();
    expect(result.CUSTOM_PROVIDER_TOKEN).toBeUndefined();
    expect(result.MOSS_ACCESS_TOKEN).toBeUndefined();
    expect(result.MOSS_MODEL_GATEWAY_API_KEY).toBeUndefined();
    expect(result.MOSS_PRODUCTION_CONFIG_VERSION).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_URL).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_REALTIME_RELAY_URL).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_URL).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_AUTH_REDIRECT_URL).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_REALTIME_RELAY_URL).toBeUndefined();
  });

  it("removes Claude direct and external auth without changing the isolated home", () => {
    const result = buildClaudeLoginEnvironment({
      PATH: "/bin",
      HOME: "/accounts/claude-work",
      CLAUDE_CONFIG_DIR: "/accounts/claude-work/.claude",
      ANTHROPIC_API_KEY: "direct-anthropic-secret",
      ANTHROPIC_BASE_URL: "https://relay.invalid",
      CLAUDE_CODE_USE_BEDROCK: "1",
      AWS_ACCESS_KEY_ID: "aws-key",
      MOSS_MODEL_GATEWAY_CLAUDE_API_KEY: "server-gateway-secret",
      MOSS_MEMFIRE_PHONE_URL: "https://cn-auth.example.test",
      MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY: "cn-publishable-test-key",
      MOSS_SUPABASE_GOOGLE_URL: "https://global-auth.example.test",
      MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY: "global-publishable-test-key",
    });

    expect(result).toMatchObject({
      PATH: "/bin",
      HOME: "/accounts/claude-work",
      CLAUDE_CONFIG_DIR: "/accounts/claude-work/.claude",
    });
    expect(result.ANTHROPIC_API_KEY).toBeUndefined();
    expect(result.ANTHROPIC_BASE_URL).toBeUndefined();
    expect(result.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(result.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(result.MOSS_MODEL_GATEWAY_CLAUDE_API_KEY).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_URL).toBeUndefined();
    expect(result.MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_URL).toBeUndefined();
    expect(result.MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY).toBeUndefined();
  });

  it("runs the provider-specific command and enforces one active login per instance", async () => {
    const pending = deferred<ProviderLoginCompletion>();
    const cancel = vi.fn();
    const runCodex = vi.fn<ProviderLoginProcessRunner>(() => ({
      completion: pending.promise,
      cancel,
    }));
    const manager = makeProviderLoginManager({ runCodex });
    const target = {
      provider: "codex" as const,
      instanceId: instanceId("codex_work"),
      executable: "/opt/bin/codex",
      cwd: "/workspace",
      env: { CODEX_HOME: "/accounts/work" },
    };

    const handle = manager.start(target);
    expect(runCodex).toHaveBeenCalledWith({
      ...target,
      args: ["login", "-c", 'cli_auth_credentials_store="file"'],
    });
    expect(() => manager.start(target)).toThrow(ProviderLoginAlreadyRunningError);
    expect(() =>
      manager.start({
        ...target,
        provider: "claudeAgent",
        instanceId: instanceId("claude_personal"),
        executable: "claude",
      }),
    ).toThrow(ProviderLoginAlreadyRunningError);
    expect(manager.hasRunning()).toBe(true);

    manager.cancel(target);
    expect(cancel).toHaveBeenCalledOnce();
    pending.resolve({ status: "succeeded" });
    await expect(handle.completion).resolves.toEqual({ status: "cancelled" });
    expect(manager.isRunning(target)).toBe(false);
    expect(manager.hasRunning()).toBe(false);
  });

  it("uses a PTY runner for Claude and releases the single-flight slot on completion", async () => {
    const pending = deferred<ProviderLoginCompletion>();
    const runClaude = vi.fn<ProviderLoginProcessRunner>(() => ({
      completion: pending.promise,
      cancel: vi.fn(),
    }));
    const manager = makeProviderLoginManager({ runClaude });
    const target = {
      provider: "claudeAgent" as const,
      instanceId: instanceId("claude_work"),
      executable: "/opt/bin/claude",
      cwd: "/workspace",
      env: { HOME: "/accounts/claude-work" },
    };

    const handle = manager.start(target);
    expect(runClaude).toHaveBeenCalledWith({
      ...target,
      args: ["auth", "login", "--claudeai"],
    });
    pending.resolve({ status: "succeeded" });
    await expect(handle.completion).resolves.toEqual({ status: "succeeded" });

    expect(() => manager.start(target)).not.toThrow();
  });

  it("finishes the sign-in when the agent's credential lands, even if its CLI lingers", async () => {
    vi.useFakeTimers();
    try {
      const pending = deferred<ProviderLoginCompletion>();
      const cancel = vi.fn(() => pending.resolve({ status: "failed", message: "killed" }));
      let credential = "-";
      const manager = makeProviderLoginManager({
        runCodex: () => ({ completion: pending.promise, cancel }),
        credentialFingerprint: () => credential,
        credentialPollMs: 100,
        credentialExitGraceMs: 300,
      });
      const target = {
        provider: "codex" as const,
        instanceId: instanceId("codex"),
        executable: "codex",
        cwd: "/workspace",
        env: { CODEX_HOME: "/home/.codex" },
        credentialPaths: ["/home/.codex/auth.json"],
      };
      const handle = manager.start(target);

      await vi.advanceTimersByTimeAsync(500);
      expect(cancel).not.toHaveBeenCalled();

      // The browser finished: the CLI wrote its credential but never exits.
      credential = "512:1";
      await vi.advanceTimersByTimeAsync(500);
      expect(cancel).toHaveBeenCalledOnce();
      await expect(handle.completion).resolves.toEqual({ status: "succeeded" });
      expect(manager.hasRunning()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a cancelled sign-in cancelled when no credential landed", async () => {
    const pending = deferred<ProviderLoginCompletion>();
    const manager = makeProviderLoginManager({
      runClaude: () => ({
        completion: pending.promise,
        cancel: () => pending.resolve({ status: "failed", message: "killed" }),
      }),
      credentialFingerprint: () => "-",
    });
    const target = {
      provider: "claudeAgent" as const,
      instanceId: instanceId("claudeAgent"),
      executable: "claude",
      cwd: "/workspace",
      env: {},
      credentialPaths: ["/home/.claude/.credentials.json"],
    };
    const handle = manager.start(target);
    manager.cancel(target);
    await expect(handle.completion).resolves.toEqual({ status: "cancelled" });
  });

  it("submits the Claude browser prompt exactly once, including across PTY chunks", () => {
    const write = vi.fn();
    const respond = createClaudeBrowserPromptResponder(write);

    respond("\u001b[1mPress EN");
    respond("TER to open Claude.ai in your browser\u001b[0m");
    respond("Press ENTER to open Claude.ai in your browser");

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("\r");
  });

  it("picks Devin's 「Log in with browser」 choice exactly once", () => {
    const write = vi.fn();
    const respond = createDevinBrowserMenuResponder(write);
    respond("\u001b[?2004h\u001b[1mHow would you like to log in?\u001b[0m\r\n");
    respond(" \u001b[38;5;81m❭\u001b[0m 1 \u001b[1mLog in with browser\u001b[0m\r\n");
    respond("   2 Paste a token manually");
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("\r");
  });

  it("runs Devin's own `devin auth login` and finishes when its credentials file lands", async () => {
    const pending = deferred<ProviderLoginCompletion>();
    const runDevin = vi.fn<ProviderLoginProcessRunner>(() => ({
      completion: pending.promise,
      cancel: () => pending.resolve({ status: "cancelled" }),
    }));
    let fingerprint = "-";
    const manager = makeProviderLoginManager({
      runDevin,
      credentialFingerprint: () => fingerprint,
      credentialPollMs: 5,
      credentialExitGraceMs: 0,
    });
    const handle = manager.start({
      provider: "devin",
      instanceId: instanceId("devin"),
      executable: "devin",
      cwd: "/workspace",
      env: { APPDATA: "/appdata" },
      credentialPaths: ["/appdata/devin/credentials.toml"],
    });
    expect(runDevin.mock.calls[0]?.[0].args).toEqual(["auth", "login"]);
    fingerprint = "12:1700000000000";
    await expect(handle.completion).resolves.toEqual({ status: "succeeded" });
    expect(manager.hasRunning()).toBe(false);
  });
});
