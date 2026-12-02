// FILE: toolCallGroup.ts
// Purpose: Summarizes a run of tool calls into one counted sentence ("Read 2 files, ran 3
//          commands", "读取了 2 个文件、运行了 3 条命令") plus a failed count. One source for
//          the desktop transcript and the phone: grouping, counting, order, truncation and
//          words. Plain functions and tables, no DOM; each app lays the result out itself.
// Layer: Shared (desktop and phone)
// Exports: MIN_COLLAPSIBLE_TOOL_GROUP_SIZE, ToolCallGroupEntry, workEntryRowCount,
//          isSummarizableToolCallEntry, classifyToolCallSummaryCategory, entryFileKeys,
//          summarizeToolCalls, summarizeToolCallGroup, multiFileEditLabel,
//          TOOL_GROUP_MESSAGES, formatToolCallGroupSummary, toolGroupMessage,
//          isReasoningUpdateWorkEntry, isWorkRunNarrationEntry, extractWebFetchUrl, toolCallGroupLine

import { resolveCommandVisualKind, deriveCommandReadTargets } from "./shellCommandShape";
import { extractToolArgumentField } from "./toolArgumentSummary";

/**
 * The fields of one work-log entry the summary reads. The desktop's `WorkLogEntry` is a
 * superset; the phone builds these from the same activities.
 */
export interface ToolCallGroupEntry {
  readonly label: string;
  readonly tone: "thinking" | "tool" | "info" | "error";
  readonly toolStatus?: "running" | "completed" | "failed" | "cancelled" | undefined;
  readonly activityKind?: string | undefined;
  readonly itemType?: string | undefined;
  readonly requestKind?: string | undefined;
  readonly toolName?: string | undefined;
  readonly toolTitle?: string | undefined;
  readonly command?: string | undefined;
  readonly rawCommand?: string | undefined;
  readonly detail?: string | undefined;
  readonly preview?: string | undefined;
  readonly changedFiles?: ReadonlyArray<string> | undefined;
  readonly fileChangeKinds?: Readonly<Record<string, "add" | "delete" | "update">> | undefined;
  readonly toolDetails?: { readonly files?: ReadonlyArray<string> | undefined } | undefined;
  // Rich rows that never fold into a summary; only their presence is read.
  readonly mossThreadCreation?: unknown;
  readonly automation?: unknown;
  readonly subagentAction?: unknown;
  readonly subagentRun?: unknown;
  readonly backgroundTask?: unknown;
  readonly subagents?: ReadonlyArray<unknown> | undefined;
  readonly codexNotice?: unknown;
}

/** Options for the parts a host still derives itself (see `commandTarget`). */
export interface ToolCallGroupOptions {
  /**
   * The object of a command's sentence ("Ran <target>"), used as a file key for a read or
   * edit command whose files the shell shape cannot name. Absent: the command itself.
   */
  readonly commandTarget?: ((command: string) => string) | undefined;
}

// A single tool row collapses into nothing useful; only runs of 2+ rows fold.
export const MIN_COLLAPSIBLE_TOOL_GROUP_SIZE = 2;

export function isFileChangeEntry(entry: Pick<ToolCallGroupEntry, "itemType" | "requestKind">) {
  return entry.requestKind === "file-change" || entry.itemType === "file_change";
}

// Rows an entry occupies when listed: a file-change call renders one
// "Edited <file>" row per changed file, so one patch can be a whole column.
// Fold thresholds count these rows, not calls.
export function workEntryRowCount(
  entry: Pick<ToolCallGroupEntry, "itemType" | "requestKind" | "changedFiles">,
): number {
  return isFileChangeEntry(entry) ? Math.max(1, entry.changedFiles?.length ?? 0) : 1;
}

export type ToolCallSummaryCategory =
  | "read"
  | "edit"
  | "search"
  | "command"
  | "fetch"
  | "agent"
  | "message"
  | "tool"
  | "other";

// Most groups name two or three kinds; past that the tail folds into one
// "N more actions" part so the line stays readable (upstream).
const MAX_NAMED_SUMMARY_PARTS = 3;
const NAMED_PARTS_BEFORE_OVERFLOW = 2;

export interface ToolCallGroupSummaryPart {
  category: ToolCallSummaryCategory;
  count: number;
  // A bucket made only of web searches reads "searched the web"; one made only of
  // file-name searches reads "searched for files"; anything else "searched code".
  webSearch?: boolean;
  fileSearch?: boolean;
  /** The folded tail: `count` calls of several kinds ("and 4 more actions"). */
  rest?: boolean;
  /** An edit bucket whose every file is new reads "created N files". */
  created?: boolean;
}

export interface ToolCallGroupSummary<E extends ToolCallGroupEntry = ToolCallGroupEntry> {
  // Verb summary in the order the work happened: "Read 2 files, ran 3 commands".
  label: string;
  parts: ReadonlyArray<ToolCallGroupSummaryPart>;
  // Calls that failed; the row appends `failedLabel` in the error tone.
  failedCount: number;
  failedLabel: string | null;
  entryCount: number;
  // A group with in-flight work must never present itself as settled.
  hasRunningEntry: boolean;
  // The one kind every summarized call shares, or "mixed": the collapsed row
  // wears that kind's glyph instead of borrowing an arbitrary entry's.
  iconCategory: ToolCallSummaryCategory | "mixed";
  // First summarized entry, for kinds whose glyph is per entry (MCP servers,
  // fetched sites).
  iconEntry: E;
}

// ── Words ────────────────────────────────────────────────────────────────────
// The desktop spreads these into its translation tables; the phone reads them with
// `toolGroupMessage`. `{count}` is replaced with the number.

const TOOL_GROUP_MESSAGES_EN = {
  "chat.toolGroup.separator": ", ",
  "chat.toolGroup.command.one": "Ran a command",
  "chat.toolGroup.command.many": "Ran {count} commands",
  "chat.toolGroup.edit.one": "Edited a file",
  "chat.toolGroup.edit.many": "Edited {count} files",
  "chat.toolGroup.read.one": "Read a file",
  "chat.toolGroup.read.many": "Read {count} files",
  "chat.toolGroup.search.code.one": "Searched code",
  "chat.toolGroup.search.code.many": "Searched code {count} times",
  "chat.toolGroup.search.files": "Searched for files",
  "chat.toolGroup.search.web.one": "Searched the web",
  "chat.toolGroup.search.web.many": "Searched the web {count} times",
  "chat.toolGroup.agent.one": "Ran an agent",
  "chat.toolGroup.agent.many": "Ran {count} agents",
  "chat.toolGroup.message.one": "Messaged another chat",
  "chat.toolGroup.message.many": "Messaged {count} other chats",
  "chat.toolGroup.tool.one": "Used a tool",
  "chat.toolGroup.tool.many": "Used {count} tools",
  "chat.toolGroup.other.sole.one": "Used a tool",
  "chat.toolGroup.other.sole.many": "Used {count} tools",
  "chat.toolGroup.other.part.one": "used a tool",
  "chat.toolGroup.other.part.many": "used {count} tools",
  "chat.toolGroup.rest.one": "and 1 more action",
  "chat.toolGroup.rest.many": "and {count} more actions",
  "chat.toolGroup.create.one": "Created a file",
  "chat.toolGroup.create.many": "Created {count} files",
  "chat.toolGroup.fetch.one": "Fetched a page",
  "chat.toolGroup.fetch.many": "Fetched {count} pages",
  "chat.toolGroup.failed": "{count} failed",
  "chat.toolGroup.viewChanges": "View changes",
};

export type ToolGroupMessageKey = keyof typeof TOOL_GROUP_MESSAGES_EN;

const TOOL_GROUP_MESSAGES_ZH: Record<ToolGroupMessageKey, string> = {
  "chat.toolGroup.separator": "、",
  "chat.toolGroup.command.one": "运行了 1 条命令",
  "chat.toolGroup.command.many": "运行了 {count} 条命令",
  "chat.toolGroup.edit.one": "编辑了 1 个文件",
  "chat.toolGroup.edit.many": "编辑了 {count} 个文件",
  "chat.toolGroup.read.one": "读取了 1 个文件",
  "chat.toolGroup.read.many": "读取了 {count} 个文件",
  "chat.toolGroup.search.code.one": "搜索了 1 次代码",
  "chat.toolGroup.search.code.many": "搜索了 {count} 次代码",
  "chat.toolGroup.search.files": "查找了文件",
  "chat.toolGroup.search.web.one": "搜索了网页",
  "chat.toolGroup.search.web.many": "搜索了 {count} 次网页",
  "chat.toolGroup.agent.one": "运行了 1 个智能体",
  "chat.toolGroup.agent.many": "运行了 {count} 个智能体",
  "chat.toolGroup.message.one": "给另一个对话发了消息",
  "chat.toolGroup.message.many": "给 {count} 个其他对话发了消息",
  "chat.toolGroup.tool.one": "使用了 1 个工具",
  "chat.toolGroup.tool.many": "使用了 {count} 个工具",
  "chat.toolGroup.other.sole.one": "使用了 1 个工具",
  "chat.toolGroup.other.sole.many": "使用了 {count} 个工具",
  "chat.toolGroup.other.part.one": "使用了 1 个工具",
  "chat.toolGroup.other.part.many": "使用了 {count} 个工具",
  "chat.toolGroup.rest.one": "另外 1 个操作",
  "chat.toolGroup.rest.many": "另外 {count} 个操作",
  "chat.toolGroup.create.one": "创建了 1 个文件",
  "chat.toolGroup.create.many": "创建了 {count} 个文件",
  "chat.toolGroup.fetch.one": "抓取了 1 个页面",
  "chat.toolGroup.fetch.many": "抓取了 {count} 个页面",
  "chat.toolGroup.failed": "{count} 次失败",
  "chat.toolGroup.viewChanges": "查看更改",
};

export const TOOL_GROUP_MESSAGES = {
  en: TOOL_GROUP_MESSAGES_EN,
  zh: TOOL_GROUP_MESSAGES_ZH,
} as const;

export type ToolGroupLocale = keyof typeof TOOL_GROUP_MESSAGES;

/** One message in a locale, with `{name}` placeholders filled. */
export function toolGroupMessage(
  locale: ToolGroupLocale,
  key: ToolGroupMessageKey,
  values: Record<string, string | number> = {},
): string {
  const template = TOOL_GROUP_MESSAGES[locale][key];
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

export type ToolCallGroupTranslationFormat = (
  key: ToolGroupMessageKey,
  values: Record<string, string | number>,
) => string;

function summaryPartTranslationKey(
  part: ToolCallGroupSummaryPart,
  isSolePart: boolean,
): ToolGroupMessageKey {
  const { category, count } = part;
  const plural = count === 1 ? "one" : "many";
  if (part.rest) return `chat.toolGroup.rest.${plural}`;
  switch (category) {
    case "command":
      return `chat.toolGroup.command.${plural}`;
    case "edit":
      return part.created ? `chat.toolGroup.create.${plural}` : `chat.toolGroup.edit.${plural}`;
    case "read":
      return `chat.toolGroup.read.${plural}`;
    case "search":
      return part.webSearch
        ? `chat.toolGroup.search.web.${plural}`
        : part.fileSearch
          ? "chat.toolGroup.search.files"
          : `chat.toolGroup.search.code.${plural}`;
    case "message":
      return `chat.toolGroup.message.${plural}`;
    case "fetch":
      return `chat.toolGroup.fetch.${plural}`;
    case "agent":
      return `chat.toolGroup.agent.${plural}`;
    case "tool":
      return `chat.toolGroup.tool.${plural}`;
    case "other":
      return isSolePart
        ? `chat.toolGroup.other.sole.${plural}`
        : `chat.toolGroup.other.part.${plural}`;
  }
}

/**
 * Localize the collapsed tool-group sentence at render time. The summary stays
 * semantic (category + count) so a locale switch updates existing transcripts
 * without re-deriving their work-log entries.
 */
export function formatToolCallGroupSummary(
  summary: Pick<ToolCallGroupSummary, "parts">,
  format: ToolCallGroupTranslationFormat,
): string {
  return summary.parts
    .map((part) =>
      format(summaryPartTranslationKey(part, summary.parts.length === 1), { count: part.count }),
    )
    .join(format("chat.toolGroup.separator", {}));
}

// ── Narration ────────────────────────────────────────────────────────────────

export function normalizeCompactToolLabel(value: string): string {
  return value
    .trimEnd()
    .replace(/\s(?:complete|completed|done|finished|success|succeeded|started|running)$/i, "")
    .trim();
}

function normalizeWorkText(value: string): string {
  return normalizeCompactToolLabel(value).toLowerCase().replace(/\s+/g, " ").trim();
}

export function isReasoningUpdateWorkEntry(
  entry: Pick<ToolCallGroupEntry, "label" | "toolTitle">,
): boolean {
  const heading = normalizeWorkText(entry.toolTitle ?? entry.label);
  return (
    heading === "reasoning" ||
    heading === "reasoning update" ||
    heading === "reasoning trace" ||
    heading === "reasoning summary"
  );
}

// Narration an agent writes between its tool calls: a reasoning item (Codex,
// Claude, OpenCode, Antigravity all arrive as one "Reasoning trace" shape) or a
// tool-use summary. It travels inside the run of calls around it, in order,
// without counting as a call, so one run never splits into single rows.
export function isWorkRunNarrationEntry(
  entry: Pick<ToolCallGroupEntry, "label" | "toolTitle" | "activityKind" | "tone">,
): boolean {
  return (
    (isReasoningUpdateWorkEntry(entry) && entry.tone !== "error") ||
    entry.activityKind === "tool.summary"
  );
}

// ── Web fetch ────────────────────────────────────────────────────────────────
// Web-fetch tool calls (e.g. Claude's `WebFetch`) arrive as generic dynamic tool
// calls whose detail is the raw `ToolName: {json}` argument summary. Recognizing
// them lets the timeline surface the target site (favicon + URL) instead of the
// raw JSON arguments.
const WEB_FETCH_TOOL_NAMES = new Set(["webfetch", "fetch", "urlfetch", "fetchurl", "httpfetch"]);

function isWebFetchToolName(toolName: string | null | undefined): boolean {
  if (!toolName) {
    return false;
  }
  const normalized = toolName.toLowerCase().replace(/[^a-z]/g, "");
  if (WEB_FETCH_TOOL_NAMES.has(normalized)) {
    return true;
  }
  return (
    normalized.includes("fetch") &&
    (normalized.includes("web") || normalized.includes("url") || normalized.includes("http"))
  );
}

// Pulls the first http(s) URL out of a web-fetch tool call's argument summary.
// Prefers the JSON `url`/`uri` field (the actual shape) and falls back to a bare
// URL token so a slightly different summary still resolves. Returns null for
// non-fetch tools or when no usable URL is present, so callers fall back to the
// generic tool-call rendering.
export function extractWebFetchUrl(input: {
  readonly toolName?: string | null | undefined;
  readonly detail?: string | null | undefined;
}): string | null {
  if (!isWebFetchToolName(input.toolName)) {
    return null;
  }
  const detail = input.detail;
  if (!detail) {
    return null;
  }
  const candidate =
    extractToolArgumentField(detail, ["url", "uri"]) ??
    /https?:\/\/[^\s"'<>)\]}]+/i.exec(detail)?.[0]?.replace(/[.,;:!?]+$/, "");
  if (candidate && /^https?:\/\//i.test(candidate)) {
    return candidate;
  }
  return null;
}

// ── Grouping and counting ────────────────────────────────────────────────────

// Rich rows (subagent strips, automation cards, thread-creation recaps,
// background tasks) and non-tool tones (errors, approvals, info) must stay
// individually visible, so they never fold into a summary group.
export function isSummarizableToolCallEntry(entry: ToolCallGroupEntry): boolean {
  return (
    (entry.tone === "tool" ||
      (entry.tone === "error" &&
        entry.toolStatus === "failed" &&
        entry.activityKind?.startsWith("tool.") === true)) &&
    // Narration (reasoning, tool-use summaries) rides along with a run but is
    // never a call.
    !isReasoningUpdateWorkEntry(entry) &&
    !isWorkRunNarrationEntry(entry) &&
    !entry.mossThreadCreation &&
    !entry.automation &&
    !entry.subagentAction &&
    !entry.subagentRun &&
    !entry.backgroundTask &&
    (entry.subagents?.length ?? 0) === 0 &&
    entry.codexNotice === undefined &&
    entry.itemType !== "image_generation"
  );
}

const READ_VERBS = new Set(["Read", "Reading"]);
const SEARCH_VERBS = new Set(["Searched", "Searching", "Found", "Finding"]);
// Provider tools that only read or search, named the way Claude and ACP agents
// report them (`Read`, `read_file`, `view`, `Grep`, `Glob`, `search`, `find`).
// Keep in sync with the icon matchers in TimelineWorkEntryRow.tsx (upstream #2178).
const READ_TOOL_NAMES = new Set([
  "read",
  "reading",
  "readfile",
  "readfiles",
  "readtextfile",
  "view",
  "viewfile",
  "viewtextfile",
  "hashlineread",
]);
const SEARCH_TOOL_NAMES = new Set([
  "grep",
  "glob",
  "websearch",
  "search",
  "searching",
  "searched",
  "find",
  "finding",
  "found",
  "findfiles",
  "searchfiles",
  "searchtool",
  "hashlinegrep",
]);
const FILE_SEARCH_TOOL_NAMES = new Set(["glob", "findfiles"]);

function normalizedToolName(entry: ToolCallGroupEntry): string {
  // toolName wins; the title's first word is the fallback for ACP calls that
  // arrive with only a `kind` and no native name ("Read /home/x").
  const title = entry.command || entry.rawCommand ? undefined : entry.toolTitle;
  const name = entry.toolName ?? title?.trim().split(/\s+/, 1)[0] ?? "";
  return name.toLowerCase().replace(/[^a-z]/g, "");
}

function isWebSearchEntry(entry: ToolCallGroupEntry): boolean {
  return entry.itemType === "web_search" || normalizedToolName(entry) === "websearch";
}

function classifyCommandVerb(verb: string): ToolCallSummaryCategory {
  if (READ_VERBS.has(verb)) return "read";
  if (SEARCH_VERBS.has(verb)) return "search";
  return "command";
}

// Tools that hand a message to another chat or agent: Moss's own and Claude Code's.
function isThreadMessageTool(toolName: string): boolean {
  return toolName.endsWith("mosssendmessage") || toolName === "sendmessage";
}

export function classifyToolCallSummaryCategory(
  entry: ToolCallGroupEntry,
): ToolCallSummaryCategory {
  if (isFileChangeEntry(entry)) {
    return "edit";
  }
  const toolName = normalizedToolName(entry);
  if (isThreadMessageTool(toolName)) {
    return "message";
  }
  if (entry.requestKind === "file-read" || READ_TOOL_NAMES.has(toolName)) {
    return "read";
  }
  if (entry.itemType === "web_search" || SEARCH_TOOL_NAMES.has(toolName)) {
    return "search";
  }
  if (extractWebFetchUrl(entry)) {
    return "fetch";
  }
  if (entry.requestKind === "tool") {
    return "tool";
  }
  const command = entry.command ?? entry.rawCommand;
  if (entry.itemType === "command_execution" || entry.requestKind === "command" || command) {
    if (command) {
      const kind = resolveCommandVisualKind(command);
      return kind === "read" ? "read" : kind === "search" ? "search" : "command";
    }
    // Structured command actions (e.g. Codex read/search) carry the verb as the
    // derived tool title without any shell command string.
    const titleVerb = entry.toolTitle?.trim().split(/\s+/, 1)[0] ?? "";
    return classifyCommandVerb(titleVerb);
  }
  if (entry.itemType === "collab_agent_tool_call") {
    return "agent";
  }
  if (entry.itemType === "mcp_tool_call" || entry.itemType === "dynamic_tool_call") {
    return "tool";
  }
  if (entry.toolName) {
    return "tool";
  }
  return "other";
}

// Distinct-file identity for an edit/read entry. Entries with no file info
// count as one unit each so the total never under-reports work.
export function entryFileKeys(
  entry: ToolCallGroupEntry,
  options: ToolCallGroupOptions = {},
): ReadonlyArray<string> {
  if (entry.changedFiles && entry.changedFiles.length > 0) {
    return entry.changedFiles;
  }
  const detailFiles = entry.toolDetails?.files;
  if (detailFiles && detailFiles.length > 0) {
    return detailFiles;
  }
  const command = entry.command ?? entry.rawCommand;
  if (command) {
    const readTargets = deriveCommandReadTargets(command);
    if (readTargets) {
      return readTargets;
    }
    const target = (options.commandTarget ? options.commandTarget(command) : command).trim();
    if (target.length > 0) {
      return [target];
    }
  }
  const argumentPath = entry.detail
    ? extractToolArgumentField(entry.detail, ["file_path", "filePath", "path"], {
        fallbackScan: "whenUnparsed",
      })
    : null;
  if (argumentPath) {
    return [argumentPath];
  }
  if (entry.preview?.trim()) {
    return [entry.preview.trim()];
  }
  return [];
}

// English phrase for one part, in the desktop chat's wording: counted nouns
// ("Read 3 files", "ran a command"); the first part is capitalized.
function summaryPartPhrase(part: ToolCallGroupSummaryPart, leading: boolean): string {
  const { count } = part;
  const one = count === 1;
  const phrase = (() => {
    if (part.rest) return `and ${count} more ${one ? "action" : "actions"}`;
    switch (part.category) {
      case "read":
        return one ? "read a file" : `read ${count} files`;
      case "edit":
        if (part.created) return one ? "created a file" : `created ${count} files`;
        return one ? "edited a file" : `edited ${count} files`;
      case "search":
        if (part.webSearch) return one ? "searched the web" : `searched the web ${count} times`;
        if (part.fileSearch) return "searched for files";
        // Upstream counts searches: "searched code 3 times".
        return one ? "searched code" : `searched code ${count} times`;
      case "command":
        return one ? "ran a command" : `ran ${count} commands`;
      case "fetch":
        return one ? "fetched a page" : `fetched ${count} pages`;
      case "agent":
        return one ? "ran an agent" : `ran ${count} agents`;
      case "message":
        return one ? "messaged another chat" : `messaged ${count} other chats`;
      case "tool":
      case "other":
        return one ? "used a tool" : `used ${count} tools`;
    }
  })();
  return leading ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase;
}

// One-line label for a call that would list several edited-file rows.
export function multiFileEditLabel(
  entry: Pick<ToolCallGroupEntry, "itemType" | "requestKind" | "changedFiles">,
): string | null {
  const rowCount = workEntryRowCount(entry);
  return rowCount > 1 ? summaryPartPhrase({ category: "edit", count: rowCount }, true) : null;
}

function joinSummaryParts(parts: ReadonlyArray<ToolCallGroupSummaryPart>): string {
  return parts.map((part, index) => summaryPartPhrase(part, index === 0)).join(", ");
}

// More than three kinds keep the first two and fold the rest into one counted
// tail, so the line stays one line (the upstream rule).
function capSummaryParts(
  parts: ReadonlyArray<ToolCallGroupSummaryPart>,
  restCallCount: (parts: ReadonlyArray<ToolCallGroupSummaryPart>) => number,
): ReadonlyArray<ToolCallGroupSummaryPart> {
  if (parts.length <= MAX_NAMED_SUMMARY_PARTS) return parts;
  const rest = parts.slice(NAMED_PARTS_BEFORE_OVERFLOW);
  return [
    ...parts.slice(0, NAMED_PARTS_BEFORE_OVERFLOW),
    { category: "other", count: restCallCount(rest), rest: true },
  ];
}

/**
 * The summary of every summarizable call in `entries`, however few: the phone's fold
 * line summarizes a whole turn, even one call. Null only when nothing is a call.
 */
export function summarizeToolCalls<E extends ToolCallGroupEntry>(
  entries: ReadonlyArray<E>,
  options: ToolCallGroupOptions = {},
): ToolCallGroupSummary<E> | null {
  const summarizable = entries.filter(isSummarizableToolCallEntry);
  if (summarizable.length === 0) {
    return null;
  }

  // Map insertion order is first appearance, so parts read in the order the
  // agent did the work.
  const countByCategory = new Map<ToolCallSummaryCategory, number>();
  const callsByCategory = new Map<ToolCallSummaryCategory, number>();
  const webSearchCountByCategory = new Map<ToolCallSummaryCategory, number>();
  let fileSearchCount = 0;
  const distinctFilesByCategory = new Map<ToolCallSummaryCategory, Set<string>>();
  const messageTargets = new Set<string>();
  let hasRunningEntry = false;
  let failedCount = 0;
  // Edits read "created" only when every file they touched was added.
  let editsAllCreate = true;

  for (const entry of summarizable) {
    if (entry.toolStatus === "running") {
      hasRunningEntry = true;
    }
    if (entry.toolStatus === "failed") {
      failedCount += 1;
    }
    const category = classifyToolCallSummaryCategory(entry);
    // H-7 (WALK-6): a read that failed read nothing; it counts only as a failure.
    if (category === "read" && entry.toolStatus === "failed") {
      continue;
    }
    callsByCategory.set(category, (callsByCategory.get(category) ?? 0) + 1);
    const count = countByCategory.get(category) ?? 0;
    if (category === "message") {
      // Messages count chats, not calls: two messages to one chat is one chat.
      const target = entry.detail
        ? extractToolArgumentField(entry.detail, ["threadId", "thread_id", "to", "session_id"], {
            fallbackScan: "whenUnparsed",
          })
        : null;
      if (target) {
        countByCategory.set(category, count);
        messageTargets.add(target);
      } else {
        countByCategory.set(category, count + 1);
      }
      continue;
    }
    if (category === "edit" || category === "read") {
      const fileKeys = entryFileKeys(entry, options);
      if (
        category === "edit" &&
        (fileKeys.length === 0 || fileKeys.some((file) => entry.fileChangeKinds?.[file] !== "add"))
      ) {
        editsAllCreate = false;
      }
      if (fileKeys.length === 0) {
        countByCategory.set(category, count + 1);
        continue;
      }
      countByCategory.set(category, count);
      const distinctFiles =
        distinctFilesByCategory.get(category) ??
        distinctFilesByCategory.set(category, new Set()).get(category)!;
      for (const fileKey of fileKeys) {
        distinctFiles.add(fileKey);
      }
      continue;
    }
    countByCategory.set(category, count + 1);
    if (category === "search" && isWebSearchEntry(entry)) {
      webSearchCountByCategory.set(category, (webSearchCountByCategory.get(category) ?? 0) + 1);
    } else if (category === "search" && FILE_SEARCH_TOOL_NAMES.has(normalizedToolName(entry))) {
      fileSearchCount += 1;
    }
  }
  if (messageTargets.size > 0) {
    countByCategory.set("message", (countByCategory.get("message") ?? 0) + messageTargets.size);
  }

  for (const [category, distinctFiles] of distinctFilesByCategory) {
    countByCategory.set(category, (countByCategory.get(category) ?? 0) + distinctFiles.size);
  }

  // "Other" calls always trail the named kinds.
  const namedParts = [...countByCategory.entries()]
    .filter(([, count]) => count > 0)
    .toSorted(([left], [right]) => Number(left === "other") - Number(right === "other"))
    .map(([category, count]): ToolCallGroupSummaryPart => {
      const searchCalls = callsByCategory.get(category) ?? 0;
      return {
        category,
        count,
        ...(category === "search" && (webSearchCountByCategory.get(category) ?? 0) === count
          ? { webSearch: true }
          : {}),
        ...(category === "search" && searchCalls > 0 && fileSearchCount === searchCalls
          ? { fileSearch: true }
          : {}),
        ...(category === "edit" && editsAllCreate ? { created: true } : {}),
      };
    });
  const parts = capSummaryParts(namedParts, (rest) =>
    rest.reduce((total, part) => total + (callsByCategory.get(part.category) ?? part.count), 0),
  );

  return {
    label: joinSummaryParts(parts),
    parts,
    failedCount,
    failedLabel: failedCount > 0 ? `${failedCount} failed` : null,
    entryCount: summarizable.length,
    hasRunningEntry,
    iconCategory: parts.length === 1 ? parts[0]!.category : "mixed",
    iconEntry: summarizable[0]!,
  };
}

/** The desktop's collapsed run: a summary only when the run lists two or more rows. */
export function summarizeToolCallGroup<E extends ToolCallGroupEntry>(
  entries: ReadonlyArray<E>,
  options: ToolCallGroupOptions = {},
): ToolCallGroupSummary<E> | null {
  const summarizable = entries.filter(isSummarizableToolCallEntry);
  // Reasoning between the calls is a row of the run (it folds with them) but
  // never a counted call.
  const rowCount =
    summarizable.reduce((total, entry) => total + workEntryRowCount(entry), 0) +
    entries.filter(isWorkRunNarrationEntry).length;
  if (summarizable.length === 0 || rowCount < MIN_COLLAPSIBLE_TOOL_GROUP_SIZE) {
    return null;
  }
  return summarizeToolCalls(entries, options);
}

/**
 * The collapsed line's words in a locale, as the desktop row prints them: the parts, then
 * the failures in the error tone (`，1 个失败` / `, 1 failed`).
 */
export function toolCallGroupLine(
  summary: Pick<ToolCallGroupSummary, "parts" | "label" | "failedCount" | "failedLabel">,
  locale: ToolGroupLocale,
): { label: string; failed: string | null } {
  if (locale === "zh") {
    const format: ToolCallGroupTranslationFormat = (key, values) =>
      toolGroupMessage("zh", key, values);
    return {
      label: formatToolCallGroupSummary(summary, format),
      failed:
        summary.failedCount > 0
          ? `，${toolGroupMessage("zh", "chat.toolGroup.failed", { count: summary.failedCount })}`
          : null,
    };
  }
  return {
    label: summary.label,
    failed: summary.failedLabel ? `, ${summary.failedLabel}` : null,
  };
}
