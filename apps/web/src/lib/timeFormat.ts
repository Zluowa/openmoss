// FILE: timeFormat.ts
// Purpose: The one way Moss writes times a person reads: "time ago" labels (just now, 2m ago)
//          and duration units (59s, 1h 22m), in the language on screen, so code review, the
//          Tasks board and the chat timeline never mix two spellings of the same duration.
// Layer: Web UI utility
// Exports: currentUiLocale, isChineseLocale, formatDurationUnit, localizeCodexDurationUnits,
//          formatTimeAgo

import { msg } from "gt-react";

import { activeMossLocale, m } from "~/i18n/catalog";

export type DurationUnit = "day" | "hour" | "minute" | "second";

/** The language the app is showing right now, for formatters called outside React. */
export function currentUiLocale(): string {
  return activeMossLocale();
}

export function isChineseLocale(locale: string): boolean {
  return locale.toLowerCase().split("-")[0] === "zh";
}

/** One duration unit in the language on screen: "59s", "3m", "1h", "2d". */
export function formatDurationUnit(value: number, unit: DurationUnit, locale: string): string {
  switch (unit) {
    case "day":
      return m(msg("{days}d", { $locale: locale, days: value }));
    case "hour":
      return m(msg("{hours}h", { $locale: locale, hours: value }));
    case "minute":
      return m(msg("{minutes}m", { $locale: locale, minutes: value }));
    case "second":
      return m(msg("{seconds}s", { $locale: locale, seconds: value }));
  }
}

const CODEX_CLOCK_UNIT: Record<string, DurationUnit> = {
  d: "day",
  h: "hour",
  m: "minute",
  s: "second",
};

// Settled headers are formatted in English compact units first; this rewrites each unit in the
// language on screen so `1m 23s` reads like every other duration.
export function localizeCodexDurationUnits(label: string, locale: string): string {
  return label.replace(/(\d+(?:\.\d+)?)(ms|d|h|m|s)\b/g, (_match, amount: string, unit: string) => {
    const value = Number(amount);
    const durationUnit = CODEX_CLOCK_UNIT[unit];
    return durationUnit
      ? formatDurationUnit(value, durationUnit, locale)
      : m(msg("{milliseconds}ms", { $locale: locale, milliseconds: value }));
  });
}

/**
 * How long ago `iso` was: just now / 2m ago / 3h ago / 2d ago / 1w ago / 5mo ago / 1y ago, in
 * the language on screen. Future timestamps (clock skew) read as now.
 */
export function formatTimeAgo(
  iso: string,
  options: { locale?: string | undefined; now?: number | undefined } = {},
): string {
  const locale = options.locale ?? currentUiLocale();
  const diff = Math.max(0, (options.now ?? Date.now()) - new Date(iso).getTime());
  const minutes = Number.isFinite(diff) ? Math.floor(diff / 60_000) : 0;
  if (minutes < 1) return m(msg("just now", { $locale: locale }));
  if (minutes < 60) return m(msg("{minutes}m ago", { $locale: locale, minutes }));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return m(msg("{hours}h ago", { $locale: locale, hours }));
  const days = Math.floor(hours / 24);
  if (days < 7) return m(msg("{days}d ago", { $locale: locale, days }));
  if (days < 30) return m(msg("{weeks}w ago", { $locale: locale, weeks: Math.floor(days / 7) }));
  if (days < 365) {
    return m(msg("{months}mo ago", { $locale: locale, months: Math.floor(days / 30) }));
  }
  return m(msg("{years}y ago", { $locale: locale, years: Math.floor(days / 365) }));
}
