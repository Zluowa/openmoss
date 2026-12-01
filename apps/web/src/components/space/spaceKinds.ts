// FILE: spaceKinds.ts
// Purpose: Name and glyph of each 资料空间 item kind, and which kinds this build can open.
// Layer: Space UI

import type { LucideIcon } from "~/lib/icons";
import {
  DataDashboardIcon,
  FileChartIcon,
  FileIcon,
  FilePdfIcon,
  FileZipIcon,
  GlobeIcon,
  ImagesIcon,
  PageTextIcon,
  PaletteIcon,
  PlayIcon,
  SlidesIcon,
  TableIcon,
  WhiteboardIcon,
  WindowAppIcon,
} from "~/lib/icons";

import type { SpaceItem } from "./spaceItems";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface SpaceKindMeta {
  readonly label: string;
  readonly icon: LucideIcon;
}

const KINDS: Record<string, SpaceKindMeta> = {
  page: { label: m(msg("Document")), icon: PageTextIcon },
  app: { label: m(msg("App page")), icon: WindowAppIcon },
  slides: { label: m(msg("Slides")), icon: SlidesIcon },
  sheet: { label: m(msg("Sheet")), icon: TableIcon },
  board: { label: m(msg("Canvas")), icon: WhiteboardIcon },
  design: { label: m(msg("Design")), icon: PaletteIcon },
  dashboard: { label: m(msg("Dashboard")), icon: DataDashboardIcon },
  site: { label: m(msg("Sites")), icon: GlobeIcon },
  image: { label: m(msg("Images")), icon: ImagesIcon },
  file: { label: m(msg("File")), icon: FileIcon },
};

const GENERIC: SpaceKindMeta = { label: m(msg("Items")), icon: FileIcon };

export function spaceKindMeta(kind: string): SpaceKindMeta {
  return KINDS[kind] ?? GENERIC;
}

/** Files get a glyph that says what they are; everything else uses its kind's glyph. */
export function spaceItemMeta(item: SpaceItem): SpaceKindMeta {
  if ((item.source.type !== "output" && item.source.type !== "library") || item.kind !== "file")
    return spaceKindMeta(item.kind);
  const extension = /\.([A-Za-z0-9]+)$/.exec(item.title)?.[1]?.toLowerCase() ?? "";
  if (extension === "html" || extension === "htm")
    return { label: m(msg("HTML page")), icon: GlobeIcon };
  if (extension === "pdf") return { label: "PDF", icon: FilePdfIcon };
  if (extension === "zip") return { label: m(msg("Archive")), icon: FileZipIcon };
  if (["mp4", "webm", "mov"].includes(extension)) return { label: m(msg("Video")), icon: PlayIcon };
  if (["csv", "tsv", "xls", "xlsx"].includes(extension))
    return { label: m(msg("Spreadsheet files")), icon: FileChartIcon };
  if (["ppt", "pptx"].includes(extension))
    return { label: m(msg("Presentations")), icon: SlidesIcon };
  if (["doc", "docx"].includes(extension)) return { label: m(msg("Document")), icon: PageTextIcon };
  return spaceKindMeta("file");
}

export function isHtmlOutput(item: SpaceItem): boolean {
  return item.source.type === "output" && /\.html?$/i.test(item.source.output.path);
}
