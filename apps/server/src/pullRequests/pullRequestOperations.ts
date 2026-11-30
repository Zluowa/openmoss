import type {
  GitPullRequestComment,
  OrchestrationProject,
  PullRequestComment,
  PullRequestDetail,
} from "@moss/contracts";
import { githubAvatarUrlForLogin } from "@moss/shared/githubAvatar";
import { Effect } from "effect";

import type { GitHubCliShape } from "../git/Services/GitHubCli";
import type { ProjectPullRequestPinsShape } from "../persistence/Services/ProjectPullRequestPins";
import { isPullRequestMergeMethodAllowed } from "../pullRequests.logic";
import type { PullRequestServiceShape } from "./Services/PullRequestService";

type PullRequestOperations = Pick<
  PullRequestServiceShape,
  "detail" | "reviewComments" | "diff" | "action" | "comment" | "setPinned"
>;

function reviewThreadComment(comment: GitPullRequestComment, fallbackCreatedAt: string) {
  return {
    id: comment.id,
    kind: "review-comment",
    author: comment.author
      ? {
          login: comment.author,
          name: null,
          avatarUrl: githubAvatarUrlForLogin(comment.author),
          url: null,
        }
      : null,
    body: comment.body,
    createdAt: comment.createdAt ?? fallbackCreatedAt,
    updatedAt: null,
    url: comment.url,
    path: comment.path,
    reviewState: null,
  } satisfies PullRequestComment;
}

export function makePullRequestOperations(dependencies: {
  github: GitHubCliShape;
  pins: ProjectPullRequestPinsShape;
  findProject: (
    projectId: Parameters<PullRequestServiceShape["detail"]>[0]["projectId"],
  ) => Effect.Effect<OrchestrationProject, unknown>;
  validateRepository: (repository: string) => Effect.Effect<string, Error>;
  validateProjectRepository: (
    project: OrchestrationProject,
    repository: string,
  ) => Effect.Effect<string, unknown>;
  loadMergeCapabilities: (
    cwd: string,
    repository: string,
  ) => Effect.Effect<PullRequestDetail["mergeCapabilities"], unknown>;
  withGitHubRead: GitHubCliShape["withRead"];
  /** Short server cache around a validated detail read; honours `forceRefresh`. */
  cacheDetail: (
    input: { projectId: string; repository: string; number: number; forceRefresh: boolean },
    load: Effect.Effect<PullRequestDetail, unknown>,
  ) => Effect.Effect<PullRequestDetail, unknown>;
  /** `wholeRepository` covers stacked merges, which change every PR below the merged one. */
  finalizeMutationCaches: (
    repository: string,
    number: number,
    options: { readonly wholeRepository: boolean },
  ) => Effect.Effect<void, never>;
}): PullRequestOperations {
  const loadDetail = (project: OrchestrationProject, repositoryInput: string, number: number) =>
    Effect.gen(function* () {
      const repository = yield* dependencies.validateProjectRepository(project, repositoryInput);
      const [owner = "", repo = ""] = repository.split("/");
      const [detail, mergeCapabilities, reviewCommentsResult, stackResult] = yield* Effect.all(
        [
          dependencies.withGitHubRead(
            dependencies.github.getPullRequestDetail({
              cwd: project.workspaceRoot,
              repository,
              number,
            }),
          ),
          dependencies.loadMergeCapabilities(project.workspaceRoot, repository),
          dependencies
            .withGitHubRead(
              dependencies.github.getPullRequestReviewCommentsPage({
                cwd: project.workspaceRoot,
                host: "github.com",
                owner,
                repo,
                number,
              }),
            )
            .pipe(
              Effect.map((result) => ({ ...result, incomplete: false })),
              Effect.catch(() =>
                Effect.succeed({ comments: [], nextCursor: null, incomplete: true }),
              ),
            ),
          dependencies
            .withGitHubRead(
              dependencies.github.getPullRequestStack({
                cwd: project.workspaceRoot,
                repository,
                number,
              }),
            )
            .pipe(
              Effect.map((stack) => ({ stack, incomplete: false as const })),
              Effect.catch(() => Effect.succeed({ stack: null, incomplete: true as const })),
            ),
        ],
        { concurrency: 4 },
      );
      const comments = [
        ...detail.comments,
        ...reviewCommentsResult.comments.map((comment) =>
          reviewThreadComment(comment, detail.updatedAt),
        ),
      ].toSorted((left, right) => left.createdAt.localeCompare(right.createdAt));
      return {
        projectId: project.id,
        projectTitle: project.title,
        workspaceRoot: project.workspaceRoot,
        repository,
        ...detail,
        comments,
        commentsTruncated: reviewCommentsResult.nextCursor !== null,
        commentsIncomplete: reviewCommentsResult.incomplete,
        reviewCommentsCursor: reviewCommentsResult.nextCursor,
        mergeCapabilities,
        stack: stackResult.stack,
        stackMetadataIncomplete: stackResult.incomplete,
      } satisfies PullRequestDetail;
    });

  const detail: PullRequestServiceShape["detail"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      // Validate before touching the cache so a crafted repository never reads a cached entry.
      const repository = yield* dependencies.validateProjectRepository(project, input.repository);
      return yield* dependencies.cacheDetail(
        {
          projectId: project.id,
          repository,
          number: input.number,
          forceRefresh: input.forceRefresh === true,
        },
        loadDetail(project, repository, input.number),
      );
    });

  const reviewComments: PullRequestServiceShape["reviewComments"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      const repository = yield* dependencies.validateProjectRepository(project, input.repository);
      const [owner = "", repo = ""] = repository.split("/");
      const page = yield* dependencies.withGitHubRead(
        dependencies.github.getPullRequestReviewCommentsPage({
          cwd: project.workspaceRoot,
          host: "github.com",
          owner,
          repo,
          number: input.number,
          after: input.cursor,
        }),
      );
      const readAt = new Date().toISOString();
      return {
        comments: page.comments.map((comment) => reviewThreadComment(comment, readAt)),
        nextCursor: page.nextCursor,
      };
    });

  const diff: PullRequestServiceShape["diff"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      const repository = yield* dependencies.validateProjectRepository(project, input.repository);
      return yield* dependencies.withGitHubRead(
        dependencies.github.getPullRequestDiff({
          cwd: project.workspaceRoot,
          repository,
          number: input.number,
        }),
      );
    });

  const action: PullRequestServiceShape["action"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      const repository = yield* dependencies.validateProjectRepository(project, input.repository);
      if (input.action === "merge") {
        const mergeMethod = input.mergeMethod ?? "merge";
        // These reads authorize a user mutation, so they bypass the background pause.
        const capabilities = yield* dependencies.github.getRepositoryMergeCapabilities({
          cwd: project.workspaceRoot,
          repository,
        });
        if (!isPullRequestMergeMethodAllowed(capabilities, mergeMethod)) {
          return yield* Effect.fail(
            new Error(`The repository does not allow the ${mergeMethod} merge method.`),
          );
        }
        yield* dependencies.github.getPullRequestStack({
          cwd: project.workspaceRoot,
          repository,
          number: input.number,
        });
      }
      const result = yield* dependencies.github
        .runPullRequestAction({
          cwd: project.workspaceRoot,
          repository,
          number: input.number,
          action: input.action,
          ...(input.mergeMethod ? { mergeMethod: input.mergeMethod } : {}),
        })
        .pipe(
          Effect.ensuring(
            dependencies.finalizeMutationCaches(repository, input.number, {
              wholeRepository: input.action === "merge",
            }),
          ),
        );
      return {
        projectId: project.id,
        repository,
        number: input.number,
        workspaceRoot: project.workspaceRoot,
        mergeOutcome: result.mergeOutcome,
      };
    });

  const comment: PullRequestServiceShape["comment"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      const repository = yield* dependencies.validateProjectRepository(project, input.repository);
      yield* dependencies.github
        .commentOnPullRequest({
          cwd: project.workspaceRoot,
          repository,
          number: input.number,
          body: input.body,
        })
        .pipe(
          Effect.ensuring(
            dependencies.finalizeMutationCaches(repository, input.number, {
              wholeRepository: false,
            }),
          ),
        );
      return {
        projectId: project.id,
        repository,
        number: input.number,
        workspaceRoot: project.workspaceRoot,
        mergeOutcome: null,
      };
    });

  const setPinned: PullRequestServiceShape["setPinned"] = (input) =>
    Effect.gen(function* () {
      const project = yield* dependencies.findProject(input.projectId);
      // Clearing an orphaned pin intentionally requires only a valid canonical repository key.
      const repository = yield* input.isPinned
        ? dependencies.validateProjectRepository(project, input.repository)
        : dependencies.validateRepository(input.repository);
      yield* dependencies.pins.setPinned({
        projectId: project.id,
        repositoryKey: repository.toLowerCase(),
        number: input.number,
        isPinned: input.isPinned,
      });
      return {
        projectId: project.id,
        repository,
        number: input.number,
        isPinned: input.isPinned,
      };
    });

  return { detail, reviewComments, diff, action, comment, setPinned };
}
