// FILE: chatFileKind.ts
// Purpose: What a file named in a reply is, in the words the chat shows on its hover
//          card and page card ("HTML page", "Image", ...), plus a page's own title.
// Layer: Chat presentation helpers
// Exports: chatFileKindLabel, isChatHtmlPagePath, readHtmlDocumentTitle,
//          formatChatRelativeTimeAgo

import type { MossLocaleCode } from "~/appSettings";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

const HTML_EXTENSIONS = new Set(["html", "htm"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "mdx", "markdown"]);
const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"]);

function extensionOf(path: string): string {
  const name = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function isChatHtmlPagePath(path: string): boolean {
  return HTML_EXTENSIONS.has(extensionOf(path));
}

/** What kind of file a chat links to, in the UI language. */
export function chatFileKindLabel(path: string): string {
  if (/[\\/]$/.test(path)) return m(msg("Folder"));
  const extension = extensionOf(path);
  if (HTML_EXTENSIONS.has(extension)) return m(msg("HTML page"));
  if (MARKDOWN_EXTENSIONS.has(extension)) return m(msg("Markdown document"));
  if (IMAGE_EXTENSIONS.has(extension)) return m(msg("Image"));
  if (extension === "pdf") return m(msg("PDF document"));
  return m(msg("File"));
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * The text of a page's `<title>`, or null. Read as plain text (React escapes it when
 * shown), never parsed as markup, so a page cannot inject anything through it.
 */
export function readHtmlDocumentTitle(contents: string): string | null {
  const match = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(contents.slice(0, 64_000));
  if (!match?.[1]) return null;
  const decoded = match[1].replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : entity;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
  const title = decoded.replace(/\s+/g, " ").trim();
  return title.length > 0 ? title.slice(0, 160) : null;
}

/** "1m ago", the narrow relative time the hover card and the subagent list show. */
export function formatChatRelativeTimeAgo(
  iso: string,
  locale: MossLocaleCode,
  nowMs = Date.now(),
): string {
  const minutes = Math.floor(Math.max(0, nowMs - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return m(msg("Just now"), { $locale: locale });
  if (minutes < 60) return m(msg("{minutes}m ago", { $locale: locale, minutes }));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return m(msg("{hours}h ago", { $locale: locale, hours }));
  const days = Math.floor(hours / 24);
  if (days < 7) return m(msg("{days}d ago", { $locale: locale, days }));
  if (days < 30) return m(msg("{weeks}w ago", { $locale: locale, weeks: Math.floor(days / 7) }));
  if (days < 365)
    return m(msg("{months}mo ago", { $locale: locale, months: Math.floor(days / 30) }));
  return m(msg("{years}y ago", { $locale: locale, years: Math.floor(days / 365) }));
}
