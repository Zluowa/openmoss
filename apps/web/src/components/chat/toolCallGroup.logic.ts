// FILE: toolCallGroup.logic.ts
// Purpose: The desktop's handle on the shared tool-group summary
//          (packages/shared/src/toolCallGroup.ts, which the phone renders from too).
//          Only what the desktop still derives itself is added here: the command
//          sentence's object, used as a file key for read/edit commands.
// Layer: Web chat presentation helpers
// Exports: MIN_COLLAPSIBLE_TOOL_GROUP_SIZE, workEntryRowCount,
//          multiFileEditLabel, ToolCallSummaryCategory,
//          ToolCallGroupSummary, isSummarizableToolCallEntry,
//          classifyToolCallSummaryCategory, entryFileKeys, summarizeToolCallGroup,
//          formatToolCallGroupSummary

import {
  entryFileKeys as sharedEntryFileKeys,
  summarizeToolCallGroup as sharedSummarizeToolCallGroup,
  type ToolCallGroupOptions,
  type ToolCallGroupSummary as SharedToolCallGroupSummary,
} from "@moss/shared/toolCallGroup";
import type { WorkLogEntry } from "../../session-logic";
import { deriveReadableCommandDisplay } from "../../lib/toolCallLabel";

export {
  MIN_COLLAPSIBLE_TOOL_GROUP_SIZE,
  classifyToolCallSummaryCategory,
  formatToolCallGroupSummary,
  isSummarizableToolCallEntry,
  multiFileEditLabel,
  workEntryRowCount,
  type ToolCallGroupSummaryPart,
  type ToolCallSummaryCategory,
} from "@moss/shared/toolCallGroup";

export type ToolCallGroupSummary = SharedToolCallGroupSummary<WorkLogEntry>;

const DESKTOP_OPTIONS: ToolCallGroupOptions = {
  commandTarget: (command) => deriveReadableCommandDisplay(command).target,
};

export function entryFileKeys(entry: WorkLogEntry): ReadonlyArray<string> {
  return sharedEntryFileKeys(entry, DESKTOP_OPTIONS);
}

export function summarizeToolCallGroup(
  entries: ReadonlyArray<WorkLogEntry>,
): ToolCallGroupSummary | null {
  return sharedSummarizeToolCallGroup(entries, DESKTOP_OPTIONS);
}
