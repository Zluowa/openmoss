import { describe, expect, it } from "vitest";

import {
  buildPromptThreadTitleFallback,
  chatThreadIsListed,
  formatCodexChatThreadTitle,
  buildThreadTitleConversationContext,
  GENERIC_CHAT_THREAD_TITLE,
  inferCodexChatThreadTitleKind,
  isGenericChatThreadTitle,
  isStructuredCodexChatThreadTitle,
  isUsableGeneratedThreadTitle,
  sanitizeGeneratedThreadTitle,
  THREAD_TITLE_CONTEXT_MAX_CHARS,
} from "./chatThreads";

describe("chatThreads", () => {
  it("builds a short fallback title without forcing case", () => {
    expect(buildPromptThreadTitleFallback("FIX the BROKEN auth redirect in production now")).toBe(
      "FIX the BROKEN auth redirect in",
    );
  });

  it("falls back to the generic thread title when there is no usable text", () => {
    expect(buildPromptThreadTitleFallback("   \n\t  ")).toBe(GENERIC_CHAT_THREAD_TITLE);
  });

  it("sanitizes generated titles without lowercasing acronyms", () => {
    expect(sanitizeGeneratedThreadTitle('"Folder picker UI ASAP."')).toBe("Folder picker UI ASAP");
  });

  it("uses the first usable title line after reasoning wrappers", () => {
    const raw = [
      "<think>compare several options</think>",
      "```",
      '"Fix OAuth callback race."',
      "```",
    ].join("\n");
    expect(sanitizeGeneratedThreadTitle(raw)).toBe("Fix OAuth callback race");
  });

  it("rejects empty and generic generated titles", () => {
    expect(isUsableGeneratedThreadTitle("New thread")).toBe(false);
    expect(isUsableGeneratedThreadTitle("Conversation")).toBe(false);
    expect(isUsableGeneratedThreadTitle("Thread")).toBe(false);
    expect(isUsableGeneratedThreadTitle("OAuth callback race")).toBe(true);
  });

  it("builds bounded recent conversation context and skips streaming output", () => {
    const messages = [
      { role: "user" as const, text: "old objective" },
      ...Array.from({ length: 12 }, (_, index) => ({
        role: "assistant" as const,
        text: `old response ${index}`,
      })),
      { role: "user" as const, text: `current objective ${"x".repeat(9_000)}` },
      { role: "assistant" as const, text: "partial answer", streaming: true },
      { role: "assistant" as const, text: "finished answer" },
    ];

    const context = buildThreadTitleConversationContext(messages);

    expect(context).toContain("User: current objective");
    expect(context).toContain("Assistant: finished answer");
    expect(context).not.toContain("partial answer");
    expect(context).not.toContain("old objective");
    expect(context!.length).toBeLessThanOrEqual(THREAD_TITLE_CONTEXT_MAX_CHARS);
  });

  it("requires durable user context before generating a title", () => {
    expect(
      buildThreadTitleConversationContext([
        { role: "system", text: "system context" },
        { role: "assistant", text: "assistant only" },
      ]),
    ).toBeNull();
  });

  it("uses durable attachment metadata when a user turn has no text", () => {
    const context = buildThreadTitleConversationContext([
      {
        role: "user",
        text: "",
        attachments: [
          { type: "image", name: "auth-error.png" },
          { type: "file", name: "callback.log" },
        ],
      },
      { role: "assistant", text: "I inspected both attachments." },
    ]);

    expect(context).toContain("User: [image: auth-error.png] [file: callback.log]");
    expect(context).toContain("Assistant: I inspected both attachments.");
  });

  it("retains the latest user objective when long assistant output fills the budget", () => {
    const context = buildThreadTitleConversationContext([
      { role: "user", text: "Keep this current objective" },
      ...Array.from({ length: 11 }, (_, index) => ({
        role: "assistant" as const,
        text: `answer ${index} ${"x".repeat(2_000)}`,
      })),
    ]);

    expect(context).toContain("User: Keep this current objective");
    expect(context!.length).toBeLessThanOrEqual(THREAD_TITLE_CONTEXT_MAX_CHARS);
  });

  it("keeps distinguishing identifiers within the six-word cap", () => {
    expect(sanitizeGeneratedThreadTitle("PR #1234 Conflict Review and more extra")).toBe(
      "PR #1234 Conflict Review and more",
    );
  });

  it("detects the generic chat placeholder title", () => {
    expect(isGenericChatThreadTitle(" New thread ")).toBe(true);
    expect(isGenericChatThreadTitle("Manual rename")).toBe(false);
  });

  it("infers only the supported sidebar categories", () => {
    expect(inferCodexChatThreadTitleKind("修复 renderer 崩溃")).toBe("修复");
    expect(inferCodexChatThreadTitleKind("设计画布右侧工具栏")).toBe("设计");
    expect(inferCodexChatThreadTitleKind("把 provider 接入 Moss")).toBe("功能");
    expect(inferCodexChatThreadTitleKind("完全不含工作语义的标题")).toBe(null);
  });

  it("formats automatic titles from createdAt in Asia/Shanghai", () => {
    expect(
      formatCodexChatThreadTitle({
        createdAt: "2026-09-02T16:30:00.000Z",
        topic: "完善 Moss 画布开发流程",
        source: "完善 Moss 画布开发流程",
      }),
    ).toBe("0903｜优化｜完善 Moss 画布开发流程");
    expect(
      formatCodexChatThreadTitle({
        createdAt: "not-a-date",
        topic: "A clear topic",
        source: "A clear feature request",
      }),
    ).toBe("A clear topic");
  });

  it("does not guess when the category is unclear or add a second prefix", () => {
    expect(
      formatCodexChatThreadTitle({
        createdAt: "2026-09-03T00:00:00.000Z",
        topic: "A neutral title",
      }),
    ).toBe("A neutral title");
    expect(
      formatCodexChatThreadTitle({
        createdAt: "2026-09-03T00:00:00.000Z",
        topic: "0903｜研究｜PR #42 review",
        source: "review",
      }),
    ).toBe("0903｜研究｜PR #42 review");
    expect(isStructuredCodexChatThreadTitle("0903｜研究｜PR #42 review")).toBe(true);
  });
});

describe("chatThreadIsListed", () => {
  it("hides an item panel's warm-up chat until something is sent in it", () => {
    const warmUp = { latestTurn: null, latestUserMessageAt: null, listedAfterFirstSend: true };
    expect(chatThreadIsListed(warmUp)).toBe(false);
    expect(chatThreadIsListed({ ...warmUp, latestUserMessageAt: "2026-11-24T00:00:00Z" })).toBe(
      true,
    );
    expect(chatThreadIsListed({ ...warmUp, latestTurn: { turnId: "t" } })).toBe(true);
  });

  it("lists every other chat with no turn as before (terminal-first, named before sending)", () => {
    expect(chatThreadIsListed({ latestTurn: null, latestUserMessageAt: null })).toBe(true);
    expect(chatThreadIsListed({ latestTurn: null, listedAfterFirstSend: null })).toBe(true);
    expect(chatThreadIsListed({ latestTurn: null, listedAfterFirstSend: false })).toBe(true);
  });

  it("lists a new chat nothing was sent in once its 画布 holds something (WALK-7 N7-1)", () => {
    // Opening 画布 in a new chat creates it marked, like an item panel's warm-up chat.
    const opened = { latestTurn: null, latestUserMessageAt: null, listedAfterFirstSend: true };
    expect(chatThreadIsListed({ ...opened, canvasEditedAt: "2026-11-24T00:00:00Z" })).toBe(true);
    // Opened and closed without drawing: nothing recorded, not listed.
    expect(chatThreadIsListed({ ...opened, canvasEditedAt: null })).toBe(false);
  });

  it("never lists a chat that belongs to a 资料空间 item, sent in or not (L-021)", () => {
    const spaceItem = { pageId: "page-1", kind: "page", scopeSpaceId: null };
    expect(chatThreadIsListed({ latestTurn: null, spaceItem, listedAfterFirstSend: true })).toBe(
      false,
    );
    expect(
      chatThreadIsListed({
        latestTurn: { turnId: "t" },
        latestUserMessageAt: "2026-12-01T00:00:00Z",
        canvasEditedAt: "2026-12-01T00:00:00Z",
        spaceItem,
      }),
    ).toBe(false);
    expect(chatThreadIsListed({ latestTurn: { turnId: "t" }, spaceItem: null })).toBe(true);
  });
});
