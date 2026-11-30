import type {
  PullRequestActionInput,
  PullRequestActionResult,
  PullRequestCommentInput,
  PullRequestDetail,
  PullRequestDetailInput,
  PullRequestDiffResult,
  PullRequestReviewCommentsInput,
  PullRequestReviewCommentsResult,
  PullRequestSetPinnedInput,
  PullRequestSetPinnedResult,
} from "@moss/contracts";
import { ServiceMap } from "effect";
import type { Effect } from "effect";

/** Pull request detail, diff, actions, comments, and pins. Listing lives in the GitHub inbox. */
export interface PullRequestServiceShape {
  readonly clearAccount: Effect.Effect<void>;
  readonly detail: (input: PullRequestDetailInput) => Effect.Effect<PullRequestDetail, unknown>;
  readonly reviewComments: (
    input: PullRequestReviewCommentsInput,
  ) => Effect.Effect<PullRequestReviewCommentsResult, unknown>;
  readonly diff: (input: PullRequestDetailInput) => Effect.Effect<PullRequestDiffResult, unknown>;
  readonly action: (
    input: PullRequestActionInput,
  ) => Effect.Effect<PullRequestActionResult, unknown>;
  readonly comment: (
    input: PullRequestCommentInput,
  ) => Effect.Effect<PullRequestActionResult, unknown>;
  /** Pins pull requests and issues alike; see the note in `githubInbox.ts`. */
  readonly setPinned: (
    input: PullRequestSetPinnedInput,
  ) => Effect.Effect<PullRequestSetPinnedResult, unknown>;
}

export class PullRequestService extends ServiceMap.Service<
  PullRequestService,
  PullRequestServiceShape
>()("moss/pullRequests/Services/PullRequestService/PullRequestService") {}
