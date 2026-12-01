import { describe, expect, it } from "vitest";

import {
  MOSS_RELEASES,
  formatMossReleaseDate,
  mossReleaseForVersion,
  mossReleasesUpTo,
} from "./mossReleases";

describe("mossReleasesUpTo", () => {
  it("lists Moss's own versions newest first, never one newer than the running app", () => {
    const shown = mossReleasesUpTo("1.0.9").map((release) => release.version);
    expect(shown[0]).toBe("1.0.9");
    expect(shown).not.toContain("1.0.10");
    expect(shown.at(-1)).toBe("1.0.2");
  });

  it("orders 1.0.10 after 1.0.9 by number, not as text", () => {
    const shown = mossReleasesUpTo("1.0.15").map((release) => release.version);
    expect(shown.slice(0, 6)).toEqual(["1.0.14", "1.0.13", "1.0.12", "1.0.11", "1.0.10", "1.0.9"]);
  });

  it("includes 1.0.18, 1.0.17, and 1.0.16 at the top when running 1.0.18", () => {
    const shown = mossReleasesUpTo("1.0.18").map((release) => release.version);
    expect(shown.slice(0, 4)).toEqual(["1.0.18", "1.0.17", "1.0.16", "1.0.14"]);
    expect(mossReleaseForVersion("9.9.9")).toBeNull();
  });

  it("gives every version a date and at least one line", () => {
    for (const release of MOSS_RELEASES) {
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.notes.length).toBeGreaterThan(0);
      for (const group of release.groups ?? []) {
        expect(group.items.length).toBeGreaterThan(0);
      }
    }
  });

  it("shows the publication day in the language on screen", () => {
    const release = mossReleaseForVersion("1.0.19");
    expect(release && formatMossReleaseDate(release)).toBe("Nov 27");
  });
});
