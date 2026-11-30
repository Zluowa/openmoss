import {
  GITHUB_PERSONAL_PROJECT_ID,
  type GitHubInboxItem,
  type GitHubInboxRepositoryBatch,
  type ProjectId,
} from "@moss/contracts";
import { describe, expect, it } from "vitest";

import { mergeGitHubInboxPage, type GitHubInboxListData } from "./githubInboxPages";

const project = "project-a" as ProjectId;

function issue(
  number: number,
  overrides: { projectId?: ProjectId; involved?: boolean; title?: string } = {},
): GitHubInboxItem {
  const projectId = overrides.projectId ?? project;
  return {
    kind: "issue",
    projectId,
    projectTitle: "A",
    projectContexts: [{ projectId, projectTitle: "A", isPinned: false }],
    repository: "Acme/Widgets",
    number,
    title: overrides.title ?? `Issue ${number}`,
    url: `https://github.com/Acme/Widgets/issues/${number}`,
    author: null,
    state: "open",
    stateReason: null,
    labels: [],
    assignees: [],
    commentCount: 0,
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    closedAt: null,
    isPinned: false,
    viewerInvolvement: {
      authored: false,
      assigned: false,
      involved: overrides.involved === true,
    },
  };
}

function batch(repository: string, truncatedIssues: boolean): GitHubInboxRepositoryBatch {
  return {
    repository,
    projectIds: [project],
    truncatedPullRequests: false,
    truncatedIssues,
    fetchedAt: "2026-09-02T00:00:00.000Z",
  };
}

function list(items: GitHubInboxItem[]): GitHubInboxListData {
  return {
    viewer: "octocat",
    items,
    errors: [],
    repositoryBatches: [batch("Acme/Widgets", true), batch("acme/gone", true)],
    rateLimit: null,
    reviewRequestedCount: 0,
    reviewRequestedCountIncomplete: false,
    nextCursor: "page-2",
  };
}

describe("mergeGitHubInboxPage", () => {
  it("adds the page's rows, takes its batches and cursor, and remembers what was asked", () => {
    const request = {
      lists: [
        { repository: "Acme/Widgets", list: "issues" as const },
        { repository: "acme/gone", list: "issues" as const },
      ],
    };
    const merged = mergeGitHubInboxPage(
      list([issue(3), issue(2)]),
      {
        items: [issue(2, { title: "Read again" }), issue(1)],
        repositoryBatches: [batch("Acme/Widgets", false)],
        nextCursor: null,
      },
      request,
    );

    expect(merged.items.map((item) => [item.number, item.title])).toEqual([
      [3, "Issue 3"],
      [2, "Read again"],
      [1, "Issue 1"],
    ]);
    // A batch asked for and not answered has left the inbox.
    expect(merged.repositoryBatches).toEqual([batch("Acme/Widgets", false)]);
    expect(merged.nextCursor).toBeNull();
    expect(merged.moreRequests).toEqual([request]);
  });

  it("keeps an item under its project and keeps what is known of the viewer's involvement", () => {
    const merged = mergeGitHubInboxPage(
      list([
        issue(5),
        issue(6, { involved: true }),
        issue(7, { projectId: GITHUB_PERSONAL_PROJECT_ID }),
      ]),
      {
        items: [
          issue(5, { projectId: GITHUB_PERSONAL_PROJECT_ID }),
          issue(6, { involved: false }),
          issue(7),
        ],
        repositoryBatches: [],
        nextCursor: "page-3",
      },
      { lists: [] },
    );

    expect(
      merged.items.map((item) => [item.number, item.projectId, item.viewerInvolvement?.involved]),
    ).toEqual([
      [5, project, false],
      [6, project, true],
      [7, project, false],
    ]);
  });
});
