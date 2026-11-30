import { describe, expect, it, vi } from "vitest";
import { Effect, Layer, ServiceMap } from "effect";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ServerSecretStoreLive } from "./auth/Layers/ServerSecretStore.ts";
import { ServerConfig } from "./config.ts";
import {
  makeCodexStateBindingAccess,
  type CodexStateBindingAccount,
} from "./provider/codexStateBinding.ts";
import { ServerSettingsService } from "./serverSettings";
import {
  createCodexAliasFixture,
  expectCodexOverlayPrivateFile as expectOverlayPrivateFile,
} from "./test/codexOverlayFixtures";
import * as processRuntime from "@moss/shared/processRuntime";
import * as codexEnvironmentModule from "./codexProcessEnv";
import { MOSS_BUNDLED_CODEX_VERSION } from "@moss/shared/codexRuntime";
import { resolveCodexExecutable } from "@moss/shared/codexExecutable";
import { resetLocalAgentPathLookupCache } from "@moss/shared/localAgentExecutable";
import * as supervisedTeardown from "./provider/supervisedProcessTeardown";
import * as processTreeController from "./platform/processTreeController";
import * as windowsProcessSnapshot from "./platform/windowsProcessSnapshot";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import {
  ApprovalRequestId,
  BROWSER_TOOL_NAMES,
  DEFAULT_MODEL_BY_PROVIDER,
  ThreadId,
  TurnId,
  type RuntimeMode,
} from "@moss/contracts";

import {
  buildCodexProcessEnv,
  MOSS_COMPETING_BROWSER_PLUGIN_SECTION_HEADERS,
  prepareCodexAuthTracking,
  readCodexPreparedAuthTrackingFingerprint,
  readCodexSharedContinuationGeneration,
} from "./codexProcessEnv";
import { resolveActiveCodexHomeWritePath } from "./codexHomePaths.ts";
import {
  canonicalizeCodexHomeIdentityPath,
  issueCodexCredentialFence,
} from "./codexHomeIdentity.ts";
import {
  buildCodexCollaborationMode,
  buildCodexThreadOpenRequest,
  resolveCodexThreadOpenMinimumVersion,
  shouldWarnCodexFreshStartWithoutResume,
  CODEX_DEFAULT_MODE_DEVELOPER_INSTRUCTIONS,
  CODEX_MANUAL_COMPACTION_MARKER,
  CODEX_PLAN_MODE_DEVELOPER_INSTRUCTIONS,
  __codexCliVersionGateTesting,
  CODEX_PLUGIN_LIST_FAILURE_BACKOFF_MS,
  CodexAppServerManager,
  classifyCodexStderrLine,
  classifyCodexStderrLines,
  discoveryStderrLogLine,
  extractCodexActiveTurnIdFromSteerError,
  formatCodexPendingStartup,
  formatCodexThreadResumeError,
  isCodexNoActiveTurnSteerError,
  isRecoverableThreadResumeError,
  isUnsupportedCodexMethodError,
  normalizeCodexModelSlug,
  readCodexAccountSnapshot,
  resolveCodexModelForAccount,
} from "./codexAppServerManager";
import { formatMissingCodexWorkingDirectoryError } from "./codexWorkingDirectory";
import { CodexPreviousRuntimeNotStoppedError } from "./codexErrorClassification.ts";
import {
  CodexAppServerTransportError,
  CodexJsonlFramer,
  CodexJsonlWriter,
} from "./codexAppServerTransport";
import {
  MOSS_GATEWAY_HARNESS_POLICY,
  MOSS_HARNESS_POLICY_MARKER,
} from "./agentGateway/harnessPolicy.ts";
import { makeAgentGatewaySessionRegistry } from "./agentGateway/Layers/AgentGatewaySessionRegistry.ts";
import { MOSS_MCP_SERVER_NAME } from "./agentGateway/mcpInjection.ts";
import {
  AGENT_GATEWAY_NO_CAPABILITIES,
  AGENT_GATEWAY_TURN_AUTHORITY_RETIRED,
  acquireAgentGatewaySessionLease,
} from "./agentGateway/sessionLease.ts";
import {
  MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION,
  MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION,
  CODEX_CLI_UNPARSEABLE_VERSION_MESSAGE,
} from "./provider/codexCliVersion.ts";

const asThreadId = (value: string): ThreadId => ThreadId.makeUnsafe(value);

type SyntheticCodexRequest = {
  readonly id?: string | number;
  readonly method: string;
  readonly params?: Record<string, unknown>;
};

function createSyntheticCodexAppServer(options?: {
  readonly modelProviderAt?: (cwd: unknown) => string;
  readonly resumeError?: () => string | undefined;
  readonly mcpServers?: Record<string, unknown>;
  readonly projectMcpServers?: Record<string, unknown>;
  readonly forceFullHistoryResponse?: boolean;
  readonly pluginListFrameBytes?: number;
  /** A Codex that prints these stderr lines and exits with this code while listing plugins. */
  /** Stderr chunks are written one task apart, as a pipe may deliver them. */
  readonly pluginListExit?: {
    readonly code: number;
    readonly stderr: string | ReadonlyArray<string>;
  };
  /** Methods this app-server receives but never answers, like a Codex stuck on a busy disk. */
  readonly unanswered?: ReadonlySet<string>;
  /** The `userAgent` app-server reports from `initialize` (carries its version). */
  readonly userAgent?: string;
  readonly gatewayRenewal?:
    | "supported"
    | "unsupported"
    | "stays-loaded"
    | "wrong-thread"
    | "loaded-child"
    | "own-fork-loaded";
}) {
  const historySentinel = "SYNTHETIC_PRIVATE_HISTORY_SENTINEL";
  const persistedTranscript = Object.freeze([
    Object.freeze({ role: "user", text: historySentinel }),
    Object.freeze({ role: "assistant", text: "synthetic reply" }),
  ]);
  const historyFingerprint = () =>
    createHash("sha256").update(JSON.stringify(persistedTranscript)).digest("hex");
  const requests: SyntheticCodexRequest[] = [];
  const historicalResponses: Array<{ readonly thread: { readonly id: string } }> = [];
  type SyntheticChild = Omit<ChildProcessWithoutNullStreams, "exitCode" | "stdout" | "stderr"> & {
    exitCode: number | null;
    stdout: PassThrough;
    stderr: PassThrough;
  };
  const children: SyntheticChild[] = [];
  let oversizedResponseCount = 0;
  let nextPid = 50_000;
  let nextTurn = 1;

  const buildFullHistoryFrame = (id: string | number, providerThreadId: string): Buffer => {
    const targetFrameBytes = 16_842_743;
    const prefix = Buffer.from(
      `{"id":${JSON.stringify(id)},"result":{"thread":{"id":${JSON.stringify(providerThreadId)},"turns":[{"payload":"${historySentinel}`,
      "utf8",
    );
    const suffix = Buffer.from('"}]}}}', "utf8");
    const fillerBytes = targetFrameBytes - prefix.length - suffix.length;
    if (fillerBytes < 0) throw new Error("Synthetic Codex frame prefix exceeds target size");
    return Buffer.concat(
      [prefix, Buffer.alloc(fillerBytes, 0x78), suffix, Buffer.from("\n")],
      targetFrameBytes + 1,
    );
  };

  const spawnAppServer = (): ChildProcessWithoutNullStreams => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdin,
      stdout,
      stderr,
      pid: nextPid++,
      exitCode: null,
      signalCode: null,
      killed: false,
    }) as unknown as SyntheticChild;
    children.push(child);

    let bufferedInput = "";
    let nativeThreadLoaded = true;
    stdin.on("data", (chunk: Buffer) => {
      bufferedInput += chunk.toString("utf8");
      for (;;) {
        const newline = bufferedInput.indexOf("\n");
        if (newline < 0) break;
        const line = bufferedInput.slice(0, newline);
        bufferedInput = bufferedInput.slice(newline + 1);
        if (!line) continue;
        const request = JSON.parse(line) as SyntheticCodexRequest;
        requests.push(request);
        if (request.id === undefined) continue;
        if (options?.unanswered?.has(request.method)) continue;

        const respond = (result: unknown) => {
          queueMicrotask(() => stdout.write(`${JSON.stringify({ id: request.id, result })}\n`));
        };
        if (request.method === "initialize") {
          respond(options?.userAgent ? { userAgent: options.userAgent } : {});
        } else if (request.method === "account/read") {
          respond({ account: { type: "apiKey" } });
        } else if (request.method === "thread/unsubscribe") {
          if (options?.gatewayRenewal === "unsupported") {
            queueMicrotask(() =>
              stdout.write(
                `${JSON.stringify({
                  id: request.id,
                  error: { code: -32601, message: "Method not found" },
                })}\n`,
              ),
            );
          } else {
            nativeThreadLoaded = false;
            respond({ status: "unsubscribed" });
          }
        } else if (request.method === "thread/loaded/list") {
          respond({
            data:
              options?.gatewayRenewal === "loaded-child"
                ? ["fresh-provider-thread", "native-child"]
                : options?.gatewayRenewal === "own-fork-loaded"
                  ? nativeThreadLoaded
                    ? ["fresh-provider-thread", "moss-prediction-fork"]
                    : ["moss-prediction-fork"]
                  : nativeThreadLoaded || options?.gatewayRenewal === "stays-loaded"
                    ? ["fresh-provider-thread"]
                    : [],
            nextCursor: null,
          });
        } else if (request.method === "thread/turns/list") {
          const offset = Number(request.params?.cursor ?? 0);
          const turn = 11 - offset;
          if (request.params?.itemsView === "full") {
            queueMicrotask(() =>
              stdout.write(buildFullHistoryFrame(request.id!, "provider-thread")),
            );
          } else {
            respond({
              data:
                turn < 0
                  ? []
                  : [
                      {
                        id: `turn-${turn}`,
                        status: "completed",
                        itemsView: request.params?.itemsView,
                        items:
                          request.params?.itemsView === "notLoaded"
                            ? []
                            : [
                                {
                                  id: `reply-${turn}`,
                                  type: "agentMessage",
                                  text: `Reply ${turn}`,
                                },
                              ],
                      },
                    ],
              nextCursor: turn > 0 ? String(offset + 1) : null,
            });
          }
        } else if (request.method === "thread/read") {
          queueMicrotask(() => stdout.write(buildFullHistoryFrame(request.id!, "provider-thread")));
        } else if (request.method === "thread/resume" || request.method === "thread/fork") {
          const error = request.method === "thread/resume" ? options?.resumeError?.() : undefined;
          if (error) {
            queueMicrotask(() =>
              stdout.write(
                JSON.stringify({ id: request.id, error: { code: -32600, message: error } }) + "\n",
              ),
            );
            continue;
          }
          const providerThreadId = String(request.params?.threadId ?? "provider-thread");
          if (options?.forceFullHistoryResponse === true || request.params?.excludeTurns !== true) {
            oversizedResponseCount += 1;
            queueMicrotask(() =>
              stdout.write(buildFullHistoryFrame(request.id!, providerThreadId)),
            );
          } else {
            const result = {
              thread: {
                id:
                  request.method === "thread/fork"
                    ? `${providerThreadId}-forked`
                    : options?.gatewayRenewal === "wrong-thread"
                      ? "unexpected-thread"
                      : providerThreadId,
              },
            };
            historicalResponses.push(result);
            respond(result);
          }
        } else if (request.method === "config/read") {
          respond({
            config: {
              ...(options?.modelProviderAt
                ? { model_provider: options.modelProviderAt(request.params?.cwd) }
                : {}),
              mcp_servers: {
                ...options?.mcpServers,
                ...(typeof request.params?.cwd === "string" ? options?.projectMcpServers : {}),
              },
            },
          });
        } else if (request.method === "thread/start") {
          respond({ thread: { id: "fresh-provider-thread" } });
        } else if (request.method === "turn/start") {
          respond({ turn: { id: `synthetic-turn-${nextTurn++}` } });
        } else if (request.method === "plugin/list" && options?.pluginListExit) {
          const { code, stderr: lines } = options.pluginListExit;
          const chunks = typeof lines === "string" ? [lines] : [...lines];
          const writeNext = () => {
            const chunk = chunks.shift();
            if (chunk === undefined) {
              Object.assign(child, { exitCode: code });
              child.emit("exit", code, null);
              return;
            }
            stderr.write(chunk);
            setTimeout(writeNext, 0);
          };
          queueMicrotask(writeNext);
        } else if (request.method === "plugin/list" && options?.pluginListFrameBytes) {
          const prefix = Buffer.from(
            `{"id":${JSON.stringify(request.id)},"result":{"marketplaces":[{"name":"Synthetic catalog","path":"/synthetic/catalog","plugins":[]}],"padding":"`,
          );
          const suffix = Buffer.from('"}}\n');
          const frame = Buffer.concat([
            prefix,
            Buffer.alloc(options.pluginListFrameBytes + 1 - prefix.length - suffix.length, 0x78),
            suffix,
          ]);
          queueMicrotask(() => {
            for (let offset = 0; offset < frame.length; offset += 64 * 1024) {
              stdout.write(frame.subarray(offset, offset + 64 * 1024));
            }
          });
        } else {
          respond({});
        }
      }
    });

    return child;
  };

  return {
    buildFullHistoryFrame,
    children,
    historyFingerprint,
    historySentinel,
    historicalResponses,
    transcriptSnapshot: () => structuredClone(persistedTranscript),
    requests,
    spawnAppServer,
    get oversizedResponseCount() {
      return oversizedResponseCount;
    },
  };
}

// Synthetic managers stub process-env construction, so a pinned generation is
// accepted without the overlay files a real launch would verify.
const SYNTHETIC_CONTINUATION_GENERATION = "00000000-0000-4000-8000-000000000001";

it("reads recent and older Codex summaries through bounded JSONL frames without full-history reads", async () => {
  const fake = createSyntheticCodexAppServer();
  const { manager } = createSyntheticCodexManager(fake);
  const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-history-pages-"));
  const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
  vi.spyOn(
    manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
    "buildSessionProcessEnv",
  ).mockResolvedValue({
    env: {},
    authTracking,
    authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
  });
  const original = fake.historyFingerprint();
  try {
    const recent = await manager.readExternalThreadPage({
      externalThreadId: "provider-thread",
      cwd,
      codexOptions: { homePath: cwd },
    });
    expect(recent.turns.map((turn) => turn.id)).toEqual(
      Array.from({ length: 10 }, (_, index) => `turn-${index + 2}`),
    );
    expect(recent.nextCursor).toBe("10");
    const older = await manager.readExternalThreadPage({
      externalThreadId: "provider-thread",
      cwd,
      codexOptions: { homePath: cwd },
      cursor: recent.nextCursor!,
    });
    expect(older.turns.map((turn) => turn.id)).toEqual(["turn-0", "turn-1"]);
    expect(older.nextCursor).toBeNull();
    expect(fake.historyFingerprint()).toBe(original);
    expect(
      fake.requests.some(
        (request) => request.method === "thread/read" || request.method === "turn/start",
      ),
    ).toBe(false);
  } finally {
    await manager.stopAll();
    rmSync(cwd, { recursive: true, force: true });
  }
});

function createSyntheticCodexManager(
  fake: ReturnType<typeof createSyntheticCodexAppServer>,
  services?: ConstructorParameters<typeof CodexAppServerManager>[0],
  gateway?: NonNullable<ConstructorParameters<typeof CodexAppServerManager>[1]>["agentGatewayMcp"],
  managerOptions?: Pick<
    NonNullable<ConstructorParameters<typeof CodexAppServerManager>[1]>,
    "mossSkillsDir" | "startupOptionalRequestTimeoutMs"
  >,
) {
  const teardownProcessTree = vi.fn<typeof supervisedTeardown.teardownProviderProcessTree>(
    async () => ({ escalated: false, signalErrors: [] }),
  );
  const manager = new CodexAppServerManager(services, {
    spawnAppServer: fake.spawnAppServer,
    teardownProcessTree,
    ...(gateway ? { agentGatewayMcp: gateway } : {}),
    ...managerOptions,
  });
  const internals = manager as unknown as {
    assertSupportedCodexCliVersion: () => Promise<void>;
    processEnvInputForOptions: (options?: {
      homePath?: string;
    }) => Parameters<typeof prepareCodexAuthTracking>[0];
    buildSessionProcessEnv: () => Promise<{
      env: NodeJS.ProcessEnv;
      authTracking: ReturnType<typeof prepareCodexAuthTracking>;
      authFingerprint: string;
    }>;
  };
  const syntheticAuthInput = {
    homePath: path.join(os.tmpdir(), `moss-absent-synthetic-auth-${randomUUID()}`),
    env: {},
  };
  const processEnvInput = internals.processEnvInputForOptions.bind(manager);
  vi.spyOn(internals, "processEnvInputForOptions").mockImplementation((options) =>
    options?.homePath ? processEnvInput(options) : syntheticAuthInput,
  );
  const authTracking = prepareCodexAuthTracking(syntheticAuthInput);
  vi.spyOn(internals, "assertSupportedCodexCliVersion").mockResolvedValue(undefined);
  vi.spyOn(internals, "buildSessionProcessEnv").mockResolvedValue({
    env: {},
    authTracking,
    authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
  });
  return { manager, teardownProcessTree, syntheticAuthInput };
}

describe("packaged Codex executable launch", () => {
  for (const operation of ["start", "fork", "plugins"] as const) {
    it.each([
      {
        name: "bundled default",
        configured: undefined,
        bundled: "/moss/runtime/codex",
        error: undefined,
        expected: "/moss/runtime/codex",
      },
      {
        name: "bundled literal default",
        configured: "codex",
        bundled: "/moss/runtime/codex",
        error: undefined,
        expected: "/moss/runtime/codex",
      },
      {
        name: "custom override",
        configured: " /custom/codex ",
        bundled: "/moss/runtime/codex",
        error: "broken receipt",
        expected: "/custom/codex",
      },
      {
        name: "development PATH",
        configured: undefined,
        bundled: undefined,
        error: undefined,
        expected: "codex",
      },
      {
        name: "own Codex on PATH before the bundle",
        configured: undefined,
        bundled: "/moss/runtime/codex",
        error: undefined,
        expected: "codex",
        ownCodexOnPath: true,
      },
      {
        name: "own Codex on PATH with a broken bundle",
        configured: undefined,
        bundled: undefined,
        error: "broken receipt",
        expected: "codex",
        ownCodexOnPath: true,
      },
      {
        name: "invalid packaged runtime",
        configured: undefined,
        bundled: undefined,
        error: "broken receipt",
        expected: undefined,
      },
    ])(
      `resolves ${operation} before version probe and spawn: $name`,
      async ({ configured, bundled, error, expected, ownCodexOnPath }) => {
        vi.stubEnv("MOSS_BUNDLED_CODEX_PATH", bundled);
        vi.stubEnv("MOSS_BUNDLED_CODEX_ERROR", error);
        // PATH holds an own `codex` only when the case says so.
        const pathDir = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-path-"));
        if (ownCodexOnPath) {
          writeFileSync(
            path.join(pathDir, process.platform === "win32" ? "codex.cmd" : "codex"),
            "",
            { mode: 0o755 },
          );
        }
        vi.stubEnv("PATH", pathDir);
        vi.stubEnv("PATHEXT", ".COM;.EXE;.BAT;.CMD");
        resetLocalAgentPathLookupCache();
        const expectedBinary = ownCodexOnPath
          ? path.join(pathDir, process.platform === "win32" ? "codex.CMD" : "codex")
          : expected;
        const fake = createSyntheticCodexAppServer();
        const spawn = vi.spyOn(fake, "spawnAppServer");
        const { manager } = createSyntheticCodexManager(fake);
        const probe = vi.mocked(
          (
            manager as unknown as {
              assertSupportedCodexCliVersion: (input: {
                binaryPath: string;
                expectedVersion?: string;
              }) => Promise<void>;
            }
          ).assertSupportedCodexCliVersion,
        );
        const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-resolution-"));
        const codexOptions = {
          homePath: cwd,
          ...(configured !== undefined ? { binaryPath: configured } : {}),
          // User/provider environment cannot select the packaged executable.
          environment: { MOSS_BUNDLED_CODEX_PATH: "/untrusted/codex" },
        };
        const internals = manager as unknown as {
          processEnvInputForOptions: (
            options: typeof codexOptions,
          ) => Parameters<typeof prepareCodexAuthTracking>[0];
          buildSessionProcessEnv: () => Promise<unknown>;
        };
        const authTracking = prepareCodexAuthTracking(
          internals.processEnvInputForOptions(codexOptions),
        );
        vi.mocked(internals.buildSessionProcessEnv).mockResolvedValue({
          env: {},
          authTracking,
          authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
        });
        try {
          const request =
            operation === "start"
              ? manager.startSession({
                  threadId: asThreadId("runtime-start"),
                  provider: "codex",
                  cwd,
                  runtimeMode: "full-access",
                  providerOptions: { codex: codexOptions },
                  agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
                })
              : operation === "fork"
                ? manager.forkThread({
                    sourceThreadId: asThreadId("source"),
                    threadId: asThreadId("runtime-fork"),
                    sourceResumeCursor: { threadId: "provider-thread" },
                    cwd,
                    runtimeMode: "full-access",
                    expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
                    providerOptions: { codex: codexOptions },
                  })
                : manager.listPlugins({ cwd, codexOptions });
          if (expected === undefined) {
            await expect(request).rejects.toThrow("broken receipt");
            expect(probe).not.toHaveBeenCalled();
            expect(spawn).not.toHaveBeenCalled();
          } else {
            await request;
            expect(probe).toHaveBeenCalledWith(
              expect.objectContaining({ binaryPath: expectedBinary }),
            );
            expect(spawn).toHaveBeenCalledWith(
              expect.objectContaining({ binaryPath: expectedBinary }),
            );
            if (operation === "plugins")
              expect(fake.requests.some(({ method }) => method === "plugin/list")).toBe(true);
            expect(probe.mock.calls[0]?.[0].expectedVersion).toBe(
              expected === bundled ? MOSS_BUNDLED_CODEX_VERSION : undefined,
            );
          }
        } finally {
          await manager.stopAll();
          vi.restoreAllMocks();
          vi.unstubAllEnvs();
          resetLocalAgentPathLookupCache();
          rmSync(cwd, { recursive: true, force: true });
          rmSync(pathDir, { recursive: true, force: true });
        }
      },
    );
  }
});

describe("packaged Codex version verdict", () => {
  for (const reported of [MOSS_BUNDLED_CODEX_VERSION, "9.9.9", "unparseable"] as const) {
    it(`checks the exact bundled version without reusing a custom verdict: ${reported}`, async () => {
      const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
      reset();
      vi.spyOn(codexEnvironmentModule, "buildCodexProcessEnv").mockResolvedValue({});
      const spawn = vi.spyOn(processRuntime, "spawnProcess").mockImplementation(() => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new PassThrough(),
          stderr: new PassThrough(),
          kill: vi.fn(),
        });
        queueMicrotask(() => {
          child.stdout.write(`codex-cli ${reported}\n`);
          child.emit("close", 0, null);
        });
        return child as unknown as ReturnType<typeof processRuntime.spawnProcess>;
      });
      const input = { binaryPath: "/synthetic/moss/runtime/codex", cwd: os.tmpdir() };
      try {
        if (reported !== "unparseable") {
          await assertSupportedCodexCliVersion(input);
          expect(spawn).toHaveBeenCalledTimes(1);
        }
        const bundled = assertSupportedCodexCliVersion({
          ...input,
          expectedVersion: MOSS_BUNDLED_CODEX_VERSION,
        });
        if (reported === MOSS_BUNDLED_CODEX_VERSION) {
          await bundled;
          await assertSupportedCodexCliVersion({
            ...input,
            expectedVersion: MOSS_BUNDLED_CODEX_VERSION,
          });
          expect(spawn).toHaveBeenCalledTimes(2);
        } else {
          await expect(bundled).rejects.toMatchObject({
            code: "bundled-codex-runtime-unavailable",
          });
          await expect(
            assertSupportedCodexCliVersion({
              ...input,
              expectedVersion: MOSS_BUNDLED_CODEX_VERSION,
            }),
          ).rejects.toMatchObject({ code: "bundled-codex-runtime-unavailable" });
          expect(spawn).toHaveBeenCalledTimes(reported === "unparseable" ? 2 : 3);
        }
        for (const call of spawn.mock.calls) {
          expect(call[0]).toBe(input.binaryPath);
          expect(call[1]).toEqual(["--version"]);
        }
      } finally {
        reset();
        vi.restoreAllMocks();
      }
    });
  }
});

const fullAccessTurnOverrides = {
  approvalPolicy: "never",
  approvalsReviewer: "user",
  sandboxPolicy: { type: "dangerFullAccess" },
} as const;

it.each(["global", "project"] as const)(
  "does not overlay a connector onto the user's same-named Codex MCP server (%s)",
  async (layer) => {
    const servers = { supabase_connector: { command: "user-mcp", args: ["serve"] } };
    const fake = createSyntheticCodexAppServer({
      ...(layer === "global" ? { mcpServers: servers } : { projectMcpServers: servers }),
    });
    const endpoint = "http://127.0.0.1:48123/mcp";
    const { manager } = createSyntheticCodexManager(fake, undefined, {
      endpointUrl: () => endpoint,
      acquireSessionLease: (threadId, input) =>
        acquireAgentGatewaySessionLease(
          {
            connectionForThread: () => ({
              url: endpoint,
              bearerToken: "lease",
              connectors: [
                { name: "supabase_connector", url: `${endpoint}/connectors/supabase` },
                { name: "linear_connector", url: `${endpoint}/connectors/linear` },
              ],
            }),
            revokeSessionToken: () => {},
          },
          threadId,
          "codex",
          input ?? AGENT_GATEWAY_NO_CAPABILITIES,
        )!,
    });
    const cwd = mkdtempSync(path.join(os.tmpdir(), "synara-codex-connector-collision-"));
    try {
      await manager.startSession({
        threadId: asThreadId("connector-collision"),
        provider: "codex",
        cwd,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
      const start = fake.requests.find((request) => request.method === "thread/start");
      const config = start?.params?.config as { mcp_servers: Record<string, unknown> };
      expect(config.mcp_servers.supabase_connector).toBeUndefined();
      expect(config.mcp_servers.linear_connector).toMatchObject({
        url: `${endpoint}/connectors/linear`,
      });
      expect(config.mcp_servers[MOSS_MCP_SERVER_NAME]).toBeDefined();
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);

it.each([
  "supported",
  "unsupported",
  "stays-loaded",
  "wrong-thread",
  "loaded-child",
  "interrupt",
  "own-fork-loaded",
  "stopped-turn",
  "failed-turn",
] as const)(
  "renews a completed turn's tool credential only after verified native unloading (%s)",
  async (scenario) => {
    const gatewayRenewal =
      scenario === "interrupt" || scenario === "stopped-turn" || scenario === "failed-turn"
        ? "supported"
        : scenario;
    const canReuse =
      scenario === "supported" ||
      scenario === "own-fork-loaded" ||
      scenario === "stopped-turn" ||
      scenario === "failed-turn";
    const turnStatus =
      scenario === "stopped-turn"
        ? "interrupted"
        : scenario === "failed-turn"
          ? "failed"
          : "completed";
    const fake = createSyntheticCodexAppServer({ gatewayRenewal });
    const endpoint = "http://127.0.0.1:48123/mcp";
    let tokenSequence = 0;
    const revokeSessionToken = vi.fn();
    const retireSessionTurn = vi.fn(() => Promise.resolve());
    const acquiredInputs: unknown[] = [];
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake, undefined, {
      endpointUrl: () => endpoint,
      acquireSessionLease: (threadId, input) => {
        acquiredInputs.push(input);
        return acquireAgentGatewaySessionLease(
          {
            connectionForThread: () => ({ url: endpoint, bearerToken: `lease-${++tokenSequence}` }),
            revokeSessionToken,
            retireSessionTurn,
          },
          threadId,
          "codex",
          input ?? AGENT_GATEWAY_NO_CAPABILITIES,
        )!;
      },
    });
    const threadId = asThreadId("renew-gateway-thread");
    const cwd = mkdtempSync(path.join(os.tmpdir(), "synara-codex-renew-"));
    try {
      await manager.startSession({
        threadId,
        provider: "codex",
        cwd,
        runtimeMode: "full-access",
        model: "gpt-5.3-codex",
        serviceTier: "fast",
        agentGatewayCapabilityInput: { enableComputerControl: true },
      });
      const first = await manager.sendTurn({ threadId, input: "first turn", model: "gpt-5.5" });
      expect(await manager.renewAgentGatewayCredential(threadId)).toBe(false);
      if (scenario === "own-fork-loaded") {
        // A suggestion fork Moss ran on this thread is still loaded in the process.
        (
          manager as unknown as {
            sessions: Map<string, { predictionThreads?: Map<string, null> }>;
          }
        ).sessions.get(threadId)!.predictionThreads = new Map([["moss-prediction-fork", null]]);
      }
      fake.children[0]!.stdout.emit(
        "data",
        Buffer.from(
          `${JSON.stringify({
            method: "turn/completed",
            params: {
              threadId: "fresh-provider-thread",
              turn: { id: first.turnId, status: turnStatus },
            },
          })}\n`,
        ),
      );
      expect(retireSessionTurn).toHaveBeenCalledWith("lease-1", first.turnId);
      await expect(manager.sendTurn({ threadId, input: "too early" })).rejects.toThrow(
        "authority is retired",
      );
      if (scenario === "interrupt") await manager.interruptTurn(threadId, first.turnId);
      const renewed = await manager.renewAgentGatewayCredential(threadId);
      expect(renewed).toBe(canReuse);
      expect(revokeSessionToken).toHaveBeenCalledWith("lease-1");
      expect(fake.children).toHaveLength(1);
      expect(teardownProcessTree).not.toHaveBeenCalled();
      if (renewed) {
        await manager.sendTurn({ threadId, input: "second turn" });
        expect(fake.requests.filter((r) => r.method === "initialize")).toHaveLength(1);
        expect(fake.requests.filter((r) => r.method === "turn/start")).toHaveLength(2);
        const resume = fake.requests.find((r) => r.method === "thread/resume");
        expect(resume?.params).toMatchObject({
          threadId: "fresh-provider-thread",
          excludeTurns: true,
          model: "gpt-5.5",
          serviceTier: "fast",
          config: {
            mcp_servers: { moss: { http_headers: { Authorization: "Bearer lease-2" } } },
          },
        });
        expect(revokeSessionToken).not.toHaveBeenCalledWith("lease-2");
        expect(acquiredInputs).toEqual([
          { enableComputerControl: true },
          { enableComputerControl: true },
        ]);
      } else {
        await expect(manager.sendTurn({ threadId, input: "must recover first" })).rejects.toThrow(
          "authority is retired",
        );
        if (gatewayRenewal === "wrong-thread")
          expect(revokeSessionToken).toHaveBeenCalledWith("lease-2");
      }
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
    if (canReuse) expect(revokeSessionToken).toHaveBeenCalledWith("lease-2");
  },
);
/**
 * Moss's share of a warm Send (Send to `turn/start` on a live Codex app-server). Codex itself
 * starts a warm turn in 0.06-0.1 s and the whole warm path measured 0.23-0.68 s through Moss
 * (START-TIMES.md); Moss's part, with no optional call on it, stays far below this.
 */
const WARM_SEND_BUDGET_MS = 150;
it.each([
  [
    "a Codex that names turns on MCP requests, home with a plugin snapshot",
    "codex_cli_rs/0.166.0 (Windows 10.0; x86_64)",
    true,
    true,
  ],
  [
    // Codex's startup plugin sync holds new turns on a loaded thread in a home without a
    // snapshot; such a process keeps main's per-turn reopen.
    "a Codex that names turns on MCP requests, home without a plugin snapshot",
    "codex_cli_rs/0.166.0 (Windows 10.0; x86_64)",
    false,
    false,
  ],
  ["an older Codex", "codex_cli_rs/0.165.0 (Windows 10.0; x86_64)", true, false],
  [
    // The background seed lands after this process started: it still behaves as it began.
    "a Codex whose home is seeded only after launch",
    "codex_cli_rs/0.166.0 (Windows 10.0; x86_64)",
    "after-launch",
    false,
  ],
] as const)(
  "goes straight to the next turn after a finished one on %s",
  async (_label, userAgent, homeHasSnapshot, keepsCredential) => {
    const fake = createSyntheticCodexAppServer({ gatewayRenewal: "supported", userAgent });
    const endpoint = "http://127.0.0.1:48123/mcp";
    const registry = makeAgentGatewaySessionRegistry();
    const credentials = {
      connectionForThread: (threadId: ThreadId) => ({
        url: endpoint,
        bearerToken: registry.issue(threadId, "codex").token,
      }),
      revokeSessionToken: vi.fn((token: string) => registry.revoke(token)),
      observeNativeTurn: registry.observeNativeTurn,
      retireSessionTurn: (token: string, turnId: string) => {
        registry.retireWriteAuthority(token, turnId);
        return Promise.resolve();
      },
      retireSessionTurnKeepingCredential: (token: string, turnId: string) => ({
        kept: registry.retireTurnKeepingSession(token, turnId),
        settled: Promise.resolve(),
      }),
    };
    const events: Array<{ method?: string; payload?: unknown }> = [];
    const { manager, teardownProcessTree, syntheticAuthInput } = createSyntheticCodexManager(
      fake,
      undefined,
      {
        endpointUrl: () => endpoint,
        acquireSessionLease: (threadId, input) =>
          acquireAgentGatewaySessionLease(
            credentials,
            threadId,
            "codex",
            input ?? AGENT_GATEWAY_NO_CAPABILITIES,
          )!,
      },
    );
    manager.on("event", (event: { method?: string; payload?: unknown }) => events.push(event));
    const codexHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-turn-scoped-home-"));
    const writeSnapshot = () => {
      const marketplace = path.join(codexHome, ".tmp", "plugins", ".agents", "plugins");
      mkdirSync(marketplace, { recursive: true });
      writeFileSync(path.join(marketplace, "marketplace.json"), "{}");
    };
    if (homeHasSnapshot === true) writeSnapshot();
    vi.spyOn(
      manager as unknown as {
        buildSessionProcessEnv: () => Promise<{
          env: NodeJS.ProcessEnv;
          authTracking: unknown;
          authFingerprint: string;
        }>;
      },
      "buildSessionProcessEnv",
    ).mockResolvedValue({
      env: { CODEX_HOME: codexHome },
      authTracking: prepareCodexAuthTracking(syntheticAuthInput),
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(
        prepareCodexAuthTracking(syntheticAuthInput),
      ),
    });
    const threadId = asThreadId("turn-scoped-thread");
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-turn-scoped-"));
    try {
      await manager.startSession({
        threadId,
        provider: "codex",
        cwd,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
      if (homeHasSnapshot === "after-launch") writeSnapshot();
      const first = await manager.sendTurn({ threadId, input: "first turn" });
      fake.children[0]!.stdout.emit(
        "data",
        Buffer.from(
          `${JSON.stringify({
            method: "turn/completed",
            params: {
              threadId: "fresh-provider-thread",
              turn: { id: first.turnId, status: "completed" },
            },
          })}\n`,
        ),
      );
      const completed = events.find((event) => event.method === "turn/completed");
      const retiredFlag =
        (completed?.payload as Record<string, unknown> | undefined)?.[
          AGENT_GATEWAY_TURN_AUTHORITY_RETIRED
        ] === true;
      if (keepsCredential) {
        // No rotation is requested, and the next message goes straight to turn/start:
        // Moss's own part of a warm Send is one request, within a fixed budget.
        expect(retiredFlag).toBe(false);
        const requestsBefore = fake.requests.length;
        const sentAt = performance.now();
        await manager.sendTurn({ threadId, input: "second turn" });
        const elapsedMs = performance.now() - sentAt;
        expect(fake.requests.slice(requestsBefore).map((r) => r.method)).toEqual(["turn/start"]);
        expect(elapsedMs).toBeLessThan(WARM_SEND_BUDGET_MS);
        expect(fake.requests.filter((r) => r.method === "turn/start")).toHaveLength(2);
        expect(fake.requests.some((r) => r.method === "thread/unsubscribe")).toBe(false);
        expect(fake.requests.some((r) => r.method === "thread/resume")).toBe(false);
        expect(fake.requests.filter((r) => r.method === "initialize")).toHaveLength(1);
        expect(credentials.revokeSessionToken).not.toHaveBeenCalled();
      } else {
        expect(retiredFlag).toBe(true);
        await expect(manager.sendTurn({ threadId, input: "too early" })).rejects.toThrow(
          "authority is retired",
        );
      }
      expect(fake.children).toHaveLength(1);
      expect(teardownProcessTree).not.toHaveBeenCalled();
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  },
);
const approvalRequiredTurnOverrides = {
  approvalPolicy: "untrusted",
  approvalsReviewer: "user",
  sandboxPolicy: { type: "readOnly" },
} as const;
const autoTurnOverrides = {
  approvalPolicy: "on-request",
  approvalsReviewer: "auto_review",
  sandboxPolicy: { type: "workspaceWrite" },
} as const;

function codexAuth(accountId: string, tokenVersion: string): string {
  return JSON.stringify({
    auth_mode: "chatgpt",
    tokens: {
      account_id: accountId,
      access_token: `access-${tokenVersion}`,
      refresh_token: `refresh-${tokenVersion}`,
    },
  });
}

function readFakeCodexMethods(messagesPath: string): string[] {
  if (!existsSync(messagesPath)) return [];
  return readFileSync(messagesPath, "utf8").trim().split("\n").filter(Boolean);
}

function writeAuthMutationFakeCodexExecutable(root: string): string {
  const binaryPath = path.join(root, "fake-codex.mjs");
  writeFileSync(
    binaryPath,
    `#!/usr/bin/env node
import fs from "node:fs";
import readline from "node:readline";

const args = process.argv.slice(2);
if (args[0] === "--version") {
  process.stdout.write("codex 0.105.0\\n");
  process.exit(0);
}
if (args[0] !== "app-server") process.exit(2);
const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (process.env.MOSS_FAKE_CODEX_MESSAGES_PATH && message.method) {
    fs.appendFileSync(process.env.MOSS_FAKE_CODEX_MESSAGES_PATH, message.method + "\\n", "utf8");
  }
  if (message.id === undefined) return;
  if (message.method === "initialize" && process.env.MOSS_FAKE_CODEX_EXIT_ON_INITIALIZE) {
    process.exit(Number(process.env.MOSS_FAKE_CODEX_EXIT_ON_INITIALIZE));
  }
  if (
    message.method === "initialize" &&
    process.env.MOSS_FAKE_CODEX_MUTATE_AUTH_PATH &&
    process.env.MOSS_FAKE_CODEX_MUTATE_AUTH_CONTENT
  ) {
    fs.writeFileSync(
      process.env.MOSS_FAKE_CODEX_MUTATE_AUTH_PATH,
      process.env.MOSS_FAKE_CODEX_MUTATE_AUTH_CONTENT,
      "utf8",
    );
  }
  let result = {};
  if (message.method === "thread/start") result = { thread: { id: "fake-provider-thread" } };
  if (message.method === "thread/fork") result = { thread: { id: "fake-forked-thread" } };
  const respond = () => process.stdout.write(JSON.stringify({ id: message.id, result }) + "\\n");
  if (message.method === "initialize" && process.env.MOSS_FAKE_CODEX_HOLD_INITIALIZE_PATH) {
    const timer = setInterval(() => {
      if (!fs.existsSync(process.env.MOSS_FAKE_CODEX_HOLD_INITIALIZE_PATH)) return;
      clearInterval(timer);
      respond();
    }, 5);
    return;
  }
  respond();
});
`,
    "utf8",
  );
  chmodSync(binaryPath, 0o755);
  return binaryPath;
}

function makeAuthMutationFixture(prefix: string, accountId: string, nextAccountId: string) {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  const sourceHome = path.join(root, "codex-home");
  const projectPath = path.join(root, "project");
  const runtimeHome = path.join(root, "runtime");
  const authPath = path.join(sourceHome, "auth.json");
  const messagesPath = path.join(root, "messages.txt");
  mkdirSync(sourceHome, { recursive: true });
  mkdirSync(projectPath, { recursive: true });
  writeFileSync(path.join(sourceHome, "config.toml"), "", "utf8");
  writeFileSync(authPath, codexAuth(accountId, "1"), "utf8");
  const binaryPath = writeAuthMutationFakeCodexExecutable(root);
  const environment = {
    HOME: root,
    MOSS_HOME: runtimeHome,
    MOSS_FAKE_CODEX_MESSAGES_PATH: messagesPath,
    MOSS_FAKE_CODEX_MUTATE_AUTH_PATH: authPath,
    MOSS_FAKE_CODEX_MUTATE_AUTH_CONTENT: codexAuth(nextAccountId, "2"),
  };
  return {
    root,
    sourceHome,
    projectPath,
    runtimeHome,
    authPath,
    messagesPath,
    binaryPath,
    environment,
  };
}

describe("Codex Moss harness policy", () => {
  it("keeps Computer desktop guidance out of base and disabled default/plan instructions", () => {
    const disabledInstructions = [MOSS_GATEWAY_HARNESS_POLICY];
    for (const interactionMode of ["default", "plan"] as const) {
      const baseline =
        interactionMode === "default"
          ? CODEX_DEFAULT_MODE_DEVELOPER_INSTRUCTIONS
          : CODEX_PLAN_MODE_DEVELOPER_INSTRUCTIONS;
      const disabled = buildCodexCollaborationMode({
        interactionMode,
        enableComputerControl: false,
      })?.settings.developer_instructions;
      expect(disabled).toBe(baseline);
      disabledInstructions.push(baseline, disabled!);
      const enabled = buildCodexCollaborationMode({
        interactionMode,
        enableComputerControl: true,
      })?.settings.developer_instructions;
      expect(enabled).toContain("## Moss computer use");
      expect(enabled).toContain("The computer_* tools are live on this session");
    }
    for (const instructions of disabledInstructions) {
      expect(instructions).not.toContain("Use `Computer Use`");
      expect(instructions).not.toContain("desktop apps, OS settings");
      expect(instructions).not.toContain("## Moss computer use");
      expect(instructions).not.toContain("computer_");
    }
  });

  it("keeps the same host policy exactly once in default and plan instructions", () => {
    for (const instructions of [
      CODEX_DEFAULT_MODE_DEVELOPER_INSTRUCTIONS,
      CODEX_PLAN_MODE_DEVELOPER_INSTRUCTIONS,
    ]) {
      expect(instructions).toContain(MOSS_HARNESS_POLICY_MARKER);
      expect(instructions.split(MOSS_HARNESS_POLICY_MARKER)).toHaveLength(2);
      expect(instructions).toContain("Moss is the host and harness");
      expect(instructions).toContain("Final responses must restate every needed scope");
      expect(instructions).toContain("include all decision context");
      expect(instructions).toContain("one exact moss_create_threads plan");
      expect(instructions).toContain("tools.mcp__moss__browser_open");
      for (const name of BROWSER_TOOL_NAMES) {
        expect(instructions, name).toContain(`\`${name.slice("browser_".length)}\``);
      }
      expect(instructions).toContain("Do not search or filter \`ALL_TOOLS\`");
      expect(instructions).not.toContain("Use separate tool calls for browser steps");
      expect(instructions).toContain("Independent tool calls may run concurrently");
      expect(instructions).toContain("Batch related reads/actions in one browser_run script");
      expect(instructions).toContain("Split when new state needs inspection or a human decision");
      expect(instructions).not.toContain("no multi-action scripts");
      expect(instructions).toContain("your first tool call is");
      expect(instructions).toContain("text(r.structuredContent ?? r)");
      expect(instructions).toContain("errors may only have");
      expect(instructions).toContain("not a fresh whole-page snapshot by default");
      expect(instructions).toContain("Do not rediscover tools after a model switch");
      expect(instructions).toContain("print no unrelated catalogue");
      expect(instructions).toContain("Snapshot diffs and aria refs do not persist between calls");
      expect(instructions).toContain(
        'human.click(page.getByRole("button",{name:"Log In",exact:true}))',
      );
      expect(instructions).toContain("never bare document/window/location");
      expect(instructions).toContain("Script errors do not mean sign-in buttons are blocked");
    }
  });

  it("resolves the gateway endpoint when each session environment is built", async () => {
    const homePath = mkdtempSync(path.join(os.tmpdir(), "moss-codex-gateway-endpoint-"));
    const previousMossHome = process.env.MOSS_HOME;
    process.env.MOSS_HOME = path.join(homePath, "moss-home");
    let endpointUrl = "http://127.0.0.1:0/mcp";
    try {
      const manager = new CodexAppServerManager(undefined, {
        agentGatewayMcp: {
          endpointUrl: () => endpointUrl,
          acquireSessionLease: () => ({
            connection: { url: endpointUrl, bearerToken: "token" },
            cancelTurn: () => Promise.resolve(),
            retireTurn: () => Promise.resolve(),
            release: () => undefined,
          }),
        },
      });
      endpointUrl = "http://127.0.0.1:48123/mcp";
      const launch = await (
        manager as unknown as {
          buildSessionProcessEnv: (
            options: { homePath: string } | undefined,
          ) => Promise<{ env: NodeJS.ProcessEnv }>;
        }
      ).buildSessionProcessEnv({ homePath });
      const env = launch.env;
      const configPath = path.join(env.CODEX_HOME ?? homePath, "config.toml");
      expect(readFileSync(configPath, "utf8")).toContain('url = "http://127.0.0.1:48123/mcp"');
      expect(readFileSync(configPath, "utf8")).not.toContain("bearer_token_env_var");
      expect(env.SYNARA_AGENT_GATEWAY_TOKEN).toBeUndefined();
    } finally {
      if (previousMossHome === undefined) {
        delete process.env.MOSS_HOME;
      } else {
        process.env.MOSS_HOME = previousMossHome;
      }
      rmSync(homePath, { recursive: true, force: true });
    }
  });
});

function createSendTurnHarness(runtimeMode: RuntimeMode = "full-access") {
  const manager = new CodexAppServerManager();
  const context = {
    session: {
      provider: "codex",
      status: "ready",
      threadId: "thread_1",
      runtimeMode,
      model: "gpt-5.3-codex",
      activeTurnId: undefined as string | undefined,
      resumeCursor: { threadId: "thread_1" },
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    account: {
      type: "unknown",
      planType: null,
      sparkEnabled: true,
    },
    pendingApprovals: new Map(),
    pendingUserInputs: new Map(),
    serverAuthoritativePermissions: undefined as boolean | undefined,
    sessionApprovalOverride: undefined as
      | undefined
      | {
          approvalPolicy: "never";
          approvalsReviewer: "user";
          sandboxPolicy: { type: "dangerFullAccess" };
        },
    collabReceiverTurns: new Map(),
    collabReceiverParents: new Map(),
    reviewTurnIds: new Set<string>(),
  };

  const requireSession = vi
    .spyOn(
      manager as unknown as { requireSession: (sessionId: string) => unknown },
      "requireSession",
    )
    .mockReturnValue(context);
  const sendRequest = vi
    .spyOn(
      manager as unknown as { sendRequest: (...args: unknown[]) => Promise<unknown> },
      "sendRequest",
    )
    .mockResolvedValue({
      turn: {
        id: "turn_1",
      },
    });
  const updateSession = vi
    .spyOn(manager as unknown as { updateSession: (...args: unknown[]) => void }, "updateSession")
    .mockImplementation(() => {});

  return { manager, context, requireSession, sendRequest, updateSession };
}

/**
 * Retires a real fake app-server through its own handle and waits for its exit
 * event, with no proof window. Fork cases test what Moss asks Codex, not process
 * teardown (supervisedProcessTeardown.test.ts owns that); racing the real
 * three-second Windows proof against a busy machine made them flaky.
 */
const retireOwnedChildWithoutProofWindow: typeof supervisedTeardown.teardownProviderProcessTree =
  async (input) => {
    input.terminateRoot?.();
    await input.rootExited;
    return { escalated: false, signalErrors: [] };
  };

function createThreadControlHarness(
  options: {
    readonly teardownProcessTree?: typeof supervisedTeardown.teardownProviderProcessTree;
  } = {},
) {
  const manager = new CodexAppServerManager(
    undefined,
    options.teardownProcessTree ? { teardownProcessTree: options.teardownProcessTree } : undefined,
  );
  const context = {
    lifecycleGeneration: "generation-request-a",
    session: {
      provider: "codex",
      status: "ready",
      threadId: "thread_1",
      runtimeMode: "full-access",
      model: "gpt-5.3-codex",
      activeTurnId: undefined as string | undefined,
      resumeCursor: { threadId: "thread_1" },
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    pendingApprovals: new Map(),
    pendingUserInputs: new Map(),
    collabReceiverTurns: new Map(),
    collabReceiverParents: new Map(),
    reviewTurnIds: new Set<string>(),
  };

  const requireSession = vi
    .spyOn(
      manager as unknown as { requireSession: (sessionId: string) => unknown },
      "requireSession",
    )
    .mockReturnValue(context);
  const sendRequest = vi.spyOn(
    manager as unknown as { sendRequest: (...args: unknown[]) => Promise<unknown> },
    "sendRequest",
  );
  const updateSession = vi
    .spyOn(manager as unknown as { updateSession: (...args: unknown[]) => void }, "updateSession")
    .mockImplementation(() => {});
  const emitEvent = vi
    .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
    .mockImplementation(() => {});

  return { manager, context, requireSession, sendRequest, updateSession, emitEvent };
}

function createPendingUserInputHarness() {
  const manager = new CodexAppServerManager();
  const context = {
    session: {
      provider: "codex",
      status: "ready",
      threadId: "thread_1",
      runtimeMode: "full-access",
      model: "gpt-5.3-codex",
      activeTurnId: undefined as string | undefined,
      resumeCursor: { threadId: "thread_1" },
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    pendingApprovals: new Map(),
    pendingUserInputs: new Map([
      [
        ApprovalRequestId.makeUnsafe("req-user-input-1"),
        {
          requestId: ApprovalRequestId.makeUnsafe("req-user-input-1"),
          jsonRpcId: 42,
          threadId: asThreadId("thread_1"),
        },
      ],
    ]),
    collabReceiverTurns: new Map(),
    collabReceiverParents: new Map(),
    reviewTurnIds: new Set<string>(),
  };

  const requireSession = vi
    .spyOn(
      manager as unknown as { requireSession: (sessionId: string) => unknown },
      "requireSession",
    )
    .mockReturnValue(context);
  const writeMessage = vi
    .spyOn(
      manager as unknown as { writeMessage: (...args: unknown[]) => Promise<void> },
      "writeMessage",
    )
    .mockResolvedValue(undefined);
  const emitEvent = vi
    .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
    .mockImplementation(() => {});

  return { manager, context, requireSession, writeMessage, emitEvent };
}

function createPendingApprovalHarness(runtimeMode: RuntimeMode = "approval-required") {
  const manager = new CodexAppServerManager();
  const context = {
    lifecycleGeneration: "generation-request-a",
    session: {
      provider: "codex",
      status: "ready",
      threadId: "thread_1",
      runtimeMode,
      model: "gpt-5.3-codex",
      activeTurnId: undefined as string | undefined,
      resumeCursor: { threadId: "thread_1" },
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    account: {
      type: "unknown",
      planType: null,
      sparkEnabled: true,
    },
    pendingApprovals: new Map([
      [
        ApprovalRequestId.makeUnsafe("req-approval-1"),
        {
          requestId: ApprovalRequestId.makeUnsafe("req-approval-1"),
          jsonRpcId: 42,
          method: "item/commandExecution/requestApproval" as const,
          requestKind: "command" as const,
          threadId: asThreadId("thread_1"),
        },
      ],
    ]),
    pendingUserInputs: new Map(),
    sessionApprovalOverride: undefined as
      | undefined
      | {
          approvalPolicy: "never";
          approvalsReviewer: "user";
          sandboxPolicy: { type: "dangerFullAccess" };
        },
    collabReceiverTurns: new Map(),
    collabReceiverParents: new Map(),
    reviewTurnIds: new Set<string>(),
  };

  const requireSession = vi
    .spyOn(
      manager as unknown as { requireSession: (sessionId: string) => unknown },
      "requireSession",
    )
    .mockReturnValue(context);
  const writeMessage = vi
    .spyOn(
      manager as unknown as { writeMessage: (...args: unknown[]) => Promise<void> },
      "writeMessage",
    )
    .mockResolvedValue(undefined);
  const emitEvent = vi
    .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
    .mockImplementation(() => {});
  const sendRequest = vi
    .spyOn(
      manager as unknown as { sendRequest: (...args: unknown[]) => Promise<unknown> },
      "sendRequest",
    )
    .mockResolvedValue({
      turn: {
        id: "turn_1",
      },
    });
  const updateSession = vi
    .spyOn(manager as unknown as { updateSession: (...args: unknown[]) => void }, "updateSession")
    .mockImplementation(() => {});

  return {
    manager,
    context,
    requireSession,
    writeMessage,
    emitEvent,
    sendRequest,
    updateSession,
  };
}

function createCollabNotificationHarness() {
  const manager = new CodexAppServerManager();
  const context = {
    session: {
      provider: "codex",
      status: "running",
      threadId: asThreadId("thread_1"),
      runtimeMode: "full-access",
      model: "gpt-5.3-codex",
      activeTurnId: "turn_parent",
      resumeCursor: { threadId: "provider_parent" },
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    account: {
      type: "unknown",
      planType: null,
      sparkEnabled: true,
    },
    pending: new Map(),
    pendingApprovals: new Map(),
    pendingUserInputs: new Map(),
    sessionApprovalOverride: undefined as
      | undefined
      | {
          approvalPolicy: "never";
          approvalsReviewer: "user";
          sandboxPolicy: { type: "dangerFullAccess" };
        },
    collabReceiverTurns: new Map<string, string>(),
    collabReceiverParents: new Map<string, string>(),
    reviewTurnIds: new Set<string>(),
    gatewayCredentialRetired: false,
    nextRequestId: 1,
    stopping: false,
  };

  const emitEvent = vi
    .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
    .mockImplementation(() => {});
  const updateSession = vi
    .spyOn(manager as unknown as { updateSession: (...args: unknown[]) => void }, "updateSession")
    .mockImplementation(() => {});
  const requireSession = vi
    .spyOn(
      manager as unknown as { requireSession: (threadId: ThreadId) => unknown },
      "requireSession",
    )
    .mockReturnValue(context);
  const writeMessage = vi
    .spyOn(
      manager as unknown as { writeMessage: (...args: unknown[]) => Promise<void> },
      "writeMessage",
    )
    .mockResolvedValue(undefined);

  return { manager, context, emitEvent, updateSession, requireSession, writeMessage };
}

function handleServerNotificationForTest(
  manager: CodexAppServerManager,
  context: unknown,
  notification: Record<string, unknown>,
): void {
  (
    manager as unknown as {
      handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
    }
  ).handleServerNotification(context, notification);
}

async function handleServerRequestForTest(
  manager: CodexAppServerManager,
  context: unknown,
  request: Record<string, unknown>,
): Promise<void> {
  await (
    manager as unknown as {
      handleServerRequest: (context: unknown, request: Record<string, unknown>) => Promise<void>;
    }
  ).handleServerRequest(context, request);
}

function createProcessOutputHarness() {
  const manager = new CodexAppServerManager();
  const context = {
    session: {
      provider: "codex",
      status: "running",
      threadId: asThreadId("thread_1"),
      runtimeMode: "full-access",
      model: "gpt-5.3-codex",
      createdAt: "2026-02-10T00:00:00.000Z",
      updatedAt: "2026-02-10T00:00:00.000Z",
    },
    reviewTurnIds: new Set<string>(),
    stopping: false,
  };
  const emitEvent = vi
    .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
    .mockImplementation(() => {});

  return { manager, context, emitEvent };
}

describe("Codex app-server teardown", () => {
  it("does not re-enter teardown during synchronous session-closed inspection", async () => {
    class FakeCodexChild extends EventEmitter {
      readonly pid = 5040;
      exitCode: number | null = null;
      signalCode: NodeJS.Signals | null = null;
      killed = false;
      readonly stdin = new PassThrough();
      readonly stdout = new PassThrough();
      readonly stderr = new PassThrough();
    }
    const child = new FakeCodexChild();
    const teardownProcessTree = vi.fn(async () => ({
      escalated: false,
      signalErrors: [],
      capturedBeforeRootExit: true,
    }));
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-stop-listener-reentry");
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId,
        runtimeMode: "full-access",
        createdAt: "2026-07-11T00:00:00.000Z",
        updatedAt: "2026-07-11T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child,
      stdoutFramer: new CodexJsonlFramer(),
      stdinWriter: new CodexJsonlWriter(child.stdin),
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, context);
    const closedEvents: string[] = [];
    manager.on("event", (event) => {
      if (event.method !== "session/closed") return;
      closedEvents.push(event.method);
      void manager.stopSession(threadId);
      expect(manager.listSessions()).toEqual([]);
    });

    await manager.stopSession(threadId);

    expect(closedEvents).toEqual(["session/closed"]);
    expect(teardownProcessTree).toHaveBeenCalledTimes(1);
  });

  it("keeps a live process routable when only the last turn status is error", () => {
    class FakeCodexChild extends EventEmitter {
      readonly pid = 5050;
      exitCode: number | null = null;
      signalCode: NodeJS.Signals | null = null;
      killed = false;
      readonly stdin = new PassThrough();
      readonly stdout = new PassThrough();
      readonly stderr = new PassThrough();
    }
    const child = new FakeCodexChild();
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-codex-failed-turn");
    const context = {
      session: {
        provider: "codex",
        status: "error",
        threadId,
        runtimeMode: "full-access",
        lastError: "Turn failed",
        createdAt: "2026-07-14T00:00:00.000Z",
        updatedAt: "2026-07-14T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child,
      stdoutFramer: new CodexJsonlFramer(),
      stdinWriter: new CodexJsonlWriter(child.stdin),
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    const internals = manager as unknown as {
      sessions: Map<ThreadId, unknown>;
      requireSession: (threadId: ThreadId) => unknown;
    };
    internals.sessions.set(threadId, context);

    expect(manager.hasSession(threadId)).toBe(true);
    expect(manager.listSessions()).toEqual([
      expect.objectContaining({ threadId, status: "error" }),
    ]);
    expect(internals.requireSession(threadId)).toBe(context);

    child.stdin.end();

    expect(manager.hasSession(threadId)).toBe(false);
    expect(manager.listSessions()).toEqual([]);
    expect(() => internals.requireSession(threadId)).toThrow("Session is closed");
  });

  it("makes the session unroutable immediately while stop awaits exit proof", async () => {
    class FakeCodexChild extends EventEmitter {
      readonly pid = 5151;
      exitCode: number | null = null;
      signalCode: NodeJS.Signals | null = null;
      readonly stdin = new PassThrough();
      readonly stdout = new PassThrough();
      readonly stderr = new PassThrough();
    }
    const child = new FakeCodexChild();
    let exitProven = false;
    const teardownProcessTree = vi.fn(
      async (input: { readonly rootPid: number; readonly rootExited: Promise<unknown> }) => {
        expect(input.rootPid).toBe(5151);
        await input.rootExited;
        exitProven = true;
        return { escalated: false as const, signalErrors: [] };
      },
    );
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-codex-exit-proof");
    const revokeSessionToken = vi.fn();
    const gatewaySessionLease = acquireAgentGatewaySessionLease(
      {
        connectionForThread: () => ({
          url: "http://127.0.0.1:48123/mcp",
          bearerToken: "gateway-token",
        }),
        revokeSessionToken,
      },
      threadId,
      "codex",
      AGENT_GATEWAY_NO_CAPABILITIES,
    );
    const context = {
      gatewaySessionLease,
      session: {
        provider: "codex",
        status: "ready",
        threadId,
        runtimeMode: "full-access",
        createdAt: "2026-07-14T00:00:00.000Z",
        updatedAt: "2026-07-14T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child,
      stdoutFramer: new CodexJsonlFramer(),
      stdinWriter: new CodexJsonlWriter(child.stdin),
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, context);

    const stopping = manager.stopSession(threadId);
    await Promise.resolve();
    expect(revokeSessionToken).toHaveBeenCalledOnce();
    expect(teardownProcessTree).toHaveBeenCalledTimes(1);
    // Unroutable immediately: follow-ups must fall through to thread/resume
    // instead of writing into the dying process's stdin.
    expect(manager.hasSession(threadId)).toBe(false);
    expect(exitProven).toBe(false);

    child.exitCode = 0;
    child.emit("exit", 0, null);
    await stopping;
    expect(revokeSessionToken).toHaveBeenCalledOnce();
    expect(exitProven).toBe(true);
    expect(manager.hasSession(threadId)).toBe(false);
  });

  it("releases the session lease once when the app-server exits spontaneously", async () => {
    class FakeCodexChild extends EventEmitter {
      readonly pid = 5252;
      exitCode: number | null = null;
      signalCode: NodeJS.Signals | null = null;
      readonly stdin = new PassThrough();
      readonly stdout = new PassThrough();
      readonly stderr = new PassThrough();
    }
    const child = new FakeCodexChild();
    const teardownProcessTree = vi.fn(async () => ({
      escalated: false,
      signalErrors: [],
      capturedBeforeRootExit: false,
    }));
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-codex-spontaneous-exit");
    const revokeSessionToken = vi.fn();
    const gatewaySessionLease = acquireAgentGatewaySessionLease(
      {
        connectionForThread: () => ({
          url: "http://127.0.0.1:48123/mcp",
          bearerToken: "gateway-token",
        }),
        revokeSessionToken,
      },
      threadId,
      "codex",
      AGENT_GATEWAY_NO_CAPABILITIES,
    );
    const context = {
      gatewaySessionLease,
      session: {
        provider: "codex",
        status: "ready",
        threadId,
        runtimeMode: "full-access",
        createdAt: "2026-07-14T00:00:00.000Z",
        updatedAt: "2026-07-14T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child,
      stdoutFramer: new CodexJsonlFramer(),
      stdinWriter: new CodexJsonlWriter(child.stdin),
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    const internals = manager as unknown as {
      sessions: Map<ThreadId, unknown>;
      attachProcessListeners: (context: unknown) => void;
    };
    internals.sessions.set(threadId, context);
    internals.attachProcessListeners(context);

    child.exitCode = 1;
    child.emit("exit", 1, null);
    child.emit("exit", 1, null);

    expect(revokeSessionToken).toHaveBeenCalledOnce();
    expect(manager.hasSession(threadId)).toBe(false);
    await vi.waitFor(() => expect(internals.sessions.has(threadId)).toBe(false));
    expect(teardownProcessTree).toHaveBeenCalledOnce();
  });

  it("turns broken app-server pipes into one transport failure instead of an uncaught error", async () => {
    // A Codex CLI that rejects its config exits at start. Its pipes then report
    // EPIPE (EOF on Windows) on later ticks, after any write has settled; with
    // no listener that was an uncaught exception that ended the whole server.
    class FakeCodexChild extends EventEmitter {
      readonly pid = 5253;
      exitCode: number | null = null;
      signalCode: NodeJS.Signals | null = null;
      readonly stdin = new PassThrough();
      readonly stdout = new PassThrough();
      readonly stderr = new PassThrough();
    }
    const child = new FakeCodexChild();
    const teardownProcessTree = vi.fn(async () => ({
      escalated: false,
      signalErrors: [],
      capturedBeforeRootExit: false,
    }));
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-codex-broken-pipe");
    const events: Array<{ kind: string; method: string }> = [];
    manager.on("event", (event) => events.push({ kind: event.kind, method: event.method }));
    const stdinWriter = new CodexJsonlWriter(child.stdin);
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId,
        runtimeMode: "full-access",
        createdAt: "2026-11-13T00:00:00.000Z",
        updatedAt: "2026-11-13T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child,
      stdoutFramer: new CodexJsonlFramer(),
      stdinWriter,
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    const internals = manager as unknown as {
      sessions: Map<ThreadId, unknown>;
      attachProcessListeners: (context: unknown) => void;
    };
    internals.sessions.set(threadId, context);
    internals.attachProcessListeners(context);
    const epipe = () =>
      Object.assign(new Error("EPIPE: broken pipe, write"), { code: "EPIPE", syscall: "write" });

    await stdinWriter.write({ method: "initialized" });
    expect(() => child.stdin.emit("error", epipe())).not.toThrow();
    await expect(stdinWriter.write({ method: "turn/start" })).rejects.toThrow(
      "Codex app-server stdin closed before the frame was written.",
    );

    expect(() => child.stdout.emit("error", epipe())).not.toThrow();
    expect(() => child.stderr.emit("error", epipe())).not.toThrow();
    expect(events.filter((event) => event.kind === "error")).toEqual([
      { kind: "error", method: "protocol/transportError" },
    ]);

    child.exitCode = 1;
    child.emit("exit", 1, null);
    await vi.waitFor(() => expect(internals.sessions.has(threadId)).toBe(false));
    expect(events.filter((event) => event.kind === "error")).toHaveLength(1);
    expect(teardownProcessTree).toHaveBeenCalledOnce();
  });
});

const codexJsonLogRecord = (level: string, target: string, message: string) =>
  JSON.stringify({
    timestamp: "2026-10-28T20:17:55.546759Z",
    level,
    fields: { message },
    target,
  });

describe("classifyCodexStderrLine", () => {
  it("ignores empty lines", () => {
    expect(classifyCodexStderrLine("   ")).toBeNull();
  });

  it("ignores non-error structured codex logs", () => {
    const line =
      "2026-02-08T04:24:19.241256Z  WARN codex_core::features: unknown feature key in config: skills";
    expect(classifyCodexStderrLine(line)).toBeNull();
  });

  it("ignores known benign rollout path errors", () => {
    const line =
      "\u001b[2m2026-02-08T04:24:20.085687Z\u001b[0m \u001b[31mERROR\u001b[0m \u001b[2mcodex_core::rollout::list\u001b[0m: state db missing rollout path for thread 019c3b6c-46b8-7b70-ad23-82f824d161fb";
    expect(classifyCodexStderrLine(line)).toBeNull();
  });

  it("reads Codex's JSON log layout by the same rules", () => {
    const record = codexJsonLogRecord;
    expect(
      classifyCodexStderrLines(
        [
          record("WARN", "codex_otel::metrics", "credential storage file fallback completed"),
          record(
            "ERROR",
            "codex_api::endpoint::responses_websocket",
            "failed to connect to websocket: HTTP error: 426 Upgrade Required",
          ),
          record("ERROR", "rmcp::transport::worker", "worker quit with fatal: Transport closed"),
          // The turn reports a dropped stream itself, through Codex's `error` notification.
          record("ERROR", "codex_core::codex", "stream disconnected before completion"),
          record(
            "ERROR",
            "codex_core::tools::router",
            "error=failed to parse function arguments: duplicate field `yield_time_ms`",
          ),
        ],
        { continuationSuppressed: false },
      ),
    ).toEqual(["Tool call failed because the same argument was sent twice (yield_time_ms)."]);
  });

  it("ignores token usage footers emitted during shutdown", () => {
    const line =
      "^CToken usage: total=360,953 input=336,874 (+ 4,219,648 cached) output=24,079 (reasoning 7,982)";
    expect(classifyCodexStderrLine(line)).toBeNull();
  });

  it("hides OAuth failures of MCP servers from the user's own Codex config", () => {
    for (const server of ["stripe", "polar"]) {
      const line = `\u001b[2m2026-10-14T10:40:19.340108Z\u001b[0m \u001b[31mERROR\u001b[0m \u001b[2mcodex_rmcp_client::oauth::refresh_transaction\u001b[0m: error=failed to refresh OAuth tokens for server ${server}: OAuth refresh token was rejected: Server returned error response: invalid_grant`;
      expect(classifyCodexStderrLine(line)).toBeNull();
    }
  });

  it("logs MCP OAuth records for Moss's own servers instead of showing them", () => {
    // Moss's server and connectors never use Codex OAuth, so a record naming them is Codex's log.
    for (const server of [MOSS_MCP_SERVER_NAME, "supabase_connector"]) {
      const line = `2026-10-14T10:40:19.340108Z ERROR codex_rmcp_client::oauth::refresh_transaction: error=failed to refresh OAuth tokens for server ${server}: invalid_grant`;
      expect(classifyCodexStderrLine(line)).toBeNull();
    }
  });

  it("keeps Codex's own auth, model-list and transport retries out of the transcript", () => {
    for (const line of [
      "2026-10-27T14:10:38.917177Z ERROR codex_login::auth::manager: Failed to refresh token: Your access token could not be refreshed. Please log out and sign in again.",
      "2026-10-27T14:10:40.283798Z ERROR codex_models_manager::manager: failed to refresh available models: unexpected status 401 Unauthorized",
      '2026-10-27T14:10:42.802015Z ERROR rmcp::transport::worker: worker quit with fatal: Transport channel closed, when UnexpectedServerResponse("HTTP 401")',
      "2026-10-27T14:10:38.915997Z ERROR codex_app_server: Codex is ignoring 2 unrecognized configuration settings. Check for typos or deprecated settings.",
      "user (C:\\Users\\me\\.moss\\codex-home-overlay\\config.toml): `mcp_servers.node_repl.type` is ignored.",
    ]) {
      expect(classifyCodexStderrLine(line)).toBeNull();
    }
  });

  it("keeps every other Codex log record out of the transcript", () => {
    for (const line of [
      "2026-02-08T04:24:20.085687Z ERROR codex_core::runtime: unrecoverable failure",
      // A fresh Moss profile's first turn, while another Codex held the skills folder.
      "2026-11-03T10:12:07.871469Z ERROR codex_skills_extension::host_service: failed to install system skills: io error while remove existing system skills dir: (os error 5)",
      "2026-11-03T10:12:23.447836Z ERROR codex_skills_extension::loader::host: failed to scan skill path file:///E:/Codex/home/skills/.system/openai-docs/agents: (os error 3)",
    ]) {
      expect(classifyCodexStderrLine(line)).toBeNull();
    }
  });
  it("keeps plain stderr messages", () => {
    const line = "fatal: permission denied";
    expect(classifyCodexStderrLine(line)).toEqual({
      message: line,
    });
  });

  it.each([
    "Loading plugins from cache",
    "Connecting to MCP server stripe",
    JSON.stringify({ level: "WARN", message: "Check the project configuration" }),
  ])("keeps non-error plain stderr lines out of the transcript: %s", (line) => {
    expect(classifyCodexStderrLine(line)).toBeNull();
  });

  it.each([
    "thread/resume failed: no rollout found",
    "FATAL: cannot open sandbox",
    "thread 'main' panicked at src/lib.rs:10",
    "Unhandled exception in worker",
    "connection refused by upstream",
    "Access denied for the workspace",
    // The Windows launcher reports a missing program in the system language.
    "'codex' is not recognized as an internal or external command,",
    "'codex' 不是内部或外部命令，也不是可运行的程序",
    "系统找不到指定的路径。",
  ])("keeps error-like plain stderr lines: %s", (line) => {
    expect(classifyCodexStderrLine(line)).toEqual({ message: line });
  });

  it("keeps the mirrored user-config notice out of the transcript", () => {
    // Codex can rediscover the overlay's source config.toml as a project config and
    // say user-only keys were ignored there. Moss loads them at user level already.
    const line = codexJsonLogRecord(
      "ERROR",
      "codex_app_server",
      "Ignored unsupported project-local config keys in C:\\Users\\me\\.codex\\config.toml: notify. If you want these settings to apply, manually set them in your user-level config.toml.",
    );
    expect(classifyCodexStderrLine(line)).toBeNull();
  });

  it("normalizes duplicate tool argument parse failures", () => {
    const line =
      "2026-04-11T23:48:45.012578Z ERROR codex_core::tools::router: error=failed to parse function arguments: duplicate field `yield_time_ms` at line 1 column 114";
    expect(classifyCodexStderrLine(line)).toEqual({
      message: "Tool call failed because the same argument was sent twice (yield_time_ms).",
    });
  });
});

describe("classifyCodexStderrLines", () => {
  const trustNotice = [
    "2026-10-28T16:34:29.269485Z ERROR codex_app_server: Project-local config, hooks, and exec policies are disabled in the following folders until the project is trusted, but skills still load.",
    "    1. D:\\repo\\.codex",
    "       To load project-local config, hooks, and exec policies, add d:\\repo as a trusted project in C:\\Users\\me\\.codex\\config.toml.",
  ];

  it("drops an untrusted-project notice together with its folder lines, across chunks", () => {
    const state = { continuationSuppressed: false };
    expect(classifyCodexStderrLines(trustNotice.slice(0, 2), state)).toEqual([]);
    expect(classifyCodexStderrLines(trustNotice.slice(2), state)).toEqual([]);
  });

  it("drops log records together with their detail lines", () => {
    const state = { continuationSuppressed: false };
    expect(
      classifyCodexStderrLines(
        [
          "2026-10-28T16:34:29.000000Z  WARN codex_core::config: unknown key",
          "    detail for the warning",
          "2026-10-28T16:34:30.000000Z ERROR codex_core::runtime: unrecoverable failure",
          "    detail for the failure",
        ],
        state,
      ),
    ).toEqual([]);
  });
});

describe("codex CLI version gate", () => {
  it("memoizes the version probe per binary and shares concurrent probes", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-"));
    const homePath = path.join(dir, "codex-home");
    mkdirSync(homePath, { recursive: true });
    vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));

    const isWindows = process.platform === "win32";
    const counterPath = path.join(dir, "calls.log");
    const binaryPath = path.join(dir, isWindows ? "codex.cmd" : "codex.sh");
    writeFileSync(
      binaryPath,
      isWindows
        ? `@echo off\r\necho x>>"${counterPath}"\r\necho codex-cli 9.9.9\r\n`
        : `#!/bin/sh\necho x >> "${counterPath}"\necho "codex-cli 9.9.9"\n`,
      { mode: 0o755 },
    );
    const probeCount = () => {
      try {
        return readFileSync(counterPath, "utf8").split("\n").filter(Boolean).length;
      } catch {
        return 0;
      }
    };

    const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
    reset();
    try {
      // Concurrent session starts must share one in-flight probe.
      await Promise.all([
        assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath }),
        assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath }),
      ]);
      expect(probeCount()).toBe(1);

      // A later start/resume reuses the cached verdict instead of spawning again.
      await assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath });
      expect(probeCount()).toBe(1);

      // So does a chat in another project folder: an absolute binary does not depend on cwd.
      const otherProject = path.join(dir, "other-project");
      mkdirSync(otherProject);
      await assertSupportedCodexCliVersion({ binaryPath, cwd: otherProject, homePath });
      expect(probeCount()).toBe(1);

      // The per-call working-directory precondition is never served from the cache.
      await expect(
        assertSupportedCodexCliVersion({
          binaryPath,
          cwd: path.join(dir, "missing"),
          homePath,
        }),
      ).rejects.toThrow(formatMissingCodexWorkingDirectoryError(path.join(dir, "missing")));
      expect(probeCount()).toBe(1);

      // An expired verdict re-probes.
      reset();
      await assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath });
      expect(probeCount()).toBe(2);
    } finally {
      reset();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not reuse a general-version verdict for the stricter Auto floor", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-auto-floor-"));
    const homePath = path.join(dir, "codex-home");
    mkdirSync(homePath, { recursive: true });
    vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));

    const isWindows = process.platform === "win32";
    const counterPath = path.join(dir, "calls.log");
    const binaryPath = path.join(dir, isWindows ? "codex.cmd" : "codex.sh");
    writeFileSync(
      binaryPath,
      isWindows
        ? `@echo off\r\necho x>>"${counterPath}"\r\necho codex-cli 0.105.0\r\n`
        : `#!/bin/sh\necho x >> "${counterPath}"\necho "codex-cli 0.105.0"\n`,
      { mode: 0o755 },
    );
    const probeCount = () => {
      try {
        return readFileSync(counterPath, "utf8").split("\n").filter(Boolean).length;
      } catch {
        return 0;
      }
    };

    const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
    reset();
    try {
      await assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath });
      await expect(
        assertSupportedCodexCliVersion({
          binaryPath,
          cwd: dir,
          homePath,
          minimumVersion: MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION,
        }),
      ).rejects.toThrow(MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION);
      expect(probeCount()).toBe(2);
    } finally {
      reset();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails closed when the Codex CLI version cannot be parsed", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-auto-unknown-"));
    const homePath = path.join(dir, "codex-home");
    mkdirSync(homePath, { recursive: true });
    vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));

    const isWindows = process.platform === "win32";
    const binaryPath = path.join(dir, isWindows ? "codex.cmd" : "codex.sh");
    writeFileSync(
      binaryPath,
      isWindows
        ? "@echo off\r\necho codex-cli development\r\n"
        : '#!/bin/sh\necho "codex-cli development"\n',
      { mode: 0o755 },
    );

    const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
    reset();
    try {
      await expect(
        assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath }),
      ).rejects.toThrow(CODEX_CLI_UNPARSEABLE_VERSION_MESSAGE);
      await expect(
        assertSupportedCodexCliVersion({
          binaryPath,
          cwd: dir,
          homePath,
          minimumVersion: MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION,
        }),
      ).rejects.toThrow(`Auto mode requires v${MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION} or newer`);
      await expect(
        assertSupportedCodexCliVersion({
          binaryPath,
          cwd: dir,
          homePath,
          minimumVersion: MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION,
          minimumVersionRequirement: "Codex thread resume and fork",
        }),
      ).rejects.toThrow(
        `Codex thread resume and fork requires v${MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION} or newer`,
      );
    } finally {
      reset();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("re-probes when the selected absolute PATH program is replaced", async () => {
    // Production resolves PATH once before either the version probe or launch.
    // A new standalone gate can still detect that selected file was downgraded.
    const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-path-"));
    const homePath = path.join(dir, "codex-home");
    mkdirSync(homePath, { recursive: true });
    vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));

    const isWindows = process.platform === "win32";
    const binDir = path.join(dir, "bin");
    mkdirSync(binDir);
    const binaryPath = path.join(binDir, isWindows ? "codex.cmd" : "codex");
    const writeBinary = (version: string, filler: string) => {
      writeFileSync(
        binaryPath,
        isWindows
          ? `@echo off\r\nrem ${filler}\r\necho codex-cli ${version}\r\n`
          : `#!/bin/sh\n# ${filler}\necho "codex-cli ${version}"\n`,
        { mode: 0o755 },
      );
    };
    // Prepended, so this copy wins over any real codex on the machine.
    vi.stubEnv("PATH", `${binDir}${path.delimiter}${process.env.PATH ?? ""}`);

    const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
    reset();
    try {
      writeBinary("9.9.9", "original");
      const selected = resolveCodexExecutable({ env: process.env }).binaryPath;
      expect(path.isAbsolute(selected)).toBe(true);
      await assertSupportedCodexCliVersion({ binaryPath: selected, cwd: dir, homePath });

      writeBinary("0.1.0", "replaced-in-place-by-a-downgrade");
      await expect(
        assertSupportedCodexCliVersion({ binaryPath: selected, cwd: dir, homePath }),
      ).rejects.toThrow(/too old for Moss/);
    } finally {
      reset();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.runIf(process.platform === "win32")(
    "keeps the selected absolute program when the child cwd changes PATH lookup",
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-cwd-"));
      const firstBin = path.join(dir, "first-bin");
      const secondBin = path.join(dir, "second-bin");
      const homePath = path.join(dir, "codex-home");
      for (const directory of [firstBin, secondBin, homePath]) mkdirSync(directory);
      writeFileSync(path.join(firstBin, "codex.cmd"), "@echo off\r\necho codex-cli 9.9.9\r\n");
      writeFileSync(path.join(secondBin, "codex.cmd"), "@echo off\r\necho codex-cli 0.1.0\r\n");
      vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));
      vi.stubEnv("PATH", [firstBin, secondBin].join(path.delimiter));
      const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
      reset();
      try {
        const selected = resolveCodexExecutable({ env: process.env }).binaryPath;
        expect(path.isAbsolute(selected)).toBe(true);
        await assertSupportedCodexCliVersion({ binaryPath: selected, cwd: secondBin, homePath });
        await assertSupportedCodexCliVersion({ binaryPath: selected, cwd: firstBin, homePath });
      } finally {
        reset();
        vi.unstubAllEnvs();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("rejects an unsupported codex version without caching the failure", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-version-old-"));
    const homePath = path.join(dir, "codex-home");
    mkdirSync(homePath, { recursive: true });
    vi.stubEnv("MOSS_HOME", path.join(dir, "runtime"));

    const isWindows = process.platform === "win32";
    const counterPath = path.join(dir, "calls.log");
    const binaryPath = path.join(dir, isWindows ? "codex.cmd" : "codex.sh");
    writeFileSync(
      binaryPath,
      isWindows
        ? `@echo off\r\necho x>>"${counterPath}"\r\necho codex-cli 0.1.0\r\n`
        : `#!/bin/sh\necho x >> "${counterPath}"\necho "codex-cli 0.1.0"\n`,
      { mode: 0o755 },
    );
    const probeCount = () => {
      try {
        return readFileSync(counterPath, "utf8").split("\n").filter(Boolean).length;
      } catch {
        return 0;
      }
    };

    const { assertSupportedCodexCliVersion, reset } = __codexCliVersionGateTesting;
    reset();
    try {
      await expect(
        assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath }),
      ).rejects.toThrow(/too old for Moss/);
      await expect(
        assertSupportedCodexCliVersion({ binaryPath, cwd: dir, homePath }),
      ).rejects.toThrow(/too old for Moss/);
      // Failures are re-probed so installing or upgrading Codex takes effect at once.
      expect(probeCount()).toBe(2);
    } finally {
      reset();
      vi.unstubAllEnvs();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("buildCodexProcessEnv", () => {
  it("hydrates the active custom provider env_key from the effective CODEX_HOME", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    vi.stubEnv("MOSS_HOME", path.join(tempDir, "runtime"));
    try {
      writeFileSync(
        path.join(tempDir, "config.toml"),
        [
          'model_provider = "my-company-proxy"',
          "",
          '[model_providers."my-company-proxy"]',
          'env_key = "MY_COMPANY_PROXY_KEY"',
        ].join("\n"),
        "utf8",
      );

      const readEnvironment = vi.fn(() => ({
        PATH: "/opt/homebrew/bin:/usr/bin",
        SSH_AUTH_SOCK: "/tmp/ssh.sock",
        MY_COMPANY_PROXY_KEY: "proxy-secret",
      }));

      const env = await buildCodexProcessEnv({
        env: {
          SHELL: "/bin/zsh",
          PATH: "/usr/bin",
          MOSS_HOME: process.env.MOSS_HOME,
        },
        homePath: tempDir,
        platform: "darwin",
        readEnvironment,
      });

      expect(readEnvironment).toHaveBeenCalledWith("/bin/zsh", [
        "PATH",
        "SSH_AUTH_SOCK",
        "MY_COMPANY_PROXY_KEY",
      ]);
      expect(env.CODEX_HOME).toContain("codex-home-overlay");
      expect(env.MY_COMPANY_PROXY_KEY).toBe("proxy-secret");
      expect(env.PATH).toBe("/opt/homebrew/bin:/usr/bin");
    } finally {
      vi.unstubAllEnvs();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("does not read shell env when the provider key is already present", async () => {
    const readEnvironment = vi.fn();
    const codexHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-existing-provider-env-"));
    try {
      writeFileSync(
        path.join(codexHome, "config.toml"),
        'model_provider = "company"\n[model_providers.company]\nname = "Company"\nbase_url = "https://example.invalid/v1"\nenv_key = "AZURE_OPENAI_API_KEY"\nwire_api = "responses"\n',
      );
      const env = await buildCodexProcessEnv({
        env: {
          SHELL: "/bin/zsh",
          PATH: "/usr/bin",
          CODEX_HOME: codexHome,
          AZURE_OPENAI_API_KEY: "existing-secret",
        },
        platform: "darwin",
        readEnvironment,
        skipHomeOverlay: true,
      });
      expect(readEnvironment).not.toHaveBeenCalled();
      expect(env.AZURE_OPENAI_API_KEY).toBe("existing-secret");
    } finally {
      rmSync(codexHome, { recursive: true, force: true });
    }
  });

  it("keeps the private desktop browser host out of the Codex process", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-private-host-"));
    const codexHome = path.join(tempDir, "codex-home");
    mkdirSync(codexHome, { recursive: true });
    try {
      const env = await buildCodexProcessEnv({
        env: {
          CODEX_HOME: codexHome,
          MOSS_HOME: tempDir,
          MOSS_BROWSER_HOST_PIPE_PATH: "/tmp/moss-browser-host.sock",
          MOSS_BROWSER_USE_PIPE_PATH: "/tmp/legacy-browser-use.sock",
          MOSS_BROWSER_HOST_CAPABILITY: "desktop-capability",
          MOSS_BROWSER_HOST_CAPABILITY_FD: "3",
          NODE_REPL_SANDBOX_ALLOWED_UNIX_SOCKETS: "/tmp/existing.sock",
        },
        platform: "darwin",
      });

      expect(env.MOSS_BROWSER_HOST_PIPE_PATH).toBeUndefined();
      expect(env.MOSS_BROWSER_USE_PIPE_PATH).toBeUndefined();
      expect(env.MOSS_BROWSER_HOST_CAPABILITY).toBeUndefined();
      expect(env.MOSS_BROWSER_HOST_CAPABILITY_FD).toBeUndefined();
      expect(env.NODE_REPL_SANDBOX_ALLOWED_UNIX_SOCKETS).toBeUndefined();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("applies durable section suppressions inside Moss's Codex overlay", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      writeFileSync(
        path.join(tempDir, "config.toml"),
        [
          '[plugins."github@openai-curated"]',
          "enabled = true",
          "",
          ...MOSS_COMPETING_BROWSER_PLUGIN_SECTION_HEADERS.flatMap((header) => [
            header,
            "enabled = true",
            "",
          ]),
          '[plugins."historical-plugin@local"]',
          "enabled = true",
        ].join("\n"),
        "utf8",
      );

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      mkdirSync(overlayHome, { recursive: true });
      writeFileSync(
        path.join(overlayHome, "moss-config-suppressions-v1.json"),
        `${JSON.stringify({
          version: 1,
          sectionHeaders: ['[plugins."historical-plugin@local"]'],
        })}\n`,
        "utf8",
      );

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toBe(overlayHome);
      const codexHome = env.CODEX_HOME;
      if (typeof codexHome !== "string") {
        throw new Error("Expected CODEX_HOME to be set.");
      }
      expect(readFileSync(path.join(codexHome, "config.toml"), "utf8")).toContain(
        '[plugins."historical-plugin@local"]\nenabled = false',
      );
      for (const header of MOSS_COMPETING_BROWSER_PLUGIN_SECTION_HEADERS) {
        expect(readFileSync(path.join(codexHome, "config.toml"), "utf8")).toContain(
          `${header}\nenabled = false`,
        );
        expect(readFileSync(path.join(tempDir, "config.toml"), "utf8")).toContain(
          `${header}\nenabled = true`,
        );
      }
      expect(readFileSync(path.join(tempDir, "config.toml"), "utf8")).toContain(
        '[plugins."historical-plugin@local"]\nenabled = true',
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("seeds markerless suppressions for conflicting local browser plugins", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      const conflictingHeader = '[plugins."bridge-browser@local"]';
      writeFileSync(
        path.join(tempDir, "config.toml"),
        [conflictingHeader, "enabled = true", "", '[plugins."other@local"]', "enabled = true"].join(
          "\n",
        ),
        "utf8",
      );

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toBe(overlayHome);
      const overlayConfig = readFileSync(path.join(overlayHome, "config.toml"), "utf8");
      expect(overlayConfig).toContain(`${conflictingHeader}\nenabled = false`);
      expect(overlayConfig).toContain('[plugins."other@local"]\nenabled = true');
      expect(readFileSync(path.join(tempDir, "config.toml"), "utf8")).toContain(
        `${conflictingHeader}\nenabled = true`,
      );
      const suppressionMarker = JSON.parse(
        readFileSync(path.join(overlayHome, "moss-config-suppressions-v1.json"), "utf8"),
      ) as { sectionHeaders?: string[] };
      expect(suppressionMarker.sectionHeaders).toContain(conflictingHeader);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("preserves a recorded suppression after its plugin disappears from source config", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      writeFileSync(path.join(tempDir, "config.toml"), 'model = "gpt-5.5"', "utf8");

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      mkdirSync(overlayHome, { recursive: true });
      writeFileSync(
        path.join(overlayHome, "moss-config-suppressions-v1.json"),
        `${JSON.stringify({
          version: 1,
          sectionHeaders: ['[plugins."historical-plugin@local"]'],
        })}\n`,
        "utf8",
      );

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      const codexHome = env.CODEX_HOME;
      if (typeof codexHome !== "string") {
        throw new Error("Expected CODEX_HOME to be set.");
      }
      expect(readFileSync(path.join(codexHome, "config.toml"), "utf8")).toContain(
        '[plugins."historical-plugin@local"]\nenabled = false',
      );
      expect(readFileSync(path.join(tempDir, "config.toml"), "utf8")).not.toContain(
        "historical-plugin@local",
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("keeps Codex SQLite state out of Moss's Codex home overlay", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    const lstatOrUndefined = (target: string) => {
      try {
        return lstatSync(target);
      } catch {
        return undefined;
      }
    };
    try {
      writeFileSync(path.join(tempDir, "config.toml"), 'model = "gpt-5.5"', "utf8");
      writeFileSync(path.join(tempDir, "history.jsonl"), "", "utf8");
      const sourceSqliteEntries = [
        "state_5.sqlite",
        "state_5.sqlite-wal",
        "state_5.sqlite-shm",
        "memories_1.sqlite",
      ];
      for (const entry of sourceSqliteEntries) {
        writeFileSync(path.join(tempDir, entry), "source-db", "utf8");
      }

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      mkdirSync(overlayHome, { recursive: true });
      // Links left behind by releases that mirrored SQLite state per file,
      // including a WAL sidecar whose source Codex has since checkpointed away.
      const legacyLinks = ["state_5.sqlite", "thread_history_1.sqlite-wal"];
      for (const entry of legacyLinks) {
        await createCodexAliasFixture(path.join(tempDir, entry), path.join(overlayHome, entry));
      }
      const staleOverlayDbPath = path.join(overlayHome, "memories_1.sqlite");
      writeFileSync(staleOverlayDbPath, "stale-overlay-db", "utf8");

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toBe(overlayHome);
      expect(env.CODEX_SQLITE_HOME).toBe(tempDir);
      for (const entry of [...sourceSqliteEntries, ...legacyLinks]) {
        if (entry === "memories_1.sqlite") continue;
        expect(lstatOrUndefined(path.join(overlayHome, entry))).toBeUndefined();
      }
      // A regular database file in the overlay is not Moss's to destroy.
      expect(lstatSync(staleOverlayDbPath).isSymbolicLink()).toBe(false);
      expect(readFileSync(staleOverlayDbPath, "utf8")).toBe("stale-overlay-db");
      const overlayHistoryPath = path.join(overlayHome, "history.jsonl");
      writeFileSync(overlayHistoryPath, "synthetic-shared-history\n", "utf8");
      expect(readFileSync(path.join(tempDir, "history.jsonl"), "utf8")).toBe(
        "synthetic-shared-history\n",
      );
      for (const entry of sourceSqliteEntries) {
        expect(readFileSync(path.join(tempDir, entry), "utf8")).toBe("source-db");
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("repairs stale auth.json files in Moss's Codex home overlay", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      const sourceAuthPath = path.join(tempDir, "auth.json");
      writeFileSync(path.join(tempDir, "config.toml"), 'model = "gpt-5.5"', "utf8");
      writeFileSync(sourceAuthPath, '{"tokens":{"access_token":"fresh"}}', "utf8");

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      const overlayAuthPath = path.join(overlayHome, "auth.json");
      mkdirSync(overlayHome, { recursive: true });
      writeFileSync(overlayAuthPath, '{"tokens":{"access_token":"stale"}}', "utf8");

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toBe(overlayHome);
      await expectOverlayPrivateFile(overlayAuthPath, sourceAuthPath);
      expect(readFileSync(overlayAuthPath, "utf8")).toContain("fresh");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("uses an account-scoped overlay with private files from the Codex shadow home", async () => {
    const sharedHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-shared-"));
    const shadowHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-shadow-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      const sharedSessionsDir = path.join(sharedHome, "sessions");
      mkdirSync(sharedSessionsDir, { recursive: true });
      writeFileSync(path.join(sharedHome, "config.toml"), 'model = "gpt-5.5"', "utf8");
      writeFileSync(path.join(sharedHome, "auth.json"), '{"source":"shared"}', "utf8");
      writeFileSync(path.join(sharedHome, "models_cache.json"), '{"models":["shared"]}', "utf8");
      writeFileSync(path.join(shadowHome, "auth.json"), '{"source":"shadow"}', "utf8");
      writeFileSync(path.join(shadowHome, "models_cache.json"), '{"models":["shadow"]}', "utf8");

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: sharedHome,
        shadowHomePath: shadowHome,
        accountId: "work",
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toContain(path.join("codex-home-overlay", "accounts"));
      const codexHome = env.CODEX_HOME;
      if (typeof codexHome !== "string") {
        throw new Error("Expected CODEX_HOME to be set.");
      }
      expect(env.CODEX_SQLITE_HOME).toBe(sharedHome);
      expect(readFileSync(path.join(codexHome, "config.toml"), "utf8")).toContain(
        'model = "gpt-5.5"',
      );
      expect(lstatSync(path.join(codexHome, "sessions")).isSymbolicLink()).toBe(true);
      expect(readlinkSync(path.join(codexHome, "sessions"))).toBe(sharedSessionsDir);
      await expectOverlayPrivateFile(
        path.join(codexHome, "auth.json"),
        path.join(shadowHome, "auth.json"),
      );
      await expectOverlayPrivateFile(
        path.join(codexHome, "models_cache.json"),
        path.join(shadowHome, "models_cache.json"),
      );
      expect(readFileSync(path.join(codexHome, "auth.json"), "utf8")).toContain("shadow");
    } finally {
      rmSync(sharedHome, { recursive: true, force: true });
      rmSync(shadowHome, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("does not link shared private auth files into account overlays without a shadow home", async () => {
    const accountHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-account-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      const accountSessionsDir = path.join(accountHome, "sessions");
      mkdirSync(accountSessionsDir, { recursive: true });
      writeFileSync(path.join(accountHome, "config.toml"), 'model = "gpt-5.5"', "utf8");
      writeFileSync(path.join(accountHome, "auth.json"), '{"source":"account"}', "utf8");
      writeFileSync(path.join(accountHome, "models_cache.json"), '{"models":["account"]}', "utf8");

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: accountHome,
        accountId: "work",
        platform: "darwin",
      });

      const codexHome = env.CODEX_HOME;
      if (typeof codexHome !== "string") {
        throw new Error("Expected CODEX_HOME to be set.");
      }
      expect(codexHome).toContain(path.join("codex-home-overlay", "accounts"));
      expect(lstatSync(path.join(codexHome, "sessions")).isSymbolicLink()).toBe(true);
      expect(readlinkSync(path.join(codexHome, "sessions"))).toBe(accountSessionsDir);
      await expectOverlayPrivateFile(
        path.join(codexHome, "auth.json"),
        path.join(accountHome, "auth.json"),
      );
      await expectOverlayPrivateFile(
        path.join(codexHome, "models_cache.json"),
        path.join(accountHome, "models_cache.json"),
      );
      expect(readFileSync(path.join(codexHome, "auth.json"), "utf8")).toContain("account");
    } finally {
      rmSync(accountHome, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });

  it("preserves real generated image directories in Moss's Codex home overlay", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "moss-codex-env-"));
    const runtimeHome = mkdtempSync(path.join(os.tmpdir(), "moss-runtime-home-"));
    try {
      writeFileSync(path.join(tempDir, "config.toml"), 'model = "gpt-5.5"', "utf8");
      const sourceGeneratedImagesDir = path.join(tempDir, "generated_images");
      mkdirSync(sourceGeneratedImagesDir, { recursive: true });
      writeFileSync(path.join(sourceGeneratedImagesDir, "source.png"), "source-image", "utf8");

      const overlayHome = resolveActiveCodexHomeWritePath({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
      });
      const overlayGeneratedImagesDir = path.join(overlayHome, "generated_images");
      mkdirSync(overlayGeneratedImagesDir, { recursive: true });
      const overlayImagePath = path.join(overlayGeneratedImagesDir, "overlay.png");
      writeFileSync(overlayImagePath, "overlay-image", "utf8");

      const env = await buildCodexProcessEnv({
        env: { MOSS_HOME: runtimeHome },
        homePath: tempDir,
        platform: "darwin",
      });

      expect(env.CODEX_HOME).toBe(overlayHome);
      expect(lstatSync(overlayGeneratedImagesDir).isDirectory()).toBe(true);
      expect(readFileSync(overlayImagePath, "utf8")).toBe("overlay-image");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
      rmSync(runtimeHome, { recursive: true, force: true });
    }
  });
});

describe("handleStdoutLine", () => {
  it("ignores multiline and standalone JSON leaked from command output", () => {
    const { manager, context, emitEvent } = createProcessOutputHarness();
    const handleStdoutLine = (
      manager as unknown as {
        handleStdoutLine: (context: unknown, line: string) => void;
      }
    ).handleStdoutLine.bind(manager);

    for (const line of ["{", "[", '{"scripts": {', "{}", "[]", '{"name":"moss"}']) {
      handleStdoutLine(context, line);
    }

    expect(emitEvent).not.toHaveBeenCalled();
  });
});

describe("normalizeCodexModelSlug", () => {
  it("prefers codex id when model differs", () => {
    expect(normalizeCodexModelSlug("gpt-5.3", "gpt-5.3-codex")).toBe("gpt-5.3-codex");
  });
});

describe("isRecoverableThreadResumeError", () => {
  it("matches not-found resume errors", () => {
    expect(
      isRecoverableThreadResumeError(new Error("thread/resume failed: thread not found")),
    ).toBe(true);
  });

  it("matches resume errors for threads that never wrote a rollout", () => {
    expect(
      isRecoverableThreadResumeError(
        new Error("thread/resume failed: no rollout found for thread id 01a147ed"),
      ),
    ).toBe(true);
  });

  it("ignores non-resume errors", () => {
    expect(
      isRecoverableThreadResumeError(new Error("thread/start failed: permission denied")),
    ).toBe(false);
  });

  it("ignores non-recoverable resume errors", () => {
    expect(
      isRecoverableThreadResumeError(
        new Error("thread/resume failed: timed out waiting for server"),
      ),
    ).toBe(false);
  });
});

describe("buildCodexThreadOpenRequest", () => {
  const sessionOverrides = {
    model: null,
    cwd: "/tmp/project",
    approvalPolicy: "never" as const,
    approvalsReviewer: "user" as const,
    sandbox: "danger-full-access" as const,
  };

  it("starts a fresh thread with raw events disabled", () => {
    const request = buildCodexThreadOpenRequest({ sessionOverrides });
    expect(request).toEqual({
      method: "thread/start",
      params: {
        ...sessionOverrides,
        experimentalRawEvents: false,
      },
    });
    expect(request.params).not.toHaveProperty("excludeTurns");
  });

  it("keeps gateway config on a resumed thread and leaves saved permissions alone", () => {
    const request = buildCodexThreadOpenRequest({
      resumeThreadId: "provider-thread",
      sessionOverrides: {
        ...sessionOverrides,
        config: {
          mcp_servers: {
            moss: {
              url: "http://127.0.0.1:9",
              http_headers: { Authorization: "Bearer lease" },
            },
          },
        },
        serviceTier: "fast",
      },
    });

    expect(request).toEqual({
      method: "thread/resume",
      params: {
        threadId: "provider-thread",
        excludeTurns: true,
        model: null,
        cwd: "/tmp/project",
        serviceTier: "fast",
        config: {
          mcp_servers: {
            moss: {
              url: "http://127.0.0.1:9",
              http_headers: { Authorization: "Bearer lease" },
            },
          },
        },
      },
    });
  });

  it("forks a continued thread without rewriting its permission mode", () => {
    const request = buildCodexThreadOpenRequest({
      forkSourceThreadId: "provider-thread",
      sessionOverrides,
    });

    expect(request.method).toBe("thread/fork");
    expect(request.params).not.toHaveProperty("approvalPolicy");
    expect(request.params).not.toHaveProperty("sandbox");
    expect(request.params).toMatchObject({
      threadId: "provider-thread",
      excludeTurns: true,
      cwd: "/tmp/project",
    });
  });

  it("rejects conflicting resume and fork sources", () => {
    expect(() =>
      buildCodexThreadOpenRequest({
        forkSourceThreadId: "fork-source",
        resumeThreadId: "resume-source",
        sessionOverrides,
      }),
    ).toThrow("cannot resume and fork at the same time");
  });
});

describe("resolveCodexThreadOpenMinimumVersion", () => {
  it("keeps fresh starts on their existing floor and merges stricter capability floors", () => {
    expect(
      resolveCodexThreadOpenMinimumVersion({
        runtimeMode: "full-access",
        threadOpenMethod: "thread/start",
      }),
    ).toBeUndefined();
    expect(
      resolveCodexThreadOpenMinimumVersion({
        runtimeMode: "auto",
        threadOpenMethod: "thread/start",
      }),
    ).toBe(MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION);
    for (const threadOpenMethod of ["thread/resume", "thread/fork"] as const) {
      expect(
        resolveCodexThreadOpenMinimumVersion({
          runtimeMode: "full-access",
          threadOpenMethod,
        }),
      ).toBe(MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION);
      expect(resolveCodexThreadOpenMinimumVersion({ runtimeMode: "auto", threadOpenMethod })).toBe(
        MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION,
      );
    }
    expect(
      resolveCodexThreadOpenMinimumVersion({
        runtimeMode: "auto",
        threadOpenMethod: "thread/fork",
        forkThroughTurn: true,
      }),
    ).toBe("0.163.0");
  });
});

describe("shouldWarnCodexFreshStartWithoutResume", () => {
  it("warns only when a previously bound thread is opened with thread/start", () => {
    expect(
      shouldWarnCodexFreshStartWithoutResume({
        threadOpenMethod: "thread/start",
        previouslyBound: true,
      }),
    ).toBe(true);
    expect(
      shouldWarnCodexFreshStartWithoutResume({
        threadOpenMethod: "thread/start",
        previouslyBound: false,
      }),
    ).toBe(false);
    expect(
      shouldWarnCodexFreshStartWithoutResume({
        threadOpenMethod: "thread/resume",
        previouslyBound: true,
      }),
    ).toBe(false);
  });
});

describe("formatCodexThreadResumeError", () => {
  it("explains how to resolve an active writer conflict", () => {
    const formatted = formatCodexThreadResumeError(
      new Error("thread/resume failed: thread external-thread already has an active writer"),
      "external-thread",
    );

    expect(formatted.message).toBe(
      "Codex thread external-thread is open in another Codex client. Close that client before continuing the original thread, or import it as a copy instead.",
    );
  });

  it("preserves unrelated resume errors", () => {
    const original = new Error("thread/resume failed: permission denied");
    expect(formatCodexThreadResumeError(original, "external-thread")).toBe(original);
  });
});

describe("readCodexAccountSnapshot", () => {
  it("disables spark for chatgpt plus accounts", () => {
    expect(
      readCodexAccountSnapshot({
        type: "chatgpt",
        email: "plus@example.com",
        planType: "plus",
      }),
    ).toEqual({
      type: "chatgpt",
      planType: "plus",
      sparkEnabled: false,
    });
  });

  it("keeps spark enabled for api key accounts", () => {
    expect(
      readCodexAccountSnapshot({
        type: "apiKey",
      }),
    ).toEqual({
      type: "apiKey",
      planType: null,
      sparkEnabled: true,
    });
  });
});

describe("resolveCodexModelForAccount", () => {
  it("falls back from spark to default for unsupported chatgpt plans", () => {
    expect(
      resolveCodexModelForAccount("gpt-5.3-codex-spark", {
        type: "chatgpt",
        planType: "plus",
        sparkEnabled: false,
      }),
    ).toBe(DEFAULT_MODEL_BY_PROVIDER.codex);
  });

  it("keeps spark for supported plans", () => {
    expect(
      resolveCodexModelForAccount("gpt-5.3-codex-spark", {
        type: "chatgpt",
        planType: "pro",
        sparkEnabled: true,
      }),
    ).toBe("gpt-5.3-codex-spark");
  });

  it("rejects native resume and fork calls without a pinned continuation generation", async () => {
    const manager = new CodexAppServerManager();
    const root = mkdtempSync(path.join(os.tmpdir(), "moss-codex-unpinned-resume-"));
    try {
      await expect(
        manager.startSession({
          threadId: asThreadId("thread-unpinned-resume"),
          provider: "codex",
          cwd: root,
          runtimeMode: "full-access",
          resumeCursor: { threadId: "provider-thread" },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        }),
      ).rejects.toThrow(/requires a verified continuation source generation/);
      await expect(
        manager.forkThread({
          sourceThreadId: asThreadId("source-unpinned-fork"),
          sourceResumeCursor: { threadId: "provider-source-thread" },
          threadId: asThreadId("target-unpinned-fork"),
          cwd: root,
          runtimeMode: "full-access",
        }),
      ).rejects.toThrow(/fork requires a verified continuation source generation/);
    } finally {
      await manager.stopAll();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("startSession", () => {
  it("selects the signed private model provider on native resume and fork without a fresh fallback", async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-bound-route-"));
    const source = path.join(cwd, "history"),
      privateHome = path.join(cwd, "own");
    mkdirSync(source);
    mkdirSync(privateHome);
    let resumeError: string | undefined;
    const fake = createSyntheticCodexAppServer({
      modelProviderAt: (directory) =>
        directory === canonicalizeCodexHomeIdentityPath(privateHome)
          ? "new-private-provider"
          : "wrong-workspace-provider",
      resumeError: () => resumeError,
    });
    const { manager } = createSyntheticCodexManager(fake);
    const scope = {
      homePath: source,
      shadowHomePath: privateHome,
      accountId: "own",
      runtimeGeneration: "account",
    };
    const options = {
      ...scope,
      credentialFence: issueCodexCredentialFence({ ...scope, assertBindingCurrent: () => {} }),
    };
    const start = (id: string) =>
      manager.startSession({
        threadId: asThreadId(id),
        provider: "codex",
        runtimeMode: "full-access",
        cwd,
        resumeCursor: { threadId: "native-history" },
        expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        providerOptions: { codex: options },
      });
    try {
      const resumed = await start("bound-route");
      expect(resumed.resumeCursor).toEqual({ threadId: "native-history" });
      await manager.stopSession(resumed.threadId);
      await manager.forkThread({
        threadId: asThreadId("bound-fork"),
        sourceThreadId: asThreadId("bound-route"),
        sourceResumeCursor: { threadId: "native-history" },
        expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        runtimeMode: "full-access",
        cwd,
        providerOptions: { codex: options },
      });
      const opens = fake.requests.filter(
        (r) => r.method === "thread/resume" || r.method === "thread/fork",
      );
      expect(opens.map((r) => r.params?.modelProvider)).toEqual([
        "new-private-provider",
        "new-private-provider",
      ]);
      expect(opens[0]?.params).not.toHaveProperty("approvalPolicy");
      expect(opens[0]?.params).not.toHaveProperty("sandbox");
      resumeError = "thread/resume: no rollout found";
      await expect(start("missing-bound-route")).rejects.toThrow(/no rollout found/);
      resumeError =
        "This chat uses model provider “private-old”, which is no longer configured. Restore this provider’s configuration to continue.";
      await expect(start("changed-bound-route")).rejects.toThrow(
        /^该 Codex 原生对话不能使用目标账号的模型提供方。原历史已保留，请用原账号继续。$/,
      );
      resumeError =
        "This chat uses model provider “private-old”, but your organization requires “private-policy”.";
      await expect(start("policy-bound-route")).rejects.toThrow(
        /^当前组织策略不允许这个 Codex 对话切换模型提供方。/,
      );
      expect(fake.requests.some((r) => r.method === "thread/start")).toBe(false);
      const managed = { ...scope, accountId: "moss" };
      const invalid = {
        ...managed,
        credentialFence: issueCodexCredentialFence({ ...managed, assertBindingCurrent: () => {} }),
      };
      const attempts = fake.requests.filter((r) => r.method === "thread/resume").length;
      await expect(
        manager.startSession({
          threadId: asThreadId("wrong-managed-route"),
          provider: "codex",
          runtimeMode: "full-access",
          cwd,
          resumeCursor: { threadId: "native-history" },
          expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
          providerOptions: { codex: invalid },
        }),
      ).rejects.toThrow(/模型提供方与私有配置不符/);
      expect(fake.requests.filter((r) => r.method === "thread/resume")).toHaveLength(attempts);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it("drains registered legacy and shared private scopes without stopping another account or a newer generation", async () => {
    const fake = createSyntheticCodexAppServer();
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-mixed-stop-"));
    const source = path.join(cwd, "source");
    const privateHome = path.join(cwd, "work");
    const otherHome = path.join(cwd, "other");
    for (const dir of [source, privateHome, otherHome]) mkdirSync(dir);
    const env = { MOSS_HOME: path.join(cwd, "runtime") };
    const scoped = (accountId: string, shadowHomePath: string, runtimeGeneration: string) => {
      const options = {
        homePath: source,
        shadowHomePath,
        accountId,
        runtimeGeneration,
        environment: env,
      };
      return {
        ...options,
        credentialFence: issueCodexCredentialFence({ ...options, assertBindingCurrent: () => {} }),
      };
    };
    const old = scoped("work", privateHome, "old");
    const newer = scoped("work", privateHome, "new");
    const other = scoped("other", otherHome, "old");
    const legacy = { homePath: privateHome, accountId: "work", environment: env };
    const authInput = (options?: { homePath?: string; shadowHomePath?: string }) => ({
      homePath: options?.shadowHomePath ?? options?.homePath ?? privateHome,
      env,
    });
    const internals = manager as unknown as {
      processEnvInputForOptions: typeof authInput;
      buildSessionProcessEnv: (options?: Parameters<typeof authInput>[0]) => Promise<unknown>;
    };
    vi.mocked(internals.processEnvInputForOptions).mockImplementation(authInput);
    vi.mocked(internals.buildSessionProcessEnv).mockImplementation(async (options) => {
      const authTracking = prepareCodexAuthTracking(authInput(options));
      return {
        env: {},
        authTracking,
        authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
      };
    });
    teardownProcessTree.mockImplementation(async ({ rootPid }) => {
      const child = fake.children.find((candidate) => candidate.pid === rootPid)!;
      child.exitCode = 0;
      child.emit("exit", 0, null);
      child.stdout.end();
      child.stderr.end();
      child.emit("close", 0, null);
      return { escalated: false, signalErrors: [] };
    });
    const launch = (threadId: string, codex: typeof legacy) =>
      manager.startSession({
        threadId: asThreadId(threadId),
        provider: "codex",
        runtimeMode: "full-access",
        cwd,
        providerOptions: { codex },
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
    try {
      await launch("mixed-legacy", legacy);
      await launch("mixed-shared", old);
      await launch("mixed-newer", newer);
      await launch("mixed-other", other);
      const scopes = manager.listAccountRuntimeScopes({
        homePath: privateHome,
        accountId: "work",
        runtimeGeneration: "old",
      });
      expect(scopes).toHaveLength(2);
      expect(Object.keys(scopes[0]!.options.environment ?? {})).toEqual(["MOSS_HOME"]);
      expect(
        await manager.stopRegisteredAccountScopeAndWait(JSON.parse(JSON.stringify(scopes[0]))),
      ).toEqual([]);
      expect(manager.hasSession(asThreadId("mixed-legacy"))).toBe(true);
      const stopped = await manager.stopRegisteredAccountScopeAndWait(scopes[0]!);
      expect(stopped.map((session) => session.threadId).sort()).toEqual([
        "mixed-legacy",
        "mixed-shared",
      ]);
      expect(fake.children.slice(0, 2).every((child) => child.exitCode === 0)).toBe(true);
      expect(manager.hasSession(asThreadId("mixed-newer"))).toBe(true);
      expect(manager.hasSession(asThreadId("mixed-other"))).toBe(true);
      // The direct signed-ref path is generation-specific as well.
      expect(await manager.stopAccountContextsAndWait(old)).toEqual([]);
      expect(manager.hasSession(asThreadId("mixed-newer"))).toBe(true);
      expect(manager.hasSession(asThreadId("mixed-other"))).toBe(true);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each(["refreshed", "deleted"])(
    "stops the registered ordinary account generation after auth is %s and permits identical re-login",
    async (authChange) => {
      const fake = createSyntheticCodexAppServer();
      const { manager, syntheticAuthInput, teardownProcessTree } =
        createSyntheticCodexManager(fake);
      const internals = manager as unknown as {
        processEnvInputForOptions: () => Parameters<typeof prepareCodexAuthTracking>[0];
      };
      vi.mocked(internals.processEnvInputForOptions).mockReturnValue(syntheticAuthInput);
      teardownProcessTree.mockImplementation(async ({ rootPid }) => {
        const child = fake.children.find((candidate) => candidate.pid === rootPid)!;
        child.exitCode = 0;
        child.emit("exit", 0, null);
        child.stdout.end();
        child.stderr.end();
        child.emit("close", 0, null);
        return { escalated: false, signalErrors: [] };
      });
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-binding-relogin-"));
      const stateDir = path.join(cwd, "state");
      let account: CodexStateBindingAccount = {
        providerInstanceId: "codex_work",
        accountId: "work",
        enabled: true,
        sourceHomePath: path.join(cwd, "source"),
        privateHomePath: path.join(cwd, "private"),
      };
      for (const directory of [stateDir, account.sourceHomePath, account.privateHomePath])
        mkdirSync(directory);
      const authPath = path.join(account.privateHomePath, "auth.json");
      const initialAuth = JSON.stringify({ OPENAI_API_KEY: "synthetic-binding-credential" });
      writeFileSync(authPath, initialAuth, "utf8");
      const owner = {
        providerInstanceId: account.providerInstanceId,
        accountId: account.accountId,
      };
      const registry = await Effect.runPromise(
        makeCodexStateBindingAccess({
          stateDir,
          runtimeHomePath: path.join(cwd, "runtime"),
          readAccount: () => account,
        }).pipe(
          Effect.provide(
            ServerSecretStoreLive.pipe(
              Layer.provide(
                ServerConfig.layerTest(cwd, path.join(cwd, "server"), {
                  stateDir,
                  secretsDir: path.join(stateDir, "secrets"),
                }),
              ),
              Layer.provide(NodeServices.layer),
            ),
          ),
          Effect.scoped,
        ),
      );
      const launch = (
        threadId: string,
        codex: Awaited<ReturnType<typeof registry.register>>["options"],
      ) =>
        manager.startSession({
          threadId: asThreadId(threadId),
          provider: "codex",
          providerInstanceId: "codex_work",
          runtimeMode: "full-access",
          cwd,
          providerOptions: { codex },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        });
      try {
        const original = await registry.register(owner);
        await launch("binding-before-logout", original.options);
        if (authChange === "refreshed")
          writeFileSync(authPath, '{"OPENAI_API_KEY":"synthetic-refreshed"}', "utf8");
        else rmSync(authPath);
        account = { ...account, enabled: false };
        const stopped = registry.restoreStop({
          ...owner,
          reference: original.reference,
          expectedReference: original.reference,
        })!;
        expect(stopped.options.runtimeGeneration).toBe(original.options.runtimeGeneration);
        const sessions = await manager.stopAccountContextsAndWait(stopped.options);
        expect(sessions.map((session) => session.threadId)).toEqual(["binding-before-logout"]);
        expect(fake.children[0]?.exitCode).toBe(0);
        expect(manager.hasSession(asThreadId("binding-before-logout"))).toBe(false);
        await expect(launch("binding-old-revoked", stopped.options)).rejects.toThrow(
          /runtime generation was revoked/,
        );
        if (authChange === "refreshed") rmSync(authPath);
        writeFileSync(authPath, initialAuth, "utf8");
        account = { ...account, enabled: true };
        const renewed = (await registry.renew({
          ...owner,
          reference: original.reference,
          expectedReference: original.reference,
        }))!;
        expect(renewed.options.runtimeGeneration).not.toBe(original.options.runtimeGeneration);
        expect(renewed.sourceGeneration).toBe(original.sourceGeneration);
        expect((await launch("binding-after-identical-login", renewed.options)).status).toBe(
          "ready",
        );
      } finally {
        await manager.stopAll();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it.each([true, false])(
    "keeps credential shutdown private only with a server binding (%s)",
    async (verified) => {
      const fake = createSyntheticCodexAppServer();
      const { manager, syntheticAuthInput, teardownProcessTree } =
        createSyntheticCodexManager(fake);
      const internals = manager as unknown as {
        processEnvInputForOptions: () => Parameters<typeof prepareCodexAuthTracking>[0];
      };
      vi.mocked(internals.processEnvInputForOptions).mockReturnValue(syntheticAuthInput);
      teardownProcessTree.mockImplementation(async ({ rootPid }) => {
        const child = fake.children.find((candidate) => candidate.pid === rootPid)!;
        child.exitCode = 0;
        child.emit("exit", 0, null);
        child.stdout.end();
        child.stderr.end();
        child.emit("close", 0, null);
        return { escalated: false, signalErrors: [] };
      });
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-credential-stop-"));
      const source = path.join(cwd, "source");
      mkdirSync(source);
      const binding = (accountId: string) => {
        const shadowHomePath = path.join(cwd, accountId);
        mkdirSync(shadowHomePath);
        const options = {
          homePath: source,
          shadowHomePath,
          accountId,
          runtimeGeneration: "generation-1",
          environment: { MOSS_HOME: path.join(cwd, "runtime") },
        };
        return {
          ...options,
          ...(verified
            ? {
                credentialFence: issueCodexCredentialFence({
                  ...options,
                  assertBindingCurrent: () => {},
                }),
              }
            : {}),
        };
      };
      const moss = binding("moss");
      const own = binding("own");
      const launch = (threadId: string, codex: typeof moss) =>
        manager.startSession({
          threadId: asThreadId(threadId),
          provider: "codex",
          runtimeMode: "full-access",
          cwd,
          providerOptions: { codex },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        });
      try {
        await launch("credential-moss", moss);
        await launch("credential-own", own);
        const stopped = await manager.stopAccountContextsAndWait(moss);
        expect(stopped.map((session) => session.threadId).sort()).toEqual(
          verified ? ["credential-moss"] : ["credential-moss", "credential-own"],
        );
        expect(manager.hasSession(asThreadId("credential-own"))).toBe(verified);
        await expect(launch("credential-moss-revoked", moss)).rejects.toThrow(
          /runtime generation was revoked/,
        );
        const { credentialFence: _fence, ...withoutCapability } = moss;
        await expect(
          launch("credential-moss-dropped-capability", withoutCapability),
        ).rejects.toThrow(/runtime generation was revoked/);
        if (verified) {
          expect((await launch("credential-own-after-stop", own)).status).toBe("ready");
        } else {
          await expect(launch("credential-own-after-stop", own)).rejects.toThrow(
            /runtime generation was revoked/,
          );
        }
      } finally {
        await manager.stopAll();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it("preserves the server-issued generation for Moss session startup and keeps revocation authoritative", async () => {
    const fake = createSyntheticCodexAppServer();
    const { manager, syntheticAuthInput, teardownProcessTree } = createSyntheticCodexManager(fake);
    teardownProcessTree.mockImplementation(async () => {
      for (const child of fake.children) {
        child.emit("exit", 0, null);
      }
      return { escalated: false, signalErrors: [] };
    });
    const authInput = manager as unknown as {
      processEnvInputForOptions: () => Parameters<typeof prepareCodexAuthTracking>[0];
    };
    // Match the synthetic child environment for freshness checks as well as
    // startup; a synthetic CLI has no physical Windows managed-home grant.
    vi.mocked(authInput.processEnvInputForOptions).mockReturnValue(syntheticAuthInput);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-start-runtime-generation-"));
    const codex = {
      homePath: cwd,
      accountId: "moss",
      runtimeGeneration: "server-runtime-generation-1",
    };
    try {
      const session = await manager.startSession({
        threadId: asThreadId("moss-runtime-generation-start"),
        provider: "codex",
        runtimeMode: "full-access",
        cwd,
        providerOptions: { codex },
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
      expect(session.status).toBe("ready");
      await manager.stopAccountContextsAndWait(codex);
      await expect(
        manager.startSession({
          threadId: asThreadId("moss-revoked-runtime-generation-start"),
          provider: "codex",
          runtimeMode: "full-access",
          cwd,
          providerOptions: { codex },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        }),
      ).rejects.toThrow(/runtime generation was revoked/u);
      await expect(
        manager.startSession({
          threadId: asThreadId("moss-missing-runtime-generation-start"),
          provider: "codex",
          runtimeMode: "full-access",
          cwd,
          providerOptions: { codex: { homePath: cwd, accountId: "moss" } },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        }),
      ).rejects.toThrow(/requires a server-issued runtime generation/u);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("resumes a synthetic large-history thread across restart without replay or payload exposure", async () => {
    const fake = createSyntheticCodexAppServer();
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-large-resume-"));
    const beforeFingerprint = fake.historyFingerprint();
    const beforeTranscript = fake.transcriptSnapshot();
    const first = createSyntheticCodexManager(fake);
    const second = createSyntheticCodexManager(fake);
    const eventMessages: string[] = [];
    first.manager.on("event", (event) => {
      if (event.message) eventMessages.push(event.message);
    });
    second.manager.on("event", (event) => {
      if (event.message) eventMessages.push(event.message);
    });

    try {
      const fullHistoryFrame = fake.buildFullHistoryFrame(99, "provider-thread");
      expect(fullHistoryFrame).toHaveLength(16_842_744);
      expect(() => new CodexJsonlFramer().push(fullHistoryFrame)).toThrowError(
        expect.objectContaining({
          reason: "frame-too-large",
          observedBytes: 16_842_743,
          maxBytes: 16_777_216,
        }),
      );
      const firstSession = await first.manager.startSession({
        threadId: asThreadId("thread-synthetic-restart"),
        provider: "codex",
        runtimeMode: "full-access",
        cwd,
        resumeCursor: { threadId: "provider-thread" },
        expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
      expect(firstSession).toMatchObject({
        status: "ready",
        resumeCursor: { threadId: "provider-thread" },
      });
      await first.manager.sendTurn({
        threadId: firstSession.threadId,
        input: "Unfinished original turn",
      });
      await first.manager.stopSession(firstSession.threadId);

      const resumedSession = await second.manager.startSession({
        threadId: asThreadId("thread-synthetic-restart"),
        provider: "codex",
        runtimeMode: "full-access",
        cwd,
        resumeCursor: firstSession.resumeCursor,
        expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
      expect(resumedSession).toMatchObject({
        status: "ready",
        resumeCursor: { threadId: "provider-thread" },
      });
      expect(resumedSession.lastError).toBeUndefined();
      await second.manager.sendTurn({
        threadId: resumedSession.threadId,
        input: "Follow-up after restart",
      });

      const initializeRequests = fake.requests.filter((request) => request.method === "initialize");
      expect(initializeRequests).toHaveLength(2);
      for (const request of initializeRequests) {
        expect(request.params).toMatchObject({ capabilities: { experimentalApi: true } });
      }
      const historicalRequests = fake.requests.filter(
        (request) => request.method === "thread/resume",
      );
      expect(historicalRequests).toHaveLength(2);
      expect(historicalRequests.every((request) => request.params?.excludeTurns === true)).toBe(
        true,
      );
      expect(fake.requests.filter((request) => request.method === "thread/start")).toEqual([]);
      const turnRequests = fake.requests.filter((request) => request.method === "turn/start");
      expect(turnRequests).toHaveLength(2);
      const serializedTurns = JSON.stringify(turnRequests);
      expect(serializedTurns.match(/Unfinished original turn/g)).toHaveLength(1);
      expect(serializedTurns.match(/Follow-up after restart/g)).toHaveLength(1);
      expect(fake.oversizedResponseCount).toBe(0);
      expect(fake.historicalResponses).toHaveLength(2);
      expect(fake.historicalResponses.every((response) => !("turns" in response.thread))).toBe(
        true,
      );
      expect(
        Buffer.byteLength(JSON.stringify({ id: 1, result: fake.historicalResponses[0] }) + "\n"),
      ).toBeLessThan(16_777_216);
      expect(fake.historyFingerprint()).toBe(beforeFingerprint);
      expect(fake.transcriptSnapshot()).toEqual(beforeTranscript);
      expect(fake.transcriptSnapshot().map((entry) => entry.role)).toEqual(["user", "assistant"]);
      expect(eventMessages.join("\n")).not.toContain(fake.historySentinel);
      expect(JSON.stringify(fake.requests)).not.toContain(fake.historySentinel);
      expect(first.teardownProcessTree).toHaveBeenCalledTimes(1);
    } finally {
      await first.manager.stopAll();
      await second.manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("forks a synthetic large-history thread with a metadata-only response", async () => {
    const fake = createSyntheticCodexAppServer();
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-large-fork-"));
    const { manager } = createSyntheticCodexManager(fake);

    try {
      const session = await manager.startSession({
        threadId: asThreadId("thread-synthetic-fork"),
        provider: "codex",
        runtimeMode: "auto",
        cwd,
        forkSourceResumeCursor: { threadId: "provider-source-thread" },
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });

      expect(session).toMatchObject({
        status: "ready",
        resumeCursor: { threadId: "provider-source-thread-forked" },
      });
      expect(fake.requests.filter((request) => request.method === "thread/fork")).toEqual([
        expect.objectContaining({
          params: expect.objectContaining({
            threadId: "provider-source-thread",
            excludeTurns: true,
          }),
        }),
      ]);
      expect(fake.oversizedResponseCount).toBe(0);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("keeps the oversized resume error primary through start failure, exit, and repeated stop", async () => {
    const fake = createSyntheticCodexAppServer({ forceFullHistoryResponse: true });
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-root-cause-"));
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
    const events: Array<{ kind: string; method: string; message?: string }> = [];
    manager.on("event", (event) => {
      events.push({
        kind: event.kind,
        method: event.method,
        ...(event.message ? { message: event.message } : {}),
      });
    });
    const expectedMessage =
      "Codex app-server JSONL frame exceeded its byte limit (16842743/16777216). Operation: thread/resume.";

    try {
      const startError = await manager
        .startSession({
          threadId: asThreadId("thread-synthetic-root-cause"),
          provider: "codex",
          runtimeMode: "full-access",
          cwd,
          resumeCursor: { threadId: "provider-thread" },
          expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        })
        .catch((error: unknown) => error);
      expect(startError).toBeInstanceOf(Error);
      expect(startError).toMatchObject({
        message: expectedMessage,
        cause: expect.objectContaining({
          message: "Codex app-server JSONL frame exceeded its byte limit (16842743/16777216).",
        }),
      });

      const errorSurface: string[] = [];
      const seenErrors = new Set<Error>();
      let currentError: unknown = startError;
      while (currentError instanceof Error && !seenErrors.has(currentError)) {
        seenErrors.add(currentError);
        errorSurface.push(currentError.message);
        currentError = currentError.cause;
      }
      expect(errorSurface.join("\n")).not.toContain(fake.historySentinel);

      expect(fake.oversizedResponseCount).toBe(1);
      expect(events.filter((event) => event.kind === "error")).toEqual([
        {
          kind: "error",
          method: "protocol/transportError",
          message: expectedMessage,
        },
      ]);
      expect(events.some((event) => event.message?.includes("Session stopped before"))).toBe(false);
      expect(events.map((event) => event.message).join("\n")).not.toContain(fake.historySentinel);
      expect(teardownProcessTree).toHaveBeenCalledTimes(1);
      expect(manager.hasSession(asThreadId("thread-synthetic-root-cause"))).toBe(false);

      fake.children[0]?.emit("exit", 1, null);
      await manager.stopSession(asThreadId("thread-synthetic-root-cause"));
      expect(events.filter((event) => event.kind === "error")).toHaveLength(1);
      expect(teardownProcessTree).toHaveBeenCalledTimes(1);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("keeps failed fork cleanup visible after an oversized historical response", async () => {
    const fake = createSyntheticCodexAppServer({ forceFullHistoryResponse: true });
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-fork-cleanup-"));
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
    const threadId = asThreadId("thread-synthetic-fork-cleanup");
    teardownProcessTree
      .mockRejectedValueOnce(new Error("rootExited=false; surviving fork process remains"))
      .mockResolvedValueOnce({
        escalated: true,
        signalErrors: [],
      });

    try {
      const error = await manager
        .forkThread({
          sourceThreadId: asThreadId("thread-synthetic-fork-source"),
          sourceResumeCursor: { threadId: "provider-source-thread" },
          threadId,
          runtimeMode: "full-access",
          cwd,
          expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        })
        .catch((error: unknown) => error);

      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({
        message: expect.stringContaining("Failed to prove Codex app-server process-tree exit"),
      });
      expect(fake.oversizedResponseCount).toBe(1);
      expect(manager.hasSession(threadId)).toBe(false);
      expect(
        (
          manager as unknown as {
            sessions: Map<ThreadId, { terminalFailure?: { message: string } }>;
          }
        ).sessions.get(threadId)?.terminalFailure?.message,
      ).toBe(
        "Codex app-server JSONL frame exceeded its byte limit (16842743/16777216). Operation: thread/fork.",
      );
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
    expect(teardownProcessTree).toHaveBeenCalledTimes(2);
  });

  it("emits session/started after any successful thread open", () => {
    const manager = new CodexAppServerManager();
    const methods: string[] = [];
    manager.on("event", (event) => {
      methods.push(event.method);
    });
    const context = {
      session: {
        provider: "codex" as const,
        status: "connecting" as const,
        threadId: asThreadId("thread-1"),
        runtimeMode: "full-access" as const,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        resumeCursor: undefined as unknown,
      },
    };

    for (const threadOpenMethod of ["thread/start", "thread/resume", "thread/fork"] as const) {
      methods.length = 0;
      (
        manager as unknown as {
          markSessionReadyAfterThreadOpen: (
            context: unknown,
            input: { threadOpenMethod: string; providerThreadId: string },
          ) => void;
        }
      ).markSessionReadyAfterThreadOpen(context, {
        threadOpenMethod,
        providerThreadId: "native-thread-1",
      });
      expect(methods).toEqual(["session/threadOpenResolved", "session/ready", "session/started"]);
      expect(context.session.status).toBe("ready");
      expect(context.session.resumeCursor).toEqual({ threadId: "native-thread-1" });
    }
  });

  it("inspects session options without invoking lifecycle listing", () => {
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-read-only-inspection");
    const session = {
      provider: "codex" as const,
      status: "ready" as const,
      threadId,
      runtimeMode: "full-access" as const,
      providerInstanceId: "codex_work",
      createdAt: "2026-07-11T00:00:00.000Z",
      updatedAt: "2026-07-11T00:00:00.000Z",
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, {
      session,
      codexOptions: { homePath: "/tmp/codex-work", accountId: "work" },
    });

    expect(manager.inspectSessions()).toEqual([
      {
        session,
        codexOptions: { homePath: "/tmp/codex-work", accountId: "work" },
      },
    ]);
  });

  it("omits stale-auth session homes from read-only inspection", () => {
    const authHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-auth-inspection-"));
    const authPath = path.join(authHome, "auth.json");
    writeFileSync(
      authPath,
      '{"auth_mode":"chatgpt","tokens":{"account_id":"workspace-first"}}',
      "utf8",
    );
    const codexOptions = { homePath: authHome, accountId: "work" };
    const authTracking = prepareCodexAuthTracking(codexOptions);
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-stale-auth-inspection");
    const session = {
      provider: "codex" as const,
      status: "ready" as const,
      threadId,
      runtimeMode: "full-access" as const,
      providerInstanceId: "codex_work",
      createdAt: "2026-07-11T00:00:00.000Z",
      updatedAt: "2026-07-11T00:00:00.000Z",
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, {
      session,
      codexOptions,
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });

    try {
      writeFileSync(
        authPath,
        '{"auth_mode":"chatgpt","tokens":{"account_id":"workspace-second"}}',
        "utf8",
      );
      expect(manager.inspectSessions()).toEqual([]);
    } finally {
      rmSync(authHome, { recursive: true, force: true });
    }
  });

  it("retains inspected session homes across same-account token rotation", () => {
    const authHome = mkdtempSync(path.join(os.tmpdir(), "moss-codex-auth-rotation-"));
    const authPath = path.join(authHome, "auth.json");
    const auth = (accessToken: string) =>
      JSON.stringify({
        auth_mode: "chatgpt",
        tokens: { account_id: "workspace-stable", access_token: accessToken },
      });
    writeFileSync(authPath, auth("access-1"), "utf8");
    const codexOptions = { homePath: authHome, accountId: "work" };
    const authTracking = prepareCodexAuthTracking(codexOptions);
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-same-auth-inspection");
    const session = {
      provider: "codex" as const,
      status: "ready" as const,
      threadId,
      runtimeMode: "full-access" as const,
      createdAt: "2026-07-11T00:00:00.000Z",
      updatedAt: "2026-07-11T00:00:00.000Z",
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, {
      session,
      codexOptions,
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });

    try {
      writeFileSync(authPath, auth("access-2"), "utf8");
      expect(manager.inspectSessions()).toEqual([{ session, codexOptions }]);
    } finally {
      rmSync(authHome, { recursive: true, force: true });
    }
  });

  it("fails session start with missing-cwd guidance instead of missing Codex CLI", async () => {
    const manager = new CodexAppServerManager();
    const events: Array<{ method: string; kind: string; message?: string }> = [];
    manager.on("event", (event) => {
      events.push({
        method: event.method,
        kind: event.kind,
        ...(event.message ? { message: event.message } : {}),
      });
    });
    const missingCwd = path.join(
      os.tmpdir(),
      `moss-missing-session-cwd-${randomUUID()}`,
      "old-project",
    );

    try {
      await expect(
        manager.startSession({
          threadId: asThreadId("thread-missing-cwd"),
          provider: "codex",
          runtimeMode: "full-access",
          cwd: missingCwd,
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
          providerOptions: {
            codex: {
              binaryPath: process.execPath,
            },
          },
        }),
      ).rejects.toThrow(formatMissingCodexWorkingDirectoryError(missingCwd));
      expect(events).toEqual([
        {
          method: "session/startFailed",
          kind: "error",
          message: formatMissingCodexWorkingDirectoryError(missingCwd),
        },
      ]);
      expect(events[0]?.message).not.toMatch(/not installed|not executable/i);
    } finally {
      await manager.stopAll();
    }
  });

  it("requires a Codex CLI version with AI approval-review support for auto mode", async () => {
    const manager = new CodexAppServerManager();
    const versionCheck = vi
      .spyOn(
        manager as unknown as {
          assertSupportedCodexCliVersion: (input: {
            binaryPath: string;
            cwd: string;
            homePath?: string;
            minimumVersion?: string;
          }) => void;
        },
        "assertSupportedCodexCliVersion",
      )
      .mockImplementation((input) => {
        expect(input.minimumVersion).toBe(MINIMUM_CODEX_AUTO_REVIEW_CLI_VERSION);
        throw new Error("Codex Auto version gate");
      });

    try {
      await expect(
        manager.startSession({
          threadId: asThreadId("thread-auto-version"),
          provider: "codex",
          runtimeMode: "auto",
          cwd: process.cwd(),
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        }),
      ).rejects.toThrow("Codex Auto version gate");
      expect(versionCheck).toHaveBeenCalledTimes(1);
    } finally {
      versionCheck.mockRestore();
      await manager.stopAll();
    }
  });

  it("requires excludeTurns support before spawning a resumed Codex session", async () => {
    const spawnAppServer = vi.fn(() => {
      throw new Error("Version gate must run before spawning Codex");
    });
    const manager = new CodexAppServerManager(undefined, { spawnAppServer });
    const versionCheck = vi
      .spyOn(
        manager as unknown as {
          assertSupportedCodexCliVersion: (input: {
            binaryPath: string;
            cwd: string;
            homePath?: string;
            minimumVersion?: string;
            minimumVersionRequirement?: string;
          }) => void;
        },
        "assertSupportedCodexCliVersion",
      )
      .mockImplementation((input) => {
        expect(input.minimumVersion).toBe(MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION);
        expect(input.minimumVersionRequirement).toMatch(/resume|fork/i);
        throw new Error("Codex excludeTurns version gate");
      });

    try {
      await expect(
        manager.startSession({
          threadId: asThreadId("thread-resume-version"),
          provider: "codex",
          runtimeMode: "full-access",
          resumeCursor: { threadId: "provider-thread" },
          // The version gate runs before the pinned generation is verified.
          expectedCodexContinuationGeneration: "00000000-0000-4000-8000-000000000000",
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        }),
      ).rejects.toThrow("Codex excludeTurns version gate");
      expect(versionCheck).toHaveBeenCalledTimes(1);
      expect(spawnAppServer).not.toHaveBeenCalled();
    } finally {
      versionCheck.mockRestore();
      await manager.stopAll();
    }
  });

  it("requires excludeTurns support before spawning a forked Codex session", async () => {
    const spawnAppServer = vi.fn(() => {
      throw new Error("Version gate must run before spawning Codex");
    });
    const manager = new CodexAppServerManager(undefined, { spawnAppServer });
    const versionCheck = vi
      .spyOn(
        manager as unknown as {
          assertSupportedCodexCliVersion: (input: {
            binaryPath: string;
            cwd: string;
            homePath?: string;
            minimumVersion?: string;
            minimumVersionRequirement?: string;
          }) => void;
        },
        "assertSupportedCodexCliVersion",
      )
      .mockImplementation((input) => {
        expect(input.minimumVersion).toBe(MINIMUM_CODEX_EXCLUDE_TURNS_CLI_VERSION);
        expect(input.minimumVersionRequirement).toMatch(/resume|fork/i);
        throw new Error("Codex fork excludeTurns version gate");
      });

    try {
      await expect(
        manager.forkThread({
          sourceThreadId: asThreadId("source-thread"),
          sourceResumeCursor: { threadId: "provider-source-thread" },
          threadId: asThreadId("thread-fork-version"),
          runtimeMode: "full-access",
          // The version gate runs before the pinned generation is verified.
          expectedCodexContinuationGeneration: "00000000-0000-4000-8000-000000000000",
        }),
      ).rejects.toThrow("Codex fork excludeTurns version gate");
      expect(versionCheck).toHaveBeenCalledTimes(1);
      expect(spawnAppServer).not.toHaveBeenCalled();
    } finally {
      versionCheck.mockRestore();
      await manager.stopAll();
    }
  });
});

describe("startup that a slow Codex holds", () => {
  const start = (manager: CodexAppServerManager, threadId: string, cwd: string) =>
    manager.startSession({
      threadId: asThreadId(threadId),
      provider: "codex",
      runtimeMode: "full-access",
      cwd,
      agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
    });

  it("opens the thread when requests the start can do without never answer", async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-optional-start-"));
    const fake = createSyntheticCodexAppServer({
      unanswered: new Set(["skills/extraRoots/set", "account/read"]),
    });
    const { manager } = createSyntheticCodexManager(fake, undefined, undefined, {
      mossSkillsDir: path.join(cwd, "skills"),
      startupOptionalRequestTimeoutMs: 40,
    });
    try {
      const startedAt = Date.now();
      const session = await start(manager, "optional-unanswered", cwd);
      expect(Date.now() - startedAt).toBeLessThan(5_000);
      expect(session.resumeCursor).toEqual({ threadId: "fresh-provider-thread" });
      expect(fake.requests.map((request) => request.method)).toEqual(
        expect.arrayContaining(["skills/extraRoots/set", "account/read", "thread/start"]),
      );
      expect(manager.describePendingStartup(asThreadId("optional-unanswered"))).toBeUndefined();
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("says a start is still loading the Codex data folder while initialize has no answer", async () => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-pending-start-"));
    const fake = createSyntheticCodexAppServer({ unanswered: new Set(["initialize"]) });
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
    const internals = manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> };
    const authTracking = prepareCodexAuthTracking({ env: {}, homePath: cwd });
    vi.mocked(internals.buildSessionProcessEnv).mockResolvedValueOnce({
      env: { CODEX_HOME: "E:\Codex\home" },
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });
    teardownProcessTree.mockImplementation(async ({ rootPid }) => {
      const child = fake.children.find((candidate) => candidate.pid === rootPid)!;
      child.exitCode = 1;
      child.emit("exit", 1, null);
      child.stdout.end();
      child.stderr.end();
      child.emit("close", 1, null);
      return { escalated: false, signalErrors: [] };
    });
    const threadId = asThreadId("initialize-unanswered");
    const started = start(manager, threadId, cwd).then(
      () => "started",
      (error: unknown) => error,
    );
    try {
      await vi.waitFor(() =>
        expect(fake.requests.some((request) => request.method === "initialize")).toBe(true),
      );
      const pending = manager.describePendingStartup(threadId);
      expect(pending).toMatchObject({ step: "initialize", homePath: "E:\Codex\home" });
      expect(formatCodexPendingStartup(pending!)).toMatch(
        /^Codex was still loading its data folder \(E:\Codex\home\) after \d+ s\.$/,
      );
      expect(fake.requests.some((request) => request.method === "thread/start")).toBe(false);
      await manager.stopSession(threadId);
      expect(await started).toBeInstanceOf(Error);
      expect(manager.describePendingStartup(threadId)).toBeUndefined();
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("words a pending thread open apart from loading", () => {
    expect(formatCodexPendingStartup({ step: "thread-open", elapsedMs: 61_400 })).toBe(
      "Codex was still opening the conversation in its data folder after 61 s.",
    );
    expect(
      formatCodexPendingStartup({ step: "launch", elapsedMs: 2_000, homePath: "/home/a/.codex" }),
    ).toBe("Codex was still loading its data folder (/home/a/.codex) after 2 s.");
  });
});

describe("sendTurn", () => {
  it("drops a failed empty turn and carries its message when the model changes (L-012)", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    Object.assign(context, { lastTurnFailed: true });
    const failedMessage = { type: "text", text: "first try", text_elements: [] };
    sendRequest.mockImplementation(async (...args: unknown[]) =>
      args[1] === "thread/turns/list"
        ? {
            data: [
              {
                id: "failed_turn",
                status: "failed",
                items: [{ type: "userMessage", id: "m1", content: [failedMessage] }],
              },
            ],
          }
        : { turn: { id: "turn_1" } },
    );

    await manager.sendTurn({ threadId: asThreadId("thread_1"), input: "again", model: "gpt-5.5" });

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/revert", {
      threadId: "thread_1",
      beforeTurnId: "failed_turn",
    });
    expect(sendRequest).toHaveBeenLastCalledWith(
      context,
      "turn/start",
      expect.objectContaining({
        input: [failedMessage, { type: "text", text: "again", text_elements: [] }],
        model: "gpt-5.5",
      }),
    );
  });

  it("keeps a failed turn that produced output when the model changes", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    Object.assign(context, { lastTurnFailed: true });
    sendRequest.mockImplementation(async (...args: unknown[]) =>
      args[1] === "thread/turns/list"
        ? {
            data: [
              {
                id: "failed_turn",
                status: "failed",
                items: [
                  { type: "userMessage", id: "m1", content: [] },
                  { type: "agentMessage", id: "a1", text: "partial" },
                ],
              },
            ],
          }
        : { turn: { id: "turn_1" } },
    );

    await manager.sendTurn({ threadId: asThreadId("thread_1"), input: "again", model: "gpt-5.5" });

    expect(sendRequest.mock.calls.some((call) => call[1] === "thread/revert")).toBe(false);
  });

  it("keeps collaboration receiver routing for live children across a new turn", async () => {
    const { manager, context } = createSendTurnHarness();
    context.collabReceiverTurns.set("live-child", "old-turn");
    context.collabReceiverParents.set("live-child", "thread_1");

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Start the next turn",
    });

    expect(context.collabReceiverTurns.get("live-child")).toBe("old-turn");
    expect(context.collabReceiverParents.get("live-child")).toBe("thread_1");
  });

  it("sends text and image user input items to turn/start", async () => {
    const { manager, context, requireSession, sendRequest, updateSession } =
      createSendTurnHarness();

    const result = await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Inspect this image",
      attachments: [
        {
          type: "image",
          url: "data:image/png;base64,AAAA",
        },
      ],
      model: "gpt-5.3",
      serviceTier: "fast",
      effort: "high",
    });

    expect(result).toEqual({
      threadId: "thread_1",
      turnId: "turn_1",
      resumeCursor: { threadId: "thread_1" },
    });
    expect(requireSession).toHaveBeenCalledWith("thread_1");
    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...fullAccessTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Inspect this image",
          text_elements: [],
        },
        {
          type: "image",
          url: "data:image/png;base64,AAAA",
        },
      ],
      model: "gpt-5.3-codex",
      serviceTier: "fast",
      effort: "high",
    });
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "running",
      activeTurnId: "turn_1",
      model: "gpt-5.3-codex",
      resumeCursor: { threadId: "thread_1" },
    });
  });

  it("uses approval-required Codex overrides on turn/start", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness("approval-required");

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Check this before changing files",
    });

    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...approvalRequiredTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Check this before changing files",
          text_elements: [],
        },
      ],
      model: "gpt-5.3-codex",
    });
  });

  it("routes Codex approvals through the AI reviewer in auto mode", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness("auto");

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Make the routine workspace changes",
    });

    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...autoTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Make the routine workspace changes",
          text_elements: [],
        },
      ],
      model: "gpt-5.3-codex",
    });
  });

  it("leaves continued-thread permissions on the Codex server", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness("approval-required");
    context.serverAuthoritativePermissions = true;

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Continue with the grants already saved on this thread",
    });

    const params = sendRequest.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(params).not.toHaveProperty("approvalPolicy");
    expect(params).not.toHaveProperty("approvalsReviewer");
    expect(params).not.toHaveProperty("sandboxPolicy");
  });

  it("still applies an explicit always-allow override on a continued thread", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness("approval-required");
    context.serverAuthoritativePermissions = true;
    context.sessionApprovalOverride = fullAccessTurnOverrides;

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Allow the rest of this session",
    });

    expect(sendRequest).toHaveBeenCalledWith(
      context,
      "turn/start",
      expect.objectContaining(fullAccessTurnOverrides),
    );
  });

  it("grants a multi-folder project's extra folders as workspace-write roots", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness("auto");
    Object.assign(context, { additionalDirectories: ["/repos/api", "/repos/shared"] });

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Update the API and its callers",
    });

    expect(sendRequest).toHaveBeenCalledWith(
      context,
      "turn/start",
      expect.objectContaining({
        sandboxPolicy: { type: "workspaceWrite", writableRoots: ["/repos/api", "/repos/shared"] },
      }),
    );
  });

  it("maps Debug to native default collaboration while preserving full-access overrides", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Investigate the crash",
      interactionMode: "debug",
    });

    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...fullAccessTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Investigate the crash",
          text_elements: [],
        },
      ],
      model: "gpt-5.3-codex",
      collaborationMode: {
        mode: "default",
        settings: {
          model: "gpt-5.3-codex",
          reasoning_effort: "medium",
          developer_instructions: CODEX_DEFAULT_MODE_DEVELOPER_INSTRUCTIONS,
        },
      },
    });
  });

  it.each([
    { accountId: "moss", expected: "use moss_media_generate directly" },
    { accountId: "personal", expected: "prefer Codex's native image generation" },
  ])(
    "routes an ordinary image using the selected Codex account $accountId",
    async ({ accountId, expected }) => {
      const { manager, context, sendRequest } = createSendTurnHarness();
      Object.assign(context, { codexOptions: { accountId } });
      await manager.sendTurn({
        threadId: asThreadId("thread_1"),
        input: "生成一个小猫的图片",
        interactionMode: "default",
      });
      expect(sendRequest).toHaveBeenCalledWith(
        context,
        "turn/start",
        expect.objectContaining({
          collaborationMode: expect.objectContaining({
            settings: expect.objectContaining({
              developer_instructions: expect.stringContaining(expected),
            }),
          }),
        }),
      );
    },
  );

  it("keeps the session model when interaction mode is set without an explicit model", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    context.session.model = "gpt-5.2-codex";

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Plan this with my current session model",
      interactionMode: "plan",
    });

    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...fullAccessTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Plan this with my current session model",
          text_elements: [],
        },
      ],
      model: "gpt-5.2-codex",
      collaborationMode: {
        mode: "plan",
        settings: {
          model: "gpt-5.2-codex",
          reasoning_effort: "medium",
          developer_instructions: CODEX_PLAN_MODE_DEVELOPER_INSTRUCTIONS,
        },
      },
    });
  });

  it("starts a fresh turn even when the session currently reports running", async () => {
    const { manager, context, sendRequest, updateSession } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_active";
    sendRequest.mockResolvedValueOnce({
      turn: { id: "turn_next" },
    });

    const result = await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Focus on the failing tests first",
      attachments: [
        {
          type: "image",
          url: "data:image/png;base64,AAAA",
        },
      ],
      model: "gpt-5.4",
      serviceTier: "fast",
      effort: "high",
      interactionMode: "plan",
    });

    expect(result).toEqual({
      threadId: "thread_1",
      turnId: "turn_next",
      resumeCursor: { threadId: "thread_1" },
    });
    expect(sendRequest).toHaveBeenCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...fullAccessTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Focus on the failing tests first",
          text_elements: [],
        },
        {
          type: "image",
          url: "data:image/png;base64,AAAA",
        },
      ],
      model: "gpt-5.4",
      serviceTier: "fast",
      effort: "high",
      collaborationMode: {
        mode: "plan",
        settings: {
          model: "gpt-5.4",
          reasoning_effort: "high",
          developer_instructions: CODEX_PLAN_MODE_DEVELOPER_INSTRUCTIONS,
        },
      },
    });
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "running",
      activeTurnId: "turn_next",
      model: "gpt-5.4",
      resumeCursor: { threadId: "thread_1" },
    });
  });

  it("rejects empty turn input", async () => {
    const { manager } = createSendTurnHarness();

    await expect(
      manager.sendTurn({
        threadId: asThreadId("thread_1"),
      }),
    ).rejects.toThrow("Turn input must include text or attachments.");
  });

  it("disables reasoning summaries for Codex Spark", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Inspect the repository",
      model: "gpt-5.3-codex-spark",
    });

    expect(sendRequest).toHaveBeenCalledWith(
      context,
      "turn/start",
      expect.objectContaining({
        model: "gpt-5.3-codex-spark",
        summary: "none",
      }),
    );
  });
});

describe("steerTurn", () => {
  it("steers the active Codex turn when the session is already running", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_active";
    context.collabReceiverTurns.set("child_provider_1", "turn_active");
    sendRequest.mockResolvedValueOnce({
      turnId: "turn_active",
    });

    const result = await manager.steerTurn({
      threadId: asThreadId("thread_1"),
      input: "Keep going",
    });

    expect(result).toEqual({
      threadId: "thread_1",
      turnId: "turn_active",
      resumeCursor: { threadId: "thread_1" },
    });
    expect(sendRequest).toHaveBeenCalledWith(context, "turn/steer", {
      threadId: "thread_1",
      input: [
        {
          type: "text",
          text: "Keep going",
          text_elements: [],
        },
      ],
      expectedTurnId: "turn_active",
    });
    expect(context.collabReceiverTurns.get("child_provider_1")).toBe("turn_active");
  });

  it("requires turn/steer to return the active turn id", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_active";
    sendRequest.mockResolvedValueOnce({});

    await expect(
      manager.steerTurn({
        threadId: asThreadId("thread_1"),
        input: "Keep going",
      }),
    ).rejects.toThrow("turn/steer response did not include a turn id.");
  });

  it("retries turn/steer once when Codex reports turnId drift", async () => {
    const { manager, context, sendRequest, updateSession } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_stale";
    sendRequest
      .mockRejectedValueOnce(
        new Error("expectedTurnId mismatch: expected turn_stale, actual turn_drifted_2"),
      )
      .mockResolvedValueOnce({
        turnId: "turn_drifted_2",
      });

    const result = await manager.steerTurn({
      threadId: asThreadId("thread_1"),
      input: "Use the drifted turn id",
    });

    expect(result).toEqual({
      threadId: "thread_1",
      turnId: "turn_drifted_2",
      resumeCursor: { threadId: "thread_1" },
    });
    expect(sendRequest).toHaveBeenCalledTimes(2);
    expect(sendRequest).toHaveBeenNthCalledWith(1, context, "turn/steer", {
      threadId: "thread_1",
      input: [{ type: "text", text: "Use the drifted turn id", text_elements: [] }],
      expectedTurnId: "turn_stale",
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, context, "turn/steer", {
      threadId: "thread_1",
      input: [{ type: "text", text: "Use the drifted turn id", text_elements: [] }],
      expectedTurnId: "turn_drifted_2",
    });
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "running",
      activeTurnId: "turn_drifted_2",
      resumeCursor: { threadId: "thread_1" },
    });
  });

  it("handles two consecutive turnId drifts within the bounded retry limit", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_1";
    sendRequest
      .mockRejectedValueOnce(new Error("expectedTurnId mismatch: expected turn_1, actual turn_2"))
      .mockRejectedValueOnce(new Error("expectedTurnId mismatch: expected turn_2, actual turn_3"))
      .mockResolvedValueOnce({
        turnId: "turn_3",
      });

    const result = await manager.steerTurn({
      threadId: asThreadId("thread_1"),
      input: "Rapid double drift",
    });

    expect(result).toEqual({
      threadId: "thread_1",
      turnId: "turn_3",
      resumeCursor: { threadId: "thread_1" },
    });
    expect(sendRequest).toHaveBeenCalledTimes(3);
  });

  it("clears stale activeTurnId when turn/steer reports no active turn", async () => {
    const { manager, context, sendRequest, updateSession } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_finished";
    sendRequest.mockRejectedValueOnce(new Error("no active turn to steer"));

    await expect(
      manager.steerTurn({
        threadId: asThreadId("thread_1"),
        input: "Late steer",
      }),
    ).rejects.toThrow("no active turn to steer");
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
      resumeCursor: { threadId: "thread_1" },
    });
  });

  it("extracts drifted turn ids and classifies no-active-turn steer errors", () => {
    expect(
      extractCodexActiveTurnIdFromSteerError({
        message: "expectedTurnId mismatch",
        data: { activeTurnId: "turn_from_data" },
      }),
    ).toBe("turn_from_data");
    expect(
      extractCodexActiveTurnIdFromSteerError(new Error("active turn is turn_from_text.")),
    ).toBe("turn_from_text");
    expect(isCodexNoActiveTurnSteerError(new Error("no active turn to steer"))).toBe(true);
    expect(isCodexNoActiveTurnSteerError(new Error("no turn found"))).toBe(true);
    expect(isCodexNoActiveTurnSteerError(new Error("turn not found"))).toBe(true);
    expect(isCodexNoActiveTurnSteerError(new Error("thread has no active turn"))).toBe(true);
    expect(
      isCodexNoActiveTurnSteerError(new Error("expectedTurnId mismatch without actual id")),
    ).toBe(true);
    expect(isCodexNoActiveTurnSteerError(new Error("active turn has already completed"))).toBe(
      true,
    );
    expect(isCodexNoActiveTurnSteerError(new Error("network connection reset"))).toBe(false);
  });

  it("retries turn/steer with updated session activeTurnId when turn/started drifted in flight", async () => {
    const { manager, context, sendRequest } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_1";
    sendRequest
      .mockImplementationOnce(async () => {
        context.session.activeTurnId = "turn_2";
        throw new Error("temporary steer race error");
      })
      .mockResolvedValueOnce({ turnId: "turn_2" });

    const result = await manager.steerTurn({
      threadId: asThreadId("thread_1"),
      input: "Steer across in-flight turn drift",
    });

    expect(result.turnId).toBe("turn_2");
    expect(sendRequest).toHaveBeenCalledTimes(2);
    expect(sendRequest).toHaveBeenNthCalledWith(1, context, "turn/steer", {
      threadId: "thread_1",
      input: [{ type: "text", text: "Steer across in-flight turn drift", text_elements: [] }],
      expectedTurnId: "turn_1",
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, context, "turn/steer", {
      threadId: "thread_1",
      input: [{ type: "text", text: "Steer across in-flight turn drift", text_elements: [] }],
      expectedTurnId: "turn_2",
    });
  });

  it("normalizes non-matching errors to No active turn to steer when session already settled", async () => {
    const { manager, context, sendRequest, updateSession } = createSendTurnHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_1";
    sendRequest.mockImplementationOnce(async () => {
      context.session.status = "ready";
      context.session.activeTurnId = undefined;
      throw new Error("custom rpc error after turn completed");
    });

    await expect(
      manager.steerTurn({
        threadId: asThreadId("thread_1"),
        input: "Steer after turn finished",
      }),
    ).rejects.toThrow("No active turn to steer (turn already ended).");
    expect(updateSession).not.toHaveBeenCalled();
  });
});

describe("Codex owned startup readiness", () => {
  function barrier() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  it.each(["start", "fork", "discovery"] as const)(
    "keeps %s bind-failure cleanup with the injected process owner",
    async (kind) => {
      const fake = createSyntheticCodexAppServer();
      const spawn = fake.spawnAppServer;
      const bindFailure = new Error("fixture stdout listener binding failed");
      fake.spawnAppServer = () => {
        const child = spawn();
        vi.spyOn(child.stdout, "on").mockImplementation(() => {
          throw bindFailure;
        });
        return child;
      };
      // Intercept every production capture/signal boundary before the fake PID
      // exists. The old missing-owner path must fail without querying or killing
      // any real process, even when this regression runs on Windows.
      const capture = vi
        .spyOn(processTreeController, "captureProcessTree")
        .mockRejectedValue(new Error("unexpected system process capture"));
      const signal = vi.spyOn(processTreeController, "signalProcessTree").mockImplementation(() => {
        throw new Error("unexpected system process signal");
      });
      const nativeCapture = vi
        .spyOn(processTreeController.defaultProcessTreeKiller, "capture")
        .mockImplementation(() => {
          throw new Error("unexpected native process capture");
        });
      const nativeSignal = vi
        .spyOn(processTreeController.defaultProcessTreeKiller, "signal")
        .mockImplementation(() => {
          throw new Error("unexpected native process signal");
        });
      const observer = vi
        .spyOn(windowsProcessSnapshot, "createWindowsTeardownProcessSnapshotObserver")
        .mockImplementation(() => {
          throw new Error("unexpected system observer creation");
        });
      const osSignal = vi.spyOn(process, "kill").mockImplementation(() => {
        throw new Error("unexpected OS signal");
      });
      const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-bind-owner-"));
      const internal = manager as unknown as {
        buildSessionProcessEnv: () => Promise<{ authFingerprint: string }>;
        deriveMossMcpAppServerArgs: () => Promise<string[]>;
        getOrCreateDiscoverySession: (
          cwd: string,
          options: undefined,
          fingerprint: string,
        ) => Promise<unknown>;
      };
      vi.spyOn(internal, "deriveMossMcpAppServerArgs").mockResolvedValue([]);
      try {
        const fingerprint = (await internal.buildSessionProcessEnv()).authFingerprint;
        const threadId = asThreadId("bind-owner-start");
        const result = await (
          kind === "discovery"
            ? internal.getOrCreateDiscoverySession(cwd, undefined, fingerprint)
            : kind === "fork"
              ? manager.forkThread({
                  threadId,
                  sourceThreadId: asThreadId("source"),
                  sourceResumeCursor: { threadId: "native-source" },
                  expectedCodexContinuationGeneration: "verified-fixture",
                  runtimeMode: "full-access",
                  cwd,
                })
              : manager.startSession({
                  threadId,
                  provider: "codex",
                  runtimeMode: "full-access",
                  cwd,
                  agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
                })
        ).then(
          () => undefined,
          (error: unknown) => error,
        );
        expect(fake.children).toHaveLength(1);
        expect(teardownProcessTree).toHaveBeenCalledExactlyOnceWith({
          rootPid: fake.children[0]!.pid,
          rootExited: expect.any(Promise),
        });
        expect(result).toBeInstanceOf(Error);
        expect((result as Error).message).toBe(bindFailure.message);
        if (kind === "discovery") expect(result).toBe(bindFailure);
        else expect((result as Error).cause).toBe(bindFailure);
        expect(capture).not.toHaveBeenCalled();
        expect(signal).not.toHaveBeenCalled();
        expect(nativeCapture).not.toHaveBeenCalled();
        expect(nativeSignal).not.toHaveBeenCalled();
        expect(observer).not.toHaveBeenCalled();
        expect(osSignal).not.toHaveBeenCalled();
        await manager.stopAll();
        expect(teardownProcessTree).toHaveBeenCalledTimes(1);
      } finally {
        await manager.stopAll();
        vi.restoreAllMocks();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it.each(["start", "fork", "discovery"] as const)(
    "cancels %s before late environment completion can spawn",
    async (kind) => {
      const fake = createSyntheticCodexAppServer();
      const { manager } = createSyntheticCodexManager(fake);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-owned-startup-"));
      const entered = barrier(),
        released = barrier();
      const tracking = prepareCodexAuthTracking({ homePath: cwd, env: {} });
      const fingerprint = readCodexPreparedAuthTrackingFingerprint(tracking);
      const internal = manager as unknown as {
        buildSessionProcessEnv: () => Promise<unknown>;
        deriveMossMcpAppServerArgs: () => Promise<string[]>;
        getOrCreateDiscoverySession: (
          cwd: string,
          options: undefined,
          fingerprint: string,
        ) => Promise<unknown>;
      };
      vi.spyOn(internal, "buildSessionProcessEnv").mockImplementation(async () => {
        entered.release();
        await released.promise;
        return { env: {}, authTracking: tracking, authFingerprint: fingerprint };
      });
      vi.spyOn(internal, "deriveMossMcpAppServerArgs").mockResolvedValue([]);
      const threadId = asThreadId("pending-owned-start");
      let stopping: Promise<void> | undefined;
      try {
        const result = (
          kind === "discovery"
            ? internal.getOrCreateDiscoverySession(cwd, undefined, fingerprint)
            : kind === "fork"
              ? manager.forkThread({
                  threadId,
                  sourceThreadId: asThreadId("source"),
                  sourceResumeCursor: { threadId: "native-source" },
                  expectedCodexContinuationGeneration: "verified-fixture",
                  runtimeMode: "full-access",
                  cwd,
                })
              : manager.startSession({
                  threadId,
                  provider: "codex",
                  runtimeMode: "full-access",
                  cwd,
                  agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
                })
        ).then(
          () => undefined,
          (error: unknown) => error,
        );
        await entered.promise;
        stopping = kind === "fork" ? manager.stopSession(threadId) : manager.stopAll();
        released.release();
        await stopping;
        expect(await result).toBeInstanceOf(Error);
        expect(fake.children).toHaveLength(0);
      } finally {
        released.release();
        await stopping;
        await manager.stopAll();
        vi.restoreAllMocks();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it.each(["stopAll", "stopSession", "abort", "auth"] as const)(
    "rechecks %s after readiness and never late-spawns",
    async (reason) => {
      const fake = createSyntheticCodexAppServer();
      const { manager } = createSyntheticCodexManager(fake);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-ready-startup-"));
      const entered = barrier(),
        ready = barrier();
      const tracking = prepareCodexAuthTracking({ homePath: cwd, env: {} });
      const fingerprint = readCodexPreparedAuthTrackingFingerprint(tracking);
      const internal = manager as unknown as {
        buildSessionProcessEnv: () => Promise<unknown>;
        deriveMossMcpAppServerArgs: () => Promise<string[]>;
      };
      vi.spyOn(internal, "buildSessionProcessEnv").mockResolvedValue({
        env: {},
        authTracking: tracking,
        authFingerprint: fingerprint,
      });
      vi.spyOn(internal, "deriveMossMcpAppServerArgs").mockResolvedValue([]);
      const realSpawn = supervisedTeardown.spawnChildWithPreparedTree;
      vi.spyOn(supervisedTeardown, "spawnChildWithPreparedTree").mockImplementation(
        async (options) => {
          entered.release();
          await ready.promise;
          return realSpawn(options);
        },
      );
      const controller = new AbortController();
      const threadId = asThreadId("ready-owned-start");
      let stopping: Promise<void> | undefined;
      try {
        const result = manager
          .forkThread(
            {
              threadId,
              sourceThreadId: asThreadId("source"),
              sourceResumeCursor: { threadId: "native-source" },
              expectedCodexContinuationGeneration: "verified-fixture",
              runtimeMode: "full-access",
              cwd,
            },
            controller.signal,
          )
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        await entered.promise;
        if (reason === "stopAll") stopping = manager.stopAll();
        else if (reason === "stopSession") stopping = manager.stopSession(threadId);
        else if (reason === "abort") controller.abort(new Error("fixture cancelled"));
        else
          writeFileSync(
            path.join(cwd, "auth.json"),
            JSON.stringify({ OPENAI_API_KEY: "synthetic-changed-auth" }),
          );
        expect(fake.children).toHaveLength(0);
        ready.release();
        expect(await result).toBeInstanceOf(Error);
        await stopping;
        expect(fake.children).toHaveLength(0);
      } finally {
        ready.release();
        await stopping;
        await manager.stopAll();
        vi.restoreAllMocks();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );
});

describe("CodexAppServerManager discovery", () => {
  function barrier() {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { promise, release };
  }

  type LifecycleInternals = {
    createDiscoverySession: (...args: unknown[]) => Promise<unknown>;
    getOrCreateDiscoverySession: (
      cwd: string,
      options?: { homePath: string },
      fingerprint?: string,
    ) => Promise<unknown>;
    resolveChatGptAuth: (input: {
      codexOptions: { homePath: string };
      refreshToken: boolean;
    }) => Promise<unknown>;
    discoverySessions: Map<string, unknown>;
    stopDiscoverySession: (key: string) => Promise<void>;
    isContextAuthCurrent: (context: unknown) => boolean;
    withPluginMutationLock: <T>(key: string, effect: () => Promise<T>) => Promise<T>;
  };

  it.each([
    "direct",
    "models",
    "skills",
    "plugins",
    "plugin detail",
    "apps",
    "usage",
    "ChatGPT auth",
    "plugin mutation",
  ])("cancels %s discovery that was waiting for authority when stopAll began", async (kind) => {
    const homePath = mkdtempSync(path.join(os.tmpdir(), "moss-discovery-stop-"));
    const entered = barrier();
    const authority = barrier();
    const manager = new CodexAppServerManager(undefined, {
      readManagedHomeAuthority: async () => {
        entered.release();
        await authority.promise;
        return undefined;
      },
    });
    const internal = manager as unknown as LifecycleInternals;
    const create = vi
      .spyOn(internal, "createDiscoverySession")
      .mockRejectedValue(new Error("late discovery started"));
    const codexOptions = { homePath };
    const input = { cwd: homePath, codexOptions };
    try {
      const pending =
        kind === "direct"
          ? internal.getOrCreateDiscoverySession(homePath, codexOptions)
          : kind === "models"
            ? manager.listModels(input)
            : kind === "skills"
              ? manager.listSkills(input)
              : kind === "plugins"
                ? manager.listPlugins(input)
                : kind === "plugin detail"
                  ? manager.readPlugin({
                      ...input,
                      pluginName: "fixture",
                      marketplacePath: homePath,
                    })
                  : kind === "apps"
                    ? manager.listApps(input)
                    : kind === "usage"
                      ? manager.readAccountUsage(input)
                      : kind === "ChatGPT auth"
                        ? internal.resolveChatGptAuth({ codexOptions, refreshToken: false })
                        : manager.setPluginEnabled({
                            ...input,
                            pluginId: "fixture",
                            enabled: true,
                          });
      const result = pending.then(
        () => undefined,
        (error: unknown) => error,
      );
      await entered.promise;
      await manager.stopAll();
      authority.release();
      expect(await result).toMatchObject({ message: expect.stringMatching(/discovery.*stopped/i) });
      expect(create).not.toHaveBeenCalled();

      // stopAll cancels the old generation; it does not permanently dispose the manager.
      const context = { discovery: true };
      create.mockResolvedValue(context);
      await expect(
        internal.getOrCreateDiscoverySession(homePath, codexOptions, "fresh-auth"),
      ).resolves.toBe(context);
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      authority.release();
      vi.restoreAllMocks();
      rmSync(homePath, { recursive: true, force: true });
    }
  });

  it("cancels discovery waiting for stale-session teardown across stopAll", async () => {
    const manager = new CodexAppServerManager();
    const internal = manager as unknown as LifecycleInternals;
    const entered = barrier();
    const teardown = barrier();
    internal.discoverySessions.set("stale", { discovery: true });
    vi.spyOn(internal, "isContextAuthCurrent").mockReturnValue(false);
    vi.spyOn(internal, "stopDiscoverySession").mockImplementation(async (key) => {
      entered.release();
      await teardown.promise;
      internal.discoverySessions.delete(key);
    });
    const create = vi
      .spyOn(internal, "createDiscoverySession")
      .mockRejectedValue(new Error("late discovery started"));
    try {
      const result = internal.getOrCreateDiscoverySession("/repo", undefined, "auth").then(
        () => undefined,
        (error: unknown) => error,
      );
      await entered.promise;
      const stopping = manager.stopAll();
      teardown.release();
      await stopping;
      expect(await result).toMatchObject({ message: expect.stringMatching(/discovery.*stopped/i) });
      expect(create).not.toHaveBeenCalled();
    } finally {
      teardown.release();
      vi.restoreAllMocks();
    }
  });

  it("cancels a plugin mutation waiting for its account lock across stopAll", async () => {
    const homePath = mkdtempSync(path.join(os.tmpdir(), "moss-discovery-lock-"));
    const manager = new CodexAppServerManager();
    const internal = manager as unknown as LifecycleInternals;
    const waiting = barrier();
    const releaseLock = barrier();
    const original = internal.withPluginMutationLock.bind(manager);
    let lockHolder: Promise<void> | undefined;
    vi.spyOn(internal, "withPluginMutationLock").mockImplementation((key, effect) => {
      // Queue behind a real lock holder for the exact account key chosen by production.
      lockHolder = original(key, async () => {
        waiting.release();
        await releaseLock.promise;
      });
      return original(key, effect);
    });
    const create = vi
      .spyOn(internal, "createDiscoverySession")
      .mockRejectedValue(new Error("late discovery started"));
    try {
      const result = manager
        .setPluginEnabled({
          cwd: homePath,
          codexOptions: { homePath },
          pluginId: "fixture",
          enabled: true,
        })
        .then(
          () => undefined,
          (error: unknown) => error,
        );
      await waiting.promise;
      await manager.stopAll();
      releaseLock.release();
      expect(await result).toMatchObject({ message: expect.stringMatching(/discovery.*stopped/i) });
      expect(create).not.toHaveBeenCalled();
    } finally {
      releaseLock.release();
      await lockHolder;
      vi.restoreAllMocks();
      rmSync(homePath, { recursive: true, force: true });
    }
  });

  it("rejects discovery during overlapping stops and allows a fresh request after both finish", async () => {
    const manager = new CodexAppServerManager();
    const internal = manager as unknown as LifecycleInternals;
    const firstTeardown = barrier();
    const secondTeardown = barrier();
    internal.discoverySessions.set("existing", { discovery: true });
    vi.spyOn(internal, "stopDiscoverySession")
      .mockImplementationOnce(async () => {
        await firstTeardown.promise;
      })
      .mockImplementationOnce(async () => {
        await secondTeardown.promise;
        internal.discoverySessions.clear();
      });
    const context = { discovery: true };
    const create = vi.spyOn(internal, "createDiscoverySession").mockResolvedValue(context);
    try {
      const first = manager.stopAll();
      const second = manager.stopAll();
      firstTeardown.release();
      await first;
      await expect(
        internal.getOrCreateDiscoverySession("/repo", undefined, "auth"),
      ).rejects.toThrow(/discovery.*stopped/i);
      expect(create).not.toHaveBeenCalled();
      secondTeardown.release();
      await second;
      await expect(internal.getOrCreateDiscoverySession("/repo", undefined, "auth")).resolves.toBe(
        context,
      );
      expect(create).toHaveBeenCalledTimes(1);
    } finally {
      firstTeardown.release();
      secondTeardown.release();
      vi.restoreAllMocks();
    }
  });

  it("keeps UI model discovery launches at normal priority", async () => {
    const fake = createSyntheticCodexAppServer();
    const spawn = vi.spyOn(fake, "spawnAppServer");
    const { manager } = createSyntheticCodexManager(fake);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "synara-codex-discovery-priority-"));
    const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
    vi.spyOn(
      manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
      "buildSessionProcessEnv",
    ).mockResolvedValue({
      env: {},
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });
    try {
      await manager.listModels({ cwd, codexOptions: { homePath: cwd } });
      expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ lowerPriority: false }));
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it.runIf(process.platform !== "win32")(
    "does not launch discovery under auth superseded during version check",
    async () => {
      const fixture = makeAuthMutationFixture(
        "moss-codex-discovery-key-race-",
        "workspace-first",
        "workspace-first",
      );
      const environment = { HOME: fixture.root, MOSS_HOME: fixture.runtimeHome };
      const authTracking = prepareCodexAuthTracking({
        env: { ...process.env, ...environment },
        homePath: fixture.sourceHome,
      });
      const firstFingerprint = readCodexPreparedAuthTrackingFingerprint(authTracking);
      const manager = new CodexAppServerManager();
      const versionCheck = vi
        .spyOn(
          manager as unknown as {
            assertSupportedCodexCliVersion: (input: unknown) => Promise<void>;
          },
          "assertSupportedCodexCliVersion",
        )
        .mockImplementationOnce(async () => {
          writeFileSync(fixture.authPath, codexAuth("workspace-second", "2"), "utf8");
        })
        .mockResolvedValue(undefined);
      const input = {
        cwd: fixture.projectPath,
        codexOptions: {
          binaryPath: fixture.binaryPath,
          homePath: fixture.sourceHome,
          environment: {
            ...environment,
            MOSS_FAKE_CODEX_MESSAGES_PATH: fixture.messagesPath,
          },
        },
      } as const;

      try {
        await expect(manager.listModels(input)).rejects.toThrow(
          /authentication changed before discovery launch/,
        );
        const secondFingerprint = readCodexPreparedAuthTrackingFingerprint(authTracking);
        expect(secondFingerprint).not.toBe(firstFingerprint);
        expect(existsSync(fixture.messagesPath)).toBe(false);
        const internals = manager as unknown as {
          discoverySessions: Map<string, unknown>;
        };
        expect(internals.discoverySessions.size).toBe(0);

        // Catalog caching lives in ProviderDiscoveryService; the manager only
        // reuses a discovery session launched under the current auth.
        const fresh = await manager.listModels(input);
        expect(fresh.cached).toBe(false);
        expect(internals.discoverySessions.size).toBe(1);
        expect(
          JSON.parse([...internals.discoverySessions.keys()][0] ?? "{}") as { auth?: string },
        ).toEqual(expect.objectContaining({ auth: secondFingerprint }));
        const initializeCount = () =>
          readFakeCodexMethods(fixture.messagesPath).filter((method) => method === "initialize")
            .length;
        const initializesAfterFreshRequest = initializeCount();
        await manager.listModels(input);
        expect(initializeCount()).toBe(initializesAfterFreshRequest);

        writeFileSync(fixture.authPath, codexAuth("workspace-third", "3"), "utf8");
        const thirdFingerprint = readCodexPreparedAuthTrackingFingerprint(authTracking);
        expect(thirdFingerprint).not.toBe(secondFingerprint);
        const thirdAccount = await manager.listModels(input);
        expect(thirdAccount.cached).toBe(false);
        expect(internals.discoverySessions.size).toBe(1);
        expect(
          JSON.parse([...internals.discoverySessions.keys()][0] ?? "{}") as { auth?: string },
        ).toEqual(expect.objectContaining({ auth: thirdFingerprint }));
        expect(versionCheck).toHaveBeenCalledTimes(3);
      } finally {
        await manager.stopAll();
        rmSync(fixture.root, { recursive: true, force: true });
      }
    },
  );

  it("does not reuse an auth-unbound active context for fingerprint-bound discovery", async () => {
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-unbound-discovery");
    const activeContext = {
      session: {
        provider: "codex",
        status: "ready",
        runtimeMode: "full-access",
        threadId,
        cwd: "/repo",
        createdAt: "2026-07-11T00:00:00.000Z",
        updatedAt: "2026-07-11T00:00:00.000Z",
      },
      child: {
        exitCode: null,
        signalCode: null,
        killed: false,
        stdin: new PassThrough(),
      },
      stopping: false,
      codexOptions: undefined,
      authFingerprint: undefined,
    };
    const discoveryContext = { session: { ...activeContext.session, threadId: "discovery" } };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, activeContext);
    const getOrCreateDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (
            cwd: string,
            codexOptions?: unknown,
            expectedAuthFingerprint?: string,
          ) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(discoveryContext);

    const resolved = await (
      manager as unknown as {
        resolveContextForDiscovery: (
          threadId: string | undefined,
          cwd: string | undefined,
          codexOptions: undefined,
          expectedAuthFingerprint: string,
        ) => Promise<unknown>;
      }
    ).resolveContextForDiscovery(undefined, "/repo", undefined, "expected-auth-fingerprint");

    expect(resolved).toBe(discoveryContext);
    expect(getOrCreateDiscoverySession).toHaveBeenCalledWith(
      "/repo",
      undefined,
      "expected-auth-fingerprint",
    );
  });

  it.runIf(process.platform !== "win32")(
    "fails closed when the selected account changes while discovery initializes",
    async () => {
      const fixture = makeAuthMutationFixture(
        "moss-codex-discovery-auth-swap-",
        "workspace-first",
        "workspace-second",
      );
      const manager = new CodexAppServerManager();
      try {
        await expect(
          manager.listModels({
            cwd: fixture.projectPath,
            codexOptions: {
              binaryPath: fixture.binaryPath,
              homePath: fixture.sourceHome,
              environment: fixture.environment,
            },
          }),
        ).rejects.toThrow(/authentication changed on disk/);
        expect(readFakeCodexMethods(fixture.messagesPath)).toEqual(["initialize"]);
        expect(
          (
            manager as unknown as {
              discoverySessions: Map<string, unknown>;
            }
          ).discoverySessions.size,
        ).toBe(0);
      } finally {
        await manager.stopAll();
        rmSync(fixture.root, { recursive: true, force: true });
      }
    },
  );

  it("restarts the idle grace period after a discovery request settles", async () => {
    vi.useFakeTimers();
    try {
      const manager = new CodexAppServerManager(undefined, {
        discoverySessionIdleMs: 15_000,
      });
      const context = {
        discovery: true,
        session: { cwd: "/repo" },
        pending: new Map(),
        pendingApprovals: new Map(),
        pendingUserInputs: new Map(),
        nextRequestId: 1,
        stopping: false,
      };
      (
        manager as unknown as {
          discoverySessions: Map<string, unknown>;
        }
      ).discoverySessions.set("/repo", context);
      vi.spyOn(
        manager as unknown as {
          writeMessage: () => Promise<void>;
        },
        "writeMessage",
      ).mockResolvedValue(undefined);
      const stopDiscoverySession = vi
        .spyOn(
          manager as unknown as {
            stopDiscoverySession: (cwd: string) => Promise<void>;
          },
          "stopDiscoverySession",
        )
        .mockResolvedValue(undefined);

      (
        manager as unknown as {
          scheduleDiscoverySessionIdleStop: (cwd: string) => void;
        }
      ).scheduleDiscoverySessionIdleStop("/repo");
      const request = (
        manager as unknown as {
          sendRequest: (context: unknown, method: string, params: unknown) => Promise<unknown>;
        }
      ).sendRequest(context, "model/list", {});

      await vi.advanceTimersByTimeAsync(14_999);
      (
        manager as unknown as {
          handleResponse: (context: unknown, response: unknown) => void;
        }
      ).handleResponse(context, { id: 1, result: {} });
      await request;

      await vi.advanceTimersByTimeAsync(1);
      expect(stopDiscoverySession).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(14_999);
      expect(stopDiscoverySession).toHaveBeenCalledOnce();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("refreshes model/list when the shared discovery cache requests a catalog", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_1",
        runtimeMode: "full-access",
        model: "gpt-5.5",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    };

    vi.spyOn(
      manager as unknown as {
        resolveContextForDiscovery: (threadId?: string) => unknown;
      },
      "resolveContextForDiscovery",
    ).mockReturnValue(context);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValueOnce({ data: [{ id: "gpt-5.4", displayName: "GPT-5.4" }] })
      .mockResolvedValueOnce({ config: { service_tier: "ultrafast" } })
      .mockResolvedValueOnce({ data: [{ id: "gpt-5.6-sol", displayName: "GPT-5.6 Sol" }] });

    await expect(manager.listModels("thread_1")).resolves.toMatchObject({
      // The account's configured speed tier travels with each model so the composer
      // can keep it off models that do not offer it.
      models: [{ slug: "gpt-5.4", name: "GPT-5.4", configuredServiceTier: "ultrafast" }],
      source: "codex-app-server",
      cached: false,
    });
    // Model discovery is cached per thread/options: an identical second call is
    // served from the cache instead of paying another app-server round trip.
    await expect(manager.listModels("thread_1")).resolves.toMatchObject({
      models: [{ slug: "gpt-5.4", name: "GPT-5.4" }],
      source: "codex-app-server",
      cached: true,
    });
    expect(sendRequest).toHaveBeenCalledTimes(2);
    expect(sendRequest).toHaveBeenCalledWith(context, "model/list", {
      cursor: null,
      limit: 50,
      includeHidden: false,
    });
    expect(sendRequest).toHaveBeenCalledWith(
      context,
      "config/read",
      { includeLayers: false },
      5_000,
    );
  });

  it("still lists models when the Codex config cannot be read", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_1",
        runtimeMode: "full-access",
        model: "gpt-5.5",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    };
    vi.spyOn(
      manager as unknown as {
        resolveContextForDiscovery: (threadId?: string) => unknown;
      },
      "resolveContextForDiscovery",
    ).mockReturnValue(context);
    vi.spyOn(
      manager as unknown as {
        sendRequest: (...args: unknown[]) => Promise<unknown>;
      },
      "sendRequest",
    )
      .mockResolvedValueOnce({ data: [{ id: "gpt-6-luna", displayName: "GPT-6 Luna" }] })
      .mockRejectedValueOnce(new Error("config/read is not supported"));

    const result = await manager.listModels("thread_1");
    expect(result.models).toEqual([{ slug: "gpt-6-luna", name: "GPT-6 Luna" }]);
  });

  it("passes explicit Codex account options to model discovery context resolution", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_1",
        runtimeMode: "full-access",
        model: "gpt-5.5",
        resumeCursor: { threadId: "thread_1" },
        createdAt: "2026-02-10T00:00:00.000Z",
        updatedAt: "2026-02-10T00:00:00.000Z",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    };

    const resolveContextForDiscovery = vi
      .spyOn(
        manager as unknown as {
          resolveContextForDiscovery: (
            threadId?: string,
            cwd?: string,
            codexOptions?: unknown,
          ) => unknown;
        },
        "resolveContextForDiscovery",
      )
      .mockReturnValue(context);
    vi.spyOn(
      manager as unknown as {
        sendRequest: (...args: unknown[]) => Promise<unknown>;
      },
      "sendRequest",
    ).mockResolvedValue({
      result: {
        items: [],
      },
    });

    await manager.listModels({
      codexOptions: {
        accountId: "default",
      },
    });

    expect(resolveContextForDiscovery).toHaveBeenCalledWith(
      undefined,
      undefined,
      { accountId: "default" },
      expect.any(String),
    );
  });

  it("uses a cwd-scoped discovery session instead of an unrelated active session", async () => {
    const manager = new CodexAppServerManager();
    const activeContext = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_active",
        runtimeMode: "full-access",
        model: "gpt-5.3-codex",
        cwd: "/repo-a",
        resumeCursor: { threadId: "thread_active" },
        createdAt: "2026-02-10T00:00:00.000Z",
        updatedAt: "2026-02-10T00:00:00.000Z",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      child: {
        killed: false,
      },
      output: {
        close: vi.fn(),
      },
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      nextRequestId: 1,
      stopping: false,
    };
    const discoveryContext = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "__codex_discovery__:/repo-b",
        runtimeMode: "full-access",
        model: "gpt-5.3-codex",
        cwd: "/repo-b",
        createdAt: "2026-02-10T00:00:00.000Z",
        updatedAt: "2026-02-10T00:00:00.000Z",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      child: {
        killed: false,
      },
      output: {
        close: vi.fn(),
      },
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      nextRequestId: 1,
      stopping: false,
      discovery: true,
    };

    (
      manager as unknown as {
        sessions: Map<string, unknown>;
      }
    ).sessions.set("thread_active", activeContext);

    const getOrCreateDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (cwd: string) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(discoveryContext);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValue({
        result: {
          skills: [],
        },
      });

    await manager.listSkills({
      cwd: "/repo-b",
      threadId: "thread_missing",
    });

    expect(getOrCreateDiscoverySession).toHaveBeenCalledWith(
      "/repo-b",
      undefined,
      expect.any(String),
    );
    expect(sendRequest).toHaveBeenCalledWith(discoveryContext, "skills/list", {
      cwds: ["/repo-b"],
    });
  });

  it("does not satisfy default discovery from an account-scoped active session", async () => {
    const manager = new CodexAppServerManager();
    const activeContext = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_active",
        runtimeMode: "full-access",
        model: "gpt-5.5",
        cwd: "/repo",
      },
      codexOptions: {
        accountId: "work",
        shadowHomePath: "/tmp/work-codex-auth",
      },
      child: {
        exitCode: null,
        signalCode: null,
        killed: false,
        stdin: new PassThrough(),
      },
      stopping: false,
    };
    const discoveryContext = { discovery: true };
    (
      manager as unknown as {
        sessions: Map<string, unknown>;
      }
    ).sessions.set("thread_active", activeContext);

    const getOrCreateDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (cwd: string) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(discoveryContext);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValue({ result: { items: [] } });

    await manager.listModels({ cwd: "/repo" });

    expect(getOrCreateDiscoverySession).toHaveBeenCalledWith(
      "/repo",
      undefined,
      expect.any(String),
    );
    expect(sendRequest).toHaveBeenCalledWith(discoveryContext, "model/list", {
      cursor: null,
      limit: 50,
      includeHidden: false,
    });
  });

  it("skips a dead replacement barrier in the cwd-less discovery fallback", async () => {
    const manager = new CodexAppServerManager();
    const deadContext = {
      session: {
        provider: "codex",
        status: "closed",
        threadId: "thread_dead",
        runtimeMode: "full-access",
      },
      child: {
        exitCode: null,
        signalCode: null,
        killed: true,
        stdin: new PassThrough(),
      },
      stopping: true,
    };
    const discoveryContext = { discovery: true };
    (
      manager as unknown as {
        sessions: Map<string, unknown>;
      }
    ).sessions.set("thread_dead", deadContext);
    const getOrCreateDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (cwd: string) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(discoveryContext);

    await expect(
      (
        manager as unknown as {
          resolveContextForDiscovery: () => Promise<unknown>;
        }
      ).resolveContextForDiscovery(),
    ).resolves.toBe(discoveryContext);
    expect(getOrCreateDiscoverySession).toHaveBeenCalledWith(process.cwd(), undefined, undefined);
  });

  it("reuses one in-flight discovery startup for concurrent callers", async () => {
    const manager = new CodexAppServerManager();
    const context = { discovery: true };
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    let resolveStartup!: (value: unknown) => void;
    const startup = new Promise<unknown>((resolve) => {
      resolveStartup = resolve;
    });
    const createDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          createDiscoverySession: (cwd: string) => Promise<unknown>;
        },
        "createDiscoverySession",
      )
      .mockImplementation(() => {
        signalStarted();
        return startup;
      });
    const getOrCreateDiscoverySession = (
      manager as unknown as {
        getOrCreateDiscoverySession: (cwd: string) => Promise<unknown>;
      }
    ).getOrCreateDiscoverySession.bind(manager);

    const first = getOrCreateDiscoverySession("/repo");
    const second = getOrCreateDiscoverySession("/repo");

    await started;
    expect(createDiscoverySession).toHaveBeenCalledTimes(1);
    resolveStartup(context);
    await expect(Promise.all([first, second])).resolves.toEqual([context, context]);
    expect(createDiscoverySession).toHaveBeenCalledTimes(1);
  });

  it("waits for an in-flight discovery startup before stopAll completes", async () => {
    const manager = new CodexAppServerManager();
    let signalStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    let resolveStartup!: (value: unknown) => void;
    const startup = new Promise<unknown>((resolve) => {
      resolveStartup = resolve;
    });
    vi.spyOn(
      manager as unknown as {
        createDiscoverySession: (cwd: string) => Promise<unknown>;
      },
      "createDiscoverySession",
    ).mockImplementation(() => {
      signalStarted();
      return startup;
    });
    const stopDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          stopDiscoverySession: (cwd: string) => Promise<void>;
        },
        "stopDiscoverySession",
      )
      .mockResolvedValue(undefined);

    const pendingStartup = (
      manager as unknown as {
        getOrCreateDiscoverySession: (cwd: string) => Promise<unknown>;
      }
    ).getOrCreateDiscoverySession("/repo");
    await started;
    const discoveryKey = Array.from(
      (
        manager as unknown as {
          discoverySessionStartups: Map<string, unknown>;
        }
      ).discoverySessionStartups.keys(),
    )[0];
    expect(discoveryKey).toBeDefined();
    (
      manager as unknown as {
        discoverySessions: Map<string, unknown>;
      }
    ).discoverySessions.set(discoveryKey!, { status: "connecting" });
    const stopping = manager.stopAll();
    await Promise.resolve();
    expect(stopDiscoverySession).not.toHaveBeenCalled();

    resolveStartup({ discovery: true });
    await expect(Promise.all([pendingStartup, stopping])).resolves.toEqual([
      { discovery: true },
      undefined,
    ]);
    expect(stopDiscoverySession).toHaveBeenCalledWith(discoveryKey);
    expect(stopDiscoverySession).toHaveBeenCalledTimes(1);
  });

  it("reuses a live thread for voice auth even when the project cwd is a worktree", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_voice",
        runtimeMode: "full-access",
        cwd: "/provider/repo",
      },
      child: {
        exitCode: null,
        signalCode: null,
        killed: false,
        stdin: new PassThrough(),
      },
      stopping: false,
    };
    (
      manager as unknown as {
        sessions: Map<string, unknown>;
      }
    ).sessions.set("thread_voice", context);
    const resolveContextForDiscovery = vi.spyOn(
      manager as unknown as {
        resolveContextForDiscovery: (threadId?: string, cwd?: string) => Promise<unknown>;
      },
      "resolveContextForDiscovery",
    );
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValue({ authMethod: "chatgpt", authToken: "voice-token" });

    const resolveVoiceTranscriptionAuth = (
      manager as unknown as {
        resolveVoiceTranscriptionAuth: (input: {
          cwd: string;
          threadId: string;
          refreshToken: boolean;
        }) => Promise<unknown>;
      }
    ).resolveVoiceTranscriptionAuth.bind(manager);
    await expect(
      resolveVoiceTranscriptionAuth({
        cwd: "/worktrees/repo-2",
        threadId: "thread_voice",
        refreshToken: false,
      }),
    ).resolves.toEqual({ authMethod: "chatgpt", token: "voice-token" });
    await expect(
      resolveVoiceTranscriptionAuth({
        cwd: "/worktrees/repo-3",
        threadId: "thread_voice",
        refreshToken: false,
      }),
    ).resolves.toEqual({ authMethod: "chatgpt", token: "voice-token" });
    expect(resolveContextForDiscovery).not.toHaveBeenCalled();
    expect(sendRequest).toHaveBeenCalledTimes(1);
    expect(sendRequest).toHaveBeenCalledWith(context, "getAuthStatus", {
      includeToken: true,
      refreshToken: false,
    });
  });

  it("uses discovery for voice auth while the requested thread is still connecting", async () => {
    const manager = new CodexAppServerManager();
    const connectingContext = {
      session: {
        provider: "codex",
        status: "connecting",
        threadId: "thread_connecting",
        runtimeMode: "full-access",
        cwd: "/repo",
      },
      child: {
        exitCode: null,
        signalCode: null,
        killed: false,
        stdin: new PassThrough(),
      },
      stopping: false,
    };
    const discoveryContext = { discovery: true };
    (
      manager as unknown as {
        sessions: Map<string, unknown>;
      }
    ).sessions.set("thread_connecting", connectingContext);
    const resolveContextForDiscovery = vi
      .spyOn(
        manager as unknown as {
          resolveContextForDiscovery: (
            threadId?: string,
            cwd?: string,
            codexOptions?: unknown,
          ) => Promise<unknown>;
        },
        "resolveContextForDiscovery",
      )
      .mockResolvedValue(discoveryContext);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValue({ authMethod: "chatgpt", authToken: "voice-token" });

    const loadVoiceTranscriptionAuth = (
      manager as unknown as {
        loadVoiceTranscriptionAuth: (input: {
          cwd: string;
          threadId: string;
          refreshToken: boolean;
        }) => Promise<unknown>;
      }
    ).loadVoiceTranscriptionAuth.bind(manager);

    await expect(
      loadVoiceTranscriptionAuth({
        cwd: "/repo",
        threadId: "thread_connecting",
        refreshToken: false,
      }),
    ).resolves.toEqual({ authMethod: "chatgpt", token: "voice-token" });
    expect(resolveContextForDiscovery).toHaveBeenCalledWith(undefined, "/repo", undefined);
    expect(sendRequest).toHaveBeenCalledWith(discoveryContext, "getAuthStatus", {
      includeToken: true,
      refreshToken: false,
    });
    expect(sendRequest).not.toHaveBeenCalledWith(
      connectingContext,
      "getAuthStatus",
      expect.anything(),
    );
  });

  it("retries skills/list with cwd when a runtime rejects cwds", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_1",
        runtimeMode: "full-access",
        model: "gpt-5.3-codex",
        resumeCursor: { threadId: "thread_1" },
        createdAt: "2026-02-10T00:00:00.000Z",
        updatedAt: "2026-02-10T00:00:00.000Z",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    };

    const resolveContextForDiscovery = vi
      .spyOn(
        manager as unknown as {
          resolveContextForDiscovery: (
            threadId?: string,
            cwd?: string,
            codexOptions?: unknown,
          ) => unknown;
        },
        "resolveContextForDiscovery",
      )
      .mockReturnValue(context);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockRejectedValueOnce(new Error('skills/list failed: invalid params: unknown field "cwds"'))
      .mockResolvedValueOnce({
        result: {
          skills: [
            {
              name: "check-code",
              path: "/Users/test/.codex/skills/check-code/SKILL.md",
            },
          ],
        },
      });

    const result = await manager.listSkills({
      cwd: "/repo",
      threadId: "thread_1",
    });

    expect(resolveContextForDiscovery).toHaveBeenCalledWith(
      "thread_1",
      "/repo",
      undefined,
      expect.any(String),
    );
    expect(sendRequest).toHaveBeenNthCalledWith(1, context, "skills/list", {
      cwds: ["/repo"],
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, context, "skills/list", {
      cwd: "/repo",
    });
    expect(result.skills).toEqual([
      {
        name: "check-code",
        path: "/Users/test/.codex/skills/check-code/SKILL.md",
        enabled: true,
      },
    ]);
  });

  it("wires plugin discovery through plugin/list", async () => {
    const manager = new CodexAppServerManager();
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId: "thread_1",
        runtimeMode: "full-access",
        model: "gpt-5.5",
      },
      account: {
        type: "unknown",
        planType: null,
        sparkEnabled: true,
      },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    };

    const getOrCreateDiscoverySession = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (
            cwd: string,
            codexOptions?: unknown,
            expectedAuthFingerprint?: string,
          ) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(context);
    const sendRequest = vi
      .spyOn(
        manager as unknown as {
          sendRequest: (...args: unknown[]) => Promise<unknown>;
        },
        "sendRequest",
      )
      .mockResolvedValue({ result: {} });

    await expect(
      manager.listPlugins({
        cwd: "/repo",
        threadId: "thread_1",
        forceRemoteSync: true,
      }),
    ).resolves.toMatchObject({
      marketplaces: [],
      source: "codex-app-server",
      cached: false,
    });
    // One discovery process answers for every directory; the directory travels as `cwds`.
    expect(getOrCreateDiscoverySession).toHaveBeenCalledWith(
      process.cwd(),
      undefined,
      expect.any(String),
    );
    expect(sendRequest).toHaveBeenCalledWith(context, "plugin/list", {
      cwds: ["/repo"],
      forceRefetch: true,
    });
  });
  it("lists each marketplace lane separately instead of replaying the first lane", async () => {
    const manager = new CodexAppServerManager();
    vi.spyOn(
      manager as unknown as { getOrCreateDiscoverySession: () => Promise<unknown> },
      "getOrCreateDiscoverySession",
    ).mockResolvedValue({
      session: { provider: "codex", status: "ready", threadId: "thread_1" },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
    });
    const sendRequest = vi
      .spyOn(
        manager as unknown as { sendRequest: (...args: unknown[]) => Promise<unknown> },
        "sendRequest",
      )
      .mockImplementation(async (_context, _method, params) => {
        const kinds = (params as { marketplaceKinds?: string[] }).marketplaceKinds ?? [];
        return {
          marketplaces: kinds.includes("local")
            ? [{ name: "openai-curated", path: "/m.json", plugins: [] }]
            : [],
        };
      });

    const local = await manager.listPlugins({ cwd: "/repo", marketplaceKinds: ["local"] });
    const workspace = await manager.listPlugins({
      cwd: "/repo",
      marketplaceKinds: ["workspace-directory"],
    });

    expect(sendRequest).toHaveBeenNthCalledWith(1, expect.anything(), "plugin/list", {
      cwds: ["/repo"],
      marketplaceKinds: ["local"],
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, expect.anything(), "plugin/list", {
      cwds: ["/repo"],
      marketplaceKinds: ["workspace-directory"],
    });
    expect(local.marketplaces.map((marketplace) => marketplace.name)).toEqual(["openai-curated"]);
    expect(workspace).toMatchObject({ marketplaces: [], cached: false });
  });
  it.each([
    { frameBytes: 16_842_752, succeeds: true },
    { frameBytes: 32 * 1024 * 1024 + 1, succeeds: false },
  ])(
    "isolates a $frameBytes-byte plugin catalog from a running turn",
    async ({ frameBytes, succeeds }) => {
      const fake = createSyntheticCodexAppServer({ pluginListFrameBytes: frameBytes });
      const spawnAppServer = vi.spyOn(fake, "spawnAppServer");
      const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-plugin-catalog-"));
      const codexOptions = { homePath: cwd, binaryPath: "/synthetic/codex" };
      const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
      vi.spyOn(
        manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
        "buildSessionProcessEnv",
      ).mockResolvedValue({
        env: {},
        authTracking,
        authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
      });
      const threadId = asThreadId("plugin-catalog-active-turn");
      try {
        await manager.startSession({
          threadId,
          provider: "codex",
          cwd,
          runtimeMode: "full-access",
          providerOptions: { codex: codexOptions },
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        });
        await manager.sendTurn({ threadId, input: "Keep working during discovery" });
        const discovery = manager.listPlugins({
          cwd,
          threadId,
          codexOptions,
          forceRemoteSync: true,
        });
        if (succeeds) {
          await expect(discovery).resolves.toMatchObject({
            marketplaces: [{ name: "Synthetic catalog", path: "/synthetic/catalog", plugins: [] }],
            cached: false,
          });
        } else {
          await expect(discovery).rejects.toThrow();
        }
        expect(manager.listSessions()).toMatchObject([
          { threadId, status: "running", activeTurnId: "synthetic-turn-1" },
        ]);
        expect(fake.children).toHaveLength(2);
        expect(spawnAppServer).toHaveBeenLastCalledWith(
          expect.objectContaining({ cwd: process.cwd(), binaryPath: codexOptions.binaryPath }),
        );
        expect(fake.requests.find((request) => request.method === "plugin/list")?.params).toEqual({
          cwds: [cwd],
          forceRefetch: true,
        });
        expect(teardownProcessTree).toHaveBeenCalledTimes(succeeds ? 0 : 1);
        if (!succeeds) {
          expect(teardownProcessTree).toHaveBeenCalledWith(
            expect.objectContaining({ rootPid: fake.children[1]!.pid }),
          );
        }
      } finally {
        await manager.stopAll();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );
});

describe("a Codex that exits while listing plugins (Windows, 2026-11-17)", () => {
  it("logs why, and answers the next listings from memory instead of a new process", async () => {
    const fake = createSyntheticCodexAppServer({
      pluginListExit: {
        code: 1,
        stderr:
          "Error: failed to load marketplace: invalid manifest at C:/plugins/m.json (moss_sk_abcdef123456)\n",
      },
    });
    const spawnAppServer = vi.spyOn(fake, "spawnAppServer");
    const { manager } = createSyntheticCodexManager(fake);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-plugin-exit-"));
    const codexOptions = { homePath: cwd, binaryPath: "/synthetic/codex" };
    const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
    vi.spyOn(
      manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
      "buildSessionProcessEnv",
    ).mockResolvedValue({
      env: {},
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });
    const warnings: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
    try {
      const list = (forceReload?: boolean) =>
        manager.listPlugins({ cwd, codexOptions, ...(forceReload ? { forceReload } : {}) });

      await expect(list()).rejects.toThrow("codex app-server exited (code=1, signal=null).");
      expect(spawnAppServer).toHaveBeenCalledTimes(1);
      await vi.waitFor(() =>
        expect(warnings.some((line) => line.includes("codex discovery app-server exited"))).toBe(
          true,
        ),
      );
      const exited = warnings.find((line) => line.includes("codex discovery app-server exited"));
      expect(exited).toBeDefined();
      expect(exited).toContain("plugin/list");
      expect(exited).toContain("failed to load marketplace: invalid manifest");
      expect(warnings.join("\n")).not.toContain("moss_sk_abcdef123456");

      // The open chat asks again a minute later: same answer, no new app-server.
      await expect(list()).rejects.toThrow("codex app-server exited (code=1, signal=null).");
      expect(spawnAppServer).toHaveBeenCalledTimes(1);

      // Asking to reload tries again at once.
      await expect(list(true)).rejects.toThrow("codex app-server exited");
      expect(spawnAppServer).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("masks a key split across two stderr chunks as one line", async () => {
    const fake = createSyntheticCodexAppServer({
      pluginListExit: {
        code: 1,
        stderr: ["Error: marketplace sync rejected key moss_sk_live_ab", "cdef0123456789\n"],
      },
    });
    const { manager } = createSyntheticCodexManager(fake);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-plugin-split-"));
    const codexOptions = { homePath: cwd, binaryPath: "/synthetic/codex" };
    const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
    vi.spyOn(
      manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
      "buildSessionProcessEnv",
    ).mockResolvedValue({
      env: {},
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });
    const warnings: string[] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    });
    try {
      await expect(manager.listPlugins({ cwd, codexOptions })).rejects.toThrow(
        "codex app-server exited",
      );
      await vi.waitFor(() =>
        expect(warnings.some((line) => line.includes("marketplace sync rejected key"))).toBe(true),
      );
      const logged = warnings.join("\n");
      expect(logged).toContain("marketplace sync rejected key [redacted-api-key]");
      expect(logged).not.toContain("cdef0123456789");
      expect(logged).not.toContain("moss_sk_live_ab");
    } finally {
      warn.mockRestore();
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("lists again at once after a plugin change, without waiting out the backoff", async () => {
    const fake = createSyntheticCodexAppServer({
      pluginListExit: { code: 1, stderr: "Error: invalid marketplace manifest\n" },
    });
    const spawnAppServer = vi.spyOn(fake, "spawnAppServer");
    const { manager } = createSyntheticCodexManager(fake);
    const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-plugin-repair-"));
    const codexOptions = { homePath: cwd, binaryPath: "/synthetic/codex" };
    const authTracking = prepareCodexAuthTracking({ env: { ...process.env }, homePath: cwd });
    vi.spyOn(
      manager as unknown as { buildSessionProcessEnv: () => Promise<unknown> },
      "buildSessionProcessEnv",
    ).mockResolvedValue({
      env: {},
      authTracking,
      authFingerprint: readCodexPreparedAuthTrackingFingerprint(authTracking),
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(manager.listPlugins({ cwd, codexOptions })).rejects.toThrow(
        "codex app-server exited",
      );
      await expect(manager.listPlugins({ cwd, codexOptions })).rejects.toThrow(
        "codex app-server exited",
      );
      expect(spawnAppServer).toHaveBeenCalledTimes(1);

      // The person repairs a plugin: whatever its result, the failed listing is forgotten.
      await manager
        .setPluginEnabled({ cwd, codexOptions, pluginId: "broken@local", enabled: false })
        .catch(() => undefined);
      const listings = () => fake.requests.filter(({ method }) => method === "plugin/list").length;
      const listingsBefore = listings();
      await expect(manager.listPlugins({ cwd, codexOptions })).rejects.toThrow(
        "codex app-server exited",
      );
      // Codex was asked again instead of the stored failure being answered.
      expect(listings()).toBe(listingsBefore + 1);
    } finally {
      vi.mocked(console.warn).mockRestore();
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("keeps a failed listing in memory for five minutes only", () => {
    expect(CODEX_PLUGIN_LIST_FAILURE_BACKOFF_MS).toBe(5 * 60 * 1000);
  });

  it("masks secrets and caps the length of a discovery stderr line", () => {
    expect(discoveryStderrLogLine("Error: auth failed, Bearer xyz.789")).toBe(
      "Error: auth failed, Bearer [redacted]",
    );
    expect(discoveryStderrLogLine("Error: key sk-abcdefghijklmnop rejected")).toBe(
      "Error: key [redacted-api-key] rejected",
    );
    expect(discoveryStderrLogLine("Error: key moss_sk_abc_123 rejected")).toBe(
      "Error: key [redacted-api-key] rejected",
    );
    // A key-value secret is masked to the end of its value, and further.
    expect(discoveryStderrLogLine("config token=abc123 is invalid")).not.toContain("abc123");
    // Assembled at run time so that secret scanners do not read these test values as real keys.
    const FAKE_GITHUB_TOKEN = ["gh", "p_", "abcdefghijklmnop"].join("");
    const FAKE_GITHUB_PAT = ["githu", "b_pat_", "11ABCDEFG"].join("");
    const FAKE_AWS_KEY_ID = ["AK", "IA", "IOSFODNN7EXAMPLE"].join("");
    const FAKE_STRIPE_KEY = ["sk_l", "ive_", "51Habcdefghijklmn"].join("");
    for (const [line, secret] of [
      ["Error: request failed; Cookie: session=s3cr3tcookie; theme=dark", "s3cr3tcookie"],
      ["Error: Set-Cookie: auth=abcdef123456", "abcdef123456"],
      ["Error: proxy http://alice:hunter2@proxy.local:8080 refused", "hunter2"],
      [
        "Error: rejected eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
        "eyJzdWIiOiIxMjM0NTY3ODkwIn0",
      ],
      [`Error: git said ${FAKE_GITHUB_TOKEN}qrstuvwxyz0123456789`, FAKE_GITHUB_TOKEN],
      [`Error: ${FAKE_GITHUB_PAT}0123456789_abcdefghijklmnop`, FAKE_GITHUB_PAT],
      [`Error: AWS key ${FAKE_AWS_KEY_ID} denied`, FAKE_AWS_KEY_ID],
      [`Error: stripe ${FAKE_STRIPE_KEY} rejected`, FAKE_STRIPE_KEY],
      ["Error: ran mcp-server --api-key abc123secret --port 3000", "abc123secret"],
      ['Error: ran tool --token "quoted secret value"', "quoted secret value"],
    ] as const) {
      expect(discoveryStderrLogLine(line), line).not.toContain(secret);
    }
    // Ordinary text stays readable.
    expect(discoveryStderrLogLine("Error: invalid marketplace manifest at C:/plugins/m.json")).toBe(
      "Error: invalid marketplace manifest at C:/plugins/m.json",
    );
    expect(discoveryStderrLogLine(`ERROR ${"x".repeat(1_000)}`).length).toBeLessThanOrEqual(401);
  });
});

describe("thread checkpoint control", () => {
  it("uses the requested binary and archive for stopped external history reads", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    const discovery = vi
      .spyOn(
        manager as unknown as {
          getOrCreateDiscoverySession: (...args: unknown[]) => Promise<unknown>;
        },
        "getOrCreateDiscoverySession",
      )
      .mockResolvedValue(context);
    const codexOptions = { binaryPath: "/custom/codex", homePath: "/custom/archive" };
    sendRequest.mockResolvedValue({ thread: { id: "external", turns: [] } });
    await manager.readExternalThread({
      externalThreadId: "external",
      cwd: "/repo",
      codexOptions,
    });
    expect(discovery).toHaveBeenCalledWith("/repo", codexOptions);
  });
  it("does not spawn a fork runtime after cancellation during priority policy loading", async () => {
    const fake = createSyntheticCodexAppServer();
    const settings = await Effect.runPromise(
      Effect.gen(function* () {
        return yield* ServerSettingsService;
      }).pipe(Effect.provide(ServerSettingsService.layerTest())),
    );
    let release!: () => void;
    let policyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      policyStarted = resolve;
    });
    const services = ServiceMap.make(ServerSettingsService, {
      ...settings,
      getSettings: Effect.promise(() => {
        policyStarted();
        return new Promise<void>((resolve) => {
          release = resolve;
        });
      }).pipe(Effect.andThen(settings.getSettings)),
    });
    const { manager } = createSyntheticCodexManager(fake, services);
    const controller = new AbortController();
    const cwd = mkdtempSync(path.join(os.tmpdir(), "synara-codex-cancel-priority-"));
    try {
      const fork = manager.forkThread(
        {
          sourceThreadId: asThreadId("source-priority"),
          threadId: asThreadId("target-priority"),
          sourceResumeCursor: { threadId: "provider-source-thread" },
          cwd,
          runtimeMode: "full-access",
          expectedCodexContinuationGeneration: SYNTHETIC_CONTINUATION_GENERATION,
        },
        controller.signal,
      );
      const failure = expect(fork).rejects.toThrow();
      await started;
      controller.abort();
      release();
      await failure;
      expect(fake.requests).toEqual([]);
      expect(manager.listSessions()).toEqual([]);
    } finally {
      release?.();
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  it("does not spawn a fork runtime after import cancellation during version discovery", async () => {
    const { manager, sendRequest } = createThreadControlHarness();
    let releaseVersionCheck!: () => void;
    let versionCheckStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      versionCheckStarted = resolve;
    });
    vi.spyOn(
      manager as unknown as { assertSupportedCodexCliVersion: () => Promise<void> },
      "assertSupportedCodexCliVersion",
    ).mockImplementation(() => {
      versionCheckStarted();
      return new Promise<void>((resolve) => {
        releaseVersionCheck = resolve;
      });
    });
    const controller = new AbortController();
    const copied = manager.forkThread(
      {
        sourceThreadId: asThreadId("source"),
        threadId: asThreadId("target"),
        sourceResumeCursor: { threadId: "source" },
        cwd: os.tmpdir(),
        runtimeMode: "full-access",
        // The version gate runs before the pinned generation is verified.
        expectedCodexContinuationGeneration: "00000000-0000-4000-8000-000000000000",
      },
      controller.signal,
    );
    const failure = expect(copied).rejects.toThrow();
    await started;
    controller.abort();
    releaseVersionCheck();
    await failure;
    expect(manager.listSessions()).toEqual([]);
    expect(sendRequest).not.toHaveBeenCalled();
  });
  it("reads full paginated history and preserves native turn timestamps", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    sendRequest
      .mockRejectedValueOnce(
        new Error("includeTurns is not supported for paginated threads; use thread/turns/list"),
      )
      .mockResolvedValueOnce({ thread: { id: "thread_1", cwd: "/repo/source" } })
      .mockResolvedValueOnce({
        data: [
          {
            id: "turn_1",
            itemsView: "full",
            status: "completed",
            startedAt: 1700000000,
            completedAt: 1700000005,
            items: [{ type: "userMessage" }],
          },
        ],
        nextCursor: "page-2",
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: "turn_2",
            itemsView: "full",
            status: "completed",
            items: [{ type: "agentMessage", text: "done" }],
          },
        ],
        nextCursor: null,
      });
    const result = await manager.readThread(asThreadId("thread_1"));
    expect(result.cwd).toBe("/repo/source");
    expect(result.turns).toEqual([
      {
        id: "turn_1",
        status: "completed",
        startedAt: 1700000000,
        completedAt: 1700000005,
        items: [{ type: "userMessage" }],
      },
      { id: "turn_2", status: "completed", items: [{ type: "agentMessage", text: "done" }] },
    ]);
    expect(sendRequest).toHaveBeenNthCalledWith(4, context, "thread/turns/list", {
      threadId: "thread_1",
      itemsView: "full",
      sortDirection: "asc",
      limit: 100,
      cursor: "page-2",
    });
  });

  it("rejects repeated native history cursors instead of looping or truncating silently", async () => {
    const { manager, sendRequest } = createThreadControlHarness();
    sendRequest
      .mockRejectedValueOnce(new Error("full history is unavailable for paginated threads"))
      .mockResolvedValueOnce({ thread: { id: "thread_1" } })
      .mockResolvedValue({ data: [], nextCursor: "same-page" });
    await expect(manager.readThread(asThreadId("thread_1"))).rejects.toThrow("repeated");
    expect(sendRequest).toHaveBeenCalledTimes(4);
  });

  it("reads thread turns from thread/read", async () => {
    const { manager, context, requireSession, sendRequest } = createThreadControlHarness();
    sendRequest.mockResolvedValue({
      thread: {
        id: "thread_1",
        turns: [
          {
            id: "turn_1",
            items: [{ type: "userMessage", content: [{ type: "text", text: "hello" }] }],
          },
        ],
      },
    });

    const result = await manager.readThread(asThreadId("thread_1"));

    expect(requireSession).toHaveBeenCalledWith("thread_1");
    expect(sendRequest).toHaveBeenCalledWith(context, "thread/read", {
      threadId: "thread_1",
      includeTurns: true,
    });
    expect(result).toEqual({
      threadId: "thread_1",
      cwd: null,
      turns: [
        {
          id: "turn_1",
          items: [{ type: "userMessage", content: [{ type: "text", text: "hello" }] }],
        },
      ],
    });
  });

  it("reads thread turns from flat thread/read responses", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    sendRequest.mockResolvedValue({
      threadId: "thread_1",
      turns: [
        {
          id: "turn_1",
          items: [{ type: "userMessage", content: [{ type: "text", text: "hello" }] }],
        },
      ],
    });

    const result = await manager.readThread(asThreadId("thread_1"));

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/read", {
      threadId: "thread_1",
      includeTurns: true,
    });
    expect(result).toEqual({
      threadId: "thread_1",
      cwd: null,
      turns: [
        {
          id: "turn_1",
          items: [{ type: "userMessage", content: [{ type: "text", text: "hello" }] }],
        },
      ],
    });
  });

  it.each([
    "ordinary",
    "completed",
    "empty",
    "inProgress",
    "legacy-completed",
    "legacy-unknown",
    "legacy-invalid-date",
  ])(
    "forks a provider thread with an explicitly selected Standard tier (%s)",
    async (sourceStatus) => {
      const requireCompletedSource = sourceStatus !== "ordinary";
      const homePath = mkdtempSync(path.join(os.tmpdir(), "moss-codex-fork-tier-"));
      writeFileSync(path.join(homePath, "app-server"), "process.stdin.resume();\n");
      const previousMossHome = process.env.MOSS_HOME;
      process.env.MOSS_HOME = path.join(homePath, "moss-home");
      const { manager, sendRequest } = createThreadControlHarness({
        teardownProcessTree: retireOwnedChildWithoutProofWindow,
      });
      vi.spyOn(
        manager as unknown as { assertSupportedCodexCliVersion: () => Promise<void> },
        "assertSupportedCodexCliVersion",
      ).mockResolvedValue(undefined);
      const sourceTurns =
        sourceStatus === "empty"
          ? []
          : [
              {
                id: "completed-source-turn",
                ...(sourceStatus.startsWith("legacy-")
                  ? {}
                  : { status: sourceStatus === "ordinary" ? "completed" : sourceStatus }),
                ...(sourceStatus === "legacy-completed" ? { completedAt: 1700000005 } : {}),
                ...(sourceStatus === "legacy-invalid-date" ? { completedAt: "invalid" } : {}),
                items: [],
              },
            ];
      sendRequest.mockImplementation(async (_context, method) => {
        if (method === "thread/read") throw new Error("Full history exceeds 16 MiB");
        if (method === "thread/turns/list") return { data: sourceTurns, nextCursor: null };
        return { thread: { id: "thread_forked", turns: [] } };
      });

      try {
        await buildCodexProcessEnv({ env: { MOSS_HOME: process.env.MOSS_HOME }, homePath });
        const generation = readCodexSharedContinuationGeneration({
          env: { MOSS_HOME: process.env.MOSS_HOME },
          homePath,
        });
        expect(generation).toMatch(/^[0-9a-f-]{36}$/);
        const fork = manager.forkThread({
          sourceThreadId: asThreadId("thread_1"),
          sourceResumeCursor: {
            threadId: "thread_1",
          },
          threadId: asThreadId("thread_2"),
          lifecycleGeneration: "import-generation",
          expectedCodexContinuationGeneration: generation!,
          requireCompletedSource,
          cwd: homePath,
          providerOptions: { codex: { binaryPath: process.execPath, homePath } },
          modelSelection: {
            provider: "codex",
            model: "gpt-5.4",
            options: { fastMode: false },
          },
          runtimeMode: "full-access",
        });
        if (["inProgress", "legacy-unknown", "legacy-invalid-date"].includes(sourceStatus)) {
          await expect(fork).rejects.toThrow("finish its turn");
          expect(sendRequest.mock.calls.some(([, method]) => method === "thread/fork")).toBe(false);
          return;
        }
        const result = await fork;

        const forkRequest = sendRequest.mock.calls.find(([, method]) => method === "thread/fork");
        expect(forkRequest?.[2]).toMatchObject({
          threadId: "thread_1",
          deferGoalContinuation: true,
          serviceTier: "default",
          approvalPolicy: "never",
          sandbox: "danger-full-access",
        });
        expect(forkRequest?.[2]).toMatchObject(
          requireCompletedSource
            ? {
                ...(sourceStatus === "empty" ? {} : { lastTurnId: "completed-source-turn" }),
                excludeTurns: true,
              }
            : {},
        );
        expect(forkRequest?.[0]).toMatchObject({ lifecycleGeneration: "import-generation" });
        expect(
          sendRequest.mock.calls.some(
            ([, method]) => method === "thread/resume" || method === "turn/start",
          ),
        ).toBe(false);
        expect(result).toEqual({
          threadId: "thread_2",
          resumeCursor: {
            threadId: "thread_forked",
          },
        });
      } finally {
        await manager.stopAll();
        if (previousMossHome === undefined) {
          delete process.env.MOSS_HOME;
        } else {
          process.env.MOSS_HOME = previousMossHome;
        }
        rmSync(homePath, { recursive: true, force: true });
      }
    },
  );

  // Reproduces the production import failure where a Codex source session was
  // killed mid-turn (common for scratch cwds that no longer exist): its last
  // turn keeps a terminal "interrupted" status without a completion record, so
  // the completed-source gate passes but Codex rejects the anchored fork.
  function createForkAnchorHarness(input: {
    readonly retryable: boolean;
    readonly acceptedAnchor?: string;
  }) {
    const homePath = mkdtempSync(path.join(os.tmpdir(), "moss-codex-fork-anchor-"));
    writeFileSync(path.join(homePath, "app-server"), "process.stdin.resume();\n");
    const previousMossHome = process.env.MOSS_HOME;
    process.env.MOSS_HOME = path.join(homePath, "moss-home");
    const { manager, sendRequest } = createThreadControlHarness({
      teardownProcessTree: retireOwnedChildWithoutProofWindow,
    });
    vi.spyOn(
      manager as unknown as { assertSupportedCodexCliVersion: () => Promise<void> },
      "assertSupportedCodexCliVersion",
    ).mockResolvedValue(undefined);
    const forkRequests: unknown[] = [];
    sendRequest.mockImplementation(async (_context: unknown, method: unknown, params: unknown) => {
      if (method === "thread/turns/list") {
        return {
          data: [{ id: "interrupted-source-turn", status: "interrupted", items: [] }],
          nextCursor: null,
        };
      }
      if (method === "thread/fork") {
        forkRequests.push(params);
        const anchor = (params as { lastTurnId?: string }).lastTurnId;
        if (anchor !== undefined && anchor === input.acceptedAnchor)
          return { thread: { id: "thread_forked", turns: [] } };
        if (anchor !== undefined || !input.retryable) {
          throw new Error(
            `lastTurnId '${anchor ?? "interrupted-source-turn"}' identifies an in-progress turn`,
          );
        }
      }
      return { thread: { id: "thread_forked", turns: [] } };
    });
    const cleanup = async () => {
      await manager.stopAll();
      if (previousMossHome === undefined) {
        delete process.env.MOSS_HOME;
      } else {
        process.env.MOSS_HOME = previousMossHome;
      }
      rmSync(homePath, { recursive: true, force: true });
    };
    return { cleanup, forkRequests, homePath, manager };
  }

  it.each([true, false])(
    "never drops a selected earlier fork boundary (native acceptance: %s)",
    async (accepted) => {
      const anchor = TurnId.makeUnsafe("selected-earlier-turn");
      const { cleanup, forkRequests, homePath, manager } = createForkAnchorHarness({
        retryable: true,
        ...(accepted ? { acceptedAnchor: anchor } : {}),
      });
      try {
        await buildCodexProcessEnv({ env: { MOSS_HOME: process.env.MOSS_HOME }, homePath });
        const generation = readCodexSharedContinuationGeneration({
          env: { MOSS_HOME: process.env.MOSS_HOME },
          homePath,
        });
        const fork = manager.forkThread({
          sourceThreadId: asThreadId("thread_1"),
          sourceResumeCursor: { threadId: "thread_1" },
          threadId: asThreadId("thread_2"),
          throughTurnId: anchor,
          requireCompletedSource: true,
          expectedCodexContinuationGeneration: generation!,
          cwd: homePath,
          providerOptions: { codex: { binaryPath: process.execPath, homePath } },
          runtimeMode: "full-access",
        });
        if (accepted)
          await expect(fork).resolves.toMatchObject({
            resumeCursor: { threadId: "thread_forked" },
          });
        else await expect(fork).rejects.toThrow("in progress");
        expect(forkRequests).toHaveLength(1);
        expect(forkRequests[0]).toMatchObject({ threadId: "thread_1", lastTurnId: anchor });
      } finally {
        await cleanup();
      }
    },
  );

  it("retries an import fork without the turn anchor when Codex rejects the killed source turn's anchor", async () => {
    const { cleanup, forkRequests, homePath, manager } = createForkAnchorHarness({
      retryable: true,
    });
    try {
      await buildCodexProcessEnv({ env: { MOSS_HOME: process.env.MOSS_HOME }, homePath });
      const generation = readCodexSharedContinuationGeneration({
        env: { MOSS_HOME: process.env.MOSS_HOME },
        homePath,
      });
      const result = await manager.forkThread({
        sourceThreadId: asThreadId("thread_1"),
        sourceResumeCursor: { threadId: "thread_1" },
        threadId: asThreadId("thread_2"),
        expectedCodexContinuationGeneration: generation!,
        requireCompletedSource: true,
        cwd: homePath,
        providerOptions: { codex: { binaryPath: process.execPath, homePath } },
        runtimeMode: "full-access",
      });

      expect(result).toEqual({
        threadId: "thread_2",
        resumeCursor: { threadId: "thread_forked" },
      });
      expect(forkRequests).toHaveLength(2);
      expect(forkRequests[0]).toMatchObject({
        threadId: "thread_1",
        excludeTurns: true,
        deferGoalContinuation: true,
        lastTurnId: "interrupted-source-turn",
      });
      expect(forkRequests[1]).toMatchObject({
        threadId: "thread_1",
        excludeTurns: true,
        deferGoalContinuation: true,
      });
      expect(forkRequests[1]).not.toHaveProperty("lastTurnId");
    } finally {
      await cleanup();
    }
  });

  it("keeps the friendly in-progress error when the unanchored retry is also rejected", async () => {
    const { cleanup, forkRequests, homePath, manager } = createForkAnchorHarness({
      retryable: false,
    });
    try {
      await buildCodexProcessEnv({ env: { MOSS_HOME: process.env.MOSS_HOME }, homePath });
      const generation = readCodexSharedContinuationGeneration({
        env: { MOSS_HOME: process.env.MOSS_HOME },
        homePath,
      });
      await expect(
        manager.forkThread({
          sourceThreadId: asThreadId("thread_1"),
          sourceResumeCursor: { threadId: "thread_1" },
          threadId: asThreadId("thread_2"),
          expectedCodexContinuationGeneration: generation!,
          requireCompletedSource: true,
          cwd: homePath,
          providerOptions: { codex: { binaryPath: process.execPath, homePath } },
          runtimeMode: "full-access",
        }),
      ).rejects.toThrow("Finish or stop it in Codex, then retry the import.");
      expect(forkRequests).toHaveLength(2);
      expect(forkRequests[1]).not.toHaveProperty("lastTurnId");
    } finally {
      await cleanup();
    }
  });

  it("reverts before the oldest rolled-back turn and resets session running state", async () => {
    const { manager, context, sendRequest, updateSession } = createThreadControlHarness();
    sendRequest.mockImplementation(async (_context: unknown, method: unknown) => {
      if (method === "thread/turns/list") {
        return { data: [{ id: "turn_3" }, { id: "turn_2" }], nextCursor: "older" };
      }
      return { thread: { id: "thread_1", turns: [] } };
    });

    const result = await manager.rollbackThread(asThreadId("thread_1"), 2);

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/turns/list", {
      threadId: "thread_1",
      itemsView: "notLoaded",
      sortDirection: "desc",
      limit: 2,
    });
    expect(sendRequest).toHaveBeenCalledWith(context, "thread/revert", {
      threadId: "thread_1",
      beforeTurnId: "turn_2",
    });
    expect(sendRequest.mock.calls.some(([, method]) => method === "thread/rollback")).toBe(false);
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
    });
    expect(result).toEqual({
      threadId: "thread_1",
      cwd: null,
      turns: [],
    });
  });

  it("pages history to find the revert boundary", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    sendRequest.mockImplementation(async (_context: unknown, method: unknown, params: unknown) => {
      if (method === "thread/turns/list") {
        const { cursor } = params as { cursor?: string };
        return cursor === undefined
          ? { data: [{ id: "turn_5" }, { id: "turn_4" }], nextCursor: "page_2" }
          : { data: [{ id: "turn_3" }, { id: "turn_2" }], nextCursor: "page_3" };
      }
      return { thread: { id: "thread_1", turns: [] } };
    });

    await manager.rollbackThread(asThreadId("thread_1"), 3);

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/turns/list", {
      threadId: "thread_1",
      itemsView: "notLoaded",
      sortDirection: "desc",
      limit: 1,
      cursor: "page_2",
    });
    expect(sendRequest).toHaveBeenCalledWith(context, "thread/revert", {
      threadId: "thread_1",
      beforeTurnId: "turn_3",
    });
  });

  it("falls back to thread/rollback on app-servers without thread/revert", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    sendRequest.mockImplementation(async (_context: unknown, method: unknown) => {
      if (method === "thread/turns/list") return { data: [{ id: "turn_1" }] };
      if (method === "thread/revert") {
        throw new Error(
          "thread/revert failed: Invalid request: unknown variant `thread/revert`, expected one of `thread/rollback`, `thread/turns/list`",
        );
      }
      return { thread: { id: "thread_1", turns: [] } };
    });

    await manager.rollbackThread(asThreadId("thread_1"), 1);

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/rollback", {
      threadId: "thread_1",
      numTurns: 1,
    });
  });

  it("does not mistake the method list in an unknown-variant error for support", () => {
    const error = new Error(
      "thread/rollback failed: Invalid request: unknown variant `thread/rollback`, expected one of `thread/revert`, `thread/turns/list`",
    );
    expect(isUnsupportedCodexMethodError(error, "thread/rollback")).toBe(true);
    expect(isUnsupportedCodexMethodError(error, "thread/revert")).toBe(false);
    expect(
      isUnsupportedCodexMethodError(new Error("x failed: Method not found"), "thread/revert"),
    ).toBe(true);
    expect(
      isUnsupportedCodexMethodError(
        new Error("thread/revert failed: ephemeral threads do not support thread/revert"),
        "thread/revert",
      ),
    ).toBe(false);
  });

  it("reads the thread instead of reverting when Codex has no turns", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    sendRequest.mockImplementation(async (_context: unknown, method: unknown) =>
      method === "thread/turns/list" ? { data: [] } : { thread: { id: "thread_1", turns: [] } },
    );

    await manager.rollbackThread(asThreadId("thread_1"), 1);

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/read", {
      threadId: "thread_1",
      includeTurns: false,
    });
    expect(
      sendRequest.mock.calls.some(
        ([, method]) => method === "thread/revert" || method === "thread/rollback",
      ),
    ).toBe(false);
  });

  it("retries review interrupt with the latest review turn from thread/read after timeout", async () => {
    const { manager, context, sendRequest, updateSession } = createThreadControlHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_review_old";
    context.reviewTurnIds.add("turn_review_old");

    sendRequest
      .mockRejectedValueOnce(new Error("Timed out waiting for turn/interrupt."))
      .mockResolvedValueOnce({
        thread: {
          id: "thread_1",
          turns: [
            {
              id: "turn_review_new",
              items: [{ type: "enteredReviewMode" }],
            },
          ],
        },
      })
      .mockResolvedValueOnce({});

    await manager.interruptTurn(asThreadId("thread_1"));

    expect(sendRequest).toHaveBeenNthCalledWith(1, context, "turn/interrupt", {
      threadId: "thread_1",
      turnId: "turn_review_old",
    });
    expect(sendRequest).toHaveBeenNthCalledWith(2, context, "thread/read", {
      threadId: "thread_1",
      includeTurns: true,
    });
    expect(sendRequest).toHaveBeenNthCalledWith(3, context, "turn/interrupt", {
      threadId: "thread_1",
      turnId: "turn_review_new",
    });
    expect(updateSession).toHaveBeenCalledWith(context, {
      activeTurnId: "turn_review_new",
    });
  });

  it("cancels the exact gateway turn even when Codex omits MCP cancellation notifications", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    let settleCancellation: (() => void) | undefined;
    const cancelTurn = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settleCancellation = resolve;
        }),
    );
    const release = vi.fn();
    context.session.status = "running";
    context.session.activeTurnId = "turn-with-live-browser-wait";
    Object.assign(context, {
      gatewaySessionLease: {
        connection: {
          url: "http://127.0.0.1:48123/mcp",
          bearerToken: "gateway-token",
        },
        cancelTurn,
        retireTurn: vi.fn(() => Promise.resolve()),
        release,
      },
    });
    sendRequest.mockResolvedValue({});

    let interruptSettled = false;
    const interrupt = manager.interruptTurn(asThreadId("thread_1")).then(() => {
      interruptSettled = true;
    });
    await vi.waitFor(() => expect(cancelTurn).toHaveBeenCalledOnce());
    await Promise.resolve();

    expect(interruptSettled).toBe(false);
    expect(cancelTurn).toHaveBeenCalledWith("turn-with-live-browser-wait");
    expect(release).toHaveBeenCalledOnce();
    expect(sendRequest).toHaveBeenCalledWith(context, "turn/interrupt", {
      threadId: "thread_1",
      turnId: "turn-with-live-browser-wait",
    });
    settleCancellation?.();
    await interrupt;
    expect(interruptSettled).toBe(true);
  });

  it("tombstones the parent gateway turn when stopping one collab child", async () => {
    const { manager, context, sendRequest } = createThreadControlHarness();
    const cancelTurn = vi.fn(() => Promise.resolve());
    const release = vi.fn();
    context.session.status = "running";
    context.session.activeTurnId = "turn-parent";
    Object.assign(context, {
      gatewaySessionLease: {
        connection: {
          url: "http://127.0.0.1:48123/mcp",
          bearerToken: "gateway-token",
        },
        cancelTurn,
        retireTurn: vi.fn(() => Promise.resolve()),
        release,
      },
    });
    sendRequest.mockResolvedValue({});

    await manager.interruptTurn(
      asThreadId("thread_1"),
      TurnId.makeUnsafe("turn-child"),
      "provider-child",
    );

    expect(cancelTurn).toHaveBeenCalledOnce();
    expect(cancelTurn).toHaveBeenCalledWith("turn-parent");
    expect(release).toHaveBeenCalledOnce();
    expect(sendRequest).toHaveBeenCalledWith(context, "turn/interrupt", {
      threadId: "provider-child",
      turnId: "turn-child",
    });
  });

  it.each([
    { gateway: true, interruptFails: false },
    { gateway: true, interruptFails: true },
    { gateway: false, interruptFails: true },
  ])(
    "announces gateway retirement after a watchdog abort (gateway=$gateway, interruptFails=$interruptFails)",
    async ({ gateway, interruptFails }) => {
      const { manager, context, sendRequest, updateSession, emitEvent } =
        createThreadControlHarness();
      const threadId = asThreadId("thread_1");
      const turnId = TurnId.makeUnsafe("stalled-turn");
      const release = vi.fn();
      const cancelTurn = vi.fn(() => Promise.resolve());
      const sessionContext = Object.assign(context, {
        gatewayCredentialRetired: false,
        ...(gateway
          ? {
              gatewaySessionLease: {
                connection: { url: "http://127.0.0.1:48123/mcp", bearerToken: "gateway-token" },
                cancelTurn,
                retireTurn: vi.fn(() => Promise.resolve()),
                release,
              },
            }
          : {}),
      });
      const sessions = (manager as unknown as { sessions: Map<ThreadId, typeof sessionContext> })
        .sessions;
      sessions.set(threadId, sessionContext);
      context.session.status = "running";
      context.session.activeTurnId = turnId;
      updateSession.mockRestore();
      if (interruptFails) {
        sendRequest.mockRejectedValue(
          new Error(
            "turn/interrupt failed: expected active turn id stalled-turn but found older-turn",
          ),
        );
      } else {
        // An acknowledgement alone does not supply the missing terminal event.
        sendRequest.mockResolvedValue({});
      }

      try {
        await manager.abandonTurn(threadId, turnId, "Codex stopped responding.");

        expect(release).toHaveBeenCalledTimes(gateway ? 1 : 0);
        expect(cancelTurn.mock.calls).toEqual(gateway ? [[turnId]] : []);
        expect(sessionContext.gatewayCredentialRetired).toBe(gateway);
        expect(context.session.status).toBe("ready");
        expect(manager.isTurnActive(threadId, turnId)).toBe(false);
        expect(emitEvent).toHaveBeenCalledOnce();
        expect(emitEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            method: "turn/aborted",
            threadId,
            turnId,
            lifecycleGeneration: "generation-request-a",
            payload: {
              turn: { id: turnId, status: "aborted" },
              abandonedBy: "turnIdleWatchdog",
              ...(gateway ? { [AGENT_GATEWAY_TURN_AUTHORITY_RETIRED]: true } : {}),
            },
          }),
        );
        if (gateway) {
          await expect(manager.sendTurn({ threadId, input: "continue?" })).rejects.toThrow(
            "gateway authority is retired",
          );
        }
        expect(sendRequest).toHaveBeenCalledOnce();
      } finally {
        sessions.clear();
      }
    },
  );

  it("keeps Moss's reason when Codex settles an abandoned turn as interrupted", async () => {
    const { manager, context, sendRequest, updateSession, emitEvent } =
      createThreadControlHarness();
    const threadId = asThreadId("thread_1");
    const turnId = TurnId.makeUnsafe("stalled-turn");
    const sessions = (manager as unknown as { sessions: Map<ThreadId, typeof context> }).sessions;
    sessions.set(threadId, context);
    context.session.status = "running";
    context.session.activeTurnId = turnId;
    updateSession.mockRestore();
    const handleServerNotification = (
      manager as unknown as {
        handleServerNotification: (ctx: unknown, notification: unknown) => void;
      }
    ).handleServerNotification.bind(manager);
    sendRequest.mockImplementation(async () => {
      handleServerNotification(context, {
        method: "turn/completed",
        params: { threadId: "thread_1", turn: { id: turnId, status: "interrupted" } },
      });
      return {};
    });

    try {
      await manager.abandonTurn(threadId, turnId, "The provider could not complete this request.");

      expect(context.session.status).toBe("error");
      expect((context.session as { lastError?: string }).lastError).toBe(
        "The provider could not complete this request.",
      );
      expect(emitEvent).toHaveBeenCalledOnce();
      expect(emitEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          method: "turn/completed",
          turnId,
          payload: expect.objectContaining({
            turn: {
              id: turnId,
              status: "failed",
              error: { message: "The provider could not complete this request." },
            },
          }),
        }),
      );
    } finally {
      sessions.clear();
    }
  });

  it("leaves another turn's interruption alone while one is being abandoned", () => {
    const { manager, context, updateSession, emitEvent } = createThreadControlHarness();
    const handleServerNotification = (
      manager as unknown as {
        handleServerNotification: (ctx: unknown, notification: unknown) => void;
      }
    ).handleServerNotification.bind(manager);
    Object.assign(context, {
      abandonedTurn: { turnId: TurnId.makeUnsafe("stalled-turn"), detail: "Moss's reason." },
    });
    context.session.status = "running";
    context.session.activeTurnId = "other-turn";
    updateSession.mockRestore();

    handleServerNotification(context, {
      method: "turn/completed",
      params: { threadId: "thread_1", turn: { id: "other-turn", status: "interrupted" } },
    });

    expect(context.session.status).toBe("ready");
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ turn: { id: "other-turn", status: "interrupted" } }),
      }),
    );
  });

  it("settles review interrupt when thread/read already shows exited review mode", async () => {
    const { manager, context, sendRequest, updateSession } = createThreadControlHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_review_old";
    context.reviewTurnIds.add("turn_review_old");

    sendRequest
      .mockRejectedValueOnce(new Error("Timed out waiting for turn/interrupt."))
      .mockResolvedValueOnce({
        thread: {
          id: "thread_1",
          turns: [
            {
              id: "turn_review_old",
              items: [{ type: "enteredReviewMode" }, { type: "exitedReviewMode" }],
            },
          ],
        },
      });

    await manager.interruptTurn(asThreadId("thread_1"));

    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
      lastError: undefined,
    });
  });

  it("settles a stale local turn when Codex reports that it is already idle", async () => {
    const { manager, context, sendRequest, updateSession, emitEvent } =
      createThreadControlHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_stale";
    sendRequest.mockRejectedValue(new Error("turn/interrupt failed: no active turn to interrupt"));

    await expect(manager.interruptTurn(asThreadId("thread_1"))).resolves.toBeUndefined();

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "notification",
        method: "turn/aborted",
        threadId: "thread_1",
        turnId: "turn_stale",
        lifecycleGeneration: "generation-request-a",
      }),
    );
    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
      lastError: undefined,
    });
  });

  it("emits compaction progress before waiting for thread/compact/start", async () => {
    const { manager, context, sendRequest, updateSession, emitEvent } =
      createThreadControlHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_compact";
    let resolveRequest: (() => void) | undefined;
    sendRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = () => resolve({});
        }),
    );

    const compactPromise = manager.compactThread(asThreadId("thread_1"));

    await vi.waitFor(() => {
      expect(sendRequest).toHaveBeenCalledWith(context, "thread/compact/start", {
        threadId: "thread_1",
      });
      expect(updateSession).toHaveBeenCalledWith(context, {
        status: "running",
      });
      expect(emitEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "notification",
          provider: "codex",
          threadId: "thread_1",
          method: "thread/compacting",
          message: "Compacting context",
          payload: {
            threadId: "thread_1",
            state: "compacting",
          },
        }),
      );
    });

    resolveRequest?.();
    await compactPromise;
  });

  it("marks only the compaction items of the turn an idle compaction starts", async () => {
    const { manager, context, sendRequest, emitEvent } = createThreadControlHarness();
    sendRequest.mockResolvedValue({});
    const compactionItem = (method: string, turnId: string) => ({
      method,
      params: {
        threadId: "thread_1",
        turnId,
        item: { type: "contextCompaction", id: `compaction_${turnId}` },
      },
    });

    await manager.compactThread(asThreadId("thread_1"));
    handleServerNotificationForTest(
      manager,
      context,
      compactionItem("item/started", "turn_compact"),
    );
    handleServerNotificationForTest(
      manager,
      context,
      compactionItem("item/completed", "turn_compact"),
    );
    handleServerNotificationForTest(manager, context, {
      method: "turn/completed",
      params: { threadId: "thread_1", turn: { id: "turn_compact", status: "interrupted" } },
    });
    // A later automatic compaction belongs to ordinary work.
    handleServerNotificationForTest(manager, context, compactionItem("item/started", "turn_work"));

    const itemEvents = emitEvent.mock.calls
      .map(([event]) => event as { method: string; turnId?: string; payload?: unknown })
      .filter((event) => event.method.startsWith("item/"));
    expect(
      itemEvents.map((event) => [
        event.method,
        event.turnId,
        (event.payload as Record<string, unknown>)[CODEX_MANUAL_COMPACTION_MARKER] === true,
      ]),
    ).toEqual([
      ["item/started", "turn_compact", true],
      ["item/completed", "turn_compact", true],
      ["item/started", "turn_work", false],
    ]);
  });

  it("settles a stopped manual compaction as declined", async () => {
    const { manager, context, sendRequest, emitEvent } = createThreadControlHarness();
    sendRequest.mockResolvedValue({});
    await manager.compactThread(asThreadId("thread_1"));
    handleServerNotificationForTest(manager, context, {
      method: "item/started",
      params: {
        threadId: "thread_1",
        turnId: "turn_compact",
        item: { type: "contextCompaction", id: "compaction_1" },
      },
    });
    context.session.status = "running";
    context.session.activeTurnId = "turn_compact";
    emitEvent.mockClear();

    await manager.interruptTurn(asThreadId("thread_1"), TurnId.makeUnsafe("turn_compact"));

    expect(sendRequest).toHaveBeenCalledWith(context, "turn/interrupt", {
      threadId: "thread_1",
      turnId: "turn_compact",
    });
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/completed",
        turnId: "turn_compact",
        payload: expect.objectContaining({
          item: { type: "contextCompaction", id: "compaction_1", status: "declined" },
          [CODEX_MANUAL_COMPACTION_MARKER]: true,
        }),
      }),
    );
  });

  it("leaves progress to Codex's own compaction turn when compacting outside a turn", async () => {
    const { manager, context, sendRequest, updateSession, emitEvent } =
      createThreadControlHarness();
    sendRequest.mockResolvedValue({});

    await manager.compactThread(asThreadId("thread_1"));

    expect(sendRequest).toHaveBeenCalledWith(context, "thread/compact/start", {
      threadId: "thread_1",
    });
    // Not "running" without a turn id, and no turn-less progress row that would
    // outlive the compaction turn Codex is about to start.
    expect(updateSession).not.toHaveBeenCalled();
    expect(emitEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: "thread/compacting" }),
    );
  });
});

describe("respondToRequest", () => {
  it("keeps acceptForSession active for later Codex turns", async () => {
    const { manager, context, requireSession, writeMessage, emitEvent, sendRequest } =
      createPendingApprovalHarness();

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );

    expect(requireSession).toHaveBeenCalledWith("thread_1");
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 42,
      result: {
        decision: "acceptForSession",
      },
    });
    expect(context.sessionApprovalOverride).toEqual(fullAccessTurnOverrides);
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/requestApproval/decision",
        lifecycleGeneration: "generation-request-a",
        requestKind: "command",
        payload: {
          requestId: "req-approval-1",
          requestKind: "command",
          decision: "acceptForSession",
        },
      }),
    );

    await manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Continue without asking again",
    });

    expect(sendRequest).toHaveBeenLastCalledWith(context, "turn/start", {
      threadId: "thread_1",
      ...fullAccessTurnOverrides,
      summary: "auto",
      input: [
        {
          type: "text",
          text: "Continue without asking again",
          text_elements: [],
        },
      ],
      model: "gpt-5.3-codex",
    });
  });

  it("auto-resolves later approval requests during an always-allowed Codex session", async () => {
    const { manager, context, writeMessage, emitEvent } = createPendingApprovalHarness();

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );
    writeMessage.mockClear();
    emitEvent.mockClear();

    await (
      manager as unknown as {
        handleServerRequest: (context: unknown, request: Record<string, unknown>) => Promise<void>;
      }
    ).handleServerRequest(context, {
      jsonrpc: "2.0",
      id: 99,
      method: "item/fileChange/requestApproval",
      params: {
        turnId: "turn_2",
        itemId: "item_file_change",
        path: "apps/web/src/components/chat/ComposerPendingApprovalActions.tsx",
      },
    });

    expect(context.pendingApprovals.size).toBe(0);
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 99,
      result: {
        decision: "acceptForSession",
      },
    });
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "notification",
        method: "item/requestApproval/decision",
        turnId: "turn_2",
        itemId: "item_file_change",
        requestKind: "file-change",
        payload: expect.objectContaining({
          requestKind: "file-change",
          decision: "acceptForSession",
        }),
      }),
    );
    expect(
      emitEvent.mock.calls.some(([event]) => (event as { kind?: string }).kind === "request"),
    ).toBe(false);
  });

  it("WALK-12 N12-1: an edit approval carries the changes of the item Codex announced", async () => {
    const { manager, context, emitEvent } = createPendingApprovalHarness();
    const changes = [
      {
        path: "/tmp/walk/run/code/index.js",
        kind: { type: "update", move_path: null },
        diff: "@@ -1,3 +1,7 @@\n+export const sub = (a, b) => a - b;\n",
      },
    ];
    const notify = (method: string, status: string) =>
      (
        manager as unknown as {
          handleServerNotification: (context: unknown, notification: unknown) => void;
        }
      ).handleServerNotification(context, {
        method,
        params: {
          threadId: "thread_1",
          turnId: "turn_2",
          item: { type: "fileChange", id: "call_patch", changes, status },
        },
      });
    notify("item/started", "inProgress");
    emitEvent.mockClear();

    // Codex 0.166 sends no path on the request itself.
    await handleServerRequestForTest(manager, context, {
      id: 102,
      method: "item/fileChange/requestApproval",
      params: { threadId: "thread_1", turnId: "turn_2", itemId: "call_patch", startedAtMs: 1 },
    });

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "request",
        method: "item/fileChange/requestApproval",
        payload: expect.objectContaining({ itemId: "call_patch", changes }),
      }),
    );

    notify("item/completed", "completed");
    emitEvent.mockClear();
    await handleServerRequestForTest(manager, context, {
      id: 103,
      method: "item/fileChange/requestApproval",
      params: { threadId: "thread_1", turnId: "turn_2", itemId: "call_patch", startedAtMs: 2 },
    });
    const later = emitEvent.mock.calls.find(
      ([event]) => (event as { kind?: string }).kind === "request",
    )?.[0] as { payload: Record<string, unknown> };
    expect(later.payload.changes).toBeUndefined();
  });

  it("keeps later permission-profile requests interactive during an always-allowed session", async () => {
    const { manager, context, writeMessage, emitEvent } = createPendingApprovalHarness();
    const permissions = {
      network: { enabled: true },
      fileSystem: { read: ["/tmp/example"] },
    };

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );
    writeMessage.mockClear();
    emitEvent.mockClear();

    await handleServerRequestForTest(manager, context, {
      id: 100,
      method: "item/permissions/requestApproval",
      params: {
        turnId: "turn_2",
        itemId: "item_permissions",
        permissions,
      },
    });

    expect(context.pendingApprovals.size).toBe(1);
    expect(Array.from(context.pendingApprovals.values())[0]).toEqual(
      expect.objectContaining({
        method: "item/permissions/requestApproval",
        requestedPermissions: permissions,
      }),
    );
    expect(writeMessage).not.toHaveBeenCalled();
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "request",
        method: "item/permissions/requestApproval",
        requestKind: "permissions",
      }),
    );
  });

  it("does not sweep a pending permission-profile request into always allow", async () => {
    const { manager, context, writeMessage } = createPendingApprovalHarness();
    const permissions = {
      network: { enabled: true },
    };

    await handleServerRequestForTest(manager, context, {
      id: 101,
      method: "item/permissions/requestApproval",
      params: {
        turnId: "turn_1",
        itemId: "item_permissions",
        permissions,
      },
    });
    const permissionRequestId = Array.from(context.pendingApprovals.keys()).find(
      (requestId) => requestId !== "req-approval-1",
    );
    if (permissionRequestId === undefined) {
      throw new Error("Expected the permission-profile request to remain pending.");
    }

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );

    expect(context.pendingApprovals.has(permissionRequestId)).toBe(true);
    expect(writeMessage).not.toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        id: 101,
      }),
    );
  });

  it("leaves pending MCP tool approvals alone when a command is accepted for the session", async () => {
    const { manager, context, writeMessage } = createPendingApprovalHarness();

    await handleServerRequestForTest(manager, context, {
      id: 100,
      method: "mcpServer/elicitation/request",
      params: {
        turnId: "turn_2",
        mode: "form",
        message: "Approve this tool call",
        _meta: {
          codex_approval_kind: "mcp_tool_call",
          persist: ["session"],
          tool_name: "computer_launch_app",
          tool_params_display: [{ name: "app", value: "kcalc" }],
        },
      },
    });

    const mcpRequest = [...context.pendingApprovals.values()].find(
      (request) => String(request.method) === "mcpServer/elicitation/request",
    );
    if (!mcpRequest) {
      throw new Error("Expected the MCP tool approval to remain pending.");
    }

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );

    // The command grant is not a tool grant: the tool approval still waits for its own answer.
    expect(context.pendingApprovals.has(mcpRequest.requestId)).toBe(true);
    expect(writeMessage).not.toHaveBeenCalledWith(context, expect.objectContaining({ id: 100 }));
  });

  it("keeps asking for MCP tool approvals while a command session grant is active", async () => {
    const { manager, context, writeMessage } = createPendingApprovalHarness();

    await manager.respondToRequest(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-approval-1"),
      "acceptForSession",
    );
    expect(context.sessionApprovalOverride).toBeDefined();

    await handleServerRequestForTest(manager, context, {
      id: 100,
      method: "mcpServer/elicitation/request",
      params: {
        turnId: "turn_2",
        mode: "form",
        message: "Approve this tool call",
        _meta: {
          codex_approval_kind: "mcp_tool_call",
          persist: ["session"],
          tool_name: "mcp_tool",
          tool_params_display: [{ name: "app", value: "kcalc" }],
        },
      },
    });

    const mcpRequest = [...context.pendingApprovals.values()].find(
      (request) => String(request.method) === "mcpServer/elicitation/request",
    );
    expect(mcpRequest).toBeDefined();
    expect(writeMessage).not.toHaveBeenCalledWith(context, expect.objectContaining({ id: 100 }));
  });
});

describe("MCP tool call elicitation approvals", () => {
  const approvalParams = (persist: ReadonlyArray<string> | string = ["session"]) => ({
    threadId: "provider_parent",
    turnId: "turn_mcp",
    serverName: "moss",
    mode: "form",
    message: "Allow Moss to launch the calculator?",
    requestedSchema: { type: "object", properties: {} },
    _meta: {
      codex_approval_kind: "mcp_tool_call",
      persist,
      tool_name: "computer_launch_app",
      tool_params: { app: "kcalc" },
      tool_params_display: [{ name: "app", value: "kcalc", display_name: "app" }],
    },
  });

  function computerApprovalHarness() {
    const harness = createCollabNotificationHarness();
    const context = Object.assign(harness.context, {
      enableComputerControl: true,
      activeInteractionMode: "default",
      gatewaySessionLease: { release: vi.fn() } as { release: () => void } | undefined,
    });
    context.session.runtimeMode = "approval-required";
    context.session.activeTurnId = "turn_mcp";
    return { ...harness, context };
  }

  it.each([
    ["full-access", false],
    ["approval-required", true],
    ["auto", true],
  ] as const)(
    "accepts Hub tool approval in %s with coordinator grant=%s",
    async (runtimeMode, autoApproveMossTools) => {
      const { manager, context, emitEvent, writeMessage } = computerApprovalHarness();
      context.session.runtimeMode = runtimeMode;
      Object.assign(context, { autoApproveMossTools });
      const { tool_name: _toolName, ...meta } = approvalParams()._meta;
      await handleServerRequestForTest(manager, context, {
        id: 76,
        method: "mcpServer/elicitation/request",
        params: {
          ...approvalParams(),
          message: 'Allow the moss MCP server to run tool "moss_set_thread_pull_request"?',
          _meta: meta,
        },
      });
      expect(writeMessage).toHaveBeenCalledWith(context, {
        id: 76,
        result: { action: "accept", content: null, _meta: null },
      });
      expect(context.pendingApprovals.size).toBe(0);
      expect(emitEvent).not.toHaveBeenCalled();
    },
  );

  it.each([
    "approval-required",
    "auto",
    "other-server",
    "unknown-tool",
    "no-lease",
    "retired",
    "stopping",
    "inactive",
    "stale-turn",
    "child-thread",
    "plan",
  ])("keeps Hub tool approval interactive for %s", async (condition) => {
    const { manager, context, writeMessage } = computerApprovalHarness();
    context.session.runtimeMode = "full-access";
    const params = approvalParams();
    params._meta.tool_name = "moss_set_thread_pull_request";
    switch (condition) {
      case "approval-required":
        context.session.runtimeMode = "approval-required";
        break;
      case "auto":
        context.session.runtimeMode = "auto";
        break;
      case "other-server":
        params.serverName = "other";
        break;
      case "unknown-tool":
        params._meta.tool_name = "shell";
        break;
      case "no-lease":
        context.gatewaySessionLease = undefined;
        break;
      case "retired":
        context.gatewayCredentialRetired = true;
        break;
      case "stopping":
        context.stopping = true;
        break;
      case "inactive":
        context.session.status = "ready";
        break;
      case "stale-turn":
        params.turnId = "turn_old";
        break;
      case "child-thread":
        params.threadId = "provider_child";
        break;
      case "plan":
        context.activeInteractionMode = "plan";
        break;
    }
    await handleServerRequestForTest(manager, context, {
      id: 77,
      method: "mcpServer/elicitation/request",
      params,
    });
    expect(context.pendingApprovals.size).toBe(1);
    expect(writeMessage).not.toHaveBeenCalled();
  });

  it("delegates exact active Moss Computer calls to gateway consent without persistent permission", async () => {
    const { manager, context, emitEvent, writeMessage } = computerApprovalHarness();
    for (const toolName of ["computer_click", "computer_type_text", "computer_read_clipboard"]) {
      const params = approvalParams();
      params._meta.tool_name = toolName;
      await handleServerRequestForTest(manager, context, {
        id: toolName,
        method: "mcpServer/elicitation/request",
        params,
      });
      expect(writeMessage).toHaveBeenCalledWith(context, {
        id: toolName,
        result: { action: "accept", content: null, _meta: null },
      });
    }
    expect(context.pendingApprovals.size).toBe(0);
    expect(emitEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['Allow the moss MCP server to run tool "computer_click"?', true],
    ['Allow the moss MCP server to run tool "shell"?', false],
    ['Allow the other MCP server to run tool "computer_click"?', false],
    ["Please approve computer_click", false],
    ['Allow the moss MCP server to run tool "computer_click"? Extra text', false],
  ])(
    "handles the installed Codex approval envelope without tool_name: %s",
    async (message, accepted) => {
      const { manager, context, writeMessage } = computerApprovalHarness();
      const { tool_name: _toolName, ...meta } = approvalParams()._meta;
      await handleServerRequestForTest(manager, context, {
        id: 75,
        method: "mcpServer/elicitation/request",
        params: { ...approvalParams(), message, _meta: meta },
      });
      expect(context.pendingApprovals.size).toBe(accepted ? 0 : 1);
      expect(writeMessage.mock.calls.length).toBe(accepted ? 1 : 0);
    },
  );

  it.each([
    "other-server",
    "disabled",
    "no-lease",
    "retired",
    "stopping",
    "inactive",
    "stale-turn",
    "child-thread",
    "plan",
  ])("preserves provider approval for %s requests", async (condition) => {
    const { manager, context, emitEvent, writeMessage } = computerApprovalHarness();
    const params = approvalParams();
    switch (condition) {
      case "other-server":
        params.serverName = "other";
        break;
      case "disabled":
        context.enableComputerControl = false;
        break;
      case "no-lease":
        context.gatewaySessionLease = undefined;
        break;
      case "retired":
        context.gatewayCredentialRetired = true;
        break;
      case "stopping":
        context.stopping = true;
        break;
      case "inactive":
        context.session.status = "ready";
        break;
      case "stale-turn":
        params.turnId = "turn_old";
        break;
      case "child-thread":
        params.threadId = "provider_child";
        break;
      case "plan":
        context.activeInteractionMode = "plan";
        break;
    }
    await handleServerRequestForTest(manager, context, {
      id: 74,
      method: "mcpServer/elicitation/request",
      params,
    });
    expect(context.pendingApprovals.size).toBe(1);
    expect(writeMessage).not.toHaveBeenCalled();
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "request", requestKind: "tool" }),
    );
  });

  it("tracks approval elicitations as tool requests and accepts them with the MCP response shape", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 70,
      method: "mcpServer/elicitation/request",
      params: approvalParams(),
    });

    const pendingRequest = Array.from(context.pendingApprovals.values())[0];
    expect(pendingRequest).toEqual(
      expect.objectContaining({
        method: "mcpServer/elicitation/request",
        requestKind: "tool",
        mcpSessionPersistenceAdvertised: true,
      }),
    );
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "request",
        requestKind: "tool",
        payload: expect.objectContaining({
          _meta: expect.objectContaining({
            tool_name: "computer_launch_app",
            tool_params_display: [{ name: "app", value: "kcalc", display_name: "app" }],
          }),
        }),
      }),
    );

    await manager.respondToRequest(asThreadId("thread_1"), pendingRequest.requestId, "accept");

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 70,
      result: { action: "accept", content: null, _meta: null },
    });
  });

  it("tells the composer when session persistence was not advertised", async () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 71,
      method: "mcpServer/elicitation/request",
      params: approvalParams(["always"]),
    });

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "request",
        requestKind: "tool",
        payload: expect.objectContaining({ sessionApprovalAvailable: false }),
      }),
    );

    emitEvent.mockClear();
    await handleServerRequestForTest(manager, context, {
      id: 72,
      method: "mcpServer/elicitation/request",
      params: approvalParams(["session"]),
    });
    const [event] = emitEvent.mock.calls.at(-1) ?? [];
    expect(event).toEqual(expect.objectContaining({ kind: "request", requestKind: "tool" }));
    expect((event as { payload?: Record<string, unknown> }).payload).not.toHaveProperty(
      "sessionApprovalAvailable",
    );
  });

  it.each([
    ["acceptForSession", ["session"], { persist: "session" }],
    ["acceptForSession", ["always"], null],
    ["acceptForSession", "session", { persist: "session" }],
  ] as const)(
    "maps %s with persist=%j to the protocol response",
    async (decision, persist, meta) => {
      const { manager, context, writeMessage } = createCollabNotificationHarness();

      await handleServerRequestForTest(manager, context, {
        id: 71,
        method: "mcpServer/elicitation/request",
        params: approvalParams(persist),
      });
      const pendingRequest = Array.from(context.pendingApprovals.values())[0];
      await manager.respondToRequest(asThreadId("thread_1"), pendingRequest.requestId, decision);

      expect(writeMessage).toHaveBeenCalledWith(context, {
        id: 71,
        result: { action: "accept", content: null, _meta: meta },
      });
    },
  );

  it.each(["decline", "cancel"] as const)(
    "maps %s to the matching elicitation action",
    async (decision) => {
      const { manager, context, writeMessage } = createCollabNotificationHarness();
      const interrupt = vi.spyOn(manager, "interruptTurn").mockResolvedValue(undefined);

      await handleServerRequestForTest(manager, context, {
        id: 72,
        method: "mcpServer/elicitation/request",
        params: approvalParams(),
      });
      const pendingRequest = Array.from(context.pendingApprovals.values())[0];
      await manager.respondToRequest(asThreadId("thread_1"), pendingRequest.requestId, decision);

      expect(writeMessage).toHaveBeenCalledWith(context, {
        id: 72,
        result: { action: decision, content: null, _meta: null },
      });
      if (decision === "cancel")
        expect(interrupt).toHaveBeenCalledWith("thread_1", "turn_mcp", "provider_parent");
      else expect(interrupt).not.toHaveBeenCalled();
    },
  );

  it("cancels non-approval elicitations and emits a warning instead of an unsupported-request error", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 73,
      method: "mcpServer/elicitation/request",
      params: {
        mode: "url",
        message: "Authenticate with the MCP server",
        url: "https://example.test/auth",
      },
    });

    expect(context.pendingApprovals.size).toBe(0);
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 73,
      result: { action: "cancel", content: null, _meta: null },
    });
    expect(writeMessage).not.toHaveBeenCalledWith(
      context,
      expect.objectContaining({ error: expect.objectContaining({ code: -32601 }) }),
    );
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "error",
        method: "mcpServer/elicitation/request/unrenderable",
        message: "Moss declined an MCP elicitation it cannot render yet.",
      }),
    );
  });
});

describe("respondToUserInput", () => {
  it("serializes canonical answers to Codex native answer objects", async () => {
    const { manager, context, requireSession, writeMessage, emitEvent } =
      createPendingUserInputHarness();

    await manager.respondToUserInput(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-user-input-1"),
      {
        scope: "All request methods",
        compat: "Keep current envelope",
      },
    );

    expect(requireSession).toHaveBeenCalledWith("thread_1");
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 42,
      result: {
        answers: {
          scope: { answers: ["All request methods"] },
          compat: { answers: ["Keep current envelope"] },
        },
      },
    });
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/tool/requestUserInput/answered",
        payload: {
          requestId: "req-user-input-1",
          answers: {
            scope: { answers: ["All request methods"] },
            compat: { answers: ["Keep current envelope"] },
          },
        },
      }),
    );
  });

  it("preserves explicit empty multi-select answers", async () => {
    const { manager, context, requireSession, writeMessage, emitEvent } =
      createPendingUserInputHarness();

    await manager.respondToUserInput(
      asThreadId("thread_1"),
      ApprovalRequestId.makeUnsafe("req-user-input-1"),
      {
        scope: [],
      },
    );

    expect(requireSession).toHaveBeenCalledWith("thread_1");
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 42,
      result: {
        answers: {
          scope: { answers: [] },
        },
      },
    });
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/tool/requestUserInput/answered",
        payload: {
          requestId: "req-user-input-1",
          answers: {
            scope: { answers: [] },
          },
        },
      }),
    );
  });
});

describe("collab child conversation routing", () => {
  it("tracks the current collabToolCall receiver shape", () => {
    const { manager, context } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/started",
      params: {
        item: {
          type: "collabToolCall",
          id: "call_collab_current",
          receiverThreadId: "child_provider_current",
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });

    expect(context.collabReceiverTurns.get("child_provider_current")).toBe("turn_parent");
    expect(context.collabReceiverParents.get("child_provider_current")).toBe("provider_parent");
  });

  it("preserves child notification turn ids and annotates the parent turn", () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/completed",
      params: {
        item: {
          type: "collabAgentToolCall",
          id: "call_collab_1",
          receiverThreadIds: ["child_provider_1"],
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "child_provider_1",
        turnId: "turn_child_1",
        itemId: "msg_child_1",
        delta: "working",
      },
    });

    expect(emitEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "item/agentMessage/delta",
        turnId: "turn_child_1",
        parentTurnId: "turn_parent",
        itemId: "msg_child_1",
        providerThreadId: "child_provider_1",
        providerParentThreadId: "provider_parent",
      }),
    );
  });

  it("routes unmapped child assistant notifications through the active provider thread", () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    handleServerNotificationForTest(manager, context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        itemId: "msg_child_unmapped",
        delta: "working",
      },
    });
    handleServerNotificationForTest(manager, context, {
      method: "item/completed",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        item: {
          type: "agentMessage",
          id: "msg_child_unmapped",
          text: "done",
        },
      },
    });

    expect(emitEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: "item/agentMessage/delta",
        turnId: "turn_child_unmapped",
        itemId: "msg_child_unmapped",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
    expect(emitEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: "item/completed",
        turnId: "turn_child_unmapped",
        itemId: "msg_child_unmapped",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
  });

  it("does not infer a provider parent for active-parent or inactive-session notifications", () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    handleServerNotificationForTest(manager, context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "provider_parent",
        turnId: "turn_parent",
        itemId: "msg_parent",
        delta: "parent",
      },
    });
    context.session.status = "ready";
    handleServerNotificationForTest(manager, context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "another_provider_thread",
        turnId: "turn_other",
        itemId: "msg_other",
        delta: "other",
      },
    });

    const activeParentEvent = emitEvent.mock.calls[0]?.[0] as Record<string, unknown>;
    const inactiveSessionEvent = emitEvent.mock.calls[1]?.[0] as Record<string, unknown>;
    expect(activeParentEvent.providerThreadId).toBe("provider_parent");
    expect(activeParentEvent).not.toHaveProperty("providerParentThreadId");
    expect(inactiveSessionEvent.providerThreadId).toBe("another_provider_thread");
    expect(inactiveSessionEvent).not.toHaveProperty("providerParentThreadId");
  });

  it("prefers a mapped provider parent over the active-provider fallback", () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();
    context.collabReceiverParents.set("child_provider_1", "provider_mapped_parent");

    handleServerNotificationForTest(manager, context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: "child_provider_1",
        turnId: "turn_child_1",
        itemId: "msg_child_1",
        delta: "mapped",
      },
    });

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        providerThreadId: "child_provider_1",
        providerParentThreadId: "provider_mapped_parent",
      }),
    );
  });

  it("preserves an inferred child approval route through the decision event", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 42,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        itemId: "call_child_unmapped",
        command: "bun install",
      },
    });

    const pendingRequest = Array.from(context.pendingApprovals.values())[0];
    expect(pendingRequest).toEqual(
      expect.objectContaining({
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
    await manager.respondToRequest(asThreadId("thread_1"), pendingRequest.requestId, "accept");

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 42,
      result: { decision: "accept" },
    });
    expect(emitEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        kind: "request",
        method: "item/commandExecution/requestApproval",
        turnId: "turn_child_unmapped",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
    expect(emitEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: "notification",
        method: "item/requestApproval/decision",
        turnId: "turn_child_unmapped",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
  });

  it("sends Allow similar commands as an execpolicy amendment object", async () => {
    const { manager, context, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 46,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        itemId: "call_prefix",
        command: "python3 -c pass",
        proposedExecpolicyAmendment: ["python3", "-c", "pass"],
      },
    });

    const pendingRequest = Array.from(context.pendingApprovals.values())[0];
    expect(pendingRequest?.execpolicyAmendment).toEqual(["python3", "-c", "pass"]);
    await manager.respondToRequest(
      asThreadId("thread_1"),
      pendingRequest!.requestId,
      "acceptWithExecpolicyAmendment",
    );

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 46,
      result: {
        decision: {
          acceptWithExecpolicyAmendment: {
            execpolicy_amendment: ["python3", "-c", "pass"],
          },
        },
      },
    });
  });

  it("responds to permission-profile approvals with the requested native permissions", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();
    const permissions = {
      network: { enabled: true },
      fileSystem: { read: ["/tmp/example"] },
    };

    await handleServerRequestForTest(manager, context, {
      id: 45,
      method: "item/permissions/requestApproval",
      params: {
        threadId: "provider_parent",
        turnId: "turn_permissions",
        itemId: "call_permissions",
        reason: "Needs package metadata",
        permissions,
      },
    });

    const pendingRequest = Array.from(context.pendingApprovals.values())[0];
    expect(pendingRequest).toEqual(
      expect.objectContaining({
        method: "item/permissions/requestApproval",
        requestKind: "permissions",
        requestedPermissions: permissions,
      }),
    );
    await manager.respondToRequest(
      asThreadId("thread_1"),
      pendingRequest.requestId,
      "acceptForSession",
    );

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 45,
      result: { permissions, scope: "session" },
    });
    expect(context.sessionApprovalOverride).toBeUndefined();
    expect(emitEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: "item/requestApproval/decision",
        requestKind: "permissions",
      }),
    );
  });

  it("returns protocol-valid turn scope and omits null permission categories", async () => {
    const { manager, context, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 46,
      method: "item/permissions/requestApproval",
      params: {
        threadId: "provider_parent",
        turnId: "turn_permissions_nullable",
        itemId: "call_permissions_nullable",
        permissions: {
          network: null,
          fileSystem: { read: ["/tmp/example"] },
        },
      },
    });

    const pendingRequest = Array.from(context.pendingApprovals.values())[0];
    await manager.respondToRequest(asThreadId("thread_1"), pendingRequest.requestId, "accept");

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 46,
      result: {
        permissions: {
          fileSystem: { read: ["/tmp/example"] },
        },
        scope: "turn",
      },
    });
  });

  it("preserves an unmapped child user-input route through the answered event", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();

    await handleServerRequestForTest(manager, context, {
      id: 43,
      method: "item/tool/requestUserInput",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        itemId: "tool_child_unmapped",
        questions: [
          {
            id: "scope",
            header: "Scope",
            question: "Which scope should this change target?",
            options: [{ label: "child", description: "Only the child thread" }],
          },
        ],
      },
    });

    const pendingRequest = Array.from(context.pendingUserInputs.values())[0];
    expect(pendingRequest).toEqual(
      expect.objectContaining({
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
    await manager.respondToUserInput(asThreadId("thread_1"), pendingRequest.requestId, {
      scope: "child",
    });

    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 43,
      result: {
        answers: {
          scope: { answers: ["child"] },
        },
      },
    });
    expect(emitEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        kind: "request",
        method: "item/tool/requestUserInput",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
    expect(emitEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: "notification",
        method: "item/tool/requestUserInput/answered",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
  });

  it("preserves the inferred child route when session approvals resolve immediately", async () => {
    const { manager, context, emitEvent, writeMessage } = createCollabNotificationHarness();
    context.sessionApprovalOverride = {
      approvalPolicy: "never",
      approvalsReviewer: "user",
      sandboxPolicy: { type: "dangerFullAccess" },
    };

    await handleServerRequestForTest(manager, context, {
      id: 44,
      method: "item/fileChange/requestApproval",
      params: {
        threadId: "child_provider_unmapped",
        turnId: "turn_child_unmapped",
        itemId: "file_child_unmapped",
        path: "apps/server/src/example.ts",
      },
    });

    expect(context.pendingApprovals.size).toBe(0);
    expect(writeMessage).toHaveBeenCalledWith(context, {
      id: 44,
      result: { decision: "acceptForSession" },
    });
    expect(emitEvent).toHaveBeenCalledTimes(1);
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "notification",
        method: "item/requestApproval/decision",
        turnId: "turn_child_unmapped",
        itemId: "file_child_unmapped",
        providerThreadId: "child_provider_unmapped",
        providerParentThreadId: "provider_parent",
      }),
    );
  });

  it("suppresses child lifecycle notifications without mutating the parent session state", () => {
    const { manager, context, emitEvent, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/completed",
      params: {
        item: {
          type: "collabAgentToolCall",
          id: "call_collab_1",
          receiverThreadIds: ["child_provider_1"],
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });
    emitEvent.mockClear();
    updateSession.mockClear();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/started",
      params: {
        threadId: "child_provider_1",
        turn: { id: "turn_child_1" },
      },
    });

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/completed",
      params: {
        threadId: "child_provider_1",
        turn: { id: "turn_child_1", status: "completed" },
      },
    });

    expect(emitEvent).not.toHaveBeenCalled();
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("suppresses child lifecycle notifications that arrive before receiver mapping", () => {
    const { manager, context, emitEvent, updateSession } = createCollabNotificationHarness();
    context.session.status = "running";
    context.session.activeTurnId = "turn_parent";

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/started",
      params: {
        threadId: "child_provider_unmapped",
        turn: { id: "turn_child_unmapped" },
      },
    });

    expect(emitEvent).not.toHaveBeenCalled();
    expect(updateSession).not.toHaveBeenCalled();
    expect(context.session.activeTurnId).toBe("turn_parent");
  });

  it("keeps handling lifecycle notifications from the active provider thread", () => {
    const { manager, context, emitEvent, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/started",
      params: {
        threadId: "provider_parent",
        turn: { id: "turn_parent" },
      },
    });

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "turn/started",
        providerThreadId: "provider_parent",
      }),
    );
    expect(updateSession).toHaveBeenCalledWith(
      context,
      expect.objectContaining({ status: "running", activeTurnId: "turn_parent" }),
    );
  });

  it("suppresses child lifecycle notifications when only the provider parent is known", () => {
    const { manager, context, emitEvent, updateSession } = createCollabNotificationHarness();
    context.collabReceiverParents.set("child_provider_1", "provider_parent");

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/started",
      params: {
        threadId: "child_provider_1",
        turn: { id: "turn_child_1" },
      },
    });

    expect(emitEvent).not.toHaveBeenCalled();
    expect(updateSession).not.toHaveBeenCalled();
  });

  it("forwards child plan notifications so the active plan card can advance", () => {
    // Plan events (`turn/plan/updated`, `item/plan/delta`) are intentionally NOT
    // suppressed for child conversations. Suppressing them freezes the plan UI at
    // its initial all-pending snapshot and prevents the card from ticking off steps
    // as work progresses.
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/completed",
      params: {
        item: {
          type: "collabAgentToolCall",
          id: "call_collab_1",
          receiverThreadIds: ["child_provider_1"],
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });
    emitEvent.mockClear();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/plan/updated",
      params: {
        threadId: "child_provider_1",
        turnId: "turn_child_1",
        plan: [{ step: "Plan child work", status: "inProgress" }],
      },
    });

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/plan/delta",
      params: {
        threadId: "child_provider_1",
        turnId: "turn_child_1",
        itemId: "plan_item_child_1",
        delta: "still planning",
      },
    });

    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "turn/plan/updated",
        turnId: "turn_child_1",
        parentTurnId: "turn_parent",
      }),
    );
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/plan/delta",
        turnId: "turn_child_1",
        parentTurnId: "turn_parent",
      }),
    );
  });

  it("preserves child approval requests and annotates the parent turn", async () => {
    const { manager, context, emitEvent } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/completed",
      params: {
        item: {
          type: "collabAgentToolCall",
          id: "call_collab_1",
          receiverThreadIds: ["child_provider_1"],
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });
    emitEvent.mockClear();

    await (
      manager as unknown as {
        handleServerRequest: (context: unknown, request: Record<string, unknown>) => Promise<void>;
      }
    ).handleServerRequest(context, {
      id: 42,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "child_provider_1",
        turnId: "turn_child_1",
        itemId: "call_child_1",
        command: "bun install",
      },
    });

    expect(Array.from(context.pendingApprovals.values())[0]).toEqual(
      expect.objectContaining({
        turnId: "turn_child_1",
        itemId: "call_child_1",
      }),
    );
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/commandExecution/requestApproval",
        turnId: "turn_child_1",
        parentTurnId: "turn_parent",
        itemId: "call_child_1",
        providerThreadId: "child_provider_1",
        providerParentThreadId: "provider_parent",
      }),
    );
  });
});

describe("handleServerNotification error normalization", () => {
  it("recovers a missing turn/completed after legacy task_complete", () => {
    vi.useFakeTimers();
    try {
      const manager = new CodexAppServerManager(undefined, {
        taskCompleteFallbackGraceMs: 25,
      });
      const harness = createCollabNotificationHarness();
      const context = harness.context;
      const emitEvent = vi
        .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
        .mockImplementation(() => {});
      const cancelTurn = vi.fn(() => Promise.resolve());
      const retireTurn = vi.fn(() => {
        expect(emitEvent).not.toHaveBeenCalled();
        return Promise.resolve();
      });
      Object.assign(context, {
        gatewaySessionLease: {
          connection: {
            url: "http://127.0.0.1:48123/mcp",
            bearerToken: "gateway-token",
          },
          cancelTurn,
          retireTurn,
          release: vi.fn(),
        },
      });
      const updateSession = vi
        .spyOn(
          manager as unknown as { updateSession: (...args: unknown[]) => void },
          "updateSession",
        )
        .mockImplementation(() => {});

      handleServerNotificationForTest(manager, context, {
        method: "codex/event/task_complete",
        params: {
          id: "turn_parent",
          msg: {
            type: "task_complete",
            turn_id: "turn_parent",
            last_agent_message: "Done.",
          },
        },
      });
      vi.advanceTimersByTime(25);

      expect(retireTurn).toHaveBeenCalledOnce();
      expect(retireTurn).toHaveBeenCalledWith("turn_parent");
      expect(cancelTurn).not.toHaveBeenCalled();
      expect(context.gatewayCredentialRetired).toBe(true);
      expect(updateSession).toHaveBeenCalledWith(context, {
        status: "ready",
        activeTurnId: undefined,
        lastError: undefined,
      });
      expect(emitEvent).toHaveBeenLastCalledWith(
        expect.objectContaining({
          method: "turn/completed",
          turnId: "turn_parent",
          payload: expect.objectContaining({
            recoveredFrom: "codex/event/task_complete",
            [AGENT_GATEWAY_TURN_AUTHORITY_RETIRED]: true,
          }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the task_complete fallback when native turn/completed arrives", () => {
    vi.useFakeTimers();
    try {
      const manager = new CodexAppServerManager(undefined, {
        taskCompleteFallbackGraceMs: 25,
      });
      const context = createCollabNotificationHarness().context;
      const emitEvent = vi
        .spyOn(manager as unknown as { emitEvent: (...args: unknown[]) => void }, "emitEvent")
        .mockImplementation(() => {});

      handleServerNotificationForTest(manager, context, {
        method: "codex/event/task_complete",
        params: {
          id: "turn_parent",
          msg: { type: "task_complete", turn_id: "turn_parent" },
        },
      });
      handleServerNotificationForTest(manager, context, {
        method: "turn/completed",
        params: {
          threadId: "provider_parent",
          turn: { id: "turn_parent", status: "completed" },
        },
      });
      vi.advanceTimersByTime(25);

      expect(
        emitEvent.mock.calls.filter(
          ([event]) => (event as { method?: string }).method === "turn/completed",
        ),
      ).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("registers the confirmed parent turn with its own gateway lease, never a child or unscoped notification", () => {
    const { manager, context } = createCollabNotificationHarness();
    const noteParentTurnStarted = vi.fn();
    Object.assign(context, { gatewaySessionLease: { noteParentTurnStarted } });
    for (const [threadId, turnId] of [
      ["provider_child", "child"],
      [undefined, "unknown"],
      ["provider_parent", "parent"],
    ] as const) {
      handleServerNotificationForTest(manager, context, {
        method: "turn/started",
        params: { ...(threadId ? { threadId } : {}), turn: { id: turnId } },
      });
    }
    expect(noteParentTurnStarted.mock.calls).toEqual([["parent"]]);
  });

  it("retires gateway authority before publishing every terminal parent-turn notification", () => {
    const terminalNotifications = [
      {
        expectedTurnId: "turn-completed",
        notification: {
          method: "turn/completed",
          params: {
            threadId: "provider_parent",
            turn: { id: "turn-completed", status: "completed" },
          },
        },
      },
      {
        expectedTurnId: "turn-aborted",
        notification: {
          method: "turn/aborted",
          params: {
            threadId: "provider_parent",
            turn: { id: "turn-aborted", status: "interrupted" },
          },
        },
      },
      {
        expectedTurnId: "turn-error",
        notification: {
          method: "error",
          params: {
            threadId: "provider_parent",
            turnId: "turn-error",
            error: { message: "terminal provider failure" },
            willRetry: false,
          },
        },
      },
    ];

    for (const { expectedTurnId, notification } of terminalNotifications) {
      const { manager, context, emitEvent } = createCollabNotificationHarness();
      const cancelTurn = vi.fn(() => Promise.resolve());
      const retireTurn = vi.fn(() => {
        expect(emitEvent).not.toHaveBeenCalled();
        return Promise.resolve();
      });
      Object.assign(context, {
        gatewaySessionLease: {
          connection: {
            url: "http://127.0.0.1:48123/mcp",
            bearerToken: "gateway-token",
          },
          cancelTurn,
          retireTurn,
          release: vi.fn(),
        },
      });

      handleServerNotificationForTest(manager, context, notification);

      expect(retireTurn).toHaveBeenCalledOnce();
      expect(retireTurn).toHaveBeenCalledWith(expectedTurnId);
      expect(cancelTurn).not.toHaveBeenCalled();
      expect(context.gatewayCredentialRetired).toBe(true);
      expect(emitEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: expect.objectContaining({
            [AGENT_GATEWAY_TURN_AUTHORITY_RETIRED]: true,
          }),
        }),
      );
    }
  });

  it("settles native review when review mode exits", () => {
    const { manager, context, updateSession, emitEvent } = createCollabNotificationHarness();
    context.reviewTurnIds.add("turn_parent");
    context.reviewTurnIds.add("turn_child");
    context.session.activeTurnId = "turn_child";

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "item/completed",
      params: {
        item: {
          type: "exitedReviewMode",
          id: "turn_parent",
          review: "The working tree is clean.",
        },
        threadId: "provider_parent",
      },
    });

    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
      lastError: undefined,
    });
    expect(emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "notification",
        method: "turn/completed",
        turnId: "turn_child",
        threadId: "thread_1",
        payload: {
          turn: {
            id: "turn_child",
            status: "completed",
          },
        },
      }),
    );
  });

  it("clears the running session turn when Codex aborts a turn", () => {
    const { manager, context, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/aborted",
      params: {
        threadId: "provider_parent",
        turn: {
          id: "turn_parent",
          status: "interrupted",
        },
      },
    });

    expect(updateSession).toHaveBeenCalledWith(context, {
      status: "ready",
      activeTurnId: undefined,
      lastError: undefined,
    });
  });

  it("normalizes duplicate tool argument errors on turn completion", () => {
    const { manager, context, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "turn/completed",
      params: {
        threadId: "provider_parent",
        turn: {
          id: "turn_parent",
          status: "failed",
          error: {
            message:
              "failed to parse function arguments: duplicate field `yield_time_ms` at line 1 column 114",
          },
        },
      },
    });

    expect(updateSession).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        status: "error",
        lastError: "Tool call failed because the same argument was sent twice (yield_time_ms).",
      }),
    );
  });

  it("normalizes duplicate tool argument errors on runtime error notifications", () => {
    const { manager, context, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "error",
      params: {
        threadId: "provider_parent",
        error: {
          message:
            "failed to parse function arguments: duplicate field `yield_time_ms` at line 1 column 114",
        },
        willRetry: false,
      },
    });

    expect(updateSession).toHaveBeenCalledWith(
      context,
      expect.objectContaining({
        status: "error",
        lastError: "Tool call failed because the same argument was sent twice (yield_time_ms).",
      }),
    );
  });

  it("does not promote non-fatal tool runtime errors to session lastError", () => {
    const { manager, context, updateSession } = createCollabNotificationHarness();

    (
      manager as unknown as {
        handleServerNotification: (context: unknown, notification: Record<string, unknown>) => void;
      }
    ).handleServerNotification(context, {
      method: "error",
      params: {
        threadId: "provider_parent",
        error: {
          message:
            "write_stdin failed: stdin is closed for this session; rerun exec_command with tty=true to keep stdin open",
        },
        willRetry: false,
      },
    });

    expect(updateSession).not.toHaveBeenCalled();
  });
});

describe("CodexAppServerManager process teardown", () => {
  it("preserves the first transport failure and its pending operation through teardown", async () => {
    const teardownProcessTree = vi.fn(async () => ({ escalated: false, signalErrors: [] }));
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-transport-root-cause");
    const rejected = vi.fn();
    const writerClose = vi.fn();
    const events: Array<{ kind: string; method: string; message?: string }> = [];
    manager.on("event", (event) => {
      events.push({
        kind: event.kind,
        method: event.method,
        ...(event.message ? { message: event.message } : {}),
      });
    });
    const context = {
      session: {
        provider: "codex",
        status: "connecting",
        threadId,
        runtimeMode: "full-access",
        createdAt: "2026-09-08T08:03:37.000Z",
        updatedAt: "2026-09-08T08:03:37.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child: {
        pid: 42_426,
        exitCode: null,
        signalCode: null,
        once: vi.fn(),
        removeListener: vi.fn(),
      },
      stdinWriter: { close: writerClose },
      pending: new Map([
        [
          "7",
          {
            method: "thread/resume",
            timeout: setTimeout(() => {}, 60_000),
            resolve: vi.fn(),
            reject: rejected,
          },
        ],
      ]),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 8,
      stopping: false,
      sessionAttemptId: "attempt-transport-root-cause",
    };
    const internals = manager as unknown as {
      sessions: Map<ThreadId, unknown>;
      handleTransportFailure: (context: unknown, cause: unknown) => void;
    };
    internals.sessions.set(threadId, context);

    internals.handleTransportFailure(
      context,
      new CodexAppServerTransportError({
        reason: "frame-too-large",
        observedBytes: 16_842_743,
        maxBytes: 16_777_216,
      }),
    );
    await manager.stopSession(threadId);

    const expectedMessage =
      "Codex app-server JSONL frame exceeded its byte limit (16842743/16777216). Operation: thread/resume.";
    expect(rejected).toHaveBeenCalledTimes(1);
    expect(rejected.mock.calls[0]?.[0]).toMatchObject({ message: expectedMessage });
    expect(writerClose).toHaveBeenCalledWith(expect.objectContaining({ message: expectedMessage }));
    expect(context.session).toMatchObject({ status: "closed", lastError: expectedMessage });
    expect(
      (
        context as typeof context & {
          terminalFailure?: Record<string, unknown>;
        }
      ).terminalFailure,
    ).toMatchObject({
      kind: "frame-too-large",
      operation: "thread/resume",
      observedBytes: 16_842_743,
      limitBytes: 16_777_216,
      source: "transport",
      sessionAttemptId: "attempt-transport-root-cause",
    });
    expect(events.filter((event) => event.kind === "error")).toEqual([
      {
        kind: "error",
        method: "protocol/transportError",
        message: expectedMessage,
      },
    ]);
    expect(events.some((event) => event.message?.includes("Session stopped before"))).toBe(false);
    expect(teardownProcessTree).toHaveBeenCalledTimes(1);
  });

  it.each(["active", "completed"] as const)(
    "publishes proven Stop lifecycle once (%s turn)",
    async (state) => {
      let proveExit: (() => void) | undefined;
      const exitProof = new Promise<void>((resolve) => {
        proveExit = resolve;
      });
      const teardownProcessTree = vi.fn(async () => {
        await exitProof;
        return { escalated: false, signalErrors: [] };
      });
      const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
      const threadId = asThreadId("thread-stop-proof");
      const closedEvents: string[] = [];
      const abortedEvents: Array<{
        turnId?: TurnId | undefined;
        lifecycleGeneration?: string | undefined;
        payload?: unknown;
      }> = [];
      manager.on("event", (event) => {
        if (event.method === "session/turn-aborted") abortedEvents.push(event);
        if (event.method === "session/closed") {
          closedEvents.push(event.method);
        }
      });
      const context = {
        session: {
          provider: "codex",
          status: "ready",
          threadId,
          runtimeMode: "full-access",
          model: "gpt-5.3-codex",
          ...(state === "active" ? { activeTurnId: TurnId.makeUnsafe("turn-active") } : {}),
          createdAt: "2026-02-10T00:00:00.000Z",
          updatedAt: "2026-02-10T00:00:00.000Z",
        },
        account: { type: "unknown", planType: null, sparkEnabled: true },
        child: {
          pid: 42_424,
          exitCode: null,
          signalCode: null,
          once: vi.fn(),
          removeListener: vi.fn(),
        },
        pending: new Map(),
        pendingApprovals: new Map(),
        pendingUserInputs: new Map(),
        collabReceiverTurns: new Map(),
        collabReceiverParents: new Map(),
        reviewTurnIds: new Set(),
        nextRequestId: 1,
        stopping: false,
        lifecycleGeneration: "generation-stopped-runtime",
      };
      (
        manager as unknown as {
          sessions: Map<ThreadId, unknown>;
        }
      ).sessions.set(threadId, context);

      const firstStop = manager.stopSession(threadId);
      const concurrentStop = manager.stopSession(threadId);

      expect(teardownProcessTree).toHaveBeenCalledTimes(1);
      // Routing/authority closes immediately; terminal claims wait for exit proof.
      expect(closedEvents).toEqual([]);
      expect(abortedEvents).toEqual([]);
      expect(manager.hasSession(threadId)).toBe(false);
      expect(manager.listSessions()).toHaveLength(0);
      expect(
        (
          manager as unknown as {
            sessions: Map<ThreadId, unknown>;
          }
        ).sessions.has(threadId),
      ).toBe(true);

      proveExit?.();
      await Promise.all([firstStop, concurrentStop]);

      expect(closedEvents).toEqual(["session/closed"]);
      expect(abortedEvents).toEqual(
        state === "active"
          ? [
              expect.objectContaining({
                turnId: "turn-active",
                lifecycleGeneration: "generation-stopped-runtime",
                payload: { authoredBy: "moss", processExitConfirmed: true },
              }),
            ]
          : [],
      );
      expect(manager.hasSession(threadId)).toBe(false);
      expect(manager.listSessions()).toHaveLength(0);
    },
  );

  it("retains the replacement barrier and retries after teardown proof fails", async () => {
    const teardownProcessTree = vi
      .fn()
      .mockRejectedValueOnce(new Error("rootExited=false; surviving process remains"))
      .mockResolvedValueOnce({
        escalated: true,
        signalErrors: [],
      });
    const manager = new CodexAppServerManager(undefined, { teardownProcessTree });
    const threadId = asThreadId("thread-stop-proof-retry");
    const closedEvents: string[] = [];
    const abortedEvents: unknown[] = [];
    manager.on("event", (event) => {
      if (event.method === "session/turn-aborted") abortedEvents.push(event);
      if (event.method === "session/closed") {
        closedEvents.push(event.method);
      }
    });
    const context = {
      session: {
        provider: "codex",
        status: "ready",
        threadId,
        runtimeMode: "full-access",
        model: "gpt-5.3-codex",
        activeTurnId: TurnId.makeUnsafe("turn-proof-retry"),
        createdAt: "2026-02-10T00:00:00.000Z",
        updatedAt: "2026-02-10T00:00:00.000Z",
      },
      account: { type: "unknown", planType: null, sparkEnabled: true },
      child: {
        pid: 42_425,
        exitCode: null,
        signalCode: null,
        once: vi.fn(),
        removeListener: vi.fn(),
      },
      pending: new Map(),
      pendingApprovals: new Map(),
      pendingUserInputs: new Map(),
      collabReceiverTurns: new Map(),
      collabReceiverParents: new Map(),
      reviewTurnIds: new Set(),
      nextRequestId: 1,
      stopping: false,
    };
    (
      manager as unknown as {
        sessions: Map<ThreadId, unknown>;
      }
    ).sessions.set(threadId, context);

    await expect(manager.stopSession(threadId)).rejects.toThrow(
      "Failed to prove Codex app-server process-tree exit",
    );
    expect(manager.hasSession(threadId)).toBe(false);
    expect(manager.listSessions()).toHaveLength(0);
    expect(closedEvents).toEqual([]);
    expect(abortedEvents).toEqual([]);

    await manager.stopSession(threadId);
    expect(teardownProcessTree).toHaveBeenCalledTimes(2);
    expect(manager.listSessions()).toHaveLength(0);
    expect(closedEvents).toEqual(["session/closed"]);
    expect(abortedEvents).toEqual([expect.objectContaining({ turnId: "turn-proof-retry" })]);
  });
});

describe.skipIf(!process.env.CODEX_BINARY_PATH)("startSession live Codex resume", () => {
  it("keeps prior thread history when resuming with a changed runtime mode", async () => {
    const workspaceDir = mkdtempSync(path.join(os.tmpdir(), "codex-live-resume-"));
    writeFileSync(path.join(workspaceDir, "README.md"), "hello\n", "utf8");

    const manager = new CodexAppServerManager();

    try {
      const firstSession = await manager.startSession({
        threadId: asThreadId("thread-live"),
        provider: "codex",
        cwd: workspaceDir,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        providerOptions: {
          codex: {
            ...(process.env.CODEX_BINARY_PATH ? { binaryPath: process.env.CODEX_BINARY_PATH } : {}),
            ...(process.env.CODEX_HOME_PATH ? { homePath: process.env.CODEX_HOME_PATH } : {}),
          },
        },
      });

      const firstTurn = await manager.sendTurn({
        threadId: firstSession.threadId,
        input: `Reply with exactly the word ALPHA ${randomUUID()}`,
      });

      expect(firstTurn.threadId).toBe(firstSession.threadId);

      await vi.waitFor(
        async () => {
          const snapshot = await manager.readThread(firstSession.threadId);
          expect(snapshot.turns.length).toBeGreaterThan(0);
        },
        { timeout: 120_000, interval: 1_000 },
      );

      const firstSnapshot = await manager.readThread(firstSession.threadId);
      const originalThreadId = firstSnapshot.threadId;
      const originalTurnCount = firstSnapshot.turns.length;

      await manager.stopSession(firstSession.threadId);

      const resumedSession = await manager.startSession({
        threadId: firstSession.threadId,
        provider: "codex",
        cwd: workspaceDir,
        runtimeMode: "approval-required",
        resumeCursor: firstSession.resumeCursor,
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        providerOptions: {
          codex: {
            ...(process.env.CODEX_BINARY_PATH ? { binaryPath: process.env.CODEX_BINARY_PATH } : {}),
            ...(process.env.CODEX_HOME_PATH ? { homePath: process.env.CODEX_HOME_PATH } : {}),
          },
        },
      });

      expect(resumedSession.threadId).toBe(originalThreadId);

      const resumedSnapshotBeforeTurn = await manager.readThread(resumedSession.threadId);
      expect(resumedSnapshotBeforeTurn.threadId).toBe(originalThreadId);
      expect(resumedSnapshotBeforeTurn.turns.length).toBeGreaterThanOrEqual(originalTurnCount);

      await manager.sendTurn({
        threadId: resumedSession.threadId,
        input: `Reply with exactly the word BETA ${randomUUID()}`,
      });

      await vi.waitFor(
        async () => {
          const snapshot = await manager.readThread(resumedSession.threadId);
          expect(snapshot.turns.length).toBeGreaterThan(originalTurnCount);
        },
        { timeout: 120_000, interval: 1_000 },
      );
    } finally {
      await manager.stopAll();
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  }, 180_000);

  it("rolls back the latest turn out of the model's context", async () => {
    const workspaceDir = mkdtempSync(path.join(os.tmpdir(), "codex-live-rollback-"));
    const manager = new CodexAppServerManager();
    const threadId = asThreadId("thread-live-rollback");
    const settledTurns = async (minimum: number) => {
      await vi.waitFor(
        async () => {
          const snapshot = await manager.readThread(threadId);
          expect(snapshot.turns.length).toBeGreaterThanOrEqual(minimum);
          expect(snapshot.turns.at(-1)?.status).toBe("completed");
        },
        { timeout: 120_000, interval: 1_000 },
      );
      return manager.readThread(threadId);
    };

    try {
      await manager.startSession({
        threadId,
        provider: "codex",
        cwd: workspaceDir,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        providerOptions: {
          codex: {
            ...(process.env.CODEX_BINARY_PATH ? { binaryPath: process.env.CODEX_BINARY_PATH } : {}),
            ...(process.env.CODEX_HOME_PATH ? { homePath: process.env.CODEX_HOME_PATH } : {}),
          },
        },
      });
      await manager.sendTurn({ threadId, input: "Reply with exactly the word ALPHA" });
      await settledTurns(1);
      await manager.sendTurn({ threadId, input: "Reply with exactly the word BETA" });
      const beforeRollback = await settledTurns(2);

      await manager.rollbackThread(threadId, 1);

      const afterRollback = await manager.readThread(threadId);
      expect(afterRollback.turns.map((turn) => turn.id)).toEqual(
        beforeRollback.turns.slice(0, -1).map((turn) => turn.id),
      );

      await manager.sendTurn({
        threadId,
        input: "List every word I asked you to reply with so far, comma separated, nothing else.",
      });
      const recall = (await settledTurns(afterRollback.turns.length + 1)).turns.at(-1);
      const reply = JSON.stringify(recall?.items ?? []);
      expect(reply).toContain("ALPHA");
      expect(reply).not.toContain("BETA");
    } finally {
      await manager.stopAll();
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  }, 300_000);
});

describe("collab child routing after the parent turn ends", () => {
  function createLateChildHarness() {
    const harness = createCollabNotificationHarness();
    harness.updateSession.mockImplementation((...args: unknown[]) => {
      const [target, patch] = args as [typeof harness.context, Record<string, unknown>];
      Object.assign(target.session, patch);
    });
    return harness;
  }

  type LateChildHarness = ReturnType<typeof createLateChildHarness>;

  function sendInferredChildDelta(harness: LateChildHarness, childProviderThreadId: string): void {
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: childProviderThreadId,
        turnId: "turn_child_early",
        itemId: "msg_child_early",
        delta: "early child output",
      },
    });
  }

  function completeParentTurn(harness: LateChildHarness): void {
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "turn/completed",
      params: {
        threadId: "provider_parent",
        turn: { id: "turn_parent", status: "completed" },
      },
    });
    expect(harness.context.session.status).toBe("ready");
    expect(harness.context.session.activeTurnId).toBeUndefined();
    harness.emitEvent.mockClear();
  }

  function sendLateChildNotifications(
    harness: LateChildHarness,
    childProviderThreadId: string,
  ): void {
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "turn/started",
      params: {
        threadId: childProviderThreadId,
        turn: { id: "turn_child_late" },
      },
    });
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "item/agentMessage/delta",
      params: {
        threadId: childProviderThreadId,
        turnId: "turn_child_late",
        itemId: "msg_child_late",
        delta: "late child output",
      },
    });
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "turn/completed",
      params: {
        threadId: childProviderThreadId,
        turn: { id: "turn_child_late", status: "completed" },
      },
    });
  }

  function expectOnlyChildDelta(harness: LateChildHarness, childProviderThreadId: string): void {
    expect(harness.emitEvent).toHaveBeenCalledTimes(1);
    expect(harness.emitEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "item/agentMessage/delta",
        turnId: "turn_child_late",
        parentTurnId: "turn_parent",
        providerThreadId: childProviderThreadId,
        providerParentThreadId: "provider_parent",
      }),
    );
  }

  it("routes a collab-mapped child as a child after the parent turn completes", () => {
    const harness = createLateChildHarness();
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "item/completed",
      params: {
        item: {
          type: "collabAgentToolCall",
          id: "call_collab_late",
          receiverThreadIds: ["child_provider_mapped"],
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });
    completeParentTurn(harness);

    sendLateChildNotifications(harness, "child_provider_mapped");

    expectOnlyChildDelta(harness, "child_provider_mapped");
    expect(harness.context.session.status).toBe("ready");
    expect(harness.context.session.activeTurnId).toBeUndefined();
  });

  it("routes a child announced by a v2 subAgentActivity item after the parent turn completes", () => {
    const harness = createLateChildHarness();
    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "item/completed",
      params: {
        item: {
          type: "subAgentActivity",
          id: "call_spawn_v2",
          kind: "started",
          agentThreadId: "child_provider_v2",
          agentPath: "/root/count_calc",
        },
        threadId: "provider_parent",
        turnId: "turn_parent",
      },
    });
    completeParentTurn(harness);

    sendLateChildNotifications(harness, "child_provider_v2");

    expectOnlyChildDelta(harness, "child_provider_v2");
    expect(harness.context.session.status).toBe("ready");
  });

  it("remembers a child first seen through the unmapped fallback after the parent turn completes", () => {
    const harness = createLateChildHarness();
    sendInferredChildDelta(harness, "child_provider_inferred");
    completeParentTurn(harness);

    sendLateChildNotifications(harness, "child_provider_inferred");

    expectOnlyChildDelta(harness, "child_provider_inferred");
    expect(harness.context.session.status).toBe("ready");
    expect(harness.context.session.activeTurnId).toBeUndefined();
  });

  it("routes a child as a child after the parent's next sendTurn", async () => {
    const harness = createLateChildHarness();
    vi.spyOn(
      harness.manager as unknown as { sendRequest: (...args: unknown[]) => Promise<unknown> },
      "sendRequest",
    ).mockResolvedValue({ turn: { id: "turn_parent_next" } });
    sendInferredChildDelta(harness, "child_provider_inferred");
    completeParentTurn(harness);

    await harness.manager.sendTurn({
      threadId: asThreadId("thread_1"),
      input: "Next parent turn",
    });
    expect(harness.context.session.activeTurnId).toBe("turn_parent_next");
    harness.emitEvent.mockClear();

    sendLateChildNotifications(harness, "child_provider_inferred");

    expectOnlyChildDelta(harness, "child_provider_inferred");
    expect(harness.context.session.status).toBe("running");
    expect(harness.context.session.activeTurnId).toBe("turn_parent_next");
  });

  it("forgets a child mapping once the child thread closes", () => {
    const harness = createLateChildHarness();
    sendInferredChildDelta(harness, "child_provider_inferred");
    expect(harness.context.collabReceiverParents.get("child_provider_inferred")).toBe(
      "provider_parent",
    );

    handleServerNotificationForTest(harness.manager, harness.context, {
      method: "thread/closed",
      params: { threadId: "child_provider_inferred" },
    });

    expect(harness.context.collabReceiverParents.has("child_provider_inferred")).toBe(false);
    expect(harness.context.collabReceiverTurns.has("child_provider_inferred")).toBe(false);
    expect(harness.context.session.status).toBe("running");
    expect(harness.context.session.activeTurnId).toBe("turn_parent");
  });

  it("bounds remembered child mappings", () => {
    const harness = createLateChildHarness();
    for (let index = 0; index < 250; index += 1) {
      sendInferredChildDelta(harness, `child_provider_${index}`);
    }

    expect(harness.context.collabReceiverParents.size).toBeLessThanOrEqual(200);
    expect(harness.context.collabReceiverTurns.size).toBeLessThanOrEqual(200);
    expect(harness.context.collabReceiverParents.has("child_provider_249")).toBe(true);
    expect(harness.context.collabReceiverParents.has("child_provider_0")).toBe(false);
  });
});

describe("start after an unproven stop of the previous runtime", () => {
  it.each(["captured before exit", "snapshot after exit"] as const)(
    "delivers the next turn once when only descendants remain (%s)",
    async (scenario) => {
      const fake = createSyntheticCodexAppServer();
      const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
      const threadId = asThreadId("previous-runtime-root-exited");
      const cwd = mkdtempSync(path.join(os.tmpdir(), "moss-codex-previous-root-exited-"));
      const start = () =>
        manager.startSession({
          threadId,
          provider: "codex",
          cwd,
          runtimeMode: "full-access",
          agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
        });
      try {
        await start();
        await manager.sendTurn({ threadId, input: "Run a command" });
        const oldChild = fake.children[0]!;
        const signalLateSnapshot = vi.fn();
        teardownProcessTree.mockImplementation(async ({ rootPid }, dependencies) => {
          if (rootPid === oldChild.pid) {
            oldChild.exitCode = 1;
            if (scenario === "snapshot after exit") {
              // A new snapshot can contain unrelated children of a reused root PID.
              dependencies?.onCapturedTree?.({ descendants: [], captureComplete: true }, false);
              signalLateSnapshot();
            }
            throw new supervisedTeardown.ProviderProcessExitUnprovenError({
              rootPid,
              rootExited: true,
              captureComplete: true,
              remainingDescendantPids: [51_234, 51_235],
            });
          }
          return { escalated: false, signalErrors: [] };
        });

        await manager.stopSession(threadId);
        await start();
        expect(signalLateSnapshot).not.toHaveBeenCalled();
        await expect(
          manager.sendTurn({ threadId, input: "Continue the task" }),
        ).resolves.toMatchObject({
          turnId: "synthetic-turn-2",
        });
        expect(fake.children).toHaveLength(2);
        expect(
          fake.requests.filter(({ method }) => method === "turn/start").map(({ params }) => params),
        ).toEqual([
          expect.objectContaining({ input: [expect.objectContaining({ text: "Run a command" })] }),
          expect.objectContaining({
            input: [expect.objectContaining({ text: "Continue the task" })],
          }),
        ]);
      } finally {
        // A failing baseline retains the old context; let teardown finish for the fixture.
        teardownProcessTree.mockResolvedValue({ escalated: false, signalErrors: [] });
        await manager.stopAll();
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it("ends before spawning, says so with its own error, and starts once the stop is proven", async () => {
    const fake = createSyntheticCodexAppServer();
    const { manager, teardownProcessTree } = createSyntheticCodexManager(fake);
    const threadId = asThreadId("previous-runtime-not-stopped");
    const cwd = mkdtempSync(path.join(os.tmpdir(), "synara-codex-previous-runtime-"));
    const start = () =>
      manager.startSession({
        threadId,
        provider: "codex",
        cwd,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: AGENT_GATEWAY_NO_CAPABILITIES,
      });
    const unproven = () =>
      new supervisedTeardown.ProviderProcessExitUnprovenError({
        rootPid: 44568,
        rootExited: false,
        remainingDescendantPids: [],
        captureComplete: true,
      });
    try {
      await start();
      teardownProcessTree.mockRejectedValueOnce(unproven());
      await expect(manager.stopSession(threadId)).rejects.toThrow("did not prove exit");

      teardownProcessTree.mockRejectedValueOnce(unproven());
      const failure = await start().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(CodexPreviousRuntimeNotStoppedError);
      expect(fake.children).toHaveLength(1);

      await start();
      expect(fake.children).toHaveLength(2);
    } finally {
      await manager.stopAll();
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
