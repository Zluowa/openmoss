// FILE: turnWork.ts
// Purpose: The parts of a turn's work that are not tool calls, as the desktop transcript
//          shows them: the agent's to-do list (`turn.tasks.updated`) with its current step,
//          and the one line a narration (reasoning) row reads. One source for the desktop
//          and the phone; plain functions and words, no DOM.
// Layer: Shared (desktop and phone)
// Exports: TaskListTaskSnapshot, parseTaskListTasks, TodoPlanPresentation,
//          resolveTodoPlanPresentation, formatWorkRunNarrationLine,
//          formatWorkRunNarrationParagraphs, TURN_WORK_MESSAGES, turnWorkMessage
//          (the to-do step and the settled turn's "Worked for" line)

export interface TaskListTaskSnapshot {
  task: string;
  status: "pending" | "inProgress" | "completed";
}

// Parser for `turn.tasks.updated` payloads. Returns null when the payload carries no
// readable task list (missing/non-array `tasks`, or a non-empty list where every entry is
// malformed); an explicit empty snapshot parses to an empty array.
export function parseTaskListTasks(payload: unknown): TaskListTaskSnapshot[] | null {
  const record =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const rawTasks = record?.tasks;
  if (!Array.isArray(rawTasks)) {
    return null;
  }
  const tasks = rawTasks
    .map((entry): TaskListTaskSnapshot | null => {
      if (!entry || typeof entry !== "object") return null;
      const taskRecord = entry as Record<string, unknown>;
      if (typeof taskRecord.task !== "string") {
        return null;
      }
      const status =
        taskRecord.status === "completed" || taskRecord.status === "inProgress"
          ? taskRecord.status
          : "pending";
      return { task: taskRecord.task, status };
    })
    .filter((task): task is TaskListTaskSnapshot => task !== null);
  if (rawTasks.length > 0 && tasks.length === 0) {
    return null;
  }
  return tasks;
}

export interface TodoPlanPresentation {
  readonly currentStepIndex: number;
  readonly stepNumber: number;
  readonly stepCount: number;
  readonly completedCount: number;
  readonly percent: number;
  readonly isComplete: boolean;
}

/**
 * Selects the same step that Codex exposes in its compact todo-list primitive:
 * the first in-progress item, then the first unfinished item, then the last
 * completed item. Empty snapshots are not renderable transcript pills.
 */
export function resolveTodoPlanPresentation(
  tasks: ReadonlyArray<TaskListTaskSnapshot>,
): TodoPlanPresentation | null {
  if (tasks.length === 0) {
    return null;
  }

  const inProgressIndex = tasks.findIndex((task) => task.status === "inProgress");
  const unfinishedIndex = tasks.findIndex((task) => task.status !== "completed");
  const currentStepIndex =
    inProgressIndex >= 0
      ? inProgressIndex
      : unfinishedIndex >= 0
        ? unfinishedIndex
        : tasks.length - 1;
  const completedCount = tasks.filter((task) => task.status === "completed").length;
  const isComplete = completedCount === tasks.length;

  return {
    currentStepIndex,
    stepNumber: currentStepIndex + 1,
    stepCount: tasks.length,
    completedCount,
    percent: isComplete ? 100 : (completedCount / tasks.length) * 100,
    isComplete,
  };
}

// ── Narration ────────────────────────────────────────────────────────────────

interface NarrationSource {
  readonly detail?: string | undefined;
  readonly preview?: string | undefined;
  /** The row's label; the line is read from the detail, as on the desktop. */
  readonly label?: string | undefined;
}

// A Markdown heading or a paragraph that is only bold text: how Codex, Claude
// and OpenCode mark the step a thought is about ("**Running the tests**").
function narrationHeading(paragraph: string): string | null {
  const heading =
    /^#{1,6}\s+(.+)$/u.exec(paragraph) ?? /^(?:\*\*|__)(.+?)(?:\*\*|__)$/u.exec(paragraph);
  return heading?.[1]?.trim() || null;
}

function plainNarrationText(value: string): string {
  return value
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gmu, "")
    .replace(/(\*\*|__|`)/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

function narrationSourceParagraphs(entry: NarrationSource): string[] {
  return (entry.detail ?? entry.preview ?? "")
    .replace(/<!--[\s\S]*?-->/gu, "")
    .split(/\r?\n\s*\r?\n/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}

/**
 * The narration's whole text as plain paragraphs (heading and emphasis markers
 * removed), for the row's details when it holds more than its line.
 */
export function formatWorkRunNarrationParagraphs(entry: NarrationSource): string[] {
  return narrationSourceParagraphs(entry)
    .map((paragraph) => plainNarrationText(narrationHeading(paragraph) ?? paragraph))
    .filter((paragraph) => paragraph.length > 0);
}

/**
 * The one quiet line a narration row shows: the newest step heading the agent
 * wrote, or, for prose without headings (Claude thinking), its opening
 * paragraph. The full text stays one tap away.
 */
export function formatWorkRunNarrationLine(entry: NarrationSource): string | null {
  const paragraphs = narrationSourceParagraphs(entry);
  const headings = paragraphs.flatMap((paragraph) => {
    const heading = narrationHeading(paragraph.split(/\r?\n/u, 1)[0]!.trim());
    return heading ? [heading] : [];
  });
  const line = plainNarrationText(headings.at(-1) ?? paragraphs[0] ?? "");
  const withoutPrefix = line
    .replace(/^reasoning(?:\s+(?:update|trace|summary))?\b[\s:.-]*/iu, "")
    .trim();
  return withoutPrefix || null;
}

// ── Words ────────────────────────────────────────────────────────────────────

const TURN_WORK_MESSAGES_EN = {
  "chat.todoPlan.pillProgress": "Step {stepNumber} / {stepCount}",
  // The settled turn's line.
  "localConversation.workedFor": "Worked for {time}",
  // A helper's run, after its task ("读 README 已完成").
  "chatgptConversations.subagents.status.working": "Working",
  "chatgptConversations.subagents.status.waiting": "Waiting",
  "chatgptConversations.subagents.status.done": "Done",
  "chatgptConversations.subagents.status.failed": "Failed",
};

export type TurnWorkMessageKey = keyof typeof TURN_WORK_MESSAGES_EN;

export const TURN_WORK_MESSAGES = {
  en: TURN_WORK_MESSAGES_EN,
  zh: {
    "chat.todoPlan.pillProgress": "第 {stepNumber} / {stepCount} 步",
    "localConversation.workedFor": "已工作 {time}",
    "chatgptConversations.subagents.status.working": "工作中",
    "chatgptConversations.subagents.status.waiting": "等待中",
    "chatgptConversations.subagents.status.done": "已完成",
    "chatgptConversations.subagents.status.failed": "失败",
  } satisfies Record<TurnWorkMessageKey, string>,
} as const;

export function turnWorkMessage(
  locale: keyof typeof TURN_WORK_MESSAGES,
  key: TurnWorkMessageKey,
  values: Record<string, string | number> = {},
): string {
  return TURN_WORK_MESSAGES[locale][key].replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
