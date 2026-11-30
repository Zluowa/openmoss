/**
 * GitHubCli - Effect service contract for `gh` process interactions.
 *
 * Provides thin command execution helpers used by Git workflow orchestration.
 *
 * @module GitHubCli
 */
import { ServiceMap } from "effect";
import type { Effect } from "effect";
import type {
  GitHubInboxState,
  GitHubInboxSort,
  GitHubIssueCandidates,
  GitHubIssueLinkedPullRequest,
  GitHubIssueState,
  GitHubIssueStateReason,
  GitHubIssueUpdate,
  GitPullRequestCheck,
  GitPullRequestComment,
  PullRequestActor,
  PullRequestCheck,
  PullRequestComment,
  PullRequestCommit,
  PullRequestLabel,
  PullRequestMergeCapabilities,
  PullRequestMergeMethod,
  PullRequestStack,
  PullRequestStackSummary,
  PullRequestState,
} from "@moss/contracts";

import type { ProcessRunResult } from "../../processRunner";
import type { GitHubCliError } from "../Errors.ts";

/**
 * Field list for `gh pr view/list --json` calls that decode into
 * {@link GitHubPullRequestSummary} — one source so call sites and tests cannot drift.
 *
 * Note: `mergeable` is computed lazily by GitHub (it answers UNKNOWN while recomputing),
 * so list calls may pay a small extra API cost for it. The remote-status cache bounds
 * that cost; if status polling ever feels slow, this field is the first suspect.
 */
export const PULL_REQUEST_SUMMARY_JSON_FIELDS =
  "number,title,url,baseRefName,headRefName,state,mergedAt,isDraft,mergeable,additions,deletions,changedFiles,isCrossRepository,headRepository,headRepositoryOwner,updatedAt";

export interface GitHubPullRequestSummary {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly baseRefName: string;
  readonly headRefName: string;
  readonly state?: "open" | "closed" | "merged";
  readonly isDraft?: boolean;
  readonly mergeability?: "mergeable" | "conflicting" | "unknown";
  readonly additions?: number | null;
  readonly deletions?: number | null;
  readonly changedFiles?: number | null;
  readonly isCrossRepository?: boolean;
  readonly headRepositoryNameWithOwner?: string | null;
  readonly headRepositoryOwnerLogin?: string | null;
  /** ISO timestamp of the last PR update; used to rank multiple PRs for one branch. */
  readonly updatedAt?: string | null;
}

export interface GitHubRepositoryCloneUrls {
  readonly nameWithOwner: string;
  readonly url: string;
  readonly sshUrl: string;
}

export interface GitHubPullRequestReviewCommentsResult {
  readonly comments: ReadonlyArray<GitPullRequestComment>;
  readonly truncated: boolean;
}

/** One page of a pull request's review threads: the unresolved ones, and where the threads
 * continue (null once GitHub has no more). */
export interface GitHubPullRequestReviewCommentsPage {
  readonly comments: ReadonlyArray<GitPullRequestComment>;
  readonly nextCursor: string | null;
}

export interface GitHubPullRequestListItem {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: PullRequestActor | null;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly additions: number;
  readonly deletions: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly reviewDecision: string | null;
  readonly reviewRequestLogins: ReadonlyArray<string>;
  readonly labels: ReadonlyArray<PullRequestLabel>;
  readonly mergeability: "mergeable" | "conflicting" | "unknown";
  readonly stack: PullRequestStackSummary | null;
}

/** A pull request row as the inbox query returns it: the list item plus fields GraphQL includes
 * at no extra cost. */
export interface GitHubInboxPullRequest extends GitHubPullRequestListItem {
  readonly commentCount: number;
  readonly assignees: ReadonlyArray<PullRequestActor>;
}

export interface GitHubInboxIssue {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly author: PullRequestActor | null;
  readonly state: GitHubIssueState;
  readonly stateReason: GitHubIssueStateReason | null;
  readonly labels: ReadonlyArray<PullRequestLabel>;
  readonly assignees: ReadonlyArray<PullRequestActor>;
  readonly commentCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly closedAt: string | null;
}

export type GitHubInboxRemoteItem =
  | { readonly kind: "pullRequest"; readonly item: GitHubInboxPullRequest }
  | { readonly kind: "issue"; readonly item: GitHubInboxIssue };

/** The timestamps of the last row a list returned: how far down the list has been read. */
export interface GitHubInboxListEnd {
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** GitHub's GraphQL budget as reported by the `rateLimit` field of the same request. */
export interface GitHubGraphQlRateLimit {
  readonly cost: number;
  readonly remaining: number;
  readonly resetAt: string;
}

/**
 * One page of what the inbox needs from one repository and state: `listRepositoryInbox` and
 * `listRepositoryInboxInvolvement` merged by the snapshot store. Items that involve the viewer
 * but fall outside the page of the lists come from the involvement search, so
 * `pullRequests`/`issues` may hold more rows than one page.
 */
export interface GitHubRepositoryInboxSnapshot {
  readonly viewer: string;
  readonly pullRequests: ReadonlyArray<GitHubInboxPullRequest>;
  readonly issues: ReadonlyArray<GitHubInboxIssue>;
  /** Where each list and the involvement search continue; null once GitHub has no more. */
  readonly pullRequestsCursor: string | null;
  readonly issuesCursor: string | null;
  readonly involvementCursor: string | null;
  /** The last row each list and the involvement search returned; null when it returned none. */
  readonly lastPullRequest: GitHubInboxListEnd | null;
  readonly lastIssue: GitHubInboxListEnd | null;
  readonly lastInvolved: GitHubInboxListEnd | null;
  /** GitHub's own counts for the state, which can exceed the rows returned. */
  readonly totalPullRequests: number;
  readonly totalIssues: number;
  /** Numbers matched by `involves:@me` (author, assignee, mention, or commenter). */
  readonly involvedNumbers: ReadonlyArray<number>;
  /** Open pull requests where GitHub's search matches `review-requested:@me`, teams included.
   * Capped at the search page size; `reviewRequestedCount` is the uncapped total. */
  readonly reviewRequestedNumbers: ReadonlyArray<number>;
  readonly reviewRequestedCount: number;
  readonly rateLimit: GitHubGraphQlRateLimit | null;
}

export const GITHUB_VIEWER_INBOX_SEARCHES = ["authored", "reviewRequested", "assigned"] as const;
export type GitHubViewerInboxSearch = (typeof GITHUB_VIEWER_INBOX_SEARCHES)[number];
/** Where each of the viewer's searches continues; null once GitHub has no more of it. */
export type GitHubViewerInboxCursors = Readonly<Record<GitHubViewerInboxSearch, string | null>>;

/** One row of the viewer's own GitHub search, with the repository it belongs to. */
export interface GitHubViewerInboxEntry {
  readonly repository: string;
  readonly item: GitHubInboxRemoteItem;
}

/**
 * The signed-in person's own pull requests and issues across GitHub, independent of Moss
 * projects: authored, review-requested (teams included) and assigned, for one state.
 */
export interface GitHubViewerInbox {
  readonly viewer: string;
  /** Deduplicated across the three searches, newest first per search. */
  readonly entries: ReadonlyArray<GitHubViewerInboxEntry>;
  /** `owner/name#number`, lowercased: matched by the authored or assigned search. */
  readonly involvedKeys: ReadonlyArray<string>;
  /** `owner/name#number`, lowercased: open pull requests awaiting the viewer's review. */
  readonly reviewRequestedKeys: ReadonlyArray<string>;
  /** GitHub's uncapped count of pull requests awaiting the viewer's review in this state. */
  readonly reviewRequestedCount: number;
  readonly cursors: GitHubViewerInboxCursors;
  /** The last row each search returned; null when it returned none. */
  readonly ends: Readonly<Record<GitHubViewerInboxSearch, GitHubInboxListEnd | null>>;
  readonly rateLimit: GitHubGraphQlRateLimit | null;
}

/** The lists document alone, before the involvement search is merged in. */
export type GitHubRepositoryInboxLists = Omit<
  GitHubRepositoryInboxSnapshot,
  "involvedNumbers" | "involvementCursor" | "lastInvolved"
>;

/** The `involves:@me` search for one repository and state, with full row fields. */
export interface GitHubRepositoryInboxInvolvement {
  readonly items: ReadonlyArray<GitHubInboxRemoteItem>;
  /** Every matched number, including any whose node could not be decoded into `items`. */
  readonly involvedNumbers: ReadonlyArray<number>;
  readonly cursor: string | null;
  readonly last: GitHubInboxListEnd | null;
  readonly rateLimit: GitHubGraphQlRateLimit | null;
}

/** Result of the conditional REST request that tells whether a repository's issues or pull
 * requests changed since `etag` was taken. A 304 costs no rate-limit quota. */
export type GitHubRepositoryChangeProbe =
  | { readonly changed: false }
  | { readonly changed: true; readonly etag: string | null };

export type GitHubRepositoryInboxLookup =
  | { readonly _tag: "found"; readonly item: GitHubInboxRemoteItem }
  | { readonly _tag: "not-found" };

export interface GitHubIssueDetailData extends GitHubInboxIssue {
  readonly body: string;
  readonly comments: ReadonlyArray<PullRequestComment>;
  readonly commentsTruncated: boolean;
  readonly linkedPullRequests: ReadonlyArray<GitHubIssueLinkedPullRequest>;
  readonly viewerCanUpdate: boolean;
}

export interface GitHubPullRequestDetailData {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly author: PullRequestActor | null;
  readonly state: PullRequestState;
  readonly isDraft: boolean;
  readonly mergeable: string | null;
  readonly mergeability: "mergeable" | "conflicting" | "unknown";
  readonly mergeStateStatus: string | null;
  readonly reviewDecision: string | null;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly mergedAt: string | null;
  readonly closedAt: string | null;
  readonly maintainerCanModify: boolean;
  readonly reviewers: ReadonlyArray<PullRequestActor>;
  readonly labels: ReadonlyArray<PullRequestLabel>;
  readonly checks: ReadonlyArray<PullRequestCheck>;
  readonly comments: ReadonlyArray<PullRequestComment>;
  readonly commits: ReadonlyArray<PullRequestCommit>;
}

/**
 * GitHubCliShape - Service API for executing GitHub CLI commands.
 */
export interface GitHubCliShape {
  /**
   * Run a background read through the server-wide GitHub read queue. Fails fast with a
   * `rate-limited` error while GitHub is limiting the account. User-initiated mutations and the
   * reads they depend on call the methods below directly instead.
   */
  readonly withRead: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | GitHubCliError, R>;

  /**
   * Execute a GitHub CLI command and return full process output.
   */
  readonly execute: (input: {
    readonly cwd: string;
    readonly args: ReadonlyArray<string>;
    readonly timeoutMs?: number;
    readonly maxBufferBytes?: number;
    readonly outputMode?: "error" | "truncate";
    readonly allowNonZeroExit?: boolean;
    /** Piped to the child's stdin — for payloads that must never appear in argv. */
    readonly stdin?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly onStdoutChunk?: (chunk: string) => void;
    readonly onStderrChunk?: (chunk: string) => void;
  }) => Effect.Effect<ProcessRunResult, GitHubCliError>;

  readonly getViewerLogin: (input: {
    readonly cwd: string;
  }) => Effect.Effect<string, GitHubCliError>;

  /**
   * Read one page of a repository's pull requests and issues for one state and sort, the
   * review-requested numbers and count, and the GraphQL budget in one `gh api graphql` call.
   * A full inbox read sends it together with `listRepositoryInboxInvolvement`. With `after`,
   * only the lists it gives a cursor for are read, each from that cursor.
   */
  readonly listRepositoryInbox: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly state: GitHubInboxState;
    readonly sort?: GitHubInboxSort;
    readonly after?: { readonly pullRequests: string | null; readonly issues: string | null };
  }) => Effect.Effect<GitHubRepositoryInboxLists, GitHubCliError>;

  /**
   * The viewer's own pull requests and issues across GitHub for one state (authored,
   * review-requested and assigned; one page each, full row fields) in one `gh api graphql`
   * call. Needs no repository or project; `cwd` is only where gh runs. With `after`, only the
   * searches it gives a cursor for are read, each from that cursor.
   */
  readonly listViewerInbox: (input: {
    readonly cwd: string;
    readonly state: GitHubInboxState;
    readonly sort?: GitHubInboxSort;
    readonly after?: GitHubViewerInboxCursors;
  }) => Effect.Effect<GitHubViewerInbox, GitHubCliError>;

  /**
   * Read one page of the items matching `involves:@me` for one repository and state (full row
   * fields) and the GraphQL budget in one `gh api graphql` call.
   */
  readonly listRepositoryInboxInvolvement: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly state: GitHubInboxState;
    readonly sort?: GitHubInboxSort;
    readonly after?: string;
  }) => Effect.Effect<GitHubRepositoryInboxInvolvement, GitHubCliError>;

  /**
   * Conditional REST request for the repository's most recently updated issue or pull request.
   * Pass the ETag of a previous probe; with no ETag it always reports a change and returns one.
   */
  readonly probeRepositoryInboxChanges: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly etag: string | null;
  }) => Effect.Effect<GitHubRepositoryChangeProbe, GitHubCliError>;

  /**
   * Read specific pull requests or issues by number in one GraphQL call. Used to restore pinned
   * items that fall outside the capped inbox lists. Only GitHub's per-number NOT_FOUND answer
   * becomes `not-found`; any other failure fails the whole call.
   */
  readonly getRepositoryInboxItems: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly numbers: ReadonlyArray<number>;
  }) => Effect.Effect<ReadonlyMap<number, GitHubRepositoryInboxLookup>, GitHubCliError>;

  readonly getIssueDetail: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
  }) => Effect.Effect<GitHubIssueDetailData, GitHubCliError>;

  /** Post a comment on an issue as the authenticated gh user. */
  readonly commentOnIssue: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
    readonly body: string;
  }) => Effect.Effect<void, GitHubCliError>;

  /**
   * Close, reopen, or replace the labels or assignees of an issue. Fails when GitHub answers
   * with success but did not apply the change (it drops labels and assignees without triage
   * access, and ignores a new close reason on an issue that is already closed).
   */
  readonly updateIssue: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
    readonly update: GitHubIssueUpdate;
  }) => Effect.Effect<void, GitHubCliError>;

  /** The repository's labels and assignable people, first page of each. */
  readonly getIssueCandidates: (input: {
    readonly cwd: string;
    readonly repository: string;
  }) => Effect.Effect<GitHubIssueCandidates, GitHubCliError>;

  readonly getPullRequestDetail: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
  }) => Effect.Effect<GitHubPullRequestDetailData, GitHubCliError>;

  /** Read the selected PR's full GitHub stack, or null for a standalone pull request. */
  readonly getPullRequestStack: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
  }) => Effect.Effect<PullRequestStack | null, GitHubCliError>;

  readonly getRepositoryMergeCapabilities: (input: {
    readonly cwd: string;
    readonly repository: string;
  }) => Effect.Effect<PullRequestMergeCapabilities, GitHubCliError>;

  readonly getPullRequestDiff: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
  }) => Effect.Effect<{ readonly patch: string; readonly truncated: boolean }, GitHubCliError>;

  readonly runPullRequestAction: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
    readonly action: "merge" | "ready" | "draft" | "close" | "reopen";
    readonly mergeMethod?: PullRequestMergeMethod;
  }) => Effect.Effect<{ readonly mergeOutcome: "merged" | "enqueued" | null }, GitHubCliError>;

  /**
   * Post an issue comment on a pull request as the authenticated gh user.
   */
  readonly commentOnPullRequest: (input: {
    readonly cwd: string;
    readonly repository: string;
    readonly number: number;
    readonly body: string;
  }) => Effect.Effect<void, GitHubCliError>;

  /**
   * List open pull requests for a head branch.
   */
  readonly listOpenPullRequests: (input: {
    readonly cwd: string;
    readonly headSelector: string;
    readonly limit?: number;
  }) => Effect.Effect<ReadonlyArray<GitHubPullRequestSummary>, GitHubCliError>;

  /**
   * List pull requests for a head branch in any state (open, closed, merged).
   * Used to resolve the branch's most relevant PR when no open PR exists.
   */
  readonly listPullRequests: (input: {
    readonly cwd: string;
    readonly headSelector: string;
    readonly limit?: number;
  }) => Effect.Effect<ReadonlyArray<GitHubPullRequestSummary>, GitHubCliError>;

  /**
   * Resolve a pull request by URL, number, or branch-ish identifier.
   */
  readonly getPullRequest: (input: {
    readonly cwd: string;
    readonly reference: string;
    /** Gate cache misses for polling; mutation-required lookups remain ungated. */
    readonly background?: boolean;
  }) => Effect.Effect<GitHubPullRequestSummary, GitHubCliError>;

  /**
   * Resolve a pull request together with its CI checks (check runs + commit statuses)
   * in a single `gh pr view` call, so snapshot polling pays one process/API round trip.
   */
  readonly getPullRequestWithChecks: (input: {
    readonly cwd: string;
    readonly reference: string;
  }) => Effect.Effect<
    {
      readonly summary: GitHubPullRequestSummary;
      readonly checks: ReadonlyArray<GitPullRequestCheck>;
      /** Commit the checks ran against; null when `gh` did not report it. */
      readonly headSha: string | null;
    },
    GitHubCliError
  >;

  /**
   * List the root comments of unresolved review threads for a pull request.
   * Owner/repo are passed explicitly (parsed from the PR URL) so fork checkouts whose
   * remotes point at a different repository still query the repo that owns the PR.
   */
  readonly getPullRequestReviewComments: (input: {
    readonly cwd: string;
    readonly host: string;
    readonly owner: string;
    readonly repo: string;
    readonly number: number;
  }) => Effect.Effect<GitHubPullRequestReviewCommentsResult, GitHubCliError>;

  /** One page of a pull request's review threads, from `after` when given. */
  readonly getPullRequestReviewCommentsPage: (input: {
    readonly cwd: string;
    readonly host: string;
    readonly owner: string;
    readonly repo: string;
    readonly number: number;
    readonly after?: string;
  }) => Effect.Effect<GitHubPullRequestReviewCommentsPage, GitHubCliError>;

  /**
   * Resolve clone URLs for a GitHub repository.
   */
  readonly getRepositoryCloneUrls: (input: {
    readonly cwd: string;
    readonly repository: string;
  }) => Effect.Effect<GitHubRepositoryCloneUrls, GitHubCliError>;

  /**
   * Create a pull request from branch context and body file.
   */
  readonly createPullRequest: (input: {
    readonly cwd: string;
    readonly baseBranch: string;
    readonly headSelector: string;
    readonly title: string;
    readonly bodyFile: string;
    readonly draft?: boolean;
  }) => Effect.Effect<void, GitHubCliError>;

  /**
   * Resolve repository default branch through GitHub metadata.
   */
  readonly getDefaultBranch: (input: {
    readonly cwd: string;
  }) => Effect.Effect<string | null, GitHubCliError>;

  /**
   * Checkout a pull request into the current repository worktree.
   */
  readonly checkoutPullRequest: (input: {
    readonly cwd: string;
    readonly reference: string;
    readonly force?: boolean;
  }) => Effect.Effect<void, GitHubCliError>;
}

/**
 * GitHubCli - Service tag for GitHub CLI process execution.
 */
export class GitHubCli extends ServiceMap.Service<GitHubCli, GitHubCliShape>()(
  "moss/git/Services/GitHubCli",
) {}
