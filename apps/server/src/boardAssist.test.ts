// FILE: boardAssist.test.ts
// Purpose: Tests for server board assist validation, streaming, caching, and error handling.

import { PageAppCapabilityError } from "@moss/shared/pageAppCapabilityPlugin";
import { BOARD_ASSIST_INPUT_LIMITS } from "@moss/shared/spaceItems/boardAssist";
import { describe, expect, it } from "vitest";

import {
  BOARD_ASSIST_TIER_MODELS,
  parseBoardAssistModel,
  readBoardAssistBody,
  streamBoardAssist,
  streamBoardAssistViaCli,
} from "./boardAssist";
import type { PageAppAiGateway, PageAppAiGatewayRequest } from "./pages/apps/aiGateway";

const body = {
  board: {
    shapes: [
      { id: "shape:a", type: "note", text: "想法", x: 0, y: 0, w: 200, h: 200, extra: "dropped" },
      { id: "shape:bad", type: "note", x: "0" },
    ],
    truncated: false,
  },
  ask: { text: "@Moss 在这里加一个时间线", via: "comment", pin: { x: 10, y: 20 }, secret: "x" },
  expectedBoard: { pageId: "board-1", scopeSpaceId: null, canvasProjectKey: "proj-1" },
};

async function collect(gateway: PageAppAiGateway) {
  const input = readBoardAssistBody(body)!;
  const events = [];
  for await (const event of streamBoardAssist(gateway, input, new AbortController().signal)) {
    events.push(event);
  }
  return events;
}

describe("board assist server", () => {
  it("sanitizes input fields and drops extra properties", () => {
    const input = readBoardAssistBody(body)!;
    expect(input.board.shapes).toEqual([
      { id: "shape:a", type: "note", text: "想法", x: 0, y: 0, w: 200, h: 200 },
    ]);
    expect(input.ask).toEqual({ text: body.ask.text, via: "comment", pin: { x: 10, y: 20 } });
    expect(input.expectedBoard).toEqual(body.expectedBoard);
    expect(readBoardAssistBody({ ask: { text: "", via: "comment" } })).toBeNull();
    expect(readBoardAssistBody({ ask: { text: "hi", via: "chat" } })).toBeNull();

    const rich = readBoardAssistBody({
      board: { shapes: [], truncated: false },
      ask: {
        text: "画个小狗",
        via: "comment",
        pin: { x: 100, y: 200, w: 400, h: 500, kind: "region" },
        capabilities: ["drawing", "relativePlace", "unknown-cap", "drawing"],
        theme: "dark",
      },
    })!;
    expect(rich.ask).toEqual({
      text: "画个小狗",
      via: "comment",
      pin: { x: 100, y: 200, w: 400, h: 500, kind: "region" },
      capabilities: ["drawing", "relativePlace"],
      theme: "dark",
    });
  });

  it("streams model text deltas with the computed tier", async () => {
    let asked: unknown;
    const gateway: PageAppAiGateway = {
      async *ask(request) {
        asked = request;
        yield { type: "text", delta: '{"op":"addNote","text":"一"}\n' };
        yield { type: "done", text: "", model: "moss-stub-model" };
      },
    };
    const events = await collect(gateway);
    expect(events).toEqual([
      { type: "start", tier: "default" },
      { type: "text", delta: '{"op":"addNote","text":"一"}\n' },
      { type: "done", model: "moss-stub-model" },
    ]);
    expect((asked as { tier: string; system: string }).tier).toBe("default");
    expect((asked as { system: string }).system).toContain('{"say":"…"}');
  });

  it("converts capability failures into plain localized SSE error events", async () => {
    const gateway: PageAppAiGateway = {
      // eslint-disable-next-line require-yield -- failure occurs before emitting deltas
      async *ask() {
        throw new PageAppCapabilityError("quota_exceeded", "Your Moss credits are used up.");
      },
    };
    const events = await collect(gateway);
    expect(events.at(-1)).toEqual({
      type: "error",
      code: "quota_exceeded",
      message: "Moss 额度用完了，充值后再试。",
    });
  });

  it("parses configured board assist model selections", () => {
    expect(parseBoardAssistModel("auto")).toBeNull();
    expect(parseBoardAssistModel(undefined)).toBeNull();
    expect(parseBoardAssistModel("claudeAgent:claudeAgent:claude-haiku-4-5")).toEqual({
      provider: "claudeAgent",
      instanceId: "claudeAgent",
      model: "claude-haiku-4-5",
    });
  });

  it("streams CLI-based board edits cleanly", async () => {
    const input = readBoardAssistBody(body)!;
    let capturedPrompt = "";
    const events = [];
    for await (const event of streamBoardAssistViaCli(
      input,
      { provider: "codex", instanceId: "codex", model: "gpt-5.6-mini" } as never,
      async (prompt) => {
        capturedPrompt = prompt;
        return { lines: '{"op":"addNote","text":"一"}\n{"say":"好了"}' };
      },
    )) {
      events.push(event);
    }
    expect(capturedPrompt).toContain("The comment: @Moss 在这里加一个时间线");
    expect(events).toEqual([
      { type: "start", tier: "cli" },
      { type: "text", delta: '{"op":"addNote","text":"一"}\n{"say":"好了"}\n' },
      { type: "done", model: "codex/gpt-5.6-mini" },
    ]);
  });

  it("validates tierOverride, new capabilities, issues, history, 40KB attachments, images, and correction", () => {
    const rich = readBoardAssistBody({
      board: {
        shapes: [
          { id: "shape:img1", type: "image", x: 0, y: 0, w: 300, h: 200, picture: 1 },
          { id: "shape:img2", type: "image", x: 0, y: 0, w: 300, h: 200, picture: 99 },
        ],
        truncated: false,
      },
      ask: {
        text: "根据附件和图片整理流程",
        via: "composer",
        tierOverride: "complex",
        capabilities: [
          "drawing",
          "relativePlace",
          "table",
          "pen",
          "offer",
          "show",
          "handoff",
          "undo",
          "bogus",
        ],
        issues: [
          { kind: "words_covered", ids: ["shape:a"], detail: "blocked" },
          { kind: "unknown_kind", ids: ["shape:b"] },
        ],
        history: Array.from({ length: 10 }, (_, idx) => ({
          said: `ask ${idx}`,
          did: `did ${idx}`,
          ...(idx === 9 ? { undone: true } : {}),
        })),
        attachments: [
          { name: "a.md", text: "A".repeat(30_000) },
          { name: "b.md", text: "B".repeat(20_000) },
        ],
        images: [
          { shapeId: "shape:img1", mimeType: "image/jpeg", dataBase64: "AQID" },
          { shapeId: "shape:bad", mimeType: "image/gif", dataBase64: "AQID" },
          { shapeId: "shape:bad2", mimeType: "image/png", dataBase64: "not valid!!" },
        ],
        correction: {
          issues: [{ kind: "overlap", ids: ["shape:a", "k1"], detail: "overlap" }],
          placed: [{ id: "k1", x: 10, y: 20, w: 180, h: 90, text: "节点" }],
        },
      },
    })!;

    expect(rich.board.shapes[0]?.picture).toBe(1);
    expect(rich.board.shapes[1]?.picture).toBeUndefined();
    expect(rich.ask.tierOverride).toBe("complex");
    expect(rich.ask.capabilities).toEqual([
      "drawing",
      "relativePlace",
      "table",
      "pen",
      "offer",
      "show",
      "handoff",
      "undo",
    ]);
    expect(rich.ask.issues).toEqual([
      { kind: "words_covered", ids: ["shape:a"], detail: "blocked" },
    ]);
    expect(rich.ask.history).toHaveLength(8);
    expect(rich.ask.history?.[0]?.said).toBe("ask 2");
    expect(rich.ask.history?.[7]?.undone).toBe(true);
    expect(rich.ask.attachments?.[0]?.text).toHaveLength(30_000);
    expect(rich.ask.attachments?.[1]?.text).toHaveLength(40 * 1024 - 30_000);
    expect(rich.ask.images).toEqual([
      { shapeId: "shape:img1", mimeType: "image/jpeg", dataBase64: "AQID" },
    ]);
    expect(rich.ask.correction).toEqual({
      issues: [{ kind: "overlap", ids: ["shape:a", "k1"], detail: "overlap" }],
      placed: [{ id: "k1", x: 10, y: 20, w: 180, h: 90, text: "节点" }],
    });
  });

  it("forwards vision images and tierOverride to the AI gateway and keeps tier model lists separated", async () => {
    expect(BOARD_ASSIST_TIER_MODELS.default).not.toContain("glm-5.3-flash");
    expect(BOARD_ASSIST_TIER_MODELS.complex).not.toContain("glm-5.3-flash");

    let captured: PageAppAiGatewayRequest | undefined;
    const gateway: PageAppAiGateway = {
      async *ask(request) {
        captured = request;
        yield { type: "text", delta: '{"say":"已识别图片"}\n' };
        yield { type: "done", text: "", model: "kimi-k3" };
      },
    };
    const parsed = readBoardAssistBody({
      board: {
        shapes: [{ id: "shape:img1", type: "image", x: 0, y: 0, w: 300, h: 200, picture: 1 }],
        truncated: false,
      },
      ask: {
        text: "总结图片内容",
        via: "comment",
        tierOverride: "complex",
        images: [{ shapeId: "shape:img1", mimeType: "image/webp", dataBase64: "UklGRg==" }],
      },
    })!;
    const events = [];
    for await (const event of streamBoardAssist(gateway, parsed, new AbortController().signal)) {
      events.push(event);
    }
    expect(events[0]).toEqual({ type: "start", tier: "complex" });
    expect(captured?.tier).toBe("complex");
    expect(captured?.images).toEqual([{ mimeType: "image/webp", dataBase64: "UklGRg==" }]);
  });

  it("supports custom tierOverride and html capability prompt instructions", async () => {
    let capturedPrompt = "";
    const parsed = readBoardAssistBody({
      board: {
        shapes: [
          {
            id: "shape:h1",
            type: "moss-html",
            text: "实时看板",
            html: "<!doctype html><html><body><h1>Spring Menu</h1></body></html>",
            x: 0,
            y: 0,
            w: 800,
            h: 500,
          },
        ],
        truncated: false,
      },
      ask: {
        text: "创建一个可交互 HTML demo",
        via: "composer",
        tierOverride: "custom",
        capabilities: ["html", "updateHtml", "drawing", "relativePlace"],
      },
    })!;
    expect(parsed.ask.tierOverride).toBe("custom");
    expect(parsed.ask.capabilities).toEqual(["html", "updateHtml", "drawing", "relativePlace"]);
    expect(parsed.board.shapes[0]?.html).toContain("Spring Menu");

    const events = [];
    for await (const event of streamBoardAssistViaCli(
      parsed,
      { provider: "codex", model: "gpt-5.3-codex" },
      async (prompt) => {
        capturedPrompt = prompt;
        return {
          lines:
            '{"op":"updateHtml","id":"shape:h1","title":"Demo","html":"<h1>Hi</h1>"}\n{"say":"已生成"}\n',
        };
      },
    )) {
      events.push(event);
    }
    expect(capturedPrompt).toContain("addHtml");
    expect(capturedPrompt).toContain("updateHtml");
    expect(capturedPrompt).toContain("Spring Menu");
    expect(capturedPrompt).toContain("NATIVELY renders live interactive HTML");
    expect(events).toEqual([
      { type: "start", tier: "cli" },
      {
        type: "text",
        delta:
          '{"op":"updateHtml","id":"shape:h1","title":"Demo","html":"<h1>Hi</h1>"}\n{"say":"已生成"}\n',
      },
      { type: "done", model: "codex/gpt-5.3-codex" },
    ]);
  });

  it("preserves bounded html on pinned/selected moss-html shapes, accepts threadMessages, and gates update vs updateHtml on capabilities", async () => {
    const oversizedHtml = `<!doctype html><html><body style="background:#0f172a">${"x".repeat(BOARD_ASSIST_INPUT_LIMITS.htmlSummaryChars + 2_000)}</body></html>`;
    const basePayload = {
      board: {
        shapes: [
          {
            id: "shape:h1",
            type: "moss-html",
            text: "前端小队仪表盘",
            title: "前端小队仪表盘",
            html: oversizedHtml,
            bg: "#0f172a",
            radius: 16,
            x: 120,
            y: 100,
            w: 640,
            h: 800,
          },
          {
            id: "shape:h-other",
            type: "moss-html",
            title: "远处另一个组件",
            html: "<div>should not consume budget when outside pin/selection</div>",
            x: 2_000,
            y: 2_000,
            w: 400,
            h: 300,
          },
          {
            id: "shape:note1",
            type: "note",
            text: "普通便签",
            html: "<script>dropped</script>",
            x: 140,
            y: 120,
            w: 200,
            h: 200,
          },
        ],
        truncated: false,
      },
      ask: {
        text: "换一个苹果风格黑白高级配色",
        via: "comment",
        pin: { x: 100, y: 80, w: 680, h: 840, kind: "region" },
        selected: ["shape:h1"],
        capabilities: ["html", "drawing", "relativePlace"],
        threadMessages: [
          { role: "user", content: "@Moss 在这里画一个前端小组件" },
          { role: "assistant", content: "画好了一个可交互的前端小组件。" },
        ],
      },
    };
    const parsedLegacy = readBoardAssistBody(basePayload)!;

    expect(parsedLegacy.board.shapes[0]?.title).toBe("前端小队仪表盘");
    expect(parsedLegacy.board.shapes[0]?.bg).toBe("#0f172a");
    expect(parsedLegacy.board.shapes[0]?.radius).toBe(16);
    expect(parsedLegacy.board.shapes[0]?.html?.length).toBe(
      BOARD_ASSIST_INPUT_LIMITS.htmlSummaryChars,
    );
    expect(parsedLegacy.board.shapes[1]?.html).toBeUndefined();
    expect(parsedLegacy.board.shapes[2]?.html).toBeUndefined();
    expect(parsedLegacy.ask.thread).toEqual([
      { from: "person", text: "@Moss 在这里画一个前端小组件" },
      { from: "moss", text: "画好了一个可交互的前端小组件。" },
    ]);

    let capturedLegacy: PageAppAiGatewayRequest | undefined;
    const legacyGateway: PageAppAiGateway = {
      async *ask(request) {
        capturedLegacy = request;
        yield {
          type: "text",
          delta:
            '{"op":"update","id":"shape:h1","title":"前端小队仪表盘","html":"<!doctype html><html><body style=\\"background:#fff;color:#111\\">Apple Monochrome</body></html>","bg":"#ffffff"}\n',
        };
        yield { type: "text", delta: '{"say":"已更新为苹果风格黑白高级配色。"}\n' };
        yield { type: "done", text: "", model: "claude-sonnet-4-6" };
      },
    };
    const legacyEvents = [];
    for await (const event of streamBoardAssist(
      legacyGateway,
      parsedLegacy,
      new AbortController().signal,
    )) {
      legacyEvents.push(event);
    }

    // 24KB existing HTML escalates to complex tier (12k tokens) so full HTML rewrites never truncate mid-line.
    // Pinned canvas advertising only "html" receives in-place "update" rules and never "updateHtml".
    expect(legacyEvents[0]).toEqual({ type: "start", tier: "complex" });
    expect(capturedLegacy?.maxTokens).toBe(12_000);
    expect(capturedLegacy?.system).toContain(
      '{"op":"update","id":"<shape id>","html":"…","title":"…","bg":"…","radius":…}',
    );
    expect(capturedLegacy?.system).not.toContain("updateHtml");
    expect(capturedLegacy?.input).not.toContain("updateHtml");
    expect(capturedLegacy?.input).toContain("shape:h1");
    expect(capturedLegacy?.input).toContain("background:#0f172a");
    expect(capturedLegacy?.input).toContain("Person: @Moss 在这里画一个前端小组件");
    expect(legacyEvents[1]).toEqual({
      type: "text",
      delta:
        '{"op":"update","id":"shape:h1","title":"前端小队仪表盘","html":"<!doctype html><html><body style=\\"background:#fff;color:#111\\">Apple Monochrome</body></html>","bg":"#ffffff"}\n',
    });
    expect(legacyEvents[2]).toEqual({
      type: "text",
      delta: '{"say":"已更新为苹果风格黑白高级配色。"}\n',
    });
    expect(legacyEvents[3]).toEqual({ type: "done", model: "claude-sonnet-4-6" });

    // Client advertising "updateHtml" gets dedicated updateHtml instructions end-to-end.
    const parsedUpgraded = readBoardAssistBody({
      ...basePayload,
      ask: {
        ...basePayload.ask,
        capabilities: ["html", "updateHtml", "drawing", "relativePlace"],
      },
    })!;
    expect(parsedUpgraded.ask.capabilities).toEqual([
      "html",
      "updateHtml",
      "drawing",
      "relativePlace",
    ]);
    let capturedUpgraded: PageAppAiGatewayRequest | undefined;
    const upgradedGateway: PageAppAiGateway = {
      async *ask(request) {
        capturedUpgraded = request;
        yield {
          type: "text",
          delta:
            '{"op":"updateHtml","id":"shape:h1","title":"前端小队仪表盘","html":"<!doctype html><html><body style=\\"background:#fff;color:#111\\">Apple Monochrome</body></html>","bg":"#ffffff"}\n',
        };
        yield { type: "text", delta: '{"say":"已更新为苹果风格黑白高级配色。"}\n' };
        yield { type: "done", text: "", model: "claude-sonnet-4-6" };
      },
    };
    const upgradedEvents = [];
    for await (const event of streamBoardAssist(
      upgradedGateway,
      parsedUpgraded,
      new AbortController().signal,
    )) {
      upgradedEvents.push(event);
    }
    expect(upgradedEvents[0]).toEqual({ type: "start", tier: "complex" });
    expect(capturedUpgraded?.system).toContain('"op":"updateHtml"');
    expect(capturedUpgraded?.input).toContain('"op":"updateHtml"');
  });
});
