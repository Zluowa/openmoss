// FILE: relativeTime.ts
// Purpose: Compact relative-time labels ("now", "5m", "3h", "2d", "1w", "5mo") in the language on
//          screen for thread, pull request and task lists, the same units for elapsed work
//          ("Worked for 4m"), plus the snooze countdown label.
// Layer: Web UI utility

import type { MossLocaleCode } from "~/appSettings";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export function formatRelativeTime(
  iso: string,
  localeOrNow: MossLocaleCode | number = "en",
  /** The clock to measure against when a locale is passed as the second argument. */
  now?: number,
): string {
  const locale = typeof localeOrNow === "string" ? localeOrNow : "en";
  const nowMs = typeof localeOrNow === "number" ? localeOrNow : (now ?? Date.now());
  const diff = Math.max(0, nowMs - new Date(iso).getTime());
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return m(msg("now", { $locale: locale }));
  if (minutes < 60) return m(msg("{minutes}m", { $locale: locale, minutes }));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return m(msg("{hours}h", { $locale: locale, hours }));
  const days = Math.floor(hours / 24);
  if (days < 7) return m(msg("{days}d", { $locale: locale, days }));
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return m(msg("{weeks}w", { $locale: locale, weeks }));
  }
  if (days < 365) {
    const months = Math.floor(days / 30);
    return m(msg("{months}mo", { $locale: locale, months }));
  }
  const years = Math.floor(days / 365);
  return m(msg("{years}y", { $locale: locale, years }));
}

/**
 * How long work has run since `startIso`, in the same units as `formatRelativeTime` so one page
 * never mixes two spellings of the same span or a clock-style "1h 2m". Under a minute reads "<1m"
 * instead of "now", which would not make sense after "Worked for".
 */
export function formatElapsedSpan(startIso: string, locale: MossLocaleCode, nowMs: number): string {
  if (nowMs - new Date(startIso).getTime() < 60_000) return m(msg("<1m", { $locale: locale }));
  return formatRelativeTime(startIso, locale, nowMs);
}

/** Countdown label for a snoozed thread ("28 min left", "1 hr 28 min left", "2 days 1 hr left"). */
export function formatSnoozeRemainingTime(snoozedUntil: string, nowMs: number): string {
  const remainingMs = Date.parse(snoozedUntil) - nowMs;
  if (!(remainingMs > 0)) return m(msg("Returning…"));
  const totalMinutes = Math.floor(remainingMs / 60_000);
  if (totalMinutes < 1) return m(msg("Less than a minute left"));
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0
      ? m(msg("{days, plural, one {# day} other {# days}} {hours} hr left", { days, hours }))
      : m(msg("{days, plural, one {# day} other {# days}} left", { days }));
  }
  if (hours > 0) {
    return minutes > 0
      ? m(msg("{hours} hr {minutes} min left", { hours, minutes }))
      : m(msg("{hours} hr left", { hours }));
  }
  return m(msg("{minutes} min left", { minutes }));
}
