// FILE: catalog.ts
// Purpose: The committed translation catalogs, GT's setup, and lookups for code outside React.
// Layer: Web localization

import { hashSource } from "generaltranslation/id";
import {
  decodeOptions,
  gtFallback,
  initializeGT,
  initializeGTSPA,
  type GTProvider,
  type useMessages,
} from "gt-react";
import type { ComponentProps } from "react";

import gtConfig from "../../gt.config.json";
import {
  isMossLocaleCode,
  resolveGuestLocale,
  resolveStoredMossLocale,
  type MossLocaleCode,
} from "../uiLocale";
import zhCN from "./translations/zh-CN.json";

export type Translations = NonNullable<ComponentProps<typeof GTProvider>["translations"]>;
type Catalog = Translations[string];
export type MessageResolver = ReturnType<typeof useMessages>;

export const SOURCE_LOCALE = "en" satisfies MossLocaleCode;

// Simplified Chinese is the default language, so it ships with the app; the others load when chosen.
const loaded: Translations = { "zh-CN": zhCN as Catalog };
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let snapshot: Translations = { ...loaded };

const catalogModules = import.meta.glob<{ default: Catalog }>("./translations/*.json");

/** Loads `locale`'s catalog once; every subscriber hears when it arrives. */
export function loadCatalog(locale: MossLocaleCode): Promise<void> {
  if (locale === SOURCE_LOCALE || locale in loaded) return Promise.resolve();
  let load = pending.get(locale);
  if (!load) {
    const module = catalogModules[`./translations/${locale}.json`];
    load = (module ? module() : Promise.resolve({ default: {} })).then(({ default: catalog }) => {
      pending.delete(locale);
      loaded[locale] = catalog;
      snapshot = { ...loaded };
      for (const listener of listeners) listener();
    });
    pending.set(locale, load);
  }
  return load;
}

export function subscribeCatalogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The catalogs loaded so far, in the shape GTProvider reads. */
export function getCatalogs(): Translations {
  return snapshot;
}

/** The provider calls this with the language on screen; code outside React reads it through `m`. */
export function setActiveLocale(locale: MossLocaleCode): void {
  activeLocale = locale;
}

/** The language on screen, for formatting outside React. */
export function activeMossLocale(): MossLocaleCode {
  return activeLocale;
}

function resolveWindowLocale(): MossLocaleCode {
  if (typeof window === "undefined" || import.meta.env.MODE === "test") return SOURCE_LOCALE;
  if (document.documentElement.dataset.mossEntry === "guest") {
    return resolveGuestLocale(
      navigator.languages?.length ? navigator.languages : [navigator.language],
    );
  }
  return resolveStoredMossLocale();
}

/**
 * The language this window loaded in. Its catalog is in place before any other module runs, so
 * strings resolved outside React are right from the start; choosing another language reloads
 * the window.
 */
export const WINDOW_LOCALE = resolveWindowLocale();
let activeLocale: MossLocaleCode = WINDOW_LOCALE;
await loadCatalog(WINDOW_LOCALE);

const gtConfigParams = {
  defaultLocale: gtConfig.defaultLocale,
  locales: [gtConfig.defaultLocale, ...gtConfig.locales],
};

void initializeGTSPA({
  ...gtConfigParams,
  locale: WINDOW_LOCALE,
  loadTranslations: async (locale: string) => loaded[locale] ?? {},
  cacheExpiryTime: null,
}).catch((error: unknown) => {
  if (
    error instanceof Error &&
    error.message.includes("initializeGTSPA() cannot be called from the server runtime entry point")
  ) {
    initializeGT(gtConfigParams);
    return;
  }
  throw error;
});

const sourceHashes = new Map<string, string>();

function hashOfSource(source: string): string {
  let hash = sourceHashes.get(source);
  if (hash === undefined) {
    hash = hashSource({ source, dataFormat: "ICU" });
    sourceHashes.set(source, hash);
  }
  return hash;
}

function lookup(
  locale: MossLocaleCode,
  source: string,
  hash: string | undefined,
  catalogs: Translations = loaded,
) {
  if (locale === SOURCE_LOCALE) return undefined;
  const target = catalogs[locale]?.[hash ?? hashOfSource(source)];
  return typeof target === "string" ? target : undefined;
}

/** A `msg()` template as written in `locale`, or its English while no translation exists. */
export function translateMessage(
  locale: MossLocaleCode,
  message: string,
  catalogs?: Translations,
): string {
  const options = decodeOptions(message);
  const source = typeof options?.$_source === "string" ? options.$_source : message;
  const hash = typeof options?.$_hash === "string" ? options.$_hash : undefined;
  return lookup(locale, source, hash, catalogs) ?? source;
}

/**
 * Text that arrives at run time in English (a server status, a shared catalog's description), in
 * the language on screen when a `msg()` lists it; anything else as it came.
 */
export function knownText(text: string, locale: MossLocaleCode = activeLocale): string {
  const target = lookup(locale, text, undefined);
  return target === undefined ? text : gtFallback(target, { $locale: locale, $_fallback: text });
}

/**
 * Resolves a `msg()` string in the language on screen: for tables and code outside React.
 * Components use `<T>` and `useGT()`.
 */
export const m = ((message, variables = {}) => {
  if (typeof message !== "string") return message;
  const decoded = decodeOptions(message);
  const options = typeof decoded?.$_source === "string" ? decoded : variables;
  const source = typeof decoded?.$_source === "string" ? decoded.$_source : message;
  const hash = typeof decoded?.$_hash === "string" ? decoded.$_hash : undefined;
  // Helpers that take a language pass it as `$locale`.
  const requested = options.$locale;
  const locale =
    typeof requested === "string" && isMossLocaleCode(requested) ? requested : activeLocale;
  const target = lookup(locale, source, hash);
  return target === undefined
    ? gtFallback(source, { ...options, $locale: SOURCE_LOCALE })
    : gtFallback(target, { ...options, $locale: locale, $_fallback: source });
}) as MessageResolver;
