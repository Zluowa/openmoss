// FILE: designCanvasMigration.test.ts
// Purpose: Verifies lossless, idempotent migration & round-trip merging between `DesignCanvas`
//          and the unified `MossCanvasWebSurface` sync protocol, including backup revision retention.
// Layer: Web unit tests

import { DESIGN_LIMITS, parseDesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import { findDesignTemplate } from "@moss/shared/spaceItems/designTemplates";
import { describe, expect, it } from "vitest";

import {
  ensureDesignCanvasMigrationMeta,
  mergeUnifiedDesignSnapshot,
  toUnifiedDesignSyncPayload,
  type UnifiedDesignSnapshot,
} from "./designCanvasMigration";

describe("designCanvasMigration", () => {
  it("attaches canvasMigration with backupRevision idempotently and never overwrites an existing backup", () => {
    const template = findDesignTemplate("builtin:design-phone-app")!;
    const base = parseDesignCanvas(template.canvas);

    const first = ensureDesignCanvasMigrationMeta(
      base,
      "page-design-42",
      7,
      () => "2026-11-29T12:00:00.000Z",
    );
    expect(first.migratedNow).toBe(true);
    expect(first.canvas.canvasMigration).toEqual({
      version: 1,
      canvasProjectKey: "space-design-page-design-42",
      backupRevision: 7,
      migratedAt: "2026-11-29T12:00:00.000Z",
    });

    // Re-running on a later revision keeps original backupRevision 7 intact.
    const second = ensureDesignCanvasMigrationMeta(
      parseDesignCanvas(JSON.stringify(first.canvas)),
      "page-design-42",
      12,
      () => "2026-11-30T00:00:00.000Z",
    );
    expect(second.migratedNow).toBe(false);
    expect(second.canvas.canvasMigration?.backupRevision).toBe(7);

    // Duplicated or template-created design carrying another page's canvasProjectKey MUST re-bind!
    const duplicated = ensureDesignCanvasMigrationMeta(
      parseDesignCanvas(JSON.stringify(first.canvas)),
      "page-design-copy-99",
      1,
      () => "2026-11-30T01:00:00.000Z",
    );
    expect(duplicated.migratedNow).toBe(true);
    expect(duplicated.canvas.canvasMigration).toEqual({
      version: 1,
      canvasProjectKey: "space-design-page-design-copy-99",
      backupRevision: 1,
      migratedAt: "2026-11-30T01:00:00.000Z",
    });
  });

  it("projects DesignCanvas to unified canvas sync payload and merges edits back losslessly", () => {
    const template = findDesignTemplate("builtin:design-phone-app")!;
    const original = parseDesignCanvas({
      ...template.canvas,
      boards: template.canvas.boards.map((b, idx) =>
        idx === 0
          ? {
              ...b,
              tweaks: [{ name: "accent", label: "主色", editor: "color", default: "#856E5D" }],
              tweakValues: { accent: "#257DE0" },
              print: "flow",
              paper: "a4",
            }
          : b,
      ),
      notes: [
        { id: "n1", page: "page-1", kind: "sticky", x: 10, y: 20, text: "便签", color: "yellow" },
        {
          id: "l1",
          page: "page-1",
          kind: "link",
          x: 40,
          y: 500,
          text: "关联页面",
          href: "https://example.com",
        },
      ],
    });
    const migrated = ensureDesignCanvasMigrationMeta(original, "page-9", 3).canvas;
    const sync = toUnifiedDesignSyncPayload(migrated);

    expect(sync.defaultKits).toEqual(["design"]);
    expect(sync.systemCss).toContain("--ds-");
    expect(sync.boards).toHaveLength(3);
    expect(sync.boards[0]?.tweakCss).toContain("--tweak-accent: #257DE0;");

    const edited = mergeUnifiedDesignSnapshot(migrated, {
      pages: [...sync.pages, { id: "page-2", name: "页面 2" }],
      boards: [
        {
          ...sync.boards[0]!,
          name: "新版首页",
          html: "<div><h1>新版首页</h1></div>",
        },
        ...sync.boards.slice(1),
      ],
      notes: [
        { id: "n1", page: "page-1", kind: "sticky", x: 120, y: 80, text: "已更新", color: "blue" },
      ],
    });

    expect(edited.pages).toHaveLength(2);
    expect(edited.boards[0]?.name).toBe("新版首页");
    expect(edited.boards[0]?.html).toBe("<div><h1>新版首页</h1></div>");
    // Preserves tweaks, system, backupRevision, and link notes losslessly!
    expect(edited.boards[0]?.tweaks).toEqual(migrated.boards[0]?.tweaks);
    expect(edited.boards[0]?.tweakValues).toEqual({ accent: "#257DE0" });
    expect(edited.system?.source).toBe(migrated.system?.source);
    expect(edited.canvasMigration?.backupRevision).toBe(3);
    expect(edited.notes.find((n) => n.id === "n1")).toMatchObject({
      text: "已更新",
      color: "blue",
      x: 120,
      y: 80,
    });
    expect(edited.notes.find((n) => n.id === "l1")?.href).toBe("https://example.com");
  });

  it("allows clearing radius/print/guides while preserving tweaks, note.bold, and non-duplicating link subtitle", () => {
    const original = parseDesignCanvas({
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
          html: "<div><h1>Hello</h1></div>",
          radius: 16,
          print: "flow",
          paper: "a4",
          guides: [{ kind: "columns", count: 12, gutter: 16, margin: 24 }],
          tweaks: [{ name: "accent", label: "主色", editor: "color", default: "#111" }],
          tweakValues: { accent: "#257DE0" },
        },
      ],
      notes: [
        {
          id: "sticky-bold",
          page: "page-1",
          kind: "sticky",
          x: 10,
          y: 20,
          text: "重点便签",
          color: "yellow",
          bold: true,
        },
        {
          id: "title-bold",
          page: "page-1",
          kind: "title",
          x: 0,
          y: -80,
          text: "标题栏",
          bold: true,
        },
        {
          id: "link-1",
          page: "page-1",
          kind: "link",
          x: 50,
          y: 900,
          text: "需求文档",
          subtitle: "Q4 迭代",
          href: "https://example.com/spec",
        },
      ],
      system: null,
    });
    const migrated = ensureDesignCanvasMigrationMeta(original, "page-clear-test", 2).canvas;
    const sync = toUnifiedDesignSyncPayload(migrated);
    expect(sync.notes.find((n) => n.id === "sticky-bold")?.bold).toBe(true);
    expect(sync.notes.find((n) => n.id === "title-bold")?.bold).toBe(true);

    // 1. Explicitly clear radius -> 0, print -> "fixed", guides -> []
    const clearedExplicit = mergeUnifiedDesignSnapshot(migrated, {
      pages: sync.pages,
      boards: [
        {
          ...sync.boards[0]!,
          radius: 0,
          print: "fixed",
          guides: [],
        },
      ],
      notes: [
        // Bridge omitting bold on sticky/title must preserve prev.bold.
        { id: "sticky-bold", page: "page-1", kind: "sticky", x: 15, y: 25, text: "重点便签已改" },
        { id: "title-bold", page: "page-1", kind: "title", x: 0, y: -80, text: "标题栏已改" },
        // Bridge emitting `${text}\n${subtitle}` must NOT duplicate `\n${subtitle}` into `text`.
        {
          id: "link-1",
          page: "page-1",
          kind: "link",
          x: 60,
          y: 910,
          text: "需求文档\nQ4 迭代",
          subtitle: "Q4 迭代",
        },
      ],
    });
    expect(clearedExplicit.boards[0]?.radius).toBeUndefined();
    expect(clearedExplicit.boards[0]?.print).toBeUndefined();
    expect(clearedExplicit.boards[0]?.guides).toBeUndefined();
    expect(clearedExplicit.boards[0]?.tweaks).toEqual(original.boards[0]?.tweaks);
    expect(clearedExplicit.boards[0]?.tweakValues).toEqual({ accent: "#257DE0" });
    expect(clearedExplicit.notes.find((n) => n.id === "sticky-bold")?.bold).toBe(true);
    expect(clearedExplicit.notes.find((n) => n.id === "title-bold")?.bold).toBe(true);
    expect(clearedExplicit.notes.find((n) => n.id === "link-1")).toMatchObject({
      text: "需求文档",
      subtitle: "Q4 迭代",
      href: "https://example.com/spec",
      x: 60,
      y: 910,
    });

    // 2. Repeated round-trip of link subtitle still never duplicates!
    const roundTrip2 = mergeUnifiedDesignSnapshot(clearedExplicit, {
      pages: sync.pages,
      boards: [
        {
          id: "hero",
          name: "首屏",
          page: "page-1",
          x: 0,
          y: 0,
          w: 1280,
          h: 800,
          html: "<div><h1>Hello</h1></div>",
        },
      ],
      notes: [
        {
          id: "link-1",
          page: "page-1",
          kind: "link",
          x: 60,
          y: 910,
          text: "需求文档\nQ4 迭代",
          subtitle: "Q4 迭代",
        },
      ],
    });
    expect(roundTrip2.notes.find((n) => n.id === "link-1")).toMatchObject({
      text: "需求文档",
      subtitle: "Q4 迭代",
    });

    // 3. Omitting radius/print/guides (as open-hoola-canvas bridge does when cleared) also clears them!
    const clearedOmitted = mergeUnifiedDesignSnapshot(migrated, {
      pages: sync.pages,
      boards: [
        {
          id: "hero",
          name: "首屏",
          page: "page-1",
          x: 0,
          y: 0,
          w: 1280,
          h: 800,
          html: "<div><h1>Hello</h1></div>",
        },
      ],
      notes: [],
    });
    expect(clearedOmitted.boards[0]?.radius).toBeUndefined();
    expect(clearedOmitted.boards[0]?.print).toBeUndefined();
    expect(clearedOmitted.boards[0]?.guides).toBeUndefined();
  });

  it("defensively guards non-array fields, deduplicates sanitized page IDs, clamps non-finite coords and DESIGN_LIMITS without throwing", () => {
    const base = parseDesignCanvas({
      version: 1,
      pages: [{ id: "page-1", name: "页面 1" }],
      boards: [
        {
          id: "b1",
          name: "画板 1",
          page: "page-1",
          x: 100,
          y: 200,
          w: 400,
          h: 300,
          html: "<p>ok</p>",
        },
      ],
      notes: [],
      system: null,
    });

    // Missing/non-array notes + colliding sanitized page IDs + non-finite coords + oversized HTML
    const messySnapshot = {
      pages: [
        { id: "page 1", name: "第一页" },
        { id: "page!1", name: "第二页" },
        ...Array.from({ length: DESIGN_LIMITS.pages + 10 }, (_, i) => ({
          id: `extra-${i}`,
          name: `页 ${i}`,
        })),
      ],
      boards: [
        {
          id: "b1",
          name: "画板 1",
          page: "page!1",
          x: Number.NaN,
          y: Number.POSITIVE_INFINITY,
          w: Number.NaN,
          h: Number.NEGATIVE_INFINITY,
          html: "x".repeat(DESIGN_LIMITS.boardHtml + 500),
          guides: [{ id: "g1", kind: "grid" as const, size: Number.NaN }],
        },
        ...Array.from({ length: DESIGN_LIMITS.boards + 25 }, (_, i) => ({
          id: `board-${i}`,
          name: `B${i}`,
          page: "page 1",
          x: i * 10,
          y: 0,
          w: 200,
          h: 200,
          html: "<div/>",
        })),
      ],
      notes: undefined as unknown as UnifiedDesignSnapshot["notes"],
    };

    const merged = mergeUnifiedDesignSnapshot(base, messySnapshot);
    expect(merged.pages).toHaveLength(DESIGN_LIMITS.pages);
    expect(new Set(merged.pages.map((p) => p.id)).size).toBe(DESIGN_LIMITS.pages);
    expect(merged.boards).toHaveLength(DESIGN_LIMITS.boards);
    expect(merged.boards[0]?.page).toBe(merged.pages[1]?.id);
    expect(merged.boards[0]?.x).toBe(100);
    expect(merged.boards[0]?.y).toBe(200);
    expect(merged.boards[0]?.w).toBe(400);
    expect(merged.boards[0]?.h).toBe(300);
    expect(merged.boards[0]?.html.length).toBe(DESIGN_LIMITS.boardHtml);
    expect(merged.boards[0]?.guides).toEqual([{ kind: "grid", size: 16 }]);

    // Oversized notes list (> DESIGN_LIMITS.notes) + non-finite note coords clamp cleanly.
    const manyNotes = mergeUnifiedDesignSnapshot(base, {
      pages: [{ id: "page-1", name: "页面 1" }],
      boards: [],
      notes: Array.from({ length: DESIGN_LIMITS.notes + 30 }, (_, i) => ({
        id: `n-${i}`,
        page: "page-1",
        kind: "sticky" as const,
        x: i === 0 ? Number.NaN : i,
        y: i === 0 ? Number.POSITIVE_INFINITY : i,
        w: i === 0 ? Number.NaN : 200,
        text: `note ${i}`,
      })),
    });
    expect(manyNotes.notes).toHaveLength(DESIGN_LIMITS.notes);
    expect(manyNotes.notes[0]?.x).toBe(0);
    expect(manyNotes.notes[0]?.y).toBe(0);
  });
});
