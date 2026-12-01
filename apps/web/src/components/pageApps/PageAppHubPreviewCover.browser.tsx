// FILE: PageAppHubPreviewCover.browser.tsx
// Purpose: Real headless Chromium verification of the unified 资料空间 PageAppList hub,
//          canonical 应用页 naming, live scaled static HTML previews, AI cover generation/reset,
//          grid/list switching, filter menu, and desktop shortcut toggling.
// Layer: Web browser tests

import "../../index.css";

import type {
  DesktopPageAppsBridge,
  InstalledDesktopPageApp,
  PageApp,
  PageAppId,
  PageAppPublicationSummary,
} from "@moss/contracts";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";

import { MossLocaleScope } from "~/localization";
import { SidebarProvider } from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";
import { pageAppsClient } from "./pageAppsClient";
import { clearPageAppPreviewCacheForTests } from "./PageAppThumbnail";
import { PageAppList } from "./PageAppList";

vi.mock("~/env", () => ({ isElectron: false }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to }: { children?: ReactNode; to?: string }) => (
    <a href={typeof to === "string" ? to : "#"}>{children}</a>
  ),
}));

const READER_APP_ID = "app-novel-reader-starter" as PageAppId;
const TRACKER_APP_ID = "app-tracker-pub" as PageAppId;
const TODO_APP_ID = "app-todo-space" as PageAppId;

const READER_PREVIEW_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
  body { margin: 0; padding: 28px 40px; background: rgb(246, 239, 226); color: rgb(61, 49, 38); font-family: -apple-system, sans-serif; }
  h1 { margin: 0 0 12px; font-size: 22px; }
  p { margin: 0 0 10px; line-height: 1.7; font-size: 15px; }
</style></head><body><h1>静读 · 小说阅读器</h1><p>第一章 · 望楼传讯</p></body></html>`;

const TODO_LIVE_PREVIEW_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
  body { margin: 0; padding: 36px 48px; background: rgb(252, 252, 253); color: rgb(24, 24, 27); font-family: -apple-system, sans-serif; }
  h1 { margin: 0 0 18px; font-size: 28px; }
  .item { display: flex; align-items: center; gap: 14px; padding: 14px 18px; margin-bottom: 12px; border-radius: 10px; border: 1px solid rgb(228, 228, 231); background: rgb(255, 255, 255); font-size: 18px; }
</style></head><body><h1>每日工作待办清单</h1><div class="item"><span>确认上午产品设计与排期评审</span></div></body></html>`;

function makeApp(overrides: Partial<PageApp> = {}): PageApp {
  const now = "2026-11-27T08:00:00.000Z";
  return {
    id: READER_APP_ID,
    scopeSpaceId: null,
    spaceId: null,
    title: "静读 · 小说阅读器",
    description: "原生小说阅读器",
    revision: 3,
    pinnedRevision: null,
    starterId: "moss-novel-reader-v1",
    capabilities: {},
    favorite: false,
    thumbnail: null,
    sourceThreadId: null,
    htmlChars: 4200,
    trashedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCanvasCoverDataUrl(kind: "board" | "ai-todo"): string {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 600;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = kind === "board" ? "rgb(219, 234, 254)" : "rgb(253, 230, 138)";
  ctx.fillRect(0, 0, 960, 600);
  ctx.fillStyle = "rgb(255, 255, 255)";
  ctx.fillRect(96, 96, 768, 408);
  return canvas.toDataURL("image/jpeg", 0.9);
}

function installDesktopMock(initial: InstalledDesktopPageApp[]) {
  let installed = [...initial];
  const setDesktopShortcut = vi.fn<NonNullable<DesktopPageAppsBridge["setDesktopShortcut"]>>(
    async (input) => {
      installed = installed.map((entry) => {
        if (entry.appId !== input.appId && entry.installId !== input.installId) return entry;
        const places = input.enabled
          ? Array.from(new Set([...entry.places, "desktop" as const]))
          : entry.places.filter((place) => place !== "desktop");
        return { ...entry, places };
      });
      const updated =
        installed.find((e) => e.appId === input.appId || e.installId === input.installId) ?? null;
      return {
        updated: Boolean(updated),
        app: updated,
        desktopShortcutEnabled: Boolean(updated?.places.includes("desktop")),
      };
    },
  );
  const bridge: DesktopPageAppsBridge = {
    isAvailable: vi.fn(async () => true),
    installFromPage: vi.fn(async () => ({ status: "cancelled" as const })),
    requestInstall: vi.fn(async () => ({ status: "cancelled" as const })),
    isInstalled: vi.fn(async (id) => installed.some((e) => e.appId === id)),
    getInstalled: vi.fn(async (id) => installed.find((e) => e.appId === id) ?? null),
    listInstalled: vi.fn(async () => installed),
    openInstalled: vi.fn(async () => ({ opened: true, windowId: 10 })),
    uninstall: vi.fn(async () => ({
      uninstalled: true,
      removedAppIds: [],
      removedInstallIds: [],
    })),
    setDesktopShortcut,
    showInFolder: vi.fn(async () => true),
    openPermissions: vi.fn(async () => undefined),
    getPermissions: vi.fn(async (input) => ({
      appId: input.appId,
      revision: 1,
      contentHash: null,
      declared: [],
      states: {},
      details: {},
    })),
    requestPermissions: vi.fn(async () => ({})),
    setPermission: vi.fn(async (input) => ({
      appId: input.appId,
      revision: 1,
      contentHash: null,
      declared: [],
      states: {},
      details: {},
    })),
    syncAppVersion: vi.fn(async () => ({ invalidated: false, reloaded: false })),
    reportAppGone: vi.fn(async () => undefined),
    offerInMenu: vi.fn(async () => undefined),
    onPickedInMenu: vi.fn(() => () => undefined),
    onInstalledChanged: vi.fn(() => () => undefined),
    invokeDesktopApi: vi.fn(async () => null),
  };
  (window as { desktopBridge?: unknown }).desktopBridge = { pageApps: bridge };
  return { bridge, setDesktopShortcut };
}

describe("PageAppList Hub, Live HTML Preview, and AI Cover Generation", () => {
  beforeEach(() => {
    clearPageAppPreviewCacheForTests();
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
    delete (window as { desktopBridge?: unknown }).desktopBridge;
  });

  it("renders 资料空间-unified PageAppList with canonical 应用页 wording, live previews, AI cover generation, filter, and desktop shortcuts", async () => {
    await page.viewport(1280, 760);
    const { setDesktopShortcut } = installDesktopMock([
      {
        installId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        appId: TRACKER_APP_ID,
        name: "项目周报看板",
        revision: 2,
        places: ["start-menu", "desktop"],
        installedAt: "2026-11-27T06:00:00.000Z",
      },
    ]);

    const boardThumb = makeCanvasCoverDataUrl("board");
    const aiCoverArtwork = makeCanvasCoverDataUrl("ai-todo");

    const starterApp = makeApp({ favorite: true, thumbnail: null });
    const publishedApp = makeApp({
      id: TRACKER_APP_ID,
      title: "项目周报看板",
      starterId: null,
      revision: 2,
      thumbnail: boardThumb,
    });
    let todoApp = makeApp({
      id: TODO_APP_ID,
      title: "每日工作待办清单",
      starterId: null,
      revision: 1,
      thumbnail: null,
    });
    const pubSummary: PageAppPublicationSummary = {
      appId: TRACKER_APP_ID,
      slug: "weekly-board",
      url: "https://moss.local/s/weekly-board",
      visibility: "public",
      liveRevision: 2,
      publishedAt: "2026-11-27T07:00:00.000Z",
      updatedAt: "2026-11-27T07:00:00.000Z",
    };

    vi.spyOn(pageAppsClient, "list").mockImplementation(async () => ({
      apps: [starterApp, publishedApp, todoApp],
    }));
    vi.spyOn(pageAppsClient, "listPublished").mockResolvedValue({ publications: [pubSummary] });
    vi.spyOn(pageAppsClient, "read").mockImplementation(async ({ appId }) => ({
      app: appId === READER_APP_ID ? starterApp : todoApp,
      revision: 1,
      html: appId === READER_APP_ID ? READER_PREVIEW_HTML : TODO_LIVE_PREVIEW_HTML,
      capabilities: {},
    }));
    const generateCoverSpy = vi
      .spyOn(pageAppsClient, "generateCover")
      .mockImplementation(async ({ appId }) => ({
        app: appId === TODO_APP_ID ? todoApp : starterApp,
        imageDataUrl: aiCoverArtwork,
        modelId: "gpt-image-2.5-flare",
        prompt: "Clean editorial app cover illustration for 每日工作待办清单",
      }));
    const mutateSpy = vi.spyOn(pageAppsClient, "mutate").mockImplementation(async (input) => {
      if (input.op === "set-thumbnail" && input.appId === TODO_APP_ID) {
        todoApp = { ...todoApp, thumbnail: input.thumbnail };
        return { app: todoApp };
      }
      return { app: starterApp };
    });

    await render(
      <MossLocaleScope locale="zh-CN">
        <TooltipProvider>
          <SidebarProvider open>
            <div className="h-[720px] w-full bg-[var(--background)]">
              <PageAppList />
            </div>
          </SidebarProvider>
        </TooltipProvider>
      </MossLocaleScope>,
    );

    await expect
      .element(page.getByTestId(`page-app-starter-badge-${READER_APP_ID}`))
      .toHaveTextContent("Examples");
    await expect
      .element(page.getByTestId(`page-app-installed-badge-${TRACKER_APP_ID}`))
      .toHaveTextContent("Installed");
    await expect
      .element(page.getByTestId(`page-app-published-badge-${TRACKER_APP_ID}`))
      .toHaveTextContent("Shared");

    // Cards without thumbnails render live scaled static HTML previews; saved cover renders its image
    await expect
      .poll(() => document.querySelectorAll('[data-page-app-live-preview="true"]').length)
      .toBe(2);
    expect(
      page
        .getByTestId(`page-app-card-${TRACKER_APP_ID}`)
        .element()
        .querySelector("img")
        ?.getAttribute("src"),
    ).toBe(boardThumb);

    // Balanced SpaceMasonryGrid card heights
    await new Promise((r) => setTimeout(r, 220));
    const h1 = page
      .getByTestId(`page-app-card-${READER_APP_ID}`)
      .element()
      .getBoundingClientRect().height;
    const h2 = page
      .getByTestId(`page-app-card-${TRACKER_APP_ID}`)
      .element()
      .getBoundingClientRect().height;
    const h3 = page
      .getByTestId(`page-app-card-${TODO_APP_ID}`)
      .element()
      .getBoundingClientRect().height;
    expect(Math.abs(h1 - h2)).toBeLessThanOrEqual(2);
    expect(Math.abs(h2 - h3)).toBeLessThanOrEqual(2);

    // Generate AI cover -> encodes JPEG -> replaces live preview
    await page.getByTestId(`page-app-card-desktop-menu-trigger-${TODO_APP_ID}`).click();
    await page.getByTestId(`page-app-card-generate-cover-${TODO_APP_ID}`).click();
    await expect.poll(() => generateCoverSpy.mock.calls.length).toBe(1);
    await expect.poll(() => mutateSpy.mock.calls.length).toBe(1);
    expect(mutateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        op: "set-thumbnail",
        appId: TODO_APP_ID,
        thumbnail: expect.stringMatching(/^data:image\/jpeg;base64,/u),
      }),
      undefined,
    );
    await expect
      .poll(() => page.getByTestId(`page-app-card-${TODO_APP_ID}`).element().querySelector("img"))
      .toBeTruthy();

    // Reset AI cover back to live HTML preview cleanly
    await page.getByTestId(`page-app-card-desktop-menu-trigger-${TODO_APP_ID}`).click();
    await page.getByTestId(`page-app-card-reset-cover-${TODO_APP_ID}`).click();
    await expect
      .poll(() =>
        page
          .getByTestId(`page-app-card-${TODO_APP_ID}`)
          .element()
          .querySelector('[data-page-app-live-preview="true"]'),
      )
      .toBeTruthy();

    // List View renders canonical 应用页 label for plain apps
    await page.getByTestId("page-app-view-list").click();
    await expect.element(page.getByRole("columnheader", { name: "Name" })).toBeVisible();
    await expect.element(page.getByText("App page", { exact: true }).first()).toBeVisible();
    await page.getByTestId("page-app-view-grid").click();

    // Filter menu uses canonical 应用页状态 / 全部应用页 labels
    await page.getByTestId("page-app-filter-trigger").click();
    await expect.element(page.getByText("App page status", { exact: true })).toBeVisible();
    await expect.element(page.getByTestId("page-app-filter-all")).toHaveTextContent("全部应用页");
    await page.getByTestId("page-app-filter-installed").click();
    await expect.element(page.getByTestId(`page-app-card-${TRACKER_APP_ID}`)).toBeVisible();
    await expect
      .poll(() => document.querySelector(`[data-testid="page-app-card-${READER_APP_ID}"]`))
      .toBeNull();

    // Toggle desktop shortcut off
    await page.getByTestId(`page-app-card-desktop-menu-trigger-${TRACKER_APP_ID}`).click();
    await page.getByTestId(`page-app-card-desktop-shortcut-${TRACKER_APP_ID}`).click();
    await expect.poll(() => setDesktopShortcut.mock.calls.length).toBe(1);
    expect(setDesktopShortcut).toHaveBeenCalledWith(
      expect.objectContaining({ appId: TRACKER_APP_ID, enabled: false }),
    );
  });
});
