import type {
  GitHubInboxListInput,
  GitHubInboxListMoreInput,
  GitHubInboxListMoreResult,
  GitHubInboxListResult,
  GitHubIssueCandidates,
  GitHubIssueCandidatesInput,
  GitHubIssueCommentInput,
  GitHubIssueCommentResult,
  GitHubIssueDetail,
  GitHubIssueDetailInput,
  GitHubIssueUpdateInput,
  GitHubIssueUpdateResult,
  OrchestrationProject,
} from "@moss/contracts";
import { Schema, ServiceMap } from "effect";
import type { Effect } from "effect";

import type { GitHubCliShape } from "../../git/Services/GitHubCli";
import type { GitHubRepositoryInventory } from "../../pullRequests/repositoryResolution";

/** Every repository the inbox needs is rate-limited and nothing is cached to show instead. */
export class GitHubInboxRateLimitedError extends Schema.TaggedErrorClass<GitHubInboxRateLimitedError>()(
  "GitHubInboxRateLimitedError",
  {
    retryAt: Schema.String,
  },
) {
  override get message(): string {
    return "GitHub rate limit reached. Code review will refresh after the limit resets.";
  }
}

/**
 * The pieces of the inbox that pull request detail and mutations share, so both paths use one
 * repository inventory cache, one GitHub read queue, and one snapshot store.
 */
export interface GitHubInboxSharedReads {
  readonly resolveProjectRepositories: (
    project: OrchestrationProject,
  ) => Effect.Effect<GitHubRepositoryInventory, unknown>;
  readonly withGitHubRead: GitHubCliShape["withRead"];
  /** Called after any mutation on the repository so the next list reads it in full. */
  readonly invalidateRepository: (repository: string) => Effect.Effect<void>;
}

export interface GitHubInboxServiceShape extends GitHubInboxSharedReads {
  readonly clearAccount: Effect.Effect<void>;
  readonly list: (input: GitHubInboxListInput) => Effect.Effect<GitHubInboxListResult, unknown>;
  readonly listMore: (
    input: GitHubInboxListMoreInput,
  ) => Effect.Effect<GitHubInboxListMoreResult, unknown>;
  readonly issueDetail: (
    input: GitHubIssueDetailInput,
  ) => Effect.Effect<GitHubIssueDetail, unknown>;
  readonly issueComment: (
    input: GitHubIssueCommentInput,
  ) => Effect.Effect<GitHubIssueCommentResult, unknown>;
  readonly issueUpdate: (
    input: GitHubIssueUpdateInput,
  ) => Effect.Effect<GitHubIssueUpdateResult, unknown>;
  readonly issueCandidates: (
    input: GitHubIssueCandidatesInput,
  ) => Effect.Effect<GitHubIssueCandidates, unknown>;
}

export class GitHubInboxService extends ServiceMap.Service<
  GitHubInboxService,
  GitHubInboxServiceShape
>()("moss/githubInbox/Services/GitHubInboxService") {}
