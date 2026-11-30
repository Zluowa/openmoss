// FILE: DesignInSpace.browser.tsx
// Purpose: Verifies the unified 设计 kind inside the real 资料空间: the 创建 menu offers 设计 next
//          to 白板, opening it mounts ONE unified MossCanvasWebSurface with Design kit enabled by
//          default (moss_default_kits=design), migrates DesignCanvas losslessly with backupRevision,
//          renders zero duplicate bottom toolbars/comments, streams edits back via
//          moss-canvas-design-changed, exposes Export, and plays prototypes via DesignPlayer.
// Layer: Browser tests (headless Chromium); only the NativeApi boundary is a fixture.

import "../../../index.css";

import {
  DEFAULT_SERVER_SETTINGS_VIEW,
  PageId,
  type NativeApi,
  type PageTypedItem,
  type PageTypesCreateInput,
  type PageTypesSaveInput,
} from "@moss/contracts";
import { designCanvasProjectKey, parseDesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import { BUILT_IN_DESIGN_SYSTEMS } from "@moss/shared/spaceItems/designSystems";
import { emptyItemData, parseItemData, type TypedItemKind } from "@moss/shared/spaceItems/itemData";
import { findBuiltInTemplate } from "@moss/shared/spaceItems/templates";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";

import { resetThemeSnapshotCacheForTests, useTheme } from "~/hooks/useTheme";
import { resetEmbeddedBundleChecks } from "~/lib/embeddedBundleCheck";
import { MossLocalizationProvider } from "~/localization";
import { readMossImagesAccountIdentity } from "~/lib/mossImagesAccountBoundary";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import { createDataSpaceFixture, pageDocument } from "~/test/mossDataSpaceFixture";
import { DEFAULT_THEME_STATE, serializeThemeState } from "~/theme/theme.logic";
import { mossServerQueryKeys } from "../../auth/mossServerReactQuery";
import { MossDataSpaceDestination } from "../../MossDataSpaceDestination";
import { markWelcomeOffered } from "../../space/welcome/spaceWelcome";
import { TooltipProvider } from "../../ui/tooltip";

let fixture: ReturnType<typeof createDataSpaceFixture>;
let previousApi: NativeApi | undefined;
let originalFetch: typeof window.fetch;
let originalWebSocket: typeof window.WebSocket;
const items = new Map<string, PageTypedItem>();

function typedItems(api: NativeApi) {
  let next = 1;
  const created = new Map<string, PageTypedItem>();
  (api as { pageTypes: unknown }).pageTypes = {
    create: async (input: PageTypesCreateInput) => {
      const key = input.requestId;
      const existing = created.get(key);
      if (existing) return existing;
      const id = PageId.makeUnsafe(`typed-${next++}`);
      const kind = input.kind as TypedItemKind;
      const template = input.templateId ? findBuiltInTemplate(input.templateId) : undefined;
      const data = parseItemData(
        kind,
        input.data ?? template?.data ?? emptyItemData(kind),
        input.title,
      );
      const document = pageDocument(id, input.title, data.content);
      const item: PageTypedItem = {
        page: { ...document.page, kind },
        kind,
        data: data.data,
        dataRevision: 1,
      };
      fixture.put({ page: item.page, content: data.content });
      items.set(id, item);
      created.set(key, item);
      return item;
    },
    read: async ({ pageId }: { pageId: string }) => {
      const item = items.get(pageId);
      if (!item) throw new Error("not found");
      return structuredClone(item);
    },
    save: async (input: PageTypesSaveInput) => {
      const item = items.get(input.pageId)!;
      if (item.page.revision !== input.expectedRevision)
        throw Object.assign(new Error("conflict"), { code: "conflict" });
      const revision = item.page.revision + 1;
      const saved: PageTypedItem = {
        ...item,
        page: { ...item.page, revision, ...(input.title ? { title: input.title } : {}) },
        data: parseItemData(item.kind as TypedItemKind, input.data).data,
        dataRevision: revision,
      };
      items.set(input.pageId, saved);
      fixture.put({ page: saved.page, content: "" });
      return structuredClone(saved);
    },
    templates: {
      list: async () => ({ templates: [] }),
      save: async () => {
        throw new Error("not in this test");
      },
      delete: async () => ({ templates: [] }),
    },
  };
}

function ThemeRoot() {
  useTheme();
  return null;
}

async function mount(theme: "light" | "dark" = "light") {
  window.localStorage.setItem(
    "moss:theme",
    serializeThemeState({ ...DEFAULT_THEME_STATE, mode: theme }),
  );
  resetThemeSnapshotCacheForTests();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(serverQueryKeys.settings(), DEFAULT_SERVER_SETTINGS_VIEW);
  client.setQueryData(mossServerQueryKeys.mossAccountSession(), {
    authenticated: true,
    session: {
      user: { id: fixture.state.account, phoneNumber: "+8613800000000", displayName: "测试用户" },
    },
    activeRealm: "cn",
  });
  markWelcomeOffered(readMossImagesAccountIdentity(client));
  const route = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <MossLocalizationProvider localeOverride="zh-CN">
          <ThemeRoot />
          <TooltipProvider>
            <div style={{ height: "100vh", display: "flex" }}>
              <MossDataSpaceDestination
                onClose={() => undefined}
                onStartConversation={async () => undefined}
                onStartPageConversation={async () => undefined}
              />
            </div>
          </TooltipProvider>
        </MossLocalizationProvider>
      </QueryClientProvider>
    ),
  });
  const router = createRouter({
    routeTree: route,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  await render(<RouterProvider router={router} />);
  await expect
    .element(page.getByRole("navigation").getByRole("button", { name: "全部", exact: true }))
    .toBeVisible();
  window.dispatchEvent(new StorageEvent("storage", { key: "moss:theme" }));
  await expect
    .poll(() => window.document.documentElement.classList.contains("dark"))
    .toBe(theme === "dark");
}

beforeEach(async () => {
  await page.viewport(1440, 900);
  resetEmbeddedBundleChecks();
  originalFetch = window.fetch;
  // Stub /canvas/ probe so MossCanvasWebSurface mounts its iframe deterministically without a live backend.
  window.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/canvas/")) {
      return new Response("<!doctype html><html><body></body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return originalFetch(input, init);
  });
  // No design room server here: the room closes at once and the editor saves over HTTP.
  originalWebSocket = window.WebSocket;
  window.WebSocket = class {
    onclose: (() => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onclose?.());
    }
    send() {}
    close() {}
  } as unknown as typeof WebSocket;
  previousApi = window.nativeApi;
  fixture = createDataSpaceFixture();
  items.clear();
  typedItems(fixture.api);
  window.nativeApi = fixture.api;
});

afterEach(async () => {
  await cleanup();
  window.fetch = originalFetch;
  window.WebSocket = originalWebSocket;
  (window as { nativeApi?: NativeApi | undefined }).nativeApi = previousApi;
  window.localStorage.clear();
  resetThemeSnapshotCacheForTests();
  resetEmbeddedBundleChecks();
  window.document.documentElement.classList.remove("dark");
});

const createTrigger = () => document.querySelector<HTMLElement>("[data-space-create-trigger]")!;

describe("设计 in the 资料空间 (unified canvas host)", () => {
  for (const theme of ["light", "dark"] as const) {
    it(`offers 设计 in the 创建 menu and opens on ONE unified MossCanvasWebSurface with Design kit enabled (${theme})`, async () => {
      await mount(theme);
      createTrigger().click();
      const entry = page.getByRole("menuitem", { name: "设计", exact: true });
      await expect.element(entry).toBeVisible();
      const kinds = [...document.querySelectorAll("[data-space-create]")].map((element) =>
        element.getAttribute("data-space-create"),
      );
      expect(kinds.indexOf("design")).toBe(kinds.indexOf("board") + 1);

      await entry.click();
      await expect.poll(() => document.querySelector('[data-typed-item="design"]')).not.toBeNull();
      await expect
        .poll(() => document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]'))
        .not.toBeNull();

      const canvasFrame = document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]')!;
      const frameUrl = new URL(canvasFrame.src);
      expect(frameUrl.searchParams.get("moss_default_kits")).toBe("design");
      expect(frameUrl.searchParams.get("moss_board_key")).toMatch(/^space-design-typed-/u);

      // Zero duplicate bottom toolbars or legacy canvas viewports.
      expect(document.querySelector("[data-design-bottom-pill]")).toBeNull();
      expect(document.querySelector("[data-design-canvas]")).toBeNull();

      // Lossless migration persists canvasMigration with backupRevision=1.
      await expect
        .poll(() => document.querySelector("[data-save-state]")?.getAttribute("data-save-state"), {
          timeout: 5_000,
        })
        .toBe("saved");
      const saved = [...items.values()][0]!;
      expect(saved.kind).toBe("design");
      expect(saved.page.revision).toBeGreaterThan(1);
      expect(saved.data).toContain('"backupRevision":1');
    });
  }

  it("migrates a template design onto the unified canvas host, exposes Export, and plays via DesignPlayer", async () => {
    await mount();
    const created = await fixture.api.pageTypes.create({
      requestId: "walk-template",
      scopeSpaceId: null,
      kind: "design",
      title: "点餐应用",
      spaceId: null,
      parentPageId: null,
      templateId: "builtin:design-phone-app",
    });

    await page.getByRole("navigation").getByRole("button", { name: "全部", exact: true }).click();
    await page.getByRole("button", { name: "点餐应用", exact: true }).first().click();

    await expect
      .poll(() => document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]'))
      .not.toBeNull();

    // Verify zero duplicate bottom toolbar and Export menu is intact.
    expect(document.querySelector("[data-design-bottom-pill]")).toBeNull();
    await page.getByRole("button", { name: "导出", exact: true }).click();
    await expect.element(page.getByRole("menuitem", { name: "SVG", exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("menuitem", { name: "HTML 网页（.zip）", exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect
      .element(page.getByRole("menuitem", { name: "SVG", exact: true }))
      .not.toBeInTheDocument();

    // Play prototype full window, then exit cleanly with Escape.
    await page.getByRole("button", { name: "播放原型", exact: true }).click();
    await expect.poll(() => document.querySelector("[data-design-player]")).not.toBeNull();
    await expect
      .poll(() => document.querySelector("[data-design-player] iframe")?.getAttribute("sandbox"))
      .toBe("allow-scripts allow-forms");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expect.poll(() => document.querySelector("[data-design-player]")).toBeNull();
    expect(created.kind).toBe("design");
  });

  it("exercises moss-canvas-design-ready -> sync, lossless moss-canvas-design-changed persistence, and moss-canvas-design-play", async () => {
    await mount();
    const mossSystem = BUILT_IN_DESIGN_SYSTEMS[0]!;
    const initialCanvas = parseDesignCanvas({
      version: 1,
      pages: [{ id: "page-1", name: "页面 1" }],
      boards: [
        {
          id: "hero",
          name: "首屏",
          page: "page-1",
          x: 0,
          y: 0,
          w: 1280,
          h: 800,
          html: "<div><h1>旧标题</h1></div>",
          radius: 16,
          print: "flow",
          paper: "a4",
          guides: [{ kind: "columns", count: 12, gutter: 16, margin: 24 }],
          tweaks: [{ name: "accent", label: "主色", editor: "color", default: "#111111" }],
          tweakValues: { accent: "#257DE0" },
        },
      ],
      notes: [
        {
          id: "sticky-1",
          page: "page-1",
          kind: "sticky",
          x: 20,
          y: 30,
          text: "便签",
          color: "yellow",
          bold: true,
        },
        {
          id: "title-1",
          page: "page-1",
          kind: "title",
          x: 0,
          y: -80,
          text: "分组标题",
          bold: true,
        },
        {
          id: "link-1",
          page: "page-1",
          kind: "link",
          x: 40,
          y: 860,
          text: "产品方案",
          subtitle: "V2 草案",
          href: "https://example.com/spec",
        },
      ],
      system: {
        source: `builtin:${mossSystem.id}`,
        name: mossSystem.name,
        tokens: mossSystem.tokens,
        copiedAt: "2026-11-29T00:00:00.000Z",
      },
      // Simulate a duplicated/template design carrying another page's canvasProjectKey.
      canvasMigration: {
        version: 1,
        canvasProjectKey: designCanvasProjectKey("copied-source-page"),
        backupRevision: 9,
        migratedAt: "2026-11-20T00:00:00.000Z",
      },
    });

    const created = await fixture.api.pageTypes.create({
      requestId: "bridge-e2e-design",
      scopeSpaceId: null,
      kind: "design",
      title: "桥接验证设计",
      spaceId: null,
      parentPageId: null,
      data: JSON.stringify(initialCanvas),
    });

    await page.getByRole("navigation").getByRole("button", { name: "全部", exact: true }).click();
    await page.getByRole("button", { name: "桥接验证设计", exact: true }).first().click();

    await expect
      .poll(() => document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]'))
      .not.toBeNull();
    const canvasFrame = document.querySelector<HTMLIFrameElement>('iframe[title="Moss Canvas"]')!;
    const frameOrigin = new URL(canvasFrame.src).origin;
    const expectedKey = designCanvasProjectKey(created.page.id);
    // Strict per-page canvasProjectKey even when item.data carried a copied source key.
    expect(new URL(canvasFrame.src).searchParams.get("moss_board_key")).toBe(expectedKey);

    await expect.poll(() => canvasFrame.contentWindow).not.toBeNull();
    const frameWindow = canvasFrame.contentWindow!;
    await expect.poll(() => canvasFrame.contentDocument?.readyState === "complete").toBe(true);

    // Wait for initial migration re-bind save to finish so subsequent changed save is clean.
    await expect
      .poll(() => document.querySelector("[data-save-state]")?.getAttribute("data-save-state"), {
        timeout: 5_000,
      })
      .toBe("saved");
    const afterMigrate = parseDesignCanvas(items.get(created.page.id)!.data!);
    expect(afterMigrate.canvasMigration?.canvasProjectKey).toBe(expectedKey);
    expect(afterMigrate.canvasMigration?.backupRevision).toBe(1);

    // 1. Capture postMessage sent to iframe and emit moss-canvas-design-ready -> expect moss-canvas-design-sync.
    const hostMessages: Array<Record<string, unknown>> = [];
    frameWindow.addEventListener("message", (event: MessageEvent) => {
      if (event.data && typeof event.data === "object") {
        hostMessages.push(event.data as Record<string, unknown>);
      }
    });
    const emitFromIframe = (data: Record<string, unknown>) => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data,
          origin: frameOrigin,
          source: frameWindow,
        }),
      );
    };

    emitFromIframe({ type: "moss-canvas-design-ready", version: 1 });
    await expect
      .poll(() => hostMessages.find((m) => m.type === "moss-canvas-design-sync"))
      .toBeDefined();
    const syncMsg = hostMessages.find((m) => m.type === "moss-canvas-design-sync") as {
      type: string;
      version: number;
      syncId: string;
      canvas: {
        pages: Array<{ id: string; name: string }>;
        boards: Array<{ id: string; name: string; tweakCss?: string }>;
        notes: Array<{ id: string; bold?: boolean }>;
        systemCss?: string;
        defaultKits: string[];
      };
    };
    expect(syncMsg.version).toBe(1);
    expect(syncMsg.canvas.defaultKits).toEqual(["design"]);
    expect(syncMsg.canvas.systemCss).toContain("--ds-");
    expect(syncMsg.canvas.boards[0]?.id).toBe("hero");
    expect(syncMsg.canvas.boards[0]?.tweakCss).toContain("--tweak-accent: #257DE0;");
    expect(syncMsg.canvas.notes.find((n) => n.id === "sticky-1")?.bold).toBe(true);

    // 2. Emit moss-canvas-design-changed (twice!) clearing radius/print/guides & sending link subtitle text.
    const revisionBeforeEdit = items.get(created.page.id)!.page.revision;
    const changedPayload = {
      pages: [{ id: "page-1", name: "首页流程" }],
      boards: [
        {
          id: "hero",
          name: "新版首屏",
          page: "page-1",
          x: 40,
          y: 20,
          w: 1280,
          h: 800,
          html: "<div><h1>桥接更新标题</h1></div>",
          radius: 0,
          print: "fixed",
          guides: [],
        },
      ],
      notes: [
        { id: "sticky-1", page: "page-1", kind: "sticky", x: 30, y: 40, text: "已改便签" },
        { id: "title-1", page: "page-1", kind: "title", x: 0, y: -80, text: "已改标题" },
        {
          id: "link-1",
          page: "page-1",
          kind: "link",
          x: 50,
          y: 880,
          text: "产品方案\nV2 草案",
          subtitle: "V2 草案",
        },
      ],
    };
    emitFromIframe({
      type: "moss-canvas-design-changed",
      version: 1,
      canvas: changedPayload,
    });
    emitFromIframe({
      type: "moss-canvas-design-changed",
      version: 1,
      canvas: {
        ...changedPayload,
        boards: [{ ...changedPayload.boards[0]!, x: 48 }],
      },
    });

    await expect
      .poll(() => items.get(created.page.id)!.page.revision, { timeout: 5_000 })
      .toBeGreaterThan(revisionBeforeEdit);
    await expect
      .poll(() => document.querySelector("[data-save-state]")?.getAttribute("data-save-state"), {
        timeout: 5_000,
      })
      .toBe("saved");

    const persisted = parseDesignCanvas(items.get(created.page.id)!.data!);
    expect(persisted.pages[0]?.name).toBe("首页流程");
    expect(persisted.boards[0]).toMatchObject({
      id: "hero",
      name: "新版首屏",
      x: 48,
      y: 20,
      html: "<div><h1>桥接更新标题</h1></div>",
      tweaks: initialCanvas.boards[0]?.tweaks,
      tweakValues: { accent: "#257DE0" },
    });
    expect(persisted.boards[0]?.radius).toBeUndefined();
    expect(persisted.boards[0]?.print).toBeUndefined();
    expect(persisted.boards[0]?.guides).toBeUndefined();
    expect(persisted.system?.source).toBe(`builtin:${mossSystem.id}`);
    expect(persisted.canvasMigration?.canvasProjectKey).toBe(expectedKey);
    expect(persisted.canvasMigration?.backupRevision).toBe(1);
    expect(persisted.notes.find((n) => n.id === "sticky-1")).toMatchObject({
      text: "已改便签",
      bold: true,
    });
    expect(persisted.notes.find((n) => n.id === "title-1")).toMatchObject({
      text: "已改标题",
      bold: true,
    });
    expect(persisted.notes.find((n) => n.id === "link-1")).toMatchObject({
      text: "产品方案",
      subtitle: "V2 草案",
      href: "https://example.com/spec",
    });

    // 3. Emit moss-canvas-design-play -> opens DesignPlayer overlay, Escape closes it.
    emitFromIframe({ type: "moss-canvas-design-play", version: 1, boardId: "hero" });
    await expect.poll(() => document.querySelector("[data-design-player]")).not.toBeNull();
    await expect
      .poll(() => document.querySelector("[data-design-player] iframe")?.getAttribute("sandbox"))
      .toBe("allow-scripts allow-forms");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await expect.poll(() => document.querySelector("[data-design-player]")).toBeNull();
  });
});
