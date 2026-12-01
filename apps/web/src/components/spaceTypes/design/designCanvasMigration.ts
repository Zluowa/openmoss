// FILE: designCanvasMigration.ts
// Purpose: Lossless, idempotent migration & bidirectional conversion between Moss's `DesignCanvas`
//          payload (`pages`, `boards`, `notes`, `system`, `tweaks`, `guides`) and the unified
//          `MossCanvasWebSurface` (`open-hoola-canvas`) design sync protocol, preserving pre-migration
//          backup revisions and every non-canvas field (`system`, `ownSystem`, `components`, `launch`).
// Layer: 资料空间 设计 (web)

import {
  DESIGN_LIMITS,
  designCanvasProjectKey,
  parseDesignCanvas,
  type DesignBoard,
  type DesignCanvas,
  type DesignGuide,
  type DesignNote,
  type DesignNoteColor,
  type DesignPage,
} from "@moss/shared/spaceItems/designCanvas";
import { designSystemCss } from "@moss/shared/spaceItems/designSystems";

import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
import { tweakCss } from "./designDocument";

export interface UnifiedDesignGuidePayload {
  readonly id: string;
  readonly kind: "columns" | "rows" | "grid";
  readonly count?: number;
  readonly gutter?: number;
  readonly margin?: number;
  readonly size?: number;
  readonly color?: string;
  readonly hidden?: boolean;
}

export interface UnifiedDesignBoardPayload {
  readonly id: string;
  readonly name: string;
  readonly page: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly html: string;
  readonly layout?: "fixed" | "page";
  readonly interactive?: boolean;
  readonly radius?: number;
  readonly hidden?: boolean;
  readonly guides?: readonly UnifiedDesignGuidePayload[];
  readonly print?: "flow" | "fixed";
  readonly paper?: "a4" | "letter";
  readonly tweakCss?: string;
}

export interface UnifiedDesignNotePayload {
  readonly id: string;
  readonly page: string;
  readonly kind: "sticky" | "title" | "shape" | "link";
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
  readonly text: string;
  readonly color?: string;
  readonly bold?: boolean;
  readonly shape?: string;
  readonly href?: string;
  readonly subtitle?: string;
}

export interface UnifiedDesignSyncPayload {
  readonly pages: readonly DesignPage[];
  readonly boards: readonly UnifiedDesignBoardPayload[];
  readonly notes: readonly UnifiedDesignNotePayload[];
  readonly systemCss?: string;
  readonly theme?: "light" | "dark";
  readonly defaultKits: readonly ("content" | "design")[];
}

export interface UnifiedDesignSnapshot {
  readonly pages: readonly DesignPage[];
  readonly boards: readonly UnifiedDesignBoardPayload[];
  readonly notes: readonly UnifiedDesignNotePayload[];
}

const VALID_NOTE_COLORS = new Set<string>([
  "yellow",
  "gray",
  "red",
  "orange",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
]);

function toUnifiedGuides(guides: readonly DesignGuide[] | undefined): UnifiedDesignGuidePayload[] {
  if (!guides?.length) return [];
  return guides.map((guide, index) =>
    guide.kind === "grid"
      ? {
          id: `guide-${index}`,
          kind: "grid",
          size: guide.size,
          ...(guide.hidden ? { hidden: true } : {}),
          ...(guide.color ? { color: guide.color } : {}),
        }
      : {
          id: `guide-${index}`,
          kind: guide.kind,
          count: guide.count,
          gutter: guide.gutter,
          margin: guide.margin,
          ...(guide.hidden ? { hidden: true } : {}),
          ...(guide.color ? { color: guide.color } : {}),
        },
  );
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const safe = Number.isFinite(numeric) ? numeric : fallback;
  return Math.max(min, Math.min(max, Math.round(safe)));
}

function safeCoord(value: unknown, fallback = 0): number {
  return clampInt(value, fallback, -1_000_000, 1_000_000);
}

function safeFrameSize(value: unknown, fallback: number): number {
  return clampInt(value, fallback, DESIGN_LIMITS.frameMin, DESIGN_LIMITS.frameMax);
}

function sanitizeId(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, 64) : "";
}

function dedupeId(candidate: string, seen: Set<string>): string {
  if (!seen.has(candidate)) return candidate;
  for (let suffix = 2; ; suffix += 1) {
    const tag = `_${suffix}`;
    const next = `${candidate.slice(0, 64 - tag.length)}${tag}`;
    if (!seen.has(next)) return next;
  }
}

function normalizeLinkNoteText(rawText: string, subtitle: string | undefined): string {
  if (!subtitle) return rawText;
  const suffixLf = `\n${subtitle}`;
  if (rawText.endsWith(suffixLf)) {
    return rawText.slice(0, rawText.length - suffixLf.length);
  }
  const suffixCrlf = `\r\n${subtitle}`;
  if (rawText.endsWith(suffixCrlf)) {
    return rawText.slice(0, rawText.length - suffixCrlf.length);
  }
  return rawText;
}

function fromUnifiedGuides(
  guides: readonly UnifiedDesignGuidePayload[] | undefined,
): DesignGuide[] | undefined {
  if (!Array.isArray(guides) || guides.length === 0) return undefined;
  const out: DesignGuide[] = [];
  for (const guide of guides) {
    if (out.length >= DESIGN_LIMITS.guides) break;
    if (!guide || typeof guide !== "object") continue;
    const color =
      typeof guide.color === "string" && guide.color.length > 0
        ? guide.color.slice(0, 40)
        : undefined;
    const hidden = guide.hidden === true ? { hidden: true } : {};
    if (guide.kind === "grid") {
      out.push({
        kind: "grid",
        size: clampInt(guide.size, 16, 2, 400),
        ...hidden,
        ...(color ? { color } : {}),
      });
    } else {
      out.push({
        kind: guide.kind === "rows" ? "rows" : "columns",
        count: clampInt(guide.count, 12, 1, 48),
        gutter: clampInt(guide.gutter, 16, 0, 400),
        margin: clampInt(guide.margin, 24, 0, 2_000),
        ...hidden,
        ...(color ? { color } : {}),
      });
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Idempotently attaches unified-canvas migration metadata to a legacy `DesignCanvas` while
 * preserving its exact pre-migration `backupRevision` (never overwriting an existing backup).
 * If an item was duplicated or created from a template carrying another page's `canvasProjectKey`,
 * re-binds it strictly to `designCanvasProjectKey(pageId)` so items never share storage.
 */
export function ensureDesignCanvasMigrationMeta(
  canvas: DesignCanvas,
  pageId: string,
  currentRevision: number,
  nowIso: () => string = () => new Date().toISOString(),
): { readonly canvas: DesignCanvas; readonly migratedNow: boolean } {
  const expectedKey = designCanvasProjectKey(pageId);
  if (canvas.canvasMigration?.canvasProjectKey === expectedKey) {
    return { canvas, migratedNow: false };
  }
  const next: DesignCanvas = {
    ...canvas,
    canvasMigration: {
      version: 1,
      canvasProjectKey: expectedKey,
      backupRevision: Math.max(1, Math.trunc(currentRevision)),
      migratedAt: nowIso().slice(0, 40),
    },
  };
  return { canvas: next, migratedNow: true };
}

/** Projects a `DesignCanvas` document into the lossless `moss-canvas-design-sync` payload. */
export function toUnifiedDesignSyncPayload(canvas: DesignCanvas): UnifiedDesignSyncPayload {
  const theme = canvas.theme ?? "light";
  const systemCss = canvas.system ? designSystemCss(canvas.system.tokens, theme) : undefined;
  return {
    pages: canvas.pages.map((p) => ({ id: p.id, name: p.name })),
    boards: canvas.boards.map((board) => {
      const guides = toUnifiedGuides(board.guides);
      const boardTweakCss = tweakCss(board);
      return {
        id: board.id,
        name: board.name,
        page: board.page,
        x: board.x,
        y: board.y,
        w: board.w,
        h: board.h,
        html: board.html,
        ...(board.layout ? { layout: board.layout } : {}),
        ...(board.interactive ? { interactive: true } : {}),
        ...(board.radius !== undefined ? { radius: board.radius } : {}),
        ...(board.hidden ? { hidden: true } : {}),
        ...(guides.length > 0 ? { guides } : {}),
        ...(board.print ? { print: board.print } : {}),
        ...(board.paper ? { paper: board.paper } : {}),
        ...(boardTweakCss ? { tweakCss: boardTweakCss } : {}),
      };
    }),
    notes: canvas.notes.map((note) => ({
      id: note.id,
      page: note.page,
      kind: note.kind,
      x: note.x,
      y: note.y,
      ...(note.w !== undefined ? { w: note.w } : {}),
      ...(note.h !== undefined ? { h: note.h } : {}),
      text: note.text,
      ...(note.color ? { color: note.color } : {}),
      ...(note.bold ? { bold: true } : {}),
      ...(note.shape ? { shape: note.shape } : {}),
      ...(note.href ? { href: note.href } : {}),
      ...(note.subtitle ? { subtitle: note.subtitle } : {}),
    })),
    ...(systemCss ? { systemCss } : {}),
    theme,
    defaultKits: ["design"],
  };
}

/**
 * Merges live edits emitted by the unified canvas (`moss-canvas-design-changed`) back into the
 * canonical `DesignCanvas`, losslessly preserving `system`, `ownSystem`, `components`, `launch`,
 * `thumbnailBoardId`, `canvasMigration`, hidden boards, per-board tweaks, and rich vector notes.
 */
export function mergeUnifiedDesignSnapshot(
  base: DesignCanvas,
  incoming: UnifiedDesignSnapshot,
): DesignCanvas {
  const incomingPages = Array.isArray(incoming?.pages) ? incoming.pages : [];
  const incomingBoards = Array.isArray(incoming?.boards) ? incoming.boards : [];
  const incomingNotes = Array.isArray(incoming?.notes) ? incoming.notes : [];

  const seenPageIds = new Set<string>();
  const rawToSanitizedPageId = new Map<string, string>();
  const pages: DesignPage[] = [];
  for (const rawPage of incomingPages) {
    if (pages.length >= DESIGN_LIMITS.pages) break;
    if (!rawPage || typeof rawPage !== "object") continue;
    const rawId = typeof rawPage.id === "string" ? rawPage.id : "";
    const baseId = sanitizeId(rawId) || `page-${pages.length + 1}`;
    const id = dedupeId(baseId, seenPageIds);
    seenPageIds.add(id);
    if (rawId && !rawToSanitizedPageId.has(rawId)) rawToSanitizedPageId.set(rawId, id);
    const name =
      (typeof rawPage.name === "string" ? rawPage.name.trim().slice(0, 60) : "") ||
      m(msg("Page {number}", { number: pages.length + 1 }));
    pages.push({ id, name });
  }
  if (pages.length === 0) {
    for (const fallbackPage of base.pages.slice(0, DESIGN_LIMITS.pages)) {
      pages.push({ id: fallbackPage.id, name: fallbackPage.name });
      seenPageIds.add(fallbackPage.id);
    }
    if (pages.length === 0) {
      pages.push({ id: "page-1", name: m(msg("Page {number}", { number: 1 })) });
      seenPageIds.add("page-1");
    }
  }
  const firstPageId = pages[0]?.id ?? "page-1";
  const resolvePage = (rawPage: unknown): string => {
    if (typeof rawPage === "string") {
      if (seenPageIds.has(rawPage)) return rawPage;
      const mapped = rawToSanitizedPageId.get(rawPage);
      if (mapped && seenPageIds.has(mapped)) return mapped;
    }
    return firstPageId;
  };

  const existingBoards = new Map(base.boards.map((board) => [board.id, board]));
  const hiddenBoards = base.boards.filter((board) => board.hidden);
  const seenBoardIds = new Set<string>();

  const boards: DesignBoard[] = [];
  for (const raw of incomingBoards) {
    if (boards.length >= DESIGN_LIMITS.boards) break;
    if (!raw || typeof raw !== "object") continue;
    const id = sanitizeId(raw.id);
    if (!id || seenBoardIds.has(id)) continue;
    seenBoardIds.add(id);
    const prev = existingBoards.get(id);
    const guides = fromUnifiedGuides(raw.guides);
    const radius =
      typeof raw.radius === "number" && Number.isFinite(raw.radius) && raw.radius > 0
        ? Math.min(400, Math.round(raw.radius))
        : undefined;
    boards.push({
      id,
      name:
        (typeof raw.name === "string" ? raw.name.trim().slice(0, 120) : "") ||
        prev?.name ||
        m(msg("Artboard")),
      page: resolvePage(raw.page),
      x: safeCoord(raw.x, prev?.x ?? 0),
      y: safeCoord(raw.y, prev?.y ?? 0),
      w: safeFrameSize(raw.w, prev?.w ?? 1280),
      h: safeFrameSize(raw.h, prev?.h ?? 800),
      html: (typeof raw.html === "string" ? raw.html : (prev?.html ?? "")).slice(
        0,
        DESIGN_LIMITS.boardHtml,
      ),
      ...(raw.layout === "page" ? { layout: "page" as const } : {}),
      ...(raw.interactive === true ? { interactive: true } : {}),
      ...(radius !== undefined ? { radius } : {}),
      ...(raw.hidden === true ? { hidden: true } : {}),
      ...(guides?.length ? { guides } : {}),
      ...(prev?.tweaks?.length ? { tweaks: prev.tweaks } : {}),
      ...(prev?.tweakValues && Object.keys(prev.tweakValues).length > 0
        ? { tweakValues: prev.tweakValues }
        : {}),
      ...(raw.print === "flow" ? { print: "flow" as const } : {}),
      ...(raw.paper === "a4" || raw.paper === "letter" ? { paper: raw.paper } : {}),
    });
  }
  for (const hidden of hiddenBoards) {
    if (boards.length >= DESIGN_LIMITS.boards) break;
    if (!seenBoardIds.has(hidden.id)) {
      seenBoardIds.add(hidden.id);
      boards.push({
        ...hidden,
        page: resolvePage(hidden.page),
      });
    }
  }

  const existingNotes = new Map(base.notes.map((note) => [note.id, note]));
  const seenNoteIds = new Set<string>();
  const notes: DesignNote[] = [];
  for (const raw of incomingNotes) {
    if (notes.length >= DESIGN_LIMITS.notes) break;
    if (!raw || typeof raw !== "object") continue;
    const id = sanitizeId(raw.id);
    if (!id || seenNoteIds.has(id)) continue;
    seenNoteIds.add(id);
    const prev = existingNotes.get(id);
    // Preserve vector/image shape & link details from existing notes when unchanged in unified canvas.
    if (prev && (prev.kind === "shape" || prev.kind === "link")) {
      const nextText =
        typeof raw.text === "string"
          ? (prev.kind === "link"
              ? normalizeLinkNoteText(raw.text, prev.subtitle)
              : raw.text
            ).slice(0, DESIGN_LIMITS.noteText)
          : prev.text;
      notes.push({
        ...prev,
        page: resolvePage(raw.page),
        x: safeCoord(raw.x, prev.x),
        y: safeCoord(raw.y, prev.y),
        text: nextText,
      });
      continue;
    }
    const color =
      typeof raw.color === "string" && VALID_NOTE_COLORS.has(raw.color)
        ? (raw.color as DesignNoteColor)
        : prev?.color;
    const bold = typeof raw.bold === "boolean" ? raw.bold : prev?.bold;
    const w =
      typeof raw.w === "number" && Number.isFinite(raw.w)
        ? clampInt(raw.w, 240, 80, DESIGN_LIMITS.frameMax)
        : prev?.w;
    notes.push({
      id,
      page: resolvePage(raw.page),
      kind: raw.kind === "title" ? "title" : "sticky",
      x: safeCoord(raw.x, prev?.x ?? 0),
      y: safeCoord(raw.y, prev?.y ?? 0),
      ...(w !== undefined ? { w } : {}),
      text: (typeof raw.text === "string" ? raw.text : (prev?.text ?? "")).slice(
        0,
        DESIGN_LIMITS.noteText,
      ),
      ...(color ? { color } : {}),
      ...(bold ? { bold: true } : {}),
    });
  }
  // Preserve existing vector shape/link notes that tldraw's note/text extractor did not enumerate.
  for (const prev of base.notes) {
    if (notes.length >= DESIGN_LIMITS.notes) break;
    if ((prev.kind === "shape" || prev.kind === "link") && !seenNoteIds.has(prev.id)) {
      seenNoteIds.add(prev.id);
      notes.push({
        ...prev,
        page: resolvePage(prev.page),
      });
    }
  }

  return parseDesignCanvas({
    ...base,
    version: 1,
    pages,
    boards,
    notes,
  });
}
