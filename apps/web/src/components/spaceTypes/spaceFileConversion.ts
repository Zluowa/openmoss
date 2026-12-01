// FILE: spaceFileConversion.ts
// Purpose: "转换为可编辑的幻灯片 / 电子表格" for files in the 资料空间 (chat outputs and 资料库
//          files): which files convert, and reading their bytes.
// Layer: 资料空间 types stream, used by space-ui's file viewer

import type { PageSpaceId, PageTypedItem, SpaceId } from "@moss/contracts";

import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
import { ensureNativeApi } from "~/nativeApi";
import { buildLocalImageUrl } from "~/lib/localImageUrls";
import { convertPptxToSlides, convertSpreadsheetToSheet } from "./spaceItemTypes";

export type SpaceFileConversion = "slides" | "sheet";

/** The typed item a file can become, or null. */
export function fileConversionFor(path: string): SpaceFileConversion | null {
  if (/\.pptx$/iu.test(path)) return "slides";
  if (/\.(xlsx|csv)$/iu.test(path)) return "sheet";
  return null;
}

export const FILE_CONVERSION_LABELS: Record<SpaceFileConversion, string> = {
  get slides() {
    return m(msg("Convert to editable slides"));
  },
  get sheet() {
    return m(msg("Convert to an editable sheet"));
  },
};

const MAX_CONVERT_BYTES = 50 * 1024 * 1024;

/** Converts a file the server can serve (`root` is its workspace, null for 资料库 paths). */
export async function convertSpaceFile(input: {
  scopeSpaceId: SpaceId | null;
  spaceId?: PageSpaceId | null;
  root: string | null;
  path: string;
}): Promise<{ item: PageTypedItem; skipped: number }> {
  const kind = fileConversionFor(input.path);
  if (!kind) throw new Error(m(msg("This kind of file can’t be converted.")));
  const response = await fetch(
    buildLocalImageUrl({ src: input.path, cwd: input.root ?? undefined, download: true }),
  );
  if (!response.ok)
    throw new Error(m(msg("Couldn’t read the file (HTTP {status}).", { status: response.status })));
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_CONVERT_BYTES)
    throw new Error(m(msg("The file is over 50 MB and can’t be converted.")));
  const name = input.path.split(/[\\/]/u).pop() ?? m(msg("File"));
  const api = ensureNativeApi();
  if (kind === "slides") {
    return convertPptxToSlides(api, {
      scopeSpaceId: input.scopeSpaceId,
      bytes,
      fileName: name,
      spaceId: input.spaceId ?? null,
    });
  }
  const item = await convertSpreadsheetToSheet(api, {
    scopeSpaceId: input.scopeSpaceId,
    file: new File([bytes], name),
    spaceId: input.spaceId ?? null,
  });
  return { item, skipped: 0 };
}
