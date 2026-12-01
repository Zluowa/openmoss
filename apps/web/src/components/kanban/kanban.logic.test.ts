import { describe, expect, it } from "vitest";

import { ProjectId, ThreadId } from "@moss/contracts";
import { makeImage } from "../../composerDraftStoreTestFixtures";
import { createPastedTextDraft } from "../../lib/composerPastedText";
import { mossCanvasReferenceImageId } from "../../lib/mossCanvasReferenceImages";
import { mossCanvasSelectionChipId } from "../../lib/mossCanvasSelection";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import type { SidebarThreadSummary, ThreadSession } from "../../types";
import {
  areKanbanComposerDraftSnapshotsEqual,
  buildKanbanComposerDraftSnapshot,
  buildKanbanBoard,
  deriveKanbanCardAttention,
  deriveKanbanColumn,
  deriveKanbanColumnV2,
  formatKanbanUntitledDraftTitle,
  isKanbanDraftOnlyCard,
  kanbanDraftCardId,
  kanbanThreadCardId,
  KANBAN_NEEDS_REVIEW_CAP,
  orderDraftCards,
  overviewColumnWeight,
  overviewVisibleKanbanCards,
  reorderDraftCardIds,
  reorderDraftCardIdsInFullOrder,
  resolveDraftDropAction,
  resolveOptimisticDispatchOutcome,
  type BuildKanbanBoardInput,
  type KanbanCard,
  type KanbanOptimisticDispatchSnapshot,
  type KanbanProjectBoard,
} from "./kanban.logic";

function makeLatestTurn(
  overrides: Partial<NonNullable<SidebarThreadSummary["latestTurn"]>> = {},
): NonNullable<SidebarThreadSummary["latestTurn"]> {
  return {
    turnId: "turn-1" as never,
    state: "completed",
    assistantMessageId: null,
    requestedAt: T0,
    startedAt: T0,
    completedAt: "2026-03-09T10:05:00.000Z",
    ...overrides,
  };
}

function makeSession(overrides: Partial<ThreadSession> = {}): ThreadSession {
  return {
    provider: "codex",
    status: "ready",
    createdAt: T0,
    updatedAt: T0,
    orchestrationStatus: "ready",
    ...overrides,
  };
}

const T0 = "2026-03-09T10:00:00.000Z";
const PROJECT_1 = ProjectId.makeUnsafe("project-1");

function makeSidebarThreadSummary(
  overrides: Partial<SidebarThreadSummary> = {},
): SidebarThreadSummary {
  return {
    id: ThreadId.makeUnsafe("thread-1"),
    projectId: PROJECT_1,
    title: "Thread",
    modelSelection: { provider: "codex", model: "gpt-5.4" },
    interactionMode: DEFAULT_INTERACTION_MODE,
    branch: null,
    worktreePath: null,
    session: null,
    createdAt: T0,
    updatedAt: T0,
    latestTurn: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    hasLiveTailWork: false,
    pendingBackgroundWorkCount: 0,
    ...overrides,
  };
}

function makeBoardInput(overrides: Partial<BuildKanbanBoardInput> = {}): BuildKanbanBoardInput {
  return {
    projects: [{ id: ProjectId.makeUnsafe("project-1"), kind: "project", name: "Moss" }],
    threads: [],
    draftThreads: [],
    composerDraftByThreadId: {},
    draftOrderByProjectId: {},
    ...overrides,
  };
}

function makeDraftThread(
  threadId: ThreadId,
  overrides: Partial<BuildKanbanBoardInput["draftThreads"][number]> = {},
): BuildKanbanBoardInput["draftThreads"][number] {
  return {
    threadId,
    projectId: PROJECT_1,
    createdAt: T0,
    branch: null,
    ...overrides,
  };
}

describe("deriveKanbanColumn", () => {
  it("puts threads needing attention in progress", () => {
    expect(deriveKanbanColumn(makeSidebarThreadSummary({ hasPendingApprovals: true }))).toBe(
      "inProgress",
    );
    expect(deriveKanbanColumn(makeSidebarThreadSummary({ hasPendingUserInput: true }))).toBe(
      "inProgress",
    );
    expect(deriveKanbanColumn(makeSidebarThreadSummary({ hasLiveTailWork: true }))).toBe(
      "inProgress",
    );
  });

  it("treats a requested turn without startedAt as in progress", () => {
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({
          latestTurn: makeLatestTurn({ state: "running", startedAt: null, completedAt: null }),
        }),
      ),
    ).toBe("inProgress");
  });

  it("treats a live latest turn as in progress", () => {
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({
          latestTurn: makeLatestTurn({ state: "running", completedAt: null }),
          session: makeSession({ status: "running", orchestrationStatus: "running" }),
        }),
      ),
    ).toBe("inProgress");
  });

  it("treats connecting sessions and running sessions without turns as in progress", () => {
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({ session: makeSession({ status: "connecting" }) }),
      ),
    ).toBe("inProgress");
    expect(
      deriveKanbanColumn(makeSidebarThreadSummary({ session: makeSession({ status: "running" }) })),
    ).toBe("inProgress");
  });

  it("puts threads that never ran a turn in draft", () => {
    expect(deriveKanbanColumn(makeSidebarThreadSummary())).toBe("draft");
  });

  it("ignores pending approvals/input once the session is dead", () => {
    // A crashed/closed session can never receive the answer; the request must
    // not pin the thread to In Progress forever.
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({
          hasPendingUserInput: true,
          latestTurn: makeLatestTurn(),
          session: makeSession({ status: "closed", orchestrationStatus: "stopped" }),
        }),
      ),
    ).toBe("done");
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({
          hasPendingApprovals: true,
          latestTurn: makeLatestTurn(),
          session: makeSession({ status: "error", orchestrationStatus: "error" }),
        }),
      ),
    ).toBe("done");
    // A live (or not-yet-known) session keeps the request actionable.
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({
          hasPendingUserInput: true,
          session: makeSession({ status: "running", orchestrationStatus: "running" }),
        }),
      ),
    ).toBe("inProgress");
    expect(
      deriveKanbanColumn(makeSidebarThreadSummary({ hasPendingUserInput: true, session: null })),
    ).toBe("inProgress");
  });

  it("puts settled threads in done regardless of outcome", () => {
    expect(deriveKanbanColumn(makeSidebarThreadSummary({ latestTurn: makeLatestTurn() }))).toBe(
      "done",
    );
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({ latestTurn: makeLatestTurn({ state: "interrupted" }) }),
      ),
    ).toBe("done");
    expect(
      deriveKanbanColumn(
        makeSidebarThreadSummary({ latestTurn: makeLatestTurn({ state: "error" }) }),
      ),
    ).toBe("done");
  });
});

describe("buildKanbanBoard", () => {
  it("groups thread cards per project with recency-sorted columns", () => {
    const projectId = ProjectId.makeUnsafe("project-1");
    const olderDone = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-old"),
      latestTurn: makeLatestTurn({ completedAt: "2026-03-09T09:00:00.000Z" }),
    });
    const newerDone = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-new"),
      latestTurn: makeLatestTurn({ completedAt: "2026-03-09T11:00:00.000Z" }),
    });
    const working = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-working"),
      hasLiveTailWork: true,
    });

    const board = buildKanbanBoard(makeBoardInput({ threads: [olderDone, newerDone, working] }));

    expect(board.projects).toHaveLength(1);
    const project = board.projects[0]!;
    expect(project.projectId).toBe(projectId);
    expect(project.inProgress.map((card) => card.threadId)).toEqual(["thread-working"]);
    expect(project.done.map((card) => card.threadId)).toEqual(["thread-new", "thread-old"]);
    expect(project.totalCount).toBe(3);
    expect(board.totalCount).toBe(3);
    expect(project.inProgress[0]?.cardId).toBe(kanbanThreadCardId(working.id));
  });

  it("folds aliased projects into the canonical board while cards keep their true projectId", () => {
    const canonicalId = ProjectId.makeUnsafe("project-1");
    const duplicateId = ProjectId.makeUnsafe("project-1-duplicate");
    const thread = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-aliased"),
      projectId: duplicateId,
      latestTurn: makeLatestTurn(),
    });

    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [thread],
        projectIdAliases: { [duplicateId]: canonicalId },
      }),
    );

    expect(board.projects).toHaveLength(1);
    const project = board.projects[0]!;
    expect(project.projectId).toBe(canonicalId);
    expect(project.done.map((card) => card.threadId)).toEqual(["thread-aliased"]);
    expect(project.done[0]?.projectId).toBe(duplicateId);
  });

  it("adds local draft threads and skips ones already promoted to real threads", () => {
    const promotedId = ThreadId.makeUnsafe("thread-promoted");
    const localId = ThreadId.makeUnsafe("thread-local");
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [makeSidebarThreadSummary({ id: promotedId })],
        draftThreads: [
          makeDraftThread(promotedId),
          makeDraftThread(localId, { createdAt: "2026-03-09T10:30:00.000Z" }),
        ],
        composerDraftByThreadId: {
          [localId]: {
            prompt: "  Fix the flaky reconnect test  ",
            hasAttachments: false,
            providerInstanceId: "claudeAgent",
            provider: "claudeAgent",
          },
        },
      }),
    );

    const draftCards = board.projects[0]!.draft;
    expect(draftCards.map((card) => card.cardId)).toEqual([
      kanbanDraftCardId(localId),
      kanbanThreadCardId(promotedId),
    ]);
    const localCard = draftCards[0]!;
    expect(localCard.thread).toBeNull();
    expect(localCard.draftPrompt).toBe("Fix the flaky reconnect test");
    expect(localCard.title).toContain("Fix the flaky");
    expect(localCard.provider).toBe("claudeAgent");
  });

  it("surfaces an unsent prompt on a settled thread as an extra draft card", () => {
    const threadId = ThreadId.makeUnsafe("thread-done");
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [
          makeSidebarThreadSummary({
            id: threadId,
            latestTurn: makeLatestTurn(),
          }),
        ],
        composerDraftByThreadId: {
          [threadId]: {
            prompt: "Follow up on the review notes",
            hasAttachments: false,
            providerInstanceId: "cursor",
            provider: "cursor",
          },
        },
      }),
    );

    const project = board.projects[0]!;
    expect(project.done.map((card) => card.cardId)).toEqual([kanbanThreadCardId(threadId)]);
    expect(project.draft.map((card) => card.cardId)).toEqual([kanbanDraftCardId(threadId)]);
    const draftCard = project.draft[0]!;
    expect(draftCard.threadId).toBe(threadId);
    expect(draftCard.thread).not.toBeNull();
    expect(draftCard.provider).toBe("cursor");
    expect(resolveDraftDropAction(draftCard)).toBe("dispatch");
  });

  it("distinguishes prompt draft cards from durable thread cards", () => {
    const threadId = ThreadId.makeUnsafe("thread-draft-identity");

    expect(
      isKanbanDraftOnlyCard({
        cardId: kanbanDraftCardId(threadId),
        threadId,
        column: "draft",
      }),
    ).toBe(true);
    expect(
      isKanbanDraftOnlyCard({
        cardId: kanbanThreadCardId(threadId),
        threadId,
        column: "draft",
      }),
    ).toBe(false);
    expect(
      isKanbanDraftOnlyCard({
        cardId: kanbanDraftCardId(threadId),
        threadId,
        column: "inProgress",
      }),
    ).toBe(false);
  });

  it("skips threads and drafts that belong to unknown projects", () => {
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [makeSidebarThreadSummary({ projectId: ProjectId.makeUnsafe("project-unknown") })],
        draftThreads: [
          makeDraftThread(ThreadId.makeUnsafe("thread-orphan"), {
            projectId: ProjectId.makeUnsafe("project-unknown"),
          }),
        ],
        composerDraftByThreadId: {
          "thread-orphan": {
            prompt: "orphan",
            hasAttachments: false,
            providerInstanceId: null,
            provider: null,
          },
        },
      }),
    );

    expect(board.totalCount).toBe(0);
    expect(board.projects[0]!.totalCount).toBe(0);
  });

  it("skips local drafts whose composer is empty", () => {
    const board = buildKanbanBoard(
      makeBoardInput({
        draftThreads: [makeDraftThread(ThreadId.makeUnsafe("thread-empty"))],
      }),
    );

    expect(board.projects[0]!.draft).toHaveLength(0);
  });

  it("keeps local drafts with attachment-only composer content", () => {
    const threadId = ThreadId.makeUnsafe("thread-image-only");
    const board = buildKanbanBoard(
      makeBoardInput({
        draftThreads: [makeDraftThread(threadId)],
        composerDraftByThreadId: {
          [threadId]: {
            prompt: "",
            hasAttachments: true,
            providerInstanceId: "cursor",
            provider: "cursor",
          },
        },
      }),
    );

    const draftCard = board.projects[0]!.draft[0]!;
    // No typed or quoted text (an image only): "Draft" plus when it was made.
    expect(draftCard.title).toBe(formatKanbanUntitledDraftTitle(T0, "en"));
    expect(draftCard.title).toMatch(/^Draft \d{1,2}\/\d{1,2} \d{2}:\d{2}$/);
    expect(draftCard.draftHasAttachments).toBe(true);
    expect(draftCard.provider).toBe("cursor");
    expect(resolveDraftDropAction(draftCard)).toBe("dispatch");
  });

  it("shows no draft for a finished chat holding only images (canvas side chat)", () => {
    const threadId = ThreadId.makeUnsafe("thread-canvas-dog");
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [makeSidebarThreadSummary({ id: threadId, latestTurn: makeLatestTurn() })],
        composerDraftByThreadId: {
          [threadId]: {
            prompt: "",
            hasAttachments: true,
            attachmentTitle: null,
            providerInstanceId: null,
            provider: null,
          },
        },
      }),
    );
    const project = board.projects[0]!;
    expect(project.done.map((card) => card.threadId)).toEqual([threadId]);
    expect(project.draft).toEqual([]);
  });

  it("titles quote-only drafts by the quote's first words, not a shared placeholder", () => {
    const quoteOnly = ThreadId.makeUnsafe("thread-quote-only");
    const zhQuoteOnly = ThreadId.makeUnsafe("thread-zh-quote-only");
    const settled = ThreadId.makeUnsafe("thread-settled-quote");
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [makeSidebarThreadSummary({ id: settled, latestTurn: makeLatestTurn() })],
        draftThreads: [makeDraftThread(quoteOnly), makeDraftThread(zhQuoteOnly)],
        composerDraftByThreadId: {
          [quoteOnly]: {
            prompt: "",
            hasAttachments: true,
            attachmentTitle: "Move the retry into the upload worker",
            providerInstanceId: null,
            provider: null,
          },
          [zhQuoteOnly]: {
            prompt: "",
            hasAttachments: true,
            attachmentTitle: "把重试逻辑移到上传线程里",
            providerInstanceId: null,
            provider: null,
          },
          [settled]: {
            prompt: "",
            hasAttachments: true,
            attachmentTitle: "Check the flaky login test",
            providerInstanceId: null,
            provider: null,
          },
        },
      }),
    );

    const titles = board.projects[0]!.draft.map((card) => [card.threadId, card.title]);
    // (attachmentTitle is the quoted text; file names never reach it.)
    expect(Object.fromEntries(titles)).toEqual({
      // Same word cap as prompt titles: the first words of the quote.
      [quoteOnly]: "Move the retry into the upload",
      [zhQuoteOnly]: "把重试逻辑移到上传线程里",
      [settled]: "Check the flaky login test",
    });
  });

  it("applies the persisted manual draft order ahead of recency", () => {
    const first = ThreadId.makeUnsafe("thread-a");
    const second = ThreadId.makeUnsafe("thread-b");
    const newest = ThreadId.makeUnsafe("thread-c");
    const board = buildKanbanBoard(
      makeBoardInput({
        draftThreads: [
          makeDraftThread(first),
          makeDraftThread(second, { createdAt: "2026-03-09T11:00:00.000Z" }),
          makeDraftThread(newest, { createdAt: "2026-03-09T12:00:00.000Z" }),
        ],
        composerDraftByThreadId: {
          [first]: { prompt: "a", hasAttachments: false, providerInstanceId: null, provider: null },
          [second]: {
            prompt: "b",
            hasAttachments: false,
            providerInstanceId: null,
            provider: null,
          },
          [newest]: {
            prompt: "c",
            hasAttachments: false,
            providerInstanceId: null,
            provider: null,
          },
        },
        draftOrderByProjectId: {
          "project-1": [kanbanDraftCardId(first), kanbanDraftCardId(second)],
        },
      }),
    );

    expect(board.projects[0]!.draft.map((card) => card.cardId)).toEqual([
      kanbanDraftCardId(first),
      kanbanDraftCardId(second),
      kanbanDraftCardId(newest),
    ]);
  });
});

describe("buildKanbanBoard optimistic dispatch", () => {
  const makeOptimisticEntry = (
    overrides: Partial<KanbanOptimisticDispatchSnapshot> = {},
  ): KanbanOptimisticDispatchSnapshot => ({
    projectId: PROJECT_1,
    title: "Fix the flaky reconnect test",
    providerInstanceId: "cursor",
    provider: "cursor",
    baselineTurnId: null,
    droppedAtMs: Date.parse("2026-03-09T12:00:00.000Z"),
    ...overrides,
  });

  // A dispatched drop renders its thread In Progress ahead of runtime state and
  // suppresses the draft/done duplicates; a thread that is already naturally
  // In Progress is left untouched by a stale entry.
  it.each([
    {
      name: "draft thread",
      input: (threadId: ThreadId): Partial<BuildKanbanBoardInput> => ({
        threads: [makeSidebarThreadSummary({ id: threadId })],
      }),
      suppressed: ["draft"],
      title: "Thread",
      cardIdOf: kanbanThreadCardId,
    },
    {
      name: "settled thread with an unsent prompt",
      input: (threadId: ThreadId): Partial<BuildKanbanBoardInput> => ({
        threads: [makeSidebarThreadSummary({ id: threadId, latestTurn: makeLatestTurn() })],
        composerDraftByThreadId: {
          [threadId]: {
            prompt: "Follow up",
            hasAttachments: false,
            providerInstanceId: null,
            provider: null,
          },
        },
      }),
      suppressed: ["draft", "done"],
      entryOverrides: { baselineTurnId: "turn-1" },
      title: "Thread",
      cardIdOf: kanbanThreadCardId,
    },
    {
      name: "local draft",
      input: (threadId: ThreadId): Partial<BuildKanbanBoardInput> => ({
        draftThreads: [makeDraftThread(threadId)],
      }),
      suppressed: ["draft"],
      title: "Fix the flaky reconnect test",
      cardIdOf: kanbanDraftCardId,
    },
  ] as const)(
    "forces a dispatched $name card In Progress behind the optimistic overlay",
    ({ name, input, suppressed, entryOverrides, title, cardIdOf }) => {
      const threadId = ThreadId.makeUnsafe(`thread-${name.replace(/ /g, "-")}`);
      const project = buildKanbanBoard(
        makeBoardInput({
          ...input(threadId),
          optimisticDispatchByThreadId: { [threadId]: makeOptimisticEntry(entryOverrides) },
        }),
      ).projects[0]!;
      for (const column of suppressed) {
        expect(project[column as "draft" | "done"]).toHaveLength(0);
      }
      expect(project.inProgress.map((card) => card.cardId)).toEqual([cardIdOf(threadId)]);
      expect(project.inProgress[0]!.isOptimisticDispatch).toBe(true);
      expect(project.inProgress[0]!.title).toBe(title);
    },
  );

  it("leaves naturally In Progress threads untouched by a stale entry", () => {
    const threadId = ThreadId.makeUnsafe("thread-live");
    const project = buildKanbanBoard(
      makeBoardInput({
        threads: [makeSidebarThreadSummary({ id: threadId, hasLiveTailWork: true })],
        optimisticDispatchByThreadId: { [threadId]: makeOptimisticEntry() },
      }),
    ).projects[0]!;

    expect(project.inProgress).toHaveLength(1);
    expect(project.inProgress[0]!.isOptimisticDispatch).toBe(false);
  });

  it("keeps a dispatched local draft visible after the composer prompt is cleared", () => {
    const threadId = ThreadId.makeUnsafe("thread-local");
    const board = buildKanbanBoard(
      makeBoardInput({
        draftThreads: [makeDraftThread(threadId)],
        optimisticDispatchByThreadId: { [threadId]: makeOptimisticEntry() },
      }),
    );

    const project = board.projects[0]!;
    expect(project.draft).toHaveLength(0);
    expect(project.inProgress).toHaveLength(1);
    const card = project.inProgress[0]!;
    expect(card.isOptimisticDispatch).toBe(true);
    // The composer prompt is gone, so the title falls back to the dispatch snapshot.
    expect(card.title).toBe("Fix the flaky reconnect test");
  });

  it("synthesizes a card during the promotion gap when neither thread nor draft exists", () => {
    const threadId = ThreadId.makeUnsafe("thread-promoting");
    const board = buildKanbanBoard(
      makeBoardInput({
        optimisticDispatchByThreadId: { [threadId]: makeOptimisticEntry() },
      }),
    );

    const project = board.projects[0]!;
    expect(project.inProgress.map((card) => card.cardId)).toEqual([kanbanThreadCardId(threadId)]);
    const card = project.inProgress[0]!;
    expect(card.isOptimisticDispatch).toBe(true);
    expect(card.title).toBe("Fix the flaky reconnect test");
    expect(card.provider).toBe("cursor");
    expect(card.thread).toBeNull();
  });

  it("skips synthesized cards for unknown projects", () => {
    const board = buildKanbanBoard(
      makeBoardInput({
        optimisticDispatchByThreadId: {
          "thread-orphan": makeOptimisticEntry({
            projectId: ProjectId.makeUnsafe("project-unknown"),
          }),
        },
      }),
    );

    expect(board.totalCount).toBe(0);
  });

  it("sorts fresh optimistic cards ahead of older In Progress work", () => {
    const optimisticId = ThreadId.makeUnsafe("thread-optimistic");
    const liveId = ThreadId.makeUnsafe("thread-live");
    const board = buildKanbanBoard(
      makeBoardInput({
        threads: [
          makeSidebarThreadSummary({ id: optimisticId }),
          makeSidebarThreadSummary({
            id: liveId,
            hasLiveTailWork: true,
            latestTurn: makeLatestTurn({
              state: "running",
              startedAt: "2026-03-09T11:00:00.000Z",
              completedAt: null,
            }),
          }),
        ],
        optimisticDispatchByThreadId: { [optimisticId]: makeOptimisticEntry() },
      }),
    );

    expect(board.projects[0]!.inProgress.map((card) => card.threadId)).toEqual([
      optimisticId,
      liveId,
    ]);
  });
});

describe("resolveOptimisticDispatchOutcome", () => {
  const DROPPED_AT_MS = Date.parse("2026-03-09T12:00:00.000Z");
  const entry = (baselineTurnId: string | null) => ({ baselineTurnId, droppedAtMs: DROPPED_AT_MS });

  it("settles when a turn other than the baseline appears", () => {
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({ latestTurn: makeLatestTurn() }),
      ),
    ).toBe("settled");
    expect(
      resolveOptimisticDispatchOutcome(
        entry("turn-1"),
        makeSidebarThreadSummary({ latestTurn: makeLatestTurn({ turnId: "turn-2" as never }) }),
      ),
    ).toBe("settled");
  });

  it("settles when the session is running even before a new turn registers", () => {
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          session: makeSession({ status: "running", orchestrationStatus: "running" }),
        }),
      ),
    ).toBe("settled");
  });

  it("keeps watching through the connecting pre-init window", () => {
    // The early "starting" status must not settle the entry: provider init can
    // still fail, and the failure toast depends on the entry being alive.
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({ session: makeSession({ status: "connecting" }) }),
      ),
    ).toBe("pending");
  });

  it("stays pending while the thread still matches the dispatch-time baseline", () => {
    expect(resolveOptimisticDispatchOutcome(entry(null), makeSidebarThreadSummary())).toBe(
      "pending",
    );
    expect(
      resolveOptimisticDispatchOutcome(
        entry("turn-1"),
        makeSidebarThreadSummary({ latestTurn: makeLatestTurn() }),
      ),
    ).toBe("pending");
  });

  it("fails when the session errors at or after the drop without a turn", () => {
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          session: makeSession({
            status: "error",
            orchestrationStatus: "error",
            updatedAt: "2026-03-09T12:00:00.000Z",
          }),
        }),
      ),
    ).toBe("failed");
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          session: makeSession({
            status: "error",
            orchestrationStatus: "error",
            updatedAt: "2026-03-09T12:00:03.000Z",
          }),
        }),
      ),
    ).toBe("failed");
  });

  it("fails when the session closes after the drop without a turn", () => {
    // Manual stop or silent provider shutdown mid-init: the dispatch never ran.
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          session: makeSession({
            status: "closed",
            orchestrationStatus: "stopped",
            updatedAt: "2026-03-09T12:00:02.000Z",
          }),
        }),
      ),
    ).toBe("failed");
  });

  it("ignores a stale error from before the drop", () => {
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          session: makeSession({
            status: "error",
            orchestrationStatus: "error",
            updatedAt: "2026-03-09T11:59:00.000Z",
          }),
        }),
      ),
    ).toBe("pending");
  });

  it("prefers settled over failed when the turn ran before erroring", () => {
    // The turn existed (even if it errored): real runtime state owns the card.
    expect(
      resolveOptimisticDispatchOutcome(
        entry(null),
        makeSidebarThreadSummary({
          latestTurn: makeLatestTurn({ state: "error" }),
          session: makeSession({
            status: "error",
            orchestrationStatus: "error",
            updatedAt: "2026-03-09T12:00:01.000Z",
          }),
        }),
      ),
    ).toBe("settled");
  });
});

const makeComposerSnapshot = (prompt: string) => ({
  prompt,
  hasAttachments: false,
  attachmentTitle: null,
  providerInstanceId: null,
  provider: null,
});

const makeDraftSource = (
  overrides: Partial<Parameters<typeof buildKanbanComposerDraftSnapshot>[0]> = {},
) => ({
  prompt: "",
  files: [],
  images: [],
  persistedAttachments: [],
  terminalContexts: [],
  assistantSelections: [],
  fileComments: [],
  pastedTexts: [],
  activeProvider: null,
  modelSelectionByProvider: {},
  ...overrides,
});

describe("buildKanbanComposerDraftSnapshot", () => {
  it("does not count the image a Canvas attached on its own as a draft", () => {
    // Owner, 2026-11-11: every Canvas opening left an unsent 「草稿 11月11日 16:16」 card.
    const canvasImage = makeImage({
      id: mossCanvasReferenceImageId("rabbit"),
      name: "图片 05:10.png",
      previewUrl: "data:image/png;base64,aW1hZ2U=",
    });
    expect(
      buildKanbanComposerDraftSnapshot(makeDraftSource({ images: [canvasImage] }))?.hasAttachments,
    ).toBe(false);
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          persistedAttachments: [
            {
              id: mossCanvasReferenceImageId("rabbit"),
              name: "r.png",
              mimeType: "image/png",
              sizeBytes: 5,
              dataUrl: "data:image/png;base64,aW1hZ2U=",
            },
          ],
        }),
      )?.hasAttachments,
    ).toBe(false);
    // An image the owner attached, or text beside the Canvas image, is still a draft.
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          images: [
            canvasImage,
            makeImage({
              id: "user-cat",
              name: "cat.png",
              previewUrl: "data:image/png;base64,aW1hZ2U=",
            }),
          ],
        }),
      )?.hasAttachments,
    ).toBe(true);
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({ images: [canvasImage], prompt: "改成水彩" }),
      )?.prompt,
    ).toBe("改成水彩");
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          pastedTexts: [
            createPastedTextDraft({
              id: mossCanvasSelectionChipId("pane-canvas"),
              createdAt: T0,
              text: "画布上选中的内容\n- 文字：走查手写",
            }),
          ],
        }),
      )?.hasAttachments,
    ).toBe(false);
  });

  it("ignores terminal contexts whose text is not available anymore", () => {
    const snapshot = buildKanbanComposerDraftSnapshot(
      makeDraftSource({
        terminalContexts: [
          {
            id: "ctx-expired",
            threadId: ThreadId.makeUnsafe("thread-1"),
            terminalId: "terminal-1",
            terminalLabel: "Terminal",
            lineStart: 1,
            lineEnd: 2,
            text: "",
            createdAt: T0,
          },
        ],
      }),
    );

    expect(snapshot).toEqual(makeComposerSnapshot(""));
  });

  it("counts file attachments as pending draft attachments", () => {
    const snapshot = buildKanbanComposerDraftSnapshot(
      makeDraftSource({
        files: [
          {
            type: "file",
            id: "file-1",
            name: "notes.txt",
            mimeType: "text/plain",
            sizeBytes: 12,
            file: new File(["hello"], "notes.txt", { type: "text/plain" }),
          },
        ],
      }),
    );

    expect(snapshot?.hasAttachments).toBe(true);
    // A file name says nothing about the task: no title from it.
    expect(snapshot?.attachmentTitle).toBeNull();
  });

  it("names a quote-only draft by the first line of the quote, ahead of files", () => {
    const quote = (text: string) =>
      ({ type: "assistant-selection", id: "sel-1", assistantMessageId: "msg-1", text }) as never;
    const file = {
      type: "file",
      id: "file-1",
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 12,
      file: new File(["hello"], "notes.txt", { type: "text/plain" }),
    } as never;

    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          assistantSelections: [quote("\n  Retry the upload twice\nthen give up.")],
          files: [file],
        }),
      ),
    ).toMatchObject({ hasAttachments: true, attachmentTitle: "Retry the upload twice" });
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({ assistantSelections: [quote("先把登录页的跳转修好")] }),
      )?.attachmentTitle,
    ).toBe("先把登录页的跳转修好");
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          pastedTexts: [
            { id: "p-1", createdAt: T0, text: "\nError: ENOENT\n", lineCount: 1, charCount: 13 },
          ],
        }),
      )?.attachmentTitle,
    ).toBe("Error: ENOENT");
    expect(buildKanbanComposerDraftSnapshot(makeDraftSource())?.attachmentTitle).toBeNull();
  });

  it("takes page and terminal quotes by their text, never an element or terminal name", () => {
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          browserAnnotations: [
            { tagName: "button", selector: "#save", name: "Save", text: "" } as never,
            { tagName: "p", selector: "p", text: "\n 价格显示错了\n第二行" } as never,
          ],
        }),
      )?.attachmentTitle,
    ).toBe("价格显示错了");
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          browserAnnotations: [{ tagName: "img", selector: "img.logo", name: "logo" } as never],
        }),
      )?.attachmentTitle,
    ).toBeNull();
    expect(
      buildKanbanComposerDraftSnapshot(
        makeDraftSource({
          terminalContexts: [
            {
              id: "ctx-1",
              threadId: ThreadId.makeUnsafe("thread-1"),
              terminalId: "terminal-1",
              terminalLabel: "Terminal 1",
              lineStart: 4,
              lineEnd: 6,
              text: "  error: lockfile is out of date\nrun bun install",
              createdAt: T0,
            },
          ],
        }),
      )?.attachmentTitle,
    ).toBe("error: lockfile is out of date");
  });
});

describe("draft card titles", () => {
  const imageOnly = { prompt: "", hasAttachments: true, providerInstanceId: null, provider: null };

  it("titles a draft by the first line of what was typed or quoted", () => {
    const typed = ThreadId.makeUnsafe("thread-typed");
    const quoted = ThreadId.makeUnsafe("thread-quoted");
    const board = buildKanbanBoard(
      makeBoardInput({
        locale: "zh-CN",
        draftThreads: [makeDraftThread(typed), makeDraftThread(quoted)],
        composerDraftByThreadId: {
          [typed]: { ...imageOnly, prompt: "  修好登录跳转\n再看看注册页" },
          [quoted]: { ...imageOnly, attachmentTitle: "上传失败时重试两次" },
        },
      }),
    );
    const titles = Object.fromEntries(
      board.projects[0]!.draft.map((card) => [card.threadId, card.title]),
    );
    expect(titles).toEqual({ [typed]: "修好登录跳转", [quoted]: "上传失败时重试两次" });
  });

  it("titles image-only drafts 「草稿 + time」, so two of them never look the same", () => {
    const first = ThreadId.makeUnsafe("thread-image-1");
    const second = ThreadId.makeUnsafe("thread-image-2");
    const later = "2026-03-09T10:07:00.000Z";
    const board = buildKanbanBoard(
      makeBoardInput({
        locale: "zh-CN",
        draftThreads: [makeDraftThread(first), makeDraftThread(second, { createdAt: later })],
        composerDraftByThreadId: { [first]: imageOnly, [second]: imageOnly },
      }),
    );
    const titles = board.projects[0]!.draft.map((card) => card.title);
    expect(new Set(titles).size).toBe(2);
    expect(titles).toContain(formatKanbanUntitledDraftTitle(T0, "zh-CN"));
    expect(titles).toContain(formatKanbanUntitledDraftTitle(later, "zh-CN"));
    for (const title of titles) {
      expect(title).toMatch(/^草稿 \d{1,2}月\d{1,2}日 \d{2}:\d{2}$/);
      expect(title).not.toMatch(/\.png|image/i);
    }
  });

  it("formats 「草稿 + time」 in local time, and falls back to the bare word without a time", () => {
    const at = new Date(T0);
    const pad = (value: number) => String(value).padStart(2, "0");
    expect(formatKanbanUntitledDraftTitle(T0, "en")).toBe(
      `Draft ${at.getMonth() + 1}/${at.getDate()} ${pad(at.getHours())}:${pad(at.getMinutes())}`,
    );
    expect(formatKanbanUntitledDraftTitle(T0, "zh-CN")).toBe(
      `草稿 ${at.getMonth() + 1}月${at.getDate()}日 ${pad(at.getHours())}:${pad(at.getMinutes())}`,
    );
    expect(formatKanbanUntitledDraftTitle(null, "zh-CN")).toBe("草稿");
    expect(formatKanbanUntitledDraftTitle("not a date", "en")).toBe("Draft");
  });

  it("n13-8: localizes untitled canvas and empty draft fallback titles in zh-CN instead of showing 'New thread'", () => {
    const canvasThreadId = ThreadId.makeUnsafe("thread-canvas-untitled");
    const emptyDraftId = ThreadId.makeUnsafe("draft-empty-optimistic");
    const board = buildKanbanBoard(
      makeBoardInput({
        locale: "zh-CN",
        threads: [makeSidebarThreadSummary({ id: canvasThreadId, title: "New thread" })],
        draftThreads: [makeDraftThread(emptyDraftId)],
        optimisticDispatchByThreadId: {
          [emptyDraftId]: {
            projectId: PROJECT_1,
            title: "",
            providerInstanceId: "codex",
            provider: "codex",
            baselineTurnId: null,
            droppedAtMs: Date.parse("2026-03-09T12:00:00.000Z"),
          },
        },
      }),
    );

    const project = board.projects[0]!;
    expect(project.draft[0]?.title).toBe("新对话");
    expect(project.inProgress[0]?.title).toBe("新对话");

    const enBoard = buildKanbanBoard(
      makeBoardInput({
        locale: "en",
        threads: [makeSidebarThreadSummary({ id: canvasThreadId, title: "New thread" })],
      }),
    );
    expect(enBoard.projects[0]!.draft[0]?.title).toBe("New chat");
  });

  it("walk16: localizes untitled terminal drafts ('New terminal' or blank) to '新建终端' in zh-CN without touching custom titles", () => {
    const termPlaceholderId = ThreadId.makeUnsafe("thread-term-placeholder");
    const termBlankId = ThreadId.makeUnsafe("thread-term-blank");
    const termCustomId = ThreadId.makeUnsafe("thread-term-custom");
    const termFallbackFlagId = ThreadId.makeUnsafe("thread-term-unflagged");

    const zhBoard = buildKanbanBoard(
      makeBoardInput({
        locale: "zh-CN",
        terminalEntryThreadIds: new Set([termPlaceholderId, termBlankId, termCustomId]),
        threads: [
          makeSidebarThreadSummary({ id: termPlaceholderId, title: "New terminal" }),
          makeSidebarThreadSummary({ id: termBlankId, title: "  " }),
          makeSidebarThreadSummary({ id: termCustomId, title: "Build server" }),
          makeSidebarThreadSummary({ id: termFallbackFlagId, title: "New terminal" }),
        ],
      }),
    );

    const zhTitles = Object.fromEntries(
      zhBoard.projects[0]!.draft.map((card) => [card.threadId, card.title]),
    );
    expect(zhTitles[termPlaceholderId]).toBe("新建终端");
    expect(zhTitles[termBlankId]).toBe("新建终端");
    expect(zhTitles[termCustomId]).toBe("Build server");
    expect(zhTitles[termFallbackFlagId]).toBe("新建终端");

    const enBoard = buildKanbanBoard(
      makeBoardInput({
        locale: "en",
        terminalEntryThreadIds: new Set([termPlaceholderId, termBlankId]),
        threads: [
          makeSidebarThreadSummary({ id: termPlaceholderId, title: "New terminal" }),
          makeSidebarThreadSummary({ id: termBlankId, title: "" }),
        ],
      }),
    );
    const enTitles = Object.fromEntries(
      enBoard.projects[0]!.draft.map((card) => [card.threadId, card.title]),
    );
    expect(enTitles[termPlaceholderId]).toBe("New terminal");
    expect(enTitles[termBlankId]).toBe("New terminal");
  });
});

describe("areKanbanComposerDraftSnapshotsEqual", () => {
  const snapshot = makeComposerSnapshot;

  it.each([
    { left: {}, right: {}, equal: true },
    {
      left: { "thread-1": snapshot("hello"), "thread-2": snapshot("world") },
      right: { "thread-1": snapshot("hello"), "thread-2": snapshot("world") },
      equal: true,
    },
    {
      left: { "thread-1": snapshot("hello") },
      right: { "thread-1": snapshot("hello!") },
      equal: false,
    },
    {
      left: { "thread-1": snapshot("hello") },
      right: { "thread-1": { ...snapshot("hello"), hasAttachments: true } },
      equal: false,
    },
    {
      left: { "thread-1": snapshot("hello") },
      right: { "thread-1": { ...snapshot("hello"), provider: "cursor" } },
      equal: false,
    },
    {
      left: { "thread-1": { ...snapshot(""), attachmentTitle: "First quote" } },
      right: { "thread-1": { ...snapshot(""), attachmentTitle: "Second quote" } },
      equal: false,
    },
    {
      left: { "thread-1": snapshot("hello") },
      right: { "thread-2": snapshot("hello") },
      equal: false,
    },
    { left: { "thread-1": snapshot("hello") }, right: {}, equal: false },
  ] as const)("compares $left vs $right to $equal", ({ left, right, equal }) => {
    expect(areKanbanComposerDraftSnapshotsEqual(left, right)).toBe(equal);
  });
});

describe("orderDraftCards", () => {
  const makeCard = (cardId: string, sortTimestamp: number): KanbanCard => ({
    cardId,
    threadId: ThreadId.makeUnsafe(cardId),
    projectId: PROJECT_1,
    column: "draft",
    title: cardId,
    providerInstanceId: null,
    provider: null,
    isTerminal: false,
    branch: null,
    envMode: null,
    worktreePath: null,
    thread: null,
    draftPrompt: "",
    draftHasAttachments: false,
    sortTimestamp,
    timestamp: null,
    activeWorkStartedAt: null,
    isOptimisticDispatch: false,
  });

  it("keeps recency order when no manual order exists", () => {
    const ordered = orderDraftCards([makeCard("a", 1), makeCard("b", 3), makeCard("c", 2)], []);
    expect(ordered.map((card) => card.cardId)).toEqual(["b", "c", "a"]);
  });

  it("keeps unknown cards in recency order behind manually ordered ones", () => {
    const ordered = orderDraftCards(
      [makeCard("a", 1), makeCard("b", 3), makeCard("c", 2), makeCard("d", 4)],
      ["c", "a"],
    );
    expect(ordered.map((card) => card.cardId)).toEqual(["c", "a", "d", "b"]);
  });
});

describe("reorderDraftCardIds", () => {
  it("moves the active card to the position of the card it was dropped over", () => {
    expect(reorderDraftCardIds(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
    expect(reorderDraftCardIds(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  });

  it("returns null when nothing moved or ids are unknown", () => {
    expect(reorderDraftCardIds(["a", "b"], "a", "a")).toBeNull();
    expect(reorderDraftCardIds(["a", "b"], "missing", "a")).toBeNull();
  });
});

describe("reorderDraftCardIdsInFullOrder", () => {
  it("replays a visible move onto stored slots, keeping hidden cards", () => {
    expect(reorderDraftCardIdsInFullOrder(["h", "a", "b", "c"], ["a", "b", "c"], "a", "c")).toEqual(
      ["h", "b", "c", "a"],
    );
  });

  it("falls back to the visible order when stored order drifted", () => {
    expect(reorderDraftCardIdsInFullOrder(["x"], ["a", "b"], "a", "b")).toEqual(["b", "a"]);
    expect(reorderDraftCardIdsInFullOrder(undefined, ["a", "b"], "a", "b")).toEqual(["b", "a"]);
    expect(reorderDraftCardIdsInFullOrder(["a", "b", "c"], ["a", "b"], "a", "a")).toBeNull();
  });
});

describe("resolveDraftDropAction", () => {
  const baseCard: KanbanCard = {
    cardId: "draft:thread-1",
    threadId: ThreadId.makeUnsafe("thread-1"),
    projectId: PROJECT_1,
    column: "draft",
    title: "Draft",
    providerInstanceId: null,
    provider: null,
    isTerminal: false,
    branch: null,
    envMode: null,
    worktreePath: null,
    thread: null,
    draftPrompt: "Ship it",
    draftHasAttachments: false,
    sortTimestamp: 0,
    timestamp: null,
    activeWorkStartedAt: null,
    isOptimisticDispatch: false,
  };

  it("dispatches drafts with a sendable prompt", () => {
    expect(resolveDraftDropAction(baseCard)).toBe("dispatch");
  });

  it("falls back to opening the chat when the prompt is empty", () => {
    expect(resolveDraftDropAction({ ...baseCard, draftPrompt: "" })).toBe("open-thread");
    expect(resolveDraftDropAction({ ...baseCard, column: "done" })).toBe("open-thread");
  });

  it("dispatches drafts with attachments through the shared composer payload", () => {
    expect(
      resolveDraftDropAction({ ...baseCard, draftPrompt: "", draftHasAttachments: true }),
    ).toBe("dispatch");
  });

  it("opens the chat for pending worktree drafts so the composer owns setup", () => {
    expect(resolveDraftDropAction({ ...baseCard, envMode: "worktree", worktreePath: null })).toBe(
      "open-thread",
    );
    expect(
      resolveDraftDropAction({
        ...baseCard,
        envMode: "worktree",
        worktreePath: "/tmp/moss-worktree",
      }),
    ).toBe("dispatch");
  });
});

describe("overviewVisibleKanbanCards", () => {
  const card = (cardId: string, column: KanbanCard["column"]): KanbanCard => ({
    cardId,
    threadId: ThreadId.makeUnsafe(cardId),
    projectId: PROJECT_1,
    column,
    title: cardId,
    providerInstanceId: null,
    provider: null,
    isTerminal: false,
    branch: null,
    envMode: null,
    worktreePath: null,
    thread: null,
    draftPrompt: "",
    draftHasAttachments: false,
    sortTimestamp: 0,
    timestamp: null,
    activeWorkStartedAt: null,
    isOptimisticDispatch: false,
  });
  const board = (
    columns: Partial<Pick<KanbanProjectBoard, "draft" | "inProgress" | "awaitingYou" | "done">>,
  ) => {
    const draft = columns.draft ?? [];
    const inProgress = columns.inProgress ?? [];
    const awaitingYou = columns.awaitingYou ?? [];
    const done = columns.done ?? [];
    return {
      projectId: PROJECT_1,
      projectName: "Moss",
      projectKind: "project" as const,
      draft,
      inProgress,
      awaitingYou,
      done,
      totalCount: draft.length + inProgress.length + awaitingYou.length + done.length,
      hiddenCount: 0,
    };
  };

  it("caps each column before flattening and reports the folded remainder (H3)", () => {
    const inProgress = Array.from({ length: 25 }, (_, index) => card(`w-${index}`, "inProgress"));
    const done = Array.from({ length: 25 }, (_, index) => card(`d-${index}`, "done"));
    const { visibleCards, hiddenCount } = overviewVisibleKanbanCards(board({ inProgress, done }));

    // Per-column cap: 20 each, so no In Progress card is pushed off the window
    // by the Done tail — the attention-first contract of the overview.
    expect(visibleCards).toHaveLength(40);
    expect(hiddenCount).toBe(10);
    expect(visibleCards.slice(0, 20).map((entry) => entry.cardId)[0]).toBe("w-0");
    expect(visibleCards.at(-1)?.cardId).toBe("d-19");
  });

  it("shows every card when the overview cap is not reached", () => {
    const { visibleCards, hiddenCount } = overviewVisibleKanbanCards(
      board({ inProgress: [card("w", "inProgress")] }),
    );

    expect(visibleCards.map((entry) => entry.cardId)).toEqual(["w"]);
    expect(hiddenCount).toBe(0);
  });
});

const FROZEN_NOW_MS = Date.parse("2026-03-09T12:00:00.000Z");
const FROZEN_NOW_ISO = new Date(FROZEN_NOW_MS).toISOString();

describe("deriveKanbanColumnV2 (web adapter)", () => {
  // The adapter projects the web summary into the shared derivation with the
  // board clock; a fresh heartbeat keeps live work In Progress (a stale one
  // ages into stuck/awaitingYou instead), and the adapter reads the shared
  // `orchestrationStatus` union, not the legacy phase.
  it.each([
    {
      name: "pending approval under a live session",
      thread: { hasPendingApprovals: true, latestTurn: { state: "running" } },
      expected: "awaitingYou",
    },
    { name: "settled thread", thread: { latestTurn: { state: "completed" } }, expected: "done" },
    { name: "bare thread", thread: {}, expected: "draft" },
  ] as const)("derives $expected for $name", ({ thread, expected }) => {
    const summary = makeSidebarThreadSummary({
      ...thread,
      latestTurn:
        "latestTurn" in thread && thread.latestTurn
          ? makeLatestTurn({
              state: thread.latestTurn.state,
              completedAt: thread.latestTurn.state === "running" ? null : FROZEN_NOW_ISO,
            })
          : null,
      session:
        "session" in thread && thread.session
          ? makeSession({ ...thread.session, updatedAt: FROZEN_NOW_ISO })
          : null,
    } as Partial<SidebarThreadSummary>);
    expect(deriveKanbanColumnV2(summary, FROZEN_NOW_MS)).toBe(expected);
  });
});

describe("buildKanbanBoard v2 mode", () => {
  const v2Options = (overrides: Partial<Parameters<typeof buildKanbanBoard>[1]> = {}) => ({
    now: FROZEN_NOW_MS,
    ...overrides,
  });
  const liveSession = () =>
    makeSession({ status: "running", orchestrationStatus: "running", updatedAt: FROZEN_NOW_ISO });
  const makeOpenPrThread = (id: string, index = 0) =>
    makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe(id),
      latestTurn: makeLatestTurn(),
      lastKnownPr: {
        number: index + 1,
        title: "Open PR",
        url: "https://example.com/pr",
        baseBranch: "main",
        headBranch: `fix-${index}`,
        state: "open",
      },
    });
  const reviewMapFor = (threads: ReadonlyArray<SidebarThreadSummary>) => {
    const map: Record<string, boolean> = {};
    for (const thread of threads) map[thread.id] = true;
    return map;
  };

  it("buckets awaitingYou cards separately from inProgress", () => {
    const awaiting = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-awaited"),
      hasPendingApprovals: true,
      latestTurn: makeLatestTurn({ state: "running", completedAt: null }),
      session: liveSession(),
    });
    const running = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-running"),
      hasLiveTailWork: true,
      latestTurn: makeLatestTurn({ state: "running", completedAt: null }),
      session: liveSession(),
    });
    const board = buildKanbanBoard(makeBoardInput({ threads: [awaiting, running] }), v2Options());
    expect(board.projects[0]!.inProgress.map((card) => card.threadId)).toEqual(["thread-running"]);
    expect(board.projects[0]!.awaitingYou.map((card) => card.threadId)).toEqual(["thread-awaited"]);
  });

  it("fills attention on thread cards in v2 mode", () => {
    const failed = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-failed"),
      latestTurn: makeLatestTurn({ state: "error" }),
      session: makeSession({
        status: "error",
        orchestrationStatus: "error",
        lastError: "x",
        updatedAt: FROZEN_NOW_ISO,
      }),
    });
    const board = buildKanbanBoard(makeBoardInput({ threads: [failed] }), v2Options());
    const card = board.projects[0]!.awaitingYou[0]!;
    expect(card.attention).toContain("failed");
  });

  it("files a send that never started as failed, not as a draft (M5)", () => {
    // A Codex start that timed out: the message was sent, no turn began, and the
    // session's error was later cleared to a plain stop.
    const neverStarted = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-never-started"),
      latestUserMessageAt: "2026-03-09T10:00:02.000Z",
      session: makeSession({
        status: "closed",
        orchestrationStatus: "stopped",
        updatedAt: FROZEN_NOW_ISO,
      }),
    });
    const neverSent = makeSidebarThreadSummary({ id: ThreadId.makeUnsafe("thread-never-sent") });
    const project = buildKanbanBoard(
      makeBoardInput({ threads: [neverStarted, neverSent] }),
      v2Options(),
    ).projects[0]!;
    expect(project.awaitingYou.map((card) => card.threadId)).toEqual(["thread-never-started"]);
    expect(project.awaitingYou[0]!.attention).toEqual(["failed"]);
    expect(project.awaitingYou[0]!.timestamp).toBe("2026-03-09T10:00:02.000Z");
    expect(project.draft.map((card) => card.threadId)).toEqual(["thread-never-sent"]);
    expect(project.totalCount).toBe(2);
  });

  it("applies the needs-review filter in v2 mode", () => {
    const noReview = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-noreview"),
      latestTurn: makeLatestTurn(),
    });
    const withReview = makeSidebarThreadSummary({
      id: ThreadId.makeUnsafe("thread-review"),
      latestTurn: makeLatestTurn(),
      lastKnownPr: {
        number: 1,
        title: "Open PR",
        url: "https://example.com/pr/1",
        baseBranch: "main",
        headBranch: "fix",
        state: "open",
      },
    });
    const filtered = buildKanbanBoard(
      makeBoardInput({ threads: [noReview, withReview] }),
      v2Options({
        needsReviewByThreadId: { "thread-review": true },
        isNeedsReviewActive: true,
      }),
    );
    const project = filtered.projects[0]!;
    expect(project.done.map((card) => card.threadId)).toEqual(["thread-review"]);
    expect(project.totalCount).toBe(1);
    expect(project.done[0]!.needsReview).toBe(true);
  });

  it.each([{ uncapped: false, extra: 8, rendered: KANBAN_NEEDS_REVIEW_CAP, hidden: 8 }])(
    "$renders done rows with hidden=$hidden when uncapped=$uncapped (H1)",
    ({ uncapped, extra, rendered, hidden }) => {
      const reviewThreads = Array.from({ length: KANBAN_NEEDS_REVIEW_CAP + extra }, (_, index) =>
        makeOpenPrThread(`thread-review-${index}`, index),
      );
      const project = buildKanbanBoard(
        makeBoardInput({ threads: reviewThreads }),
        v2Options({
          needsReviewByThreadId: reviewMapFor(reviewThreads),
          isNeedsReviewActive: true,
          uncapped,
        }),
      ).projects[0]!;
      expect(project.done).toHaveLength(rendered);
      // The header count stays the pre-cap total either way; the fold is
      // reported for the reveal affordance.
      expect(project.totalCount).toBe(KANBAN_NEEDS_REVIEW_CAP + extra);
      expect(project.hiddenCount).toBe(hidden);
    },
  );

  it("hides drafts, optimistic dispatches, and promotion-gap cards under needs-review", () => {
    const reviewThread = makeOpenPrThread("thread-review");
    const draftId = ThreadId.makeUnsafe("thread-local-draft");
    const dispatchedId = ThreadId.makeUnsafe("thread-dispatched");
    const gapId = ThreadId.makeUnsafe("thread-promoting");
    const optimistic = (threadId: ThreadId): KanbanOptimisticDispatchSnapshot => ({
      projectId: PROJECT_1,
      title: "Dispatched",
      providerInstanceId: "cursor",
      provider: "cursor",
      baselineTurnId: null,
      droppedAtMs: FROZEN_NOW_MS,
    });
    const project = buildKanbanBoard(
      makeBoardInput({
        threads: [reviewThread, makeSidebarThreadSummary({ id: dispatchedId })],
        draftThreads: [makeDraftThread(draftId)],
        composerDraftByThreadId: {
          [reviewThread.id]: {
            prompt: "An unsent follow-up on the review thread",
            hasAttachments: false,
            providerInstanceId: "codex",
            provider: "codex",
          },
          [draftId]: {
            prompt: "WIP",
            hasAttachments: false,
            providerInstanceId: "claudeAgent",
            provider: "claudeAgent",
          },
        },
        optimisticDispatchByThreadId: {
          [dispatchedId]: optimistic(dispatchedId),
          [gapId]: optimistic(gapId),
        },
      }),
      v2Options({
        needsReviewByThreadId: { "thread-review": true },
        isNeedsReviewActive: true,
      }),
    ).projects[0]!;
    // Only the live-confirmed review card survives; every unflagged insertion
    // path — draft column, forced-optimistic In Progress, promotion-gap
    // synthesis — stays out of the filtered board and the count.
    expect(project.draft).toHaveLength(0);
    expect(project.inProgress).toHaveLength(0);
    expect(project.done.map((card) => card.threadId)).toEqual(["thread-review"]);
    expect(project.totalCount).toBe(1);
  });
});

describe("overviewColumnWeight", () => {
  it("gives a project one share per card, at least one and at most four", () => {
    expect([0, 1, 2, 3, 4, 5, 31].map(overviewColumnWeight)).toEqual([1, 1, 2, 3, 4, 4, 4]);
  });
});
