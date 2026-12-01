// FILE: settingsSearchIndex.ts
// Purpose: Declarative, searchable index of settings rows/sections so the sidebar can
//          surface matches by title/description the same way the editor file search does.
// Layer: Route/UI support
// Exports: entry type, the index, section label lookup, and the ranking helper

import { SSH_SETTINGS_TARGET } from "./connectionSettingsNavigation";
import { rankProviderDiscoveryItems } from "~/lib/providerDiscovery";
import { getNavigatorPlatform, isMacPlatform } from "~/lib/utils";
import { isElectron } from "~/env";
import {
  isSettingsSectionAvailable,
  settingRowAnchorId,
  SETTINGS_NAV_ITEMS,
  type SettingsSectionId,
} from "./settingsNavigation";
import type { TranslationKey } from "./localization";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

/**
 * One searchable settings result. `title` usually matches a string SettingsRow heading so
 * the default anchor can be derived; `target: null` marks panel-only or conditional rows.
 */
export interface SettingsSearchEntry {
  id: string;
  section: SettingsSectionId;
  title: string;
  titleKey?: TranslationKey;
  keywords: string;
  keywordsKey?: TranslationKey;
  target?: string | null;
  /**
   * Whether this row exists on the machine the user is actually looking at.
   * Omitted means "always". A search result for a row the panel does not render
   * is a dead end: it scrolls to an anchor that is not there, and it tells the
   * user Moss has a setting it does not.
   */
  applies?: (context: SettingsSearchContext) => boolean;
}

/**
 * What the index needs to know about this server to decide which rows exist.
 * Deliberately a handful of booleans rather than the status objects themselves —
 * the index answers "does this row render", not "what does it say".
 */
export interface SettingsSearchContext {
  /**
   * The desktop backend drives the screen the user is already looking at, so
   * the preview describes the same visible desktop. True only once the status
   * is known.
   */
  readonly computerBackendIsVisibleDesktop: boolean;
}

const DEFAULT_SETTINGS_SEARCH_CONTEXT: SettingsSearchContext = {
  computerBackendIsVisibleDesktop: false,
};

/** DOM id a result deep-links to, or null for panel-level entries with no anchored row. */
export function settingsSearchEntryTarget(entry: SettingsSearchEntry): string | null {
  return entry.target === undefined ? settingRowAnchorId(entry.title) : entry.target;
}

export function settingsSearchEntryTitle(
  entry: SettingsSearchEntry,
  translate?: (key: TranslationKey) => string,
): string {
  return entry.titleKey && translate ? translate(entry.titleKey) : entry.title;
}

// Mirrors row titles/descriptions rendered in settings panels. Panels stay mounted but render
// null while inactive, so the sidebar cannot read every row at runtime; keep this list in sync
// when rows are added, renamed, hidden conditionally, or represented as panel-level results.
export const SETTINGS_SEARCH_ENTRIES: readonly SettingsSearchEntry[] = [
  // ── Account & Profile ──────────────────────────────────────────────────────
  {
    id: "profile:identity",
    section: "profile",
    title: m(msg("Profile avatar and handle")),
    keywords: "avatar preset upload photo display name handle id 个人资料 头像 昵称 预设",
    target: null,
  },
  {
    id: "account:moss-account",
    section: "account",
    title: m(msg("Moss account")),
    keywords:
      "sign in sign out login methods phone google enterprise api key credits plan 账号 登录方式 会员 积分 退出登录",
    target: null,
  },
  {
    id: "developer:api-keys",
    section: "developer",
    title: m(msg("Developer API")),
    keywords:
      "developer api key moss_dk curl llm image video voice quota 3.00 开发者 密钥 接口 额度 大模型 生图 视频 语音",
    target: null,
  },
  // ── General ────────────────────────────────────────────────────────────────
  {
    id: "general:default-provider",
    section: "general",
    title: m(msg("Default provider")),
    keywords: "Choose the provider used for new chats. agent codex claude",
  },
  {
    id: "general:new-threads",
    section: "general",
    title: m(msg("Where new chats work")),
    keywords:
      "New threads. Pick the default workspace mode for newly created draft threads. local worktree environment",
  },
  {
    id: "general:delete-worktree-on-archive",
    section: "general",
    title: m(msg("Delete worktree on archive")),
    keywords:
      "After Archive's Undo period, remove a clean worktree only when its task has stopped and no other task uses it. Keep its branch for recovery. worktree archive cleanup disk space remove delete",
  },
  {
    id: "general:move-sent-messages-to-top",
    section: "general",
    title: m(msg("Move sent messages to top")),
    keywords:
      "Move each sent message to the top of the conversation. Turn off to keep it at the bottom and follow replies as they stream. chat enter send scroll anchor",
  },
  {
    id: "general:error-reports",
    section: "general",
    title: m(msg("Send error reports")),
    keywords:
      "When Moss hits an error, it sends a report so the problem can be fixed. privacy sentry crash telemetry diagnostics",
  },
  {
    id: "general:welcome-tour",
    section: "general",
    title: m(msg("Welcome tour")),
    keywords:
      "Replay the first-run setup: feature tour, provider selection, appearance, and first project. onboarding welcome wizard getting started setup",
  },
  {
    id: "general:project-order",
    section: "general",
    title: m(msg("Project order")),
    keywords: "Controls how projects are arranged in the main sidebar. sort updated created manual",
  },
  {
    id: "general:thread-order",
    section: "general",
    title: m(msg("Thread order")),
    keywords:
      "Controls how threads are arranged inside each project in the main sidebar. sort updated created",
  },
  {
    id: "general:thread-attention-first",
    section: "general",
    title: m(msg("Working and unread on top")),
    keywords:
      "With Recently active order, move working and unread threads above the rest. sort unread jump reorder pin top hold",
  },
  {
    id: "general:chats-section",
    section: "general",
    title: m(msg("Chats")),
    keywords:
      "Show the standalone Chats list in the sidebar footer chats not tied to a project. sidebar section",
  },
  {
    id: "general:automation-run-threads",
    section: "general",
    title: m(msg("Automation runs")),
    keywords:
      "Show the thread each standalone automation run creates in the sidebar. hide automation run threads clutter scheduled",
  },
  {
    id: "general:environment-default-open",
    section: "general",
    title: m(msg("Open by default")),
    keywords:
      "Open the chat Environment panel automatically on normal threads. default closed open environment panel preference",
  },
  {
    id: "general:environment-subagents",
    section: "general",
    title: m(msg("Show subagents")),
    keywords:
      "Show a compact summary of the chat's subagents in the Environment panel and open the full list in the right dock. agents roster lineage running done stop background",
  },
  {
    id: "general:environment-usage",
    section: "general",
    title: m(msg("Show usage")),
    keywords: "Show the provider usage row in the chat Environment panel.",
  },
  {
    id: "general:environment-repository",
    section: "general",
    title: m(msg("Show GitHub link")),
    keywords: "Show the GitHub repository link in the chat Environment panel. git changes worktree",
  },
  {
    id: "general:environment-pull-request",
    section: "general",
    title: m(msg("Show code review")),
    keywords:
      "Show the open pull request CI checks and review comments in the chat Environment panel. pr fix github",
  },
  {
    id: "general:environment-editor",
    section: "general",
    title: m(msg("Show Open in editor")),
    keywords:
      "Show the Editor section in-app editor view and Open in editor picker in the chat Environment panel.",
  },
  {
    id: "general:environment-recap",
    section: "general",
    title: m(msg("Show chat summary")),
    keywords: "Show the auto-generated chat recap in the Environment panel.",
  },
  {
    id: "general:environment-pinned",
    section: "general",
    title: m(msg("Show pinned messages")),
    keywords: "Show the pinned-messages checklist in the Environment panel.",
  },
  {
    id: "general:environment-instructions",
    section: "general",
    title: m(msg("Show project instructions")),
    keywords: "Show project-level instructions in the Environment panel.",
  },
  {
    id: "general:environment-notepad",
    section: "general",
    title: m(msg("Show notepad")),
    keywords: "Show the per-thread notepad in the Environment panel.",
  },

  // ── Appearance ───────────────────────────────────────────────────────────────
  {
    id: "appearance:ascii-background",
    section: "appearance",
    title: m(msg("ASCII background")),
    keywords: "animated empty chat landing background field waves ripples reduced motion disable",
  },
  {
    id: "appearance:theme",
    section: "appearance",
    title: m(msg("Theme")),
    keywords: "Choose how Moss looks across the app. dark light system color",
  },
  {
    id: "appearance:app-icon",
    section: "appearance",
    title: m(msg("App icon")),
    keywords: "Choose the icon Moss uses in the dock or taskbar desktop application logo.",
    target: null,
  },
  {
    id: "appearance:custom-title-bar",
    section: "appearance",
    title: m(msg("Use custom title bar")),
    keywords:
      "frameless window system title bar Windows Linux caption controls minimize maximize close chrome",
    target: null,
  },
  {
    id: "appearance:system-ui-font",
    section: "appearance",
    title: m(msg("UI font")),
    keywords: "Interface font. Leave empty to follow the system font. system default Inter",
    target: null,
  },
  {
    id: "appearance:ui-density",
    section: "appearance",
    title: m(msg("UI density")),
    keywords:
      "Control spacing in the sidebar, composer, chat gutters, and settings rows without changing font size. compact comfortable",
  },
  {
    id: "appearance:chat-width",
    section: "appearance",
    title: m(msg("Chat width")),
    keywords:
      "Control how wide the chat column grows so tables and wide content get more room. standard wide full",
  },
  {
    id: "appearance:base-font-size",
    section: "appearance",
    title: m(msg("Base font size")),
    titleKey: "settings.appearance.baseFontSize.title",
    keywords:
      "Adjust the app text base in pixels. Chat and UI typography scale proportionally. font",
  },
  {
    id: "appearance:terminal-font-size",
    section: "appearance",
    title: m(msg("Terminal font size")),
    titleKey: "settings.appearance.terminalFontSize.title",
    keywords: "Adjust terminal text independently from the app and chat font size.",
  },
  {
    id: "appearance:terminal-font",
    section: "appearance",
    title: m(msg("Terminal font")),
    keywords:
      "Type any monospace font installed on this device e.g. Fira Code. system monospace family",
  },
  {
    id: "appearance:font-smoothing",
    section: "appearance",
    title: m(msg("Font smoothing")),
    keywords: "Use macOS-style antialiasing for lighter, crisper text rendering.",
    target: null,
  },
  {
    id: "appearance:time-format",
    section: "appearance",
    title: m(msg("Time format")),
    keywords:
      "System default follows your browser or OS clock preference. timestamp 12-hour 24-hour locale",
  },

  // ── Notifications ─────────────────────────────────────────────────────────────
  {
    id: "notifications:activity-toasts",
    section: "notifications",
    title: m(msg("Activity toasts")),
    keywords:
      "Show an in-app toast when a chat or managed terminal agent finishes or needs input. alerts",
  },
  {
    id: "notifications:desktop-notifications",
    section: "notifications",
    title: m(msg("Desktop notifications")),
    titleKey: "settings.notifications.desktop.title",
    keywords:
      "Show an OS notification when a chat or managed terminal agent finishes or needs input while the app is in the background. alerts toast",
  },
  {
    id: "notifications:wait-for-subagents",
    section: "notifications",
    title: m(msg("Wait for subagents")),
    keywords:
      "Alert once the agent and all of its background subagents have finished. Turn this off to be alerted each time the agent or one of its subagents stops. alerts notification",
  },

  // ── AppSnap ───────────────────────────────────────────────────────────────────
  {
    id: "appsnap:enable",
    section: "appsnap",
    title: m(msg("Enable AppSnap")),
    keywords:
      "Capture the frontmost macOS app window with a configurable two-key shortcut and add it to a recent task. appshot screenshot snap window capture hotkey",
  },
  {
    id: "appsnap:shortcut",
    section: "appsnap",
    title: m(msg("Shortcut")),
    keywords: "Press the left and right Option keys at the same time. hotkey chord alt keys",
  },
  {
    id: "appsnap:destination",
    section: "appsnap",
    title: m(msg("Destination")),
    keywords:
      "Snaps join the task you interacted with in the last minute, otherwise a fresh task opens. automatic target composer",
  },
  {
    id: "appsnap:capture-sound",
    section: "appsnap",
    title: m(msg("Capture sound")),
    keywords: "Play a short shutter cue when a window is captured. sound effect audio mute",
  },
  {
    id: "appsnap:permissions",
    section: "appsnap",
    title: m(msg("macOS permissions")),
    keywords:
      "Input Monitoring and Screen Recording permissions for AppSnap in macOS System Settings. privacy security recheck grant",
    // Renders only in the macOS desktop app, so no stable anchor on other platforms.
    target: null,
  },

  {
    id: "connections:ssh",
    section: "connections",
    title: m(msg("SSH connections")),
    titleKey: "settings.ssh.title",
    keywords: "SSH remote server host alias identity port connect workspace 远程服务器",
    target: SSH_SETTINGS_TARGET,
  },

  // ── Computer use ──────────────────────────────────────────────────────────────
  {
    id: "computer:status",
    section: "computer",
    title: m(msg("Computer status")),
    keywords:
      "Whether agents can see and control this computer's desktop right now. desktop backend beta availability health kwin hyprland nested wayland linux mac macos screen recording accessibility computer use control status set up install plugin repair",
    // The status row is conditional and its title is dynamic (Ready /
    // Reconnecting / Unavailable), so link to the section rather than an
    // anchored row.
    target: null,
  },
  {
    id: "computer:open-automatically",
    section: "computer",
    title: m(msg("Preview")),
    keywords:
      "Show the in-chat Computer preview the first time an agent acts on the desktop, and choose its size. open automatically compact large. auto open computer use",
    applies: () => true,
  },
  {
    id: "computer:how-agents-use-the-desktop",
    section: "computer",
    title: m(msg("Computer control")),
    titleKey: "settings.nav.computer-control.label",
    keywords:
      "Let the agent use the desktop in any chat. Approval gates and Stop still apply. enable toggle permission desktop agent computer use control",
    keywordsKey: "settings.nav.computer-control.description",
  },
  {
    id: "computer:cursor-colors",
    section: "computer",
    title: m(msg("Cursor colors")),
    keywords:
      "The agent pointer's colors: stock monochrome by default, or custom fill and rim. agent cursor arrow pointer color hex custom",
  },
  {
    id: "computer:always-allowed",
    section: "computer",
    title: m(msg("Always allowed")),
    keywords:
      "Durable per-app always-allow grants from computer approvals, with expiry and revoke. always allow approval grant revoke app bundle consent computer use",
    target: null,
  },

  // ── Behavior ──────────────────────────────────────────────────────────────────
  {
    id: "behavior:sidechat-expiry",
    section: "behavior",
    title: m(msg("Side chat expiry")),
    keywords:
      "Expire a side chat after it sits idle for this long. sidechat inactivity timeout 1 hour 24 hours never disable",
  },
  {
    id: "behavior:follow-up-behavior",
    section: "behavior",
    title: m(msg("Follow-up behavior")),
    keywords:
      "Choose whether messages sent during an active turn wait in the queue or steer the current run. Ctrl Cmd Enter opposite send",
  },
  {
    id: "behavior:enter-while-dictating",
    section: "behavior",
    title: m(msg("Enter while dictating")),
    keywords:
      "Choose what Enter does while a voice note is recording: stop and transcribe into the composer, or stop and send the message. voice dictation microphone transcribe",
  },
  {
    id: "behavior:assistant-output",
    section: "behavior",
    title: m(msg("Assistant output")),
    keywords: "Show token-by-token output while a response is in progress. streaming",
  },
  {
    id: "behavior:fold-finished-turns",
    section: "behavior",
    title: m(msg("Fold finished turns")),
    keywords:
      "Hide a finished turn's tool calls and intermediate messages behind a single Worked for line. A turn stays open while it runs or while its background subagents are still working. collapse steps transcript",
  },
  {
    id: "behavior:effort-slider",
    section: "behavior",
    title: m(msg("Effort slider")),
    keywords:
      "Show reasoning effort as a slider in the composer model menu once a chat has started. fast mode reasoning thinking level picker",
  },
  {
    id: "behavior:rate-limit-warnings",
    section: "behavior",
    title: m(msg("Rate limit warnings")),
    keywords:
      "Show a banner when a provider says you are close to a usage limit. A banner still shows when you reach the limit. approaching usage quota",
  },
  {
    id: "behavior:auto-open-simulator",
    section: "behavior",
    title: m(msg("Automatically open simulator")),
    applies: () => isElectron && isMacPlatform(getNavigatorPlatform()),
    keywords:
      "Disable automatic iOS Simulator device pane opening. Use Simulator.app without the mirrored panel reopening. background launch",
  },
  {
    id: "behavior:github-link-destination",
    section: "behavior",
    title: m(msg("Open GitHub links")),
    keywords:
      "Choose where GitHub links in chats open. built-in review view in-app browser external browser destination pr issue",
  },
  {
    id: "behavior:pull-request-diff-colors",
    section: "behavior",
    title: m(msg("Pull request diff colors")),
    keywords:
      "Show additions in green and deletions in red in pull request summaries. pr diff stats green red",
  },
  {
    id: "behavior:include-fork-upstreams",
    section: "behavior",
    title: m(msg("Also show the original project")),
    keywords:
      "Also list pull requests and issues from each project's other GitHub remotes, such as the repository a fork was made from. code review inbox github upstream remote fork",
  },
  {
    id: "behavior:diff-layout",
    section: "behavior",
    title: m(msg("Show changes")),
    keywords:
      "Diff layout default one column side by side stacked split review panel side by side unified layout per thread",
  },
  {
    id: "behavior:diff-line-wrapping",
    section: "behavior",
    title: m(msg("Wrap long lines in changes")),
    keywords: "Diff line wrapping. Set the default wrap state when the diff panel opens. word wrap",
  },
  {
    id: "behavior:delete-confirmation",
    section: "behavior",
    title: m(msg("Delete confirmation")),
    keywords: "Ask before deleting a thread and its chat history. safety confirm",
  },
  {
    id: "behavior:archive-confirmation",
    section: "behavior",
    title: m(msg("Archive confirmation")),
    keywords: "Ask before archiving a thread. safety confirm",
  },
  {
    id: "behavior:terminal-close-confirmation",
    section: "behavior",
    title: m(msg("Terminal close confirmation")),
    keywords: "Ask before closing a terminal tab and clearing its history. safety confirm",
  },
  {
    id: "behavior:keep-computer-awake",
    section: "behavior",
    title: m(msg("Keep computer awake")),
    keywords:
      "caffeinate sleep macOS prevent sleep keep awake agent working system on off idle active",
    // Row only renders on macOS with caffeinate available.
    target: null,
  },

  // ── Keybindings ───────────────────────────────────────────────────────────────
  {
    id: "shortcuts:keyboard-shortcuts",
    section: "shortcuts",
    title: m(msg("Keybindings")),
    keywords:
      "Every keyboard shortcut available in Moss: change, add, remove, or reset them. keybindings hotkeys key combo cmd ctrl customize rebind unassigned reset defaults",
    target: null,
  },

  // ── Git (General) ─────────────────────────────────────────────────────────────
  {
    id: "general:source-control-writing-style",
    section: "general",
    title: m(msg("How commit notes are written")),
    keywords:
      "git source control writing style repository conventions Conventional Commits custom instructions commit messages PR titles descriptions 提交说明",
  },

  // ── Worktrees ─────────────────────────────────────────────────────────────────
  {
    id: "worktrees:managed-worktrees",
    section: "worktrees",
    title: m(msg("Managed worktrees")),
    keywords: "Review and clean up the worktrees created by Moss. git branch remove",
    target: null,
  },

  // ── Archived ──────────────────────────────────────────────────────────────────
  {
    id: "archived:archived-threads",
    section: "archived",
    title: m(msg("Archived threads")),
    keywords: "View and restore archived threads. unarchive history",
    target: null,
  },

  // ── Providers ─────────────────────────────────────────────────────────────────
  {
    id: "providers:git-writing-model",
    section: "providers",
    title: m(msg("Model that writes commit notes")),
    keywords:
      "git writing model generated commit messages, PR titles, and branch names. 提交说明 写作模型 Git 写作模型",
  },
  {
    id: "providers:canvas-model",
    section: "providers",
    title: m(msg("Canvas model")),
    keywords: "board whiteboard canvas assistant custom model 画布 画布模型 白板",
  },
  {
    id: "providers:saved-model-slugs",
    section: "providers",
    title: m(msg("Custom models")),
    keywords: "Add custom model slugs for supported providers. custom model saved 自定义模型",
  },
  {
    id: "providers:cpu-priority",
    section: "providers",
    title: m(msg("Keep Moss responsive")),
    keywords:
      "Lower agent CPU scheduling priority performance load nice responsiveness restart sessions",
  },
  {
    id: "providers:automatic-cli-update-checks",
    section: "providers",
    title: m(msg("Automatic CLI update checks")),
    keywords:
      "Check Codex Claude and other provider CLIs for newer versions in the background. updates upgrade disable nags",
  },
  {
    id: "providers:enabled-providers",
    section: "providers",
    title: m(msg("Enabled providers")),
    keywords:
      "Allow background checks and new turns. Enabling a provider does not install it or sign it in. enable disable activity",
  },
  {
    id: "providers:available-clis",
    section: "providers",
    title: m(msg("Available CLIs")),
    keywords:
      "Show or hide installed providers in the picker and drag them into your preferred order. visible providers visibility order",
  },
  {
    id: "providers:provider-updates",
    section: "providers",
    title: m(msg("Provider updates")),
    keywords: "Update installed provider tools that Moss can safely update. upgrade cli",
  },
  {
    id: "providers:installed-clis",
    section: "providers",
    title: m(msg("Installed CLIs")),
    keywords: "Review provider versions and update tools. binary overrides path install",
  },

  // ── Skills ────────────────────────────────────────────────────────────────────
  {
    id: "skills:skills",
    section: "skills",
    title: m(msg("Skills")),
    keywords: "Every skill found across providers, with toggles to control availability. agent",
    target: null,
  },

  // ── Usage ─────────────────────────────────────────────────────────────────────
  {
    id: "usage:usage",
    section: "usage",
    title: m(msg("Usage and billing")),
    keywords: "Remaining quota and credits for each signed-in provider. limits credits",
    target: null,
  },

  {
    id: "usage:sidebar-rings",
    section: "usage",
    title: m(msg("Sidebar usage rings")),
    keywords:
      "Choose which provider accounts show usage rings at the bottom of the sidebar rail. multiple Claude accounts quota",
    target: null,
  },

  // ── Advanced ──────────────────────────────────────────────────────────────────
  {
    id: "advanced:keybindings",
    section: "advanced",
    title: m(msg("Keybindings")),
    keywords:
      "Open the persisted keybindings.json file to edit advanced bindings directly. shortcuts",
  },
  {
    id: "advanced:recovery-tools",
    section: "advanced",
    title: m(msg("Recovery tools")),
    keywords:
      "Rebuild local project indexes without clearing existing chats when the local state gets out of sync.",
  },
  {
    id: "connectors:catalog",
    section: "connectors",
    title: m(msg("Connectors")),
    keywords:
      "Connect Supabase Cloudflare Linear Notion Sentry Stripe Neon Atlassian PostHog remote MCP server sign in OAuth custom URL apps tools",
    target: null,
    applies: () => isSettingsSectionAvailable("connectors"),
  },
  {
    id: "integrations:external-mcp",
    section: "integrations",
    title: m(msg("External MCP integrations")),
    keywords:
      "Pair Codex Claude and other local MCP clients with scoped project access. revoke credential task create wait read worktree approval",
  },
  {
    id: "advanced:version",
    section: "advanced",
    title: m(msg("Version")),
    keywords: "Current application version. about",
  },
  {
    id: "advanced:release-history",
    section: "advanced",
    title: m(msg("Release history")),
    keywords:
      "A running log of every update, newest first. changelog what's new about release notes",
  },
] as const;

const SETTINGS_SECTION_LABEL_BY_ID = new Map<SettingsSectionId, string>(
  SETTINGS_NAV_ITEMS.map((item) => [item.id, item.label]),
);

export function settingsSectionLabel(section: SettingsSectionId): string {
  return (
    SETTINGS_SECTION_LABEL_BY_ID.get(section === "computer" ? "connections" : section) ?? section
  );
}

/**
 * Fuzzy-rank settings rows for the sidebar search. Title carries the strongest intent;
 * the description/synonym keywords and the owning section label match more loosely so a
 * query like "appearance" or "wrap" still surfaces the right rows.
 */
function settingsSearchEntryKeywords(
  entry: SettingsSearchEntry,
  translate?: (key: TranslationKey) => string,
): string {
  return entry.keywordsKey && translate
    ? `${entry.keywords} ${translate(entry.keywordsKey)}`
    : entry.keywords;
}

export function rankSettingsSearchEntries(
  query: string,
  limit: number,
  contextOrTranslate?: SettingsSearchContext | ((key: TranslationKey) => string),
  translateWithContext?: (key: TranslationKey) => string,
): readonly SettingsSearchEntry[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const translate =
    typeof contextOrTranslate === "function" ? contextOrTranslate : translateWithContext;
  const resolvedContext =
    typeof contextOrTranslate === "object" && contextOrTranslate !== null
      ? contextOrTranslate
      : DEFAULT_SETTINGS_SEARCH_CONTEXT;
  const available = SETTINGS_SEARCH_ENTRIES.filter(
    (entry) => entry.applies?.(resolvedContext) ?? true,
  );
  const ranked = rankProviderDiscoveryItems(available, trimmed, (entry) => [
    { value: entry.title },
    { value: settingsSearchEntryTitle(entry, translate), weight: 80 },
    { value: settingsSearchEntryKeywords(entry, translate), weight: 200 },
    { value: settingsSectionLabel(entry.section), weight: 400 },
    ...(translate
      ? [{ value: translate(`settings.nav.${entry.section}.label` as TranslationKey), weight: 400 }]
      : []),
  ]);
  return ranked.slice(0, limit);
}
