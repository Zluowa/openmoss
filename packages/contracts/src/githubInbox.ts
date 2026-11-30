import { Schema } from "effect";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas";
import {
  GitHubViewerInvolvement,
  PullRequestActor,
  PullRequestComment,
  PullRequestDetailInput,
  PullRequestLabel,
  PullRequestListEntry,
  PullRequestProjectContext,
  PullRequestState,
} from "./pullRequests";

// The inbox lists pull requests and issues for the GitHub repositories of the projects added in
// Moss. Detail, diff, actions, comments, and pins for pull requests stay in `pullRequests.ts`.
//
// Pins: `pullRequests.setPinned` pins issues too. GitHub numbers pull requests and issues from one
// sequence per repository, so (project, repository, number) identifies either kind and the pin
// table needs no kind column.

const GitHubConnectionTicket = Schema.String.check(Schema.isUUID(4));
export const GitHubConnectionInput = Schema.Union([
  // `install` starts (or joins) the one-click GitHub CLI install; `status` reports its progress.
  Schema.Struct({ op: Schema.Literals(["status", "install"]) }),
  Schema.Struct({
    op: Schema.Literals(["start", "poll", "cancel"]),
    requestId: GitHubConnectionTicket,
  }),
]);
export type GitHubConnectionInput = typeof GitHubConnectionInput.Type;
export const GitHubConnectionResult = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("connected"),
    login: TrimmedNonEmptyString.check(Schema.isMaxLength(39)),
  }),
  Schema.Struct({
    state: Schema.Literal("pending"),
    code: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/u))),
  }),
  Schema.Struct({
    state: Schema.Literal("installing"),
    phase: Schema.Literals(["downloading", "installing", "verifying"]),
    /** How much of the download has arrived, when its size is known. */
    percent: Schema.optional(NonNegativeInt.check(Schema.isLessThanOrEqualTo(100))),
  }),
  Schema.Struct({
    state: Schema.Literal("installFailed"),
    reason: Schema.Literals(["unsupported", "download-failed", "install-failed", "verify-failed"]),
  }),
  Schema.Struct({
    state: Schema.Literals([
      "disconnected",
      "missing",
      "unavailable",
      "failed",
      "busy",
      "cancelled",
      "expired",
    ]),
  }),
]);
export type GitHubConnectionResult = typeof GitHubConnectionResult.Type;

/**
 * The built-in scope for the signed-in person's own pull requests and issues (authored, awaiting
 * their review, assigned) from anywhere on GitHub. It is not a Moss project: it has no folder,
 * cannot host an agent thread, and is listed even when the person has no projects at all. Its
 * rows carry this id where a project id would go, so filters, pins and detail views keep working.
 */
export const GITHUB_PERSONAL_PROJECT_ID = "github-personal" as ProjectId;
export const GITHUB_PERSONAL_PROJECT_TITLE = "My GitHub";

export const GitHubInboxItemKind = Schema.Literals(["pullRequest", "issue"]);
export type GitHubInboxItemKind = typeof GitHubInboxItemKind.Type;

/** Open, or closed including merged pull requests. */
export const GitHubInboxState = Schema.Literals(["open", "closed"]);
export type GitHubInboxState = typeof GitHubInboxState.Type;

export const GitHubInboxSort = Schema.Literals(["created", "updated"]);
export type GitHubInboxSort = typeof GitHubInboxSort.Type;

export const GitHubIssueState = Schema.Literals(["open", "closed"]);
export type GitHubIssueState = typeof GitHubIssueState.Type;

/** Why a closed issue was closed. Null for open issues and for issues closed without a reason. */
export const GitHubIssueStateReason = Schema.Literals(["completed", "not-planned", "duplicate"]);
export type GitHubIssueStateReason = typeof GitHubIssueStateReason.Type;

export const GitHubIssueListEntry = Schema.Struct({
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  projectContexts: Schema.Array(PullRequestProjectContext),
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  author: Schema.NullOr(PullRequestActor),
  state: GitHubIssueState,
  stateReason: Schema.NullOr(GitHubIssueStateReason),
  labels: Schema.Array(PullRequestLabel),
  assignees: Schema.Array(PullRequestActor),
  commentCount: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  isPinned: Schema.Boolean,
  viewerInvolvement: GitHubViewerInvolvement,
});
export type GitHubIssueListEntry = typeof GitHubIssueListEntry.Type;

export const GitHubInboxPullRequestItem = Schema.Struct({
  kind: Schema.Literal("pullRequest"),
  ...PullRequestListEntry.fields,
});
export type GitHubInboxPullRequestItem = typeof GitHubInboxPullRequestItem.Type;

export const GitHubInboxIssueItem = Schema.Struct({
  kind: Schema.Literal("issue"),
  ...GitHubIssueListEntry.fields,
});
export type GitHubInboxIssueItem = typeof GitHubInboxIssueItem.Type;

export const GitHubInboxItem = Schema.Union([GitHubInboxPullRequestItem, GitHubInboxIssueItem]);
export type GitHubInboxItem = typeof GitHubInboxItem.Type;

/**
 * One superset per state and sort. Project, kind, involvement, label, and text filters are applied by the
 * client, so switching them never reaches GitHub.
 */
export const GitHubInboxListInput = Schema.Struct({
  state: GitHubInboxState,
  /** Omitted by older clients, which use the last-updated order. */
  sort: Schema.optional(GitHubInboxSort),
  forceRefresh: Schema.optional(Schema.Boolean),
});
export type GitHubInboxListInput = typeof GitHubInboxListInput.Type;

export const GitHubInboxListErrorReason = Schema.Literals(["unavailable", "rate-limited"]);
export type GitHubInboxListErrorReason = typeof GitHubInboxListErrorReason.Type;

/**
 * A project or repository whose items are missing or stale. `repository` is null when the
 * project's repository inventory could not be read. `showingCachedData` means the repository's
 * last good snapshot is still in `items`, so the note is a warning rather than a gap.
 */
export const GitHubInboxListError = Schema.Struct({
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  repository: Schema.NullOr(TrimmedNonEmptyString),
  message: TrimmedNonEmptyString,
  reason: GitHubInboxListErrorReason,
  retryAt: Schema.NullOr(IsoDateTime),
  showingCachedData: Schema.Boolean,
});
export type GitHubInboxListError = typeof GitHubInboxListError.Type;

export const GitHubInboxRepositoryBatch = Schema.Struct({
  repository: TrimmedNonEmptyString,
  projectIds: Schema.Array(ProjectId),
  /** The repository has more of this kind than the rows read so far; `githubInbox.listMore`
   *  continues from the list's `nextCursor`. */
  truncatedPullRequests: Schema.Boolean,
  truncatedIssues: Schema.Boolean,
  /** The search for what involves the viewer in this repository has more than was read. */
  truncatedInvolvement: Schema.optional(Schema.Boolean),
  /**
   * How far down each truncated list has been read: the timestamp, in the list's sort, of its
   * last row. Rows older than that may still have newer neighbours GitHub has not returned.
   */
  pullRequestsThrough: Schema.optional(Schema.NullOr(IsoDateTime)),
  issuesThrough: Schema.optional(Schema.NullOr(IsoDateTime)),
  involvementThrough: Schema.optional(Schema.NullOr(IsoDateTime)),
  /** How many pull requests and issues the repository has in the listed state, which can be more
   *  than the rows returned. Absent from servers that predate the fields. */
  totalPullRequests: Schema.optional(Schema.Number),
  totalIssues: Schema.optional(Schema.Number),
  fetchedAt: IsoDateTime,
});
export type GitHubInboxRepositoryBatch = typeof GitHubInboxRepositoryBatch.Type;

/** Latest GitHub GraphQL budget seen by the server. */
export const GitHubInboxRateLimit = Schema.Struct({
  remaining: NonNegativeInt,
  resetAt: IsoDateTime,
});
export type GitHubInboxRateLimit = typeof GitHubInboxRateLimit.Type;

export const GitHubInboxListResult = Schema.Struct({
  /** Older servers did not report inventory separately from an empty GitHub result. */
  repositoryState: Schema.optional(Schema.Literals(["configured", "none", "incomplete"])),
  /**
   * The viewer's own search across GitHub ({@link GITHUB_PERSONAL_PROJECT_ID}): `loaded` even when
   * it found nothing, `unavailable` when it could not run. Absent from older servers.
   */
  personalState: Schema.optional(Schema.Literals(["loaded", "unavailable"])),
  viewer: Schema.NullOr(TrimmedNonEmptyString),
  items: Schema.Array(GitHubInboxItem),
  errors: Schema.Array(GitHubInboxListError),
  repositoryBatches: Schema.Array(GitHubInboxRepositoryBatch),
  rateLimit: Schema.NullOr(GitHubInboxRateLimit),
  /** Open pull requests awaiting the viewer's review, including team requests. Zero for closed. */
  reviewRequestedCount: NonNegativeInt,
  /** True when a repository could not be counted, so the count is a lower bound. */
  reviewRequestedCountIncomplete: Schema.Boolean,
  /** Where the truncated batches continue; null or absent once every list is read to its end. */
  nextCursor: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
});
export type GitHubInboxListResult = typeof GitHubInboxListResult.Type;

/** One of the lists a batch is read from. */
export const GitHubInboxListName = Schema.Literals(["pullRequests", "issues", "involvement"]);
export type GitHubInboxListName = typeof GitHubInboxListName.Type;

/** The next page of the lists named, read from where `cursor` left each of them. */
export const GitHubInboxListMoreInput = Schema.Struct({
  state: GitHubInboxState,
  sort: GitHubInboxSort,
  cursor: TrimmedNonEmptyString,
  /** The lists to continue, by their batch's `repository`; the others keep their place. */
  lists: Schema.Array(
    Schema.Struct({ repository: TrimmedNonEmptyString, list: GitHubInboxListName }),
  ),
});
export type GitHubInboxListMoreInput = typeof GitHubInboxListMoreInput.Type;

export const GitHubInboxListMoreResult = Schema.Struct({
  items: Schema.Array(GitHubInboxItem),
  /** The batches that were continued, as they stand now. */
  repositoryBatches: Schema.Array(GitHubInboxRepositoryBatch),
  nextCursor: Schema.NullOr(TrimmedNonEmptyString),
});
export type GitHubInboxListMoreResult = typeof GitHubInboxListMoreResult.Type;

export const GitHubIssueDetailInput = PullRequestDetailInput;
export type GitHubIssueDetailInput = typeof GitHubIssueDetailInput.Type;

/** A pull request linked to an issue. `closesIssue` is GitHub's own closing reference ("Fixes
 * #12" or a manual link); otherwise the pull request only mentions the issue. */
export const GitHubIssueLinkedPullRequest = Schema.Struct({
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  state: PullRequestState,
  isDraft: Schema.Boolean,
  closesIssue: Schema.Boolean,
});
export type GitHubIssueLinkedPullRequest = typeof GitHubIssueLinkedPullRequest.Type;

export const GitHubIssueDetail = Schema.Struct({
  projectId: ProjectId,
  projectTitle: TrimmedNonEmptyString,
  workspaceRoot: TrimmedNonEmptyString,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
  author: Schema.NullOr(PullRequestActor),
  state: GitHubIssueState,
  stateReason: Schema.NullOr(GitHubIssueStateReason),
  labels: Schema.Array(PullRequestLabel),
  assignees: Schema.Array(PullRequestActor),
  commentCount: NonNegativeInt,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: Schema.NullOr(IsoDateTime),
  body: Schema.String,
  /** Issue comments, oldest first, with kind `issue-comment`. */
  comments: Schema.Array(PullRequestComment),
  commentsTruncated: Schema.Boolean,
  /** Pull requests that close the issue, then ones that only mention it. */
  linkedPullRequests: Schema.Array(GitHubIssueLinkedPullRequest),
  /** GitHub lets the signed-in person change the issue's state, labels, and assignees. Labels
   * and assignees also need triage access; GitHub reports that only when the change is made. */
  viewerCanUpdate: Schema.Boolean,
});
export type GitHubIssueDetail = typeof GitHubIssueDetail.Type;

/** Why an issue is being closed. GitHub's third reason, duplicate, is set only from GitHub. */
export const GitHubIssueCloseReason = Schema.Literals(["completed", "not-planned"]);
export type GitHubIssueCloseReason = typeof GitHubIssueCloseReason.Type;

/** One change to an issue. Labels and assignees replace the whole set, as GitHub's API does. */
export const GitHubIssueUpdate = Schema.Union([
  Schema.Struct({ op: Schema.Literal("close"), reason: GitHubIssueCloseReason }),
  Schema.Struct({ op: Schema.Literal("reopen") }),
  Schema.Struct({
    op: Schema.Literal("setLabels"),
    labels: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(100)),
  }),
  Schema.Struct({
    op: Schema.Literal("setAssignees"),
    // GitHub accepts at most 10 assignees per issue.
    assignees: Schema.Array(TrimmedNonEmptyString).check(Schema.isMaxLength(10)),
  }),
]);
export type GitHubIssueUpdate = typeof GitHubIssueUpdate.Type;

export const GitHubIssueUpdateInput = Schema.Struct({
  projectId: ProjectId,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  update: GitHubIssueUpdate,
});
export type GitHubIssueUpdateInput = typeof GitHubIssueUpdateInput.Type;

export const GitHubIssueCommentInput = Schema.Struct({
  projectId: ProjectId,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  // GitHub rejects comment bodies past 65536 characters, as for pull request comments.
  body: TrimmedNonEmptyString.check(Schema.isMaxLength(65536)),
});
export type GitHubIssueCommentInput = typeof GitHubIssueCommentInput.Type;

export const GitHubIssueCommentResult = Schema.Struct({
  projectId: ProjectId,
  repository: TrimmedNonEmptyString,
  number: PositiveInt,
  workspaceRoot: TrimmedNonEmptyString,
});
export type GitHubIssueCommentResult = typeof GitHubIssueCommentResult.Type;

export const GitHubIssueUpdateResult = GitHubIssueCommentResult;
export type GitHubIssueUpdateResult = typeof GitHubIssueUpdateResult.Type;

export const GitHubIssueCandidatesInput = Schema.Struct({
  projectId: ProjectId,
  repository: TrimmedNonEmptyString,
});
export type GitHubIssueCandidatesInput = typeof GitHubIssueCandidatesInput.Type;

export const GitHubIssueLabelCandidate = Schema.Struct({
  name: TrimmedNonEmptyString,
  color: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
});
export type GitHubIssueLabelCandidate = typeof GitHubIssueLabelCandidate.Type;

/** The repository's labels and the people issues can be assigned to, for the detail pickers. */
export const GitHubIssueCandidates = Schema.Struct({
  labels: Schema.Array(GitHubIssueLabelCandidate),
  assignees: Schema.Array(PullRequestActor),
  /** The repository has more labels or assignable people than one page returned. */
  truncated: Schema.Boolean,
});
export type GitHubIssueCandidates = typeof GitHubIssueCandidates.Type;
