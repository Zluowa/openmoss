// FILE: Sidebar.logic.ts
// Purpose: Shared sidebar sorting and status helpers used by the thread list UI.
// Exports: Sidebar row state derivation, add-project error helpers, sort utilities, and visibility helpers.

import {
  MAX_PINNED_PROJECTS,
  type ProjectAgentSummary,
  type OrchestrationSidebarSectionShell,
  type ProjectId,
  type ThreadId,
} from "@moss/contracts";
import { resolveThreadPresentationOwners } from "@moss/shared/threadHierarchy";
import { isGroupThreadRoute } from "./SidebarGroupsSurface.logic";
import { isSidechatThread } from "@moss/shared/sidechatThread";
import { pluralize } from "@moss/shared/text";
import { resolveThreadEnvironmentMode } from "@moss/shared/threadEnvironment";
import { isWorkspaceRootWithin, workspaceRootsEqual } from "@moss/shared/threadWorkspace";
import type { SidebarProjectSortOrder, SidebarThreadSortOrder } from "../appSettings";
import type { TranslationKey } from "../localization";
import {
  resolveRestorableThreadRoute,
  type LastThreadRoute,
  type SafeMainNavigationTarget,
} from "../chatRouteRestore";
import type { ChatMessage, Project, SidebarThreadSummary, Thread } from "../types";
import { cn } from "../lib/utils";
import type { GitHubReviewRequestBadgeCount } from "../lib/githubInboxQueryOptions";
import {
  derivePinnedIds,
  getPinnedItems,
  isLatestPinMutation,
  orderPinnedItemsFirst,
} from "../pinning.logic";
import {
  SIDEBAR_ROW_ACTIVE_CLASS_NAME,
  SIDEBAR_ROW_HOVER_CLASS_NAME,
  SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME,
  SIDEBAR_ROW_SNOOZE_REMINDER_CLASS_NAME,
  SIDEBAR_THREAD_ROW_BASE_CLASS_NAME,
} from "../sidebarRowStyles";
import { isDuplicateProjectCreateError } from "../lib/projectCreateRecovery";
import {
  canSessionAnswerPendingRequests,
  hasLiveLatestTurn,
  findLatestProposedPlan,
  hasActionableProposedPlan,
  isLatestTurnSettled,
} from "../session-logic";
import { formatWorktreePathForDisplay } from "../worktreeCleanup";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export {
  extractDuplicateProjectCreateProjectId,
  isDuplicateProjectCreateError,
} from "../lib/projectCreateRecovery";

export const THREAD_SELECTION_SAFE_SELECTOR = "[data-thread-item], [data-thread-selection-safe]";
export const SIDEBAR_THREAD_PREWARM_LIMIT = 10;
export const DEBUG_FEATURE_FLAGS_MENU_STORAGE_KEY = "moss:show-debug-feature-flags-menu";
export type SidebarNewThreadEnvMode = "local" | "worktree";
export type SidebarView = "threads" | "groups";

// Values persisted before the Groups rename still say "studio"; fold them into the
// Groups view instead of dropping the user on an unknown surface.
export function normalizeSidebarView(value: unknown): SidebarView {
  return value === "groups" || value === "studio" ? "groups" : "threads";
}

export type SidebarActionBadge = {
  readonly text: string;
  readonly accessibleLabel: string;
};

/** Keep partial review counts visible without presenting them as exact. */
export function resolvePullRequestReviewBadge(
  result: GitHubReviewRequestBadgeCount | undefined,
): SidebarActionBadge | null {
  if (!result) return null;
  if (result.incomplete) {
    return result.count > 0
      ? {
          text: `${result.count}+`,
          accessibleLabel: m(
            msg(
              "At least {count} {value, plural, one {pull request is} other {pull requests are}} waiting for your review",
              {
                count: result.count,
                value: result.count,
              },
            ),
          ),
        }
      : null;
  }
  return result.count > 0
    ? {
        text: String(result.count),
        accessibleLabel: m(
          msg(
            "{count} {value, plural, one {pull request is} other {pull requests are}} waiting for your review",
            {
              count: result.count,
              value: result.count,
            },
          ),
        ),
      }
    : null;
}

/** Stable repository-resolution input for PR caches. Sidebar-only presentation changes such as
 * expand/collapse and ordering do not invalidate; project roots/names do. */
export function pullRequestRepositoryConfigFingerprint(
  projects: ReadonlyArray<Pick<Project, "id" | "kind" | "cwd" | "name" | "remoteName">>,
): string {
  return JSON.stringify(
    projects
      .filter((project) => project.kind === "project")
      .map((project) => [project.id, project.cwd, project.name, project.remoteName] as const)
      .toSorted((left, right) => left[0].localeCompare(right[0])),
  );
}

/**
 * Shared project roots can serve several threads, so their live Git status is environment state,
 * not thread ownership. Only a materialized worktree is thread-scoped: coding agents may checkout
 * or create a new branch there without going through Moss's branch picker, so its checked-out
 * branch is authoritative even when the persisted branch metadata is stale.
 */
export function shouldUseLivePullRequestForSidebarThread(input: {
  readonly threadBranch: string | null;
  readonly liveBranch: string | null;
  readonly hasDedicatedWorktree: boolean;
}): boolean {
  if (input.liveBranch === null) {
    return false;
  }
  return input.hasDedicatedWorktree;
}

export function resolveSidebarThreadPullRequest<
  T extends { readonly headBranch: string; readonly state: "open" | "closed" | "merged" },
>(input: {
  readonly threadBranch: string | null;
  readonly liveBranch: string | null;
  readonly hasLiveStatus: boolean;
  readonly hasDedicatedWorktree: boolean;
  readonly livePullRequest: T | null;
  readonly persistedPullRequest: T | null;
}): T | null {
  // A shared local checkout can move because another thread is working in the same project root.
  // Its live PR must never overwrite the durable PR explicitly associated with this thread.
  if (!input.hasDedicatedWorktree) {
    return input.persistedPullRequest;
  }

  // A settled (merged/closed) PR is the thread's outcome, not a claim about the current
  // checkout, so it stays visible after the checkout moves on — e.g. switching back to
  // main after merging must flip the badge to "merged", not drop it and let stale
  // metadata elsewhere keep it "open".
  const settledPersistedPullRequest =
    input.persistedPullRequest !== null && input.persistedPullRequest.state !== "open"
      ? input.persistedPullRequest
      : null;
  const persistedValidationBranch =
    input.hasLiveStatus && input.hasDedicatedWorktree ? input.liveBranch : input.threadBranch;
  const persistedPullRequest =
    input.persistedPullRequest !== null &&
    (persistedValidationBranch === null ||
      input.persistedPullRequest.headBranch === persistedValidationBranch)
      ? input.persistedPullRequest
      : settledPersistedPullRequest;
  if (!input.hasLiveStatus) {
    return persistedPullRequest;
  }
  if (input.liveBranch === null && input.hasDedicatedWorktree) {
    return settledPersistedPullRequest;
  }
  if (!shouldUseLivePullRequestForSidebarThread(input)) {
    return persistedPullRequest;
  }
  if (input.livePullRequest !== null) {
    return input.livePullRequest;
  }
  return persistedPullRequest !== null && persistedPullRequest.headBranch === input.liveBranch
    ? persistedPullRequest
    : settledPersistedPullRequest;
}

type SidebarProject = {
  id: string;
  name: string;
  createdAt?: string | undefined;
  updatedAt?: string | undefined;
};
export type SidebarThreadSortInput = {
  createdAt: string;
  updatedAt?: string | undefined;
  latestUserMessageAt?: string | null | undefined;
  snoozeReminderAt?: string | null | undefined;
  messages?: ReadonlyArray<Pick<ChatMessage, "role" | "createdAt">> | undefined;
  // Present on real thread summaries; lets finished-but-unseen threads float to
  // the top of the sort (see sortThreadsForSidebar). Optional so minimal test
  // fixtures and legacy shapes keep plain timestamp ordering.
  latestTurn?: Thread["latestTurn"] | undefined;
  lastVisitedAt?: Thread["lastVisitedAt"] | undefined;
  hasLiveTailWork?: boolean | undefined;
  session?: Thread["session"] | undefined;
};

function nonEmptyDisplayValue(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function differentDisplayValue(
  value: string | null | undefined,
  existing: string | null,
): string | null {
  const normalized = nonEmptyDisplayValue(value);
  if (!normalized) {
    return null;
  }
  return existing !== null && normalized === existing ? null : normalized;
}

/**
 * Display label for the container a thread lives in: real projects show their
 * user-facing name, while project-less containers (home chats, studio) read as
 * the app itself. Single rule shared by the Activity rows, pinned-row
 * suffixes, and thread hover cards, so a chat's auto-generated slug folder
 * never leaks into the UI as a fake "project name".
 */
export function resolveThreadProjectLabel(
  project: Pick<Project, "kind" | "name" | "folderName"> | null | undefined,
): string {
  if (!project || project.kind !== "project") {
    return "Moss";
  }
  return nonEmptyDisplayValue(project.name) ?? project.folderName;
}

/**
 * Primary label for a project row in the Threads sidebar.
 *
 * Always prefer the configured display name (`project.name`, which already
 * reflects `localName` when set). Do not render the underlying folder name as a
 * competing sibling: a previous shrink-0 muted suffix could crowd the display
 * name out of a narrow row and leave only a greyed-out folder label visible,
 * while the hover card correctly showed the configured name (#1000). Folder
 * identity stays in the project hover card path row.
 */
export function resolveSidebarProjectRowLabel(
  project: Pick<Project, "name" | "folderName">,
): string {
  return nonEmptyDisplayValue(project.name) ?? project.folderName;
}

/**
 * Accessible name for a sidebar thread row. The row renders a `role="button"`
 * div whose only other label comes from the truncated title span — an explicit
 * name keeps the control identifiable to assistive tech and automation even
 * when the visible text is clipped or carries status glyphs. It is written in the
 * app's language: the page's translation only caught titles that looked like a
 * name, so a row titled with a sentence read 「Open …」 (walk N12-5). The caller
 * passes the app's `format` so this module stays free of the React localization
 * module (hook tests that mock `react` import it).
 */
export function resolveThreadRowAriaLabel(
  thread: Pick<SidebarThreadSummary, "title">,
  format: (key: TranslationKey, values: Record<string, string | number>) => string,
): string {
  const title = nonEmptyDisplayValue(thread.title);
  return title === null
    ? format("sidebar.thread.openUntitledAria", {})
    : format("sidebar.thread.openAria", { title });
}

export type SidebarThreadHoverMetadata = {
  projectName: string;
  projectCwd: string | null;
  sourceProjectName: string | null;
  branch: string | null;
  worktreeName: string | null;
};

/** Prefer the branch captured from the active workspace. The associated worktree branch is a
 * durable handoff/recovery identity and can legitimately lag after an agent checks out a branch. */
export function resolveThreadDisplayBranch(
  thread: Pick<
    SidebarThreadSummary,
    "envMode" | "branch" | "worktreePath" | "associatedWorktreeBranch"
  >,
): string | null {
  const currentBranch = nonEmptyDisplayValue(thread.branch);
  if (currentBranch !== null) return currentBranch;

  const isActiveWorktree =
    resolveThreadEnvironmentMode({
      envMode: thread.envMode,
      worktreePath: thread.worktreePath,
    }) === "worktree";
  return isActiveWorktree ? null : nonEmptyDisplayValue(thread.associatedWorktreeBranch);
}

export function resolveThreadHoverCardMetadata(input: {
  thread: Pick<
    SidebarThreadSummary,
    "envMode" | "branch" | "worktreePath" | "associatedWorktreePath" | "associatedWorktreeBranch"
  >;
  project: Pick<Project, "kind" | "name" | "folderName" | "cwd"> | null;
}): SidebarThreadHoverMetadata {
  const projectName = resolveThreadProjectLabel(input.project);
  const activeWorktreePath = nonEmptyDisplayValue(input.thread.worktreePath);
  const isWorktree =
    resolveThreadEnvironmentMode({
      envMode: input.thread.envMode,
      worktreePath: activeWorktreePath,
    }) === "worktree";
  const associatedWorktreePath = nonEmptyDisplayValue(input.thread.associatedWorktreePath);
  const worktreePath = isWorktree ? (associatedWorktreePath ?? activeWorktreePath) : null;

  return {
    projectName,
    projectCwd: input.project?.cwd ?? null,
    sourceProjectName: isWorktree
      ? differentDisplayValue(input.project?.folderName, projectName)
      : null,
    branch: resolveThreadDisplayBranch(input.thread),
    worktreeName: worktreePath ? formatWorktreePathForDisplay(worktreePath) : null,
  };
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalizedHostname = hostname.trim().toLowerCase().replace(/\.$/, "");

  return (
    normalizedHostname === "localhost" ||
    normalizedHostname === "127.0.0.1" ||
    normalizedHostname === "::1" ||
    normalizedHostname === "[::1]"
  );
}

export function shouldShowDebugFeatureFlagsMenu(input: {
  readonly isDev: boolean;
  readonly hostname: string;
  readonly storageValue: string | null;
}): boolean {
  return input.isDev && isLoopbackHostname(input.hostname) && input.storageValue === "true";
}

export type SidebarProjectEntry = {
  kind: "thread";
  rowId: ThreadId;
  rootRowId: ThreadId;
  thread: SidebarThreadSummary;
  depth: number;
  childCount: number;
  hasChildren: boolean;
  isParentCollapsed: boolean;
};

export type SidebarThreadHoverAnchorScope = "pinned" | "chat" | "project" | "activity" | "recent";

export function createSidebarThreadHoverAnchorId(input: {
  scope: SidebarThreadHoverAnchorScope;
  threadId: ThreadId;
}): string {
  return `${input.scope}:${input.threadId}`;
}

export type SidebarDerivedProjectData = {
  allProjectThreadCount: number;
  projectThreads: SidebarThreadSummary[];
  orderedProjectThreadIds: ThreadId[];
  visibleEntries: SidebarProjectEntry[];
  /** Extra "Show more" pages currently applied, clamped to the real row count. */
  threadListExtraPages: number;
  canShowMoreThreads: boolean;
  canShowLessThreads: boolean;
  activeEntryId: ThreadId | null;
  projectStatus: ReturnType<typeof resolveProjectStatusIndicator>;
};

export interface ThreadStatusPill {
  label:
    | "Working"
    | "Connecting"
    | "Preparing worktree"
    | "Completed"
    | "Pending Approval"
    | "Awaiting Input"
    | "Plan Ready"
    | "In Background"
    | "Reminder";
  colorClass: string;
  dotClass: string;
  pulse: boolean;
  dismissible?: boolean;
  dismissalKey?: string;
  /** Outstanding background tasks behind an "In Background" status. */
  backgroundTaskCount?: number;
}

const THREAD_STATUS_LABEL_TEXT: Record<ThreadStatusPill["label"], string> = {
  Working: msg("Working"),
  Connecting: msg("Connecting"),
  "Preparing worktree": msg("Preparing worktree"),
  Completed: msg("Completed"),
  "Pending Approval": msg("Pending Approval"),
  "Awaiting Input": msg("Awaiting Input"),
  "Plan Ready": msg("Plan Ready"),
  "In Background": msg("In Background"),
  Reminder: msg("Reminder"),
};

export function threadStatusLabelText(label: ThreadStatusPill["label"]): string {
  return m(THREAD_STATUS_LABEL_TEXT[label]);
}

/**
 * Which status — if any — a sidebar row shows in its trailing glyph slot.
 * Single owner of the visibility rule so the classic thread rows, the collapsed
 * project rows and the Activity rows can never disagree about when a spinner or
 * an unread-completion dot is on screen; only the surface-specific suppressions
 * are passed in.
 *
 * - `slotOccupied`: another affordance owns the slot right now (e.g. the thread
 *   jump shortcut label), so the status stays hidden until it clears.
 * - `isActive`: the row's thread is open, so a completion the user is already
 *   looking at is not advertised as unread.
 *
 * Every other status still asks something of the user (or is live work), so it
 * survives even on a dimmed/settled row.
 */
export function resolveThreadStatusTrailingIndicator(input: {
  status: ThreadStatusPill | null;
  slotOccupied?: boolean;
  isActive?: boolean;
}): ThreadStatusPill | null {
  const { status } = input;
  if (status === null || input.slotOccupied === true) {
    return null;
  }
  if ((status.label === "Completed" || status.label === "Reminder") && input.isActive === true) {
    return null;
  }
  return status;
}

const THREAD_STATUS_PRIORITY: Record<ThreadStatusPill["label"], number> = {
  "Pending Approval": 5,
  "Awaiting Input": 4,
  Working: 3,
  Connecting: 3,
  "Preparing worktree": 3,
  "Plan Ready": 2,
  "In Background": 2,
  Reminder: 2,
  Completed: 1,
};

type ThreadStatusInput = Pick<
  Thread,
  "interactionMode" | "latestTurn" | "lastVisitedAt" | "session" | "updatedAt"
> & {
  proposedPlans?: Thread["proposedPlans"] | undefined;
  hasActionableProposedPlan?: boolean | undefined;
  hasLiveTailWork?: boolean | undefined;
  pendingBackgroundWorkCount?: number | undefined;
  dismissedStatusKey?: string | undefined;
  snoozedUntil?: string | null | undefined;
  snoozeReminderAt?: string | null | undefined;
};

function createThreadStatusDismissalKey(
  label: Extract<ThreadStatusPill["label"], "Pending Approval" | "Awaiting Input" | "Plan Ready">,
  thread: ThreadStatusInput,
): string {
  return [
    label,
    thread.updatedAt ?? "",
    thread.latestTurn?.turnId ?? "",
    thread.latestTurn?.completedAt ?? "",
    thread.session?.updatedAt ?? "",
  ].join(":");
}

function createCompletedDismissalKey(thread: ThreadStatusInput): string | null {
  if (!thread.latestTurn?.completedAt) {
    return null;
  }

  return ["Completed", thread.latestTurn.turnId, thread.latestTurn.completedAt].join(":");
}

export function hasUnseenCompletion(thread: Pick<Thread, "latestTurn" | "lastVisitedAt">): boolean {
  if (!thread.latestTurn?.completedAt) return false;
  const completedAt = Date.parse(thread.latestTurn.completedAt);
  if (Number.isNaN(completedAt)) return false;
  if (!thread.lastVisitedAt) return true;

  const lastVisitedAt = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAt)) return true;
  return completedAt > lastVisitedAt;
}

/** A chat that came back from snooze stays unread until it is opened after the reminder. */
export function hasUnseenSnoozeReturn(thread: {
  snoozedUntil?: string | null | undefined;
  snoozeReminderAt?: string | null | undefined;
  lastVisitedAt?: string | undefined;
}): boolean {
  if (thread.snoozedUntil != null || thread.snoozeReminderAt == null) return false;
  const reminderAt = Date.parse(thread.snoozeReminderAt);
  if (Number.isNaN(reminderAt)) return false;
  if (!thread.lastVisitedAt) return true;
  const lastVisitedAt = Date.parse(thread.lastVisitedAt);
  return Number.isNaN(lastVisitedAt) || reminderAt > lastVisitedAt;
}

export function shouldClearThreadSelectionOnMouseDown(target: HTMLElement | null): boolean {
  if (target === null) return true;
  return !target.closest(THREAD_SELECTION_SAFE_SELECTOR);
}

export function resolveSidebarNewThreadEnvMode(input: {
  requestedEnvMode?: SidebarNewThreadEnvMode;
  defaultEnvMode: SidebarNewThreadEnvMode;
}): SidebarNewThreadEnvMode {
  return input.requestedEnvMode ?? input.defaultEnvMode;
}

export type SettingsBackTarget =
  | {
      kind: "thread";
      threadId: string;
      splitViewId?: string | undefined;
    }
  | {
      kind: "home";
    };

export function resolveSettingsBackTarget(input: {
  lastThreadRoute: LastThreadRoute | null;
  availableThreadIds: ReadonlySet<string>;
  latestThreadId: string | null;
  availableSplitViewIds?: ReadonlySet<string>;
}): SettingsBackTarget {
  const restorableRoute = resolveRestorableThreadRoute({
    lastThreadRoute: input.lastThreadRoute,
    availableThreadIds: input.availableThreadIds,
    ...(input.availableSplitViewIds ? { availableSplitViewIds: input.availableSplitViewIds } : {}),
  });

  if (restorableRoute) {
    return {
      kind: "thread",
      threadId: restorableRoute.threadId,
      splitViewId: restorableRoute.splitViewId,
    };
  }

  if (input.latestThreadId) {
    return {
      kind: "thread",
      threadId: input.latestThreadId,
    };
  }

  return { kind: "home" };
}

// Drops remembered "show more" paging for projects that are currently collapsed.
export function pruneProjectThreadListPagingForCollapsedProjects<
  T extends Pick<Project, "cwd" | "expanded">,
>(input: {
  threadListExtraPagesByProjectCwd: ReadonlyMap<string, number>;
  projects: readonly T[];
  normalizeProjectCwd: (cwd: string) => string;
}): ReadonlyMap<string, number> {
  const { normalizeProjectCwd, projects, threadListExtraPagesByProjectCwd } = input;
  const collapsedProjectCwds = new Set(
    projects
      .filter((project) => !project.expanded)
      .map((project) => normalizeProjectCwd(project.cwd))
      .filter((cwd) => cwd.length > 0),
  );

  if (collapsedProjectCwds.size === 0) {
    return threadListExtraPagesByProjectCwd;
  }

  let changed = false;
  const nextThreadListExtraPagesByProjectCwd = new Map<string, number>();
  for (const [cwd, extraPages] of threadListExtraPagesByProjectCwd) {
    if (collapsedProjectCwds.has(cwd)) {
      changed = true;
      continue;
    }
    nextThreadListExtraPagesByProjectCwd.set(cwd, extraPages);
  }

  return changed ? nextThreadListExtraPagesByProjectCwd : threadListExtraPagesByProjectCwd;
}

export type SidebarThreadPresentationState =
  | "selected"
  | "app-companion"
  | "app-origin"
  | "default";

/**
 * Resolves the sidebar presentation state for a thread row so chatting inside
 * a main conversation page (`selected`) stays visually distinct from chatting inside
 * a standalone Page App (`app-companion`) or revisiting an app-origin thread (`app-origin`).
 */
export function resolveSidebarThreadPresentationState(input: {
  readonly isActive: boolean;
  readonly isAppCompanionActive: boolean;
  readonly isAppOrigin: boolean;
}): SidebarThreadPresentationState {
  if (input.isActive) return "selected";
  if (input.isAppCompanionActive) return "app-companion";
  if (input.isAppOrigin) return "app-origin";
  return "default";
}

/**
 * Augments the sidebar thread status pill with live companion dock state (busy/unread)
 * when a standalone Page App companion thread does not yet have a server-synced pill.
 */
export function resolveCompanionAugmentedThreadStatus(input: {
  readonly baseStatus: ThreadStatusPill | null;
  readonly isAppCompanionActive: boolean;
  readonly dockBusy?: boolean | undefined;
  readonly dockHasUnread?: boolean | undefined;
}): ThreadStatusPill | null {
  if (!input.isAppCompanionActive) return input.baseStatus;
  if (input.dockBusy) {
    if (input.baseStatus && input.baseStatus.pulse) return input.baseStatus;
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Working",
      colorClass: "text-foreground/70",
      dotClass: "bg-foreground/70",
      pulse: true,
      dismissible: false,
    };
  }
  if (input.baseStatus) return input.baseStatus;
  if (input.dockHasUnread) {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Completed",
      colorClass: "text-[var(--color-text-accent)]",
      dotClass: "bg-[var(--color-text-accent)]",
      pulse: false,
      dismissible: false,
    };
  }
  return null;
}

export const SIDEBAR_ROW_APP_COMPANION_CLASS_NAME =
  "text-foreground bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)] ring-1 ring-inset ring-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] dark:bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] dark:ring-[color:color-mix(in_srgb,var(--foreground)_14%,transparent)]";

export function resolveThreadRowClassName(input: {
  isActive: boolean;
  isSelected: boolean;
  isAppCompanionActive?: boolean;
  isSnoozeReminder?: boolean;
}): string {
  // The in-flow trailing cluster keeps metadata and shortcut hints clear of the title.
  const baseClassName = SIDEBAR_THREAD_ROW_BASE_CLASS_NAME;

  if (input.isSelected && input.isActive) {
    return cn(baseClassName, SIDEBAR_ROW_ACTIVE_CLASS_NAME);
  }

  if (input.isSelected) {
    return cn(baseClassName, SIDEBAR_ROW_ACTIVE_CLASS_NAME);
  }

  if (input.isActive) {
    return cn(baseClassName, SIDEBAR_ROW_ACTIVE_CLASS_NAME);
  }

  if (input.isAppCompanionActive) {
    return cn(
      baseClassName,
      SIDEBAR_ROW_APP_COMPANION_CLASS_NAME,
      SIDEBAR_ROW_HOVER_CLASS_NAME,
      input.isSnoozeReminder === true && SIDEBAR_ROW_SNOOZE_REMINDER_CLASS_NAME,
    );
  }

  return cn(
    baseClassName,
    SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME,
    SIDEBAR_ROW_HOVER_CLASS_NAME,
    input.isSnoozeReminder === true && SIDEBAR_ROW_SNOOZE_REMINDER_CLASS_NAME,
  );
}

// Single definition of "this thread is actively doing work" shared by the
// Working status pill and the sidebar sort, so a thread's position and its
// pill never disagree.
export function isThreadActivelyWorking(thread: {
  hasLiveTailWork?: boolean | undefined;
  session?: Thread["session"] | undefined;
  latestTurn?: Thread["latestTurn"] | undefined;
}): boolean {
  if (thread.hasLiveTailWork === true) {
    return true;
  }
  const session = thread.session ?? null;
  return (
    session?.status === "running" &&
    (thread.latestTurn == null || hasLiveLatestTurn(thread.latestTurn, session))
  );
}

export function resolveThreadStatusPill(input: {
  thread: ThreadStatusInput;
  hasPendingApprovals: boolean;
  hasPendingUserInput: boolean;
  isPreparingWorktree?: boolean;
}): ThreadStatusPill | null {
  const { thread } = input;
  // A dead session can't receive approval/input answers anymore — drop the
  // actionable pills instead of advertising a request nobody can fulfill.
  // Mirrored by the kanban board's deriveKanbanColumn.
  const canAnswerPendingRequests = canSessionAnswerPendingRequests(thread.session);
  const hasPendingApprovals = input.hasPendingApprovals && canAnswerPendingRequests;
  const hasPendingUserInput = input.hasPendingUserInput && canAnswerPendingRequests;

  if (hasPendingApprovals) {
    const dismissalKey = createThreadStatusDismissalKey("Pending Approval", thread);
    if (thread.dismissedStatusKey === dismissalKey) {
      return null;
    }
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Pending Approval",
      // The sidebar chip is the green capsule (SidebarThreadRowContent). The
      // trailing slot is the gray working spinner, not this dot — see
      // SidebarStatusTrailingGlyph.
      colorClass: "text-warning",
      dotClass: "bg-warning",
      pulse: false,
      dismissible: true,
      dismissalKey,
    };
  }

  if (hasPendingUserInput) {
    const dismissalKey = createThreadStatusDismissalKey("Awaiting Input", thread);
    if (thread.dismissedStatusKey === dismissalKey) {
      return null;
    }
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Awaiting Input",
      colorClass: "text-indigo-600 dark:text-indigo-300/90",
      dotClass: "bg-indigo-500 dark:bg-indigo-300/90",
      pulse: false,
      dismissible: true,
      dismissalKey,
    };
  }

  if (isThreadActivelyWorking(thread)) {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Working",
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: true,
      dismissible: false,
    };
  }

  if (thread.session?.status === "connecting") {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Connecting",
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: true,
      dismissible: false,
    };
  }

  if (input.isPreparingWorktree) {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Preparing worktree",
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: true,
      dismissible: false,
    };
  }

  if (!isThreadActivelyWorking(thread) && (thread.pendingBackgroundWorkCount ?? 0) > 0) {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "In Background",
      colorClass: "text-sky-600 dark:text-sky-300/80",
      dotClass: "bg-sky-500 dark:bg-sky-300/80",
      pulse: false,
      dismissible: false,
      backgroundTaskCount: thread.pendingBackgroundWorkCount ?? 0,
    };
  }

  const hasPlanReadyPrompt =
    !hasPendingUserInput &&
    !thread.hasLiveTailWork &&
    thread.interactionMode === "plan" &&
    isLatestTurnSettled(thread.latestTurn, thread.session) &&
    (thread.hasActionableProposedPlan ??
      hasActionableProposedPlan(
        findLatestProposedPlan(thread.proposedPlans ?? [], thread.latestTurn?.turnId ?? null),
      ));
  if (hasPlanReadyPrompt) {
    const dismissalKey = createThreadStatusDismissalKey("Plan Ready", thread);
    if (thread.dismissedStatusKey === dismissalKey) {
      return null;
    }
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Plan Ready",
      colorClass: "text-violet-600 dark:text-violet-300/90",
      dotClass: "bg-violet-500 dark:bg-violet-300/90",
      pulse: false,
      dismissible: true,
      dismissalKey,
    };
  }

  if (hasUnseenSnoozeReturn(thread)) {
    const dismissalKey = ["Reminder", thread.snoozeReminderAt].join(":");
    if (thread.dismissedStatusKey !== dismissalKey) {
      return {
        // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
        label: "Reminder",
        colorClass: "text-info",
        dotClass: "bg-info",
        pulse: false,
        dismissible: true,
        dismissalKey,
      };
    }
  }

  if (!thread.hasLiveTailWork && hasUnseenCompletion(thread)) {
    const dismissalKey = createCompletedDismissalKey(thread);
    if (dismissalKey && thread.dismissedStatusKey === dismissalKey) {
      return null;
    }
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Completed",
      colorClass: "text-emerald-600 dark:text-emerald-300/90",
      dotClass: "bg-emerald-500 dark:bg-emerald-300/90",
      pulse: false,
      dismissible: true,
      ...(dismissalKey ? { dismissalKey } : {}),
    };
  }

  return null;
}

export function resolveProjectStatusIndicator(
  statuses: ReadonlyArray<ThreadStatusPill | null>,
): ThreadStatusPill | null {
  let highestPriorityStatus: ThreadStatusPill | null = null;

  for (const status of statuses) {
    if (status === null) continue;
    if (
      highestPriorityStatus === null ||
      THREAD_STATUS_PRIORITY[status.label] > THREAD_STATUS_PRIORITY[highestPriorityStatus.label]
    ) {
      highestPriorityStatus = status;
    }
  }

  return highestPriorityStatus;
}

export function findWorkspaceRootMatch<T>(
  items: readonly T[],
  targetWorkspaceRoot: string,
  getWorkspaceRoot: (item: T) => string,
): T | undefined {
  return items.find((item) => workspaceRootsEqual(getWorkspaceRoot(item), targetWorkspaceRoot));
}

// Finds the item whose workspace root most specifically contains `targetPath`
// (equal to it, or its closest ancestor). Used to attribute a dev server's cwd
// to a project even when it runs from a monorepo subdirectory; the deepest root
// wins so a nested project beats its parent.
export function findDeepestWorkspaceRootMatch<T>(
  items: readonly T[],
  targetPath: string,
  getWorkspaceRoot: (item: T) => string,
): T | undefined {
  let best: T | undefined;
  let bestRootLength = -1;
  for (const item of items) {
    const root = getWorkspaceRoot(item);
    if (!isWorkspaceRootWithin(targetPath, root)) {
      continue;
    }
    if (root.length > bestRootLength) {
      best = item;
      bestRootLength = root.length;
    }
  }
  return best;
}

export async function runExclusiveProjectAddition<T>(
  lock: { current: boolean },
  operation: () => Promise<T>,
): Promise<T> {
  if (lock.current) {
    throw new Error("Another project is already being added.");
  }

  lock.current = true;
  try {
    return await operation();
  } finally {
    lock.current = false;
  }
}

export async function runProjectProvisionWithCancellationRecovery<T>(input: {
  readonly signal: AbortSignal;
  readonly provision: () => Promise<T>;
  readonly recoverCommittedProject: () => Promise<boolean>;
}): Promise<
  { readonly status: "completed"; readonly result: T } | { readonly status: "recovered" }
> {
  try {
    return { status: "completed", result: await input.provision() };
  } catch (error) {
    if (!input.signal.aborted || !(await input.recoverCommittedProject())) {
      throw error;
    }
    return { status: "recovered" };
  }
}

// Rechecks an existing local project against the server before the add flow decides to reuse it.
export async function recoverExistingAddProjectTarget(input: {
  readonly existingProjectId: ProjectId | null | undefined;
  readonly workspaceRoot: string;
  readonly recoverByProjectId: (projectId: ProjectId) => Promise<boolean>;
  readonly recoverByWorkspaceRoot: (workspaceRoot: string) => Promise<boolean>;
}): Promise<"recovered" | "create"> {
  if (!input.existingProjectId) {
    return "create";
  }

  if (await input.recoverByProjectId(input.existingProjectId)) {
    return "recovered";
  }

  if (await input.recoverByWorkspaceRoot(input.workspaceRoot)) {
    return "recovered";
  }

  return "create";
}

// Translates low-level add-project failures into a short explanation without
// hiding the original error text that developers may need for diagnosis.
export function describeAddProjectError(message: string): string | null {
  if (isDuplicateProjectCreateError(message)) {
    return m(
      msg(
        "This usually means the folder is already linked to an existing project. On Windows, the same folder can arrive with a different path format, so it looks new even when it is not.",
      ),
    );
  }

  if (
    message.startsWith("Failed to create project directory: /") ||
    message.startsWith("Project directory does not exist: /")
  ) {
    return m(
      msg(
        "This is an absolute path from the filesystem root. If the folder is in your home directory, use ~/Developer/... or the full {homePath} path.",
        { homePath: "/Users/<name>/Developer/..." },
      ),
    );
  }

  return null;
}

// One "Show more" click reveals one extra page of rows; "Show less" hides one page again.
// The requested page count is clamped to what the list can actually use, so stale persisted
// values (or shrinking thread lists) self-heal instead of requiring dead "Show less" clicks.
export type SidebarThreadListPaging = {
  /** Requested pages clamped to what `totalCount` can actually consume. */
  effectiveExtraPages: number;
  /** Row cap to render: `baseLimit + effectiveExtraPages * pageSize`. */
  previewLimit: number;
  canShowMore: boolean;
  canShowLess: boolean;
};

export function resolveSidebarThreadListPaging(input: {
  totalCount: number;
  baseLimit: number;
  pageSize: number;
  requestedExtraPages: number;
}): SidebarThreadListPaging {
  const { baseLimit, pageSize, totalCount } = input;
  const hiddenBeyondBase = Math.max(0, totalCount - baseLimit);
  const maxExtraPages = pageSize > 0 ? Math.ceil(hiddenBeyondBase / pageSize) : 0;
  const requestedExtraPages = Number.isFinite(input.requestedExtraPages)
    ? Math.floor(input.requestedExtraPages)
    : 0;
  const effectiveExtraPages = Math.min(Math.max(0, requestedExtraPages), maxExtraPages);
  const previewLimit = baseLimit + effectiveExtraPages * pageSize;

  return {
    effectiveExtraPages,
    previewLimit,
    canShowMore: totalCount > previewLimit,
    canShowLess: effectiveExtraPages > 0,
  };
}

export interface SidebarThreadTreeRow<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
> {
  thread: T;
  depth: number;
  rootThreadId: T["id"];
  childCount: number;
  hasChildren: boolean;
  isExpanded: boolean;
  isParentCollapsed: boolean;
}

export type SidebarSectionThreadTreeRow<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
> = SidebarThreadTreeRow<T>;

function collectActiveThreadAncestorIds<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
>(
  threadById: Map<T["id"], T>,
  forceVisibleThreadId: T["id"] | undefined,
  resolveParent: (thread: T) => T["id"] | null = (thread) => thread.parentThreadId ?? null,
): Set<T["id"]> {
  const ancestorIds = new Set<T["id"]>();
  const visitedThreadIds = new Set<T["id"]>();
  let currentThreadId = forceVisibleThreadId;

  while (currentThreadId && !visitedThreadIds.has(currentThreadId)) {
    visitedThreadIds.add(currentThreadId);
    const currentThread = threadById.get(currentThreadId);
    const parentThreadId = currentThread ? resolveParent(currentThread) : null;
    if (!parentThreadId) {
      break;
    }
    ancestorIds.add(parentThreadId);
    currentThreadId = parentThreadId;
  }

  return ancestorIds;
}

export function collectSidebarThreadAncestorIds<T extends SidebarTreeThread>(
  threads: readonly T[],
  targetThreadId: T["id"] | null | undefined,
): T["id"][] {
  if (!targetThreadId) return [];
  const threadById = new Map(threads.map((thread) => [thread.id, thread] as const));
  return [
    ...collectActiveThreadAncestorIds(threadById, targetThreadId, (thread) =>
      treeParentThreadId(thread, threadById),
    ),
  ];
}

function resolveParentRowExpanded<TId>(input: {
  threadId: TId;
  childCount: number;
  opensSubtree: boolean;
  revealsActiveDescendant: boolean;
  expandedParentThreadIds?: ReadonlySet<TId> | undefined;
  collapsedParentThreadIds?: ReadonlySet<TId> | undefined;
}): boolean {
  if (input.childCount === 0) return false;
  if (input.collapsedParentThreadIds?.has(input.threadId)) return false;
  if (input.collapsedParentThreadIds !== undefined && input.expandedParentThreadIds === undefined) {
    return true;
  }
  return (
    input.opensSubtree ||
    input.revealsActiveDescendant ||
    input.expandedParentThreadIds?.has(input.threadId) === true
  );
}

// Build the project-local parent/child thread tree while preserving sort order from the input list.
// Subagent rows show under the open thread and its ancestors, finished or not.
export function buildProjectThreadTree<T extends SidebarTreeThread>(input: {
  threads: readonly T[];
  forceVisibleThreadId?: T["id"] | undefined;
  expandedParentThreadIds?: ReadonlySet<T["id"]> | undefined;
  collapsedParentThreadIds?: ReadonlySet<T["id"]> | undefined;
}): SidebarThreadTreeRow<T>[] {
  const { collapsedParentThreadIds, expandedParentThreadIds, forceVisibleThreadId, threads } =
    input;
  const threadById = new Map(threads.map((thread) => [thread.id, thread] as const));
  const childrenByParentId = new Map<T["id"], T[]>();
  const roots: T[] = [];

  for (const thread of threads) {
    const parentThreadId = treeParentThreadId(thread, threadById);
    if (!parentThreadId) {
      roots.push(thread);
      continue;
    }
    // Subagent threads are only reachable through their parent. When the parent
    // is not in the list (archived or deleted), its subtree stays hidden instead
    // of being promoted to top-level rows.
    if (!threadById.has(parentThreadId)) {
      continue;
    }
    const siblings = childrenByParentId.get(parentThreadId) ?? [];
    siblings.push(thread);
    childrenByParentId.set(parentThreadId, siblings);
  }

  const activeThreadAncestorIds = collectActiveThreadAncestorIds(
    threadById,
    forceVisibleThreadId,
    (thread) => treeParentThreadId(thread, threadById),
  );
  const orderedRows: SidebarThreadTreeRow<T>[] = [];

  // The open thread's ancestors reveal the path down to it; the open thread
  // reveals its whole subtree (its subagents and the ones they launched),
  // unless the user explicitly collapsed the parent row.
  const visit = (thread: T, depth: number, rootThreadId: T["id"], inOpenSubtree: boolean) => {
    const opensSubtree = inOpenSubtree || thread.id === forceVisibleThreadId;
    const childThreads = childrenByParentId.get(thread.id) ?? [];
    const childCount = childThreads.length;
    const hasChildren = childCount > 0;
    const revealsActiveDescendant = hasChildren && activeThreadAncestorIds.has(thread.id);
    const isExpanded = resolveParentRowExpanded({
      threadId: thread.id,
      childCount,
      opensSubtree,
      revealsActiveDescendant,
      expandedParentThreadIds,
      collapsedParentThreadIds,
    });

    orderedRows.push({
      thread,
      depth,
      rootThreadId,
      childCount,
      hasChildren,
      isExpanded,
      isParentCollapsed: hasChildren && !isExpanded,
    });

    if (!isExpanded) {
      return;
    }

    for (const child of childThreads) {
      visit(child, depth + 1, rootThreadId, opensSubtree);
    }
  };

  for (const root of roots) {
    visit(root, 0, root.id, false);
  }

  return orderedRows;
}

/**
 * Resolve the authoritative custom-section owner for every visible thread.
 * Explicit membership wins over pin presentation, while a pinned descendant
 * forms a boundary instead of inheriting its parent's custom section.
 */
export function resolveSidebarSectionThreadOwners<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
>(input: {
  sections: ReadonlyArray<OrchestrationSidebarSectionShell>;
  threads: readonly T[];
  pinnedThreadIds?: ReadonlySet<T["id"]> | readonly T["id"][];
}): ReadonlyMap<T["id"], OrchestrationSidebarSectionShell["id"]> {
  const resolution = resolveThreadPresentationOwners({
    sections: input.sections,
    threads: input.threads,
    ...(input.pinnedThreadIds !== undefined ? { pinnedThreadIds: input.pinnedThreadIds } : {}),
  });
  const owners = new Map<T["id"], OrchestrationSidebarSectionShell["id"]>();
  const threadById = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  for (const [threadId, sectionId] of resolution.explicitCustomSectionByThreadId) {
    if (threadById.has(threadId)) {
      owners.set(threadId, sectionId as OrchestrationSidebarSectionShell["id"]);
    }
  }

  // The Web tree has historically rendered finite rows for malformed cycles,
  // choosing explicit section membership as the cycle break. Keep that
  // presentation behavior while the shared resolver still exposes cycle
  // evidence for fail-closed server admission.
  const pinnedThreadIds = new Set(input.pinnedThreadIds ?? []);
  let changed = true;
  while (changed) {
    changed = false;
    for (const thread of input.threads) {
      if (owners.has(thread.id) || pinnedThreadIds.has(thread.id)) continue;
      const parentThreadId = thread.parentThreadId ?? null;
      if (parentThreadId === null) continue;
      const parentOwner = owners.get(parentThreadId);
      if (parentOwner !== undefined) {
        owners.set(thread.id, parentOwner);
        changed = true;
      }
    }
  }
  return owners;
}

function compareSidebarSectionThreadOrder<T extends Pick<SidebarThreadSummary, "id">>(input: {
  left: T["id"];
  right: T["id"];
  explicitOrder: ReadonlyMap<T["id"], number>;
  inputIndexByThreadId: ReadonlyMap<T["id"], number>;
}): number {
  return (
    (input.explicitOrder.get(input.left) ?? Number.POSITIVE_INFINITY) -
      (input.explicitOrder.get(input.right) ?? Number.POSITIVE_INFINITY) ||
    (input.inputIndexByThreadId.get(input.left) ?? Number.POSITIVE_INFINITY) -
      (input.inputIndexByThreadId.get(input.right) ?? Number.POSITIVE_INFINITY)
  );
}

function collectOwnerLocalCycleRoots<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
>(input: {
  sections: ReadonlyArray<OrchestrationSidebarSectionShell>;
  threads: readonly T[];
  owners: ReadonlyMap<T["id"], OrchestrationSidebarSectionShell["id"]>;
  parentByThreadId: ReadonlyMap<T["id"], T["id"]>;
  explicitOrderBySectionId: ReadonlyMap<
    OrchestrationSidebarSectionShell["id"],
    ReadonlyMap<T["id"], number>
  >;
  inputIndexByThreadId: ReadonlyMap<T["id"], number>;
}): ReadonlySet<T["id"]> {
  const cycleRoots = new Set<T["id"]>();

  for (const section of input.sections) {
    const explicitOrder =
      input.explicitOrderBySectionId.get(section.id) ?? new Map<T["id"], number>();
    const visitedThreadIds = new Set<T["id"]>();
    const sectionThreadIds = input.threads
      .filter((thread) => input.owners.get(thread.id) === section.id)
      .map((thread) => thread.id);

    for (const sectionThreadId of sectionThreadIds) {
      if (visitedThreadIds.has(sectionThreadId)) continue;

      const path: T["id"][] = [];
      const pathIndexByThreadId = new Map<T["id"], number>();
      let currentThreadId: T["id"] | undefined = sectionThreadId;

      while (currentThreadId !== undefined && input.owners.get(currentThreadId) === section.id) {
        const cycleStartIndex = pathIndexByThreadId.get(currentThreadId);
        if (cycleStartIndex !== undefined) {
          const cycleThreadIds = path.slice(cycleStartIndex);
          let selectedRoot = cycleThreadIds[0];
          if (selectedRoot !== undefined) {
            for (const candidate of cycleThreadIds.slice(1)) {
              if (
                compareSidebarSectionThreadOrder({
                  left: candidate,
                  right: selectedRoot,
                  explicitOrder,
                  inputIndexByThreadId: input.inputIndexByThreadId,
                }) < 0
              ) {
                selectedRoot = candidate;
              }
            }
            cycleRoots.add(selectedRoot);
          }
          break;
        }
        if (visitedThreadIds.has(currentThreadId)) break;

        visitedThreadIds.add(currentThreadId);
        pathIndexByThreadId.set(currentThreadId, path.length);
        path.push(currentThreadId);
        currentThreadId = input.parentByThreadId.get(currentThreadId);
      }
    }
  }

  return cycleRoots;
}

/**
 * Build each custom section's visible tree. Section item order controls
 * independent roots; descendants retain the caller's existing sidebar sort.
 */
export function buildSidebarSectionThreadTrees<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
>(input: {
  sections: ReadonlyArray<OrchestrationSidebarSectionShell>;
  threads: readonly T[];
  forceVisibleThreadId?: T["id"] | undefined;
  expandedParentThreadIds?: ReadonlySet<T["id"]> | undefined;
  collapsedParentThreadIds?: ReadonlySet<T["id"]> | undefined;
  pinnedThreadIds?: ReadonlySet<T["id"]> | readonly T["id"][];
}): ReadonlyMap<OrchestrationSidebarSectionShell["id"], SidebarSectionThreadTreeRow<T>[]> {
  const owners = resolveSidebarSectionThreadOwners(input);
  const threadById = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  const inputIndexByThreadId = new Map(
    input.threads.map((thread, index) => [thread.id, index] as const),
  );
  const rootsBySectionId = new Map<OrchestrationSidebarSectionShell["id"], T[]>();
  const childrenByParentId = new Map<T["id"], T[]>();
  const explicitOrderBySectionId = new Map<
    OrchestrationSidebarSectionShell["id"],
    Map<T["id"], number>
  >();
  for (const section of input.sections) {
    rootsBySectionId.set(section.id, []);
    const order = new Map<T["id"], number>();
    for (const [index, item] of section.items.entries()) {
      if (item.itemType !== "thread" || !item.key.startsWith("thread:")) continue;
      const threadId = item.key.slice("thread:".length) as T["id"];
      if (!order.has(threadId)) order.set(threadId, index);
    }
    explicitOrderBySectionId.set(section.id, order);
  }

  const parentByThreadId = new Map<T["id"], T["id"]>();
  for (const thread of input.threads) {
    const owner = owners.get(thread.id);
    if (owner === undefined) continue;
    const parentThreadId = thread.parentThreadId ?? null;
    if (
      parentThreadId !== null &&
      threadById.has(parentThreadId) &&
      owners.get(parentThreadId as T["id"]) === owner
    ) {
      parentByThreadId.set(thread.id, parentThreadId as T["id"]);
    }
  }

  const cycleRoots = collectOwnerLocalCycleRoots({
    sections: input.sections,
    threads: input.threads,
    owners,
    parentByThreadId,
    explicitOrderBySectionId,
    inputIndexByThreadId,
  });

  for (const thread of input.threads) {
    const parentThreadId = parentByThreadId.get(thread.id);
    if (parentThreadId !== undefined && !cycleRoots.has(thread.id)) {
      const children = childrenByParentId.get(parentThreadId as T["id"]) ?? [];
      children.push(thread);
      childrenByParentId.set(parentThreadId as T["id"], children);
      continue;
    }
    const owner = owners.get(thread.id);
    if (owner !== undefined) {
      rootsBySectionId.get(owner)?.push(thread);
    }
  }

  const orderedRowsBySectionId = new Map<
    OrchestrationSidebarSectionShell["id"],
    SidebarSectionThreadTreeRow<T>[]
  >();
  const activeThreadAncestorIds = collectActiveThreadAncestorIds(
    threadById,
    input.forceVisibleThreadId,
  );

  for (const section of input.sections) {
    const roots = rootsBySectionId.get(section.id) ?? [];
    const explicitOrder = explicitOrderBySectionId.get(section.id) ?? new Map();
    roots.sort((left, right) =>
      compareSidebarSectionThreadOrder({
        left: left.id,
        right: right.id,
        explicitOrder,
        inputIndexByThreadId,
      }),
    );

    const rows: SidebarSectionThreadTreeRow<T>[] = [];
    const visitedThreadIds = new Set<T["id"]>();
    const visit = (thread: T, depth: number, rootThreadId: T["id"], path: ReadonlySet<T["id"]>) => {
      if (visitedThreadIds.has(thread.id) || path.has(thread.id)) return;
      visitedThreadIds.add(thread.id);
      const nextPath = new Set(path);
      nextPath.add(thread.id);
      const childThreads = (childrenByParentId.get(thread.id) ?? []).filter(
        (child) => !visitedThreadIds.has(child.id) && !nextPath.has(child.id),
      );
      const childCount = childThreads.length;
      const hasChildren = childCount > 0;
      const isExpanded = resolveParentRowExpanded({
        threadId: thread.id,
        childCount,
        opensSubtree: false,
        revealsActiveDescendant: hasChildren && activeThreadAncestorIds.has(thread.id),
        expandedParentThreadIds: input.expandedParentThreadIds,
        collapsedParentThreadIds: input.collapsedParentThreadIds,
      });
      rows.push({
        thread,
        depth,
        rootThreadId,
        childCount,
        hasChildren,
        isExpanded,
        isParentCollapsed: hasChildren && !isExpanded,
      });
      if (!isExpanded) return;
      for (const child of childThreads) {
        visit(child, depth + 1, rootThreadId, nextPath);
      }
    };

    for (const root of roots) visit(root, 0, root.id, new Set());
    orderedRowsBySectionId.set(section.id, rows);
  }
  return orderedRowsBySectionId;
}

export function getVisibleSidebarEntriesForPreview<
  T extends {
    rowId: Thread["id"];
    rootRowId: Thread["id"];
  },
>(input: {
  entries: readonly T[];
  activeEntryId: Thread["id"] | undefined;
  previewLimit: number;
}): {
  hasHiddenEntries: boolean;
  visibleEntries: T[];
} {
  const { activeEntryId, entries, previewLimit } = input;
  const hasHiddenEntries = entries.length > previewLimit;

  if (!hasHiddenEntries) {
    return {
      hasHiddenEntries,
      visibleEntries: [...entries],
    };
  }

  const previewEntries = entries.slice(0, previewLimit);
  const visibleEntryIds = new Set(previewEntries.map((entry) => entry.rowId));

  if (!activeEntryId || visibleEntryIds.has(activeEntryId)) {
    return {
      hasHiddenEntries: true,
      visibleEntries: previewEntries,
    };
  }

  const activeEntryIndex = entries.findIndex((entry) => entry.rowId === activeEntryId);
  if (activeEntryIndex === -1) {
    return {
      hasHiddenEntries: true,
      visibleEntries: previewEntries,
    };
  }

  const activeEntry = entries[activeEntryIndex];
  if (!activeEntry) {
    return {
      hasHiddenEntries: true,
      visibleEntries: previewEntries,
    };
  }

  const rootEntryIndex = entries.findIndex((entry) => entry.rowId === activeEntry.rootRowId);
  const forcedVisibleEntries =
    rootEntryIndex === -1 ? [activeEntry] : entries.slice(rootEntryIndex, activeEntryIndex + 1);

  for (const entry of forcedVisibleEntries) {
    visibleEntryIds.add(entry.rowId);
  }

  return {
    hasHiddenEntries: true,
    visibleEntries: entries.filter((entry) => visibleEntryIds.has(entry.rowId)),
  };
}

export function getPinnedThreadsForSidebar<T extends Pick<Thread, "id">>(
  threads: readonly T[],
  pinnedThreadIds: readonly T["id"][],
): T[] {
  return getPinnedItems(threads, pinnedThreadIds);
}

// Resolve the visible pinned ids from server state, local legacy pins, and pending user clicks.
export function derivePinnedThreadIdsForSidebar<T extends Pick<Thread, "id" | "isPinned">>(input: {
  readonly threads: readonly T[];
  readonly persistedPinnedThreadIds: readonly T["id"][];
  readonly optimisticPinnedStateByThreadId: ReadonlyMap<T["id"], boolean>;
  readonly excludedThreadIds?: ReadonlySet<T["id"]>;
  readonly authoritativePinnedThreadIds?: readonly T["id"][];
}): T["id"][] {
  const threads = input.excludedThreadIds
    ? input.threads.filter((thread) => !input.excludedThreadIds?.has(thread.id))
    : input.threads;
  if (input.authoritativePinnedThreadIds !== undefined) {
    const visible = new Set(threads.map((thread) => thread.id));
    return input.authoritativePinnedThreadIds.filter((threadId) => visible.has(threadId));
  }
  return derivePinnedIds({
    items: threads,
    persistedPinnedIds: input.persistedPinnedThreadIds,
    optimisticPinnedStateById: input.optimisticPinnedStateByThreadId,
  });
}

// Only the newest pin mutation may roll back optimistic state after rapid clicks.
export function isLatestPinnedThreadMutation<T>(input: {
  readonly threadId: T;
  readonly requestVersion: number;
  readonly latestMutationVersionByThreadId: ReadonlyMap<T, number>;
}): boolean {
  return isLatestPinMutation({
    id: input.threadId,
    requestVersion: input.requestVersion,
    latestMutationVersionById: input.latestMutationVersionByThreadId,
  });
}

export function isLatestPinnedProjectMutation<T>(input: {
  readonly projectId: T;
  readonly requestVersion: number;
  readonly latestMutationVersionByProjectId: ReadonlyMap<T, number>;
}): boolean {
  return isLatestPinMutation({
    id: input.projectId,
    requestVersion: input.requestVersion,
    latestMutationVersionById: input.latestMutationVersionByProjectId,
  });
}

export function derivePinnedProjectIdsForSidebar<
  T extends Pick<Project, "id" | "isPinned">,
>(input: {
  readonly projects: readonly T[];
  readonly persistedPinnedProjectIds: readonly T["id"][];
  readonly optimisticPinnedStateByProjectId: ReadonlyMap<T["id"], boolean>;
}): T["id"][] {
  return derivePinnedIds({
    items: input.projects,
    persistedPinnedIds: input.persistedPinnedProjectIds,
    optimisticPinnedStateById: input.optimisticPinnedStateByProjectId,
    maxCount: MAX_PINNED_PROJECTS,
  });
}

export function orderPinnedProjectsForSidebar<T extends Pick<Project, "id">>(
  projects: readonly T[],
  pinnedProjectIds: readonly T["id"][],
): T[] {
  return orderPinnedItemsFirst(projects, pinnedProjectIds);
}

// Hide globally pinned rows from the per-project lists so the sidebar doesn't duplicate chats.
// Exception: a pinned parent whose children are in the list stays in the tree.
// The pinned section renders flat rows only, and buildProjectThreadTree hides
// children with a missing parent — hiding such a parent would make its
// descendants unreachable anywhere in the sidebar.
export function getUnpinnedThreadsForSidebar<
  T extends Pick<Thread, "id"> & Partial<Pick<SidebarThreadSummary, "parentThreadId">>,
>(threads: readonly T[], pinnedThreadIds: readonly T["id"][]): T[] {
  if (pinnedThreadIds.length === 0) {
    return [...threads];
  }

  const parentThreadIds = new Set<T["id"]>();
  for (const thread of threads) {
    const parentThreadId = thread.parentThreadId ?? null;
    if (parentThreadId !== null) {
      parentThreadIds.add(parentThreadId as T["id"]);
    }
  }

  const hiddenThreadIds = new Set(
    pinnedThreadIds.filter((threadId) => !parentThreadIds.has(threadId)),
  );
  return threads.filter((thread) => !hiddenThreadIds.has(thread.id));
}

// Only prune persisted pins after the thread snapshot has hydrated.
export function shouldPrunePinnedThreads(input: { threadsHydrated: boolean }): boolean {
  return input.threadsHydrated;
}

export type ProjectEmptyState = "loading" | "empty" | null;

// Keep the initial shell bootstrap visually distinct from a genuinely empty project list.
export function resolveProjectEmptyState(input: {
  readonly projectCount: number;
  readonly shouldShowProjectPathEntry: boolean;
  readonly threadsHydrated: boolean;
}): ProjectEmptyState {
  if (input.projectCount > 0 || input.shouldShowProjectPathEntry) {
    return null;
  }

  return input.threadsHydrated ? "empty" : "loading";
}

// Resolve the next sidebar-visible thread for keyboard cycling with wraparound.
export function getNextVisibleSidebarThreadId(input: {
  visibleThreadIds: readonly Thread["id"][];
  activeThreadId: Thread["id"] | undefined;
  direction: "forward" | "backward";
}): Thread["id"] | null {
  const { activeThreadId, direction, visibleThreadIds } = input;
  if (visibleThreadIds.length === 0) {
    return null;
  }

  if (!activeThreadId) {
    return direction === "forward"
      ? (visibleThreadIds[0] ?? null)
      : (visibleThreadIds.at(-1) ?? null);
  }

  const activeIndex = visibleThreadIds.findIndex((threadId) => threadId === activeThreadId);
  if (activeIndex === -1) {
    return direction === "forward"
      ? (visibleThreadIds[0] ?? null)
      : (visibleThreadIds.at(-1) ?? null);
  }

  const nextIndex =
    direction === "forward"
      ? (activeIndex + 1) % visibleThreadIds.length
      : (activeIndex - 1 + visibleThreadIds.length) % visibleThreadIds.length;

  return visibleThreadIds[nextIndex] ?? null;
}

export function getSidebarThreadIdsToPrewarm(input: {
  visibleThreadIds: readonly Thread["id"][];
  activeThreadId?: Thread["id"] | null;
  limit?: number;
  neighborRadius?: number;
}): Thread["id"][] {
  const limit = Math.max(0, input.limit ?? SIDEBAR_THREAD_PREWARM_LIMIT);
  if (limit === 0) {
    return [];
  }
  const prewarmedThreadIds = new Set<Thread["id"]>();
  const neighborRadius = Math.max(0, input.neighborRadius ?? 2);
  const activeIndex =
    input.activeThreadId === undefined || input.activeThreadId === null
      ? -1
      : input.visibleThreadIds.indexOf(input.activeThreadId);

  if (activeIndex >= 0) {
    const start = Math.max(0, activeIndex - neighborRadius);
    const end = Math.min(input.visibleThreadIds.length - 1, activeIndex + neighborRadius);
    for (let index = start; index <= end; index += 1) {
      if (prewarmedThreadIds.size >= limit) {
        break;
      }
      const threadId = input.visibleThreadIds[index];
      if (threadId) {
        prewarmedThreadIds.add(threadId);
      }
    }
  }

  for (const threadId of input.visibleThreadIds) {
    if (prewarmedThreadIds.size >= limit) {
      break;
    }
    prewarmedThreadIds.add(threadId);
  }

  return [...prewarmedThreadIds];
}

function toSortableTimestamp(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function getLatestUserMessageTimestamp(thread: SidebarThreadSortInput): number {
  const latestUserMessageAt = toSortableTimestamp(thread.latestUserMessageAt ?? undefined);
  if (latestUserMessageAt !== null) {
    return latestUserMessageAt;
  }

  let latestUserMessageTimestamp: number | null = null;

  for (const message of thread.messages ?? []) {
    if (message.role !== "user") continue;
    const messageTimestamp = toSortableTimestamp(message.createdAt);
    if (messageTimestamp === null) continue;
    latestUserMessageTimestamp =
      latestUserMessageTimestamp === null
        ? messageTimestamp
        : Math.max(latestUserMessageTimestamp, messageTimestamp);
  }

  if (latestUserMessageTimestamp !== null) {
    return latestUserMessageTimestamp;
  }

  return toSortableTimestamp(thread.updatedAt ?? thread.createdAt) ?? Number.NEGATIVE_INFINITY;
}

function getThreadSortTimestamp(
  thread: SidebarThreadSortInput,
  sortOrder: SidebarThreadSortOrder | Exclude<SidebarProjectSortOrder, "manual">,
): number {
  const reminderAt =
    toSortableTimestamp(thread.snoozeReminderAt ?? undefined) ?? Number.NEGATIVE_INFINITY;
  if (sortOrder === "created_at") {
    return Math.max(reminderAt, toSortableTimestamp(thread.createdAt) ?? Number.NEGATIVE_INFINITY);
  }
  return Math.max(reminderAt, getLatestUserMessageTimestamp(thread));
}

// A finished chat the user hasn't opened yet floats above the plain timestamp
// order so it gets seen. Opening it (or dismissing its Completed pill, which
// marks it visited) updates lastVisitedAt and the thread falls back into place.
// A thread with live tail work isn't finished, so it stays in plain order.
function isUnseenFinishedThread(thread: SidebarThreadSortInput): boolean {
  if (thread.hasLiveTailWork === true) {
    return false;
  }
  return (
    hasUnseenSnoozeReturn(thread) ||
    hasUnseenCompletion({
      latestTurn: thread.latestTurn ?? null,
      lastVisitedAt: thread.lastVisitedAt,
    })
  );
}

// Attention groups for the sidebar order: threads doing live work first so you
// can watch what's going on, then finished-but-unseen ones so they get noticed,
// then everything else by timestamp. Mirrors THREAD_STATUS_PRIORITY, where
// Working/Connecting outrank Completed.
function threadSortAttentionRank(thread: SidebarThreadSortInput): number {
  if (isThreadActivelyWorking(thread) || thread.session?.status === "connecting") {
    return 2;
  }
  if (isUnseenFinishedThread(thread)) {
    return 1;
  }
  return 0;
}

// Everything that decides a thread's sidebar position, captured as plain
// numbers so the order can be held while the pointer is over the sidebar.
export type SidebarThreadSortKey = {
  readonly attentionRank: number;
  readonly timestamp: number;
};

export type SidebarThreadSortOptions = {
  // Float working and unread chats above the timestamp order. Defaults to on;
  // "created_at" ignores it and stays a plain creation-time list.
  readonly attentionFirst?: boolean | undefined;
  // Keys captured earlier (see useHeldSidebarThreadSortKeys). A thread listed
  // here keeps its captured position; others sort by their live key.
  readonly heldKeys?: ReadonlyMap<string, SidebarThreadSortKey> | undefined;
};

export function getSidebarThreadSortKey(
  thread: SidebarThreadSortInput,
  sortOrder: SidebarThreadSortOrder,
  attentionFirst: boolean,
): SidebarThreadSortKey {
  return {
    attentionRank:
      attentionFirst && sortOrder !== "created_at" ? threadSortAttentionRank(thread) : 0,
    timestamp: getThreadSortTimestamp(thread, sortOrder),
  };
}

export function sortThreadsForSidebar<T extends { id: Thread["id"] } & SidebarThreadSortInput>(
  threads: readonly T[],
  sortOrder: SidebarThreadSortOrder,
  options?: SidebarThreadSortOptions,
): T[] {
  const attentionFirst = options?.attentionFirst ?? true;
  const heldKeys = options?.heldKeys;
  return threads
    .map((thread) => ({
      thread,
      key: heldKeys?.get(thread.id) ?? getSidebarThreadSortKey(thread, sortOrder, attentionFirst),
    }))
    .toSorted((left, right) => {
      const byAttentionRank = right.key.attentionRank - left.key.attentionRank;
      if (byAttentionRank !== 0) return byAttentionRank;
      const rightTimestamp = right.key.timestamp;
      const leftTimestamp = left.key.timestamp;
      const byTimestamp =
        rightTimestamp === leftTimestamp ? 0 : rightTimestamp > leftTimestamp ? 1 : -1;
      if (byTimestamp !== 0) return byTimestamp;
      return right.thread.id.localeCompare(left.thread.id);
    })
    .map((entry) => entry.thread);
}

export function getFallbackThreadIdAfterDelete<
  T extends { id: Thread["id"]; projectId: Thread["projectId"] } & SidebarThreadSortInput,
>(input: {
  threads: readonly T[];
  deletedThreadId: T["id"];
  sortOrder: SidebarThreadSortOrder;
  attentionFirst?: boolean;
  deletedThreadIds?: ReadonlySet<T["id"]>;
}): T["id"] | null {
  const { attentionFirst, deletedThreadId, deletedThreadIds, sortOrder, threads } = input;
  const deletedThread = threads.find((thread) => thread.id === deletedThreadId);
  if (!deletedThread) {
    return null;
  }

  return (
    sortThreadsForSidebar(
      threads.filter(
        (thread) =>
          thread.projectId === deletedThread.projectId &&
          thread.id !== deletedThreadId &&
          !deletedThreadIds?.has(thread.id),
      ),
      sortOrder,
      { attentionFirst },
    )[0]?.id ?? null
  );
}

/**
 * Where focus goes after snoozing the open chat: the most recently visited
 * eligible chat, then the most recent human activity. Snoozed and archived
 * chats are skipped; null means the caller should open a new chat.
 */
export function getFallbackThreadIdAfterSnooze<
  T extends {
    id: ThreadId;
    createdAt: string;
    archivedAt?: string | null | undefined;
    snoozedUntil?: string | null | undefined;
    lastVisitedAt?: string | undefined;
    latestHumanMessageAt?: string | null | undefined;
  },
>(input: { threads: readonly T[]; snoozedThreadId: ThreadId }): ThreadId | null {
  let best: { id: ThreadId; visitedAt: number; activityAt: number } | null = null;
  for (const thread of input.threads) {
    if (thread.id === input.snoozedThreadId) continue;
    if (thread.archivedAt != null || thread.snoozedUntil != null) continue;
    const visitedAt = toSortableTimestamp(thread.lastVisitedAt) ?? Number.NEGATIVE_INFINITY;
    const activityAt =
      toSortableTimestamp(thread.latestHumanMessageAt ?? undefined) ??
      toSortableTimestamp(thread.createdAt) ??
      Number.NEGATIVE_INFINITY;
    if (
      best === null ||
      visitedAt > best.visitedAt ||
      (visitedAt === best.visitedAt && activityAt > best.activityAt)
    ) {
      best = { id: thread.id, visitedAt, activityAt };
    }
  }
  return best?.id ?? null;
}

export function getProjectSortTimestamp(
  project: SidebarProject,
  projectThreads: readonly SidebarThreadSortInput[],
  sortOrder: Exclude<SidebarProjectSortOrder, "manual">,
): number {
  if (projectThreads.length > 0) {
    return projectThreads.reduce(
      (latest, thread) => Math.max(latest, getThreadSortTimestamp(thread, sortOrder)),
      Number.NEGATIVE_INFINITY,
    );
  }

  if (sortOrder === "created_at") {
    return toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY;
  }
  return toSortableTimestamp(project.updatedAt ?? project.createdAt) ?? Number.NEGATIVE_INFINITY;
}

export function sortProjectsForSidebar<
  TProject extends SidebarProject,
  TThread extends { projectId: Thread["projectId"] } & SidebarThreadSortInput,
>(
  projects: readonly TProject[],
  threads: readonly TThread[],
  sortOrder: SidebarProjectSortOrder,
): TProject[] {
  if (sortOrder === "manual") {
    return [...projects];
  }

  const threadsByProjectId = new Map<string, TThread[]>();
  for (const thread of threads) {
    const existing = threadsByProjectId.get(thread.projectId) ?? [];
    existing.push(thread);
    threadsByProjectId.set(thread.projectId, existing);
  }

  // Resolve each project's recency once; the comparator otherwise rescanned
  // that project's threads on every comparison (O(P log P × threads)).
  const timestampByProjectId = new Map(
    projects.map(
      (project) =>
        [
          project.id,
          getProjectSortTimestamp(project, threadsByProjectId.get(project.id) ?? [], sortOrder),
        ] as const,
    ),
  );
  return [...projects].toSorted((left, right) => {
    const rightTimestamp = timestampByProjectId.get(right.id) ?? Number.NEGATIVE_INFINITY;
    const leftTimestamp = timestampByProjectId.get(left.id) ?? Number.NEGATIVE_INFINITY;
    const byTimestamp =
      rightTimestamp === leftTimestamp ? 0 : rightTimestamp > leftTimestamp ? 1 : -1;
    if (byTimestamp !== 0) return byTimestamp;
    return left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
  });
}

export function isHiddenProjectAgentCoordinatorThread(
  threadId: string,
  coordinatorThreadIds: ReadonlySet<string>,
): boolean {
  return coordinatorThreadIds.has(threadId);
}

export function excludeHiddenProjectAgentCoordinatorThreads<T extends { readonly id: string }>(
  threads: readonly T[],
  coordinatorThreadIds: ReadonlySet<string>,
): readonly T[] {
  if (coordinatorThreadIds.size === 0) {
    // The input array is already the answer — copying it gave every caller a new
    // reference each render, churning downstream memo deps in dev.
    return threads;
  }
  return threads.filter(
    (thread) => !isHiddenProjectAgentCoordinatorThread(thread.id, coordinatorThreadIds),
  );
}

/**
 * Drops the chats that belong to a 资料空间 item (its 问 Moss panel's thread). They live
 * inside the item, not in the main sidebar's lists (walk 2026-11-24, S-6).
 */
export function excludeItemChatThreads<T extends { readonly id: string }>(
  threads: readonly T[],
  itemChatThreadIds: ReadonlySet<string>,
): readonly T[] {
  if (itemChatThreadIds.size === 0) return threads;
  return threads.filter((thread) => !itemChatThreadIds.has(thread.id));
}

// Groups thread summaries once so project-specific sidebar derivations can reuse the same slices.
export function groupSidebarThreadsByProjectId(
  threads: readonly SidebarThreadSummary[],
): ReadonlyMap<ProjectId, SidebarThreadSummary[]> {
  const byProjectId = new Map<ProjectId, SidebarThreadSummary[]>();
  for (const thread of threads) {
    const existing = byProjectId.get(thread.projectId);
    if (existing) {
      existing.push(thread);
    } else {
      byProjectId.set(thread.projectId, [thread]);
    }
  }
  return byProjectId;
}

export function partitionSidebarThreadsByProjectIds<
  T extends Pick<SidebarThreadSummary, "id" | "projectId">,
>(
  threads: readonly T[],
  groupProjectIds: ReadonlySet<ProjectId>,
  summariesByProjectId: ReadonlyMap<
    ProjectId,
    Pick<ProjectAgentSummary, "memberThreadIds">
  > = new Map(),
): {
  readonly groupThreads: T[];
  readonly nonGroupThreads: T[];
} {
  const groupThreads: T[] = [];
  const nonGroupThreads: T[] = [];
  for (const thread of threads) {
    if (
      isGroupThreadRoute({
        threadId: thread.id,
        projectId: thread.projectId,
        groupProjectIds,
        summariesByProjectId,
      })
    ) {
      groupThreads.push(thread);
    } else {
      nonGroupThreads.push(thread);
    }
  }
  return { groupThreads, nonGroupThreads };
}

/**
 * Whether a thread is, or may still turn out to be, a Hub member. Workers carry their
 * linked repo's projectId, so only a hub's member list or a coordinator's provenance tells
 * them from ordinary chats, and those lists arrive with the summaries list, not with the
 * stream rows that precede it. Until then every chat in a workspace with Hubs is a candidate.
 */
export function mayBelongToGroup(input: {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly creationSource: SidebarThreadSummary["creationSource"];
  readonly sourceThreadId: SidebarThreadSummary["sourceThreadId"];
  readonly groupProjectIds: ReadonlySet<ProjectId>;
  readonly summariesByProjectId: ReadonlyMap<
    ProjectId,
    Pick<ProjectAgentSummary, "memberThreadIds">
  >;
  readonly coordinatorThreadIds: ReadonlySet<string>;
  readonly membersLoaded: boolean;
}): boolean {
  return (
    (input.groupProjectIds.size > 0 && !input.membersLoaded) ||
    // A coordinator's worker shows up before its index row, and a closed Hub never sends
    // that row here. Its provenance already names the Hub, the rule the server uses too.
    (input.creationSource === "moss_mcp" &&
      !!input.sourceThreadId &&
      input.coordinatorThreadIds.has(input.sourceThreadId)) ||
    isGroupThreadRoute({
      threadId: input.threadId,
      projectId: input.projectId,
      groupProjectIds: input.groupProjectIds,
      summariesByProjectId: input.summariesByProjectId,
    })
  );
}

/**
 * Snoozed chats are listed in the Chats surface's Snoozed section, and Hubs has none, so a
 * Hub thread cannot be snoozed. That includes its workers, and any chat that may still be
 * one: a snoozed worker would leave every list.
 */
export function canSnoozeSidebarThread(input: {
  readonly thread: Pick<
    SidebarThreadSummary,
    | "id"
    | "projectId"
    | "creationSource"
    | "sourceThreadId"
    | "parentThreadId"
    | "sidechatSourceThreadId"
    | "sidechatContext"
  >;
  readonly groupProjectIds: ReadonlySet<ProjectId>;
  readonly summariesByProjectId: ReadonlyMap<
    ProjectId,
    Pick<ProjectAgentSummary, "memberThreadIds">
  >;
  readonly coordinatorThreadIds: ReadonlySet<string>;
  readonly membersLoaded: boolean;
}): boolean {
  const { thread } = input;
  return (
    !thread.parentThreadId &&
    !mayBelongToGroup({
      threadId: thread.id,
      projectId: thread.projectId,
      creationSource: thread.creationSource,
      sourceThreadId: thread.sourceThreadId,
      groupProjectIds: input.groupProjectIds,
      summariesByProjectId: input.summariesByProjectId,
      coordinatorThreadIds: input.coordinatorThreadIds,
      membersLoaded: input.membersLoaded,
    }) &&
    !input.coordinatorThreadIds.has(thread.id) &&
    !isSidechatThread(thread)
  );
}

// Centralizes the expensive per-project row derivation so Sidebar.tsx can mostly orchestrate UI state.
export function deriveSidebarProjectData(input: {
  projects: readonly Pick<Project, "id" | "cwd" | "expanded">[];
  sortedSidebarThreadsByProjectId: ReadonlyMap<ProjectId, SidebarThreadSummary[]>;
  pinnedThreadIds: readonly ThreadId[];
  threadListExtraPagesByProjectCwd: ReadonlyMap<string, number>;
  normalizeProjectCwd: (cwd: string) => string;
  activeSidebarThreadId: ThreadId | undefined;
  expandedParentThreadIds?: ReadonlySet<ThreadId> | undefined;
  collapsedParentThreadIds?: ReadonlySet<ThreadId> | undefined;
  previewLimit: number;
  previewPageSize: number;
  resolveThreadStatus?: (
    thread: SidebarThreadSummary,
  ) => ReturnType<typeof resolveThreadStatusPill>;
}): ReadonlyMap<ProjectId, SidebarDerivedProjectData> {
  const byProjectId = new Map<ProjectId, SidebarDerivedProjectData>();

  for (const project of input.projects) {
    const allProjectThreads = input.sortedSidebarThreadsByProjectId.get(project.id) ?? [];
    const projectThreads = getUnpinnedThreadsForSidebar(allProjectThreads, input.pinnedThreadIds);
    const projectStatus = resolveProjectStatusIndicator(
      allProjectThreads.map((thread) =>
        input.resolveThreadStatus
          ? input.resolveThreadStatus(thread)
          : resolveThreadStatusPill({
              thread,
              hasPendingApprovals: thread.hasPendingApprovals,
              hasPendingUserInput: thread.hasPendingUserInput,
            }),
      ),
    );
    const requestedExtraPages =
      input.threadListExtraPagesByProjectCwd.get(input.normalizeProjectCwd(project.cwd)) ?? 0;
    const orderedProjectThreadIds = projectThreads.map((thread) => thread.id);

    // Collapsed folders should not build or render their full tree; large projects can
    // contain hundreds of rows and folder toggles are on the sidebar hot path.
    if (!project.expanded) {
      const activeThread =
        input.activeSidebarThreadId === undefined
          ? null
          : (projectThreads.find((thread) => thread.id === input.activeSidebarThreadId) ?? null);
      const visibleEntries =
        activeThread === null
          ? []
          : [
              {
                kind: "thread" as const,
                rowId: activeThread.id,
                rootRowId: activeThread.id,
                thread: activeThread,
                depth: 0,
                childCount: 0,
                hasChildren: false,
                isParentCollapsed: false,
              },
            ];

      byProjectId.set(project.id, {
        allProjectThreadCount: allProjectThreads.length,
        projectThreads,
        orderedProjectThreadIds,
        visibleEntries,
        // The thread list is hidden while the folder is closed, so paging affordances are moot.
        threadListExtraPages: 0,
        canShowMoreThreads: false,
        canShowLessThreads: false,
        activeEntryId: activeThread?.id ?? null,
        projectStatus,
      });
      continue;
    }

    const projectThreadTree = buildProjectThreadTree({
      threads: projectThreads,
      forceVisibleThreadId: input.activeSidebarThreadId,
      expandedParentThreadIds: input.expandedParentThreadIds,
      collapsedParentThreadIds: input.collapsedParentThreadIds,
    });
    const orderedEntries: SidebarProjectEntry[] = projectThreadTree.map(
      ({ thread, depth, rootThreadId, childCount, hasChildren, isParentCollapsed }) => ({
        kind: "thread",
        rowId: thread.id,
        rootRowId: rootThreadId,
        thread,
        depth,
        childCount,
        hasChildren,
        isParentCollapsed,
      }),
    );

    const activeEntry =
      input.activeSidebarThreadId === undefined
        ? null
        : (orderedEntries.find((entry) => entry.rowId === input.activeSidebarThreadId) ?? null);
    const paging = resolveSidebarThreadListPaging({
      totalCount: orderedEntries.length,
      baseLimit: input.previewLimit,
      pageSize: input.previewPageSize,
      requestedExtraPages,
    });
    const { visibleEntries: renderedEntries } = getVisibleSidebarEntriesForPreview({
      entries: orderedEntries,
      activeEntryId: activeEntry?.rowId,
      previewLimit: paging.previewLimit,
    });

    byProjectId.set(project.id, {
      allProjectThreadCount: allProjectThreads.length,
      projectThreads,
      orderedProjectThreadIds,
      visibleEntries: renderedEntries,
      threadListExtraPages: paging.effectiveExtraPages,
      // The active-thread reveal can force rows beyond the page cap; only offer "Show more"
      // while rows are genuinely hidden.
      canShowMoreThreads: paging.canShowMore && renderedEntries.length < orderedEntries.length,
      canShowLessThreads: paging.canShowLess,
      activeEntryId: activeEntry?.rowId ?? null,
      projectStatus,
    });
  }

  return byProjectId;
}

// PR-state presentation (label/color/glyph) moved to
// ~/components/pullRequest/pullRequestStatePresentation so the sidebar badge, kanban chip,
// and the pull request feature surfaces all share one mapping.

export function getEffectiveCustomSidebarThreadIds<
  T extends Pick<SidebarThreadSummary, "id" | "parentThreadId">,
>(input: {
  sections: ReadonlyArray<OrchestrationSidebarSectionShell>;
  threads: readonly T[];
  pinnedThreadIds?: ReadonlySet<T["id"]> | readonly T["id"][];
}): Set<T["id"]> {
  return new Set(resolveSidebarSectionThreadOwners(input).keys());
}

export function getThreadsForSidebarSection<T extends Pick<Thread, "id">>(
  section: OrchestrationSidebarSectionShell,
  threadsById: ReadonlyMap<T["id"], T>,
): T[] {
  return section.items.flatMap((item) => {
    const threadId = item.key.startsWith("thread:")
      ? (item.key.slice("thread:".length) as T["id"])
      : null;
    const thread = threadId === null ? undefined : threadsById.get(threadId);
    return thread === undefined ? [] : [thread];
  });
}

export function isNeutralInitialChatIndexLocation(input: {
  readonly pathname: string;
  readonly currentLocationKey: string | undefined;
  readonly initialLocationKey: string | undefined;
}): boolean {
  return (
    input.pathname === "/" &&
    input.currentLocationKey !== undefined &&
    input.currentLocationKey === input.initialLocationKey
  );
}

/**
 * Whether Home (or a pinned project) on the rail has to bring the thread view back. The section is read
 * from the route on screen, which trails a navigation still loading: after a click on Mossbot the old
 * thread is still shown until Mossbot's route commits. A click made meanwhile must win over that pending
 * navigation, so while the router is on its way somewhere else the thread view is always reopened.
 */
export function shouldReopenThreadsViewFromRail(input: {
  readonly onThreadsSection: boolean;
  readonly committedPathname: string;
  readonly latestPathname: string;
}): boolean {
  return !input.onThreadsSection || input.latestPathname !== input.committedPathname;
}

export function resolveSidebarRoutePersistence(input: {
  readonly currentLastThreadRoute: LastThreadRoute | null;
  readonly currentSafeMainNavigationTarget: SafeMainNavigationTarget | null;
  readonly isNeutralInitialChatIndexLocation: boolean;
  readonly isOnSettings: boolean;
  readonly isOnKanban: boolean;
  readonly routeProjectId: ProjectId | null;
  readonly routeThreadId: ThreadId | null;
  readonly routeSplitViewId: string | undefined;
}): {
  readonly lastThreadRoute: LastThreadRoute | null;
  readonly safeMainNavigationTarget: SafeMainNavigationTarget | null;
} | null {
  if (input.isOnSettings) {
    return null;
  }
  if (input.isOnKanban) {
    return {
      lastThreadRoute: input.currentLastThreadRoute,
      safeMainNavigationTarget: {
        kind: "kanban",
        ...(input.routeProjectId ? { projectId: input.routeProjectId } : {}),
      },
    };
  }
  if (input.routeThreadId === null) {
    if (input.isNeutralInitialChatIndexLocation) {
      // "/" is also the neutral route rendered while a cold-start restore is resolving.
      // It is not evidence that the user left Kanban, so it must not erase the durable target.
      return null;
    }
    return {
      lastThreadRoute: input.currentLastThreadRoute,
      safeMainNavigationTarget: null,
    };
  }
  return {
    lastThreadRoute: {
      threadId: input.routeThreadId,
      ...(input.routeSplitViewId ? { splitViewId: input.routeSplitViewId } : {}),
    },
    safeMainNavigationTarget: null,
  };
}

type SidebarTreeThread = Pick<SidebarThreadSummary, "id" | "parentThreadId"> &
  Partial<Pick<SidebarThreadSummary, "sourceThreadId">>;

// A nested subagent hangs off the main thread but was launched by another
// subagent (its sourceThreadId); the tree shows it under that subagent when
// the launcher is in the list.
function treeParentThreadId<T extends SidebarTreeThread>(
  thread: T,
  threadById: Map<T["id"], T>,
): T["id"] | null {
  const parentThreadId = thread.parentThreadId ?? null;
  const sourceThreadId = thread.sourceThreadId ?? null;
  if (
    parentThreadId &&
    sourceThreadId &&
    sourceThreadId !== parentThreadId &&
    sourceThreadId !== thread.id &&
    threadById.get(sourceThreadId)?.parentThreadId === parentThreadId
  ) {
    return sourceThreadId;
  }
  return parentThreadId;
}

/**
 * What the sidebar's primary "New chat" does: a new thread in the target project when
 * there is one; nothing while the first snapshot is still loading (an empty project list
 * then means "not loaded yet"); otherwise the global chat home, the same place the
 * "Open new chat home" button opens. It never opens "Create project" — someone with no
 * projects asked for a chat, not for a project (owner acceptance, 2026-11-11).
 */
export function resolvePrimaryNewChatAction(input: {
  readonly hasProjectTarget: boolean;
  readonly threadsHydrated: boolean;
}): "project-thread" | "wait" | "home-chat" {
  if (input.hasProjectTarget) return "project-thread";
  return input.threadsHydrated ? "home-chat" : "wait";
}
