// FILE: spaceItemTypes.ts
// Purpose: Web type registry for typed 资料空间 items: which kinds open a typed editor, how a
//          new one is made, its default title, and the client calls that create and convert.
// Layer: 资料空间 types stream. space-ui's create menu and cards call into this; labels and
//        glyphs of every kind stay in space-ui's spaceKinds.ts.

import type {
  NativeApi,
  PageApp,
  PageId,
  PageSpaceId,
  PageTypedItem,
  SpaceId,
  SpaceTemplateKind,
} from "@moss/contracts";
import { isTypedItemKind, type TypedItemKind } from "@moss/shared/spaceItems/itemData";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface SpaceTypedKindDefinition {
  readonly kind: TypedItemKind;
  /** Title a new item gets before the user renames it. */
  readonly defaultTitle: string;
  /** Short line for create menus and the template gallery. */
  readonly description: string;
  /** Whether 从模板开始 offers templates of this kind. */
  readonly templates: boolean;
}

export const SPACE_TYPED_KINDS: Record<TypedItemKind, SpaceTypedKindDefinition> = {
  slides: {
    kind: "slides",
    get defaultTitle() {
      return m(msg("Untitled slides"));
    },
    get description() {
      return m(msg("16:9 presentation, ready to present and export"));
    },
    templates: true,
  },
  sheet: {
    kind: "sheet",
    get defaultTitle() {
      return m(msg("Untitled sheet"));
    },
    get description() {
      return m(msg("Formulas, formatting and multiple sheets"));
    },
    templates: true,
  },
  board: {
    kind: "board",
    get defaultTitle() {
      return m(msg("Untitled canvas"));
    },
    get description() {
      return m(msg("Draw freely in a Moss canvas"));
    },
    templates: false,
  },
  app: {
    kind: "app",
    get defaultTitle() {
      return m(msg("Untitled app page"));
    },
    get description() {
      return m(msg("Runnable pages such as trackers and polls"));
    },
    templates: true,
  },
  design: {
    kind: "design",
    get defaultTitle() {
      return m(msg("Untitled design"));
    },
    get description() {
      return m(msg("Web pages, app screens, posters: arrange artboards on a canvas"));
    },
    templates: true,
  },
};

/** True for kinds whose content is a typed payload (opened by SpaceTypedItemView). */
export const isTypedSpaceKind = (kind: string | undefined): kind is TypedItemKind =>
  isTypedItemKind(kind);

export const TEMPLATE_KIND_LABELS: Record<SpaceTemplateKind, string> = {
  get page() {
    return m(msg("Document"));
  },
  get slides() {
    return m(msg("Slides"));
  },
  get sheet() {
    return m(msg("Sheet"));
  },
  get app() {
    return m(msg("App page"));
  },
  get design() {
    return m(msg("Design"));
  },
};

export const pageTypesQueryKeys = {
  item: (account: string, scope: SpaceId | null, pageId: PageId) =>
    ["pageTypes", "item", account, scope, pageId] as const,
  templates: (account: string, scope: SpaceId | null) =>
    ["pageTypes", "templates", account, scope] as const,
};

function requestId(prefix: string) {
  return `${prefix}:${crypto.randomUUID()}`;
}

export interface CreateSpaceItemInput {
  readonly scopeSpaceId: SpaceId | null;
  readonly kind: TypedItemKind | "page";
  readonly title?: string;
  readonly spaceId?: PageSpaceId | null;
  readonly parentPageId?: PageId | null;
  readonly templateId?: string;
  readonly data?: string;
}

/** Creates a typed item (or a page from a page template). Resolves with the saved item. */
export function createSpaceItem(
  api: Pick<NativeApi, "pageTypes">,
  input: CreateSpaceItemInput,
): Promise<PageTypedItem> {
  const title =
    input.title?.trim() ||
    (input.kind === "page"
      ? m(msg("Untitled document"))
      : SPACE_TYPED_KINDS[input.kind].defaultTitle);
  return api.pageTypes.create({
    requestId: requestId(`space-create-${input.kind}`),
    scopeSpaceId: input.scopeSpaceId,
    kind: input.kind,
    title,
    spaceId: input.spaceId ?? null,
    parentPageId: input.parentPageId ?? null,
    ...(input.templateId ? { templateId: input.templateId } : {}),
    ...(input.data ? { data: input.data } : {}),
  });
}

/**
 * "转换为可编辑的幻灯片": reads a .pptx and creates an editable 幻灯片 item from it.
 * `skipped` counts charts, tables, groups and oversized pictures that were left out.
 */
export async function convertPptxToSlides(
  api: Pick<NativeApi, "pageTypes">,
  input: {
    scopeSpaceId: SpaceId | null;
    bytes: ArrayBuffer;
    fileName: string;
    spaceId?: PageSpaceId | null;
  },
): Promise<{ item: PageTypedItem; skipped: number }> {
  const { importPptxToDeck } = await import("./slides/slidesPptx");
  const { deck, skipped } = await importPptxToDeck(input.bytes);
  const item = await createSpaceItem(api, {
    scopeSpaceId: input.scopeSpaceId,
    kind: "slides",
    title: input.fileName.replace(/\.pptx?$/iu, "").slice(0, 200) || m(msg("Imported slides")),
    spaceId: input.spaceId ?? null,
    data: JSON.stringify(deck),
  });
  return { item, skipped };
}

/** Same as convertPptxToSlides for .xlsx / .csv into an editable 电子表格. */
export async function convertSpreadsheetToSheet(
  api: Pick<NativeApi, "pageTypes">,
  input: { scopeSpaceId: SpaceId | null; file: File; spaceId?: PageSpaceId | null },
): Promise<PageTypedItem> {
  const { xlsxToWorkbook, csvToWorkbook } = await import("./sheet/sheetXlsx");
  const csv = /\.csv$/iu.test(input.file.name);
  const workbook = csv
    ? csvToWorkbook(await input.file.text())
    : await xlsxToWorkbook(await input.file.arrayBuffer());
  return createSpaceItem(api, {
    scopeSpaceId: input.scopeSpaceId,
    kind: "sheet",
    title: input.file.name.replace(/\.(xlsx|csv)$/iu, "").slice(0, 200) || m(msg("Imported sheet")),
    spaceId: input.spaceId ?? null,
    data: JSON.stringify(workbook),
  });
}

/**
 * Saves a dashboard template as a real 应用页 (apps-runtime), filed in `spaceId`, with the
 * capabilities the template declares. The 资料空间 lists it beside pages.
 */
export async function createAppPageFromTemplate(input: {
  scopeSpaceId: SpaceId | null;
  spaceId?: PageSpaceId | null;
  title: string;
  html: string;
  capabilities: readonly string[];
}): Promise<PageApp> {
  const { pageAppsClient } = await import("../pageApps/pageAppsClient");
  const result = await pageAppsClient.mutate({
    op: "create",
    requestId: requestId("space-create-app"),
    scopeSpaceId: input.scopeSpaceId,
    spaceId: input.spaceId ?? null,
    title: input.title.trim().slice(0, 256) || m(msg("Untitled app page")),
    html: input.html,
    capabilities: Object.fromEntries(input.capabilities.map((name) => [name, {}])),
    sourceThreadId: null,
  });
  return result.app;
}
