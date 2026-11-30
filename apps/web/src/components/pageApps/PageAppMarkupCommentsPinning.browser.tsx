// FILE: PageAppMarkupCommentsPinning.browser.tsx
// Purpose: Real headless Chromium verification for Page App MarkupToolbar + DOM element picker,
//          PageCommentsLayer (split button with shared Tooltip and no native title=, NewCommentCard,
//          @Moss, Avatar Pin, All comments), version history pinning dropdown, and embed
//          anti-duplicate-heading footer.
// Layer: Web browser tests

import "../../index.css";

import {
  buildPageAppFrameRuntime,
  injectPageAppFrameRuntime,
} from "@moss/shared/pageAppFrameRuntime";
import type {
  PageApp,
  PageAppId,
  PageAppsOpenFrameResult,
  PageAppVersion,
  ThreadId,
} from "@moss/contracts";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { MossLocaleScope } from "~/localization";
import { usePageCommentsStore } from "~/pageCommentsStore";
import { useThreadSendRequestStore } from "~/threadSendRequestStore";
import { SidebarProvider } from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";
import { AppPageFrame } from "./AppPageFrame";
import { pageAppsClient } from "./pageAppsClient";

vi.mock("~/env", () => ({ isElectron: false }));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children, to }: { children?: ReactNode; to?: string }) => (
    <a href={typeof to === "string" ? to : "#"}>{children}</a>
  ),
}));

const THREAD_ID = "thread-markup-1" as ThreadId;
const READER_APP_ID = "app-novel-reader-starter" as PageAppId;

function buildNovelReaderFixtureHtml(parentOrigin: string): string {
  const rawHtml = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>静读 · 小说阅读器</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; background: #f6efe2; color: #3d3126; }
    .bar { height: 48px; padding: 0 18px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #ddd0ba; background: #efe5d3; }
    .bar h1 { margin: 0; font-size: 15px; font-weight: 600; }
    .wrap { display: grid; grid-template-columns: 240px 1fr; min-height: 460px; }
    .toc { border-right: 1px solid #ddd0ba; padding: 14px; background: #efe5d3; font-size: 12.5px; }
    .paper { padding: 28px 40px; font-family: "Noto Serif SC", Georgia, serif; }
    .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; line-height: 1.9; font-size: 16px; }
    h2 { margin: 0 0 16px; font-size: 22px; }
    p { margin: 0 0 14px; text-align: justify; }
  </style>
</head>
<body>
  <header class="bar">
    <h1 data-moss-top-heading="true">静读 · 小说阅读器</h1>
  </header>
  <div class="wrap">
    <aside class="toc">
      <div>第一章 · 巳正，望楼传讯</div>
      <div>第二章 · 午初，西市暗流</div>
    </aside>
    <main class="paper">
      <h2 id="chapter-heading">第一章 · 巳正，望楼传讯</h2>
      <div class="cols">
        <div>
          <p id="para-pick-target">天宝三载，上元节将至。长安一百零八坊撤去宵禁前的最后一轮鼓声尚未敲响，靖安司大厅中央的微缩沙盘模型已然点亮。</p>
        </div>
        <div>
          <p id="para-comment-target">张小敬站在舆图左侧的案几前，指尖停在怀远坊西市交界处，看似平静的灯市底下早已暗流涌动。</p>
        </div>
      </div>
    </main>
  </div>
</body>
</html>`;
  return injectPageAppFrameRuntime(rawHtml, buildPageAppFrameRuntime({ parentOrigin }));
}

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

describe("PageAppFrame MarkupToolbar, PageCommentsLayer, and Version Pinning", () => {
  const createdUrls: string[] = [];

  beforeEach(() => {
    useComposerDraftStore.setState({ draftsByThreadId: {} });
    usePageCommentsStore.setState({ commentsByPage: {} });
    useThreadSendRequestStore.setState({ requests: [] });
  });

  afterEach(async () => {
    await cleanup();
    vi.restoreAllMocks();
    for (const url of createdUrls.splice(0)) URL.revokeObjectURL(url);
  });

  it("wires floating MarkupToolbar, PageCommentsLayer without native title tooltips, and version pinning", async () => {
    await page.viewport(1280, 780);
    const readerHtml = buildNovelReaderFixtureHtml(window.location.origin);
    const blobUrl = URL.createObjectURL(
      new Blob([readerHtml], { type: "text/html;charset=utf-8" }),
    );
    createdUrls.push(blobUrl);

    let activeApp = makeApp({ revision: 3, pinnedRevision: null });
    const makeOpenFrameResult = (app: PageApp, servedRev: number): PageAppsOpenFrameResult => ({
      app,
      revision: servedRev,
      capabilities: {},
      frameUrl: blobUrl,
      frameOrigin: window.location.origin,
      ownOrigin: true,
      offlineReady: true,
      expiresAt: "2026-11-28T00:00:00.000Z",
      viewer: { id: "owner", name: "林溪", level: "owner", isOwner: true },
      consent: {},
    });

    vi.spyOn(pageAppsClient, "openFrame").mockImplementation(async () =>
      makeOpenFrameResult(activeApp, activeApp.pinnedRevision ?? activeApp.revision),
    );
    const versionsList: PageAppVersion[] = [
      {
        appId: READER_APP_ID,
        revision: 3,
        title: "静读 · 小说阅读器",
        description: "最新版",
        capabilities: {},
        htmlChars: 4200,
        operation: "update",
        author: "local-user",
        authorThreadId: null,
        createdAt: "2026-11-27T08:00:00.000Z",
      },
      {
        appId: READER_APP_ID,
        revision: 1,
        title: "静读 · 初版稳定",
        description: "初版",
        capabilities: {},
        htmlChars: 3900,
        operation: "starter",
        author: "local-user",
        authorThreadId: null,
        createdAt: "2026-11-27T07:00:00.000Z",
      },
    ];
    vi.spyOn(pageAppsClient, "versions").mockResolvedValue({ versions: versionsList });
    const mutateSpy = vi.spyOn(pageAppsClient, "mutate").mockImplementation(async (input) => {
      if (input.op === "pin-version") {
        activeApp = { ...activeApp, pinnedRevision: input.revision };
      }
      return { app: activeApp };
    });

    const screen = await render(
      <MossLocaleScope locale="zh-CN">
        <TooltipProvider>
          <SidebarProvider open>
            <div className="h-[740px] w-full bg-[var(--background)]">
              <AppPageFrame appPageId={READER_APP_ID} mode="full" topBar hostThreadId={THREAD_ID} />
            </div>
          </SidebarProvider>
        </TooltipProvider>
      </MossLocaleScope>,
    );

    const frame = screen.container.querySelector("iframe") as HTMLIFrameElement;
    await expect.poll(() => frame.contentDocument?.querySelector("#para-pick-target")).toBeTruthy();

    // Verify Rule 3: icon-only comment controls use shared Tooltip/IconButton with zero native title=
    const commentControlButtons = Array.from(
      screen.container.querySelectorAll<HTMLButtonElement>("[data-page-comments-control] button"),
    );
    expect(commentControlButtons.length).toBe(2);
    for (const button of commentControlButtons) {
      expect(button.getAttribute("title")).toBeNull();
    }

    // 1. Floating MarkupToolbar + DOM pick + expanded drawing bar
    const annotateBtn = screen.container.querySelector(
      "[data-browser-annotate]",
    ) as HTMLButtonElement;
    await userEvent.click(annotateBtn);
    await expect.poll(() => document.querySelector("[data-markup-toolbar]")).toBeTruthy();

    const targetPara = frame.contentDocument!.querySelector("#para-pick-target") as HTMLElement;
    targetPara.click();
    await expect
      .poll(
        () =>
          useComposerDraftStore.getState().draftsByThreadId[THREAD_ID]?.browserAnnotations.length ??
          0,
      )
      .toBe(1);
    await expect
      .poll(
        () =>
          frame.contentDocument?.querySelector('[data-moss-marker-layer="true"]')?.children
            .length ?? 0,
      )
      .toBe(1);

    const penBtn = document.querySelector('[data-sketch-tool="pen"]') as HTMLButtonElement;
    await userEvent.click(penBtn);
    await expect
      .poll(() => document.querySelector("[data-markup-toolbar]")?.getAttribute("data-layout"))
      .toBe("full");

    await expect
      .poll(() =>
        document.querySelector('[data-testid="page-app-markup-canvas"] [data-markup-canvas]'),
      )
      .toBeTruthy();
    const canvasHost = document.querySelector(
      '[data-testid="page-app-markup-canvas"] [data-markup-canvas]',
    ) as HTMLElement;
    const canvasRect = canvasHost.getBoundingClientRect();
    const sx = canvasRect.left + 680;
    const sy = canvasRect.top + 190;
    canvasHost.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 1,
        clientX: sx,
        clientY: sy,
        button: 0,
        buttons: 1,
      }),
    );
    canvasHost.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        pointerId: 1,
        clientX: sx + 220,
        clientY: sy + 50,
        buttons: 1,
      }),
    );
    canvasHost.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 1,
        clientX: sx + 220,
        clientY: sy + 50,
      }),
    );

    await expect.element(page.getByRole("button", { name: "撤销" })).toBeVisible();

    await userEvent.keyboard("{Escape}");
    const discardDialog = page.getByRole("alertdialog");
    await expect.element(discardDialog).toBeVisible();
    await userEvent.click(discardDialog.getByRole("button").nth(1));

    // 2. PageCommentsLayer: toggle comments split button, pick element, post with @Moss, open All comments
    const commentsToggle = document.querySelector(
      "[data-page-comments-toggle]",
    ) as HTMLButtonElement;
    expect(commentsToggle).not.toBeNull();
    await userEvent.click(commentsToggle);
    expect(commentsToggle.getAttribute("aria-pressed")).toBe("true");

    const frameLoc = page.frameLocator(page.elementLocator(frame));
    await frameLoc.getByText(/张小敬站在舆图左侧/).click();

    const commentField = page.getByRole("textbox", { name: "Comment" });
    await expect.element(commentField).toBeVisible();
    await userEvent.type(commentField, "@Moss 帮我把这段字号调大一些");
    await expect.element(page.getByText("@Moss", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Post comment" }).click();

    await expect.poll(() => useThreadSendRequestStore.getState().requests.length).toBe(1);
    expect(useThreadSendRequestStore.getState().requests[0]?.message).toContain(
      "帮我把这段字号调大一些",
    );
    await expect.element(page.getByRole("group", { name: "Comment thread" })).toBeVisible();
    await expect.poll(() => document.querySelector("[data-page-comment-pin]")).toBeTruthy();

    await page.getByRole("button", { name: "评论选项" }).click();
    await page.getByRole("menuitem", { name: "全部评论" }).click();
    await expect.element(page.getByRole("dialog", { name: "All comments" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Close comments", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Close comment", exact: true }));
    await userEvent.click(commentsToggle);
    await expect.poll(() => document.querySelector("[data-page-comments-panel]")).toBeNull();

    // 3. Version History & Pin Stable dropdown -> verify Follow Latest + pin v1
    const versionTrigger = page.getByTestId("page-app-version-menu-trigger");
    await versionTrigger.click();
    await expect.element(page.getByTestId("page-app-version-follow-latest")).toBeVisible();
    await expect.element(page.getByTestId("page-app-version-item-1")).toBeVisible();

    await page.getByTestId("page-app-version-item-1").click();
    await expect
      .element(page.getByTestId("page-app-version-pinned-badge"))
      .toHaveTextContent("已锁定");
    expect(mutateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ op: "pin-version", revision: 1 }),
    );
  });

  it("omits duplicate title in embed mode footer when top heading is detected", async () => {
    const readerHtml = buildNovelReaderFixtureHtml(window.location.origin);
    const blobUrl = URL.createObjectURL(
      new Blob([readerHtml], { type: "text/html;charset=utf-8" }),
    );
    createdUrls.push(blobUrl);

    const app = makeApp();
    vi.spyOn(pageAppsClient, "openFrame").mockResolvedValue({
      app,
      revision: 3,
      capabilities: {},
      frameUrl: blobUrl,
      frameOrigin: window.location.origin,
      ownOrigin: true,
      offlineReady: true,
      expiresAt: "2026-11-28T00:00:00.000Z",
      viewer: { id: "owner", name: "我", level: "owner", isOwner: true },
      consent: {},
    });

    const screen = await render(
      <MossLocaleScope locale="zh-CN">
        <TooltipProvider>
          <SidebarProvider open>
            <div className="p-4">
              <AppPageFrame appPageId={READER_APP_ID} mode="embed" height={420} />
            </div>
          </SidebarProvider>
        </TooltipProvider>
      </MossLocaleScope>,
    );

    await expect
      .poll(() => screen.container.querySelector('[data-has-top-heading="true"]'))
      .toBeTruthy();
    const embedFooter = screen.container.querySelector('[data-has-top-heading="true"]')!;
    expect(embedFooter.textContent).not.toContain("静读 · 小说阅读器");
  });
});
