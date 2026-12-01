// FILE: pullRequestStatePresentation.tsx
// Purpose: Single source of truth for how a pull request's (and an issue's) state renders —
//          the sidebar thread badge, kanban card chip, list rows, detail panel, and dock tab
//          all resolve label, color, and glyph from here so no surface can drift. Icons come
//          from the three-node Central "reversed" family (pull-request / draft /
//          request-closed / merge-conflict / merged-simple).
// Layer: Pull request presentation
// Exports: PrStatePresentation, resolvePrStatePresentation, prStateLabelText, PR_STATE_PRESENTATION_ICONS,
//          IssueStatePresentation, resolveIssueStatePresentation, ISSUE_STATE_PRESENTATION_ICONS,
//          PullRequestConflictIcon

import type { GitHubIssueState, GitHubIssueStateReason } from "@moss/contracts";

import {
  GitMergeConflictIcon,
  GitMergedSimpleIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  IssueClosedIcon,
  IssueNotPlannedIcon,
  IssueOpenedIcon,
  type LucideIcon,
} from "~/lib/icons";

import { cn } from "~/lib/utils";
import { m } from "~/i18n/catalog";
import { msg } from "gt-react";

/**
 * Shared PR-state presentation so every PR surface labels, colors, and glyphs PRs identically.
 * Colors follow the Moss design standard, where color only carries meaning: open work is ink,
 * finished work (merged, completed) is success green, a conflict is a warning, and drafts and
 * dismissed work are muted. The glyph's shape tells the states apart.
 */
export interface PrStatePresentation {
  label: "PR open" | "PR closed" | "PR merged" | "PR draft" | "PR has conflicts";
  colorClass: string;
  iconKind: "pull-request" | "draft" | "pull-request-closed" | "merged-simple" | "merge-conflict";
}

const PR_STATE_LABEL_TEXT: Record<PrStatePresentation["label"], string> = {
  "PR open": msg("PR open"),
  "PR closed": msg("PR closed"),
  "PR merged": msg("PR merged"),
  "PR draft": msg("PR draft"),
  "PR has conflicts": msg("PR has conflicts"),
};

export function prStateLabelText(label: PrStatePresentation["label"]): string {
  return m(PR_STATE_LABEL_TEXT[label]);
}

export const PR_STATE_PRESENTATION_ICONS: Record<PrStatePresentation["iconKind"], LucideIcon> = {
  "pull-request": GitPullRequestIcon,
  draft: GitPullRequestDraftIcon,
  "pull-request-closed": GitPullRequestClosedIcon,
  "merged-simple": GitMergedSimpleIcon,
  "merge-conflict": GitMergeConflictIcon,
};

/**
 * Draft and mergeability are optional because persisted `lastKnownPr` entries written
 * before those fields existed lack them; absence falls back to the plain state badge.
 * Precedence for open PRs: conflicts (actionable) over draft (informational).
 */
export function resolvePrStatePresentation(pr: {
  state: "open" | "closed" | "merged";
  isDraft?: boolean | undefined;
  mergeability?: "mergeable" | "conflicting" | "unknown" | undefined;
}): PrStatePresentation {
  if (pr.state === "open") {
    // Draft outranks conflicts: a draft isn't heading for a merge yet, so its state stays
    // "draft" (git semantics). Conflicts surface once the PR is actually mergeable work.
    if (pr.isDraft === true) {
      return {
        // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
        label: "PR draft",
        // GitHub renders drafts gray; reuse the closed treatment so draft reads as "not live yet".
        colorClass: "text-muted-foreground",
        iconKind: "draft",
      };
    }
    if (pr.mergeability === "conflicting") {
      return {
        // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
        label: "PR has conflicts",
        // The same red as a failed check, so one red means "something is wrong" everywhere.
        colorClass: "text-warning",
        iconKind: "merge-conflict",
      };
    }
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "PR open",
      // Match the diff "+" green so an opened PR reads as the same positive signal.
      colorClass: "text-foreground",
      iconKind: "pull-request",
    };
  }
  if (pr.state === "closed") {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "PR closed",
      colorClass: "text-muted-foreground",
      iconKind: "pull-request-closed",
    };
  }
  return {
    // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
    label: "PR merged",
    colorClass: "text-status-success",
    iconKind: "merged-simple",
  };
}

/** Shared issue-state presentation: the issue counterpart of {@link PrStatePresentation}. */
export interface IssueStatePresentation {
  label: "Issue open" | "Issue closed" | "Issue not planned";
  /** Short visible state word for badges ("Closed"); `label` is the accessible name. */
  shortLabel: "Open" | "Closed" | "Not planned";
  colorClass: string;
  iconKind: "issue-opened" | "issue-closed" | "issue-not-planned";
}

export const ISSUE_STATE_PRESENTATION_ICONS: Record<
  IssueStatePresentation["iconKind"],
  LucideIcon
> = {
  "issue-opened": IssueOpenedIcon,
  "issue-closed": IssueClosedIcon,
  "issue-not-planned": IssueNotPlannedIcon,
};

/**
 * GitHub's issue colors on the pull request tokens: open is the same green as an open pull
 * request, completed is the merged purple (the work landed), and not planned or duplicate is
 * the neutral grey of a closed pull request.
 */
export function resolveIssueStatePresentation(issue: {
  state: GitHubIssueState;
  stateReason: GitHubIssueStateReason | null;
}): IssueStatePresentation {
  if (issue.state === "open") {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Issue open",
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      shortLabel: "Open",
      colorClass: "text-foreground",
      iconKind: "issue-opened",
    };
  }
  if (issue.stateReason === "not-planned" || issue.stateReason === "duplicate") {
    return {
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      label: "Issue not planned",
      // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
      shortLabel: "Not planned",
      colorClass: "text-muted-foreground",
      iconKind: "issue-not-planned",
    };
  }
  return {
    // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
    label: "Issue closed",
    // oxlint-disable-next-line moss/no-untranslated-copy -- a key; the screen translates it
    shortLabel: "Closed",
    colorClass: "text-status-success",
    iconKind: "issue-closed",
  };
}

/**
 * The "this pull request has conflicts" glyph, for surfaces that call the conflict out beside
 * their own copy (a meta row, an environment row) rather than through the state glyph. It
 * resolves the icon and the red from the table above, so a surface can't reach for a generic
 * alert icon or amber and quietly disagree with the badge sitting next to it. The ink is the
 * point, so callers pass size only.
 */
export function PullRequestConflictIcon({ className }: { className?: string }) {
  const presentation = resolvePrStatePresentation({ state: "open", mergeability: "conflicting" });
  const Icon = PR_STATE_PRESENTATION_ICONS[presentation.iconKind];
  return <Icon aria-hidden className={cn("shrink-0", presentation.colorClass, className)} />;
}
