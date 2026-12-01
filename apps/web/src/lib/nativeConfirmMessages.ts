// FILE: nativeConfirmMessages.ts
// Purpose: Build locale-aware renderer messages that are displayed by native confirmation dialogs.
// Layer: Web UI presentation

import type { MossLocaleCode } from "../appSettings";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export function automationDeleteConfirmation(
  locale: MossLocaleCode,
  automationName: string,
): string {
  return m(msg('Delete "{automationName}"?', { $locale: locale, automationName }));
}

export function orphanedWorktreeDeleteConfirmation(
  locale: MossLocaleCode,
  worktreePath: string,
): string {
  return [
    m(msg("This thread is the only one linked to this worktree:", { $locale: locale })),
    worktreePath,
    "",
    m(msg("Delete the worktree too?", { $locale: locale })),
  ].join("\n");
}

function archivedThreadsNote(locale: MossLocaleCode): string {
  return m(
    msg("Archived threads are hidden from the sidebar but can be restored later.", {
      $locale: locale,
    }),
  );
}

function threadsHistoryClearedNote(locale: MossLocaleCode): string {
  return m(
    msg("This permanently clears conversation history for these threads.", { $locale: locale }),
  );
}

export function threadArchiveConfirmation(locale: MossLocaleCode, threadTitle: string): string {
  return [
    m(msg('Archive thread "{threadTitle}"?', { $locale: locale, threadTitle })),
    archivedThreadsNote(locale),
  ].join("\n");
}

export function threadDeleteConfirmation(locale: MossLocaleCode, threadTitle: string): string {
  return [
    m(msg('Delete thread "{threadTitle}"?', { $locale: locale, threadTitle })),
    m(msg("This permanently clears conversation history for this thread.", { $locale: locale })),
  ].join("\n");
}

export function draftDeleteConfirmation(locale: MossLocaleCode): string {
  return m(msg("Delete this draft? This removes its unsent prompt.", { $locale: locale }));
}

export function checkpointRevertConfirmation(locale: MossLocaleCode, turnCount: number): string {
  return [
    m(msg("Revert this thread to checkpoint {turnCount}?", { $locale: locale, turnCount })),
    m(msg("This will discard newer messages and turn diffs in this thread.", { $locale: locale })),
    m(msg("This action cannot be undone.", { $locale: locale })),
  ].join("\n");
}

export function latestFileChangesUndoConfirmation(locale: MossLocaleCode): string {
  return [
    m(msg("Undo the latest file changes shown in this card?", { $locale: locale })),
    m(msg("Earlier file changes will remain available to undo.", { $locale: locale })),
    m(msg("Messages and provider conversation history will be kept.", { $locale: locale })),
    m(msg("This action cannot be undone.", { $locale: locale })),
  ].join("\n");
}

export function projectThreadsArchiveConfirmation(
  locale: MossLocaleCode,
  input: {
    readonly count: number;
    readonly projectName: string;
    readonly runningCount: number;
  },
): string {
  const lines = [
    m(
      msg('Archive {count, plural, one {# thread} other {# threads}} in "{projectName}"?', {
        $locale: locale,
        count: input.count,
        projectName: input.projectName,
      }),
    ),
    archivedThreadsNote(locale),
  ];
  if (input.runningCount > 0) {
    lines.push(
      "",
      m(
        msg(
          "{runningCount, plural, one {# running thread is currently active and will be skipped.} other {# running threads are currently active and will be skipped.}}",
          { $locale: locale, runningCount: input.runningCount },
        ),
      ),
    );
  }
  return lines.join("\n");
}

export function sidebarSectionArchiveConfirmation(
  locale: MossLocaleCode,
  input: {
    readonly count: number;
    readonly sectionName: string;
    readonly runningCount: number;
    readonly externalCount: number;
  },
): string {
  const lines = [
    m(
      msg('Archive {count, plural, one {# chat} other {# chats}} in "{sectionName}"?', {
        $locale: locale,
        count: input.count,
        sectionName: input.sectionName,
      }),
    ),
    m(
      msg("Archived chats are hidden from the sidebar but can be restored later.", {
        $locale: locale,
      }),
    ),
  ];
  if (input.runningCount > 0) {
    lines.push(
      "",
      m(
        msg(
          "{runningCount, plural, one {# running chat will be skipped.} other {# running chats will be skipped.}}",
          { $locale: locale, runningCount: input.runningCount },
        ),
      ),
    );
  }
  if (input.externalCount > 0) {
    lines.push(
      "",
      m(
        msg(
          "{externalCount, plural, one {# linked chat outside this section will be skipped.} other {# linked chats outside this section will be skipped.}}",
          { $locale: locale, externalCount: input.externalCount },
        ),
      ),
    );
  }
  return lines.join("\n");
}

export function projectThreadsDeleteConfirmation(
  locale: MossLocaleCode,
  count: number,
  projectName: string,
): string {
  return [
    m(
      msg('Delete {count, plural, one {# thread} other {# threads}} in "{projectName}"?', {
        $locale: locale,
        count,
        projectName,
      }),
    ),
    threadsHistoryClearedNote(locale),
  ].join("\n");
}

export function selectedThreadsArchiveConfirmation(locale: MossLocaleCode, count: number): string {
  return [
    m(
      msg("Archive {count, plural, one {# thread} other {# threads}}?", {
        $locale: locale,
        count,
      }),
    ),
    archivedThreadsNote(locale),
  ].join("\n");
}

export function selectedThreadsDeleteConfirmation(locale: MossLocaleCode, count: number): string {
  return [
    m(
      msg("Delete {count, plural, one {# thread} other {# threads}}?", {
        $locale: locale,
        count,
      }),
    ),
    threadsHistoryClearedNote(locale),
  ].join("\n");
}

export function projectRemoveConfirmation(
  locale: MossLocaleCode,
  projectName: string,
  threadCount: number,
): string {
  const title = m(msg('Remove project "{projectName}"?', { $locale: locale, projectName }));
  if (threadCount === 0) return title;
  return [
    title,
    m(
      msg(
        "This will delete {threadCount, plural, one {# thread} other {# threads}} in this folder and remove the project.",
        { $locale: locale, threadCount },
      ),
    ),
  ].join("\n");
}
