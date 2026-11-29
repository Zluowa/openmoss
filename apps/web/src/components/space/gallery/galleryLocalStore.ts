// FILE: galleryLocalStore.ts
// Purpose: What the 资料空间 remembers on this device: tags (on every item kind, standalone
//          defined tags, and note #tag suppressions), descriptions on pictures, saved 合集,
//          folder overrides, and where cards were moved on the canvas.
// Layer: Web client state (zustand, persisted to localStorage)

import { create } from "zustand";

import { isMossImagesAccountIdentityChange } from "~/lib/mossImagesAccountBoundary";

import { normalizeTag, type GalleryCollection } from "./galleryModel";

const STORAGE_KEY = "moss:space-gallery:v1";

interface Persisted {
  readonly tags: Readonly<Record<string, readonly string[]>>;
  readonly definedTags: readonly string[];
  readonly suppressedNoteTags: Readonly<Record<string, readonly string[]>>;
  readonly descriptions: Readonly<Record<string, string>>;
  readonly collections: readonly GalleryCollection[];
  readonly positions: Readonly<Record<string, Readonly<Record<string, { x: number; y: number }>>>>;
  readonly folderAssignments: Readonly<Record<string, string>>;
}

export interface TagSnapshot {
  readonly tags: Readonly<Record<string, readonly string[]>>;
  readonly definedTags: readonly string[];
  readonly suppressedNoteTags: Readonly<Record<string, readonly string[]>>;
  readonly collections: readonly GalleryCollection[];
}

export interface GalleryLocalState extends Persisted {
  readonly createTag: (tag: string) => string | null;
  readonly addTag: (itemKey: string, tag: string) => void;
  readonly addTagsToItems: (itemKeys: readonly string[], tags: readonly string[]) => void;
  readonly removeTag: (
    itemKey: string,
    tag: string,
    options?: { readonly suppressNoteTag?: boolean },
  ) => void;
  readonly removeTagFromItems: (
    itemKeys: readonly string[],
    tag: string,
    options?: { readonly suppressNoteTagKeys?: ReadonlySet<string> },
  ) => void;
  readonly renameTag: (
    oldTag: string,
    newTag: string,
    noteKeysWithOldTag?: readonly string[],
  ) => string | null;
  readonly deleteTag: (tag: string, noteKeysWithTag?: readonly string[]) => TagSnapshot;
  readonly restoreTagSnapshot: (snapshot: TagSnapshot) => void;
  readonly setDescription: (itemKey: string, text: string) => void;
  readonly saveCollection: (title: string, tags: readonly string[]) => GalleryCollection;
  readonly removeCollection: (id: string) => void;
  readonly moveOnCanvas: (container: string, itemKey: string, x: number, y: number) => void;
  readonly resetCanvas: (container: string) => void;
  readonly assignItemFolder: (itemKey: string, folderKey: string | null) => void;
  readonly assignItemsFolder: (itemKeys: readonly string[], folderKey: string | null) => void;
  readonly syncAccountScope: (scopeKey: string, scopeSpaceId?: string | null) => void;
  readonly rehydrate: (options?: { readonly resetScope?: boolean }) => void;
  readonly replaceAll: (next: Partial<Persisted>) => void;
}

const EMPTY: Persisted = {
  tags: {},
  definedTags: [],
  suppressedNoteTags: {},
  descriptions: {},
  collections: [],
  positions: {},
  folderAssignments: {},
};

let activeScope: string | null = null;
let activeRawAccount: string | null = null;
let dirtyWhileHydrating = false;

const storageKeyFor = (scope: string | null) => (scope ? `${STORAGE_KEY}:${scope}` : STORAGE_KEY);

function parseIdentityTuple(raw: string): readonly unknown[] | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[")) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseScopeInput(
  input: string,
  explicitSpaceId?: string | null,
): { readonly rawAccount: string; readonly spaceId: string | null } {
  const trimmed = input.trim();
  if (explicitSpaceId !== undefined) {
    return {
      rawAccount: trimmed,
      spaceId: explicitSpaceId?.trim() || null,
    };
  }
  if (!trimmed) return { rawAccount: "", spaceId: null };
  if (trimmed.startsWith("[")) {
    if (parseIdentityTuple(trimmed)) {
      return { rawAccount: trimmed, spaceId: null };
    }
    const splitAt = trimmed.lastIndexOf("]:");
    if (splitAt !== -1) {
      const candidateAccount = trimmed.slice(0, splitAt + 1);
      if (parseIdentityTuple(candidateAccount)) {
        return {
          rawAccount: candidateAccount,
          spaceId: trimmed.slice(splitAt + 2).trim() || null,
        };
      }
    }
  }
  return { rawAccount: trimmed.replace(/:+$/u, "").trim(), spaceId: null };
}

function hasUnsettledAuthLanes(rawAccount: string | null): boolean {
  if (!rawAccount) return true;
  const tuple = parseIdentityTuple(rawAccount);
  if (!tuple) return false;
  return tuple[0] === null || tuple[3] === null || (tuple[6] === null && tuple[7] === null);
}

/**
 * Derives a canonical, hydration-stable storage scope key from an account identity string
 * (either a `readMossImagesAccountIdentity` JSON tuple or a plain account label) and
 * optional `scopeSpaceId`.
 *
 * For JSON identity tuples, keys ONLY on authenticated identities (`phone:<id>[:<realm>]`,
 * `cloud:<id>[:<realm>]`, `ent:<id>`) and ignores `null` vs `false` on unauthenticated lanes.
 * Returns `null` when all slots are unsettled or no lane is authenticated yet.
 */
export function canonicalGalleryAccountScope(
  account: string,
  scopeSpaceId?: string | null,
): string | null {
  const { rawAccount, spaceId } = parseScopeInput(account, scopeSpaceId);
  if (!rawAccount) return null;
  const tuple = parseIdentityTuple(rawAccount);
  if (tuple) {
    const lanes: string[] = [];
    if (tuple[0] === true && typeof tuple[1] === "string" && tuple[1].trim()) {
      const id = tuple[1].trim();
      const realm = typeof tuple[2] === "string" ? tuple[2].trim() : "";
      lanes.push(realm ? `phone:${id}:${realm}` : `phone:${id}`);
    }
    if (tuple[3] === true && typeof tuple[4] === "string" && tuple[4].trim()) {
      const id = tuple[4].trim();
      const realm = typeof tuple[5] === "string" ? tuple[5].trim() : "";
      lanes.push(realm ? `cloud:${id}:${realm}` : `cloud:${id}`);
    }
    // `readMossImagesAccountIdentity` puts `[keyPrefix, active]` at indices [6, 7];
    // tolerate `[active, keyPrefix]` as well since string vs boolean types are disjoint.
    const entId =
      tuple[7] === true && typeof tuple[6] === "string" && tuple[6].trim()
        ? tuple[6].trim()
        : tuple[6] === true && typeof tuple[7] === "string" && tuple[7].trim()
          ? tuple[7].trim()
          : null;
    if (entId) lanes.push(`ent:${entId}`);
    if (lanes.length === 0) return null;
    const canonicalAccount = lanes.join("|");
    return spaceId ? `${canonicalAccount}:space:${spaceId}` : canonicalAccount;
  }
  return spaceId ? `${rawAccount}:space:${spaceId}` : rawAccount;
}

function uniqueNormalized(input: readonly string[] | undefined): string[] {
  if (!Array.isArray(input)) return [];
  return [
    ...new Set(
      input
        .filter((v): v is string => typeof v === "string")
        .map(normalizeTag)
        .filter(Boolean),
    ),
  ];
}

function normalizeRecord(
  input: Readonly<Record<string, readonly string[]>> | undefined,
): Record<string, readonly string[]> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, readonly string[]> = {};
  for (const [key, list] of Object.entries(input)) {
    const clean = uniqueNormalized(list);
    if (clean.length > 0) out[key] = clean;
  }
  return out;
}

function normalizeCollections(
  input: readonly GalleryCollection[] | undefined,
): GalleryCollection[] {
  if (!Array.isArray(input)) return [];
  const out: GalleryCollection[] = [];
  for (const entry of input) {
    if (!entry || typeof entry.id !== "string") continue;
    const tags = uniqueNormalized(entry.tags);
    if (tags.length === 0) continue;
    out.push({
      id: entry.id,
      title: entry.title?.trim() || tags.map((tag) => `#${tag}`).join(" "),
      tags,
    });
  }
  return out;
}

function normalizePersisted(parsed: Partial<Persisted>): Persisted {
  return {
    tags: normalizeRecord(parsed.tags),
    definedTags: uniqueNormalized(parsed.definedTags),
    suppressedNoteTags: normalizeRecord(parsed.suppressedNoteTags),
    descriptions:
      parsed.descriptions && typeof parsed.descriptions === "object" ? parsed.descriptions : {},
    collections: normalizeCollections(parsed.collections),
    positions: parsed.positions && typeof parsed.positions === "object" ? parsed.positions : {},
    folderAssignments:
      parsed.folderAssignments && typeof parsed.folderAssignments === "object"
        ? parsed.folderAssignments
        : {},
  };
}

function readRawKey(key: string): Persisted | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? normalizePersisted(JSON.parse(raw) as Partial<Persisted>) : null;
  } catch {
    return null;
  }
}

function read(scope: string | null = activeScope): Persisted {
  return readRawKey(storageKeyFor(scope)) ?? EMPTY;
}

function isPersistedNonEmpty(state: Persisted): boolean {
  return (
    Object.keys(state.tags).length > 0 ||
    state.definedTags.length > 0 ||
    Object.keys(state.suppressedNoteTags).length > 0 ||
    Object.keys(state.descriptions).length > 0 ||
    state.collections.length > 0 ||
    Object.keys(state.positions).length > 0 ||
    Object.keys(state.folderAssignments).length > 0
  );
}

function mergeRecord(
  base: Readonly<Record<string, readonly string[]>>,
  overlay: Readonly<Record<string, readonly string[]>>,
): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = { ...base };
  for (const [key, list] of Object.entries(overlay)) {
    setRecordEntry(out, key, uniqueNormalized([...(out[key] ?? []), ...list]));
  }
  return out;
}

function mergePersisted(base: Persisted, overlay: Persisted): Persisted {
  const collectionIds = new Set(base.collections.map((entry) => entry.id));
  const collections = [
    ...base.collections,
    ...overlay.collections.filter((entry) => !collectionIds.has(entry.id)),
  ];
  const positions: Record<string, Readonly<Record<string, { x: number; y: number }>>> = {
    ...base.positions,
  };
  for (const [container, entries] of Object.entries(overlay.positions)) {
    positions[container] = { ...positions[container], ...entries };
  }
  return {
    tags: mergeRecord(base.tags, overlay.tags),
    definedTags: uniqueNormalized([...base.definedTags, ...overlay.definedTags]),
    suppressedNoteTags: mergeRecord(base.suppressedNoteTags, overlay.suppressedNoteTags),
    descriptions: { ...base.descriptions, ...overlay.descriptions },
    collections,
    positions,
    folderAssignments: { ...base.folderAssignments, ...overlay.folderAssignments },
  };
}

function write(state: Persisted, scope: string | null = activeScope): void {
  try {
    const {
      tags,
      definedTags,
      suppressedNoteTags,
      descriptions,
      collections,
      positions,
      folderAssignments,
    } = state;
    globalThis.localStorage?.setItem(
      storageKeyFor(scope),
      JSON.stringify({
        tags,
        definedTags,
        suppressedNoteTags,
        descriptions,
        collections,
        positions,
        folderAssignments,
      }),
    );
  } catch {
    // Private windows and full storage keep working for this visit only.
  }
}

function setRecordEntry(
  record: Record<string, readonly string[]>,
  key: string,
  list: readonly string[],
): void {
  if (list.length > 0) record[key] = list;
  else delete record[key];
}

export const useGalleryLocalStore = create<GalleryLocalState>((set, get) => {
  const update = (patch: Partial<Persisted>) => {
    set(patch);
    if (activeScope === null || hasUnsettledAuthLanes(activeRawAccount)) {
      dirtyWhileHydrating = true;
    }
    write(get());
  };
  return {
    ...read(null),
    createTag: (tag) => {
      const clean = normalizeTag(tag);
      if (!clean) return null;
      if (!get().definedTags.includes(clean))
        update({ definedTags: [...get().definedTags, clean] });
      return clean;
    },
    addTag: (itemKey, tag) => get().addTagsToItems([itemKey], [tag]),
    addTagsToItems: (itemKeys, tags) => {
      const cleanTags = uniqueNormalized(tags);
      if (itemKeys.length === 0 || cleanTags.length === 0) return;
      const state = get();
      const nextTags = { ...state.tags };
      const nextSuppressed = { ...state.suppressedNoteTags };
      let changed = false;
      for (const itemKey of itemKeys) {
        const merged = uniqueNormalized([...(nextTags[itemKey] ?? []), ...cleanTags]);
        if (merged.length !== (nextTags[itemKey]?.length ?? 0)) {
          nextTags[itemKey] = merged;
          changed = true;
        }
        const suppressed = nextSuppressed[itemKey];
        if (suppressed?.some((entry) => cleanTags.includes(entry))) {
          setRecordEntry(
            nextSuppressed,
            itemKey,
            suppressed.filter((entry) => !cleanTags.includes(entry)),
          );
          changed = true;
        }
      }
      if (changed) update({ tags: nextTags, suppressedNoteTags: nextSuppressed });
    },
    removeTag: (itemKey, tag, options) =>
      get().removeTagFromItems(
        [itemKey],
        tag,
        options?.suppressNoteTag ? { suppressNoteTagKeys: new Set([itemKey]) } : undefined,
      ),
    removeTagFromItems: (itemKeys, tag, options) => {
      const clean = normalizeTag(tag);
      if (!clean || itemKeys.length === 0) return;
      const state = get();
      const nextTags = { ...state.tags };
      const nextSuppressed = { ...state.suppressedNoteTags };
      for (const itemKey of itemKeys) {
        setRecordEntry(
          nextTags,
          itemKey,
          uniqueNormalized(nextTags[itemKey]).filter((e) => e !== clean),
        );
        if (options?.suppressNoteTagKeys?.has(itemKey)) {
          setRecordEntry(
            nextSuppressed,
            itemKey,
            uniqueNormalized([...(nextSuppressed[itemKey] ?? []), clean]),
          );
        }
      }
      update({ tags: nextTags, suppressedNoteTags: nextSuppressed });
    },
    renameTag: (oldTag, newTag, noteKeysWithOldTag = []) => {
      const from = normalizeTag(oldTag);
      const to = normalizeTag(newTag);
      if (!from || !to || from === to) return null;
      const state = get();
      const nextTags: Record<string, readonly string[]> = {};
      for (const [key, list] of Object.entries(state.tags)) {
        setRecordEntry(nextTags, key, uniqueNormalized(list.map((e) => (e === from ? to : e))));
      }
      const nextSuppressed = { ...state.suppressedNoteTags };
      for (const noteKey of noteKeysWithOldTag) {
        if (uniqueNormalized(state.suppressedNoteTags[noteKey]).includes(from)) {
          continue;
        }
        setRecordEntry(
          nextSuppressed,
          noteKey,
          uniqueNormalized([...(nextSuppressed[noteKey] ?? []), from]).filter((e) => e !== to),
        );
        setRecordEntry(nextTags, noteKey, uniqueNormalized([...(nextTags[noteKey] ?? []), to]));
      }
      update({
        definedTags: uniqueNormalized(state.definedTags.map((e) => (e === from ? to : e))),
        tags: nextTags,
        suppressedNoteTags: nextSuppressed,
        collections: state.collections.map((c) => ({
          id: c.id,
          title: c.title,
          tags: uniqueNormalized(c.tags.map((e) => (e === from ? to : e))),
        })),
      });
      return to;
    },
    deleteTag: (tag, noteKeysWithTag = []) => {
      const clean = normalizeTag(tag);
      const state = get();
      const snapshot: TagSnapshot = {
        tags: state.tags,
        definedTags: state.definedTags,
        suppressedNoteTags: state.suppressedNoteTags,
        collections: state.collections,
      };
      if (!clean) return snapshot;
      const nextTags: Record<string, readonly string[]> = {};
      for (const [key, list] of Object.entries(state.tags)) {
        setRecordEntry(
          nextTags,
          key,
          uniqueNormalized(list).filter((e) => e !== clean),
        );
      }
      const nextSuppressed = { ...state.suppressedNoteTags };
      for (const noteKey of noteKeysWithTag) {
        setRecordEntry(
          nextSuppressed,
          noteKey,
          uniqueNormalized([...(nextSuppressed[noteKey] ?? []), clean]),
        );
      }
      update({
        definedTags: state.definedTags.filter((e) => e !== clean),
        tags: nextTags,
        suppressedNoteTags: nextSuppressed,
        collections: state.collections
          .map((c) => ({
            id: c.id,
            title: c.title,
            tags: uniqueNormalized(c.tags).filter((e) => e !== clean),
          }))
          .filter((c) => c.tags.length > 0),
      });
      return snapshot;
    },
    restoreTagSnapshot: (snapshot) =>
      update({
        tags: normalizeRecord(snapshot.tags),
        definedTags: uniqueNormalized(snapshot.definedTags),
        suppressedNoteTags: normalizeRecord(snapshot.suppressedNoteTags),
        collections: normalizeCollections(snapshot.collections),
      }),
    setDescription: (itemKey, text) =>
      update({ descriptions: { ...get().descriptions, [itemKey]: text } }),
    saveCollection: (title, tags) => {
      const cleanTags = uniqueNormalized(tags);
      const collection: GalleryCollection = {
        id: `collection-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
        title: title.trim() || cleanTags.map((tag) => `#${tag}`).join(" "),
        tags: cleanTags,
      };
      update({ collections: [...get().collections, collection] });
      return collection;
    },
    removeCollection: (id) =>
      update({ collections: get().collections.filter((entry) => entry.id !== id) }),
    moveOnCanvas: (container, itemKey, x, y) =>
      update({
        positions: {
          ...get().positions,
          [container]: { ...get().positions[container], [itemKey]: { x, y } },
        },
      }),
    resetCanvas: (container) => {
      const { [container]: _removed, ...rest } = get().positions;
      update({ positions: rest });
    },
    assignItemFolder: (itemKey, folderKey) => get().assignItemsFolder([itemKey], folderKey),
    assignItemsFolder: (itemKeys, folderKey) => {
      const next = { ...get().folderAssignments };
      for (const itemKey of itemKeys) {
        if (folderKey === null) delete next[itemKey];
        else next[itemKey] = folderKey;
      }
      update({ folderAssignments: next });
    },
    syncAccountScope: (scopeKey, scopeSpaceId) => {
      const { rawAccount } = parseScopeInput(scopeKey, scopeSpaceId);
      const nextScope = canonicalGalleryAccountScope(scopeKey, scopeSpaceId);
      const previousScope = activeScope;
      const previousRawAccount = activeRawAccount;

      if (nextScope === previousScope) {
        activeRawAccount = rawAccount || previousRawAccount;
        if (!hasUnsettledAuthLanes(activeRawAccount) && nextScope !== null) {
          dirtyWhileHydrating = false;
        }
        if (
          nextScope === null &&
          previousRawAccount === null &&
          !dirtyWhileHydrating &&
          !isPersistedNonEmpty(get())
        ) {
          const legacy = readRawKey(STORAGE_KEY);
          if (legacy && isPersistedNonEmpty(legacy)) set(legacy);
        }
        return;
      }

      const isHydration =
        previousRawAccount === null ||
        (rawAccount !== "" && !isMossImagesAccountIdentityChange(previousRawAccount, rawAccount));

      activeScope = nextScope;
      activeRawAccount = rawAccount || previousRawAccount || "__signed_out__";

      if (nextScope === null) {
        dirtyWhileHydrating = false;
        set(EMPTY);
        return;
      }

      const storedForScope = readRawKey(storageKeyFor(nextScope));
      if (storedForScope) {
        if (isHydration && dirtyWhileHydrating) {
          const merged = mergePersisted(storedForScope, get());
          dirtyWhileHydrating = hasUnsettledAuthLanes(activeRawAccount);
          set(merged);
          write(merged, nextScope);
          return;
        }
        dirtyWhileHydrating = false;
        set(storedForScope);
        return;
      }

      if (isHydration) {
        const current = get();
        const candidate =
          dirtyWhileHydrating || isPersistedNonEmpty(current)
            ? current
            : (readRawKey(STORAGE_KEY) ?? EMPTY);
        dirtyWhileHydrating = hasUnsettledAuthLanes(activeRawAccount) && dirtyWhileHydrating;
        set(candidate);
        if (isPersistedNonEmpty(candidate)) {
          write(candidate, nextScope);
        }
        return;
      }

      dirtyWhileHydrating = false;
      set(EMPTY);
    },
    rehydrate: (options) => {
      if (options?.resetScope) {
        activeScope = null;
        activeRawAccount = null;
        dirtyWhileHydrating = false;
      }
      set(read(activeScope));
    },
    replaceAll: (next) => {
      activeScope = null;
      activeRawAccount = null;
      dirtyWhileHydrating = false;
      const normalized = normalizePersisted({ ...EMPTY, ...next });
      set(normalized);
      write(normalized, null);
    },
  };
});
