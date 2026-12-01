// FILE: SheetEditor.tsx
// Purpose: The 电子表格 editor: the formula row on top (formula sign, field, view tools), the
//          grid in the middle drawn the Moss way, the tool card floating over the grid's foot,
//          charts over the cells, and the sheet bar under it; with .xlsx / .csv import and
//          export and the "让 Moss 修改" requests that carry the selection.
// Layer: 资料空间 电子表格 (types stream). Loaded lazily; the host saves the workbook.
// Exports: SheetEditor, SheetAskRequest.
// Why: The engine (Fortune-sheet, MIT) edits, calculates, copies, pastes, fills and undoes; every
//      part a person sees around and over it is Moss's, laid out the way Claude's Sheets lays it
//      out, and every structural change goes through the same edit model agents use.

import "@fortune-sheet/react/dist/index.css";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import "./sheetEditor.css";

import { Workbook } from "@fortune-sheet/react";
import {
  locale as engineLocale,
  update as formatWithEngine,
  type Op,
  type Sheet as EngineSheet,
} from "@fortune-sheet/core";
import {
  applySheetEdits,
  readSheetWorkbook,
  SheetEditRefusal,
} from "@moss/shared/spaceItems/sheetEdits";
import { mapFormulaReferences, type AxisChange } from "@moss/shared/spaceItems/sheetFormulaRefs";
import {
  computeWorkbookFormulas,
  setSheetFormulaTimeZone,
} from "@moss/shared/spaceItems/sheetFormulas";
import { evaluateSheetRules } from "@moss/shared/spaceItems/sheetRules";
import {
  formatSheetNumber,
  isDateFormat,
  parseTypedCellInput,
} from "@moss/shared/spaceItems/sheetValues";
import {
  cellAddress,
  columnName,
  delocalizeNumberText,
  filledRange,
  formatSheetRange,
  localizeNumberText,
  SHEET_LOCALES,
  type Sheet,
  type SheetBorderStyle,
  type SheetCell,
  type SheetChart,
  type SheetChartKind,
  type SheetRange,
  type SheetWorkbook,
} from "@moss/shared/spaceItems/sheetWorkbook";
import {
  type ComponentRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useTheme } from "~/hooks/useTheme";
import { downloadBlob } from "~/lib/browserDownload";
import {
  DownloadIcon,
  EllipsisIcon,
  FileAddIcon,
  HistoryIcon,
  KeyboardIcon,
  PageCommentIcon,
  Redo2Icon,
  SearchIcon,
  SheetFunctionIcon,
  SparklesIcon,
  TrashCanIcon,
  Undo2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { usePageComments } from "~/pageCommentsStore";
import { ENGINE_DEFAULT_INK } from "~/theme/sheetPalette";
import type {
  SpaceCanvasDockController,
  SpaceCanvasHostInsets,
  SpaceCanvasSelectionContext,
} from "../../space/spaceCanvasDockContract";
import { DOCK_HEADER_ICON_BUTTON_CLASS } from "../../chat/chatHeaderControls";
import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../../chat/ComposerPickerMenuPopup";
import { Button } from "../../ui/button";
import { toastManager } from "../../ui/toast";
import { Dialog, DialogPopup, DialogTitle } from "../../ui/dialog";
import { IconButton } from "../../ui/icon-button";
import { Input } from "../../ui/input";
import { Textarea } from "../../ui/textarea";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import {
  SpaceToolbarButton,
  type SpaceTitleMenuHostCapabilities,
} from "../shared/SpaceEditorChrome";
import { figuresOf, SheetBar } from "./SheetBar";
import {
  makeSheetCanvasHooks,
  SHEET_GRID_METRICS,
  cellKey,
  type SheetPaintState,
} from "./sheetCanvas";
import { SheetChartView, type ChartCell } from "./SheetChartView";
import { SheetCommentsLayer, type SheetCommentOpen } from "./SheetComments";
import { moveSheetComments, openSheetComments, type SheetCommentCell } from "./sheetComments.logic";
import { fromEngineSheets, sheetLayersOf, toEngineSheets, type SheetLayers } from "./sheetEngine";
import { nextSheetPart, toggleReferenceAt } from "./sheetFormulaKeys";
import { SheetLocaleDialog } from "./SheetLocaleDialog";
import { SheetGroupMarks } from "./SheetGroupMarks";
import type { CellHistoryTarget } from "./SheetCellHistory";
import { sheetCommentLabel } from "./sheetComments.logic";
import {
  columnTexts,
  distinctTexts,
  filterHiddenRows,
  readReaderFilters,
  readerHiddenRows,
  readViewerFilters,
  writeReaderFilters,
  writeViewerFilters,
  type ReaderFilter,
  type ViewerFilter,
} from "./sheetViewerFilters";
import { SheetReaderFilterDialog } from "./SheetReaderFilterDialog";
import { SheetImportDialog } from "./SheetImportDialog";
import { applyImportPlan, firstImportPlan, type ImportPlan } from "./sheetImport.logic";
import { SheetRulesPane } from "./SheetRulesPane";
import type { PaneRule } from "./sheetRulesPane.logic";
import {
  SheetToolCard,
  type SheetBorderEdges,
  type SheetToolActions,
  type SheetToolState,
} from "./SheetToolCard";
import { useGT, T, msg } from "gt-react";
import { m as mt } from "~/i18n/catalog";

type EngineApi = ComponentRef<typeof Workbook>;
type Selection = { r0: number; c0: number; r1: number; c1: number; row: number; col: number };

/** What a person asks Moss from the sheet, with what they had selected. */
export interface SheetAskRequest {
  readonly text: string;
  readonly kind: "change" | "fix" | "fill" | "chart" | "comment";
  readonly sheetName: string;
  readonly sheetNumber: number;
  readonly range: string | null;
  readonly activeCell: string | null;
  readonly isSheetBlank: boolean;
  readonly errors?: readonly { cell: string; error: string; explanation: string }[];
}

const ERROR_EXPLANATIONS: Record<string, string> = {
  "#DIV/0!": msg("This formula divides by 0 or an empty cell."),
  "#REF!": msg("This formula refers to a cell or sheet that no longer exists."),
  "#NAME?": msg("The formula has a function or name that isn’t recognized."),
  "#VALUE!": msg("The formula has a value of the wrong type, often text where a number belongs."),
  "#N/A": msg("The value being looked up wasn’t found."),
  "#NUM!": msg("The number is too large, or outside the range the function accepts."),
  "#NULL!": msg("The two ranges don’t intersect."),
  "#ERROR!": msg("This formula can’t be read. Check it for mistakes."),
};
function shortcuts(): readonly [string, string][] {
  return [
    [mt(msg("Move")), mt(msg("Arrow keys, Tab, Enter"))],
    [mt(msg("Extend selection")), mt(msg("Shift + arrow keys"))],
    [mt(msg("Jump to the edge of the data")), mt(msg("Ctrl + arrow keys"))],
    [mt(msg("Select all")), "Ctrl + A"],
    [mt(msg("Edit cell")), mt(msg("F2 or start typing"))],
    [mt(msg("New line in a cell")), "Alt + Enter"],
    [mt(msg("Cancel entry")), "Esc"],
    [mt(msg("Copy / Cut / Paste")), "Ctrl + C / X / V"],
    [mt(msg("Undo / Redo")), "Ctrl + Z / Ctrl + Y"],
    [mt(msg("Bold / Italic / Underline")), "Ctrl + B / I / U"],
    [mt(msg("Strikethrough")), "Ctrl + Shift + X"],
    [mt(msg("Clear contents")), "Delete"],
    [mt(msg("Find")), "Ctrl + F"],
    [mt(msg("Find and replace")), "Ctrl + H"],
    [mt(msg("Toggle absolute / relative reference")), mt(msg("F4 (while writing a formula)"))],
    [mt(msg("Move between the formula bar, grid, tools and sheets")), "F6 / Shift + F6"],
    [mt(msg("Fill down / right")), "Ctrl + D / Ctrl + R"],
    [mt(msg("Shortcut list")), "Ctrl + /"],
  ];
}
const DENSITY_KEY = "moss.sheet.density";
/** A formula with an open range: whole columns (B:B), a column from a cell down (B2:B), whole rows. */
const OPEN_RANGE =
  /(?:^|[^A-Za-z0-9_.$])\$?[A-Za-z]{1,3}(?:\$?\d+)?:\$?[A-Za-z]{1,3}(?![A-Za-z0-9_($])|(?:^|[^A-Za-z0-9_.$:])\$?\d+:\$?\d+(?![\d:])/u;
/** A formula that may answer with a block: a spilling function, or an operator on a range. */
/** The engine merges its settings anew when a prop changes; empty menus stay the same list. */
const NO_MENU: string[] = [];
const MAY_SPILL =
  /\{|\b(?:FILTER|SORT|UNIQUE|SEQUENCE|TRANSPOSE|MMULT)\s*\(|:\$?[A-Z]{1,3}\$?\d+\s*[-+*/^&=<>]|[-+*/^&=<>]\s*\$?[A-Z]{1,3}\$?\d+:/iu;

const LOOK_WORDS = {
  bold: msg("Bold toggled"),
  italic: msg("Italic toggled"),
  underline: msg("Underline toggled"),
  strike: msg("Strikethrough toggled"),
} as const;
const INSERT_WORDS = {
  rowAbove: msg("Row inserted above"),
  rowBelow: msg("Row inserted below"),
  columnLeft: msg("Column inserted to the left"),
  columnRight: msg("Column inserted to the right"),
} as const;
/** The sentence a screen reader hears after a tool, or null when a dialog or pane says it. */
function actionWords(name: keyof SheetToolActions, args: readonly unknown[]): string | null {
  const [first] = args;
  switch (name) {
    case "toggle": {
      const look = LOOK_WORDS[first as keyof typeof LOOK_WORDS];
      return look ? mt(look) : null;
    }
    case "fontSize":
      return mt(msg("Font size {value}", { value: String(first) }));
    case "color":
      return first === "fill" ? mt(msg("Fill color set")) : mt(msg("Text color set"));
    case "align":
    case "valign":
      return mt(msg("Alignment set"));
    case "wrap":
      return first ? mt(msg("Text wrapping on")) : mt(msg("Text wrapping off"));
    case "numberFormat":
      return mt(msg("Number format set"));
    case "decimals":
      return Number(first) > 0
        ? mt(msg("Decimal places increased"))
        : mt(msg("Decimal places decreased"));
    case "borders":
      return mt(msg("Borders set"));
    case "merge":
      return first ? mt(msg("Cells merged")) : mt(msg("Cells unmerged"));
    case "insert":
      return mt(INSERT_WORDS[first as keyof typeof INSERT_WORDS] ?? msg("Inserted"));
    case "remove":
      return first === "columns"
        ? mt(msg("Selected columns deleted"))
        : mt(msg("Selected rows deleted"));
    case "sort":
      return first === "descending" ? mt(msg("Sorted descending")) : mt(msg("Sorted ascending"));
    case "filter":
      return mt(msg("Filter toggled"));
    case "chart":
      return mt(msg("Chart inserted"));
    case "freeze":
      return first === "none" ? mt(msg("Unfrozen")) : mt(msg("Frozen"));
    case "clearFormatting":
      return mt(msg("Formatting cleared"));
    case "table":
      return first ? mt(msg("Set as table")) : mt(msg("Table style removed"));
    case "checkbox":
      return mt(msg("Checkbox inserted"));
    case "gridlines":
      return first ? mt(msg("Gridlines hidden")) : mt(msg("Gridlines shown"));
    case "group":
      return args[1] === "ungroup"
        ? mt(msg("Ungrouped"))
        : args[1] === "toggle"
          ? mt(msg("Collapsed or expanded"))
          : mt(msg("Grouped"));
    case "askMoss":
      return mt(msg("Handed to Moss"));
    default:
      return null;
  }
}

/**
 * Cells with no font of their own are drawn in the app's UI font. The engine otherwise puts
 * the first font of its locale list (Times New Roman) in front, so numbers came out serif.
 */
function applyEngineUiFont(): void {
  if (typeof document === "undefined") return;
  const family = getComputedStyle(document.body).fontFamily;
  if (!family) return;
  const fonts = engineLocale({ lang: "zh" } as Parameters<typeof engineLocale>[0])
    .fontarray as string[];
  if (fonts[0] !== family) fonts[0] = family;
}

/**
 * Whether an opened sheet should move focus into its grid. It does unless the person is already
 * typing somewhere else (a field or editable text outside this sheet, such as 问 Moss's composer).
 */
function shouldTakeFocusOnOpen(root: HTMLElement): boolean {
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body || root.contains(active)) return true;
  const typing =
    active.isContentEditable ||
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement &&
      !["button", "checkbox", "radio", "submit", "reset", "file", "range", "color"].includes(
        active.type,
      ));
  return !typing;
}

function safeName(title: string, extension: string) {
  return `${title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "-").trim() || mt(msg("Spreadsheet"))}.${extension}`;
}
const rangeOf = (s: Selection) => ({
  row: [s.r0, s.r1] as [number, number],
  column: [s.c0, s.c1] as [number, number],
});
const toRange = (s: Selection): SheetRange => ({ r0: s.r0, c0: s.c0, r1: s.r1, c1: s.c1 });

/** The fields the engine's setSelection writes onto each range it is given. */
const ENGINE_RANGE_FIELDS = [
  "row",
  "column",
  "row_focus",
  "column_focus",
  "left",
  "width",
  "top",
  "height",
  "left_move",
  "width_move",
  "top_move",
  "height_move",
] as const;
/**
 * A range for the engine's setSelection. The engine keeps the object in its state, which is
 * frozen, and writes to it again when React runs the update a second time (StrictMode does; an
 * interrupted render can). Its fields are accessors over a private store: a frozen object's
 * setters still run, so the second write lands instead of throwing.
 */
const ARROW_STEPS: Record<string, readonly [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

function engineRange(s: Selection): Record<string, unknown> {
  const store: Record<string, unknown> = { ...rangeOf(s), row_focus: s.row, column_focus: s.col };
  const range: Record<string, unknown> = {};
  for (const key of ENGINE_RANGE_FIELDS)
    Object.defineProperty(range, key, {
      enumerable: true,
      get: () => store[key],
      set: (value: unknown) => {
        store[key] = value;
      },
    });
  return range;
}

/** The smallest block of filled cells around one cell (the table it is in). */
function tableAround(sheet: Sheet, r: number, c: number): SheetRange | null {
  const filled = new Set(
    sheet.cells.filter((cell) => cell.v !== null || cell.f).map((cell) => cellKey(cell.r, cell.c)),
  );
  if (!filled.has(cellKey(r, c))) return null;
  let block = { r0: r, r1: r, c0: c, c1: c };
  for (let grew = true; grew; ) {
    grew = false;
    const has = (rr: number, cc: number) => filled.has(cellKey(rr, cc));
    const rowHas = (rr: number) =>
      Array.from({ length: block.c1 - block.c0 + 1 }, (_, i) => has(rr, block.c0 + i)).some(
        Boolean,
      );
    const colHas = (cc: number) =>
      Array.from({ length: block.r1 - block.r0 + 1 }, (_, i) => has(block.r0 + i, cc)).some(
        Boolean,
      );
    if (block.r0 > 0 && rowHas(block.r0 - 1))
      ((block = { ...block, r0: block.r0 - 1 }), (grew = true));
    if (rowHas(block.r1 + 1)) ((block = { ...block, r1: block.r1 + 1 }), (grew = true));
    if (block.c0 > 0 && colHas(block.c0 - 1))
      ((block = { ...block, c0: block.c0 - 1 }), (grew = true));
    if (colHas(block.c1 + 1)) ((block = { ...block, c1: block.c1 + 1 }), (grew = true));
  }
  return block;
}

export function SheetEditor(props: {
  workbook: SheetWorkbook;
  title: string;
  readOnly?: boolean;
  onChange: (workbook: SheetWorkbook) => void;
  /** Replaces the whole workbook (import, a copied sheet); the editor remounts with the new data. */
  onReplace: (workbook: SheetWorkbook) => void;
  /** The agent the sheet asks, and whether it is working now. */
  moss?: {
    readonly label: string;
    readonly busy: boolean;
    readonly onAsk: (request: SheetAskRequest) => void;
  } | null;
  /** Cells to mark as just changed by Moss, as `sheetId|r:c`. */
  flash?: ReadonlySet<string>;
  /** A card shown over the tool card (Moss's last change, with its undo). */
  notice?: ReactNode;
  /** Cell comments, kept with the page's other comments; null where comments are not offered. */
  comments?: {
    readonly pageKey: string;
    readonly pageTitle: string;
    readonly sourceThreadId: string;
    /** Starts Moss's turn for a comment; resolves to the conversation that answers. */
    readonly ask: ((body: string, cell: SheetCommentCell) => Promise<string | null>) | null;
  } | null;
  /** 版本历史: its button in the view tools and its pane beside the grid. */
  history?: {
    readonly open: boolean;
    readonly onToggle: () => void;
    readonly panel: ReactNode;
  } | null;
  /** A strip over the grid (an earlier version shown view only). */
  banner?: ReactNode;
  /** Where this viewer's filters are kept on their device (per sheet); none when absent. */
  viewerKey?: string | null;
  /** Opens one cell's edit history beside the grid. */
  onCellHistory?: ((target: CellHistoryTarget) => void) | null;
  /** Unified 3-state canvas dock attached by Space host (null/absent standalone). */
  dock?: SpaceCanvasDockController | null;
  hostInsets?: SpaceCanvasHostInsets;
  hostChrome?: {
    readonly hideTopBar?: boolean;
    readonly bottomInsetPx?: number;
    readonly rightInsetPx?: number;
  };
  onHostActionsChange?: (actions: ReactNode | null) => void;
  onTitleMenuChange?: (caps: SpaceTitleMenuHostCapabilities | null) => void;
  onAskDock?: (context: {
    sheetName: string;
    range: string | null;
    activeCell: string | null;
  }) => void;
  onSelectionReport?: (context: {
    sheetName: string;
    range: string | null;
    activeCell: string | null;
  }) => void;
  loading?: boolean;
  mossWorkingLabel?: string | null;
}) {
  const gt = useGT();

  const readOnly = props.readOnly ?? false;
  applyEngineUiFont();
  const engine = useRef<EngineApi | null>(null);
  const shell = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { resolvedTheme } = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"xlsx" | "csv" | "import" | null>(null);
  // The engine owns live cells; it is seeded once per mount (the host remounts on import).
  const seeded = useMemo(() => computeWorkbookFormulas(props.workbook), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [live, setLive] = useState<SheetWorkbook>(seeded);
  const liveRef = useRef(live);
  liveRef.current = live;
  const layers = useRef(new Map(seeded.sheets.map((sheet) => [sheet.id, sheetLayersOf(sheet)])));
  const deleted = useRef(seeded.deletedSheets ?? []);
  const [activeId, setActiveId] = useState(seeded.sheets[0]!.id);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const [selection, setSelection] = useState<Selection | null>({
    r0: 0,
    c0: 0,
    r1: 0,
    c1: 0,
    row: 0,
    col: 0,
  });
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const [draft, setDraft] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [showFormulas, setShowFormulas] = useState(false);
  const [density, setDensity] = useState<"comfortable" | "compact">(() => {
    try {
      return window.localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
    } catch {
      return "comfortable";
    }
  });
  const [engineEpoch, setEngineEpoch] = useState(0);
  const [selectedChart, setSelectedChart] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ r: number; c: number; x: number; y: number } | null>(null);
  const [context, setContext] = useState<{ x: number; y: number } | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [dropdownDialog, setDropdownDialog] = useState(false);
  const [sizeDialog, setSizeDialog] = useState<"column" | "row" | null>(null);
  const [localeDialog, setLocaleDialog] = useState(false);
  // A view-only reader's filters (Moss's own: the engine filters only while editing).
  const [readerFilters, setReaderFilters] = useState<Record<string, ReaderFilter>>(() =>
    readOnly && props.viewerKey ? readReaderFilters(props.viewerKey) : {},
  );
  const [readerDialog, setReaderDialog] = useState<{
    block: ReaderFilter["block"];
    column: number;
  } | null>(null);
  /** The words of a number format to ask Moss for, while its dialog is open. */
  const [formatAsk, setFormatAsk] = useState<string | null>(null);
  /** Formulas whose block answer is blocked (#SPILL!), as "r:c" on the active sheet. */
  const [spillBlocked, setSpillBlocked] = useState<ReadonlySet<string>>(new Set());
  const spillTimer = useRef<number | undefined>(undefined);
  // The Sheet's locale and time zone travel beside the engine's sheets.
  const settings = useRef<Pick<SheetWorkbook, "locale" | "timeZone">>({
    ...(seeded.locale ? { locale: seeded.locale } : {}),
    ...(seeded.timeZone ? { timeZone: seeded.timeZone } : {}),
  });
  useEffect(() => setSheetFormulaTimeZone(settings.current.timeZone), []);
  // Text can reach the selected cell with no key press before it (an input method's first
  // composition, the emoji panel, handwriting, dictation). The engine starts editing only on a
  // key press, so give it one first; otherwise the text lands in the hidden editor and is lost.
  useEffect(() => {
    const root = shell.current;
    if (!root || readOnly) return;
    const startEditing = (event: Event) => {
      const input = event.target as HTMLElement | null;
      if (!input?.classList?.contains("luckysheet-cell-input")) return;
      if (event.type === "beforeinput" && (event as InputEvent).inputType !== "insertText") return;
      const box = input.closest<HTMLElement>(".luckysheet-input-box");
      if (!box || Number(box.style.zIndex) > 0 || !selectionRef.current) return;
      editingByTyping.current = true;
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Process", keyCode: 229, bubbles: true }),
      );
    };
    root.addEventListener("compositionstart", startEditing, true);
    root.addEventListener("beforeinput", startEditing, true);
    return () => {
      root.removeEventListener("compositionstart", startEditing, true);
      root.removeEventListener("beforeinput", startEditing, true);
    };
  }, [readOnly]);
  // What the polite live region says: the selection as it moves, and each tool's result.
  const [announcement, setAnnouncement] = useState("");
  const [geometry, setGeometry] = useState(0);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [importing, setImporting] = useState<{
    fileName: string;
    text: string;
    plan: ImportPlan;
    rows: string[][];
  } | null>(null);
  // ── Comments ────────────────────────────────────────────────────────────────────────────
  const commentsOn = props.comments != null;
  const [commenting, setCommenting] = useState(false);
  const [commentOpen, setCommentOpen] = useState<SheetCommentOpen | null>(null);
  const pageComments = usePageComments(props.comments?.pageKey ?? "");
  const commentThreads = useMemo(
    () => openSheetComments(commentsOn ? pageComments : []),
    [commentsOn, pageComments],
  );
  const commentState = useRef({ enabled: false, on: false, threads: commentThreads });
  commentState.current = { enabled: commentsOn, on: commenting, threads: commentThreads };
  const commentsKey = useRef<string | null>(null);
  commentsKey.current = props.comments?.pageKey ?? null;
  /** Opens the cell's thread, or a new comment on it. */
  const openCellComment = useCallback((r: number, c: number) => {
    const thread = commentState.current.threads.get(`${activeRef.current}|${r}:${c}`);
    setCommentOpen(thread ? { kind: "thread", id: thread.id } : { kind: "new", r, c });
  }, []);
  const pointer = useRef({ x: 0, y: 0 });
  /** Where a run of Tabs started (its row and first column), for Enter to return to. */
  const tabRun = useRef<{ row: number; col: number } | null>(null);
  const committingTab = useRef(false);
  // Excel's Enter mode: a cell opened by typing into it, where arrows commit and move.
  const editingByTyping = useRef(false);
  const clipboard = useRef<{ rows: unknown[][] } | null>(null);
  const api = () => engine.current;
  /**
   * Reads something from the engine about a sheet. Nothing while the engine has not loaded that
   * sheet yet: its lookups throw "sheet not found" then (just after mount, or while a sheet is
   * being added), and a read during render must not take the editor down.
   */
  const readEngine = <T,>(read: (e: NonNullable<typeof engine.current>) => T): T | undefined => {
    const e = engine.current;
    if (!e) return undefined;
    try {
      return read(e);
    } catch {
      return undefined;
    }
  };

  const activeSheet = live.sheets.find((sheet) => sheet.id === activeId) ?? live.sheets[0]!;
  const sheetLayers = layers.current.get(activeSheet.id) ?? {};
  const looks = useMemo(() => evaluateSheetRules(activeSheet), [activeSheet]);
  const tableLastRow = useMemo(() => {
    const t = activeSheet.table;
    if (!t) return null;
    if (t.footerR1 !== undefined) return t.footerR1;
    let last = t.headerR1;
    const rows = new Set(
      activeSheet.cells
        .filter((cell) => cell.c >= t.c0 && cell.c <= t.c1 && (cell.v !== null || cell.f))
        .map((cell) => cell.r),
    );
    while (rows.has(last + 1)) last += 1;
    return last;
  }, [activeSheet]);
  const paneRules = useMemo((): readonly PaneRule[] => {
    if (!rulesOpen) return [];
    try {
      const read = readSheetWorkbook(live, 0, {
        kind: "readConditionalFormats",
        sheet: activeSheet.name,
      }) as { rules?: PaneRule[] };
      return read.rules ?? [];
    } catch {
      return [];
    }
  }, [rulesOpen, live, activeSheet.name]);
  // The grid is narrower while the pane is open; the engine measures itself on resize.
  useEffect(() => {
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => cancelAnimationFrame(frame);
  }, [rulesOpen]);
  const commentCells = useMemo(() => {
    const out = new Set<string>();
    for (const key of commentThreads.keys()) {
      const [sheetId, cell] = key.split("|");
      if (sheetId === activeSheet.id && cell) out.add(cell);
    }
    return out;
  }, [commentThreads, activeSheet.id]);
  const flashKeys = useMemo(() => {
    const out = new Set<string>();
    for (const key of props.flash ?? []) {
      const [sheetId, cell] = key.split("|");
      if (sheetId === activeSheet.id && cell) out.add(cell);
    }
    return out;
  }, [props.flash, activeSheet.id]);

  // What the canvas hooks read at paint time.
  const paint = useRef<SheetPaintState>({
    selection: null,
    dropdowns: [],
    checkboxes: [],
    table: undefined,
    tableLastRow: null,
    looks: new Map(),
    flash: new Set(),
    readOnly,
    fontFamily: "sans-serif",
    showFormulas: false,
    commentCells: new Set(),
  } as SheetPaintState);
  // A Sheet with no locale is written zh-CN: its month names are Chinese, its marks 1,234.5.
  const locale = settings.current.locale ?? "zh-CN";
  const localize = useMemo(
    () =>
      locale.startsWith("en") ? undefined : (text: string) => localizeNumberText(text, locale),
    [locale],
  );
  const localizeAllNumbers = SHEET_LOCALES[locale].sample !== "1,234.5";
  paint.current = {
    selection: selection ? toRange(selection) : null,
    dropdowns: sheetLayers.dropdowns ?? [],
    checkboxes: sheetLayers.checkboxes ?? [],
    table: sheetLayers.table,
    tableLastRow,
    looks,
    flash: flashKeys,
    readOnly,
    fontFamily: paint.current.fontFamily,
    showFormulas,
    commentCells,
    ...(localize ? { localize, localizeAllNumbers } : {}),
    spillBlocked,
  } as SheetPaintState;
  useLayoutEffect(() => {
    if (shell.current)
      paint.current = {
        ...paint.current,
        fontFamily: getComputedStyle(shell.current).fontFamily || "sans-serif",
      } as SheetPaintState;
  }, []);

  /** Asks the engine to draw again (layers changed without a cell change). */
  const repaint = useCallback(() => {
    const s = selectionRef.current;
    if (!s) return;
    try {
      api()?.setSelection([engineRange(s)] as never, { id: activeRef.current });
    } catch {
      // Nothing to repaint before the engine is ready.
    }
  }, []);
  // This viewer's filters come back when the sheet opens; they never go into the workbook.
  useEffect(() => {
    const key = props.viewerKey;
    if (!key) return;
    const frame = requestAnimationFrame(() => {
      const e = api();
      if (!e) return;
      const stored = readViewerFilters(key);
      const ops: Op[] = [];
      for (const [sheetId, filter] of Object.entries(stored)) {
        const sheet = liveRef.current.sheets.find((s) => s.id === sheetId);
        if (!sheet || !filter.filter_select) continue;
        const groupHidden: Record<string, number> = {};
        for (const g of layers.current.get(sheetId)?.rowGroups ?? [])
          if (g.collapsed) for (let r = g.start; r <= g.end; r++) groupHidden[r] = 0;
        ops.push(
          { op: "replace", id: sheetId, path: ["filter_select"], value: filter.filter_select },
          { op: "replace", id: sheetId, path: ["filter"], value: filter.filter },
          {
            op: "replace",
            id: sheetId,
            path: ["config", "rowhidden"],
            value: { ...filterHiddenRows(filter.filter), ...groupHidden },
          },
        );
      }
      if (ops.length) {
        try {
          e.applyOp(ops);
        } catch {
          // A filter that no longer fits the sheet is dropped.
          writeViewerFilters(key, {});
        }
      }
    });
    return () => cancelAnimationFrame(frame);
    // Once per engine mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineEpoch, props.viewerKey]);

  // Cell edits repaint by themselves; marks and the formula view need a nudge.
  useEffect(() => {
    repaint();
  }, [flashKeys, showFormulas, commentCells, repaint]);

  // An opened sheet takes typing at its selected cell at once, as a click on the cell would:
  // keys must not go to whatever was clicked before (the 资料空间 sidebar button that opened it).
  useEffect(() => {
    if (readOnly) return;
    let frame = 0;
    let tries = 0;
    const focusGrid = () => {
      const root = shell.current;
      const input = root?.querySelector<HTMLElement>(".luckysheet-cell-input");
      if (!root || !input) {
        if (tries++ < 30) frame = requestAnimationFrame(focusGrid);
        return;
      }
      if (!shouldTakeFocusOnOpen(root)) return;
      input.focus({ preventScroll: true });
    };
    frame = requestAnimationFrame(focusGrid);
    return () => cancelAnimationFrame(frame);
  }, [engineEpoch, readOnly]);

  const current = useCallback((): SheetWorkbook => {
    const sheets = readEngine((e) => e.getAllSheets());
    return sheets
      ? { ...fromEngineSheets(sheets, layers.current, deleted.current), ...settings.current }
      : liveRef.current;
  }, []);
  const save = useCallback(
    (workbook: SheetWorkbook) => {
      setLive(workbook);
      if (readOnly) return;
      try {
        props.onChange(workbook);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : gt("Couldn’t save this change."));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [readOnly],
  );
  /** Runs edits of the shared model on the live workbook (the same edits agents send). */
  const edit = useCallback(
    (edits: unknown[]): SheetWorkbook | null => {
      try {
        return applySheetEdits(current(), edits).workbook;
      } catch (cause) {
        if (cause instanceof SheetEditRefusal) {
          if (cause.refusal !== "nothingToChange") setError(refusalText(cause));
          return null;
        }
        setError(cause instanceof Error ? cause.message : gt("This change didn’t finish."));
        return null;
      }
    },
    [current, gt],
  );
  /** Takes the layers (dropdowns, rules, charts…) of an edited workbook and saves. */
  const keepLayers = useCallback(
    (next: SheetWorkbook) => {
      for (const sheet of next.sheets) layers.current.set(sheet.id, sheetLayersOf(sheet));
      save(current());
      repaint();
    },
    [current, save, repaint],
  );
  /** Writes the 条件格式 pane's list as the sheet's rules (the edit agents use). */
  const saveRules = useCallback(
    (rules: readonly PaneRule[]): boolean => {
      const sheet = liveRef.current.sheets.find((s) => s.id === activeRef.current);
      if (!sheet) return false;
      const read = readSheetWorkbook(current(), 0, {
        kind: "readConditionalFormats",
        sheet: sheet.name,
      }) as { fingerprint: string; rules?: unknown[] };
      // Saving a rule unchanged is not an edit.
      if (JSON.stringify(read.rules ?? []) === JSON.stringify(rules)) return true;
      const next = edit([
        {
          kind: "replaceConditionalFormats",
          sheet: sheet.name,
          inPlaceOf: read.fingerprint,
          rules,
        },
      ]);
      if (!next) return false;
      setError(null);
      keepLayers(next);
      return true;
    },
    [current, edit, keepLayers],
  );

  const hooks = useMemo(() => {
    const canvas = makeSheetCanvasHooks(() => paint.current);
    return {
      ...canvas,
      afterSelectionChange: (
        sheetId: string,
        selected: { row?: number[]; column?: number[]; row_focus?: number; column_focus?: number },
      ) => {
        if (!selected?.row || !selected.column) return;
        const next = {
          r0: selected.row[0]!,
          r1: selected.row[1]!,
          c0: selected.column[0]!,
          c1: selected.column[1]!,
          row: selected.row_focus ?? selected.row[0]!,
          col: selected.column_focus ?? selected.column[0]!,
        };
        if (sheetId && sheetId !== activeRef.current) setActiveId(sheetId);
        // The engine reports the selection again on its own renders; the same one changes nothing.
        const same = (a: typeof next | null) =>
          !!a &&
          a.r0 === next.r0 &&
          a.r1 === next.r1 &&
          a.c0 === next.c0 &&
          a.c1 === next.c1 &&
          a.row === next.row &&
          a.col === next.col;
        setSelection((now) => (same(now) ? now : next));
        setDraft((now) => (now === null ? now : null));
        setSelectedChart((now) => (now === null ? now : null));
      },
      afterActivateSheet: (id: string) => {
        setActiveId(id);
        setSelectedChart(null);
        setCommentOpen(null);
      },
      // What a person types into a cell is read the Sheet's locale's way before the engine
      // parses it (the engine reads the US way): 1.234,5 is 1234.5, 31.12.2026 is a date.
      beforeUpdateCell: (r: number, c: number, value: unknown) => {
        if (readOnly || typeof value !== "string") return true;
        const text = value.trim();
        if (!text || text.startsWith("=") || text.startsWith("'")) return true;
        const normal = delocalizeNumberText(text, settings.current.locale ?? "zh-CN");
        if (normal === text) return true;
        const kept = liveRef.current.sheets
          .find((sheet) => sheet.id === activeRef.current)
          ?.cells.find((cell) => cell.r === r && cell.c === c)?.s?.format;
        const typed = parseTypedCellInput(normal, kept);
        if (typeof typed.v !== "number") return true;
        const fa = typed.format ?? kept ?? "General";
        const v = typed.v;
        setTimeout(() =>
          api()?.setCellValue(
            r,
            c,
            {
              v,
              m: formatSheetNumber(fa, v),
              ct: { fa, t: isDateFormat(fa) ? "d" : "n" },
            } as never,
            { id: activeRef.current },
          ),
        );
        return false;
      },
    };
  }, [readOnly, openCellComment]);

  // The engine calls onChange from an effect that depends on it: a new function on every
  // render would make every render save, and every save render again. One stable callback reads
  // the latest handler.
  // A click on a cell: the engine's own afterCellMouseDown hook runs from a timer that reads its
  // already-revoked state draft and throws, so it never arrives. The editor listens for the click
  // itself and acts on the cell the engine has just selected.
  const cellClicked = useRef<(row: number, column: number) => void>(() => {});
  const engineChange = useRef<(sheets: EngineSheet[]) => void>(() => {});
  const onEngineChange = useCallback((sheets: EngineSheet[]) => engineChange.current(sheets), []);
  const onOp = useCallback((ops: Op[]) => {
    // Rows and columns the person inserted or deleted move the layers with them.
    for (const op of ops) {
      const value = op.value as
        | {
            type?: "row" | "column";
            index?: number;
            count?: number;
            direction?: string;
            start?: number;
            end?: number;
            id?: string;
          }
        | undefined;
      if (op.op !== "insertRowCol" && op.op !== "deleteRowCol") continue;
      if (!value?.type) continue;
      const sheet = liveRef.current.sheets.find(
        (s) => s.id === (value.id ?? op.id ?? activeRef.current),
      );
      if (!sheet) continue;
      const name = sheet.name;
      const axis = value.type;
      // Open ranges (B:B, B2:B, 2:5) follow the inserted or deleted lines the way closed ones do:
      // the shared mapper works them out from the formulas as they were before the change.
      {
        const change: AxisChange =
          op.op === "insertRowCol"
            ? {
                kind: "insert",
                at: value.direction === "lefttop" ? (value.index ?? 0) : (value.index ?? 0) + 1,
                count: value.count ?? 1,
              }
            : { kind: "delete", start: value.start ?? 0, end: value.end ?? value.start ?? 0 };
        const moved = (i: number) =>
          change.kind === "insert"
            ? i >= change.at
              ? i + change.count
              : i
            : change.kind === "delete"
              ? i < change.start
                ? i
                : i > change.end
                  ? i - (change.end - change.start + 1)
                  : null
              : i;
        const fixes: { sheetId: string; r: number; c: number; f: string }[] = [];
        for (const other of liveRef.current.sheets)
          for (const cell of other.cells) {
            if (!cell.f || !OPEN_RANGE.test(cell.f)) continue;
            const f = mapFormulaReferences(cell.f, other.name, sheet.name, axis, change);
            const here = other.id === sheet.id;
            const r = here && axis === "row" ? moved(cell.r) : cell.r;
            const c = here && axis === "column" ? moved(cell.c) : cell.c;
            if (r !== null && c !== null) fixes.push({ sheetId: other.id, r, c, f });
          }
        if (fixes.length)
          requestAnimationFrame(() => {
            const e = api();
            if (!e) return;
            for (const fix of fixes) e.setCellValue(fix.r, fix.c, fix.f, { id: fix.sheetId });
          });
      }
      if (commentsKey.current)
        moveSheetComments(
          commentsKey.current,
          sheet.id,
          axis,
          op.op === "insertRowCol"
            ? {
                kind: "insert",
                at: value.direction === "lefttop" ? (value.index ?? 0) : (value.index ?? 0) + 1,
                count: value.count ?? 1,
              }
            : { kind: "delete", from: value.start ?? 0, to: value.end ?? value.start ?? 0 },
        );
      const layerOnly: SheetWorkbook = {
        version: 1,
        sheets: liveRef.current.sheets.map((s) => ({
          ...s,
          cells: [],
          ...(layers.current.get(s.id) ?? {}),
        })),
      };
      const editsFor =
        op.op === "insertRowCol"
          ? [
              axis === "row"
                ? {
                    kind: "insertRows",
                    sheet: name,
                    besideRow: (value.index ?? 0) + 1,
                    side: value.direction === "lefttop" ? "above" : "below",
                    count: value.count ?? 1,
                  }
                : {
                    kind: "insertColumns",
                    sheet: name,
                    besideColumn: columnName(value.index ?? 0),
                    side: value.direction === "lefttop" ? "left" : "right",
                    count: value.count ?? 1,
                  },
            ]
          : [
              axis === "row"
                ? {
                    kind: "deleteRows",
                    sheet: name,
                    rows: `${(value.start ?? 0) + 1}:${(value.end ?? value.start ?? 0) + 1}`,
                  }
                : {
                    kind: "deleteColumns",
                    sheet: name,
                    columns: `${columnName(value.start ?? 0)}:${columnName(value.end ?? value.start ?? 0)}`,
                  },
            ];
      try {
        const moved = applySheetEdits(layerOnly, editsFor).workbook;
        for (const s of moved.sheets) layers.current.set(s.id, sheetLayersOf(s));
      } catch {
        // Layers that cannot follow (a sheet of one row) stay where they were.
      }
    }
  }, []);

  // ── Geometry: where a cell is on screen (charts, the dropdown picker) ───────────────────────
  const cellBox = useCallback(
    (r: number, c: number) => {
      const root = shell.current;
      // The cells start after the row numbers and below the column letters: the engine's cell
      // area, not its overlay (which covers the headers too).
      const area = root?.querySelector(".fortune-cell-area") as HTMLElement | null;
      if (!root || !area) return null;
      const widths = readEngine((e) =>
        e.getColumnWidth(
          Array.from({ length: c + 1 }, (_, i) => i),
          { id: activeRef.current },
        ),
      );
      const heights = readEngine((e) =>
        e.getRowHeight(
          Array.from({ length: r + 1 }, (_, i) => i),
          { id: activeRef.current },
        ),
      );
      if (!widths || !heights) return null;
      // Rows and columns the engine hides (folded groups, filters) take no room.
      const config =
        (
          readEngine((e) => e.getSheet({ id: activeRef.current })) as
            | {
                config?: {
                  rowhidden?: Record<string, unknown>;
                  colhidden?: Record<string, unknown>;
                };
              }
            | undefined
        )?.config ?? {};
      const rowHidden = config.rowhidden ?? {};
      const colHidden = config.colhidden ?? {};
      let x = 0;
      let y = 0;
      for (let i = 0; i < c; i++)
        if (!(i in colHidden)) x += (widths[i] ?? SHEET_GRID_METRICS.columnWidth) + 1;
      for (let i = 0; i < r; i++)
        if (!(i in rowHidden)) y += (heights[i] ?? SHEET_GRID_METRICS.rowHeight) + 1;
      const scrollX =
        (root.querySelector(".luckysheet-scrollbar-x") as HTMLElement | null)?.scrollLeft ?? 0;
      const scrollY =
        (root.querySelector(".luckysheet-scrollbar-y") as HTMLElement | null)?.scrollTop ?? 0;
      const grid = root.querySelector("[data-sheet-grid]")!.getBoundingClientRect();
      const cells = area.getBoundingClientRect();
      return {
        left: cells.left - grid.left + (x - scrollX) * zoom,
        top: cells.top - grid.top + (y - scrollY) * zoom,
        width: (widths[c] ?? SHEET_GRID_METRICS.columnWidth) * zoom,
        height: (heights[r] ?? SHEET_GRID_METRICS.rowHeight) * zoom,
      };
    },
    [zoom],
  );
  useEffect(() => {
    const root = shell.current;
    if (!root) return;
    const bump = () => setGeometry((n) => n + 1);
    root.addEventListener("scroll", bump, true);
    window.addEventListener("resize", bump);
    return () => {
      root.removeEventListener("scroll", bump, true);
      window.removeEventListener("resize", bump);
    };
  }, []);

  // ── The selection's cells ──────────────────────────────────────────────────────────────
  const byKey = useMemo(
    () => new Map(activeSheet.cells.map((cell) => [cellKey(cell.r, cell.c), cell])),
    [activeSheet],
  );
  const activeCell = selection ? byKey.get(cellKey(selection.row, selection.col)) : undefined;
  /** A cell's text as shown, for a reader's filter. */
  const shownIn = (sheet: Sheet) => {
    const cells = new Map(sheet.cells.map((cell) => [cellKey(cell.r, cell.c), cell]));
    return (r: number, c: number) => {
      const cell = cells.get(cellKey(r, c));
      if (!cell || cell.v === null || cell.v === undefined) return "";
      if (typeof cell.v === "number" && cell.s?.format)
        return formatSheetNumber(cell.s.format, cell.v);
      if (typeof cell.v === "boolean") return cell.v ? "TRUE" : "FALSE";
      return String(cell.v);
    };
  };
  /** Shows the rows a reader's filter keeps (folded groups stay folded). */
  const showReaderFilter = (sheetId: string, filter: ReaderFilter | null) => {
    const e = api();
    const sheet = liveRef.current.sheets.find((x) => x.id === sheetId);
    if (!e || !sheet) return;
    const hidden: Record<string, number> = {};
    for (const g of layers.current.get(sheetId)?.rowGroups ?? [])
      if (g.collapsed) for (let r = g.start; r <= g.end; r++) hidden[r] = 0;
    try {
      e.applyOp([
        {
          op: "replace",
          id: sheetId,
          path: ["config", "rowhidden"],
          value: { ...(filter ? readerHiddenRows(shownIn(sheet), filter) : {}), ...hidden },
        },
      ] as Op[]);
    } catch {
      // A sheet the engine has not laid out yet takes the filter when it opens.
    }
    setGeometry((n) => n + 1);
  };
  const setReaderFilter = (sheetId: string, filter: ReaderFilter | null) => {
    setReaderFilters((now) => {
      const next = { ...now };
      if (filter) next[sheetId] = filter;
      else delete next[sheetId];
      if (props.viewerKey) writeReaderFilters(props.viewerKey, next);
      return next;
    });
    showReaderFilter(sheetId, filter);
    setAnnouncement(filter ? gt("Filtered") : gt("Filter cleared"));
  };
  // A reader's filters come back when the sheet opens.
  useEffect(() => {
    if (!readOnly) return;
    const frame = requestAnimationFrame(() => {
      for (const [sheetId, filter] of Object.entries(readerFilters))
        showReaderFilter(sheetId, filter);
    });
    return () => cancelAnimationFrame(frame);
    // Once per engine mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineEpoch, readOnly]);
  const activeReaderFilter = readerFilters[activeSheet.id] ?? null;
  useEffect(() => {
    if (!selection) return;
    const single = selection.r0 === selection.r1 && selection.c0 === selection.c1;
    if (!single) {
      setAnnouncement(gt("Selected {range}", { range: formatSheetRange(toRange(selection)) }));
      return;
    }
    const cell = byKey.get(cellKey(selection.row, selection.col));
    const address = cellAddress(selection.row, selection.col);
    const value =
      cell?.v === null || cell?.v === undefined || cell.v === ""
        ? null
        : typeof cell.v === "number" && cell.s?.format
          ? formatSheetNumber(cell.s.format, cell.v)
          : String(cell.v);
    const formula = cell?.f;
    setAnnouncement(
      value === null
        ? formula
          ? gt("{address}, empty, formula {formula}", { address, formula })
          : gt("{address}, empty", { address })
        : formula
          ? gt("{address}, {value}, formula {formula}", { address, value, formula })
          : gt("{address}, {value}", { address, value }),
    );
    // The words follow the selection; the cells are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    selection?.r0,
    selection?.c0,
    selection?.r1,
    selection?.c1,
    selection?.row,
    selection?.col,
    activeId,
  ]);
  const merges = activeSheet.merges ?? [];
  const mergedHere = selection
    ? merges.find(
        (m) =>
          m.r0 <= selection.r1 &&
          m.r1 >= selection.r0 &&
          m.c0 <= selection.c1 &&
          m.c1 >= selection.c0,
      )
    : undefined;
  const figures = useMemo(() => {
    if (!selection) return null;
    const values: unknown[] = [];
    const rows = Math.min(selection.r1, selection.r0 + 5_000);
    for (let r = selection.r0; r <= rows; r++)
      for (let c = selection.c0; c <= selection.c1; c++)
        values.push(byKey.get(cellKey(r, c))?.v ?? null);
    const first = byKey.get(cellKey(selection.row, selection.col))?.s?.format;
    return figuresOf(values, first && !isDateFormat(first) ? first : undefined);
  }, [selection, byKey]);
  const isBlank = filledRange(activeSheet) === null;
  const errorExplanation =
    typeof activeCell?.v === "string" ? ERROR_EXPLANATIONS[activeCell.v] : undefined;
  const errorText = errorExplanation ? mt(errorExplanation) : undefined;

  const ask = (kind: SheetAskRequest["kind"], text: string) => {
    if (!props.moss) return;
    const sheetNumber = live.sheets.findIndex((s) => s.id === activeSheet.id) + 1;
    const errors =
      kind === "fix" && selection
        ? activeSheet.cells
            .filter(
              (cell) =>
                typeof cell.v === "string" &&
                cell.v in ERROR_EXPLANATIONS &&
                cell.r >= selection.r0 &&
                cell.r <= selection.r1 &&
                cell.c >= selection.c0 &&
                cell.c <= selection.c1,
            )
            .slice(0, 8)
            .map((cell) => ({
              cell: cellAddress(cell.r, cell.c),
              error: String(cell.v),
              explanation: mt(ERROR_EXPLANATIONS[String(cell.v)]!),
            }))
        : undefined;
    props.moss.onAsk({
      text,
      kind,
      sheetName: activeSheet.name,
      sheetNumber,
      range: selection ? formatSheetRange(toRange(selection)) : null,
      activeCell: selection ? cellAddress(selection.row, selection.col) : null,
      isSheetBlank: isBlank,
      ...(errors?.length ? { errors } : {}),
    });
  };

  // ── Tool actions ───────────────────────────────────────────────────────────────────────
  const withSelection = (fn: (s: Selection, e: EngineApi) => void) => {
    const s = selectionRef.current;
    const e = api();
    if (!s || !e || readOnly) return;
    setError(null);
    fn(s, e);
  };
  const setFormat = (attr: string, value: unknown) =>
    withSelection((s, e) =>
      e.setCellFormatByRange(attr as never, value as never, rangeOf(s), { id: activeRef.current }),
    );
  const setNumberFormat = (pattern: string) =>
    withSelection((s, e) => {
      e.setCellFormatByRange(
        "ct",
        { fa: pattern, t: pattern === "@" ? "s" : "n" } as never,
        rangeOf(s),
        { id: activeRef.current },
      );
      // The engine paints `m`; refresh it for the numbers that are there.
      for (const cell of activeSheet.cells) {
        if (
          typeof cell.v !== "number" ||
          cell.r < s.r0 ||
          cell.r > s.r1 ||
          cell.c < s.c0 ||
          cell.c > s.c1
        )
          continue;
        let shown: string;
        try {
          shown = isDateFormat(pattern)
            ? formatSheetNumber(pattern, cell.v)
            : String(formatWithEngine(pattern, cell.v));
        } catch {
          shown = formatSheetNumber(pattern, cell.v);
        }
        e.setCellValue(
          cell.r,
          cell.c,
          {
            ...(cell.f ? { f: cell.f } : {}),
            v: cell.v,
            m: shown,
            ct: { fa: pattern, t: isDateFormat(pattern) ? "d" : "n" },
          } as never,
          { id: activeRef.current },
        );
      }
    });
  const writeSheetBack = (next: SheetWorkbook, block: SheetRange) => {
    // Puts the edited block's cells (values, formulas, looks) back into the engine.
    const sheet = next.sheets.find((s) => s.id === activeRef.current);
    const e = api();
    if (!sheet || !e) return;
    const engineSheet = toEngineSheets({ version: 1, sheets: [sheet] })[0]!;
    const byPos = new Map(
      ((engineSheet.celldata ?? []) as { r: number; c: number; v: unknown }[]).map((cell) => [
        cellKey(cell.r, cell.c),
        cell.v,
      ]),
    );
    const rows: unknown[][] = [];
    for (let r = block.r0; r <= block.r1; r++) {
      const row: unknown[] = [];
      for (let c = block.c0; c <= block.c1; c++) row.push(byPos.get(cellKey(r, c)) ?? null);
      rows.push(row);
    }
    e.setCellValuesByRange(
      rows,
      { row: [block.r0, block.r1], column: [block.c0, block.c1] },
      { id: activeRef.current },
    );
  };
  const syncConfig = (next: SheetWorkbook) => {
    // Borders and gridlines live in the engine's sheet config.
    const sheet = next.sheets.find((s) => s.id === activeRef.current);
    const e = api();
    if (!sheet || !e) return;
    const engineSheet = toEngineSheets({ version: 1, sheets: [sheet] })[0] as unknown as {
      config: Record<string, unknown>;
      showGridLines: number;
    };
    e.applyOp([
      {
        op: "replace",
        id: sheet.id,
        path: ["config", "borderInfo"],
        value: engineSheet.config.borderInfo ?? [],
      },
      { op: "replace", id: sheet.id, path: ["showGridLines"], value: engineSheet.showGridLines },
      {
        op: "replace",
        id: sheet.id,
        path: ["config", "rowhidden"],
        value: {
          ...filterHiddenRows(
            (
              readEngine((x) => x.getSheet({ id: sheet.id })) as
                | { filter?: ViewerFilter["filter"] }
                | undefined
            )?.filter ?? null,
          ),
          ...((engineSheet.config.rowhidden as Record<string, number> | undefined) ?? {}),
        },
      },
      {
        op: "replace",
        id: sheet.id,
        path: ["config", "colhidden"],
        value: engineSheet.config.colhidden ?? {},
      },
    ] as Op[]);
    save(current());
  };

  /**
   * After a person's edit, formulas with block answers spill again: the shared evaluator works
   * the sheet out, and the cells it changed (spilled values only) go back into the engine.
   */
  const refreshSpills = () => {
    window.clearTimeout(spillTimer.current);
    spillTimer.current = window.setTimeout(() => {
      const e = api();
      if (!e || readOnly) return;
      const workbook = current();
      const sheet = workbook.sheets.find((s) => s.id === activeRef.current);
      if (!sheet) return;
      if (!sheet.spills?.length && !sheet.cells.some((cell) => cell.f && MAY_SPILL.test(cell.f)))
        return;
      const computed = computeWorkbookFormulas(workbook).sheets.find((s) => s.id === sheet.id);
      if (!computed) return;
      const values = (cells: readonly SheetCell[]) =>
        new Map(cells.filter((cell) => !cell.f).map((cell) => [cellKey(cell.r, cell.c), cell.v]));
      const before = values(sheet.cells);
      const after = values(computed.cells);
      const changed: [number, number][] = [];
      for (const k of new Set([...before.keys(), ...after.keys()]))
        if ((before.get(k) ?? null) !== (after.get(k) ?? null)) {
          const [r, c] = k.split(":").map(Number) as [number, number];
          changed.push([r, c]);
        }
      setSpillBlocked(
        new Set(
          computed.cells
            .filter((cell) => cell.f && cell.v === "#SPILL!")
            .map((cell) => cellKey(cell.r, cell.c)),
        ),
      );
      const lay = layers.current.get(sheet.id) ?? {};
      const rest = Object.fromEntries(
        Object.entries(lay).filter(([k]) => k !== "spills"),
      ) as SheetLayers;
      layers.current.set(sheet.id, computed.spills ? { ...rest, spills: computed.spills } : rest);
      if (!changed.length) {
        save(current());
        return;
      }
      const r0 = Math.min(...changed.map(([r]) => r));
      const r1 = Math.max(...changed.map(([r]) => r));
      const c0 = Math.min(...changed.map(([, c]) => c));
      const c1 = Math.max(...changed.map(([, c]) => c));
      writeSheetBack(
        { ...workbook, sheets: workbook.sheets.map((s) => (s.id === sheet.id ? computed : s)) },
        { r0, r1, c0, c1 },
      );
    }, 250);
  };
  useEffect(() => () => window.clearTimeout(spillTimer.current), []);

  /** Folds or unfolds one group (the gutter's −/+). */
  const foldGroup = (
    axis: "row" | "column",
    group: { start: number; end: number; collapsed: boolean },
  ) => {
    if (readOnly) return;
    const text =
      axis === "row"
        ? `${group.start + 1}:${group.end + 1}`
        : `${columnName(group.start)}:${columnName(group.end)}`;
    const next = edit([
      {
        kind: axis === "row" ? "groupRows" : "groupColumns",
        sheet: activeSheet.name,
        groups: [{ [axis === "row" ? "rows" : "columns"]: text, isCollapsed: !group.collapsed }],
      },
    ]);
    if (!next) return;
    for (const sheet of next.sheets) layers.current.set(sheet.id, sheetLayersOf(sheet));
    syncConfig(next);
    setGeometry((n) => n + 1);
    setAnnouncement(group.collapsed ? gt("Expanded") : gt("Collapsed"));
  };
  /** The top left of the cell area within the grid, for marks in the header gutters. */
  const cellsOrigin = (() => {
    void geometry;
    const root = shell.current;
    const area = root?.querySelector(".fortune-cell-area");
    const grid = root?.querySelector("[data-sheet-grid]");
    if (!area || !grid) return null;
    const a = area.getBoundingClientRect();
    const g = grid.getBoundingClientRect();
    return { left: a.left - g.left, top: a.top - g.top };
  })();

  /** Text in the selection that reads as a number, date or percent becomes one. */
  const convertTextToNumbers = () => {
    const s = selectionRef.current;
    if (!s || readOnly) return;
    const workbook = current();
    const sheet = workbook.sheets.find((x) => x.id === activeRef.current);
    if (!sheet) return;
    const block = toRange(s);
    let changed = 0;
    const cells = sheet.cells.map((cell) => {
      if (
        cell.r < block.r0 ||
        cell.r > block.r1 ||
        cell.c < block.c0 ||
        cell.c > block.c1 ||
        cell.f ||
        typeof cell.v !== "string"
      )
        return cell;
      const typed = parseTypedCellInput(cell.v.trim());
      if (typed.f || typeof typed.v !== "number") return cell;
      changed++;
      return {
        ...cell,
        v: typed.v,
        ...(typed.format ? { s: { ...cell.s, format: typed.format } } : {}),
      };
    });
    if (!changed) {
      setError(gt("The selected cells have no text that can be converted to numbers."));
      return;
    }
    writeSheetBack(
      {
        ...workbook,
        sheets: workbook.sheets.map((x) => (x.id === sheet.id ? { ...sheet, cells } : x)),
      },
      block,
    );
  };
  /** Widens or narrows the selected columns to their contents. */
  const fitColumnsToText = () => {
    const s = selectionRef.current;
    const e = api();
    if (!s || !e || readOnly) return;
    const next = edit([
      {
        kind: "fitColumns",
        sheet: activeSheet.name,
        columns: `${columnName(s.c0)}:${columnName(s.c1)}`,
      },
    ]);
    const sheet = next?.sheets.find((x) => x.id === activeRef.current);
    if (!sheet) return;
    const widths: Record<string, number> = {};
    for (let c = s.c0; c <= s.c1; c++)
      widths[c] = sheet.columnWidths?.[c] ?? SHEET_GRID_METRICS.columnWidth;
    e.setColumnWidth(widths, { id: activeRef.current });
  };
  /** Takes the dropdowns off the selected cells (each dropdown the selection touches). */
  const removeDropdowns = () => {
    const s = selectionRef.current;
    if (!s || readOnly) return;
    const lay = layers.current.get(activeRef.current) ?? {};
    const block = toRange(s);
    const touches = (range: SheetRange) =>
      range.r0 <= block.r1 && range.r1 >= block.r0 && range.c0 <= block.c1 && range.c1 >= block.c0;
    const kept = (lay.dropdowns ?? []).flatMap((d) => {
      const ranges = d.ranges.filter((range) => !touches(range));
      return ranges.length ? [{ ...d, ranges }] : [];
    });
    const rest = Object.fromEntries(
      Object.entries(lay).filter(([key]) => key !== "dropdowns"),
    ) as SheetLayers;
    layers.current.set(activeRef.current, kept.length ? { ...rest, dropdowns: kept } : rest);
    save(current());
    repaint();
  };
  const inDropdown =
    !!selection &&
    (sheetLayers.dropdowns ?? []).some((d) =>
      d.ranges.some(
        (range) =>
          range.r0 <= selection.r1 &&
          range.r1 >= selection.r0 &&
          range.c0 <= selection.c1 &&
          range.c1 >= selection.c0,
      ),
    );

  const [dockInsets, setDockInsets] = useState<SpaceCanvasHostInsets | null>(null);
  const dockRegisterInsets = props.dock?.registerHostInsets;
  useEffect(() => {
    if (!dockRegisterInsets) {
      setDockInsets(null);
      return;
    }
    return dockRegisterInsets((next) => setDockInsets(next));
  }, [dockRegisterInsets]);

  const currentRangeLabel = selection ? formatSheetRange(toRange(selection)) : null;
  const currentActiveCellLabel = selection ? cellAddress(selection.row, selection.col) : null;
  const onSelectionReport = props.onSelectionReport;
  const directDock = props.dock ?? null;
  useEffect(() => {
    onSelectionReport?.({
      sheetName: activeSheet.name,
      range: currentRangeLabel,
      activeCell: currentActiveCellLabel,
    });
    if (!onSelectionReport && directDock) {
      directDock.setSelection({
        kind: "sheet",
        itemId: props.viewerKey ?? props.title,
        title: props.title,
        sheetName: activeSheet.name,
        range: currentRangeLabel ?? currentActiveCellLabel,
      });
    }
  }, [
    activeSheet.name,
    currentActiveCellLabel,
    currentRangeLabel,
    directDock,
    onSelectionReport,
    props.title,
    props.viewerKey,
  ]);

  const toolState: SheetToolState = {
    bold: !!activeCell?.s?.bold,
    italic: !!activeCell?.s?.italic,
    underline: !!activeCell?.s?.underline,
    strike: !!activeCell?.s?.strike,
    size: activeCell?.s?.size ?? null,
    align: activeCell?.s?.align ?? null,
    valign: activeCell?.s?.valign ?? "bottom",
    wrap: !!activeCell?.s?.wrap,
    format: activeCell?.s?.format ?? "General",
    isMerged: !!mergedHere,
    canMerge: !!selection && (selection.r1 > selection.r0 || selection.c1 > selection.c0),
    hasTable: !!activeSheet.table,
    gridlinesHidden: !!activeSheet.gridlinesHidden,
    rowGroup: selection
      ? ((sheetLayers.rowGroups ?? []).find(
          (g) => selection.row >= g.start && selection.row <= g.end,
        ) ?? null)
      : null,
    columnGroup: selection
      ? ((sheetLayers.columnGroups ?? []).find(
          (g) => selection.col >= g.start && selection.col <= g.end,
        ) ?? null)
      : null,
    frozenRows: activeSheet.frozenRows ?? 0,
    frozenColumns: activeSheet.frozenColumns ?? 0,
    hasFilter: !!(
      readEngine((e) => e.getSheet({ id: activeSheet.id })) as
        | { filter_select?: unknown }
        | undefined
    )?.filter_select,
    mossLabel: props.moss?.label ?? null,
    mossBusy: (props.moss?.busy ?? false) || Boolean(props.dock?.busy),
    dockAvailable: Boolean(props.onAskDock || props.dock),
    commentAvailable: commentsOn && !readOnly,
    commentActive: commenting,
    commentCount: commentThreads.size,
    bottomOffsetPx:
      props.hostChrome?.bottomInsetPx ??
      props.hostInsets?.bottomInsetPx ??
      dockInsets?.bottomInsetPx ??
      0,
  };

  const toolActions: SheetToolActions = {
    toggle: (look) => {
      const attr = { bold: "bl", italic: "it", underline: "un", strike: "cl" }[look];
      setFormat(attr, toolState[look] ? 0 : 1);
    },
    fontSize: (points) => setFormat("fs", points),
    color: (kind, hex) =>
      setFormat(
        kind === "text" ? "fc" : "bg",
        hex ?? (kind === "text" ? ENGINE_DEFAULT_INK : null),
      ),
    align: (horizontal) =>
      setFormat("ht", horizontal === null ? null : { center: 0, left: 1, right: 2 }[horizontal]),
    valign: (vertical) => setFormat("vt", { middle: 0, top: 1, bottom: 2 }[vertical]),
    wrap: (on) => setFormat("tb", on ? "2" : "1"),
    numberFormat: setNumberFormat,
    decimals: (step) => {
      const value = typeof activeCell?.v === "number" ? activeCell.v : 0;
      const pattern = toolState.format;
      let next: string;
      if (pattern === "General" || pattern === "@") {
        const shown = String(Number(value.toPrecision(10)));
        const places = shown.includes(".") ? shown.split(".")[1]!.length : 0;
        const want = Math.max(0, places + step);
        next = want ? `0.${"0".repeat(want)}` : "0";
      } else {
        const match = /0(\.0+)?/u.exec(pattern);
        const places = match?.[1] ? match[1].length - 1 : 0;
        const want = places + step;
        if (want < 0) {
          setError(gt("Already at 0 decimal places."));
          return;
        }
        next = match ? pattern.replace(match[0], want ? `0.${"0".repeat(want)}` : "0") : pattern;
      }
      setNumberFormat(next);
    },
    borders: (edges: SheetBorderEdges, style: SheetBorderStyle, color) =>
      withSelection((s) => {
        const next = edit([
          {
            kind: "setBorders",
            sheet: activeSheet.name,
            range: formatSheetRange(toRange(s)),
            edges: edges === "none" ? "all" : edges,
            border:
              edges === "none"
                ? { kind: "none" }
                : {
                    kind: "line",
                    style,
                    color: color ? { kind: "rgb", hex: color } : { kind: "none" },
                  },
          },
        ]);
        if (next) syncConfig(next);
      }),
    merge: (on) =>
      withSelection((s, e) => {
        if (on) {
          const filled = activeSheet.cells.filter(
            (cell) =>
              (cell.v !== null || cell.f) &&
              cell.r >= s.r0 &&
              cell.r <= s.r1 &&
              cell.c >= s.c0 &&
              cell.c <= s.c1,
          );
          if (filled.length > 1)
            setError(gt("Only the top-left cell’s content is kept after merging."));
          e.mergeCells([rangeOf(s)], "merge-all", { id: activeRef.current });
        } else e.cancelMerge([rangeOf(s)], { id: activeRef.current });
      }),
    insert: (kind) =>
      withSelection((s, e) => {
        if (kind === "rowAbove")
          e.insertRowOrColumn("row", s.r0, s.r1 - s.r0 + 1, "lefttop", { id: activeRef.current });
        if (kind === "rowBelow")
          e.insertRowOrColumn("row", s.r1, s.r1 - s.r0 + 1, "rightbottom", {
            id: activeRef.current,
          });
        if (kind === "columnLeft")
          e.insertRowOrColumn("column", s.c0, s.c1 - s.c0 + 1, "lefttop", {
            id: activeRef.current,
          });
        if (kind === "columnRight")
          e.insertRowOrColumn("column", s.c1, s.c1 - s.c0 + 1, "rightbottom", {
            id: activeRef.current,
          });
      }),
    remove: (kind) =>
      withSelection((s, e) => {
        if (kind === "rows") e.deleteRowOrColumn("row", s.r0, s.r1, { id: activeRef.current });
        else e.deleteRowOrColumn("column", s.c0, s.c1, { id: activeRef.current });
      }),
    sort: (direction, scope) =>
      withSelection((s) => {
        let block = toRange(s);
        if (scope === "table" || (s.r0 === s.r1 && s.c0 === s.c1)) {
          const around = activeSheet.table
            ? {
                r0: activeSheet.table.headerR1 + 1,
                r1: tableLastRow ?? activeSheet.table.headerR1 + 1,
                c0: activeSheet.table.c0,
                c1: activeSheet.table.c1,
              }
            : tableAround(activeSheet, s.row, s.col);
          if (!around) {
            setError(gt("Select the cells to sort first."));
            return;
          }
          // A table's header row stays where it is.
          block =
            !activeSheet.table &&
            around.r1 > around.r0 &&
            typeof byKey.get(cellKey(around.r0, s.col))?.v === "string"
              ? { ...around, r0: around.r0 + 1 }
              : around;
        }
        const next = edit([
          {
            kind: "sortCells",
            sheet: activeSheet.name,
            range: formatSheetRange(block),
            byColumn: columnName(s.col),
            direction,
          },
        ]);
        if (next) writeSheetBack(next, block);
      }),
    filter: () =>
      withSelection((s, e) => {
        const sheet = (readEngine((x) => x.getSheet({ id: activeRef.current })) ?? {}) as {
          filter_select?: unknown;
        };
        if (sheet.filter_select) {
          e.applyOp([
            { op: "replace", id: activeRef.current, path: ["filter_select"], value: null },
            { op: "replace", id: activeRef.current, path: ["filter"], value: null },
          ] as Op[]);
          return;
        }
        const t = activeSheet.table;
        const block = t
          ? { r0: t.headerR0, r1: tableLastRow ?? t.headerR1, c0: t.c0, c1: t.c1 }
          : s.r0 === s.r1 && s.c0 === s.c1
            ? tableAround(activeSheet, s.row, s.col)
            : toRange(s);
        if (!block) {
          setError(gt("Select the table to filter first."));
          return;
        }
        e.applyOp([
          {
            op: "replace",
            id: activeRef.current,
            path: ["filter_select"],
            value: { row: [block.r0, block.r1], column: [block.c0, block.c1] },
          },
        ] as Op[]);
      }),
    chart: (kind: SheetChartKind) =>
      withSelection((s) => {
        const block =
          s.r0 === s.r1 && s.c0 === s.c1 ? tableAround(activeSheet, s.row, s.col) : toRange(s);
        if (!block) {
          setError(gt("Select cells with data before inserting a chart."));
          return;
        }
        const header = byKey.get(cellKey(block.r0, block.c0 + 1))?.v;
        // Over blank cells beside the table, or under it when the table is wide.
        const topLeft =
          block.c1 < 7 ? cellAddress(block.r0, block.c1 + 2) : cellAddress(block.r1 + 3, block.c0);
        const next = edit([
          {
            kind: "addChart",
            chart: {
              name: typeof header === "string" && header ? header : gt("Chart"),
              caption: "",
              kind,
              cells: {
                sheet: activeSheet.name,
                range: formatSheetRange({ ...block, r1: block.r1 + 30 }),
              },
              sheet: activeSheet.name,
              topLeft,
              widthInPixels: 480,
              heightInPixels: 280,
            },
          },
        ]);
        if (next) {
          keepLayers(next);
          const added = next.sheets.find((sheet) => sheet.id === activeSheet.id)?.charts?.at(-1);
          if (added) setSelectedChart(added.id);
        }
      }),
    freeze: (kind) =>
      withSelection((s) => {
        const settings =
          kind === "none"
            ? { lastFrozenRow: null, lastFrozenColumn: null }
            : kind === "rows"
              ? { lastFrozenRow: s.row + 1 }
              : { lastFrozenColumn: columnName(s.col) };
        const next = edit([{ kind: "setSheetSettings", sheet: activeSheet.name, settings }]);
        if (!next) return;
        const sheet = next.sheets.find((x) => x.id === activeRef.current)!;
        const frozen =
          (toEngineSheets({ version: 1, sheets: [sheet] })[0] as unknown as { frozen?: unknown })
            .frozen ?? null;
        api()?.applyOp([
          { op: "replace", id: activeRef.current, path: ["frozen"], value: frozen },
        ] as Op[]);
        save(current());
      }),
    clearFormatting: () =>
      withSelection((s, e) => {
        for (const attr of ["bl", "it", "un", "cl", "fs", "fc", "bg", "ht", "vt", "tb"])
          e.setCellFormatByRange(attr as never, null as never, rangeOf(s), {
            id: activeRef.current,
          });
        const next = edit([
          {
            kind: "setBorders",
            sheet: activeSheet.name,
            range: formatSheetRange(toRange(s)),
            edges: "all",
            border: { kind: "none" },
          },
        ]);
        if (next) syncConfig(next);
      }),
    table: (on) =>
      withSelection((s) => {
        if (!on) {
          const next = edit([{ kind: "setCellTable", sheet: activeSheet.name, cellTable: null }]);
          if (next) keepLayers(next);
          return;
        }
        const block =
          s.r0 === s.r1 && s.c0 === s.c1 ? tableAround(activeSheet, s.row, s.col) : toRange(s);
        if (!block) {
          setError(gt("Select a cell in the table first."));
          return;
        }
        const next = edit([
          {
            kind: "setCellTable",
            sheet: activeSheet.name,
            cellTable: {
              columns: `${columnName(block.c0)}:${columnName(block.c1)}`,
              headerRows: String(block.r0 + 1),
              footerRows: null,
            },
          },
        ]);
        if (next) keepLayers(next);
      }),
    dropdown: () => setDropdownDialog(true),
    checkbox: () =>
      withSelection((s) => {
        const next = edit([
          {
            kind: "formatCells",
            sheet: activeSheet.name,
            ranges: [formatSheetRange(toRange(s))],
            format: { cellControl: { kind: "checkbox" } },
          },
        ]);
        if (next) {
          writeSheetBack(next, toRange(s));
          keepLayers(next);
        }
      }),
    gridlines: (hidden) => {
      const next = edit([
        {
          kind: "setSheetSettings",
          sheet: activeSheet.name,
          settings: { areGridlinesHidden: hidden },
        },
      ]);
      if (next) syncConfig(next);
    },
    rules: () => setRulesOpen(true),
    describeFormat: () => setFormatAsk(""),
    group: (axis, how) => {
      const s = selectionRef.current;
      if (!s || readOnly) return;
      const lay = layers.current.get(activeRef.current) ?? {};
      const at = axis === "row" ? s.row : s.col;
      const span =
        how === "group"
          ? axis === "row"
            ? { start: s.r0, end: s.r1 }
            : { start: s.c0, end: s.c1 }
          : (axis === "row" ? lay.rowGroups : lay.columnGroups)?.find(
              (g) => at >= g.start && at <= g.end,
            );
      if (!span) return;
      const text =
        axis === "row"
          ? `${span.start + 1}:${span.end + 1}`
          : `${columnName(span.start)}:${columnName(span.end)}`;
      const folded = how === "toggle" && "collapsed" in span ? !span.collapsed : false;
      const next = edit([
        how === "ungroup"
          ? {
              kind: axis === "row" ? "ungroupRows" : "ungroupColumns",
              sheet: activeSheet.name,
              groups: [text],
            }
          : {
              kind: axis === "row" ? "groupRows" : "groupColumns",
              sheet: activeSheet.name,
              groups: [{ [axis === "row" ? "rows" : "columns"]: text, isCollapsed: folded }],
            },
      ]);
      if (!next) return;
      for (const sheet of next.sheets) layers.current.set(sheet.id, sheetLayersOf(sheet));
      syncConfig(next);
      setGeometry((n) => n + 1);
    },
    askMoss: (text) => ask("change", text),
    onToggleComments: () => {
      setCommenting((on) => !on);
      setCommentOpen(null);
    },
    onAskDock: () => {
      const ctx = {
        sheetName: activeSheet.name,
        range: currentRangeLabel,
        activeCell: currentActiveCellLabel,
      };
      if (props.onAskDock) {
        props.onAskDock(ctx);
        return;
      }
      if (props.dock) {
        const sel: SpaceCanvasSelectionContext = {
          kind: "sheet",
          itemId: props.viewerKey ?? props.title,
          title: props.title,
          sheetName: ctx.sheetName,
          range: ctx.range ?? ctx.activeCell,
        };
        props.dock.setSelection(sel);
        void props.dock.ask({
          prefillOnly: true,
          preferredState: props.dock.state === "collapsed" ? "pip" : props.dock.state,
          selection: sel,
          keepItemOpen: true,
          origin: "bottom-pill",
        });
      }
    },
  };
  const actions = Object.fromEntries(
    Object.entries(toolActions).map(([name, run]) => [
      name,
      (...args: unknown[]) => {
        (run as (...a: unknown[]) => void)(...args);
        const words = actionWords(name as keyof SheetToolActions, args);
        if (words) setAnnouncement(words);
      },
    ]),
  ) as unknown as SheetToolActions;

  const makeDropdown = (labels: string[]) =>
    withSelection((s) => {
      const options = labels.map((label, i) => ({
        label,
        color: {
          kind: "standard",
          hue: ["blue", "green", "yellow", "red", "purple", "teal", "orange", "magenta", "gray"][
            i % 9
          ],
          shade: 200,
        },
      }));
      const next = edit([
        {
          kind: "makeDropdown",
          sheet: activeSheet.name,
          range: formatSheetRange({ ...toRange(s), r1: Math.max(s.r1, s.r0 + 9) }),
          options,
        },
      ]);
      if (next) keepLayers(next);
    });

  // ── Charts ─────────────────────────────────────────────────────────────────────────────
  const chartRows = (chart: SheetChart): ChartCell[][] => {
    const source = live.sheets.find((sheet) => sheet.id === chart.source.sheetId);
    if (!source) return [];
    const cells = new Map(source.cells.map((cell) => [cellKey(cell.r, cell.c), cell]));
    const rows: ChartCell[][] = [];
    const { r0, r1, c0, c1 } = chart.source.range;
    let lastFilled = r0;
    for (let r = r0; r <= Math.min(r1, r0 + 2_000); r++)
      for (let c = c0; c <= c1; c++) if (cells.get(cellKey(r, c))?.v != null) lastFilled = r;
    for (let r = r0; r <= lastFilled; r++) {
      const row: ChartCell[] = [];
      for (let c = c0; c <= c1; c++) {
        const cell = cells.get(cellKey(r, c));
        const value = cell?.v ?? null;
        row.push({
          value,
          text:
            value === null
              ? ""
              : typeof value === "number"
                ? formatSheetNumber(cell?.s?.format, value)
                : String(value),
        });
      }
      rows.push(row);
    }
    return rows;
  };
  const moveChart = (chart: SheetChart, dx: number, dy: number, dw: number, dh: number) => {
    const box = cellBox(chart.anchor.r, chart.anchor.c);
    if (!box) return;
    // Find the cell the moved corner now lies in.
    let r = chart.anchor.r;
    let c = chart.anchor.c;
    let x = chart.anchor.dx + dx / zoom;
    let y = chart.anchor.dy + dy / zoom;
    const width = (col: number) =>
      (readEngine((e) => e.getColumnWidth([col], { id: activeRef.current })[col]) ??
        SHEET_GRID_METRICS.columnWidth) + 1;
    const height = (row: number) =>
      (readEngine((e) => e.getRowHeight([row], { id: activeRef.current })[row]) ??
        SHEET_GRID_METRICS.rowHeight) + 1;
    while (x < 0 && c > 0) x += width(--c);
    while (x >= width(c)) x -= width(c++);
    while (y < 0 && r > 0) y += height(--r);
    while (y >= height(r)) y -= height(r++);
    const next = edit([
      {
        kind: "setChart",
        chartId: chart.id,
        chart: {
          name: chart.name,
          caption: chart.caption,
          kind: chart.kind,
          ...(chart.code !== undefined ? { code: chart.code } : {}),
          cells: {
            sheet: live.sheets.find((s) => s.id === chart.source.sheetId)?.name ?? activeSheet.name,
            range: formatSheetRange(chart.source.range),
          },
          sheet: activeSheet.name,
          topLeft: cellAddress(r, c),
          offsetFromAnchorCell: {
            xInPixels: Math.max(0, Math.round(x)),
            yInPixels: Math.max(0, Math.round(y)),
          },
          widthInPixels: Math.max(120, Math.round(chart.width + dw / zoom)),
          heightInPixels: Math.max(80, Math.round(chart.height + dh / zoom)),
        },
      },
    ]);
    if (next) keepLayers(next);
  };
  const deleteChart = (id: string) => {
    const next = edit([{ kind: "deleteChart", chartId: id }]);
    if (next) {
      setSelectedChart(null);
      keepLayers(next);
    }
  };
  useEffect(() => {
    if (!selectedChart || readOnly) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        event.stopPropagation();
        deleteChart(selectedChart);
      }
      if (event.key === "Escape") setSelectedChart(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // ── Keyboard: shortcuts list, strikethrough ──────────────────────────────────────────────
  useEffect(() => {
    const root = shell.current;
    if (!root) return;
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key === "/") {
        event.preventDefault();
        setKeysOpen(true);
      } else if (mod && event.shiftKey && event.key.toLowerCase() === "x" && !readOnly) {
        event.preventDefault();
        actions.toggle("strike");
      }
    };
    root.addEventListener("keydown", onKey);
    return () => root.removeEventListener("keydown", onKey);
  });

  // ── Import / export ──────────────────────────────────────────────────────────────────────
  const exportAs = async (format: "xlsx" | "csv") => {
    setError(null);
    setBusy(format);
    try {
      const { workbookToXlsx, workbookSheetToCsv } = await import("./sheetXlsx");
      const workbook = current();
      if (format === "xlsx") {
        const bytes = await workbookToXlsx(workbook);
        downloadBlob(
          new Blob([bytes as BlobPart], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
          safeName(props.title, "xlsx"),
        );
      } else {
        const index = Math.max(
          0,
          workbook.sheets.findIndex((s) => s.id === activeRef.current),
        );
        downloadBlob(
          new Blob([workbookSheetToCsv(workbook, index)], { type: "text/csv;charset=utf-8" }),
          safeName(`${props.title}-${workbook.sheets[index]!.name}`, "csv"),
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? gt("Export failed: {message}", { message: cause.message })
          : gt("Export failed."),
      );
    } finally {
      setBusy(null);
    }
  };
  const importFile = async (file: File) => {
    setError(null);
    setBusy("import");
    try {
      if (file.size > 20 * 1024 * 1024)
        throw new Error(gt("The file is too large. Import a file under 20 MB."));
      if (/\.(csv|tsv|txt)$/iu.test(file.name)) {
        // A text file shows how it reads first; it lands from the dialog.
        const text = await file.text();
        const first = firstImportPlan(text, file.name);
        setImporting({ fileName: file.name, text, plan: first.plan, rows: first.rows });
        return;
      }
      const { xlsxToWorkbook, appendImportedSheets } = await import("./sheetXlsx");
      const imported = await xlsxToWorkbook(await file.arrayBuffer());
      const before = current();
      props.onReplace(appendImportedSheets(before, imported));
      toastManager.add({
        type: "success",
        title: gt("Imported {count} sheets", { count: imported.sheets.length }),
        actionProps: { children: gt("Undo import"), onClick: () => props.onReplace(before) },
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? gt("Import failed: {message}", { message: cause.message })
          : gt("Import failed."),
      );
    } finally {
      setBusy(null);
    }
  };

  const finishImport = (plan: ImportPlan, rows: string[][]) => {
    try {
      const before = current();
      const outcome = applyImportPlan(plan, rows, before, activeRef.current);
      const target = outcome.workbook.sheets.find((sheet) => sheet.id === outcome.sheetId);
      setImporting(null);
      props.onReplace(outcome.workbook);
      toastManager.add({
        type: "success",
        title:
          outcome.updated !== undefined
            ? gt("“{value}”: {updated} rows updated, {value2} rows added", {
                value: target?.name ?? "",
                updated: outcome.updated,
                value2: outcome.added ?? 0,
              })
            : gt("Imported {rowCount} rows into “{value}”", {
                rowCount: outcome.rowCount,
                value: target?.name ?? plan.sheetName,
              }),
        ...(outcome.unmatched.length
          ? {
              description: gt(
                "{value} has no matching column in this sheet. Nothing was imported.",
                { value: outcome.unmatched.map((name) => `“${name}”`).join("、") },
              ),
            }
          : {}),
        actionProps: { children: gt("Undo import"), onClick: () => props.onReplace(before) },
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? gt("Import failed: {message}", { message: cause.message })
          : gt("Import failed."),
      );
      setImporting(null);
    }
  };

  // ── Sheets ───────────────────────────────────────────────────────────────────────────────
  const renameSheet = (id: string, name: string): string | null => {
    const sheet = live.sheets.find((s) => s.id === id);
    if (!sheet || sheet.name === name) return null;
    const next = edit([{ kind: "renameSheet", sheet: sheet.name, name }]);
    if (!next)
      return gt(
        "This name can’t be used. A sheet with the same name may already exist, or it contains \\ / ? * [ ] :.",
      );
    setError(null);
    api()?.setSheetName(name, { id });
    // Formulas on every sheet that name it follow.
    props.onReplace({
      ...next,
      sheets: next.sheets.map((s) => ({ ...s, ...(layers.current.get(s.id) ?? {}) })),
    });
    return null;
  };
  const duplicateSheet = (id: string) => {
    const workbook = current();
    const sheet = workbook.sheets.find((s) => s.id === id);
    if (!sheet) return;
    let name = gt("{name} copy", { name: sheet.name });
    for (let n = 2; workbook.sheets.some((s) => s.name.toLowerCase() === name.toLowerCase()); n++)
      name = gt("{name} copy {n}", { name: sheet.name, n });
    const copyId = `sheet${Date.now().toString(36)}`;
    // The copy's charts are new charts; one that drew from this sheet draws from the copy.
    const fixed: Sheet = {
      ...sheet,
      id: copyId,
      name,
      ...(sheet.charts
        ? {
            charts: sheet.charts.map((chart) => ({
              ...chart,
              id: `cht_${Math.random().toString(36).slice(2, 10)}`,
              source:
                chart.source.sheetId === sheet.id
                  ? { ...chart.source, sheetId: copyId }
                  : chart.source,
            })),
          }
        : {}),
    };
    const index = workbook.sheets.indexOf(sheet);
    props.onReplace({
      ...workbook,
      sheets: [...workbook.sheets.slice(0, index + 1), fixed, ...workbook.sheets.slice(index + 1)],
    });
  };
  const moveSheet = (id: string, by: -1 | 1) => {
    const workbook = current();
    const index = workbook.sheets.findIndex((s) => s.id === id);
    const to = index + by;
    if (index < 0 || to < 0 || to >= workbook.sheets.length) return;
    const order: Record<string, number> = {};
    const ids = workbook.sheets.map((s) => s.id);
    [ids[index], ids[to]] = [ids[to]!, ids[index]!];
    ids.forEach((sid, i) => (order[sid] = i));
    api()?.setSheetOrder(order);
  };
  const deleteSheet = (id: string) => {
    const workbook = current();
    if (workbook.sheets.length === 1) return;
    const sheet = workbook.sheets.find((s) => s.id === id);
    if (!sheet) return;
    const next = edit([{ kind: "deleteSheet", sheet: sheet.name }]);
    if (!next) return;
    deleted.current = next.deletedSheets ?? [];
    props.onReplace(next);
  };
  const addSheet = () => {
    const workbook = current();
    let n = workbook.sheets.length + 1;
    while (workbook.sheets.some((s) => s.name === gt("Sheet{n}", { n }))) n += 1;
    const next = edit([{ kind: "addSheet", name: gt("Sheet{n}", { n }) }]);
    if (next) props.onReplace(next);
  };

  // ── Formula row ──────────────────────────────────────────────────────────────────────────
  const shownInField =
    draft ??
    activeCell?.f ??
    (activeCell?.v === null || activeCell?.v === undefined
      ? ""
      : typeof activeCell.v === "boolean"
        ? activeCell.v
          ? "TRUE"
          : "FALSE"
        : typeof activeCell.v === "number" &&
            activeCell.s?.format &&
            isDateFormat(activeCell.s.format)
          ? formatSheetNumber(activeCell.s.format, activeCell.v)
          : String(activeCell.v));
  const commitDraft = () => {
    if (draft === null || !selection) return;
    const e = api();
    const typed = parseTypedCellInput(
      delocalizeNumberText(draft, settings.current.locale ?? "zh-CN"),
      activeCell?.s?.format,
    );
    if (e) {
      if (typed.f) {
        e.setCellValue(selection.row, selection.col, typed.f, { id: activeRef.current });
        // TODAY() and NOW() in a cell with no format show as a date, not a day number.
        const clock = /^=\s*(TODAY|NOW)\s*\(\s*\)\s*$/iu.exec(typed.f)?.[1]?.toUpperCase();
        const plain = !activeCell?.s?.format || activeCell.s.format === "General";
        if (clock && plain) {
          const fa = clock === "NOW" ? "yyyy-mm-dd h:mm" : "yyyy-mm-dd";
          e.setCellFormat(
            selection.row,
            selection.col,
            "ct",
            { fa, t: "d" },
            {
              id: activeRef.current,
            },
          );
        }
      } else if (typed.v === null)
        e.clearCell(selection.row, selection.col, { id: activeRef.current });
      else {
        const format = typed.format ?? activeCell?.s?.format;
        const m =
          typeof typed.v === "number" && format
            ? formatSheetNumber(format, typed.v)
            : typeof typed.v === "boolean"
              ? typed.v
                ? "TRUE"
                : "FALSE"
              : String(typed.v);
        e.setCellValue(
          selection.row,
          selection.col,
          {
            v: typed.v,
            m,
            ct: {
              fa: format ?? "General",
              t:
                typeof typed.v === "number"
                  ? isDateFormat(format)
                    ? "d"
                    : "n"
                  : typeof typed.v === "boolean"
                    ? "b"
                    : "g",
            },
          } as never,
          { id: activeRef.current },
        );
      }
    }
    setDraft(null);
  };

  const setEngineZoom = (next: number) => {
    const z = Math.min(4, Math.max(0.25, Math.round(next * 100) / 100));
    setZoom(z);
    api()?.applyOp([
      { op: "replace", id: activeRef.current, path: ["zoomRatio"], value: z },
    ] as Op[]);
  };
  const chooseDensity = (next: "comfortable" | "compact") => {
    setDensity(next);
    try {
      window.localStorage.setItem(DENSITY_KEY, next);
    } catch {
      // Kept for this page only.
    }
    // Row heights are an engine setting: seed it again with the live cells.
    liveRef.current = current();
    setEngineEpoch((n) => n + 1);
  };
  const engineData = useMemo(
    () => toEngineSheets(engineEpoch === 0 ? seeded : liveRef.current, activeRef.current),
    // Re-seeded only when the row density changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engineEpoch],
  );

  const charts = activeSheet.charts ?? [];
  void geometry;
  const pickerDropdown = picker
    ? sheetLayers.dropdowns?.find((d) =>
        d.ranges.some(
          (r) => picker.r >= r.r0 && picker.r <= r.r1 && picker.c >= r.c0 && picker.c <= r.c1,
        ),
      )
    : undefined;

  const exportAsRef = useRef(exportAs);
  exportAsRef.current = exportAs;

  const fileMenuElement = useMemo(
    () => (
      <Menu>
        <MenuTrigger
          render={
            <IconButton
              size="icon-xs"
              variant="chrome"
              label={gt("Import and download")}
              tooltip={gt("Import and download")}
              tooltipSide="bottom"
              className={cn(DOCK_HEADER_ICON_BUTTON_CLASS, "text-muted-foreground")}
            >
              <EllipsisIcon className="size-4" aria-hidden />
            </IconButton>
          }
          data-testid="sheet-file-menu"
        />
        <ComposerPickerMenuPopup align="end" className="w-56">
          {readOnly ? null : (
            <>
              <MenuItem onClick={() => fileInput.current?.click()}>
                <FileAddIcon aria-hidden /> <T>Import CSV or Excel…</T>
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuGroupLabel>
            <T>Download</T>
          </MenuGroupLabel>
          <MenuItem onClick={() => void exportAsRef.current("xlsx")}>
            <DownloadIcon aria-hidden /> <T>Excel workbook (.xlsx)</T>
          </MenuItem>
          <MenuItem onClick={() => void exportAsRef.current("csv")}>
            <DownloadIcon aria-hidden /> <T>Current sheet (.csv)</T>
          </MenuItem>
        </ComposerPickerMenuPopup>
      </Menu>
    ),
    [readOnly, gt],
  );

  // Inside an item, import and download live in the item's "…" menu (title menu caps below).
  const onHostActionsChange = props.onHostActionsChange;

  const onTitleMenuChange = props.onTitleMenuChange;
  const sheetTitleMenuCaps = useMemo<SpaceTitleMenuHostCapabilities | null>(() => {
    if (!onTitleMenuChange) return null;
    return {
      exportItems: [
        {
          id: "xlsx",
          label: gt("Excel workbook (.xlsx)"),
          onSelect: () => void exportAsRef.current("xlsx"),
        },
        {
          id: "csv",
          label: gt("Current sheet (.csv)"),
          onSelect: () => void exportAsRef.current("csv"),
        },
      ],
      ...(commentsOn
        ? {
            comments: {
              open: commenting,
              onToggle: () => {
                setCommenting((on) => !on);
                setCommentOpen(null);
              },
            },
          }
        : {}),
      ...(readOnly
        ? {}
        : {
            importAction: {
              label: gt("Import CSV or Excel…"),
              onSelect: () => fileInput.current?.click(),
            },
          }),
      languageAction: {
        label: gt("Region and time zone…"),
        onSelect: () => setLocaleDialog(true),
      },
    };
  }, [commenting, commentsOn, onTitleMenuChange, readOnly, gt]);

  useEffect(() => {
    if (!onTitleMenuChange) return;
    onTitleMenuChange(sheetTitleMenuCaps);
  }, [onTitleMenuChange, sheetTitleMenuCaps]);

  useEffect(() => {
    if (!onTitleMenuChange) return;
    return () => onTitleMenuChange(null);
  }, [onTitleMenuChange]);

  const viewTools = (
    <div className="flex shrink-0 items-center gap-1 pr-2" data-sheet-view-tools>
      {errorText && !readOnly ? (
        <span
          className="flex items-center gap-1 text-ui-sm text-muted-foreground"
          data-sheet-error-note
        >
          <span className="max-w-64 truncate">{errorText}</span>
          {props.moss ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={toolState.mossBusy}
              onClick={() => ask("fix", gt("Fix the errors in these cells."))}
            >
              <SparklesIcon /> <T>Ask Moss to fix</T>
            </Button>
          ) : null}
        </span>
      ) : null}
      {commentsOn && readOnly ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                aria-pressed={commenting}
                aria-label={
                  commentThreads.size
                    ? gt("Comments, {size} unresolved", { size: commentThreads.size })
                    : commenting
                      ? gt("Exit comments")
                      : gt("Comments")
                }
                data-testid="sheet-comments"
                className={cn(
                  "gap-1 tabular-nums",
                  commenting ? "bg-accent text-foreground" : "text-muted-foreground",
                )}
                onClick={() => {
                  setCommenting((on) => !on);
                  setCommentOpen(null);
                }}
              />
            }
          >
            <PageCommentIcon aria-hidden />
            {commentThreads.size ? commentThreads.size : null}
          </TooltipTrigger>
          <TooltipPopup side="bottom">
            <p>{commenting ? gt("Exit comments (Esc)") : gt("Comment on cell")}</p>
          </TooltipPopup>
        </Tooltip>
      ) : null}
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost"
              className="tabular-nums text-muted-foreground"
              data-testid="sheet-zoom"
              aria-label={gt("Zoom {value}%", { value: Math.round(zoom * 100) })}
            />
          }
        >
          {Math.round(zoom * 100)}%
        </MenuTrigger>
        <ComposerPickerMenuPopup align="end" className="w-60">
          <MenuGroup>
            <MenuItem closeOnClick={false} onClick={() => setEngineZoom(zoom + 0.1)}>
              <ZoomInIcon aria-hidden /> <T>Zoom in</T>
            </MenuItem>
            <MenuItem closeOnClick={false} onClick={() => setEngineZoom(zoom - 0.1)}>
              <ZoomOutIcon aria-hidden /> <T>Zoom out</T>
            </MenuItem>
            <MenuItem onClick={() => setEngineZoom(1)}>
              <T>Reset to 100%</T>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem
            onClick={() => setShowFormulas((on) => !on)}
            data-checked={showFormulas ? "" : undefined}
          >
            {showFormulas ? gt("Hide formulas") : gt("Show formulas")}
          </MenuItem>
          <MenuSub>
            <MenuSubTrigger>
              <T>Row height (only for you)</T>
            </MenuSubTrigger>
            <ComposerPickerMenuSubPopup className="w-36">
              <MenuItem
                onClick={() => chooseDensity("comfortable")}
                data-checked={density === "comfortable" ? "" : undefined}
              >
                <T>Comfortable</T>
              </MenuItem>
              <MenuItem
                onClick={() => chooseDensity("compact")}
                data-checked={density === "compact" ? "" : undefined}
              >
                <T>Compact</T>
              </MenuItem>
            </ComposerPickerMenuSubPopup>
          </MenuSub>
          <MenuSeparator />
          <MenuItem disabled={readOnly} onClick={() => api()?.handleUndo()}>
            <Undo2Icon aria-hidden /> <T>Undo</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => api()?.handleRedo()}>
            <Redo2Icon aria-hidden /> <T>Redo</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => pressEngineKey("f")}>
            <SearchIcon aria-hidden /> <T>Find</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => pressEngineKey("h")}>
            <T>Find and replace</T>
          </MenuItem>
          <MenuItem onClick={() => setKeysOpen(true)}>
            <KeyboardIcon aria-hidden /> <T>Keyboard shortcuts</T>
          </MenuItem>
          <MenuItem onClick={() => setLocaleDialog(true)} data-testid="sheet-locale-open">
            <T>Region and time zone…</T>
          </MenuItem>
        </ComposerPickerMenuPopup>
      </Menu>
      {props.history ? (
        <IconButton
          size="icon-xs"
          variant="chrome"
          label={gt("Version history")}
          tooltip={gt("Version history")}
          tooltipSide="bottom"
          aria-pressed={props.history.open}
          data-testid="sheet-history-button"
          className={cn(
            DOCK_HEADER_ICON_BUTTON_CLASS,
            props.history.open ? "bg-accent text-foreground" : "text-muted-foreground",
          )}
          onClick={() => {
            setRulesOpen(false);
            props.history?.onToggle();
          }}
        >
          <HistoryIcon className="size-4" aria-hidden />
        </IconButton>
      ) : null}
      {!onHostActionsChange ? fileMenuElement : null}
    </div>
  );

  /**
   * Tab while typing in a cell keeps what was typed and moves one cell right (Shift+Tab: left),
   * as in Excel. The engine ignores Tab while a cell is being edited; Enter commits it.
   */
  function commitEditAndStep(event: React.KeyboardEvent): boolean {
    const input = shell.current?.querySelector<HTMLElement>(".luckysheet-cell-input");
    const box = shell.current?.querySelector<HTMLElement>(".luckysheet-input-box");
    const at = selectionRef.current;
    const editing = !!box && Number(box.style.zIndex) > 0;
    if (readOnly || !input || !at || !editing || document.activeElement !== input) return false;
    event.preventDefault();
    event.stopPropagation();
    // The Enter that commits a Tab is not a person's Enter: it must not end the Tab run.
    committingTab.current = true;
    try {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }),
      );
    } finally {
      committingTab.current = false;
    }
    const col = Math.max(0, at.col + (event.shiftKey ? -1 : 1));
    if (tabRun.current?.row !== at.row) tabRun.current = { row: at.row, col: at.col };
    const next = { r0: at.row, r1: at.row, c0: col, c1: col, row: at.row, col };
    // At once: the next key a person types belongs to the new cell.
    try {
      api()?.setSelection([engineRange(next)] as never, { id: activeRef.current });
    } catch {
      // The engine is between sheets; the commit itself has happened.
    }
    return true;
  }

  function cellEditor() {
    const input = shell.current?.querySelector<HTMLElement>(".luckysheet-cell-input") ?? null;
    const box = shell.current?.querySelector<HTMLElement>(".luckysheet-input-box");
    return { input, editing: !!box && Number(box.style.zIndex) > 0 };
  }

  /**
   * As in Excel: on a selected cell Enter moves down (Shift+Enter up) instead of opening it,
   * and in a cell opened by typing an arrow keeps what was typed and moves that way.
   */
  function excelKeys(event: React.KeyboardEvent): boolean {
    if (isImeComposingKeyEvent(event)) return false;
    if (readOnly || event.ctrlKey || event.altKey || event.metaKey) return false;
    const { input, editing } = cellEditor();
    const at = selectionRef.current;
    if (!input || !at || document.activeElement !== input) return false;
    if (!editing) {
      editingByTyping.current = event.key.length === 1 || event.key === "Process";
      if (event.key !== "Enter") return false;
      event.preventDefault();
      event.stopPropagation();
      const arrow = event.shiftKey ? "ArrowUp" : "ArrowDown";
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: arrow,
          code: arrow,
          keyCode: event.shiftKey ? 38 : 40,
          bubbles: true,
        }),
      );
      return true;
    }
    const step = ARROW_STEPS[event.key];
    if (!step || !editingByTyping.current || event.shiftKey) return false;
    event.preventDefault();
    event.stopPropagation();
    committingTab.current = true;
    try {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }),
      );
    } finally {
      committingTab.current = false;
    }
    editingByTyping.current = false;
    tabRun.current = null;
    const row = Math.max(0, at.row + step[0]);
    const col = Math.max(0, at.col + step[1]);
    try {
      api()?.setSelection(
        [engineRange({ r0: row, r1: row, c0: col, c1: col, row, col })] as never,
        {
          id: activeRef.current,
        },
      );
    } catch {
      // The engine is between sheets; the commit itself has happened.
    }
    return true;
  }

  /** Enter after a run of Tabs goes to the next row at the column the run started in. */
  function returnAfterTabs(event: React.KeyboardEvent): boolean {
    if (committingTab.current) return false;
    const run = tabRun.current;
    const at = selectionRef.current;
    tabRun.current = null;
    const input = shell.current?.querySelector<HTMLElement>(".luckysheet-cell-input");
    if (readOnly || !run || !at || !input || at.row !== run.row) return false;
    if (document.activeElement !== input) return false;
    event.preventDefault();
    event.stopPropagation();
    // The engine commits the cell (and moves down); then the run's column is taken.
    committingTab.current = true;
    try {
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true }),
      );
    } finally {
      committingTab.current = false;
    }
    const row = run.row + 1;
    const next = { r0: row, r1: row, c0: run.col, c1: run.col, row, col: run.col };
    try {
      api()?.setSelection([engineRange(next)] as never, { id: activeRef.current });
    } catch {
      // The engine is between sheets.
    }
    return true;
  }

  function pressEngineKey(key: "f" | "h") {
    // The engine's find bar opens from its own shortcut.
    const target =
      shell.current?.querySelector(".fortune-sheet-container, .fortune-container") ?? shell.current;
    target?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        code: `Key${key.toUpperCase()}`,
        ctrlKey: true,
        bubbles: true,
      }),
    );
  }

  // Nothing floats over a blank sheet's cells: 问 Moss and 导入 have their own places.
  const above = props.notice ?? null;

  cellClicked.current = (row: number, column: number) => {
    const notes = commentState.current;
    if (notes.enabled) {
      // While commenting, a click comments; otherwise a commented cell shows its thread.
      if (notes.on) {
        openCellComment(row, column);
        return;
      }
      const thread = notes.threads.get(`${activeRef.current}|${row}:${column}`);
      setCommentOpen(thread ? { kind: "thread", id: thread.id } : null);
    }
    if (readOnly) return;
    const lay = layers.current.get(activeRef.current) ?? {};
    const inside = (range: SheetRange) =>
      row >= range.r0 && row <= range.r1 && column >= range.c0 && column <= range.c1;
    if (lay.dropdowns?.some((d) => d.ranges.some(inside))) {
      setPicker({ r: row, c: column, x: pointer.current.x, y: pointer.current.y });
      return;
    }
    if (lay.checkboxes?.some(inside)) {
      const value = readEngine((e) => e.getCellValue(row, column, { id: activeRef.current }));
      const checked =
        value === true || (typeof value === "string" && value.toUpperCase() === "TRUE");
      api()?.setCellValue(row, column, {
        v: !checked,
        m: !checked ? "TRUE" : "FALSE",
        ct: { fa: "General", t: "b" },
      } as never);
    }
  };
  engineChange.current = (sheets: EngineSheet[]) => {
    refreshSpills();
    if (props.viewerKey) {
      const filters: Record<string, ViewerFilter> = {};
      for (const sheet of sheets as unknown as {
        id?: string;
        filter_select?: unknown;
        filter?: ViewerFilter["filter"];
      }[])
        if (sheet.id && sheet.filter_select)
          filters[sheet.id] = {
            filter_select: sheet.filter_select,
            filter: sheet.filter ?? null,
          };
      writeViewerFilters(props.viewerKey, filters);
    }
    if (readOnly) return;
    try {
      save({
        ...fromEngineSheets(sheets, layers.current, deleted.current),
        ...settings.current,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : gt("Couldn’t save this change."));
    }
  };
  return (
    <div
      ref={shell}
      className="relative flex min-h-0 flex-1 flex-col bg-background"
      data-sheet-editor
      data-sheet-theme={resolvedTheme === "dark" ? "dark" : "light"}
      data-sheet-density={density}
      role="region"
      aria-label={gt("Sheet: {title}", { title: props.title })}
      onPointerDownCapture={(event) => {
        pointer.current = { x: event.clientX, y: event.clientY };
        tabRun.current = null;
      }}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (event.button !== 0 || !target.closest(".fortune-cell-area")) return;
        // After the engine has moved the selection to the clicked cell.
        requestAnimationFrame(() => {
          const at = selectionRef.current;
          if (at) cellClicked.current(at.row, at.col);
        });
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Tab" && !isImeComposingKeyEvent(event) && commitEditAndStep(event))
          return;
        if (event.key === "Enter" && !isImeComposingKeyEvent(event) && returnAfterTabs(event))
          return;
        if (excelKeys(event)) return;
        if (event.key !== "F6" || !shell.current) return;
        if (nextSheetPart(shell.current, event.shiftKey)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onDoubleClickCapture={() => {
        editingByTyping.current = false;
      }}
      onContextMenuCapture={(event) => {
        if (
          !(event.target as HTMLElement).closest("[data-sheet-grid]") ||
          (event.target as HTMLElement).closest("[data-sheet-chart]")
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        setContext({ x: event.clientX, y: event.clientY });
      }}
    >
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".xlsx,.csv,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,text/tab-separated-values"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void importFile(file);
        }}
      />
      <div className="flex h-9 shrink-0 items-center border-b border-border" data-sheet-formula-row>
        <span
          className="flex w-12 shrink-0 items-center justify-center text-muted-foreground"
          aria-hidden
        >
          <SheetFunctionIcon className="size-4" />
        </span>
        <Input
          unstyled
          nativeInput
          aria-label={gt("Formula bar")}
          data-testid="sheet-formula-field"
          value={shownInField}
          readOnly={readOnly || !selection}
          placeholder={readOnly ? "" : gt("Type = to start a formula")}
          onFocus={() => setDraft(shownInField)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => commitDraft()}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (isImeComposingKeyEvent(event)) return;
            if (event.key === "F4" && !readOnly) {
              const field = event.currentTarget;
              const next = toggleReferenceAt(
                field.value,
                field.selectionStart ?? field.value.length,
              );
              if (next) {
                event.preventDefault();
                setDraft(next.text);
                requestAnimationFrame(() => field.setSelectionRange(next.caret, next.caret));
              }
            } else if (event.key === "Enter") {
              event.preventDefault();
              commitDraft();
              (event.target as HTMLInputElement).blur();
            } else if (event.key === "Escape") {
              setDraft(null);
              (event.target as HTMLInputElement).blur();
            }
          }}
          className="h-full min-w-0 flex-1 font-[inherit] [&_input]:px-1.5 [&_input]:py-0 [&_input]:text-ui"
        />
        {busy ? (
          <span role="status" className="px-2 text-ui-sm text-muted-foreground">
            {busy === "xlsx"
              ? gt("Exporting Excel…")
              : busy === "csv"
                ? gt("Exporting CSV…")
                : gt("Importing…")}
          </span>
        ) : null}
        {error ? (
          <span role="alert" className="flex items-center gap-1 px-2 text-ui-sm text-destructive">
            {error}
            <IconButton
              size="icon-xs"
              variant="ghost"
              label={gt("Dismiss tip")}
              onClick={() => setError(null)}
            >
              <XIcon className="size-3" aria-hidden />
            </IconButton>
          </span>
        ) : null}
        {viewTools}
      </div>
      {props.banner}
      {readOnly && activeReaderFilter ? (
        <div
          className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-ui-sm"
          data-sheet-reader-filter-strip
        >
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            <T>Filtered</T> {columnName(activeReaderFilter.column)} <T>Column: keep</T>{" "}
            {activeReaderFilter.keep.length} <T>values. Only you can see this.</T>
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              setReaderDialog({
                block: activeReaderFilter.block,
                column: activeReaderFilter.column,
              })
            }
          >
            <T>Edit</T>
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setReaderFilter(activeSheet.id, null)}>
            <T>Clear filters</T>
          </Button>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-h-0 min-w-0 flex-1" data-sheet-grid data-sheet-engine>
          <Workbook
            key={engineEpoch}
            ref={engine}
            data={engineData}
            lang="zh"
            allowEdit={!readOnly}
            showToolbar={false}
            showFormulaBar={false}
            showSheetTabs={false}
            cellContextMenu={NO_MENU}
            headerContextMenu={NO_MENU}
            sheetTabContextMenu={NO_MENU}
            rowHeaderWidth={SHEET_GRID_METRICS.rowHeaderWidth}
            columnHeaderHeight={SHEET_GRID_METRICS.columnHeaderHeight}
            defaultColWidth={SHEET_GRID_METRICS.columnWidth}
            defaultRowHeight={density === "compact" ? 23 : SHEET_GRID_METRICS.rowHeight}
            defaultFontSize={SHEET_GRID_METRICS.fontSize}
            row={1000}
            column={26}
            hooks={hooks as never}
            onOp={onOp}
            onChange={onEngineChange}
          />
          <div
            className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
            data-sheet-over-grid
          >
            {(() => {
              if (!selection) return null;
              const spill = (sheetLayers.spills ?? []).find(
                (sp) =>
                  (sp.r === selection.row && sp.c === selection.col) ||
                  sp.cells.some(([r, c]) => r === selection.row && c === selection.col),
              );
              if (!spill || !spill.cells.length) return null;
              const rows = [spill.r, ...spill.cells.map(([r]) => r)];
              const cols = [spill.c, ...spill.cells.map(([, c]) => c)];
              const top = cellBox(Math.min(...rows), Math.min(...cols));
              const bottom = cellBox(Math.max(...rows), Math.max(...cols));
              if (!top || !bottom) return null;
              return (
                <div
                  aria-hidden
                  data-sheet-spill-outline
                  className="absolute border border-dashed border-[var(--color-text-accent)]"
                  style={{
                    left: top.left,
                    top: top.top,
                    width: bottom.left + bottom.width - top.left,
                    height: bottom.top + bottom.height - top.top,
                  }}
                />
              );
            })()}
            {toolState.mossBusy
              ? (() => {
                  const topBox = selection ? cellBox(selection.r0, selection.c0) : cellBox(0, 0);
                  const bottomBox = selection ? cellBox(selection.r1, selection.c1) : topBox;
                  const box =
                    topBox && bottomBox
                      ? {
                          left: topBox.left,
                          top: topBox.top,
                          width: Math.max(88, bottomBox.left + bottomBox.width - topBox.left),
                          height: Math.max(24, bottomBox.top + bottomBox.height - topBox.top),
                        }
                      : { left: 56, top: 28, width: 160, height: 48 };
                  const badgeInside = box.top < 28;
                  return (
                    <div
                      aria-live="polite"
                      data-testid="sheet-moss-presence"
                      className="pointer-events-none absolute rounded-inline border-2 border-[var(--primary)] bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] motion-safe:animate-pulse"
                      style={box}
                    >
                      <span
                        className={cn(
                          "absolute left-0 inline-flex items-center gap-1 whitespace-nowrap rounded-inline bg-[var(--primary)] px-1.5 py-0.5 text-ui-xs font-medium text-[var(--primary-foreground)] shadow-sm",
                          badgeInside ? "top-1 left-1" : "-top-6",
                        )}
                      >
                        <SparklesIcon className="size-3" aria-hidden />
                        <span>{props.mossWorkingLabel ?? gt("Moss · Thinking...")}</span>
                      </span>
                    </div>
                  );
                })()
              : null}
            {props.loading || busy === "import" ? (
              <div
                aria-label={gt("Loading sheet")}
                data-testid="sheet-shimmer"
                className="pointer-events-none absolute inset-0 grid grid-cols-6 gap-px bg-background/90 p-3 backdrop-blur-[1px]"
              >
                {Array.from({ length: 48 }, (_, index) => (
                  <div
                    key={index}
                    className={cn(
                      "h-6 rounded-inline border border-border/40 bg-muted/60 motion-safe:animate-pulse",
                      index < 6 && "bg-muted",
                    )}
                  />
                ))}
              </div>
            ) : null}
            <SheetGroupMarks
              rowGroups={sheetLayers.rowGroups ?? []}
              columnGroups={sheetLayers.columnGroups ?? []}
              cellBox={cellBox}
              origin={cellsOrigin}
              readOnly={readOnly}
              onFold={foldGroup}
            />
            {charts.map((chart) => {
              const box = cellBox(chart.anchor.r, chart.anchor.c);
              if (!box) return null;
              return (
                <SheetChartView
                  key={chart.id}
                  chart={{
                    ...chart,
                    width: Math.round(chart.width * zoom),
                    height: Math.round(chart.height * zoom),
                  }}
                  rows={chartRows(chart)}
                  left={box.left + chart.anchor.dx * zoom}
                  top={box.top + chart.anchor.dy * zoom}
                  selected={selectedChart === chart.id}
                  readOnly={readOnly}
                  onSelect={() => setSelectedChart(chart.id)}
                  onMove={(dx, dy, dw, dh) => moveChart(chart, dx, dy, dw, dh)}
                />
              );
            })}
            {selectedChart && !readOnly
              ? (() => {
                  const chart = charts.find((c) => c.id === selectedChart);
                  const box = chart ? cellBox(chart.anchor.r, chart.anchor.c) : null;
                  if (!chart || !box) return null;
                  return (
                    <div
                      className="pointer-events-auto absolute flex items-center gap-0.5 rounded-control border border-border bg-popover p-0.5 shadow-xl"
                      style={{
                        left: box.left + chart.anchor.dx * zoom + chart.width * zoom - 64,
                        top: box.top + chart.anchor.dy * zoom + 6,
                      }}
                    >
                      {props.moss ? (
                        <SpaceToolbarButton
                          icon={SparklesIcon}
                          label={gt("Ask Moss to edit this chart")}
                          onClick={() =>
                            ask("chart", gt("Edit the chart “{name}”: ", { name: chart.name }))
                          }
                        />
                      ) : null}
                      <SpaceToolbarButton
                        icon={TrashCanIcon}
                        label={gt("Delete chart")}
                        shortcut="Delete"
                        onClick={() => deleteChart(chart.id)}
                        testId="sheet-chart-delete"
                      />
                    </div>
                  );
                })()
              : null}
          </div>
          {props.comments ? (
            <SheetCommentsLayer
              pageKey={props.comments.pageKey}
              pageTitle={props.comments.pageTitle}
              sourceThreadId={props.comments.sourceThreadId}
              sheet={{ id: activeSheet.id, name: activeSheet.name }}
              comments={pageComments}
              commenting={commenting}
              onCommentingChange={setCommenting}
              open={commentOpen}
              onOpenChange={setCommentOpen}
              cellBox={cellBox}
              pane={{
                width:
                  shell.current?.querySelector<HTMLElement>("[data-sheet-grid]")?.clientWidth ?? 0,
                height:
                  shell.current?.querySelector<HTMLElement>("[data-sheet-grid]")?.clientHeight ?? 0,
              }}
              geometry={geometry}
              ask={props.comments.ask}
            />
          ) : null}
          {readOnly ? null : (
            <SheetToolCard state={toolState} actions={actions} readOnly={readOnly} above={above} />
          )}
        </div>
        {props.history?.open ? (
          props.history.panel
        ) : rulesOpen ? (
          <SheetRulesPane
            sheetName={activeSheet.name}
            rules={paneRules}
            selection={selection ? formatSheetRange(toRange(selection)) : null}
            readOnly={readOnly}
            onSave={saveRules}
            onAskMoss={
              props.moss && !readOnly
                ? (text) =>
                    ask(
                      "change",
                      `为这些单元格写条件格式规则（读 moss_sheet_guide 的 rules 主题，用 replaceConditionalFormats）：${text}`,
                    )
                : null
            }
            onClose={() => setRulesOpen(false)}
          />
        ) : null}
      </div>
      <SheetBar
        sheets={live.sheets.map((sheet) => ({ id: sheet.id, name: sheet.name }))}
        activeId={activeSheet.id}
        readOnly={readOnly}
        figures={figures}
        onActivate={(id) => {
          api()?.activateSheet({ id });
          setActiveId(id);
        }}
        onAdd={addSheet}
        onImport={() => fileInput.current?.click()}
        onRename={renameSheet}
        onDuplicate={duplicateSheet}
        onMove={moveSheet}
        onDelete={deleteSheet}
      />
      {/* The dropdown picker of a cell. */}
      <Menu open={!!picker && !!pickerDropdown} onOpenChange={(open) => !open && setPicker(null)}>
        <ComposerPickerMenuPopup
          anchor={
            picker
              ? { getBoundingClientRect: () => new DOMRect(picker.x, picker.y, 1, 1) }
              : undefined
          }
          align="start"
          className="max-h-80 w-56 overflow-y-auto"
        >
          {pickerDropdown?.options.map((option) => (
            <MenuItem
              key={option.id}
              onClick={() => {
                if (picker)
                  api()?.setCellValue(picker.r, picker.c, option.label, { id: activeRef.current });
                setPicker(null);
              }}
            >
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-full border border-border"
                style={{ background: option.color ?? "transparent" }}
              />
              {option.label}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              if (picker) api()?.clearCell(picker.r, picker.c, { id: activeRef.current });
              setPicker(null);
            }}
          >
            <T>Clear</T>
          </MenuItem>
        </ComposerPickerMenuPopup>
      </Menu>
      {/* The cell menu. */}
      <Menu open={!!context} onOpenChange={(open) => !open && setContext(null)}>
        <ComposerPickerMenuPopup
          anchor={
            context
              ? { getBoundingClientRect: () => new DOMRect(context.x, context.y, 1, 1) }
              : undefined
          }
          align="start"
          className="w-60"
          data-sheet-cell-menu
        >
          <MenuItem onClick={() => copyCells(false)}>
            <T>Copy</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => copyCells(true)}>
            <T>Cut</T>
          </MenuItem>
          <MenuItem disabled={readOnly || !clipboard.current} onClick={() => pasteCells(false)}>
            <T>Paste</T>
          </MenuItem>
          <MenuItem disabled={readOnly || !clipboard.current} onClick={() => pasteCells(true)}>
            <T>Paste values only</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            disabled={readOnly}
            onClick={() =>
              withSelection((s, e) =>
                e.setCellValuesByRange(
                  Array.from({ length: s.r1 - s.r0 + 1 }, () =>
                    Array.from({ length: s.c1 - s.c0 + 1 }, () => null),
                  ),
                  rangeOf(s),
                  { id: activeRef.current },
                ),
              )
            }
          >
            <T>Clear contents</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={actions.clearFormatting}>
            <T>Clear formatting</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={convertTextToNumbers}>
            <T>Convert text to numbers</T>
          </MenuItem>
          {inDropdown ? (
            <MenuItem disabled={readOnly} onClick={removeDropdowns}>
              <T>Remove dropdown</T>
            </MenuItem>
          ) : null}
          <MenuItem disabled={readOnly} onClick={fitColumnsToText}>
            <T>Fit column width to content</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => setSizeDialog("column")}>
            <T>Set column width…</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => setSizeDialog("row")}>
            <T>Set row height…</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem disabled={readOnly} onClick={() => actions.insert("rowAbove")}>
            <T>Insert row above</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => actions.insert("rowBelow")}>
            <T>Insert row below</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => actions.insert("columnLeft")}>
            <T>Insert column left</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => actions.insert("columnRight")}>
            <T>Insert column right</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => actions.remove("rows")}>
            <T>Delete selected rows</T>
          </MenuItem>
          <MenuItem disabled={readOnly} onClick={() => actions.remove("columns")}>
            <T>Delete selected columns</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            disabled={readOnly || (!toolState.isMerged && !toolState.canMerge)}
            onClick={() => actions.merge(!toolState.isMerged)}
          >
            {toolState.isMerged ? gt("Unmerge") : gt("Merge cells")}
          </MenuItem>
          <MenuItem onClick={() => setRulesOpen(true)}>
            <T>Conditional formatting…</T>
          </MenuItem>
          {readOnly && selection ? (
            <MenuItem
              data-testid="sheet-reader-filter-open"
              onClick={() => {
                const t = activeSheet.table;
                const block = activeReaderFilter
                  ? activeReaderFilter.block
                  : t
                    ? { r0: t.headerR0, r1: tableLastRow ?? t.headerR1, c0: t.c0, c1: t.c1 }
                    : (tableAround(activeSheet, selection.row, selection.col) ??
                      toRange(selection));
                const column = Math.min(Math.max(selection.col, block.c0), block.c1);
                setReaderDialog({ block, column });
              }}
            >
              <T>Filter this column…</T>
            </MenuItem>
          ) : null}
          {props.onCellHistory && selection ? (
            <MenuItem
              onClick={() =>
                props.onCellHistory?.({
                  sheetId: activeSheet.id,
                  r: selection.row,
                  c: selection.col,
                  label: sheetCommentLabel(activeSheet.name, selection.row, selection.col),
                })
              }
            >
              <T>View edit history</T>
            </MenuItem>
          ) : null}
          {toolState.rowGroup ? (
            <MenuItem disabled={readOnly} onClick={() => actions.group("row", "toggle")}>
              {toolState.rowGroup.collapsed
                ? gt("Expand this row group")
                : gt("Collapse this row group")}
            </MenuItem>
          ) : null}
          {toolState.columnGroup ? (
            <MenuItem disabled={readOnly} onClick={() => actions.group("column", "toggle")}>
              {toolState.columnGroup.collapsed
                ? gt("Expand this column group")
                : gt("Collapse this column group")}
            </MenuItem>
          ) : null}
          {commentsOn ? (
            <>
              <MenuSeparator />
              <MenuItem
                onClick={() => {
                  const s = selectionRef.current;
                  if (s) openCellComment(s.row, s.col);
                }}
              >
                <PageCommentIcon aria-hidden />
                {selection &&
                commentThreads.has(`${activeSheet.id}|${selection.row}:${selection.col}`)
                  ? gt("Open comments")
                  : gt("Comments")}
              </MenuItem>
            </>
          ) : null}
          {props.moss ? (
            <>
              <MenuSeparator />
              <MenuItem disabled={readOnly || props.moss.busy} onClick={() => ask("change", "")}>
                <SparklesIcon aria-hidden /> <T>Ask Moss to work on these cells</T>
              </MenuItem>
            </>
          ) : null}
        </ComposerPickerMenuPopup>
      </Menu>
      {importing ? (
        <SheetImportDialog
          fileName={importing.fileName}
          text={importing.text}
          firstPlan={importing.plan}
          firstRows={importing.rows}
          activeSheetName={activeSheet.name}
          activeSheetHeadings={activeSheet.cells
            .filter((cell) => cell.r === 0 && typeof cell.v === "string")
            .map((cell) => String(cell.v))}
          onImport={finishImport}
          onCancel={() => setImporting(null)}
          onAskMoss={
            props.moss && !readOnly
              ? () => {
                  const text = importing.text;
                  const excerpt = text.length > 30_000 ? text.slice(0, 30_000) : text;
                  setImporting(null);
                  ask(
                    "change",
                    [
                      `导入文件“${importing.fileName}”：先看清表格从哪里开始、到哪里结束，哪一行是标题，每列是什么（文字、数字、金额、百分比、日期），再用 addSheet 和 writeCells 放进一张新工作表，给列设好格式。不确定的地方先问我。`,
                      text.length > excerpt.length
                        ? `（文件有 ${text.length} 个字符，下面是前 30000 个；先导入这些，再告诉我还缺多少。）`
                        : "",
                      "```",
                      excerpt,
                      "```",
                    ]
                      .filter(Boolean)
                      .join("\n"),
                  );
                }
              : null
          }
        />
      ) : null}
      <Dialog open={keysOpen} onOpenChange={setKeysOpen}>
        <DialogPopup className="max-w-md" showCloseButton>
          <div className="flex flex-col gap-3 p-5" data-sheet-keys>
            <DialogTitle>
              <T>Keyboard shortcuts</T>
            </DialogTitle>
            <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-ui-sm">
              {shortcuts().map(([what, keys]) => (
                <div key={what} className="contents">
                  <dt className="text-muted-foreground">{what}</dt>
                  <dd className="text-right tabular-nums">{keys}</dd>
                </div>
              ))}
            </dl>
          </div>
        </DialogPopup>
      </Dialog>
      {formatAsk !== null ? (
        <Dialog open onOpenChange={(open) => !open && setFormatAsk(null)}>
          <DialogPopup className="max-w-sm" showCloseButton>
            <form
              className="flex flex-col gap-3 p-5"
              data-sheet-format-ask
              onSubmit={(event) => {
                event.preventDefault();
                const words = formatAsk.trim();
                if (!words) return;
                setFormatAsk(null);
                ask(
                  "change",
                  `把这些单元格的数字格式设成：${words}。用 formatCells 的 numberFormat 写一个格式（读 moss_sheet_guide 的 formats 主题），不要改单元格里的值。`,
                );
              }}
            >
              <DialogTitle>
                <T>Describe a format</T>
              </DialogTitle>
              <Input
                size="sm"
                autoFocus
                aria-label={gt("Format you want")}
                placeholder={gt("For example: show in 10,000s, one decimal place")}
                value={formatAsk}
                onChange={(event) => setFormatAsk(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
              />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setFormatAsk(null)}>
                  <T>Cancel</T>
                </Button>
                <Button type="submit" disabled={!formatAsk.trim()}>
                  <T>Hand to Moss</T>
                </Button>
              </div>
            </form>
          </DialogPopup>
        </Dialog>
      ) : null}
      {readerDialog
        ? (() => {
            const shownAt = shownIn(activeSheet);
            const rows = columnTexts(shownAt, readerDialog);
            const values = distinctTexts(rows);
            const heading = shownAt(readerDialog.block.r0, readerDialog.column);
            const same = activeReaderFilter && activeReaderFilter.column === readerDialog.column;
            return (
              <SheetReaderFilterDialog
                columnLabel={gt("{value} column {value2}", {
                  value: columnName(readerDialog.column),
                  value2: heading ? `（${heading}）` : "",
                })}
                values={values}
                keep={same && activeReaderFilter ? activeReaderFilter.keep : values}
                onCancel={() => setReaderDialog(null)}
                onClear={() => {
                  setReaderDialog(null);
                  setReaderFilter(activeSheet.id, null);
                }}
                onApply={(keep) => {
                  setReaderDialog(null);
                  setReaderFilter(
                    activeSheet.id,
                    keep.length === values.length
                      ? null
                      : {
                          sheetId: activeSheet.id,
                          block: readerDialog.block,
                          column: readerDialog.column,
                          keep,
                        },
                  );
                }}
              />
            );
          })()
        : null}
      {localeDialog ? (
        <SheetLocaleDialog
          locale={settings.current.locale ?? "zh-CN"}
          timeZone={settings.current.timeZone ?? null}
          readOnly={readOnly}
          onCancel={() => setLocaleDialog(false)}
          onApply={(nextLocale, nextZone) => {
            setLocaleDialog(false);
            const next = edit([
              { kind: "setLocale", locale: nextLocale },
              { kind: "setTimeZone", timeZone: nextZone },
            ]);
            if (!next) return;
            settings.current = {
              ...(next.locale ? { locale: next.locale } : {}),
              ...(next.timeZone ? { timeZone: next.timeZone } : {}),
            };
            setSheetFormulaTimeZone(next.timeZone);
            // TODAY / NOW and every number's look follow: the sheet opens again with them.
            props.onReplace({
              ...next,
              sheets: next.sheets.map((s) => ({ ...s, ...(layers.current.get(s.id) ?? {}) })),
            });
          }}
        />
      ) : null}
      {selection ? (
        // The cells around the selection as a table a screen reader can browse: the grid itself
        // is a canvas.
        <table
          className="sr-only"
          aria-label={gt("{name}: near the selected cells", { name: activeSheet.name })}
          data-sheet-reader-table
        >
          <thead>
            <tr>
              <th scope="col">
                <T>Row</T>
              </th>
              {Array.from({ length: 10 }, (_, j) => Math.max(0, selection.col - 4) + j).map((c) => (
                <th key={c} scope="col">
                  {columnName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 20 }, (_, i) => Math.max(0, selection.row - 9) + i).map((r) => (
              <tr key={r}>
                <th scope="row">{r + 1}</th>
                {Array.from({ length: 10 }, (_, j) => Math.max(0, selection.col - 4) + j).map(
                  (c) => {
                    const cell = byKey.get(cellKey(r, c));
                    const shown =
                      cell?.v === null || cell?.v === undefined
                        ? ""
                        : typeof cell.v === "number" && cell.s?.format
                          ? formatSheetNumber(cell.s.format, cell.v)
                          : String(cell.v);
                    return (
                      <td key={c}>
                        {shown}
                        {cell?.f ? gt("(formula {f})", { f: cell.f }) : ""}
                        {r === selection.row && c === selection.col ? gt("(selected)") : ""}
                      </td>
                    );
                  },
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <div role="status" aria-live="polite" className="sr-only" data-sheet-announcer>
        {announcement}
      </div>
      <DropdownDialog
        open={dropdownDialog}
        onOpenChange={setDropdownDialog}
        onMake={(labels) => makeDropdown(labels)}
      />
      {sizeDialog ? (
        <SizeDialog
          axis={sizeDialog}
          current={
            selection
              ? sizeDialog === "column"
                ? (readEngine(
                    (e) =>
                      e.getColumnWidth([selection.c0], { id: activeRef.current })[selection.c0],
                  ) ?? SHEET_GRID_METRICS.columnWidth)
                : (readEngine(
                    (e) => e.getRowHeight([selection.r0], { id: activeRef.current })[selection.r0],
                  ) ?? SHEET_GRID_METRICS.rowHeight)
              : SHEET_GRID_METRICS.columnWidth
          }
          onCancel={() => setSizeDialog(null)}
          onApply={(pixels) => {
            const s = selectionRef.current;
            const e = api();
            setSizeDialog(null);
            if (!s || !e || readOnly) return;
            const sizes: Record<string, number> = {};
            if (sizeDialog === "column") {
              for (let c = s.c0; c <= s.c1; c++) sizes[c] = pixels;
              e.setColumnWidth(sizes, { id: activeRef.current });
            } else {
              for (let r = s.r0; r <= s.r1; r++) sizes[r] = pixels;
              e.setRowHeight(sizes, { id: activeRef.current });
            }
          }}
        />
      ) : null}
    </div>
  );

  function copyCells(cut: boolean) {
    withSelection((s, e) => {
      const rows = e.getCellsByRange(rangeOf(s), { id: activeRef.current });
      clipboard.current = { rows };
      const text = rows
        .map((row) => row.map((cell) => (cell?.m ?? cell?.v ?? "").toString()).join("\t"))
        .join("\n");
      void navigator.clipboard?.writeText(text).catch(() => undefined);
      if (cut)
        e.setCellValuesByRange(
          rows.map((row) => row.map(() => null)),
          rangeOf(s),
          { id: activeRef.current },
        );
    });
  }
  function pasteCells(valuesOnly: boolean) {
    withSelection((s, e) => {
      const rows = clipboard.current?.rows;
      if (!rows?.length) return;
      const data = rows.map((row) =>
        row.map((cell) => {
          const c = cell as { v?: unknown; m?: unknown; ct?: unknown } | null;
          if (!c) return null;
          return valuesOnly ? { v: c.v, m: c.m, ct: c.ct } : c;
        }),
      );
      e.setCellValuesByRange(
        data,
        { row: [s.r0, s.r0 + data.length - 1], column: [s.c0, s.c0 + (data[0]?.length ?? 1) - 1] },
        { id: activeRef.current },
      );
    });
  }
}

function refusalText(cause: SheetEditRefusal): string {
  switch (cause.refusal) {
    case "notAnOption":
      return cause.address
        ? mt(
            msg("The content in {value} isn’t one of the dropdown options.", {
              value: cause.address,
            }),
          )
        : mt(msg("The content in some cells isn’t one of the dropdown options."));
    case "wouldSplitMerge":
    case "insideAMergedRange":
      return mt(msg("The selection contains merged cells. Unmerge them first."));
    case "mergeHasContent":
      return mt(msg("More than one cell in the merged area has content."));
    case "sheetNameTaken":
      return mt(msg("A sheet with this name already exists."));
    case "onlySheet":
      return mt(msg("This is the only sheet and can’t be deleted."));
    case "outsideTheSheet":
      return mt(msg("The selection extends beyond the sheet."));
    default:
      return mt(msg("This change didn’t finish."));
  }
}

/** 设置列宽 / 设置行高: one number in pixels for every selected column or row. */
function SizeDialog(props: {
  axis: "column" | "row";
  current: number;
  onApply: (pixels: number) => void;
  onCancel: () => void;
}) {
  const gt = useGT();

  const [text, setText] = useState(String(Math.round(props.current)));
  const pixels = Number(text);
  const max = props.axis === "column" ? 2000 : 800;
  const ok = Number.isInteger(pixels) && pixels >= 10 && pixels <= max;

  return (
    <Dialog open onOpenChange={(open) => !open && props.onCancel()}>
      <DialogPopup className="max-w-xs" showCloseButton>
        <form
          className="flex flex-col gap-3 p-5"
          data-sheet-size-dialog
          onSubmit={(event) => {
            event.preventDefault();
            if (ok) props.onApply(pixels);
          }}
        >
          <DialogTitle>
            {props.axis === "column" ? <T>Set column width</T> : <T>Set row height</T>}
          </DialogTitle>
          <label className="flex items-center gap-2 text-ui">
            <Input
              size="sm"
              autoFocus
              inputMode="numeric"
              aria-label={
                props.axis === "column" ? gt("Column width (pixels)") : gt("Row height (pixels)")
              }
              aria-invalid={!ok}
              value={text}
              className="w-24"
              onChange={(event) => setText(event.target.value.replace(/[^0-9]/gu, ""))}
              onKeyDown={(event) => event.stopPropagation()}
            />
            <T>Pixels</T>
          </label>
          {ok ? null : (
            <p className="text-ui-sm text-destructive">
              {gt("Enter a whole number from 10 to {max}.", { max })}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={props.onCancel}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!ok}>
              <T>OK</T>
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function DropdownDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMake: (labels: string[]) => void;
}) {
  const gt = useGT();

  const [text, setText] = useState(() => [gt("To do"), gt("In progress"), gt("Done")].join("\n"));
  const labels = [
    ...new Set(
      text
        .split(/\n|,|，/u)
        .map((label) => label.trim())
        .filter(Boolean),
    ),
  ].slice(0, 100);
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogPopup className="max-w-sm" showCloseButton>
        <form
          className="flex flex-col gap-3 p-5"
          data-sheet-dropdown-dialog
          onSubmit={(event) => {
            event.preventDefault();
            if (!labels.length) return;
            props.onMake(labels);
            props.onOpenChange(false);
          }}
        >
          <DialogTitle>
            <T>Add dropdown</T>
          </DialogTitle>
          <p className="text-ui-sm text-muted-foreground">
            <T>
              One option per line. The selected cells and the 10 rows below will use this dropdown.
            </T>
          </p>
          <Textarea
            size="sm"
            aria-label={gt("Dropdown options")}
            value={text}
            rows={5}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => props.onOpenChange(false)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!labels.length}>
              <T>Add</T>
            </Button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
