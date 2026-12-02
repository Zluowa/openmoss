/**
 * ProviderServiceLive - Cross-provider orchestration layer.
 *
 * Routes validated transport/API calls to provider adapters through
 * `ProviderAdapterRegistry` and `ProviderSessionDirectory`, and exposes a
 * unified provider event stream for subscribers.
 *
 * It does not implement provider protocol details (adapter concern).
 *
 * @module ProviderServiceLive
 */
import { existsSync } from "node:fs";
import * as EffectArray from "effect/Array";
import { dirname, join } from "node:path";

import {
  defaultInstanceIdForDriver,
  EventId,
  RuntimeRequestId,
  RuntimeSessionId,
  ProviderCompactThreadInput,
  ProviderForkThreadInput,
  ModelSelection,
  RuntimeMode,
  TrimmedNonEmptyString,
  NonNegativeInt,
  ThreadId,
  ProviderInterruptTurnInput,
  ProviderStopTaskInput,
  ProviderBackgroundTaskInput,
  ProviderSteerSubagentInput,
  ProviderRespondToRequestInput,
  ProviderRespondToUserInputInput,
  ProviderSendTurnInput,
  ProviderStartReviewInput,
  ProviderSteerTurnInput,
  ProviderSessionStartInput,
  ProviderStopSessionInput,
  ProviderStartOptions,
  ProviderKind,
  TurnId,
  type ProviderInstanceId,
  type ProviderRuntimeEvent,
  type ProviderSession,
} from "@moss/contracts";
import {
  isMossManagedCliAuthorized,
  isMossManagedCliInstance,
  mergeProviderStartOptions,
  providerStartOptionsFromInstance,
  withServerSelectedAgentProgram,
  type ResolvedProviderInstance,
  resolveModelSelectionInstanceId,
  resolveProviderInstance,
} from "@moss/shared/providerInstances";
import {
  providerSupportsAutoRuntimeMode,
  unsupportedAutoRuntimeModeMessage,
} from "@moss/shared/runtimeMode";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  PubSub,
  Schema,
  SchemaIssue,
  Scope,
  Stream,
} from "effect";
import { nonEmptyTrimmed } from "@moss/shared/text";
import { isCompactionCommandText } from "@moss/shared/contextCompaction";
import { computerApprovalGate } from "../../computer/ComputerApprovalGate.ts";
import { CodexTurnNotDispatchedError } from "../../codexErrorClassification.ts";

import {
  type ProviderAdapterError,
  ProviderAdapterProcessError,
  ProviderAdapterSessionClosedError,
  ProviderAdapterSessionNotFoundError,
  ProviderUnsupportedError,
  ProviderValidationError,
} from "../Errors.ts";
import type {
  ProviderAdapterShape,
  ProviderAdapterSessionStartInput,
  ProviderTurnDispatchOptions,
} from "../Services/ProviderAdapter.ts";
import { ProviderAdapterRegistry } from "../Services/ProviderAdapterRegistry.ts";
import { appendWidgetContextHint } from "../../mcpApps/modelContext.ts";
import { McpAppService } from "../../mcpApps/Services/McpAppService.ts";
import {
  ProviderService,
  type ProviderServiceShape,
  type SharedAccountSwitch,
  type ProviderRuntimeStopControlReceipt,
  type ProviderRuntimeStoppedTurn,
} from "../Services/ProviderService.ts";
import {
  MossLaunchPlan,
  type MossNormalizedSessionEvent,
  ProviderSubmitPermissionActionInput,
  type ProviderSubmitPermissionActionResult,
  McpAppResourceReadInput,
  MossSubscribeNormalizedSessionEventsInput,
  ProviderGetLaunchPlanInput,
  ProviderGetLaunchPlanResult,
  ProviderGetLoopLedgerDashboardSnapshotInput,
  ProviderGetLoopLedgerDashboardSnapshotResult,
} from "@moss/contracts";
import { normalizeProviderRuntimeEvents } from "../mossNormalizeEvent.ts";
import type { CodexAdapterShape } from "../Services/CodexAdapter.ts";
import type { CodexRegisteredRuntimeStopScope } from "../../codexAppServerManager.ts";
import type { ProviderPermissionActionContext } from "../Services/ProviderAdapter.ts";
import {
  uniqueCodexCredentialHomeIdentityPaths,
  readCodexCredentialFence,
  canonicalizeCodexHomeIdentityPath,
  type CodexCredentialScopeInput,
} from "../../codexHomeIdentity.ts";
import {
  codexStateBindingAccountFromSettings,
  codexStateBindingReference,
  makeCodexStateBindingAccess,
} from "../codexStateBinding.ts";
import {
  claudeStateBindingAccountFromSettings,
  claudeStateBindingReference,
  makeClaudeStateBindingAccess,
  readClaudeStateBinding,
  type ClaudeStateBindingOptions,
} from "../claudeStateBinding.ts";
import { readMossLoopLedgerDashboardSnapshot } from "../../../../../scripts/lib/moss-loop-ledger-snapshot.ts";
import { MOSS_RELATIVE_PATHS } from "@moss/shared/mossSourceLayout";
import {
  ProviderSessionDirectory,
  type ProviderRuntimeBinding,
  type ProviderSessionDirectoryWriteError,
} from "../Services/ProviderSessionDirectory.ts";
import { type EventNdjsonLogger, makeEventNdjsonLogger } from "./EventNdjsonLogger.ts";
import { PersistenceDecodeError } from "../../persistence/Errors.ts";
import {
  ProviderRuntimeEventRepository,
  type PersistedProviderRuntimeEvent,
} from "../../persistence/Services/ProviderRuntimeEvents.ts";
import {
  classifyTerminalTurnApplicability,
  isStartedTurnApplicable,
} from "../terminalTurnApplicability.ts";
import { makeProviderLifecycleCoordinator } from "../providerLifecycleCoordinator.ts";
import { makeKeyedLock } from "../keyedLock.ts";
import { carryProviderAttachmentPaths } from "../providerAttachmentPaths.ts";
import {
  observeProviderStartup,
  ProviderStartupLifecycle,
  startupPhaseDurations,
} from "../providerStartupLifecycle.ts";
import { settleConcurrentTeardowns } from "../settleConcurrentTeardowns.ts";
import {
  makeProviderRuntimeEventPumpHealthRegistry,
  runProviderRuntimeEventPump,
} from "../providerRuntimeEventPump.ts";
import {
  AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED,
  AGENT_GATEWAY_TURN_AUTHORITY_RETIRED,
} from "../../agentGateway/sessionLease.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { ServerConfig } from "../../config.ts";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery.ts";
import { resolveThreadExecutionWorkspace } from "../../threadExecutionWorkspace.ts";
import {
  readManagedCodexHomeAuthority,
  type ManagedCodexHomeAuthority,
} from "../../account/mossManagedHomeAuthority.ts";
import { ServerSecretStore } from "../../auth/Services/ServerSecretStore.ts";
import {
  codexSharedContinuationGeneration,
  codexSharedContinuationIdentityIsSafeMigration,
  parseCodexSharedContinuationIdentity,
  prepareProviderContinuationIdentity,
  prepareProviderContinuationIdentityForExplicitResume,
  prepareProviderContinuationIdentityForImport,
  providerContinuationIdentity,
} from "../continuationIdentity.ts";
import { MOSS_MANAGED_CLAUDE_PROVIDER_INSTANCE_ID } from "../claudeEnvironment.ts";
import { MOSS_MANAGED_OPENCODE_PROVIDER_INSTANCE_ID } from "../mossManagedOpenCodeEnvironment.ts";
import { MOSS_MANAGED_PI_PROVIDER_INSTANCE_ID } from "../mossManagedPiEnvironment.ts";
import { isMossManagedRelayInstanceId } from "../../account/managedRelayProviders.ts";
import { agentProgramsForServer, type AgentProgramOwnership } from "../agentProgramOwnership.ts";
import {
  isMossManagedProviderInstance,
  resolveUnifiedProviderEnvOverlayEffect,
} from "../unifiedProviderRouting.ts";
import { MossPayService, type MossPayServiceShape } from "../../account/Services/MossPayService.ts";
import {
  resolveClaudeManagedRoleModels,
  resolveLiveMossManagedAccountContext,
  resolveServerMossManagedModelSelection,
} from "../mossManagedModelResolution.ts";

// Devin and Grok report a cursor they cannot reload faithfully (missing native
// state, or created for other process-start model flags) as resume-state-unavailable.
const isStaleNativeSessionLoadError = (
  provider: ProviderKind,
  error: ProviderAdapterError,
): error is ProviderAdapterProcessError =>
  (provider === "devin" || provider === "grok") &&
  error instanceof ProviderAdapterProcessError &&
  error.reason === "resume-state-unavailable";

export interface ProviderServiceLiveOptions {
  readonly canonicalEventLogPath?: string;
  readonly canonicalEventLogger?: EventNdjsonLogger;
  readonly runtimeIdleStopMs?: number;
  /**
   * Without a configured idle time, idle runtimes stay warm and only the least recently used
   * beyond this many are stopped (default {@link DEFAULT_MAX_WARM_IDLE_RUNTIMES}).
   */
  readonly maxWarmIdleRuntimes?: number;
  /**
   * Program ownership of Codex and Claude, whose in-app updates move running sessions to the
   * new program once their turn ends. Defaults to this server's shared records.
   */
  readonly agentPrograms?: (provider: "codex" | "claudeAgent") => AgentProgramOwnership;
  /** Test/embedding override for the lossless runtime-event fan-out budget. */
  readonly runtimeEventBufferCapacity?: number;
  /** Production journal hook. The event must be durable before this effect returns. */
  readonly persistRuntimeEvent?: (
    event: ProviderRuntimeEvent,
  ) => Effect.Effect<PersistedProviderRuntimeEvent, unknown>;
  /** Durable fallback for events that can never be accepted by the canonical journal. */
  readonly quarantineRuntimeEvent?: (
    event: ProviderRuntimeEvent,
    cause: string,
  ) => Effect.Effect<void, unknown>;
  /** Test override for supervised event retry timing. */
  readonly runtimeEventRetryBaseDelayMs?: number;
  readonly runtimeEventRetryMaxDelayMs?: number;
  /** Test override for the wait before a failed background credential rotation is retried. */
  readonly proactiveGatewayRotationRetryDelayMs?: number;
  /** Bounded grace period for Codex terminal journaling after Stop/interrupt ACK. */
  readonly codexInterruptSettlementTimeoutMs?: number;
  /** Server-authoritative start gate. Omit only in isolated tests and embedded callers. */
  readonly providerIsEnabled?: (
    provider: ProviderKind,
  ) => Effect.Effect<boolean, ProviderValidationError>;
  /** Late-bound MossPayService lookup from runtimeServicesLayer to avoid a layer cycle with MossManagedProvider. */
  readonly getLiveMossPay?: () =>
    | Pick<MossPayServiceShape, "getQuota" | "getAccountTier">
    | undefined;
  /**
   * Moss plugin approval changes revoke sessions rooted at the plugin cwd when
   * a plugin approval is disabled. The registrar returns an unregister
   * callback that must run when the ProviderService scope closes.
   */
  readonly mossPluginApprovalChangeRegistrar?: (
    listener: (change: {
      readonly cwd: string;
      readonly pluginId: string;
      readonly enabled: boolean;
    }) => Promise<void>,
  ) => (() => void) | undefined;
}

// An idle provider runtime stays warm for as long as Moss runs, so coming back to a chat
// after a meeting never waits for its CLI to start again. Memory stays bounded by count: an
// idle Codex app-server is about 60 MB, and only the least recently used idle runtimes past
// this many are stopped. MOSS_PROVIDER_RUNTIME_IDLE_STOP_MS restores a time-based stop.
const DEFAULT_MAX_WARM_IDLE_RUNTIMES = 4;
const DEFAULT_PROVIDER_RUNTIME_IDLE_STOP_MS = 30 * 60 * 1000;
export const PROVIDER_RUNTIME_EVENT_BUFFER_CAPACITY = 2_048;
export const PROVIDER_RUNTIME_QUARANTINE_CAUSE_MAX_BYTES = 16 * 1024;
const configuredProviderRuntimeIdleStopMs = process.env.MOSS_PROVIDER_RUNTIME_IDLE_STOP_MS;
const PROVIDER_RUNTIME_IDLE_STOP_MS = Number.isFinite(Number(configuredProviderRuntimeIdleStopMs))
  ? Math.max(0, Number(configuredProviderRuntimeIdleStopMs))
  : DEFAULT_PROVIDER_RUNTIME_IDLE_STOP_MS;
const MAX_TARGETED_CHILD_INTERRUPT_TOMBSTONES = 16_384;
const PROVIDER_OPTIONS_FINGERPRINT_HMAC_SECRET = "provider-options-fingerprint-hmac-key";

function validateAutoRuntimeMode(
  operation: string,
  provider: ProviderSession["provider"],
  runtimeMode: ProviderSession["runtimeMode"],
) {
  return runtimeMode !== "auto" ||
    (Schema.is(ProviderKind)(provider) && providerSupportsAutoRuntimeMode(provider))
    ? Effect.void
    : Effect.fail(
        new ProviderValidationError({
          operation,
          issue: Schema.is(ProviderKind)(provider)
            ? unsupportedAutoRuntimeModeMessage(provider)
            : `Provider '${provider}' does not support Auto mode.`,
        }),
      );
}

export function summarizeProviderRuntimeQuarantineCause(cause: string): {
  readonly cause: string;
  readonly causeTruncated?: true;
  readonly causeOriginalBytes?: number;
  readonly causeSha256?: string;
} {
  const encoded = Buffer.from(cause, "utf8");
  if (encoded.byteLength <= PROVIDER_RUNTIME_QUARANTINE_CAUSE_MAX_BYTES) {
    return { cause };
  }
  let prefixEnd = PROVIDER_RUNTIME_QUARANTINE_CAUSE_MAX_BYTES;
  while (prefixEnd > 0 && ((encoded[prefixEnd] ?? 0) & 0xc0) === 0x80) {
    prefixEnd -= 1;
  }
  return {
    cause: encoded.subarray(0, prefixEnd).toString("utf8"),
    causeTruncated: true,
    causeOriginalBytes: encoded.byteLength,
    causeSha256: createHash("sha256").update(encoded).digest("hex"),
  };
}

const ProviderRollbackConversationInput = Schema.Struct({
  threadId: ThreadId,
  numTurns: NonNegativeInt,
});

const ClearSessionResumeCursorInput = Schema.Struct({
  threadId: ThreadId,
  preserveActiveRuntime: Schema.optional(Schema.Boolean),
});

const CompletePriorTranscriptBootstrapInput = Schema.Struct({
  threadId: ThreadId,
  expectedLifecycleGeneration: Schema.optional(TrimmedNonEmptyString),
});

const ImportExternalThreadInput = Schema.Struct({
  threadId: ThreadId,
  provider: Schema.Literals(["codex", "claudeAgent"]),
  externalThreadId: TrimmedNonEmptyString,
  sourceCwd: TrimmedNonEmptyString,
  cwd: Schema.optional(TrimmedNonEmptyString),
  modelSelection: ModelSelection,
  providerOptions: Schema.optional(ProviderStartOptions),
  runtimeMode: RuntimeMode,
});

type StopRuntimeSession = NonNullable<ProviderServiceShape["stopRuntimeSession"]>;
type StopRuntimeSessionInput = Parameters<StopRuntimeSession>[0];
type StopRuntimeSessionEffect = ReturnType<StopRuntimeSession>;
type ProviderInterruptionFence = {
  readonly settled: Promise<void>;
  readonly resolve: () => void;
  failure: string | null;
};
type TargetedChildInterruptTombstone = {
  readonly lifecycleGeneration: string | undefined;
  readonly state: "uncertain" | "confirmed";
};
type InteractionResponse =
  | { readonly kind: "approval"; readonly input: ProviderRespondToRequestInput }
  | { readonly kind: "userInput"; readonly input: ProviderRespondToUserInputInput };

/**
 * Hard deadlines for provider lifecycle calls. Every caller of these paths
 * holds a serialized resource (the per-thread lifecycle lock, an orchestration
 * command slot, or the provider command reactor's delivery lock), so an
 * unbounded adapter call is a process-wide stall, not a local one.
 *
 * The start deadline gives a cold start on a large Codex home room (measured at
 * a 30s handshake plus a 50s+ thread open on a slow network, which the former
 * 60s cut off), but it should end inside the turn-start delivery deadline
 * (ProviderCommandReactor's PROVIDER_COMMAND_EVENT_TIMEOUT), so the start's own
 * cleanup and error run first. When workspace preparation eats into that
 * budget the delivery deadline can still win; the reactor then fails the
 * unsent turn as the same plain, retryable start timeout.
 */
export const PROVIDER_START_SESSION_TIMEOUT = Duration.seconds(100);
const PROVIDER_STOP_SESSION_TIMEOUT = Duration.seconds(10);
// Long enough for a busy machine's process-tree helper to finish, short enough
// that the retry lands while the person is still reading the last reply.
const PROACTIVE_GATEWAY_ROTATION_RETRY_DELAY_MS = 5_000;

/** An adapter's own account of a pending start; a broken one never changes the outcome. */
function readPendingStartup(
  adapter: { readonly describePendingStartup?: (threadId: ThreadId) => string | undefined },
  threadId: ThreadId,
): string | undefined {
  try {
    const text = adapter.describePendingStartup?.(threadId)?.trim();
    return text ? text.slice(0, 400) : undefined;
  } catch {
    return undefined;
  }
}
const PRIOR_TRANSCRIPT_BOOTSTRAP_PENDING = "priorTranscriptBootstrapPending";

function toValidationError(
  operation: string,
  issue: string,
  cause?: unknown,
): ProviderValidationError {
  return new ProviderValidationError({
    operation,
    issue,
    ...(cause !== undefined ? { cause } : {}),
  });
}

const decodeInputOrValidationError = <S extends Schema.Top>(input: {
  readonly operation: string;
  readonly schema: S;
  readonly payload: unknown;
}) =>
  Schema.decodeUnknownEffect(input.schema)(input.payload).pipe(
    Effect.mapError(
      (schemaError) =>
        new ProviderValidationError({
          operation: input.operation,
          issue: SchemaIssue.makeFormatterDefault()(schemaError.issue),
          cause: schemaError,
        }),
    ),
  );

function toRuntimeStatus(session: ProviderSession): "starting" | "running" | "stopped" | "error" {
  if (session.status === "connecting") return "starting";
  if (session.status === "closed") return "stopped";
  return session.status === "error" ? "error" : "running";
}

function toRuntimePayloadFromSession(
  session: ProviderSession,
  credentialsFingerprintKey: Uint8Array,
  extra?: {
    readonly modelSelection?: unknown;
    readonly providerOptions?: unknown;
    readonly enableComputerControl?: boolean;
    readonly autoApproveMossTools?: boolean;
    /** Extra folders of a multi-folder project, so recovery restarts with the same grant. */
    readonly additionalDirectories?: ReadonlyArray<string>;
    readonly providerInstanceId?: string;
    readonly lastRuntimeEvent?: string;
    readonly lastRuntimeEventAt?: string;
    readonly lifecycleGeneration?: string;
    /**
     * Launch paths own the persisted launch options: when they carry no
     * providerOptions, the previous binding's options must be cleared instead
     * of surviving the runtime-payload merge, or recovery keeps starting the
     * thread with a home/credentials override the user already removed.
     */
    readonly launchOptionsAuthoritative?: boolean;
    readonly managedHomeAuthority?: ManagedCodexHomeAuthority | undefined;
  },
): Record<string, unknown> {
  const persistedProviderOptions =
    extra?.providerOptions !== undefined
      ? redactProviderOptionsForPersistence(extra.providerOptions)
      : undefined;
  const hasPersistableProviderOptions = Schema.is(ProviderStartOptions)(extra?.providerOptions);
  const stateBindingReference = hasPersistableProviderOptions
    ? codexStateBindingReference(extra.providerOptions.codex)
    : undefined;
  const claudeBindingReference = hasPersistableProviderOptions
    ? claudeStateBindingReference(extra.providerOptions.claudeAgent)
    : undefined;
  const credentialsFingerprint =
    hasPersistableProviderOptions && Schema.is(ProviderKind)(session.provider)
      ? credentialsFingerprintForProvider(
          session.provider,
          extra.providerOptions,
          credentialsFingerprintKey,
        )
      : undefined;
  const continuationIdentity =
    Schema.is(ProviderKind)(session.provider) &&
    (extra?.launchOptionsAuthoritative === true || extra?.providerOptions !== undefined)
      ? providerContinuationIdentity(
          session.provider,
          Schema.is(ProviderStartOptions)(extra?.providerOptions)
            ? extra.providerOptions
            : undefined,
          extra?.managedHomeAuthority,
        )
      : undefined;
  return {
    cwd: session.cwd ?? null,
    model: session.model ?? null,
    providerInstanceId: session.providerInstanceId ?? extra?.providerInstanceId ?? session.provider,
    activeTurnId: nonEmptyTrimmed(session.activeTurnId) ?? null,
    // `thread.session.set` types both as trimmed-non-empty-or-null, so a blank
    // provider string has to become an explicit "absent" rather than reaching
    // the schema as "".
    lastError: nonEmptyTrimmed(session.lastError) ?? null,
    ...(extra?.modelSelection !== undefined ? { modelSelection: extra.modelSelection } : {}),
    ...(persistedProviderOptions !== undefined
      ? { providerOptions: persistedProviderOptions }
      : extra?.launchOptionsAuthoritative
        ? { providerOptions: null }
        : {}),
    ...(stateBindingReference !== undefined
      ? { codexStateBindingReference: stateBindingReference }
      : extra?.launchOptionsAuthoritative
        ? { codexStateBindingReference: null }
        : {}),
    ...(claudeBindingReference !== undefined
      ? { claudeStateBindingReference: claudeBindingReference }
      : extra?.launchOptionsAuthoritative
        ? { claudeStateBindingReference: null }
        : {}),
    ...(hasPersistableProviderOptions
      ? { providerOptionsCredentialsFingerprint: credentialsFingerprint ?? null }
      : extra?.launchOptionsAuthoritative
        ? { providerOptionsCredentialsFingerprint: null }
        : {}),
    ...(continuationIdentity !== undefined
      ? { continuationIdentity }
      : extra?.launchOptionsAuthoritative
        ? { continuationIdentity: null }
        : {}),
    ...(extra?.launchOptionsAuthoritative ? { continuationResetRequested: null } : {}),
    ...(extra?.enableComputerControl !== undefined
      ? { enableComputerControl: extra.enableComputerControl }
      : {}),
    ...(extra?.autoApproveMossTools !== undefined
      ? { autoApproveMossTools: extra.autoApproveMossTools }
      : {}),
    ...(extra?.additionalDirectories !== undefined
      ? { additionalDirectories: [...extra.additionalDirectories] }
      : extra?.launchOptionsAuthoritative
        ? { additionalDirectories: null }
        : {}),
    ...(extra?.lastRuntimeEvent !== undefined ? { lastRuntimeEvent: extra.lastRuntimeEvent } : {}),
    ...(extra?.lastRuntimeEventAt !== undefined
      ? { lastRuntimeEventAt: extra.lastRuntimeEventAt }
      : {}),
    ...(extra?.lifecycleGeneration !== undefined
      ? { lifecycleGeneration: extra.lifecycleGeneration }
      : {}),
  };
}

function redactProviderOptionsForPersistence(value: unknown): unknown {
  if (!Schema.is(ProviderStartOptions)(value)) {
    return value;
  }
  const { credentialFence: _fence, ...codex } = (value.codex ?? {}) as NonNullable<
    ProviderStartOptions["codex"]
  > &
    CodexCredentialScopeInput;
  const { stateBinding: _claudeBinding, ...claudeAgent } = (value.claudeAgent ??
    {}) as ClaudeStateBindingOptions;
  return {
    ...value,
    ...(value.codex ? { codex: redactRuntimeEnvironment(codex) } : {}),
    ...(value.claudeAgent ? { claudeAgent: redactRuntimeEnvironment(claudeAgent) } : {}),
    ...(value.cursor ? { cursor: redactRuntimeEnvironment(value.cursor) } : {}),
    ...(value.devin ? { devin: redactRuntimeEnvironment(value.devin) } : {}),
    ...(value.antigravity ? { antigravity: redactRuntimeEnvironment(value.antigravity) } : {}),
    ...(value.grok ? { grok: redactRuntimeEnvironment(value.grok) } : {}),
    ...(value.droid ? { droid: redactRuntimeEnvironment(value.droid) } : {}),
    ...(value.opencode
      ? { opencode: withoutServerPassword(redactRuntimeEnvironment(value.opencode)) }
      : {}),
    ...(value.pi ? { pi: redactRuntimeEnvironment(value.pi) } : {}),
    ...(value.omp ? { omp: redactRuntimeEnvironment(value.omp) } : {}),
  } satisfies ProviderStartOptions;
}

function redactRuntimeEnvironment<T extends { readonly environment?: unknown }>(
  value: T,
): Omit<T, "environment"> & { readonly environment?: Record<string, never> } {
  if (!Object.hasOwn(value, "environment")) {
    return value as Omit<T, "environment"> & { readonly environment?: Record<string, never> };
  }
  return { ...value, environment: {} };
}

function withoutServerPassword<T extends { readonly serverPassword?: string | undefined }>(
  value: T,
): Omit<T, "serverPassword"> {
  const { serverPassword: _serverPassword, ...rest } = value;
  return rest;
}

function readPersistedModelSelection(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): ModelSelection | undefined {
  const raw = runtimePayloadRecord(runtimePayload).modelSelection;
  return Option.getOrUndefined(Schema.decodeUnknownOption(ModelSelection)(raw));
}

function codexTurnSettlementForEvent(
  event: ProviderRuntimeEvent,
): ProviderRuntimeStoppedTurn | undefined {
  if (
    event.provider !== "codex" ||
    event.turnId === undefined ||
    event.providerRefs?.providerParentThreadId !== undefined ||
    (event.type !== "turn.completed" && event.type !== "turn.aborted")
  )
    return undefined;
  const state = event.type === "turn.aborted" ? "interrupted" : event.payload?.state;
  if (
    state !== "completed" &&
    state !== "failed" &&
    state !== "interrupted" &&
    state !== "cancelled"
  )
    return undefined;
  return {
    turnId: event.turnId,
    lifecycleGeneration: event.lifecycleGeneration,
    state:
      state === "interrupted" || state === "cancelled"
        ? "interrupted"
        : state === "failed"
          ? "error"
          : "completed",
  };
}

function readCodexTurnSettlement(
  binding: ProviderRuntimeBinding | undefined,
): ProviderRuntimeStoppedTurn | undefined {
  if (binding?.provider !== "codex") return undefined;
  const receipt = runtimePayloadRecord(
    runtimePayloadRecord(binding.runtimePayload).codexTurnSettlement,
  );
  if (
    typeof receipt.turnId !== "string" ||
    receipt.turnId.length === 0 ||
    receipt.lifecycleGeneration !== binding.lifecycleGeneration ||
    (receipt.state !== "completed" && receipt.state !== "interrupted" && receipt.state !== "error")
  )
    return undefined;
  return {
    turnId: TurnId.makeUnsafe(receipt.turnId),
    lifecycleGeneration: binding.lifecycleGeneration,
    state: receipt.state,
  };
}

function readPersistedProviderOptions(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): ProviderStartOptions | undefined {
  const raw = runtimePayloadRecord(runtimePayload).providerOptions;
  return Option.getOrUndefined(Schema.decodeUnknownOption(ProviderStartOptions)(raw));
}

function readPersistedComputerControl(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): boolean {
  return runtimePayloadRecord(runtimePayload).enableComputerControl === true;
}

function readPersistedAutoApproveMossTools(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): boolean {
  return runtimePayloadRecord(runtimePayload).autoApproveMossTools === true;
}

function readPersistedAdditionalDirectories(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): ReadonlyArray<string> {
  const raw = runtimePayloadRecord(runtimePayload).additionalDirectories;
  return Array.isArray(raw)
    ? raw.filter((entry): entry is string => typeof entry === "string" && entry.length > 0)
    : [];
}

// Fingerprints the credential inputs that persistence strips (environment,
// server passwords) so resume decisions can notice account/credential changes
// without ever persisting the secrets themselves.
export function credentialsFingerprintForProvider(
  provider: ProviderKind,
  options: ProviderStartOptions | undefined,
  key: Uint8Array,
): string | undefined {
  const providerKey = provider === "kilo" ? "opencode" : provider;
  const providerOptions = (options as unknown as Record<string, unknown> | undefined)?.[
    providerKey
  ];
  if (!providerOptions || typeof providerOptions !== "object") {
    return undefined;
  }
  const environment = "environment" in providerOptions ? providerOptions.environment : undefined;
  const serverPassword =
    "serverPassword" in providerOptions ? providerOptions.serverPassword : undefined;
  const environmentEntries =
    environment && typeof environment === "object" && !Array.isArray(environment)
      ? Object.entries(environment as Record<string, unknown>).toSorted(([left], [right]) =>
          left.localeCompare(right),
        )
      : [];
  const password = typeof serverPassword === "string" && serverPassword ? serverPassword : null;
  if (environmentEntries.length === 0 && password === null) {
    return undefined;
  }
  return createHmac("sha256", key)
    .update(JSON.stringify({ environment: environmentEntries, serverPassword: password }))
    .digest("hex");
}

function readPersistedCredentialsFingerprint(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  if (!runtimePayload || typeof runtimePayload !== "object" || Array.isArray(runtimePayload)) {
    return undefined;
  }
  const raw =
    "providerOptionsCredentialsFingerprint" in runtimePayload
      ? runtimePayload.providerOptionsCredentialsFingerprint
      : undefined;
  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

function readPersistedContinuationIdentity(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  const raw = runtimePayloadRecord(runtimePayload).continuationIdentity;
  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

function readPersistedContinuationResetRequested(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): boolean {
  return runtimePayloadRecord(runtimePayload).continuationResetRequested === true;
}

// Claude launch options that only change how the runtime behaves. They never
// decide which native session store or account owns a resume cursor, so
// changing one in Settings (Artifacts, for example) must keep existing threads
// resumable. Home, binary, and environment still have to match.
function continuationOwningProviderOptions(
  provider: ProviderKind,
  options: ProviderStartOptions | undefined,
): unknown {
  if (provider !== "claudeAgent" || options?.claudeAgent === undefined) {
    const providerKey = provider === "kilo" ? "opencode" : provider;
    return (options as unknown as Record<string, unknown> | undefined)?.[providerKey];
  }
  const {
    enableArtifacts: _enableArtifacts,
    maxThinkingTokens: _maxThinkingTokens,
    permissionMode: _permissionMode,
    ...owning
  } = options.claudeAgent;
  return Object.keys(owning).length > 0 ? owning : undefined;
}

function continuationOwningOptionsEqual(
  provider: ProviderKind,
  persisted: ProviderStartOptions | undefined,
  current: ProviderStartOptions | undefined,
): boolean {
  return isDeepStrictEqual(
    continuationOwningProviderOptions(
      provider,
      redactProviderOptionsForPersistence(persisted) as ProviderStartOptions | undefined,
    ),
    continuationOwningProviderOptions(
      provider,
      redactProviderOptionsForPersistence(current) as ProviderStartOptions | undefined,
    ),
  );
}

function providerStartOptionsEqualForProvider(
  provider: ProviderKind,
  credentialsFingerprintKey: Uint8Array,
  persisted: {
    readonly options: ProviderStartOptions | undefined;
    readonly credentialsFingerprint: string | undefined;
  },
  current: ProviderStartOptions | undefined,
): boolean {
  return (
    continuationOwningOptionsEqual(provider, persisted.options, current) &&
    persisted.credentialsFingerprint ===
      credentialsFingerprintForProvider(provider, current, credentialsFingerprintKey)
  );
}

function providerUsesProtectedNativeContinuation(provider: string): boolean {
  return provider === "codex" || provider === "claudeAgent";
}

function persistedLaunchMatchesExactly(input: {
  readonly binding: ProviderRuntimeBinding;
  readonly provider: ProviderKind;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerOptions: ProviderStartOptions | undefined;
  readonly credentialsFingerprintKey: Uint8Array;
}): boolean {
  if (
    input.binding.provider !== input.provider ||
    providerInstanceIdFromBinding(input.binding) !== input.providerInstanceId
  ) {
    return false;
  }
  const persistedOptions = readPersistedProviderOptions(input.binding.runtimePayload);
  // A Moss gateway token refreshes about hourly and sits in this fingerprint, so
  // comparing it would strand a Claude thread and silently restart the others
  // without their history. Threads are not scoped to an account here, and Codex
  // already resumes across account overlays.
  if (
    input.providerInstanceId === MOSS_MANAGED_CLAUDE_PROVIDER_INSTANCE_ID ||
    input.providerInstanceId === MOSS_MANAGED_OPENCODE_PROVIDER_INSTANCE_ID ||
    input.providerInstanceId === MOSS_MANAGED_PI_PROVIDER_INSTANCE_ID ||
    isMossManagedRelayInstanceId(input.providerInstanceId)
  ) {
    return continuationOwningOptionsEqual(input.provider, persistedOptions, input.providerOptions);
  }
  return providerStartOptionsEqualForProvider(
    input.provider,
    input.credentialsFingerprintKey,
    {
      options: persistedOptions,
      credentialsFingerprint: readPersistedCredentialsFingerprint(input.binding.runtimePayload),
    },
    input.providerOptions,
  );
}

function persistedContinuationMatchesLaunch(input: {
  readonly binding: ProviderRuntimeBinding;
  readonly provider: ProviderKind;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerOptions: ProviderStartOptions | undefined;
  readonly credentialsFingerprintKey: Uint8Array;
  readonly currentIdentity: string | undefined;
}): boolean {
  if (input.binding.provider !== input.provider) {
    return false;
  }
  const persistedIdentity = readPersistedContinuationIdentity(input.binding.runtimePayload);
  if (persistedIdentity !== undefined) {
    if (persistedIdentity === input.currentIdentity) {
      return (
        input.provider !== "claudeAgent" ||
        readClaudeStateBinding(input.providerOptions?.claudeAgent) !== undefined ||
        persistedLaunchMatchesExactly(input)
      );
    }
    return (
      input.provider === "codex" &&
      codexSharedContinuationIdentityIsSafeMigration({
        persistedIdentity,
        currentIdentity: input.currentIdentity,
      })
    );
  }
  if (
    input.provider === "codex" &&
    parseCodexSharedContinuationIdentity(input.currentIdentity) !== undefined
  ) {
    return false;
  }
  return persistedLaunchMatchesExactly(input);
}

function prepareContinuationIdentityForCompatibility(input: {
  readonly operation: string;
  readonly provider: ProviderKind;
  readonly providerOptions: ProviderStartOptions | undefined;
  readonly persistedIdentity: string | undefined;
  readonly explicitResume?: boolean;
  readonly readManagedHomeAuthority?: () => Promise<ManagedCodexHomeAuthority | undefined>;
}) {
  return Effect.tryPromise({
    try: async () => {
      const authority = await input.readManagedHomeAuthority?.();
      return input.explicitResume
        ? prepareProviderContinuationIdentityForExplicitResume(
            input.provider,
            input.providerOptions,
            authority,
          )
        : prepareProviderContinuationIdentity(
            input.provider,
            input.providerOptions,
            input.persistedIdentity,
            authority,
          );
    },
    catch: (cause) =>
      toValidationError(
        input.operation,
        cause instanceof Error
          ? cause.message
          : "Provider continuation storage could not be prepared safely.",
        cause,
      ),
  });
}

function incompatibleContinuationMessage(input: {
  readonly threadId: ThreadId;
  readonly previousProvider: string;
  readonly previousInstanceId: string;
  readonly nextProvider: ProviderKind;
  readonly nextInstanceId: string;
}): string {
  return `Cannot continue thread '${input.threadId}' from provider instance '${input.previousInstanceId}' (${input.previousProvider}) with '${input.nextInstanceId}' (${input.nextProvider}) because their native session storage is incompatible. Start a new thread or restore the original provider home.`;
}

function readPersistedProviderInstanceId(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  if (!runtimePayload || typeof runtimePayload !== "object" || Array.isArray(runtimePayload)) {
    return undefined;
  }
  const raw =
    "providerInstanceId" in runtimePayload ? runtimePayload.providerInstanceId : undefined;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : undefined;
}

// getBinding materializes the driver-default instance id onto legacy rows, and
// default-instance sessions persist the default id in their payload. Only a
// NON-default id (or an instance-routed model selection) proves an explicit
// instance binding; everything else must keep seeding launches with the
// binding's persisted provider options.
function bindingHasExplicitProviderInstance(input: {
  readonly binding: ProviderRuntimeBinding;
  readonly persistedPayloadProviderInstanceId: string | undefined;
  readonly persistedModelSelection: ModelSelection | undefined;
}): boolean {
  const defaultId = defaultInstanceIdForDriver(input.binding.provider);
  return (
    (input.binding.providerInstanceId !== undefined &&
      input.binding.providerInstanceId !== defaultId) ||
    (input.persistedPayloadProviderInstanceId !== undefined &&
      input.persistedPayloadProviderInstanceId !== defaultId) ||
    (input.persistedModelSelection !== undefined &&
      resolveModelSelectionInstanceId(input.persistedModelSelection) !== input.binding.provider)
  );
}

function providerInstanceIdFromBinding(binding: ProviderRuntimeBinding): ProviderInstanceId {
  const persistedModelSelection = readPersistedModelSelection(binding.runtimePayload);
  return (
    binding.providerInstanceId ??
    readPersistedProviderInstanceId(binding.runtimePayload) ??
    (persistedModelSelection
      ? resolveModelSelectionInstanceId(persistedModelSelection)
      : binding.provider)
  );
}

function readPersistedCwd(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  const rawCwd = runtimePayloadRecord(runtimePayload).cwd;
  if (typeof rawCwd !== "string") return undefined;
  const trimmed = rawCwd.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function modelSelectionForInstance(
  modelSelection: ModelSelection | undefined,
  instance: ResolvedProviderInstance,
): ModelSelection | undefined {
  return modelSelectionForRoute(modelSelection, instance.driver, instance.instanceId);
}

function modelSelectionForRoute(
  modelSelection: ModelSelection | undefined,
  provider: ProviderKind,
  providerInstanceId: string,
): ModelSelection | undefined {
  if (modelSelection === undefined) {
    return undefined;
  }
  const shouldPreserveOptions = modelSelection.provider === provider;
  const { options: _options, ...modelSelectionWithoutOptions } = modelSelection;
  return {
    ...(shouldPreserveOptions ? modelSelection : modelSelectionWithoutOptions),
    provider,
    instanceId: providerInstanceId,
  } as ModelSelection;
}

function sessionMatchesProviderInstance(
  session: ProviderSession,
  providerInstanceId: string,
  persistedProviderInstanceId?: string | undefined,
): boolean {
  const sessionProviderInstanceId = session.providerInstanceId ?? persistedProviderInstanceId;
  return (
    sessionProviderInstanceId === providerInstanceId ||
    (sessionProviderInstanceId === undefined && providerInstanceId === session.provider)
  );
}

function providerKindConstraint(provider: string): {
  readonly provider?: ProviderKind | undefined;
} {
  return Schema.is(ProviderKind)(provider) ? { provider } : {};
}

function validateModelSelectionMatchesRoute(input: {
  readonly operation: string;
  readonly modelSelection?: ModelSelection | undefined;
  readonly provider: ProviderKind;
  readonly providerInstanceId: string;
}): ProviderValidationError | undefined {
  const selection = input.modelSelection;
  if (!selection) {
    return undefined;
  }
  if (selection.instanceId !== undefined) {
    if (selection.instanceId !== input.providerInstanceId) {
      return toValidationError(
        input.operation,
        `Model selection instance '${selection.instanceId}' does not match routed provider instance '${input.providerInstanceId}'.`,
      );
    }
    return undefined;
  }
  if (selection.provider !== input.provider) {
    return toValidationError(
      input.operation,
      `Model selection provider '${selection.provider}' does not match routed provider '${input.provider}'.`,
    );
  }
  return undefined;
}

function runtimePayloadRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function runtimeEventRetiredGatewayTurnAuthority(event: ProviderRuntimeEvent): boolean {
  return runtimePayloadRecord(event.raw?.payload)[AGENT_GATEWAY_TURN_AUTHORITY_RETIRED] === true;
}

function runtimeStopControlReceipt(value: unknown): ProviderRuntimeStopControlReceipt | undefined {
  const raw = runtimePayloadRecord(runtimePayloadRecord(value).providerStopControlReceipt);
  if (
    typeof raw.controlRequestId !== "string" ||
    raw.controlRequestId.length === 0 ||
    !(
      raw.observedLifecycleGeneration === null ||
      typeof raw.observedLifecycleGeneration === "string"
    ) ||
    !(raw.turnId === null || typeof raw.turnId === "string") ||
    !(raw.providerThreadId === undefined || typeof raw.providerThreadId === "string") ||
    !(
      raw.retiredLifecycleGeneration === undefined ||
      typeof raw.retiredLifecycleGeneration === "string"
    )
  )
    return undefined;
  return {
    controlRequestId: raw.controlRequestId,
    observedLifecycleGeneration: raw.observedLifecycleGeneration,
    turnId: raw.turnId === null ? null : TurnId.makeUnsafe(raw.turnId),
    ...(raw.providerThreadId !== undefined ? { providerThreadId: raw.providerThreadId } : {}),
    ...(raw.retiredLifecycleGeneration !== undefined
      ? { retiredLifecycleGeneration: raw.retiredLifecycleGeneration }
      : {}),
  };
}

function runtimeActiveTurnId(value: unknown): string | undefined {
  const activeTurnId = runtimePayloadRecord(value).activeTurnId;
  return typeof activeTurnId === "string" ? activeTurnId : undefined;
}

function hasResumeCursor(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/**
 * True for events that settle a turn/session lifecycle (as opposed to stream
 * or item-level events). Terminal events are the only stale-generation events
 * that may still be processed: they are the sole signal that can settle a
 * thread whose runtime died after its lifecycle generation was rotated away.
 *
 * Keep this predicate strictly about lifecycle: it also drives
 * `runtimeStatusForEvent` and resume-cursor decisions, so interaction
 * resolutions must never be folded in here (see `isStaleSettlingRuntimeEvent`).
 */
function isTerminalRuntimeEvent(event: ProviderRuntimeEvent): boolean {
  return (
    event.type === "turn.completed" ||
    event.type === "turn.aborted" ||
    event.type === "session.exited" ||
    event.type === "runtime.error"
  );
}

/**
 * True for events that settle a durable pending interaction (an approval or an
 * AskUserQuestion user-input request). These are not lifecycle events, but
 * like terminal events they are the only signal that can cleanly close a row
 * the projection would otherwise leave `pending` forever.
 */
function isInteractionResolutionRuntimeEvent(event: ProviderRuntimeEvent): boolean {
  return event.type === "user-input.resolved" || event.type === "request.resolved";
}

/**
 * Events allowed through the stale-generation gate. Terminal events settle the
 * turn/session; interaction resolutions settle the pending approval/user-input
 * rows that a dying runtime cancels during teardown.
 */
function isStaleSettlingRuntimeEvent(event: ProviderRuntimeEvent): boolean {
  return isTerminalRuntimeEvent(event) || isInteractionResolutionRuntimeEvent(event);
}

// Subagent-scoped events name the parent thread but belong to a child thread
// (the child identity rides in providerRefs).
function isSubagentChildRuntimeEvent(event: ProviderRuntimeEvent): boolean {
  const providerThreadId = event.providerRefs?.providerThreadId;
  const providerParentThreadId = event.providerRefs?.providerParentThreadId;
  return (
    providerThreadId !== undefined &&
    providerParentThreadId !== undefined &&
    providerThreadId !== providerParentThreadId
  );
}

function runtimeStatusForEvent(
  event: ProviderRuntimeEvent,
  activeTurnId?: unknown,
): "running" | "stopped" | "error" {
  switch (event.type) {
    case "session.state.changed":
      if (event.payload.state === "stopped") return "stopped";
      return event.payload.state === "error" ? "error" : "running";
    case "thread.state.changed":
      if (event.payload.state === "error") return "error";
      if (event.payload.state === "archived" || event.payload.state === "closed") return "stopped";
      return event.payload.state === "compacted" &&
        event.turnId === undefined &&
        activeTurnId == null
        ? "stopped"
        : "running";
    case "session.exited":
    case "turn.completed":
    case "turn.aborted":
      // A completed turn can still carry a resume cursor, but it must not keep
      // the desktop app treating the provider process as active after restart.
      return "stopped";
    case "runtime.error":
      return "error";
    default:
      return "running";
  }
}

function shouldRefreshResumeCursorForEvent(event: ProviderRuntimeEvent): boolean {
  return (
    event.type === "thread.started" ||
    event.type === "model.rerouted" ||
    (event.type === "thread.state.changed" &&
      event.payload.state === "compacted" &&
      event.turnId === undefined) ||
    event.type === "turn.tasks.updated" ||
    event.type === "turn.completed" ||
    event.type === "turn.aborted"
  );
}

function runtimeLastErrorForEvent(event: ProviderRuntimeEvent): string | null | undefined {
  // A blank message must not degrade to `null`: null means "clear the error",
  // which would erase the very failure being reported. Fall back to an honest
  // constant instead.
  if (event.type === "runtime.error")
    return nonEmptyTrimmed(event.payload.message) ?? "Provider runtime reported an error.";
  if (event.type === "session.state.changed")
    return event.payload.state === "error"
      ? (nonEmptyTrimmed(event.payload.reason) ?? "Session error")
      : null;
  if (event.type === "thread.state.changed")
    return event.payload.state === "error" ? "Thread error" : null;
  return event.type === "turn.started" ||
    event.type === "turn.completed" ||
    event.type === "turn.aborted" ||
    event.type === "session.exited"
    ? null
    : undefined;
}

// ── Moss managed-channel helpers (ported) ─────────────────────────────────

const CODEX_ACCOUNT_RUNTIME_LIFECYCLE_GENERATION_KEY = "codexAccountRuntimeLifecycleGeneration";
const CODEX_ACCOUNT_RUNTIME_STOP_MARKER_KEY = "codexAccountRuntimeStopMarker";

interface CodexAccountRuntimeStopMarker {
  readonly lifecycleGeneration: string;
  readonly accountIdentity?: string;
  readonly privateHomeIdentity?: string;
  readonly homeIdentities?: readonly string[];
  readonly runtimeGeneration?: string;
  readonly stoppedAt: string;
}

function normalizedRuntimeGeneration(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function readPersistedCodexRuntimeGeneration(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  const codexOptions = readPersistedProviderOptions(runtimePayload)?.codex;
  if (!codexOptions || typeof codexOptions !== "object") {
    return undefined;
  }
  return normalizedRuntimeGeneration(
    "runtimeGeneration" in codexOptions ? codexOptions.runtimeGeneration : undefined,
  );
}

function readPersistedProviderRuntimeSessionId(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): RuntimeSessionId | undefined {
  const raw = runtimePayloadRecord(runtimePayload).providerRuntimeSessionId;
  return Schema.is(RuntimeSessionId)(raw) ? raw : undefined;
}

function readPersistedMossLaunchPlan(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): MossLaunchPlan | null {
  const raw = runtimePayloadRecord(runtimePayload).mossLaunchPlan;
  return Schema.is(MossLaunchPlan)(raw) ? raw : null;
}

function readPersistedMossLaunchPlanHash(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | null {
  const raw = runtimePayloadRecord(runtimePayload).mossLaunchPlanHash;
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asUnknownRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function codexHomeIdentitiesForLaunch(
  provider: ProviderKind,
  providerOptions: ProviderStartOptions | undefined,
): readonly string[] | undefined {
  if (provider !== "codex") {
    return undefined;
  }
  return uniqueCodexCredentialHomeIdentityPaths(providerOptions?.codex);
}

function codexHomeIdentitiesOverlap(left: readonly string[], right: readonly string[]): boolean {
  return left.some((identity) => right.includes(identity));
}

function codexAccountIdentityForLaunch(
  provider: ProviderKind,
  providerOptions: ProviderStartOptions | undefined,
): string | undefined {
  const homeIdentities = codexHomeIdentitiesForLaunch(provider, providerOptions);
  if (homeIdentities === undefined) {
    return undefined;
  }
  const options = providerOptions?.codex;
  const accountId = options?.accountId?.trim() || "<default-account>";
  return JSON.stringify([homeIdentities, accountId]);
}

function readCodexAccountRuntimeLifecycleGeneration(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): string | undefined {
  const value =
    runtimePayloadRecord(runtimePayload)[CODEX_ACCOUNT_RUNTIME_LIFECYCLE_GENERATION_KEY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readCodexAccountRuntimeStopMarker(
  runtimePayload: ProviderRuntimeBinding["runtimePayload"],
): CodexAccountRuntimeStopMarker | undefined {
  const value = runtimePayloadRecord(runtimePayload)[CODEX_ACCOUNT_RUNTIME_STOP_MARKER_KEY];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const marker = value as Record<string, unknown>;
  if (typeof marker.lifecycleGeneration !== "string" || marker.lifecycleGeneration.length === 0) {
    return undefined;
  }
  if (typeof marker.stoppedAt !== "string" || marker.stoppedAt.length === 0) {
    return undefined;
  }
  const runtimeGeneration = normalizedRuntimeGeneration(marker.runtimeGeneration);
  const accountIdentity =
    typeof marker.accountIdentity === "string" && marker.accountIdentity.length > 0
      ? marker.accountIdentity
      : undefined;
  const privateHomeIdentity =
    typeof marker.privateHomeIdentity === "string" && marker.privateHomeIdentity.length > 0
      ? marker.privateHomeIdentity
      : undefined;
  const homeIdentities = Array.isArray(marker.homeIdentities)
    ? marker.homeIdentities.filter(
        (identity): identity is string => typeof identity === "string" && identity.length > 0,
      )
    : undefined;
  return {
    lifecycleGeneration: marker.lifecycleGeneration,
    ...(accountIdentity ? { accountIdentity } : {}),
    ...(privateHomeIdentity ? { privateHomeIdentity } : {}),
    ...(homeIdentities && homeIdentities.length > 0 ? { homeIdentities } : {}),
    ...(runtimeGeneration ? { runtimeGeneration } : {}),
    stoppedAt: marker.stoppedAt,
  };
}

function unsupportedPermissionActionResult(
  input: ProviderSubmitPermissionActionInput,
  message: string,
): ProviderSubmitPermissionActionResult {
  return {
    threadId: input.threadId,
    sessionId: input.sessionId,
    normalizedEventId: input.normalizedEventId,
    intent: input.intent,
    status: "unsupported",
    message,
  };
}

type PermissionActionContextResolution =
  | {
      readonly _tag: "resolved";
      readonly context: ProviderPermissionActionContext;
    }
  | {
      readonly _tag: "unsupported";
      readonly result: ProviderSubmitPermissionActionResult;
    };

function resolvePermissionActionContext(
  input: ProviderSubmitPermissionActionInput,
  normalizedEvents: ReadonlyArray<MossNormalizedSessionEvent>,
): PermissionActionContextResolution {
  const normalizedEvent = normalizedEvents.find(
    (event) => event.eventId === input.normalizedEventId,
  );
  if (!normalizedEvent) {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `No normalized permission event found for '${input.normalizedEventId}'.`,
      ),
    };
  }

  if (normalizedEvent.threadId !== input.threadId) {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `Normalized event '${input.normalizedEventId}' belongs to another thread.`,
      ),
    };
  }

  if (normalizedEvent.sessionId !== input.sessionId) {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `Normalized event '${input.normalizedEventId}' belongs to another session.`,
      ),
    };
  }

  if (normalizedEvent.type !== "permission-request") {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `Normalized event '${input.normalizedEventId}' is not a permission request.`,
      ),
    };
  }

  const payload = asUnknownRecord(normalizedEvent.payload);
  if (payload.status !== "pending") {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `Normalized permission event '${input.normalizedEventId}' is not pending.`,
      ),
    };
  }

  const requestId = readTrimmedString(payload.requestId);
  const requestType = readTrimmedString(payload.requestType);
  if (!requestId || !requestType) {
    return {
      _tag: "unsupported",
      result: unsupportedPermissionActionResult(
        input,
        `Normalized permission event '${input.normalizedEventId}' is missing request metadata.`,
      ),
    };
  }

  return {
    _tag: "resolved",
    context: {
      input,
      intent: input.intent,
      normalizedEvent,
      requestId: RuntimeRequestId.makeUnsafe(requestId),
      requestType,
      rawEventId: normalizedEvent.rawEventId,
    },
  };
}

function resolveMossRepoRoot(startDirectory = process.cwd()): string {
  let current = startDirectory;

  while (true) {
    if (existsSync(join(current, MOSS_RELATIVE_PATHS.missionFile))) {
      return current;
    }

    const parent = dirname(current);
    if (parent === current) {
      return startDirectory;
    }
    current = parent;
  }
}

const makeProviderService = (options?: ProviderServiceLiveOptions) =>
  Effect.gen(function* () {
    const canonicalEventLogger =
      options?.canonicalEventLogger ??
      (options?.canonicalEventLogPath !== undefined
        ? yield* makeEventNdjsonLogger(options.canonicalEventLogPath, {
            stream: "canonical",
          })
        : undefined);

    const registry = yield* ProviderAdapterRegistry;
    const directory = yield* ProviderSessionDirectory;
    const serverSettings = yield* ServerSettingsService;
    const directMossPay = Option.getOrUndefined(yield* Effect.serviceOption(MossPayService));
    const currentMossPay = () => directMossPay ?? options?.getLiveMossPay?.();
    // Interactive connectors: binds widget calls on every provider's MCP rows (optional in tests).
    const mcpApps = Option.getOrUndefined(yield* Effect.serviceOption(McpAppService));
    const serverConfig = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));
    const workspaceQuery = Option.getOrUndefined(
      yield* Effect.serviceOption(ProjectionSnapshotQuery),
    );
    const readManagedHomeAuthority = (options: ProviderStartOptions | undefined) =>
      serverConfig
        ? readManagedCodexHomeAuthority({
            stateDir: serverConfig.stateDir,
            readSettings: () => Effect.runPromise(serverSettings.getSettings),
            readSettingsSync: () => Effect.runSync(serverSettings.getSettings),
            input: { ...options?.codex, env: { ...process.env, ...options?.codex?.environment } },
          })
        : Promise.resolve(undefined);
    const secretStore = yield* ServerSecretStore;
    const credentialsFingerprintKey = yield* secretStore.getOrCreateRandom(
      PROVIDER_OPTIONS_FINGERPRINT_HMAC_SECRET,
      32,
    );
    const codexStateBindings = serverConfig
      ? yield* makeCodexStateBindingAccess({
          stateDir: serverConfig.stateDir,
          runtimeHomePath: serverConfig.baseDir,
          readAccount: (instanceId) =>
            codexStateBindingAccountFromSettings(
              Effect.runSync(serverSettings.getSettings),
              instanceId,
            ),
        })
      : undefined;
    const claudeStateBindings = serverConfig
      ? yield* makeClaudeStateBindingAccess({
          stateDir: serverConfig.stateDir,
          readAccount: (instanceId) =>
            claudeStateBindingAccountFromSettings(
              Effect.runSync(serverSettings.getSettings),
              instanceId,
            ),
        })
      : undefined;
    const claudeBindingRequest = (binding: ProviderRuntimeBinding | undefined) => {
      if (!binding || binding.provider !== "claudeAgent") return undefined;
      const reference = runtimePayloadRecord(binding.runtimePayload).claudeStateBindingReference;
      if (reference === undefined || reference === null) return undefined;
      if (typeof reference !== "string" || !reference)
        throw new Error("Claude 对话的账户绑定不完整，请保留原历史并重新打开对话。");
      return {
        providerInstanceId: providerInstanceIdFromBinding(binding),
        reference,
        expectedReference: reference,
      };
    };
    const codexBindingRequest = (binding: ProviderRuntimeBinding | undefined) => {
      if (!binding || binding.provider !== "codex") return undefined;
      const reference = runtimePayloadRecord(binding.runtimePayload).codexStateBindingReference;
      if (reference === undefined || reference === null) return undefined;
      const accountId = readPersistedProviderOptions(binding.runtimePayload)?.codex?.accountId;
      if (typeof reference !== "string" || !accountId) {
        throw new Error("Codex 对话的账户绑定不完整，请保留原历史并重新打开对话。");
      }
      return {
        providerInstanceId:
          binding.providerInstanceId ??
          readPersistedProviderInstanceId(binding.runtimePayload) ??
          binding.provider,
        accountId,
        reference,
        expectedReference: reference,
      };
    };
    const getAdapterForInstance = (
      instance: ResolvedProviderInstance,
      options?: { readonly allowDisabled?: boolean },
    ) =>
      registry.getByInstance
        ? registry.getByInstance(instance.instanceId, options)
        : registry.getByProvider(instance.driver);
    const getAdapterForBinding = (
      binding: ProviderRuntimeBinding,
      options?: { readonly allowDisabled?: boolean },
    ) => {
      const provider = Schema.is(ProviderKind)(binding.provider) ? binding.provider : undefined;
      if (registry.getByInstance) {
        return registry.getByInstance(providerInstanceIdFromBinding(binding), options).pipe(
          Effect.flatMap((adapter) =>
            provider && adapter.provider !== provider
              ? registry.getByProvider(provider)
              : Effect.succeed(adapter),
          ),
          Effect.catch(() =>
            provider
              ? registry.getByProvider(provider)
              : Effect.fail(new ProviderUnsupportedError({ provider: binding.provider })),
          ),
        );
      }
      return provider
        ? registry.getByProvider(provider)
        : Effect.fail(new ProviderUnsupportedError({ provider: binding.provider }));
    };
    const sessionWithPersistedProviderInstance = (
      session: ProviderSession,
    ): Effect.Effect<ProviderSession> =>
      Effect.gen(function* () {
        if (session.providerInstanceId !== undefined) return session;
        const binding = Option.getOrUndefined(
          yield* directory
            .getBinding(session.threadId)
            .pipe(Effect.orElseSucceed(() => Option.none<ProviderRuntimeBinding>())),
        );
        return {
          ...session,
          providerInstanceId:
            binding?.provider === session.provider
              ? providerInstanceIdFromBinding(binding)
              : session.provider,
        };
      });
    type ResolvedProviderSessionStartInput = ProviderSessionStartInput & {
      readonly provider: ProviderKind;
    };
    const startAdapterWithStaleSessionFallback = (
      adapter: ProviderAdapterShape<ProviderAdapterError>,
      startInput: ResolvedProviderSessionStartInput,
      startSession = adapter.startSession,
      allowFreshStart = true,
    ) =>
      startSession(startInput).pipe(
        Effect.map((session) => ({ session, staleSessionFallbackOccurred: false })),
        Effect.catchIf(
          (error) =>
            allowFreshStart &&
            hasResumeCursor(startInput.resumeCursor) &&
            isStaleNativeSessionLoadError(startInput.provider, error),
          (error) =>
            adapter.hasSession(startInput.threadId).pipe(
              Effect.flatMap((hasLiveSession) => {
                if (hasLiveSession) {
                  return Effect.fail(error);
                }
                const { resumeCursor: _staleResumeCursor, ...freshStartInput } = startInput;
                return adapter
                  .startSession(freshStartInput)
                  .pipe(Effect.map((session) => ({ session, staleSessionFallbackOccurred: true })));
              }),
            ),
        ),
      );
    const ensureProviderEnabled = (provider: ProviderKind, operation: string) =>
      options?.providerIsEnabled
        ? options.providerIsEnabled(provider).pipe(
            Effect.flatMap((enabled) =>
              enabled
                ? Effect.void
                : Effect.fail(
                    new ProviderValidationError({
                      operation,
                      issue: `${provider} is disabled in Settings > Providers.`,
                    }),
                  ),
            ),
          )
        : Effect.void;
    const textBatchFlushers = new Map<ProviderKind, (threadId?: ThreadId) => Effect.Effect<void>>();
    const flushRuntimeText = (threadId?: ThreadId) =>
      Effect.suspend(() =>
        Effect.forEach(Array.from(textBatchFlushers.values()), (flush) => flush(threadId), {
          discard: true,
        }),
      );
    const lifecycleCoordinator = makeProviderLifecycleCoordinator();
    const lifecycle: typeof lifecycleCoordinator = {
      ...lifecycleCoordinator,
      // The existing prepare hook runs under the lifecycle lock while the old
      // generation is still current. Accepted text must not become stale here.
      run: (threadId, operation, prepare, onLockTimeout) =>
        lifecycleCoordinator.run(
          threadId,
          operation,
          (prepare ?? Effect.void).pipe(Effect.andThen(flushRuntimeText(threadId))),
          onLockTimeout,
        ),
    };
    for (const binding of yield* directory.listBindings()) {
      if (binding.lifecycleGeneration !== undefined) {
        lifecycle.adoptCurrent(binding.threadId, binding.lifecycleGeneration);
      }
    }
    const runtimeEventBufferCapacity = Math.max(
      1,
      Math.floor(options?.runtimeEventBufferCapacity ?? PROVIDER_RUNTIME_EVENT_BUFFER_CAPACITY),
    );
    type PublishedRuntimeEvent = {
      readonly event: ProviderRuntimeEvent;
      readonly persisted?: PersistedProviderRuntimeEvent;
    };
    const runtimeEventPubSub = yield* PubSub.bounded<PublishedRuntimeEvent>(
      runtimeEventBufferCapacity,
    );
    const runtimeEventProducerScope = yield* Scope.make("sequential");
    const runtimeIdleTimers = new Map<ThreadId, ReturnType<typeof setTimeout>>();
    const liveRuntimeTaskIds = new Map<ThreadId, Set<string>>();
    const runtimeTaskSettlementWaiters = new Map<ThreadId, Set<() => void>>();
    // Fired idle callbacks outlive their timer map entry, so use generations to
    // invalidate async stop work when new user work starts in that gap.
    const runtimeIdleGenerations = new Map<ThreadId, symbol>();
    const runtimeIdleCleanupGenerations = new Map<ThreadId, symbol>();
    const runtimeIdleStopsInFlight = new Map<ThreadId, Promise<void>>();
    const providerInterruptionFences = new Map<ThreadId, ProviderInterruptionFence>();
    const targetedChildInterruptTombstones = new Map<string, TargetedChildInterruptTombstone>();
    const runtimeIdleStopMs = Math.max(
      0,
      options?.runtimeIdleStopMs ?? PROVIDER_RUNTIME_IDLE_STOP_MS,
    );
    // Least-recently-idle first; each entry carries the idle generation that may stop it.
    const warmIdleLimit =
      options?.runtimeIdleStopMs === undefined && configuredProviderRuntimeIdleStopMs === undefined
        ? Math.max(0, options?.maxWarmIdleRuntimes ?? DEFAULT_MAX_WARM_IDLE_RUNTIMES)
        : undefined;
    const warmIdleRuntimes = new Map<ThreadId, symbol>();
    let stopIdleRuntimeSession:
      | ((threadId: ThreadId, generation: symbol, cleanupStarted?: boolean) => void)
      | null = null;
    // Sessions still running a Codex or Claude program an in-app update replaced. Each one
    // is stopped like an idle runtime as soon as its turn and tasks have finished, and the
    // next message resumes the thread on the new program.
    const programRecycleThreads = new Set<ThreadId>();
    // Turn sends between their idle-fence and the provider accepting the turn: an idle stop
    // must never take the runtime away from a message that is being delivered.
    const turnDispatchesInFlight = new Map<ThreadId, number>();

    const invalidateRuntimeIdleGeneration = (threadId: ThreadId): symbol => {
      const generation = Symbol(String(threadId));
      runtimeIdleCleanupGenerations.delete(threadId);
      runtimeIdleGenerations.set(threadId, generation);
      return generation;
    };

    const isRuntimeIdleGenerationCurrent = (threadId: ThreadId, generation: symbol): boolean =>
      runtimeIdleGenerations.get(threadId) === generation;

    const retireRuntimeIdleGeneration = (threadId: ThreadId, generation?: symbol): void => {
      if (generation === undefined || isRuntimeIdleGenerationCurrent(threadId, generation)) {
        runtimeIdleGenerations.delete(threadId);
        runtimeIdleCleanupGenerations.delete(threadId);
      }
    };

    const clearRuntimeIdleTimer = (threadId: ThreadId) => {
      warmIdleRuntimes.delete(threadId);
      invalidateRuntimeIdleGeneration(threadId);
      const timer = runtimeIdleTimers.get(threadId);
      if (!timer) {
        return;
      }
      clearTimeout(timer);
      runtimeIdleTimers.delete(threadId);
    };

    const scheduleRuntimeIdleStop = (threadId: ThreadId) => {
      clearRuntimeIdleTimer(threadId);
      // A parent turn can finish while provider-native tasks keep running in
      // the same subprocess. Those tasks own the runtime until the last one
      // settles, even though the adapter session otherwise looks idle-ready.
      if ((liveRuntimeTaskIds.get(threadId)?.size ?? 0) > 0) {
        return;
      }
      const recycle = programRecycleThreads.has(threadId);
      if (warmIdleLimit !== undefined && !recycle) {
        warmIdleRuntimes.set(threadId, invalidateRuntimeIdleGeneration(threadId));
        for (const [candidate, generation] of warmIdleRuntimes) {
          if (!isRuntimeIdleGenerationCurrent(candidate, generation)) {
            warmIdleRuntimes.delete(candidate);
          }
        }
        while (warmIdleRuntimes.size > warmIdleLimit) {
          const oldest = warmIdleRuntimes.entries().next().value;
          if (oldest === undefined) break;
          warmIdleRuntimes.delete(oldest[0]);
          stopIdleRuntimeSession?.(oldest[0], oldest[1]);
        }
        return;
      }
      if (runtimeIdleStopMs <= 0 && !recycle) {
        retireRuntimeIdleGeneration(threadId);
        return;
      }

      const generation = invalidateRuntimeIdleGeneration(threadId);
      const timer = setTimeout(
        () => {
          runtimeIdleTimers.delete(threadId);
          stopIdleRuntimeSession?.(threadId, generation);
        },
        recycle ? 0 : runtimeIdleStopMs,
      );
      timer.unref();
      runtimeIdleTimers.set(threadId, timer);
    };

    const markRuntimeTaskLive = (threadId: ThreadId, taskId: string): void => {
      const taskIds = liveRuntimeTaskIds.get(threadId) ?? new Set<string>();
      taskIds.add(taskId);
      liveRuntimeTaskIds.set(threadId, taskIds);
      clearRuntimeIdleTimer(threadId);
    };

    const resolveRuntimeTaskSettlementWaiters = (threadId: ThreadId): void => {
      const waiters = runtimeTaskSettlementWaiters.get(threadId);
      runtimeTaskSettlementWaiters.delete(threadId);
      for (const resolve of waiters ?? []) resolve();
    };

    const clearLiveRuntimeTasks = (threadId: ThreadId): void => {
      liveRuntimeTaskIds.delete(threadId);
      resolveRuntimeTaskSettlementWaiters(threadId);
    };

    const waitForLiveRuntimeTasksToSettle = (threadId: ThreadId): Effect.Effect<void> =>
      Effect.suspend(() => {
        if ((liveRuntimeTaskIds.get(threadId)?.size ?? 0) === 0) return Effect.void;
        let resolveWaiter!: () => void;
        const settled = new Promise<void>((resolve) => {
          resolveWaiter = resolve;
        });
        const waiters = runtimeTaskSettlementWaiters.get(threadId) ?? new Set<() => void>();
        waiters.add(resolveWaiter);
        runtimeTaskSettlementWaiters.set(threadId, waiters);
        return Effect.promise(() => settled).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              const current = runtimeTaskSettlementWaiters.get(threadId);
              current?.delete(resolveWaiter);
              if (current?.size === 0) runtimeTaskSettlementWaiters.delete(threadId);
            }),
          ),
          // A new task can become visible while the previous last task settles.
          // Recheck before allowing credential rotation to stop the runtime.
          Effect.andThen(waitForLiveRuntimeTasksToSettle(threadId)),
        );
      });

    const markRuntimeTaskSettled = (threadId: ThreadId, taskId: string): void => {
      const taskIds = liveRuntimeTaskIds.get(threadId);
      taskIds?.delete(taskId);
      if (taskIds && taskIds.size > 0) {
        return;
      }
      clearLiveRuntimeTasks(threadId);
      scheduleRuntimeIdleStop(threadId);
    };

    const waitForRuntimeIdleStop = (threadId: ThreadId): Effect.Effect<void> =>
      Effect.promise(() => runtimeIdleStopsInFlight.get(threadId) ?? Promise.resolve());

    const targetedChildInterruptKey = (
      threadId: ThreadId,
      turnId: TurnId,
      providerThreadId: string,
    ): string => JSON.stringify([threadId, turnId, providerThreadId]);

    const rememberTargetedChildInterrupt = (
      key: string,
      tombstone: TargetedChildInterruptTombstone,
    ): void => {
      const existing = targetedChildInterruptTombstones.get(key);
      if (existing?.state === "confirmed" && tombstone.state === "uncertain") return;
      targetedChildInterruptTombstones.delete(key);
      targetedChildInterruptTombstones.set(key, tombstone);
      while (targetedChildInterruptTombstones.size > MAX_TARGETED_CHILD_INTERRUPT_TOMBSTONES) {
        const oldest = targetedChildInterruptTombstones.keys().next().value;
        if (oldest === undefined) break;
        targetedChildInterruptTombstones.delete(oldest);
      }
    };

    const waitForCurrentInterruptionFence = (
      threadId: ThreadId,
    ): Effect.Effect<ProviderInterruptionFence | undefined> =>
      Effect.suspend(() => {
        const fence = providerInterruptionFences.get(threadId);
        if (!fence) return Effect.succeed(undefined);
        return Effect.promise(() => fence.settled).pipe(
          Effect.flatMap(() =>
            providerInterruptionFences.get(threadId) === fence
              ? Effect.succeed(fence)
              : waitForCurrentInterruptionFence(threadId),
          ),
        );
      });

    const acquireProviderInterruptionFence = (
      threadId: ThreadId,
    ): Effect.Effect<ProviderInterruptionFence, ProviderValidationError> =>
      Effect.suspend(() => {
        const existing = providerInterruptionFences.get(threadId);
        if (!existing) {
          let resolveFence!: () => void;
          const fence: ProviderInterruptionFence = {
            settled: new Promise<void>((resolve) => {
              resolveFence = resolve;
            }),
            resolve: () => resolveFence(),
            failure: null,
          };
          providerInterruptionFences.set(threadId, fence);
          return Effect.succeed(fence);
        }
        return Effect.promise(() => existing.settled).pipe(
          Effect.flatMap(() => {
            if (providerInterruptionFences.get(threadId) !== existing) {
              return acquireProviderInterruptionFence(threadId);
            }
            return Effect.fail(
              toValidationError(
                "ProviderService.interruptTurn",
                existing.failure
                  ? `Cannot interrupt thread '${threadId}' because its previous runtime could not be retired safely: ${existing.failure}`
                  : `Cannot interrupt thread '${threadId}' because its previous interruption did not reconcile safely.`,
              ),
            );
          }),
        );
      });

    const resolveLaunchProviderInstance = (input: {
      readonly operation: string;
      readonly provider?: ProviderSessionStartInput["provider"];
      readonly providerInstanceId?: string | undefined;
      readonly modelSelection?: ModelSelection | undefined;
      readonly providerOptions?: ProviderStartOptions | undefined;
      /**
       * "instance" (default) lets settings-derived instance options override the
       * caller's options (browser-supplied options must not beat the server).
       * "caller" preserves persisted legacy launch options during recovery/fork,
       * where the session's recorded options are the source of truth.
       */
      readonly providerOptionsPrecedence?: "instance" | "caller";
      /**
       * Disabled instances must not start new sessions, but stop/cleanup paths
       * still need to resolve them to tear down runtimes and bindings that were
       * created before the instance was disabled.
       */
      readonly allowDisabled?: boolean;
      /** Only an existing server directory binding can authorize a source/ref. */
      readonly stateBinding?: ProviderRuntimeBinding;
      readonly initializeStateBinding?: boolean;
    }) =>
      Effect.gen(function* () {
        const explicitProvider = input.provider !== undefined;
        const provider = input.provider ?? input.modelSelection?.provider ?? "codex";
        const requestedInstanceId =
          input.providerInstanceId ??
          (input.modelSelection ? resolveModelSelectionInstanceId(input.modelSelection) : provider);
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError((cause) =>
            toValidationError(input.operation, "Failed to load provider instance settings.", cause),
          ),
        );
        const instance = resolveProviderInstance(settings, {
          instanceId: requestedInstanceId,
          ...providerKindConstraint(explicitProvider ? provider : ""),
        });
        if (!instance) {
          return yield* toValidationError(
            input.operation,
            `Unknown provider instance '${requestedInstanceId}'.`,
          );
        }
        if (explicitProvider && provider !== instance.driver) {
          return yield* toValidationError(
            input.operation,
            `Requested provider '${provider}' does not match provider instance '${instance.instanceId}' driver '${instance.driver}'.`,
          );
        }
        if (!instance.enabled && input.allowDisabled !== true) {
          if (
            isMossManagedCliInstance(instance.instanceId, instance.raw) &&
            !isMossManagedCliAuthorized(settings, instance.driver)
          ) {
            return yield* toValidationError(
              input.operation,
              `Moss managed model authorization is disabled for '${instance.driver}'. Enable it in Settings > Providers > Moss Managed Service.`,
            );
          }
          return yield* toValidationError(
            input.operation,
            `Provider instance '${instance.displayName}' is disabled in Settings > Providers.`,
          );
        }
        const selectionHasExplicitInstance = input.modelSelection?.instanceId !== undefined;
        if (
          input.modelSelection &&
          input.modelSelection.provider !== instance.driver &&
          !selectionHasExplicitInstance
        ) {
          return yield* toValidationError(
            input.operation,
            `Model selection provider '${input.modelSelection.provider}' does not match provider instance '${instance.instanceId}' driver '${instance.driver}'.`,
          );
        }
        let providerOptions = withServerSelectedAgentProgram(
          instance,
          input.providerOptionsPrecedence === "caller"
            ? mergeProviderStartOptions(
                providerStartOptionsFromInstance(instance),
                input.providerOptions,
              )
            : mergeProviderStartOptions(
                input.providerOptions,
                providerStartOptionsFromInstance(instance),
              ),
        );
        if (instance.driver === "codex" && input.initializeStateBinding) {
          providerOptions = yield* Effect.tryPromise({
            try: async () => {
              const prior = codexBindingRequest(input.stateBinding);
              // Existing unbound threads keep their legacy source/cursor. The
              // opt-in only creates bindings for newly created conversations.
              if (
                !prior &&
                (input.stateBinding || !settings.providers.codex.shareStateAcrossAccounts)
              ) {
                if (
                  settings.providers.codex.shareStateAcrossAccounts &&
                  input.stateBinding?.provider === "codex" &&
                  (input.stateBinding.providerInstanceId ?? input.stateBinding.provider) ===
                    instance.instanceId
                ) {
                  const legacy = readPersistedProviderOptions(
                    input.stateBinding.runtimePayload,
                  )?.codex;
                  if (legacy)
                    return {
                      ...providerOptions,
                      codex: {
                        ...providerOptions?.codex,
                        ...(legacy.homePath ? { homePath: legacy.homePath } : {}),
                        ...(legacy.shadowHomePath ? { shadowHomePath: legacy.shadowHomePath } : {}),
                        ...(legacy.accountId ? { accountId: legacy.accountId } : {}),
                      },
                    };
                }
                return providerOptions;
              }
              if (!codexStateBindings)
                throw new Error("Codex 共享历史需要完整的 Moss 服务器配置，请重启 Moss 后重试。");
              const account = codexStateBindingAccountFromSettings(settings, instance.instanceId);
              if (!account) throw new Error("Codex 账户已移除，请重新选择账户。");
              // Validate the existing server reservation before any managed
              // private config is read while issuing a shared-source binding.
              await readManagedHomeAuthority(providerStartOptionsFromInstance(instance));
              const owner = {
                providerInstanceId: instance.instanceId,
                accountId: account.accountId,
              };
              const access = prior
                ? await codexStateBindings.rebind(prior, owner)
                : await codexStateBindings.register(owner);
              if (!access) throw new Error("Codex 历史绑定未能恢复，请重试。");
              return {
                ...providerOptions,
                codex: {
                  ...providerOptions?.codex,
                  ...access.options,
                  environment: {
                    ...providerOptions?.codex?.environment,
                    ...access.options.environment,
                  },
                },
              };
            },
            catch: (cause) =>
              toValidationError(
                input.operation,
                cause instanceof Error ? cause.message : "Codex 历史绑定无法恢复。",
                cause,
              ),
          });
        }
        if (instance.driver === "claudeAgent" && input.initializeStateBinding) {
          providerOptions = yield* Effect.tryPromise({
            try: async () => {
              const prior = claudeBindingRequest(input.stateBinding);
              // No-ref conversations retain the original continuation rules.
              // Enabling a global source never upgrades or migrates them.
              if (
                !prior &&
                (input.stateBinding || !settings.providers.claudeAgent.shareStateAcrossAccounts)
              )
                return providerOptions;
              if (!claudeStateBindings)
                throw new Error("Claude 共享历史需要完整的 Moss 服务器配置，请重启 Moss 后重试。");
              const access = prior
                ? await claudeStateBindings.rebind(prior, instance.instanceId)
                : await claudeStateBindings.register(instance.instanceId);
              if (!access) throw new Error("Claude 历史绑定未能恢复，请重试。");
              return {
                ...providerOptions,
                claudeAgent: { ...providerOptions?.claudeAgent, ...access.options },
              };
            },
            catch: (cause) =>
              toValidationError(
                input.operation,
                cause instanceof Error ? cause.message : "Claude 历史绑定无法恢复。",
                cause,
              ),
          });
        }
        if (input.allowDisabled !== true && !isMossManagedProviderInstance(instance)) {
          const unifiedOverlay = yield* resolveUnifiedProviderEnvOverlayEffect(
            settings,
            secretStore,
            instance.driver,
          );
          if (unifiedOverlay) {
            const driverKey = instance.driver;
            const currentDriverOptions =
              (
                providerOptions as
                  | Record<string, { readonly environment?: Record<string, string> | undefined }>
                  | undefined
              )?.[driverKey] ?? {};
            providerOptions = {
              ...providerOptions,
              [driverKey]: {
                ...currentDriverOptions,
                environment: {
                  ...currentDriverOptions.environment,
                  ...unifiedOverlay,
                },
              },
            };
          }
        }
        const managedAccountContext = yield* resolveLiveMossManagedAccountContext({
          instanceId: instance.instanceId,
          instanceConfig: instance.config,
          settings,
          mossPay: currentMossPay(),
          serverSettings,
        });
        const managedClaudeRoleModels =
          instance.instanceId === MOSS_MANAGED_CLAUDE_PROVIDER_INSTANCE_ID &&
          instance.driver === "claudeAgent"
            ? resolveClaudeManagedRoleModels({
                realm: managedAccountContext.realm,
                isFreeAccount: managedAccountContext.isFreeAccount,
                enabledModelIds: managedAccountContext.enabledModelIds,
              })
            : undefined;
        return {
          instance,
          modelSelection: resolveServerMossManagedModelSelection({
            modelSelection: modelSelectionForInstance(input.modelSelection, instance),
            provider: instance.driver,
            instanceId: instance.instanceId,
            instanceConfig: instance.config,
            settings,
            accountContext: managedAccountContext,
          }),
          providerOptions,
          ...(managedClaudeRoleModels ? { managedClaudeRoleModels } : {}),
        } as const;
      });

    const signedSourceReference = (binding: ProviderRuntimeBinding | undefined) =>
      binding?.provider === "codex"
        ? codexBindingRequest(binding)?.reference
        : binding?.provider === "claudeAgent"
          ? claudeBindingRequest(binding)?.reference
          : undefined;
    const signedTargetReference = (
      provider: SharedAccountSwitch["provider"],
      options?: ProviderStartOptions,
    ) =>
      provider === "codex"
        ? codexStateBindingReference(options?.codex)
        : claudeStateBindingReference(options?.claudeAgent);
    const prepareSharedAccountSwitch: NonNullable<
      ProviderServiceShape["prepareSharedAccountSwitch"]
    > = (input) =>
      Effect.gen(function* () {
        if (input.provider !== "claudeAgent" && input.provider !== "codex") return undefined;
        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        const operation = "ProviderService.prepareSharedAccountSwitch";
        if (!binding) return undefined;
        // Explicit cross-driver handoffs retain the established transcript path. The stored
        // model preference can outlive a direct turn on another account of the same driver.
        if (input.from === undefined && binding.provider !== input.provider) return undefined;
        const sourceReference = yield* Effect.try({
          try: () => signedSourceReference(binding),
          catch: (cause) =>
            toValidationError(operation, "原对话的共享历史绑定不完整，请选择原账号。", cause),
        });
        if (!sourceReference) return undefined;
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError((cause) =>
            toValidationError(operation, "无法读取服务端账号设置。", cause),
          ),
        );
        const from = providerInstanceIdFromBinding(binding);
        if (from === input.to)
          return yield* toValidationError(operation, "这个对话已在目标账号上，请直接继续对话。");
        if (
          binding.provider !== input.provider ||
          (input.from !== undefined && from !== input.from) ||
          !hasResumeCursor(binding.resumeCursor) ||
          readPersistedContinuationResetRequested(binding.runtimePayload) ||
          !settings.providers[input.provider].shareStateAcrossAccounts
        ) {
          return yield* toValidationError(
            operation,
            "原对话的账号或续聊状态已变化，或历史共享已关闭；请选择原账号。",
          );
        }
        // The existing rebind verifies the original signed source and current target account,
        // keeps the original source even after settings changed, and never rewrites the thread.
        const resolved = yield* resolveLaunchProviderInstance({
          operation,
          provider: input.provider,
          providerInstanceId: input.to,
          stateBinding: binding,
          initializeStateBinding: true,
        });
        const targetReference = signedTargetReference(input.provider, resolved.providerOptions);
        if (resolved.instance.driver !== input.provider || !targetReference) {
          return yield* toValidationError(
            operation,
            "目标账号不能恢复这个历史来源，请选择兼容账号。",
          );
        }
        const modelSelection = readPersistedModelSelection(binding.runtimePayload);
        return {
          provider: input.provider,
          from,
          to: input.to,
          sourceReference,
          targetReference,
          ...(modelSelection?.provider === input.provider
            ? { sourceModelSelection: modelSelection }
            : {}),
        };
      });

    const runIdleSensitiveProviderWork = <A, E, R>(
      threadId: ThreadId,
      effect: Effect.Effect<A, E, R>,
      options?: { readonly scheduleIdleStopOnSuccess?: boolean },
    ): Effect.Effect<A, E | ProviderValidationError, R> =>
      Effect.suspend(() => {
        const waitForInterruptionFence = waitForCurrentInterruptionFence(threadId).pipe(
          Effect.flatMap((interruptionFence) =>
            interruptionFence?.failure
              ? Effect.fail(
                  toValidationError(
                    "ProviderService.turnDispatch",
                    `Cannot start a new provider turn because the interrupted runtime could not be retired safely: ${interruptionFence.failure}`,
                  ),
                )
              : Effect.void,
          ),
        );
        const existingIdleStop = runtimeIdleStopsInFlight.get(threadId);
        const displacedIdleStop = existingIdleStop !== undefined || runtimeIdleTimers.has(threadId);
        const waitForExistingIdleStop =
          existingIdleStop !== undefined ? Effect.promise(() => existingIdleStop) : Effect.void;
        turnDispatchesInFlight.set(threadId, (turnDispatchesInFlight.get(threadId) ?? 0) + 1);
        const dispatchSettled = Effect.sync(() => {
          const remaining = (turnDispatchesInFlight.get(threadId) ?? 1) - 1;
          if (remaining > 0) turnDispatchesInFlight.set(threadId, remaining);
          else turnDispatchesInFlight.delete(threadId);
        });
        return waitForInterruptionFence.pipe(
          Effect.andThen(waitForExistingIdleStop),
          Effect.tap(() => Effect.sync(() => clearRuntimeIdleTimer(threadId))),
          Effect.flatMap(() => waitForRuntimeIdleStop(threadId)),
          Effect.flatMap(() => effect),
          Effect.onExit((exit) =>
            dispatchSettled.pipe(
              Effect.andThen(
                Exit.isSuccess(exit)
                  ? options?.scheduleIdleStopOnSuccess === true
                    ? Effect.sync(() => scheduleRuntimeIdleStop(threadId))
                    : Effect.void
                  : displacedIdleStop
                    ? Effect.sync(() => scheduleRuntimeIdleStop(threadId))
                    : Effect.sync(() => retireRuntimeIdleGeneration(threadId)),
              ),
            ),
          ),
        );
      });

    const reconcileRuntimeIdleTimer = (event: ProviderRuntimeEvent) => {
      switch (event.type) {
        case "turn.started":
          clearRuntimeIdleTimer(event.threadId);
          return;
        case "task.started":
        case "task.progress":
          markRuntimeTaskLive(event.threadId, event.payload.taskId);
          return;
        case "task.updated":
          if (
            event.payload.status === "completed" ||
            event.payload.status === "failed" ||
            event.payload.status === "killed" ||
            event.payload.status === "paused"
          ) {
            markRuntimeTaskSettled(event.threadId, event.payload.taskId);
          } else {
            markRuntimeTaskLive(event.threadId, event.payload.taskId);
          }
          return;
        case "task.completed":
          markRuntimeTaskSettled(event.threadId, event.payload.taskId);
          return;
        case "session.started":
          // A runtime that starts now resolves the current program.
          programRecycleThreads.delete(event.threadId);
          scheduleRuntimeIdleStop(event.threadId);
          return;
        case "thread.started":
        case "turn.completed":
        case "turn.aborted":
          scheduleRuntimeIdleStop(event.threadId);
          return;
        case "thread.state.changed":
          if (
            event.payload.state === "compacted" ||
            event.payload.state === "archived" ||
            event.payload.state === "closed"
          ) {
            if (event.payload.state === "archived" || event.payload.state === "closed") {
              clearLiveRuntimeTasks(event.threadId);
            }
            scheduleRuntimeIdleStop(event.threadId);
          }
          return;
        case "session.exited":
          clearLiveRuntimeTasks(event.threadId);
          // Adapters may emit this before descendant cleanup is verified.
          // An owned idle teardown must keep its retry until the barrier passes.
          if (runtimeIdleCleanupGenerations.has(event.threadId)) {
            return;
          }
          clearRuntimeIdleTimer(event.threadId);
          retireRuntimeIdleGeneration(event.threadId);
          return;
      }
    };

    const correlateRuntimeEvent = (
      event: ProviderRuntimeEvent,
    ): Effect.Effect<ProviderRuntimeEvent | null> =>
      directory.getBinding(event.threadId).pipe(
        Effect.flatMap((bindingOption) => {
          const binding = Option.getOrUndefined(bindingOption);
          if (!binding) {
            return Effect.succeed(event);
          }
          if (binding.provider !== event.provider) {
            return Effect.logWarning("dropping provider event from stale provider binding", {
              threadId: event.threadId,
              eventProvider: event.provider,
              bindingProvider: binding.provider,
              eventType: event.type,
            }).pipe(Effect.as(null));
          }
          const bindingInstanceId =
            binding.providerInstanceId ?? readPersistedProviderInstanceId(binding.runtimePayload);
          if (
            event.providerInstanceId !== undefined &&
            bindingInstanceId !== undefined &&
            event.providerInstanceId !== bindingInstanceId
          ) {
            return Effect.logWarning("dropping provider event from stale provider instance", {
              threadId: event.threadId,
              provider: event.provider,
              eventInstanceId: event.providerInstanceId,
              bindingInstanceId,
              eventType: event.type,
            }).pipe(Effect.as(null));
          }
          if (event.providerInstanceId === undefined && bindingInstanceId !== undefined) {
            if (event.provider === "codex" && bindingInstanceId !== event.provider) {
              return Effect.logWarning("dropping untagged Codex event for non-default binding", {
                threadId: event.threadId,
                bindingInstanceId,
                eventType: event.type,
              }).pipe(Effect.as(null));
            }
            return Effect.succeed({ ...event, providerInstanceId: bindingInstanceId });
          }
          return Effect.succeed(event);
        }),
        Effect.catch((error) =>
          Effect.logWarning("failed to read provider runtime binding for event correlation", {
            threadId: event.threadId,
            provider: event.provider,
            error,
          }).pipe(Effect.as(event)),
        ),
      );

    const persistCanonicalRuntimeEvent = (
      event: ProviderRuntimeEvent,
    ): Effect.Effect<PersistedProviderRuntimeEvent | undefined, unknown> => {
      const persistence: Effect.Effect<PersistedProviderRuntimeEvent | undefined, unknown> =
        options?.persistRuntimeEvent
          ? options.persistRuntimeEvent(event)
          : Effect.succeed(undefined);

      return Effect.uninterruptible(
        persistence.pipe(
          Effect.tap(() =>
            canonicalEventLogger ? canonicalEventLogger.write(event, null) : Effect.void,
          ),
        ),
      );
    };

    const publishRuntimeEvent = (
      event: ProviderRuntimeEvent,
      persisted: PersistedProviderRuntimeEvent | undefined,
    ): Effect.Effect<void> =>
      PubSub.publish(runtimeEventPubSub, {
        event,
        ...(persisted === undefined ? {} : { persisted }),
      }).pipe(Effect.asVoid);

    // ── Moss normalized session events (ported) ──
    const NORMALIZED_EVENT_REPLAY_LIMIT = 1_000;
    const normalizedEventPubSub = yield* PubSub.unbounded<MossNormalizedSessionEvent>();
    const normalizedEventReplay: MossNormalizedSessionEvent[] = [];

    const publishNormalizedRuntimeEvents = (event: ProviderRuntimeEvent): Effect.Effect<void> =>
      Effect.forEach(
        normalizeProviderRuntimeEvents([event]),
        (normalized) =>
          Effect.gen(function* () {
            normalizedEventReplay.push(normalized);
            if (normalizedEventReplay.length > NORMALIZED_EVENT_REPLAY_LIMIT) {
              normalizedEventReplay.splice(
                0,
                normalizedEventReplay.length - NORMALIZED_EVENT_REPLAY_LIMIT,
              );
            }
            yield* PubSub.publish(normalizedEventPubSub, normalized);
          }),
        { discard: true },
      );

    const getNormalizedEvents: ProviderServiceShape["getNormalizedEvents"] = (input = {}) =>
      Effect.sync(() => {
        const scopedEvents =
          input.threadId === undefined
            ? normalizedEventReplay
            : normalizedEventReplay.filter((event) => event.threadId === input.threadId);
        const limit = input.limit === undefined ? undefined : Math.max(0, Math.floor(input.limit));

        if (input.afterEventId !== undefined) {
          const afterIndex = scopedEvents.findIndex(
            (event) => event.eventId === input.afterEventId,
          );
          const eventsAfter =
            afterIndex >= 0 ? scopedEvents.slice(afterIndex + 1) : scopedEvents.slice();
          return limit === undefined ? eventsAfter : eventsAfter.slice(0, limit);
        }

        return limit === undefined ? scopedEvents.slice() : scopedEvents.slice(-limit);
      });

    const streamNormalizedEvents: ProviderServiceShape["streamNormalizedEvents"] =
      Stream.fromPubSub(normalizedEventPubSub);

    const streamNormalizedEventsWithReplay: ProviderServiceShape["streamNormalizedEventsWithReplay"] =
      (input: MossSubscribeNormalizedSessionEventsInput) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(normalizedEventPubSub);
            const replayed = yield* getNormalizedEvents(input);
            const replayedEventIds = new Set(replayed.map((event) => event.eventId));

            return Stream.concat(
              Stream.fromIterable(replayed),
              Stream.fromSubscription(subscription).pipe(
                Stream.filter(
                  (event) =>
                    event.threadId === input.threadId && !replayedEventIds.has(event.eventId),
                ),
              ),
            );
          }),
        );

    const getLaunchPlan: ProviderServiceShape["getLaunchPlan"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.getLaunchPlan",
          schema: ProviderGetLaunchPlanInput,
          payload: rawInput,
        });
        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        if (!binding) {
          return {
            threadId: input.threadId,
            planHash: null,
            launchPlan: null,
          } satisfies ProviderGetLaunchPlanResult;
        }

        const launchPlan = readPersistedMossLaunchPlan(binding.runtimePayload);
        return {
          threadId: input.threadId,
          planHash: launchPlan?.planHash ?? readPersistedMossLaunchPlanHash(binding.runtimePayload),
          launchPlan,
        } satisfies ProviderGetLaunchPlanResult;
      });

    const getLoopLedgerDashboardSnapshot: ProviderServiceShape["getLoopLedgerDashboardSnapshot"] = (
      rawInput,
    ) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.getLoopLedgerDashboardSnapshot",
          schema: ProviderGetLoopLedgerDashboardSnapshotInput,
          payload: rawInput,
        });
        const snapshot = yield* Effect.tryPromise({
          try: () =>
            readMossLoopLedgerDashboardSnapshot(resolveMossRepoRoot(), {
              ...(input.createdAt ? { createdAt: input.createdAt } : {}),
            }),
          catch: (cause) =>
            toValidationError(
              "ProviderService.getLoopLedgerDashboardSnapshot",
              `Failed to read Moss loop-ledger dashboard snapshot: ${String(cause)}`,
              cause,
            ),
        });

        return {
          threadId: input.threadId,
          snapshot,
        } satisfies ProviderGetLoopLedgerDashboardSnapshotResult;
      });

    const submitPermissionAction: ProviderServiceShape["submitPermissionAction"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.submitPermissionAction",
          schema: ProviderSubmitPermissionActionInput,
          payload: rawInput,
        });

        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        if (!binding) {
          return unsupportedPermissionActionResult(
            input,
            `No provider binding found for thread '${input.threadId}'.`,
          );
        }

        const routed = yield* resolveRoutableSession({
          threadId: input.threadId,
          operation: "ProviderService.submitPermissionAction",
          allowRecovery: false,
        });
        if (!routed.isActive) {
          return unsupportedPermissionActionResult(
            input,
            `Provider '${routed.adapter.provider}' has no active session for thread '${input.threadId}'.`,
          );
        }
        if (
          routed.adapter.capabilities.supportsPermissionActions !== true ||
          typeof routed.adapter.submitPermissionAction !== "function"
        ) {
          return unsupportedPermissionActionResult(
            input,
            `Provider '${routed.adapter.provider}' does not support typed Moss permission actions.`,
          );
        }
        const contextResolution = resolvePermissionActionContext(input, normalizedEventReplay);
        if (contextResolution._tag === "unsupported") {
          return contextResolution.result;
        }
        return yield* routed.adapter.submitPermissionAction(contextResolution.context);
      });

    const readMcpAppResource: NonNullable<ProviderServiceShape["readMcpAppResource"]> = (
      rawInput,
    ) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.readMcpAppResource",
          schema: McpAppResourceReadInput,
          payload: rawInput,
        });

        return yield* runIdleSensitiveProviderWork(
          input.threadId,
          Effect.gen(function* () {
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.readMcpAppResource",
              allowRecovery: true,
            });
            if (!routed.isActive) {
              return yield* toValidationError(
                "ProviderService.readMcpAppResource",
                `Provider runtime for thread '${input.threadId}' is not active.`,
              );
            }
            if (typeof routed.adapter.readMcpAppResource !== "function") {
              return yield* toValidationError(
                "ProviderService.readMcpAppResource",
                `Provider '${routed.adapter.provider}' does not support MCP App resource reads.`,
              );
            }
            return yield* routed.adapter.readMcpAppResource(input);
          }),
          { scheduleIdleStopOnSuccess: true },
        );
      });

    // Interactive connectors: widget traffic for servers a CLI dialed itself, routed to the
    // provider runtime bound to the thread like readMcpAppResource.
    const routeMcpAppProviderCall = <A>(
      operation: string,
      threadId: ThreadId,
      run: (
        adapter: ProviderAdapterShape<ProviderAdapterError>,
      ) => Effect.Effect<A, ProviderAdapterError> | undefined,
    ) =>
      runIdleSensitiveProviderWork(
        threadId,
        Effect.gen(function* () {
          const routed = yield* resolveRoutableSession({
            threadId,
            operation,
            allowRecovery: true,
          });
          if (!routed.isActive) {
            return yield* toValidationError(
              operation,
              `Provider runtime for thread '${threadId}' is not active.`,
            );
          }
          const effect = run(routed.adapter);
          if (effect === undefined) {
            return yield* toValidationError(
              operation,
              `Provider '${routed.adapter.provider}' does not support interactive connectors.`,
            );
          }
          return yield* effect;
        }),
        { scheduleIdleStopOnSuccess: true },
      );
    const listMcpAppTools: NonNullable<ProviderServiceShape["listMcpAppTools"]> = (input) =>
      routeMcpAppProviderCall("ProviderService.listMcpAppTools", input.threadId, (adapter) =>
        adapter.listMcpAppTools?.(input),
      );
    const callMcpAppTool: NonNullable<ProviderServiceShape["callMcpAppTool"]> = (input) =>
      routeMcpAppProviderCall("ProviderService.callMcpAppTool", input.threadId, (adapter) =>
        adapter.callMcpAppTool?.(input),
      );
    const readMcpResourceContents: NonNullable<ProviderServiceShape["readMcpResourceContents"]> = (
      input,
    ) =>
      routeMcpAppProviderCall(
        "ProviderService.readMcpResourceContents",
        input.threadId,
        (adapter) => adapter.readMcpResourceContents?.(input),
      );

    const sessionBindingMatchesLaunchOptions: NonNullable<
      ProviderServiceShape["sessionBindingMatchesLaunchOptions"]
    > = (input) =>
      Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError((cause) =>
            toValidationError(
              "ProviderService.sessionBindingMatchesLaunchOptions",
              "Failed to load server settings.",
              cause,
            ),
          ),
        );
        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        if (
          !binding ||
          binding.provider !== input.provider ||
          providerInstanceIdFromBinding(binding) !== input.providerInstanceId
        ) {
          return false;
        }

        const resolved = yield* resolveLaunchProviderInstance({
          operation: "ProviderService.sessionBindingMatchesLaunchOptions",
          provider: input.provider,
          providerInstanceId: input.providerInstanceId,
          ...(input.providerOptions !== undefined
            ? { providerOptions: input.providerOptions }
            : {}),
        });
        let currentOptions = resolved.providerOptions;
        if (input.provider === "codex") {
          const inspected = yield* Effect.tryPromise({
            try: async () => {
              const prior = codexBindingRequest(binding);
              if (!prior) return { options: currentOptions };
              const access = await codexStateBindings?.restoreLaunch(prior);
              if (!access) throw new Error("Codex 账户绑定尚未恢复。");
              return {
                options: {
                  ...currentOptions,
                  codex: {
                    ...currentOptions?.codex,
                    ...access.options,
                    environment: {
                      ...currentOptions?.codex?.environment,
                      ...access.options.environment,
                    },
                  },
                },
              };
            },
            catch: () => undefined,
          }).pipe(Effect.orElseSucceed(() => undefined));
          if (!inspected) return false;
          currentOptions = inspected.options;
        }
        if (input.provider === "claudeAgent") {
          const inspected = yield* Effect.try({
            try: () => {
              const prior = claudeBindingRequest(binding);
              if (!prior) return { options: currentOptions };
              const access = claudeStateBindings?.restoreLaunch(prior);
              if (!access) throw new Error("Claude 账户绑定尚未恢复。");
              return {
                options: {
                  ...currentOptions,
                  claudeAgent: { ...currentOptions?.claudeAgent, ...access.options },
                },
              };
            },
            catch: () => undefined,
          }).pipe(Effect.orElseSucceed(() => undefined));
          if (!inspected) return false;
          currentOptions = inspected.options;
        }
        return providerStartOptionsEqualForProvider(
          resolved.instance.driver,
          credentialsFingerprintKey,
          {
            options: readPersistedProviderOptions(binding.runtimePayload),
            credentialsFingerprint: readPersistedCredentialsFingerprint(binding.runtimePayload),
          },
          currentOptions,
        );
      });

    // ── Moss launch fencing + account runtime stop (ported) ──
    const providerInstanceLaunchGenerations = new Map<string, number>();
    const providerInstanceLaunchDrainWaiters = new Map<string, Set<() => void>>();
    const activeProviderInstanceLaunchClaims = new Map<
      string,
      { readonly providerInstanceId: string; readonly generation: number }
    >();
    const codexLaunchStopFences: Array<{
      readonly homeIdentities: readonly string[];
      readonly runtimeGeneration?: string;
    }> = [];

    const recordCodexLaunchStopFence = (
      homeIdentities: readonly string[],
      runtimeGeneration: string | undefined,
    ): void => {
      if (
        codexLaunchStopFences.some(
          (fence) =>
            fence.homeIdentities.length === homeIdentities.length &&
            fence.homeIdentities.every((identity) => homeIdentities.includes(identity)) &&
            fence.runtimeGeneration === runtimeGeneration,
        )
      ) {
        return;
      }
      codexLaunchStopFences.push({
        homeIdentities,
        ...(runtimeGeneration ? { runtimeGeneration } : {}),
      });
    };

    const hasProviderInstanceLaunchBeforeFence = (
      providerInstanceId: string,
      fenceGeneration: number,
    ): boolean =>
      Array.from(activeProviderInstanceLaunchClaims.values()).some(
        (claim) =>
          claim.providerInstanceId === providerInstanceId && claim.generation < fenceGeneration,
      );

    const waitForProviderInstanceLaunchesBeforeFence = (
      providerInstanceId: string,
      fenceGeneration: number,
    ): Effect.Effect<void> =>
      Effect.callback<void>((resume) => {
        const removeWaiter = () => {
          const waiters = providerInstanceLaunchDrainWaiters.get(providerInstanceId);
          if (!waiters) return;
          waiters.delete(check);
          if (waiters.size === 0) {
            providerInstanceLaunchDrainWaiters.delete(providerInstanceId);
          }
        };
        const check = () => {
          removeWaiter();
          if (!hasProviderInstanceLaunchBeforeFence(providerInstanceId, fenceGeneration)) {
            resume(Effect.void);
            return;
          }
          let waiters = providerInstanceLaunchDrainWaiters.get(providerInstanceId);
          if (!waiters) {
            waiters = new Set();
            providerInstanceLaunchDrainWaiters.set(providerInstanceId, waiters);
          }
          waiters.add(check);
        };
        check();
        return Effect.sync(removeWaiter);
      });

    const fenceProviderInstanceLaunchesAndWait: NonNullable<
      ProviderServiceShape["fenceProviderInstanceLaunchesAndWait"]
    > = (input) =>
      Effect.suspend(() => {
        const providerInstanceId = String(input.providerInstanceId).trim();
        if (!providerInstanceId) {
          return Effect.fail(
            toValidationError(
              "ProviderService.fenceProviderInstanceLaunchesAndWait",
              "A provider instance id is required.",
            ),
          );
        }
        const fenceGeneration =
          (providerInstanceLaunchGenerations.get(providerInstanceId) ?? 0) + 1;
        providerInstanceLaunchGenerations.set(providerInstanceId, fenceGeneration);
        return waitForProviderInstanceLaunchesBeforeFence(providerInstanceId, fenceGeneration);
      });

    const upsertStoppedSessionBinding = (
      session: ProviderSession,
      stoppedAt: string,
      lastRuntimeEvent = "provider.stopAll",
      stopMarker?: CodexAccountRuntimeStopMarker,
      lifecycleGeneration?: string,
    ): Effect.Effect<void, ProviderSessionDirectoryWriteError> =>
      directory.upsert({
        threadId: session.threadId,
        provider: session.provider,
        providerInstanceId: session.providerInstanceId ?? session.provider,
        runtimeMode: session.runtimeMode,
        status: "stopped",
        ...(lifecycleGeneration !== undefined ? { lifecycleGeneration } : {}),
        ...(session.resumeCursor !== undefined ? { resumeCursor: session.resumeCursor } : {}),
        runtimePayload: {
          ...toRuntimePayloadFromSession(session, credentialsFingerprintKey, {
            lastRuntimeEvent,
            lastRuntimeEventAt: stoppedAt,
            ...(lifecycleGeneration !== undefined ? { lifecycleGeneration } : {}),
          }),
          ...(stopMarker
            ? {
                [CODEX_ACCOUNT_RUNTIME_LIFECYCLE_GENERATION_KEY]: stopMarker.lifecycleGeneration,
                [CODEX_ACCOUNT_RUNTIME_STOP_MARKER_KEY]: stopMarker,
              }
            : {}),
          activeTurnId: null,
        },
      });

    const stopCodexAccountRuntimeScope = (
      input: Parameters<NonNullable<ProviderServiceShape["stopCodexAccountRuntimes"]>>[0],
      registeredScope?: CodexRegisteredRuntimeStopScope,
    ) =>
      Effect.gen(function* () {
        const adapter = yield* registry.getByProvider("codex");
        const stopAccountContextsAndWait = (adapter as Partial<CodexAdapterShape>)
          .stopAccountContextsAndWait;
        if (!stopAccountContextsAndWait) {
          return yield* toValidationError(
            "ProviderService.stopCodexAccountRuntimes",
            "The configured Codex adapter cannot stop account-scoped runtimes.",
          );
        }
        const stoppedRuntimeGeneration = normalizedRuntimeGeneration(input.runtimeGeneration);
        const { stoppedHomeIdentities, stoppedAccountIdentity, credentialFence } =
          yield* Effect.try({
            try: () => ({
              stoppedHomeIdentities: codexHomeIdentitiesForLaunch("codex", { codex: input }),
              stoppedAccountIdentity: codexAccountIdentityForLaunch("codex", { codex: input }),
              credentialFence: readCodexCredentialFence(input),
            }),
            catch: (cause) =>
              toValidationError(
                "ProviderService.stopCodexAccountRuntimes",
                "Failed to resolve Codex account lifecycle identities.",
                cause,
              ),
          });
        if (stoppedHomeIdentities !== undefined) {
          recordCodexLaunchStopFence(stoppedHomeIdentities, stoppedRuntimeGeneration);
        }
        const bindingsBeforeStop = new Map(
          (yield* directory.listBindings()).map((binding) => [binding.threadId, binding] as const),
        );
        const stopRegistered = (adapter as Partial<CodexAdapterShape>)
          .stopRegisteredAccountScopeAndWait;
        if (registeredScope && !stopRegistered)
          return yield* toValidationError(
            "ProviderService.stopCodexAccountRuntimes",
            "Codex 适配器无法安全停止已登记的账户进程。",
          );
        const stoppedSessions = yield* registeredScope
          ? stopRegistered!(registeredScope)
          : stopAccountContextsAndWait(input);
        const stoppedAt = new Date().toISOString();
        yield* Effect.forEach(
          stoppedSessions,
          (session) =>
            Effect.gen(function* () {
              clearRuntimeIdleTimer(session.threadId);
              const bindingStopped = yield* withBindingWriteLock(
                session.threadId,
                Effect.gen(function* () {
                  const currentBinding = Option.getOrUndefined(
                    yield* directory.getBinding(session.threadId),
                  );
                  const bindingBeforeStop = bindingsBeforeStop.get(session.threadId);
                  const runtimeGenerationBeforeStop =
                    readPersistedCodexRuntimeGeneration(bindingBeforeStop?.runtimePayload) ??
                    readCodexAccountRuntimeStopMarker(bindingBeforeStop?.runtimePayload)
                      ?.runtimeGeneration;
                  const currentRuntimeGeneration =
                    readPersistedCodexRuntimeGeneration(currentBinding?.runtimePayload) ??
                    readCodexAccountRuntimeStopMarker(currentBinding?.runtimePayload)
                      ?.runtimeGeneration;
                  const lifecycleChangedWhileStopping =
                    readCodexAccountRuntimeLifecycleGeneration(
                      bindingBeforeStop?.runtimePayload,
                    ) !==
                    readCodexAccountRuntimeLifecycleGeneration(currentBinding?.runtimePayload);
                  const runtimeGenerationChanged =
                    runtimeGenerationBeforeStop !== currentRuntimeGeneration;
                  const currentRuntimeSessionId = readPersistedProviderRuntimeSessionId(
                    currentBinding?.runtimePayload,
                  );
                  const currentBindingIsStoppedSession =
                    currentBinding !== undefined &&
                    session.sessionId !== undefined &&
                    currentRuntimeSessionId === session.sessionId &&
                    currentBinding.provider === session.provider &&
                    (session.providerInstanceId === undefined ||
                      currentBinding.providerInstanceId === session.providerInstanceId);
                  const currentSessionConflictsWithStoppedSession =
                    session.sessionId !== undefined &&
                    currentRuntimeSessionId !== undefined &&
                    currentRuntimeSessionId !== session.sessionId;
                  const bindingIdentityChanged =
                    (bindingBeforeStop === undefined) !== (currentBinding === undefined) ||
                    (currentBinding !== undefined &&
                      currentBinding.provider !== session.provider) ||
                    (currentBinding !== undefined &&
                      session.providerInstanceId !== undefined &&
                      currentBinding.providerInstanceId !== session.providerInstanceId) ||
                    (bindingBeforeStop !== undefined &&
                      currentBinding !== undefined &&
                      (currentBinding.provider !== bindingBeforeStop.provider ||
                        currentBinding.providerInstanceId !==
                          bindingBeforeStop.providerInstanceId));
                  if (
                    currentSessionConflictsWithStoppedSession ||
                    (!currentBindingIsStoppedSession &&
                      (bindingIdentityChanged ||
                        lifecycleChangedWhileStopping ||
                        runtimeGenerationChanged))
                  ) {
                    // A fresh launch successfully replaced the stopped
                    // runtime before this projection write acquired the
                    // thread lock. The lifecycle token is authoritative;
                    // generation comparison preserves the same protection for
                    // legacy bindings, including one-sided undefined values.
                    return false;
                  }
                  const hydrated: ProviderSession = {
                    ...session,
                    providerInstanceId:
                      session.providerInstanceId ??
                      currentBinding?.providerInstanceId ??
                      session.provider,
                  };
                  const lifecycleGeneration = randomUUID();
                  const stopMarker: CodexAccountRuntimeStopMarker = {
                    lifecycleGeneration,
                    ...(stoppedAccountIdentity ? { accountIdentity: stoppedAccountIdentity } : {}),
                    ...(stoppedHomeIdentities ? { homeIdentities: stoppedHomeIdentities } : {}),
                    ...(registeredScope || credentialFence
                      ? {
                          privateHomeIdentity:
                            registeredScope?.privateHomeIdentity ??
                            credentialFence!.privateHomeIdentity,
                        }
                      : {}),
                    ...(stoppedRuntimeGeneration
                      ? { runtimeGeneration: stoppedRuntimeGeneration }
                      : {}),
                    stoppedAt,
                  };
                  const providerLifecycleGeneration = randomUUID();
                  yield* upsertStoppedSessionBinding(
                    hydrated,
                    stoppedAt,
                    "provider.stopCodexAccountRuntimes",
                    stopMarker,
                    providerLifecycleGeneration,
                  );
                  lifecycle.adoptCurrent(session.threadId, providerLifecycleGeneration);
                  return true;
                }),
              );
              if (bindingStopped) {
                retireRuntimeIdleGeneration(session.threadId);
              }
            }),
          { discard: true },
        );
      });

    const stopCodexAccountRuntimes: NonNullable<
      ProviderServiceShape["stopCodexAccountRuntimes"]
    > = (input) =>
      Effect.gen(function* () {
        if (input.credentialFence || !codexStateBindings)
          return yield* stopCodexAccountRuntimeScope(input);
        const adapter = yield* registry.getByProvider("codex");
        const listScopes = (adapter as Partial<CodexAdapterShape>).listAccountRuntimeScopes;
        const activeScopes = listScopes ? yield* listScopes(input) : [];
        const bindings = yield* directory.listBindings();
        const targets = yield* Effect.try({
          try: () => {
            const selected = new Map<string, Parameters<typeof stopCodexAccountRuntimeScope>[0]>();
            const privatePath = input.shadowHomePath ?? input.homePath;
            if (!privatePath || !input.accountId) return selected;
            const privateIdentity = canonicalizeCodexHomeIdentityPath(privatePath);
            for (const binding of bindings) {
              const persisted = readPersistedProviderOptions(binding.runtimePayload)?.codex;
              if (
                persisted?.accountId !== input.accountId ||
                !persisted.shadowHomePath ||
                canonicalizeCodexHomeIdentityPath(persisted.shadowHomePath) !== privateIdentity ||
                (input.runtimeGeneration && input.runtimeGeneration !== persisted.runtimeGeneration)
              )
                continue;
              const prior = codexBindingRequest(binding);
              if (!prior) continue;
              // Never derive teardown generations from current auth/config.
              // The old signed ref remains valid after disable/refresh/logout.
              const target = codexStateBindings.restoreStop(prior)!;
              selected.set(target.reference, target.options);
            }
            return selected;
          },
          catch: (cause) =>
            toValidationError(
              "ProviderService.stopCodexAccountRuntimes",
              cause instanceof Error ? cause.message : "Codex 原账户绑定无法安全停止。",
              cause,
            ),
        });
        if (targets.size === 0 && activeScopes.length === 0)
          return yield* stopCodexAccountRuntimeScope(input);
        const stopped = new Set<string>();
        const scopeKey = (
          accountId: string | undefined,
          privateHomeIdentity: string,
          generation: string | undefined,
        ) => JSON.stringify([accountId, privateHomeIdentity, generation ?? null]);
        for (const scope of activeScopes) {
          const key = scopeKey(
            scope.options.accountId,
            scope.privateHomeIdentity,
            scope.options.runtimeGeneration,
          );
          if (stopped.has(key)) continue;
          yield* stopCodexAccountRuntimeScope(scope.options, scope);
          stopped.add(key);
        }
        for (const target of targets.values()) {
          const fence = readCodexCredentialFence(target)!;
          const key = scopeKey(
            target.accountId,
            fence.privateHomeIdentity,
            target.runtimeGeneration,
          );
          if (stopped.has(key)) continue;
          yield* stopCodexAccountRuntimeScope(target);
          stopped.add(key);
        }
      });

    const listSessions: ProviderServiceShape["listSessions"] = () =>
      Effect.gen(function* () {
        const activeSessions = (yield* Effect.forEach(adapters, (adapter) =>
          adapter.listSessions(),
        )).flatMap((sessions) => sessions);
        const persistedBindings = yield* directory.listThreadIds().pipe(
          Effect.flatMap((threadIds) =>
            Effect.forEach(
              threadIds,
              (threadId) =>
                directory
                  .getBinding(threadId)
                  .pipe(Effect.orElseSucceed(() => Option.none<ProviderRuntimeBinding>())),
              { concurrency: "unbounded" },
            ),
          ),
          Effect.orElseSucceed(() => [] as Array<Option.Option<ProviderRuntimeBinding>>),
        );
        const bindingsByThreadId = new Map(
          EffectArray.getSomes(persistedBindings).map(
            (binding) => [binding.threadId, binding] as const,
          ),
        );

        return activeSessions.map((session) => {
          const binding = bindingsByThreadId.get(session.threadId);
          if (!binding || binding.provider !== session.provider) {
            return session;
          }
          const bindingProviderInstanceId =
            binding.providerInstanceId ?? readPersistedProviderInstanceId(binding.runtimePayload);
          if (
            session.providerInstanceId !== undefined &&
            bindingProviderInstanceId !== undefined &&
            session.providerInstanceId !== bindingProviderInstanceId
          ) {
            return session;
          }

          const overrides: {
            resumeCursor?: ProviderSession["resumeCursor"];
            runtimeMode?: ProviderSession["runtimeMode"];
            providerInstanceId?: ProviderSession["providerInstanceId"];
          } = {};
          if (session.resumeCursor === undefined && binding.resumeCursor !== undefined) {
            overrides.resumeCursor = binding.resumeCursor;
          }
          if (binding.runtimeMode !== undefined) {
            overrides.runtimeMode = binding.runtimeMode;
          }
          if (bindingProviderInstanceId !== undefined) {
            overrides.providerInstanceId = bindingProviderInstanceId;
          }
          return Object.assign({}, session, overrides);
        });
      });

    const upsertSessionBinding = (
      session: ProviderSession,
      threadId: ThreadId,
      extra?: {
        readonly lifecycleGeneration?: string;
        readonly modelSelection?: unknown;
        readonly providerOptions?: unknown;
        readonly enableComputerControl?: boolean;
        readonly autoApproveMossTools?: boolean;
        readonly additionalDirectories?: ReadonlyArray<string>;
        readonly providerInstanceId?: string;
        readonly lastRuntimeEvent?: string;
        readonly lastRuntimeEventAt?: string;
        readonly runtimePayload?: Record<string, unknown>;
        readonly launchOptionsAuthoritative?: boolean;
      },
    ) =>
      Effect.gen(function* () {
        const managedHomeAuthority = yield* Effect.tryPromise({
          try: () =>
            readManagedHomeAuthority(
              Schema.is(ProviderStartOptions)(extra?.providerOptions)
                ? extra.providerOptions
                : undefined,
            ),
          catch: (cause) =>
            toValidationError(
              "ProviderService.persistSession",
              "Managed home ownership could not be verified.",
              cause,
            ),
        });
        return yield* directory.upsert({
          threadId,
          provider: session.provider,
          providerInstanceId:
            session.providerInstanceId ?? extra?.providerInstanceId ?? session.provider,
          runtimeMode: session.runtimeMode,
          status: toRuntimeStatus(session),
          ...(extra?.lifecycleGeneration !== undefined
            ? { lifecycleGeneration: extra.lifecycleGeneration }
            : {}),
          ...(session.resumeCursor !== undefined ? { resumeCursor: session.resumeCursor } : {}),
          runtimePayload: {
            ...toRuntimePayloadFromSession(session, credentialsFingerprintKey, {
              ...extra,
              managedHomeAuthority,
            }),
            ...extra?.runtimePayload,
          },
        });
      });

    const markThreadStopped = (
      threadId: ThreadId,
      stoppedAt: string,
      session?: ProviderSession,
    ): Effect.Effect<void, ProviderSessionDirectoryWriteError> =>
      session
        ? sessionWithPersistedProviderInstance(session).pipe(
            Effect.flatMap((hydratedSession) =>
              directory.upsert({
                threadId,
                provider: hydratedSession.provider,
                providerInstanceId: hydratedSession.providerInstanceId ?? hydratedSession.provider,
                runtimeMode: hydratedSession.runtimeMode,
                status: "stopped",
                ...(hydratedSession.resumeCursor !== undefined
                  ? { resumeCursor: hydratedSession.resumeCursor }
                  : {}),
                runtimePayload: {
                  ...toRuntimePayloadFromSession(hydratedSession, credentialsFingerprintKey, {
                    lastRuntimeEvent: "provider.stopAll",
                    lastRuntimeEventAt: stoppedAt,
                  }),
                  activeTurnId: null,
                },
              }),
            ),
          )
        : directory.getBinding(threadId).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new ProviderValidationError({
                      operation: "ProviderService.markThreadStopped",
                      issue: `No persisted provider binding found for thread '${threadId}'.`,
                    }),
                  ),
                onSome: (binding) =>
                  directory.upsert({
                    threadId,
                    provider: binding.provider,
                    providerInstanceId: binding.providerInstanceId,
                    ...(binding.adapterKey !== undefined ? { adapterKey: binding.adapterKey } : {}),
                    ...(binding.runtimeMode !== undefined
                      ? { runtimeMode: binding.runtimeMode }
                      : {}),
                    status: "stopped",
                    runtimePayload: {
                      activeTurnId: null,
                      lastRuntimeEvent: "provider.stopAll",
                      lastRuntimeEventAt: stoppedAt,
                    },
                  }),
              }),
            ),
          );

    let runtimeCursorWriteVersion = 0;
    let shutdownStartedAt: string | undefined;
    const latestRuntimeCursorWriteByThread = new Map<
      ThreadId,
      { readonly version: number; readonly resumeCursor: unknown }
    >();

    // Runtime events are where adapters surface provider-native ids. Capture
    // the live cursor before queueing the durable write so shutdown cannot
    // delete the adapter session while an earlier event is waiting on SQLite.
    const captureResumeCursorFromActiveSession = (
      event: ProviderRuntimeEvent,
    ): Effect.Effect<unknown | null | undefined> => {
      if (!shouldRefreshResumeCursorForEvent(event)) {
        return Effect.succeed(undefined);
      }

      return Effect.gen(function* () {
        if (!Schema.is(ProviderKind)(event.provider)) {
          return undefined;
        }
        const adapter = yield* registry.getByProvider(event.provider);
        const sessions = yield* adapter.listSessions();
        const activeSession = sessions.find(
          (session) =>
            session.threadId === event.threadId &&
            (event.providerInstanceId === undefined ||
              sessionMatchesProviderInstance(session, event.providerInstanceId)),
        );
        return activeSession?.resumeCursor;
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("provider.session.resume_cursor_refresh_failed", {
            threadId: event.threadId,
            provider: event.provider,
            eventType: event.type,
            cause: Cause.pretty(cause),
          }).pipe(Effect.as(undefined)),
        ),
      );
    };

    // Turn ids whose terminal runtime event has already been observed, keyed by
    // thread. sendTurn consults this immediately before its post-dispatch
    // "running" upsert: a turn that settles before that write lands (e.g. a
    // pre-start cancellation) must not be re-marked as running afterwards.
    // A single slot per thread is not enough — sendTurn is not serialized per
    // thread, so overlapping sends can both settle pre-write and the second
    // completion would evict the first turn's marker before its send checked
    // it. Markers are retained only while dispatches are in flight, and each
    // sendTurn consumes its own marker.
    const recentlyCompletedTurnsByThread = new Map<ThreadId, Set<string>>();
    const recordRecentlyCompletedTurn = (threadId: ThreadId, turnId: string): void => {
      let turns = recentlyCompletedTurnsByThread.get(threadId);
      if (turns === undefined) {
        turns = new Set();
        recentlyCompletedTurnsByThread.set(threadId, turns);
      }
      turns.delete(turnId);
      turns.add(turnId);
    };
    const consumeRecentlyCompletedTurn = (threadId: ThreadId, turnId: string): boolean => {
      const turns = recentlyCompletedTurnsByThread.get(threadId);
      if (turns === undefined || !turns.has(turnId)) {
        return false;
      }
      turns.delete(turnId);
      if (turns.size === 0) {
        recentlyCompletedTurnsByThread.delete(threadId);
      }
      return true;
    };

    // Serializes binding writes for a thread between the runtime-event handler
    // and sendTurn's post-dispatch write. Without it a terminal event could
    // land between sendTurn's settled-turn check and its "running" upsert and
    // still be overwritten. Lifecycle events are low-frequency, so a per-thread
    // mutex adds no meaningful contention. Queue registration is synchronous,
    // so concurrent callers cannot mint two locks or overtake an earlier write.
    const bindingWriteLock = makeKeyedLock<ThreadId>();
    const withBindingWriteLock = bindingWriteLock.withLock;

    interface StartedTurnPersistenceInput {
      readonly threadId: ThreadId;
      readonly provider: ProviderRuntimeBinding["provider"];
      readonly providerInstanceId?: ProviderRuntimeBinding["providerInstanceId"];
      readonly turnId: string;
      readonly generation: number;
      /** Lifecycle generation that owned the dispatch; persisted atomically. */
      readonly lifecycleGeneration?: string;
      readonly resumeCursor?: unknown;
      readonly modelSelection?: unknown;
      readonly lastRuntimeEvent: string;
    }
    interface ThreadDispatchState {
      nextGeneration: number;
      latestGeneration: number;
      ownerGeneration: number;
      readonly inFlightGenerations: Set<number>;
      readonly outstandingTurnIds: Set<string>;
      readonly successfulResults: Map<number, StartedTurnPersistenceInput>;
    }
    const dispatchStateByThread = new Map<ThreadId, ThreadDispatchState>();
    const getDispatchState = (threadId: ThreadId): ThreadDispatchState => {
      let state = dispatchStateByThread.get(threadId);
      if (!state) {
        state = {
          nextGeneration: 0,
          latestGeneration: 0,
          ownerGeneration: 0,
          inFlightGenerations: new Set(),
          outstandingTurnIds: new Set(),
          successfulResults: new Map(),
        };
        dispatchStateByThread.set(threadId, state);
      }
      return state;
    };
    const beginTurnDispatch = (threadId: ThreadId): number => {
      const state = getDispatchState(threadId);
      const generation = state.nextGeneration + 1;
      state.nextGeneration = generation;
      state.latestGeneration = generation;
      state.inFlightGenerations.add(generation);
      return generation;
    };
    const cleanupDispatchState = (threadId: ThreadId): void => {
      const state = dispatchStateByThread.get(threadId);
      if (
        state &&
        state.inFlightGenerations.size === 0 &&
        state.outstandingTurnIds.size === 0 &&
        state.successfulResults.size === 0
      ) {
        dispatchStateByThread.delete(threadId);
      }
    };
    const rememberSuccessfulTurnDispatch = (input: StartedTurnPersistenceInput): void => {
      const state = getDispatchState(input.threadId);
      state.outstandingTurnIds.add(input.turnId);
      state.successfulResults.set(input.generation, input);
    };
    const hasAmbiguousTerminalTurn = (threadId: ThreadId): boolean => {
      const state = dispatchStateByThread.get(threadId);
      return (
        state !== undefined &&
        (state.outstandingTurnIds.size > 1 ||
          state.inFlightGenerations.size > 1 ||
          (state.outstandingTurnIds.size > 0 && state.inFlightGenerations.size > 0))
      );
    };

    const persistStartedTurn = (input: StartedTurnPersistenceInput) => {
      let persistenceAttempted = false;
      const rollbackFailedPersistence = Effect.sync(() => {
        if (!persistenceAttempted) return;
        const state = dispatchStateByThread.get(input.threadId);
        state?.successfulResults.delete(input.generation);
        state?.outstandingTurnIds.delete(input.turnId);
        cleanupDispatchState(input.threadId);
      });
      const markPersistenceSucceeded = (ownsLifecycle: boolean): void => {
        const state = getDispatchState(input.threadId);
        if (ownsLifecycle) state.ownerGeneration = input.generation;
        for (const generation of state.successfulResults.keys()) {
          if (generation <= input.generation) state.successfulResults.delete(generation);
        }
      };

      return withBindingWriteLock(
        input.threadId,
        Effect.gen(function* () {
          // Older successful results stay retained while newer invocations are
          // unresolved. If every newer generation fails, settlement promotes
          // the newest retained result through this same persistence path.
          if (getDispatchState(input.threadId).latestGeneration !== input.generation) {
            return;
          }
          const existingBinding = yield* directory.getBinding(input.threadId);
          const enableComputerControl =
            Option.isSome(existingBinding) &&
            readPersistedComputerControl(existingBinding.value.runtimePayload);
          // The row must keep the generation that owned this dispatch alongside
          // the computer-control flag, atomically with the turn intent write.
          // A retained older dispatch settling after a lifecycle rotation must
          // never regress the row: only persist a generation that is still
          // current.
          const dispatchLifecycleGeneration =
            input.lifecycleGeneration !== undefined &&
            lifecycle.currentGeneration(input.threadId) === input.lifecycleGeneration
              ? input.lifecycleGeneration
              : undefined;
          const completedBeforePersistence = consumeRecentlyCompletedTurn(
            input.threadId,
            input.turnId,
          );
          if (completedBeforePersistence) {
            getDispatchState(input.threadId).outstandingTurnIds.delete(input.turnId);
          }
          persistenceAttempted = true;
          if (completedBeforePersistence) {
            // An existing row may already belong to a newer overlapping turn;
            // the delayed result must not overwrite any of its metadata. With
            // no row, preserve the live-fallback behavior by creating an
            // explicitly stopped binding from the settled dispatch result.
            if (Option.isSome(existingBinding)) {
              markPersistenceSucceeded(false);
              return;
            }
            yield* directory.upsert({
              threadId: input.threadId,
              provider: input.provider,
              ...(input.providerInstanceId !== undefined
                ? { providerInstanceId: input.providerInstanceId }
                : {}),
              status: "stopped",
              ...(dispatchLifecycleGeneration !== undefined
                ? { lifecycleGeneration: dispatchLifecycleGeneration }
                : {}),
              ...(input.resumeCursor !== undefined ? { resumeCursor: input.resumeCursor } : {}),
              ...(input.modelSelection !== undefined || enableComputerControl
                ? {
                    runtimePayload: {
                      ...(input.modelSelection !== undefined
                        ? { modelSelection: input.modelSelection }
                        : {}),
                      ...(enableComputerControl ? { enableComputerControl: true } : {}),
                    },
                  }
                : {}),
            });
            markPersistenceSucceeded(false);
            return;
          }

          // Clear again under the binding lock. This orders active-turn writes
          // against terminal-event scheduling even if dispatch took long
          // enough for an older terminal event to arrive in the meantime.
          clearRuntimeIdleTimer(input.threadId);
          yield* directory.upsert({
            threadId: input.threadId,
            provider: input.provider,
            ...(input.providerInstanceId !== undefined
              ? { providerInstanceId: input.providerInstanceId }
              : {}),
            status: "running",
            ...(dispatchLifecycleGeneration !== undefined
              ? { lifecycleGeneration: dispatchLifecycleGeneration }
              : {}),
            ...(input.resumeCursor !== undefined ? { resumeCursor: input.resumeCursor } : {}),
            runtimePayload: {
              ...(input.modelSelection !== undefined
                ? { modelSelection: input.modelSelection }
                : {}),
              ...(enableComputerControl ? { enableComputerControl: true } : {}),
              activeTurnId: input.turnId,
              ...(input.provider === "codex" ? { codexTurnSettlement: null } : {}),
              lastRuntimeEvent: input.lastRuntimeEvent,
              lastRuntimeEventAt: new Date().toISOString(),
            },
          });
          markPersistenceSucceeded(true);
        }),
      ).pipe(Effect.onError(() => rollbackFailedPersistence));
    };

    const finishTurnDispatch = (
      threadId: ThreadId,
      generation: number,
    ): Effect.Effect<void, ProviderSessionDirectoryWriteError> =>
      Effect.gen(function* () {
        const candidate = yield* Effect.sync(() => {
          const state = getDispatchState(threadId);
          state.inFlightGenerations.delete(generation);
          if (state.latestGeneration === generation && !state.successfulResults.has(generation)) {
            state.latestGeneration = Math.max(
              state.ownerGeneration,
              ...state.inFlightGenerations,
              ...state.successfulResults.keys(),
            );
          }
          return state.successfulResults.get(state.latestGeneration);
        });
        if (candidate !== undefined) {
          yield* persistStartedTurn(candidate);
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            const state = dispatchStateByThread.get(threadId);
            if (state?.inFlightGenerations.size === 0) {
              recentlyCompletedTurnsByThread.delete(threadId);
            }
            cleanupDispatchState(threadId);
          }),
        ),
      );

    const runTurnDispatch = <A, E, R>(
      threadId: ThreadId,
      dispatch: (generation: number) => Effect.Effect<A, E, R>,
    ) =>
      runIdleSensitiveProviderWork(
        threadId,
        Effect.suspend(() => {
          const generation = beginTurnDispatch(threadId);
          return dispatch(generation).pipe(
            Effect.ensuring(finishTurnDispatch(threadId, generation).pipe(Effect.ignore)),
          );
        }),
      );

    const updateSessionBindingFromRuntimeEvent = (
      event: ProviderRuntimeEvent,
    ): Effect.Effect<void> => {
      // Subagent-scoped events carry the parent thread id with the child
      // identity in providerRefs. Their turn/session lifecycle belongs to the
      // child thread and must not touch the parent binding — a stopped
      // subagent would otherwise clear the parent's active turn and break
      // main-thread interrupts for the rest of the turn.
      if (event.providerRefs?.providerParentThreadId !== undefined) {
        return Effect.void;
      }
      switch (event.type) {
        case "session.started":
        case "session.state.changed":
        case "thread.started":
        case "thread.state.changed":
        case "turn.started":
        case "turn.tasks.updated":
        case "model.rerouted":
        case "turn.completed":
        case "turn.aborted":
        case "session.exited":
        case "runtime.error":
          break;
        default:
          return Effect.sync(() => reconcileRuntimeIdleTimer(event));
      }

      return Effect.gen(function* () {
        const liveResumeCursor = yield* captureResumeCursorFromActiveSession(event);
        yield* withBindingWriteLock(
          event.threadId,
          Effect.gen(function* () {
            if (event.type === "turn.started" && event.turnId !== undefined) {
              getDispatchState(event.threadId).outstandingTurnIds.add(String(event.turnId));
            }
            if (
              (event.type === "turn.completed" || event.type === "turn.aborted") &&
              event.turnId !== undefined &&
              (dispatchStateByThread.get(event.threadId)?.inFlightGenerations.size ?? 0) > 0
            ) {
              recordRecentlyCompletedTurn(event.threadId, String(event.turnId));
            }
            const binding = Option.getOrUndefined(yield* directory.getBinding(event.threadId));
            if (!binding) {
              reconcileRuntimeIdleTimer(event);
              return;
            }
            if (binding.provider !== event.provider) {
              return;
            }
            if (
              event.lifecycleGeneration !== undefined &&
              binding.lifecycleGeneration !== event.lifecycleGeneration
            ) {
              // The pump gate lets a stale terminal event through only when it
              // can safely settle the thread: no current generation exists, or
              // the event still names the turn the binding has active. Mirror
              // that acceptance here, otherwise the accepted event is journaled
              // and published but the durable binding keeps the dead turn active
              // forever and the thread stays a reconciliation candidate.
              const staleTerminalSettlesThread =
                isTerminalRuntimeEvent(event) &&
                (lifecycle.currentGeneration(event.threadId) === undefined ||
                  (event.turnId !== undefined &&
                    runtimeActiveTurnId(binding.runtimePayload) === String(event.turnId)));
              if (!staleTerminalSettlesThread) {
                return;
              }
            }

            const currentActiveTurnId = runtimeActiveTurnId(binding.runtimePayload);
            if (
              event.type === "turn.started" &&
              !isStartedTurnApplicable({
                activeTurnId: currentActiveTurnId,
                eventTurnId: event.turnId === undefined ? undefined : String(event.turnId),
              })
            ) {
              return;
            }
            if (event.type === "turn.completed" || event.type === "turn.aborted") {
              const applicability = classifyTerminalTurnApplicability({
                activeTurnId: currentActiveTurnId,
                eventTurnId: event.turnId === undefined ? undefined : String(event.turnId),
                hasAmbiguousTurns: hasAmbiguousTerminalTurn(event.threadId),
              });
              if (!applicability.applicable) {
                if (event.turnId !== undefined) {
                  dispatchStateByThread
                    .get(event.threadId)
                    ?.outstandingTurnIds.delete(String(event.turnId));
                  cleanupDispatchState(event.threadId);
                }
                if (applicability.reason === "ambiguous-missing-turn-id") {
                  yield* Effect.logWarning("provider.session.ambiguous_terminal_event_ignored", {
                    threadId: event.threadId,
                    eventType: event.type,
                  });
                }
                return;
              }
              if (event.turnId === undefined && applicability.resolvedTurnId !== undefined) {
                recordRecentlyCompletedTurn(event.threadId, applicability.resolvedTurnId);
              }
              if (applicability.resolvedTurnId !== undefined) {
                dispatchStateByThread
                  .get(event.threadId)
                  ?.outstandingTurnIds.delete(applicability.resolvedTurnId);
                cleanupDispatchState(event.threadId);
              }
            }
            const activeTurnId =
              event.type === "turn.started"
                ? (event.turnId ?? null)
                : event.type === "thread.state.changed" && event.payload.state === "compacted"
                  ? (event.turnId ?? currentActiveTurnId)
                  : event.type === "turn.completed" ||
                      event.type === "turn.aborted" ||
                      (event.type === "thread.state.changed" &&
                        (event.payload.state === "archived" ||
                          event.payload.state === "closed" ||
                          event.payload.state === "error")) ||
                      event.type === "session.exited" ||
                      event.type === "runtime.error" ||
                      (event.type === "session.state.changed" &&
                        (event.payload.state === "ready" ||
                          event.payload.state === "stopped" ||
                          event.payload.state === "error"))
                    ? null
                    : currentActiveTurnId;
            const lastError = runtimeLastErrorForEvent(event);
            const resumeCursor = liveResumeCursor ?? binding.resumeCursor;
            const eventStatus = runtimeStatusForEvent(event, activeTurnId);
            // Cursor capture happens before the write lock. An event that began
            // before shutdown can therefore queue behind the stopped snapshot;
            // retain its cursor without reviving the durable runtime state.
            const preserveShutdownStop =
              shutdownStartedAt !== undefined && eventStatus === "running";
            const codexTurnSettlement =
              event.lifecycleGeneration === binding.lifecycleGeneration
                ? codexTurnSettlementForEvent(event)
                : undefined;

            yield* directory.upsert({
              threadId: event.threadId,
              provider: binding.provider,
              providerInstanceId: binding.providerInstanceId,
              ...(binding.adapterKey !== undefined ? { adapterKey: binding.adapterKey } : {}),
              ...(binding.runtimeMode !== undefined ? { runtimeMode: binding.runtimeMode } : {}),
              status: preserveShutdownStop ? "stopped" : eventStatus,
              ...(resumeCursor !== undefined ? { resumeCursor } : {}),
              runtimePayload: {
                ...(readPersistedComputerControl(binding.runtimePayload)
                  ? { enableComputerControl: true }
                  : {}),
                activeTurnId: preserveShutdownStop ? null : activeTurnId,
                lastRuntimeEvent: preserveShutdownStop ? "provider.stopAll" : event.type,
                lastRuntimeEventAt: preserveShutdownStop ? shutdownStartedAt : event.createdAt,
                ...(event.provider === "codex" && event.type === "turn.started"
                  ? { codexTurnSettlement: null }
                  : {}),
                ...(codexTurnSettlement !== undefined ? { codexTurnSettlement } : {}),
                ...(lastError !== undefined ? { lastError } : {}),
                ...(runtimeEventRetiredGatewayTurnAuthority(event)
                  ? { [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: true }
                  : {}),
              },
            });
            if (liveResumeCursor !== undefined && liveResumeCursor !== null) {
              runtimeCursorWriteVersion += 1;
              latestRuntimeCursorWriteByThread.set(event.threadId, {
                version: runtimeCursorWriteVersion,
                resumeCursor: liveResumeCursor,
              });
            }
            if (event.type === "session.exited") {
              const dispatchState = dispatchStateByThread.get(event.threadId);
              if (dispatchState) {
                // Invalidate adapter calls that were already in flight when the
                // session exited, then retain only the generations needed for
                // their eventual settlement/cleanup.
                dispatchState.latestGeneration = dispatchState.nextGeneration + 1;
                dispatchState.nextGeneration = dispatchState.latestGeneration;
                dispatchState.outstandingTurnIds.clear();
                dispatchState.successfulResults.clear();
              }
              recentlyCompletedTurnsByThread.delete(event.threadId);
              cleanupDispatchState(event.threadId);
            }
            reconcileRuntimeIdleTimer(event);
          }),
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("provider.session.runtime_binding_update_failed", {
            threadId: event.threadId,
            eventType: event.type,
            cause: Cause.pretty(cause),
          }),
        ),
      );
    };

    const providers = yield* registry.listProviders();
    const adapters = yield* Effect.forEach(providers, (provider) =>
      registry.getByProvider(provider),
    );
    const runtimeEventPumpHealth = makeProviderRuntimeEventPumpHealthRegistry(providers);
    type CodexTurnSettlement = {
      readonly threadId: ThreadId;
      readonly turnId: TurnId;
      readonly lifecycleGeneration: string | undefined;
      readonly settled: Deferred.Deferred<ProviderRuntimeStoppedTurn["state"]>;
    };
    const pendingCodexTurnSettlements = new Set<CodexTurnSettlement>();
    // Observe the target and register its latch under the same lock used by
    // canonical binding updates. A terminal cannot clear this active turn and
    // finish publishing between our snapshot and registration. The scope owns
    // the latch through all asynchronous control preparation, not just the RPC.
    const acquireStopTurnTarget = (threadId: ThreadId) =>
      Effect.acquireRelease(
        withBindingWriteLock(
          threadId,
          Effect.gen(function* () {
            const binding = Option.getOrUndefined(yield* directory.getBinding(threadId));
            const turnId = binding ? runtimeActiveTurnId(binding.runtimePayload) : undefined;
            const settlement: CodexTurnSettlement | undefined =
              binding?.provider === "codex" &&
              turnId !== undefined &&
              (options?.codexInterruptSettlementTimeoutMs ?? 2_000) > 0
                ? {
                    threadId,
                    turnId: TurnId.makeUnsafe(turnId),
                    lifecycleGeneration: binding.lifecycleGeneration,
                    settled: Deferred.makeUnsafe<ProviderRuntimeStoppedTurn["state"]>(),
                  }
                : undefined;
            if (settlement) pendingCodexTurnSettlements.add(settlement);
            return {
              binding,
              settlement,
              // One durable receipt per binding closes the earlier boundary:
              // canonical settlement may have cleared activeTurnId before this
              // Stop begins, while the projection still awaits ingestion.
              settledTurn: turnId === undefined ? readCodexTurnSettlement(binding) : undefined,
            };
          }),
        ),
        ({ settlement }) =>
          Effect.sync(() => {
            if (settlement) pendingCodexTurnSettlements.delete(settlement);
          }),
      );
    const settleCodexTurn = (event: ProviderRuntimeEvent) =>
      Effect.gen(function* () {
        const receipt = codexTurnSettlementForEvent(event);
        if (receipt === undefined) return;
        for (const pending of pendingCodexTurnSettlements) {
          if (
            pending.threadId === event.threadId &&
            pending.turnId === event.turnId &&
            pending.lifecycleGeneration === event.lifecycleGeneration
          )
            yield* Deferred.succeed(pending.settled, receipt.state);
        }
      });
    let scheduleRetiredGatewaySessionRecovery = (
      _event: ProviderRuntimeEvent,
    ): Effect.Effect<void> => Effect.void;
    const processRuntimeEvent = (event: ProviderRuntimeEvent): Effect.Effect<void, unknown> =>
      Effect.uninterruptible(
        Effect.suspend(() => {
          const journalAndPublish = (acceptedEvent: ProviderRuntimeEvent) =>
            correlateRuntimeEvent(acceptedEvent).pipe(
              Effect.map((correlated) =>
                correlated !== null && mcpApps
                  ? mcpApps.enrichRuntimeEvent(correlated)
                  : correlated,
              ),
              Effect.flatMap((canonicalEvent) => {
                if (canonicalEvent === null) {
                  return Effect.void;
                }
                return persistCanonicalRuntimeEvent(canonicalEvent).pipe(
                  Effect.flatMap((persisted) =>
                    Effect.sync(() => {
                      if (canonicalEvent.type === "turn.started") {
                        reconcileRuntimeIdleTimer(canonicalEvent);
                      }
                    }).pipe(
                      Effect.andThen(updateSessionBindingFromRuntimeEvent(canonicalEvent)),
                      Effect.andThen(publishRuntimeEvent(canonicalEvent, persisted)),
                      Effect.andThen(settleCodexTurn(canonicalEvent)),
                      Effect.andThen(scheduleRetiredGatewaySessionRecovery(canonicalEvent)),
                    ),
                  ),
                );
              }),
            );
          const canonicalEvent = event;
          if (
            event.lifecycleGeneration !== undefined &&
            lifecycle.currentGeneration(event.threadId) !== event.lifecycleGeneration
          ) {
            const currentGeneration = lifecycle.currentGeneration(event.threadId);
            // A stale-generation event is normally noise from a superseded
            // session, but settling events are the exception: they are the
            // only signal that can close out state whose runtime died after
            // its generation was rotated or retired (a stop, a recovery, or an
            // idle retire).
            //
            // Terminal events settle the turn/session. Dropping them strands
            // the thread "working" with a dead runtime until the reconciler or
            // an app restart intervenes, and silently discards the very error
            // that explains the death.
            //
            // Interaction resolutions (`user-input.resolved`,
            // `request.resolved`) settle a durable pending approval/user-input
            // row. A runtime that is torn down mid-turn (a Stop) cancels its
            // outstanding requests during teardown, and the generation has
            // already rotated by then — so this event is the only chance to
            // close the row. Dropping it left `projection_pending_interactions`
            // 'pending' forever: the sidebar showed "Awaiting Input" on an idle
            // thread and every answer failed with no session bound. This is
            // safe because the projection's resolved branch only applies a
            // resolution when the existing row's lifecycleGeneration matches
            // the event's, so a stale resolution can never clobber a newer
            // generation's row.
            //
            // A stale settling event is let through when either:
            //  - no current generation exists (nothing newer can be corrupted
            //    by settling the old session's state), or
            //  - the event still names the turn the binding considers active
            //    (a newer epoch has not started a different turn, so settling
            //    this turn cannot clobber newer state).
            // The items a dying turn force-closes (tool rows, a subagent call
            // and its final per-agent state) are as final as the turn end, and
            // are subject to the same active-turn check below.
            const staleEventIsSettling =
              (isStaleSettlingRuntimeEvent(event) || event.type === "item.completed") &&
              (currentGeneration === undefined || event.turnId !== undefined);
            if (
              currentGeneration !== undefined &&
              isSubagentChildRuntimeEvent(event) &&
              staleEventIsSettling
            ) {
              // A superseded session's subagent turns have no newer owner: the
              // replacement session never resumes them, and child events never
              // touch the parent binding. Their settling events (the turn end
              // and the tool rows it closes) are the only thing that settles the
              // child thread; an interrupt that rotated the generation would
              // otherwise leave it running with live tool rows.
              return Effect.logInfo("provider.session.stale_generation_terminal_event_accepted", {
                threadId: event.threadId,
                provider: event.provider,
                eventType: event.type,
                eventLifecycleGeneration: event.lifecycleGeneration,
                currentLifecycleGeneration: currentGeneration,
              }).pipe(Effect.andThen(() => journalAndPublish(canonicalEvent)));
            }
            if (!staleEventIsSettling) {
              // Warn, not debug: a persistent mismatch silently discards every
              // runtime event for the thread — the provider runs, the UI shows
              // nothing, and the runtime reconciler later settles the turn as
              // interrupted. This log line is the only way to see it happening.
              return Effect.logWarning("provider.session.stale_generation_event_ignored", {
                threadId: event.threadId,
                provider: event.provider,
                eventType: event.type,
                eventLifecycleGeneration: event.lifecycleGeneration,
                currentLifecycleGeneration: currentGeneration,
              });
            }
            if (currentGeneration !== undefined) {
              // A newer generation exists: only accept the stale settling event
              // when it still names the turn the binding has active. If the
              // binding already moved on (or is gone), keep dropping it.
              return directory.getBinding(event.threadId).pipe(
                Effect.flatMap((maybeBinding) => {
                  const binding = Option.getOrUndefined(maybeBinding);
                  const boundActiveTurnId = binding
                    ? runtimeActiveTurnId(binding.runtimePayload)
                    : undefined;
                  if (binding === undefined || boundActiveTurnId !== String(event.turnId)) {
                    return Effect.logWarning("provider.session.stale_generation_event_ignored", {
                      threadId: event.threadId,
                      provider: event.provider,
                      eventType: event.type,
                      eventLifecycleGeneration: event.lifecycleGeneration,
                      currentLifecycleGeneration: currentGeneration,
                    });
                  }
                  return Effect.logInfo(
                    "provider.session.stale_generation_terminal_event_accepted",
                    {
                      threadId: event.threadId,
                      provider: event.provider,
                      eventType: event.type,
                      eventLifecycleGeneration: event.lifecycleGeneration,
                      currentLifecycleGeneration: currentGeneration,
                    },
                  ).pipe(Effect.andThen(() => journalAndPublish(canonicalEvent)));
                }),
              );
            }
            // No current generation and the event settles state: fall through
            // so the stale session's exit/error/resolution settles the binding
            // and projection.
          }
          return journalAndPublish(canonicalEvent);
        }),
      );

    // Run the physical control first, then keep this generation current while
    // its exact terminal result drains through ingress and the durable journal.
    // Idle sessions and other providers incur no extra shutdown grace period.
    const withCodexTurnSettlement = (
      input: {
        readonly threadId: ThreadId;
        readonly settlement: CodexTurnSettlement | undefined;
        readonly settledTurn?: ProviderRuntimeStoppedTurn | undefined;
        readonly afterInterruptAck?: boolean;
        readonly operation?: string;
        readonly onSettled?: (receipt: ProviderRuntimeStoppedTurn) => void;
      },
      control: Effect.Effect<void, ProviderAdapterError>,
    ): Effect.Effect<ProviderValidationError | undefined, ProviderAdapterError> =>
      Effect.gen(function* () {
        const timeoutMs = options?.codexInterruptSettlementTimeoutMs ?? 2_000;
        const pending = input.settlement;
        if (pending === undefined) {
          yield* control;
          if (input.settledTurn) input.onSettled?.(input.settledTurn);
          return undefined;
        }
        return yield* Effect.gen(function* () {
          yield* control;
          const settled = yield* Deferred.await(pending.settled).pipe(
            Effect.interruptible,
            Effect.timeoutOption(Duration.millis(timeoutMs)),
          );
          if (Option.isSome(settled)) {
            input.onSettled?.({
              turnId: pending.turnId,
              lifecycleGeneration: pending.lifecycleGeneration,
              state: settled.value,
            });
            return undefined;
          }
          yield* Effect.logWarning("provider.codex.stop_terminal_wait_expired", {
            threadId: input.threadId,
            turnId: pending.turnId,
            lifecycleGeneration: pending.lifecycleGeneration,
            afterInterruptAck: input.afterInterruptAck === true,
          });
          return yield* processRuntimeEvent({
            type: "runtime.error",
            eventId: EventId.makeUnsafe(randomUUID()),
            provider: "codex",
            threadId: input.threadId,
            turnId: pending.turnId,
            createdAt: new Date().toISOString(),
            ...(pending.lifecycleGeneration !== undefined
              ? { lifecycleGeneration: pending.lifecycleGeneration }
              : {}),
            payload: {
              class: "provider_error",
              message: input.afterInterruptAck
                ? "Codex acknowledged Stop but did not report the turn's final status before its runtime was stopped."
                : "Codex runtime stopped before this turn reported its final status.",
            },
          }).pipe(
            Effect.tap(() =>
              Effect.sync(() =>
                input.onSettled?.({
                  turnId: pending.turnId,
                  lifecycleGeneration: pending.lifecycleGeneration,
                  state: "error",
                }),
              ),
            ),
            Effect.as(undefined),
            // Reap/retire even if this durable diagnostic fails, then return the
            // failure to the caller rather than a successful Stop receipt.
            Effect.catch((cause) =>
              Effect.succeed(
                toValidationError(
                  input.operation ?? "ProviderService.interruptTurn",
                  "Could not save the unconfirmed Codex Stop result.",
                  cause,
                ),
              ),
            ),
          );
        });
      });

    const recoverSessionForThread = (input: {
      readonly binding: ProviderRuntimeBinding;
      readonly operation: string;
    }) =>
      Effect.gen(function* () {
        const threadId = input.binding.threadId;
        const getCurrentBinding = () =>
          directory.getBinding(threadId).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    toValidationError(
                      input.operation,
                      `Cannot recover thread '${threadId}' because its provider binding was removed.`,
                    ),
                  ),
                onSome: Effect.succeed,
              }),
            ),
          );

        // Keep the retiring runtime's generation current until all of its
        // background work has settled and authority is renewed or the process
        // is stopped. Otherwise its terminal task event would be rejected as
        // stale and this drain
        // could wait forever.
        const renewedAdapter = yield* lifecycle.runCurrent(threadId, () =>
          Effect.gen(function* () {
            let binding = yield* getCurrentBinding();
            const requiresCredentialRotation =
              runtimePayloadRecord(binding.runtimePayload)[
                AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED
              ] === true;
            if (!requiresCredentialRotation) {
              return;
            }

            let adapter = yield* getAdapterForBinding(binding);
            if (!(yield* adapter.hasSession(threadId))) {
              return;
            }

            yield* waitForLiveRuntimeTasksToSettle(threadId);

            // The drain may have waited for a while. Re-read all durable
            // routing state before stopping anything.
            binding = yield* getCurrentBinding();
            if (
              runtimePayloadRecord(binding.runtimePayload)[
                AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED
              ] !== true
            ) {
              return;
            }
            adapter = yield* getAdapterForBinding(binding);
            if (!(yield* adapter.hasSession(threadId))) {
              return;
            }

            const activeSession = (yield* adapter.listSessions()).find(
              (session) => session.threadId === threadId,
            );
            if (activeSession?.resumeCursor !== undefined) {
              yield* withBindingWriteLock(
                threadId,
                directory.upsert({
                  threadId,
                  provider: binding.provider,
                  providerInstanceId: binding.providerInstanceId,
                  resumeCursor: activeSession.resumeCursor,
                }),
              );
            }
            if (
              adapter.renewAgentGatewayCredential &&
              (yield* adapter.renewAgentGatewayCredential(threadId))
            ) {
              yield* withBindingWriteLock(
                threadId,
                directory.upsert({
                  threadId,
                  provider: binding.provider,
                  providerInstanceId: binding.providerInstanceId,
                  runtimePayload: { [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: false },
                }),
              );
              return adapter;
            }
            yield* adapter.stopSession(threadId);
          }),
        );

        if (renewedAdapter) return renewedAdapter;

        return yield* lifecycle.run(threadId, (lease) =>
          Effect.gen(function* () {
            const binding = yield* getCurrentBinding();
            const hasPersistedResumeCursor = hasResumeCursor(binding.resumeCursor);
            const persistedCwd = readPersistedCwd(binding.runtimePayload);
            const persistedModelSelection = readPersistedModelSelection(binding.runtimePayload);
            const persistedProviderOptions = readPersistedProviderOptions(binding.runtimePayload);
            const persistedPayloadProviderInstanceId = readPersistedProviderInstanceId(
              binding.runtimePayload,
            );
            const persistedProviderInstanceId = providerInstanceIdFromBinding(binding);
            const hasProviderInstanceBinding = bindingHasExplicitProviderInstance({
              binding,
              persistedPayloadProviderInstanceId,
              persistedModelSelection,
            });
            const resolved = yield* resolveLaunchProviderInstance({
              operation: input.operation,
              ...providerKindConstraint(binding.provider),
              stateBinding: binding,
              initializeStateBinding: true,
              providerInstanceId: persistedProviderInstanceId,
              ...(persistedModelSelection ? { modelSelection: persistedModelSelection } : {}),
              ...(!hasProviderInstanceBinding && persistedProviderOptions
                ? {
                    providerOptions: persistedProviderOptions,
                    providerOptionsPrecedence: "caller" as const,
                  }
                : {}),
            });
            const currentContinuationIdentity =
              hasPersistedResumeCursor && binding.provider === resolved.instance.driver
                ? yield* prepareContinuationIdentityForCompatibility({
                    operation: input.operation,
                    provider: resolved.instance.driver,
                    providerOptions: resolved.providerOptions,
                    persistedIdentity: readPersistedContinuationIdentity(binding.runtimePayload),
                    readManagedHomeAuthority: () =>
                      readManagedHomeAuthority(resolved.providerOptions),
                  })
                : undefined;
            const canReusePersistedResumeCursor =
              hasPersistedResumeCursor &&
              persistedContinuationMatchesLaunch({
                binding,
                provider: resolved.instance.driver,
                providerInstanceId: resolved.instance.instanceId,
                providerOptions: resolved.providerOptions,
                credentialsFingerprintKey,
                currentIdentity: currentContinuationIdentity,
              });
            const expectedCodexContinuationGeneration = canReusePersistedResumeCursor
              ? codexSharedContinuationGeneration(currentContinuationIdentity)
              : undefined;
            if (
              canReusePersistedResumeCursor &&
              resolved.instance.driver === "codex" &&
              expectedCodexContinuationGeneration === undefined
            ) {
              return yield* toValidationError(
                input.operation,
                "Cannot recover a Codex native thread because the persisted continuation source has no verified generation.",
              );
            }
            if (
              hasPersistedResumeCursor &&
              providerUsesProtectedNativeContinuation(resolved.instance.driver) &&
              !canReusePersistedResumeCursor
            ) {
              return yield* toValidationError(
                input.operation,
                incompatibleContinuationMessage({
                  threadId: binding.threadId,
                  previousProvider: binding.provider,
                  previousInstanceId: providerInstanceIdFromBinding(binding),
                  nextProvider: resolved.instance.driver,
                  nextInstanceId: resolved.instance.instanceId,
                }),
              );
            }
            const adapter = yield* getAdapterForInstance(resolved.instance);
            const providerAdapter = yield* registry.getByProvider(resolved.instance.driver);
            const requiresCredentialRotation =
              runtimePayloadRecord(binding.runtimePayload)[
                AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED
              ] === true;
            const activeSession = (yield* providerAdapter.listSessions()).find(
              (session) => session.threadId === threadId,
            );

            // A concurrent recovery may have won between the drain and restart
            // phases. Adopt its fresh runtime instead of replacing it again.
            if (
              activeSession &&
              (yield* providerAdapter.hasSession(threadId)) &&
              !requiresCredentialRotation &&
              sessionMatchesProviderInstance(
                activeSession,
                resolved.instance.instanceId,
                persistedProviderInstanceId,
              )
            ) {
              lease.adopt(binding.lifecycleGeneration ?? "legacy");
              return adapter;
            }

            if (activeSession) {
              yield* providerAdapter.stopSession(threadId).pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning("provider.session.stop-stale-failed", {
                    threadId,
                    provider: providerAdapter.provider,
                    providerInstanceId: activeSession.providerInstanceId,
                    cause: Cause.pretty(cause),
                  }),
                ),
              );
            }

            if (
              activeSession &&
              requiresCredentialRotation &&
              (yield* providerAdapter.hasSession(threadId))
            ) {
              return yield* toValidationError(
                input.operation,
                `Cannot recover thread '${threadId}' because its retired provider runtime is still active.`,
              );
            }

            if (!canReusePersistedResumeCursor && !requiresCredentialRotation) {
              return yield* toValidationError(
                input.operation,
                `Cannot recover thread '${threadId}' because no provider resume state is persisted.`,
              );
            }

            const persistedComputerControl = readPersistedComputerControl(binding.runtimePayload);
            const persistedAutoApproveMossTools = readPersistedAutoApproveMossTools(
              binding.runtimePayload,
            );
            const persistedAdditionalDirectories = readPersistedAdditionalDirectories(
              binding.runtimePayload,
            );
            yield* validateAutoRuntimeMode(
              input.operation,
              resolved.instance.driver,
              binding.runtimeMode ?? "full-access",
            );
            yield* ensureProviderEnabled(resolved.instance.driver, input.operation);

            const resumeStartInput = {
              threadId,
              provider: resolved.instance.driver,
              providerInstanceId: resolved.instance.instanceId,
              lifecycleGeneration: lease.generation,
              ...(persistedCwd ? { cwd: persistedCwd } : {}),
              ...(resolved.modelSelection ? { modelSelection: resolved.modelSelection } : {}),
              ...(resolved.providerOptions ? { providerOptions: resolved.providerOptions } : {}),
              ...(persistedComputerControl ? { enableComputerControl: true } : {}),
              ...(persistedAutoApproveMossTools ? { autoApproveMossTools: true } : {}),
              ...(persistedAdditionalDirectories.length > 0
                ? { additionalDirectories: persistedAdditionalDirectories }
                : {}),
              ...(canReusePersistedResumeCursor ? { resumeCursor: binding.resumeCursor } : {}),
              ...(expectedCodexContinuationGeneration
                ? { expectedCodexContinuationGeneration }
                : {}),
              runtimeMode: binding.runtimeMode ?? "full-access",
            };
            // Prompt construction has already happened here. Only explicit startup
            // may replace lost native history and request a transcript recap.
            const resumed = yield* adapter.startSession(resumeStartInput);
            if (resumed.provider !== adapter.provider) {
              return yield* toValidationError(
                input.operation,
                `Adapter/provider mismatch while recovering thread '${threadId}'. Expected '${adapter.provider}', received '${resumed.provider}'.`,
              );
            }
            const resumedWithInstance: ProviderSession = {
              ...resumed,
              providerInstanceId: resolved.instance.instanceId,
            };

            yield* withBindingWriteLock(
              threadId,
              upsertSessionBinding(resumedWithInstance, threadId, {
                lifecycleGeneration: lease.generation,
                ...(resolved.modelSelection ? { modelSelection: resolved.modelSelection } : {}),
                ...(resolved.providerOptions ? { providerOptions: resolved.providerOptions } : {}),
                ...(persistedComputerControl ? { enableComputerControl: true } : {}),
                ...(persistedAutoApproveMossTools ? { autoApproveMossTools: true } : {}),
                additionalDirectories: persistedAdditionalDirectories,
                launchOptionsAuthoritative: true,
              }).pipe(
                Effect.andThen(
                  requiresCredentialRotation
                    ? directory.upsert({
                        threadId,
                        provider: binding.provider,
                        providerInstanceId: binding.providerInstanceId,
                        runtimePayload: {
                          [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: false,
                          ...(persistedComputerControl ? { enableComputerControl: true } : {}),
                          ...(persistedAutoApproveMossTools ? { autoApproveMossTools: true } : {}),
                        },
                      })
                    : Effect.void,
                ),
              ),
            );
            lease.commit();
            return adapter;
          }),
        );
      });

    const retiredGatewaySessionRecoveries = new Set<ThreadId>();
    scheduleRetiredGatewaySessionRecovery = (event) => {
      if (
        (event.type !== "turn.completed" && event.type !== "turn.aborted") ||
        !runtimeEventRetiredGatewayTurnAuthority(event)
      ) {
        return Effect.void;
      }

      return Effect.suspend(() => {
        if (retiredGatewaySessionRecoveries.has(event.threadId)) {
          return Effect.void;
        }
        retiredGatewaySessionRecoveries.add(event.threadId);

        const rotate = (input: { readonly onlyIfStillRequired: boolean }) =>
          Effect.gen(function* () {
            const binding = Option.getOrUndefined(yield* directory.getBinding(event.threadId));
            if (!binding) return;
            // A turn or Stop since the first attempt may already have rotated or
            // retired the runtime; a retry never starts one nobody asked for.
            if (
              input.onlyIfStillRequired &&
              runtimePayloadRecord(binding.runtimePayload)[
                AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED
              ] !== true
            )
              return;
            yield* recoverSessionForThread({
              binding,
              operation: "ProviderService.proactiveGatewayCredentialRotation",
            });
          });

        return Effect.gen(function* () {
          // The terminal event is already durable and published. Rotate the
          // retired bearer now, while the user is reading the response, so the
          // next turn does not pay for process teardown and thread/resume.
          yield* Effect.yieldNow;
          yield* rotate({ onlyIfStillRequired: false });
        }).pipe(
          // Rotation is housekeeping. When the old runtime could not be proven
          // gone (a busy machine, a slow process-tree helper), try once more
          // while the person is still reading, so their next message does not
          // have to retire the old process tree first.
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.logWarning("provider.session.proactive_gateway_rotation_retrying", {
                  threadId: event.threadId,
                  provider: event.provider,
                  cause: Cause.pretty(cause),
                }).pipe(
                  Effect.andThen(
                    Effect.sleep(
                      Duration.millis(
                        options?.proactiveGatewayRotationRetryDelayMs ??
                          PROACTIVE_GATEWAY_ROTATION_RETRY_DELAY_MS,
                      ),
                    ),
                  ),
                  Effect.andThen(rotate({ onlyIfStillRequired: true })),
                ),
          ),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.logWarning("provider.session.proactive_gateway_rotation_failed", {
                  threadId: event.threadId,
                  provider: event.provider,
                  cause: Cause.pretty(cause),
                }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              retiredGatewaySessionRecoveries.delete(event.threadId);
            }),
          ),
          Effect.forkIn(runtimeEventProducerScope),
          Effect.asVoid,
        );
      });
    };

    // Each Adapter has one supervised journal-first pump. Per-event retry holds
    // the current queue item until durable acceptance succeeds; stream restart
    // covers unexpected completion/defects without provider-specific fallbacks.
    // Start the pumps only after proactive recovery is installed so even an
    // immediately queued terminal event can schedule credential rotation.
    yield* Effect.forEach(adapters, (adapter) =>
      runProviderRuntimeEventPump({
        provider: adapter.provider,
        stream: adapter.streamEvents,
        batchAssistantText:
          options?.persistRuntimeEvent !== undefined &&
          adapter.runtimeEventDelivery === "fresh-ids-once",
        onTextBatchFlusher: (flush) => {
          if (flush === undefined) textBatchFlushers.delete(adapter.provider);
          else textBatchFlushers.set(adapter.provider, flush);
        },
        processEvent: processRuntimeEvent,
        updateHealth: runtimeEventPumpHealth.update,
        isPermanentFailure: (cause) =>
          Option.match(Cause.findErrorOption(cause), {
            onNone: () => false,
            onSome: (error) => error instanceof PersistenceDecodeError,
          }),
        ...(options?.quarantineRuntimeEvent !== undefined
          ? { quarantineEvent: options.quarantineRuntimeEvent }
          : {}),
        ...(options?.runtimeEventRetryBaseDelayMs !== undefined
          ? { retryBaseDelayMs: options.runtimeEventRetryBaseDelayMs }
          : {}),
        ...(options?.runtimeEventRetryMaxDelayMs !== undefined
          ? { retryMaxDelayMs: options.runtimeEventRetryMaxDelayMs }
          : {}),
      }).pipe(Effect.forkIn(runtimeEventProducerScope)),
    ).pipe(Effect.asVoid);

    const findLiveSession = (threadId: ThreadId) =>
      Effect.gen(function* () {
        const matches = yield* Effect.forEach(
          adapters,
          (adapter) =>
            adapter.listSessions().pipe(
              Effect.flatMap((sessions) => {
                const session = sessions.find((candidate) => candidate.threadId === threadId);
                return session
                  ? adapter
                      .hasSession(threadId)
                      .pipe(Effect.map((active) => (active ? { adapter, session } : null)))
                  : Effect.succeed(null);
              }),
              Effect.orElseSucceed(() => null),
            ),
          { concurrency: "unbounded" },
        );
        return matches.find((match) => match !== null) ?? null;
      });

    const stopStaleSessionsForThread = (input: {
      readonly threadId: ThreadId;
      readonly provider: ProviderKind;
      readonly providerInstanceId: string;
    }): Effect.Effect<void> =>
      Effect.forEach(
        adapters,
        (adapter) =>
          Effect.gen(function* () {
            const binding = Option.getOrUndefined(
              yield* directory
                .getBinding(input.threadId)
                .pipe(Effect.orElseSucceed(() => Option.none<ProviderRuntimeBinding>())),
            );
            const bindingProviderInstanceId =
              binding?.provider === adapter.provider
                ? providerInstanceIdFromBinding(binding)
                : undefined;
            const activeSessions = yield* adapter.listSessions();
            const staleSession = activeSessions.find((session) => {
              if (session.threadId !== input.threadId) {
                return false;
              }
              if (adapter.provider !== input.provider) {
                return true;
              }
              return !sessionMatchesProviderInstance(
                session,
                input.providerInstanceId,
                bindingProviderInstanceId,
              );
            });
            if (!staleSession) {
              return;
            }
            yield* adapter.stopSession(input.threadId).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("provider.session.stop-stale-failed", {
                  threadId: input.threadId,
                  provider: adapter.provider,
                  providerInstanceId: staleSession.providerInstanceId,
                  cause: Cause.pretty(cause),
                }),
              ),
            );
          }),
        { discard: true, concurrency: "unbounded" },
      ).pipe(Effect.asVoid);

    const providerInstanceExists = (input: {
      readonly operation: string;
      readonly instanceId: string;
      readonly provider: string;
    }) =>
      serverSettings.getSettings.pipe(
        Effect.mapError((cause) =>
          toValidationError(input.operation, "Failed to load provider instance settings.", cause),
        ),
        Effect.map((settings) =>
          Boolean(
            resolveProviderInstance(settings, {
              instanceId: input.instanceId,
              ...providerKindConstraint(input.provider),
            }),
          ),
        ),
      );

    const resolveRoutableSession = (input: {
      readonly threadId: ThreadId;
      readonly operation: string;
      readonly allowRecovery: boolean;
      /** Stop/cleanup paths must still route sessions of disabled instances. */
      readonly allowDisabled?: boolean;
      /**
       * Stop/cleanup paths must also tear down runtimes whose provider
       * instance was deleted from settings; those route by the persisted
       * binding (or live session) instead of failing instance resolution.
       */
      readonly allowDeleted?: boolean;
    }) =>
      Effect.gen(function* () {
        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        if (!binding) {
          // Startup extension prompts can fire before startSession has persisted
          // the provider binding, but the adapter already owns a live session.
          const live = yield* findLiveSession(input.threadId);
          if (live) {
            const liveProviderInstanceId = live.session.providerInstanceId ?? live.session.provider;
            if (input.allowDeleted === true) {
              const exists = yield* providerInstanceExists({
                operation: input.operation,
                instanceId: liveProviderInstanceId,
                provider: live.session.provider,
              });
              if (!exists) {
                return {
                  adapter: live.adapter,
                  threadId: input.threadId,
                  providerInstanceId: liveProviderInstanceId,
                  isActive: true,
                  lifecycleGeneration: lifecycle.currentGeneration(input.threadId),
                } as const;
              }
            }
            const resolved = yield* resolveLaunchProviderInstance({
              operation: input.operation,
              provider: live.session.provider,
              providerInstanceId: liveProviderInstanceId,
              ...(input.allowDisabled !== undefined ? { allowDisabled: input.allowDisabled } : {}),
            });
            return {
              adapter: yield* getAdapterForInstance(
                resolved.instance,
                input.allowDisabled !== undefined
                  ? { allowDisabled: input.allowDisabled }
                  : undefined,
              ),
              threadId: input.threadId,
              providerInstanceId: resolved.instance.instanceId,
              isActive: true,
              lifecycleGeneration: lifecycle.currentGeneration(input.threadId),
            } as const;
          }
          return yield* new ProviderValidationError({
            operation: input.operation,
            issue: `Cannot route thread '${input.threadId}' because no persisted provider binding exists.`,
            reason: "runtime-unavailable",
          });
        }
        const persistedProviderInstanceId = providerInstanceIdFromBinding(binding);
        if (input.allowDeleted === true) {
          const exists = yield* providerInstanceExists({
            operation: input.operation,
            instanceId: persistedProviderInstanceId,
            provider: binding.provider,
          });
          if (!exists) {
            const adapter = yield* getAdapterForBinding(
              binding,
              input.allowDisabled !== undefined
                ? { allowDisabled: input.allowDisabled }
                : undefined,
            );
            return {
              adapter,
              threadId: input.threadId,
              providerInstanceId: persistedProviderInstanceId,
              isActive: yield* adapter.hasSession(input.threadId),
              lifecycleGeneration: binding.lifecycleGeneration,
            } as const;
          }
        }
        const resolved = input.allowRecovery
          ? yield* resolveLaunchProviderInstance({
              operation: input.operation,
              ...providerKindConstraint(binding.provider),
              providerInstanceId: persistedProviderInstanceId,
              ...(input.allowDisabled !== undefined ? { allowDisabled: input.allowDisabled } : {}),
            })
          : undefined;
        const adapter = resolved
          ? yield* getAdapterForInstance(
              resolved.instance,
              input.allowDisabled !== undefined
                ? { allowDisabled: input.allowDisabled }
                : undefined,
            )
          : yield* getAdapterForBinding(
              binding,
              input.allowDisabled !== undefined
                ? { allowDisabled: input.allowDisabled }
                : undefined,
            );
        const providerAdapter = Schema.is(ProviderKind)(binding.provider)
          ? yield* registry.getByProvider(binding.provider)
          : adapter;
        const routedProviderInstanceId =
          resolved?.instance.instanceId ?? persistedProviderInstanceId;

        const activeSession = (yield* providerAdapter.listSessions()).find(
          (session) => session.threadId === input.threadId,
        );
        const requiresCredentialRotation =
          runtimePayloadRecord(binding.runtimePayload)[
            AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED
          ] === true;
        // A live adapter session whose persisted generation no longer matches
        // the thread's current generation is a zombie: its runtime events are
        // rejected by the stale-generation gate, so a turn routed into it can
        // produce no visible output and the thread appears wedged. Recovery-
        // capable callers (turn sends) must replace it instead of fast-pathing
        // into it. Control-plane callers (interrupts, responses) keep routing
        // to the live session — stopping a wedged runtime is the user's escape
        // hatch and must keep working.
        const bindingMatchesCurrentGeneration =
          binding.lifecycleGeneration === undefined ||
          binding.lifecycleGeneration === lifecycle.currentGeneration(input.threadId);
        if (
          activeSession !== undefined &&
          (yield* providerAdapter.hasSession(input.threadId)) &&
          sessionMatchesProviderInstance(
            activeSession,
            routedProviderInstanceId,
            persistedProviderInstanceId,
          ) &&
          (!input.allowRecovery || (bindingMatchesCurrentGeneration && !requiresCredentialRotation))
        ) {
          return {
            adapter,
            providerInstanceId: routedProviderInstanceId,
            isActive: true,
            lifecycleGeneration: binding.lifecycleGeneration,
          } as const;
        }

        if (activeSession) {
          yield* stopStaleSessionsForThread({
            threadId: input.threadId,
            provider: adapter.provider,
            providerInstanceId: routedProviderInstanceId,
          });
        }

        if (!input.allowRecovery) {
          return {
            adapter,
            providerInstanceId: routedProviderInstanceId,
            isActive: false,
            lifecycleGeneration: binding.lifecycleGeneration,
          } as const;
        }

        return {
          adapter: yield* recoverSessionForThread({ binding, operation: input.operation }),
          providerInstanceId: routedProviderInstanceId,
          isActive: true,
          lifecycleGeneration: lifecycle.currentGeneration(input.threadId),
        } as const;
      });

    const startSessionWithOutcome: NonNullable<ProviderServiceShape["startSessionWithOutcome"]> = (
      threadId,
      rawInput,
      outcomeOptions,
    ) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderService.startSession",
          schema: ProviderSessionStartInput,
          payload: rawInput,
        });

        const resolvedProvider = parsed.provider ?? parsed.modelSelection?.provider;
        if (resolvedProvider === undefined) {
          return yield* toValidationError(
            "provider.session.start",
            "startSession requires an explicit provider or modelSelection with a provider",
          );
        }
        if (!Schema.is(ProviderKind)(resolvedProvider)) {
          return yield* toValidationError(
            "ProviderService.startSession",
            `Unknown provider '${resolvedProvider}'.`,
          );
        }
        const { cwd: requestedCwd, ...requestOptions } = parsed;
        let sessionCwd = requestedCwd;
        if (workspaceQuery && serverConfig) {
          const lookupError = () =>
            toValidationError("provider.session.start", "Could not verify the thread workspace.");
          const thread = Option.getOrUndefined(
            yield* workspaceQuery.getThreadShellById(threadId).pipe(Effect.mapError(lookupError)),
          );
          if (thread) {
            const project = Option.getOrUndefined(
              yield* workspaceQuery
                .getProjectShellById(thread.projectId)
                .pipe(Effect.mapError(lookupError)),
            );
            if (!project) return yield* lookupError();
            if (project.kind === "chat" || !sessionCwd) {
              sessionCwd = yield* resolveThreadExecutionWorkspace({
                thread,
                project,
                config: serverConfig,
                query: workspaceQuery,
              });
              if (project.kind === "chat" && !sessionCwd) return yield* lookupError();
            }
          }
        }
        const input = {
          ...requestOptions,
          ...(sessionCwd === undefined ? {} : { cwd: sessionCwd }),
          threadId,
          provider: resolvedProvider,
        };
        // Reject disabled providers before waiting on lifecycle work, then
        // check again immediately before spawning in case settings changed.
        yield* ensureProviderEnabled(resolvedProvider, "ProviderService.startSession");
        // An explicit start is the recovery authority for a failed retirement,
        // but it must never interleave with one still in progress. Capture the
        // exact settled fence so this replacement cannot delete a newer fence
        // that was published while provider startup was running.
        const replacementFence = yield* waitForCurrentInterruptionFence(threadId);
        clearRuntimeIdleTimer(threadId);
        yield* waitForRuntimeIdleStop(threadId);
        const requestedProviderInstanceId =
          input.providerInstanceId ?? input.modelSelection?.instanceId ?? input.provider;
        const readPersistedInstanceId = (binding: ProviderRuntimeBinding) =>
          binding.providerInstanceId ??
          readPersistedProviderInstanceId(binding.runtimePayload) ??
          binding.provider;
        const resolveStartInstance = (binding: ProviderRuntimeBinding | undefined) =>
          Effect.gen(function* () {
            const sharedSwitch = outcomeOptions?.sharedAccountSwitch;
            if (sharedSwitch) {
              const settings = yield* serverSettings.getSettings.pipe(
                Effect.mapError((cause) =>
                  toValidationError(
                    "ProviderService.startSession",
                    "无法读取服务端账号设置。",
                    cause,
                  ),
                ),
              );
              const ref = yield* Effect.try({
                try: () => signedSourceReference(binding),
                catch: (cause) =>
                  toValidationError(
                    "ProviderService.startSession",
                    "原对话的共享历史绑定无效。",
                    cause,
                  ),
              });
              if (
                !binding ||
                binding.provider !== sharedSwitch.provider ||
                parsed.provider !== sharedSwitch.provider ||
                providerInstanceIdFromBinding(binding) !== sharedSwitch.from ||
                requestedProviderInstanceId !== sharedSwitch.to ||
                ref !== sharedSwitch.sourceReference ||
                !settings.providers[sharedSwitch.provider].shareStateAcrossAccounts ||
                !hasResumeCursor(binding.resumeCursor) ||
                readPersistedContinuationResetRequested(binding.runtimePayload) ||
                hasResumeCursor(input.resumeCursor)
              ) {
                return yield* toValidationError(
                  "ProviderService.startSession",
                  "账号或共享历史已变化，请重新选择；原对话仍保留原历史。",
                );
              }
            }
            const persistedProviderInstanceId = binding
              ? readPersistedInstanceId(binding)
              : undefined;
            const persistedBindingMatchesRequest =
              binding !== undefined &&
              (parsed.provider === undefined || binding.provider === parsed.provider) &&
              persistedProviderInstanceId === requestedProviderInstanceId;
            const persistedProviderOptions = persistedBindingMatchesRequest
              ? readPersistedProviderOptions(binding.runtimePayload)
              : undefined;
            const resolved = yield* resolveLaunchProviderInstance({
              operation: "ProviderService.startSession",
              ...(binding ? { stateBinding: binding } : {}),
              initializeStateBinding: true,
              provider: parsed.provider,
              providerInstanceId: requestedProviderInstanceId,
              ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
              ...((input.providerOptions ?? persistedProviderOptions)
                ? { providerOptions: input.providerOptions ?? persistedProviderOptions }
                : {}),
            });
            if (
              sharedSwitch &&
              (resolved.instance.driver !== sharedSwitch.provider ||
                signedTargetReference(sharedSwitch.provider, resolved.providerOptions) !==
                  sharedSwitch.targetReference)
            ) {
              return yield* toValidationError(
                "ProviderService.startSession",
                "目标账号的凭据或历史目录已变化，请重新选择。",
              );
            }
            return { resolved, persistedProviderInstanceId, persistedProviderOptions } as const;
          });
        // Resolve the instance up front so the driver's adapter can prepare a
        // session replacement before the lifecycle lock is taken. The lifecycle
        // re-resolves against the then-current binding and rejects a driver change.
        const { resolved: initialResolved } = yield* resolveStartInstance(
          Option.getOrUndefined(yield* directory.getBinding(threadId)),
        );
        const adapter = yield* getAdapterForInstance(initialResolved.instance);
        yield* ensureProviderEnabled(adapter.provider, "ProviderService.startSession");
        yield* validateAutoRuntimeMode(
          "ProviderService.startSession",
          adapter.provider,
          input.runtimeMode,
        );
        let retiredSession: ProviderSession | undefined;
        let preparedStart: ProviderAdapterShape<ProviderAdapterError>["startSession"] | undefined;
        const prepareReplacement = adapter.prepareSessionReplacement
          ? Effect.gen(function* () {
              const binding = Option.getOrUndefined(yield* directory.getBinding(threadId));
              const { resolved } = yield* resolveStartInstance(binding);
              const prepared = yield* adapter.prepareSessionReplacement!({
                ...input,
                providerInstanceId: resolved.instance.instanceId,
                ...(resolved.providerOptions !== undefined
                  ? { providerOptions: resolved.providerOptions }
                  : {}),
              });
              retiredSession = prepared?.previousSession;
              preparedStart = prepared?.startSession;
            })
          : undefined;
        return yield* lifecycle.run(
          threadId,
          (lease) =>
            Effect.gen(function* () {
              const persistedBinding = Option.getOrUndefined(yield* directory.getBinding(threadId));
              const { resolved, persistedProviderInstanceId } =
                yield* resolveStartInstance(persistedBinding);
              if (
                resolved.instance.instanceId !== initialResolved.instance.instanceId ||
                resolved.instance.driver !== adapter.provider
              ) {
                return yield* toValidationError(
                  "ProviderService.startSession",
                  `Provider instance '${resolved.instance.instanceId}' changed while its session was starting.`,
                );
              }
              const hasExplicitResumeCursor = input.resumeCursor !== undefined;
              const currentContinuationIdentity =
                (hasExplicitResumeCursor && resolved.instance.driver === "codex") ||
                (persistedBinding !== undefined &&
                  persistedBinding.provider === resolved.instance.driver)
                  ? yield* prepareContinuationIdentityForCompatibility({
                      operation: "ProviderService.startSession",
                      provider: resolved.instance.driver,
                      providerOptions: resolved.providerOptions,
                      readManagedHomeAuthority: () =>
                        readManagedHomeAuthority(resolved.providerOptions),
                      persistedIdentity: readPersistedContinuationIdentity(
                        persistedBinding?.runtimePayload,
                      ),
                      ...(hasExplicitResumeCursor && resolved.instance.driver === "codex"
                        ? { explicitResume: true }
                        : {}),
                    })
                  : undefined;
              const bindingMatchesResolvedInstance =
                persistedBinding?.provider === resolved.instance.driver &&
                persistedProviderInstanceId === resolved.instance.instanceId;
              const exactPersistedLaunchMatch =
                persistedBinding !== undefined &&
                persistedLaunchMatchesExactly({
                  binding: persistedBinding,
                  provider: resolved.instance.driver,
                  providerInstanceId: resolved.instance.instanceId,
                  providerOptions: resolved.providerOptions,
                  credentialsFingerprintKey,
                });
              const continuationCompatible =
                persistedBinding !== undefined &&
                persistedContinuationMatchesLaunch({
                  binding: persistedBinding,
                  provider: resolved.instance.driver,
                  providerInstanceId: resolved.instance.instanceId,
                  providerOptions: resolved.providerOptions,
                  credentialsFingerprintKey,
                  currentIdentity: currentContinuationIdentity,
                });
              const hasAvailableResumeCursor =
                input.resumeCursor !== undefined ||
                hasResumeCursor(retiredSession?.resumeCursor) ||
                hasResumeCursor(persistedBinding?.resumeCursor);
              const continuationResetRequested =
                persistedBinding !== undefined &&
                readPersistedContinuationResetRequested(persistedBinding.runtimePayload);
              const abandonsOtherProviderContinuation =
                outcomeOptions?.abandonOtherProviderContinuation === true &&
                persistedBinding !== undefined &&
                persistedBinding.provider !== resolved.instance.driver;
              const canReusePersistedResumeCursor =
                persistedBinding !== undefined &&
                hasResumeCursor(persistedBinding.resumeCursor) &&
                continuationCompatible;
              if (outcomeOptions?.sharedAccountSwitch && !canReusePersistedResumeCursor) {
                return yield* toValidationError(
                  "ProviderService.startSession",
                  "目标账号不能恢复原对话，请保留原历史。",
                );
              }
              if (
                persistedBinding !== undefined &&
                !continuationResetRequested &&
                !abandonsOtherProviderContinuation &&
                ((!hasAvailableResumeCursor && !exactPersistedLaunchMatch) ||
                  (hasAvailableResumeCursor && !continuationCompatible)) &&
                (providerUsesProtectedNativeContinuation(persistedBinding.provider) ||
                  providerUsesProtectedNativeContinuation(resolved.instance.driver))
              ) {
                yield* Effect.sync(() => scheduleRuntimeIdleStop(threadId));
                return yield* toValidationError(
                  "ProviderService.startSession",
                  incompatibleContinuationMessage({
                    threadId,
                    previousProvider: persistedBinding.provider,
                    previousInstanceId: providerInstanceIdFromBinding(persistedBinding),
                    nextProvider: resolved.instance.driver,
                    nextInstanceId: resolved.instance.instanceId,
                  }),
                );
              }
              const effectiveResumeCursor =
                input.forkSourceResumeCursor !== undefined
                  ? undefined
                  : (input.resumeCursor ??
                    // A replacement retired for another account or endpoint must
                    // not hand its native cursor to the new runtime.
                    (canReusePersistedResumeCursor ? retiredSession?.resumeCursor : undefined) ??
                    (persistedBinding && canReusePersistedResumeCursor
                      ? persistedBinding.resumeCursor
                      : undefined));
              const expectedCodexContinuationGeneration =
                hasResumeCursor(effectiveResumeCursor) && resolved.instance.driver === "codex"
                  ? codexSharedContinuationGeneration(currentContinuationIdentity)
                  : undefined;
              if (
                hasResumeCursor(effectiveResumeCursor) &&
                resolved.instance.driver === "codex" &&
                expectedCodexContinuationGeneration === undefined
              ) {
                yield* Effect.sync(() => scheduleRuntimeIdleStop(threadId));
                return yield* toValidationError(
                  "ProviderService.startSession",
                  "Cannot resume a Codex native thread because the selected continuation source has no verified generation.",
                );
              }
              const persistedPriorTranscriptBootstrapPending =
                persistedBinding !== undefined &&
                bindingMatchesResolvedInstance &&
                runtimePayloadRecord(persistedBinding.runtimePayload)[
                  PRIOR_TRANSCRIPT_BOOTSTRAP_PENDING
                ] === true;
              const { resumeCursor: _inputResumeCursor, ...adapterStartInput } = input;
              const effectiveProviderOptions = resolved.providerOptions;
              const effectiveComputerControl =
                input.enableComputerControl ??
                (persistedBinding !== undefined && bindingMatchesResolvedInstance
                  ? readPersistedComputerControl(persistedBinding.runtimePayload)
                  : false);
              const effectiveAutoApproveMossTools =
                input.autoApproveMossTools ??
                (persistedBinding?.provider === input.provider
                  ? readPersistedAutoApproveMossTools(persistedBinding.runtimePayload)
                  : false);
              let replacementStarted = false;
              const startupLifecycle = new ProviderStartupLifecycle();
              const startAndPersistReplacement = Effect.gen(function* () {
                yield* ensureProviderEnabled(
                  resolved.instance.driver,
                  "ProviderService.startSession",
                );
                yield* stopStaleSessionsForThread({
                  threadId,
                  provider: resolved.instance.driver,
                  providerInstanceId: resolved.instance.instanceId,
                });
                const resolvedAdapterStartInput = {
                  ...adapterStartInput,
                  provider: resolved.instance.driver,
                  providerInstanceId: resolved.instance.instanceId,
                  enableComputerControl: effectiveComputerControl,
                  autoApproveMossTools: effectiveAutoApproveMossTools,
                  lifecycleGeneration: lease.generation,
                  ...(resolved.modelSelection !== undefined
                    ? { modelSelection: resolved.modelSelection }
                    : {}),
                  ...(effectiveProviderOptions !== undefined
                    ? { providerOptions: effectiveProviderOptions }
                    : {}),
                  ...(hasResumeCursor(effectiveResumeCursor)
                    ? { resumeCursor: effectiveResumeCursor }
                    : {}),
                  ...(expectedCodexContinuationGeneration
                    ? { expectedCodexContinuationGeneration }
                    : {}),
                  ...(resolved.managedClaudeRoleModels
                    ? { managedClaudeRoleModels: resolved.managedClaudeRoleModels }
                    : {}),
                };
                // A provider start that never returns holds this thread's
                // lifecycle lock and the caller's command slot forever. Bound it,
                // retire whatever the adapter may have half-spawned, and fail
                // with text the caller can surface as a session error.
                startupLifecycle.transition("starting");
                startupLifecycle.transition("handshaking");
                // The lifecycle is updated inside observeProviderStartup; these taps
                // only log the already-recorded outcome.
                const started = yield* observeProviderStartup(
                  startAdapterWithStaleSessionFallback(
                    adapter,
                    resolvedAdapterStartInput,
                    preparedStart,
                    outcomeOptions?.sharedAccountSwitch === undefined,
                  ),
                  { lifecycle: startupLifecycle, timeout: PROVIDER_START_SESSION_TIMEOUT },
                ).pipe(
                  Effect.tapError((cause) =>
                    Effect.logError("provider.session.start_failed", {
                      threadId,
                      provider: input.provider,
                      startup: startupLifecycle.snapshot(),
                      cause: cause instanceof Error ? cause.message : String(cause),
                    }),
                  ),
                  Effect.onInterrupt(() =>
                    Effect.logInfo("provider.session.start_cancelled", {
                      threadId,
                      provider: input.provider,
                      startup: startupLifecycle.snapshot(),
                    }),
                  ),
                );
                if (Option.isNone(started)) {
                  // Read before the start is retired: what the CLI was still doing,
                  // so the person is told why and what to do, not only "too slow".
                  const pendingStartup = readPendingStartup(adapter, threadId);
                  yield* Effect.logError("provider session start exceeded its deadline", {
                    threadId,
                    provider: input.provider,
                    timeoutMs: Duration.toMillis(PROVIDER_START_SESSION_TIMEOUT),
                    startup: startupLifecycle.snapshot(),
                    ...(pendingStartup ? { pendingStartup } : {}),
                  });
                  yield* adapter.stopSession(threadId).pipe(
                    Effect.timeoutOption(PROVIDER_STOP_SESSION_TIMEOUT),
                    Effect.catchCause((cause) =>
                      Effect.logWarning("failed to retire a timed-out provider session start", {
                        threadId,
                        provider: input.provider,
                        cause: Cause.pretty(cause),
                      }),
                    ),
                  );
                  return yield* toValidationError(
                    "ProviderService.startSession",
                    `Provider '${input.provider}' did not finish starting within ${Duration.toMillis(
                      PROVIDER_START_SESSION_TIMEOUT,
                    )}ms for thread '${threadId}'.${pendingStartup ? ` ${pendingStartup}` : ""}`,
                  );
                }
                const { session, staleSessionFallbackOccurred } = started.value;
                startupLifecycle.transition("ready");
                replacementStarted = true;
                const nativeResumeAttempted = hasResumeCursor(effectiveResumeCursor);
                const nativeResumeSucceeded =
                  nativeResumeAttempted && !staleSessionFallbackOccurred
                    ? (adapter.didResumeSession?.(resolvedAdapterStartInput, session) ??
                      !outcomeOptions?.sharedAccountSwitch)
                    : false;
                if (outcomeOptions?.sharedAccountSwitch && !nativeResumeSucceeded) {
                  yield* adapter.stopSession(threadId);
                  replacementStarted = false;
                  return yield* toValidationError(
                    "ProviderService.startSession",
                    "目标账号未能恢复原生对话，已停止新进程；原历史保留。",
                  );
                }
                const priorTranscriptBootstrapPending =
                  !outcomeOptions?.sharedAccountSwitch &&
                  (persistedPriorTranscriptBootstrapPending ||
                    staleSessionFallbackOccurred ||
                    abandonsOtherProviderContinuation ||
                    ((nativeResumeAttempted ||
                      outcomeOptions?.registerPriorTranscriptBootstrapOnFreshStart === true) &&
                      !nativeResumeSucceeded));

                if (session.provider !== adapter.provider) {
                  return yield* toValidationError(
                    "ProviderService.startSession",
                    `Adapter/provider mismatch: requested '${adapter.provider}', received '${session.provider}'.`,
                  );
                }
                const sessionWithInstance: ProviderSession = {
                  ...session,
                  providerInstanceId: resolved.instance.instanceId,
                };

                yield* withBindingWriteLock(
                  threadId,
                  upsertSessionBinding(sessionWithInstance, threadId, {
                    modelSelection: resolved.modelSelection,
                    providerOptions: effectiveProviderOptions,
                    providerInstanceId: resolved.instance.instanceId,
                    enableComputerControl: effectiveComputerControl,
                    autoApproveMossTools: effectiveAutoApproveMossTools,
                    additionalDirectories: input.additionalDirectories ?? [],
                    lifecycleGeneration: lease.generation,
                    launchOptionsAuthoritative: true,
                    runtimePayload: {
                      [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: false,
                      ...(effectiveComputerControl ? { enableComputerControl: true } : {}),
                      [PRIOR_TRANSCRIPT_BOOTSTRAP_PENDING]: priorTranscriptBootstrapPending,
                    },
                  }),
                );
                lease.commit();
                startupLifecycle.transition("running");
                const startupSnapshot = startupLifecycle.snapshot();
                yield* Effect.logDebug("provider.session.started", {
                  threadId,
                  provider: resolved.instance.driver,
                  startup: startupSnapshot,
                  startupDurationsMs: startupPhaseDurations(startupSnapshot),
                });
                if (
                  replacementFence !== undefined &&
                  providerInterruptionFences.get(threadId) === replacementFence
                ) {
                  providerInterruptionFences.delete(threadId);
                }

                return {
                  session: sessionWithInstance,
                  nativeResumeAttempted,
                  nativeResumeSucceeded,
                  priorTranscriptBootstrapPending,
                };
              });

              if (!persistedBinding || bindingMatchesResolvedInstance) {
                return yield* startAndPersistReplacement;
              }

              const previousAdapter = yield* getAdapterForBinding(persistedBinding);
              if (!(yield* previousAdapter.hasSession(threadId))) {
                return yield* startAndPersistReplacement;
              }

              const previousGeneration = persistedBinding.lifecycleGeneration ?? "legacy";
              const previousModelSelection = readPersistedModelSelection(
                persistedBinding.runtimePayload,
              );
              const previousProviderOptions = readPersistedProviderOptions(
                persistedBinding.runtimePayload,
              );
              const previousProviderCredentialsFingerprint = readPersistedCredentialsFingerprint(
                persistedBinding.runtimePayload,
              );
              const previousComputerControl = readPersistedComputerControl(
                persistedBinding.runtimePayload,
              );
              const previousAutoApproveMossTools = readPersistedAutoApproveMossTools(
                persistedBinding.runtimePayload,
              );
              const previousAdditionalDirectories = readPersistedAdditionalDirectories(
                persistedBinding.runtimePayload,
              );
              // The recycled flag is a (value, generation) pair with the restored
              // lifecycle generation, not the old bool alone: when the failed
              // replacement turn carried an explicit computer-control value, that
              // value is fresher than the pre-switch row (the reactor just
              // admitted it against live durable intent) and wins. Otherwise the
              // previous binding's value is recycled with its generation.
              const restoredComputerControl =
                input.enableComputerControl ?? previousComputerControl;
              const restoredAutoApproveMossTools =
                input.autoApproveMossTools ?? previousAutoApproveMossTools;
              const previousCwd = readPersistedCwd(persistedBinding.runtimePayload);
              yield* previousAdapter.stopSession(threadId);

              return yield* startAndPersistReplacement.pipe(
                Effect.onExit((exit) =>
                  Exit.isSuccess(exit)
                    ? Effect.void
                    : Effect.gen(function* () {
                        // A provider switch is stop-first so one thread is never dual-owned.
                        // If anything after the stop fails, retire a partially started
                        // replacement before restoring the exact previous generation.
                        if (replacementStarted) {
                          yield* adapter.stopSession(threadId);
                        }
                        // A signed switch must never restart the previous process using its
                        // redacted persisted options. If its authorization expired, keep the
                        // original binding/cursor stopped for explicit recovery.
                        let rollbackOptions = previousProviderOptions;
                        let rollbackCodexGeneration: string | undefined;
                        const retainStoppedSource = () =>
                          withBindingWriteLock(
                            threadId,
                            Effect.gen(function* () {
                              const current = Option.getOrUndefined(
                                yield* directory.getBinding(threadId),
                              );
                              if (
                                current?.lifecycleGeneration ===
                                  persistedBinding.lifecycleGeneration &&
                                current &&
                                signedSourceReference(current) ===
                                  outcomeOptions?.sharedAccountSwitch?.sourceReference
                              ) {
                                yield* directory.upsert({ ...current, status: "stopped" });
                              }
                            }),
                          );
                        if (outcomeOptions?.sharedAccountSwitch) {
                          const prior = yield* resolveLaunchProviderInstance({
                            operation: "ProviderService.restoreSharedAccount",
                            provider: persistedBinding.provider,
                            providerInstanceId: persistedProviderInstanceId,
                            stateBinding: persistedBinding,
                            initializeStateBinding: true,
                          }).pipe(Effect.option);
                          if (
                            Option.isNone(prior) ||
                            signedTargetReference(
                              outcomeOptions.sharedAccountSwitch.provider,
                              prior.value.providerOptions,
                            ) !== outcomeOptions.sharedAccountSwitch.sourceReference
                          ) {
                            return yield* retainStoppedSource();
                          }
                          rollbackOptions = prior.value.providerOptions;
                          if (persistedBinding.provider === "codex") {
                            const original = yield* Effect.tryPromise({
                              try: async () => {
                                const request = codexBindingRequest(persistedBinding);
                                return (
                                  request &&
                                  (await codexStateBindings?.restoreLaunch(request))
                                    ?.sourceGeneration
                                );
                              },
                              catch: () => undefined,
                            }).pipe(Effect.option);
                            rollbackCodexGeneration = Option.getOrUndefined(original);
                            if (!rollbackCodexGeneration) return yield* retainStoppedSource();
                          }
                        }
                        const restoreInput: ProviderAdapterSessionStartInput = {
                          threadId,
                          provider: persistedBinding.provider,
                          ...(persistedProviderInstanceId
                            ? { providerInstanceId: persistedProviderInstanceId }
                            : {}),
                          lifecycleGeneration: previousGeneration,
                          runtimeMode: persistedBinding.runtimeMode ?? "full-access",
                          ...(previousCwd !== undefined ? { cwd: previousCwd } : {}),
                          ...(previousModelSelection !== undefined
                            ? { modelSelection: previousModelSelection }
                            : {}),
                          ...(rollbackOptions !== undefined
                            ? { providerOptions: rollbackOptions }
                            : {}),
                          ...(rollbackCodexGeneration
                            ? { expectedCodexContinuationGeneration: rollbackCodexGeneration }
                            : {}),
                          ...(restoredComputerControl ? { enableComputerControl: true } : {}),
                          ...(restoredAutoApproveMossTools ? { autoApproveMossTools: true } : {}),
                          ...(previousAdditionalDirectories.length > 0
                            ? { additionalDirectories: previousAdditionalDirectories }
                            : {}),
                          ...(persistedBinding.resumeCursor !== undefined
                            ? { resumeCursor: persistedBinding.resumeCursor }
                            : {}),
                        };
                        const restored = yield* previousAdapter.startSession(restoreInput);
                        if (
                          outcomeOptions?.sharedAccountSwitch &&
                          previousAdapter.didResumeSession?.(restoreInput, restored) !== true
                        ) {
                          yield* previousAdapter.stopSession(threadId);
                          return yield* retainStoppedSource();
                        }
                        if (restored.provider !== previousAdapter.provider) {
                          return yield* toValidationError(
                            "ProviderService.startSession",
                            `Adapter/provider mismatch while restoring '${previousAdapter.provider}': received '${restored.provider}'.`,
                          );
                        }
                        const restoredWithInstance: ProviderSession = {
                          ...restored,
                          ...(persistedProviderInstanceId
                            ? { providerInstanceId: persistedProviderInstanceId }
                            : {}),
                        };
                        yield* withBindingWriteLock(
                          threadId,
                          upsertSessionBinding(restoredWithInstance, threadId, {
                            lifecycleGeneration: previousGeneration,
                            modelSelection: previousModelSelection,
                            providerOptions: rollbackOptions,
                            enableComputerControl: restoredComputerControl,
                            autoApproveMossTools: restoredAutoApproveMossTools,
                            additionalDirectories: previousAdditionalDirectories,
                            runtimePayload: {
                              providerOptionsCredentialsFingerprint:
                                previousProviderCredentialsFingerprint ?? null,
                            },
                          }),
                        );
                        // The restored runtime stamps its events with the exact
                        // generation persisted above, so the coordinator must end
                        // the run owning that generation and not the abandoned
                        // replacement's.
                        lease.adopt(previousGeneration);
                      }),
                ),
              );
            }),
          prepareReplacement,
        );
      });

    const startSession: ProviderServiceShape["startSession"] = (threadId, input) =>
      startSessionWithOutcome(threadId, input).pipe(Effect.map(({ session }) => session));

    const getPersistedSessionProfile: ProviderServiceShape["getPersistedSessionProfile"] = (
      threadId,
    ) =>
      directory.getBinding(threadId).pipe(
        Effect.map((bindingOption) => {
          const binding = Option.getOrUndefined(bindingOption);
          if (!binding || !hasResumeCursor(binding.resumeCursor)) return undefined;
          const provider = Schema.is(ProviderKind)(binding.provider) ? binding.provider : undefined;
          if (!provider) return undefined;
          const modelSelection = readPersistedModelSelection(binding.runtimePayload);
          return {
            provider,
            ...(modelSelection ? { modelSelection } : {}),
            ...(binding.runtimeMode !== undefined ? { runtimeMode: binding.runtimeMode } : {}),
            enableComputerControl: readPersistedComputerControl(binding.runtimePayload),
          };
        }),
      );

    const completePriorTranscriptBootstrap: NonNullable<
      ProviderServiceShape["completePriorTranscriptBootstrap"]
    > = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.completePriorTranscriptBootstrap",
          schema: CompletePriorTranscriptBootstrapInput,
          payload: rawInput,
        });
        yield* withBindingWriteLock(
          input.threadId,
          Effect.gen(function* () {
            const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
            if (!binding) {
              return;
            }
            if (
              input.expectedLifecycleGeneration !== undefined &&
              binding.lifecycleGeneration !== input.expectedLifecycleGeneration
            ) {
              return yield* toValidationError(
                "ProviderService.completePriorTranscriptBootstrap",
                "Cannot complete transcript recovery from a replaced provider session.",
              );
            }
            yield* directory.upsert({
              threadId: input.threadId,
              provider: binding.provider,
              providerInstanceId: binding.providerInstanceId,
              runtimePayload: {
                [PRIOR_TRANSCRIPT_BOOTSTRAP_PENDING]: false,
              },
            });
          }),
        );
      });

    const forkThread: NonNullable<ProviderServiceShape["forkThread"]> = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.forkThread",
          schema: ProviderForkThreadInput,
          payload: rawInput,
        });

        const existingTargetBinding = Option.getOrUndefined(
          yield* directory.getBinding(input.threadId),
        );
        if (existingTargetBinding) {
          const existingTargetPayload = runtimePayloadRecord(existingTargetBinding.runtimePayload);
          if (
            existingTargetPayload.lastRuntimeEvent === "provider.thread.forked" &&
            hasResumeCursor(existingTargetBinding.resumeCursor)
          ) {
            return {
              threadId: input.threadId,
              resumeCursor: existingTargetBinding.resumeCursor,
            };
          }
          return null;
        }

        const sourceBinding = Option.getOrUndefined(
          yield* directory.getBinding(input.sourceThreadId),
        );
        if (!sourceBinding) {
          return null;
        }

        const sourcePayloadProviderInstanceId = readPersistedProviderInstanceId(
          sourceBinding.runtimePayload,
        );
        const sourceBoundProviderInstanceId = providerInstanceIdFromBinding(sourceBinding);
        const requestedProviderInstanceId = input.modelSelection
          ? resolveModelSelectionInstanceId(input.modelSelection)
          : undefined;
        const sourceProviderInstanceId =
          requestedProviderInstanceId ?? sourceBoundProviderInstanceId;
        const hasSourceProviderInstanceBinding = bindingHasExplicitProviderInstance({
          binding: sourceBinding,
          persistedPayloadProviderInstanceId: sourcePayloadProviderInstanceId,
          persistedModelSelection: input.modelSelection,
        });
        const sourcePersistedProviderOptions = readPersistedProviderOptions(
          sourceBinding.runtimePayload,
        );
        const usesPersistedSourceOptions =
          input.providerOptions === undefined &&
          !hasSourceProviderInstanceBinding &&
          sourcePersistedProviderOptions !== undefined;
        const resolvedSource = yield* resolveLaunchProviderInstance({
          operation: "ProviderService.forkThread",
          stateBinding: sourceBinding,
          initializeStateBinding: true,
          providerInstanceId: sourceProviderInstanceId,
          ...(input.modelSelection !== undefined ? { modelSelection: input.modelSelection } : {}),
          providerOptions:
            input.providerOptions ??
            (hasSourceProviderInstanceBinding ? undefined : sourcePersistedProviderOptions),
          ...(usesPersistedSourceOptions ? { providerOptionsPrecedence: "caller" as const } : {}),
        });
        if (resolvedSource.instance.driver !== sourceBinding.provider) {
          yield* Effect.logInfo(
            "provider native fork skipped because requested instance uses another provider",
            {
              sourceThreadId: input.sourceThreadId,
              threadId: input.threadId,
              sourceProvider: sourceBinding.provider,
              sourceProviderInstanceId: sourceBoundProviderInstanceId,
              requestedProvider: resolvedSource.instance.driver,
              requestedProviderInstanceId: resolvedSource.instance.instanceId,
            },
          );
          return null;
        }
        const effectiveProviderOptions = resolvedSource.providerOptions;
        const hasSourceResumeCursor = hasResumeCursor(sourceBinding.resumeCursor);
        const currentContinuationIdentity = hasSourceResumeCursor
          ? yield* prepareContinuationIdentityForCompatibility({
              operation: "ProviderService.forkThread",
              provider: resolvedSource.instance.driver,
              providerOptions: effectiveProviderOptions,
              readManagedHomeAuthority: () => readManagedHomeAuthority(effectiveProviderOptions),
              persistedIdentity: readPersistedContinuationIdentity(sourceBinding.runtimePayload),
            })
          : undefined;
        const canReuseSourceResumeCursor =
          hasSourceResumeCursor &&
          persistedContinuationMatchesLaunch({
            binding: sourceBinding,
            provider: resolvedSource.instance.driver,
            providerInstanceId: resolvedSource.instance.instanceId,
            providerOptions: effectiveProviderOptions,
            credentialsFingerprintKey,
            currentIdentity: currentContinuationIdentity,
          });
        const expectedCodexContinuationGeneration = canReuseSourceResumeCursor
          ? codexSharedContinuationGeneration(currentContinuationIdentity)
          : undefined;
        const signedCodexBoundary =
          resolvedSource.instance.driver === "codex" &&
          input.throughTurnId !== undefined &&
          typeof runtimePayloadRecord(sourceBinding.runtimePayload).codexStateBindingReference ===
            "string";
        const boundaryFailure = () =>
          new ProviderValidationError({
            operation: "ProviderService.forkThread",
            issue:
              "无法在选中的 Codex 轮次保留原生历史。原对话未变。请确认目标账号能续接原对话，使用 Codex 0.163.0 或更高版本，并选择已结束的轮次。",
          });
        if (
          signedCodexBoundary &&
          (!canReuseSourceResumeCursor || !expectedCodexContinuationGeneration)
        ) {
          return yield* Effect.fail(boundaryFailure());
        }
        if (
          canReuseSourceResumeCursor &&
          resolvedSource.instance.driver === "codex" &&
          expectedCodexContinuationGeneration === undefined
        ) {
          yield* Effect.logInfo(
            "provider native fork skipped because source continuation has no verified generation",
            {
              sourceThreadId: input.sourceThreadId,
              threadId: input.threadId,
              sourceProviderInstanceId: sourceBoundProviderInstanceId,
              requestedProviderInstanceId: resolvedSource.instance.instanceId,
            },
          );
          return null;
        }
        if (
          resolvedSource.instance.instanceId !== sourceBoundProviderInstanceId &&
          !canReuseSourceResumeCursor
        ) {
          yield* Effect.logInfo(
            "provider native fork skipped because requested instance cannot reuse source continuation",
            {
              sourceThreadId: input.sourceThreadId,
              threadId: input.threadId,
              sourceProviderInstanceId: sourceBoundProviderInstanceId,
              requestedProviderInstanceId: resolvedSource.instance.instanceId,
            },
          );
          return null;
        }
        if (
          hasSourceResumeCursor &&
          providerUsesProtectedNativeContinuation(resolvedSource.instance.driver) &&
          !canReuseSourceResumeCursor
        ) {
          yield* Effect.logInfo(
            "provider native fork skipped because source continuation storage is incompatible",
            {
              sourceThreadId: input.sourceThreadId,
              threadId: input.threadId,
              sourceProviderInstanceId: sourceBoundProviderInstanceId,
              requestedProviderInstanceId: resolvedSource.instance.instanceId,
            },
          );
          return null;
        }
        const sourceCwd = readPersistedCwd(sourceBinding.runtimePayload);
        const targetCwd = input.cwd ?? sourceCwd;
        yield* validateAutoRuntimeMode(
          "ProviderService.forkThread",
          resolvedSource.instance.driver,
          input.runtimeMode,
        );

        const adapter = yield* getAdapterForInstance(resolvedSource.instance);
        if (!adapter.forkThread) {
          if (signedCodexBoundary) return yield* Effect.fail(boundaryFailure());
          return null;
        }
        if (
          input.throughTurnId !== undefined &&
          adapter.capabilities.supportsForkThroughTurn !== true
        ) {
          if (signedCodexBoundary) return yield* Effect.fail(boundaryFailure());
          yield* Effect.logInfo(
            "provider native fork skipped because the provider cannot fork at an earlier turn",
            {
              sourceThreadId: input.sourceThreadId,
              threadId: input.threadId,
              provider: resolvedSource.instance.driver,
              throughTurnId: input.throughTurnId,
            },
          );
          return null;
        }

        const forked = yield* adapter
          .forkThread({
            ...input,
            threadId: input.threadId,
            sourceThreadId: input.sourceThreadId,
            ...(resolvedSource.modelSelection !== undefined
              ? { modelSelection: resolvedSource.modelSelection }
              : {}),
            ...(effectiveProviderOptions !== undefined
              ? { providerOptions: effectiveProviderOptions }
              : {}),
            ...(canReuseSourceResumeCursor
              ? { sourceResumeCursor: sourceBinding.resumeCursor }
              : {}),
            ...(expectedCodexContinuationGeneration ? { expectedCodexContinuationGeneration } : {}),
            ...(sourceCwd ? { sourceCwd } : {}),
            runtimeMode: input.runtimeMode,
          })
          .pipe(
            Effect.catch((error) => {
              if (input.throughTurnId !== undefined && resolvedSource.instance.driver === "codex") {
                return Effect.fail(boundaryFailure());
              }
              return Effect.logWarning("provider native fork failed; falling back", {
                sourceThreadId: input.sourceThreadId,
                targetThreadId: input.threadId,
                cause: error instanceof Error ? error.message : String(error),
              }).pipe(Effect.as(null));
            }),
          );
        if (!forked) {
          if (signedCodexBoundary) return yield* Effect.fail(boundaryFailure());
          return null;
        }

        const forkedSession = (yield* adapter.listSessions()).find(
          (session) => session.threadId === input.threadId,
        );
        // Register the fork under a committed lifecycle generation. Writing the
        // binding outside the coordinator lands it on the directory's "legacy"
        // default while the coordinator has no entry for the thread at all, and
        // any later generation adoption from that row (session recovery, the
        // startup broadcast) diverges from what the live runtime stamps —
        // silently discarding the thread's runtime events.
        yield* lifecycle.run(input.threadId, (lease) =>
          Effect.gen(function* () {
            if (forkedSession) {
              const forkedSessionWithInstance: ProviderSession = {
                ...forkedSession,
                providerInstanceId: resolvedSource.instance.instanceId,
              };
              yield* upsertSessionBinding(forkedSessionWithInstance, input.threadId, {
                lifecycleGeneration: lease.generation,
                providerInstanceId: resolvedSource.instance.instanceId,
                ...(resolvedSource.modelSelection !== undefined
                  ? { modelSelection: resolvedSource.modelSelection }
                  : {}),
                ...(effectiveProviderOptions !== undefined
                  ? { providerOptions: effectiveProviderOptions }
                  : {}),
                // The fork writes the thread's first binding row, so the flag
                // must land here or resumeSession re-leases without it.
                ...(input.enableComputerControl ? { enableComputerControl: true } : {}),
                ...(input.autoApproveMossTools ? { autoApproveMossTools: true } : {}),
                additionalDirectories: input.additionalDirectories ?? [],
                lastRuntimeEvent: "provider.thread.forked",
                lastRuntimeEventAt: new Date().toISOString(),
                launchOptionsAuthoritative: true,
              });
            } else {
              const forkedAt = new Date().toISOString();
              const stoppedForkSession: ProviderSession = {
                threadId: input.threadId,
                provider: adapter.provider,
                providerInstanceId: resolvedSource.instance.instanceId,
                runtimeMode: input.runtimeMode,
                status: "closed",
                ...(targetCwd ? { cwd: targetCwd } : {}),
                ...(resolvedSource.modelSelection?.model
                  ? { model: resolvedSource.modelSelection.model }
                  : {}),
                ...(forked.resumeCursor !== undefined ? { resumeCursor: forked.resumeCursor } : {}),
                createdAt: forkedAt,
                updatedAt: forkedAt,
              };
              yield* upsertSessionBinding(stoppedForkSession, input.threadId, {
                lifecycleGeneration: lease.generation,
                providerInstanceId: resolvedSource.instance.instanceId,
                ...(resolvedSource.modelSelection !== undefined
                  ? { modelSelection: resolvedSource.modelSelection }
                  : {}),
                ...(effectiveProviderOptions !== undefined
                  ? { providerOptions: effectiveProviderOptions }
                  : {}),
                // The fork writes the thread's first binding row, so the flag
                // must land here or resumeSession re-leases without it.
                ...(input.enableComputerControl ? { enableComputerControl: true } : {}),
                lastRuntimeEvent: "provider.thread.forked",
                lastRuntimeEventAt: forkedAt,
                launchOptionsAuthoritative: true,
              });
            }
            lease.commit();
          }),
        );
        return forked;
      });

    const importExternalThread: NonNullable<ProviderServiceShape["importExternalThread"]> = (
      rawInput,
    ) =>
      Effect.gen(function* () {
        const operation = "ProviderService.importExternalThread";
        const input = yield* decodeInputOrValidationError({
          operation,
          schema: ImportExternalThreadInput,
          payload: rawInput,
        });
        if (input.modelSelection.provider !== input.provider) {
          return yield* toValidationError(
            operation,
            "Import model and source provider must match.",
          );
        }
        yield* ensureProviderEnabled(input.provider, operation);
        yield* validateAutoRuntimeMode(operation, input.provider, input.runtimeMode);
        yield* waitForCurrentInterruptionFence(input.threadId);
        clearRuntimeIdleTimer(input.threadId);
        yield* waitForRuntimeIdleStop(input.threadId);
        return yield* lifecycle.run(input.threadId, (lease) =>
          Effect.gen(function* () {
            const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
            if (binding) {
              const payload = runtimePayloadRecord(binding.runtimePayload);
              if (
                binding.provider === input.provider &&
                payload.importExternalThreadId === input.externalThreadId &&
                payload.importSourceCwd === input.sourceCwd &&
                hasResumeCursor(binding.resumeCursor)
              ) {
                lease.adopt(binding.lifecycleGeneration ?? "legacy");
                return { threadId: input.threadId, resumeCursor: binding.resumeCursor };
              }
              return yield* toValidationError(
                operation,
                "The target conversation already has a different provider binding.",
              );
            }
            yield* ensureProviderEnabled(input.provider, operation);
            const resolved = yield* resolveLaunchProviderInstance({
              operation,
              provider: input.provider,
              initializeStateBinding: true,
              providerInstanceId: resolveModelSelectionInstanceId(input.modelSelection),
              modelSelection: input.modelSelection,
              ...(input.providerOptions !== undefined
                ? { providerOptions: input.providerOptions }
                : {}),
            });
            // The account's settings-derived options win over the caller's, so the
            // native copy is made (and later resumed) inside the selected account.
            const importModelSelection = resolved.modelSelection ?? input.modelSelection;
            const importProviderOptions = resolved.providerOptions;
            const adapter = yield* getAdapterForInstance(resolved.instance);
            if (!adapter.forkThread) {
              return yield* toValidationError(
                operation,
                "This provider cannot copy native conversations.",
              );
            }
            // An earlier interrupted import may still own a subprocess even when
            // it never managed to persist a directory binding.
            yield* adapter.stopSession(input.threadId);
            // A first external import may establish the account's shared
            // continuation generation; persisted resume paths keep the stricter
            // prepared-source requirement.
            const importContinuationIdentity = yield* Effect.tryPromise({
              try: async () =>
                prepareProviderContinuationIdentityForImport(
                  input.provider,
                  importProviderOptions,
                  await readManagedHomeAuthority(importProviderOptions),
                ),
              catch: (cause) =>
                toValidationError(
                  operation,
                  cause instanceof Error
                    ? cause.message
                    : "Provider continuation storage could not be prepared safely.",
                  cause,
                ),
            });
            const expectedCodexContinuationGeneration = codexSharedContinuationGeneration(
              importContinuationIdentity,
            );
            if (input.provider === "codex" && expectedCodexContinuationGeneration === undefined) {
              return yield* toValidationError(
                operation,
                "The Codex import source has no verified continuation generation.",
              );
            }
            return yield* Effect.gen(function* () {
              const forkedOption = yield* adapter.forkThread!({
                threadId: input.threadId,
                sourceThreadId: ThreadId.makeUnsafe(input.externalThreadId),
                sourceResumeCursor:
                  input.provider === "codex"
                    ? { threadId: input.externalThreadId }
                    : { resume: input.externalThreadId },
                sourceCwd: input.sourceCwd,
                ...(input.cwd !== undefined ? { cwd: input.cwd } : {}),
                modelSelection: importModelSelection,
                runtimeMode: input.runtimeMode,
                ...(importProviderOptions !== undefined
                  ? { providerOptions: importProviderOptions }
                  : {}),
                providerInstanceId: resolved.instance.instanceId,
                lifecycleGeneration: lease.generation,
                ...(expectedCodexContinuationGeneration
                  ? { expectedCodexContinuationGeneration }
                  : {}),
                requireCompletedSource: true,
              }).pipe(Effect.timeoutOption(PROVIDER_START_SESSION_TIMEOUT));
              if (Option.isNone(forkedOption)) {
                return yield* toValidationError(
                  operation,
                  "The native conversation copy timed out.",
                );
              }
              const forked = forkedOption.value;
              const nativeCopyId = runtimePayloadRecord(forked.resumeCursor)[
                input.provider === "codex" ? "threadId" : "resume"
              ];
              if (
                forked.threadId !== input.threadId ||
                typeof nativeCopyId !== "string" ||
                nativeCopyId.length === 0 ||
                nativeCopyId === input.externalThreadId
              ) {
                return yield* toValidationError(
                  operation,
                  "The provider returned an invalid conversation copy.",
                );
              }
              const session = (yield* adapter.listSessions()).find(
                (candidate) => candidate.threadId === input.threadId,
              );
              if (session && session.provider !== input.provider) {
                return yield* toValidationError(
                  operation,
                  "The copied session belongs to a different provider.",
                );
              }
              const runtimePayload = {
                importExternalThreadId: input.externalThreadId,
                importSourceCwd: input.sourceCwd,
                cwd: input.cwd ?? input.sourceCwd,
                modelSelection: importModelSelection,
                model: importModelSelection.model,
                providerInstanceId: resolved.instance.instanceId,
                // Same launch identity a normal start persists, so the first real
                // start can prove the copy belongs to this account and resume it.
                providerOptions:
                  importProviderOptions !== undefined
                    ? redactProviderOptionsForPersistence(importProviderOptions)
                    : null,
                providerOptionsCredentialsFingerprint:
                  credentialsFingerprintForProvider(
                    input.provider,
                    importProviderOptions,
                    credentialsFingerprintKey,
                  ) ?? null,
                continuationIdentity: importContinuationIdentity ?? null,
                activeTurnId: null,
                lastError: null,
                lastRuntimeEvent: "provider.thread.imported",
                lastRuntimeEventAt: new Date().toISOString(),
              };
              // Persist the native copy's cursor, even if the runtime is already
              // stopped (Claude forks transcript files without starting a query).
              yield* withBindingWriteLock(
                input.threadId,
                directory.upsert({
                  threadId: input.threadId,
                  provider: input.provider,
                  providerInstanceId: resolved.instance.instanceId,
                  runtimeMode: input.runtimeMode,
                  status: session ? toRuntimeStatus(session) : "stopped",
                  lifecycleGeneration: lease.generation,
                  resumeCursor: forked.resumeCursor,
                  runtimePayload,
                }),
              );
              lease.commit();
              return forked;
            }).pipe(
              Effect.onExit((exit) =>
                Exit.isSuccess(exit)
                  ? Effect.void
                  : adapter.stopSession(input.threadId).pipe(
                      Effect.timeoutOption(PROVIDER_STOP_SESSION_TIMEOUT),
                      Effect.flatMap((stopped) =>
                        Option.isSome(stopped)
                          ? Effect.void
                          : Effect.fail(
                              toValidationError(
                                operation,
                                "The failed import runtime did not finish stopping.",
                              ),
                            ),
                      ),
                    ),
              ),
            );
          }),
        );
      });

    const isNativeClaudeCompaction = (provider: ProviderKind, text: string | undefined) =>
      provider === "claudeAgent" && isCompactionCommandText(text);
    const requireClaudeCompactionPreparationActive = (
      text: string | undefined,
      options: ProviderTurnDispatchOptions | undefined,
      operation: string,
    ) =>
      Effect.gen(function* () {
        if (
          options?.claudeCompactionCancellation &&
          isCompactionCommandText(text) &&
          (yield* Deferred.isDone(options.claudeCompactionCancellation))
        ) {
          return yield* toValidationError(
            operation,
            "Claude compaction preparation was cancelled. Try again.",
          );
        }
      });

    const sendTurn: ProviderServiceShape["sendTurn"] = (rawInput, options) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderService.sendTurn",
          schema: ProviderSendTurnInput,
          payload: rawInput,
        });

        const input = {
          ...parsed,
          attachments: carryProviderAttachmentPaths(rawInput, parsed.attachments ?? []),
        };
        if (!input.input && input.attachments.length === 0) {
          return yield* toValidationError(
            "ProviderService.sendTurn",
            "Either input text or at least one attachment is required",
          );
        }
        return yield* runTurnDispatch(input.threadId, (generation) =>
          Effect.gen(function* () {
            yield* requireClaudeCompactionPreparationActive(
              input.input,
              options,
              "ProviderService.sendTurn",
            );
            const resolveSendRoute = () =>
              resolveRoutableSession({
                threadId: input.threadId,
                operation: "ProviderService.sendTurn",
                allowRecovery: true,
              });
            let routed = yield* resolveSendRoute();
            const routeValidationError = validateModelSelectionMatchesRoute({
              operation: "ProviderService.sendTurn",
              modelSelection: input.modelSelection,
              provider: routed.adapter.provider,
              providerInstanceId: routed.providerInstanceId,
            });
            if (routeValidationError) {
              return yield* routeValidationError;
            }
            const rawRoutedModelSelection = modelSelectionForRoute(
              input.modelSelection,
              routed.adapter.provider,
              routed.providerInstanceId,
            );
            const routedModelSelection = rawRoutedModelSelection
              ? yield* serverSettings.getSettings.pipe(
                  Effect.flatMap((settings) => {
                    const instanceConfig =
                      settings.providerInstances?.[routed.providerInstanceId]?.config;
                    return resolveLiveMossManagedAccountContext({
                      instanceId: routed.providerInstanceId,
                      instanceConfig,
                      settings,
                      mossPay: currentMossPay(),
                      serverSettings,
                    }).pipe(
                      Effect.map((accountContext) =>
                        resolveServerMossManagedModelSelection({
                          modelSelection: rawRoutedModelSelection,
                          provider: routed.adapter.provider,
                          instanceId: routed.providerInstanceId,
                          instanceConfig,
                          settings,
                          accountContext,
                        }),
                      ),
                    );
                  }),
                  Effect.orElseSucceed(() =>
                    resolveServerMossManagedModelSelection({
                      modelSelection: rawRoutedModelSelection,
                      provider: routed.adapter.provider,
                      instanceId: routed.providerInstanceId,
                    }),
                  ),
                )
              : undefined;
            // Interactive connectors: a person's message freezes what widgets shared and tells
            // the model how to read it (SPEC §10). Never shown in the transcript.
            const widgetInput = mcpApps
              ? appendWidgetContextHint(
                  input.input,
                  mcpApps.modelContext.snapshotForSend(input.threadId),
                )
              : input.input;
            const routedInput = {
              ...input,
              ...(widgetInput !== undefined ? { input: widgetInput } : {}),
              ...(routedModelSelection !== undefined
                ? { modelSelection: routedModelSelection }
                : {}),
            };
            const send = () =>
              options
                ? routed.adapter.sendTurn(routedInput, options)
                : routed.adapter.sendTurn(routedInput);
            const turn = yield* send().pipe(
              Effect.catchIf(
                (error) =>
                  (error instanceof ProviderAdapterSessionClosedError ||
                    error instanceof ProviderAdapterSessionNotFoundError) &&
                  error.cause instanceof CodexTurnNotDispatchedError,
                (error) =>
                  Effect.gen(function* () {
                    // The old runtime disappeared after routing but before any write.
                    // Only this evidence permits sending the same message again.
                    const recovered = yield* resolveSendRoute();
                    if (recovered.providerInstanceId !== routed.providerInstanceId)
                      return yield* error;
                    routed = recovered;
                    return yield* send();
                  }),
              ),
            );
            const persistenceInput: StartedTurnPersistenceInput = {
              threadId: input.threadId,
              provider: routed.adapter.provider,
              providerInstanceId: routed.providerInstanceId,
              turnId: String(turn.turnId),
              generation,
              ...(routed.lifecycleGeneration !== undefined
                ? { lifecycleGeneration: routed.lifecycleGeneration }
                : {}),
              ...(turn.resumeCursor !== undefined ? { resumeCursor: turn.resumeCursor } : {}),
              ...(routedModelSelection !== undefined &&
              !isNativeClaudeCompaction(routed.adapter.provider, input.input)
                ? { modelSelection: routedModelSelection }
                : {}),
              lastRuntimeEvent: "provider.sendTurn",
            };
            rememberSuccessfulTurnDispatch(persistenceInput);
            // A turn can settle before this write lands (e.g. a pre-start
            // cancellation completes inside the adapter fork); re-marking the
            // thread as running then would strand it with a stale active turn.
            // Durable metadata (model selection, resume cursor) is still
            // persisted — status stays untouched (upsert keeps the existing
            // value when omitted) and runtimePayload merges per key. The
            // binding-write lock makes the check and the write atomic with the
            // runtime-event handler, so a terminal event cannot slip between
            // them and then be overwritten.
            yield* persistStartedTurn(persistenceInput);
            return turn;
          }),
        );
      });

    const steerTurn: ProviderServiceShape["steerTurn"] = (rawInput, options) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderService.steerTurn",
          schema: ProviderSteerTurnInput,
          payload: rawInput,
        });

        const input = {
          ...parsed,
          attachments: carryProviderAttachmentPaths(rawInput, parsed.attachments ?? []),
        };
        if (!input.input && input.attachments.length === 0) {
          return yield* toValidationError(
            "ProviderService.steerTurn",
            "Either input text or at least one attachment is required",
          );
        }
        return yield* runTurnDispatch(input.threadId, (generation) =>
          Effect.gen(function* () {
            yield* requireClaudeCompactionPreparationActive(
              input.input,
              options,
              "ProviderService.steerTurn",
            );
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.steerTurn",
              allowRecovery: options?.expectedTurnId === undefined,
            });
            if (
              !routed.adapter.steerTurn ||
              routed.adapter.capabilities.supportsTurnSteering !== true
            ) {
              return yield* toValidationError(
                "ProviderService.steerTurn",
                `Provider '${routed.adapter.provider}' does not support steering an active turn.`,
              );
            }
            const routeValidationError = validateModelSelectionMatchesRoute({
              operation: "ProviderService.steerTurn",
              modelSelection: input.modelSelection,
              provider: routed.adapter.provider,
              providerInstanceId: routed.providerInstanceId,
            });
            if (routeValidationError) {
              return yield* routeValidationError;
            }
            const rawRoutedModelSelection = modelSelectionForRoute(
              input.modelSelection,
              routed.adapter.provider,
              routed.providerInstanceId,
            );
            const routedModelSelection = rawRoutedModelSelection
              ? yield* serverSettings.getSettings.pipe(
                  Effect.flatMap((settings) => {
                    const instanceConfig =
                      settings.providerInstances?.[routed.providerInstanceId]?.config;
                    return resolveLiveMossManagedAccountContext({
                      instanceId: routed.providerInstanceId,
                      instanceConfig,
                      settings,
                      mossPay: currentMossPay(),
                      serverSettings,
                    }).pipe(
                      Effect.map((accountContext) =>
                        resolveServerMossManagedModelSelection({
                          modelSelection: rawRoutedModelSelection,
                          provider: routed.adapter.provider,
                          instanceId: routed.providerInstanceId,
                          instanceConfig,
                          settings,
                          accountContext,
                        }),
                      ),
                    );
                  }),
                  Effect.orElseSucceed(() =>
                    resolveServerMossManagedModelSelection({
                      modelSelection: rawRoutedModelSelection,
                      provider: routed.adapter.provider,
                      instanceId: routed.providerInstanceId,
                    }),
                  ),
                )
              : undefined;
            const routedInput = {
              ...input,
              ...(routedModelSelection !== undefined
                ? { modelSelection: routedModelSelection }
                : {}),
            };
            const turn = yield* options
              ? routed.adapter.steerTurn(routedInput, options)
              : routed.adapter.steerTurn(routedInput);
            const persistenceInput: StartedTurnPersistenceInput = {
              threadId: input.threadId,
              provider: routed.adapter.provider,
              providerInstanceId: routed.providerInstanceId,
              turnId: String(turn.turnId),
              generation,
              ...(routed.lifecycleGeneration !== undefined
                ? { lifecycleGeneration: routed.lifecycleGeneration }
                : {}),
              ...(turn.resumeCursor !== undefined ? { resumeCursor: turn.resumeCursor } : {}),
              ...(routedModelSelection !== undefined &&
              !isNativeClaudeCompaction(routed.adapter.provider, input.input)
                ? { modelSelection: routedModelSelection }
                : {}),
              lastRuntimeEvent: "provider.steerTurn",
            };
            rememberSuccessfulTurnDispatch(persistenceInput);
            yield* persistStartedTurn(persistenceInput);
            return turn;
          }),
        );
      });

    const startReview: ProviderServiceShape["startReview"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.startReview",
          schema: ProviderStartReviewInput,
          payload: rawInput,
        });

        return yield* runTurnDispatch(input.threadId, (generation) =>
          Effect.gen(function* () {
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.startReview",
              allowRecovery: true,
            });
            if (!routed.adapter.startReview) {
              return yield* toValidationError(
                "ProviderService.startReview",
                `Provider '${routed.adapter.provider}' does not support native review.`,
              );
            }

            const turn = yield* routed.adapter.startReview(input);
            const persistenceInput: StartedTurnPersistenceInput = {
              threadId: input.threadId,
              provider: routed.adapter.provider,
              providerInstanceId: routed.providerInstanceId,
              turnId: String(turn.turnId),
              generation,
              ...(routed.lifecycleGeneration !== undefined
                ? { lifecycleGeneration: routed.lifecycleGeneration }
                : {}),
              ...(turn.resumeCursor !== undefined ? { resumeCursor: turn.resumeCursor } : {}),
              lastRuntimeEvent: "provider.startReview",
            };
            rememberSuccessfulTurnDispatch(persistenceInput);
            yield* persistStartedTurn(persistenceInput);
            return turn;
          }),
        );
      });

    // Called only under the lifecycle lock. A retried event keeps the original
    // epoch and exact target even when newer work reused the same provider process.
    const stopControlForBinding = (input: {
      readonly binding: ProviderRuntimeBinding;
      readonly generation: string | null;
      readonly expectedLifecycleGeneration?: string | null | undefined;
      readonly controlRequestId?: string | undefined;
      readonly providerThreadId?: string | undefined;
      readonly turnId?: string | undefined;
      readonly operation: "ProviderService.interruptTurn" | "ProviderService.stopRuntimeSession";
    }) =>
      Effect.gen(function* () {
        const previous = runtimeStopControlReceipt(input.binding.runtimePayload);
        const pinned =
          input.controlRequestId !== undefined &&
          previous?.controlRequestId === input.controlRequestId
            ? previous
            : undefined;
        const expected = pinned
          ? (pinned.retiredLifecycleGeneration ?? pinned.observedLifecycleGeneration)
          : input.expectedLifecycleGeneration;
        const active = runtimeActiveTurnId(input.binding.runtimePayload);
        if (
          (expected !== undefined && expected !== input.generation) ||
          (pinned &&
            (pinned.providerThreadId !== input.providerThreadId ||
              (input.providerThreadId === undefined &&
                active !== undefined &&
                active !== pinned.turnId) ||
              (input.providerThreadId !== undefined &&
                input.turnId !== undefined &&
                input.turnId !== pinned.turnId)))
        ) {
          return yield* new ProviderValidationError({
            operation: input.operation,
            issue: "The provider runtime or turn changed after Stop was requested.",
            reason: "stale-interaction",
          });
        }
        if (input.controlRequestId === undefined) return undefined;
        return (
          pinned ?? {
            controlRequestId: input.controlRequestId,
            observedLifecycleGeneration: input.generation,
            turnId: input.turnId === undefined ? null : TurnId.makeUnsafe(input.turnId),
            ...(input.providerThreadId !== undefined
              ? { providerThreadId: input.providerThreadId }
              : {}),
          }
        );
      });

    // Without the first receipt there is no durable target for an automatic retry.
    // Once pinned, persistence failures can safely resume that same control.
    const persistStopControlTarget = (
      binding: ProviderRuntimeBinding,
      receipt: ProviderRuntimeStopControlReceipt,
    ) =>
      withBindingWriteLock(
        binding.threadId,
        directory.upsert({
          threadId: binding.threadId,
          provider: binding.provider,
          providerInstanceId: binding.providerInstanceId,
          runtimePayload: { providerStopControlReceipt: receipt },
        }),
      ).pipe(
        Effect.mapError((cause) =>
          runtimeStopControlReceipt(binding.runtimePayload)?.controlRequestId ===
          receipt.controlRequestId
            ? cause
            : new ProviderValidationError({
                operation: "ProviderService.recordStopTarget",
                issue: "Stop was not sent because its target could not be saved. Try Stop again.",
                reason: "runtime-unavailable",
                cause,
              }),
        ),
      );

    const interruptTurn: ProviderServiceShape["interruptTurn"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.interruptTurn",
          schema: ProviderInterruptTurnInput,
          payload: rawInput,
        });
        let rotationStarted = false;
        let stopResultPersistenceFailure: ProviderValidationError | undefined;
        // Conditional controls use the same deadline, but fail on contention
        // instead of bypassing the lock protecting their observed generation.
        const runInterrupt: typeof lifecycle.runCurrentUrgent =
          input.providerThreadId === undefined ||
          rawInput.expectedLifecycleGeneration !== undefined ||
          rawInput.controlRequestId !== undefined
            ? lifecycle.runCurrentUrgent
            : lifecycle.runCurrent;
        const interruptActiveTurn = runInterrupt(
          input.threadId,
          (currentGeneration) =>
            Effect.gen(function* () {
              const stopBinding = Option.getOrUndefined(
                yield* directory.getBinding(input.threadId),
              );
              if (
                !stopBinding &&
                rawInput.expectedLifecycleGeneration !== undefined &&
                rawInput.expectedLifecycleGeneration !== (currentGeneration ?? null)
              ) {
                return yield* new ProviderValidationError({
                  operation: "ProviderService.interruptTurn",
                  issue: "The provider runtime changed after Stop was requested.",
                  reason: "stale-interaction",
                });
              }
              let controlReceipt = stopBinding
                ? yield* stopControlForBinding({
                    binding: stopBinding,
                    generation: currentGeneration ?? null,
                    expectedLifecycleGeneration: rawInput.expectedLifecycleGeneration,
                    controlRequestId: rawInput.controlRequestId,
                    providerThreadId: input.providerThreadId,
                    turnId:
                      input.providerThreadId !== undefined
                        ? input.turnId
                        : runtimeActiveTurnId(stopBinding.runtimePayload),
                    operation: "ProviderService.interruptTurn",
                  })
                : undefined;
              if (controlReceipt?.retiredLifecycleGeneration !== undefined) return;
              const routed = yield* resolveRoutableSession({
                threadId: input.threadId,
                operation: "ProviderService.interruptTurn",
                allowRecovery: false,
              });
              if (!routed.isActive) {
                return yield* toValidationError(
                  "ProviderService.interruptTurn",
                  `Cannot interrupt thread '${input.threadId}' because its provider runtime is not active.`,
                );
              }

              const stopTarget = yield* acquireStopTurnTarget(input.threadId);
              const { binding } = stopTarget;
              if (!binding) {
                return yield* toValidationError(
                  "ProviderService.interruptTurn",
                  `Cannot interrupt thread '${input.threadId}' without a persisted provider binding.`,
                );
              }
              const bindingGeneration = binding.lifecycleGeneration ?? currentGeneration;
              if (
                currentGeneration !== undefined &&
                bindingGeneration !== undefined &&
                bindingGeneration !== currentGeneration
              ) {
                return yield* toValidationError(
                  "ProviderService.interruptTurn",
                  `Cannot interrupt stale provider generation '${bindingGeneration}' for thread '${input.threadId}'.`,
                );
              }

              controlReceipt = yield* stopControlForBinding({
                binding,
                generation: currentGeneration ?? null,
                expectedLifecycleGeneration: rawInput.expectedLifecycleGeneration,
                controlRequestId: rawInput.controlRequestId,
                providerThreadId: input.providerThreadId,
                turnId:
                  input.providerThreadId !== undefined
                    ? input.turnId
                    : runtimeActiveTurnId(binding.runtimePayload),
                operation: "ProviderService.interruptTurn",
              });
              const boundActiveTurnId = runtimeActiveTurnId(binding.runtimePayload);
              const providerTurnId =
                input.providerThreadId !== undefined ? input.turnId : boundActiveTurnId;
              if (controlReceipt !== undefined) {
                // Write the original target before the irreversible adapter call.
                yield* persistStopControlTarget(binding, controlReceipt);
              }
              if (providerTurnId === undefined) {
                return yield* new ProviderValidationError({
                  operation: "ProviderService.interruptTurn",
                  issue: `Cannot interrupt thread '${input.threadId}' because no exact active provider turn is bound.`,
                  reason: "active-turn-unavailable",
                });
              }
              if (
                input.providerThreadId === undefined &&
                input.turnId !== undefined &&
                input.turnId !== providerTurnId
              ) {
                yield* Effect.logWarning(
                  "provider interrupt received stale projection turn; using authoritative active turn",
                  {
                    threadId: input.threadId,
                    requestedTurnId: input.turnId,
                    activeTurnId: providerTurnId,
                    provider: routed.adapter.provider,
                  },
                );
              }

              const targetedInterruptKey =
                input.providerThreadId === undefined
                  ? undefined
                  : targetedChildInterruptKey(
                      input.threadId,
                      TurnId.makeUnsafe(providerTurnId),
                      input.providerThreadId,
                    );
              if (targetedInterruptKey !== undefined) {
                const previousTargetedInterrupt =
                  targetedChildInterruptTombstones.get(targetedInterruptKey);
                if (
                  previousTargetedInterrupt?.state === "confirmed" ||
                  (previousTargetedInterrupt?.state === "uncertain" &&
                    previousTargetedInterrupt.lifecycleGeneration !== bindingGeneration)
                ) {
                  return;
                }
              }

              if (input.providerThreadId !== undefined) {
                // Child and parent share one provider MCP transport. The adapter
                // revokes that lease while stopping the child; persist the need
                // to replace the still-running parent runtime before its next
                // turn receives browser authority.
                yield* withBindingWriteLock(
                  input.threadId,
                  directory.upsert({
                    threadId: input.threadId,
                    provider: binding.provider,
                    providerInstanceId: binding.providerInstanceId,
                    runtimePayload: {
                      [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: true,
                      lastRuntimeEvent: "provider.subagentInterruptedCredentialRotationRequired",
                      lastRuntimeEventAt: new Date().toISOString(),
                    },
                  }),
                );
                if (targetedInterruptKey !== undefined) {
                  // The adapter revokes the shared bearer before attempting its
                  // provider-native child stop. Tombstone at the same admission
                  // boundary: even an uncertain native failure must not let a
                  // duplicate stale Stop revoke the replacement runtime's lease.
                  rememberTargetedChildInterrupt(targetedInterruptKey, {
                    lifecycleGeneration: bindingGeneration,
                    state: "uncertain",
                  });
                }
              }

              rotationStarted = input.providerThreadId === undefined;
              const interrupt = routed.adapter.interruptTurn(
                input.threadId,
                TurnId.makeUnsafe(providerTurnId),
                input.providerThreadId,
              );
              stopResultPersistenceFailure = yield* withCodexTurnSettlement(
                {
                  threadId: input.threadId,
                  settlement:
                    input.providerThreadId === undefined ? stopTarget.settlement : undefined,
                  afterInterruptAck: true,
                },
                interrupt,
              );
              // Begin the physical Stop before SQLite retries, then drain text
              // while this generation still owns it, ahead of runtime retirement.
              yield* flushRuntimeText(input.threadId);
              if (targetedInterruptKey !== undefined) {
                rememberTargetedChildInterrupt(targetedInterruptKey, {
                  lifecycleGeneration: bindingGeneration,
                  state: "confirmed",
                });
              }
            }).pipe(Effect.scoped),
          rawInput.expectedLifecycleGeneration !== undefined ||
            rawInput.controlRequestId !== undefined
            ? Effect.fail(
                new ProviderValidationError({
                  operation: "ProviderService.interruptTurn",
                  issue:
                    "The provider lifecycle is busy; Stop could not acquire its observed runtime.",
                  reason: "stale-interaction",
                }),
              )
            : undefined,
        );
        return yield* Effect.uninterruptible(
          Effect.gen(function* () {
            // Publish and settle the fence inside the same masked region. If
            // this interrupt fiber is itself cancelled while runtime teardown
            // is blocked, deferred interruption must not skip resolve/delete.
            const fence = yield* acquireProviderInterruptionFence(input.threadId);
            const rotationExit = yield* Effect.exit(
              input.providerThreadId === undefined
                ? interruptActiveTurn.pipe(
                    Effect.andThen(
                      stopRuntimeSessionInternal(
                        {
                          threadId: input.threadId,
                          ...(rawInput.expectedLifecycleGeneration !== undefined
                            ? { expectedLifecycleGeneration: rawInput.expectedLifecycleGeneration }
                            : {}),
                          ...(rawInput.controlRequestId !== undefined
                            ? { controlRequestId: rawInput.controlRequestId }
                            : {}),
                        },
                        undefined,
                        { requireAgentGatewayCredentialRotation: true },
                      ),
                    ),
                  )
                : interruptActiveTurn,
            );
            if (Exit.isFailure(rotationExit)) {
              if (rotationStarted) {
                fence.failure = Cause.pretty(rotationExit.cause);
              } else if (providerInterruptionFences.get(input.threadId) === fence) {
                providerInterruptionFences.delete(input.threadId);
              }
              fence.resolve();
              return yield* Effect.failCause(rotationExit.cause);
            }
            if (providerInterruptionFences.get(input.threadId) === fence) {
              providerInterruptionFences.delete(input.threadId);
            }
            fence.resolve();
            yield* Effect.suspend(() =>
              stopResultPersistenceFailure === undefined
                ? Effect.void
                : Effect.fail(stopResultPersistenceFailure),
            );
          }),
        );
      });

    const stopTask: ProviderServiceShape["stopTask"] = (rawInput) =>
      decodeInputOrValidationError({
        operation: "ProviderService.stopTask",
        schema: ProviderStopTaskInput,
        payload: rawInput,
      }).pipe(
        Effect.flatMap((input) =>
          lifecycle.runCurrent(input.threadId, () =>
            Effect.gen(function* () {
              const routed = yield* resolveRoutableSession({
                threadId: input.threadId,
                operation: "ProviderService.stopTask",
                allowRecovery: false,
              });
              if (!routed.isActive) {
                return yield* toValidationError(
                  "ProviderService.stopTask",
                  `Cannot stop provider task '${input.taskId}' because the provider runtime is not active.`,
                );
              }
              if (!routed.adapter.stopTask) {
                return yield* toValidationError(
                  "ProviderService.stopTask",
                  `Provider '${routed.adapter.provider}' does not support stopping a provider task.`,
                );
              }
              yield* routed.adapter.stopTask(input.threadId, input.taskId);
            }),
          ),
        ),
      );

    const backgroundTask: ProviderServiceShape["backgroundTask"] = (rawInput) =>
      decodeInputOrValidationError({
        operation: "ProviderService.backgroundTask",
        schema: ProviderBackgroundTaskInput,
        payload: rawInput,
      }).pipe(
        Effect.flatMap((input) =>
          lifecycle.runCurrent(input.threadId, () =>
            Effect.gen(function* () {
              const routed = yield* resolveRoutableSession({
                threadId: input.threadId,
                operation: "ProviderService.backgroundTask",
                allowRecovery: false,
              });
              if (!routed.isActive) {
                return yield* toValidationError(
                  "ProviderService.backgroundTask",
                  `Cannot background provider task '${input.toolUseId}' because the provider runtime is not active.`,
                );
              }
              if (!routed.adapter.backgroundTask) {
                return yield* toValidationError(
                  "ProviderService.backgroundTask",
                  `Provider '${routed.adapter.provider}' does not support backgrounding a provider task.`,
                );
              }
              yield* routed.adapter.backgroundTask(input.threadId, input.toolUseId);
            }),
          ),
        ),
      );

    const steerSubagent: ProviderServiceShape["steerSubagent"] = (rawInput) =>
      decodeInputOrValidationError({
        operation: "ProviderService.steerSubagent",
        schema: ProviderSteerSubagentInput,
        payload: rawInput,
      }).pipe(
        Effect.flatMap((input) =>
          lifecycle.runCurrent(input.threadId, () =>
            Effect.gen(function* () {
              const routed = yield* resolveRoutableSession({
                threadId: input.threadId,
                operation: "ProviderService.steerSubagent",
                allowRecovery: false,
              });
              if (!routed.isActive) {
                return yield* toValidationError(
                  "ProviderService.steerSubagent",
                  `Cannot message subagent '${input.providerThreadId}' because the provider runtime is not active.`,
                );
              }
              if (!routed.adapter.steerSubagent) {
                return yield* toValidationError(
                  "ProviderService.steerSubagent",
                  `Provider '${routed.adapter.provider}' does not support messaging a running subagent.`,
                );
              }
              const attachments = carryProviderAttachmentPaths(rawInput, input.attachments ?? []);
              yield* routed.adapter.steerSubagent(input.threadId, input.providerThreadId, {
                input: input.input ?? "",
                ...(attachments.length > 0 ? { attachments } : {}),
                ...(input.skills !== undefined ? { skills: input.skills } : {}),
                ...(input.mentions !== undefined ? { mentions: input.mentions } : {}),
              });
            }),
          ),
        ),
      );

    const respondToInteraction = (response: InteractionResponse) => {
      const { input } = response;
      if (response.kind === "approval" && input.requestId.startsWith("computer:")) {
        return Effect.gen(function* () {
          if (
            !computerApprovalGate.respond(input.threadId, input.requestId, response.input.decision)
          ) {
            return yield* toValidationError(
              "ProviderService.respondToRequest",
              "This computer approval expired or belongs to another conversation.",
            );
          }
        });
      }
      const operation =
        response.kind === "approval"
          ? "ProviderService.respondToRequest"
          : "ProviderService.respondToUserInput";
      return lifecycle.runCurrent(input.threadId, (currentGeneration) =>
        Effect.gen(function* () {
          const routed = yield* resolveRoutableSession({
            threadId: input.threadId,
            operation,
            allowRecovery: false,
          });
          if (!routed.isActive) {
            return yield* new ProviderValidationError({
              operation,
              issue: `Cannot respond to request '${input.requestId}' because the provider runtime is not active.`,
              reason: "runtime-unavailable",
            });
          }
          const routedGeneration = routed.lifecycleGeneration ?? currentGeneration;
          if (
            routedGeneration !== undefined &&
            routedGeneration !== "legacy" &&
            input.lifecycleGeneration === undefined
          ) {
            return yield* toValidationError(
              operation,
              `Cannot respond to request '${input.requestId}' without its provider lifecycle generation.`,
            );
          }
          if (
            input.lifecycleGeneration !== undefined &&
            input.lifecycleGeneration !== routedGeneration
          ) {
            return yield* new ProviderValidationError({
              operation,
              issue: `Cannot respond to stale request '${input.requestId}' from provider generation '${input.lifecycleGeneration}'.`,
              reason: "stale-interaction",
            });
          }
          if (response.kind === "approval") {
            yield* routed.adapter.respondToRequest(
              input.threadId,
              input.requestId,
              response.input.decision,
            );
            return;
          }
          yield* routed.adapter.respondToUserInput(
            input.threadId,
            input.requestId,
            response.input.answers,
          );
        }),
      );
    };

    const respondToRequest: ProviderServiceShape["respondToRequest"] = (rawInput) =>
      decodeInputOrValidationError({
        operation: "ProviderService.respondToRequest",
        schema: ProviderRespondToRequestInput,
        payload: rawInput,
      }).pipe(Effect.flatMap((input) => respondToInteraction({ kind: "approval", input })));

    const respondToUserInput: ProviderServiceShape["respondToUserInput"] = (rawInput) =>
      decodeInputOrValidationError({
        operation: "ProviderService.respondToUserInput",
        schema: ProviderRespondToUserInputInput,
        payload: rawInput,
      }).pipe(Effect.flatMap((input) => respondToInteraction({ kind: "userInput", input })));

    const stopSession: ProviderServiceShape["stopSession"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.stopSession",
          schema: ProviderStopSessionInput,
          payload: rawInput,
        });
        yield* waitForRuntimeIdleStop(input.threadId);
        clearRuntimeIdleTimer(input.threadId);
        let hasRoutableBinding = false;
        let stopResultPersistenceFailure: ProviderValidationError | undefined;
        yield* lifecycle.run(
          input.threadId,
          (lease) =>
            Effect.gen(function* () {
              clearLiveRuntimeTasks(input.threadId);
              if (hasRoutableBinding) {
                yield* waitForRuntimeIdleStop(input.threadId);
                yield* withBindingWriteLock(input.threadId, directory.remove(input.threadId));
                providerInterruptionFences.delete(input.threadId);
              }
              lease.retire();
              retireRuntimeIdleGeneration(input.threadId);
            }),
          Effect.gen(function* () {
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.stopSession",
              allowRecovery: false,
              allowDisabled: true,
              allowDeleted: true,
            }).pipe(
              Effect.catchTag("ProviderValidationError", (error) =>
                error.issue.includes("no persisted provider binding exists")
                  ? Effect.succeed(null)
                  : Effect.fail(error),
              ),
            );
            if (routed === null) return;
            hasRoutableBinding = true;
            const stopTarget = yield* acquireStopTurnTarget(input.threadId);
            // Start the physical cleanup under the old generation, alongside
            // its durable drain. Neither may wait for the other to begin, and
            // one failure must not cancel the remaining cleanup/drain work.
            yield* settleConcurrentTeardowns(
              [
                withCodexTurnSettlement(
                  {
                    threadId: input.threadId,
                    operation: "ProviderService.stopSession",
                    settlement: stopTarget.settlement,
                  },
                  routed.adapter.stopSession(input.threadId),
                ).pipe(
                  Effect.tap((failure) =>
                    Effect.sync(() => {
                      stopResultPersistenceFailure = failure;
                    }),
                  ),
                  Effect.asVoid,
                ),
                flushRuntimeText(input.threadId),
              ],
              (teardown) => teardown,
            );
          }).pipe(Effect.scoped),
        );
        yield* Effect.suspend(() =>
          stopResultPersistenceFailure === undefined
            ? Effect.void
            : Effect.fail(stopResultPersistenceFailure),
        );
      });

    const getRuntimeSessionStopTarget: NonNullable<
      ProviderServiceShape["getRuntimeSessionStopTarget"]
    > = (input) =>
      lifecycle.runCurrent(input.threadId, (generation) =>
        Effect.gen(function* () {
          const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
          const adapter = binding ? yield* getAdapterForBinding(binding) : null;
          const activeSession =
            adapter && (yield* adapter.hasSession(input.threadId))
              ? (yield* adapter.listSessions()).find(
                  (session) => session.threadId === input.threadId,
                )
              : undefined;
          return {
            session: activeSession
              ? yield* sessionWithPersistedProviderInstance(activeSession)
              : null,
            lifecycleGeneration: generation ?? null,
            ...(binding && runtimeStopControlReceipt(binding.runtimePayload)
              ? { stopControlReceipt: runtimeStopControlReceipt(binding.runtimePayload)! }
              : {}),
          };
        }),
      );

    const stopRuntimeSessionInternal = (
      rawInput: StopRuntimeSessionInput,
      expectedIdleGeneration?: symbol,
      options?: { readonly requireAgentGatewayCredentialRotation?: boolean },
    ): StopRuntimeSessionEffect =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.stopRuntimeSession",
          schema: ProviderStopSessionInput,
          payload: rawInput,
        });
        const isExpectedIdleStopCurrent = () =>
          expectedIdleGeneration === undefined ||
          isRuntimeIdleGenerationCurrent(input.threadId, expectedIdleGeneration);
        if (expectedIdleGeneration === undefined) {
          yield* waitForRuntimeIdleStop(input.threadId);
          // A stale targeted Stop must not disarm the replacement runtime's timer.
          if (
            rawInput.expectedLifecycleGeneration === undefined &&
            rawInput.controlRequestId === undefined
          )
            clearRuntimeIdleTimer(input.threadId);
        } else if (!isExpectedIdleStopCurrent()) {
          return;
        }
        let stopResultPersistenceFailure: ProviderValidationError | undefined;
        let stoppedTurn: ProviderRuntimeStoppedTurn | undefined;
        let stoppedState:
          | {
              readonly binding: ProviderRuntimeBinding;
              readonly resumeCursor: unknown;
              readonly controlReceipt?: ProviderRuntimeStopControlReceipt;
            }
          | undefined;
        yield* lifecycle.run(
          input.threadId,
          (lease): StopRuntimeSessionEffect =>
            Effect.gen(function* () {
              if (!stoppedState || !isExpectedIdleStopCurrent()) return;
              const { binding, resumeCursor, controlReceipt } = stoppedState;
              clearLiveRuntimeTasks(input.threadId);
              yield* withBindingWriteLock(
                input.threadId,
                directory.upsert({
                  threadId: input.threadId,
                  provider: binding.provider,
                  providerInstanceId: binding.providerInstanceId,
                  ...(binding.adapterKey !== undefined ? { adapterKey: binding.adapterKey } : {}),
                  ...(binding.runtimeMode !== undefined
                    ? { runtimeMode: binding.runtimeMode }
                    : {}),
                  status: "stopped",
                  lifecycleGeneration: lease.generation,
                  resumeCursor,
                  runtimePayload: {
                    ...runtimePayloadRecord(binding.runtimePayload),
                    activeTurnId: null,
                    lastRuntimeEvent:
                      options?.requireAgentGatewayCredentialRotation === true
                        ? "provider.interruptRuntimeFenced"
                        : "provider.stopRuntimeSession",
                    lastRuntimeEventAt: new Date().toISOString(),
                    lifecycleGeneration: lease.generation,
                    ...(options?.requireAgentGatewayCredentialRotation === true
                      ? { [AGENT_GATEWAY_CREDENTIAL_ROTATION_REQUIRED]: true }
                      : {}),
                    ...(controlReceipt
                      ? {
                          providerStopControlReceipt: {
                            ...controlReceipt,
                            retiredLifecycleGeneration: lease.generation,
                          },
                        }
                      : {}),
                  },
                }),
              );
              lease.commit();
              retireRuntimeIdleGeneration(input.threadId, expectedIdleGeneration);
            }),
          Effect.gen(function* () {
            if (!isExpectedIdleStopCurrent()) return;
            const stopTarget = yield* acquireStopTurnTarget(input.threadId);
            const { binding } = stopTarget;
            if (
              !binding &&
              rawInput.expectedLifecycleGeneration !== undefined &&
              rawInput.expectedLifecycleGeneration !==
                (lifecycle.currentGeneration(input.threadId) ?? null)
            ) {
              return yield* new ProviderValidationError({
                operation: "ProviderService.stopRuntimeSession",
                issue: "The provider runtime changed after Stop was requested.",
                reason: "stale-interaction",
              });
            }
            if (!binding || !isExpectedIdleStopCurrent()) return;
            const controlReceipt = yield* stopControlForBinding({
              binding,
              generation: lifecycle.currentGeneration(input.threadId) ?? null,
              expectedLifecycleGeneration: rawInput.expectedLifecycleGeneration,
              controlRequestId: rawInput.controlRequestId,
              turnId: runtimeActiveTurnId(binding.runtimePayload),
              operation: "ProviderService.stopRuntimeSession",
            });
            if (
              rawInput.expectedLifecycleGeneration !== undefined ||
              rawInput.controlRequestId !== undefined
            )
              clearRuntimeIdleTimer(input.threadId);
            const adapter = yield* getAdapterForBinding(binding);
            const hasActiveSession = yield* adapter.hasSession(input.threadId);
            let resumeCursor = binding.resumeCursor;
            if (!isExpectedIdleStopCurrent()) return;
            if (hasActiveSession) {
              const activeSessions = yield* adapter.listSessions();
              const activeSession = activeSessions.find(
                (session) => session.threadId === input.threadId,
              );
              if (
                controlReceipt &&
                activeSession?.activeTurnId !== undefined &&
                activeSession.activeTurnId !== controlReceipt.turnId
              ) {
                return yield* new ProviderValidationError({
                  operation: "ProviderService.stopRuntimeSession",
                  issue: "The provider turn changed after Stop was requested.",
                  reason: "stale-interaction",
                });
              }
              if (activeSession?.resumeCursor !== undefined)
                resumeCursor = activeSession.resumeCursor;
            }
            // A retried Stop whose runtime was already retired has nothing left to stop.
            if (controlReceipt?.retiredLifecycleGeneration !== undefined && !hasActiveSession)
              return;
            if (controlReceipt !== undefined) {
              yield* persistStopControlTarget(binding, controlReceipt);
            }
            // An inactive runtime can retain an unreaped process tree. Keep
            // its generation current through both exit proof and text drain.
            if (!isExpectedIdleStopCurrent()) return;
            yield* settleConcurrentTeardowns(
              [
                withCodexTurnSettlement(
                  {
                    threadId: input.threadId,
                    operation: "ProviderService.stopRuntimeSession",
                    // interruptTurn has already drained (or timed out) this
                    // result. Its credential retirement must not wait twice.
                    settlement:
                      options?.requireAgentGatewayCredentialRotation === true
                        ? undefined
                        : stopTarget.settlement,
                    settledTurn:
                      options?.requireAgentGatewayCredentialRotation === true
                        ? undefined
                        : stopTarget.settledTurn,
                    onSettled: (receipt) => {
                      stoppedTurn = receipt;
                    },
                  },
                  adapter.stopSession(input.threadId),
                ).pipe(
                  Effect.tap((failure) =>
                    Effect.sync(() => {
                      stopResultPersistenceFailure = failure;
                    }),
                  ),
                  Effect.asVoid,
                ),
                flushRuntimeText(input.threadId),
              ],
              (teardown) => teardown,
            );
            if (isExpectedIdleStopCurrent())
              stoppedState = {
                binding,
                resumeCursor,
                ...(controlReceipt ? { controlReceipt } : {}),
              };
          }).pipe(Effect.scoped),
          rawInput.expectedLifecycleGeneration !== undefined ||
            rawInput.controlRequestId !== undefined
            ? Effect.fail(
                new ProviderValidationError({
                  operation: "ProviderService.stopRuntimeSession",
                  issue:
                    "The provider lifecycle is busy; Stop could not acquire its observed runtime.",
                  reason: "stale-interaction",
                }),
              )
            : undefined,
        );
        yield* Effect.suspend(() =>
          stopResultPersistenceFailure === undefined
            ? Effect.void
            : Effect.fail(stopResultPersistenceFailure),
        );
        return stoppedTurn;
      });

    const stopRuntimeSession: StopRuntimeSession = (rawInput) =>
      stopRuntimeSessionInternal(rawInput);

    const unregisterMossPluginApprovalChange = options?.mossPluginApprovalChangeRegistrar?.(
      async (change) => {
        if (change.enabled) return;
        await Effect.runPromise(
          Effect.gen(function* () {
            const sessions = yield* Effect.forEach(adapters, (adapter) => adapter.listSessions());
            yield* Effect.forEach(sessions.flat(), (session) =>
              session.cwd === change.cwd
                ? stopSession({ threadId: session.threadId }).pipe(
                    Effect.catchCause((cause) =>
                      Effect.logWarning("moss.plugin.session_revoke_failed", {
                        threadId: session.threadId,
                        pluginId: change.pluginId,
                        cause: Cause.pretty(cause),
                      }),
                    ),
                  )
                : Effect.void,
            );
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("moss.plugin.session_revoke_scan_failed", {
                cwd: change.cwd,
                pluginId: change.pluginId,
                cause: Cause.pretty(cause),
              }),
            ),
          ),
        );
      },
    );
    // An in-app Codex or Claude update switched the program new launches use. Sessions
    // still on the old one move over at their next safe point (idle stop + resume).
    const agentProgramsFor =
      options?.agentPrograms ??
      (serverConfig
        ? (provider: "codex" | "claudeAgent") => agentProgramsForServer(serverConfig, provider)
        : undefined);
    for (const agentProvider of ["codex", "claudeAgent"] as const) {
      const programs = agentProgramsFor?.(agentProvider);
      if (!programs) continue;
      const unregister = programs.onProgramSwitched(() => {
        Effect.runFork(
          Effect.gen(function* () {
            const bindings = yield* directory.listBindings();
            const adapter = yield* registry.getByProvider(agentProvider);
            const live = new Set(
              (yield* adapter.listSessions()).map((session) => session.threadId),
            );
            for (const binding of bindings) {
              if (binding.provider !== agentProvider || !live.has(binding.threadId)) continue;
              programRecycleThreads.add(binding.threadId);
              scheduleRuntimeIdleStop(binding.threadId);
            }
          }).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("provider.session.program_update_recycle_failed", {
                provider: agentProvider,
                cause: Cause.pretty(cause),
              }),
            ),
          ),
        );
      });
      yield* Effect.addFinalizer(() => Effect.sync(unregister));
    }

    if (unregisterMossPluginApprovalChange) {
      yield* Effect.addFinalizer(() => Effect.sync(unregisterMossPluginApprovalChange));
    }

    const prewarmSession: NonNullable<ProviderServiceShape["prewarmSession"]> = (input) =>
      Effect.gen(function* () {
        const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
        if (
          !binding ||
          binding.provider !== "codex" ||
          !hasResumeCursor(binding.resumeCursor) ||
          (turnDispatchesInFlight.get(input.threadId) ?? 0) > 0 ||
          (yield* findLiveSession(input.threadId)) !== null
        ) {
          return;
        }
        const payload = runtimePayloadRecord(binding.runtimePayload);
        if (payload.activeTurnId !== null && payload.activeTurnId !== undefined) return;
        yield* resolveRoutableSession({
          threadId: input.threadId,
          operation: "ProviderService.prewarmSession",
          allowRecovery: true,
        });
        // Counted with the other idle runtimes; the least recently used past the limit stop.
        scheduleRuntimeIdleStop(input.threadId);
        yield* Effect.logInfo("provider.session.prewarmed", {
          threadId: input.threadId,
          provider: binding.provider,
        });
      }).pipe(
        Effect.catch((error) =>
          Effect.logInfo("provider.session.prewarm_skipped", {
            threadId: input.threadId,
            reason: error._tag,
          }),
        ),
      );

    const hasLiveRuntimeTasks: NonNullable<ProviderServiceShape["hasLiveRuntimeTasks"]> = (input) =>
      Effect.sync(() => (liveRuntimeTaskIds.get(input.threadId)?.size ?? 0) > 0);

    stopIdleRuntimeSession = (threadId, generation, cleanupStarted = false) => {
      const stopEffect = Effect.gen(function* () {
        if (!isRuntimeIdleGenerationCurrent(threadId, generation)) {
          return;
        }
        const binding = Option.getOrUndefined(yield* directory.getBinding(threadId));
        if (!binding) {
          retireRuntimeIdleGeneration(threadId, generation);
          return;
        }

        const bindingRuntimePayload = runtimePayloadRecord(binding.runtimePayload);
        if (
          (bindingRuntimePayload.activeTurnId !== null &&
            bindingRuntimePayload.activeTurnId !== undefined) ||
          (liveRuntimeTaskIds.get(threadId)?.size ?? 0) > 0 ||
          (turnDispatchesInFlight.get(threadId) ?? 0) > 0
        ) {
          retireRuntimeIdleGeneration(threadId, generation);
          return;
        }
        // Once cleanup starts the adapter can disappear from listSessions
        // before its descendants exit. The same idle generation still owns
        // that cleanup; new work invalidates it before acquiring the lease.
        if (cleanupStarted) {
          yield* stopRuntimeSessionInternal({ threadId }, generation);
          return;
        }
        const adapter = yield* getAdapterForBinding(binding);
        const sessions = yield* adapter.listSessions();
        const session = sessions.find((entry) => entry.threadId === threadId);
        const isIdleReadySession =
          session?.status === "ready" ||
          (session?.status === "running" &&
            binding.status === "stopped" &&
            (bindingRuntimePayload.lastRuntimeEvent === "thread.state.changed" ||
              bindingRuntimePayload.lastRuntimeEvent === "provider.compactThread"));
        if (
          !session ||
          !isIdleReadySession ||
          session.activeTurnId !== undefined ||
          (liveRuntimeTaskIds.get(threadId)?.size ?? 0) > 0
        ) {
          retireRuntimeIdleGeneration(threadId, generation);
          return;
        }
        // Live adapter snapshots can temporarily omit cursors even though the
        // directory already persisted one from an earlier runtime event.
        if (!hasResumeCursor(session.resumeCursor) && !hasResumeCursor(binding.resumeCursor)) {
          retireRuntimeIdleGeneration(threadId, generation);
          return;
        }
        if (!isRuntimeIdleGenerationCurrent(threadId, generation)) {
          return;
        }

        cleanupStarted = true;
        runtimeIdleCleanupGenerations.set(threadId, generation);
        yield* stopRuntimeSessionInternal({ threadId }, generation);
        if (programRecycleThreads.delete(threadId)) {
          yield* Effect.logInfo("provider.session.program_update_restart", {
            threadId,
            provider: binding.provider,
          });
        }
      }).pipe(
        Effect.catchCause((cause) => {
          if (
            !Cause.hasInterruptsOnly(cause) &&
            isRuntimeIdleGenerationCurrent(threadId, generation)
          ) {
            const timer = setTimeout(
              () => {
                runtimeIdleTimers.delete(threadId);
                stopIdleRuntimeSession?.(threadId, generation, cleanupStarted);
              },
              Math.max(1_000, Math.min(runtimeIdleStopMs, 30_000)),
            );
            timer.unref();
            runtimeIdleTimers.set(threadId, timer);
          }
          return Effect.logWarning("provider.session.idle_stop_failed", {
            threadId,
            cause,
          });
        }),
      );
      const stopPromise = Effect.runPromise(stopEffect).finally(() => {
        if (runtimeIdleStopsInFlight.get(threadId) === stopPromise) {
          runtimeIdleStopsInFlight.delete(threadId);
        }
      });
      runtimeIdleStopsInFlight.set(threadId, stopPromise);
    };

    const clearSessionResumeCursor: NonNullable<
      ProviderServiceShape["clearSessionResumeCursor"]
    > = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.clearSessionResumeCursor",
          schema: ClearSessionResumeCursorInput,
          payload: rawInput,
        });
        yield* waitForRuntimeIdleStop(input.threadId);
        clearRuntimeIdleTimer(input.threadId);
        // Share the runtime-event binding lock so a delayed session.exited
        // update cannot restore the stale cursor after this explicit clear.
        yield* lifecycle.run(input.threadId, (lease) =>
          withBindingWriteLock(
            input.threadId,
            Effect.gen(function* () {
              const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
              if (!binding) {
                return undefined;
              }
              const adapter = yield* getAdapterForBinding(binding);
              const hasActiveSession = yield* adapter.hasSession(input.threadId);
              const preserveActive = hasActiveSession && input.preserveActiveRuntime === true;
              if (hasActiveSession && !preserveActive) {
                yield* adapter.stopSession(input.threadId);
              }
              if (!preserveActive) {
                clearLiveRuntimeTasks(input.threadId);
              }
              // A preserved runtime keeps stamping its events with the
              // generation it was started under, so clearing the cursor must
              // not re-label the thread with a generation that runtime will
              // never emit.
              const effectiveGeneration = preserveActive
                ? (binding.lifecycleGeneration ?? lease.generation)
                : lease.generation;
              yield* directory.upsert({
                threadId: input.threadId,
                provider: binding.provider,
                providerInstanceId: binding.providerInstanceId,
                ...(binding.adapterKey !== undefined ? { adapterKey: binding.adapterKey } : {}),
                ...(binding.runtimeMode !== undefined ? { runtimeMode: binding.runtimeMode } : {}),
                status: preserveActive ? (binding.status ?? "running") : "stopped",
                lifecycleGeneration: effectiveGeneration,
                resumeCursor: null,
                runtimePayload: {
                  ...runtimePayloadRecord(binding.runtimePayload),
                  ...(preserveActive ? {} : { activeTurnId: null }),
                  continuationResetRequested: true,
                  lifecycleGeneration: effectiveGeneration,
                },
              });
              lease.adopt(effectiveGeneration);
              return binding.provider;
            }),
          ),
        );
        yield* waitForRuntimeIdleStop(input.threadId);
        retireRuntimeIdleGeneration(input.threadId);
      });

    const startClaudeCompaction: NonNullable<ProviderServiceShape["startClaudeCompaction"]> = (
      input,
    ) =>
      runTurnDispatch(input.threadId, (generation) =>
        Effect.gen(function* () {
          if (input.cancellation && (yield* Deferred.isDone(input.cancellation))) {
            return yield* toValidationError(
              "ProviderService.startClaudeCompaction",
              "Claude compaction preparation was cancelled. Try again.",
            );
          }
          const routed = yield* resolveRoutableSession({
            threadId: input.threadId,
            operation: "ProviderService.startClaudeCompaction",
            allowRecovery: true,
          });
          if (!routed.adapter.startClaudeCompaction) {
            return yield* toValidationError(
              "ProviderService.startClaudeCompaction",
              "Native Claude compaction is unavailable.",
            );
          }
          const turn = yield* routed.adapter.startClaudeCompaction(input);
          const persistenceInput: StartedTurnPersistenceInput = {
            threadId: input.threadId,
            provider: routed.adapter.provider,
            turnId: String(turn.turnId),
            generation,
            ...(turn.resumeCursor !== undefined ? { resumeCursor: turn.resumeCursor } : {}),
            lastRuntimeEvent: "provider.startClaudeCompaction",
          };
          rememberSuccessfulTurnDispatch(persistenceInput);
          yield* persistStartedTurn(persistenceInput);
          return turn;
        }),
      );

    const cancelClaudeCompactionDiscovery: NonNullable<
      ProviderServiceShape["cancelClaudeCompactionDiscovery"]
    > = (threadId) =>
      registry
        .getByProvider("claudeAgent")
        .pipe(
          Effect.flatMap(
            (adapter) => adapter.cancelClaudeCompactionDiscovery?.(threadId) ?? Effect.void,
          ),
        );

    const getClaudeCacheObservation: NonNullable<
      ProviderServiceShape["getClaudeCacheObservation"]
    > = (threadId) =>
      Effect.gen(function* () {
        const routed = yield* resolveRoutableSession({
          threadId,
          operation: "ProviderService.getClaudeCacheObservation",
          allowRecovery: false,
        });
        return routed.adapter.getClaudeCacheObservation
          ? yield* routed.adapter.getClaudeCacheObservation(threadId)
          : undefined;
      });

    const getCapabilities: ProviderServiceShape["getCapabilities"] = (instanceId) =>
      Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.mapError((cause) =>
            toValidationError(
              "ProviderService.getCapabilities",
              "Failed to load provider instance settings.",
              cause,
            ),
          ),
        );
        const instance = resolveProviderInstance(settings, { instanceId });
        if (!instance) {
          return yield* toValidationError(
            "ProviderService.getCapabilities",
            `Provider instance '${instanceId}' is not configured.`,
          );
        }
        // Callers ask by driver kind, and a driver's default instance may be off
        // while its Moss-managed instance runs. Capabilities are static per driver.
        const adapter = yield* getAdapterForInstance(instance, { allowDisabled: true });
        return adapter.capabilities;
      });

    const rollbackConversation: ProviderServiceShape["rollbackConversation"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.rollbackConversation",
          schema: ProviderRollbackConversationInput,
          payload: rawInput,
        });
        if (input.numTurns === 0) {
          return;
        }
        yield* runIdleSensitiveProviderWork(
          input.threadId,
          Effect.gen(function* () {
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.rollbackConversation",
              // Restart-based rollback only needs the persisted binding and must
              // not replay the stale native cursor merely to close it again.
              allowRecovery: false,
            });
            if (routed.adapter.capabilities.conversationRollback === "restart-session") {
              // Some provider protocols can resume but cannot rewind. Clear their
              // native cursor so edit-and-resend cannot continue from stale history;
              // ProviderCommandReactor bootstraps the retained transcript next turn.
              yield* clearSessionResumeCursor({ threadId: input.threadId });
            } else {
              const active = routed.isActive
                ? routed
                : yield* resolveRoutableSession({
                    threadId: input.threadId,
                    operation: "ProviderService.rollbackConversation",
                    allowRecovery: true,
                  });
              yield* active.adapter.rollbackThread(input.threadId, input.numTurns);
            }
          }),
          { scheduleIdleStopOnSuccess: true },
        );
      });

    const compactThread: ProviderServiceShape["compactThread"] = (rawInput) =>
      Effect.gen(function* () {
        const input = yield* decodeInputOrValidationError({
          operation: "ProviderService.compactThread",
          schema: ProviderCompactThreadInput,
          payload: rawInput,
        });
        yield* runIdleSensitiveProviderWork(
          input.threadId,
          Effect.gen(function* () {
            const routed = yield* resolveRoutableSession({
              threadId: input.threadId,
              operation: "ProviderService.compactThread",
              allowRecovery: true,
            });
            if (!routed.adapter.compactThread) {
              return yield* toValidationError(
                "ProviderService.compactThread",
                `Context compaction is unavailable for provider '${routed.adapter.provider}'.`,
              );
            }
            yield* routed.adapter.compactThread(input.threadId);
            const binding = Option.getOrUndefined(yield* directory.getBinding(input.threadId));
            if (binding) {
              yield* directory.upsert({
                threadId: input.threadId,
                provider: binding.provider,
                providerInstanceId: binding.providerInstanceId,
                ...(binding.adapterKey !== undefined ? { adapterKey: binding.adapterKey } : {}),
                ...(binding.runtimeMode !== undefined ? { runtimeMode: binding.runtimeMode } : {}),
                status: "stopped",
                resumeCursor: binding.resumeCursor,
                runtimePayload: {
                  ...runtimePayloadRecord(binding.runtimePayload),
                  activeTurnId: null,
                  lastRuntimeEvent: "provider.compactThread",
                  lastRuntimeEventAt: new Date().toISOString(),
                },
              });
            }
          }),
          { scheduleIdleStopOnSuccess: true },
        );
      });

    const getNextUserMessagePredictionSupport: ProviderServiceShape["getNextUserMessagePredictionSupport"] =
      (threadId) =>
        Effect.gen(function* () {
          const live = yield* findLiveSession(threadId);
          if (!live) return { kind: "unsupported", reason: "no_live_session" } as const;
          if (!live.adapter.getNextUserMessagePredictionSupport) {
            return { kind: "unsupported", reason: "provider_without_native_prediction" } as const;
          }
          return yield* live.adapter.getNextUserMessagePredictionSupport(threadId);
        });

    const predictNextUserMessage: ProviderServiceShape["predictNextUserMessage"] = (
      threadId,
      input,
    ) =>
      Effect.gen(function* () {
        const live = yield* findLiveSession(threadId);
        if (!live) {
          return { kind: "unsupported", reason: "no_live_session" } as const;
        }
        if (!live.adapter.predictNextUserMessage) {
          return { kind: "unsupported", reason: "provider_without_native_prediction" } as const;
        }
        return yield* live.adapter.predictNextUserMessage(threadId, input);
      });

    const runStopAll = () =>
      Effect.gen(function* () {
        const stoppedAt = new Date().toISOString();
        shutdownStartedAt = stoppedAt;
        const runtimeCursorWriteBaseline = runtimeCursorWriteVersion;
        const activeSessionByThreadId = new Map(
          (yield* Effect.forEach(adapters, (adapter) =>
            adapter
              .listSessions()
              .pipe(Effect.map((sessions) => sessions.map((session) => ({ adapter, session })))),
          ))
            .flatMap((sessions) => sessions)
            .map(({ adapter, session }) => [session.threadId, { adapter, session }] as const),
        );
        const activeSessionWrites = yield* Effect.forEach(
          activeSessionByThreadId.values(),
          ({ adapter, session }) =>
            Deferred.make<void>().pipe(Effect.map((started) => ({ adapter, session, started }))),
        );
        const persistActiveSessions = settleConcurrentTeardowns(
          activeSessionWrites,
          ({ adapter, session, started }) =>
            bindingWriteLock.withLockQueued(
              session.threadId,
              Effect.gen(function* () {
                const latestSession = (yield* adapter.listSessions()).find(
                  (candidate) => candidate.threadId === session.threadId,
                );
                const queuedCursorWrite = latestRuntimeCursorWriteByThread.get(session.threadId);
                const queuedResumeCursor =
                  queuedCursorWrite !== undefined &&
                  queuedCursorWrite.version > runtimeCursorWriteBaseline
                    ? queuedCursorWrite.resumeCursor
                    : undefined;
                const stoppedSession = latestSession ?? session;
                const resumeCursor =
                  latestSession?.resumeCursor ?? queuedResumeCursor ?? session.resumeCursor;
                yield* markThreadStopped(
                  session.threadId,
                  stoppedAt,
                  resumeCursor !== undefined && resumeCursor !== stoppedSession.resumeCursor
                    ? { ...stoppedSession, resumeCursor }
                    : stoppedSession,
                );
              }),
              started,
            ),
        );
        const persistInactiveSessions = Effect.gen(function* () {
          const threadIds = yield* directory.listThreadIds();
          yield* Effect.forEach(
            threadIds.filter((threadId) => !activeSessionByThreadId.has(threadId)),
            (threadId) => withBindingWriteLock(threadId, markThreadStopped(threadId, stoppedAt)),
          );
        });
        const stopAdapters = Effect.forEach(
          activeSessionWrites,
          ({ started }) => Deferred.await(started),
          { concurrency: "unbounded", discard: true },
        ).pipe(Effect.andThen(settleConcurrentTeardowns(adapters, (adapter) => adapter.stopAll())));

        // Each active-session write signals after it is queued on its per-thread
        // lock. Provider teardown can therefore begin without waiting for an
        // earlier slow write, while terminal events still queue behind the stop
        // snapshot and become the final writer.
        const shutdownWork: ReadonlyArray<
          Effect.Effect<void, ProviderAdapterError | ProviderSessionDirectoryWriteError, never>
        > = [persistActiveSessions, persistInactiveSessions, stopAdapters, flushRuntimeText()];
        yield* settleConcurrentTeardowns(shutdownWork, (teardown) => teardown);
      });

    const awaitRuntimeEventFanoutDrained: Effect.Effect<void> = Effect.suspend(() =>
      PubSub.isEmpty(runtimeEventPubSub).pipe(
        Effect.flatMap((empty) =>
          empty
            ? Effect.void
            : Effect.yieldNow.pipe(Effect.andThen(awaitRuntimeEventFanoutDrained)),
        ),
      ),
    );

    const closeRuntimeEvents = yield* Effect.cached(
      Effect.uninterruptible(
        Effect.sync(() => {
          for (const timer of runtimeIdleTimers.values()) {
            clearTimeout(timer);
          }
          runtimeIdleTimers.clear();
          for (const threadId of new Set([
            ...liveRuntimeTaskIds.keys(),
            ...runtimeTaskSettlementWaiters.keys(),
          ])) {
            clearLiveRuntimeTasks(threadId);
          }
          runtimeIdleGenerations.clear();
          runtimeIdleCleanupGenerations.clear();
          runtimeIdleStopsInFlight.clear();
          stopIdleRuntimeSession = null;
        }).pipe(
          Effect.andThen(
            runStopAll().pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("failed to stop provider sessions", {
                  cause: Cause.pretty(cause),
                }),
              ),
            ),
          ),
          // Keep subscriptions alive until adapters have emitted terminal
          // events. Closing waits for an in-flight canonical event because its
          // persistence and publication section is uninterruptible.
          Effect.andThen(Scope.close(runtimeEventProducerScope, Exit.void)),
          // Downstream subscribers transfer every published event into their
          // own drainable workers before the publication owner is shut down.
          Effect.andThen(awaitRuntimeEventFanoutDrained),
          Effect.andThen(PubSub.shutdown(runtimeEventPubSub)),
        ),
      ),
    );

    yield* Effect.addFinalizer(() => closeRuntimeEvents);

    return {
      startSession,
      startSessionWithOutcome,
      getPersistedSessionProfile,
      completePriorTranscriptBootstrap,
      forkThread,
      importExternalThread,
      sendTurn,
      steerTurn,
      startReview,
      interruptTurn,
      stopTask,
      backgroundTask,
      steerSubagent,
      respondToRequest,
      respondToUserInput,
      stopSession,
      stopRuntimeSession,
      getRuntimeSessionStopTarget,
      hasLiveRuntimeTasks,
      prewarmSession,
      clearSessionResumeCursor,
      listSessions,
      getCapabilities,
      getClaudeCacheObservation,
      startClaudeCompaction,
      cancelClaudeCompactionDiscovery,
      rollbackConversation,
      compactThread,
      getNextUserMessagePredictionSupport,
      predictNextUserMessage,
      closeRuntimeEvents,
      getRuntimeEventPumpHealth: () => Effect.sync(runtimeEventPumpHealth.snapshot),
      // Each access creates a fresh PubSub subscription so that multiple
      // consumers (ProviderRuntimeIngestion, CheckpointReactor, etc.) each
      // independently receive all runtime events.
      get streamEvents(): ProviderServiceShape["streamEvents"] {
        return Stream.fromPubSub(runtimeEventPubSub).pipe(Stream.map(({ event }) => event));
      },
      ...(options?.persistRuntimeEvent === undefined
        ? {}
        : {
            get streamPersistedEvents(): NonNullable<
              ProviderServiceShape["streamPersistedEvents"]
            > {
              return Stream.fromPubSub(runtimeEventPubSub).pipe(
                Stream.filter(
                  (
                    published,
                  ): published is PublishedRuntimeEvent & {
                    readonly persisted: PersistedProviderRuntimeEvent;
                  } => published.persisted !== undefined,
                ),
                Stream.map(({ persisted }) => persisted),
              );
            },
          }),
      getNormalizedEvents,
      streamNormalizedEvents,
      streamNormalizedEventsWithReplay,
      getLaunchPlan,
      getLoopLedgerDashboardSnapshot,
      submitPermissionAction,
      readMcpAppResource,
      listMcpAppTools,
      callMcpAppTool,
      readMcpResourceContents,
      sessionBindingMatchesLaunchOptions,
      prepareSharedAccountSwitch,
      fenceProviderInstanceLaunchesAndWait,
      stopCodexAccountRuntimes,
    } satisfies ProviderServiceShape;
  });

export const ProviderServiceLive = Layer.effect(ProviderService, makeProviderService());

export function makeProviderServiceLive(options?: ProviderServiceLiveOptions) {
  return Layer.effect(ProviderService, makeProviderService(options));
}

/** Production provider service: journal each canonical event before live fan-out. */
export function makeDurableProviderServiceLive(options?: ProviderServiceLiveOptions) {
  return Layer.effect(
    ProviderService,
    Effect.gen(function* () {
      const runtimeEvents = yield* ProviderRuntimeEventRepository;
      return yield* makeProviderService({
        ...options,
        persistRuntimeEvent: (event) => runtimeEvents.append(event),
        quarantineRuntimeEvent: (event, cause) =>
          runtimeEvents
            .append({
              type: "runtime.warning",
              eventId: EventId.makeUnsafe(randomUUID()),
              provider: event.provider,
              threadId: event.threadId,
              createdAt: new Date().toISOString(),
              ...(event.turnId !== undefined ? { turnId: event.turnId } : {}),
              ...(event.lifecycleGeneration !== undefined
                ? { lifecycleGeneration: event.lifecycleGeneration }
                : {}),
              payload: {
                message: `Quarantined provider runtime event '${event.type}' after a permanent journal failure.`,
                detail: {
                  originalEventId: event.eventId,
                  originalEventType: event.type,
                  ...summarizeProviderRuntimeQuarantineCause(cause),
                },
              },
            })
            .pipe(Effect.asVoid),
      });
    }),
  );
}
