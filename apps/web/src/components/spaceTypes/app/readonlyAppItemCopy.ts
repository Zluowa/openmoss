// FILE: readonlyAppItemCopy.ts
// Purpose: Owner and guest readonly-preview copy using the existing locale context.
// Layer: Web copy; mirrors the guest-page locale dictionary pattern

import type { MossLocaleCode } from "~/uiLocale";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

function buildCopy(locale: MossLocaleCode) {
  return {
    title: m(msg("App page", { $locale: locale })),
    invalid: m(
      msg("This preview has invalid content or version information.", { $locale: locale }),
    ),
    loading: m(msg("Opening read-only preview…", { $locale: locale })),
    timeout: m(msg("The preview could not open. Please reopen it.", { $locale: locale })),
    expired: m(msg("Preview access expired. Please reopen it.", { $locale: locale })),
    accessUnavailable: m(
      msg("Access could not be confirmed. The preview has been closed.", { $locale: locale }),
    ),
    unavailable: m(msg("Unavailable in preview", { $locale: locale })),
    limit: m(
      msg("Read-only preview: no saved data, accounts or other capabilities", {
        $locale: locale,
      }),
    ),
    capability: {
      db: m(msg("Saved and shared data", { $locale: locale })),
      ai: m(msg("AI generation", { $locale: locale })),
      downloads: m(msg("File downloads", { $locale: locale })),
      user: m(msg("Viewer identity", { $locale: locale })),
      permissions: m(msg("Permissions", { $locale: locale })),
    },
  };
}
type Copy = ReturnType<typeof buildCopy>;

const copies = new Map<MossLocaleCode, Copy>();

export const readonlyAppItemCopy = (locale: MossLocaleCode): Copy => {
  let copy = copies.get(locale);
  if (!copy) {
    copy = buildCopy(locale);
    copies.set(locale, copy);
  }
  return copy;
};
