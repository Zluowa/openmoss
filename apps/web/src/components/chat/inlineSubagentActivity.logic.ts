// Inline subagent sentence.
// i18n: subagents.activity.summary

import { msg } from "gt-react";

import { m } from "~/i18n/catalog";

export type InlineSubagentStatus =
  | "active"
  | "updated"
  | "interrupted"
  | "completed"
  | "failed"
  | "progress";

export interface InlineSubagentNameList {
  readonly visibleNames: readonly string[];
  readonly hiddenCount: number;
}

/** Codex shows every name up to three, then the first two plus a hidden count. */
export function selectInlineSubagentNames(names: readonly string[]): InlineSubagentNameList {
  const visible = names.map((name) => name.trim()).filter((name) => name.length > 0);
  if (visible.length <= 3) {
    return { visibleNames: visible, hiddenCount: 0 };
  }
  return { visibleNames: visible.slice(0, 2), hiddenCount: visible.length - 2 };
}

export function formatInlineSubagentNameList(names: readonly string[], locale: string): string {
  const { visibleNames, hiddenCount } = selectInlineSubagentNames(names);
  const [first, second, third] = visibleNames;
  if (first === undefined) return "";
  if (second === undefined) return first;
  if (hiddenCount > 0) {
    return m(
      msg("{first}, {second} and {count} more", {
        $locale: locale,
        first,
        second,
        count: hiddenCount,
      }),
    );
  }
  if (third === undefined) {
    return m(msg("{first} and {second}", { $locale: locale, first, second }));
  }
  return m(msg("{first}, {second} and {third}", { $locale: locale, first, second, third }));
}
