// FILE: threadSummaryOutputCreation.logic.ts
// Purpose: Composer-only output creation prompts from thread summary.
// Layer: Pure presentation behavior

import { msg } from "gt-react";

import { activeMossLocale, m } from "~/i18n/catalog";
import type { ThreadSummaryOutputKind } from "./ThreadSummaryPanel";

export function createThreadSummaryOutputPrompt(
  kind: ThreadSummaryOutputKind,
  locale: string = activeMossLocale(),
): string {
  switch (kind) {
    case "document":
      return m(
        msg("Create a new document with {plugin}. Start by asking me what it should be about.", {
          $locale: locale,
          plugin: "[@Documents](plugin://documents@openai-primary-runtime)",
        }),
      );
    case "presentation":
      return m(
        msg(
          "Create a new presentation with {plugin}. Start by asking me what it should be about.",
          {
            $locale: locale,
            plugin: "[@Presentations](plugin://presentations@openai-primary-runtime)",
          },
        ),
      );
    case "spreadsheet":
      return m(
        msg("Create a new spreadsheet with {plugin}. Start by asking me what it should be about.", {
          $locale: locale,
          plugin: "[@Spreadsheets](plugin://spreadsheets@openai-primary-runtime)",
        }),
      );
    case "site":
      return m(
        msg("Create a new site with {plugin}. Start by asking me what it should be about.", {
          $locale: locale,
          plugin: "[@Sites](plugin://sites@openai-bundled)",
        }),
      );
  }
}

export function appendThreadSummaryOutputPrompt(
  currentDraft: string,
  kind: ThreadSummaryOutputKind,
  locale: string = activeMossLocale(),
): string {
  const outputPrompt = createThreadSummaryOutputPrompt(kind, locale);
  const separator = currentDraft.length > 0 && !/\s$/u.test(currentDraft) ? " " : "";
  return `${currentDraft}${separator}${outputPrompt}`;
}
