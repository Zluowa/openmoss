// FILE: boardAssistRoute.test.ts
// Purpose: Integration tests for POST /api/moss/board/assist covering trusted-origin CORS,
//          owner/session auth, PR #106/#107 board-scope validation, and SSE streaming.

import { randomUUID } from "node:crypto";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { AuthSessionId, SpaceId } from "@moss/contracts";
import { createBoardAssistParser } from "@moss/shared/spaceItems/boardAssist";
import { createDesignCanvas, designCanvasProjectKey } from "@moss/shared/spaceItems/designCanvas";
import { Effect, Layer, ManagedRuntime } from "effect";
import * as SqlClient from "effect/unstable/sql/SqlClient";
import { HttpRouter } from "effect/unstable/http";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MossCloudAccountService } from "./account/Services/MossCloudAccountService";
import { MossEnterpriseKeyAccount } from "./account/Services/MossEnterpriseKeyAccount";
import { MossPayService } from "./account/Services/MossPayService";
import { MossPhoneAccountService } from "./account/Services/MossPhoneAccountService";
import { AuthError, ServerAuth } from "./auth/Services/ServerAuth";
import { boardAssistEffectRouteLayer, MOSS_BOARD_ASSIST_ROUTE_PATH } from "./boardAssistRoute";
import {
  resolveDefaultChatWorkspaceRoot,
  resolveDefaultGroupsWorkspaceRoot,
  resolveDefaultStudioWorkspaceRoot,
  ServerConfig,
  type ServerConfigShape,
} from "./config";
import { PagesServiceLive } from "./pages/Layers/PagesService";
import { LOCAL_PAGES_PRINCIPAL, PagesService } from "./pages/Services/PagesService";
import {
  PageTypesService,
  PageTypesServiceLive,
  type PageTypesServiceShape,
} from "./pages/types/PageTypesService";
import { TextGeneration, type TextGenerationShape } from "./git/Services/TextGeneration";
import { SqlitePersistenceMemory } from "./persistence/Layers/Sqlite";
import { ServerSettingsService } from "./serverSettings";

function makeTestConfig(overrides: Partial<ServerConfigShape> = {}): ServerConfigShape {
  const baseDir = path.join(os.tmpdir(), `moss-board-assist-${randomUUID()}`);
  return {
    mode: "web",
    port: 3000,
    host: "127.0.0.1",
    cwd: baseDir,
    homeDir: os.homedir(),
    chatWorkspaceRoot: resolveDefaultChatWorkspaceRoot({ homeDir: os.homedir() }),
    studioWorkspaceRoot: resolveDefaultStudioWorkspaceRoot({ homeDir: os.homedir() }),
    groupsWorkspaceRoot: resolveDefaultGroupsWorkspaceRoot({ homeDir: os.homedir() }),
    baseDir,
    keybindingsConfigPath: path.join(baseDir, "keybindings.json"),
    serverRuntimeStatePath: path.join(baseDir, "runtime.json"),
    serverSettingsPath: path.join(baseDir, "settings.json"),
    attachmentsDir: path.join(baseDir, "attachments"),
    sqlitePath: path.join(baseDir, "state.sqlite"),
    staticDir: undefined,
    devUrl: undefined,
    publicUrl: undefined,
    allowInsecureRemote: false,
    noBrowser: true,
    authToken: "board-assist-startup-token",
    autoBootstrapProjectFromCwd: false,
    logProviderEvents: false,
    logWebSocketEvents: false,
    ...overrides,
  } as unknown as ServerConfigShape;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

async function startStubSseServer(): Promise<string> {
  const server = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { content: '{"op":"addNote","key":"k1","text":"路线图"}\n' } }],
      })}\n\n`,
    );
    res.write(
      `data: ${JSON.stringify({
        choices: [{ delta: { content: '{"say":"已添加路线图便签"}\n' } }],
      })}\n\n`,
    );
    res.write("data: [DONE]\n\n");
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Failed to bind stub server");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${address.port}/v1/chat/completions`;
}

async function createRouteHarness(options?: {
  readonly boardAssistCustomModel?: {
    readonly provider: "codex";
    readonly instanceId?: string;
    readonly model: string;
  } | null;
  readonly generateBoardAssistLines?: TextGenerationShape["generateBoardAssistLines"];
  readonly pageTypesReadOverride?: PageTypesServiceShape["read"];
}) {
  const config = makeTestConfig();
  const pageTypesLayer = PageTypesServiceLive.pipe(
    Layer.provideMerge(PagesServiceLive),
    Layer.provideMerge(SqlitePersistenceMemory),
  );
  const authLayer = Layer.mock(ServerAuth)({
    authenticateHttpRequest: (request) => {
      const token = request.headers.authorization;
      if (token === "Bearer owner-token") {
        return Effect.succeed({
          sessionId: AuthSessionId.makeUnsafe("owner-sess"),
          subject: "owner",
          method: "bearer-session-token",
          role: "owner",
          credentialSource: "bearer",
        });
      }
      if (token === "Bearer guest-token") {
        return Effect.succeed({
          sessionId: AuthSessionId.makeUnsafe("guest-sess"),
          subject: "guest",
          method: "bearer-session-token",
          role: "client",
          credentialSource: "bearer",
        });
      }
      return Effect.fail(new AuthError({ message: "Unauthorized", status: 401 }));
    },
  });
  const runtime = ManagedRuntime.make(pageTypesLayer);
  const sql = await runtime.runPromise(Effect.service(SqlClient.SqlClient));
  const pages = await runtime.runPromise(Effect.service(PagesService));
  const types = await runtime.runPromise(Effect.service(PageTypesService));
  const effectiveTypes: PageTypesServiceShape = options?.pageTypesReadOverride
    ? { ...types, read: options.pageTypesReadOverride }
    : types;
  const settingsLayer = ServerSettingsService.layerTest(
    options?.boardAssistCustomModel
      ? { boardAssistCustomModel: options.boardAssistCustomModel }
      : {},
  );
  const textGenLayer = options?.generateBoardAssistLines
    ? Layer.mock(TextGeneration)({
        generateBoardAssistLines: options.generateBoardAssistLines,
      } as Partial<TextGenerationShape> as TextGenerationShape)
    : Layer.empty;
  const routeServices = Layer.mergeAll(
    Layer.succeed(PageTypesService, effectiveTypes),
    authLayer,
    Layer.succeed(ServerConfig, config),
    settingsLayer,
    textGenLayer,
    Layer.mock(MossPhoneAccountService)({}),
    Layer.mock(MossCloudAccountService)({}),
    Layer.mock(MossEnterpriseKeyAccount)({}),
    Layer.mock(MossPayService)({}),
  );
  const web = HttpRouter.toWebHandler(
    boardAssistEffectRouteLayer.pipe(HttpRouter.provideRequest(routeServices)),
    { disableLogger: true },
  );
  cleanups.push(async () => {
    await web.dispose();
    await runtime.dispose();
  });

  const scopeSpaceId = SpaceId.makeUnsafe(randomUUID());
  const now = "2026-11-22T00:00:00.000Z";
  await runtime.runPromise(
    sql`INSERT INTO projection_spaces (space_id, name, icon, sort_order, created_at, updated_at)
      VALUES (${scopeSpaceId}, 'Board space', 'folder', 0, ${now}, ${now})`,
  );
  const createdBoard = await runtime.runPromise(
    types.create(
      {
        requestId: randomUUID(),
        scopeSpaceId,
        kind: "board",
        title: "Architecture Board",
        spaceId: null,
        parentPageId: null,
        data: JSON.stringify({ version: 2, storage: "isolated", canvasProjectKey: "proj-board-1" }),
      },
      LOCAL_PAGES_PRINCIPAL,
    ),
  );
  return { web, scopeSpaceId, createdBoard, config, runtime, sql, pages, types };
}

describe("POST /api/moss/board/assist", () => {
  it("rejects untrusted origins, non-owners, and mismatched board scopes while streaming valid board asks", async () => {
    const stubUrl = await startStubSseServer();
    vi.stubEnv("MOSS_PAGE_APPS_AI_STUB_URL", stubUrl);
    const h = await createRouteHarness();

    const validPayload = {
      board: { shapes: [], truncated: false },
      ask: { text: "加一个路线图便签", via: "composer" },
      expectedBoard: {
        pageId: h.createdBoard.page.id,
        scopeSpaceId: h.scopeSpaceId,
        canvasProjectKey: "proj-board-1",
      },
    };
    const boardQuery = new URLSearchParams({
      canvasBoard: h.createdBoard.page.id,
      canvasBoardKey: "proj-board-1",
      canvasBoardSpace: h.scopeSpaceId,
    }).toString();

    const badOrigin = await h.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}?${boardQuery}`, {
        method: "POST",
        headers: {
          origin: "https://evil.example.com",
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(badOrigin.status).toBe(403);

    const nonOwner = await h.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}?${boardQuery}`, {
        method: "POST",
        headers: {
          authorization: "Bearer guest-token",
          "content-type": "application/json",
        },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(nonOwner.status).toBe(403);

    const mismatch = await h.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}?${boardQuery}`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...validPayload,
          expectedBoard: {
            pageId: h.createdBoard.page.id,
            scopeSpaceId: h.scopeSpaceId,
            canvasProjectKey: "proj-other",
          },
        }),
      }),
    );
    expect(mismatch.status).toBe(403);

    const ok = await h.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}?${boardQuery}`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify(validPayload),
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await ok.text();
    const events = sseText
      .split("\n\n")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith("data:"))
      .map(
        (chunk) =>
          JSON.parse(chunk.slice(5).trim()) as { type: string; delta?: string; model?: string },
      );
    expect(events[0]).toEqual({ type: "start", tier: "default" });
    expect(events.at(-1)).toEqual({ type: "done", model: "moss-stub-model" });
    const parser = createBoardAssistParser();
    const parsedLines = events
      .filter((e) => e.type === "text" && typeof e.delta === "string")
      .flatMap((e) => parser.push(e.delta!));
    parsedLines.push(...parser.end());
    expect(parsedLines).toEqual([
      { kind: "op", op: { op: "addNote", key: "k1", text: "路线图" } },
      { kind: "say", text: "已添加路线图便签" },
    ]);
  });

  it("accepts payloads >512KB with vision images and attachments, respects tierOverride, and retries text-only if upstream rejects vision", async () => {
    const receivedBodies: Array<Record<string, unknown>> = [];
    let attempt = 0;
    const server = http.createServer(async (req, res) => {
      if (req.method !== "POST") {
        res.writeHead(405).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      attempt += 1;
      if (attempt === 1) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "vision unsupported" }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: '{"say":"已回退文本模式完成"}\n' } }],
        })}\n\n`,
      );
      res.write("data: [DONE]\n\n");
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Failed to bind stub server");
    cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    vi.stubEnv(
      "MOSS_PAGE_APPS_AI_STUB_URL",
      `http://127.0.0.1:${address.port}/v1/chat/completions`,
    );

    const h = await createRouteHarness();
    // 600KB base64 image (> old 512KB limit, well under new 4MiB limit)
    const largeBase64 = "A".repeat(600_000);
    const response = await h.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          board: {
            shapes: [{ id: "shape:img1", type: "image", x: 0, y: 0, w: 400, h: 300, picture: 1 }],
            truncated: false,
          },
          ask: {
            text: "结合截图和附件整理要点",
            via: "composer",
            tierOverride: "complex",
            capabilities: ["drawing", "table", "pen", "offer", "show", "handoff", "undo"],
            attachments: [{ name: "brief.md", text: "核心目标与里程碑" }],
            images: [{ shapeId: "shape:img1", mimeType: "image/jpeg", dataBase64: largeBase64 }],
          },
        }),
      }),
    );

    expect(response.status).toBe(200);
    const sseText = await response.text();
    const events = sseText
      .split("\n\n")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith("data:"))
      .map((chunk) => JSON.parse(chunk.slice(5).trim()) as { type: string; tier?: string });
    expect(events[0]).toEqual({ type: "start", tier: "complex" });
    expect(receivedBodies).toHaveLength(2);
    const firstUser = (receivedBodies[0]?.messages as Array<{ content: unknown }> | undefined)?.[1];
    const secondUser = (
      receivedBodies[1]?.messages as Array<{ content: unknown }> | undefined
    )?.[1];
    expect(Array.isArray(firstUser?.content)).toBe(true);
    expect(typeof secondUser?.content).toBe("string");
  });

  it("exposes GET customModel config and routes custom tier through CLI TextGeneration", async () => {
    const emptyHarness = await createRouteHarness();
    const emptyRes = await emptyHarness.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}`, {
        method: "GET",
        headers: { authorization: "Bearer owner-token" },
      }),
    );
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ customModel: null });

    let receivedPrompt = "";
    const configuredHarness = await createRouteHarness({
      boardAssistCustomModel: { provider: "codex", instanceId: "codex", model: "gpt-5.3-codex" },
      generateBoardAssistLines: (input) => {
        receivedPrompt = input.prompt;
        return Effect.succeed({
          lines: '{"op":"addHtml","title":"Demo","html":"<div>ok</div>"}\n{"say":"完成"}\n',
        });
      },
    });
    const configRes = await configuredHarness.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}`, {
        method: "GET",
        headers: { authorization: "Bearer owner-token" },
      }),
    );
    expect(configRes.status).toBe(200);
    expect(await configRes.json()).toEqual({
      customModel: {
        provider: "codex",
        instanceId: "codex",
        model: "gpt-5.3-codex",
        label: "gpt-5.3-codex",
      },
    });

    const postRes = await configuredHarness.web.handler(
      new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}`, {
        method: "POST",
        headers: {
          authorization: "Bearer owner-token",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          board: { shapes: [], truncated: false },
          ask: {
            text: "画个网页 demo",
            via: "composer",
            tierOverride: "custom",
            capabilities: ["html"],
          },
        }),
      }),
    );
    expect(postRes.status).toBe(200);
    const sseText = await postRes.text();
    const events = sseText
      .split("\n\n")
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith("data:"))
      .map((chunk) => JSON.parse(chunk.slice(5).trim()) as { type: string; model?: string });
    expect(events[0]).toEqual({ type: "start", tier: "cli" });
    expect(events.at(-1)).toEqual({ type: "done", model: "codex/gpt-5.3-codex" });
    expect(receivedPrompt).toContain("addHtml");
  });

  it("enforces strict per-page scope isolation for kind='design' (valid, trashed, wrong space, copied key, and null data)", async () => {
    const stubUrl = await startStubSseServer();
    vi.stubEnv("MOSS_PAGE_APPS_AI_STUB_URL", stubUrl);
    const h = await createRouteHarness();

    const createDesign = (title: string, data: Record<string, unknown>) =>
      h.runtime.runPromise(
        h.types.create(
          {
            requestId: randomUUID(),
            scopeSpaceId: h.scopeSpaceId,
            kind: "design",
            title,
            spaceId: null,
            parentPageId: null,
            data: JSON.stringify(data),
          },
          LOCAL_PAGES_PRINCIPAL,
        ),
      );

    const postForDesign = (
      web: typeof h.web,
      scope: {
        readonly pageId: string;
        readonly scopeSpaceId: string | null;
        readonly canvasProjectKey: string;
      },
    ) => {
      const query = new URLSearchParams({
        canvasBoard: scope.pageId,
        canvasBoardKey: scope.canvasProjectKey,
        canvasBoardSpace: scope.scopeSpaceId ?? "",
      }).toString();
      return web.handler(
        new Request(`http://127.0.0.1:3000${MOSS_BOARD_ASSIST_ROUTE_PATH}?${query}`, {
          method: "POST",
          headers: {
            authorization: "Bearer owner-token",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            board: { shapes: [], truncated: false },
            ask: { text: "优化首屏排版", via: "composer" },
            expectedBoard: scope,
          }),
        }),
      );
    };

    // 1. Valid kind="design" with its exact space-design-<pageId> key -> ALLOWED (200)
    const validDesign = await createDesign(
      "主设计",
      createDesignCanvas() as unknown as Record<string, unknown>,
    );
    const validKey = designCanvasProjectKey(validDesign.page.id);
    const okRes = await postForDesign(h.web, {
      pageId: validDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: validKey,
    });
    expect(okRes.status).toBe(200);
    await okRes.text();

    // 2. Mismatched / cross-item canvasProjectKey -> DENIED (403)
    const wrongKeyRes = await postForDesign(h.web, {
      pageId: validDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: designCanvasProjectKey("some-other-design"),
    });
    expect(wrongKeyRes.status).toBe(403);

    // 3. Duplicated/template design carrying another page's canvasMigration.canvasProjectKey:
    //    using the copied foreign key -> DENIED (403); using this page's own key -> ALLOWED (200)
    const copiedForeignKey = designCanvasProjectKey("original-source-page");
    const duplicatedDesign = await createDesign("复制设计", {
      ...createDesignCanvas(),
      canvasMigration: {
        version: 1,
        canvasProjectKey: copiedForeignKey,
        backupRevision: 5,
        migratedAt: "2026-11-29T00:00:00.000Z",
      },
    });
    const copiedKeyDenied = await postForDesign(h.web, {
      pageId: duplicatedDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: copiedForeignKey,
    });
    expect(copiedKeyDenied.status).toBe(403);

    const ownKeyAllowed = await postForDesign(h.web, {
      pageId: duplicatedDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: designCanvasProjectKey(duplicatedDesign.page.id),
    });
    expect(ownKeyAllowed.status).toBe(200);
    await ownKeyAllowed.text();

    // 4. Trashed kind="design" -> DENIED (403)
    const trashedDesign = await createDesign(
      "已删除设计",
      createDesignCanvas() as unknown as Record<string, unknown>,
    );
    await h.runtime.runPromise(
      h.pages.mutate(
        {
          op: "trash",
          requestId: randomUUID(),
          scopeSpaceId: h.scopeSpaceId,
          pageId: trashedDesign.page.id,
          expectedRevision: trashedDesign.page.revision,
        },
        LOCAL_PAGES_PRINCIPAL,
      ),
    );
    const trashedRes = await postForDesign(h.web, {
      pageId: trashedDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: designCanvasProjectKey(trashedDesign.page.id),
    });
    expect(trashedRes.status).toBe(403);

    // 5. Design item with item.data === null -> mismatched key DENIED (403), exact key ALLOWED (200)
    const nullDataDesign = await createDesign(
      "空数据设计",
      createDesignCanvas() as unknown as Record<string, unknown>,
    );
    await h.runtime.runPromise(
      h.sql`DELETE FROM pages_item_data WHERE page_id = ${nullDataDesign.page.id}`,
    );
    const nullDataWrongKey = await postForDesign(h.web, {
      pageId: nullDataDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: designCanvasProjectKey("cross-item-key"),
    });
    expect(nullDataWrongKey.status).toBe(403);

    const nullDataValidKey = await postForDesign(h.web, {
      pageId: nullDataDesign.page.id,
      scopeSpaceId: h.scopeSpaceId,
      canvasProjectKey: designCanvasProjectKey(nullDataDesign.page.id),
    });
    expect(nullDataValidKey.status).toBe(200);
    await nullDataValidKey.text();

    // 6. Wrong scopeSpaceId -> DENIED (403) by route scope check even if read returns the item
    const otherSpaceId = SpaceId.makeUnsafe(randomUUID());
    const wrongSpaceHarness = await createRouteHarness({
      pageTypesReadOverride: () =>
        Effect.succeed({
          kind: "design",
          page: {
            ...validDesign.page,
            scopeSpaceId: h.scopeSpaceId,
            trashedAt: null,
          },
          data: validDesign.data,
          dataRevision: 1,
        }),
    });
    const wrongSpaceRes = await postForDesign(wrongSpaceHarness.web, {
      pageId: validDesign.page.id,
      scopeSpaceId: otherSpaceId,
      canvasProjectKey: validKey,
    });
    expect(wrongSpaceRes.status).toBe(403);
  });
});
