// A chat started from a 资料空间 item's 问 Moss belongs to that item (L-021): a nullable
// `space_item_json` on threads, set at creation. Backfill marks the chats items already hold
// (`pages_documents.default_assistant_thread_id`), so they leave the lists too. Mark only.
// Additive (MIGRATIONS_OLDER_READERS_MAY_IGNORE); safe to run twice.
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";

import { columnExists } from "./schemaHelpers.ts";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  if (!(yield* columnExists(sql, "projection_threads", "space_item_json"))) {
    yield* sql`ALTER TABLE projection_threads ADD COLUMN space_item_json TEXT`;
  }
  if (!(yield* columnExists(sql, "pages_documents", "default_assistant_thread_id"))) return;
  yield* sql`
    UPDATE projection_threads
    SET space_item_json = (
      SELECT json_object(
        'pageId', page.page_id,
        'kind', page.kind,
        'scopeSpaceId', CASE
          WHEN page.scope_key = 'local-default' THEN NULL
          ELSE substr(page.scope_key, length('project-space:') + 1)
        END
      )
      FROM pages_documents AS page
      WHERE page.default_assistant_thread_id = projection_threads.thread_id
      ORDER BY page.updated_at DESC
      LIMIT 1
    )
    WHERE space_item_json IS NULL
      AND thread_id IN (
        SELECT default_assistant_thread_id FROM pages_documents
        WHERE default_assistant_thread_id IS NOT NULL AND default_assistant_thread_id != ''
      )
  `;
});
