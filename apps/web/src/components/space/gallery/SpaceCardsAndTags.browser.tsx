// FILE: SpaceCardsAndTags.browser.tsx
// Purpose: Regression tests for 资料空间 folder SVG sizing (not shrunk to 16x16), image card
//          visibility & titled fallbacks (grant failure, broken image, 1x1 micro-pixel image),
//          and the complete Tags lifecycle (non-image tagging, batch tagging, IME guard, sidebar
//          create/filter/rename/delete+undo, note #hashtag removal without bounce-back, persistence).
// Layer: Web component browser tests

import "../../../index.css";

import {
  DEFAULT_SERVER_SETTINGS_VIEW,
  PageId,
  type LibraryFolder,
  type LibraryItem,
  type Page,
  type PageSpace,
} from "@moss/contracts";
import { BUILT_IN_TEMPLATES } from "@moss/shared/spaceItems/templates";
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

import { setLocalImageUrlResolver } from "~/lib/localImageUrls";
import { readMossImagesAccountIdentity } from "~/lib/mossImagesAccountBoundary";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import { MossLocalizationProvider } from "~/localization";
import { BrowserThemeFixture, installBrowserFixtureTheme } from "~/test/browserThemeFixture";
import { createDataSpaceFixture } from "~/test/mossDataSpaceFixture";

import { mossServerQueryKeys } from "../../auth/mossServerReactQuery";
import { MossDataSpaceDestination } from "../../MossDataSpaceDestination";
import { ToastProvider } from "../../ui/toast";
import { TooltipProvider } from "../../ui/tooltip";
import { SpaceItemCard } from "../SpaceItemCard";
import { buildSpaceItems, libraryItem } from "../spaceItems";
import { markWelcomeOffered } from "../welcome/spaceWelcome";
import { GalleryProvider } from "./GalleryContext";
import { GalleryImageViewer } from "./GalleryImageViewer";
import { useGalleryLocalStore } from "./galleryLocalStore";

const T0 = Date.parse("2026-11-26T09:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const SHEET_DATA = BUILT_IN_TEMPLATES.find((entry) => entry.kind === "sheet")?.data ?? "";

function paintPng(width: number, height: number, fill?: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

const makePage = (id: string, title: string, overrides: Partial<Page> = {}): Page =>
  ({
    id: PageId.makeUnsafe(id),
    scopeSpaceId: null,
    spaceId: null,
    parentPageId: null,
    rootPageId: PageId.makeUnsafe(id),
    title,
    kind: "page",
    sourceThreadId: null,
    pinned: false,
    trashedAt: null,
    assetIds: [],
    automationIds: [],
    createdAt: at(10),
    updatedAt: at(10),
    revision: 1,
    ...overrides,
  }) as Page;

const makeImage = (id: string, title: string, overrides: Partial<LibraryItem> = {}): LibraryItem =>
  ({
    id,
    title,
    kind: "image",
    source: "upload",
    sourceCli: null,
    path: `/pictures/${id}.png`,
    mimeType: "image/png",
    size: 2048,
    favorite: false,
    folderId: null,
    trashedAt: null,
    originationThreadId: null,
    createdAt: at(20),
    updatedAt: at(20),
    ...overrides,
  }) as unknown as LibraryItem;

const sidebar = () => page.getByRole("complementary", { name: "资料空间导航" });
const content = () => page.getByRole("main", { name: "资料空间内容" });

describe("资料空间 folder card SVG, image card fallbacks, and complete tags lifecycle", () => {
  let client: QueryClient;
  let restoreTheme: (() => void) | null = null;

  beforeEach(async () => {
    localStorage.clear();
    useGalleryLocalStore.getState().replaceAll({});
    await page.viewport(1440, 900);
  });

  afterEach(async () => {
    await cleanup();
    client?.clear();
    setLocalImageUrlResolver(null);
    restoreTheme?.();
    restoreTheme = null;
    useGalleryLocalStore.getState().replaceAll({});
    localStorage.clear();
  });

  async function mountWorkspace(options?: {
    extraImages?: readonly LibraryItem[];
    urlMap?: ReadonlyMap<string, string>;
  }) {
    const fixture = createDataSpaceFixture();
    const mossSpace: PageSpace = {
      id: "space-moss" as PageSpace["id"],
      scopeSpaceId: null,
      rootPageId: PageId.makeUnsafe("moss-root"),
      title: "苔",
      revision: 1,
      trashedAt: null,
      createdAt: at(1),
      updatedAt: at(1),
    };
    const pages: Page[] = [
      makePage("moss-root", "苔", { spaceId: mossSpace.id, updatedAt: at(1) }),
      makePage("moss-note", "苔的笔记", {
        spaceId: mossSpace.id,
        parentPageId: mossSpace.rootPageId,
        rootPageId: mossSpace.rootPageId,
        updatedAt: at(5),
      }),
      makePage("weekly-plan", "周计划", { updatedAt: at(30) }),
      makePage("budget-sheet", "年度预算", { kind: "sheet", updatedAt: at(28) }),
      makePage("launch-deck", "发布提案", { kind: "slides", updatedAt: at(26) }),
    ];
    const contents = new Map<string, string>([
      ["moss-note", "一本慢慢生长的小书 #苔"],
      ["weekly-plan", "整理资料空间并完成验收 #待办"],
    ]);
    const libraryFolders: LibraryFolder[] = [
      { id: "lib-moss", title: "苔", createdAt: at(1), updatedAt: at(1) },
    ];
    const realPhotoUrl = paintPng(320, 220, "#4f7a5a");
    const urls = new Map<string, string>([
      ["/pictures/moss-cover.png", realPhotoUrl],
      ["/pictures/good-photo.png", realPhotoUrl],
      ["/pictures/pixel-7.png", paintPng(1, 1)],
      ...(options?.urlMap ?? []),
    ]);
    const library: LibraryItem[] = [
      makeImage("moss-cover", "苔封面.png", { folderId: "lib-moss", updatedAt: at(4) }),
      ...(options?.extraImages ?? [
        makeImage("good-photo", "风景照.png", { updatedAt: at(25) }),
        makeImage("pixel-7", "pixel-7.png", { updatedAt: at(24) }),
      ]),
    ];

    Object.assign(fixture.api.pages, {
      spaces: vi.fn(async () => ({ spaces: [mossSpace] })),
      list: vi.fn(async () => ({ pages })),
      read: vi.fn(async ({ pageId }: { pageId: string }) => {
        const found = pages.find((entry) => entry.id === pageId);
        if (!found) throw new Error(`No page ${pageId}`);
        return { page: found, content: contents.get(pageId) ?? "" };
      }),
      outputs: vi.fn(async () => ({ outputs: [] })),
    });
    Object.assign(fixture.api.library, {
      list: vi.fn(async () => ({ items: library, folders: libraryFolders })),
    });
    Object.assign(fixture.api, {
      pageTypes: {
        read: vi.fn(async ({ pageId }: { pageId: string }) => {
          const found = pages.find((entry) => entry.id === pageId) ?? pages[3]!;
          return { page: found, kind: found.kind ?? "sheet", data: SHEET_DATA, dataRevision: 1 };
        }),
        create: vi.fn(),
        save: vi.fn(),
        templates: { list: vi.fn(async () => ({ templates: [] })), delete: vi.fn() },
      },
    });
    window.nativeApi = fixture.api;
    setLocalImageUrlResolver((src) => urls.get(src) ?? src);
    restoreTheme = installBrowserFixtureTheme("light");

    client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    client.setQueryData(serverQueryKeys.settings(), DEFAULT_SERVER_SETTINGS_VIEW);
    client.setQueryData(mossServerQueryKeys.mossAccountSession(), {
      authenticated: true,
      session: {
        user: { id: fixture.state.account, phoneNumber: "+8613800000000", displayName: null },
      },
      activeRealm: "cn",
    });
    markWelcomeOffered(readMossImagesAccountIdentity(client));

    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <QueryClientProvider client={client}>
            <MossLocalizationProvider localeOverride="zh-CN">
              <ToastProvider>
                <TooltipProvider>
                  <BrowserThemeFixture>
                    <div style={{ height: "100vh", display: "flex" }}>
                      <MossDataSpaceDestination
                        onClose={() => undefined}
                        onStartConversation={async () => undefined}
                        onStartPageConversation={async () => undefined}
                      />
                    </div>
                  </BrowserThemeFixture>
                </TooltipProvider>
              </ToastProvider>
            </MossLocalizationProvider>
          </QueryClientProvider>
        ),
      }),
      history: createMemoryHistory({ initialEntries: ["/"] }),
    });
    await router.load();
    await render(<RouterProvider router={router} />);
    await expect.element(page.getByRole("button", { name: /^文件夹 苔，/u })).toBeVisible();
  }

  it("renders SpaceFolderCard shell SVG at full card dimensions (never shrunk to 16x16)", async () => {
    await mountWorkspace();
    const folderBtn = page.getByRole("button", { name: /^文件夹 苔，/u }).element() as HTMLElement;
    const svg = folderBtn.querySelector<SVGSVGElement>("[data-folder-shell-svg]")!;
    expect(svg).not.toBeNull();
    const cardRect = folderBtn.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    expect(cardRect.width).toBeGreaterThanOrEqual(200);
    expect(svgRect.width).toBeGreaterThanOrEqual(cardRect.width - 2);
    expect(svgRect.height).toBeGreaterThanOrEqual(190);
    expect(Math.abs(svgRect.height - cardRect.height)).toBeLessThanOrEqual(4);
    expect(Math.abs(svgRect.left - cardRect.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(svgRect.top - cardRect.top)).toBeLessThanOrEqual(2);
    expect(getComputedStyle(svg).opacity).toBe("1");
  });

  it("renders visible images near viewport and titled fallbacks on 1x1 micro-images, broken URLs, and failed grants", async () => {
    await mountWorkspace({
      extraImages: [
        makeImage("good-photo", "风景照.png", { updatedAt: at(25) }),
        makeImage("pixel-7", "pixel-7.png", { updatedAt: at(24) }),
        makeImage("broken-img", "损坏图片.png", {
          path: "/pictures/broken-img.png",
          updatedAt: at(23),
        }),
      ],
      urlMap: new Map([["/pictures/broken-img.png", "data:image/png;base64,INVALID_BYTES"]]),
    });

    await vi.waitFor(() => {
      const img = document.querySelector<HTMLImageElement>(
        '[data-space-item="library:good-photo"] img',
      );
      expect(img).not.toBeNull();
      expect(getComputedStyle(img!).opacity).toBe("1");
      expect(img!.getBoundingClientRect().height).toBeGreaterThan(80);
    });

    await vi.waitFor(() => {
      const fb = document.querySelector<HTMLElement>(
        '[data-space-item="library:pixel-7"] [data-gallery-picture-fallback]',
      );
      expect(fb?.textContent).toContain("pixel-7");
      const rect = fb!.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(rect.height);
    });

    await vi.waitFor(() => {
      const fb = document.querySelector<HTMLElement>(
        '[data-space-item="library:broken-img"] [data-gallery-picture-fallback]',
      );
      expect(fb?.textContent).toContain("损坏图片");
    });

    await cleanup();
    setLocalImageUrlResolver(null);
    const fixture = createDataSpaceFixture();
    const createGrant = vi.fn(async () => {
      throw new Error("ENOENT: file not found");
    });
    Object.assign(fixture.api, { projects: { createLocalFilePreviewGrant: createGrant } });
    window.nativeApi = fixture.api;
    const missingItem = libraryItem(
      makeImage("deleted-local", "已删除照片.png", { path: "D:/missing/deleted-local.png" }),
    );
    const testClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={testClient}>
        <MossLocalizationProvider localeOverride="zh-CN">
          <BrowserThemeFixture>
            <div style={{ width: 260, padding: 16 }}>
              <GalleryProvider
                account="local"
                scopeSpaceId={null}
                items={buildSpaceItems({ pages: [], apps: [], outputs: [], library: [] })}
                spaces={[]}
                libraryFolders={[]}
                loading={false}
                onOpenItem={() => {}}
                onPlace={() => {}}
              >
                <SpaceItemCard
                  item={missingItem}
                  view="grid"
                  place="资料库"
                  now={Date.now()}
                  onOpen={() => {}}
                />
              </GalleryProvider>
            </div>
          </BrowserThemeFixture>
        </MossLocalizationProvider>
      </QueryClientProvider>,
    );

    await vi.waitFor(() => {
      expect(createGrant).toHaveBeenCalledTimes(1);
      const fb = document.querySelector<HTMLElement>(
        '[data-space-item="library:deleted-local"] [data-gallery-picture-fallback]',
      );
      expect(fb?.textContent).toContain("已删除照片");
    });
  });

  it("renders loading state (not error fallback) in GalleryImageViewer while preview grant is pending", async () => {
    setLocalImageUrlResolver(null);
    restoreTheme = installBrowserFixtureTheme("light");
    const fixture = createDataSpaceFixture();
    let rejectGrant!: (reason?: unknown) => void;
    const createGrant = vi.fn(
      () =>
        new Promise<{ grant: string; expiresAt: string }>((_resolve, reject) => {
          rejectGrant = reject;
        }),
    );
    Object.assign(fixture.api, { projects: { createLocalFilePreviewGrant: createGrant } });
    window.nativeApi = fixture.api;
    const pendingItem = libraryItem(
      makeImage("pending-photo", "加载中的照片.png", { path: "D:/photos/pending-photo.png" }),
    );
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <MossLocalizationProvider localeOverride="zh-CN">
          <TooltipProvider>
            <BrowserThemeFixture>
              <div style={{ width: 960, height: 640, display: "flex" }}>
                <GalleryProvider
                  account="local"
                  scopeSpaceId={null}
                  items={[pendingItem]}
                  spaces={[]}
                  libraryFolders={[]}
                  loading={false}
                  onOpenItem={() => {}}
                  onPlace={() => {}}
                >
                  <GalleryImageViewer item={pendingItem} onBack={() => {}} />
                </GalleryProvider>
              </div>
            </BrowserThemeFixture>
          </TooltipProvider>
        </MossLocalizationProvider>
      </QueryClientProvider>,
    );

    await vi.waitFor(() => {
      expect(createGrant).toHaveBeenCalledTimes(1);
      expect(
        document.querySelector("[data-gallery-image-viewer] [data-gallery-picture-loading]"),
      ).not.toBeNull();
      expect(
        document.querySelector("[data-gallery-image-viewer] [data-gallery-picture-fallback]"),
      ).toBeNull();
    });

    rejectGrant(new Error("ENOENT: missing file"));
    await vi.waitFor(() => {
      expect(
        document.querySelector("[data-gallery-image-viewer] [data-gallery-picture-fallback]"),
      ).not.toBeNull();
      expect(
        document.querySelector("[data-gallery-image-viewer] [data-gallery-picture-loading]"),
      ).toBeNull();
    });
  });

  it("supports end-to-end tags lifecycle across non-image items, batch tagging, IME guard, sidebar management, note #tag removal, undo, and persistence", async () => {
    await mountWorkspace();
    const home = content();
    const sheetCard = () =>
      document.querySelector<HTMLElement>('[data-space-item="page:budget-sheet"]')!;
    await vi.waitFor(() => expect(sheetCard()).not.toBeNull());

    // 1. Tag non-image sheet via ⋯ -> 管理标签 + verify IME guard on Enter.
    await userEvent.hover(sheetCard());
    await home.getByRole("button", { name: "年度预算 的操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "管理标签", exact: true }).click();
    const tagDialog = page.getByRole("dialog", { name: "管理标签 · 年度预算" });
    const tagInput = tagDialog.getByRole("textbox", { name: "添加标签" });
    await tagInput.fill("财务");
    tagInput.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      }),
    );
    expect(document.querySelector('[data-space-tag-chip="财务"]')).toBeNull();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.querySelector('[data-space-tag-chip="财务"]')).not.toBeNull(),
    );
    await tagDialog.getByRole("button", { name: "完成", exact: true }).click();
    await vi.waitFor(() =>
      expect(sheetCard().querySelector('[data-space-card-tag="财务"]')).not.toBeNull(),
    );

    // 2. Multi-select sheet + slides -> batch tag via floating bar.
    await userEvent.hover(sheetCard());
    await userEvent.click(sheetCard().querySelector<HTMLElement>("[data-space-select-toggle]")!);
    const slideCard = document.querySelector<HTMLElement>('[data-space-item="page:launch-deck"]')!;
    await userEvent.hover(slideCard);
    await userEvent.click(slideCard.querySelector<HTMLElement>("[data-space-select-toggle]")!);
    const bar = home.getByRole("toolbar", { name: "已选条目操作" });
    await expect.element(bar).toHaveTextContent("已选 2 项");
    await bar.getByRole("button", { name: "标签", exact: true }).click();
    const batchDialog = page.getByRole("dialog", { name: "管理标签（已选 2 项）" });
    await batchDialog.getByRole("textbox", { name: "添加标签" }).fill("重点");
    await userEvent.keyboard("{Enter}");
    await batchDialog.getByRole("button", { name: "完成", exact: true }).click();
    await vi.waitFor(() => {
      expect(sheetCard().querySelector('[data-space-card-tag="重点"]')).not.toBeNull();
      expect(slideCard.querySelector('[data-space-card-tag="重点"]')).not.toBeNull();
    });

    // 3. Create standalone tag, filter by tag, rename tag.
    await sidebar().getByRole("button", { name: "新建标签", exact: true }).click();
    const createDlg = page.getByRole("dialog", { name: "新建标签" });
    await createDlg.getByRole("textbox", { name: "标签名称" }).fill("归档");
    await createDlg.getByRole("button", { name: "创建", exact: true }).click();
    await expect.element(home.getByRole("heading", { name: "#归档" })).toBeVisible();
    await expect.element(sidebar().getByRole("button", { name: /^归档\s*0$/u })).toBeVisible();

    await sidebar()
      .getByRole("button", { name: /^重点\s*2$/u })
      .click();
    await vi.waitFor(() => expect(document.querySelectorAll("[data-space-item]").length).toBe(2));
    await home.getByRole("button", { name: "重命名", exact: true }).click();
    const renameDlg = page.getByRole("dialog", { name: "重命名标签" });
    await renameDlg.getByRole("textbox", { name: "标签名称" }).fill("核心");
    await renameDlg.getByRole("button", { name: "保存", exact: true }).click();
    await expect.element(home.getByRole("heading", { name: "#核心" })).toBeVisible();
    await expect.element(sidebar().getByRole("button", { name: /^核心\s*2$/u })).toBeVisible();

    // 4. Remove markdown #hashtag from note without bouncing back.
    await sidebar()
      .getByRole("button", { name: /^待办\s*1$/u })
      .click();
    const noteCard = document.querySelector<HTMLElement>('[data-space-item="page:weekly-plan"]')!;
    await userEvent.hover(noteCard);
    await home.getByRole("button", { name: "周计划 的操作", exact: true }).click();
    await page.getByRole("menuitem", { name: "移出 #待办", exact: true }).click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-space-item="page:weekly-plan"]')).toBeNull(),
    );

    // 5. Delete tag + undo via toast + verify localStorage persistence.
    await sidebar()
      .getByRole("button", { name: /^核心\s*2$/u })
      .click();
    await home.getByRole("button", { name: "删除标签", exact: true }).click();
    await expect.element(home.getByRole("heading", { name: "资料空间", level: 1 })).toBeVisible();
    await expect
      .element(sidebar().getByRole("button", { name: /^核心\s*\d+$/u }))
      .not.toBeInTheDocument();
    await page
      .getByLabelText("已删除标签 #核心")
      .getByRole("button", { name: "撤销", exact: true })
      .click();
    await expect.element(sidebar().getByRole("button", { name: /^核心\s*2$/u })).toBeVisible();

    useGalleryLocalStore.getState().rehydrate();
    expect(useGalleryLocalStore.getState().tags["page:budget-sheet"]).toContain("核心");
    expect(useGalleryLocalStore.getState().tags["page:budget-sheet"]).toContain("财务");
    expect(useGalleryLocalStore.getState().definedTags).toContain("归档");
  });
});
