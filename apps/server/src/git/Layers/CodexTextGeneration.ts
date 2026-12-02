// FILE: CodexTextGeneration.ts
// Purpose: Runs schema-constrained Codex CLI text generation against account-owned auth.
// Layer: Git and orchestration text-generation service.

import { resolveCodexNativeLaunch } from "@moss/shared/codexNativeLaunch";
import {
  Cause,
  Deferred,
  Clock,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Ref,
  Schema,
  Scope,
  ServiceMap,
  Stream,
} from "effect";
import { ChildProcessSpawner } from "effect/unstable/process";

import {
  DEFAULT_GIT_TEXT_GENERATION_MODEL,
  DEFAULT_GIT_TEXT_GENERATION_REASONING_EFFORT,
} from "@moss/contracts";
import { sanitizeGeneratedThreadTitle } from "@moss/shared/chatThreads";
import { sanitizeBranchFragment, sanitizeFeatureBranchName } from "@moss/shared/git";
import { getModelSelectionStringOptionValue } from "@moss/shared/model";
import { resolveCodexExecutable } from "@moss/shared/codexExecutable";
import { ServerConfig } from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { readCodexCredentialFence } from "../../codexHomeIdentity.ts";
import {
  readManagedCodexHomeAuthority,
  requiresManagedCodexHomeAuthority,
} from "../../account/mossManagedHomeAuthority.ts";
import {
  agentProgramsForServer,
  agentProgramSourceHome,
  makeAgentProgramOwnership,
} from "../../provider/agentProgramOwnership.ts";

import {
  hydrateCodexProviderCredentialEnvironment,
  prepareCodexAuthTracking,
  type CodexPreparedAuthSource,
} from "../../codexProcessEnv.ts";
import { formatMissingCodexWorkingDirectoryError } from "../../codexWorkingDirectory.ts";
import { CodexProviderHttpError, requestCodexProviderJson } from "./codexTextGenerationHttp.ts";
import {
  makeEffectProcessCommand,
  spawnProviderProcess,
} from "../../platform/effectProcessRuntime.ts";
import {
  usesWindowsJobContainment,
  windowsJobLauncherSpawner,
  windowsJobLauncherStatus,
} from "../../platform/windowsKillOnCloseJob.ts";
import { compareCodexCliVersions, parseCodexCliVersion } from "../../provider/codexCliVersion.ts";
import { withoutProviderCredentialEnvironment } from "../../providerChildEnvironment.ts";
import { TextGenerationError } from "../Errors.ts";
import {
  CodexTextGeneration,
  type BranchNameGenerationInput,
  type BranchNameGenerationResult,
  type CommitMessageGenerationResult,
  type ComposerPredictionGenerationResult,
  type IsolatedTextGenerationSupport,
  type DiffSummaryGenerationResult,
  type PrContentGenerationResult,
  type ThreadTitleGenerationResult,
  type ThreadRecapGenerationResult,
  type TextGenerationOperation,
  type TextGenerationShape,
  TextGeneration,
} from "../Services/TextGeneration.ts";
import {
  buildBranchNamePrompt,
  buildAutomationIntentPrompt,
  buildAutomationCompletionEvaluationPrompt,
  buildCommitMessagePrompt,
  buildDiffSummaryPrompt,
  buildPrContentPrompt,
  buildThreadRecapPrompt,
  buildComposerPredictionPrompt,
  buildProjectDigestPrompt,
  buildThreadTitlePrompt,
  COMPOSER_PREDICTION_TIMEOUT_MS,
  sanitizeCommitSubject,
  sanitizeDiffSummary,
  sanitizeComposerPrediction,
  sanitizeThreadRecap,
  sanitizePrTitle,
  toJsonSchemaObject,
} from "../textGenerationShared.ts";
import {
  acquireSecureTempDirectory,
  acquireSecureTempFile,
  assertNoExternalCodexConfigLayers,
  buildCodexTextGenerationChildEnv,
  buildCodexTextGenerationCliConfigArgs,
  buildCodexTextGenerationConfig,
  buildCodexTextGenerationModelCatalog,
  buildCodexTextGenerationRuntimeConfig,
  CodexTextGenerationAuthError,
  type CodexTextGenerationConfig,
  CodexTextGenerationConfigError,
  prepareCodexTextGenerationAuthSnapshot,
  writePrivateFileString,
} from "./codexTextGenerationIsolation.ts";

const CODEX_VERSION_PROBE_TIMEOUT_MS = 5_000;
const CODEX_CHATGPT_REFRESH_WINDOW_MS = 300_000;
const CODEX_AUTH_EXPIRY_CLOCK_SAFETY_MS = 30_000;
const MINIMUM_CODEX_TEXT_GENERATION_CLI_VERSION = "0.105.0";

export type CodexTextGenerationTiming = {
  readonly requestTimeoutMs: number;
  readonly killGraceMs: number;
  readonly outputDrainMs: number;
  readonly finalOutputDrainMs: number;
};

const DEFAULT_CODEX_TEXT_GENERATION_TIMING: CodexTextGenerationTiming = {
  requestTimeoutMs: 180_000,
  killGraceMs: 1_500,
  outputDrainMs: 750,
  finalOutputDrainMs: 1_000,
};

export function minimumCodexAuthValidityMs(timing: CodexTextGenerationTiming): number {
  const boundedPostExitMs = timing.outputDrainMs + timing.killGraceMs + timing.finalOutputDrainMs;
  return (
    CODEX_VERSION_PROBE_TIMEOUT_MS +
    timing.requestTimeoutMs +
    boundedPostExitMs * 2 +
    CODEX_CHATGPT_REFRESH_WINDOW_MS +
    CODEX_AUTH_EXPIRY_CLOCK_SAFETY_MS
  );
}

class CodexTextGenerationTimingConfig extends ServiceMap.Service<
  CodexTextGenerationTimingConfig,
  CodexTextGenerationTiming
>()("moss/git/CodexTextGenerationTimingConfig") {}

/**
 * The refusal every caller already handles: Windows without a working job launcher, where
 * the CLI and what it starts could outlive the request and the backend.
 */
/** How a Codex text-generation run reached the model. */
export type CodexTextGenerationRunRoute = "direct" | "windows-job" | "process-group";

/** Filled in by a run as it learns its route, model and effort. */
interface CodexTextGenerationRun {
  route?: CodexTextGenerationRunRoute;
  model?: string;
  effort?: string;
}

/** Failures that mean the run ran out of time (CLI request, CLI version check, HTTP request). */
const CODEX_TEXT_GENERATION_TIMEOUT_DETAILS = new Set([
  "Codex CLI request timed out.",
  "Codex CLI version probe timed out.",
  "The model service timed out.",
]);

/**
 * One Info line per run that reached a route: `Codex text generation { operation, route,
 * model, effort, durationMs, outcome }`. Ids and codes only, never the prompt, the reply or
 * provider detail (a CLI error can echo either). A request refused before choosing a route
 * (Windows without a working job launcher, a missing working directory) ran nothing and
 * writes no line. A composer prediction also writes its own `Composer prediction` line per
 * request; that line counts requests, this one counts model runs (a request can make two, or
 * none on Codex's native fork).
 */
export function withCodexTextGenerationRunLog<A, R>(
  operation: TextGenerationOperation,
  run: CodexTextGenerationRun,
  effect: Effect.Effect<A, TextGenerationError, R>,
): Effect.Effect<A, TextGenerationError, R> {
  return Effect.gen(function* () {
    const startedAtMs = yield* Clock.currentTimeMillis;
    return yield* effect.pipe(
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          if (run.route === undefined) return;
          const durationMs = (yield* Clock.currentTimeMillis) - startedAtMs;
          const failure = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
          const outcome = Exit.isSuccess(exit)
            ? "succeeded"
            : Cause.hasInterruptsOnly(exit.cause)
              ? "interrupted"
              : failure instanceof TextGenerationError &&
                  CODEX_TEXT_GENERATION_TIMEOUT_DETAILS.has(failure.detail)
                ? "timeout"
                : "failed";
          yield* Effect.logInfo("Codex text generation", {
            operation,
            route: run.route,
            ...(run.model ? { model: run.model } : {}),
            ...(run.effort ? { effort: run.effort } : {}),
            durationMs,
            outcome,
          });
        }),
      ),
    );
  });
}

export function codexTextGenerationPlatformError(
  platform: NodeJS.Platform,
  operation: TextGenerationOperation,
): TextGenerationError | undefined {
  if (platform !== "win32") return undefined;
  return new TextGenerationError({
    operation,
    detail:
      "Auxiliary Codex text generation is unavailable on Windows because descendant process containment cannot be guaranteed; use the configured text-generation fallback.",
  });
}

/**
 * Whether the isolated path serves a request on `platform`: everywhere the CLI may run in a
 * process group (POSIX); on Windows for an account that is a direct endpoint with a key (one
 * HTTP request), and otherwise only through the job launcher (`windowsJob`: a process per
 * request, contained by `platform/windowsKillOnCloseJob.ts`).
 */
export function codexIsolatedTextGenerationSupport(
  platform: NodeJS.Platform,
  hasDirectProviderRoute: boolean,
  windowsJobLauncherAvailable = false,
): IsolatedTextGenerationSupport {
  if (platform !== "win32" || hasDirectProviderRoute) return { kind: "supported" };
  if (windowsJobLauncherAvailable) return { kind: "supported", windowsJob: true };
  return { kind: "platform-blocked", platform };
}

function signalCodexProcessGroup(
  child: ChildProcessSpawner.ChildProcessHandle,
  signal: NodeJS.Signals | 0,
): boolean {
  try {
    process.kill(-Number(child.pid), signal);
    return true;
  } catch (cause) {
    const code =
      typeof cause === "object" && cause !== null && "code" in cause
        ? String((cause as { readonly code?: unknown }).code ?? "")
        : "";
    if (code === "ESRCH") return false;
    throw cause;
  }
}

function terminateCodexChild(
  child: ChildProcessSpawner.ChildProcessHandle,
  killGraceMs: number,
  operation: TextGenerationOperation,
) {
  const signalGroup = (signal: NodeJS.Signals | 0) =>
    Effect.try({
      try: () => signalCodexProcessGroup(child, signal),
      catch: (cause) =>
        new TextGenerationError({
          operation,
          detail: `Failed to signal the isolated Codex process group with ${String(signal)}.`,
          cause,
        }),
    });

  // On Windows the child is the job launcher (`windowsJobLauncherSpawner`): its kill ends
  // it through Node's process handle, and only while that handle is open, so once the exit
  // code is known it does nothing and no reused PID can be hit. Ending the launcher closes
  // the job: Windows ends the CLI and everything it started. There is no TERM grace.
  if (usesWindowsJobContainment()) {
    return child.kill({ killSignal: "SIGKILL" }).pipe(
      Effect.mapError(
        (cause) =>
          new TextGenerationError({
            operation,
            detail: "Failed to stop the isolated Codex process on Windows.",
            cause,
          }),
      ),
    );
  }
  // Signal the detached POSIX group directly. ChildProcessHandle.kill waits for
  // the root exit, which would deadlock the TERM grace path when the root traps
  // TERM. ESRCH means the group is already gone and is a successful cleanup.
  return Effect.gen(function* () {
    const termSent = yield* signalGroup("SIGTERM");
    if (!termSent) return;
    const groupIsAlive = yield* signalGroup(0);
    if (!groupIsAlive) return;
    yield* Effect.sleep(killGraceMs);
    yield* signalGroup("SIGKILL");
  });
}

export function normalizeCodexError(
  binaryPath: string,
  operation: string,
  error: unknown,
  fallback: string,
): TextGenerationError {
  if (Schema.is(TextGenerationError)(error)) {
    return error;
  }

  if (error instanceof Error) {
    const lower = error.message.toLowerCase();
    if (
      error.message.includes(`Command not found: ${binaryPath}`) ||
      lower.includes(`spawn ${binaryPath.toLowerCase()}`) ||
      lower.includes("notfound: childprocess.spawn") ||
      lower.includes("enoent")
    ) {
      return new TextGenerationError({
        operation,
        detail: `Codex CLI (${binaryPath}) is required but not available.`,
        cause: error,
      });
    }
    return new TextGenerationError({
      operation,
      detail: `${fallback}: ${error.message}`,
      cause: error,
    });
  }

  return new TextGenerationError({
    operation,
    detail: fallback,
    cause: error,
  });
}

export function codexAuthenticationFailureDetail(output: string): string | undefined {
  const authenticationFailed = output
    .split(/\r?\n/)
    .some((line) => /^ERROR:/.test(line) && /\b401\b/.test(line) && /\bunauthorized\b/i.test(line));
  return authenticationFailed
    ? "Codex authentication failed (401 Unauthorized). Check the selected Codex account or provider credentials in Settings, then retry."
    : undefined;
}

const makeCodexTextGeneration = Effect.gen(function* () {
  const serverConfig = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
  const serverSettings = Option.getOrUndefined(yield* Effect.serviceOption(ServerSettingsService));
  const runtimePrograms = serverConfig
    ? agentProgramsForServer(serverConfig, "codex")
    : makeAgentProgramOwnership("codex");
  const timingOption = yield* Effect.serviceOption(CodexTextGenerationTimingConfig);
  const timing = Option.getOrElse(timingOption, () => DEFAULT_CODEX_TEXT_GENERATION_TIMING);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const commandSpawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const readStreamAsString = <E>(
    operation: string,
    stream: Stream.Stream<Uint8Array, E>,
    onLine?: (line: string) => Effect.Effect<void>,
  ): Effect.Effect<string, TextGenerationError> =>
    Effect.gen(function* () {
      let text = "";
      yield* stream.pipe(
        Stream.decodeText,
        Stream.splitLines,
        Stream.runForEach((line) => {
          text += `${line}\n`;
          return onLine?.(line) ?? Effect.void;
        }),
        Effect.mapError((cause) =>
          normalizeCodexError("codex", operation, cause, "Failed to collect process output"),
        ),
      );
      return text;
    });

  const collectCodexChildResult = (input: {
    readonly binaryPath: string;
    readonly child: ChildProcessSpawner.ChildProcessHandle;
    readonly operation: TextGenerationOperation;
    readonly timeoutMs: number;
    readonly timeoutDetail: string;
  }) =>
    Effect.gen(function* () {
      const cleanupHandled = yield* Ref.make(false);
      // Set before a timed-out child is stopped: the exit-code read that then fails (the
      // process was killed) reports the timeout, not "failed to read the exit code".
      const timedOut = yield* Ref.make(false);
      const authenticationFailure = yield* Deferred.make<never, TextGenerationError>();
      yield* Effect.addFinalizer(() =>
        Ref.get(cleanupHandled).pipe(
          Effect.flatMap((handled) =>
            handled
              ? Effect.void
              : terminateCodexChild(input.child, timing.killGraceMs, input.operation),
          ),
          Effect.ignore,
        ),
      );

      const stdoutFiber = yield* readStreamAsString(input.operation, input.child.stdout).pipe(
        Effect.forkScoped,
      );
      const stderrFiber = yield* readStreamAsString(input.operation, input.child.stderr, (line) => {
        const detail = codexAuthenticationFailureDetail(line);
        return detail
          ? Deferred.fail(
              authenticationFailure,
              new TextGenerationError({ operation: input.operation, detail }),
            ).pipe(Effect.asVoid)
          : Effect.void;
      }).pipe(Effect.forkScoped);
      const exitCode = yield* input.child.exitCode.pipe(
        Effect.map((value) => Number(value)),
        Effect.mapError((cause) =>
          normalizeCodexError(
            input.binaryPath,
            input.operation,
            cause,
            "Failed to read Codex CLI exit code",
          ),
        ),
        Effect.raceFirst(Deferred.await(authenticationFailure)),
        Effect.timeoutOrElse({
          duration: input.timeoutMs,
          onTimeout: () =>
            Ref.set(timedOut, true).pipe(
              Effect.andThen(terminateCodexChild(input.child, timing.killGraceMs, input.operation)),
              Effect.andThen(Ref.set(cleanupHandled, true)),
              Effect.andThen(
                Effect.fail(
                  new TextGenerationError({
                    operation: input.operation,
                    detail: input.timeoutDetail,
                  }),
                ),
              ),
            ),
        }),
        Effect.catch((error) =>
          Ref.get(timedOut).pipe(
            Effect.flatMap((wasTimedOut) =>
              Effect.fail(
                wasTimedOut
                  ? new TextGenerationError({
                      operation: input.operation,
                      detail: input.timeoutDetail,
                    })
                  : error,
              ),
            ),
          ),
        ),
        Effect.catch((error) =>
          Ref.get(cleanupHandled).pipe(
            Effect.flatMap((handled) =>
              handled
                ? Effect.fail(error)
                : terminateCodexChild(input.child, timing.killGraceMs, input.operation).pipe(
                    Effect.andThen(Ref.set(cleanupHandled, true)),
                    Effect.andThen(Effect.fail(error)),
                  ),
            ),
          ),
        ),
      );

      // Who timed out decides, not which event arrives first. The timeout branch stops the
      // child before it fails; the exit that stop causes (a killed Windows job launcher exits
      // with code 1) can finish the race first, and is still this request's timeout.
      if (yield* Ref.get(timedOut)) {
        return yield* new TextGenerationError({
          operation: input.operation,
          detail: input.timeoutDetail,
        });
      }

      const collectOutput = Effect.all(
        [Fiber.join(stdoutFiber).pipe(Effect.exit), Fiber.join(stderrFiber).pipe(Effect.exit)],
        { concurrency: "unbounded" },
      );
      const [stdoutExit, stderrExit] = yield* collectOutput.pipe(
        Effect.timeoutOrElse({
          duration: timing.outputDrainMs,
          onTimeout: () =>
            terminateCodexChild(input.child, timing.killGraceMs, input.operation).pipe(
              Effect.andThen(Ref.set(cleanupHandled, true)),
              Effect.andThen(
                collectOutput.pipe(
                  Effect.timeoutOrElse({
                    duration: timing.finalOutputDrainMs,
                    onTimeout: () =>
                      Effect.fail(
                        new TextGenerationError({
                          operation: input.operation,
                          detail:
                            "Codex CLI descendants kept output pipes open after process-group termination.",
                        }),
                      ),
                  }),
                ),
              ),
            ),
        }),
      );
      const alreadyTerminated = yield* Ref.get(cleanupHandled);
      if (!alreadyTerminated) {
        yield* terminateCodexChild(input.child, timing.killGraceMs, input.operation);
      }
      yield* Ref.set(cleanupHandled, true);

      if (stdoutExit._tag === "Failure") return yield* Effect.failCause(stdoutExit.cause);
      if (stderrExit._tag === "Failure") return yield* Effect.failCause(stderrExit.cause);
      return { exitCode, stdout: stdoutExit.value, stderr: stderrExit.value };
    });

  const tempDir = () => process.env.TMPDIR ?? process.env.TEMP ?? process.env.TMP ?? "/tmp";

  const prepareAccountAuth = (
    operation: TextGenerationOperation,
    providerOptions: BranchNameGenerationInput["providerOptions"],
    env: NodeJS.ProcessEnv,
    homePath: string | undefined,
  ) =>
    Effect.tryPromise({
      try: async () => {
        const options = {
          ...providerOptions?.codex,
          ...(homePath ? { homePath } : {}),
          shadowHomePath: providerOptions?.codex?.shadowHomePath?.trim() || undefined,
          accountId: resolveCodexAccountId(providerOptions),
        };
        const credentialFence = readCodexCredentialFence(options);
        const managedHomeAuthority =
          serverConfig && serverSettings
            ? await readManagedCodexHomeAuthority({
                stateDir: serverConfig.stateDir,
                readSettings: () => Effect.runPromise(serverSettings.getSettings),
                readSettingsSync: () => Effect.runSync(serverSettings.getSettings),
                input: { ...options, env },
              })
            : undefined;
        if (
          credentialFence &&
          requiresManagedCodexHomeAuthority(options.accountId) &&
          !managedHomeAuthority
        ) {
          throw new Error("Moss 账户目录缺少服务器所有权验证，请重启 Moss 后重试。");
        }
        return prepareCodexAuthTracking({
          ...options,
          env,
          ...(managedHomeAuthority ? { managedHomeAuthority } : {}),
        });
      },
      catch: (cause) =>
        new TextGenerationError({
          operation,
          detail:
            cause instanceof Error
              ? cause.message
              : "Codex authentication storage cannot be resolved safely.",
          cause,
        }),
    });

  // Windows: a verified Codex is remembered so a request starts the launcher once (for
  // `codex exec`), not twice. The key is the real codex.exe when an npm shim leads to it, and
  // its path, size and modification time, so an upgrade or downgrade is probed again. Another
  // shim (volta, scoop, mise) can switch its target while the shim itself stays the same: such
  // an entry expires after a few minutes.
  const UNRESOLVED_SHIM_VERIFICATION_TTL_MS = 10 * 60_000;
  const verifiedCodexBinaries = new Map<
    string,
    { readonly verifiedAtMs: number; readonly expires: boolean }
  >();
  const codexBinaryIdentity = (binaryPath: string) =>
    fileSystem.stat(binaryPath).pipe(
      Effect.map((info) =>
        info.type === "File"
          ? `${binaryPath}\0${info.mtime?.getTime() ?? 0}\0${info.size}`
          : undefined,
      ),
      Effect.orElseSucceed(() => undefined),
    );

  const verifyCodexTextGenerationVersion = (
    operation: TextGenerationOperation,
    binaryPath: string,
    cwd: string,
    env: Record<string, string>,
    windowsJobLauncher: string | undefined,
  ) =>
    Effect.gen(function* () {
      const nativeTarget = windowsJobLauncher
        ? resolveCodexNativeLaunch({ binaryPath, env, cwd })?.command
        : undefined;
      const identity = windowsJobLauncher
        ? yield* codexBinaryIdentity(nativeTarget ?? binaryPath)
        : undefined;
      const nowMs = yield* Clock.currentTimeMillis;
      const verified = identity === undefined ? undefined : verifiedCodexBinaries.get(identity);
      if (
        verified &&
        (!verified.expires || nowMs - verified.verifiedAtMs < UNRESOLVED_SHIM_VERIFICATION_TTL_MS)
      ) {
        return;
      }
      const result = yield* runtimePrograms
        .withOperation(
          { binaryPath, cwd, env, sourceHomePath: agentProgramSourceHome("codex", env, cwd) },
          (spawned) =>
            Effect.gen(function* () {
              // On Windows the probe runs inside a job too: a `.cmd` shim's cmd.exe and Node
              // must not outlive a hung probe.
              const command = makeEffectProcessCommand(binaryPath, ["--version"], {
                cwd,
                detached: true,
                env,
                killSignal: "SIGKILL",
                stdin: "ignore",
                ...(windowsJobLauncher ? { windowsJobLauncher } : {}),
              });
              const child = yield* (windowsJobLauncher ? windowsJobLauncherSpawner : commandSpawner)
                .spawn(command)
                .pipe(
                  Effect.mapError((cause) =>
                    normalizeCodexError(
                      binaryPath,
                      operation,
                      cause,
                      "Failed to probe Codex CLI version",
                    ),
                  ),
                );
              spawned();
              return yield* collectCodexChildResult({
                binaryPath,
                child,
                operation,
                timeoutMs: CODEX_VERSION_PROBE_TIMEOUT_MS,
                timeoutDetail: "Codex CLI version probe timed out.",
              });
            }).pipe(Effect.scoped),
        )
        .pipe(
          Effect.mapError((cause) =>
            normalizeCodexError(binaryPath, operation, cause, "Failed to probe Codex CLI version"),
          ),
        );
      const version = parseCodexCliVersion(`${result.stdout}\n${result.stderr}`);
      if (
        result.exitCode !== 0 ||
        version === null ||
        compareCodexCliVersions(version, MINIMUM_CODEX_TEXT_GENERATION_CLI_VERSION) < 0
      ) {
        const versionLabel = version ? `v${version}` : "an unrecognized version";
        return yield* new TextGenerationError({
          operation,
          detail: `Auxiliary Codex text generation requires Codex CLI v${MINIMUM_CODEX_TEXT_GENERATION_CLI_VERSION} or newer; found ${versionLabel}.`,
        });
      }
      if (identity !== undefined) {
        verifiedCodexBinaries.set(identity, {
          verifiedAtMs: nowMs,
          expires: nativeTarget === undefined,
        });
      }
    });

  const parsePreparedCodexConfig = (
    operation: TextGenerationOperation,
    sourceConfigSnapshot: string,
  ): Effect.Effect<CodexTextGenerationConfig, TextGenerationError> =>
    Effect.try({
      try: () => buildCodexTextGenerationConfig(sourceConfigSnapshot),
      catch: (cause) =>
        new TextGenerationError({
          operation,
          detail:
            cause instanceof CodexTextGenerationConfigError
              ? cause.message
              : "The prepared Codex config.toml snapshot could not be parsed safely.",
          cause,
        }),
    });

  const prepareIsolatedCodexHome = (
    operation: TextGenerationOperation,
    config: CodexTextGenerationConfig,
    authSource: CodexPreparedAuthSource,
    selectedModel: string,
  ): Effect.Effect<
    {
      readonly homePath: string;
      readonly workDirectoryPath: string;
      readonly tempDirectoryPath: string;
      readonly modelCatalogPath: string;
    },
    TextGenerationError,
    FileSystem.FileSystem | Scope.Scope
  > => {
    return Effect.gen(function* () {
      const homePath = yield* acquireSecureTempDirectory({
        directory: tempDir(),
        prefix: "moss-codex-text-home-",
      }).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to create a private isolated Codex home.",
              cause,
            }),
        ),
      );

      const modelCatalogPath = path.join(homePath, "models.json");
      yield* writePrivateFileString(
        modelCatalogPath,
        buildCodexTextGenerationModelCatalog(selectedModel),
      ).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to write the private text-only Codex model catalog.",
              cause,
            }),
        ),
      );

      yield* writePrivateFileString(
        path.join(homePath, "config.toml"),
        buildCodexTextGenerationRuntimeConfig(config.content, modelCatalogPath),
      ).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to write private isolated Codex provider routing.",
              cause,
            }),
        ),
      );

      yield* Effect.try({
        try: () =>
          prepareCodexTextGenerationAuthSnapshot(authSource, homePath, {
            minimumValidityMs: minimumCodexAuthValidityMs(timing),
          }),
        catch: (cause) =>
          new TextGenerationError({
            operation,
            detail:
              cause instanceof CodexTextGenerationAuthError
                ? cause.message
                : "Failed to prepare a private Codex auth snapshot for text generation.",
            cause,
          }),
      });
      const workDirectoryPath = yield* acquireSecureTempDirectory({
        directory: homePath,
        prefix: "work-",
      }).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to create an empty isolated Codex working directory.",
              cause,
            }),
        ),
      );
      const tempDirectoryPath = yield* acquireSecureTempDirectory({
        directory: homePath,
        prefix: "tmp-",
      }).pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Failed to create an isolated Codex temporary directory.",
              cause,
            }),
        ),
      );
      return {
        homePath,
        workDirectoryPath,
        tempDirectoryPath,
        modelCatalogPath,
      };
    });
  };

  /**
   * The direct HTTP route of a Codex account that is only an endpoint and a key: its own
   * home's provider and that provider's credential. Undefined when the account has none,
   * so the CLI would be needed. Reads the account's own home only; writes and spawns nothing.
   */
  const resolveDirectProviderRoute = (input: {
    readonly operation: TextGenerationOperation;
    readonly codexHomePath?: string;
    readonly modelSelection?: BranchNameGenerationInput["modelSelection"];
    readonly providerOptions?: BranchNameGenerationInput["providerOptions"];
  }) =>
    Effect.gen(function* () {
      const { operation, providerOptions, modelSelection } = input;
      const accountHomePath = resolveCodexHomePath(input.codexHomePath, providerOptions);
      if (!accountHomePath) return undefined;
      const credentialFence = yield* Effect.try({
        try: () => readCodexCredentialFence(providerOptions?.codex),
        catch: (cause) =>
          new TextGenerationError({
            operation,
            detail: "Codex 账户绑定已失效，请重新选择账户。",
            cause,
          }),
      });
      const config: Effect.Effect<string | undefined, TextGenerationError> = credentialFence
        ? prepareAccountAuth(
            operation,
            providerOptions,
            {
              ...withoutProviderCredentialEnvironment(process.env),
              ...providerOptions?.codex?.environment,
            },
            accountHomePath,
          ).pipe(Effect.map((tracking) => tracking.sourceConfigSnapshot))
        : fileSystem
            .readFileString(path.join(accountHomePath, "config.toml"))
            .pipe(Effect.catch(() => Effect.succeed(undefined)));
      const direct = yield* config.pipe(
        Effect.map((source) => {
          if (source === undefined) return undefined;
          try {
            return buildCodexTextGenerationConfig(source);
          } catch {
            return undefined;
          }
        }),
      );
      const provider = direct?.directHttpProvider;
      const envKey = direct?.providerEnvKey;
      const accountScoped =
        Boolean(resolveCodexAccountId(providerOptions)) ||
        (modelSelection?.provider === "codex" && modelSelection.instanceId !== "codex");
      const credential = envKey
        ? (
            providerOptions?.codex?.environment?.[envKey] ??
            (accountScoped ? undefined : process.env[envKey])
          )?.trim()
        : undefined;
      return provider && credential ? { provider, credential } : undefined;
    });

  /** One run, logged once (`withCodexTextGenerationRunLog`). */
  const runCodexJson = <S extends Schema.Top>(
    input: Omit<Parameters<typeof runCodexJsonOnce<S>>[0], "run">,
  ): Effect.Effect<S["Type"], TextGenerationError, S["DecodingServices"]> => {
    const run: CodexTextGenerationRun = {};
    return withCodexTextGenerationRunLog(input.operation, run, runCodexJsonOnce({ ...input, run }));
  };

  const runCodexJsonOnce = <S extends Schema.Top>({
    run,
    operation,
    cwd,
    prompt,
    outputSchemaJson,
    codexHomePath,
    model,
    modelSelection,
    providerOptions,
    reasoningEffort,
  }: {
    /** Filled in with the route, model and effort as the run learns them. */
    run: CodexTextGenerationRun;
    operation: TextGenerationOperation;
    cwd: string;
    prompt: string;
    outputSchemaJson: S;
    codexHomePath?: string;
    model?: string;
    modelSelection?: BranchNameGenerationInput["modelSelection"];
    providerOptions?: BranchNameGenerationInput["providerOptions"];
    /** Overrides the default effort; only plain effort identifiers are accepted. */
    reasoningEffort?: string | undefined;
  }): Effect.Effect<S["Type"], TextGenerationError, S["DecodingServices"]> =>
    Effect.scoped(
      Effect.gen(function* () {
        const workingDirectoryExists = yield* fileSystem.stat(cwd).pipe(
          Effect.map((cwdInfo) => cwdInfo.type === "Directory"),
          Effect.catch(() => Effect.succeed(false)),
        );
        if (!workingDirectoryExists) {
          return yield* new TextGenerationError({
            operation,
            detail: formatMissingCodexWorkingDirectoryError(cwd),
          });
        }
        // On Windows a provider that is only an endpoint and a key is reached directly:
        // one HTTP request, no process. Only the account's own home is read (never the
        // person's default Codex home), and nothing is written or spawned. Any other
        // account runs the CLI below inside a kill-on-close Job Object, or is refused as
        // before when the job launcher is missing or has failed.
        const directRoute = usesWindowsJobContainment()
          ? yield* resolveDirectProviderRoute({
              operation,
              ...(codexHomePath ? { codexHomePath } : {}),
              ...(modelSelection ? { modelSelection } : {}),
              ...(providerOptions ? { providerOptions } : {}),
            })
          : undefined;
        if (directRoute) {
          const { provider, credential } = directRoute;
          const predictionRequest = operation === "generateComposerPrediction";
          const directModel =
            resolveCodexModel(model, modelSelection) ?? DEFAULT_GIT_TEXT_GENERATION_MODEL;
          // A title or a prediction is wanted in seconds, not after deep thought.
          const directEffort = resolveCodexReasoningEffort(
            reasoningEffort,
            predictionRequest || operation === "generateThreadTitle"
              ? "low"
              : DEFAULT_GIT_TEXT_GENERATION_REASONING_EFFORT,
          );
          run.route = "direct";
          run.model = directModel;
          run.effort = directEffort;
          const json = yield* Effect.tryPromise({
            try: () =>
              requestCodexProviderJson({
                baseUrl: provider.baseUrl,
                wireApi: provider.wireApi,
                ...(provider.headers ? { headers: provider.headers } : {}),
                credential,
                model: directModel,
                prompt,
                jsonSchema: toJsonSchemaObject(outputSchemaJson),
                reasoningEffort: directEffort,
                timeoutMs: predictionRequest
                  ? COMPOSER_PREDICTION_TIMEOUT_MS
                  : timing.requestTimeoutMs,
              }),
            catch: (cause) =>
              new TextGenerationError({
                operation,
                detail:
                  cause instanceof CodexProviderHttpError
                    ? cause.message
                    : "The model service request failed.",
                cause,
              }),
          });
          return yield* Schema.decodeEffect(Schema.fromJsonString(outputSchemaJson))(json).pipe(
            Effect.catchTag("SchemaError", (cause) =>
              Effect.fail(
                new TextGenerationError({
                  operation,
                  detail: "The model service returned invalid structured output.",
                  cause,
                }),
              ),
            ),
          );
        }
        let windowsJobLauncher: string | undefined;
        if (usesWindowsJobContainment()) {
          const launcher = yield* windowsJobLauncherStatus;
          if (launcher.kind === "unavailable") {
            return yield* codexTextGenerationPlatformError(process.platform, operation)!;
          }
          windowsJobLauncher = launcher.path;
        }
        run.route = windowsJobLauncher ? "windows-job" : "process-group";
        yield* Effect.try({
          try: assertNoExternalCodexConfigLayers,
          catch: (cause) =>
            new TextGenerationError({
              operation,
              detail:
                cause instanceof CodexTextGenerationConfigError
                  ? cause.message
                  : "External Codex configuration layers could not be checked safely.",
              cause,
            }),
        });
        const codexBinaryPath = yield* Effect.try({
          try: () => resolveCodexBinaryPath(providerOptions),
          catch: (cause) =>
            new TextGenerationError({
              operation,
              detail:
                cause instanceof Error ? cause.message : "Failed to resolve the Codex program.",
              cause,
            }),
        });
        const resolvedCodexHomePath = resolveCodexHomePath(codexHomePath, providerOptions);
        const resolvedCodexAccountId = resolveCodexAccountId(providerOptions);
        const accountScoped =
          Boolean(resolvedCodexAccountId) ||
          (modelSelection?.provider === "codex" && modelSelection.instanceId !== "codex");
        const explicitProviderEnvironment = providerOptions?.codex?.environment;
        const trustedProcessEnv = accountScoped
          ? withoutProviderCredentialEnvironment(process.env)
          : { ...process.env };
        const instanceLaunchEnv = {
          ...trustedProcessEnv,
          ...explicitProviderEnvironment,
        };
        const authTracking = yield* prepareAccountAuth(
          operation,
          providerOptions,
          instanceLaunchEnv,
          resolvedCodexHomePath,
        );
        const isolatedConfig = yield* parsePreparedCodexConfig(
          operation,
          authTracking.sourceConfigSnapshot,
        );
        if (accountScoped) {
          for (const credentialName of isolatedConfig.providerEnvKeys) {
            if (!Object.hasOwn(explicitProviderEnvironment ?? {}, credentialName)) {
              delete instanceLaunchEnv[credentialName];
            }
          }
        }
        const hydratedLaunchEnv = hydrateCodexProviderCredentialEnvironment({
          env: instanceLaunchEnv,
          credentialEnvNames: isolatedConfig.providerEnvKeys,
          trustedEnv: trustedProcessEnv,
          ...(accountScoped ? { readEnvironment: () => ({}) } : {}),
        });
        const schemaPath = yield* acquireSecureTempFile({
          directory: tempDir(),
          prefix: "moss-codex-schema-",
          content: JSON.stringify(toJsonSchemaObject(outputSchemaJson)),
        }).pipe(
          Effect.mapError(
            (cause) =>
              new TextGenerationError({
                operation,
                detail: "Failed to create a private Codex output-schema file.",
                cause,
              }),
          ),
        );
        const outputPath = yield* acquireSecureTempFile({
          directory: tempDir(),
          prefix: "moss-codex-output-",
          content: "",
        }).pipe(
          Effect.mapError(
            (cause) =>
              new TextGenerationError({
                operation,
                detail: "Failed to create a private Codex output file.",
                cause,
              }),
          ),
        );
        const selectedModel =
          resolveCodexModel(model, modelSelection) ?? DEFAULT_GIT_TEXT_GENERATION_MODEL;
        const isolatedCodexHome = yield* prepareIsolatedCodexHome(
          operation,
          isolatedConfig,
          authTracking.authSource,
          selectedModel,
        );

        const runCodexCommand = Effect.gen(function* () {
          // The CLI starts in an empty directory with only parsed provider/auth
          // routing in CODEX_HOME, so user and repository execution surfaces are
          // absent even on older CLIs without `--ignore-user-config`.
          const env = yield* Effect.try({
            try: () =>
              buildCodexTextGenerationChildEnv({
                sourceEnv: hydratedLaunchEnv,
                trustedPlatformEnv: trustedProcessEnv,
                isolatedHomePath: isolatedCodexHome.homePath,
                isolatedTempPath: isolatedCodexHome.tempDirectoryPath,
                providerEnvKeys: isolatedConfig.providerEnvKeys,
                usesAwsCredentials: isolatedConfig.usesAwsCredentials,
                ...(isolatedConfig.awsRegion ? { awsRegion: isolatedConfig.awsRegion } : {}),
              }),
            catch: (cause) =>
              new TextGenerationError({
                operation,
                detail:
                  cause instanceof CodexTextGenerationConfigError
                    ? cause.message
                    : "Failed to build the isolated Codex child environment.",
                cause,
              }),
          });
          yield* verifyCodexTextGenerationVersion(
            operation,
            codexBinaryPath,
            isolatedCodexHome.workDirectoryPath,
            env,
            windowsJobLauncher,
          );
          const predictionRequest = operation === "generateComposerPrediction";
          const cliEffort = resolveCodexReasoningEffort(
            reasoningEffort,
            predictionRequest ? "low" : DEFAULT_GIT_TEXT_GENERATION_REASONING_EFFORT,
          );
          run.model = selectedModel;
          run.effort = cliEffort;
          const args = [
            "exec",
            "--ephemeral",
            "--skip-git-repo-check",
            "-s",
            "read-only",
            "--model",
            selectedModel,
            ...buildCodexTextGenerationCliConfigArgs(isolatedCodexHome.modelCatalogPath),
            "--config",
            `model_reasoning_effort="${cliEffort}"`,
            "--output-schema",
            schemaPath,
            "--output-last-message",
            outputPath,
            "-",
          ];
          const { exitCode, stdout, stderr } = yield* runtimePrograms
            .withOperation(
              {
                binaryPath: codexBinaryPath,
                cwd: isolatedCodexHome.workDirectoryPath,
                env,
                sourceHomePath: agentProgramSourceHome("codex", env, isolatedCodexHome.homePath),
              },
              (spawned) =>
                Effect.gen(function* () {
                  // An npm install's cmd.exe -> Node -> codex.exe chain becomes codex.exe alone.
                  const nativeLaunch = resolveCodexNativeLaunch({
                    binaryPath: codexBinaryPath,
                    env,
                    cwd: isolatedCodexHome.workDirectoryPath,
                  });
                  const child = yield* spawnProviderProcess(
                    windowsJobLauncher ? windowsJobLauncherSpawner : commandSpawner,
                    nativeLaunch?.command ?? codexBinaryPath,
                    args,
                    {
                      cwd: isolatedCodexHome.workDirectoryPath,
                      detached: true,
                      env: nativeLaunch?.env ?? env,
                      killSignal: "SIGKILL",
                      stdin: {
                        stream: Stream.make(new TextEncoder().encode(prompt)),
                      },
                      // POSIX: the detached process group above. Windows: a job.
                      ...(windowsJobLauncher ? { windowsJobLauncher } : {}),
                    },
                  ).pipe(
                    Effect.mapError((cause) =>
                      normalizeCodexError(
                        codexBinaryPath,
                        operation,
                        cause,
                        "Failed to spawn Codex CLI process",
                      ),
                    ),
                  );
                  spawned();
                  return yield* collectCodexChildResult({
                    binaryPath: codexBinaryPath,
                    child,
                    operation,
                    timeoutMs: predictionRequest
                      ? COMPOSER_PREDICTION_TIMEOUT_MS
                      : timing.requestTimeoutMs,
                    timeoutDetail: "Codex CLI request timed out.",
                  });
                }).pipe(Effect.scoped),
            )
            .pipe(
              Effect.mapError((cause) =>
                normalizeCodexError(
                  codexBinaryPath,
                  operation,
                  cause,
                  "Failed to run Codex CLI process",
                ),
              ),
            );

          if (exitCode !== 0) {
            const stderrDetail = stderr.trim();
            const stdoutDetail = stdout.trim();
            const detail = stderrDetail.length > 0 ? stderrDetail : stdoutDetail;
            return yield* new TextGenerationError({
              operation,
              detail:
                codexAuthenticationFailureDetail(detail) ??
                (detail.length > 0
                  ? `Codex CLI command failed: ${detail}`
                  : `Codex CLI command failed with code ${exitCode}.`),
            });
          }
        });

        const request = Effect.gen(function* () {
          yield* runCodexCommand.pipe(
            Effect.scoped,
            Effect.ensuring(
              Effect.sync(() =>
                runtimePrograms.forgetCompletedTemporarySource(isolatedCodexHome.homePath),
              ),
            ),
          );

          return yield* fileSystem.readFileString(outputPath).pipe(
            Effect.mapError(
              (cause) =>
                new TextGenerationError({
                  operation,
                  detail: "Failed to read Codex output file.",
                  cause,
                }),
            ),
            Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(outputSchemaJson))),
            Effect.catchTag("SchemaError", (cause) =>
              Effect.fail(
                new TextGenerationError({
                  operation,
                  detail: "Codex returned invalid structured output.",
                  cause,
                }),
              ),
            ),
          );
        });

        // The launcher would not start or failed on its own (now remembered): refuse as
        // Windows did before, so the caller falls back the way it always has.
        return yield* request.pipe(
          Effect.catch((error) =>
            windowsJobLauncher === undefined
              ? Effect.fail(error)
              : windowsJobLauncherStatus.pipe(
                  Effect.flatMap((launcher) =>
                    Effect.fail(
                      launcher.kind === "unavailable"
                        ? codexTextGenerationPlatformError(process.platform, operation)!
                        : error,
                    ),
                  ),
                ),
          ),
        );
      }),
    );

  const generateCommitMessage: TextGenerationShape["generateCommitMessage"] = (input) => {
    const wantsBranch = input.includeBranch === true;
    const { prompt, outputSchemaJson } = buildCommitMessagePrompt({
      writingPreferences: input.writingPreferences,
      branch: input.branch,
      stagedSummary: input.stagedSummary,
      stagedPatch: input.stagedPatch,
      includeBranch: wantsBranch,
    });

    return runCodexJson({
      operation: "generateCommitMessage",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    }).pipe(
      Effect.map(
        (generated) =>
          ({
            subject: sanitizeCommitSubject(generated.subject),
            body: generated.body.trim(),
            ...("branch" in generated && typeof generated.branch === "string"
              ? { branch: sanitizeFeatureBranchName(generated.branch) }
              : {}),
          }) satisfies CommitMessageGenerationResult,
      ),
    );
  };

  const generatePrContent: TextGenerationShape["generatePrContent"] = (input) => {
    const { prompt, outputSchemaJson } = buildPrContentPrompt({
      writingPreferences: input.writingPreferences,
      baseBranch: input.baseBranch,
      headBranch: input.headBranch,
      commitSummary: input.commitSummary,
      diffSummary: input.diffSummary,
      diffPatch: input.diffPatch,
    });

    return runCodexJson({
      operation: "generatePrContent",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    }).pipe(
      Effect.map(
        (generated) =>
          ({
            title: sanitizePrTitle(generated.title),
            body: generated.body.trim(),
          }) satisfies PrContentGenerationResult,
      ),
    );
  };

  const generateDiffSummary: TextGenerationShape["generateDiffSummary"] = (input) => {
    const { prompt, outputSchemaJson } = buildDiffSummaryPrompt({
      patch: input.patch,
    });

    return runCodexJson({
      operation: "generateDiffSummary",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    }).pipe(
      Effect.map(
        (generated) =>
          ({
            summary: sanitizeDiffSummary(generated.summary),
          }) satisfies DiffSummaryGenerationResult,
      ),
    );
  };

  const generateBranchName: TextGenerationShape["generateBranchName"] = (input) => {
    return Effect.gen(function* () {
      const { prompt, outputSchemaJson } = buildBranchNamePrompt({
        message: input.message,
        ...(input.attachments ? { attachments: input.attachments } : {}),
      });

      const generated = yield* runCodexJson({
        operation: "generateBranchName",
        cwd: input.cwd,
        prompt,
        outputSchemaJson,
        ...(input.model ? { model: input.model } : {}),
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
      });

      return {
        branch: sanitizeBranchFragment(generated.branch),
      } satisfies BranchNameGenerationResult;
    });
  };

  const generateThreadTitle: TextGenerationShape["generateThreadTitle"] = (input) => {
    return Effect.gen(function* () {
      const { prompt, outputSchemaJson } = buildThreadTitlePrompt({
        message: input.message,
        ...(input.attachments ? { attachments: input.attachments } : {}),
      });

      const generated = yield* runCodexJson({
        operation: "generateThreadTitle",
        cwd: input.cwd,
        prompt,
        outputSchemaJson,
        ...(input.model ? { model: input.model } : {}),
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
      });

      return {
        title: sanitizeGeneratedThreadTitle(generated.title),
      } satisfies ThreadTitleGenerationResult;
    });
  };

  const generateThreadRecap: TextGenerationShape["generateThreadRecap"] = (input) => {
    const { prompt, outputSchemaJson } = buildThreadRecapPrompt({
      ...(input.previousRecap ? { previousRecap: input.previousRecap } : {}),
      newMaterial: input.newMaterial,
      ...(input.currentState ? { currentState: input.currentState } : {}),
    });

    return runCodexJson({
      operation: "generateThreadRecap",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    }).pipe(
      Effect.map(
        (generated) =>
          ({
            recap: sanitizeThreadRecap(generated.recap, input.previousRecap),
          }) satisfies ThreadRecapGenerationResult,
      ),
    );
  };

  const generateComposerPrediction: TextGenerationShape["generateComposerPrediction"] = (input) => {
    const { prompt, outputSchemaJson } = buildComposerPredictionPrompt({
      conversation: input.conversation,
    });

    return runCodexJson({
      operation: "generateComposerPrediction",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
      // Predictions run at the effort the caller routed (the selected model's
      // lowest); other operations keep their defaults.
      reasoningEffort: getModelSelectionStringOptionValue(input.modelSelection, "reasoningEffort"),
    }).pipe(
      Effect.map(
        (generated) =>
          ({
            suggestion: sanitizeComposerPrediction(generated.suggestion),
          }) satisfies ComposerPredictionGenerationResult,
      ),
    );
  };

  // On Windows, says whether a request would reach a key-only endpoint directly, start the
  // CLI inside a job, or is refused (no working launcher), so prediction routing can choose.
  const getComposerPredictionSupport: NonNullable<
    TextGenerationShape["getComposerPredictionSupport"]
  > = (input) => {
    if (!usesWindowsJobContainment()) {
      return Effect.succeed(codexIsolatedTextGenerationSupport(process.platform, false));
    }
    return Effect.all([
      windowsJobLauncherStatus,
      resolveDirectProviderRoute({
        operation: "generateComposerPrediction",
        ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
      }).pipe(Effect.map((route) => route !== undefined)),
    ]).pipe(
      Effect.map(([launcher, direct]) =>
        codexIsolatedTextGenerationSupport(process.platform, direct, launcher.kind === "available"),
      ),
      // An account whose binding cannot be read is not a platform question: the generation
      // reports that failure itself, as it did before.
      Effect.orElseSucceed((): IsolatedTextGenerationSupport => ({ kind: "supported" })),
    );
  };

  const generateProjectDigest: TextGenerationShape["generateProjectDigest"] = (input) => {
    const { prompt, outputSchemaJson } = buildProjectDigestPrompt({
      ...(input.previousSummary ? { previousSummary: input.previousSummary } : {}),
      activity: input.activity,
      coverage: input.coverage,
      pinnedFocus: input.pinnedFocus,
    });
    return runCodexJson({
      operation: "generateProjectDigest",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    });
  };

  const generateAutomationIntent: TextGenerationShape["generateAutomationIntent"] = (input) => {
    const { prompt, outputSchemaJson } = buildAutomationIntentPrompt({
      message: input.message,
      ...(input.defaultMode ? { defaultMode: input.defaultMode } : {}),
      nowIso: input.nowIso,
    });

    return runCodexJson({
      operation: "generateAutomationIntent",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    });
  };

  const evaluateAutomationCompletion: TextGenerationShape["evaluateAutomationCompletion"] = (
    input,
  ) => {
    const { prompt, outputSchemaJson } = buildAutomationCompletionEvaluationPrompt(input);

    return runCodexJson({
      operation: "evaluateAutomationCompletion",
      cwd: input.cwd,
      prompt,
      outputSchemaJson,
      ...(input.codexHomePath ? { codexHomePath: input.codexHomePath } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    });
  };

  const generateBoardAssistLines: NonNullable<TextGenerationShape["generateBoardAssistLines"]> = (
    input,
  ) =>
    runCodexJson({
      operation: "generateBoardAssistLines",
      cwd: input.cwd,
      prompt: `${input.prompt}\n\nReturn JSON object {"lines": "..."} where lines contains the exact newline-separated JSONL board ops and final {"say":"..."} line.`,
      outputSchemaJson: Schema.Struct({ lines: Schema.String }),
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
      ...(input.providerOptions ? { providerOptions: input.providerOptions } : {}),
    });

  return {
    generateCommitMessage,
    generatePrContent,
    generateDiffSummary,
    generateBranchName,
    generateThreadTitle,
    generateThreadRecap,
    generateComposerPrediction,
    getComposerPredictionSupport,
    generateProjectDigest,
    generateAutomationIntent,
    evaluateAutomationCompletion,
    generateBoardAssistLines,
  } satisfies TextGenerationShape;
});

function resolveCodexBinaryPath(
  providerOptions: BranchNameGenerationInput["providerOptions"] | undefined,
): string {
  // Same runtime as the chat itself: the person's own CLI, else the copy Moss ships.
  return resolveCodexExecutable({
    configuredBinaryPath: providerOptions?.codex?.binaryPath,
    accountId: providerOptions?.codex?.accountId,
    env: process.env,
  }).binaryPath;
}

function resolveCodexHomePath(
  codexHomePath: string | undefined,
  providerOptions: BranchNameGenerationInput["providerOptions"] | undefined,
): string | undefined {
  // The routed instance home wins: the legacy top-level codexHomePath is the
  // global default and must not override a selected account's own home.
  const resolved = providerOptions?.codex?.homePath?.trim() || codexHomePath?.trim();
  return resolved && resolved.length > 0 ? resolved : undefined;
}

function resolveCodexAccountId(
  providerOptions: BranchNameGenerationInput["providerOptions"] | undefined,
): string | undefined {
  const resolved = providerOptions?.codex?.accountId?.trim();
  return resolved && resolved.length > 0 ? resolved : undefined;
}

const CODEX_REASONING_EFFORT_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/iu;

// The value is interpolated into a TOML string passed on the command line, so
// anything but a plain effort identifier falls back to the operation's default.
function resolveCodexReasoningEffort(
  reasoningEffort: string | undefined,
  fallback: string,
): string {
  const trimmed = reasoningEffort?.trim();
  return trimmed && CODEX_REASONING_EFFORT_PATTERN.test(trimmed) ? trimmed : fallback;
}

function resolveCodexModel(
  model: string | undefined,
  modelSelection: BranchNameGenerationInput["modelSelection"] | undefined,
): string | undefined {
  return modelSelection?.provider === "codex" ? modelSelection.model : model;
}

export const CodexTextGenerationServiceLive = Layer.effect(
  CodexTextGeneration,
  makeCodexTextGeneration,
);

export const CodexTextGenerationLive = Layer.effect(TextGeneration, makeCodexTextGeneration);

export function makeCodexTextGenerationLive(timing: CodexTextGenerationTiming) {
  return Layer.effect(
    TextGeneration,
    makeCodexTextGeneration.pipe(Effect.provideService(CodexTextGenerationTimingConfig, timing)),
  );
}
