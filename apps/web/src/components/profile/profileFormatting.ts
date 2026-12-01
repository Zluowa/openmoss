// FILE: profileFormatting.ts
// Purpose: Pure display formatters shared by the Profile page and the shareable card.
// Layer: web profile feature (no I/O, safe to use during html-to-image render).

import type { ProviderKind } from "@moss/contracts";
import type { MossLocaleCode } from "~/appSettings";
import { msg } from "gt-react";
import { activeMossLocale, m } from "~/i18n/catalog";

// Compact token/count formatting in the locale's own units: "11.2B", "112.3亿", "1,1 Mrd."
export function formatCompact(
  value: number | null | undefined,
  locale: MossLocaleCode = activeMossLocale(),
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return compactFormatter(locale).format(Math.abs(value) < 1_000 ? Math.round(value) : value);
}

const compactFormatters = new Map<MossLocaleCode, Intl.NumberFormat>();

function compactFormatter(locale: MossLocaleCode): Intl.NumberFormat {
  let formatter = compactFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      notation: "compact",
      maximumFractionDigits: 1,
    });
    compactFormatters.set(locale, formatter);
  }
  return formatter;
}

// Thousands-separated integer ("4,934").
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return WHOLE_NUMBER_FORMATTER.format(value);
}

export function formatDays(value: number, locale: MossLocaleCode = activeMossLocale()): string {
  return m(msg("{count, plural, one {# day} other {# days}}", { $locale: locale, count: value }));
}

// Human duration for "longest task" ("17h 42m").
export function formatDuration(
  ms: number | null | undefined,
  locale: MossLocaleCode = activeMossLocale(),
): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) {
    return "—";
  }
  const totalSeconds = Math.max(1, Math.round(ms / 1_000));
  if (totalSeconds < 60) {
    return m(msg("{totalSeconds}s", { $locale: locale, totalSeconds }));
  }
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return m(msg("{totalMinutes}m", { $locale: locale, totalMinutes }));
  }
  if (minutes === 0) {
    return m(msg("{hours}h", { $locale: locale, hours }));
  }
  return m(
    msg("{hours}h {minutes}m", {
      $context: "longest task duration",
      $locale: locale,
      hours,
      minutes,
    }),
  );
}

export function formatMonthLabel(
  monthIndex: number,
  locale: MossLocaleCode = activeMossLocale(),
): string | null {
  if (!Number.isInteger(monthIndex) || monthIndex < 0 || monthIndex > 11) {
    return null;
  }
  return new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, monthIndex, 1)),
  );
}

export function deriveProfileInitials(displayName: string, fallback = "M"): string {
  const cleaned = displayName.trim();
  if (!cleaned) {
    return fallback;
  }
  const words = cleaned.split(/[\s._-]+/u).filter((part) => part.length > 0);
  if (words.length >= 2) {
    const first = Array.from(words[0] ?? "")[0] ?? "";
    const second = Array.from(words[1] ?? "")[0] ?? "";
    return `${first}${second}`.toLocaleUpperCase() || fallback;
  }
  const chars = Array.from(cleaned.replace(/\s+/gu, ""));
  return chars.slice(0, 2).join("").toLocaleUpperCase() || fallback;
}

// Title-case a home-directory basename into a friendly display name.
export function toDisplayName(basename: string): string {
  const cleaned = basename
    .replace(/[._-]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
  if (!cleaned) {
    return "Moss";
  }
  return cleaned
    .split(" ")
    .map((part) => (part.length > 0 ? part[0]!.toUpperCase() + part.slice(1) : part))
    .join(" ");
}

// Home folders that name a machine account rather than a person.
const ACCOUNT_HOME_FOLDERS = new Set([
  "admin",
  "administrator",
  "default",
  "defaultuser0",
  "guest",
  "owner",
  "profile",
  "public",
  "root",
  "ubuntu",
  "user",
]);

// The name to greet someone by when they haven't set one: their home folder, if it reads like a
// name. Empty otherwise, so nobody is greeted as "60948" or "Administrator".
export function homeFolderGreetingName(homeDir: string | null): string {
  const basename =
    (homeDir ?? "")
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() ?? "";
  if (!/\p{L}/u.test(basename) || ACCOUNT_HOME_FOLDERS.has(basename.toLowerCase())) {
    return "";
  }
  return toDisplayName(basename);
}

export function normalizeHandle(value: string): string {
  const slug = value
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "")
    .slice(0, 30);
  return `@${slug || "moss"}`;
}

// Pretty short date for "peak day" tooltips ("Apr 3").
export function formatShortDate(
  day: string | null,
  locale: MossLocaleCode = activeMossLocale(),
): string | null {
  if (!day) {
    return null;
  }
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) {
    return null;
  }
  // The day key becomes UTC midnight, so format in UTC or viewers west of UTC see the previous day.
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, date)));
}

export function formatProviderLabel(provider: ProviderKind): string {
  switch (provider) {
    case "codex":
      return "Codex";
    case "claudeAgent":
      return "Claude";
    case "cursor":
      return "Cursor";
    case "devin":
      return m(msg("Devin"));
    case "antigravity":
      return "Antigravity";
    case "grok":
      return m(msg("Grok"));
    case "droid":
      return m(msg("Droid"));
    case "opencode":
      return "OpenCode";
    case "pi":
      return m(msg("Pi"));
    case "gemini":
      return "Gemini";
    case "hermes":
      return m(msg("Hermes"));
    case "kilo":
      return m(msg("Kilo"));
    case "omp":
      return m(msg("Oh My Pi"));
    case "kimi":
      return m(msg("Kimi Code"));
    case "minimax":
      return m(msg("MiniMax Code"));
    case "zcode":
      return "ZCode";
  }
}

export function formatProfileUsageBasis(metric: "tokens" | "turns"): string {
  return metric === "tokens" ? m(msg("tracked tokens")) : m(msg("turns"));
}

const WHOLE_NUMBER_FORMATTER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
