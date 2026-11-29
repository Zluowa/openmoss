// FILE: designAiPrompt.test.ts
// Purpose: Unit tests for Design AI prompt builders verifying exact pageId, active page,
//          artboard targeting, and mandatory moss_design_write_boards canvas routing rules.

import type { Page } from "@moss/contracts";
import { createDesignCanvas, type DesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import { describe, expect, it } from "vitest";

import {
  designCanvasRoutingRules,
  designChangePrompt,
  designGeneratePrompt,
  queueDesignGeneration,
  takeDesignGeneration,
} from "./designAiPrompt";

function makePage(overrides: Partial<Page> = {}): Page {
  return {
    id: "page-design-tea-1" as Page["id"],
    title: "未命名设计",
    scopeSpaceId: null,
    spaceId: null,
    parentPageId: null,
    kind: "design",
    revision: 3,
    createdAt: "2026-11-28T00:00:00.000Z",
    updatedAt: "2026-11-28T00:00:00.000Z",
    trashedAt: null,
    ...overrides,
  } as Page;
}

function makeCanvasWithBlankBoard(): DesignCanvas {
  const base = createDesignCanvas();
  return {
    ...base,
    pages: [{ id: "page-1", name: "页面 1" }],
    boards: [
      {
        id: "board-1",
        name: "画板 1",
        page: "page-1",
        x: 0,
        y: 0,
        w: 1280,
        h: 800,
        html: "",
      },
    ],
  };
}

describe("designAiPrompt", () => {
  it("routes design change prompts directly to moss_design_write_boards with exact pageId, active page, and artboard id", () => {
    const page = makePage();
    const canvas = makeCanvasWithBlankBoard();
    const built = designChangePrompt({
      page,
      canvas,
      instruction: "  做一个茶叶网站  ",
      view: {
        pageId: "page-1",
        visibleBoardIds: ["board-1"],
        selectedBoardIds: ["board-1"],
        selectedElements: [],
        dirty: false,
      },
      mode: "change",
    });

    expect(built.request).toBe("做一个茶叶网站");
    expect(built.context).toContain('pageId: "page-design-tea-1"');
    expect(built.context).toContain("scopeSpaceId: null");
    expect(built.context).toContain("expectedRevision: 3");
    expect(built.context).toContain("当前画布页面：“页面 1”（page: page-1）");
    expect(built.context).toContain("“画板 1”(id: board-1, 1280×800，空白画板)");
    expect(built.context).toContain("moss_design_write_boards");
    expect(built.context).toContain('优先匹配现有画板 id "board-1"');
    expect(built.context).toContain("replace: true");
    expect(built.context).toContain(
      "严禁在本地工作区、临时目录或 AppData/Cache 目录下创建或写入 index.html",
    );
  });

  it("includes selected element paths and keeps ask mode read-only without disk writes", () => {
    const page = makePage({ title: "茶志官网", revision: 5 });
    const canvas = makeCanvasWithBlankBoard();

    const elemTurn = designChangePrompt({
      page,
      canvas,
      instruction: "把主标题改成深墨绿",
      view: {
        pageId: "page-1",
        visibleBoardIds: ["board-1"],
        selectedBoardIds: [],
        selectedElements: [{ boardId: "board-1", path: "0.1", label: "主标题" }],
        dirty: false,
      },
      mode: "change",
    });
    expect(elemTurn.context).toContain("画板“画板 1”(id: board-1) 路径 0.1：主标题");
    expect(elemTurn.context).toContain('优先匹配现有画板 id "board-1"');

    const askTurn = designChangePrompt({
      page,
      canvas,
      instruction: "当前页面用了哪些颜色？",
      view: {
        pageId: "page-1",
        visibleBoardIds: ["board-1"],
        selectedBoardIds: ["board-1"],
        selectedElements: [],
        dirty: false,
      },
      mode: "ask",
    });
    expect(askTurn.context).toContain('moss_design_read（pageId: "page-design-tea-1"）');
    expect(askTurn.context).toContain("不要修改设计");
    expect(askTurn.context).toContain("不要往本地目录写 index.html");
  });

  it("enforces mandatory canvas write rules in designGeneratePrompt (with and without canvas/view) and designCanvasRoutingRules", () => {
    const page = makePage({ scopeSpaceId: "space-brand" as Page["scopeSpaceId"], revision: 1 });
    const canvas = makeCanvasWithBlankBoard();

    const withCanvasAndView = designGeneratePrompt({
      page,
      prompt: "做一个茶叶网站",
      canvas,
      view: {
        pageId: "page-1",
        visibleBoardIds: ["board-1"],
        selectedBoardIds: [],
        selectedElements: [],
        dirty: false,
      },
    });
    expect(withCanvasAndView.request).toBe("做一个茶叶网站");
    expect(withCanvasAndView.context).toContain('pageId: "page-design-tea-1"');
    expect(withCanvasAndView.context).toContain('scopeSpaceId: "space-brand"');
    expect(withCanvasAndView.context).toContain("当前画布页面：“页面 1”（page: page-1）");
    expect(withCanvasAndView.context).toContain("“画板 1”(id: board-1, 1280×800，空白画板)");
    expect(withCanvasAndView.context).toContain('画板 page 设为 "page-1"');
    expect(withCanvasAndView.context).toContain('优先匹配现有画板 id "board-1"');
    expect(withCanvasAndView.context).toContain("moss_design_write_boards");
    expect(withCanvasAndView.context).toContain(
      "严禁在本地工作区、临时目录或 AppData/Cache 目录下创建或写入 index.html",
    );

    const withoutCanvas = designGeneratePrompt({
      page,
      prompt: "做一个茶叶网站",
    });
    expect(withoutCanvas.request).toBe("做一个茶叶网站");
    expect(withoutCanvas.context).toContain('pageId: "page-design-tea-1"');
    expect(withoutCanvas.context).toContain('scopeSpaceId: "space-brand"');
    expect(withoutCanvas.context).toContain("expectedRevision: 1");
    expect(withoutCanvas.context).toContain("moss_design_write_boards");
    expect(withoutCanvas.context).not.toContain("优先匹配现有画板");
    expect(withoutCanvas.context).toContain(
      "严禁在本地工作区、临时目录或 AppData/Cache 目录下创建或写入 index.html",
    );

    const standaloneRules = designCanvasRoutingRules({
      pageId: "design-2",
      scopeSpaceId: null,
      revision: 2,
    });
    expect(standaloneRules).toContain('pageId: "design-2"');
    expect(standaloneRules).toContain("moss_design_write_boards");
    expect(standaloneRules).toContain("index.html");
  });

  it("queues and consumes one-shot design generation prompts cleanly", () => {
    queueDesignGeneration("design-q1", "做一个茶叶网站");
    expect(takeDesignGeneration("design-q1")).toBe("做一个茶叶网站");
    expect(takeDesignGeneration("design-q1")).toBeNull();
  });
});
