import {
  PROVIDER_DISPLAY_NAMES,
  THREAD_GOAL_MAX_CHARS,
  type GitBranch,
  type ProviderInteractionMode,
  type ProviderKind,
} from "@moss/contracts";
import { DEFAULT_PROVIDER_ORDER } from "./providerOrdering";
import {
  BUILT_IN_COMPOSER_SLASH_COMMANDS,
  isBuiltInComposerSlashCommandName,
  normalizeComposerSlashCommandName,
  type BuiltInComposerSlashCommand,
} from "@moss/shared/composerSlashCommands";
import {
  rankProviderDiscoveryItems,
  type ProviderDiscoverySearchField,
} from "./lib/providerDiscovery";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export { BUILT_IN_COMPOSER_SLASH_COMMANDS };

export type ComposerSlashCommand = BuiltInComposerSlashCommand;

export interface ComposerSlashCommandDefinition {
  command: ComposerSlashCommand;
  label: `/${ComposerSlashCommand}`;
  description: string;
  source: "app" | "shared";
}

export interface ComposerSlashInvocation {
  command: ComposerSlashCommand;
  args: string;
}

export type FastSlashCommandAction = "toggle" | "on" | "off" | "status" | "invalid";
export type ForkSlashCommandTarget = "local" | "worktree";
export type GoalSlashCommandAction =
  | { readonly action: "show" }
  | { readonly action: "clear" }
  | { readonly action: "pause" }
  | { readonly action: "resume" }
  | { readonly action: "edit" }
  | { readonly action: "set"; readonly goal: string }
  | { readonly action: "too-long" };

const CLAUDE_NATIVE_COMMAND_ALIASES: Record<string, readonly string[]> = {
  clear: ["reset", "new"],
  config: ["settings"],
  desktop: ["app"],
  exit: ["quit"],
  feedback: ["bug"],
  mobile: ["ios", "android"],
  permissions: ["allowed-tools"],
  "remote-control": ["rc"],
  resume: ["continue"],
};

function getProviderNativeSlashCommandAliases(
  provider: ProviderKind,
  command: string,
): readonly string[] {
  const normalizedCommand = normalizeComposerSlashCommandName(command);
  if (provider !== "claudeAgent") {
    return [];
  }
  return CLAUDE_NATIVE_COMMAND_ALIASES[normalizedCommand] ?? [];
}

function expandProviderNativeSlashCommandNames(
  provider: ProviderKind,
  commandNames: ReadonlyArray<string>,
): string[] {
  const expandedNames = new Set<string>();
  for (const commandName of commandNames) {
    const normalizedCommandName = normalizeComposerSlashCommandName(commandName);
    if (!normalizedCommandName) {
      continue;
    }
    expandedNames.add(normalizedCommandName);
    for (const alias of getProviderNativeSlashCommandAliases(provider, normalizedCommandName)) {
      expandedNames.add(alias);
    }
  }
  return [...expandedNames];
}

/**
 * Providers where app-owned /review (target picker + structured prompt) must
 * win over listing a native "review" command. OpenCode exposes /review in its
 * command list but does not honor bare `/review` text turns (#218).
 */
export function providerUsesAppOwnedReviewSlashCommand(provider: ProviderKind): boolean {
  return provider === "codex" || provider === "opencode";
}

function shouldKeepBuiltInSlashCommandDespiteNativeCollision(
  provider: ProviderKind,
  command: ComposerSlashCommand,
): boolean {
  return (
    command === "debug" ||
    command === "default" ||
    command === "automation" ||
    command === "computer-use" ||
    command === "export" ||
    command === "feedback" ||
    command === "import" ||
    // /fork is app-owned everywhere: it creates a Moss thread with fork
    // lineage (native session forking per provider), which a provider-native
    // "fork" text command cannot do.
    command === "fork" ||
    command === "goal" ||
    command === "rename" ||
    (providerUsesAppOwnedReviewSlashCommand(provider) && command === "review")
  );
}

export function shouldHideProviderNativeCommandFromComposerMenu(
  provider: ProviderKind,
  command: string,
  options: { readonly availableAppCommands?: ReadonlySet<string> } = {},
): boolean {
  const normalizedCommand = normalizeComposerSlashCommandName(command);
  const appCommandIsAvailable = options.availableAppCommands?.has(normalizedCommand) ?? true;
  return (
    normalizedCommand === "automation" ||
    normalizedCommand === "computer-use" ||
    normalizedCommand === "debug" ||
    normalizedCommand === "default" ||
    (normalizedCommand === "export" && appCommandIsAvailable) ||
    (normalizedCommand === "feedback" && appCommandIsAvailable) ||
    (normalizedCommand === "import" && appCommandIsAvailable) ||
    (normalizedCommand === "computer-use" && appCommandIsAvailable) ||
    (normalizedCommand === "fork" && appCommandIsAvailable) ||
    (normalizedCommand === "goal" && appCommandIsAvailable) ||
    (normalizedCommand === "rename" && appCommandIsAvailable) ||
    (providerUsesAppOwnedReviewSlashCommand(provider) && normalizedCommand === "review")
  );
}

/**
 * True when a discovered native "review" command should be sent as plain
 * `/review` text. Codex/OpenCode use the app review UX instead (#218).
 */
export function providerSupportsTextNativeReviewCommand(
  provider: ProviderKind,
  nativeCommandNames: ReadonlyArray<{ readonly name: string } | string>,
): boolean {
  if (providerUsesAppOwnedReviewSlashCommand(provider)) {
    return false;
  }
  return nativeCommandNames.some((command) => {
    const name = typeof command === "string" ? command : command.name;
    return name.trim().toLowerCase() === "review";
  });
}

export function getProviderNativeSlashCommandSearchTerms(
  provider: ProviderKind,
  command: string,
): readonly string[] {
  const normalizedCommand = normalizeComposerSlashCommandName(command);
  return [normalizedCommand, ...getProviderNativeSlashCommandAliases(provider, normalizedCommand)];
}

const COMPOSER_SLASH_COMMAND_DEFINITIONS: Record<
  ComposerSlashCommand,
  ComposerSlashCommandDefinition
> = {
  clear: {
    command: "clear",
    label: "/clear",
    description: m(msg("Start a fresh thread and clear the current conversation context")),
    source: "shared",
  },
  compact: {
    command: "compact",
    label: "/compact",
    description: m(msg("Compact the current thread context to free space")),
    source: "app",
  },
  model: {
    command: "model",
    label: "/model",
    description: m(msg("Switch response model for this thread")),
    source: "shared",
  },
  plan: {
    command: "plan",
    label: "/plan",
    description: m(msg("Switch this thread into plan mode")),
    source: "app",
  },
  debug: {
    command: "debug",
    label: "/debug",
    description: m(msg("Switch this thread into evidence-first debug mode")),
    source: "app",
  },
  default: {
    command: "default",
    label: "/default",
    description: m(msg("Switch this thread back to normal chat mode")),
    source: "app",
  },
  review: {
    command: "review",
    label: "/review",
    description: m(msg("Start a code review for current changes")),
    source: "app",
  },
  fork: {
    command: "fork",
    label: "/fork",
    description: m(msg("Fork this thread into local or a new worktree")),
    source: "app",
  },
  side: {
    command: "side",
    label: "/side",
    description: m(msg("Open a guarded Side from this thread, optionally on another provider")),
    source: "app",
  },
  status: {
    command: "status",
    label: "/status",
    description: m(msg("Show context usage and rate-limit status")),
    source: "app",
  },
  subagents: {
    command: "subagents",
    label: "/subagents",
    description: m(msg("Insert a prompt that asks the assistant to delegate work")),
    source: "app",
  },
  "computer-use": {
    command: "computer-use",
    label: "/computer-use",
    description: m(msg("Use Moss Computer for this request only")),
    source: "app",
  },
  fast: {
    command: "fast",
    label: "/fast",
    description: m(msg("Turn fast mode on or off for this thread")),
    source: "app",
  },
  export: {
    command: "export",
    label: "/export",
    description: m(msg("Download this thread as a ZIP archive (thread.json + transcript.md)")),
    source: "app",
  },
  goal: {
    command: "goal",
    label: "/goal",
    description: m(msg("Set, edit, pause, resume, or clear this thread's persistent goal")),
    source: "app",
  },
  rename: {
    command: "rename",
    label: "/rename",
    description: m(msg("Regenerate this thread title, or set an exact title")),
    source: "app",
  },
  feedback: {
    command: "feedback",
    label: "/feedback",
    description: m(msg("Send feedback to the Moss team")),
    source: "app",
  },
  import: {
    command: "import",
    label: "/import",
    description: m(msg("Import skills, settings, and recent chats from Claude Code or Cursor")),
    source: "app",
  },
  automation: {
    command: "automation",
    label: "/automation",
    description: m(msg("Create a scheduled automation from this prompt")),
    source: "app",
  },
};

export function isBuiltInComposerSlashCommand(value: string): value is ComposerSlashCommand {
  return isBuiltInComposerSlashCommandName(value);
}

export function parseComposerSlashInvocation(text: string): ComposerSlashInvocation | null {
  return parseComposerSlashInvocationForCommands(text, BUILT_IN_COMPOSER_SLASH_COMMANDS);
}

export function parseComposerSlashInvocationForCommands(
  text: string,
  commands: ReadonlyArray<ComposerSlashCommand>,
): ComposerSlashInvocation | null {
  const match = /^\/([a-z-]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) {
    return null;
  }
  const command = normalizeComposerSlashCommandName(match[1] ?? "");
  if (!command || !commands.includes(command as ComposerSlashCommand)) {
    return null;
  }
  return {
    command: command as ComposerSlashCommand,
    args: (match[2] ?? "").trim(),
  };
}

export function getComposerSlashCommandDefinition(
  command: ComposerSlashCommand,
): ComposerSlashCommandDefinition {
  return COMPOSER_SLASH_COMMAND_DEFINITIONS[command];
}

/**
 * The fields `/` search scores a Moss command on. They use the same scale as provider commands
 * and skills, so the composer can rank every source in one list.
 */
export function composerSlashCommandSearchFields(
  command: ComposerSlashCommand,
): ProviderDiscoverySearchField[] {
  const definition = COMPOSER_SLASH_COMMAND_DEFINITIONS[command];
  return [
    { value: command },
    { value: definition.label.slice(1) },
    { value: definition.description, weight: 200 },
  ];
}

export function filterComposerSlashCommands(
  query: string,
  commands: ReadonlyArray<ComposerSlashCommand> = BUILT_IN_COMPOSER_SLASH_COMMANDS,
): ComposerSlashCommandDefinition[] {
  return rankProviderDiscoveryItems(commands, query, composerSlashCommandSearchFields).map(
    getComposerSlashCommandDefinition,
  );
}

function hasMeaningfulComposerText(prompt: string): boolean {
  return prompt.trim().length > 0;
}

export function canOfferForkSlashCommand(input: {
  prompt: string;
  imageCount: number;
  terminalContextCount: number;
  selectedSkillCount: number;
  selectedMentionCount: number;
  interactionMode: ProviderInteractionMode;
}): boolean {
  return (
    !hasMeaningfulComposerText(input.prompt) &&
    input.imageCount === 0 &&
    input.terminalContextCount === 0 &&
    input.selectedSkillCount === 0 &&
    input.selectedMentionCount === 0 &&
    input.interactionMode === "default"
  );
}

// Structural Side availability: attachments/mode/thread kind. Prompt emptiness is only
// required when offering `/side` in the composer menu — executing `/side <provider>
// [prompt]` intentionally carries args in the composer text.
export function canExecuteSideSlashCommand(input: {
  imageCount: number;
  terminalContextCount: number;
  selectedSkillCount: number;
  selectedMentionCount: number;
  interactionMode: ProviderInteractionMode;
  isSidechat: boolean;
}): boolean {
  return (
    input.imageCount === 0 &&
    input.terminalContextCount === 0 &&
    input.selectedSkillCount === 0 &&
    input.selectedMentionCount === 0 &&
    input.interactionMode === "default" &&
    !input.isSidechat
  );
}

export function canOfferSideSlashCommand(input: {
  prompt: string;
  imageCount: number;
  terminalContextCount: number;
  selectedSkillCount: number;
  selectedMentionCount: number;
  interactionMode: ProviderInteractionMode;
  isSidechat: boolean;
}): boolean {
  return (
    !hasMeaningfulComposerText(input.prompt) &&
    canExecuteSideSlashCommand({
      imageCount: input.imageCount,
      terminalContextCount: input.terminalContextCount,
      selectedSkillCount: input.selectedSkillCount,
      selectedMentionCount: input.selectedMentionCount,
      interactionMode: input.interactionMode,
      isSidechat: input.isSidechat,
    })
  );
}

export function canOfferReviewSlashCommand(input: {
  prompt: string;
  imageCount: number;
  terminalContextCount: number;
  selectedSkillCount: number;
  selectedMentionCount: number;
}): boolean {
  return (
    !hasMeaningfulComposerText(input.prompt) &&
    input.imageCount === 0 &&
    input.terminalContextCount === 0 &&
    input.selectedSkillCount === 0 &&
    input.selectedMentionCount === 0
  );
}

export function buildSubagentsPrompt(existingPrompt: string): string {
  const cannedPrompt =
    "Run subagents for different tasks. Delegate distinct work in parallel when helpful and then synthesize the results.";
  const trimmedPrompt = existingPrompt.trim();
  return trimmedPrompt.length > 0 ? `${trimmedPrompt}\n\n${cannedPrompt}` : cannedPrompt;
}

export function buildReviewPrompt(input: { target: "changes" | "base-branch" }): string {
  const baseInstruction =
    "Review the local code changes for bugs, risks, behavioural regressions, and missing tests. Findings first, ordered by severity.";
  if (input.target === "base-branch") {
    // oxlint-disable-next-line moss/no-untranslated-copy -- sent to the agent as written
    return `${baseInstruction}\nFocus on the current branch diff against its base branch.`;
  }
  // oxlint-disable-next-line moss/no-untranslated-copy -- sent to the agent as written
  return `${baseInstruction}\nFocus on the current uncommitted changes.`;
}

export function parseFastSlashCommandAction(text: string): FastSlashCommandAction | null {
  const invocation = parseComposerSlashInvocation(text);
  if (!invocation || invocation.command !== "fast") {
    return null;
  }
  const arg = invocation.args.toLowerCase();
  if (!arg) {
    return "toggle";
  }
  if (arg === "on") {
    return "on";
  }
  if (arg === "off") {
    return "off";
  }
  if (arg === "status") {
    return "status";
  }
  return "invalid";
}

export type ComputerUseSlashCommandAction = "on" | "off" | "status" | "invalid";

/** Parse `/computer-use` args. Bare command means enable (`on`). */
export function parseComputerUseSlashAction(args: string): ComputerUseSlashCommandAction {
  const arg = args.trim().toLowerCase();
  if (!arg) return "on";
  if (arg === "on") return "on";
  if (arg === "off") return "off";
  if (arg === "status") return "status";
  return "invalid";
}

/** Host provision summaries that mean macOS privacy grants are still missing. */
export function looksLikeComputerPermissionsBlocked(summary: string): boolean {
  const text = summary.toLowerCase();
  if (text.includes("is ready")) return false;
  return (
    text.includes("waiting for desktop permissions") ||
    text.includes("accessibility") ||
    text.includes("screen recording") ||
    text.includes("needs permission")
  );
}

export function summarizeComputerControlToast(input: {
  readonly enabled: boolean;
  readonly availabilityKind: string;
  readonly backend?: string | undefined;
  readonly inputCapable: boolean;
  readonly captureCapable: boolean;
  readonly provisionSummary?: string | undefined;
}): string {
  const backend =
    input.backend && input.backend.trim().length > 0 ? input.backend : input.availabilityKind;
  const caps = [
    input.inputCapable ? "input ready" : "input unavailable",
    input.captureCapable ? "capture ready" : "capture unavailable",
  ].join(", ");
  const base = input.enabled
    ? `Computer control enabled for this chat (${backend}; ${caps}).`
    : `Computer control is off for this chat (${backend}; ${caps}).`;
  if (input.provisionSummary && input.provisionSummary.trim().length > 0) {
    return `${base} ${input.provisionSummary.trim()}`;
  }
  return base;
}

/** Prefilled objectives are literal even when they match a `/goal` control word. */
export function buildGoalSlashCommandPrompt(goal: string): string {
  return `/goal -- ${goal.trim()}`;
}

export function parseGoalSlashCommandArgs(args: string): GoalSlashCommandAction {
  const trimmed = args.trim();
  const literal = /^--(?:\s|$)/.test(trimmed);
  const goal = literal ? trimmed.slice(2).trim() : trimmed;
  if (!goal) {
    return { action: "show" };
  }
  if (!literal) {
    const control = goal.toLowerCase();
    if (control === "clear") {
      return { action: "clear" };
    }
    if (control === "pause" || control === "resume" || control === "edit") {
      return { action: control };
    }
  }
  if (goal.length > THREAD_GOAL_MAX_CHARS) {
    return { action: "too-long" };
  }
  return { action: "set", goal };
}

export function resolveComposerSlashRootBranch(input: {
  branches: ReadonlyArray<GitBranch> | null | undefined;
  activeProjectCwd: string | null | undefined;
  activeThreadBranch: string | null | undefined;
}): string | null {
  return (
    input.branches?.find(
      (branch) =>
        branch.current === true &&
        (branch.worktreePath === null ||
          branch.worktreePath === undefined ||
          branch.worktreePath === input.activeProjectCwd),
    )?.name ??
    input.branches?.find((branch) => branch.current === true)?.name ??
    input.activeThreadBranch ??
    null
  );
}

export function getAvailableComposerSlashCommands(input: {
  provider: ProviderKind;
  supportsFastSlashCommand: boolean;
  canOfferCompactCommand: boolean;
  canOfferReviewCommand: boolean;
  canOfferForkCommand: boolean;
  canOfferSideCommand: boolean;
  canOfferExportCommand: boolean;
  providerNativeCommandNames?: ReadonlyArray<string>;
}): ComposerSlashCommand[] {
  const collidingNativeCommandNames = new Set<ComposerSlashCommand>(
    expandProviderNativeSlashCommandNames(
      input.provider,
      input.providerNativeCommandNames ?? [],
    ).filter(
      (name): name is ComposerSlashCommand =>
        isBuiltInComposerSlashCommand(name) &&
        !shouldKeepBuiltInSlashCommandDespiteNativeCollision(input.provider, name),
    ),
  );

  const availableCommands: ComposerSlashCommand[] =
    input.provider !== "claudeAgent"
      ? [
          "clear",
          ...(input.canOfferCompactCommand ? (["compact"] as const) : []),
          "model",
          ...(input.supportsFastSlashCommand ? (["fast"] as const) : []),
          "plan",
          "debug",
          "default",
          ...(input.canOfferReviewCommand ? (["review"] as const) : []),
          ...(input.canOfferForkCommand ? (["fork"] as const) : []),
          ...(input.canOfferSideCommand ? (["side"] as const) : []),
          "status",
          "subagents",
          ...(input.canOfferExportCommand ? (["export"] as const) : []),
          "goal",
          "rename",
          "feedback",
          "import",
          "computer-use",
          "automation",
        ]
      : [
          // Claude owns most slash-command UX natively; sidechat remains app-level because it
          // creates a Moss split/context clone before the provider sees the first turn.
          // /fork is app-level for the same reason — it creates a Moss thread with fork
          // lineage (native session forking under the hood), not a provider text command.
          // /export is app-level too — Moss owns the thread transcript, so the download
          // happens in the app rather than being forwarded to Claude's native /export.
          ...(input.canOfferForkCommand ? (["fork"] as const) : []),
          ...(input.canOfferSideCommand ? (["side"] as const) : []),
          ...(input.canOfferExportCommand ? (["export"] as const) : []),
          "goal",
          "rename",
          "debug",
          "default",
          "feedback",
          "import",
          "computer-use",
          "automation",
        ];
  return availableCommands.filter((command) => !collidingNativeCommandNames.has(command));
}

export function hasProviderNativeSlashCommand(
  provider: ProviderKind,
  commandNames: ReadonlyArray<string>,
  command: string,
): boolean {
  const normalizedCommand = normalizeComposerSlashCommandName(command);
  return expandProviderNativeSlashCommandNames(provider, commandNames).includes(normalizedCommand);
}

export function buildSlashReviewComposerPrompt(args: string): string {
  const trimmedArgs = args.trim();
  const normalizedArgs = trimmedArgs.toLowerCase();
  const reviewTarget =
    normalizedArgs === "base" || normalizedArgs.startsWith("base ") ? "base-branch" : "changes";
  const basePrompt = buildReviewPrompt({ target: reviewTarget });
  if (!trimmedArgs) {
    return basePrompt;
  }
  if (reviewTarget === "base-branch") {
    const baseBranchHint = trimmedArgs.replace(/^base\b/i, "").trim();
    return baseBranchHint.length > 0
      ? // oxlint-disable-next-line moss/no-untranslated-copy -- sent to the agent as written
        `${basePrompt}\nUse ${baseBranchHint} as the base branch if needed.`
      : basePrompt;
  }
  // oxlint-disable-next-line moss/no-untranslated-copy -- sent to the agent as written
  return `${basePrompt}\nFocus especially on: ${trimmedArgs}`;
}

export interface SideSlashCommandArgs {
  targetProvider: ProviderKind | null;
  prompt: string;
  unavailableProvider: ProviderKind | null;
}

function matchSideProviderToken(token: string): ProviderKind | null {
  const normalized = token.toLowerCase();
  return (
    DEFAULT_PROVIDER_ORDER.find(
      (provider) =>
        provider.toLowerCase() === normalized ||
        PROVIDER_DISPLAY_NAMES[provider].toLowerCase() === normalized,
    ) ?? null
  );
}

// `/side [provider] [prompt]`: an optional leading provider token (kind or
// display name) starts the sidechat on that provider.
export function parseSideSlashCommandArgs(
  args: string,
  input: {
    currentProvider: ProviderKind;
    availableTargetProviders: ReadonlyArray<ProviderKind>;
  },
): SideSlashCommandArgs {
  const trimmedArgs = args.trim();
  const firstToken = trimmedArgs.split(/\s+/, 1)[0] ?? "";
  const matchedProvider = firstToken.length > 0 ? matchSideProviderToken(firstToken) : null;
  if (!matchedProvider) {
    return { targetProvider: null, prompt: trimmedArgs, unavailableProvider: null };
  }
  const prompt = trimmedArgs.slice(firstToken.length).trim();
  if (matchedProvider === input.currentProvider) {
    return { targetProvider: null, prompt, unavailableProvider: null };
  }
  if (!input.availableTargetProviders.includes(matchedProvider)) {
    return { targetProvider: null, prompt, unavailableProvider: matchedProvider };
  }
  return { targetProvider: matchedProvider, prompt, unavailableProvider: null };
}

// `/fork` optionally accepts only an explicit target shorthand like `/fork local`.
export function parseForkSlashCommandArgs(args: string): {
  target: ForkSlashCommandTarget | null;
  invalid: boolean;
} {
  const trimmedArgs = args.trim();
  if (!trimmedArgs) {
    return { target: null, invalid: false };
  }

  const match = /^(local|worktree)$/i.exec(trimmedArgs);
  if (!match) {
    return { target: null, invalid: true };
  }

  return {
    target: match[1]!.toLowerCase() as ForkSlashCommandTarget,
    invalid: false,
  };
}
