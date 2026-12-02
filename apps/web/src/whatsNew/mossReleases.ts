// FILE: whatsNew/mossReleases.ts
// Purpose: Moss's own published versions for Settings › Release notes, newest first, condensed
//          from the published release notes (github.com/Zluowa/moss-releases). One short line per
//          change, no build or channel details.
// Layer: Static data. `WHATS_NEW_ENTRIES` (entries.ts) is the upstream history this app grew
//        from and no longer feeds the release history.

import { msg } from "gt-react";

import { activeMossLocale } from "~/i18n/catalog";

export type MossReleaseGroupKind = "feat" | "improvement" | "fix";

export interface MossReleaseGroup {
  readonly kind: MossReleaseGroupKind;
  /** `msg()` lines, resolved with `m()` where shown. */
  readonly items: readonly string[];
}

export interface MossRelease {
  readonly version: string;
  /** Publication day, Beijing time, as `YYYY-MM-DD`. */
  readonly date: string;
  /** `msg()` lines, resolved with `m()` where shown. */
  readonly notes: readonly string[];
  /** Optional grouped sections (New / Improved / Fixed) for the post-update What's New dialog. */
  readonly groups?: readonly MossReleaseGroup[];
}

export const MOSS_RELEASES: readonly MossRelease[] = [
  {
    version: "1.0.20",
    date: "2026-12-02",
    notes: [
      msg(
        "The model library now has the newest models, and every model choice is on one Settings page",
      ),
      msg("On the phone, switching tabs and opening a conversation are smoother"),
      msg(
        "A smaller Windows installer: Codex and Claude download in the background the first time Moss starts",
      ),
      msg("Agents start faster and restart by themselves when their process stops"),
      msg(
        "Canvas and design cards in Data Space show their real content, with many fixes in chat and sheets",
      ),
    ],
  },
  {
    version: "1.0.19",
    date: "2026-11-27",
    notes: [
      msg("Data Space no longer errors on open, and you can load sample content in one click"),
      msg("Canvas is simpler, with just the Content and Design kits"),
      msg("Interrupting a running chat no longer stalls, and voice dictation in China is steadier"),
      msg("Page apps can open side by side with a chat"),
    ],
  },
  {
    version: "1.0.18",
    date: "2026-11-27",
    notes: [
      msg("Several people can edit a canvas together"),
      msg("New Moss Guide plugin"),
      msg("Faster start and a smaller installer"),
      msg("Unsent drafts and attachments stay when you switch chats or reload"),
    ],
  },
  {
    version: "1.0.17",
    date: "2026-11-26",
    notes: [
      msg("Plugins are now in the sidebar"),
      msg("A failed agent update no longer blocks updating Moss"),
      msg("Switching to Codex with an enterprise API key works again"),
    ],
  },
  {
    version: "1.0.16",
    date: "2026-11-25",
    notes: [
      msg("Data Space handles documents, slides, sheets, designs, dashboards and canvases"),
      msg("Moss can stay in the tray after you close the window, and start with your computer"),
      msg("Approving a command no longer scrolls the chat away"),
    ],
  },
  {
    version: "1.0.14",
    date: "2026-11-23",
    notes: [
      msg("One-click Antigravity install, also behind a proxy"),
      msg("Windows updates show progress and reopen Moss when done"),
      msg("Keep running in the tray after closing the window; launch at login"),
      msg("New Models & agents settings page"),
    ],
  },
  {
    version: "1.0.13",
    date: "2026-11-23",
    notes: [
      msg("Update download progress at the bottom left"),
      msg("The bottom-left avatar matches the usage ring"),
    ],
  },
  {
    version: "1.0.12",
    date: "2026-11-22",
    notes: [msg("Fixed a crash when opening plugin settings from the profile page")],
  },
  {
    version: "1.0.11",
    date: "2026-11-22",
    notes: [
      msg("Click the balance for usage, the avatar for account and settings"),
      msg("AppSnap shows real app icons and names"),
    ],
  },
  {
    version: "1.0.10",
    date: "2026-11-22",
    notes: [
      msg("New profile page and 20 Moss avatars"),
      msg("Redesigned usage and limits"),
      msg("Faster AppSnap on Windows"),
      msg("Model lists open at once"),
    ],
  },
  {
    version: "1.0.9",
    date: "2026-11-21",
    notes: [
      msg("Update Codex and Claude while agents are working"),
      msg("Send your next message while Codex works"),
      msg("Replies are kept when credits run out"),
      msg("Computer History on Windows, off by default"),
    ],
  },
  {
    version: "1.0.8",
    date: "2026-11-20",
    notes: [
      msg("Codex stops safely before an update"),
      msg("Downloads come from Moss's own mirrors"),
    ],
  },
  {
    version: "1.0.7",
    date: "2026-11-19",
    notes: [
      msg("Predicted next message"),
      msg("Restyle Moss yourself or ask an agent"),
      msg("New welcome guide"),
      msg("Smaller installer"),
    ],
  },
  {
    version: "1.0.6",
    date: "2026-11-17",
    notes: [msg("Each canvas keeps its own drawing")],
  },
  {
    version: "1.0.5",
    date: "2026-11-14",
    notes: [
      msg("Interactive pages"),
      msg("A cleaner canvas"),
      msg("Computer use per app"),
      msg("Usage analytics"),
      msg("Agents no longer go quiet after long sessions"),
    ],
  },
  {
    version: "1.0.3",
    date: "2026-11-01",
    notes: [
      msg("Fixed agents that could not run"),
      msg("Sign-in refresh no longer interrupts chats"),
    ],
  },
  {
    version: "1.0.2",
    date: "2026-10-31",
    notes: [msg("The first version that updates itself")],
  },
];

function versionParts(version: string): readonly number[] {
  return (version.split("-")[0] ?? "")
    .split(".")
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

export function compareMossVersions(left: string, right: string): number {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Finds the release entry matching `version` by numeric semver comparison. */
export function mossReleaseForVersion(
  version: string,
  releases: readonly MossRelease[] = MOSS_RELEASES,
): MossRelease | null {
  return releases.find((release) => compareMossVersions(release.version, version) === 0) ?? null;
}

/** Releases up to and including `runningVersion`, newest first: never a version not yet installed. */
export function mossReleasesUpTo(
  runningVersion: string,
  releases: readonly MossRelease[] = MOSS_RELEASES,
): readonly MossRelease[] {
  return releases
    .filter((release) => compareMossVersions(release.version, runningVersion) <= 0)
    .toSorted((left, right) => compareMossVersions(right.version, left.version));
}

/** The release's publication day in the language on screen, e.g. "Nov 27" or "11月27日". */
export function formatMossReleaseDate(release: MossRelease): string {
  return new Intl.DateTimeFormat(activeMossLocale(), {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${release.date}T00:00:00Z`));
}
