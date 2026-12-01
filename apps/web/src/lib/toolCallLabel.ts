// FILE: toolCallLabel.ts
// Purpose: Normalizes generic tool-call titles and humanizes command executions for timeline rows.
// Layer: UI utility
// Exports: deriveReadableToolTitle, deriveReadableCommandDisplay, deriveFriendlyCommandTarget, command icon classifiers, deriveInlineCommandCall, deriveLiteralCommand, deriveCommandReadTargets, normalizeCompactToolLabel, isGenericToolTitle, extractWebFetchUrl
// Depends on: @moss/contracts tool lifecycle item types

import {
  AGENT_FEEDBACK_TOOL_NAME,
  DEVS_REPORT_DRAFT_TOOL_NAME,
  type ToolLifecycleItemType,
} from "@moss/contracts";
import {
  isMossAppsServer,
  MOSS_APPS_DISPLAY_NAME,
  mossAppsToolAction,
} from "@moss/shared/mossAppsPresentation";
import { COMPUTER_TOOL_TITLES, computerToolName } from "./computerToolPresentation";
import { normalizeCompactToolLabel } from "@moss/shared/toolCallGroup";
import type { MossLocaleCode } from "~/uiLocale";
import { deriveCommandReadTargets } from "@moss/shared/shellCommandShape";
import {
  MOSS_MCP_TOOL_PRESENTATIONS,
  type MossMcpToolStatus,
  type MossMcpToolTitleInput,
  deriveMossMcpToolTitle,
  mossToolApprovalAction,
  normalizeMossMcpIdentifier,
  resolveMossBrowserToolName,
  resolveMossMcpToolPresentation,
} from "@moss/shared/mossToolPresentation";
import { msg } from "gt-react";
import { m, translateMessage } from "~/i18n/catalog";
import { MOSS_TOOL_APPROVAL_ACTIONS, MOSS_TOOL_HEADINGS } from "./mossToolCopy";

// Shared with the phone (packages/shared/src/commandDisplay.ts).
export {
  deriveFriendlyCommandTarget,
  deriveInlineCommandCall,
  deriveLiteralCommand,
  deriveReadableCommandDisplay,
  describeSearchToolTarget,
  type ReadableCommandDisplay,
} from "@moss/shared/commandDisplay";
import {
  deriveFriendlyCommandTarget,
  deriveLiteralCommand,
  deriveReadableCommandDisplay,
  describeSearchToolTarget,
} from "@moss/shared/commandDisplay";
/** The phone's shared command words exist in English and Chinese; other languages localize the English heading. */
export function sharedCommandLocale(locale: MossLocaleCode): "en" | "zh-CN" {
  return locale === "zh-CN" ? "zh-CN" : "en";
}
// Shared with the phone (packages/shared/src/toolCallGroup.ts).
export { extractWebFetchUrl, normalizeCompactToolLabel } from "@moss/shared/toolCallGroup";
export {
  deriveCommandReadTargets,
  resolveCommandVisualKind,
  unwrapWindowsShellCommand,
  type CommandVisualKind,
} from "@moss/shared/shellCommandShape";
export {
  deriveMossMcpToolTitle,
  isMossMediaJobToolCall,
  isMossUserAnswerToolCall,
  type MossMcpToolStatus,
  type MossMcpToolTitleInput,
} from "@moss/shared/mossToolPresentation";

// Keyed by the shared English action labels.
const MOSS_APPS_ACTIONS: Readonly<Record<string, string>> = {
  "Find app actions": msg("Find app actions"),
  "Read app action details": msg("Read app action details"),
  "Run app actions": msg("Run app actions"),
  "Check app connections": msg("Check app connections"),
  "Use the app workbench": msg("Use the app workbench"),
  "Run an app workbench command": msg("Run an app workbench command"),
};

const TOOL_HEADINGS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    Read: msg("Read", { $context: "tool row heading" }),
    Reading: msg("Reading", { $context: "tool row heading" }),
    Edited: msg("Edited", { $context: "tool row heading" }),
    Editing: msg("Editing", { $context: "tool row heading" }),
    Deleting: msg("Deleting", { $context: "tool row heading" }),
    Deleted: msg("Deleted", { $context: "tool row heading" }),
    Search: msg("Search", { $context: "tool row heading" }),
    "Searched the web": msg("Searched the web", { $context: "tool row heading" }),
    "Generated image": msg("Generated image", { $context: "tool row heading" }),
    "Viewed image": msg("Viewed image", { $context: "tool row heading" }),
    "Agent task": msg("Agent task", { $context: "tool row heading" }),
    Searching: msg("Searching", { $context: "tool row heading" }),
    Searched: msg("Searched", { $context: "tool row heading" }),
    Listing: msg("Listing", { $context: "tool row heading" }),
    Listed: msg("Listed", { $context: "tool row heading" }),
    Finding: msg("Finding", { $context: "tool row heading" }),
    Found: msg("Found", { $context: "tool row heading" }),
    Creating: msg("Creating", { $context: "tool row heading" }),
    Created: msg("Created", { $context: "tool row heading" }),
    Removing: msg("Removing", { $context: "tool row heading" }),
    Removed: msg("Removed", { $context: "tool row heading" }),
    Copying: msg("Copying", { $context: "tool row heading" }),
    Copied: msg("Copied", { $context: "tool row heading" }),
    Moving: msg("Moving", { $context: "tool row heading" }),
    Moved: msg("Moved", { $context: "tool row heading" }),
    Checking: msg("Checking", { $context: "tool row heading" }),
    Checked: msg("Checked", { $context: "tool row heading" }),
    Comparing: msg("Comparing", { $context: "tool row heading" }),
    Compared: msg("Compared", { $context: "tool row heading" }),
    Inspecting: msg("Inspecting", { $context: "tool row heading" }),
    Inspected: msg("Inspected", { $context: "tool row heading" }),
    Reviewing: msg("Reviewing", { $context: "tool row heading" }),
    Reviewed: msg("Reviewed", { $context: "tool row heading" }),
    Staging: msg("Staging", { $context: "tool row heading" }),
    Staged: msg("Staged", { $context: "tool row heading" }),
    Committing: msg("Committing", { $context: "tool row heading" }),
    Committed: msg("Committed", { $context: "tool row heading" }),
    Pushing: msg("Pushing", { $context: "tool row heading" }),
    Pushed: msg("Pushed", { $context: "tool row heading" }),
    Pulling: msg("Pulling", { $context: "tool row heading" }),
    Pulled: msg("Pulled", { $context: "tool row heading" }),
    "Switching to": msg("Switching to", { $context: "tool row heading" }),
    "Switched to": msg("Switched to", { $context: "tool row heading" }),
    Running: msg("Running", { $context: "tool row heading" }),
    Ran: msg("Ran", { $context: "tool row heading" }),
    "Search tools:": msg("Search tools:", { $context: "tool row heading" }),
    "Loading tools": msg("Loading tools", { $context: "tool row heading" }),
    "Loaded tools": msg("Loaded tools", { $context: "tool row heading" }),
    "Running code": msg("Running code", { $context: "tool row heading" }),
    "Ran code": msg("Ran code", { $context: "tool row heading" }),
  }),
);

const MOSS_APPS_HEADING_PREFIX = `${MOSS_APPS_DISPLAY_NAME}: `;

/** Claude's `ToolSearch` (deferred tools loaded on demand) reads like Claude: "Loaded tools". */
export function deriveToolSearchTitle(
  toolName: string | null | undefined,
  isRunning: boolean,
): string | null {
  if (toolName?.trim() !== "ToolSearch") return null;
  return isRunning ? m(msg("Loading tools")) : m(msg("Loaded tools"));
}

export function localizeToolHeading(value: string, locale: MossLocaleCode): string {
  const heading = TOOL_HEADINGS.get(value);
  if (heading !== undefined) return translateMessage(locale, heading);
  if (value.startsWith(MOSS_APPS_HEADING_PREFIX)) {
    const action = MOSS_APPS_ACTIONS[value.slice(MOSS_APPS_HEADING_PREFIX.length)];
    if (action !== undefined) {
      return m(
        msg("Moss Apps: {action}", { $locale: locale, action: m(action, { $locale: locale }) }),
      );
    }
  }
  if (MOSS_TOOL_HEADINGS.has(value)) return translateMessage(locale, value);
  if (/^Moss is handling .+$/u.test(value)) return m(msg("Using a Moss tool"), { $locale: locale });
  if (/^Moss handled .+$/u.test(value)) return m(msg("Used a Moss tool"), { $locale: locale });
  if (/^Moss couldn't handle .+$/u.test(value)) {
    return m(msg("Moss tool didn't finish"), { $locale: locale });
  }
  return value;
}

/** What a Moss tool will do ("opening Canvas"), for its approval question, in the UI language. */
export function localizeMossToolApprovalAction(
  toolName: string,
  locale: MossLocaleCode,
): string | null {
  const action = mossToolApprovalAction(toolName, "en");
  if (action === null) return null;
  return MOSS_TOOL_APPROVAL_ACTIONS.has(action) ? translateMessage(locale, action) : action;
}

/** What a Moss Apps tool does ("Run app actions"), in the UI language. */
export function localizeMossAppsToolAction(tool: string, locale: MossLocaleCode): string {
  const action = mossAppsToolAction(tool);
  const known = MOSS_APPS_ACTIONS[action];
  return known === undefined ? action : m(known, { $locale: locale });
}

// Canonical form for comparing tool display strings (heading vs preview vs
// label): ignores case, whitespace runs, and trailing status words so dedup
// decisions behave identically in the work-log builder and the timeline rows.
export function normalizeToolTextForComparison(value: string | undefined): string {
  return normalizeCompactToolLabel(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

// Moss Apps rows say what each backend meta-tool does instead of its branded name.
function mossAppsToolLabel(server: string | undefined, tool: string): string | null {
  return isMossAppsServer(server) ? mossAppsToolAction(tool) : null;
}

/**
 * The server and tool behind an MCP approval. Claude names the tool
 * `mcp__<server>__<tool>`; Codex reports the server beside a bare tool name.
 */
export function resolveMcpApprovalTool(input: {
  readonly serverName?: string | undefined;
  readonly toolName?: string | undefined;
}): { readonly server: string | null; readonly tool: string | null } {
  const toolName = input.toolName?.trim() ?? "";
  if (toolName.startsWith("mcp__")) {
    const [, server, ...rest] = toolName.split("__");
    const tool = rest.join("__").trim();
    if (server?.trim() && tool) return { server: server.trim(), tool };
  }
  return {
    server: input.serverName?.trim() || null,
    tool: toolName || null,
  };
}

// Turns internal MCP identifiers into readable inline labels for timeline rows.
function humanizeMcpToolIdentifier(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith("mcp__")) {
    return null;
  }

  const [, server, ...rest] = trimmed.split("__");
  return humanizeMcpServerTool(server ?? "", rest.join("__"));
}

/**
 * Claude's Code-tab label for an MCP call: "{server}: {tool}". The server keeps the name it
 * was configured with (the widget header says the same); the tool name becomes words,
 * underscores to spaces, lower-case first unless the first word is cased on purpose.
 */
function humanizeMcpServerTool(server: string, tool: string): string | null {
  const serverLabel = mcpServerLabel(server);
  const toolLabel = mossAppsToolLabel(server, tool) ?? mcpToolWords(tool);
  if (!serverLabel || !toolLabel) {
    return null;
  }
  return `${serverLabel}: ${toolLabel}`;
}

function mcpServerLabel(server: string): string {
  const trimmed = server.trim();
  if (isMossAppsServer(trimmed)) return MOSS_APPS_DISPLAY_NAME;
  if (trimmed.toLowerCase() === "moss") return "Moss";
  // Built-in ids like `codex_apps` or `computer-use` read as words; a configured name stays.
  return /[_-]/u.test(trimmed) ? humanizeMcpToken(trimmed) : trimmed;
}

/** A word cased on purpose ("GitHub", "iOS"): an upper-case letter after the first. */
const casedOnPurpose = (word: string) => /\p{Lu}/u.test(word.slice(1));

/**
 * A tool name as words, the way Claude writes a tool title it has no declared title for:
 * `display_pdf`, `show-map`, `getIssue` and `GET_ISSUE` all split into words (`_ . -`, space,
 * else camel case), each word lower-case unless cased on purpose, the first letter capital
 * ("Display pdf"). A name that already has spaces is a title and stays as it is.
 */
export function mcpToolTitleFromName(tool: string): string {
  const name = tool.trim();
  if (!name || /\s/u.test(name)) return name;
  const source = /\p{Ll}/u.test(name) ? name : name.toLowerCase();
  const words = (/[_.:-]/u.test(source) ? source : source.replace(/([a-z0-9])([A-Z])/gu, "$1 $2"))
    .split(/[_.:\s-]+/u)
    .filter((word) => word !== "");
  const [first] = words;
  if (first === undefined) return name;
  const joined = words.map((word) => (casedOnPurpose(word) ? word : word.toLowerCase())).join(" ");
  return casedOnPurpose(first) ? joined : `${joined.charAt(0).toUpperCase()}${joined.slice(1)}`;
}

/** The tool part of a row label: the same words, lower-case first mid-sentence ("map: show map"). */
function mcpToolWords(tool: string): string {
  const title = mcpToolTitleFromName(tool);
  if (/\s/u.test(tool.trim()) || casedOnPurpose(title.split(" ")[0] ?? "")) return title;
  return `${title.charAt(0).toLowerCase()}${title.slice(1)}`;
}

export interface ReadableToolTitleInput {
  readonly title?: string | null;
  readonly fallbackLabel: string;
  readonly itemType?: ToolLifecycleItemType | undefined;
  readonly requestKind?:
    | "command"
    | "file-read"
    | "file-change"
    | "permissions"
    | "tool"
    | "computer-foreground"
    | undefined;
  readonly command?: string | null;
  readonly payload?: Record<string, unknown> | null;
  readonly isRunning?: boolean;
}

/**
 * An agent's tool-search step that looked for the Moss media tool (Grok's
 * `search_tool` before `use_tool`). It is plumbing for the same image call.
 */
export function isMossMediaToolSearch(input: {
  readonly toolName?: string | null | undefined;
  readonly title?: string | null | undefined;
  readonly label?: string | null | undefined;
  /** The searched words, when the row keeps them apart from its title. */
  readonly query?: string | null | undefined;
}): boolean {
  const names = [input.toolName, input.title, input.label, input.query].filter(
    (value): value is string => typeof value === "string",
  );
  return (
    names.some((value) => /^search[ _-]?tools?\b/iu.test(value.trim())) &&
    names.some((value) => /\bmoss[\s_-]+media\b/iu.test(value))
  );
}

/** True for `moss_report_friction` however a provider prefixes MCP names. */
export function isAgentFeedbackToolName(name: string | null | undefined): boolean {
  if (!name) return false;
  return name === AGENT_FEEDBACK_TOOL_NAME || name.endsWith(`__${AGENT_FEEDBACK_TOOL_NAME}`);
}

/** True for `moss_draft_devs_report` however a provider prefixes MCP names. */
export function isDevsReportDraftToolName(name: string | null | undefined): boolean {
  if (!name) return false;
  return name === DEVS_REPORT_DRAFT_TOOL_NAME || name.endsWith(`__${DEVS_REPORT_DRAFT_TOOL_NAME}`);
}

const TOOL_AREA_FALLBACKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^moss_pages_/u, msg("Pages")],
  [/^moss_canvas_/u, msg("Canvas")],
  [/^moss_media_/u, msg("Images and video")],
  [/^moss_kanban_/u, msg("Kanban")],
  [/^moss_.*automation/u, msg("Automations")],
  [/^moss_.*todo/u, msg("To-dos")],
  [/^moss_.*task/u, msg("Tasks")],
  [/^moss_.*thread/u, msg("Chats")],
  [/^moss_.*theme/u, msg("Theme")],
  [/^(?:moss_)?browser_/u, msg("Browser")],
  [/^(?:moss_)?computer_/u, msg("Computer use")],
];

/**
 * Plain-language label for a Moss tool name (e.g. `moss_pages_mutate` -> "Updating a page")
 * so Settings UI never exposes raw snake_case tool identifiers to ordinary users.
 */
export function localizeMossToolName(toolName: string, locale: MossLocaleCode): string {
  const trimmed = toolName.trim();
  if (!trimmed) return "";
  const bare = trimmed.replace(/^mcp__[^_]+__/u, "");
  const runningTitle = deriveMossMcpToolTitle({ toolName: bare, status: "running" });
  if (runningTitle && !runningTitle.startsWith("Moss is handling ")) {
    const label =
      localizeMossToolApprovalAction(bare, locale) ?? localizeToolHeading(runningTitle, locale);
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
  }
  if (/^(?:moss_apps_|COMPOSIO_)/u.test(bare)) {
    return localizeMossAppsToolAction(bare, locale);
  }
  for (const [pattern, label] of TOOL_AREA_FALLBACKS) {
    if (pattern.test(bare)) return m(label, { $locale: locale });
  }
  if (/^[a-z0-9_]+$/u.test(bare) && bare.includes("_")) {
    return bare.startsWith("moss_")
      ? m(msg("Moss tool"), { $locale: locale })
      : mcpToolTitleFromName(bare);
  }
  return bare;
}

export function isMossBrowserToolCall(input: MossMcpToolTitleInput): boolean {
  return resolveMossBrowserToolName([input.toolName, input.title, input.fallbackLabel]) !== null;
}

export function sanitizeMossMcpToolPreview(input: {
  readonly preview?: string | null | undefined;
  readonly heading: string;
  readonly status?: MossMcpToolStatus | undefined;
}): string | null {
  const preview = input.preview?.trim();
  if (!preview) return null;
  const previewTitle = deriveMossMcpToolTitle({ title: preview, status: input.status });
  if (
    previewTitle &&
    normalizeMossMcpIdentifier(previewTitle) === normalizeMossMcpIdentifier(input.heading)
  ) {
    return null;
  }
  return preview;
}

export function deriveReadableToolTitle(input: ReadableToolTitleInput): string | null {
  const normalizedTitle = normalizeCompactToolLabel(input.title ?? "");
  const normalizedFallback = normalizeCompactToolLabel(input.fallbackLabel);
  const fileChangeLike = input.requestKind === "file-change" || input.itemType === "file_change";

  // Native Codex uses progressive copy while a file edit is active and past
  // tense once the item settles. Providers sometimes send a generic title
  // (or the settled title from a replayed item), so normalize lifecycle-only
  // file-change titles from the actual activity state before the generic title
  // path can freeze the row at “Edited”. Per-file add/delete verbs remain
  // owned by TimelineWorkEntryRow, which has the typed change kind.
  if (fileChangeLike && isFileChangeLifecycleTitle(normalizedTitle)) {
    return deriveFileChangeLifecycleTitle(normalizedTitle, input.isRunning);
  }
  const commandLabel = input.command
    ? deriveReadableCommandDisplay(input.command, input.isRunning).verb
    : null;
  const commandLike = input.itemType === "command_execution" || input.requestKind === "command";

  // Derive a verbal label from requestKind when the title is generic
  const requestKindLabel = humanizeRequestKind(input.requestKind, input.itemType, input.isRunning);

  if (normalizedTitle.length > 0 && !isGenericToolTitle(normalizedTitle)) {
    return (input.itemType === "mcp_tool_call" || input.itemType === "dynamic_tool_call") &&
      /[_-]/.test(normalizedTitle)
      ? (normalizeToolDescriptor(normalizedTitle) ?? normalizedTitle)
      : normalizedTitle;
  }

  if (commandLike && commandLabel) {
    return commandLabel;
  }

  const descriptor = normalizeToolDescriptor(extractToolDescriptorFromPayload(input.payload));
  if (descriptor && !isGenericToolTitle(descriptor)) {
    return descriptor;
  }

  // A generic request kind describes the transport, while the payload can name
  // the actual tool. Only use it after the provider metadata has been checked.
  if (requestKindLabel) {
    return requestKindLabel;
  }

  if (normalizedFallback.length > 0 && !isGenericToolTitle(normalizedFallback)) {
    return normalizedFallback;
  }
  if (normalizedTitle.length > 0) {
    return normalizedTitle;
  }
  if (normalizedFallback.length > 0) {
    return normalizedFallback;
  }
  return null;
}

// "read" and "search" split the read-only inspections so a file read and a
// pattern search wear different glyphs; listings (`ls`) are plain commands.

function humanizeRequestKind(
  requestKind: ReadableToolTitleInput["requestKind"],
  itemType: ReadableToolTitleInput["itemType"],
  isRunning = false,
): string | null {
  if (requestKind === "file-read") return m(msg("Read"));
  if (requestKind === "file-change" || itemType === "file_change") {
    return isRunning ? m(msg("Editing")) : m(msg("Edited"));
  }
  if (requestKind === "computer-foreground") return m(msg("Computer access"));
  if (requestKind === "tool") return m(msg("Tool"));
  // Don't handle command types here — let humanizeCommandToolLabel produce more specific labels
  if (itemType === "web_search") return m(msg("Searched the web"));
  if (itemType === "image_generation") return m(msg("Generated image"));
  if (itemType === "image_view") return m(msg("Viewed image"));
  if (itemType === "collab_agent_tool_call") return m(msg("Agent task"));
  return null;
}

export function isGenericToolTitle(value: string): boolean {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    normalized === "tool" ||
    normalized === "tool call" ||
    normalized === "dynamic tool call" ||
    normalized === "mcp tool call" ||
    normalized === "agent task" ||
    normalized === "subagent task" ||
    normalized === "task" ||
    normalized === "command run" ||
    normalized === "ran command" ||
    normalized === "running command" ||
    normalized === "command execution" ||
    normalized === "file change" ||
    normalized === "find" ||
    normalized === "read file"
  );
}

function normalizeToolDescriptor(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const computerTool = computerToolName(value);
  if (computerTool) {
    return COMPUTER_TOOL_TITLES[computerTool];
  }
  const mcpIdentifier = humanizeMcpToolIdentifier(value);
  if (mcpIdentifier) {
    return mcpIdentifier;
  }
  const normalized = value.replace(/[_-]/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) {
    return null;
  }
  const dedupedTokens: string[] = [];
  for (const token of normalized.split(" ")) {
    if (dedupedTokens.at(-1)?.toLowerCase() === token.toLowerCase()) {
      continue;
    }
    dedupedTokens.push(token);
  }
  const collapsed = dedupedTokens.join(" ").trim();
  if (!collapsed) {
    return null;
  }
  const lowerCollapsed = collapsed.toLowerCase();
  if (lowerCollapsed === "read") {
    return m(msg("Read"));
  }
  if (lowerCollapsed === "search" || lowerCollapsed === "find" || lowerCollapsed === "searched") {
    return m(msg("Search"));
  }
  // `_`/`-` names here are tools that arrive without their server (OpenCode joins MCP tools
  // as `server_tool`): Claude's words for a tool with no title (`show-map` → Show map).
  const readable = /[_-]/.test(value) ? mcpToolTitleFromName(dedupedTokens.join("_")) : collapsed;
  return readable.length > 64 ? `${readable.slice(0, 61).trimEnd()}...` : readable;
}

function humanizeMcpToken(value: string | undefined): string {
  if (!value) {
    return "";
  }
  const normalized = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) {
    return "";
  }

  return normalized
    .split(" ")
    .map((token) => {
      const lower = token.toLowerCase();
      if (lower === "mcp") return "MCP";
      if (token.toUpperCase() === token && token.length <= 5) return token;
      return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
    })
    .join(" ");
}

function extractToolDescriptorFromPayload(
  payload: Record<string, unknown> | null | undefined,
): string | null {
  if (!payload) {
    return null;
  }
  const mcpServerTool = extractMcpServerToolDescriptor(payload, 0);
  if (mcpServerTool) {
    return mcpServerTool;
  }
  const descriptorKeys = ["kind", "name", "tool", "tool_name", "toolName", "title"];
  const candidates: string[] = [];
  collectDescriptorCandidates(payload, descriptorKeys, candidates, 0);
  for (const candidate of candidates) {
    const normalized = candidate.trim();
    if (!normalized) {
      continue;
    }
    if (isGenericToolTitle(normalizeCompactToolLabel(normalized))) {
      continue;
    }
    return normalized;
  }
  return null;
}

function extractMcpServerToolDescriptor(value: unknown, depth: number): string | null {
  const pair = findMcpServerToolPair(value, depth);
  return pair ? humanizeMcpServerTool(pair.server, pair.tool) : null;
}

// Codex reports MCP calls as `{ server, tool }` somewhere inside the payload.
function findMcpServerToolPair(
  value: unknown,
  depth: number,
): { readonly server: string; readonly tool: string } | null {
  if (depth > 4 || !value || typeof value !== "object") {
    return null;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const nested = findMcpServerToolPair(entry, depth + 1);
      if (nested) {
        return nested;
      }
    }
    return null;
  }

  const record = value as Record<string, unknown>;
  if (typeof record.server === "string" && typeof record.tool === "string") {
    return { server: record.server, tool: record.tool };
  }
  for (const nestedKey of [
    "item",
    "data",
    "event",
    "payload",
    "result",
    "input",
    "call",
    "invocation",
    "source",
  ]) {
    const nested = findMcpServerToolPair(record[nestedKey], depth + 1);
    if (nested) {
      return nested;
    }
  }
  return null;
}

/**
 * The MCP server behind a tool call: Claude names tools `mcp__<server>__<tool>`,
 * Codex reports a `{ server, tool }` pair in the payload. Null for other tools.
 */
export function extractMcpServerName(
  toolName: string | null | undefined,
  payload: unknown,
): string | null {
  const trimmed = toolName?.trim() ?? "";
  if (trimmed.startsWith("mcp__")) {
    const server = trimmed.split("__")[1]?.trim();
    if (server) return server;
  }
  const server = findMcpServerToolPair(payload, 0)?.server.trim();
  return server ? server : null;
}

function collectDescriptorCandidates(
  value: unknown,
  keys: ReadonlyArray<string>,
  target: string[],
  depth: number,
) {
  if (depth > 4 || target.length >= 24) {
    return;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed) {
      target.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectDescriptorCandidates(entry, keys, target, depth + 1);
      if (target.length >= 24) {
        return;
      }
    }
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of keys) {
    if (typeof record[key] === "string") {
      const trimmed = (record[key] as string).trim();
      if (trimmed) {
        target.push(trimmed);
      }
    }
  }
  for (const nestedKey of ["item", "data", "event", "payload", "result", "input", "tool", "call"]) {
    if (nestedKey in record) {
      collectDescriptorCandidates(record[nestedKey], keys, target, depth + 1);
      if (target.length >= 24) {
        return;
      }
    }
  }
}
export function isHtmlRenderToolCall(input: MossMcpToolTitleInput): boolean {
  return (
    resolveMossMcpToolPresentation([input.toolName, input.title, input.fallbackLabel], {
      requireHtmlToolIdentity: input.toolName !== undefined && input.toolName !== null,
    }) === MOSS_MCP_TOOL_PRESENTATIONS.html_render
  );
}

/** Both HTML tools can carry an input title in provider-specific envelopes. */
export function isHtmlPageToolCall(input: MossMcpToolTitleInput): boolean {
  const presentation = resolveMossMcpToolPresentation(
    [input.toolName, input.title, input.fallbackLabel],
    {
      requireHtmlToolIdentity: input.toolName !== undefined && input.toolName !== null,
    },
  );
  return (
    presentation === MOSS_MCP_TOOL_PRESENTATIONS.html_render ||
    presentation === MOSS_MCP_TOOL_PRESENTATIONS.html_preview
  );
}

const FILE_CHANGE_LIFECYCLE_TITLES = new Set([
  "filechange",
  "edit",
  "edited",
  "editing",
  "create",
  "created",
  "creating",
  "delete",
  "deleted",
  "deleting",
]);

function isFileChangeLifecycleTitle(value: string): boolean {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, "");
  return FILE_CHANGE_LIFECYCLE_TITLES.has(normalized);
}

function deriveFileChangeLifecycleTitle(value: string, isRunning = false): string {
  const normalized = value.toLowerCase().replace(/[^a-z]/g, "");
  if (normalized === "create" || normalized === "created" || normalized === "creating") {
    return isRunning ? m(msg("Creating")) : m(msg("Created"));
  }
  if (normalized === "delete" || normalized === "deleted" || normalized === "deleting") {
    return isRunning ? m(msg("Deleting")) : m(msg("Deleted"));
  }
  return isRunning ? m(msg("Editing")) : m(msg("Edited"));
}

/** Turns a WebMCP identifier into a sentence-style activity label. */
export function humanizeToolCallIdentifier(value: string): string {
  const normalized = value
    .trim()
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";
  return normalized
    .split(" ")
    .map((token, index) => {
      if (token.length <= 5 && token.toUpperCase() === token && /[A-Z]/u.test(token)) {
        return token;
      }
      const lower = token.toLowerCase();
      return index === 0 ? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}` : lower;
    })
    .join(" ");
}

/** Installed Codex Bqs/Uqs: a js invocation's concise title precedes app/tool fallbacks. */
export function codexMcpInvocationTitle(tool: string, args: unknown): string | null {
  if (
    tool.trim().toLowerCase() !== "js" ||
    !args ||
    typeof args !== "object" ||
    Array.isArray(args)
  )
    return null;
  const title = (args as Record<string, unknown>).title;
  if (typeof title !== "string") return null;
  const normalized = title.trim().replace(/\s+/g, " ");
  if (!normalized) return null;
  return normalized.length <= 80 ? normalized : `${normalized.slice(0, 79).trimEnd()}…`;
}
