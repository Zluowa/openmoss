// The GitHub inbox list as the client holds it: the first page plus every later page read so
// far, and how a later page joins it.
import {
  GITHUB_PERSONAL_PROJECT_ID,
  type GitHubInboxItem,
  type GitHubInboxListMoreResult,
  type GitHubInboxListName,
  type GitHubInboxListResult,
} from "@moss/contracts";

/** One `githubInbox.listMore` call: which lists to continue, by their batch's `repository`. */
export interface GitHubInboxMoreRequest {
  readonly lists: ReadonlyArray<{
    readonly repository: string;
    readonly list: GitHubInboxListName;
  }>;
}

export type GitHubInboxListData = GitHubInboxListResult & {
  /** Every later page asked for since the first one, so reading the list again reaches the
   *  same depth. */
  readonly moreRequests?: ReadonlyArray<GitHubInboxMoreRequest>;
};

function itemKey(item: Pick<GitHubInboxItem, "repository" | "number">): string {
  return `${item.repository.toLowerCase()}#${item.number}`;
}

/**
 * Add a later page to the list. A row read again replaces the one held, except that a row under
 * "My GitHub" never takes the place of the same item under its project, and an item once known
 * to involve the viewer stays so (a later page may have been read without that search).
 */
export function mergeGitHubInboxPage(
  list: GitHubInboxListData,
  page: GitHubInboxListMoreResult,
  request: GitHubInboxMoreRequest,
): GitHubInboxListData {
  const items = new Map(list.items.map((item) => [itemKey(item), item]));
  for (const incoming of page.items) {
    const key = itemKey(incoming);
    const held = items.get(key);
    if (!held) {
      items.set(key, incoming);
      continue;
    }
    if (
      incoming.projectId === GITHUB_PERSONAL_PROJECT_ID &&
      held.projectId !== GITHUB_PERSONAL_PROJECT_ID
    ) {
      continue;
    }
    items.set(
      key,
      held.viewerInvolvement?.involved && !incoming.viewerInvolvement?.involved
        ? {
            ...incoming,
            viewerInvolvement: {
              authored: false,
              assigned: false,
              ...incoming.viewerInvolvement,
              involved: true,
            },
          }
        : incoming,
    );
  }
  const continued = new Map(
    page.repositoryBatches.map((batch) => [batch.repository.toLowerCase(), batch]),
  );
  const asked = new Set(request.lists.map(({ repository }) => repository.toLowerCase()));
  return {
    ...list,
    items: [...items.values()],
    // A batch asked for and not answered has left the inbox.
    repositoryBatches: list.repositoryBatches.flatMap((batch) => {
      const key = batch.repository.toLowerCase();
      const next = continued.get(key);
      return next ? [next] : asked.has(key) ? [] : [batch];
    }),
    nextCursor: page.nextCursor,
    moreRequests: [...(list.moreRequests ?? []), request],
  };
}
