// FILE: PullRequestSummaryTab.tsx
// Purpose: The Summary tab of the pull request detail surface — title + author line (unless the
//          host shows a GitHubItemHeader), plain meta rows (branch, reviewers, comments, checks),
//          and the Description / Checks / Comments disclosure sections. Presentation over an
//          already-loaded detail plus the comment mutation; the detail query, actions, and tab
//          switching stay in PullRequestDetailPanel.
// Layer: Pull request presentation
// Exports: PullRequestSummaryTab, PullRequestPageSummary, GitHubItemPageSummary, GitHubItemComments

import { HitArea } from "~/components/ui/hit-area";
import { LoadMore } from "~/components/ui/load-more";
import { Skeleton } from "~/components/ui/skeleton";
import type { PullRequestComment, PullRequestDetail } from "@moss/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation, type TranslationKey } from "~/localization";

import {
  PULL_REQUEST_CHECK_STATUS_LABEL_KEYS,
  summarizePullRequestChecks,
  summarizePullRequestComments,
  withStableCheckKeys,
} from "~/components/chat/environment/environmentPullRequest.logic";
import { ChatBubbleIcon, GitBranchIcon, UsersIcon } from "~/lib/icons";
import { pullRequestReviewCommentsMoreMutationOptions } from "~/lib/pullRequestQueryOptions";
import { pullRequestCommentMutationOptions } from "~/lib/pullRequestReactQuery";
import { formatTimeAgo } from "~/lib/timeFormat";
import { ensureNativeApi } from "~/nativeApi";
import { describePullRequestState } from "./pullRequestDetail.logic";
import { PullRequestActorLabel } from "./PullRequestActorLabel";
import { PullRequestCheckStatusIcon } from "./PullRequestCheckStatusIcon";
import { PullRequestConflictIcon } from "./pullRequestStatePresentation";
import { PullRequestMetaLine } from "./PullRequestMetaLine";
import { PullRequestMetaRow } from "./PullRequestMetaRow";
import { PullRequestChecksRing } from "./PullRequestChecksRing";
import { PullRequestCommentCard } from "./PullRequestCommentCard";
import {
  PullRequestCommentComposer,
  type GitHubCommentMutation,
  type GitHubCommentTarget,
  type CommentAccount,
} from "./PullRequestCommentComposer";
import { PullRequestMarkdown } from "./PullRequestMarkdown";
import { PullRequestDiffStat } from "./PullRequestDiffStat";
import { PullRequestDisclosureSection } from "./PullRequestDisclosureSection";
import { PullRequestWarningNote } from "./PullRequestWarningNote";
import {
  PR_BODY_TEXT_CLASS_NAME,
  PR_FINE_TEXT_CLASS_NAME,
  PR_META_TEXT_CLASS_NAME,
} from "./pullRequestText";
import { cn } from "~/lib/utils";

/** A branch name in the Branch meta row (head and base render identically). Plain text at the
 *  row's own size — no chip, no width cap: it gives up characters only once the row genuinely
 *  runs out of room, and then shrinks proportionally, so the long head branch yields before a
 *  short base like `main`. The title carries the full name for the truncated case. */
function BranchName({ name }: { name: string }) {
  return (
    <span className="min-w-0 truncate" title={name}>
      {name}
    </span>
  );
}

/**
 * The Summary body on the code review page, the same for pull requests and issues: the
 * description as plain markdown, then the comments. The facts (branch, reviewers, checks,
 * assignees) are the page's info column instead.
 */
export function GitHubItemPageSummary({
  body,
  workspaceRoot,
  commentCount,
  children,
}: {
  body: string;
  workspaceRoot: string;
  commentCount: number;
  /** The comments section's content, usually a GitHubItemComments. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <PullRequestMarkdown
        text={body}
        fallback={`_${t("pullRequests.summary.noDescription")}_`}
        cwd={workspaceRoot}
      />
      <div className="mt-6">
        <PullRequestDisclosureSection
          flush
          label={t("codeReview.info.comments")}
          count={commentCount}
        >
          {children}
        </PullRequestDisclosureSection>
      </div>
    </div>
  );
}

/** A GitHub item's comments, oldest first (the last two open), then the comment composer. */
export function GitHubItemComments({
  comments,
  itemUrl,
  workspaceRoot,
  warning,
  more = null,
  target,
  mutation,
  post,
  account,
  replyTitle,
}: {
  comments: ReadonlyArray<PullRequestComment>;
  itemUrl: string | null;
  workspaceRoot: string;
  /** Why some comments are missing, when they are. */
  warning: string | null;
  /** The comments have a next page, read when their end comes into view. */
  more?: { onLoadMore: () => void; loading: boolean; failed: boolean } | null;
  /** A GitHub item's comment mutation; or `post` for another source. */
  target?: GitHubCommentTarget;
  mutation: { isPending: boolean } & Partial<GitHubCommentMutation>;
  post?: (body: string) => Promise<unknown>;
  account?: CommentAccount;
  /** What a comment's Reply opens, for its tooltip. */
  replyTitle?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      {warning ? <PullRequestWarningNote>{warning}</PullRequestWarningNote> : null}
      {comments.length === 0 ? (
        more ? null : (
          <p className={cn(PR_BODY_TEXT_CLASS_NAME, "py-4 text-center text-muted-foreground")}>
            {t("codeReview.info.noComments")}
          </p>
        )
      ) : (
        <div>
          {comments.map((comment, index) => (
            <PullRequestCommentCard
              key={comment.id}
              comment={comment}
              prUrl={itemUrl}
              workspaceRoot={workspaceRoot}
              defaultOpen={index >= comments.length - 2}
              {...(replyTitle ? { replyTitle } : {})}
            />
          ))}
        </div>
      )}
      {more ? (
        <LoadMore
          rows={comments.length}
          onLoadMore={more.onLoadMore}
          loading={more.loading}
          failed={more.failed}
          label={t("codeReview.list.loading")}
          className="min-h-px space-y-2"
        >
          {more.failed ? null : (
            <>
              <Skeleton className="h-12 w-full rounded-card" />
              <Skeleton className="h-12 w-full rounded-card" />
            </>
          )}
        </LoadMore>
      ) : null}
      <PullRequestCommentComposer
        post={
          post ??
          ((body) =>
            target && mutation.mutateAsync
              ? mutation.mutateAsync({
                  projectId: target.projectId,
                  repository: target.repository,
                  number: target.number,
                  body,
                })
              : Promise.reject(new Error("No comment target.")))
        }
        pending={mutation.isPending}
        {...(account ? { account } : {})}
      />
    </div>
  );
}

function PullRequestComments({ detail }: { detail: PullRequestDetail }) {
  const { t } = useTranslation();
  const commentMutation = usePullRequestCommentMutation();
  const queryClient = useQueryClient();
  const moreMutation = useMutation(pullRequestReviewCommentsMoreMutationOptions(queryClient));
  return (
    <GitHubItemComments
      comments={detail.comments}
      itemUrl={detail.url}
      workspaceRoot={detail.workspaceRoot}
      warning={
        detail.commentsIncomplete || moreMutation.isError
          ? t("codeReview.comments.incomplete")
          : null
      }
      more={
        detail.reviewCommentsCursor
          ? {
              onLoadMore: () =>
                moreMutation.mutate({
                  projectId: detail.projectId,
                  repository: detail.repository,
                  number: detail.number,
                }),
              loading: moreMutation.isPending,
              failed: moreMutation.isError,
            }
          : null
      }
      target={detail}
      mutation={commentMutation}
    />
  );
}

/** The pull request's Summary body on the code review page. */
export function PullRequestPageSummary({ detail }: { detail: PullRequestDetail }) {
  return (
    <GitHubItemPageSummary
      body={detail.body}
      workspaceRoot={detail.workspaceRoot}
      commentCount={detail.comments.length}
    >
      <PullRequestComments detail={detail} />
    </GitHubItemPageSummary>
  );
}

function usePullRequestCommentMutation() {
  const queryClient = useQueryClient();
  return useMutation(pullRequestCommentMutationOptions(queryClient));
}

export function PullRequestSummaryTab({
  detail,
  showHeading: showHeadingProp,
}: {
  detail: PullRequestDetail;
  /** The title and author line. Off when the host already shows them in a GitHubItemHeader. */
  showHeading?: boolean;
}) {
  const { locale, t, format } = useTranslation();
  const formatText = (key: TranslationKey, values?: Record<string, string | number>) =>
    format(key, values ?? {});
  const showHeading = showHeadingProp ?? true;
  return (
    <div className="h-full overflow-y-auto">
      <section className={cn("space-y-4 px-5", showHeading ? "py-5" : "py-3")}>
        {showHeading ? (
          <div className="min-w-0">
            <h1 className="text-ui-lg font-medium">{detail.title}</h1>
            {/* Muted line, with the author the one thing lifted out of it. */}
            <PullRequestMetaLine
              className={cn(PR_META_TEXT_CLASS_NAME, "mt-1.5 flex-wrap text-muted-foreground")}
            >
              <PullRequestActorLabel
                actor={detail.author}
                className="font-medium text-foreground"
              />
              <span>{formatTimeAgo(detail.updatedAt, { locale })}</span>
              <span>{describePullRequestState(detail.state, detail.isDraft, t)}</span>
            </PullRequestMetaLine>
          </div>
        ) : null}
        <div>
          <PullRequestMetaRow
            icon={<GitBranchIcon className="size-4" />}
            label={t("codeReview.info.branch")}
          >
            {/* One line: the branch names absorb every pixel the row has spare, and only the
                separator and the counts are pinned. */}
            <span className="flex min-w-0 items-center gap-1.5">
              <BranchName name={detail.headBranch} />
              <span className="shrink-0 text-muted-foreground">›</span>
              <BranchName name={detail.baseBranch} />
              <PullRequestDiffStat
                additions={detail.additions}
                deletions={detail.deletions}
                tone="diff"
                className="ml-1 shrink-0"
              />
            </span>
          </PullRequestMetaRow>
          {/* Conflicts are a merge signal, not a state: git keeps draft/open orthogonal to
              mergeability. Red stays on the glyph only — the row text reads like the other
              meta rows, and the call to action lives in the header (a disabled Merge pill
              that says why, plus "Resolve conflicts" in its "…" menu). */}
          {detail.state === "open" && detail.mergeability === "conflicting" ? (
            <PullRequestMetaRow
              icon={<PullRequestConflictIcon className="size-4" />}
              label={t("codeReview.info.merge")}
            >
              {format("codeReview.merge.conflictsWith", { branch: detail.baseBranch })}
            </PullRequestMetaRow>
          ) : null}
          <PullRequestMetaRow
            icon={<UsersIcon className="size-4" />}
            label={t("codeReview.info.reviewers")}
          >
            {detail.reviewers.length === 0 ? (
              <span className="text-muted-foreground">{t("codeReview.info.none")}</span>
            ) : (
              <span className="flex flex-wrap items-center gap-1.5">
                {detail.reviewers.map((actor) => (
                  <PullRequestActorLabel
                    key={actor.login}
                    actor={actor}
                    className={cn(PR_FINE_TEXT_CLASS_NAME, "max-w-[8rem]")}
                  />
                ))}
              </span>
            )}
          </PullRequestMetaRow>
          <PullRequestMetaRow
            icon={<ChatBubbleIcon className="size-4" />}
            label={t("codeReview.info.comments")}
          >
            {summarizePullRequestComments(detail.comments.length, false, formatText)}
          </PullRequestMetaRow>
          {/* Tone tinting intentionally omitted: the summary reads as plain metadata
              here, matching the muted meta rows around it. */}
          <PullRequestMetaRow
            icon={<PullRequestChecksRing checks={detail.checks} />}
            label={t("codeReview.info.checks")}
          >
            {summarizePullRequestChecks(detail.checks, formatText).label}
          </PullRequestMetaRow>
        </div>
      </section>
      {/* No edit pencil here: there is no backend "edit PR description" action to back it. */}
      <PullRequestDisclosureSection label={t("pullRequests.summary.description")}>
        <PullRequestMarkdown
          text={detail.body}
          fallback={`_${t("pullRequests.summary.noDescription")}_`}
          cwd={detail.workspaceRoot}
        />
      </PullRequestDisclosureSection>
      <PullRequestDisclosureSection
        label={t("codeReview.info.checks")}
        count={detail.checks.length}
      >
        <div className="space-y-1">
          {detail.checks.length === 0 ? (
            <p className={cn(PR_META_TEXT_CLASS_NAME, "text-muted-foreground")}>
              {t("codeReview.checks.noneReported")}
            </p>
          ) : (
            withStableCheckKeys(detail.checks).map(({ key, check }) => (
              <HitArea
                key={key}
                type="button"
                disabled={!check.url}
                onClick={() => check.url && void ensureNativeApi().shell.openExternal(check.url)}
                className={cn(
                  PR_META_TEXT_CLASS_NAME,
                  // The row bleeds past the panel padding and pays the same amount back as
                  // its own padding, so the hover surface keeps a halo while the glyph and
                  // the status label still sit on the section title's verticals. The width
                  // is explicit because a button sizes to fit-content, not to its parent.
                  "-mx-2 flex w-[calc(100%+1rem)] items-center gap-2 rounded-row px-2 py-1.5 text-left hover:bg-muted/50 disabled:hover:bg-transparent",
                )}
              >
                <PullRequestCheckStatusIcon status={check.status} />
                <span className="min-w-0 flex-1 truncate">{check.name}</span>
                <span className="text-muted-foreground">
                  {t(PULL_REQUEST_CHECK_STATUS_LABEL_KEYS[check.status])}
                </span>
              </HitArea>
            ))
          )}
        </div>
      </PullRequestDisclosureSection>
      {/* Open by default so the comment composer is immediately reachable. */}
      <PullRequestDisclosureSection
        label={t("codeReview.info.comments")}
        count={detail.comments.length}
      >
        <PullRequestComments detail={detail} />
      </PullRequestDisclosureSection>
    </div>
  );
}
