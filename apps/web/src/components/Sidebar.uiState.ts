// FILE: Sidebar.uiState.ts
// Purpose: Persists sidebar-only UI preferences plus the last chat route for restore flows.
// Layer: Browser storage helper
// Exports: sidebar UI state read/write helpers.

import { normalizeWorkspaceRootForComparison } from "@moss/shared/threadWorkspace";
import type { LastThreadRoute, SafeMainNavigationTarget } from "../chatRouteRestore";
import type { ActivityScopeSelection } from "./SidebarActivityView.logic";

const SIDEBAR_UI_STATE_STORAGE_KEY = "moss:sidebar-ui:v1";

// Same-tab readers (the Inbox) hear the sidebar's own writes; "storage" events only
// reach other tabs.
const sameTabWriteListeners = new Set<() => void>();

export type SidebarUiState = {
  recentSectionExpanded: boolean;
  chatThreadListExtraPages: number;
  projectThreadListExtraPagesByCwd: Record<string, number>;
  dismissedThreadStatusKeyByThreadId: Record<string, string>;
  lastThreadRoute: LastThreadRoute | null;
  safeMainNavigationTarget: SafeMainNavigationTarget | null;
  /** Swaps the Projects surface for the flat task-feed Activity view. */
  activityViewEnabled: boolean;
  /** Project (or merged chats) the Activity feed is scoped to; null shows every project. */
  activityScope: ActivityScopeSelection;
  /** Parent thread IDs explicitly collapsed by the user so their children stay hidden. */
  collapsedParentThreadIds: string[];
};

const DEFAULT_SIDEBAR_UI_STATE: SidebarUiState = {
  recentSectionExpanded: true,
  chatThreadListExtraPages: 0,
  projectThreadListExtraPagesByCwd: {},
  dismissedThreadStatusKeyByThreadId: {},
  lastThreadRoute: null,
  safeMainNavigationTarget: null,
  activityViewEnabled: false,
  activityScope: null,
  collapsedParentThreadIds: [],
};

// Persisted paging is a request, not a promise: render-time clamping trims it to the real
// thread count, so the cap here only guards against absurd/corrupted stored values.
const MAX_PERSISTED_THREAD_LIST_EXTRA_PAGES = 1000;

export function normalizeSidebarProjectThreadListCwd(cwd: string): string {
  return normalizeWorkspaceRootForComparison(cwd);
}

function sanitizeThreadListExtraPages(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(0, Math.floor(value)), MAX_PERSISTED_THREAD_LIST_EXTRA_PAGES);
}

function sanitizeActivityScope(value: unknown): ActivityScopeSelection {
  return typeof value === "string" && value.length > 0 ? (value as ActivityScopeSelection) : null;
}

function sanitizeCollapsedParentThreadIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const seen = new Set<string>();
  const sanitized: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    sanitized.push(trimmed);
  }
  return sanitized;
}

function sanitizeProjectThreadListExtraPagesByCwd(
  value: Record<string, unknown> | undefined,
): Record<string, number> {
  const extraPagesByCwd: Record<string, number> = {};
  for (const [cwd, rawExtraPages] of Object.entries(value ?? {})) {
    if (typeof cwd !== "string") {
      continue;
    }
    const normalizedCwd = normalizeSidebarProjectThreadListCwd(cwd);
    const extraPages = sanitizeThreadListExtraPages(rawExtraPages);
    if (normalizedCwd.length === 0 || extraPages <= 0) {
      continue;
    }
    // Duplicate cwds that normalize to the same key keep the deepest paging.
    extraPagesByCwd[normalizedCwd] = Math.max(extraPagesByCwd[normalizedCwd] ?? 0, extraPages);
  }
  return extraPagesByCwd;
}

function sanitizeSafeMainNavigationTarget(value: unknown): SafeMainNavigationTarget | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const candidate = value as { kind?: unknown; projectId?: unknown };
  if (candidate.kind !== "kanban") {
    return null;
  }
  return {
    kind: "kanban",
    ...(typeof candidate.projectId === "string" && candidate.projectId.length > 0
      ? { projectId: candidate.projectId }
      : {}),
  } as SafeMainNavigationTarget;
}

export type SidebarUiPreferences = Omit<
  SidebarUiState,
  "lastThreadRoute" | "safeMainNavigationTarget"
>;

export type SidebarRouteState = Pick<
  SidebarUiState,
  "lastThreadRoute" | "safeMainNavigationTarget"
>;

export function readSidebarUiState(): SidebarUiState {
  if (typeof window === "undefined") {
    return DEFAULT_SIDEBAR_UI_STATE;
  }

  try {
    const raw = window.localStorage.getItem(SIDEBAR_UI_STATE_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SIDEBAR_UI_STATE;
    }

    const parsed = JSON.parse(raw) as {
      recentSectionExpanded?: boolean;
      chatThreadListExtraPages?: number;
      projectThreadListExtraPagesByCwd?: Record<string, unknown>;
      /** Legacy (pre-paging) all-or-nothing "Show more" flags, migrated to one extra page. */
      chatThreadListExpanded?: boolean;
      expandedProjectThreadListCwds?: string[];
      dismissedThreadStatusKeyByThreadId?: Record<string, string>;
      lastThreadRoute?: {
        threadId?: unknown;
        splitViewId?: unknown;
      } | null;
      safeMainNavigationTarget?: unknown;
      activityViewEnabled?: boolean;
      activityScope?: unknown;
      collapsedParentThreadIds?: unknown;
    };

    const lastThreadRoute =
      parsed.lastThreadRoute &&
      typeof parsed.lastThreadRoute.threadId === "string" &&
      parsed.lastThreadRoute.threadId.length > 0
        ? {
            threadId: parsed.lastThreadRoute.threadId,
            ...(typeof parsed.lastThreadRoute.splitViewId === "string" &&
            parsed.lastThreadRoute.splitViewId.length > 0
              ? { splitViewId: parsed.lastThreadRoute.splitViewId }
              : {}),
          }
        : null;

    const projectThreadListExtraPagesByCwd = sanitizeProjectThreadListExtraPagesByCwd(
      parsed.projectThreadListExtraPagesByCwd,
    );
    // Legacy state expanded whole lists at once; the closest paged equivalent is one extra page.
    for (const legacyCwd of parsed.expandedProjectThreadListCwds ?? []) {
      if (typeof legacyCwd !== "string") {
        continue;
      }
      const normalizedCwd = normalizeSidebarProjectThreadListCwd(legacyCwd);
      if (normalizedCwd.length === 0 || projectThreadListExtraPagesByCwd[normalizedCwd]) {
        continue;
      }
      projectThreadListExtraPagesByCwd[normalizedCwd] = 1;
    }

    return {
      recentSectionExpanded: parsed.recentSectionExpanded !== false,
      chatThreadListExtraPages:
        parsed.chatThreadListExtraPages === undefined && parsed.chatThreadListExpanded === true
          ? 1
          : sanitizeThreadListExtraPages(parsed.chatThreadListExtraPages),
      projectThreadListExtraPagesByCwd,
      dismissedThreadStatusKeyByThreadId: Object.fromEntries(
        Object.entries(parsed.dismissedThreadStatusKeyByThreadId ?? {}).filter(
          ([threadId, statusKey]) =>
            typeof threadId === "string" &&
            threadId.length > 0 &&
            typeof statusKey === "string" &&
            statusKey.length > 0,
        ),
      ),
      lastThreadRoute,
      safeMainNavigationTarget: sanitizeSafeMainNavigationTarget(parsed.safeMainNavigationTarget),
      activityViewEnabled: parsed.activityViewEnabled === true,
      activityScope: sanitizeActivityScope(parsed.activityScope),
      collapsedParentThreadIds: sanitizeCollapsedParentThreadIds(parsed.collapsedParentThreadIds),
    };
  } catch {
    return DEFAULT_SIDEBAR_UI_STATE;
  }
}

/**
 * Notifies when another tab rewrites the persisted sidebar UI state. Every tab
 * persists this key wholesale from its in-memory state, so without adopting
 * external writes a two-tab session silently fights over fields like the
 * Activity view toggle (last writer wins and the toggle feels "stuck").
 */
export function subscribeSidebarUiState(listener: (state: SidebarUiState) => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== SIDEBAR_UI_STATE_STORAGE_KEY) return;
    listener(readSidebarUiState());
  };
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}

let snapshotRaw: string | null | undefined;
let snapshot: SidebarUiState = DEFAULT_SIDEBAR_UI_STATE;

/**
 * The persisted state, parsed again only when the stored text changed, so it keeps one
 * reference between writes (as useSyncExternalStore requires).
 */
export function readSidebarUiStateSnapshot(): SidebarUiState {
  if (typeof window === "undefined") {
    return DEFAULT_SIDEBAR_UI_STATE;
  }
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SIDEBAR_UI_STATE_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== snapshotRaw) {
    snapshotRaw = raw;
    snapshot = readSidebarUiState();
  }
  return snapshot;
}

/** Notifies on every write of the sidebar UI state, from this tab or another. */
export function subscribeSidebarUiStateWrites(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === SIDEBAR_UI_STATE_STORAGE_KEY) listener();
  };
  sameTabWriteListeners.add(listener);
  window.addEventListener("storage", handleStorage);
  return () => {
    sameTabWriteListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function persistSidebarUiState(input: SidebarUiState): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(
      SIDEBAR_UI_STATE_STORAGE_KEY,
      JSON.stringify({
        recentSectionExpanded: input.recentSectionExpanded,
        chatThreadListExtraPages: sanitizeThreadListExtraPages(input.chatThreadListExtraPages),
        projectThreadListExtraPagesByCwd: sanitizeProjectThreadListExtraPagesByCwd(
          input.projectThreadListExtraPagesByCwd,
        ),
        dismissedThreadStatusKeyByThreadId: Object.fromEntries(
          Object.entries(input.dismissedThreadStatusKeyByThreadId).filter(
            ([threadId, statusKey]) => threadId.length > 0 && statusKey.length > 0,
          ),
        ),
        lastThreadRoute: input.lastThreadRoute
          ? {
              threadId: input.lastThreadRoute.threadId,
              ...(input.lastThreadRoute.splitViewId
                ? { splitViewId: input.lastThreadRoute.splitViewId }
                : {}),
            }
          : null,
        safeMainNavigationTarget: input.safeMainNavigationTarget
          ? {
              kind: "kanban",
              ...(input.safeMainNavigationTarget.projectId
                ? { projectId: input.safeMainNavigationTarget.projectId }
                : {}),
            }
          : null,
        activityViewEnabled: input.activityViewEnabled,
        activityScope: sanitizeActivityScope(input.activityScope),
        collapsedParentThreadIds: sanitizeCollapsedParentThreadIds(input.collapsedParentThreadIds),
      }),
    );
  } catch {
    // Ignore storage errors so sidebar rendering keeps working when persistence is unavailable.
    return;
  }
  for (const listener of sameTabWriteListeners) listener();
}

/** Preference writes preserve the durable route target captured by navigation. */
export function persistSidebarUiPreferences(input: SidebarUiPreferences): void {
  const current = readSidebarUiState();
  persistSidebarUiState({
    ...input,
    lastThreadRoute: current.lastThreadRoute,
    safeMainNavigationTarget: current.safeMainNavigationTarget,
  });
}

/** Persist a committed navigation target immediately, before deferred React state can settle. */
export function persistSidebarRouteState(input: SidebarRouteState): void {
  const current = readSidebarUiState();
  persistSidebarUiState({
    ...current,
    lastThreadRoute: input.lastThreadRoute,
    safeMainNavigationTarget: input.safeMainNavigationTarget,
  });
}
