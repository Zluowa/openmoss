// FILE: designAiPrompt.ts
// Purpose: The turn a 设计 sends to the selected Moss agent (让 Moss 修改, a comment sent to Moss,
//          the empty canvas's 让 Moss 来做): the person's words plus what they are looking at —
//          page, visible and selected artboards, selected elements with their words — and the rules.
// Layer: 资料空间 设计 AI
// Why: "this", "these" and "the one on the left" only mean something with the viewer's screen;
//      design tools send this view context with every request for the same reason.

import type { Page } from "@moss/contracts";
import type { DesignCanvas } from "@moss/shared/spaceItems/designCanvas";

export interface DesignAiTurnPrompt {
  readonly request: string;
  readonly context: string;
}

export interface DesignViewContext {
  readonly pageId: string;
  readonly visibleBoardIds: readonly string[];
  readonly selectedBoardIds: readonly string[];
  /** Selected elements: artboard id, element path (`2.0.1`) and the element's label. */
  readonly selectedElements: readonly { boardId: string; path: string; label: string }[];
  /** True while the person has edits not yet saved (the agent reads the saved design). */
  readonly dirty: boolean;
}

function header(page: Page) {
  return `资料空间设计“${page.title}”（pageId: ${page.id}，scopeSpaceId: ${page.scopeSpaceId === null ? "null" : page.scopeSpaceId}，当前版本 expectedRevision: ${page.revision}）`;
}

function formatBoardRef(board: DesignCanvas["boards"][number]): string {
  const blankTag = board.html.trim().length === 0 ? "，空白画板" : "";
  return `“${board.name}”(id: ${board.id}, ${board.w}×${board.h}${blankTag})`;
}

function resolveActivePage(canvas: DesignCanvas, view: DesignViewContext | null) {
  return (
    (view ? canvas.pages.find((entry) => entry.id === view.pageId) : undefined) ?? canvas.pages[0]
  );
}

function resolvePreferredBoardId(
  canvas: DesignCanvas,
  view: DesignViewContext | null,
): string | undefined {
  if (view?.selectedElements.length) return view.selectedElements[0]?.boardId;
  if (view?.selectedBoardIds.length) return view.selectedBoardIds[0];
  if (view?.visibleBoardIds.length) return view.visibleBoardIds[0];
  const activePage = resolveActivePage(canvas, view);
  const pageBoards = activePage
    ? canvas.boards.filter((board) => board.page === activePage.id)
    : canvas.boards;
  const firstBlank = pageBoards.find((board) => board.html.trim().length === 0);
  return firstBlank?.id ?? pageBoards[0]?.id ?? canvas.boards[0]?.id;
}

function describeView(canvas: DesignCanvas, view: DesignViewContext | null): string {
  const activePage = resolveActivePage(canvas, view);
  const name = (id: string) => canvas.boards.find((board) => board.id === id)?.name ?? id;
  const pageBoards = activePage
    ? canvas.boards.filter((board) => board.page === activePage.id)
    : canvas.boards;
  const lines: string[] = [];

  if (activePage) {
    lines.push(`当前画布页面：“${activePage.name}”（page: ${activePage.id}）。`);
  }
  if (pageBoards.length > 0) {
    lines.push(`当前页面现有画板：${pageBoards.slice(0, 20).map(formatBoardRef).join("、")}。`);
  } else {
    lines.push(
      `当前页面尚无画板：请用 moss_design_write_boards 在 page: "${activePage?.id ?? "page-1"}" 上创建画板。`,
    );
  }

  if (!view) return lines.join("\n");

  lines.push(
    `用户视野里的画板：${
      view.visibleBoardIds.length
        ? view.visibleBoardIds
            .slice(0, 20)
            .map((id) => `“${name(id)}”(id: ${id})`)
            .join("、")
        : "（视野里没有画板）"
    }。`,
  );
  if (view.selectedElements.length) {
    lines.push("选中的元素（路径从画板顶层元素起按子元素序号数，用 . 分隔）：");
    for (const element of view.selectedElements.slice(0, 20))
      lines.push(
        `- 画板“${name(element.boardId)}”(id: ${element.boardId}) 路径 ${element.path}：${element.label}`,
      );
  } else if (view.selectedBoardIds.length) {
    lines.push(
      `选中的画板：${view.selectedBoardIds.map((id) => `“${name(id)}”(id: ${id})`).join("、")}。`,
    );
  } else {
    lines.push("没有选中具体内容：按用户当前看到的画板理解“这个”。");
  }
  return lines.join("\n");
}

/** Shared routing rules ensuring agents always write directly into the open Design canvas. */
export function designCanvasRoutingRules(input: {
  readonly pageId: string;
  readonly scopeSpaceId: string | null;
  readonly revision: number;
  readonly activePageId?: string | undefined;
  readonly targetBoardId?: string | undefined;
}): string {
  const scope = input.scopeSpaceId === null ? "null" : `"${input.scopeSpaceId}"`;
  const pageHint = input.activePageId ? `，画板 page 设为 "${input.activePageId}"` : "";
  const boardHint = input.targetBoardId
    ? `优先匹配现有画板 id "${input.targetBoardId}"（需要整体填充或重画时传 replace: true，或同 id 直接更新），需要多屏时再追加画板`
    : "通过 moss_design_write_boards 一次写 1–2 个画板，让用户实时看到画布填满";
  return [
    "强制落画布规则（必须遵守）：",
    `1. 你正在编辑当前打开的 Moss 设计（pageId: "${input.pageId}"，scopeSpaceId: ${scope}，expectedRevision: ${input.revision}${pageHint}）。必须直接调用 moss_design_write_boards 把 HTML/CSS 写入当前设计画布（${boardHint}）。`,
    "2. 严禁在本地工作区、临时目录或 AppData/Cache 目录下创建或写入 index.html、独立 .html 文件或单独网页项目，严禁只提供本地预览/在线建站链接而让设计画板保持空白，也不要另建新的设计项。",
    "3. 只用 moss_design_* 工具操作这份设计（先读 moss_design_guide）；修改已有内容前先用 moss_design_read 读取目标画板（boardIds）和最新 revision，每次写入带上 expectedRevision；遇到冲突（用户刚改过）就重新读取再改。",
    "4. 保留用户手动改过的内容和已安装设计系统的 var(--ds-*) 变量；moss_design_write_boards 同时支持完整 HTML5 文档与 HTML 片段。完成后用一两句中文告诉用户画布上变了什么，不要描述 JSON。",
  ].join("\n");
}

export function designChangePrompt(input: {
  page: Page;
  canvas: DesignCanvas;
  instruction: string;
  view: DesignViewContext | null;
  mode: "change" | "ask";
}): DesignAiTurnPrompt {
  const where = describeView(input.canvas, input.view);
  const activePage = resolveActivePage(input.canvas, input.view);
  const targetBoardId = resolvePreferredBoardId(input.canvas, input.view);
  if (input.mode === "ask")
    return {
      request: input.instruction.trim(),
      context: `用户在${header(input.page)}里提了一个问题。\n${where}\n先用 moss_design_read（pageId: "${input.page.id}"）读取相关画板，然后直接回答，不要修改设计，也不要往本地目录写 index.html。`,
    };
  const rules = designCanvasRoutingRules({
    pageId: input.page.id,
    scopeSpaceId: input.page.scopeSpaceId,
    revision: input.page.revision,
    activePageId: activePage?.id,
    targetBoardId,
  });
  return {
    request: input.instruction.trim(),
    context: `你正在修改${header(input.page)}。\n${where}\n${rules}`,
  };
}

/** 让 Moss 来做: the agent fills an empty design the person just opened. */
export function designGeneratePrompt(input: {
  page: Page;
  prompt: string;
  canvas?: DesignCanvas | undefined;
  view?: DesignViewContext | null | undefined;
}): DesignAiTurnPrompt {
  const where = input.canvas ? `\n${describeView(input.canvas, input.view ?? null)}` : "";
  const activePage = input.canvas ? resolveActivePage(input.canvas, input.view ?? null) : undefined;
  const targetBoardId = input.canvas
    ? resolvePreferredBoardId(input.canvas, input.view ?? null)
    : undefined;
  const rules = designCanvasRoutingRules({
    pageId: input.page.id,
    scopeSpaceId: input.page.scopeSpaceId,
    revision: input.page.revision,
    activePageId: activePage?.id,
    targetBoardId,
  });
  return {
    request: input.prompt.trim(),
    context: `用户在${header(input.page)}里描述了想要的设计，请直接把设计做在当前画布里。${where}\n先读 moss_design_guide，定下尺寸（网页 1280–1440 宽、手机 390×844、海报 1080×1350 等）、画板数量和一套明确的风格；没有指定设计系统就用已安装的（默认 Moss 设计标准）。\n${rules}`,
  };
}

const pendingGeneration = new Map<string, string>();
/** Remembers a 让 Moss 来做 request until the design's editor opens and runs it. */
export function queueDesignGeneration(pageId: string, prompt: string) {
  pendingGeneration.set(pageId, prompt);
}
export function takeDesignGeneration(pageId: string): string | null {
  const prompt = pendingGeneration.get(pageId) ?? null;
  pendingGeneration.delete(pageId);
  return prompt;
}
