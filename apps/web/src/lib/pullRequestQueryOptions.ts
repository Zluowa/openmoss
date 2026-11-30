import type { PullRequestDetail, PullRequestDetailInput, ThreadId } from "@moss/contracts";
import { mutationOptions, queryOptions, type QueryClient } from "@tanstack/react-query";

import { ensureNativeApi } from "~/nativeApi";
import {
  GITHUB_ITEM_DETAIL_POLL_INTERVAL_MS,
  GITHUB_ITEM_DETAIL_STALE_TIME_MS,
} from "./githubInboxQueryOptions";

// Pull request lists live in the GitHub inbox query (`githubInboxQueryOptions.ts`); these keys
// cover pull request detail and diff only.
export const pullRequestQueryKeys = {
  all: ["pull-requests"] as const,
  detail: (input: PullRequestDetailInput | null) =>
    [
      "pull-requests",
      "detail",
      input?.projectId ?? null,
      input?.repository ?? null,
      input?.number ?? null,
    ] as const,
  diff: (input: PullRequestDetailInput | null) =>
    [
      "pull-requests",
      "diff",
      input?.projectId ?? null,
      input?.repository ?? null,
      input?.number ?? null,
    ] as const,
  autoFix: (threadId: ThreadId | null) => ["pull-requests", "auto-fix", threadId] as const,
};

/** Distinguish a cold-load failure from a background failure with usable cached data. */
export function pullRequestQueryErrorState<TData, TError>(
  query: { data: TData | undefined; error: TError | null; isError: boolean },
  enabled = true,
): { initialError: TError | null; backgroundError: TError | null } {
  if (!enabled || !query.isError) return { initialError: null, backgroundError: null };
  return query.data === undefined
    ? { initialError: query.error, backgroundError: null }
    : { initialError: null, backgroundError: query.error };
}

/** The detail as cached: with every later page of review comments read so far. */
export type PullRequestDetailData = PullRequestDetail & {
  /** Later pages held, so reading the detail again reaches the same depth. */
  readonly reviewCommentPagesRead?: number;
};

async function readReviewCommentsPage(
  detail: PullRequestDetailData,
): Promise<PullRequestDetailData> {
  if (!detail.reviewCommentsCursor) return detail;
  const page = await ensureNativeApi().pullRequests.reviewComments({
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
    cursor: detail.reviewCommentsCursor,
  });
  const comments = new Map(detail.comments.map((comment) => [comment.id, comment]));
  for (const comment of page.comments) comments.set(comment.id, comment);
  return {
    ...detail,
    comments: [...comments.values()].toSorted((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    ),
    commentsTruncated: page.nextCursor !== null,
    reviewCommentsCursor: page.nextCursor,
    reviewCommentPagesRead: (detail.reviewCommentPagesRead ?? 0) + 1,
  };
}

/** Reads the next page of review comments into the cached detail, unless the detail moved on
 * while it was read. */
export function pullRequestReviewCommentsMoreMutationOptions(queryClient: QueryClient) {
  return mutationOptions({
    networkMode: "always",
    mutationFn: async (input: PullRequestDetailInput) => {
      const queryKey = pullRequestQueryKeys.detail(input);
      const held = queryClient.getQueryData<PullRequestDetailData>(queryKey);
      if (!held?.reviewCommentsCursor) return;
      const next = await readReviewCommentsPage(held);
      queryClient.setQueryData<PullRequestDetailData>(queryKey, (latest) =>
        latest === held ? next : latest,
      );
    },
  });
}

export function pullRequestDetailQueryOptions(
  input: PullRequestDetailInput | null,
  behavior: { pollingEnabled?: boolean } = {},
) {
  const pollingEnabled = behavior.pollingEnabled ?? true;
  return queryOptions({
    queryKey: pullRequestQueryKeys.detail(input),
    queryFn: async ({ client, queryKey }) => {
      if (!input) throw new Error("Pull request detail is unavailable.");
      const held = client.getQueryData<PullRequestDetailData>(queryKey);
      let detail: PullRequestDetailData = await ensureNativeApi().pullRequests.detail(input);
      for (let page = 0; page < (held?.reviewCommentPagesRead ?? 0); page += 1) {
        detail = await readReviewCommentsPage(detail);
      }
      return detail;
    },
    enabled: input !== null,
    staleTime: GITHUB_ITEM_DETAIL_STALE_TIME_MS,
    refetchInterval: pollingEnabled ? GITHUB_ITEM_DETAIL_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: pollingEnabled,
    refetchOnReconnect: pollingEnabled,
  });
}

export function pullRequestDiffQueryOptions(input: PullRequestDetailInput | null) {
  return queryOptions({
    queryKey: pullRequestQueryKeys.diff(input),
    queryFn: () => {
      if (!input) throw new Error("Pull request diff is unavailable.");
      return ensureNativeApi().pullRequests.diff(input);
    },
    enabled: input !== null,
    staleTime: 30_000,
    gcTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
}

/** Auto-fix CI state for a thread. The server watcher changes it every minute at most. */
export function pullRequestAutoFixQueryOptions(threadId: ThreadId | null, enabled: boolean) {
  return queryOptions({
    queryKey: pullRequestQueryKeys.autoFix(threadId),
    queryFn: () => {
      if (!threadId) throw new Error("Auto-fix CI is unavailable.");
      return ensureNativeApi().pullRequests.getAutoFix({ threadId });
    },
    enabled: enabled && threadId !== null,
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}
