import {
  GITHUB_PERSONAL_PROJECT_ID,
  type GitHubInboxItem,
  type GitHubInboxListError,
  type GitHubInboxListInput,
  type GitHubInboxListName,
  type GitHubInboxListResult,
  type GitHubInboxRepositoryBatch,
  type GitHubInboxSort,
  type GitHubInboxState,
  type OrchestrationProject,
} from "@moss/contracts";
import { pullRequestListProjectContexts } from "@moss/shared/githubRepository";
import { Duration, Effect, Layer, Scope, Stream } from "effect";

import type { GitHubCliError } from "../../git/Errors";
import { GITHUB_READ_SLOTS } from "../../git/githubReadGate";
import { GitCore } from "../../git/Services/GitCore";
import {
  GitHubCli,
  type GitHubCliShape,
  type GitHubIssueDetailData,
  type GitHubInboxRemoteItem,
  type GitHubRepositoryInboxInvolvement,
  type GitHubRepositoryInboxLists,
  type GitHubRepositoryInboxLookup,
  type GitHubViewerInbox,
} from "../../git/Services/GitHubCli";
import { OrchestrationEngineService } from "../../orchestration/Services/OrchestrationEngine";
import { ProjectionSnapshotQuery } from "../../orchestration/Services/ProjectionSnapshotQuery";
import {
  ProjectPullRequestPins,
  type ProjectPullRequestPinsShape,
} from "../../persistence/Services/ProjectPullRequestPins";
import {
  orderPullRequestListEntries,
  projectPullRequestIdentityKey,
} from "../../pullRequests.logic";
import { makeKeyedSingleFlightCache } from "../../pullRequests/KeyedSingleFlightCache";
import {
  isGlobalGitHubCliError,
  isLiveRepositoryProject,
  liveProjectFromShell,
  makeProjectRepositoryAccess,
  personalGitHubProject,
} from "../../pullRequests/projectRepositoryAccess";
import {
  cleanupUnconfiguredPullRequestPins,
  indexProjectRepositoryInventories,
  resolveProjectRepositoryInventories,
  type ProjectRepositoryResolution,
} from "../../pullRequests/projectRepositoryInventory";
import { recoverPinnedInboxItems } from "../../pullRequests/pullRequestPinRecovery";
import {
  resolveGitHubRepositories,
  type GitHubRepositoryInventory,
} from "../../pullRequests/repositoryResolution";
import { ServerConfig } from "../../config";
import { ServerSettingsService } from "../../serverSettings";
import {
  GITHUB_INBOX_MAX_PROBE_EXTENSION_MS,
  GITHUB_INBOX_SNAPSHOT_TTL_MS,
  GITHUB_ITEM_DETAIL_CACHE_TTL_MS,
  buildGitHubInboxItem,
  decodeGitHubInboxCursor,
  encodeGitHubInboxCursor,
  githubInboxListPlace,
  githubItemCacheKey,
  personalInboxProgress,
  summarizeGitHubInboxError,
  type GitHubInboxPersonalCursor,
  type GitHubInboxRepositoryCursor,
  type GitHubInboxRowContext,
} from "../githubInbox.logic";
import {
  makeGitHubInboxSnapshotStore,
  type GitHubInboxSnapshotEntry,
  type GitHubInboxSnapshotLoad,
} from "../githubInboxSnapshotStore";
import {
  GitHubInboxRateLimitedError,
  GitHubInboxService,
  type GitHubInboxServiceShape,
} from "../Services/GitHubInboxService";

const GITHUB_REPOSITORY_CACHE_MAX_ENTRIES = 256;
/** Local git config rarely changes; project add/remove/edit events invalidate it explicitly. */
const GITHUB_REPOSITORY_CACHE_TTL_MS = 5 * 60_000;
const PIN_RECOVERY_CACHE_MAX_ENTRIES = 64;
const LIST_PAGE_CACHE_MAX_ENTRIES = 256;
/** The batch that holds the viewer's own search, which belongs to no repository. */
const PERSONAL_BATCH_KEY = "github.com";
const ISSUE_DETAIL_CACHE_MAX_ENTRIES = 64;

export interface GitHubInboxServiceDependencies {
  readonly github: GitHubCliShape;
  readonly pins: ProjectPullRequestPinsShape;
  /**
   * Live (non-soft-deleted) projects. Deliberately not the full read model: hydrating every
   * thread body for a poll blocked the whole SQLite connection for seconds.
   */
  readonly listProjects: () => Effect.Effect<ReadonlyArray<OrchestrationProject>, unknown>;
  readonly resolveRepositories: (
    project: OrchestrationProject,
  ) => Effect.Effect<GitHubRepositoryInventory, unknown>;
  /** Server setting `githubInboxIncludeUpstreams`. */
  readonly includeUpstreams: () => Effect.Effect<boolean>;
  /**
   * Where gh runs for the person's own items across GitHub (Moss's home). When set, the inbox
   * also lists what they authored, what awaits their review and what is assigned to them, under
   * the built-in "My GitHub" scope, so Code review is useful before any project exists.
   */
  readonly personalWorkspaceRoot?: string;
  /**
   * Run the personal search for the default list this long after start, so the first open of
   * Code review does not pay for a cold gh and a cold GitHub search. Omitted: no warm-up.
   */
  readonly personalWarmUpDelayMs?: number;
  /** Pause before the one automatic retry of a failed personal search; tests shorten it. */
  readonly personalRetryDelayMs?: number;
  /** Injectable for tests; defaults to `Date.now`. */
  readonly now?: () => number;
}

/** Failures a second try cannot fix: GitHub's own limit, or gh missing or signed out. */
function isFinalPersonalSearchFailure(error: unknown): boolean {
  return (
    isGlobalGitHubCliError(error) ||
    (typeof error === "object" &&
      error !== null &&
      (error as { reason?: unknown }).reason === "rate-limited")
  );
}

/** A short, single-line cause for server.log; gh's message can echo the GraphQL document. */
function describePersonalSearchFailure(error: unknown): { reason: string; detail: string } {
  const reason =
    typeof error === "object" && error !== null && "reason" in error
      ? String((error as { reason?: unknown }).reason)
      : "unknown";
  const raw =
    typeof error === "object" && error !== null && "detail" in error
      ? String((error as { detail?: unknown }).detail)
      : error instanceof Error
        ? error.message
        : String(error);
  return { reason, detail: raw.replace(/\s+/gu, " ").trim().slice(0, 300) };
}

/** Search rows already listed under a project stay there; the rest join "My GitHub". A later
 * page leaves every row of a listed repository to that repository's own later pages. */
function personalInboxRows(input: {
  readonly inbox: GitHubViewerInbox;
  readonly project: OrchestrationProject;
  readonly listed: ReadonlySet<string>;
  readonly listedRepositories?: ReadonlySet<string>;
  readonly pinnedKeys: ReadonlySet<string>;
}): { readonly items: GitHubInboxItem[]; readonly pullRequests: number; readonly issues: number } {
  const involved = new Set(input.inbox.involvedKeys);
  const reviewRequested = new Set(input.inbox.reviewRequestedKeys);
  const byRepository = new Map<
    string,
    { repository: string; items: GitHubInboxRemoteItem[]; keys: string[] }
  >();
  for (const entry of input.inbox.entries) {
    const key = `${entry.repository.toLowerCase()}#${entry.item.item.number}`;
    if (input.listed.has(key)) continue;
    if (input.listedRepositories?.has(entry.repository.toLowerCase())) continue;
    const group = byRepository.get(entry.repository.toLowerCase()) ?? {
      repository: entry.repository,
      items: [],
      keys: [],
    };
    group.items.push(entry.item);
    group.keys.push(key);
    byRepository.set(entry.repository.toLowerCase(), group);
  }
  const items: GitHubInboxItem[] = [];
  let pullRequests = 0;
  let issues = 0;
  for (const group of byRepository.values()) {
    const numbersWhere = (keys: ReadonlySet<string>) =>
      new Set(
        group.items
          .filter((_, index) => keys.has(group.keys[index]!))
          .map((remote) => remote.item.number),
      );
    const context: GitHubInboxRowContext = {
      repository: group.repository,
      projects: [input.project],
      viewer: input.inbox.viewer,
      involvedNumbers: numbersWhere(involved),
      reviewRequestedNumbers: numbersWhere(reviewRequested),
      pinnedKeys: input.pinnedKeys,
    };
    for (const remote of group.items) {
      items.push(buildGitHubInboxItem(context, remote));
      if (remote.kind === "pullRequest") pullRequests += 1;
      else issues += 1;
    }
  }
  return { items, pullRequests, issues };
}

function belongsToRepository(key: string, repository: string): boolean {
  return key.startsWith(`${repository.trim().toLowerCase()}\u0000`);
}

/** The inbox lists one repository per project (the preferred remote) unless the user opted
 * into every GitHub remote. Pin cleanup and access checks still use the full inventory. */
function scopeInboxRepositories(
  resolved: ReadonlyArray<ProjectRepositoryResolution>,
  includeUpstreams: boolean,
): ReadonlyArray<ProjectRepositoryResolution> {
  if (includeUpstreams) return resolved;
  return resolved.map((item) => ({
    ...item,
    inventory: { ...item.inventory, repositories: item.inventory.repositories.slice(0, 1) },
  }));
}

function repositoryBatchProgress(at: GitHubInboxRepositoryCursor) {
  return {
    truncatedPullRequests: at.pullRequests !== null,
    truncatedIssues: at.issues !== null,
    truncatedInvolvement: at.involvement !== null,
    pullRequestsThrough: at.pullRequests?.through ?? null,
    issuesThrough: at.issues?.through ?? null,
    involvementThrough: at.involvement?.through ?? null,
  };
}

function personalBatch(
  cursor: GitHubInboxPersonalCursor,
  fetchedAt: number,
): GitHubInboxRepositoryBatch {
  const { truncated, through } = personalInboxProgress(cursor);
  return {
    repository: PERSONAL_BATCH_KEY,
    projectIds: [GITHUB_PERSONAL_PROJECT_ID],
    truncatedPullRequests: truncated,
    truncatedIssues: truncated,
    truncatedInvolvement: truncated,
    pullRequestsThrough: through,
    issuesThrough: through,
    involvementThrough: through,
    totalPullRequests: cursor.pullRequests,
    totalIssues: cursor.issues,
    fetchedAt: new Date(fetchedAt).toISOString(),
  };
}

function personalCursor(
  inbox: GitHubViewerInbox,
  sort: GitHubInboxSort,
  listed: { readonly pullRequests: number; readonly issues: number },
): GitHubInboxPersonalCursor {
  return {
    authored: githubInboxListPlace(inbox.cursors.authored, inbox.ends.authored, sort),
    reviewRequested: githubInboxListPlace(
      inbox.cursors.reviewRequested,
      inbox.ends.reviewRequested,
      sort,
    ),
    assigned: githubInboxListPlace(inbox.cursors.assigned, inbox.ends.assigned, sort),
    pullRequests: listed.pullRequests,
    issues: listed.issues,
  };
}

function toIso(epochMs: number | null): string | null {
  return epochMs === null ? null : new Date(epochMs).toISOString();
}

type RepositoryLoad = {
  readonly repository: string;
  readonly projects: ReadonlyArray<OrchestrationProject>;
  readonly load: GitHubInboxSnapshotLoad;
};

function loadedEntry(load: GitHubInboxSnapshotLoad): GitHubInboxSnapshotEntry | null {
  return load.entry;
}

export const makeGitHubInboxService = (
  dependencies: GitHubInboxServiceDependencies,
): Effect.Effect<
  GitHubInboxServiceShape & { readonly invalidateRepositoryInventories: Effect.Effect<void> },
  never,
  Scope.Scope
> =>
  Effect.gen(function* () {
    // The read queue belongs to the `gh` boundary, so inbox, detail, and git status share it.
    const withGitHubRead = dependencies.github.withRead;
    const repositoryCache = yield* makeKeyedSingleFlightCache<GitHubRepositoryInventory, unknown>({
      maxEntries: GITHUB_REPOSITORY_CACHE_MAX_ENTRIES,
      ttlMs: GITHUB_REPOSITORY_CACHE_TTL_MS,
    });
    const snapshots = yield* makeGitHubInboxSnapshotStore({
      github: dependencies.github,
      withGitHubRead,
      ...(dependencies.now ? { now: dependencies.now } : {}),
    });
    // Keyed by repository, state, snapshot read time, and the numbers asked for, so a pinned item
    // beyond the list cap costs one lookup per snapshot rather than one per client poll.
    const pinRecoveryCache = yield* makeKeyedSingleFlightCache<
      ReadonlyMap<number, GitHubRepositoryInboxLookup>,
      GitHubCliError
    >({ maxEntries: PIN_RECOVERY_CACHE_MAX_ENTRIES, ttlMs: GITHUB_INBOX_SNAPSHOT_TTL_MS });
    const issueDetailCache = yield* makeKeyedSingleFlightCache<
      GitHubIssueDetailData,
      GitHubCliError
    >({ maxEntries: ISSUE_DETAIL_CACHE_MAX_ENTRIES, ttlMs: GITHUB_ITEM_DETAIL_CACHE_TTL_MS });
    // Later pages, keyed by repository, state, sort, snapshot read time, and the cursors read
    // from: a client that reads the list again to the same depth costs nothing until the
    // snapshot itself is read again.
    const listPageCache = yield* makeKeyedSingleFlightCache<
      {
        readonly lists: GitHubRepositoryInboxLists | null;
        readonly involvement: GitHubRepositoryInboxInvolvement | null;
      },
      GitHubCliError
    >({ maxEntries: LIST_PAGE_CACHE_MAX_ENTRIES, ttlMs: GITHUB_INBOX_MAX_PROBE_EXTENSION_MS });

    const resolveProjectRepositories = (project: OrchestrationProject) =>
      repositoryCache.get(project.workspaceRoot, dependencies.resolveRepositories(project));
    const personalProject = dependencies.personalWorkspaceRoot
      ? personalGitHubProject(dependencies.personalWorkspaceRoot)
      : null;
    const access = makeProjectRepositoryAccess({
      listProjects: dependencies.listProjects,
      resolveProjectRepositories,
      ...(personalProject ? { personalProject } : {}),
    });
    // One search per state and sort, shared by every window polling the inbox.
    const personalCache = yield* makeKeyedSingleFlightCache<GitHubViewerInbox, GitHubCliError>({
      maxEntries: 8,
      ttlMs: GITHUB_INBOX_SNAPSHOT_TTL_MS,
    });

    const invalidateRepository: GitHubInboxServiceShape["invalidateRepository"] = (repository) =>
      Effect.uninterruptible(
        Effect.all(
          [
            snapshots.invalidateRepository(repository),
            pinRecoveryCache.invalidateWhere((key) => belongsToRepository(key, repository)),
            listPageCache.invalidateWhere((key) => belongsToRepository(key, repository)),
            issueDetailCache.invalidateWhere((key) => belongsToRepository(key, repository)),
            // A change to any repository can move one of the person's own items.
            personalCache.invalidateAll,
          ],
          { concurrency: 4, discard: true },
        ),
      );

    /** The live projects, their repositories and their pins: what every page is read against. */
    const resolveInboxScope = (forceRefresh: boolean) =>
      Effect.gen(function* () {
        const includeUpstreams = yield* dependencies.includeUpstreams();
        const projects = (yield* dependencies.listProjects()).filter(isLiveRepositoryProject);
        if (forceRefresh) {
          yield* Effect.forEach(
            projects,
            (project) => repositoryCache.invalidate(project.workspaceRoot),
            { concurrency: "unbounded", discard: true },
          );
        }

        const [resolved, pinnedRows] = yield* Effect.all(
          [
            resolveProjectRepositoryInventories({ projects, resolve: resolveProjectRepositories }),
            dependencies.pins.listByProjectIds({
              projectIds: projects.map((project) => project.id),
            }),
          ],
          { concurrency: 2 },
        );
        const pinnedKeys = new Set(
          pinnedRows.map((row) =>
            projectPullRequestIdentityKey({
              projectId: row.projectId,
              repository: row.repositoryKey,
              number: row.number,
            }),
          ),
        );
        const { uniqueRepositories } = indexProjectRepositoryInventories(
          scopeInboxRepositories(resolved, includeUpstreams),
        );
        return { projects, resolved, pinnedRows, pinnedKeys, uniqueRepositories };
      });

    const listProjectItems = (input: GitHubInboxListInput) =>
      Effect.gen(function* () {
        const forceRefresh = input.forceRefresh === true;
        const { projects, resolved, pinnedRows, pinnedKeys, uniqueRepositories } =
          yield* resolveInboxScope(forceRefresh);
        const projectById = new Map(projects.map((project) => [project.id, project]));
        const { errors: inventoryErrors, repositoryKeysByProject } =
          indexProjectRepositoryInventories(resolved);
        const cleanupErrors = yield* cleanupUnconfiguredPullRequestPins({
          pins: dependencies.pins,
          pinnedRows,
          projectById,
          repositoryKeysByProject,
          resolved,
        });
        const errors: GitHubInboxListError[] = [...inventoryErrors, ...cleanupErrors];
        const inventoryIncomplete = resolved.some(
          (item) => item.error !== null || !item.inventory.authoritative,
        );
        if (uniqueRepositories.size === 0) {
          return {
            result: {
              repositoryState: inventoryIncomplete ? "incomplete" : "none",
              viewer: null,
              items: [],
              errors,
              repositoryBatches: [],
              rateLimit: snapshots.rateLimit(),
              reviewRequestedCount: 0,
              reviewRequestedCountIncomplete: inventoryIncomplete,
            } satisfies GitHubInboxListResult,
            cursors: {},
          };
        }

        const loads: ReadonlyArray<RepositoryLoad> = yield* Effect.forEach(
          uniqueRepositories.values(),
          ({ projects: repositoryProjects, repository }) =>
            snapshots
              .load({
                cwd: repositoryProjects[0]!.workspaceRoot,
                repository: repository.nameWithOwner,
                state: input.state,
                sort: input.sort ?? "updated",
                forceRefresh,
              })
              .pipe(
                Effect.map(
                  (load): RepositoryLoad => ({
                    repository: repository.nameWithOwner,
                    projects: repositoryProjects,
                    load,
                  }),
                ),
              ),
          { concurrency: GITHUB_READ_SLOTS },
        );

        // Nothing to show and GitHub's budget is the reason: one clear state for the whole view.
        if (
          loads.every(
            ({ load }) =>
              load._tag === "stale" && load.entry === null && load.error.reason === "rate-limited",
          )
        ) {
          const retryAt = Math.max(
            ...loads.map(({ load }) => (load._tag === "stale" ? (load.retryAt ?? 0) : 0)),
          );
          return yield* Effect.fail(
            new GitHubInboxRateLimitedError({ retryAt: new Date(retryAt).toISOString() }),
          );
        }

        const rowContexts = new Map<string, GitHubInboxRowContext>();
        const items: GitHubInboxItem[] = [];
        const repositoryBatches: GitHubInboxRepositoryBatch[] = [];
        const cursors: Record<string, GitHubInboxRepositoryCursor> = {};
        let viewer: string | null = null;
        let reviewRequestedCount = 0;
        let reviewRequestedCountIncomplete = inventoryIncomplete;
        for (const { repository, projects: repositoryProjects, load } of loads) {
          const entry = loadedEntry(load);
          if (load._tag === "stale") {
            for (const project of repositoryProjects) {
              errors.push({
                projectId: project.id,
                projectTitle: project.title,
                repository,
                message: summarizeGitHubInboxError(load.error),
                reason: load.error.reason === "rate-limited" ? "rate-limited" : "unavailable",
                retryAt: toIso(load.retryAt),
                showingCachedData: entry !== null,
              });
            }
            if (!entry) reviewRequestedCountIncomplete = true;
          }
          if (!entry) continue;
          const { snapshot } = entry;
          viewer ??= snapshot.viewer;
          const context: GitHubInboxRowContext = {
            repository,
            projects: repositoryProjects,
            viewer: snapshot.viewer,
            involvedNumbers: new Set(snapshot.involvedNumbers),
            reviewRequestedNumbers: new Set(snapshot.reviewRequestedNumbers),
            pinnedKeys,
          };
          rowContexts.set(repository.toLowerCase(), context);
          for (const pullRequest of snapshot.pullRequests) {
            items.push(buildGitHubInboxItem(context, { kind: "pullRequest", item: pullRequest }));
          }
          for (const issue of snapshot.issues) {
            items.push(buildGitHubInboxItem(context, { kind: "issue", item: issue }));
          }
          const sort = input.sort ?? "updated";
          const at: GitHubInboxRepositoryCursor = {
            pullRequests: githubInboxListPlace(
              snapshot.pullRequestsCursor,
              snapshot.lastPullRequest,
              sort,
            ),
            issues: githubInboxListPlace(snapshot.issuesCursor, snapshot.lastIssue, sort),
            involvement: githubInboxListPlace(
              snapshot.involvementCursor,
              snapshot.lastInvolved,
              sort,
            ),
          };
          cursors[repository.toLowerCase()] = at;
          repositoryBatches.push({
            repository,
            projectIds: repositoryProjects.map((project) => project.id),
            ...repositoryBatchProgress(at),
            totalPullRequests: snapshot.totalPullRequests,
            totalIssues: snapshot.totalIssues,
            fetchedAt: new Date(entry.fetchedAt).toISOString(),
          });
          if (input.state === "open") reviewRequestedCount += snapshot.reviewRequestedCount;
        }

        const presentKeys = new Set(
          items.flatMap((item) =>
            pullRequestListProjectContexts(item).map((context) =>
              projectPullRequestIdentityKey({
                projectId: context.projectId,
                repository: item.repository,
                number: item.number,
              }),
            ),
          ),
        );
        const recovery = yield* recoverPinnedInboxItems({
          state: input.state,
          pins: pinnedRows,
          pinStore: dependencies.pins,
          presentKeys,
          recoveryContexts: loads.flatMap(({ repository, projects: repositoryProjects, load }) => {
            const entry = loadedEntry(load);
            return entry
              ? [
                  {
                    cwd: repositoryProjects[0]!.workspaceRoot,
                    repository,
                    projects: repositoryProjects,
                    truncated:
                      entry.snapshot.pullRequestsCursor !== null ||
                      entry.snapshot.issuesCursor !== null,
                    fetchedAt: entry.fetchedAt,
                  },
                ]
              : [];
          }),
          repositoryKeysByProject,
          projectById,
          isGlobalError: isGlobalGitHubCliError,
          loadItems: (context, numbers) =>
            pinRecoveryCache.get(
              [
                context.repository.toLowerCase(),
                input.state,
                String(context.fetchedAt),
                numbers.join(","),
              ].join("\u0000"),
              withGitHubRead(
                dependencies.github.getRepositoryInboxItems({
                  cwd: context.cwd,
                  repository: context.repository,
                  numbers,
                }),
              ),
            ),
          buildItem: (context, lookup) =>
            buildGitHubInboxItem(rowContexts.get(context.repository.toLowerCase())!, lookup.item),
          describeError: summarizeGitHubInboxError,
        });

        return {
          result: {
            repositoryState: inventoryIncomplete ? "incomplete" : "configured",
            viewer,
            items: orderPullRequestListEntries([...items, ...recovery.items]),
            errors: [...errors, ...recovery.errors],
            repositoryBatches,
            rateLimit: snapshots.rateLimit(),
            reviewRequestedCount,
            reviewRequestedCountIncomplete,
          } satisfies GitHubInboxListResult,
          cursors,
        };
      });

    /** The person's own search, or null where it is not offered. Failures stay out of the
     * project rows: they only mark the "My GitHub" scope unavailable, and are logged with their
     * cause. One failure that a second try can fix is retried once before that. */
    const loadPersonal = (input: GitHubInboxListInput) => {
      if (!personalProject) return Effect.succeed(null);
      const project = personalProject;
      const sort = input.sort ?? "updated";
      const key = `${input.state}\u0000${sort}`;
      const attempt = (attemptNumber: number) =>
        Effect.suspend(() => {
          const startedAt = Date.now();
          return withGitHubRead(
            dependencies.github.listViewerInbox({
              cwd: project.workspaceRoot,
              state: input.state,
              sort,
            }),
          ).pipe(
            Effect.tapError((error) =>
              // gh missing or signed out is expected (the gate handles it); anything else is not.
              (isGlobalGitHubCliError(error) ? Effect.logInfo : Effect.logWarning)(
                "GitHub inbox personal search failed",
                {
                  ...describePersonalSearchFailure(error),
                  state: input.state,
                  sort,
                  attempt: attemptNumber,
                  durationMs: Date.now() - startedAt,
                },
              ),
            ),
          );
        });
      const search = attempt(1).pipe(
        Effect.catch((error) =>
          isFinalPersonalSearchFailure(error)
            ? Effect.fail(error)
            : Effect.sleep(Duration.millis(dependencies.personalRetryDelayMs ?? 2_000)).pipe(
                Effect.andThen(attempt(2)),
              ),
        ),
      );
      return (input.forceRefresh === true ? personalCache.invalidate(key) : Effect.void).pipe(
        Effect.andThen(personalCache.get(key, search)),
        Effect.map((inbox) => ({ _tag: "loaded" as const, inbox })),
        Effect.catch(() => Effect.succeed({ _tag: "unavailable" as const })),
      );
    };

    // Warm the list Code review opens with (open, newest first), so the first open is quick.
    // A failure here is already logged and simply leaves the cache empty.
    if (personalProject && dependencies.personalWarmUpDelayMs !== undefined) {
      yield* Effect.forkScoped(
        Effect.sleep(Duration.millis(dependencies.personalWarmUpDelayMs)).pipe(
          Effect.andThen(loadPersonal({ state: "open", sort: "created" })),
          Effect.ignore,
        ),
      );
    }

    const list: GitHubInboxServiceShape["list"] = (input) =>
      Effect.gen(function* () {
        const [{ result, cursors }, personal] = yield* Effect.all(
          [listProjectItems(input), loadPersonal(input)],
          { concurrency: 2 },
        );
        const projectCursor = encodeGitHubInboxCursor({ repositories: cursors, personal: null });
        if (!personal || !personalProject) return { ...result, nextCursor: projectCursor };
        if (personal._tag === "unavailable")
          return {
            ...result,
            personalState: "unavailable",
            nextCursor: projectCursor,
          } satisfies GitHubInboxListResult;
        const pins = yield* dependencies.pins
          .listByProjectIds({ projectIds: [GITHUB_PERSONAL_PROJECT_ID] })
          .pipe(Effect.catch(() => Effect.succeed([])));
        const rows = personalInboxRows({
          inbox: personal.inbox,
          project: personalProject,
          listed: new Set(
            result.items.map((item) => `${item.repository.toLowerCase()}#${item.number}`),
          ),
          pinnedKeys: new Set(
            pins.map((row) =>
              projectPullRequestIdentityKey({
                projectId: row.projectId,
                repository: row.repositoryKey,
                number: row.number,
              }),
            ),
          ),
        });
        const personalAt = personalCursor(personal.inbox, input.sort ?? "updated", rows);
        const batch = personalBatch(personalAt, (dependencies.now ?? Date.now)());
        return {
          ...result,
          personalState: "loaded",
          viewer: result.viewer ?? personal.inbox.viewer,
          items: orderPullRequestListEntries([...result.items, ...rows.items]),
          repositoryBatches: [...result.repositoryBatches, batch],
          // GitHub's own search spans every repository, so it is never below the per-project sum.
          reviewRequestedCount:
            input.state === "open"
              ? Math.max(result.reviewRequestedCount, personal.inbox.reviewRequestedCount)
              : result.reviewRequestedCount,
          reviewRequestedCountIncomplete:
            result.reviewRequestedCountIncomplete &&
            result.reviewRequestedCount >= personal.inbox.reviewRequestedCount,
          nextCursor: encodeGitHubInboxCursor({ repositories: cursors, personal: personalAt }),
        } satisfies GitHubInboxListResult;
      });

    const readRepositoryPage = (input: {
      readonly cwd: string;
      readonly repository: string;
      readonly projects: ReadonlyArray<OrchestrationProject>;
      readonly state: GitHubInboxState;
      readonly sort: GitHubInboxSort;
      readonly pinnedKeys: ReadonlySet<string>;
      readonly at: GitHubInboxRepositoryCursor;
      readonly lists: ReadonlySet<GitHubInboxListName>;
    }) =>
      Effect.gen(function* () {
        const { cwd, repository, state, sort, at } = input;
        const load = yield* snapshots.load({ cwd, repository, state, sort, forceRefresh: false });
        const { snapshot, fetchedAt } =
          load._tag === "fresh" ? load.entry : (load.entry ?? (yield* Effect.fail(load.error)));
        const after = {
          pullRequests: input.lists.has("pullRequests") ? (at.pullRequests?.after ?? null) : null,
          issues: input.lists.has("issues") ? (at.issues?.after ?? null) : null,
        };
        const involvementAfter = input.lists.has("involvement")
          ? (at.involvement?.after ?? null)
          : null;
        const page = yield* listPageCache.get(
          [
            repository.toLowerCase(),
            state,
            sort,
            String(fetchedAt),
            after.pullRequests ?? "",
            after.issues ?? "",
            involvementAfter ?? "",
          ].join("\u0000"),
          Effect.all(
            {
              lists:
                after.pullRequests !== null || after.issues !== null
                  ? withGitHubRead(
                      dependencies.github.listRepositoryInbox({
                        cwd,
                        repository,
                        state,
                        sort,
                        after,
                      }),
                    )
                  : Effect.succeed(null),
              involvement:
                involvementAfter !== null
                  ? withGitHubRead(
                      dependencies.github.listRepositoryInboxInvolvement({
                        cwd,
                        repository,
                        state,
                        sort,
                        after: involvementAfter,
                      }),
                    )
                  : Effect.succeed(null),
            },
            { concurrency: 2 },
          ),
        );
        const context: GitHubInboxRowContext = {
          repository,
          projects: input.projects,
          viewer: snapshot.viewer,
          involvedNumbers: new Set([
            ...snapshot.involvedNumbers,
            ...(page.involvement?.involvedNumbers ?? []),
          ]),
          reviewRequestedNumbers: new Set(snapshot.reviewRequestedNumbers),
          pinnedKeys: input.pinnedKeys,
        };
        const remotes = new Map<number, GitHubInboxRemoteItem>();
        for (const item of page.lists?.pullRequests ?? []) {
          remotes.set(item.number, { kind: "pullRequest", item });
        }
        for (const item of page.lists?.issues ?? []) {
          remotes.set(item.number, { kind: "issue", item });
        }
        for (const remote of page.involvement?.items ?? []) {
          if (!remotes.has(remote.item.number)) remotes.set(remote.item.number, remote);
        }
        const next: GitHubInboxRepositoryCursor = {
          pullRequests:
            page.lists && after.pullRequests !== null
              ? githubInboxListPlace(
                  page.lists.pullRequestsCursor,
                  page.lists.lastPullRequest,
                  sort,
                )
              : at.pullRequests,
          issues:
            page.lists && after.issues !== null
              ? githubInboxListPlace(page.lists.issuesCursor, page.lists.lastIssue, sort)
              : at.issues,
          involvement: page.involvement
            ? githubInboxListPlace(page.involvement.cursor, page.involvement.last, sort)
            : at.involvement,
        };
        return {
          items: [...remotes.values()].map((remote) => buildGitHubInboxItem(context, remote)),
          next,
          batch: {
            repository,
            projectIds: input.projects.map((project) => project.id),
            ...repositoryBatchProgress(next),
            totalPullRequests: snapshot.totalPullRequests,
            totalIssues: snapshot.totalIssues,
            fetchedAt: new Date(fetchedAt).toISOString(),
          } satisfies GitHubInboxRepositoryBatch,
        };
      });

    const listMore: GitHubInboxServiceShape["listMore"] = (input) =>
      Effect.gen(function* () {
        const cursor = decodeGitHubInboxCursor(input.cursor);
        if (!cursor) return yield* Effect.fail(new Error("The list position is not readable."));
        const wanted = new Map<string, Set<GitHubInboxListName>>();
        for (const { repository, list } of input.lists) {
          const key = repository.trim().toLowerCase();
          wanted.set(key, (wanted.get(key) ?? new Set<GitHubInboxListName>()).add(list));
        }
        const { pinnedKeys, uniqueRepositories } = yield* resolveInboxScope(false);

        const requested = Object.entries(cursor.repositories).filter(([key]) => wanted.has(key));
        const repositoryPages = yield* Effect.forEach(
          requested.flatMap(([key, at]) => {
            const found = uniqueRepositories.get(key);
            return found ? [{ key, at, found }] : [];
          }),
          ({ key, at, found }) =>
            readRepositoryPage({
              cwd: found.projects[0]!.workspaceRoot,
              repository: found.repository.nameWithOwner,
              projects: found.projects,
              state: input.state,
              sort: input.sort,
              pinnedKeys,
              at,
              lists: wanted.get(key) ?? new Set<GitHubInboxListName>(),
            }).pipe(Effect.map((page) => ({ key, page }))),
          { concurrency: GITHUB_READ_SLOTS },
        );
        const items: GitHubInboxItem[] = [];
        const repositoryBatches: GitHubInboxRepositoryBatch[] = [];
        const repositories: Record<string, GitHubInboxRepositoryCursor> = {
          ...cursor.repositories,
        };
        // A repository that left the inbox since the cursor was made has nothing to continue.
        for (const [key] of requested) delete repositories[key];
        for (const { key, page } of repositoryPages) {
          repositories[key] = page.next;
          items.push(...page.items);
          repositoryBatches.push(page.batch);
        }

        let personal = cursor.personal;
        if (personal && personalProject && wanted.has(PERSONAL_BATCH_KEY)) {
          const inbox = yield* withGitHubRead(
            dependencies.github.listViewerInbox({
              cwd: personalProject.workspaceRoot,
              state: input.state,
              sort: input.sort,
              after: {
                authored: personal.authored?.after ?? null,
                reviewRequested: personal.reviewRequested?.after ?? null,
                assigned: personal.assigned?.after ?? null,
              },
            }),
          );
          const pins = yield* dependencies.pins
            .listByProjectIds({ projectIds: [GITHUB_PERSONAL_PROJECT_ID] })
            .pipe(Effect.catch(() => Effect.succeed([])));
          const rows = personalInboxRows({
            inbox,
            project: personalProject,
            listed: new Set(),
            listedRepositories: new Set(uniqueRepositories.keys()),
            pinnedKeys: new Set(
              pins.map((row) =>
                projectPullRequestIdentityKey({
                  projectId: row.projectId,
                  repository: row.repositoryKey,
                  number: row.number,
                }),
              ),
            ),
          });
          personal = personalCursor(inbox, input.sort, {
            pullRequests: personal.pullRequests + rows.pullRequests,
            issues: personal.issues + rows.issues,
          });
          items.push(...rows.items);
          repositoryBatches.push(personalBatch(personal, (dependencies.now ?? Date.now)()));
        }

        return {
          items: orderPullRequestListEntries(items),
          repositoryBatches,
          nextCursor: encodeGitHubInboxCursor({ repositories, personal }),
        };
      });

    const issueDetail: GitHubInboxServiceShape["issueDetail"] = (input) =>
      Effect.gen(function* () {
        const project = yield* access.findProject(input.projectId);
        const repository = yield* access.validateProjectRepository(project, input.repository);
        const key = githubItemCacheKey(repository, input.number);
        if (input.forceRefresh === true) yield* issueDetailCache.invalidate(key);
        const detail = yield* issueDetailCache.get(
          key,
          withGitHubRead(
            dependencies.github.getIssueDetail({
              cwd: project.workspaceRoot,
              repository,
              number: input.number,
            }),
          ),
        );
        return {
          projectId: project.id,
          projectTitle: project.title,
          workspaceRoot: project.workspaceRoot,
          repository,
          number: detail.number,
          title: detail.title,
          url: detail.url,
          author: detail.author,
          state: detail.state,
          stateReason: detail.stateReason,
          labels: detail.labels,
          assignees: detail.assignees,
          commentCount: detail.commentCount,
          createdAt: detail.createdAt,
          updatedAt: detail.updatedAt,
          closedAt: detail.closedAt,
          body: detail.body,
          comments: detail.comments,
          commentsTruncated: detail.commentsTruncated,
          linkedPullRequests: detail.linkedPullRequests,
          viewerCanUpdate: detail.viewerCanUpdate,
        };
      });

    const issueComment: GitHubInboxServiceShape["issueComment"] = (input) =>
      Effect.gen(function* () {
        const project = yield* access.findProject(input.projectId);
        const repository = yield* access.validateProjectRepository(project, input.repository);
        yield* dependencies.github
          .commentOnIssue({
            cwd: project.workspaceRoot,
            repository,
            number: input.number,
            body: input.body,
          })
          .pipe(Effect.ensuring(invalidateRepository(repository)));
        return {
          projectId: project.id,
          repository,
          number: input.number,
          workspaceRoot: project.workspaceRoot,
        };
      });

    const issueUpdate: GitHubInboxServiceShape["issueUpdate"] = (input) =>
      Effect.gen(function* () {
        const project = yield* access.findProject(input.projectId);
        const repository = yield* access.validateProjectRepository(project, input.repository);
        yield* dependencies.github
          .updateIssue({
            cwd: project.workspaceRoot,
            repository,
            number: input.number,
            update: input.update,
          })
          .pipe(
            // A failed write may still have changed part of the issue; read it fresh either way.
            Effect.ensuring(
              Effect.all(
                [
                  issueDetailCache.invalidate(githubItemCacheKey(repository, input.number)),
                  invalidateRepository(repository),
                ],
                { discard: true },
              ),
            ),
          );
        return {
          projectId: project.id,
          repository,
          number: input.number,
          workspaceRoot: project.workspaceRoot,
        };
      });

    const issueCandidates: GitHubInboxServiceShape["issueCandidates"] = (input) =>
      Effect.gen(function* () {
        const project = yield* access.findProject(input.projectId);
        const repository = yield* access.validateProjectRepository(project, input.repository);
        return yield* withGitHubRead(
          dependencies.github.getIssueCandidates({ cwd: project.workspaceRoot, repository }),
        );
      });

    return {
      list,
      listMore,
      issueDetail,
      issueComment,
      issueUpdate,
      issueCandidates,
      resolveProjectRepositories,
      withGitHubRead,
      invalidateRepository,
      invalidateRepositoryInventories: repositoryCache.invalidateAll,
      clearAccount: Effect.all(
        [
          snapshots.clearAccount,
          pinRecoveryCache.invalidateAll,
          listPageCache.invalidateAll,
          issueDetailCache.invalidateAll,
          personalCache.invalidateAll,
        ],
        { discard: true },
      ),
    };
  });

export const GitHubInboxServiceLive = Layer.effect(
  GitHubInboxService,
  Effect.gen(function* () {
    const git = yield* GitCore;
    const github = yield* GitHubCli;
    const pins = yield* ProjectPullRequestPins;
    const projection = yield* ProjectionSnapshotQuery;
    const settings = yield* ServerSettingsService;
    const orchestrationEngine = yield* OrchestrationEngineService;
    const config = yield* ServerConfig;
    const service = yield* makeGitHubInboxService({
      github,
      pins,
      personalWorkspaceRoot: config.baseDir,
      // Server test stacks build this layer too; they must never start a real gh search.
      ...(process.env.VITEST ? {} : { personalWarmUpDelayMs: 5_000 }),
      listProjects: () =>
        projection
          .getShellSnapshot()
          .pipe(Effect.map((snapshot) => snapshot.projects.map(liveProjectFromShell))),
      resolveRepositories: (project) => resolveGitHubRepositories(git, project.workspaceRoot),
      includeUpstreams: () =>
        settings.getSettings.pipe(
          Effect.map((current) => current.githubInboxIncludeUpstreams),
          Effect.catch(() => Effect.succeed(false)),
        ),
    });
    // Adding, removing, or re-rooting a project changes which repositories the inbox reads.
    // Project events are rare, so dropping the whole (local git config) inventory cache is cheap.
    yield* Effect.forkScoped(
      Stream.runForEach(orchestrationEngine.streamDomainEvents, (event) =>
        event.type === "project.created" ||
        event.type === "project.meta-updated" ||
        event.type === "project.deleted"
          ? service.invalidateRepositoryInventories
          : Effect.void,
      ),
    );
    return service;
  }),
);
