// FILE: commandDisplay.ts
// Purpose: A command step in plain words, as the desktop's transcript row says it: the verb
//          ("已读取", "已搜索", "已运行"…) and its object ("util.js", "add（当前目录）", a git
//          sentence). One source for the desktop and the phone; plain functions and tables.
// Layer: Shared (desktop and phone)
// Exports: ReadableCommandDisplay, deriveReadableCommandDisplay, localizeToolHeading,
//          localizeMossAppsToolAction, deriveFriendlyCommandTarget, deriveInlineCommandCall,
//          deriveLiteralCommand, describeSearchToolTarget, commandRowParts,
//          isNotFoundToolFailureText, failedReadRowParts, failedReadRowText

import { basenameOfPath } from "./fileIcons";
import { MOSS_APPS_DISPLAY_NAME, mossAppsToolAction } from "./mossAppsPresentation";
import { localizeMossToolHeading } from "./mossToolPresentation";
import {
  CMD_READ_FILE_COMMAND_TOOLS,
  FIND_COMMAND_TOOLS,
  POSIX_READ_FILE_COMMAND_TOOLS,
  POWERSHELL_READ_FILE_COMMAND_TOOLS,
  SEARCH_COMMAND_TOOLS,
  compactPath,
  deriveCommandReadTargets,
  resolveCommandVisualKind,
  deriveCommandScript,
  firstCommandExecutable,
  firstShellCommandSegment,
  splitToolAndArgs,
  stripCommandDisplayWrappers,
  tokenizeCommandArgs,
  unwrapShellCommandIfPresent,
} from "./shellCommandShape";

/** The desktop's UI locales (apps/web uiLocale). */
export type MossLocaleCode = "en" | "zh-CN";

// Keyed by the shared English action labels.
const ZH_CN_MOSS_APPS_ACTIONS: Readonly<Record<string, string>> = {
  "Find app actions": "查找可用操作",
  "Read app action details": "读取操作说明",
  "Run app actions": "执行操作",
  "Check app connections": "检查连接",
  "Use the app workbench": "使用工作台",
  "Run an app workbench command": "在工作台运行命令",
};

const ZH_CN_TOOL_HEADINGS: Readonly<Record<string, string>> = {
  Read: "已读取",
  Reading: "正在读取",
  Edited: "已编辑",
  Editing: "正在编辑",
  Deleting: "正在删除",
  Deleted: "已删除",
  Search: "搜索",
  "Searched the web": "已搜索网页",
  "Generated image": "已生成图片",
  "Viewed image": "已查看图片",
  "Agent task": "智能体任务",
  Searching: "正在搜索",
  Searched: "已搜索",
  Listing: "正在列出",
  Listed: "已列出",
  Finding: "正在查找",
  Found: "已找到",
  Creating: "正在创建",
  Created: "已创建",
  Removing: "正在移除",
  Removed: "已移除",
  Copying: "正在复制",
  Copied: "已复制",
  Moving: "正在移动",
  Moved: "已移动",
  Checking: "正在检查",
  Checked: "已检查",
  Comparing: "正在比较",
  Compared: "已比较",
  Inspecting: "正在检查",
  Inspected: "已检查",
  Reviewing: "正在查看",
  Reviewed: "已查看",
  Staging: "正在暂存",
  Staged: "已暂存",
  Committing: "正在提交",
  Committed: "已提交",
  Pushing: "正在推送",
  Pushed: "已推送",
  Pulling: "正在拉取",
  Pulled: "已拉取",
  "Switching to": "正在切换到",
  "Switched to": "已切换到",
  Running: "正在运行",
  Ran: "已运行",
  "Search tools:": "搜索工具：",
  "Loading tools": "正在加载工具",
  "Loaded tools": "已加载工具",
  "Running code": "正在运行代码",
  "Ran code": "已运行代码",
  ...Object.fromEntries(
    Object.entries(ZH_CN_MOSS_APPS_ACTIONS).map(([action, translated]) => [
      `${MOSS_APPS_DISPLAY_NAME}: ${action}`,
      `Moss 应用：${translated}`,
    ]),
  ),
};

export function localizeToolHeading(value: string, locale: MossLocaleCode): string {
  return locale === "zh-CN"
    ? (ZH_CN_TOOL_HEADINGS[value] ?? localizeMossToolHeading(value) ?? value)
    : value;
}

/** What a Moss Apps tool does ("Run app actions"), in the UI language. */
export function localizeMossAppsToolAction(tool: string, locale: MossLocaleCode): string {
  const action = mossAppsToolAction(tool);
  return locale === "zh-CN" ? (ZH_CN_MOSS_APPS_ACTIONS[action] ?? action) : action;
}

export interface ReadableCommandDisplay {
  readonly verb: string;
  readonly target: string;
  readonly fullCommand: string;
}

const READ_FILE_COMMAND_TOOLS = new Set([
  ...POSIX_READ_FILE_COMMAND_TOOLS,
  ...POWERSHELL_READ_FILE_COMMAND_TOOLS,
  ...CMD_READ_FILE_COMMAND_TOOLS,
]);
const LIST_COMMAND_TOOLS = new Set(["ls"]);

// Derives the compact command sentence shown inline while preserving the full command for hover/detail UI.
export function deriveReadableCommandDisplay(
  rawCommand: string,
  isRunning = false,
  locale: MossLocaleCode = "en",
): ReadableCommandDisplay {
  const command = stripCommandDisplayWrappers(unwrapShellCommandIfPresent(rawCommand));
  const primaryCommand = firstShellCommandSegment(command);
  const [tool, args] = splitToolAndArgs(primaryCommand);

  // "Read <files>" only when the whole command is provably one read; any other
  // reader command falls through to "Ran <command>".
  const readTargets = READ_FILE_COMMAND_TOOLS.has(tool)
    ? deriveCommandReadTargets(rawCommand)
    : null;
  if (readTargets) {
    return {
      verb: localizeToolHeading(isRunning ? "Reading" : "Read", locale),
      target: readTargets.join(", "),
      fullCommand: rawCommand,
    };
  }
  if (READ_FILE_COMMAND_TOOLS.has(tool)) {
    // Not provably one read: name the whole command, never just its first stage.
    return {
      verb: localizeToolHeading(isRunning ? "Running" : "Ran", locale),
      target: deriveLiteralCommand(rawCommand),
      fullCommand: rawCommand,
    };
  }
  if (SEARCH_COMMAND_TOOLS.has(tool)) {
    return {
      verb: localizeToolHeading(isRunning ? "Searching" : "Searched", locale),
      target: searchSummary(args, locale),
      fullCommand: rawCommand,
    };
  }
  if (LIST_COMMAND_TOOLS.has(tool)) {
    return {
      verb: localizeToolHeading(isRunning ? "Listing" : "Listed", locale),
      target: lastPathComponents(args, "directory", locale),
      fullCommand: rawCommand,
    };
  }
  if (FIND_COMMAND_TOOLS.has(tool)) {
    return {
      verb: localizeToolHeading(isRunning ? "Finding" : "Found", locale),
      target: findTarget(args, "files", locale),
      fullCommand: rawCommand,
    };
  }

  switch (tool) {
    case "mkdir":
      return {
        verb: localizeToolHeading(isRunning ? "Creating" : "Created", locale),
        target: lastPathComponents(args, "directory", locale),
        fullCommand: rawCommand,
      };
    case "rm":
      return {
        verb: localizeToolHeading(isRunning ? "Removing" : "Removed", locale),
        target: lastPathComponents(args, "file", locale),
        fullCommand: rawCommand,
      };
    case "cp":
    case "mv":
      return {
        verb: localizeToolHeading(
          isRunning ? (tool === "cp" ? "Copying" : "Moving") : tool === "cp" ? "Copied" : "Moved",
          locale,
        ),
        target: lastPathComponents(args, "file", locale),
        fullCommand: rawCommand,
      };
    case "git":
      return humanizeGitCommand(args, rawCommand, isRunning, locale);
    case "node":
    case "bun":
    case "deno":
    case "python":
    case "python3":
    case "ruby":
    case "perl":
      return {
        verb: localizeToolHeading(isRunning ? "Running" : "Ran", locale),
        target: inlineScriptTarget(tool, command, args, locale) ?? compactInlineCommand(command),
        fullCommand: rawCommand,
      };
    case "osascript":
      return {
        verb: localizeToolHeading(isRunning ? "Running" : "Ran", locale),
        target: "AppleScript",
        fullCommand: rawCommand,
      };
    default:
      return {
        verb: localizeToolHeading(isRunning ? "Running" : "Ran", locale),
        target: compactInlineCommand(command),
        fullCommand: rawCommand,
      };
  }
}

// The object half of a command row's sentence ("Searched <for foo in src>"),
// kept short enough to read inline. Shell wrappers that carry no meaning for a
// human (a full pwsh.exe path) collapse to the shell's friendly name.
export function deriveFriendlyCommandTarget(rawCommand: string): string {
  const executable = firstCommandExecutable(rawCommand);
  if (
    executable === "pwsh" ||
    executable === "pwsh.exe" ||
    executable === "powershell" ||
    executable === "powershell.exe"
  ) {
    return "PowerShell";
  }
  if (executable === "cmd" || executable === "cmd.exe") {
    return "Command Prompt";
  }

  const target = deriveReadableCommandDisplay(rawCommand).target.trim();
  return target.length <= 72 ? target : `${target.slice(0, 69).trimEnd()}…`;
}

export function deriveInlineCommandCall(rawCommand: string): string {
  return stripCommandDisplayWrappers(unwrapShellCommandIfPresent(rawCommand));
}

// The command a row shows: what actually ran, minus the shell wrapper
// (`/bin/zsh -lc "…"`) and leading `cd <dir> &&` preambles. Pipes, chains and
// quoting stay verbatim, unlike `deriveInlineCommandCall`, which keeps only the
// first pipeline stage for classification.
export function deriveLiteralCommand(rawCommand: string): string {
  return shortenPowerShellCallOperator(deriveCommandScript(rawCommand).replace(/\s+/g, " ").trim());
}

// PowerShell runs a program by path through its call operator
// (`& 'E:	oolsunun.exe' run test`); the row names the program the way a
// person types it (`bun run test`). The full line stays in the details.
function shortenPowerShellCallOperator(command: string): string {
  const match = /^&\s*(?:'([^']+)'|"([^"]+)"|(\S+))(?=\s|$)/u.exec(command);
  const program = match?.[1] ?? match?.[2] ?? match?.[3];
  if (!match || !program || program.startsWith("{") || program.startsWith("$")) return command;
  const name = program
    .split(/[\\/]/u)
    .at(-1)!
    .replace(/\.(?:exe|cmd|bat|ps1)$/iu, "");
  return name ? `${name}${command.slice(match[0].length)}` : command;
}

function humanizeGitCommand(
  args: string,
  rawCommand: string,
  isRunning: boolean,
  locale: MossLocaleCode,
): ReadableCommandDisplay {
  const normalizedArgs = stripGitGlobalOptions(args);
  const subcommand = normalizedArgs.split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  switch (subcommand) {
    case "status":
      return {
        verb: localizeToolHeading(isRunning ? "Checking" : "Checked", locale),
        target: "git status",
        fullCommand: rawCommand,
      };
    case "diff":
      return {
        verb: localizeToolHeading(isRunning ? "Comparing" : "Compared", locale),
        target: fixedCommandTarget("changes", locale),
        fullCommand: rawCommand,
      };
    case "show":
      return {
        verb: localizeToolHeading(isRunning ? "Inspecting" : "Inspected", locale),
        target: fixedCommandTarget("commit", locale),
        fullCommand: rawCommand,
      };
    case "log":
      return {
        verb: localizeToolHeading(isRunning ? "Reviewing" : "Reviewed", locale),
        target: fixedCommandTarget("git history", locale),
        fullCommand: rawCommand,
      };
    case "add":
      return {
        verb: localizeToolHeading(isRunning ? "Staging" : "Staged", locale),
        target: fixedCommandTarget("changes", locale),
        fullCommand: rawCommand,
      };
    case "commit":
      return {
        verb: localizeToolHeading(isRunning ? "Committing" : "Committed", locale),
        target: fixedCommandTarget("changes", locale),
        fullCommand: rawCommand,
      };
    case "push":
      return {
        verb: localizeToolHeading(isRunning ? "Pushing" : "Pushed", locale),
        target: fixedCommandTarget("to remote", locale),
        fullCommand: rawCommand,
      };
    case "pull":
      return {
        verb: localizeToolHeading(isRunning ? "Pulling" : "Pulled", locale),
        target: fixedCommandTarget("from remote", locale),
        fullCommand: rawCommand,
      };
    case "checkout":
    case "switch":
      return {
        verb: localizeToolHeading(isRunning ? "Switching to" : "Switched to", locale),
        target: checkoutTarget(normalizedArgs.slice(subcommand.length).trim(), locale),
        fullCommand: rawCommand,
      };
    default:
      return {
        verb: localizeToolHeading(isRunning ? "Running" : "Ran", locale),
        target: compactInlineCommand(`git ${normalizedArgs}`.trim()),
        fullCommand: rawCommand,
      };
  }
}

function stripGitGlobalOptions(args: string): string {
  const tokens = tokenizeCommandArgs(args);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === "-C" || token === "-c" || token === "--git-dir" || token === "--work-tree") {
      index += 2;
      continue;
    }
    if (
      token.startsWith("-C") ||
      token.startsWith("-c") ||
      token.startsWith("--git-dir=") ||
      token.startsWith("--work-tree=")
    ) {
      index += 1;
      continue;
    }
    if (token.startsWith("--")) {
      index += 1;
      continue;
    }
    break;
  }
  return tokens.slice(index).join(" ");
}

function checkoutTarget(args: string, locale: MossLocaleCode): string {
  const branch = tokenizeCommandArgs(args).at(-1)?.trim();
  return branch ? branch : fixedCommandTarget("branch", locale);
}

function lastPathComponents(
  args: string,
  fallback: Extract<FixedCommandTarget, "file" | "directory">,
  locale: MossLocaleCode,
): string {
  const tokens = tokenizeCommandArgs(args);
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index]!.replace(/^['"]|['"]$/g, "");
    if (!token || token.startsWith("-")) {
      continue;
    }
    return compactPath(token, locale);
  }
  return fixedCommandTarget(fallback, locale);
}

function findTarget(
  args: string,
  fallback: Extract<FixedCommandTarget, "files">,
  locale: MossLocaleCode,
): string {
  const tokens = tokenizeCommandArgs(args);
  let skipNext = false;
  for (const token of tokens) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (token.startsWith("-")) {
      if (
        token === "-maxdepth" ||
        token === "-mindepth" ||
        token === "-name" ||
        token === "-type" ||
        token === "-path"
      ) {
        skipNext = true;
      }
      continue;
    }
    return compactPath(token, locale);
  }
  return fixedCommandTarget(fallback, locale);
}

function compactInlineCommand(command: string): string {
  const normalized = command.replace(/\s+/g, " ").trim();
  if (normalized.length <= 140) {
    return normalized;
  }
  return `${normalized.slice(0, 137).trimEnd()}...`;
}

function inlineScriptTarget(
  tool: string,
  command: string,
  args: string,
  locale: MossLocaleCode,
): string | null {
  const normalizedTool = tool === "python3" ? "python" : tool;
  if (containsHeredoc(command) || hasInlineScriptFlag(args)) {
    return locale === "zh-CN" ? `${normalizedTool} 脚本` : `${normalizedTool} script`;
  }
  return null;
}

function containsHeredoc(command: string): boolean {
  return /(^|\s)<<-?\s*['"]?[A-Za-z0-9_]+/.test(command);
}

function hasInlineScriptFlag(args: string): boolean {
  const tokens = tokenizeCommandArgs(args);
  return tokens.some((token) => token === "-e" || token === "-c" || token.startsWith("-e="));
}

function searchSummary(args: string, locale: MossLocaleCode): string {
  const { pattern, path } = extractSearchPatternAndPath(args, locale);
  return formatSearchTarget(pattern, path, locale);
}

function formatSearchTarget(
  pattern: string | null,
  path: string | null,
  locale: MossLocaleCode,
): string {
  if (locale === "zh-CN") {
    if (pattern && path) {
      return `${pattern}（${path}）`;
    }
    return pattern ?? path ?? fixedCommandTarget("files", locale);
  }
  if (pattern && path) {
    return `for ${pattern} in ${path}`;
  }
  if (pattern) {
    return `for ${pattern}`;
  }
  if (path) {
    return `in ${path}`;
  }
  return fixedCommandTarget("files", locale);
}

/**
 * The object of a search row built from a search tool's own arguments (Claude
 * `Grep`/`Glob`, ACP `search`), worded exactly like a searched shell command,
 * so `rg` and `Grep` read the same: "for foo in src" / "foo（src）".
 */
export function describeSearchToolTarget(
  input: { pattern: string | null; path: string | null },
  locale: MossLocaleCode = "en",
): string | null {
  const pattern = input.pattern ? normalizeSearchPatternToken(input.pattern) : null;
  const path = input.path ? normalizeSearchPathToken(input.path, locale) : null;
  return pattern || path ? formatSearchTarget(pattern, path, locale) : null;
}

function extractSearchPatternAndPath(
  args: string,
  locale: MossLocaleCode,
): {
  pattern: string | null;
  path: string | null;
} {
  const tokens = tokenizeCommandArgs(args);
  let pattern: string | null = null;
  let path: string | null = null;
  let skipNext = false;

  for (const token of tokens) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (token.startsWith("-")) {
      if (
        token === "-t" ||
        token === "-g" ||
        token === "--type" ||
        token === "--glob" ||
        token === "--max-count"
      ) {
        skipNext = true;
      }
      continue;
    }
    if (!pattern) {
      const normalizedPattern = normalizeSearchPatternToken(token);
      if (!normalizedPattern) {
        const normalizedPath = normalizeSearchPathToken(token, locale);
        if (normalizedPath && (!path || path === compactPath(".", locale))) {
          path = normalizedPath;
        }
        continue;
      }
      pattern = normalizedPattern;
      continue;
    }
    if (!path || path === compactPath(".", locale)) {
      path = normalizeSearchPathToken(token, locale) ?? path;
      continue;
    }
  }

  if (pattern && path === compactPath(".", locale) && looksLikeSearchPath(pattern)) {
    path = normalizeSearchPathToken(pattern, locale);
    pattern = null;
  }

  return { pattern, path };
}

function normalizeSearchPatternToken(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") {
    return null;
  }
  if (!/[a-z0-9]/i.test(trimmed)) {
    return null;
  }
  return trimmed.length > 30 ? `${trimmed.slice(0, 27)}...` : trimmed;
}

function normalizeSearchPathToken(token: string, locale: MossLocaleCode): string | null {
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }
  return compactPath(trimmed, locale);
}

function looksLikeSearchPath(token: string): boolean {
  return token.includes("/") || token.startsWith(".") || token.includes("\\");
}

type FixedCommandTarget =
  | "file"
  | "directory"
  | "files"
  | "changes"
  | "commit"
  | "git history"
  | "to remote"
  | "from remote"
  | "branch";

const ZH_CN_FIXED_COMMAND_TARGETS: Record<FixedCommandTarget, string> = {
  file: "文件",
  directory: "目录",
  files: "文件",
  changes: "更改",
  commit: "提交",
  "git history": "Git 历史",
  "to remote": "到远程仓库",
  "from remote": "从远程仓库",
  branch: "分支",
};

function fixedCommandTarget(target: FixedCommandTarget, locale: MossLocaleCode): string {
  return locale === "zh-CN" ? ZH_CN_FIXED_COMMAND_TARGETS[target] : target;
}

/** T3 replaces a completed `html_render` tool item with the page itself. */

/**
 * A command row's words, as the desktop transcript draws it: a read names its files, a
 * search says what it looked for, any other command names itself verbatim (`literal`, shown
 * in mono after the heading).
 */
export function commandRowParts(
  command: string,
  running: boolean,
  locale: MossLocaleCode,
): { heading: string; object: string; literal: boolean } | null {
  const readTargets = deriveCommandReadTargets(command);
  if (readTargets) {
    return {
      heading: localizeToolHeading(running ? "Reading" : "Read", locale),
      // File names, like a read tool's row and every edited-file row.
      object: readTargets.map((target) => basenameOfPath(target)).join(", "),
      literal: false,
    };
  }
  // A plain search says what it looked for, worded like a search tool's row, so
  // `rg` (Codex) and `Grep` (Claude) read the same.
  if (resolveCommandVisualKind(command) === "search") {
    const search = deriveReadableCommandDisplay(command, running, locale);
    return { heading: search.verb, object: search.target, literal: false };
  }
  // Every other command names itself, folded or open.
  const literal = deriveLiteralCommand(command);
  return literal
    ? {
        heading: localizeToolHeading(running ? "Running" : "Ran", locale),
        object: literal,
        literal: true,
      }
    : null;
}

const NOT_FOUND_FAILURE_PATTERN =
  /no such file|not found|cannot find|could not find|does not exist|ENOENT|PathNotFound|ObjectNotFound|找不到|不存在/iu;

export function isNotFoundToolFailureText(...texts: (string | undefined)[]): boolean {
  return texts.some((text) => typeof text === "string" && NOT_FOUND_FAILURE_PATTERN.test(text));
}

export function failedReadRowParts(
  target: string,
  notFound: boolean,
  locale: MossLocaleCode = "en",
): { heading: string; object: string } {
  const trimmed = target.trim();
  const object = trimmed.includes(", ")
    ? trimmed
        .split(", ")
        .map((part) => basenameOfPath(part.trim()))
        .filter(Boolean)
        .join(", ")
    : trimmed
      ? basenameOfPath(trimmed)
      : "";
  const heading =
    locale === "zh-CN"
      ? notFound
        ? "没找到"
        : "读不到"
      : notFound
        ? "Couldn't find"
        : "Couldn't read";
  return { heading, object };
}

export function failedReadRowText(
  target: string,
  notFound: boolean,
  locale: MossLocaleCode = "en",
): string {
  const { heading, object } = failedReadRowParts(target, notFound, locale);
  if (object) return `${heading} ${object}`;
  if (locale === "zh-CN") return notFound ? "没找到文件" : "读不到文件";
  return notFound ? "Couldn't find file" : "Couldn't read file";
}
