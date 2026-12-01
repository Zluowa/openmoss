// FILE: sharedCopy.ts
// Purpose: Shows copy that packages/shared keeps as an English/Chinese pair in the language on
//          screen: its own Chinese in zh-CN, the catalog's translation of its English elsewhere.
// Layer: Web presentation helper

import { activeMossLocale, knownText, translateMessage, type Translations } from "~/i18n/catalog";
import type { MossLocaleCode } from "~/uiLocale";

import "./sharedCopyCatalog";

export function sharedCopy(
  en: string,
  zh: string,
  locale?: MossLocaleCode,
  catalogs?: Translations,
): string {
  if ((locale ?? activeMossLocale()) === "zh-CN") return zh;
  return locale === undefined ? knownText(en) : translateMessage(locale, en, catalogs);
}
