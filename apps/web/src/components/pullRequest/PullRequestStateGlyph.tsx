// FILE: PullRequestStateGlyph.tsx
// Purpose: State glyphs for GitHub items: a pull request (open/draft/closed/merged/conflicts),
//          an issue (open/closed/not planned), and the inbox item glyph that picks between them.
//          Shared by the list rows, the item header, and the dock tab chip. Icon and color come
//          from pullRequestStatePresentation, the same mapping the sidebar thread badge and
//          kanban chip use, so every surface renders a given state identically.
// Layer: Pull request presentation
// Exports: PullRequestStateGlyph, IssueStateGlyph, GitHubItemStateGlyph, pullRequestStateLabel

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import type {
  GitHubInboxItem,
  GitHubIssueState,
  GitHubIssueStateReason,
  GitPullRequestMergeability,
  PullRequestState,
} from "@moss/contracts";

import { cn } from "~/lib/utils";
import { useTranslation, type TranslationKey } from "~/localization";
import {
  ISSUE_STATE_PRESENTATION_ICONS,
  PR_STATE_PRESENTATION_ICONS,
  resolveIssueStatePresentation,
  resolvePrStatePresentation,
} from "./pullRequestStatePresentation";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

const SIZE_CLASS_NAME = {
  sm: "size-4",
  md: "size-[1.125rem]",
} as const;

type GlyphSize = keyof typeof SIZE_CLASS_NAME;

/** Short visible state word for a pull request ("Draft", "Merged"), as badges and tooltips say it. */
export function pullRequestStateLabel(
  state: PullRequestState,
  isDraft: boolean,
  mergeability: GitPullRequestMergeability | undefined,
): string {
  if (isDraft && state === "open") return m(msg("Draft"));
  if (state === "open" && mergeability === "conflicting") return m(msg("Has conflicts"));
  if (state === "open") return m(msg("Open"));
  if (state === "merged") return m(msg("Merged"));
  return m(msg("Closed"));
}

/** The words a state glyph and pill show, in the reader's language. */
export const STATE_WORD_KEYS: Record<string, TranslationKey> = {
  Open: "codeReview.stateWord.open",
  Closed: "codeReview.stateWord.closed",
  Merged: "codeReview.stateWord.merged",
  Draft: "codeReview.stateWord.draft",
  "Has conflicts": "codeReview.stateWord.conflicts",
  "Not planned": "codeReview.stateWord.notPlanned",
};

export const GLYPH_LABEL_KEYS: Record<string, TranslationKey> = {
  "PR open": "codeReview.glyph.prOpen",
  "PR closed": "codeReview.glyph.prClosed",
  "PR merged": "codeReview.glyph.prMerged",
  "PR draft": "codeReview.glyph.prDraft",
  "PR has conflicts": "codeReview.glyph.prConflicts",
  "Issue open": "codeReview.glyph.issueOpen",
  "Issue closed": "codeReview.glyph.issueClosed",
  "Issue not planned": "codeReview.glyph.issueNotPlanned",
};

function translated(
  t: (key: TranslationKey) => string,
  keys: Record<string, TranslationKey>,
  word: string,
): string {
  const key = keys[word];
  return key ? t(key) : word;
}

// Draft always shows as draft (a draft isn't heading for a merge); an open non-draft PR
// with conflicts shows the conflict glyph — precedence lives in resolvePrStatePresentation
// so the thread badge, kanban chip, and every PR surface agree.
export function PullRequestStateGlyph({
  state,
  isDraft,
  mergeability,
  size: sizeProp,
  className,
}: {
  state: PullRequestState;
  isDraft: boolean;
  mergeability?: GitPullRequestMergeability | undefined;
  size?: GlyphSize;
  className?: string;
}) {
  const { t } = useTranslation();
  const size = sizeProp ?? "sm";
  const presentation = resolvePrStatePresentation({ state, isDraft, mergeability });
  const Icon = PR_STATE_PRESENTATION_ICONS[presentation.iconKind];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "flex shrink-0 items-center justify-center",
              SIZE_CLASS_NAME[size],
              className,
            )}
            role="img"
            aria-label={translated(t, GLYPH_LABEL_KEYS, presentation.label)}
          />
        }
      >
        <Icon className={cn("size-full", presentation.colorClass)} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup side="top">
        {translated(t, STATE_WORD_KEYS, pullRequestStateLabel(state, isDraft, mergeability))}
      </TooltipPopup>
    </Tooltip>
  );
}

export function IssueStateGlyph({
  state,
  stateReason,
  size: sizeProp,
  className,
}: {
  state: GitHubIssueState;
  stateReason: GitHubIssueStateReason | null;
  size?: GlyphSize;
  className?: string;
}) {
  const { t } = useTranslation();
  const size = sizeProp ?? "sm";
  const presentation = resolveIssueStatePresentation({ state, stateReason });
  const Icon = ISSUE_STATE_PRESENTATION_ICONS[presentation.iconKind];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "flex shrink-0 items-center justify-center",
              SIZE_CLASS_NAME[size],
              className,
            )}
            role="img"
            aria-label={translated(t, GLYPH_LABEL_KEYS, presentation.label)}
          />
        }
      >
        <Icon className={cn("size-full", presentation.colorClass)} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup side="top">
        {translated(t, STATE_WORD_KEYS, presentation.shortLabel)}
      </TooltipPopup>
    </Tooltip>
  );
}

/** The state glyph of an inbox row, whichever kind it is. */
export function GitHubItemStateGlyph({
  item,
  size,
  className,
}: {
  item: GitHubInboxItem;
  size?: GlyphSize;
  className?: string;
}) {
  return item.kind === "pullRequest" ? (
    <PullRequestStateGlyph
      state={item.state}
      isDraft={item.isDraft}
      mergeability={item.mergeability}
      {...(size ? { size } : {})}
      {...(className ? { className } : {})}
    />
  ) : (
    <IssueStateGlyph
      state={item.state}
      stateReason={item.stateReason}
      {...(size ? { size } : {})}
      {...(className ? { className } : {})}
    />
  );
}
