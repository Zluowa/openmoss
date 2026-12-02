import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import {
  EventId,
  ApprovalRequestId,
  ProviderItemId,
  type ProviderApprovalDecision,
  type ProviderEvent,
  type ProviderInstanceId,
  type ProviderSession,
  type ProviderStartOptions,
  type ProviderTurnStartResult,
  type ProviderUserInputAnswers,
  ThreadId,
  TurnId,
} from "@moss/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterAll, it, vi } from "@effect/vitest";

import { Deferred, Effect, Fiber, FileSystem, Layer, Option, Stream } from "effect";

import {
  CODEX_MANUAL_COMPACTION_MARKER,
  CodexAppServerManager,
  type CodexAppServerStartSessionInput,
  type CodexAppServerSendTurnInput,
} from "../../codexAppServerManager.ts";
import { CodexJsonlFramer, CodexJsonlWriter } from "../../codexAppServerTransport.ts";
import { ServerConfig } from "../../config.ts";
import { issueCodexCredentialFence, readCodexCredentialFence } from "../../codexHomeIdentity.ts";
import { CodexSessionStartError } from "../../codexErrorClassification.ts";
import { resolveCodexGeneratedImagesRoots } from "../../codexGeneratedImages.ts";
import { projectProviderRuntimeActivities } from "../../orchestration/providerRuntimeActivityProjection.ts";
import { ProviderAdapterValidationError } from "../Errors.ts";
import { CodexAdapter } from "../Services/CodexAdapter.ts";
import { ProviderSessionDirectory } from "../Services/ProviderSessionDirectory.ts";
import {
  makeCodexAdapterLive,
  mapCodexItemLifecycle,
  projectCodexMcpToolCall,
} from "./CodexAdapter.ts";
import { makeEventNdjsonLogger } from "./EventNdjsonLogger.ts";

const asThreadId = (value: string): ThreadId => ThreadId.makeUnsafe(value);
const asTurnId = (value: string): TurnId => TurnId.makeUnsafe(value);
const asEventId = (value: string): EventId => EventId.makeUnsafe(value);
const asItemId = (value: string): ProviderItemId => ProviderItemId.makeUnsafe(value);

class FakeCodexManager extends CodexAppServerManager {
  public sessionSnapshots: ProviderSession[] = [];
  public codexOptionsByThreadId = new Map<
    ThreadId,
    NonNullable<ProviderStartOptions["codex"]> | undefined
  >();

  public startSessionImpl = vi.fn(
    async (input: CodexAppServerStartSessionInput): Promise<ProviderSession> => {
      const now = new Date().toISOString();
      return {
        provider: "codex",
        status: "ready",
        runtimeMode: input.runtimeMode,
        threadId: input.threadId,
        cwd: input.cwd,
        createdAt: now,
        updatedAt: now,
      };
    },
  );

  public sendTurnImpl = vi.fn(
    async (_input: CodexAppServerSendTurnInput): Promise<ProviderTurnStartResult> => ({
      threadId: asThreadId("thread-1"),
      turnId: asTurnId("turn-1"),
    }),
  );

  public steerTurnImpl = vi.fn(
    async (_input: CodexAppServerSendTurnInput): Promise<ProviderTurnStartResult> => ({
      threadId: asThreadId("thread-1"),
      turnId: asTurnId("turn-steer-1"),
    }),
  );

  public interruptTurnImpl = vi.fn(
    async (_threadId: ThreadId, _turnId?: TurnId, _providerThreadId?: string): Promise<void> =>
      undefined,
  );

  public readThreadImpl = vi.fn(async (_threadId: ThreadId) => ({
    threadId: asThreadId("thread-1"),
    turns: [],
  }));

  public rollbackThreadImpl = vi.fn(async (_threadId: ThreadId, _numTurns: number) => ({
    threadId: asThreadId("thread-1"),
    turns: [],
  }));

  public respondToRequestImpl = vi.fn(
    async (
      _threadId: ThreadId,
      _requestId: ApprovalRequestId,
      _decision: ProviderApprovalDecision,
    ): Promise<void> => undefined,
  );

  public respondToUserInputImpl = vi.fn(
    async (
      _threadId: ThreadId,
      _requestId: ApprovalRequestId,
      _answers: ProviderUserInputAnswers,
    ): Promise<void> => undefined,
  );

  public stopAllImpl = vi.fn(() => undefined);

  override startSession(input: CodexAppServerStartSessionInput): Promise<ProviderSession> {
    return this.startSessionImpl(input);
  }

  override sendTurn(input: CodexAppServerSendTurnInput): Promise<ProviderTurnStartResult> {
    return this.sendTurnImpl(input);
  }

  override steerTurn(input: CodexAppServerSendTurnInput): Promise<ProviderTurnStartResult> {
    return this.steerTurnImpl(input);
  }

  override interruptTurn(
    threadId: ThreadId,
    turnId?: TurnId,
    providerThreadId?: string,
  ): Promise<void> {
    return this.interruptTurnImpl(threadId, turnId, providerThreadId);
  }

  override readThread(threadId: ThreadId) {
    return this.readThreadImpl(threadId);
  }

  override rollbackThread(threadId: ThreadId, numTurns: number) {
    return this.rollbackThreadImpl(threadId, numTurns);
  }

  override respondToRequest(
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision,
  ): Promise<void> {
    return this.respondToRequestImpl(threadId, requestId, decision);
  }

  override respondToUserInput(
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    answers: ProviderUserInputAnswers,
  ): Promise<void> {
    return this.respondToUserInputImpl(threadId, requestId, answers);
  }

  override async stopSession(_threadId: ThreadId): Promise<void> {}

  override listSessions(): ProviderSession[] {
    return this.sessionSnapshots;
  }

  private readonly rejectedOrigins = new WeakSet<object>();

  override getSessionEventOrigin(threadId: ThreadId) {
    const origin = this.sessionSnapshots.find((entry) => entry.threadId === threadId);
    return {
      providerInstanceId: this.sessionSnapshots.find((entry) => entry.threadId === threadId)
        ?.providerInstanceId,
      validationKey: origin,
      rejectInspection: () => {
        if (origin) this.rejectedOrigins.add(origin);
      },
      inspect: () => this.inspectSessionAsync(threadId),
      isAuthRejected: () => origin !== undefined && this.rejectedOrigins.has(origin),
      codexOptions: this.codexOptionsByThreadId.get(threadId),
    };
  }

  override async inspectSessionAsync(threadId: ThreadId) {
    const session = this.sessionSnapshots.find((entry) => entry.threadId === threadId);
    const codexOptions = this.codexOptionsByThreadId.get(threadId);
    return session ? { session, ...(codexOptions ? { codexOptions } : {}) } : undefined;
  }

  override inspectSessions(): ReturnType<CodexAppServerManager["inspectSessions"]> {
    return this.sessionSnapshots.map((session) => {
      const codexOptions = this.codexOptionsByThreadId.get(session.threadId);
      return {
        session,
        ...(codexOptions ? { codexOptions } : {}),
      };
    });
  }

  override getSessionCodexOptions(
    threadId: ThreadId,
  ): NonNullable<ProviderStartOptions["codex"]> | undefined {
    return this.codexOptionsByThreadId.get(threadId);
  }

  override hasSession(_threadId: ThreadId): boolean {
    return false;
  }

  override async stopAll(): Promise<void> {
    this.stopAllImpl();
  }
}

const providerSessionDirectoryTestLayer = Layer.succeed(ProviderSessionDirectory, {
  upsert: () => Effect.void,
  getProvider: () =>
    Effect.die(new Error("ProviderSessionDirectory.getProvider is not used in test")),
  getBinding: () => Effect.succeed(Option.none()),
  remove: () => Effect.void,
  listThreadIds: () => Effect.succeed([]),
  listBindings: () => Effect.succeed([]),
});

const validationManager = new FakeCodexManager();
const validationLayer = it.layer(
  makeCodexAdapterLive({ manager: validationManager }).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), process.cwd())),
    Layer.provideMerge(providerSessionDirectoryTestLayer),
    Layer.provideMerge(NodeServices.layer),
  ),
);

validationLayer("CodexAdapterLive validation", (it) => {
  it.effect(
    "retains server credential capabilities across discovery RPCs and rejects serialized copies",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "adapter-fence-"));
        const homePath = path.join(root, "history");
        const shadowHomePath = path.join(root, "private");
        fs.mkdirSync(homePath);
        fs.mkdirSync(shadowHomePath);
        const options = {
          homePath,
          shadowHomePath,
          accountId: "work",
          runtimeGeneration: "synthetic-gen",
        };
        const credentialFence = issueCodexCredentialFence({
          ...options,
          assertBindingCurrent: () => {},
        });
        const spies = [
          vi.spyOn(validationManager, "listSkills").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "listPlugins").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "readPlugin").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "listModels").mockRejectedValue(new Error("Probe stopped")),
        ];
        try {
          const input = { provider: "codex" as const, cwd: root, ...options, credentialFence };
          yield* Effect.exit(adapter.listSkills!(input));
          yield* Effect.exit(adapter.listPlugins!(input));
          yield* Effect.exit(
            adapter.readPlugin!({ ...input, marketplacePath: root, pluginName: "fixture" }),
          );
          yield* Effect.exit(adapter.listModels!(input));
          for (const spy of spies) {
            const call = spy.mock.calls.at(-1)?.[0];
            assert.ok(call && typeof call === "object" && "codexOptions" in call);
            assert.equal(readCodexCredentialFence(call.codexOptions), credentialFence);
            spy.mockClear();
          }
          yield* Effect.exit(adapter.listModels!(JSON.parse(JSON.stringify(input))));
          assert.equal(spies[3]!.mock.calls.length, 0);
        } finally {
          for (const spy of spies) spy.mockRestore();
          fs.rmSync(root, { recursive: true, force: true });
        }
      }),
  );

  it.effect(
    "keeps the current runtime generation across all four discovery RPCs after rotation",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const spies = [
          vi.spyOn(validationManager, "listSkills").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "listPlugins").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "readPlugin").mockRejectedValue(new Error("Probe stopped")),
          vi.spyOn(validationManager, "listModels").mockRejectedValue(new Error("Probe stopped")),
        ];
        try {
          for (const generation of ["before-refresh", "after-refresh"]) {
            const input = {
              provider: "codex" as const,
              cwd: process.cwd(),
              homePath: "/managed-home",
              accountId: "moss",
              runtimeGeneration: generation,
              environment: { MOSS_DISCOVERY_TEST: "fixture" },
            };
            yield* Effect.exit(adapter.listSkills!(input));
            yield* Effect.exit(adapter.listPlugins!(input));
            yield* Effect.exit(
              adapter.readPlugin!({
                ...input,
                marketplacePath: "/marketplace",
                pluginName: "fixture",
              }),
            );
            yield* Effect.exit(adapter.listModels!(input));
            for (const spy of spies) {
              const call = spy.mock.calls.at(-1)?.[0];
              assert.ok(call && typeof call === "object" && "codexOptions" in call);
              assert.deepEqual(call.codexOptions, {
                homePath: input.homePath,
                accountId: input.accountId,
                runtimeGeneration: generation,
                environment: input.environment,
              });
            }
          }
        } finally {
          for (const spy of spies) spy.mockRestore();
        }
      }),
  );

  it.effect("confirms native resume only when Codex returns the requested thread", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const now = new Date().toISOString();
      for (const [requested, returned, expected] of [
        [{ threadId: "original" }, { threadId: "original" }, true],
        [{ threadId: "original" }, { threadId: "fresh-fallback" }, false],
        [{ threadId: " original " }, { threadId: "original" }, true],
        [{ threadId: "original" }, undefined, false],
        [undefined, { threadId: "fresh" }, false],
        [{ threadId: " " }, { threadId: "fresh" }, false],
        [{ threadId: 42 }, { threadId: "fresh" }, false],
        [[{ threadId: "original" }], { threadId: "original" }, false],
      ] as const) {
        assert.equal(
          adapter.didResumeSession?.(
            {
              provider: "codex",
              threadId: asThreadId("thread-resume-outcome"),
              resumeCursor: requested,
              runtimeMode: "approval-required",
            },
            {
              provider: "codex",
              threadId: asThreadId("thread-resume-outcome"),
              status: "ready",
              resumeCursor: returned,
              runtimeMode: "approval-required",
              createdAt: now,
              updatedAt: now,
            },
          ),
          expected,
          `resume ${JSON.stringify(requested)} as ${JSON.stringify(returned)}`,
        );
      }
    }),
  );

  it.effect("passes the Hub coordinator tool grant to the Codex manager", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;
      yield* adapter.startSession({
        provider: "codex",
        threadId: asThreadId("thread-coordinator"),
        runtimeMode: "approval-required",
        autoApproveMossTools: true,
      });
      assert.strictEqual(
        validationManager.startSessionImpl.mock.calls[0]?.[0].autoApproveMossTools,
        true,
      );
    }),
  );

  it.effect(
    "preserves startup cleanup evidence without reclassifying unknown process failures",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        for (const cause of [
          new CodexSessionStartError("Codex stdout closed during initialization."),
          new Error("Failed to prove Codex app-server process-tree exit."),
        ]) {
          validationManager.startSessionImpl.mockRejectedValueOnce(cause);
          const result = yield* adapter
            .startSession({
              provider: "codex",
              threadId: asThreadId("thread-start-failed"),
              runtimeMode: "full-access",
            })
            .pipe(Effect.result);

          assert.equal(result._tag, "Failure");
          if (result._tag !== "Failure") throw new Error("Expected startup failure");
          assert.equal(result.failure._tag, "ProviderAdapterProcessError");
          if (result.failure._tag !== "ProviderAdapterProcessError") {
            throw new Error("Expected process failure");
          }
          assert.equal(
            result.failure.reason,
            cause instanceof CodexSessionStartError ? "startup-failed" : undefined,
          );
          assert.equal(result.failure.cause, cause);
          assert.equal(result.failure.detail, cause.message);
        }
      }),
  );

  it.effect("returns validation error for non-codex provider on startSession", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;
      const result = yield* adapter
        .startSession({
          provider: "claudeAgent",
          threadId: asThreadId("thread-1"),
          runtimeMode: "full-access",
        })
        .pipe(Effect.result);

      assert.equal(result._tag, "Failure");
      assert.deepStrictEqual(
        result.failure,
        new ProviderAdapterValidationError({
          provider: "codex",
          operation: "startSession",
          issue: "Expected provider 'codex' but received 'claudeAgent'.",
        }),
      );
      assert.equal(validationManager.startSessionImpl.mock.calls.length, 0);
    }),
  );

  it.effect("maps codex model options before starting a session", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;

      yield* adapter.startSession({
        provider: "codex",
        threadId: asThreadId("thread-1"),
        expectedCodexContinuationGeneration: "123e4567-e89b-42d3-a456-426614174000",
        lifecycleGeneration: "generation-start-a",
        modelSelection: {
          provider: "codex",
          model: "gpt-5.3-codex",
          options: {
            reasoningEffort: "high",
            fastMode: true,
          },
        },
        runtimeMode: "full-access",
      });

      assert.deepStrictEqual(validationManager.startSessionImpl.mock.calls[0]?.[0], {
        provider: "codex",
        threadId: asThreadId("thread-1"),
        lifecycleGeneration: "generation-start-a",
        model: "gpt-5.3-codex",
        effort: "high",
        serviceTier: "fast",
        expectedCodexContinuationGeneration: "123e4567-e89b-42d3-a456-426614174000",
        runtimeMode: "full-access",
        // The manager owns Codex session restarts, so it carries the capability
        // facts its gateway lease derives from.
        agentGatewayCapabilityInput: { enableComputerControl: false },
      });
    }),
  );
  it.effect("carries computer control into the manager's gateway lease facts", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;

      yield* adapter.startSession({
        provider: "codex",
        threadId: asThreadId("thread-computer"),
        enableComputerControl: true,
        runtimeMode: "full-access",
      });

      assert.deepStrictEqual(
        validationManager.startSessionImpl.mock.calls[0]?.[0]?.agentGatewayCapabilityInput,
        { enableComputerControl: true },
      );
    }),
  );
  it.effect("forwards an external fork cursor when starting a session", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;
      const forkSourceResumeCursor = { threadId: "external-codex-thread" };

      yield* adapter.startSession({
        provider: "codex",
        threadId: asThreadId("thread-import"),
        forkSourceResumeCursor,
        runtimeMode: "full-access",
      });

      assert.deepStrictEqual(validationManager.startSessionImpl.mock.calls[0]?.[0], {
        provider: "codex",
        threadId: asThreadId("thread-import"),
        forkSourceResumeCursor,
        runtimeMode: "full-access",
        agentGatewayCapabilityInput: { enableComputerControl: false },
      });
    }),
  );
  it.effect("explicitly selects Standard when opening a session with Fast disabled", () =>
    Effect.gen(function* () {
      validationManager.startSessionImpl.mockClear();
      const adapter = yield* CodexAdapter;

      yield* adapter.startSession({
        provider: "codex",
        threadId: asThreadId("thread-standard"),
        resumeCursor: { threadId: "previously-fast-thread" },
        modelSelection: {
          provider: "codex",
          model: "gpt-5.4",
          options: { fastMode: false },
        },
        runtimeMode: "full-access",
      });

      assert.equal(validationManager.startSessionImpl.mock.calls[0]?.[0].serviceTier, "default");
    }),
  );

  it.effect("lists only explicit generated-image homes from live session Codex options", () =>
    Effect.gen(function* () {
      const now = new Date().toISOString();
      const originalMossHome = process.env.MOSS_HOME;
      process.env.MOSS_HOME = "/tmp/moss-live-generated-images";
      validationManager.sessionSnapshots = [
        {
          provider: "codex",
          providerInstanceId: "codex_work" as ProviderInstanceId,
          status: "ready",
          runtimeMode: "full-access",
          threadId: asThreadId("thread-live-work"),
          createdAt: now,
          updatedAt: now,
        },
        {
          provider: "codex",
          providerInstanceId: "codex_disabled" as ProviderInstanceId,
          status: "ready",
          runtimeMode: "full-access",
          threadId: asThreadId("thread-live-disabled"),
          createdAt: now,
          updatedAt: now,
        },
        {
          provider: "codex",
          status: "ready",
          runtimeMode: "full-access",
          threadId: asThreadId("thread-live-without-context"),
          createdAt: now,
          updatedAt: now,
        },
      ];
      validationManager.codexOptionsByThreadId.clear();
      validationManager.codexOptionsByThreadId.set(asThreadId("thread-live-work"), {
        homePath: "/tmp/codex-live-work",
        accountId: "work",
      });
      validationManager.codexOptionsByThreadId.set(asThreadId("thread-live-disabled"), {
        homePath: "/tmp/codex-live-disabled",
        accountId: "disabled",
      });
      const adapter = yield* CodexAdapter;
      const listGeneratedImageHomePaths = adapter.listGeneratedImageHomePaths;
      if (!listGeneratedImageHomePaths) {
        throw new Error("Expected Codex adapter to expose generated-image home paths.");
      }
      const lifecycleListSpy = vi.spyOn(validationManager, "listSessions");
      const lifecycleOptionsSpy = vi.spyOn(validationManager, "getSessionCodexOptions");

      try {
        const homes = yield* listGeneratedImageHomePaths({
          enabledProviderInstanceIds: new Set(["codex_work" as ProviderInstanceId]),
        });

        assert.deepStrictEqual(homes, [
          {
            homePath: "/tmp/codex-live-work",
            accountId: "work",
          },
        ]);
        const roots = homes.flatMap((home) => resolveCodexGeneratedImagesRoots(home));
        assert.ok(roots.includes(path.join("/tmp/codex-live-work", "generated_images")));
        assert.ok(roots.some((root) => root.includes(path.join("codex-home-overlay", "accounts"))));
        assert.equal(
          lifecycleListSpy.mock.calls.length,
          0,
          "generated-image home inspection must not invoke lifecycle session pruning",
        );
        assert.equal(
          lifecycleOptionsSpy.mock.calls.length,
          0,
          "generated-image home inspection must not trigger per-session auth validation",
        );
      } finally {
        lifecycleOptionsSpy.mockRestore();
        lifecycleListSpy.mockRestore();
        if (originalMossHome === undefined) {
          delete process.env.MOSS_HOME;
        } else {
          process.env.MOSS_HOME = originalMossHome;
        }
        validationManager.sessionSnapshots = [];
        validationManager.codexOptionsByThreadId.clear();
      }
    }),
  );
});

const sessionErrorManager = new FakeCodexManager();
sessionErrorManager.sendTurnImpl.mockImplementation(async () => {
  throw new Error("Unknown session: sess-missing");
});
const sessionErrorLayer = it.layer(
  makeCodexAdapterLive({ manager: sessionErrorManager }).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), process.cwd())),
    Layer.provideMerge(providerSessionDirectoryTestLayer),
    Layer.provideMerge(NodeServices.layer),
  ),
);

sessionErrorLayer("CodexAdapterLive session errors", (it) => {
  it.effect("maps unknown-session sendTurn errors to ProviderAdapterSessionNotFoundError", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const result = yield* adapter
        .sendTurn({
          threadId: asThreadId("sess-missing"),
          input: "hello",
          attachments: [],
        })
        .pipe(Effect.result);

      assert.equal(result._tag, "Failure");
      if (result._tag !== "Failure") {
        return;
      }

      assert.equal(result.failure._tag, "ProviderAdapterSessionNotFoundError");
      if (result.failure._tag !== "ProviderAdapterSessionNotFoundError") {
        return;
      }
      assert.equal(result.failure.provider, "codex");
      assert.equal(result.failure.threadId, "sess-missing");
      assert.equal(result.failure.cause instanceof Error, true);
    }),
  );

  it.effect("maps codex model options before sending a turn", () =>
    Effect.gen(function* () {
      sessionErrorManager.sendTurnImpl.mockClear();
      const adapter = yield* CodexAdapter;

      yield* Effect.ignore(
        adapter.sendTurn({
          threadId: asThreadId("sess-missing"),
          input: "hello",
          modelSelection: {
            provider: "codex",
            model: "gpt-5.3-codex",
            options: {
              reasoningEffort: "high",
              fastMode: true,
            },
          },
          attachments: [],
        }),
      );

      assert.deepStrictEqual(sessionErrorManager.sendTurnImpl.mock.calls[0]?.[0], {
        threadId: asThreadId("sess-missing"),
        input: "hello",
        model: "gpt-5.3-codex",
        effort: "high",
        serviceTier: "fast",
      });
    }),
  );
});

const turnPreparationManager = new FakeCodexManager();
const turnPreparationLayer = it.layer(
  makeCodexAdapterLive({ manager: turnPreparationManager }).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "codex-turn-input-" })),
    Layer.provideMerge(providerSessionDirectoryTestLayer),
    Layer.provideMerge(NodeServices.layer),
  ),
);

turnPreparationLayer("CodexAdapterLive turn input preparation", (it) => {
  it.effect("clears Fast mode on the next turn while preserving an unspecified tier", () =>
    Effect.gen(function* () {
      turnPreparationManager.sendTurnImpl.mockClear();
      const adapter = yield* CodexAdapter;

      for (const fastMode of [true, false, undefined]) {
        yield* adapter.sendTurn({
          threadId: asThreadId("thread-tier-toggle"),
          input: "Continue",
          attachments: [],
          modelSelection: {
            provider: "codex",
            model: "gpt-5.4",
            ...(fastMode !== undefined ? { options: { fastMode } } : {}),
          },
        });
      }

      const requests = turnPreparationManager.sendTurnImpl.mock.calls.map(([input]) => input);
      assert.deepStrictEqual(
        requests.map((input) => input.serviceTier),
        ["fast", "default", undefined],
      );
      assert.equal(Object.hasOwn(requests[2]!, "serviceTier"), false);
    }),
  );
  it.effect("prepares equivalent rich send and steer manager payloads", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const fileSystem = yield* FileSystem.FileSystem;
      const serverConfig = yield* ServerConfig;
      const imageBytes = Uint8Array.from([1, 2, 3, 4]);
      const imageId = "codex-rich-input-image";
      const fileId = "codex-rich-input-file";
      const imagePath = path.join(serverConfig.attachmentsDir, `${imageId}.png`);
      const filePath = path.join(serverConfig.attachmentsDir, `${fileId}.txt`);
      yield* fileSystem.writeFile(imagePath, imageBytes);
      yield* fileSystem.writeFileString(filePath, "notes");

      turnPreparationManager.sendTurnImpl.mockClear();
      turnPreparationManager.steerTurnImpl.mockClear();
      const input = {
        threadId: asThreadId("thread-rich-input"),
        input: "Inspect the attached context",
        attachments: [
          {
            type: "image" as const,
            id: imageId,
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: imageBytes.byteLength,
          },
          {
            type: "file" as const,
            id: fileId,
            name: "notes.txt",
            mimeType: "text/plain",
            sizeBytes: 5,
          },
        ],
        skills: [{ name: "check-code", path: "/skills/check-code/SKILL.md" }],
        mentions: [{ name: "github", path: "plugin://github@openai-curated" }],
        modelSelection: {
          provider: "codex" as const,
          model: "gpt-5.3-codex",
          options: {
            reasoningEffort: "high",
            fastMode: true,
          },
        },
        interactionMode: "plan" as const,
      };

      yield* adapter.sendTurn(input);
      const steerTurn = adapter.steerTurn;
      assert.ok(steerTurn);
      yield* steerTurn(input);

      const sendInput = turnPreparationManager.sendTurnImpl.mock.calls[0]?.[0];
      const steerInput = turnPreparationManager.steerTurnImpl.mock.calls[0]?.[0];
      assert.deepStrictEqual(steerInput, sendInput);
      assert.deepStrictEqual(sendInput, {
        threadId: asThreadId("thread-rich-input"),
        input: [
          "Inspect the attached context",
          "",
          "<attached_files>",
          "The user attached the following file(s), saved on disk. Read/extract them with your tools as needed; do not assume their contents.",
          `- \"notes.txt\" - text/plain - 5 B - ${filePath}`,
          "</attached_files>",
        ].join("\n"),
        skills: [{ name: "check-code", path: "/skills/check-code/SKILL.md" }],
        mentions: [{ name: "github", path: "plugin://github@openai-curated" }],
        model: "gpt-5.3-codex",
        effort: "high",
        serviceTier: "fast",
        interactionMode: "plan",
        attachments: [
          {
            type: "localImage",
            path: imagePath,
          },
        ],
      });
      assert.equal(turnPreparationManager.sendTurnImpl.mock.calls.length, 1);
      assert.equal(turnPreparationManager.steerTurnImpl.mock.calls.length, 1);
    }),
  );

  it.effect("preserves the steer method and cause for an invalid native image path", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      turnPreparationManager.steerTurnImpl.mockClear();
      const steerTurn = adapter.steerTurn;
      assert.ok(steerTurn);

      const result = yield* steerTurn({
        threadId: asThreadId("thread-invalid-image"),
        attachments: [
          {
            type: "image",
            id: "../invalid-image",
            name: "screen.png",
            mimeType: "image/png",
            sizeBytes: 4,
          },
        ],
      }).pipe(Effect.result);

      assert.equal(result._tag, "Failure");
      if (result._tag !== "Failure") {
        return;
      }
      assert.equal(result.failure._tag, "ProviderAdapterRequestError");
      if (result.failure._tag !== "ProviderAdapterRequestError") {
        return;
      }
      assert.equal(result.failure.method, "turn/steer");
      assert.equal(result.failure.detail, "Invalid attachment id '../invalid-image'.");
      assert.equal(result.failure.cause instanceof Error, true);
      assert.equal(turnPreparationManager.steerTurnImpl.mock.calls.length, 0);
    }),
  );
});

it.effect(
  "keeps internal Codex notifications in native logs and preserves completion warnings",
  () =>
    Effect.gen(function* () {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "synara-auto-approval-review-"));
      try {
        const logger = yield* makeEventNdjsonLogger(path.join(tempDir, "native.ndjson"), {
          stream: "native",
        });
        assert.ok(logger);
        const manager = new FakeCodexManager();
        yield* Effect.gen(function* () {
          const adapter = yield* CodexAdapter;
          const eventsFiber = yield* Stream.take(adapter.streamEvents, 5).pipe(
            Stream.runCollect,
            Effect.forkChild,
          );
          const emit = (method: string, status: string) =>
            manager.emit("event", {
              id: asEventId(`review-${method}-${status}`),
              kind: "notification",
              provider: "codex",
              createdAt: new Date().toISOString(),
              method,
              threadId: asThreadId("review-thread"),
              turnId: asTurnId("review-turn"),
              payload: { review: { status, rationale: `Review ${status}` } },
            } satisfies ProviderEvent);

          emit("item/autoApprovalReview/started", "inProgress");
          emit("item/autoApprovalReview/completed", "approved");
          manager.emit("event", {
            id: asEventId("approved-guardian-warning"),
            kind: "notification",
            provider: "codex",
            createdAt: new Date().toISOString(),
            method: "guardianWarning",
            threadId: asThreadId("review-thread"),
            payload: {
              message:
                "Automatic approval review approved (risk: low): API_KEY=private-approved-key",
            },
          } satisfies ProviderEvent);
          emit("item/autoApprovalReview/completed", "denied");
          emit("item/autoApprovalReview/completed", "aborted");
          manager.emit("event", {
            id: asEventId("moderation-metadata-log"),
            kind: "notification",
            provider: "codex",
            createdAt: new Date().toISOString(),
            method: "turn/moderationMetadata",
            threadId: asThreadId("review-thread"),
            turnId: asTurnId("review-turn"),
            payload: { threadId: "review-thread", turnId: "review-turn", moderationMetadata: {} },
          } satisfies ProviderEvent);
          manager.emit("event", {
            id: asEventId("hook-warning-log"),
            kind: "notification",
            provider: "codex",
            createdAt: new Date().toISOString(),
            method: "warning",
            threadId: asThreadId("review-thread"),
            payload: { message: "Hook unavailable: API_KEY=private-native-warning-key" },
          } satisfies ProviderEvent);
          manager.emit("event", {
            id: asEventId("mcp-failure-log"),
            kind: "notification",
            provider: "codex",
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            threadId: asThreadId("review-thread"),
            payload: {
              name: "fixture",
              status: "failed",
              error: "MCP connection failed: API_KEY=private-mcp-warning-key",
            },
          } satisfies ProviderEvent);
          emit("session/started", "ready");

          const events = Array.from(yield* Fiber.join(eventsFiber));
          assert.deepEqual(
            events.map((event) => event.type),
            [
              "runtime.warning",
              "runtime.warning",
              "runtime.warning",
              "runtime.warning",
              "session.started",
            ],
          );
          assert.deepEqual(
            events
              .filter((event) => event.type === "runtime.warning")
              .map((event) => event.payload.message),
            [
              "Review denied",
              "Review aborted",
              "Hook unavailable: API_KEY=[REDACTED]",
              'MCP server "fixture" could not start. Its tools are unavailable for now.',
            ],
          );
        }).pipe(
          Effect.provide(
            makeCodexAdapterLive({ manager, nativeEventLogger: logger }).pipe(
              Layer.provideMerge(ServerConfig.layerTest(process.cwd(), process.cwd())),
              Layer.provideMerge(providerSessionDirectoryTestLayer),
              Layer.provideMerge(NodeServices.layer),
            ),
          ),
        );
        yield* logger.close();
        const nativeLog = fs.readFileSync(path.join(tempDir, "review-thread.log"), "utf8");
        assert.ok(nativeLog.includes('"method":"item/autoApprovalReview/started"'));
        assert.ok(nativeLog.includes('"status":"inProgress"'));
        assert.ok(nativeLog.includes('"method":"turn/moderationMetadata"'));
        assert.ok(nativeLog.includes('"method":"guardianWarning"'));
        assert.ok(nativeLog.includes('"method":"warning"'));
        assert.equal(nativeLog.includes("private-native-warning-key"), false);
        assert.equal(nativeLog.includes("private-approved-key"), false);
        assert.ok(nativeLog.includes('"method":"mcpServer/startupStatus/updated"'));
        assert.equal(nativeLog.includes("private-mcp-warning-key"), false);
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }),
);
const lifecycleManager = new FakeCodexManager();
const lifecycleLayer = it.layer(
  makeCodexAdapterLive({ manager: lifecycleManager }).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), process.cwd())),
    Layer.provideMerge(providerSessionDirectoryTestLayer),
    Layer.provideMerge(NodeServices.layer),
  ),
);

const realStopTeardown = vi.fn(async () => ({
  escalated: false,
  signalErrors: [],
  capturedBeforeRootExit: true,
}));
const realStopManager = new CodexAppServerManager(undefined, {
  teardownProcessTree: realStopTeardown,
});
const realStopLayer = it.layer(
  makeCodexAdapterLive({ manager: realStopManager }).pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), process.cwd())),
    Layer.provideMerge(providerSessionDirectoryTestLayer),
    Layer.provideMerge(NodeServices.layer),
  ),
);

realStopLayer("CodexAdapterLive real manager lifecycle", (it) => {
  it.effect("keeps a non-default provider instance on session/closed after map removal", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const threadId = asThreadId("thread-real-stop-work");
      const providerInstanceId = "codex_work" as ProviderInstanceId;
      class FakeCodexChild extends EventEmitter {
        readonly pid = 6060;
        exitCode: number | null = null;
        signalCode: NodeJS.Signals | null = null;
        killed = false;
        readonly stdin = new PassThrough();
        readonly stdout = new PassThrough();
        readonly stderr = new PassThrough();
      }
      const child = new FakeCodexChild();
      realStopTeardown.mockClear();
      (
        realStopManager as unknown as {
          sessions: Map<ThreadId, unknown>;
        }
      ).sessions.set(threadId, {
        session: {
          provider: "codex",
          providerInstanceId,
          status: "ready",
          runtimeMode: "full-access",
          threadId,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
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
      });
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      yield* adapter.stopSession(threadId);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "session.exited");
      assert.equal(firstEvent.value.providerInstanceId, providerInstanceId);
      assert.deepEqual(realStopManager.listSessions(), []);
      assert.equal(realStopTeardown.mock.calls.length, 1);
    }),
  );
});

lifecycleLayer("CodexAdapterLive lifecycle", (it) => {
  it.effect("maps session/started to a canonical session.started runtime event", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-session-started"),
        kind: "session",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "session/started",
        threadId: asThreadId("thread-1"),
        message: "Codex session ready for thread native-thread-1",
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "session.started");
      if (firstEvent.value.type !== "session.started") {
        return;
      }
      assert.equal(
        firstEvent.value.payload.message,
        "Codex session ready for thread native-thread-1",
      );
    }),
  );

  it.effect("normalizes whitespace in configuration warnings at the provider boundary", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-config-warning"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "configWarning",
        threadId: asThreadId("thread-1"),
        payload: {
          summary: "  Invalid MCP configuration  ",
          details: "url is not supported for stdio\n",
          path: "  mcp_servers.moss  ",
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "config.warning");
      if (firstEvent.value.type !== "config.warning") {
        return;
      }
      assert.equal(firstEvent.value.payload.summary, "Invalid MCP configuration");
      assert.equal(firstEvent.value.payload.details, "url is not supported for stdio");
      assert.equal(firstEvent.value.payload.path, "mcp_servers.moss");
    }),
  );

  it.effect("reports named MCP startup failures without hiding other transport errors", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const sentinel = "MCP fixture complete";
      const eventsFiber = yield* Stream.takeUntil(
        adapter.streamEvents,
        (event) => event.type === "runtime.warning" && event.payload.message === sentinel,
      ).pipe(Stream.runCollect, Effect.forkChild);
      const failures = [
        ["billing-a", "subscription_inactive: Subscription status: canceled"],
        ["billing-b", "subscription_required: The SuperX API requires an active subscription"],
        ["other", "permission_denied: Workspace access denied"],
      ];
      for (const [name, error] of failures) {
        for (const status of ["starting", "failed"]) {
          lifecycleManager.emit("event", {
            id: asEventId(`${name}-${status}`),
            kind: "notification",
            provider: "codex",
            threadId: asThreadId("thread-1"),
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            payload: {
              name,
              status,
              error:
                status === "failed"
                  ? `MCP startup failed: HTTP 403: ${JSON.stringify({ error })}`
                  : null,
            },
          } satisfies ProviderEvent);
        }
      }
      lifecycleManager.emit("event", {
        id: asEventId("mcp-fixture-complete"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "warning",
        payload: { message: sentinel },
      } satisfies ProviderEvent);
      const events = Array.from(yield* Fiber.join(eventsFiber))
        .slice(0, -1)
        .filter((event) => event.type === "runtime.warning");
      assert.deepEqual(
        events.map((event) => (event.type === "runtime.warning" ? event.payload.message : null)),
        [
          'MCP server "billing-a" refused access (subscription_inactive: Subscription status: canceled). Its tools are unavailable for now.',
          'MCP server "billing-b" refused access (subscription_required: The SuperX API requires an active subscription). Its tools are unavailable for now.',
          'MCP server "other" refused access (HTTP 403). Its tools are unavailable for now.',
        ],
      );
      for (const event of events) {
        const [activity] = projectProviderRuntimeActivities(event);
        assert.equal(activity?.kind, "runtime.warning");
      }
    }),
  );

  it.effect("keeps user MCP OAuth reauthentication notices out of runtime warnings", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const sentinel = "MCP OAuth fixture complete";
      const oauthError = (name: string) =>
        `The ${name} MCP server requires OAuth reauthentication. Run \`codex mcp login ${name}\`.`;
      const eventsFiber = yield* Stream.takeUntil(
        adapter.streamEvents,
        (event) => event.type === "runtime.warning" && event.payload.message === sentinel,
      ).pipe(Stream.runCollect, Effect.forkChild);
      // From Synara #2213: the person's own servers stay in the log; a Moss-managed connector
      // still says it failed, because Moss can act on it.
      for (const name of ["stripe", "polar", "stripe_connector"]) {
        lifecycleManager.emit("event", {
          id: asEventId(`oauth-${name}`),
          kind: "notification",
          provider: "codex",
          threadId: asThreadId("thread-oauth"),
          createdAt: new Date().toISOString(),
          method: "mcpServer/startupStatus/updated",
          payload: { name, status: "failed", error: oauthError(name) },
        } satisfies ProviderEvent);
      }
      lifecycleManager.emit("event", {
        id: asEventId("mcp-oauth-complete"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-oauth"),
        createdAt: new Date().toISOString(),
        method: "warning",
        payload: { message: sentinel },
      } satisfies ProviderEvent);
      const messages = Array.from(yield* Fiber.join(eventsFiber))
        .slice(0, -1)
        .flatMap((event) => (event.type === "runtime.warning" ? [event.payload.message] : []));
      assert.deepEqual(messages, [
        'MCP server "stripe_connector" could not start. Its tools are unavailable for now.',
      ]);
    }),
  );

  it.effect("says a not-signed-in MCP server once per app start, not in every new chat", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const sentinel = "MCP once fixture complete";
      const eventsFiber = yield* Stream.takeUntil(
        adapter.streamEvents,
        (event) => event.type === "runtime.warning" && event.payload.message === sentinel,
      ).pipe(Stream.runCollect, Effect.forkChild);
      // Codex reports the same failures at every session start: two chats, two reports each.
      for (const thread of ["chat-a", "chat-b"]) {
        for (const [name, error] of [
          [
            "cloudflare-api",
            "The cloudflare-api MCP server is not logged in. Run `codex mcp login cloudflare-api`.",
          ],
          ["chatgpt-meetings", "MCP client for `chatgpt-meetings` failed to start: handshake"],
        ]) {
          lifecycleManager.emit("event", {
            id: asEventId(`${thread}-${name}`),
            kind: "notification",
            provider: "codex",
            threadId: asThreadId(thread),
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            payload: { name, status: "failed", error },
          } satisfies ProviderEvent);
        }
      }
      lifecycleManager.emit("event", {
        id: asEventId("mcp-once-complete"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("chat-b"),
        createdAt: new Date().toISOString(),
        method: "warning",
        payload: { message: sentinel },
      } satisfies ProviderEvent);
      const messages = Array.from(yield* Fiber.join(eventsFiber))
        .slice(0, -1)
        .flatMap((event) => (event.type === "runtime.warning" ? [event.payload.message] : []));
      assert.deepEqual(messages, [
        'MCP server "cloudflare-api" is not signed in. Its tools are unavailable for now.',
        'MCP server "chatgpt-meetings" could not start. Its tools are unavailable for now.',
      ]);
    }),
  );

  it.effect(
    "keeps built-in codex_apps startup failures out of Moss-managed and auth-expired runtime warnings",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const sentinel = "codex_apps fixture complete";
        const managedThreadId = asThreadId("thread-codex-moss");
        lifecycleManager.sessionSnapshots.push({
          provider: "codex",
          providerInstanceId: "codex_moss" as ProviderInstanceId,
          status: "ready",
          runtimeMode: "approval-required",
          threadId: managedThreadId,
          cwd: "/repo",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        const eventsFiber = yield* Stream.takeUntil(
          adapter.streamEvents,
          (event) => event.type === "runtime.warning" && event.payload.message === sentinel,
        ).pipe(Stream.runCollect, Effect.forkChild);
        try {
          lifecycleManager.emit("event", {
            id: asEventId("codex-apps-auth-expired"),
            kind: "notification",
            provider: "codex",
            threadId: asThreadId("thread-1"),
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            payload: {
              name: "codex_apps",
              status: "failed",
              error: "Your access token could not be refreshed. Please log out and sign in again.",
            },
          } satisfies ProviderEvent);
          lifecycleManager.emit("event", {
            id: asEventId("codex-apps-managed"),
            kind: "notification",
            provider: "codex",
            threadId: managedThreadId,
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            payload: {
              name: "codex_apps",
              status: "failed",
              error: "MCP client for `codex_apps` failed to start: handshake",
            },
          } satisfies ProviderEvent);
          lifecycleManager.emit("event", {
            id: asEventId("user-github-failure"),
            kind: "notification",
            provider: "codex",
            threadId: managedThreadId,
            createdAt: new Date().toISOString(),
            method: "mcpServer/startupStatus/updated",
            payload: {
              name: "moss",
              status: "failed",
              error: "HTTP 502 Bad Gateway",
            },
          } satisfies ProviderEvent);
          lifecycleManager.emit("event", {
            id: asEventId("codex-apps-sentinel"),
            kind: "notification",
            provider: "codex",
            threadId: managedThreadId,
            createdAt: new Date().toISOString(),
            method: "warning",
            payload: { message: sentinel },
          } satisfies ProviderEvent);
          const messages = Array.from(yield* Fiber.join(eventsFiber))
            .slice(0, -1)
            .flatMap((event) => (event.type === "runtime.warning" ? [event.payload.message] : []));
          assert.deepEqual(messages, [
            'MCP server "moss" could not start. Its tools are unavailable for now.',
          ]);
        } finally {
          lifecycleManager.sessionSnapshots = lifecycleManager.sessionSnapshots.filter(
            (session) => session.threadId !== managedThreadId,
          );
        }
      }),
  );

  it.effect("retains Codex guardian and runtime warning messages as warning activities", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.take(adapter.streamEvents, 2).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      const warnings = [
        [
          "guardianWarning",
          "Automatic approval review is unavailable. ".repeat(15).trim(),
          "Automatic approval review is unavailable. ".repeat(15).trim(),
        ],
        [
          "warning",
          "Hook needs attention: API_KEY=private-hook-warning-key",
          "Hook needs attention: API_KEY=[REDACTED]",
        ],
      ] as const;

      for (const [method, message] of warnings) {
        lifecycleManager.emit("event", {
          id: asEventId(`evt-${method}`),
          kind: "notification",
          provider: "codex",
          createdAt: new Date().toISOString(),
          method,
          threadId: asThreadId("thread-1"),
          payload: { threadId: "native-thread-1", message: `  ${message}\n` },
        } satisfies ProviderEvent);
      }

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.deepEqual(
        events.map((event) => event.type),
        ["runtime.warning", "runtime.warning"],
      );
      for (const [index, event] of events.entries()) {
        assert.equal(event.type, "runtime.warning");
        if (event.type !== "runtime.warning") continue;
        const message = warnings[index]![2];
        assert.equal(event.payload.message, message);
        assert.equal(JSON.stringify(event).includes("private-hook-warning-key"), false);
        const [activity] = projectProviderRuntimeActivities(event);
        assert.equal(activity?.kind, "runtime.warning");
        assert.equal(activity?.tone, "info");
        assert.deepEqual(activity?.payload, {
          message,
          detail: message,
          nativeEventType: `codex.${warnings[index]![0]}`,
          data: { threadId: "native-thread-1", message: `  ${message}\n` },
        });
      }
    }),
  );

  it.effect("maps Codex 0.144 reasoning summaries from canonical item arrays", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-reasoning-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("reasoning_1"),
        payload: {
          item: {
            type: "reasoning",
            id: "reasoning_1",
            summary: ["Inspect the protocol.", "Update the adapter."],
            content: [],
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.payload.itemType, "reasoning");
      assert.equal(firstEvent.value.payload.detail, "Inspect the protocol.\n\nUpdate the adapter.");
    }),
  );

  it.effect("maps structured reasoning summary parts without exposing raw content", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-structured-reasoning-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("reasoning_2"),
        payload: {
          item: {
            type: "reasoning",
            id: "reasoning_2",
            summary: [
              { type: "summary_text", text: "Inspect the protocol." },
              { summary: "Update the adapter." },
            ],
            content: [{ type: "reasoning_text", text: "private raw trace" }],
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.payload.detail, "Inspect the protocol.\n\nUpdate the adapter.");
    }),
  );

  it.effect("keeps Codex reasoning trace and summary delta streams distinct", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 2)).pipe(
        Effect.forkChild,
      );

      lifecycleManager.emit("event", {
        id: asEventId("evt-reasoning-trace-delta"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/reasoning/textDelta",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("reasoning_1"),
        payload: {
          threadId: "provider-thread-1",
          turnId: "turn-1",
          itemId: "reasoning_1",
          delta: "raw trace",
          contentIndex: 2,
        },
      } satisfies ProviderEvent);
      lifecycleManager.emit("event", {
        id: asEventId("evt-reasoning-summary-delta"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/reasoning/summaryTextDelta",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("reasoning_1"),
        payload: {
          threadId: "provider-thread-1",
          turnId: "turn-1",
          itemId: "reasoning_1",
          delta: "readable summary",
          summaryIndex: 1,
        },
      } satisfies ProviderEvent);

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.equal(events[0]?.type, "content.delta");
      assert.equal(events[1]?.type, "content.delta");
      if (events[0]?.type === "content.delta") {
        assert.equal(events[0].payload.streamKind, "reasoning_text");
        assert.equal(events[0].payload.contentIndex, 2);
        assert.deepEqual(events[0].raw?.payload, {});
      }
      if (events[1]?.type === "content.delta") {
        assert.equal(events[1].payload.streamKind, "reasoning_summary_text");
        assert.equal(events[1].payload.summaryIndex, 1);
        assert.deepEqual(events[1].raw?.payload, {});
      }
    }),
  );

  it.effect("presents multi-agent v2 subAgentActivity items as named subagent spawns", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 2)).pipe(
        Effect.forkChild,
      );

      lifecycleManager.emit("event", {
        id: asEventId("evt-subagent-started"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("call_spawn_1"),
        payload: {
          item: {
            type: "subAgentActivity",
            model: "gpt-6-luna",
            reasoningEffort: "low",
            id: "call_spawn_1",
            kind: "started",
            agentThreadId: "01a12294-fb86-74a3-9a94-90713254495e",
            agentPath: "/root/count_calc",
          },
        },
      } satisfies ProviderEvent);
      lifecycleManager.emit("event", {
        id: asEventId("evt-subagent-completed"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("subagent-completed-1"),
        payload: {
          item: {
            type: "subAgentActivity",
            model: null,
            reasoningEffort: null,
            id: "subagent-completed-1",
            kind: "completed",
            agentThreadId: "01a12294-fb86-74a3-9a94-90713254495e",
            agentPath: "/root/count_calc",
          },
        },
      } satisfies ProviderEvent);

      const [started, completed] = Array.from(yield* Fiber.join(eventsFiber));
      assert.equal(started?.type, "item.completed");
      if (started?.type !== "item.completed" || completed?.type !== "item.completed") {
        return;
      }
      assert.equal(started.payload.itemType, "collab_agent_tool_call");
      const startedItem = (started.payload.data as { item: Record<string, unknown> }).item;
      assert.deepEqual(startedItem.receiverThreadIds, ["01a12294-fb86-74a3-9a94-90713254495e"]);
      assert.deepEqual(startedItem.receiverAgents, [
        {
          threadId: "01a12294-fb86-74a3-9a94-90713254495e",
          agentNickname: "count_calc",
          model: "gpt-6-luna",
          reasoningEffort: "low",
        },
      ]);
      assert.equal(startedItem.tool, "spawnAgent");
      const completedItem = (completed.payload.data as { item: Record<string, unknown> }).item;
      assert.deepEqual(completedItem.agentsStates, {
        "01a12294-fb86-74a3-9a94-90713254495e": { status: "completed" },
      });
    }),
  );

  it.effect("preserves failed commandExecution status from canonical completed items", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-command-failed"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("command_1"),
        payload: {
          item: {
            type: "commandExecution",
            id: "command_1",
            command: "bun run test --runInBand",
            cwd: "/repo",
            status: "failed",
            commandActions: [],
            aggregatedOutput: "Unknown option --runInBand",
            exitCode: 1,
            durationMs: 42,
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.payload.itemType, "command_execution");
      assert.equal(firstEvent.value.payload.status, "failed");
      assert.equal(firstEvent.value.payload.title, "Ran command");
      assert.equal(firstEvent.value.payload.detail, "bun run test --runInBand");
    }),
  );

  it.effect("preserves Codex MCP and dynamic tool identity in lifecycle titles", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 2)).pipe(
        Effect.forkChild,
      );

      lifecycleManager.emit("event", {
        id: asEventId("evt-mcp-start"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/started",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("mcp_1"),
        payload: {
          item: {
            type: "mcpToolCall",
            id: "mcp_1",
            server: "computer-use",
            tool: "get_app_state",
            arguments: { app: "com.apple.Safari" },
            status: "inProgress",
            appContext: {
              connectorId: "computer-use",
              actionName: "Read the screen",
              appName: "Safari",
            },
          },
        },
      } satisfies ProviderEvent);
      lifecycleManager.emit("event", {
        id: asEventId("evt-dynamic-start"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/started",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("dynamic_1"),
        payload: {
          item: {
            type: "dynamicToolCall",
            id: "dynamic_1",
            tool: "read_workspace_file",
            arguments: {},
            status: "inProgress",
          },
        },
      } satisfies ProviderEvent);

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.equal(events[0]?.type, "item.started");
      assert.equal(events[1]?.type, "item.started");
      if (events[0]?.type === "item.started") {
        assert.equal(events[0].payload.title, "Read the screen in Safari");
      }
      if (events[1]?.type === "item.started") {
        assert.equal(events[1].payload.title, "read_workspace_file");
      }
    }),
  );

  it("tags only marked compaction items as a manual compaction", () => {
    const compactionEvent = (marked: boolean): ProviderEvent => ({
      id: asEventId(`evt-compaction-${marked}`),
      kind: "notification",
      provider: "codex",
      createdAt: new Date().toISOString(),
      method: "item/started",
      threadId: asThreadId("thread-1"),
      turnId: asTurnId("turn-1"),
      itemId: asItemId("compaction-1"),
      payload: {
        item: { type: "contextCompaction", id: "compaction-1" },
        ...(marked ? { [CODEX_MANUAL_COMPACTION_MARKER]: true } : {}),
      },
    });

    const manual = mapCodexItemLifecycle(
      compactionEvent(true),
      asThreadId("thread-1"),
      "item.started",
    );
    const automatic = mapCodexItemLifecycle(
      compactionEvent(false),
      asThreadId("thread-1"),
      "item.started",
    );
    assert.equal(manual?.type, "item.started");
    assert.equal(automatic?.type, "item.started");
    if (manual?.type === "item.started" && automatic?.type === "item.started") {
      assert.equal(manual.payload.itemType, "context_compaction");
      assert.equal(manual.payload.status, "inProgress");
      assert.equal(manual.payload.source, "manual");
      assert.equal(automatic.payload.source, undefined);
    }
  });

  it("keeps current Codex MCP items, whose unset fields are null, and names Moss Apps actions", () => {
    // Codex 0.165 sends every optional field of a `mcpToolCall` item.
    const item = {
      type: "mcpToolCall",
      id: "call-moss-apps",
      server: "moss_apps",
      tool: "COMPOSIO_MULTI_EXECUTE_TOOL",
      status: "inProgress",
      arguments: { tools: [{ tool_slug: "GITHUB_GET_THE_AUTHENTICATED_USER", arguments: {} }] },
      appContext: null,
      mcpAppUi: null,
      pluginId: null,
      readOnlyHint: null,
      result: null,
      error: null,
      durationMs: null,
    };
    const started = projectCodexMcpToolCall(item, "item.started");
    assert.equal(started?.server, "moss_apps");
    assert.equal(started?.tool, "COMPOSIO_MULTI_EXECUTE_TOOL");
    assert.equal(started?.status, "inProgress");
    assert.equal(started?.result, undefined);
    assert.equal(started?.error, undefined);

    const completed = projectCodexMcpToolCall(
      {
        ...item,
        status: "completed",
        durationMs: 812,
        result: {
          content: [{ type: "text", text: '{"login":"octocat"}' }],
          structuredContent: null,
          _meta: null,
        },
      },
      "item.completed",
    );
    assert.equal(completed?.status, "completed");
    assert.equal(completed?.durationMs, 812);
    assert.equal(completed?.result?.content.length, 1);

    const event = mapCodexItemLifecycle(
      {
        id: asEventId("evt-moss-apps-start"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/started",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("call-moss-apps"),
        payload: { item },
      },
      asThreadId("thread-1"),
      "item.started",
    );
    assert.equal(event?.type, "item.started");
    if (event?.type === "item.started") {
      assert.equal(event.payload.title, "Moss Apps: Run app actions");
      assert.equal((event.payload.data as { server?: unknown } | undefined)?.server, "moss_apps");
    }
  });

  it.effect("maps current Codex MCP progress itemId and message fields", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-mcp-progress"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/mcpToolCall/progress",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("mcp_1"),
        payload: {
          threadId: "provider-thread-1",
          turnId: "turn-1",
          itemId: "mcp_1",
          message: "Waiting for Safari",
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "tool.progress") return;
      assert.equal(firstEvent.value.payload.toolUseId, "mcp_1");
      assert.equal(firstEvent.value.payload.summary, "Waiting for Safari");
    }),
  );

  it.effect("maps completed agent message items to canonical item.completed events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-msg-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("msg_1"),
        payload: {
          item: {
            type: "agentMessage",
            id: "msg_1",
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.itemId, "msg_1");
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.itemType, "assistant_message");
    }),
  );

  it.effect("preserves async questions without emitting a blocking request", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-msg-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("msg_1"),
        payload: {
          item: {
            type: "agentMessage",
            id: "msg_1",
            delivery: "async",
            questions: [
              { title: "Which action?", options: ["Click", "Scroll"] },
              { title: "Anything else?", options: null },
            ],
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.itemId, "msg_1");
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.itemType, "assistant_message");
      assert.deepStrictEqual(firstEvent.value.payload.asyncQuestions, [
        { title: "Which action?", options: ["Click", "Scroll"] },
        { title: "Anything else?" },
      ]);
    }),
  );

  it.effect("falls back to assistant text for malformed async questions", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-msg-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("msg_1"),
        payload: {
          item: {
            type: "agentMessage",
            id: "msg_1",
            delivery: "async",
            text: "Which action?",
            questions: [{ title: "", options: ["Click"] }],
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.itemId, "msg_1");
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.itemType, "assistant_message");
      assert.equal(firstEvent.value.payload.asyncQuestions, undefined);
      assert.equal(firstEvent.value.payload.detail, "Which action?");
    }),
  );

  it.effect("keeps inspected images out of generated output artifacts", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      const payload = {
        item: {
          type: "imageView",
          id: "view_1",
          path: "/attachments/objects/upload.png",
        },
      };
      lifecycleManager.emit("event", {
        id: asEventId("evt-image-view"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("view_1"),
        payload,
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") return;
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") return;
      assert.equal(firstEvent.value.payload.itemType, "image_view");
      assert.equal(firstEvent.value.payload.title, "Image view");
      assert.deepStrictEqual(firstEvent.value.payload.data, payload);
    }),
  );

  it.effect("maps completed generated-image items to structured image artifacts", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-image-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        providerThreadId: "provider-thread-1",
        turnId: asTurnId("turn-1"),
        itemId: asItemId("img_call_1"),
        payload: {
          item: {
            type: "image_generation_call",
            id: "img_call_1",
            saved_path: "/tmp/provider-thread-1/img_call_1.png",
            result: "large-inline-base64",
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.payload.itemType, "image_generation");
      assert.equal(firstEvent.value.payload.title, "Generated image");
      assert.deepStrictEqual(firstEvent.value.payload.data, {
        kind: "codex.generated_image",
        path: "/tmp/provider-thread-1/img_call_1.png",
        callId: "img_call_1",
      });
      const rawPayload = firstEvent.value.raw?.payload as {
        item?: { result?: string; result_elided_for_relay?: boolean };
      };
      assert.equal(rawPayload.item?.result, undefined);
      assert.equal(rawPayload.item?.result_elided_for_relay, true);
    }),
  );

  it.effect("keeps the predicted file off a generated image that has only started", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      // The owner's 2026-11-17 chat: an unfinished image carried its predicted
      // path as a full artifact, and the transcript drew an empty box for it.
      lifecycleManager.emit("event", {
        id: asEventId("evt-image-started"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/started",
        threadId: asThreadId("thread-1"),
        providerThreadId: "provider-thread-1",
        turnId: asTurnId("turn-1"),
        itemId: asItemId("exec-image-1"),
        payload: {
          threadId: "provider-thread-1",
          turnId: "turn-1",
          item: {
            type: "imageGeneration",
            id: "exec-image-1",
            status: "inProgress",
            result: "partial-inline-base64",
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") return;
      assert.equal(firstEvent.value.type, "item.started");
      if (firstEvent.value.type !== "item.started") return;
      assert.equal(firstEvent.value.payload.itemType, "image_generation");
      assert.equal(firstEvent.value.payload.status, "inProgress");
      assert.equal(firstEvent.value.payload.detail, undefined);
      assert.deepStrictEqual(firstEvent.value.payload.data, { callId: "exec-image-1" });
      const rawPayload = firstEvent.value.raw?.payload as { item?: { result?: string } };
      assert.equal(rawPayload.item?.result, undefined);
    }),
  );

  it.effect("maps legacy image_generation_end notifications", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-image-end"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "codex/event/image_generation_end",
        threadId: asThreadId("thread-1"),
        payload: {
          msg: {
            type: "image_generation_end",
            threadId: "provider-thread-1",
            turn_id: "turn-1",
            call_id: "img_call_2",
            saved_path: "/tmp/provider-thread-1/img_call_2.png",
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.itemId, "img_call_2");
      assert.equal(firstEvent.value.payload.itemType, "image_generation");
      assert.deepStrictEqual(firstEvent.value.payload.data, {
        kind: "codex.generated_image",
        path: "/tmp/provider-thread-1/img_call_2.png",
        callId: "img_call_2",
      });
    }),
  );

  it.effect("maps exited review items to assistant completion events with review text", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-review-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-review"),
        payload: {
          item: {
            type: "exitedReviewMode",
            id: "review_1",
            review: "Working tree is clean.",
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.completed");
      if (firstEvent.value.type !== "item.completed") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-review");
      assert.equal(firstEvent.value.payload.itemType, "assistant_message");
      assert.equal(firstEvent.value.payload.detail, "Working tree is clean.");
    }),
  );

  it.effect("maps completed plan items to canonical proposed-plan completion events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-plan-complete"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/completed",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("plan_1"),
        payload: {
          item: {
            type: "Plan",
            id: "plan_1",
            text: "## Final plan\n\n- one\n- two",
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "turn.proposed.completed");
      if (firstEvent.value.type !== "turn.proposed.completed") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.planMarkdown, "## Final plan\n\n- one\n- two");
    }),
  );

  it.effect("maps plan deltas to canonical proposed-plan delta events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-plan-delta"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "item/plan/delta",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        itemId: asItemId("plan_1"),
        payload: {
          delta: "## Final plan",
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "turn.proposed.delta");
      if (firstEvent.value.type !== "turn.proposed.delta") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.delta, "## Final plan");
    }),
  );

  it.effect("keeps the turn diff out of raw for turn/diff/updated", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      const unifiedDiff = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n";

      lifecycleManager.emit("event", {
        id: asEventId("evt-turn-diff"),
        kind: "notification",
        provider: "codex",
        createdAt: new Date().toISOString(),
        method: "turn/diff/updated",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        payload: { threadId: "thread-1", turnId: "turn-1", diff: unifiedDiff },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "turn.diff.updated") {
        assert.fail("expected turn.diff.updated");
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.unifiedDiff, unifiedDiff);
      assert.deepEqual(firstEvent.value.raw?.payload, {
        unifiedDiffBytes: Buffer.byteLength(unifiedDiff, "utf8"),
      });
      assert.equal(firstEvent.value.raw?.method, "turn/diff/updated");
    }),
  );

  it.effect("maps proven Moss session-stop abortion without claiming a native wire event", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      lifecycleManager.emit("event", {
        id: asEventId("evt-moss-session-aborted"),
        kind: "session",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-stopped"),
        lifecycleGeneration: "stopped-generation",
        createdAt: new Date().toISOString(),
        method: "session/turn-aborted",
        message: "Codex runtime stopped before this turn reported its final status.",
        payload: { authoredBy: "moss", processExitConfirmed: true },
      } satisfies ProviderEvent);
      const firstEvent = Option.getOrThrow(yield* Fiber.join(firstEventFiber));
      assert.equal(firstEvent.type, "turn.aborted");
      assert.equal(firstEvent.turnId, "turn-stopped");
      assert.equal(firstEvent.lifecycleGeneration, "stopped-generation");
      assert.equal(firstEvent.raw, undefined);
    }),
  );

  it.effect("maps session/closed lifecycle events to canonical session.exited runtime events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-session-closed"),
        kind: "session",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "session/closed",
        message: "Session stopped",
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "session.exited");
      if (firstEvent.value.type !== "session.exited") {
        return;
      }
      assert.equal(firstEvent.value.threadId, "thread-1");
      assert.equal(firstEvent.value.payload.reason, "Session stopped");
    }),
  );

  it.effect("stamps untagged Codex events without synchronous session filesystem reads", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      lifecycleManager.sessionSnapshots = [
        {
          provider: "codex",
          providerInstanceId: "codex_work",
          status: "ready",
          runtimeMode: "full-access",
          threadId: asThreadId("thread-1"),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      const blockingRead = () => {
        throw new Error("Synchronous session read on the stdout callback");
      };
      const listSpy = vi.spyOn(lifecycleManager, "listSessions").mockImplementation(blockingRead);
      const optionsSpy = vi
        .spyOn(lifecycleManager, "getSessionCodexOptions")
        .mockImplementation(blockingRead);
      try {
        lifecycleManager.emit("event", {
          id: asEventId("evt-session-closed-work"),
          kind: "session",
          provider: "codex",
          threadId: asThreadId("thread-1"),
          createdAt: new Date().toISOString(),
          method: "session/closed",
          message: "Work session stopped",
        } satisfies ProviderEvent);
      } finally {
        listSpy.mockRestore();
        optionsSpy.mockRestore();
      }
      const firstEvent = yield* Fiber.join(firstEventFiber);
      lifecycleManager.sessionSnapshots = [];

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "session.exited");
      assert.equal(firstEvent.value.providerInstanceId, "codex_work");
    }),
  );

  it.effect("fences unexpected inspection failures but preserves trusted manager closure", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const threadId = asThreadId("thread-inspection-error");
      lifecycleManager.sessionSnapshots = [
        {
          provider: "codex",
          providerInstanceId: "codex_work",
          threadId,
          status: "ready",
          runtimeMode: "full-access",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ];
      const inspection = vi
        .spyOn(lifecycleManager, "inspectSessionAsync")
        .mockRejectedValue(new Error("fixture unexpected error"));
      const collected = yield* Stream.runHead(
        adapter.streamEvents.pipe(Stream.filter((event) => event.threadId === threadId)),
      ).pipe(Effect.forkChild);
      try {
        for (const index of [0, 1])
          lifecycleManager.emit("event", {
            id: asEventId(`inspection-error-${index}`),
            provider: "codex",
            kind: "notification",
            threadId,
            method: "item/agentMessage/delta",
            createdAt: new Date().toISOString(),
            payload: { itemId: "inspection-error-assistant", delta: "rejected" },
          } satisfies ProviderEvent);
        lifecycleManager.emit("event", {
          id: asEventId("inspection-error-closed"),
          provider: "codex",
          kind: "session",
          threadId,
          method: "session/closed",
          createdAt: new Date().toISOString(),
          message: "Session stopped",
        } satisfies ProviderEvent);
        const result = yield* Fiber.join(collected);
        assert.equal(result._tag, "Some");
        if (result._tag === "Some") assert.equal(result.value.type, "session.exited");
        assert.equal(lifecycleManager.getSessionEventOrigin(threadId).isAuthRejected(), true);
      } finally {
        inspection.mockRestore();
        lifecycleManager.sessionSnapshots = [];
      }
    }),
  );

  it.effect(
    "publishes 3000 ordered deltas with slow coalesced auth checks without delta loss",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const threadId = asThreadId("thread-throughput");
        lifecycleManager.sessionSnapshots = [
          {
            provider: "codex",
            providerInstanceId: "codex_work",
            threadId,
            status: "ready",
            runtimeMode: "full-access",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
        const original = lifecycleManager.inspectSessionAsync.bind(lifecycleManager);
        const releases: Array<() => void> = [];
        let active = 0;
        let maxActive = 0;
        const inspection = vi
          .spyOn(lifecycleManager, "inspectSessionAsync")
          .mockImplementation(async (id) => {
            if (id !== threadId) return original(id);
            active++;
            maxActive = Math.max(maxActive, active);
            await new Promise<void>((resolve) => releases.push(resolve));
            active--;
            return original(id);
          });
        const firstBatch = yield* Deferred.make<void>();
        const secondBatch = yield* Deferred.make<void>();
        const deltas: string[] = [];
        const collected = yield* Stream.runDrain(
          adapter.streamEvents.pipe(
            Stream.filter((event) => event.threadId === threadId && event.type === "content.delta"),
            Stream.take(3000),
            Stream.tap((event) =>
              Effect.gen(function* () {
                if (event.type === "content.delta") deltas.push(event.payload.delta);
                if (deltas.length === 500) yield* Deferred.succeed(firstBatch, undefined);
                if (deltas.length === 1900) yield* Deferred.succeed(secondBatch, undefined);
              }),
            ),
          ),
        ).pipe(Effect.forkChild);
        const emit = (from: number, count: number) => {
          for (let index = from; index < from + count; index++)
            lifecycleManager.emit("event", {
              id: asEventId(`throughput-${index}`),
              provider: "codex",
              kind: "notification",
              threadId,
              method: "item/agentMessage/delta",
              createdAt: new Date().toISOString(),
              payload: { itemId: "throughput-assistant", delta: `${index},` },
            } satisfies ProviderEvent);
        };
        try {
          emit(0, 500);
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          assert.equal(releases.length, 1);
          emit(500, 1400);
          assert.equal(releases.length, 1);
          releases[0]!();
          yield* Deferred.await(firstBatch);
          assert.equal(releases.length, 2);
          releases[1]!();
          yield* Deferred.await(secondBatch);
          emit(1900, 1100);
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          assert.equal(releases.length, 3);
          releases[2]!();
          yield* Fiber.join(collected);
          assert.deepEqual(
            deltas,
            Array.from({ length: 3000 }, (_, index) => `${index},`),
          );
          assert.equal(maxActive, 1);
        } finally {
          for (const release of releases) release();
          inspection.mockRestore();
          lifecycleManager.sessionSnapshots = [];
        }
      }),
  );

  it.effect(
    "retains origin identity and compact terminal events while auth inspection is pending",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        lifecycleManager.sessionSnapshots = [
          {
            provider: "codex",
            providerInstanceId: "codex_work",
            status: "ready",
            runtimeMode: "full-access",
            threadId: asThreadId("thread-1"),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ];
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const inspection = vi
          .spyOn(lifecycleManager, "inspectSessionAsync")
          .mockImplementation(async () => {
            await gate;
            return undefined;
          });
        const collected = yield* Stream.runCollect(adapter.streamEvents.pipe(Stream.take(3))).pipe(
          Effect.forkChild,
        );
        try {
          for (let i = 0; i < 3; i++)
            lifecycleManager.emit("event", {
              id: asEventId(`terminal-${i}`),
              kind: "notification",
              provider: "codex",
              threadId: asThreadId("thread-1"),
              lifecycleGeneration: "original-generation",
              createdAt: new Date().toISOString(),
              method: "turn/completed",
              turnId: asTurnId(`turn-${i}`),
              payload: {
                turn: { id: `turn-${i}`, status: "completed" },
                diagnostic: "x".repeat(12 * 1024 * 1024),
              },
            } satisfies ProviderEvent);
          lifecycleManager.sessionSnapshots = [];
          release();
          const events = yield* Fiber.join(collected);
          assert.equal(events.length, 3);
          for (const event of events) {
            assert.equal(event.type, "turn.completed");
            assert.equal(event.providerInstanceId, "codex_work");
            assert.equal(event.lifecycleGeneration, "original-generation");
            assert.ok(JSON.stringify(event).length < 512 * 1024);
          }
        } finally {
          release();
          inspection.mockRestore();
          lifecycleManager.sessionSnapshots = [];
        }
      }),
  );

  it.effect("maps retryable Codex error notifications to runtime.warning", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-retryable-error"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "error",
        turnId: asTurnId("turn-1"),
        payload: {
          error: {
            message: "Reconnecting... 2/5",
          },
          willRetry: true,
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "runtime.warning");
      if (firstEvent.value.type !== "runtime.warning") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(firstEvent.value.payload.message, "Reconnecting... 2/5");
      assert.equal(firstEvent.value.payload.willRetry, true);
    }),
  );

  it.effect("preserves overload identity on definitive Codex errors and failed completions", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      for (const method of ["error", "turn/completed"]) {
        const eventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
        const error = { message: "Temporarily unavailable", codexErrorInfo: "serverOverloaded" };
        lifecycleManager.emit("event", {
          id: asEventId(`evt-overloaded-${method}`),
          kind: "notification",
          provider: "codex",
          threadId: asThreadId("thread-1"),
          turnId: asTurnId("turn-1"),
          createdAt: new Date().toISOString(),
          method,
          payload:
            method === "error"
              ? { error, willRetry: false }
              : { turn: { id: "turn-1", status: "failed", error } },
        } satisfies ProviderEvent);
        const event = yield* Fiber.join(eventFiber);
        assert.equal(event._tag, "Some");
        if (event._tag !== "Some") continue;
        assert.equal(event.value.type, method === "error" ? "runtime.error" : "turn.completed");
        if (event.value.type === "runtime.error" || event.value.type === "turn.completed") {
          assert.equal(event.value.payload.errorCode, "server_overloaded");
        }
      }

      const taggedFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      lifecycleManager.emit("event", {
        id: asEventId("evt-tagged-overload"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        createdAt: new Date().toISOString(),
        method: "error",
        payload: {
          error: {
            codexErrorInfo: { httpConnectionFailed: { url: "https://example.invalid" } },
          },
          willRetry: false,
        },
      } satisfies ProviderEvent);
      const tagged = yield* Fiber.join(taggedFiber);
      assert.equal(tagged._tag, "Some");
      if (tagged._tag === "Some" && tagged.value.type === "runtime.error") {
        assert.equal(tagged.value.payload.errorCode, "httpConnectionFailed");
        assert.equal(tagged.value.payload.message, "Codex error: httpConnectionFailed");
      }

      const paidPlanFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
      lifecycleManager.emit("event", {
        id: asEventId("evt-flagship-paid-plan"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        createdAt: new Date().toISOString(),
        method: "turn/completed",
        payload: {
          turn: {
            id: "turn-1",
            status: "failed",
            error: {
              message:
                'HTTP 403: {"error":{"code":"flagship_model_requires_paid_plan","message":"Upgrade to use flagship models."}}',
            },
          },
        },
      } satisfies ProviderEvent);
      const paidPlan = yield* Fiber.join(paidPlanFiber);
      assert.equal(paidPlan._tag, "Some");
      if (paidPlan._tag === "Some" && paidPlan.value.type === "turn.completed") {
        assert.equal(paidPlan.value.payload.errorCode, "flagship_model_requires_paid_plan");
        assert.ok(
          (paidPlan.value.payload.errorMessage ?? "").includes("flagship_model_requires_paid_plan"),
        );
      }
    }),
  );

  it.effect("maps non-fatal Codex error notifications to runtime.warning", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-non-fatal-error"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "error",
        turnId: asTurnId("turn-1"),
        payload: {
          error: {
            message:
              "write_stdin failed: stdin is closed for this session; rerun exec_command with tty=true to keep stdin open",
          },
          willRetry: false,
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "runtime.warning");
      if (firstEvent.value.type !== "runtime.warning") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(
        firstEvent.value.payload.message,
        "write_stdin failed: stdin is closed for this session; rerun exec_command with tty=true to keep stdin open",
      );
    }),
  );

  it.effect("maps process stderr provider errors to runtime.warning", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-process-stderr"),
        kind: "error",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "process/stderr",
        turnId: asTurnId("turn-1"),
        message: "write_stdin failed: stdin is closed for this session",
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "runtime.warning");
      if (firstEvent.value.type !== "runtime.warning") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-1");
      assert.equal(
        firstEvent.value.payload.message,
        "write_stdin failed: stdin is closed for this session",
      );
    }),
  );

  it.effect("preserves request type when mapping serverRequest/resolved", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-request-resolved"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "serverRequest/resolved",
        requestId: ApprovalRequestId.makeUnsafe("req-1"),
        payload: {
          request: {
            method: "item/commandExecution/requestApproval",
          },
          decision: "accept",
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "request.resolved");
      if (firstEvent.value.type !== "request.resolved") {
        return;
      }
      assert.equal(firstEvent.value.payload.requestType, "command_execution_approval");
    }),
  );

  it.effect(
    "WALK-13 N13-2, L-022: a Windows command approval shows the command PowerShell runs",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);
        // The walker's Codex 0.166 request on Windows: `command` is one line, the program and
        // its arguments joined with POSIX quoting, so every backslash of the path is doubled.
        const powershell = [
          "C:",
          "Windows",
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ].join("\\");
        const codexLine = `"${powershell.replaceAll("\\", "\\\\")}" -Command 'Get-ChildItem -Name'`;

        lifecycleManager.emit("event", {
          id: asEventId("evt-n13-2-command-approval"),
          kind: "request",
          provider: "codex",
          threadId: asThreadId("thread-1"),
          createdAt: new Date().toISOString(),
          method: "item/commandExecution/requestApproval",
          turnId: asTurnId("turn-1"),
          itemId: asItemId("call_4"),
          requestId: ApprovalRequestId.makeUnsafe("req-n13-2"),
          requestKind: "command",
          payload: {
            threadId: "provider-thread-1",
            turnId: "provider-turn-1",
            itemId: "call_4",
            reason: null,
            command: codexLine,
            cwd: ["C:", "Users", "person", "code"].join("\\"),
            commandActions: [{ type: "unknown", command: "Get-ChildItem -Name" }],
            proposedExecpolicyAmendment: ["Get-ChildItem", "-Name"],
          },
        } satisfies ProviderEvent);

        const firstEvent = yield* Fiber.join(firstEventFiber);
        assert.equal(firstEvent._tag, "Some");
        if (firstEvent._tag !== "Some" || firstEvent.value.type !== "request.opened") return;
        const [activity] = projectProviderRuntimeActivities(firstEvent.value);
        const shown = (activity?.payload as { detail?: unknown } | undefined)?.detail;
        // What the card shows (its body is this detail, verbatim): the command PowerShell runs.
        assert.equal(shown, "Get-ChildItem -Name");
        // The request itself is kept as Codex sent it.
        assert.equal((firstEvent.value.payload.args as { command?: unknown }).command, codexLine);
      }),
  );

  it.effect("maps permission-profile approval requests to the canonical permission kind", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-permissions-request"),
        kind: "request",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "item/permissions/requestApproval",
        requestId: ApprovalRequestId.makeUnsafe("req-permissions-1"),
        requestKind: "permissions",
        payload: {
          reason: "Needs network access",
          permissions: { network: { enabled: true } },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "request.opened") return;
      assert.equal(firstEvent.value.payload.requestType, "permissions_approval");
      assert.equal(firstEvent.value.payload.detail, "Needs network access");
      assert.deepEqual(firstEvent.value.payload.args, {
        reason: "Needs network access",
        permissions: { network: { enabled: true } },
      });
    }),
  );

  it.effect("maps MCP tool-call approval elicitations to tool approvals", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-mcp-tool-approval"),
        kind: "request",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "mcpServer/elicitation/request",
        requestId: ApprovalRequestId.makeUnsafe("req-mcp-tool-1"),
        requestKind: "tool",
        payload: {
          message: "Allow the tool call?",
          _meta: {
            tool_name: "computer_launch_app",
            tool_params_display: [{ name: "app", value: "kcalc" }],
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some" || firstEvent.value.type !== "request.opened") return;
      assert.equal(firstEvent.value.payload.requestType, "tool_approval");
      assert.equal(firstEvent.value.payload.detail, "Allow the tool call?");
      assert.deepEqual(firstEvent.value.payload.args, {
        message: "Allow the tool call?",
        _meta: {
          tool_name: "computer_launch_app",
          tool_params_display: [{ name: "app", value: "kcalc" }],
        },
      });
    }),
  );

  it.effect("maps unrenderable MCP elicitations to runtime warnings", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-mcp-elicitation-warning"),
        kind: "error",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "mcpServer/elicitation/request/unrenderable",
        message: "Moss declined an MCP elicitation it cannot render yet.",
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") return;
      assert.equal(firstEvent.value.type, "runtime.warning");
      if (firstEvent.value.type !== "runtime.warning") return;
      assert.equal(
        firstEvent.value.payload.message,
        "Moss declined an MCP elicitation it cannot render yet.",
      );
    }),
  );

  it.effect("preserves file-read request type when mapping serverRequest/resolved", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-file-read-request-resolved"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "serverRequest/resolved",
        requestId: ApprovalRequestId.makeUnsafe("req-file-read-1"),
        payload: {
          request: {
            method: "item/fileRead/requestApproval",
          },
          decision: "accept",
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "request.resolved");
      if (firstEvent.value.type !== "request.resolved") {
        return;
      }
      assert.equal(firstEvent.value.payload.requestType, "file_read_approval");
    }),
  );

  it.effect("preserves explicit empty multi-select user-input answers", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      const event: ProviderEvent = {
        id: asEventId("evt-user-input-empty"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "item/tool/requestUserInput/answered",
        payload: {
          answers: {
            scope: [],
          },
        },
      };

      lifecycleManager.emit("event", event);
      const firstEvent = yield* Fiber.join(firstEventFiber);

      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "user-input.resolved");
      if (firstEvent.value.type !== "user-input.resolved") {
        return;
      }
      assert.deepEqual(firstEvent.value.payload.answers, {
        scope: [],
      });
    }),
  );

  it.effect("maps windowsSandbox/setupCompleted to session state and warning on failure", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 2)).pipe(
        Effect.forkChild,
      );

      const event: ProviderEvent = {
        id: asEventId("evt-windows-sandbox-failed"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "windowsSandbox/setupCompleted",
        message: "Sandbox setup failed",
        payload: {
          success: false,
          detail: "unsupported environment",
        },
      };

      lifecycleManager.emit("event", event);
      const events = Array.from(yield* Fiber.join(eventsFiber));

      assert.equal(events.length, 2);

      const firstEvent = events[0];
      const secondEvent = events[1];

      assert.notEqual(firstEvent?.eventId, secondEvent?.eventId);
      assert.equal(firstEvent?.type, "session.state.changed");
      if (firstEvent?.type === "session.state.changed") {
        assert.equal(firstEvent.payload.state, "error");
        assert.equal(firstEvent.payload.reason, "Sandbox setup failed");
      }

      assert.equal(secondEvent?.type, "runtime.warning");
      if (secondEvent?.type === "runtime.warning") {
        assert.equal(secondEvent.payload.message, "Sandbox setup failed");
      }
    }),
  );

  it.effect(
    "maps requestUserInput requests and answered notifications to canonical user-input events",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 2)).pipe(
          Effect.forkChild,
        );

        lifecycleManager.emit("event", {
          id: asEventId("evt-user-input-requested"),
          kind: "request",
          provider: "codex",
          threadId: asThreadId("thread-1"),
          createdAt: new Date().toISOString(),
          lifecycleGeneration: "generation-request-a",
          method: "item/tool/requestUserInput",
          requestId: ApprovalRequestId.makeUnsafe("req-user-input-1"),
          payload: {
            questions: [
              {
                id: "sandbox_mode",
                header: "Sandbox",
                question: "Which mode should be used?",
                options: [
                  {
                    label: "workspace-write",
                    description: "Allow workspace writes only",
                  },
                ],
              },
            ],
          },
        } satisfies ProviderEvent);
        lifecycleManager.emit("event", {
          id: asEventId("evt-user-input-resolved"),
          kind: "notification",
          provider: "codex",
          threadId: asThreadId("thread-1"),
          createdAt: new Date().toISOString(),
          lifecycleGeneration: "generation-request-a",
          method: "item/tool/requestUserInput/answered",
          requestId: ApprovalRequestId.makeUnsafe("req-user-input-1"),
          payload: {
            answers: {
              sandbox_mode: {
                answers: ["workspace-write"],
              },
            },
          },
        } satisfies ProviderEvent);

        const events = Array.from(yield* Fiber.join(eventsFiber));
        assert.equal(events[0]?.type, "user-input.requested");
        if (events[0]?.type === "user-input.requested") {
          assert.equal(events[0].requestId, "req-user-input-1");
          assert.equal(events[0].lifecycleGeneration, "generation-request-a");
          assert.equal(events[0].payload.questions[0]?.id, "sandbox_mode");
        }

        assert.equal(events[1]?.type, "user-input.resolved");
        if (events[1]?.type === "user-input.resolved") {
          assert.equal(events[1].requestId, "req-user-input-1");
          assert.equal(events[1].lifecycleGeneration, "generation-request-a");
          assert.deepEqual(events[1].payload.answers, {
            sandbox_mode: "workspace-write",
          });
        }
      }),
  );

  it.effect("maps Codex task and reasoning event chunks into canonical runtime events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.runCollect(Stream.take(adapter.streamEvents, 5)).pipe(
        Effect.forkChild,
      );

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-task-started"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "codex/event/task_started",
        payload: {
          id: "turn-structured-1",
          msg: {
            type: "task_started",
            turn_id: "turn-structured-1",
            collaboration_mode_kind: "plan",
          },
        },
      } satisfies ProviderEvent);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-agent-reasoning"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "codex/event/agent_reasoning",
        payload: {
          id: "turn-structured-1",
          msg: {
            type: "agent_reasoning",
            text: "Need to compare both transport layers before finalizing the plan.",
          },
        },
      } satisfies ProviderEvent);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-reasoning-delta"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "codex/event/reasoning_content_delta",
        payload: {
          id: "turn-structured-1",
          msg: {
            type: "reasoning_content_delta",
            turn_id: "turn-structured-1",
            item_id: "rs_reasoning_1",
            delta: "**Compare** transport boundaries",
            summary_index: 0,
          },
        },
      } satisfies ProviderEvent);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-task-complete"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "codex/event/task_complete",
        payload: {
          id: "turn-structured-1",
          msg: {
            type: "task_complete",
            turn_id: "turn-structured-1",
            last_agent_message: "<proposed_plan>\n# Ship it\n</proposed_plan>",
          },
        },
      } satisfies ProviderEvent);

      const events = Array.from(yield* Fiber.join(eventsFiber));

      assert.equal(events[0]?.type, "task.started");
      if (events[0]?.type === "task.started") {
        assert.equal(events[0].turnId, "turn-structured-1");
        assert.equal(events[0].payload.taskId, "turn-structured-1");
        assert.equal(events[0].payload.taskType, "plan");
      }

      assert.equal(events[1]?.type, "task.progress");
      if (events[1]?.type === "task.progress") {
        assert.equal(events[1].payload.taskId, "turn-structured-1");
        assert.equal(
          events[1].payload.description,
          "Need to compare both transport layers before finalizing the plan.",
        );
      }

      assert.equal(events[2]?.type, "content.delta");
      if (events[2]?.type === "content.delta") {
        assert.equal(events[2].turnId, "turn-structured-1");
        assert.equal(events[2].itemId, "rs_reasoning_1");
        assert.equal(events[2].payload.streamKind, "reasoning_summary_text");
        assert.equal(events[2].payload.summaryIndex, 0);
        assert.deepEqual(events[2].raw?.payload, {});
      }

      assert.equal(events[3]?.type, "task.completed");
      if (events[3]?.type === "task.completed") {
        assert.equal(events[3].turnId, "turn-structured-1");
        assert.equal(events[3].payload.taskId, "turn-structured-1");
        assert.equal(events[3].payload.summary, "<proposed_plan>\n# Ship it\n</proposed_plan>");
      }

      assert.equal(events[4]?.type, "turn.proposed.completed");
      if (events[4]?.type === "turn.proposed.completed") {
        assert.equal(events[4].turnId, "turn-structured-1");
        assert.equal(events[4].payload.planMarkdown, "# Ship it");
      }
      assert.notEqual(events[3]?.eventId, events[4]?.eventId);
    }),
  );

  it.effect("prefers manager-assigned turn ids for Codex task events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-task-started-parent-turn"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-parent"),
        createdAt: new Date().toISOString(),
        method: "codex/event/task_started",
        payload: {
          id: "turn-child",
          msg: {
            type: "task_started",
            turn_id: "turn-child",
            collaboration_mode_kind: "default",
          },
          conversationId: "child-provider-thread",
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "task.started");
      if (firstEvent.value.type !== "task.started") {
        return;
      }
      assert.equal(firstEvent.value.turnId, "turn-parent");
      assert.equal(firstEvent.value.providerRefs?.providerTurnId, "turn-parent");
      assert.equal(firstEvent.value.payload.taskId, "turn-child");
    }),
  );

  it.effect("unwraps Codex token usage payloads for context window events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-thread-token-usage-updated"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        createdAt: new Date().toISOString(),
        method: "thread/tokenUsage/updated",
        payload: {
          threadId: "thread-1",
          turnId: "turn-1",
          tokenUsage: {
            total: {
              inputTokens: 11_833,
              cachedInputTokens: 3456,
              cacheWriteInputTokens: 500,
              outputTokens: 6,
              reasoningOutputTokens: 0,
              totalTokens: 11_839,
            },
            last: {
              inputTokens: 120,
              cachedInputTokens: 0,
              outputTokens: 6,
              reasoningOutputTokens: 0,
              totalTokens: 126,
            },
            modelContextWindow: 258_400,
          },
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "thread.token-usage.updated");
      if (firstEvent.value.type !== "thread.token-usage.updated") {
        return;
      }

      assert.deepEqual(firstEvent.value.payload.usage, {
        usedTokens: 126,
        cumulativeUsage: {
          inputTokens: 11_833,
          outputTokens: 6,
          cachedInputTokens: 3456,
          cacheCreationInputTokens: 500,
        },
        totalProcessedTokens: 11_839,
        maxTokens: 258_400,
        inputTokens: 120,
        cachedInputTokens: 0,
        outputTokens: 6,
        reasoningOutputTokens: 0,
        lastUsedTokens: 126,
        lastInputTokens: 120,
        lastCachedInputTokens: 0,
        lastOutputTokens: 6,
        lastReasoningOutputTokens: 0,
        compactsAutomatically: true,
      });
    }),
  );

  it.effect("maps thread/compacting notifications to context compaction progress events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-thread-compacting"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        createdAt: new Date().toISOString(),
        method: "thread/compacting",
        message: "Compacting context",
        payload: {
          threadId: "thread-1",
          state: "compacting",
        },
      } satisfies ProviderEvent);

      const firstEvent = yield* Fiber.join(firstEventFiber);
      assert.equal(firstEvent._tag, "Some");
      if (firstEvent._tag !== "Some") {
        return;
      }
      assert.equal(firstEvent.value.type, "item.updated");
      if (firstEvent.value.type !== "item.updated") {
        return;
      }
      assert.equal(firstEvent.value.payload.itemType, "context_compaction");
      assert.equal(firstEvent.value.payload.detail, "Compacting context");
      assert.equal(firstEvent.value.payload.status, "inProgress");
    }),
  );

  it.effect("maps Codex hook notifications to bounded canonical lifecycle events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.take(adapter.streamEvents, 2).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      const commonRun = {
        id: "hook-run-1",
        eventName: "preToolUse",
        executionMode: "sync",
        handlerType: "command",
        scope: "turn",
        source: "user",
        sourcePath: "/Users/example/.codex/hooks.json",
        displayOrder: 0,
        startedAt: 100,
      };

      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-hook-started"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        createdAt: new Date().toISOString(),
        method: "hook/started",
        payload: {
          threadId: "thread-1",
          turnId: "turn-1",
          run: {
            ...commonRun,
            status: "running",
            statusMessage: null,
            completedAt: null,
            durationMs: null,
            entries: [],
          },
        },
      } satisfies ProviderEvent);
      lifecycleManager.emit("event", {
        id: asEventId("evt-codex-hook-completed"),
        kind: "notification",
        provider: "codex",
        threadId: asThreadId("thread-1"),
        turnId: asTurnId("turn-1"),
        createdAt: new Date().toISOString(),
        method: "hook/completed",
        payload: {
          threadId: "thread-1",
          turnId: "turn-1",
          run: {
            ...commonRun,
            status: "blocked",
            statusMessage: "api_key=private-hook-secret blocked this action",
            completedAt: 112,
            durationMs: 12,
            entries: [{ kind: "error", text: "Authorization: Bearer private-hook-token" }],
          },
        },
      } satisfies ProviderEvent);

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.equal(events.length, 2);
      const [started, completed] = events;
      assert.equal(started?.type, "hook.started");
      if (started?.type !== "hook.started") return;
      assert.deepEqual(started.payload, {
        hookId: "hook-run-1",
        hookName: "/Users/example/.codex/hooks.json",
        hookEvent: "preToolUse",
        data: {
          ...commonRun,
          status: "running",
          statusMessage: null,
          completedAt: null,
          durationMs: null,
          entries: [],
        },
      });
      assert.deepEqual(started.raw?.payload, { mossSanitized: true });

      assert.equal(completed?.type, "hook.completed");
      if (completed?.type !== "hook.completed") return;
      assert.equal(completed.payload.outcome, "cancelled");
      assert.equal(completed.payload.status, "blocked");
      assert.equal(completed.payload.durationMs, 12);
      const serialized = JSON.stringify(completed);
      assert.equal(serialized.includes("private-hook-secret"), false);
      assert.equal(serialized.includes("private-hook-token"), false);
      assert.equal(serialized.includes("[REDACTED]"), true);
      assert.deepEqual(completed.raw?.payload, { mossSanitized: true });
    }),
  );

  it.effect(
    "surfaces previously-unmapped native events with bounded redacted diagnostics instead of raw payloads",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const firstEventFiber = yield* Stream.runHead(adapter.streamEvents).pipe(Effect.forkChild);

        // `item/agentMessage/completed` has no explicit mapping (only the
        // `item/agentMessage/delta` stream does); before the passthrough
        // fallback this event produced no runtime event at all.
        lifecycleManager.emit("event", {
          id: asEventId("evt-unmapped-agent-message-completed"),
          kind: "notification",
          provider: "codex",
          createdAt: new Date().toISOString(),
          method: "item/agentMessage/completed",
          threadId: asThreadId("thread-1"),
          turnId: asTurnId("turn-1"),
          itemId: asItemId("agent_message_9"),
          payload: {
            apiKey: "must-not-reach-the-runtime-journal",
            note: "Authorization: Bearer private-token",
            msg: {
              type: "item/agentMessage/completed",
              item_id: "agent_message_9",
              summary: "Finished the refactor",
            },
            output: "x".repeat(64_000),
          },
        } satisfies ProviderEvent);

        const firstEvent = yield* Fiber.join(firstEventFiber);
        assert.equal(firstEvent._tag, "Some");
        if (firstEvent._tag !== "Some") {
          return;
        }
        assert.equal(firstEvent.value.type, "event.unmapped");
        if (firstEvent.value.type !== "event.unmapped") {
          return;
        }
        // Raw native type/label is carried as the title source.
        assert.equal(firstEvent.value.payload.nativeType, "item/agentMessage/completed");
        assert.equal(firstEvent.value.payload.detail, "Finished the refactor");
        const serialized = JSON.stringify(firstEvent.value);
        assert.equal(serialized.includes("must-not-reach-the-runtime-journal"), false);
        assert.equal(serialized.includes("private-token"), false);
        assert.ok(serialized.length < 17_000);
        assert.deepEqual(firstEvent.value.raw?.payload, {
          mossSanitized: true,
        });
        // Provider refs still resolved from the raw event.
        assert.equal(firstEvent.value.itemId, "agent_message_9");
        assert.equal(firstEvent.value.providerRefs?.providerItemId, "agent_message_9");
      }),
  );

  it.effect("keeps routine Codex notifications out of the activity stream", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.take(adapter.streamEvents, 4).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      const emit = (method: string, kind: ProviderEvent["kind"] = "notification") =>
        lifecycleManager.emit("event", {
          id: asEventId(`startup-${method}-${kind}`),
          kind,
          provider: "codex",
          createdAt: new Date().toISOString(),
          method,
          threadId: asThreadId("startup-thread"),
          ...(kind === "error" ? { message: "Failed to open thread" } : {}),
          payload: { status: "disabled" },
        } satisfies ProviderEvent);

      emit("remoteControl/status/changed");
      emit("skills/changed");
      emit("session/threadOpenRequested", "session");
      emit("turn/moderationMetadata");
      emit("turn/moderationMetadata");
      emit("thread/readState/changed");
      // Real errors and useful unknown events must survive the filter.
      emit("session/threadOpenRequested", "error");
      emit("turn/moderationMetadata", "error");
      emit("item/future/completed");
      emit("session/started", "session");

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.deepEqual(
        events.map((event) => event.type),
        ["runtime.error", "runtime.error", "event.unmapped", "session.started"],
      );
      assert.equal(
        events[2]?.type === "event.unmapped" ? events[2].payload.nativeType : undefined,
        "item/future/completed",
      );
    }),
  );

  it.effect("coalesces repeated unmapped burst events", () =>
    Effect.gen(function* () {
      const adapter = yield* CodexAdapter;
      const eventsFiber = yield* Stream.take(adapter.streamEvents, 2).pipe(
        Stream.runCollect,
        Effect.forkChild,
      );
      const emit = (id: string, method: string) =>
        lifecycleManager.emit("event", {
          id: asEventId(id),
          kind: "notification",
          provider: "codex",
          createdAt: new Date().toISOString(),
          method,
          threadId: asThreadId("thread-unmapped-burst"),
          turnId: asTurnId("turn-unmapped-burst"),
          payload: { summary: method },
        } satisfies ProviderEvent);

      emit("evt-unmapped-delta-1", "item/future/outputDelta");
      emit("evt-unmapped-delta-2", "item/future/outputDelta");
      emit("evt-unmapped-completed", "item/future/completed");

      const events = Array.from(yield* Fiber.join(eventsFiber));
      assert.deepEqual(
        events.map((event) =>
          event.type === "event.unmapped" ? event.payload.nativeType : event.type,
        ),
        ["item/future/outputDelta", "item/future/completed"],
      );
    }),
  );

  it.effect(
    "surfaces an incomplete Codex turn/completed status as failed instead of completed",
    () =>
      Effect.gen(function* () {
        const adapter = yield* CodexAdapter;
        const eventsFiber = yield* Stream.take(adapter.streamEvents, 1).pipe(
          Stream.runCollect,
          Effect.forkChild,
        );

        lifecycleManager.emit("event", {
          id: asEventId("evt-turn-incomplete"),
          kind: "notification",
          provider: "codex",
          createdAt: new Date().toISOString(),
          method: "turn/completed",
          threadId: asThreadId("thread-turn-incomplete"),
          turnId: asTurnId("turn-incomplete"),
          payload: {
            turn: {
              id: "turn-incomplete",
              status: "incomplete",
            },
          },
        } satisfies ProviderEvent);

        const [event] = Array.from(yield* Fiber.join(eventsFiber));
        assert.equal(event?.type, "turn.completed");
        if (event?.type === "turn.completed") {
          assert.equal(event.payload.state, "failed");
          assert.equal(
            event.payload.errorMessage,
            "The model reached the maximum output length before completing the turn.",
          );
        }
      }),
  );
});

afterAll(() => {
  if (lifecycleManager.stopAllImpl.mock.calls.length === 0) {
    lifecycleManager.stopAll();
  }
  assert.ok(lifecycleManager.stopAllImpl.mock.calls.length >= 1);
});
