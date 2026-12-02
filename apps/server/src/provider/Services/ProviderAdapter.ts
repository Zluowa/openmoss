/**
 * ProviderAdapter - Provider-specific runtime adapter contract.
 *
 * Defines the provider-native session/protocol operations that `ProviderService`
 * routes to after resolving the target provider. Implementations should focus
 * on provider behavior only and avoid cross-provider orchestration concerns.
 *
 * @module ProviderAdapter
 */
import type {
  ProviderUninstallPluginInput,
  ProviderUninstallPluginResult,
  ApprovalRequestId,
  EventId,
  MossNormalizedSessionEvent,
  RuntimeSessionId,
  RuntimeRequestId,
  ProviderSubmitPermissionActionInput,
  ProviderSubmitPermissionActionResult,
  ClaudeCacheObservation,
  ProviderComposerCapabilities,
  ProviderApprovalDecision,
  ProviderForkThreadInput,
  ProviderForkThreadResult,
  ProviderKind,
  ProviderListAgentsInput,
  ProviderListAgentsResult,
  ProviderListCommandsInput,
  ProviderListCommandsResult,
  ProviderListModelsInput,
  ProviderListModelsResult,
  McpAppResourceReadInput,
  McpAppResourceReadResult,
  ProviderAddMarketplaceInput,
  ProviderAddMarketplaceResult,
  ProviderCompleteAppConnectionInput,
  ProviderCompleteAppConnectionResult,
  ProviderInstallPluginInput,
  ProviderInstallPluginResult,
  ProviderListAppsInput,
  ProviderListAppsResult,
  ProviderListPluginsInput,
  ProviderReadAppConnectorInput,
  ProviderReadAppConnectorResult,
  ProviderReadAppConnectorTermsInput,
  ProviderReadAppConnectorTermsResult,
  ProviderReadAppToolsInput,
  ProviderReadAppToolsResult,
  ProviderRemoveMarketplaceInput,
  ProviderRemoveMarketplaceResult,
  ProviderSetAppEnabledInput,
  ProviderSetAppEnabledResult,
  ProviderSetPluginEnabledInput,
  ProviderSetPluginEnabledResult,
  ProviderStartAppConnectionInput,
  ProviderStartAppConnectionResult,
  ProviderUpgradeMarketplaceInput,
  ProviderUpgradeMarketplaceResult,
  ProviderListPluginsResult,
  ProviderReadPluginInput,
  ProviderReadPluginResult,
  ProviderListSkillsResult,
  ProviderListSkillsInput,
  ProviderInstanceId,
  ProviderStartReviewInput,
  ProviderUserInputAnswers,
  ProviderRuntimeEvent,
  ProviderSendTurnInput,
  ProviderSteerTurnInput,
  ProviderSession,
  ProviderSessionStartInput,
  ProviderStartOptions,
  ServerVoicePrewarmInput,
  ServerVoicePrewarmResult,
  ServerVoiceTranscriptionInput,
  ServerVoiceTranscriptionResult,
  ThreadId,
  ProviderTurnStartResult,
  NextMessagePredictionGenerationTrigger,
  TurnId,
} from "@moss/contracts";
import type { ServerResolvedVoiceRouteAuthority } from "../../voiceTranscriptionGateway.ts";
import type { Deferred, Effect } from "effect";
import type { Stream } from "effect";

export function resolveProviderSessionInstanceId(
  input: Pick<ProviderSessionStartInput, "providerInstanceId" | "modelSelection">,
): ProviderInstanceId | undefined {
  return input.providerInstanceId ?? input.modelSelection?.instanceId;
}
import type { CodexGeneratedImageHomeCandidate } from "../../codexGeneratedImages.ts";

export type ProviderSessionModelSwitchMode = "in-session" | "restart-session" | "unsupported";

/**
 * Per-adapter ingress budget. A bounded queue makes a slow durable consumer
 * apply backpressure to the provider instead of growing the process heap
 * without limit during a persistence outage.
 */
export const PROVIDER_ADAPTER_RUNTIME_EVENT_BUFFER_CAPACITY = 2_048;

/**
 * Structured payload for steering a running subagent. Mirrors the turn-input
 * context fields so adapters can project attachments/skills/mentions into the
 * provider-native steering channel (which is typically text-only).
 */
export interface ProviderSteerSubagentPayload {
  readonly input: string;
  readonly attachments?: ProviderSendTurnInput["attachments"];
  readonly skills?: ProviderSendTurnInput["skills"];
  readonly mentions?: ProviderSendTurnInput["mentions"];
}
/** Local preparation controls; never serialized into provider input or persisted history. */
export interface ProviderTurnDispatchOptions {
  readonly claudeCompactionCancellation?: Deferred.Deferred<void>;
  readonly expectedTurnId?: TurnId;
  readonly onSteerDeliveryFailure?: (detail: string) => Effect.Effect<void>;
}
export type ProviderConversationRollbackMode = "native" | "restart-session";

export interface ProviderAdapterCapabilities {
  /**
   * Declares whether changing the model on an existing session is supported.
   */
  readonly sessionModelSwitch: ProviderSessionModelSwitchMode;
  /** Restart-session adapters cannot rewind provider history and must rebuild context locally. */
  readonly conversationRollback?: ProviderConversationRollbackMode;
  readonly supportsSkillMentions?: boolean;
  readonly supportsSkillDiscovery?: boolean;
  readonly supportsNativeSlashCommandDiscovery?: boolean;
  readonly supportsPluginMentions?: boolean;
  readonly supportsPluginDiscovery?: boolean;
  readonly supportsRuntimeModelList?: boolean;
  readonly supportsPermissionActions?: boolean;
  readonly supportsTurnSteering?: boolean;
  /**
   * True when `forkThread` honors `throughTurnId`. Other adapters never see a
   * cutoff: ProviderService skips their native fork so the fork is rebuilt
   * from its imported transcript instead of carrying later source turns.
   */
  readonly supportsForkThroughTurn?: boolean;
  /** True when `turn.diff.updated.payload.unifiedDiff` contains a parseable live patch. */
  readonly supportsLiveTurnDiffPatch?: boolean;
}

export interface ProviderPermissionActionContext {
  readonly input: ProviderSubmitPermissionActionInput;
  readonly intent: ProviderSubmitPermissionActionInput["intent"];
  readonly normalizedEvent: MossNormalizedSessionEvent;
  readonly requestId: RuntimeRequestId;
  readonly requestType: string;
  readonly rawEventId?: EventId | undefined;
}

export interface ProviderThreadTurnSnapshot {
  readonly id: TurnId;
  readonly items: ReadonlyArray<unknown>;
  readonly startedAt?: number | string;
  readonly completedAt?: number | string;
  readonly status?: string;
}

export interface ProviderThreadSnapshot {
  readonly threadId: ThreadId;
  readonly turns: ReadonlyArray<ProviderThreadTurnSnapshot>;
  readonly cwd?: string | null;
  /**
   * The model and thinking level the provider session last ran with, when the
   * persisted session store records them (OMP JSONL `model_change` /
   * `thinking_level_change` rows). Lets an imported thread keep running the
   * model the source session actually used.
   */
  readonly lastUsedModel?: { readonly model: string; readonly thinkingLevel?: string };
}

export interface ProviderThreadHistoryPage extends ProviderThreadSnapshot {
  readonly nextCursor: string | null;
}

export interface ProviderGeneratedImageHomePathsInput {
  /** When present, live sessions outside this current settings scope are ignored. */
  readonly enabledProviderInstanceIds?: ReadonlySet<ProviderInstanceId>;
}

/** Server-internal launch guard; deliberately not part of the public contracts schema. */
export interface ProviderContinuationLaunchRequirements {
  readonly expectedCodexContinuationGeneration?: string;
  readonly managedClaudeRoleModels?: Readonly<Record<string, string>>;
}

export type ProviderAdapterSessionStartInput = ProviderSessionStartInput &
  ProviderContinuationLaunchRequirements;
export type ProviderAdapterForkThreadInput = ProviderForkThreadInput &
  ProviderContinuationLaunchRequirements;

export interface ProviderPredictNextUserMessageInput {
  /** The complete prediction prompt, already ending with its response-schema instruction. */
  readonly prompt: string;
  /** The thread's latest settled turn, which the prediction continues from. */
  readonly sourceTurnId: TurnId;
  readonly generationTrigger: NextMessagePredictionGenerationTrigger;
  /** The reasoning effort of the prediction turn; null keeps the thread's own. */
  readonly effort: string | null;
  readonly timeoutMs: number;
  /**
   * What the fork is for. A `prediction` (the default) runs first and is never delayed: it
   * stops a running `title` fork of the same session. A `title` waits for any fork of the
   * session to finish, and starts again if a prediction stopped it.
   */
  readonly purpose?: "prediction" | "title";
}

/**
 * Whether the thread's live native runtime can fork a prediction now. `unsupported` names
 * why not with a content-free code; it never starts or recovers a runtime to find out.
 */
export type ProviderNextUserMessagePredictionSupport =
  | { readonly kind: "supported" }
  | { readonly kind: "unsupported"; readonly reason: string };

/**
 * - `unsupported`: this runtime has no native prediction now.
 * - `skipped`: the native thread is busy, so this request should show no prediction.
 * - `predicted`: the model's raw final message, or null when it produced none.
 */
export type ProviderNextUserMessagePrediction =
  | { readonly kind: "unsupported"; readonly reason: string }
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "predicted"; readonly text: string | null };

/** Interactive connectors: one CLI-own MCP server and its tool definitions. */
export interface ProviderMcpAppServerTools {
  readonly server: string;
  readonly tools: ReadonlyArray<Record<string, unknown>>;
  /** Resource listings the CLI reported, when it reports them. */
  readonly resources?: ReadonlyArray<Record<string, unknown>>;
  readonly resourceTemplates?: ReadonlyArray<Record<string, unknown>>;
}

export interface ProviderMcpAppServerInput {
  readonly threadId: ThreadId;
  readonly server?: string;
}

export interface ProviderMcpAppToolCallInput {
  readonly threadId: ThreadId;
  readonly server: string;
  readonly toolName: string;
  readonly arguments: Record<string, unknown>;
  readonly meta?: Record<string, unknown>;
}

export interface ProviderMcpAppResourceContentsInput {
  readonly threadId: ThreadId;
  readonly server: string;
  readonly uri: string;
}

export interface ProviderAdapterShape<TError> {
  /**
   * Provider kind implemented by this adapter.
   */
  readonly provider: ProviderKind;
  readonly capabilities: ProviderAdapterCapabilities;

  /**
   * Start a provider-backed session.
   */
  readonly startSession: (
    input: ProviderAdapterSessionStartInput,
  ) => Effect.Effect<ProviderSession, TError>;

  /**
   * Confirm that a successful start reused the provider-native session named
   * by the supplied cursor. Adapters that can reject malformed cursors without
   * failing startup should implement this instead of relying on cursor presence.
   */
  readonly didResumeSession?: (
    input: ProviderAdapterSessionStartInput,
    session: ProviderSession,
  ) => boolean;

  /**
   * One plain sentence on what a session start still pending for this thread is
   * waiting on (for example the CLI loading its data folder), or undefined. Read
   * when the start deadline expires, before the start is retired.
   */
  readonly describePendingStartup?: (threadId: ThreadId) => string | undefined;

  /**
   * Send a turn to an active provider session.
   */
  readonly sendTurn: (
    input: ProviderSendTurnInput,
    options?: ProviderTurnDispatchOptions,
  ) => Effect.Effect<ProviderTurnStartResult, TError>;

  /**
   * Redirect an active turn toward a new prompt when the provider supports it.
   */
  readonly steerTurn?: (
    input: ProviderSteerTurnInput,
    options?: ProviderTurnDispatchOptions,
  ) => Effect.Effect<ProviderTurnStartResult, TError>;

  /**
   * Start a native provider review run when the adapter supports it.
   */
  readonly startReview?: (
    input: ProviderStartReviewInput,
  ) => Effect.Effect<ProviderTurnStartResult, TError>;

  /**
   * Interrupt an active turn.
   */
  readonly interruptTurn: (
    threadId: ThreadId,
    turnId?: TurnId,
    providerThreadId?: string,
  ) => Effect.Effect<void, TError>;

  /**
   * Stop one provider-native background task when the adapter supports it.
   */
  readonly stopTask?: (threadId: ThreadId, taskId: string) => Effect.Effect<void, TError>;

  /**
   * Move one in-flight foreground task to the background when the adapter supports it.
   */
  readonly backgroundTask?: (threadId: ThreadId, toolUseId: string) => Effect.Effect<void, TError>;

  /**
   * Deliver a mid-task user message to a running subagent when the adapter supports it.
   */
  readonly steerSubagent?: (
    threadId: ThreadId,
    providerThreadId: string,
    input: ProviderSteerSubagentPayload,
  ) => Effect.Effect<void, TError>;

  /**
   * Respond to an interactive approval request.
   */
  readonly respondToRequest: (
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    decision: ProviderApprovalDecision,
  ) => Effect.Effect<void, TError>;

  /**
   * Respond to a structured user-input request.
   */
  readonly respondToUserInput: (
    threadId: ThreadId,
    requestId: ApprovalRequestId,
    answers: ProviderUserInputAnswers,
  ) => Effect.Effect<void, TError>;

  /**
   * Stop one provider session.
   */
  /**
   * Submit a normalized permission action for a pending Moss permission event.
   *
   * Adapters may omit this to keep the safe cross-provider default:
   * `ProviderService.submitPermissionAction` returns a typed `unsupported`
   * result instead of routing through provider-specific UI code.
   */
  readonly submitPermissionAction?: (
    context: ProviderPermissionActionContext,
  ) => Effect.Effect<ProviderSubmitPermissionActionResult, TError>;

  /** Read one MCP App resource through the exact provider runtime bound to a thread. */
  readonly readMcpAppResource?: (
    input: McpAppResourceReadInput,
  ) => Effect.Effect<McpAppResourceReadResult, TError>;

  /**
   * Interactive connectors: the MCP servers this thread's CLI dialed itself, with their tool
   * definitions as the server listed them (`_meta.ui` included). Optional; absent means the
   * provider has no CLI-own servers Moss can reach.
   */
  readonly listMcpAppTools?: (
    input: ProviderMcpAppServerInput,
  ) => Effect.Effect<ReadonlyArray<ProviderMcpAppServerTools>, TError>;

  /** Interactive connectors: a widget-initiated `tools/call` on a CLI-own server. */
  readonly callMcpAppTool?: (
    input: ProviderMcpAppToolCallInput,
  ) => Effect.Effect<Record<string, unknown>, TError>;

  /** Interactive connectors: a widget's own `resources/read` on a CLI-own server. */
  readonly readMcpResourceContents?: (
    input: ProviderMcpAppResourceContentsInput,
  ) => Effect.Effect<Record<string, unknown>, TError>;

  /**
   * Stop and release every resource owned by a thread.
   *
   * This operation is idempotent: an already-stopped or unknown thread is a
   * successful no-op. Callers use it as a cleanup barrier after restarts, when
   * the persisted binding can outlive the adapter's in-memory session.
   */
  readonly stopSession: (threadId: ThreadId) => Effect.Effect<void, TError>;

  /**
   * Renew retired tool authority after all native background work has settled.
   * True keeps the current session/generation; false requires full replacement.
   * The adapter must keep admission fenced until renewal is proven complete.
   */
  readonly renewAgentGatewayCredential?: (threadId: ThreadId) => Effect.Effect<boolean, TError>;

  /** Validate and retire before generation rotation; the returned start retains per-attempt preflight. */
  readonly prepareSessionReplacement?: (input: ProviderSessionStartInput) => Effect.Effect<
    | {
        readonly previousSession: ProviderSession;
        readonly startSession: ProviderAdapterShape<TError>["startSession"];
      }
    | undefined,
    TError
  >;

  /**
   * List currently active provider sessions for this adapter.
   */
  readonly listSessions: () => Effect.Effect<ReadonlyArray<ProviderSession>>;

  /**
   * List provider home roots that can contain generated image artifacts for live sessions.
   */
  readonly listGeneratedImageHomePaths?: (
    input?: ProviderGeneratedImageHomePathsInput,
  ) => Effect.Effect<ReadonlyArray<CodexGeneratedImageHomeCandidate>, TError>;

  /**
   * Check whether this adapter owns an active session id.
   */
  readonly hasSession: (threadId: ThreadId) => Effect.Effect<boolean>;

  /**
   * Read a provider thread snapshot.
   */
  readonly readThread: (threadId: ThreadId) => Effect.Effect<ProviderThreadSnapshot, TError>;

  /**
   * Read a persisted provider thread snapshot without requiring a local app thread binding.
   */
  readonly readExternalThread?: (input: {
    readonly externalThreadId: string;
    readonly cwd?: string;
    readonly providerInstanceId?: ProviderInstanceId;
    readonly providerOptions?: ProviderStartOptions;
  }) => Effect.Effect<ProviderThreadSnapshot, TError>;

  /** Display history only; never used to reconstruct native model context. */
  readonly readExternalThreadPage?: (input: {
    readonly externalThreadId: string;
    readonly cursor?: string;
    readonly cwd?: string;
    readonly providerOptions?: ProviderStartOptions;
    readonly providerInstanceId?: ProviderInstanceId;
  }) => Effect.Effect<ProviderThreadHistoryPage, TError>;

  /**
   * Roll back a provider thread by N turns.
   */
  readonly rollbackThread: (
    threadId: ThreadId,
    numTurns: number,
  ) => Effect.Effect<ProviderThreadSnapshot, TError>;

  /**
   * Trigger provider-native context compaction for a thread when supported.
   */
  readonly compactThread?: (threadId: ThreadId) => Effect.Effect<void, TError>;

  /** Queue native Claude compaction; terminal events report whether it actually compacted. */
  readonly startClaudeCompaction?: (input: {
    readonly threadId: ThreadId;
    readonly turnId: TurnId;
    /** Request-owned cancellation remains valid before adapter discovery is registered. */
    readonly cancellation?: Deferred.Deferred<void>;
  }) => Effect.Effect<ProviderTurnStartResult, TError>;

  /** Cancel active local compaction preparation before prompt dispatch. */
  readonly cancelClaudeCompactionDiscovery?: (threadId: ThreadId) => Effect.Effect<void>;

  /** Read bounded native/local cache evidence without delivering a model prompt. */
  readonly getClaudeCacheObservation?: (
    threadId: ThreadId,
  ) => Effect.Effect<ClaudeCacheObservation | undefined, TError>;

  /**
   * Fork one provider thread into another persisted thread cursor when supported.
   *
   * Adapters may omit this to signal that the caller should fall back to
   * conversation-history-only forking.
   */
  readonly forkThread?: (
    input: ProviderAdapterForkThreadInput,
  ) => Effect.Effect<ProviderForkThreadResult, TError>;

  /**
   * Whether {@link predictNextUserMessage} can serve the thread now. Reads in-memory session
   * state only. Adapters without a native prediction omit both methods.
   */
  readonly getNextUserMessagePredictionSupport?: (
    threadId: ThreadId,
  ) => Effect.Effect<ProviderNextUserMessagePredictionSupport>;

  /**
   * Predict the user's next message from the live native thread, as Codex's composer
   * prediction fork does. Never starts or recovers a runtime.
   */
  readonly predictNextUserMessage?: (
    threadId: ThreadId,
    input: ProviderPredictNextUserMessageInput,
  ) => Effect.Effect<ProviderNextUserMessagePrediction, TError>;

  /**
   * Stop all sessions owned by this adapter.
   */
  readonly stopAll: () => Effect.Effect<void, TError>;

  /**
   * Canonical runtime event stream emitted by this adapter.
   */
  readonly streamEvents: Stream.Stream<ProviderRuntimeEvent>;

  /**
   * Opt-in delivery guarantee for pre-journal assistant text batching. The
   * adapter mints fresh local canonical IDs and drains an owned destructive
   * queue: resubscription/reconnection never redelivers a consumed canonical ID.
   * The pump owns retries of the exact accepted envelope. Providers with native
   * replay IDs or replaying streams must omit this and retain original events.
   */
  readonly runtimeEventDelivery?: "fresh-ids-once";

  /**
   * Read provider-specific composer capabilities.
   */
  readonly getComposerCapabilities?: () => Effect.Effect<ProviderComposerCapabilities, TError>;

  /**
   * List skills available for a given cwd.
   */
  readonly listSkills?: (
    input: ProviderListSkillsInput,
  ) => Effect.Effect<ProviderListSkillsResult, TError>;

  /**
   * List provider-native slash commands available for a given cwd.
   */
  readonly listCommands?: (
    input: ProviderListCommandsInput,
  ) => Effect.Effect<ProviderListCommandsResult, TError>;

  /**
   * List plugins available for the current provider/runtime.
   */
  readonly listPlugins?: (
    input: ProviderListPluginsInput,
  ) => Effect.Effect<ProviderListPluginsResult, TError>;

  /**
   * Read one plugin in detail from a marketplace entry.
   */
  readonly readPlugin?: (
    input: ProviderReadPluginInput,
  ) => Effect.Effect<ProviderReadPluginResult, TError>;

  readonly addMarketplace?: (
    input: ProviderAddMarketplaceInput,
  ) => Effect.Effect<ProviderAddMarketplaceResult, TError>;

  readonly removeMarketplace?: (
    input: ProviderRemoveMarketplaceInput,
  ) => Effect.Effect<ProviderRemoveMarketplaceResult, TError>;

  readonly upgradeMarketplace?: (
    input: ProviderUpgradeMarketplaceInput,
  ) => Effect.Effect<ProviderUpgradeMarketplaceResult, TError>;

  readonly installPlugin?: (
    input: ProviderInstallPluginInput,
  ) => Effect.Effect<ProviderInstallPluginResult, TError>;

  readonly uninstallPlugin?: (
    input: ProviderUninstallPluginInput,
  ) => Effect.Effect<ProviderUninstallPluginResult, TError>;

  readonly setPluginEnabled?: (
    input: ProviderSetPluginEnabledInput,
  ) => Effect.Effect<ProviderSetPluginEnabledResult, TError>;

  readonly listApps?: (
    input: ProviderListAppsInput,
  ) => Effect.Effect<ProviderListAppsResult, TError>;

  readonly setAppEnabled?: (
    input: ProviderSetAppEnabledInput,
  ) => Effect.Effect<ProviderSetAppEnabledResult, TError>;

  readonly readAppTools?: (
    input: ProviderReadAppToolsInput,
  ) => Effect.Effect<ProviderReadAppToolsResult, TError>;

  readonly readAppConnector?: (
    input: ProviderReadAppConnectorInput,
  ) => Effect.Effect<ProviderReadAppConnectorResult, TError>;

  readonly readAppConnectorTerms?: (
    input: ProviderReadAppConnectorTermsInput,
  ) => Effect.Effect<ProviderReadAppConnectorTermsResult, TError>;

  readonly startAppConnection?: (
    input: ProviderStartAppConnectionInput,
  ) => Effect.Effect<ProviderStartAppConnectionResult, TError>;

  readonly completeAppConnection?: (
    input: ProviderCompleteAppConnectionInput,
  ) => Effect.Effect<ProviderCompleteAppConnectionResult, TError>;

  /**
   * List models directly from the provider runtime when supported.
   */
  readonly listModels?: (
    input: ProviderListModelsInput & { readonly localConfigRevision?: string | undefined },
  ) => Effect.Effect<ProviderListModelsResult, TError>;

  /**
   * List agents/subagents directly from the provider runtime when supported.
   */
  readonly listAgents?: (
    input: ProviderListAgentsInput,
  ) => Effect.Effect<ProviderListAgentsResult, TError>;

  /**
   * Warm provider state needed by voice transcription when supported.
   */
  readonly prewarmVoice?: (
    input: ServerVoicePrewarmInput & {
      readonly providerOptions?: ProviderStartOptions | undefined;
      readonly serverResolvedVoiceRouteAuthority?: ServerResolvedVoiceRouteAuthority;
    },
  ) => Effect.Effect<ServerVoicePrewarmResult, TError>;

  /**
   * Transcribe one captured voice clip into plain text when supported.
   */
  readonly transcribeVoice?: (
    input: ServerVoiceTranscriptionInput & {
      readonly serverResolvedVoiceRouteAuthority?: ServerResolvedVoiceRouteAuthority;
    },
  ) => Effect.Effect<ServerVoiceTranscriptionResult, TError>;
}
