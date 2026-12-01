// FILE: spaceWelcome.ts
// Purpose: What a person finds in an empty 资料空间. On the home, a 欢迎 note with things to
//          try. Beside it, 「苔」: a small book about moss in the making — five classical poems
//          on moss, each set beside a photograph made for it, a three-panel 空山返照 that the
//          grid joins back into one picture, the book's notes, colour, specimens, proofs and
//          poster, its exhibition deck and its print budget. Moss is 苔: the samples are the
//          brand's own idea, slow things growing, told in the space's own cards.
// Layer: Space UI (first run)
// Why: An empty space teaches nothing. Seeded once per account on this device, and only when
//      the space holds nothing at all, trash included, so nobody's own things are touched.

import type {
  LibraryImportResult,
  LibraryItem,
  NativeApi,
  Page,
  PageSpace,
  PageSpaceId,
  SpaceId,
  SpaceOutput,
} from "@moss/contracts";
import { deckFromOutline } from "@moss/shared/spaceItems/deckOps";
import type { SheetCell, SheetWorkbook } from "@moss/shared/spaceItems/sheetWorkbook";

import type { LibraryUploadFile } from "~/lib/libraryUpload";
import type { SpacePageApp } from "~/lib/spacePageApps";
import { isMacNavigatorPlatform } from "~/lib/utils";

import { createSpaceItem } from "../../spaceTypes/spaceItemTypes";
import { msg } from "gt-react";
import { activeMossLocale, m } from "~/i18n/catalog";

/** The book's name, and the folder the samples live in: a 资料空间 and the 资料库 folder of the same name. */
export function welcomeFolderTitle(): string {
  return m(msg("Moss", { $context: "the plant, as a title" }));
}

interface WelcomeNote {
  readonly title: string;
  readonly content: string;
}

interface WelcomePicture {
  readonly name: string;
  readonly tags: readonly string[];
}

/** A poem as a note: one couplet per line, then who wrote it. The poem stays as written. */
const poem = (title: string, couplets: readonly string[], by: string): WelcomeNote => ({
  title,
  content: [...couplets, `—— ${by}`].join("\n\n"),
});

function sheetCells(
  rows: readonly (readonly (string | number | null)[])[],
  formats: Readonly<Record<number, string>>,
): SheetCell[] {
  const cells: SheetCell[] = [];
  rows.forEach((row, r) =>
    row.forEach((value, c) => {
      if (value === null) return;
      const formula = typeof value === "string" && value.startsWith("=");
      const format = r > 0 ? formats[c] : undefined;
      // The header and the 合计 row are bold; numbers keep their format.
      const bold = r === 0 || r === rows.length - 1;
      cells.push({
        r,
        c,
        v: formula ? null : value,
        ...(formula ? { f: value } : {}),
        ...(bold || format
          ? { s: { ...(bold ? { bold } : {}), ...(format ? { format } : {}) } }
          : {}),
      } as SheetCell);
    }),
  );
  return cells;
}

/** The samples in the window's language, written when they are created. */
function welcomeSamples() {
  const folder = welcomeFolderTitle();

  /** One-word tags the samples carry; a tag cannot hold a space. */
  const tag = {
    start: m(msg("basics", { $context: "a one-word tag, no spaces" })),
    moss: m(msg("moss", { $context: "a one-word tag, no spaces" })),
    light: m(msg("light", { $context: "a one-word tag, no spaces" })),
    steps: m(msg("steps", { $context: "a one-word tag, no spaces" })),
    flowers: m(msg("flowers", { $context: "a one-word tag, no spaces" })),
    rain: m(msg("rain", { $context: "a one-word tag, no spaces" })),
    gate: m(msg("gate", { $context: "a one-word tag, no spaces" })),
    palette: m(msg("palette", { $context: "a one-word tag, no spaces" })),
    bookDesign: m(msg("book-design", { $context: "a one-word tag, no spaces" })),
    specimens: m(msg("specimens", { $context: "a one-word tag, no spaces" })),
    poster: m(msg("poster", { $context: "a one-word tag, no spaces" })),
  };

  const shortcut = isMacNavigatorPlatform() ? "⌘K" : "Ctrl+K";

  /** Stands on the home beside the folder: the first thing a person reads. */
  const welcomeNote: WelcomeNote = {
    title: m(msg("Welcome to Space")),
    content: [
      m(
        msg(
          "Space is where you and your agents work together. Notes, pictures, slides and sheets sit side by side, refer to each other, and are easy for anyone to find.",
        ),
      ),
      "",
      m(
        msg("“{folder}” next to this is a small book in the making. Have a look through it.", {
          folder,
        }),
      ),
      "",
      `### ${m(msg("Things to try first"))}`,
      `- [x] ${m(msg("Open Space"))}`,
      `- [ ] ${m(
        msg("Press {shortcut}, type “{folder}”, and see the poems and pictures come up together", {
          shortcut,
          folder,
        }),
      )}`,
      `- [ ] ${m(msg("Open a picture and add a tag to it on the right"))}`,
      `- [ ] ${m(msg("Switch to Canvas at the top right and spread the book out on the wall"))}`,
      `- [ ] ${m(
        msg("In a chat, say: “Read {folder} and help me finish the exhibition proposal”", {
          folder,
        }),
      )}`,
      "",
      `### ${m(msg("A few small rules"))}`,
      `- ${m(
        msg("Write a word like {tag} in a note and it shows up under Tags on the left", {
          tag: `#${tag.start}`,
        }),
      )}`,
      `- ${m(msg("Library folders with the same name are shown together"))}`,
      `- ${m(
        msg("Done with these samples? Just move “{folder}” and this page to the trash", {
          folder,
        }),
      )}`,
      "",
      `#${tag.start}`,
    ].join("\n"),
  };

  /** The book's five chapters, each named for a line of its poem. */
  const chapters = [
    `${m(msg("Light", { $context: "a chapter of a book about moss" }))} · 返景入深林，复照青苔上`,
    `${m(msg("Steps", { $context: "a chapter of a book about moss" }))} · 苔痕上阶绿，草色入帘青`,
    `${m(msg("Flowers", { $context: "a chapter of a book about moss" }))} · 苔花如米小，也学牡丹开`,
    `${m(msg("Clothes", { $context: "a chapter of a book about moss" }))} · 坐看苍苔色，欲上人衣来`,
    `${m(msg("Gate", { $context: "a chapter of a book about moss" }))} · 应怜屐齿印苍苔`,
  ];

  const notes = {
    book: {
      title: m(msg("Moss: a little book about slowness")),
      content: [
        `### ${m(msg("Why moss"))}`,
        m(
          msg(
            "Moss doesn't bloom the way we think flowers do. It grows where the daylight doesn't reach, only a few millimetres a year, yet slowly turns a whole stone green.",
          ),
        ),
        m(
          msg(
            "This book is a way of turning our attention back to things that are very small and very slow, but always growing.",
          ),
        ),
        "",
        `### ${m(msg("Five chapters, five poems"))}`,
        ...chapters.map((chapter) => `- ${chapter}`),
        "",
        `### ${m(msg("Design decisions"))}`,
        `- ${m(msg("One large picture and one poem per chapter, with no captions"))}`,
        `- ${m(msg("One typeface and two weights for the text"))}`,
        `- ${m(msg("Colour only from moss's five greens; everything else left white"))}`,
        `- ${m(msg("Off-white paper with a little fibre, so the greens look damp"))}`,
        "",
        `### ${m(msg("Next steps"))}`,
        `- [x] ${m(msg("Choose the five poems"))}`,
        `- [x] ${m(msg("Shoot the photos for all five chapters"))}`,
        `- [ ] ${m(msg("Print a proof to check the paper and the greens"))}`,
        `- [ ] ${m(msg("Take the exhibition proposal to the bookshop to talk it over"))}`,
        "",
        `#${tag.moss} #${tag.bookDesign}`,
      ].join("\n"),
    },
    light: poem(
      m(msg("Deer Park")),
      ["空山不见人，但闻人语响。", "返景入深林，复照青苔上。"],
      m(msg("Tang · Wang Wei")),
    ),
    steps: poem(
      m(msg("Inscription for a Humble Dwelling (excerpt)")),
      [
        "山不在高，有仙则名。",
        "水不在深，有龙则灵。",
        "斯是陋室，惟吾德馨。",
        "苔痕上阶绿，草色入帘青。",
      ],
      m(msg("Tang · Liu Yuxi")),
    ),
    bloom: poem(
      folder,
      ["白日不到处，青春恰自来。", "苔花如米小，也学牡丹开。"],
      m(msg("Qing · Yuan Mei")),
    ),
    eaves: poem(
      m(msg("Written on the Day")),
      ["轻阴阁小雨，深院昼慵开。", "坐看苍苔色，欲上人衣来。"],
      m(msg("Tang · Wang Wei")),
    ),
    gate: poem(
      m(msg("Visiting a Garden, Finding No One Home")),
      ["应怜屐齿印苍苔，小扣柴扉久不开。", "春色满园关不住，一枝红杏出墙来。"],
      m(msg("Song · Ye Shaoweng")),
    ),
  } as const satisfies Record<string, WelcomeNote>;

  /** The book's exhibition proposal, in the 青瓷 theme: real content, not a template. */
  const deck = deckFromOutline({
    title: folder,
    subtitle: m(msg("A small exhibition about growing slowly")),
    theme: "celadon",
    slides: [
      {
        title: m(msg("Why moss")),
        body: m(
          msg(
            "Moss grows where the daylight doesn't reach, only a few millimetres a year, yet slowly turns a whole stone green. This exhibition asks people to stop and look at things that are very small and very slow, but always growing.",
          ),
        ),
      },
      {
        quote: "苔花如米小，也学牡丹开。",
        attribution: m(msg("Qing · Yuan Mei, “{title}”", { title: folder })),
      },
      {
        title: m(msg("Five chapters")),
        bullets: chapters,
      },
      {
        title: m(msg("Exhibition and book")),
        leftTitle: m(msg("Exhibition")),
        left: [
          m(msg("Five large pictures, five poems")),
          m(msg("A colour wall in five greens")),
          m(msg("Natural light only")),
        ]
          .map((line) => `- ${line}`)
          .join("\n"),
        rightTitle: m(msg("Book")),
        right: [
          m(msg("64 pages, saddle-stitched")),
          m(msg("Off-white fibre paper, spot green")),
          m(msg("First printing of 500 copies")),
        ]
          .map((line) => `- ${line}`)
          .join("\n"),
      },
      {
        title: m(msg("Schedule")),
        table: [
          [
            m(msg("When", { $context: "a column header in a schedule" })),
            m(msg("What", { $context: "a column header in a schedule" })),
          ],
          [m(msg("December")), m(msg("Proofs; settle the paper and the greens"))],
          [m(msg("January")), m(msg("Go to print; set up the exhibition"))],
          [m(msg("February")), m(msg("Opening; four weeks on show"))],
        ],
      },
    ],
    closing: m(msg("Take it slowly")),
  });

  /** The book's print budget: quantities and unit prices, with the sums as formulas. */
  const budget = {
    version: 1,
    sheets: [
      {
        id: "sheet1",
        name: m(msg("Print budget")),
        cells: sheetCells(
          [
            [m(msg("Item")), m(msg("Quantity")), m(msg("Unit price")), m(msg("Subtotal"))],
            [m(msg("Off-white fibre paper · 64 pages")), 500, 6.8, "=B2*C2"],
            [m(msg("Four-colour printing + spot green")), 500, 9.5, "=B3*C3"],
            [m(msg("Saddle-stitch binding")), 500, 1.2, "=B4*C4"],
            [m(msg("Proofs")), 3, 180, "=B5*C5"],
            [m(msg("Exhibition wall prints")), 5, 260, "=B6*C6"],
            [m(msg("Total")), null, null, "=SUM(D2:D6)"],
          ],
          { 2: "0.00", 3: "#,##0.00" },
        ),
        columnWidths: { "0": 180, "1": 80, "2": 90, "3": 110 },
        frozenRows: 1,
      },
    ],
  } as unknown as SheetWorkbook;

  const typed = {
    deck: { kind: "slides", title: m(msg("Exhibition proposal")), data: JSON.stringify(deck) },
    budget: { kind: "sheet", title: m(msg("Print budget")), data: JSON.stringify(budget) },
  } as const;

  /** At `/images/space-welcome/<id>.webp`; prompts in docs/design/space-welcome-image-provenance.json. */
  const pictures = {
    "light-1": {
      name: m(msg("Evening light in the empty hills · 1")),
      tags: [tag.moss, tag.light],
    },
    "light-2": {
      name: m(msg("Evening light in the empty hills · 2")),
      tags: [tag.moss, tag.light],
    },
    "light-3": {
      name: m(msg("Evening light in the empty hills · 3")),
      tags: [tag.moss, tag.light],
    },
    steps: { name: m(msg("Moss climbing the steps")), tags: [tag.moss, tag.steps] },
    bloom: { name: m(msg("Moss flowers like grains of rice")), tags: [tag.moss, tag.flowers] },
    eaves: { name: m(msg("Under the eaves after rain")), tags: [tag.moss, tag.rain] },
    gate: { name: m(msg("Brushwood gate and red apricot")), tags: [tag.moss, tag.gate] },
    greens: { name: m(msg("Five greens of moss")), tags: [tag.palette, tag.bookDesign] },
    specimens: { name: m(msg("Nine mosses")), tags: [tag.moss, tag.specimens] },
    spread: { name: m(msg("Book proofs")), tags: [tag.bookDesign] },
    poster: { name: m(msg("Exhibition poster")), tags: [tag.bookDesign, tag.poster] },
    table: { name: m(msg("Workbench")), tags: [tag.bookDesign] },
  } as const satisfies Record<string, WelcomePicture>;

  return { folder, welcomeNote, notes, typed, pictures };
}

type WelcomeSamples = ReturnType<typeof welcomeSamples>;

type Step =
  | { readonly note: keyof WelcomeSamples["notes"] }
  | { readonly typed: keyof WelcomeSamples["typed"] }
  | { readonly picture: keyof WelcomeSamples["pictures"] };

/**
 * How 「苔」 reads, first card first. The three panels of 空山返照 open the first row and the
 * grid joins them into one picture, with 鹿柴 beside them. Then the book's note, and each poem
 * after the photograph made for it, like a spread. The book's colour, specimens, deck, proofs,
 * poster and budget close it. Seeded last-first, since the newest is listed first.
 */
const SEQUENCE: readonly Step[] = [
  { picture: "light-1" },
  { picture: "light-2" },
  { picture: "light-3" },
  { note: "light" },
  { note: "book" },
  { picture: "steps" },
  { note: "steps" },
  { picture: "bloom" },
  { note: "bloom" },
  { picture: "eaves" },
  { note: "eaves" },
  { picture: "gate" },
  { note: "gate" },
  { picture: "greens" },
  { picture: "specimens" },
  { typed: "deck" },
  { picture: "spread" },
  { picture: "poster" },
  { typed: "budget" },
  { picture: "table" },
];

// ---------------------------------------------------------------------------------------------
// When

/** True when the space has never held anything: no pages, spaces, apps, outputs or files. */
export function isBlankSpace(input: {
  readonly pages: readonly Page[];
  readonly spaces: readonly PageSpace[];
  readonly apps: readonly SpacePageApp[];
  readonly outputs: readonly SpaceOutput[];
  readonly library: readonly LibraryItem[];
}): boolean {
  return (
    input.pages.length === 0 &&
    input.spaces.length === 0 &&
    input.apps.length === 0 &&
    input.outputs.length === 0 &&
    input.library.length === 0
  );
}

/** True when no live (non-trashed) preset or user space folder exists yet. */
export function shouldOfferWelcomeSpace(input: { readonly spaces: readonly PageSpace[] }): boolean {
  return input.spaces.every((space) => space.trashedAt !== null);
}

const offeredKey = (account: string) => `moss:space:welcome:v2:${account}`;

/** Whether this account was already given the samples on this device (kept or not). */
export function welcomeOffered(account: string): boolean {
  try {
    return globalThis.localStorage?.getItem(offeredKey(account)) === "1";
  } catch {
    // Without storage, seed only into a blank space, which is already the rule.
    return false;
  }
}

export function markWelcomeOffered(account: string): void {
  try {
    globalThis.localStorage?.setItem(offeredKey(account), "1");
  } catch {
    // Not remembered; the blank-space rule still stops a second seeding once it has content.
  }
}

// ---------------------------------------------------------------------------------------------
// How

export interface WelcomeDeps {
  readonly api: NativeApi;
  readonly scopeSpaceId: SpaceId | null;
  readonly upload: (files: readonly LibraryUploadFile[]) => Promise<LibraryImportResult>;
  /** Tags for a seeded picture, by its item key (`library:<id>`). */
  readonly onTags: (itemKey: string, tags: readonly string[]) => void;
  /** A picture's bytes; replaced in tests. */
  readonly loadPicture?: (id: string) => Promise<Blob>;
}

/** Puts the samples in place. Each part stands alone: a failed part leaves the others. */
export async function seedWelcomeSpace(deps: WelcomeDeps): Promise<void> {
  const { api, scopeSpaceId } = deps;
  const { folder: folderTitle, welcomeNote, notes, typed, pictures } = welcomeSamples();
  const existingSpaces =
    typeof api.pages.spaces === "function"
      ? await api.pages
          .spaces({ scopeSpaceId })
          .then((result) => result.spaces)
          .catch(() => [] as readonly PageSpace[])
      : [];
  let space = existingSpaces.find(
    (entry) => entry.trashedAt === null && entry.title === folderTitle,
  );
  if (!space) {
    const created = await api.pages.mutate({
      op: "create-space",
      requestId: crypto.randomUUID(),
      scopeSpaceId,
      title: folderTitle,
    });
    space = created.space;
  }
  if (!space) throw new Error(m(msg("The samples couldn't be set up.")));
  const spaceId: PageSpaceId = space.id;
  const existingPages =
    typeof api.pages.list === "function"
      ? await api.pages
          .list({ scopeSpaceId, includeTrashed: false })
          .then((result) => result.pages.filter((page) => page.trashedAt === null))
          .catch(() => [] as readonly Page[])
      : [];
  const existingLibrary =
    typeof api.library.list === "function"
      ? await api.library
          .list({ includeTrashed: false })
          .catch(() => ({ items: [] as readonly LibraryItem[], folders: [] as const }))
      : { items: [] as readonly LibraryItem[], folders: [] as const };
  const existingSpaceNotes = new Set(
    existingPages
      .filter(
        (page) =>
          page.spaceId === spaceId &&
          page.id !== space.rootPageId &&
          (page.kind ?? "page") === "page",
      )
      .map((page) => page.title),
  );
  const existingSpaceTyped = new Set(
    existingPages
      .filter((page) => page.spaceId === spaceId && page.kind && page.kind !== "page")
      .map((page) => `${page.kind}:${page.title}`),
  );
  const hasWelcomeNote = existingPages.some(
    (page) => page.spaceId === null && page.title === welcomeNote.title,
  );
  const loadPicture = deps.loadPicture ?? fetchPicture;
  const failures = new Set<string>();
  let folderId: string | null =
    existingLibrary.folders.find((folder) => folder.title === folderTitle)?.id ?? null;
  if (!folderId) {
    try {
      const id = crypto.randomUUID();
      await api.library.createFolder({ id, title: folderTitle });
      folderId = id;
    } catch {
      failures.add(m(msg("Pictures")));
    }
  }
  const existingPictureTitles = new Set(
    folderId
      ? existingLibrary.items
          .filter((item) => item.trashedAt === null && item.folderId === folderId)
          .map((item) => item.title)
      : [],
  );

  for (const step of SEQUENCE.toReversed()) {
    try {
      if ("note" in step) {
        const note = notes[step.note];
        if (existingSpaceNotes.has(note.title)) continue;
        await api.pages.mutate({
          op: "create",
          requestId: crypto.randomUUID(),
          scopeSpaceId,
          title: note.title,
          content: note.content,
          spaceId,
          parentPageId: space.rootPageId,
        });
        existingSpaceNotes.add(note.title);
      } else if ("typed" in step) {
        const item = typed[step.typed];
        const typedKey = `${item.kind}:${item.title}`;
        if (existingSpaceTyped.has(typedKey)) continue;
        await createSpaceItem(api, {
          scopeSpaceId,
          kind: item.kind,
          title: item.title,
          data: item.data,
          spaceId,
          parentPageId: space.rootPageId,
        });
        existingSpaceTyped.add(typedKey);
      } else if (folderId) {
        const picture = pictures[step.picture];
        const fileName = `${picture.name}.webp`;
        if (existingPictureTitles.has(fileName) || existingPictureTitles.has(picture.name))
          continue;
        const result = await deps.upload([
          {
            name: fileName,
            mimeType: "image/webp",
            data: await loadPicture(step.picture),
          },
        ]);
        const ids = result.items.map((item) => item.id);
        if (ids.length) await api.library.move({ ids, folderId });
        for (const id of ids) deps.onTags(`library:${id}`, picture.tags);
        existingPictureTitles.add(fileName);
      }
    } catch {
      failures.add(
        "note" in step
          ? notes[step.note].title
          : "typed" in step
            ? typed[step.typed].title
            : m(msg("Pictures")),
      );
    }
  }

  if (!hasWelcomeNote) {
    // Last, so it is the newest thing on the home.
    try {
      await api.pages.mutate({
        op: "create",
        requestId: crypto.randomUUID(),
        scopeSpaceId,
        title: welcomeNote.title,
        content: welcomeNote.content,
        spaceId: null,
        parentPageId: null,
      });
    } catch {
      failures.add(welcomeNote.title);
    }
  }
  if (failures.size) {
    const parts = new Intl.ListFormat(activeMossLocale(), { type: "conjunction" }).format([
      ...failures,
    ]);
    throw new Error(m(msg("Some samples weren't put in place: {parts}.", { parts })));
  }
}

export function welcomePictureUrl(
  id: string,
  origin = typeof window !== "undefined" ? window.location?.origin : undefined,
): string {
  const path = `/images/space-welcome/${id}.webp`;
  if (origin && origin !== "null" && /^(https?|moss(?:-canary)?):\/\//u.test(origin)) {
    return new URL(path, origin).toString();
  }
  return path;
}

async function fetchPicture(id: string): Promise<Blob> {
  const response = await fetch(welcomePictureUrl(id));
  if (!response.ok) throw new Error(`${id} ${response.status}`);
  return response.blob();
}
