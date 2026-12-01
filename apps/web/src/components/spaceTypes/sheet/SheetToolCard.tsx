// FILE: SheetToolCard.tsx
// Purpose: The 电子表格 tool card that floats over the bottom of the grid: font looks, colours,
//          alignment and wrap, number formats and decimals, borders, merge, insert and delete,
//          sort and filter, charts, the rest under 更多, and the "让 Moss 修改" field.
// Layer: 资料空间 电子表格 (types stream)
// Exports: SheetToolCard, SheetToolState, SheetToolActions, SheetBorderEdges, NUMBER_FORMAT_CHOICES.
// Why: The tools follow the selection, sit where the hand already is, and leave the grid's
//      full height to the cells.

import {
  SHEET_HUES,
  SHEET_PALETTE,
  SHEET_SHADES,
  type SheetBorderStyle,
  type SheetChartKind,
} from "@moss/shared/spaceItems/sheetWorkbook";
import { formatSheetNumber, SHEET_NUMBER_FORMATS } from "@moss/shared/spaceItems/sheetValues";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { useState, type ReactNode } from "react";

import {
  AlignBottomIcon,
  AlignCenterIcon,
  AlignLeftIcon,
  AlignMiddleIcon,
  AlignRightIcon,
  AlignTopIcon,
  ArrowUpIcon,
  ChartBarIcon,
  ChartLineIcon,
  ChartPieIcon,
  ChartStackedIcon,
  CheckboxCheckedIcon,
  ChevronDownIcon,
  EllipsisIcon,
  EraserIcon,
  FillColorIcon,
  FilterIcon,
  ListBulletsIcon,
  PageCommentIcon,
  PercentIcon,
  SheetBorderAllIcon,
  SheetBorderBottomIcon,
  SheetBorderHorizontalIcon,
  SheetBorderInnerIcon,
  SheetBorderLeftIcon,
  SheetBorderNoneIcon,
  SheetBorderOuterIcon,
  SheetBorderRightIcon,
  SheetBorderTopIcon,
  SheetBorderVerticalIcon,
  SheetColumnInsertLeftIcon,
  SheetColumnInsertRightIcon,
  SheetDecimalLessIcon,
  SheetDecimalMoreIcon,
  SheetFreezeIcon,
  SheetMergeIcon,
  SheetRowDeleteIcon,
  SheetRowInsertAboveIcon,
  SheetRowInsertBelowIcon,
  SheetUnmergeIcon,
  SortAscendingIcon,
  SortDescendingIcon,
  SparklesIcon,
  TableIcon,
  TextBoldIcon,
  TextColorIcon,
  TextItalicIcon,
  TextSizeIcon,
  TextStrikeIcon,
  TextUnderlineIcon,
  TextWrapIcon,
  type LucideIcon,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { SHEET_INK, SHEET_WHITE } from "~/theme/sheetPalette";
import { DOCK_HEADER_ICON_BUTTON_CLASS } from "../../chat/chatHeaderControls";
import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../../chat/ComposerPickerMenuPopup";
import { Button } from "../../ui/button";
import { IconButton } from "../../ui/icon-button";
import { Input } from "../../ui/input";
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
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { SpaceToolbarButton, SpaceToolbarDivider } from "../shared/SpaceEditorChrome";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export type SheetBorderEdges =
  | "all"
  | "outer"
  | "inner"
  | "innerHorizontal"
  | "innerVertical"
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "none";

export interface SheetToolState {
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  readonly size: number | null;
  readonly align: "left" | "center" | "right" | null;
  readonly valign: "top" | "middle" | "bottom";
  readonly wrap: boolean;
  readonly format: string;
  readonly isMerged: boolean;
  readonly canMerge: boolean;
  readonly hasTable: boolean;
  readonly gridlinesHidden: boolean;
  /** The row / column group the selection sits in, if any. */
  readonly rowGroup: { readonly collapsed: boolean } | null;
  readonly columnGroup: { readonly collapsed: boolean } | null;
  readonly frozenRows: number;
  readonly frozenColumns: number;
  readonly hasFilter: boolean;
  readonly mossLabel: string | null;
  readonly mossBusy: boolean;
  readonly dockAvailable?: boolean;
  readonly commentAvailable?: boolean;
  readonly commentActive?: boolean;
  readonly commentCount?: number;
  readonly bottomOffsetPx?: number;
}

export interface SheetToolActions {
  toggle(look: "bold" | "italic" | "underline" | "strike"): void;
  fontSize(points: number): void;
  color(kind: "text" | "fill", hex: string | null): void;
  align(horizontal: "left" | "center" | "right" | null): void;
  valign(vertical: "top" | "middle" | "bottom"): void;
  wrap(on: boolean): void;
  numberFormat(pattern: string): void;
  decimals(step: 1 | -1): void;
  borders(edges: SheetBorderEdges, style: SheetBorderStyle, color: string | null): void;
  merge(on: boolean): void;
  insert(kind: "rowAbove" | "rowBelow" | "columnLeft" | "columnRight"): void;
  remove(kind: "rows" | "columns"): void;
  sort(direction: "ascending" | "descending", scope: "range" | "table"): void;
  filter(): void;
  chart(kind: SheetChartKind): void;
  freeze(kind: "rows" | "columns" | "none"): void;
  clearFormatting(): void;
  table(on: boolean): void;
  dropdown(): void;
  checkbox(): void;
  gridlines(hidden: boolean): void;
  /** Opens the 条件格式 pane. */
  rules(): void;
  /** Asks Moss for a number format described in words. */
  describeFormat(): void;
  /** Groups the selected rows or columns, folds or unfolds the group there, or ungroups it. */
  group(axis: "row" | "column", how: "group" | "toggle" | "ungroup"): void;
  askMoss(text: string): void;
  onToggleComments?: () => void;
  onAskDock?: () => void;
}

export const NUMBER_FORMAT_CHOICES: readonly {
  readonly label: string;
  readonly pattern: string;
  readonly sample: number;
}[] = [
  { label: m(msg("General")), pattern: SHEET_NUMBER_FORMATS.general, sample: 1234.5 },
  { label: m(msg("Number")), pattern: SHEET_NUMBER_FORMATS.number, sample: 1234.5 },
  {
    label: m(msg("Number (rounded)")),
    pattern: SHEET_NUMBER_FORMATS.numberRounded,
    sample: 1234.5,
  },
  {
    label: m(msg("Number (negatives in parentheses)")),
    pattern: SHEET_NUMBER_FORMATS.numberParentheses,
    sample: -1234.5,
  },
  { label: m(msg("CNY")), pattern: SHEET_NUMBER_FORMATS.currency, sample: 1234.5 },
  { label: m(msg("CNY (rounded)")), pattern: SHEET_NUMBER_FORMATS.currencyRounded, sample: 1234.5 },
  { label: m(msg("USD")), pattern: SHEET_NUMBER_FORMATS.currencyDollar, sample: 1234.5 },
  { label: m(msg("Percent")), pattern: SHEET_NUMBER_FORMATS.percent, sample: 0.1234 },
  {
    label: m(msg("Percent (rounded)")),
    pattern: SHEET_NUMBER_FORMATS.percentRounded,
    sample: 0.1234,
  },
  { label: m(msg("Scientific")), pattern: SHEET_NUMBER_FORMATS.scientific, sample: 1234.5 },
  { label: m(msg("Fraction")), pattern: SHEET_NUMBER_FORMATS.fraction, sample: 1.5 },
  { label: m(msg("Date")), pattern: SHEET_NUMBER_FORMATS.date, sample: 46096 },
  { label: m(msg("Long date")), pattern: SHEET_NUMBER_FORMATS.dateLong, sample: 46096 },
  { label: m(msg("Time")), pattern: SHEET_NUMBER_FORMATS.time, sample: 0.6041667 },
  { label: m(msg("Date and time")), pattern: SHEET_NUMBER_FORMATS.dateTime, sample: 46096.6041667 },
  { label: m(msg("Duration")), pattern: SHEET_NUMBER_FORMATS.duration, sample: 1.0416667 },
  { label: m(msg("Plaintext")), pattern: SHEET_NUMBER_FORMATS.text, sample: 1234.5 },
];

const FONT_SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 36] as const;
const BORDER_EDGES: readonly { edges: SheetBorderEdges; label: string; icon: LucideIcon }[] = [
  { edges: "all", label: m(msg("All borders")), icon: SheetBorderAllIcon },
  { edges: "outer", label: m(msg("Outer borders")), icon: SheetBorderOuterIcon },
  { edges: "inner", label: m(msg("Inner borders")), icon: SheetBorderInnerIcon },
  {
    edges: "innerHorizontal",
    label: m(msg("Inner horizontal lines")),
    icon: SheetBorderHorizontalIcon,
  },
  { edges: "innerVertical", label: m(msg("Inner vertical lines")), icon: SheetBorderVerticalIcon },
  { edges: "top", label: m(msg("Top border")), icon: SheetBorderTopIcon },
  { edges: "bottom", label: m(msg("Bottom border")), icon: SheetBorderBottomIcon },
  { edges: "left", label: m(msg("Left border")), icon: SheetBorderLeftIcon },
  { edges: "right", label: m(msg("Right border")), icon: SheetBorderRightIcon },
  { edges: "none", label: m(msg("Clear borders")), icon: SheetBorderNoneIcon },
];
const BORDER_STYLES: readonly { style: SheetBorderStyle; label: string }[] = [
  { style: "thin", label: m(msg("Thin")) },
  { style: "medium", label: m(msg("Medium")) },
  { style: "thick", label: m(msg("Thick")) },
  { style: "dashed", label: m(msg("Dashed")) },
  { style: "dotted", label: m(msg("Dotted")) },
  { style: "double", label: m(msg("Double")) },
];
function hueLabel(hue: (typeof SHEET_HUES)[number], shade: number): string {
  switch (hue) {
    case "gray":
      return m(msg("Gray {shade}", { shade }));
    case "red":
      return m(msg("Red {shade}", { shade }));
    case "orange":
      return m(msg("Orange {shade}", { shade }));
    case "yellow":
      return m(msg("Yellow {shade}", { shade }));
    case "green":
      return m(msg("Green {shade}", { shade }));
    case "teal":
      return m(msg("Teal {shade}", { shade }));
    case "blue":
      return m(msg("Blue {shade}", { shade }));
    case "purple":
      return m(msg("Purple {shade}", { shade }));
    case "magenta":
      return m(msg("Magenta {shade}", { shade }));
  }
}

/** A toolbar button that opens a menu: same 28 px chrome as SpaceToolbarButton. */
function ToolMenu(props: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  children: ReactNode;
  testId?: string;
  width?: string;
}) {
  const Icon = props.icon;
  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            size="icon-xs"
            variant="chrome"
            label={props.label}
            tooltip={props.label}
            tooltipSide="top"
            disabled={props.disabled}
            data-testid={props.testId}
            className={cn(DOCK_HEADER_ICON_BUTTON_CLASS, "text-muted-foreground")}
          >
            <Icon className="size-4" aria-hidden />
          </IconButton>
        }
      />
      <ComposerPickerMenuPopup side="top" align="center" className={props.width ?? "w-56"}>
        {props.children}
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

function ColorPicker(props: {
  icon: LucideIcon;
  label: string;
  disabled: boolean;
  onPick: (hex: string | null) => void;
  testId: string;
}) {
  const gt = useGT();

  const [open, setOpen] = useState(false);
  const Icon = props.icon;
  const pick = (hex: string | null) => {
    setOpen(false);
    props.onPick(hex);
  };
  const neutrals = [
    SHEET_WHITE,
    ...SHEET_SHADES.map((shade) => SHEET_PALETTE.gray[shade]),
    SHEET_INK,
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <IconButton
            size="icon-xs"
            variant="chrome"
            label={props.label}
            tooltip={props.label}
            tooltipSide="top"
            disabled={props.disabled}
            data-testid={props.testId}
            className={cn(DOCK_HEADER_ICON_BUTTON_CLASS, "text-muted-foreground")}
          >
            <Icon className="size-4" aria-hidden />
          </IconButton>
        }
      />
      <PopoverPopup side="top" className="w-64 p-3" data-sheet-color-picker={props.testId}>
        <div className="flex flex-col gap-2">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="justify-start gap-2 font-normal"
            onClick={() => pick(null)}
          >
            <span
              aria-hidden
              className="size-4 rounded-inline border border-border bg-background"
            />
            {props.testId.includes("fill") ? gt("No fill") : gt("Default color")}
          </Button>
          <div className="grid grid-cols-8 gap-1" role="group" aria-label={gt("Neutral")}>
            {neutrals.map((hex) => (
              <IconButton
                key={hex}
                type="button"
                size="icon-xs"
                variant="ghost"
                label={hex}
                tooltip={hex}
                className="size-6 rounded-inline border border-border"
                style={{ background: hex }}
                onClick={() => pick(hex)}
              >
                <span aria-hidden />
              </IconButton>
            ))}
          </div>
          <div className="grid grid-cols-6 gap-1" role="group" aria-label={gt("Color")}>
            {SHEET_HUES.filter((hue) => hue !== "gray").flatMap((hue) =>
              SHEET_SHADES.map((shade) => (
                <IconButton
                  key={`${hue}-${shade}`}
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  label={hueLabel(hue, shade)}
                  tooltip={hueLabel(hue, shade)}
                  className="h-6 w-full rounded-inline border border-transparent hover:border-border"
                  style={{ background: SHEET_PALETTE[hue][shade] }}
                  onClick={() => pick(SHEET_PALETTE[hue][shade])}
                >
                  <span aria-hidden />
                </IconButton>
              )),
            )}
          </div>
          <label className="flex items-center gap-2 text-ui-sm text-muted-foreground">
            <T>Custom</T>
            <input
              type="color"
              aria-label={gt("Custom color")}
              className="h-6 w-10 cursor-interaction rounded-inline border border-border bg-transparent"
              onChange={(event) => pick(event.target.value.toUpperCase())}
            />
          </label>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export function SheetToolCard(props: {
  state: SheetToolState;
  actions: SheetToolActions;
  readOnly: boolean;
  /** Shown above the card: the empty-sheet offer, or Moss's last change. */
  above?: ReactNode;
}) {
  const gt = useGT();

  const s = props.state;
  const a = props.actions;
  const [ask, setAsk] = useState("");
  const [borderStyle, setBorderStyle] = useState<SheetBorderStyle>("thin");
  const off = props.readOnly;
  const formatLabel =
    NUMBER_FORMAT_CHOICES.find((choice) => choice.pattern === s.format)?.label ?? gt("Custom");
  const send = () => {
    const text = ask.trim();
    if (!text || s.mossBusy) return;
    a.askMoss(text);
    setAsk("");
  };
  const commentCount = s.commentCount ?? 0;
  const commentLabel = commentCount
    ? gt("{count, plural, one {Comments, # unresolved} other {Comments, # unresolved}}", {
        count: commentCount,
      })
    : s.commentActive
      ? gt("Exit comments")
      : gt("Comments");
  return (
    <div
      className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center gap-2"
      style={s.bottomOffsetPx ? { bottom: Math.max(12, s.bottomOffsetPx + 12) } : undefined}
      data-sheet-foot
    >
      {props.above}
      <div
        role="toolbar"
        aria-label={gt("Tool")}
        data-sheet-tools
        className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-card border border-border bg-popover/95 p-1 shadow-xl backdrop-blur-sm [scrollbar-width:none]"
      >
        {/* Group 1: Typography & Alignment */}
        <SpaceToolbarButton
          icon={TextBoldIcon}
          label={gt("Bold")}
          shortcut="Ctrl+B"
          pressed={s.bold}
          disabled={off}
          onClick={() => a.toggle("bold")}
          testId="sheet-tool-bold"
        />
        <SpaceToolbarButton
          icon={TextItalicIcon}
          label={gt("Italic")}
          shortcut="Ctrl+I"
          pressed={s.italic}
          disabled={off}
          onClick={() => a.toggle("italic")}
          testId="sheet-tool-italic"
        />
        <SpaceToolbarButton
          icon={TextUnderlineIcon}
          label={gt("Underline")}
          shortcut="Ctrl+U"
          pressed={s.underline}
          disabled={off}
          onClick={() => a.toggle("underline")}
          testId="sheet-tool-underline"
        />
        <SpaceToolbarButton
          icon={TextStrikeIcon}
          label={gt("Strikethrough")}
          shortcut="Ctrl+Shift+X"
          pressed={s.strike}
          disabled={off}
          onClick={() => a.toggle("strike")}
          testId="sheet-tool-strike"
        />
        <ToolMenu
          icon={
            s.align === "center"
              ? AlignCenterIcon
              : s.align === "right"
                ? AlignRightIcon
                : AlignLeftIcon
          }
          label={gt("Align")}
          disabled={off}
          testId="sheet-tool-align"
        >
          <MenuGroup>
            <MenuGroupLabel>
              <T>Horizontal</T>
            </MenuGroupLabel>
            <MenuItem onClick={() => a.align("left")}>
              <AlignLeftIcon aria-hidden /> <T>Align left</T>
            </MenuItem>
            <MenuItem onClick={() => a.align("center")}>
              <AlignCenterIcon aria-hidden /> <T>Center</T>
            </MenuItem>
            <MenuItem onClick={() => a.align("right")}>
              <AlignRightIcon aria-hidden /> <T>Align right</T>
            </MenuItem>
            <MenuItem onClick={() => a.align(null)}>
              <T>Align to content</T>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>
              <T>Vertical</T>
            </MenuGroupLabel>
            <MenuItem onClick={() => a.valign("top")}>
              <AlignTopIcon aria-hidden /> <T>Top</T>
            </MenuItem>
            <MenuItem onClick={() => a.valign("middle")}>
              <AlignMiddleIcon aria-hidden /> <T>Center</T>
            </MenuItem>
            <MenuItem onClick={() => a.valign("bottom")}>
              <AlignBottomIcon aria-hidden /> <T>Bottom</T>
            </MenuItem>
          </MenuGroup>
        </ToolMenu>
        <SpaceToolbarDivider />
        {/* Group 2: Colors, Borders, Merge & Chart */}
        <ColorPicker
          icon={TextColorIcon}
          label={gt("Text color")}
          disabled={off}
          onPick={(hex) => a.color("text", hex)}
          testId="sheet-tool-text-color"
        />
        <ColorPicker
          icon={FillColorIcon}
          label={gt("Cell color")}
          disabled={off}
          onPick={(hex) => a.color("fill", hex)}
          testId="sheet-tool-fill"
        />
        <SpaceToolbarButton
          icon={TextWrapIcon}
          label={s.wrap ? gt("Turn off text wrapping") : gt("Wrap long lines")}
          pressed={s.wrap}
          disabled={off}
          onClick={() => a.wrap(!s.wrap)}
          testId="sheet-tool-wrap"
        />
        <ToolMenu
          icon={SheetBorderAllIcon}
          label={gt("Borders")}
          disabled={off}
          testId="sheet-tool-borders"
          width="w-60"
        >
          <div
            className="grid grid-cols-5 gap-1 p-1"
            role="group"
            aria-label={gt("Border position")}
          >
            {BORDER_EDGES.map((edge) => (
              <Tooltip key={edge.edges}>
                <TooltipTrigger
                  render={
                    <MenuItem
                      aria-label={edge.label}
                      className="justify-center px-0"
                      onClick={() => a.borders(edge.edges, borderStyle, null)}
                    />
                  }
                >
                  <edge.icon aria-hidden />
                </TooltipTrigger>
                <TooltipPopup>
                  <p>{edge.label}</p>
                </TooltipPopup>
              </Tooltip>
            ))}
          </div>
          <MenuSeparator />
          <MenuSub>
            <MenuSubTrigger>
              <T>Line:</T>
              {BORDER_STYLES.find((b) => b.style === borderStyle)?.label}
            </MenuSubTrigger>
            <ComposerPickerMenuSubPopup className="w-40">
              {BORDER_STYLES.map((b) => (
                <MenuItem
                  key={b.style}
                  closeOnClick={false}
                  onClick={() => setBorderStyle(b.style)}
                  data-checked={b.style === borderStyle ? "" : undefined}
                >
                  {b.label}
                </MenuItem>
              ))}
            </ComposerPickerMenuSubPopup>
          </MenuSub>
        </ToolMenu>
        <SpaceToolbarButton
          icon={s.isMerged ? SheetUnmergeIcon : SheetMergeIcon}
          label={s.isMerged ? gt("Unmerge") : gt("Merge cells")}
          disabled={off || (!s.isMerged && !s.canMerge)}
          {...(off ? {} : { disabledReason: gt("Select two or more cells to merge.") })}
          onClick={() => a.merge(!s.isMerged)}
          testId="sheet-tool-merge"
        />
        <ToolMenu
          icon={ChartBarIcon}
          label={gt("Insert chart")}
          disabled={off}
          testId="sheet-tool-chart"
        >
          <MenuItem onClick={() => a.chart("bar")}>
            <ChartBarIcon aria-hidden /> <T>Column chart</T>
          </MenuItem>
          <MenuItem onClick={() => a.chart("stackedBar")}>
            <ChartStackedIcon aria-hidden /> <T>Stacked column chart</T>
          </MenuItem>
          <MenuItem onClick={() => a.chart("line")}>
            <ChartLineIcon aria-hidden /> <T>Line chart</T>
          </MenuItem>
          <MenuItem onClick={() => a.chart("pie")}>
            <ChartPieIcon aria-hidden /> <T>Pie chart</T>
          </MenuItem>
        </ToolMenu>
        <SpaceToolbarDivider />
        {/* Group 3: Number Format, Data, Insert & More */}
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-testid="sheet-tool-format"
                disabled={off}
                aria-label={gt("Number format: {formatLabel}", { formatLabel })}
                className="shrink-0 gap-1 font-normal text-muted-foreground"
              />
            }
          >
            <PercentIcon className="size-4" aria-hidden />
            <span className="max-w-20 truncate">{formatLabel}</span>
            <ChevronDownIcon className="size-3" aria-hidden />
          </MenuTrigger>
          <ComposerPickerMenuPopup
            side="top"
            align="center"
            className="max-h-96 w-64 overflow-y-auto"
          >
            <MenuGroup>
              {NUMBER_FORMAT_CHOICES.map((choice) => (
                <MenuItem
                  key={choice.pattern}
                  onClick={() => a.numberFormat(choice.pattern)}
                  data-checked={choice.pattern === s.format ? "" : undefined}
                >
                  {choice.label}
                  <span className="ms-auto ps-3 text-ui-sm text-muted-foreground tabular-nums">
                    {choice.pattern === "@"
                      ? gt("Text")
                      : formatSheetNumber(choice.pattern, choice.sample)}
                  </span>
                </MenuItem>
              ))}
            </MenuGroup>
            {s.mossLabel ? (
              <>
                <MenuSeparator />
                <MenuItem onClick={() => a.describeFormat()} data-testid="sheet-format-describe">
                  <SparklesIcon aria-hidden /> <T>Describe a format…</T>
                </MenuItem>
              </>
            ) : null}
          </ComposerPickerMenuPopup>
        </Menu>
        <SpaceToolbarButton
          icon={SheetDecimalLessIcon}
          label={gt("Decrease decimal places")}
          disabled={off}
          onClick={() => a.decimals(-1)}
          testId="sheet-tool-decimal-less"
        />
        <SpaceToolbarButton
          icon={SheetDecimalMoreIcon}
          label={gt("Increase decimal places")}
          disabled={off}
          onClick={() => a.decimals(1)}
          testId="sheet-tool-decimal-more"
        />
        <ToolMenu
          icon={SheetRowInsertBelowIcon}
          label={gt("Insert and delete")}
          disabled={off}
          testId="sheet-tool-insert"
        >
          <MenuItem onClick={() => a.insert("rowAbove")}>
            <SheetRowInsertAboveIcon aria-hidden /> <T>Insert row above</T>
          </MenuItem>
          <MenuItem onClick={() => a.insert("rowBelow")}>
            <SheetRowInsertBelowIcon aria-hidden /> <T>Insert row below</T>
          </MenuItem>
          <MenuItem onClick={() => a.insert("columnLeft")}>
            <SheetColumnInsertLeftIcon aria-hidden /> <T>Insert column left</T>
          </MenuItem>
          <MenuItem onClick={() => a.insert("columnRight")}>
            <SheetColumnInsertRightIcon aria-hidden /> <T>Insert column right</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => a.remove("rows")}>
            <SheetRowDeleteIcon aria-hidden /> <T>Delete selected rows</T>
          </MenuItem>
          <MenuItem onClick={() => a.remove("columns")}>
            <T>Delete selected columns</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => a.dropdown()}>
            <ListBulletsIcon aria-hidden /> <T>Dropdown…</T>
          </MenuItem>
          <MenuItem onClick={() => a.checkbox()}>
            <CheckboxCheckedIcon aria-hidden /> <T>Checkbox</T>
          </MenuItem>
        </ToolMenu>
        <ToolMenu
          icon={FilterIcon}
          label={gt("Sort and filter")}
          disabled={off}
          testId="sheet-tool-sort"
        >
          <MenuItem onClick={() => a.sort("ascending", "range")}>
            <SortAscendingIcon aria-hidden /> <T>Sort selection ascending</T>
          </MenuItem>
          <MenuItem onClick={() => a.sort("descending", "range")}>
            <SortDescendingIcon aria-hidden /> <T>Sort selection descending</T>
          </MenuItem>
          <MenuItem onClick={() => a.sort("ascending", "table")}>
            <ArrowUpIcon aria-hidden /> <T>Sort table by this column (ascending)</T>
          </MenuItem>
          <MenuItem onClick={() => a.sort("descending", "table")}>
            <T>Sort table by this column (descending)</T>
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => a.filter()} data-checked={s.hasFilter ? "" : undefined}>
            <FilterIcon aria-hidden /> {s.hasFilter ? gt("Turn off filter") : gt("Filter")}
          </MenuItem>
        </ToolMenu>
        <ToolMenu
          icon={EllipsisIcon}
          label={gt("More")}
          disabled={off}
          testId="sheet-tool-more"
          width="w-60"
        >
          <MenuSub>
            <MenuSubTrigger>
              <TextSizeIcon aria-hidden /> <T>Font size</T>
              {s.size ? `：${s.size}` : ""}
            </MenuSubTrigger>
            <ComposerPickerMenuSubPopup className="w-32">
              {FONT_SIZES.map((size) => (
                <MenuItem
                  key={size}
                  onClick={() => a.fontSize(size)}
                  data-checked={size === (s.size ?? 10) ? "" : undefined}
                >
                  {size}
                </MenuItem>
              ))}
            </ComposerPickerMenuSubPopup>
          </MenuSub>
          <MenuSub>
            <MenuSubTrigger>
              <SheetFreezeIcon aria-hidden /> <T>Freeze</T>
            </MenuSubTrigger>
            <ComposerPickerMenuSubPopup className="w-48">
              <MenuItem onClick={() => a.freeze("rows")}>
                <T>Freeze up to current row</T>
              </MenuItem>
              <MenuItem onClick={() => a.freeze("columns")}>
                <T>Freeze up to current column</T>
              </MenuItem>
              <MenuItem
                disabled={!s.frozenRows && !s.frozenColumns}
                onClick={() => a.freeze("none")}
              >
                <T>Unfreeze</T>
              </MenuItem>
            </ComposerPickerMenuSubPopup>
          </MenuSub>
          <MenuItem onClick={() => a.table(!s.hasTable)}>
            <TableIcon aria-hidden /> {s.hasTable ? gt("Remove table style") : gt("Set as table")}
          </MenuItem>
          <MenuItem onClick={() => a.gridlines(!s.gridlinesHidden)}>
            {s.gridlinesHidden ? gt("Show gridlines") : gt("Hide gridlines")}
          </MenuItem>
          <MenuItem onClick={() => a.rules()} data-testid="sheet-tool-rules">
            <T>Conditional formatting…</T>
          </MenuItem>
          <MenuSub>
            <MenuSubTrigger>
              <T>Group</T>
            </MenuSubTrigger>
            <ComposerPickerMenuSubPopup className="w-48">
              <MenuItem onClick={() => a.group("row", "group")}>
                <T>Group selected rows</T>
              </MenuItem>
              <MenuItem onClick={() => a.group("column", "group")}>
                <T>Group selected columns</T>
              </MenuItem>
              {s.rowGroup ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => a.group("row", "toggle")}>
                    {s.rowGroup.collapsed
                      ? gt("Expand this row group")
                      : gt("Collapse this row group")}
                  </MenuItem>
                  <MenuItem onClick={() => a.group("row", "ungroup")}>
                    <T>Ungroup these rows</T>
                  </MenuItem>
                </>
              ) : null}
              {s.columnGroup ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => a.group("column", "toggle")}>
                    {s.columnGroup.collapsed
                      ? gt("Expand this column group")
                      : gt("Collapse this column group")}
                  </MenuItem>
                  <MenuItem onClick={() => a.group("column", "ungroup")}>
                    <T>Ungroup these columns</T>
                  </MenuItem>
                </>
              ) : null}
            </ComposerPickerMenuSubPopup>
          </MenuSub>
          <MenuSeparator />
          <MenuItem onClick={() => a.clearFormatting()}>
            <EraserIcon aria-hidden /> <T>Clear formatting</T>
          </MenuItem>
        </ToolMenu>
        {s.commentAvailable || (!s.dockAvailable && s.mossLabel) ? <SpaceToolbarDivider /> : null}
        {s.commentAvailable && a.onToggleComments ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  aria-pressed={Boolean(s.commentActive)}
                  aria-label={commentLabel}
                  data-testid="sheet-comments"
                  className={cn(
                    "shrink-0 gap-1 tabular-nums",
                    s.commentActive ? "bg-accent text-foreground" : "text-muted-foreground",
                  )}
                  onClick={() => a.onToggleComments?.()}
                />
              }
            >
              <PageCommentIcon aria-hidden />
              {commentCount ? commentCount : null}
            </TooltipTrigger>
            <TooltipPopup>
              <p>{s.commentActive ? gt("Exit comments (Esc)") : gt("Comment on cell")}</p>
            </TooltipPopup>
          </Tooltip>
        ) : null}
        {s.dockAvailable ? null : s.mossLabel ? (
          <form
            className="flex h-7 w-48 shrink-0 items-center rounded-control border border-border bg-background px-2"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <Input
              unstyled
              nativeInput
              aria-label={gt("Ask Moss to edit")}
              data-testid="sheet-ask-moss"
              value={ask}
              maxLength={2_000}
              disabled={off || s.mossBusy}
              placeholder={s.mossBusy ? gt("Moss is editing…") : gt("Ask Moss…")}
              onChange={(event) => setAsk(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (isImeComposingKeyEvent(event)) return;
              }}
              className="min-w-0 flex-1 [&_input]:px-0 [&_input]:py-0 [&_input]:text-ui-sm"
            />
          </form>
        ) : null}
      </div>
    </div>
  );
}
