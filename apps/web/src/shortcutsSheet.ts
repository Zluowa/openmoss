// FILE: shortcutsSheet.ts
// Purpose: Build the shortcut reference sections shown by the keyboard shortcuts sheet, and list
//          the commands the Settings shortcut editor can bind.
// Layer: UI helper
// Depends on: keybinding label resolution, project script command mapping, and platform helpers.

import {
  SPACE_JUMP_KEYBINDING_COMMANDS,
  STATIC_KEYBINDING_COMMANDS,
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type KeybindingCommand,
  type ResolvedKeybindingRule,
  type ResolvedKeybindingsConfig,
} from "@moss/contracts";
import { isMacPlatform } from "./lib/utils";
import { formatShortcutLabel, resolveKeybindingForCommand } from "./keybindings";
import { commandForProjectScript } from "./projectScripts";
import type { ProjectScript } from "./types";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface ShortcutSheetContext {
  terminalFocus: boolean;
  terminalOpen: boolean;
  terminalWorkspaceOpen: boolean;
  [key: string]: boolean;
}

export interface ShortcutSheetEntry {
  id: string;
  command: KeybindingCommand | null;
  binding: ResolvedKeybindingRule | null;
  label: string;
  description: string;
  shortcutLabel: string;
}

export interface ShortcutSheetSection {
  id: string;
  title: string;
  description: string;
  tone?: "default" | "muted";
  entries: ShortcutSheetEntry[];
}

interface BuildShortcutSheetSectionsOptions {
  keybindings: ResolvedKeybindingsConfig;
  projectScripts: ReadonlyArray<ProjectScript>;
  platform: string;
  context: ShortcutSheetContext;
}

interface ShortcutDefinition {
  command: KeybindingCommand | readonly KeybindingCommand[];
  label: string;
  description: string;
}

const EFFORT_CYCLE_DEFINITION: ShortcutDefinition = {
  command: "model.effort.next",
  label: m(msg("Next model effort")),
  description: m(
    msg("Cycle the model's available effort levels and briefly show the selected level."),
  ),
};

const RETIRED_SPACE_COMMANDS: readonly KeybindingCommand[] = [
  "space.previous",
  "space.next",
  ...SPACE_JUMP_KEYBINDING_COMMANDS,
];

// Gemini CLI support was removed in 1.0.8; the command stays in the contract only so old
// keybinding files load (the server retires it), and is never offered here.
const RETIRED_PROVIDER_COMMANDS: readonly KeybindingCommand[] = ["chat.newGemini"];

const AVAILABLE_NOW_DEFINITIONS: readonly ShortcutDefinition[] = [
  {
    command: "sidebar.addProject",
    label: m(msg("Add project")),
    description: m(msg("Open the Create project dialog to import a local folder.")),
  },
  {
    command: "sidebar.search",
    label: m(msg("Search projects and threads")),
    description: m(msg("Open the sidebar search palette from anywhere in the app.")),
  },
  {
    command: "sidebar.activity",
    label: m(msg("Toggle Activity")),
    description: m(
      msg("Show or hide running tasks, completed work, and items that need attention."),
    ),
  },
  {
    command: "sidebar.floatToggle",
    label: m(msg("Float or dock the sidebar")),
    description: m(msg("Float the sidebar over the chat or dock it back into the shell.")),
  },
  {
    command: "rightPanel.toggle",
    label: m(msg("Toggle right sidebar")),
    description: m(msg("Show or hide the right-hand dock for the active thread.")),
  },
  {
    command: "sidebar.importThread",
    label: m(msg("Import thread")),
    description: m(msg("Bring an existing conversation into the current workspace.")),
  },
  {
    command: "chat.new",
    label: m(msg("New thread")),
    description: m(msg("Start a fresh thread in the current project, or the most recent one.")),
  },
  {
    command: "chat.newLatestProject",
    label: m(msg("New thread in latest project")),
    description: m(msg("Jump back into the most recently used project with a new thread.")),
  },
  {
    command: ["chat.newChat", "chat.newLocal"],
    label: m(msg("Open new chat page")),
    description: m(msg("Open the empty chat landing view.")),
  },
  {
    command: "quickChat",
    label: m(msg("Quick Chat")),
    description: m(msg("Toggle Quick Chat without leaving the current task.")),
  },
  {
    command: "chat.newTerminal",
    label: m(msg("New terminal thread")),
    description: m(msg("Create a thread that opens directly into terminal mode.")),
  },
  {
    command: "chat.newClaude",
    label: m(msg("New Claude thread")),
    description: m(msg("Start a fresh thread with Claude selected.")),
  },
  {
    command: "chat.newCodex",
    label: m(msg("New Codex thread")),
    description: m(msg("Start a fresh thread with Codex selected.")),
  },
  {
    command: "chat.newCursor",
    label: m(msg("New Cursor thread")),
    description: m(msg("Start a fresh thread with Cursor selected.")),
  },
  {
    command: "chat.newAntigravity",
    label: m(msg("New Antigravity thread")),
    description: m(msg("Start a fresh thread with Antigravity selected.")),
  },
  {
    command: "chat.split",
    label: m(msg("Split chat")),
    description: m(msg("Open the current conversation in a second pane.")),
  },
  {
    command: "view.recent.previous",
    label: m(msg("Previous recent view")),
    description: m(msg("Cycle backward through recently opened primary views.")),
  },
  {
    command: "view.recent.next",
    label: m(msg("Next recent view")),
    description: m(msg("Cycle forward through recently opened primary views.")),
  },
  {
    command: "modelPicker.toggle",
    label: m(msg("Model picker")),
    description: m(msg("Open the composer provider and model picker.")),
  },
  {
    command: "model.next",
    label: m(msg("Next model")),
    description: m(
      msg(
        "Cycle to the next model for the active provider (favorites first, then remaining models).",
      ),
    ),
  },
  {
    command: "model.previous",
    label: m(msg("Previous model")),
    description: m(
      msg(
        "Cycle to the previous model for the active provider (favorites first, then remaining models).",
      ),
    ),
  },
  EFFORT_CYCLE_DEFINITION,
  {
    command: "traitsPicker.toggle",
    label: m(msg("Reasoning picker")),
    description: m(msg("Open the composer reasoning and trait controls.")),
  },
  {
    command: "settings.usage",
    label: m(msg("Open usage settings")),
    description: m(msg("Open Settings → Usage for provider quota and token totals.")),
  },
  {
    command: "composer.focus.toggle",
    label: m(msg("Focus composer")),
    description: m(msg("Focus or blur the chat prompt composer.")),
  },
  {
    command: "chat.find",
    label: m(msg("Find in thread")),
    description: m(msg("Search the current transcript and jump to each matching message.")),
  },
  {
    command: "search.files",
    label: m(msg("Search files")),
    description: m(msg("Open the workspace file-name search palette.")),
  },
  {
    command: "search.content",
    label: m(msg("Search snippets")),
    description: m(msg("Open the workspace content search palette across file snippets.")),
  },
  {
    command: "terminal.toggle",
    label: m(msg("Toggle terminal")),
    description: m(msg("Show or hide the terminal surface for the active thread.")),
  },
  {
    command: "terminal.new",
    label: m(msg("Focus terminal")),
    description: m(msg("Open or focus the terminal panel for this thread.")),
  },
  {
    command: "terminal.close",
    label: m(msg("Close terminal (in terminal)")),
    description: m(msg("Close the terminal session for this thread.")),
  },
  {
    command: "diff.toggle",
    label: m(msg("Toggle diff")),
    description: m(msg("Open or close the working tree diff panel.")),
  },
  {
    command: "diff.change.next",
    label: m(msg("Next change")),
    description: m(msg("Jump the diff viewport to the next changed file.")),
  },
  {
    command: "diff.change.previous",
    label: m(msg("Previous change")),
    description: m(msg("Jump the diff viewport to the previous changed file.")),
  },
  {
    command: "sidechat.toggle",
    label: m(msg("Toggle side chat")),
    description: m(msg("Open or hide a side chat beside the main conversation.")),
  },
  {
    command: "browser.toggle",
    label: m(msg("Toggle browser")),
    description: m(msg("Reveal the built-in browser panel for the active thread.")),
  },
  {
    command: "preview.toggle",
    label: m(msg("Toggle preview")),
    description: m(msg("Show or hide the preview pane for the active thread.")),
  },
  {
    command: "preview.refresh",
    label: m(msg("Refresh preview")),
    description: m(msg("Reload the content in the preview pane.")),
  },
  {
    command: "preview.focusUrl",
    label: m(msg("Focus preview URL")),
    description: m(msg("Move keyboard focus to the preview pane's address field.")),
  },
  {
    command: "preview.zoomIn",
    label: m(msg("Zoom in preview")),
    description: m(msg("Increase the preview pane's zoom level.")),
  },
  {
    command: "preview.zoomOut",
    label: m(msg("Zoom out preview")),
    description: m(msg("Decrease the preview pane's zoom level.")),
  },
  {
    command: "preview.resetZoom",
    label: m(msg("Reset preview zoom")),
    description: m(msg("Return the preview pane to the default zoom level.")),
  },
  {
    command: "device.toggle",
    label: m(msg("Toggle iOS Simulator")),
    description: m(
      msg("Reveal the iOS Simulator panel for the active thread. macOS servers only."),
    ),
  },
  {
    command: "thread.copyId",
    label: m(msg("Copy thread ID")),
    description: m(msg("Copy the active thread's ID to the clipboard.")),
  },
  {
    command: "thread.archive",
    label: m(msg("Archive thread")),
    description: m(
      msg("Archive the active chat, with the same confirmation and undo as the thread menu."),
    ),
  },
  {
    command: "thread.snooze",
    label: m(msg("Snooze thread")),
    description: m(msg("Open the snooze date and time picker for the active chat.")),
  },
  {
    command: "thread.markUnread",
    label: m(msg("Mark thread unread")),
    description: m(msg("Mark the active chat unread and restore its dismissed notification.")),
  },
  {
    command: "chat.visible.previous",
    label: m(msg("Previous visible thread")),
    description: m(msg("Cycle to the previous thread that is currently visible in the sidebar.")),
  },
  {
    command: "chat.visible.next",
    label: m(msg("Next visible thread")),
    description: m(msg("Cycle to the next thread that is currently visible in the sidebar.")),
  },
  {
    command: "chat.attention.next",
    label: m(msg("Next chat needing attention")),
    description: m(
      msg(
        "Open the most urgent other chat: one waiting on you first, then unseen work, as Activity's Priority ranks them.",
      ),
    ),
  },
  {
    command: "threadTab.previous",
    label: m(msg("Previous tab")),
    description: m(msg("Switch to the open thread tab on the left of the active one.")),
  },
  {
    command: "threadTab.next",
    label: m(msg("Next tab")),
    description: m(msg("Switch to the open thread tab on the right of the active one.")),
  },
  {
    command: "threadTab.close",
    label: m(msg("Close tab (in chat)")),
    description: m(msg("Close the active open thread tab.")),
  },
  {
    command: "editor.openFavorite",
    label: m(msg("Open in favorite editor")),
    description: m(msg("Send the current thread or workspace target to your preferred editor.")),
  },
  {
    command: "editor.file.save",
    label: m(msg("Save file")),
    description: m(msg("Write the focused editor's unsaved changes back to disk.")),
  },
  {
    command: "git.commitAndPush",
    label: m(msg("Commit and push")),
    description: m(msg("Commit pending changes and push the active thread's repo.")),
  },
] as const;

const THREAD_JUMP_DEFINITIONS: readonly ShortcutDefinition[] = Array.from(
  { length: 9 },
  (_, index) => ({
    command: `thread.jump.${index + 1}` as KeybindingCommand,
    label: m(msg("Jump to visible thread {value}", { value: index + 1 })),
    description: m(msg("Focus a visible thread directly from the sidebar number row.")),
  }),
);

const WORKSPACE_DEFINITIONS: readonly ShortcutDefinition[] = [
  {
    command: "terminal.workspace.newFullWidth",
    label: m(msg("Open full-width terminal workspace")),
    description: m(msg("Expand the active thread into the workspace terminal layout.")),
  },
  {
    command: "terminal.workspace.terminal",
    label: m(msg("Terminal tab (in terminal workspace)")),
    description: m(msg("Switch the workspace to the terminal tab.")),
  },
  {
    command: "terminal.workspace.chat",
    label: m(msg("Chat tab (in terminal workspace)")),
    description: m(msg("Switch the workspace back to the chat tab.")),
  },
  {
    command: "terminal.workspace.closeActive",
    label: m(msg("Close panel (in terminal workspace)")),
    description: m(msg("Close the currently focused workspace panel or tab.")),
  },
] as const;

const SIDEBAR_TOGGLE_DEFINITION: ShortcutDefinition = {
  command: "sidebar.toggle",
  label: m(msg("Toggle sidebar")),
  description: m(msg("Collapse or reveal the sidebar shell.")),
};

export interface ShortcutEditorDefinition {
  id: string;
  label: string;
  description: string;
  /**
   * Commands the row edits together: one, the aliases of one action, or the nine
   * members of a numbered family in key order.
   */
  commands: readonly KeybindingCommand[];
  /** Set for a numbered family; one single-command definition per number key. */
  members?: readonly ShortcutEditorDefinition[];
}

function singleCommandEditorDefinitions(
  definitions: ReadonlyArray<ShortcutDefinition>,
): ShortcutEditorDefinition[] {
  return definitions.map((definition) => {
    const commands = Array.isArray(definition.command) ? definition.command : [definition.command];
    return {
      id: commands[0] ?? definition.label,
      label: definition.label,
      description: definition.description,
      commands,
    };
  });
}

/**
 * Every built-in command in the order Settings → Keybindings lists it, bound or not.
 * The two 1–9 families come back as one definition each so the editor can show and
 * rebind them as a single shortcut.
 */
export function listShortcutEditorDefinitions(): ShortcutEditorDefinition[] {
  const definitions: ShortcutEditorDefinition[] = [
    ...singleCommandEditorDefinitions([SIDEBAR_TOGGLE_DEFINITION]),
    ...singleCommandEditorDefinitions(AVAILABLE_NOW_DEFINITIONS),
    ...singleCommandEditorDefinitions(WORKSPACE_DEFINITIONS),
    {
      id: "thread.jump",
      label: m(msg("Jump to visible thread 1–9")),
      description: m(msg("Focus a visible thread directly from the sidebar number row.")),
      commands: THREAD_JUMP_KEYBINDING_COMMANDS,
      members: singleCommandEditorDefinitions(THREAD_JUMP_DEFINITIONS),
    },
  ];

  // Spaces were removed (2026-11-10); their commands stay in the contract only so old
  // keybinding files load, and are never offered here.
  const covered = new Set<KeybindingCommand>([
    ...definitions.flatMap((definition) => definition.commands),
    ...RETIRED_SPACE_COMMANDS,
    ...RETIRED_PROVIDER_COMMANDS,
  ]);
  for (const command of STATIC_KEYBINDING_COMMANDS) {
    if (covered.has(command) || command.startsWith("terminal.split")) continue;
    definitions.push({
      id: command,
      label: command,
      description: m(msg("Assign a shortcut to this built-in command.")),
      commands: [command],
    });
  }
  return definitions;
}

function modSlashLabel(platform: string): string {
  return isMacPlatform(platform) ? "⌘/" : "Ctrl+/";
}

/** Human-readable sheet label for a keybinding command, e.g. `chat.new` → "New thread". */
export function shortcutSheetCommandLabel(command: KeybindingCommand): string | null {
  for (const definitions of [
    [SIDEBAR_TOGGLE_DEFINITION],
    AVAILABLE_NOW_DEFINITIONS,
    WORKSPACE_DEFINITIONS,
    THREAD_JUMP_DEFINITIONS,
  ]) {
    for (const definition of definitions) {
      const commands = Array.isArray(definition.command)
        ? definition.command
        : [definition.command];
      if (commands.includes(command)) return definition.label;
    }
  }
  return null;
}

/**
 * Whether a command does anything on this computer. The iOS Simulator pane needs a Mac, so its
 * toggle is neither listed nor offered for rebinding anywhere else.
 */
export function isShortcutCommandAvailable(command: KeybindingCommand, platform: string): boolean {
  return command !== "device.toggle" || isMacPlatform(platform);
}

function definitionToEntry(
  definition: ShortcutDefinition,
  keybindings: ResolvedKeybindingsConfig,
  platform: string,
  context: ShortcutSheetContext,
): ShortcutSheetEntry | null {
  const commands = Array.isArray(definition.command) ? definition.command : [definition.command];
  if (!commands.some((command) => isShortcutCommandAvailable(command, platform))) return null;
  const binding = commands.reduce<ResolvedKeybindingRule | null>(
    (resolved, command) =>
      resolved ?? resolveKeybindingForCommand(keybindings, command, { platform, context }),
    null,
  );
  if (!binding) return null;
  return {
    id: binding.command,
    command: binding.command,
    binding,
    label: definition.label,
    description: definition.description,
    shortcutLabel: formatShortcutLabel(binding.shortcut, platform),
  };
}

function definitionsToEntries(
  definitions: ReadonlyArray<ShortcutDefinition>,
  keybindings: ResolvedKeybindingsConfig,
  platform: string,
  context: ShortcutSheetContext,
): ShortcutSheetEntry[] {
  return definitions
    .map((definition) => definitionToEntry(definition, keybindings, platform, context))
    .filter((entry): entry is ShortcutSheetEntry => entry !== null);
}

export function buildShortcutSheetSections(
  options: BuildShortcutSheetSectionsOptions,
): ShortcutSheetSection[] {
  const sections: ShortcutSheetSection[] = [];

  const currentEntries: ShortcutSheetEntry[] = [
    {
      id: "shortcuts.show",
      command: null,
      binding: null,
      label: m(msg("Show keybindings")),
      description: m(msg("Open this sheet from anywhere without leaving your current context.")),
      shortcutLabel: modSlashLabel(options.platform),
    },
    ...definitionsToEntries(
      AVAILABLE_NOW_DEFINITIONS,
      options.keybindings,
      options.platform,
      options.context,
    ),
  ];

  const sidebarToggle = definitionToEntry(
    SIDEBAR_TOGGLE_DEFINITION,
    options.keybindings,
    options.platform,
    options.context,
  );
  if (sidebarToggle) {
    currentEntries.splice(1, 0, sidebarToggle);
  }

  const currentNavigationEntries = options.context.terminalWorkspaceOpen
    ? definitionsToEntries(
        WORKSPACE_DEFINITIONS,
        options.keybindings,
        options.platform,
        options.context,
      )
    : definitionsToEntries(
        THREAD_JUMP_DEFINITIONS,
        options.keybindings,
        options.platform,
        options.context,
      );

  sections.push({
    id: "available-now",
    title: m(msg("Available now")),
    description: options.context.terminalWorkspaceOpen
      ? m(msg("These reflect the active workspace-terminal context."))
      : m(msg("These reflect the current chat and sidebar context.")),
    entries: [...currentEntries, ...currentNavigationEntries],
  });

  const alternateContext: ShortcutSheetContext = options.context.terminalWorkspaceOpen
    ? { ...options.context, terminalWorkspaceOpen: false }
    : {
        ...options.context,
        terminalOpen: true,
        terminalWorkspaceOpen: true,
      };
  const alternateDefinitions = options.context.terminalWorkspaceOpen
    ? THREAD_JUMP_DEFINITIONS
    : WORKSPACE_DEFINITIONS;
  const alternateEntries = definitionsToEntries(
    alternateDefinitions,
    options.keybindings,
    options.platform,
    alternateContext,
  );
  if (alternateEntries.length > 0) {
    sections.push({
      id: "alternate-context",
      title: options.context.terminalWorkspaceOpen
        ? m(msg("Outside workspace mode"))
        : m(msg("In workspace mode")),
      description: options.context.terminalWorkspaceOpen
        ? m(msg("Number-row jumps return when the terminal workspace is closed."))
        : m(msg("These bindings take over when the terminal switches into workspace mode.")),
      tone: "muted",
      entries: alternateEntries,
    });
  }

  const projectScriptEntries = options.projectScripts
    .map<ShortcutSheetEntry | null>((script) => {
      const command = commandForProjectScript(script.id);
      const binding = resolveKeybindingForCommand(options.keybindings, command, {
        platform: options.platform,
      });
      if (!binding) return null;
      return {
        id: script.id,
        command,
        binding,
        label: script.runOnWorktreeCreate
          ? m(msg("{name} setup script", { name: script.name }))
          : script.name,
        description: script.runOnWorktreeCreate
          ? m(msg("Run the project setup script directly from the keyboard."))
          : m(msg("Run this project script without opening the scripts menu.")),
        shortcutLabel: formatShortcutLabel(binding.shortcut, options.platform),
      };
    })
    .filter((entry): entry is ShortcutSheetEntry => entry !== null);

  if (projectScriptEntries.length > 0) {
    sections.push({
      id: "project-scripts",
      title: m(msg("Project scripts")),
      description: m(msg("Custom shortcuts defined for the active project's scripts.")),
      entries: projectScriptEntries,
    });
  }

  if (!currentEntries.some((entry) => entry.command === EFFORT_CYCLE_DEFINITION.command)) {
    const composerEntries = definitionsToEntries(
      [EFFORT_CYCLE_DEFINITION],
      options.keybindings,
      options.platform,
      { ...options.context, composerFocus: true, terminalFocus: false },
    );
    if (composerEntries.length > 0) {
      sections.push({
        id: "composer-context",
        title: m(msg("In composer")),
        description: m(msg("Available while the prompt composer or its effort picker has focus.")),
        tone: "muted",
        entries: composerEntries,
      });
    }
  }

  return sections;
}

// Match a single entry against a free-text query on the human-readable label, the
// description, and the rendered shortcut label, so a user can search by action name
// ("terminal"), intent ("split"), or even the key combo itself ("⌘N" / "ctrl+n").
function shortcutSheetEntryMatchesQuery(entry: ShortcutSheetEntry, needle: string): boolean {
  return (
    entry.label.toLowerCase().includes(needle) ||
    entry.description.toLowerCase().includes(needle) ||
    entry.shortcutLabel.toLowerCase().includes(needle)
  );
}

// Filter each section's entries against a free-text query, dropping sections that end up
// empty. Shared by the keyboard-shortcuts dialog (Mod+/) and the settings reference panel
// so the two surfaces search identically.
export function filterShortcutSheetSections(
  sections: ShortcutSheetSection[],
  query: string,
): ShortcutSheetSection[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length === 0) return sections;
  return sections
    .map((section) => ({
      ...section,
      entries: section.entries.filter((entry) => shortcutSheetEntryMatchesQuery(entry, trimmed)),
    }))
    .filter((section) => section.entries.length > 0);
}
