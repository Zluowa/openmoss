// FILE: types.ts
// Purpose: Shared web-app view models for threads, projects, terminal layout, and sidebar rows.
// Exports: Runtime UI types consumed across store, routes, and components.

import { DEFAULT_PERMISSION_MODE } from "@moss/shared/permissionModes";
import type {
  ModelSelection,
  MessageDispatchOrigin,
  OrchestrationMessageSource,
  OrchestrationPendingInteraction,
  TurnDispatchMode,
  OrchestrationLatestTurn,
  OrchestrationThreadPullRequest,
  OrchestrationThreadPullRequestLink,
  OrchestrationProposedPlanId,
  PinnedMessage,
  PendingClaudeCacheReview,
  ThreadGoalAchievement,
  OrchestrationSessionStatus,
  OrchestrationThreadActivity,
  ThreadHandoff,
  ThreadSidechatContext,
  ProjectScript as ContractProjectScript,
  ThreadId,
  ProjectId,
  SpaceId,
  SpaceIconName,
  TurnId,
  MessageId,
  ProviderMentionReference,
  ProviderSkillReference,
  ProviderInstanceId,
  ProviderKind,
  CheckpointRef,
  ProviderInteractionMode,
  ProjectKind,
  RuntimeMode,
  ThreadCreationSource,
  ThreadEnvironmentMode,
  ThreadSpaceItem,
} from "@moss/contracts";
import type { ProjectAppearance } from "./lib/projectAppearance";

export type SessionPhase = "disconnected" | "connecting" | "ready" | "running";
/**
 * The permission mode of a chat for someone who never chose one: ask before running commands
 * and before editing, as Claude desktop starts. Full access is a person's own switch, and the
 * mode they pick is kept for their new chats (composer draft store: stickyRuntimeMode).
 */
export const DEFAULT_RUNTIME_MODE: RuntimeMode = DEFAULT_PERMISSION_MODE;

export const DEFAULT_INTERACTION_MODE: ProviderInteractionMode = "default";
export const DEFAULT_THREAD_TERMINAL_ID = "default";
export type ThreadTerminalPresentationMode = "drawer" | "workspace";
export type ThreadTerminalWorkspaceTab = "terminal" | "chat";
export type ThreadTerminalWorkspaceLayout = "both" | "terminal-only";
export type ThreadPrimarySurface = "chat" | "terminal";
export type ProjectScript = ContractProjectScript;

export interface ChatImageAttachment {
  type: "image";
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUrl?: string;
}

export interface ChatFileAttachment {
  type: "file";
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ChatAssistantSelectionAttachment {
  type: "assistant-selection";
  id: string;
  assistantMessageId: string;
  text: string;
  /**
   * The reader's own reply to this quote, typed in the selection Reply card (desktop chat
   * "With reply"). Sent inside the quote's prompt block; never part of the server attachment.
   */
  comment?: string;
}

export type ChatAttachment =
  | ChatImageAttachment
  | ChatFileAttachment
  | ChatAssistantSelectionAttachment;

export type OrchestrationMessageTextSegment =
  import("@moss/contracts").OrchestrationMessageTextSegment;

export interface ChatMessage {
  realtimeHandoffId?: string;
  id: MessageId;
  role: "user" | "assistant" | "system";
  text: string;
  /** Slices of streamed assistant text between row-making provider events. */
  textSegments?: OrchestrationMessageTextSegment[];
  asyncUserInput?: import("@moss/contracts").AsyncUserInput;
  attachments?: ChatAttachment[];
  skills?: ProviderSkillReference[];
  mentions?: ProviderMentionReference[];
  dispatchMode?: TurnDispatchMode;
  dispatchOrigin?: MessageDispatchOrigin;
  /** Thread whose agent sent this message; absent for human sends. */
  dispatchSourceThreadId?: ThreadId;
  startsNewTurn?: boolean;
  turnId?: TurnId | null;
  createdAt: string;
  updatedAt?: string;
  completedAt?: string | undefined;
  streaming: boolean;
  source?: OrchestrationMessageSource;
  codexReplay?: { turn: import("@moss/contracts").CodexReplayTurn; openingUser: boolean };
}

export interface ProposedPlan {
  id: OrchestrationProposedPlanId;
  turnId: TurnId | null;
  planMarkdown: string;
  implementedAt: string | null;
  implementationThreadId: ThreadId | null;
  createdAt: string;
  updatedAt: string;
}

export interface TurnDiffFileChange {
  path: string;
  kind?: string | undefined;
  additions?: number | undefined;
  deletions?: number | undefined;
}

export interface TurnDiffSummary {
  turnId: TurnId;
  /** When the turn actually started. Absent on older checkpoints; activities fill the gap. */
  startedAt?: string | undefined;
  completedAt: string;
  status?: string | undefined;
  files: TurnDiffFileChange[];
  checkpointRef?: CheckpointRef | undefined;
  assistantMessageId?: MessageId | undefined;
  checkpointTurnCount?: number | undefined;
  checkpointTurnCounts?: number[] | undefined;
}

// Ephemeral client-side progress of the "New worktree" first-send setup
// sequence (create branch → create worktree → copy changes → link thread →
// start session). Rendered as a transient transcript row; never persisted.
export type WorktreeSetupStepId =
  | "create-branch"
  | "create-worktree"
  | "copy-changes"
  | "prepare-thread"
  | "run-setup-action"
  | "start-session";
export type WorktreeSetupStepStatus = "pending" | "active" | "done" | "error";

export interface WorktreeSetupStep {
  id: WorktreeSetupStepId;
  label: string;
  status: WorktreeSetupStepStatus;
}

export interface WorktreeSetupSnapshot {
  steps: WorktreeSetupStep[];
}

/**
 * User choice made from the worktree setup card while preparation is in
 * flight: abandon the send entirely, or redirect it to the local checkout.
 */
export type WorktreeSetupResolutionAction = "cancel" | "work-locally";

export interface Project {
  id: ProjectId;
  kind: ProjectKind;
  name: string;
  remoteName: string;
  folderName: string;
  localName: string | null;
  /** Local look in the sidebar and rail; missing or null is the default folder. */
  appearance?: ProjectAppearance | null;
  cwd: string;
  defaultModelSelection: ModelSelection | null;
  expanded: boolean;
  isPinned?: boolean;
  /** Missing on renderer state written before Spaces; normalized snapshots always set it. */
  spaceId?: SpaceId | null;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
  scripts: ProjectScript[];
  /** Extra source folders of a multi-folder project; `cwd` is the primary one. */
  additionalFolders?: ReadonlyArray<string>;
}

export interface Space {
  id: SpaceId;
  name: string;
  icon: SpaceIconName;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ThreadWorkspaceState {
  envMode?: ThreadEnvironmentMode | undefined;
  branch: string | null;
  worktreePath: string | null;
  workingDirectory?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  createBranchFlowCompleted?: boolean;
}

export interface ThreadWorkspacePatch {
  envMode?: ThreadEnvironmentMode | undefined;
  branch?: string | null;
  worktreePath?: string | null;
  workingDirectory?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  createBranchFlowCompleted?: boolean;
}

export interface Thread extends ThreadWorkspaceState {
  isProjectImport?: boolean;
  id: ThreadId;
  codexThreadId: string | null;
  projectId: ProjectId;
  title: string;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;
  session: ThreadSession | null;
  messages: ChatMessage[];
  proposedPlans: ProposedPlan[];
  error: string | null;
  createdAt: string;
  archivedAt?: string | null;
  settledAt?: string | null;
  snoozedUntil?: string | null;
  snoozeReminderAt?: string | null;
  updatedAt?: string | undefined;
  isPinned?: boolean;
  pinnedMessages?: PinnedMessage[];
  notes?: string;
  goal?: string;
  goalStartedAt?: string | null;
  goalPausedAt?: string | null;
  goalAchievements?: ThreadGoalAchievement[];
  latestTurn: OrchestrationLatestTurn | null;
  pendingSourceProposedPlan?: OrchestrationLatestTurn["sourceProposedPlan"];
  /** Pending request; null means consumed/cancelled, undefined means not observed. */
  pendingTurnStartMessageId?: MessageId | null;
  lastVisitedAt?: string | undefined;
  parentThreadId?: ThreadId | null;
  creationSource?: ThreadCreationSource | null;
  sourceThreadId?: ThreadId | null;
  subagentAgentId?: string | null;
  subagentNickname?: string | null;
  subagentRole?: string | null;
  forkSourceThreadId?: ThreadId | null;
  /** Message a fork was taken from; null for a whole-thread fork. */
  forkSourceMessageId?: MessageId | null;
  sidechatSourceThreadId?: ThreadId | null;
  sidechatContext?: ThreadSidechatContext | null;
  sidechatLastActivityAt?: string | null;
  sidechatExpiredAt?: string | null;
  /** When its 画布 first held content (listed though nothing was sent in it). */
  canvasEditedAt?: string | null;
  /** An item panel's chat made before anything was sent: listed only after its first send. */
  listedAfterFirstSend?: boolean | null;
  /** Started from a 资料空间 item's 问 Moss: entered from that item, never listed on its own. */
  spaceItem?: ThreadSpaceItem | null;
  handoff?: ThreadHandoff | null;
  claudeCacheReview?: PendingClaudeCacheReview | null;
  /** Client projection cursor shared by shell and detail cache-review updates. */
  claudeCacheReviewSequence?: number;
  /** Last snapshot/event sequence carrying snooze metadata. */
  snoozeSequence?: number;
  lastKnownPr?: OrchestrationThreadPullRequest | null;
  pullRequests?: ReadonlyArray<OrchestrationThreadPullRequestLink>;
  latestUserMessageAt?: string | null;
  latestHumanMessageAt?: string | null;
  hasPendingApprovals?: boolean;
  hasPendingUserInput?: boolean;
  hasActionableProposedPlan?: boolean;
  /** Server-derived head of the newest assistant reply; only thread shells carry it. */
  latestReplyPreview?: string;
  pendingInteractions?: OrchestrationPendingInteraction[];
  turnDiffSummaries: TurnDiffSummary[];
  activities: OrchestrationThreadActivity[];
}

export interface ThreadShell extends ThreadWorkspaceState {
  isProjectImport?: boolean;
  id: ThreadId;
  codexThreadId: string | null;
  projectId: ProjectId;
  title: string;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;
  error: string | null;
  createdAt: string;
  archivedAt?: string | null;
  settledAt?: string | null;
  snoozedUntil?: string | null;
  snoozeReminderAt?: string | null;
  updatedAt?: string | undefined;
  isPinned?: boolean;
  // Per-thread workspace annotations carried through the normalized projection so
  // `getThreadFromState` reconstructs them (the shell is the source of truth for a Thread).
  // These do not arrive on the sidebar shell snapshot, so the snapshot path preserves them
  // from the previous shell rather than clobbering with `undefined`.
  pinnedMessages?: PinnedMessage[];
  notes?: string;
  goal?: string;
  goalStartedAt?: string | null;
  goalPausedAt?: string | null;
  goalAchievements?: ThreadGoalAchievement[];
  parentThreadId?: ThreadId | null;
  creationSource?: ThreadCreationSource | null;
  sourceThreadId?: ThreadId | null;
  subagentAgentId?: string | null;
  subagentNickname?: string | null;
  subagentRole?: string | null;
  forkSourceThreadId?: ThreadId | null;
  /** Message a fork was taken from; null for a whole-thread fork. */
  forkSourceMessageId?: MessageId | null;
  sidechatSourceThreadId?: ThreadId | null;
  sidechatContext?: ThreadSidechatContext | null;
  sidechatLastActivityAt?: string | null;
  sidechatExpiredAt?: string | null;
  /** When its 画布 first held content (listed though nothing was sent in it). */
  canvasEditedAt?: string | null;
  /** An item panel's chat made before anything was sent: listed only after its first send. */
  listedAfterFirstSend?: boolean | null;
  /** Started from a 资料空间 item's 问 Moss: entered from that item, never listed on its own. */
  spaceItem?: ThreadSpaceItem | null;
  handoff?: ThreadHandoff | null;
  claudeCacheReview?: PendingClaudeCacheReview | null;
  claudeCacheReviewSequence?: number;
  /** Last snapshot/event sequence carrying snooze metadata. */
  snoozeSequence?: number;
  lastKnownPr?: OrchestrationThreadPullRequest | null;
  pullRequests?: ReadonlyArray<OrchestrationThreadPullRequestLink>;
  latestUserMessageAt?: string | null;
  latestHumanMessageAt?: string | null;
  hasPendingApprovals?: boolean;
  hasPendingUserInput?: boolean;
  hasActionableProposedPlan?: boolean;
  /** Server-derived head of the newest assistant reply; absent when there is none. */
  latestReplyPreview?: string;
  pendingInteractions?: OrchestrationPendingInteraction[];
  lastVisitedAt?: string | undefined;
}

export interface ThreadTurnState {
  latestTurn: OrchestrationLatestTurn | null;
  pendingSourceProposedPlan?: OrchestrationLatestTurn["sourceProposedPlan"];
  pendingTurnStartMessageId?: MessageId | null;
}

export interface SidebarThreadSummary {
  id: ThreadId;
  projectId: ProjectId;
  title: string;
  modelSelection: ModelSelection;
  interactionMode: ProviderInteractionMode;
  envMode?: ThreadEnvironmentMode | undefined;
  branch: string | null;
  worktreePath: string | null;
  workingDirectory?: string | null;
  associatedWorktreePath?: string | null;
  associatedWorktreeBranch?: string | null;
  associatedWorktreeRef?: string | null;
  session: ThreadSession | null;
  createdAt: string;
  archivedAt?: string | null;
  settledAt?: string | null;
  snoozedUntil?: string | null;
  snoozeReminderAt?: string | null;
  updatedAt?: string | undefined;
  isPinned?: boolean;
  latestTurn: OrchestrationLatestTurn | null;
  lastVisitedAt?: string | undefined;
  parentThreadId?: ThreadId | null;
  creationSource?: ThreadCreationSource | null;
  /** For a nested subagent, the subagent thread that launched it. */
  sourceThreadId?: ThreadId | null;
  subagentAgentId?: string | null;
  subagentNickname?: string | null;
  subagentRole?: string | null;
  latestUserMessageAt: string | null;
  latestHumanMessageAt?: string | null;
  hasPendingApprovals: boolean;
  hasPendingUserInput: boolean;
  hasActionableProposedPlan: boolean;
  hasLiveTailWork: boolean;
  pendingBackgroundWorkCount: number;
  forkSourceThreadId?: ThreadId | null;
  /** Message a fork was taken from; null for a whole-thread fork. */
  forkSourceMessageId?: MessageId | null;
  sidechatSourceThreadId?: ThreadId | null;
  sidechatContext?: ThreadSidechatContext | null;
  sidechatLastActivityAt?: string | null;
  sidechatExpiredAt?: string | null;
  /** When its 画布 first held content (listed though nothing was sent in it). */
  canvasEditedAt?: string | null;
  /** An item panel's chat made before anything was sent: listed only after its first send. */
  listedAfterFirstSend?: boolean | null;
  /** Started from a 资料空间 item's 问 Moss: entered from that item, never listed on its own. */
  spaceItem?: ThreadSpaceItem | null;
  handoff?: ThreadHandoff | null;
  lastKnownPr?: OrchestrationThreadPullRequest | null;
  pullRequests?: ReadonlyArray<OrchestrationThreadPullRequestLink>;
  /** Plain-text head of the newest assistant reply, for list rows. */
  latestReplyPreview?: string;
}

/** Lightweight composer identity that ignores live turn/status churn. */
export interface ComposerThreadMentionSource {
  id: ThreadId;
  projectId: ProjectId;
  title: string;
  provider: ProviderKind;
  createdAt: string;
  archivedAt?: string | null;
  lastVisitedAt?: string | undefined;
  latestUserMessageAt: string | null;
}

export interface ThreadSession {
  provider: ProviderKind;
  /** Mode the live provider process was started with. The thread's runtimeMode can move ahead of it. */
  runtimeMode?: RuntimeMode;
  providerInstanceId?: ProviderInstanceId;
  supportsNativeTurnSteering?: boolean;
  status: SessionPhase | "error" | "closed";
  activeTurnId?: TurnId | undefined;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  orchestrationStatus: OrchestrationSessionStatus;
}
