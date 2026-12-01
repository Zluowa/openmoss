import {
  PageId,
  type LibraryFolder,
  type LibraryItem,
  type Page,
  type PageSpace,
} from "@moss/contracts";
import { describe, expect, it } from "vitest";

import { libraryItem, pageItem, type SpaceItem } from "../spaceItems";
import {
  buildGalleryTree,
  collectionItems,
  countTags,
  fileIntoSpaces,
  filterSearchResult,
  fitCanvas,
  folderSummary,
  layoutCanvas,
  noteBlocks,
  noteHashtags,
  parseTagInput,
  searchGallery,
} from "./galleryModel";
import { canonicalGalleryAccountScope, useGalleryLocalStore } from "./galleryLocalStore";

const T = "2026-11-20T09:00:00.000Z";

function page(id: string, overrides: Partial<Page> = {}): Page {
  return {
    id: PageId.makeUnsafe(id),
    scopeSpaceId: null,
    spaceId: null,
    parentPageId: null,
    rootPageId: PageId.makeUnsafe(id),
    title: id,
    kind: "page",
    sourceThreadId: null,
    pinned: false,
    trashedAt: null,
    assetIds: [],
    automationIds: [],
    createdAt: T,
    updatedAt: T,
    revision: 1,
    ...overrides,
  } as Page;
}

function space(id: string, title: string): PageSpace {
  return {
    id,
    scopeSpaceId: null,
    rootPageId: PageId.makeUnsafe(`${id}-root`),
    title,
    revision: 1,
    trashedAt: null,
    createdAt: T,
    updatedAt: T,
  } as PageSpace;
}

function image(id: string, folderId: string | null, updatedAt = T): SpaceItem {
  return libraryItem({
    id,
    title: `${id}.png`,
    kind: "image",
    source: "upload",
    sourceCli: null,
    path: `/pictures/${id}.png`,
    mimeType: "image/png",
    size: 1000,
    favorite: false,
    folderId,
    trashedAt: null,
    originationThreadId: null,
    createdAt: T,
    updatedAt,
  } as unknown as LibraryItem);
}

const folder = (id: string, title: string): LibraryFolder => ({
  id,
  title,
  createdAt: T,
  updatedAt: T,
});

describe("buildGalleryTree", () => {
  it("makes a 资料空间 and the 资料库 folder of the same name one folder", () => {
    const brand = space("space-brand", "品牌");
    const note = pageItem(
      page("brief", {
        spaceId: brand.id,
        rootPageId: brand.rootPageId,
        parentPageId: brand.rootPageId,
      }),
    );
    const root = pageItem(page("space-brand-root", { spaceId: brand.id }));
    const tree = buildGalleryTree({
      items: [note, root, image("logo", "lib-brand"), image("loose", null)],
      spaces: [brand],
      libraryFolders: [folder("lib-brand", "品牌"), folder("lib-cars", "汽车")],
    });
    expect(tree.folders.map((entry) => entry.title)).toEqual(["品牌", "汽车"]);
    const merged = tree.folders[0]!;
    expect(merged.items.map((item) => item.key)).toEqual(["page:brief", "library:logo"]);
    expect(folderSummary(merged)).toBe("1 document · 1 image");
    expect(folderSummary(tree.folders[1]!)).toBe("Empty folder");
    // A space's root page is the folder itself, not a card inside it.
    expect(tree.loose.map((item) => item.key)).toEqual(["library:loose"]);
  });
});

describe("notes", () => {
  const markdown = [
    "# 本周",
    "Locus",
    "- [ ] 定下图标 #logo",
    "- [x] 默认用画廊",
    "- 量一下谷仓门",
    "![草图](https://example.com/a.png)",
    "颜色参考 #黑白 和 #typography。",
    "> 少，但是更好",
  ].join("\n");

  it("reads headings, tasks, bullets, images and paragraphs", () => {
    expect(noteBlocks(markdown).map((block) => block.type)).toEqual([
      "heading",
      "paragraph",
      "task",
      "task",
      "bullet",
      "image",
      "paragraph",
      "quote",
    ]);
    expect(noteBlocks(markdown)[3]).toEqual({ type: "task", text: "默认用画廊", done: true });
  });

  it("finds #tags but not headings", () => {
    expect(noteHashtags(markdown)).toEqual(["logo", "黑白", "typography"]);
  });
});

describe("searchGallery", () => {
  const items = [image("logo-dark", null), image("barn", null), pageItem(page("brief"))];
  const tags: Record<string, string[]> = {
    "library:logo-dark": ["logo", "black and white"],
    "library:barn": ["barn", "black and white"],
    "page:brief": ["logo"],
  };
  const base = {
    items,
    folders: [],
    tagsOf: (item: SpaceItem) => tags[item.key] ?? [],
    textOf: (item: SpaceItem) => (item.key === "page:brief" ? "a notes app" : ""),
  };

  it("offers tags matching what was typed", () => {
    const result = searchGallery({ ...base, query: "lo", tags: [] });
    expect(result.matchingTags.map((entry) => entry.tag)).toEqual(["logo"]);
    expect(result.items.map((item) => item.key)).toEqual(["library:logo-dark", "page:brief"]);
  });

  it("finds a title whatever spaces and joining marks were typed", () => {
    const reader = pageItem(page("静读 · 小说阅读器"));
    const result = searchGallery({ ...base, items: [reader], query: "静读 小说", tags: [] });
    expect(result.items).toEqual([reader]);
  });

  it("narrows by every chosen tag and offers related tags", () => {
    const result = searchGallery({ ...base, query: "", tags: ["logo"] });
    expect(result.items).toHaveLength(2);
    expect(result.relatedTags).toEqual([{ tag: "black and white", count: 1 }]);
    expect(result.counts).toMatchObject({ image: 1, note: 1, folder: 0 });
    expect(filterSearchResult(result, "image").items.map((item) => item.key)).toEqual([
      "library:logo-dark",
    ]);
  });

  it("matches note text", () => {
    expect(
      searchGallery({ ...base, query: "notes app", tags: [] }).items.map((item) => item.key),
    ).toEqual(["page:brief"]);
  });

  it("collections hold what carries all their tags", () => {
    const collection = { id: "c", title: "Logo", tags: ["logo", "black and white"] };
    expect(collectionItems(collection, items, base.tagsOf).map((item) => item.key)).toEqual([
      "library:logo-dark",
    ]);
  });
});

describe("layout", () => {
  it("packs a cluster's pictures in rows at their proportions", () => {
    const pictures = [image("a", null), image("b", null), image("c", null)];
    const layout = layoutCanvas([{ id: "g", label: "图片", items: pictures }], (item) =>
      item.key === "library:a" ? 2 : 1,
    );
    expect(layout.items.get("library:a")).toMatchObject({ x: 0, width: 240, height: 120 });
    expect(layout.items.get("library:b")).toMatchObject({ x: 248, width: 120 });
    expect(layout.labels).toEqual([{ id: "g", label: "图片", x: 0, y: 0 }]);
  });

  it("fits bounds into a viewport without enlarging", () => {
    expect(
      fitCanvas({ x: 0, y: 0, width: 100, height: 100 }, { width: 1000, height: 600 }),
    ).toEqual({ scale: 1, x: 450, y: 250 });
  });
});

describe("folderAssignments overrides", () => {
  it("files loose items without DB folder columns into assigned folders and spaces", () => {
    const space = {
      id: "space-brand" as never,
      scopeSpaceId: null,
      rootPageId: "root-brand" as never,
      title: "品牌方向",
      revision: 1,
      trashedAt: null,
      createdAt: "2026-11-20T00:00:00.000Z",
      updatedAt: "2026-11-20T00:00:00.000Z",
    };
    const looseOutput = {
      key: "output:out-1",
      kind: "file" as const,
      title: "report.html",
      spaceId: null,
      pinned: false,
      trashedAt: null,
      createdAt: "2026-11-21T00:00:00.000Z",
      updatedAt: "2026-11-21T00:00:00.000Z",
      sourceThreadId: "thread-1",
      source: {
        type: "output" as const,
        output: {
          id: "out-1",
          kind: "file" as const,
          title: "report.html",
          path: "report.html",
          workspaceRoot: "D:/repo",
          threadId: "thread-1" as never,
          threadTitle: "工作对话",
          updatedAt: "2026-11-21T00:00:00.000Z",
          trashedAt: null,
        },
      },
    };
    const assignments = { "output:out-1": "space:space-brand" };
    const filed = fileIntoSpaces({
      items: [looseOutput],
      spaces: [space],
      libraryFolders: [],
      folderAssignments: assignments,
    });
    expect(filed[0]?.spaceId).toBe("space-brand");

    const tree = buildGalleryTree({
      items: filed,
      spaces: [space],
      libraryFolders: [],
      folderAssignments: assignments,
    });
    expect(tree.loose).toHaveLength(0);
    expect(tree.folders[0]?.items.map((item) => item.key)).toEqual(["output:out-1"]);
  });
});

describe("tag parsing, counting and local store lifecycle", () => {
  it("parses comma/space separated tags, strips #, normalizes case, and deduplicates", () => {
    expect(parseTagInput("#Logo, 配色，LOGO  设计  #")).toEqual(["logo", "配色", "设计"]);
    expect(parseTagInput("   ,,,  ")).toEqual([]);
  });

  it("includes standalone defined tags with count 0 and deduplicates per item", () => {
    const items = [pageItem(page("doc-1")), image("img-1", null)];
    const counts = countTags(
      items,
      (item) => (item.key === "page:doc-1" ? ["Logo", "logo", "文档"] : ["logo"]),
      ["归档", "Logo"],
    );
    expect(counts).toEqual([
      { tag: "logo", count: 2 },
      { tag: "文档", count: 1 },
      { tag: "归档", count: 0 },
    ]);
  });

  it("handles create, batch add, normalized remove, note suppression, rename, delete + undo, and account isolation", () => {
    const storageMap = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
      },
    });

    try {
      const store = useGalleryLocalStore.getState();
      store.replaceAll({
        tags: { "page:doc-1": ["Logo"] },
        collections: [{ id: "c-1", title: "标志集", tags: ["Logo", "黑白"] }],
      });

      // Normalized removal cleans mixed-case stored tags.
      useGalleryLocalStore.getState().removeTag("page:doc-1", "logo");
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toBeUndefined();

      // Standalone create + batch add across non-image items.
      expect(useGalleryLocalStore.getState().createTag("#重点")).toBe("重点");
      useGalleryLocalStore
        .getState()
        .addTagsToItems(["page:doc-1", "page:sheet-1"], ["重点", "logo"]);
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toEqual(["重点", "logo"]);
      expect(useGalleryLocalStore.getState().tags["page:sheet-1"]).toEqual(["重点", "logo"]);

      // Rename updates definedTags, item tags, note #hashtag suppression, and collections.
      expect(useGalleryLocalStore.getState().renameTag("logo", "标志", ["page:note-hash"])).toBe(
        "标志",
      );
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toEqual(["重点", "标志"]);
      expect(useGalleryLocalStore.getState().tags["page:note-hash"]).toEqual(["标志"]);
      expect(useGalleryLocalStore.getState().suppressedNoteTags["page:note-hash"]).toEqual([
        "logo",
      ]);
      expect(useGalleryLocalStore.getState().collections[0]?.tags).toEqual(["标志", "黑白"]);

      // Delete removes across everything and returns an undoable snapshot.
      const snapshot = useGalleryLocalStore.getState().deleteTag("标志", ["page:note-2"]);
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toEqual(["重点"]);
      expect(useGalleryLocalStore.getState().suppressedNoteTags["page:note-2"]).toEqual(["标志"]);
      expect(useGalleryLocalStore.getState().collections[0]?.tags).toEqual(["黑白"]);

      useGalleryLocalStore.getState().restoreTagSnapshot(snapshot);
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toEqual(["重点", "标志"]);
      expect(useGalleryLocalStore.getState().collections[0]?.tags).toEqual(["标志", "黑白"]);

      // Persistence & account scope isolation.
      useGalleryLocalStore.getState().syncAccountScope("acct-a:");
      useGalleryLocalStore.getState().addTag("page:doc-1", "仅A可见");
      useGalleryLocalStore.getState().syncAccountScope("acct-b:");
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toBeUndefined();
      useGalleryLocalStore.getState().addTag("page:doc-2", "仅B可见");
      useGalleryLocalStore.getState().syncAccountScope("acct-a:");
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toContain("仅a可见");
      expect(useGalleryLocalStore.getState().tags["page:doc-2"]).toBeUndefined();

      // Rehydrate restores persisted tags cleanly.
      useGalleryLocalStore.getState().rehydrate();
      expect(useGalleryLocalStore.getState().tags["page:doc-1"]).toContain("仅a可见");
    } finally {
      useGalleryLocalStore.getState().replaceAll({});
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("derives canonical hydration-stable scope keys ignoring null vs false unauthenticated lanes", () => {
    expect(canonicalGalleryAccountScope("[null,null,null,null,null,null,null,null]")).toBeNull();
    expect(canonicalGalleryAccountScope('[false,null,"cn",false,null,"cn",null,false]')).toBeNull();
    expect(canonicalGalleryAccountScope('[true,"u1","cn",null,null,null,null,null]')).toBe(
      "phone:u1:cn",
    );
    expect(canonicalGalleryAccountScope('[true,"u1","cn",false,null,"cn",null,false]')).toBe(
      "phone:u1:cn",
    );
    expect(canonicalGalleryAccountScope('[false,null,"cn",true,"c1","global",null,false]')).toBe(
      "cloud:c1:global",
    );
    expect(canonicalGalleryAccountScope('[true,"u1","cn",true,"c1","global","ent_k",true]')).toBe(
      "phone:u1:cn|cloud:c1:global|ent:ent_k",
    );
    expect(
      canonicalGalleryAccountScope('[true,"u1","cn",false,null,"cn",null,false]', "space-1"),
    ).toBe("phone:u1:cn:space:space-1");
  });

  it("preserves legacy v1 data across cold-start hydration without creating dead keys or EMPTY tombstones", () => {
    const storageMap = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
      },
    });

    try {
      storageMap.set(
        "moss:space-gallery:v1",
        JSON.stringify({
          tags: { "page:legacy": ["重要"] },
          definedTags: ["旧分类"],
          suppressedNoteTags: { "page:old-note": ["废弃"] },
          descriptions: { "library:pic-1": "老照片说明" },
          collections: [{ id: "col-1", title: "老合集", tags: ["重要"] }],
          positions: { home: { "page:legacy": { x: 12, y: 34 } } },
          folderAssignments: { "output:1": "space:s1" },
        }),
      );
      useGalleryLocalStore.getState().rehydrate({ resetScope: true });

      // Cold start: all auth queries still null -> must not create dead `[null,...]` key.
      useGalleryLocalStore
        .getState()
        .syncAccountScope("[null,null,null,null,null,null,null,null]", null);
      expect([...storageMap.keys()]).toEqual(["moss:space-gallery:v1"]);
      expect(useGalleryLocalStore.getState().tags["page:legacy"]).toEqual(["重要"]);

      // Phone settles first while cloud & enterprise are still null.
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",null,null,null,null,null]', null);
      expect(useGalleryLocalStore.getState().tags["page:legacy"]).toEqual(["重要"]);
      expect(useGalleryLocalStore.getState().definedTags).toEqual(["旧分类"]);
      expect(useGalleryLocalStore.getState().descriptions["library:pic-1"]).toBe("老照片说明");
      expect(useGalleryLocalStore.getState().collections).toEqual([
        { id: "col-1", title: "老合集", tags: ["重要"] },
      ]);
      expect(useGalleryLocalStore.getState().positions.home?.["page:legacy"]).toEqual({
        x: 12,
        y: 34,
      });
      expect(useGalleryLocalStore.getState().folderAssignments["output:1"]).toBe("space:s1");

      // Cloud & enterprise settle to false -> same canonical scope, zero wipe.
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",false,null,"cn",null,false]', null);
      expect(useGalleryLocalStore.getState().tags["page:legacy"]).toEqual(["重要"]);
      expect(useGalleryLocalStore.getState().definedTags).toEqual(["旧分类"]);
      expect([...storageMap.keys()].toSorted()).toEqual([
        "moss:space-gallery:v1",
        "moss:space-gallery:v1:phone:u1:cn",
      ]);
    } finally {
      useGalleryLocalStore.getState().replaceAll({});
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("keeps tags saved while unauthenticated lanes are null across settle, offline reload, and isolates user switches without EMPTY tombstones", () => {
    const storageMap = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
      },
    });

    try {
      useGalleryLocalStore.getState().rehydrate({ resetScope: true });

      // Hydrate phone while cloud/enterprise are still null, and save tags before they settle.
      useGalleryLocalStore
        .getState()
        .syncAccountScope("[null,null,null,null,null,null,null,null]", null);
      useGalleryLocalStore.getState().addTag("page:early", "预加载标签");
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",null,null,null,null,null]', null);
      useGalleryLocalStore.getState().addTag("page:mid", "待结算标签");

      // Cloud & enterprise settle to false -> both tags remain.
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",false,null,"cn",null,false]', null);
      expect(useGalleryLocalStore.getState().tags["page:early"]).toEqual(["预加载标签"]);
      expect(useGalleryLocalStore.getState().tags["page:mid"]).toEqual(["待结算标签"]);

      // Simulate reload while offline (cloud/enterprise stay null) -> tags still load cleanly.
      useGalleryLocalStore.getState().rehydrate({ resetScope: true });
      useGalleryLocalStore
        .getState()
        .syncAccountScope("[null,null,null,null,null,null,null,null]", null);
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",null,null,null,null,null]', null);
      expect(useGalleryLocalStore.getState().tags["page:early"]).toEqual(["预加载标签"]);
      expect(useGalleryLocalStore.getState().tags["page:mid"]).toEqual(["待结算标签"]);

      // Switch to a different authenticated user (u1 -> u2):
      // isolates cleanly and MUST NOT write an EMPTY tombstone for u2.
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u2","cn",false,null,"cn",null,false]', null);
      expect(useGalleryLocalStore.getState().tags).toEqual({});
      expect(storageMap.has("moss:space-gallery:v1:phone:u2:cn")).toBe(false);

      // Rehydrating u2 does not leak u1 or legacy storage either.
      useGalleryLocalStore.getState().rehydrate();
      expect(useGalleryLocalStore.getState().tags).toEqual({});
      expect(storageMap.has("moss:space-gallery:v1:phone:u2:cn")).toBe(false);

      // Only real user mutations persist u2's scoped entry.
      useGalleryLocalStore.getState().addTag("page:u2-only", "仅u2");
      expect(storageMap.has("moss:space-gallery:v1:phone:u2:cn")).toBe(true);

      // Switching back to u1 restores u1 without u2's tags.
      useGalleryLocalStore
        .getState()
        .syncAccountScope('[true,"u1","cn",false,null,"cn",null,false]', null);
      expect(useGalleryLocalStore.getState().tags["page:mid"]).toEqual(["待结算标签"]);
      expect(useGalleryLocalStore.getState().tags["page:u2-only"]).toBeUndefined();
    } finally {
      useGalleryLocalStore.getState().replaceAll({});
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });

  it("does not resurrect previously suppressed note #hashtags during renameTag", () => {
    const storageMap = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        clear: () => {
          storageMap.clear();
        },
      },
    });

    try {
      useGalleryLocalStore.getState().replaceAll({});
      // User explicitly removed markdown `#todo` from `page:note-suppressed`.
      useGalleryLocalStore
        .getState()
        .removeTag("page:note-suppressed", "todo", { suppressNoteTag: true });
      expect(useGalleryLocalStore.getState().suppressedNoteTags["page:note-suppressed"]).toEqual([
        "todo",
      ]);

      // Renaming `#todo` -> `#done` when markdown scan returns both notes must keep
      // `page:note-suppressed` untagged while still migrating `page:note-active`.
      expect(
        useGalleryLocalStore
          .getState()
          .renameTag("todo", "done", ["page:note-active", "page:note-suppressed"]),
      ).toBe("done");
      expect(useGalleryLocalStore.getState().tags["page:note-active"]).toEqual(["done"]);
      expect(useGalleryLocalStore.getState().suppressedNoteTags["page:note-active"]).toEqual([
        "todo",
      ]);
      expect(useGalleryLocalStore.getState().tags["page:note-suppressed"]).toBeUndefined();
      expect(useGalleryLocalStore.getState().suppressedNoteTags["page:note-suppressed"]).toEqual([
        "todo",
      ]);
    } finally {
      useGalleryLocalStore.getState().replaceAll({});
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: prevStorage,
      });
    }
  });
});
