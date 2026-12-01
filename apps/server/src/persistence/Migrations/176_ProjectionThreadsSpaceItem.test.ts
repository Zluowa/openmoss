import { assert, it } from "@effect/vitest";
import { ThreadId } from "@moss/contracts";
import { Effect, Layer, Option } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { ProjectionThreadRepositoryLive } from "../Layers/ProjectionThreads.ts";
import { runMigrations } from "../Migrations.ts";
import * as NodeSqliteClient from "../NodeSqliteClient.ts";
import { ProjectionThreadRepository } from "../Services/ProjectionThreads.ts";
import migration176 from "./176_ProjectionThreadsSpaceItem.ts";

const at = "2026-12-01T00:00:00.000Z";

it.effect(
  "marks the chats items already hold, keeps every other chat, and replays idempotently",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threads = yield* ProjectionThreadRepository;
      yield* runMigrations({ toMigrationInclusive: 175 });
      for (const id of ["thread-sheet", "thread-doc", "thread-plain"]) {
        yield* sql`INSERT INTO projection_threads
          (thread_id, project_id, title, model_selection_json, created_at, updated_at)
        VALUES (${id}, 'project-code', 'chat', '{"provider":"codex","model":"gpt-5.5"}', ${at}, ${at})`;
      }
      yield* sql`INSERT INTO pages_documents
        (page_id, scope_key, root_page_id, title, revision, kind, default_assistant_thread_id, created_at, updated_at)
      VALUES ('page-sheet', 'project-space:space-1', 'page-sheet', '收入表', 1, 'sheet', 'thread-sheet', ${at}, ${at}),
             ('page-doc', 'local-default', 'page-doc', '第三篇', 1, 'page', 'thread-doc', ${at}, ${at}),
             ('page-none', 'local-default', 'page-none', '空', 1, 'page', NULL, ${at}, ${at})`;

      yield* runMigrations({ toMigrationInclusive: 176 });
      const read = (id: string) =>
        threads
          .getById({ threadId: ThreadId.makeUnsafe(id) })
          .pipe(Effect.map((row) => Option.getOrThrow(row).spaceItem ?? null));
      assert.deepStrictEqual(yield* read("thread-sheet"), {
        pageId: "page-sheet",
        kind: "sheet",
        scopeSpaceId: "space-1",
      });
      assert.deepStrictEqual(yield* read("thread-doc"), {
        pageId: "page-doc",
        kind: "page",
        scopeSpaceId: null,
      });
      assert.strictEqual(yield* read("thread-plain"), null);

      // A later upsert from a build that knows nothing of the mark keeps it.
      const sheet = Option.getOrThrow(
        yield* threads.getById({ threadId: ThreadId.makeUnsafe("thread-sheet") }),
      );
      yield* threads.upsert({ ...sheet, spaceItem: null, updatedAt: "2026-12-01T00:01:00.000Z" });
      assert.strictEqual((yield* read("thread-sheet"))?.pageId, "page-sheet");

      yield* migration176;
      assert.strictEqual((yield* read("thread-doc"))?.pageId, "page-doc");
      assert.strictEqual(yield* read("thread-plain"), null);
    }).pipe(
      Effect.provide(
        ProjectionThreadRepositoryLive.pipe(Layer.provideMerge(NodeSqliteClient.layerMemory())),
      ),
    ),
);
