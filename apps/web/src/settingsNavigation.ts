// FILE: settingsNavigation.ts
// Purpose: Share the settings topic taxonomy between the main sidebar and the settings screen.
// Layer: Route/UI support
// Exports: section ids, nav items, and search normalization helper

import { MCP_CONNECTORS_BETA_FEATURE } from "@moss/shared/betaFeatures";

import { isBetaFeatureOn } from "~/betaFeatures";
import { KEYBINDINGS_ICON_NAME } from "~/lib/icons";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export const SETTINGS_SECTION_IDS = [
  "general",
  "plugins",
  "import",
  "profile",
  "account",
  "appearance",
  "notifications",
  "behavior",
  "appsnap",
  "history",
  "voice",
  "shortcuts",
  "worktrees",
  "archived",
  "models",
  "providers",
  "developer",
  "skills",
  "usage",
  "connectors",
  "connections",
  "computer-use",
  "integrations",
  "advanced",
] as const;

// The legacy computer id remains accepted by callers, but resolves to the computer-use page.
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number] | "computer";
export type SettingsNavGroupId = "personal" | "integrations" | "coding" | "archived";

/**
 * Deep-link scroll targets inside settings panels. Each id is shared by its DOM owner and callers
 * that navigate with `?target=…`; the settings route resolves every target after the active panel
 * mounts.
 */
export const SETTINGS_TARGETS = {
  providerUpdates: "provider-updates",
  providerInstalls: "provider-installs",
  environmentPanel: "environment-panel",
} as const;

export type SettingsNavItem = {
  id: SettingsSectionId;
  group: SettingsNavGroupId;
  label: string;
  description: string;
  /** Basename of a SVG under `/central-icons-reversed`. */
  icon: string;
  eyebrow: string;
  /**
   * Maturity label shown beside the section name, in the sidebar and on the
   * panel's own heading. Absent for a settled feature; one source so the two
   * places can never disagree about what is still in beta.
   */
  badge?: string;
};

/**
 * Sections retained for old links while their controls live elsewhere: Connectors,
 * MCP connections and Agent skills are tabs of Plugins, System tools moved into
 * General (About) and Keybindings, Git & models into Models & agents (every model choice)
 * and General (commit note style). `resolveSettingsLocation` redirects them.
 */
export const CODEX_RESOURCE_LEGACY_SECTIONS = [
  "connectors",
  "skills",
  "integrations",
  "advanced",
  "models",
] as const satisfies ReadonlyArray<SettingsSectionId>;

export const SETTINGS_NAV_GROUPS: ReadonlyArray<{
  id: SettingsNavGroupId;
  label: string;
}> = [
  { id: "personal", label: m(msg("Personal")) },
  { id: "integrations", label: m(msg("Integrations")) },
  { id: "coding", label: m(msg("Coding")) },
  { id: "archived", label: m(msg("Archived")) },
] as const;

/** Sections that exist only where their Beta-only feature is on. */
const SETTINGS_SECTION_BETA_FEATURES: Partial<Record<SettingsSectionId, string>> = {
  connectors: MCP_CONNECTORS_BETA_FEATURE,
};

/** False for a Beta-only section on Stable: no nav entry, search result, or deep link. */
export function isSettingsSectionAvailable(
  section: SettingsSectionId,
  isOn: (feature: string) => boolean = isBetaFeatureOn,
): boolean {
  const feature = SETTINGS_SECTION_BETA_FEATURES[section];
  return feature === undefined || isOn(feature);
}

const ALL_SETTINGS_NAV_ITEMS: readonly SettingsNavItem[] = [
  {
    id: "general",
    group: "personal",
    label: m(msg("General")),
    description: m(msg("Defaults for new chats, navigation and updates.")),
    icon: "settings-gear-4",
    eyebrow: "Workflow defaults",
  },
  {
    id: "import",
    group: "personal",
    label: m(msg("Import")),
    description: m(msg("Bring projects, skills and chats from other AI apps.")),
    icon: "arrow-inbox",
    eyebrow: "Bring existing work",
  },
  {
    id: "profile",
    group: "personal",
    label: m(msg("Profile")),
    description: m(msg("Your activity and a shareable stats card.")),
    icon: "user",
    eyebrow: "Your stats",
  },
  {
    id: "account",
    group: "personal",
    label: m(msg("Account")),
    description: m(msg("Sign-in methods, plan, credits, and sign out.")),
    icon: "key-1",
    eyebrow: "Moss account",
  },
  {
    id: "appearance",
    group: "personal",
    label: m(msg("Appearance")),
    description: m(msg("Theme, fonts and density.")),
    icon: "color-palette",
    eyebrow: "Visual language",
  },
  {
    id: "notifications",
    group: "personal",
    label: m(msg("Notifications")),
    description: m(msg("How Moss tells you when work finishes.")),
    icon: "bell",
    eyebrow: "Alerts",
  },
  {
    id: "behavior",
    group: "personal",
    label: m(msg("Chat behavior")),
    description: m(msg("Replies, follow-ups and confirmations.")),
    icon: "settings-slider-hor",
    eyebrow: "Interaction rules",
  },
  {
    id: "shortcuts",
    group: "personal",
    label: m(msg("Keybindings")),
    description: m(msg("Change the shortcut for any command.")),
    icon: KEYBINDINGS_ICON_NAME,
    eyebrow: "Key bindings",
  },
  {
    id: "usage",
    group: "personal",
    label: m(msg("Usage & limits")),
    description: m(msg("Remaining quota for each account.")),
    icon: "gauge",
    eyebrow: "Provider limits",
  },
  {
    id: "voice",
    group: "personal",
    label: m(msg("Voice")),
    description: m(msg("Voice chat, microphone and shortcut.")),
    icon: "voice-settings",
    eyebrow: "Live conversation",
  },
  {
    id: "plugins",
    group: "integrations",
    label: m(msg("Plugins")),
    description: m(msg("Manage plugins, apps, MCP and skills.")),
    icon: "puzzle",
    eyebrow: "Plugins and apps",
  },
  {
    id: "computer-use",
    group: "integrations",
    label: m(msg("Computer use")),
    description: m(msg("Manage how Moss uses other apps on this computer.")),
    icon: "cursor-3",
    eyebrow: "Computer use",
  },
  {
    id: "appsnap",
    group: "integrations",
    label: "AppSnap",
    description: m(msg("Show Moss the window in front.")),
    icon: "screen-capture",
    eyebrow: "Screen capture",
  },
  {
    id: "history",
    group: "integrations",
    label: m(msg("Computer History")),
    description: m(msg("Your private, encrypted app and website timeline.")),
    icon: "computer-history",
    eyebrow: "Local timeline",
  },
  {
    id: "connections",
    group: "integrations",
    label: m(msg("Connections")),
    description: m(msg("Other devices, pairing and SSH.")),
    icon: "connectors-1",
    eyebrow: "Remote computers",
  },
  {
    id: "connectors",
    group: "integrations",
    label: m(msg("Connectors")),
    description: m(msg("Services your agents can sign in to.")),
    icon: "connectors-1",
    eyebrow: "Remote MCP servers",
  },
  {
    id: "integrations",
    group: "integrations",
    label: m(msg("MCP connections")),
    description: m(msg("Let other agents work with Moss tasks.")),
    icon: "plugin-1",
    eyebrow: "External agents",
  },
  {
    id: "providers",
    group: "coding",
    label: m(msg("Models & agents")),
    description: m(msg("Sign in, install and order your coding agents.")),
    icon: "agents",
    eyebrow: "Coding agents",
  },
  {
    id: "developer",
    group: "coding",
    label: m(msg("Developer API")),
    description: m(msg("Create API keys; free trial usage included.")),
    icon: "key-1",
    eyebrow: "Developer API",
  },
  {
    id: "models",
    group: "coding",
    label: m(msg("Git")),
    description: m(msg("How commit notes are written.")),
    icon: "brain",
    eyebrow: "Git",
  },
  {
    id: "skills",
    group: "coding",
    label: m(msg("Agent skills")),
    description: m(msg("Reusable workflows for your agents.")),
    icon: "building-blocks",
    eyebrow: "Reusable workflows",
  },
  {
    id: "worktrees",
    group: "coding",
    label: m(msg("Managed worktrees")),
    description: m(msg("Workspaces Moss created for tasks.")),
    icon: "branch-simple",
    eyebrow: "Workspace management",
  },
  {
    id: "advanced",
    group: "personal",
    label: m(msg("System tools")),
    description: m(msg("Recovery tools and version details.")),
    icon: "toolbox",
    eyebrow: "System tools",
  },
  {
    id: "archived",
    group: "archived",
    label: m(msg("Archived threads")),
    description: m(msg("Find and restore archived chats.")),
    icon: "archive",
    eyebrow: "Thread management",
  },
] as const;

export const SETTINGS_NAV_ITEMS: readonly SettingsNavItem[] = ALL_SETTINGS_NAV_ITEMS.filter(
  (item) =>
    isSettingsSectionAvailable(item.id) &&
    !(CODEX_RESOURCE_LEGACY_SECTIONS as readonly string[]).includes(item.id),
);

/**
 * Stable DOM id for a settings row, derived from its (string) title. Shared by the row that
 * renders the anchor and by the search index that deep-links to it via `?target=…`, so the
 * two can't drift. Panels stay mounted and render null while inactive, so the slug only needs
 * to be unique within a section.
 */
export function settingRowAnchorId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `setting-${slug}`;
}

export function normalizeSettingsSection(value: unknown): SettingsSectionId {
  if (value === "computer") return "computer-use";
  if (typeof value !== "string") {
    return "general";
  }
  return (
    SETTINGS_SECTION_IDS.find(
      (candidate) => candidate === value && isSettingsSectionAvailable(candidate),
    ) ?? "general"
  );
}
