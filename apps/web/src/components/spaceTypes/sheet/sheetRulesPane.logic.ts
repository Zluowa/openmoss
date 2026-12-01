// FILE: sheetRulesPane.logic.ts
// Purpose: The 条件格式 pane's model: rules in the form agents read and write them
//          (readConditionalFormats / replaceConditionalFormats), a plain Chinese summary of each,
//          ready-made looks and colour scales, and a new rule for the selection.
// Layer: 资料空间 电子表格 (pure logic)
// Exports: PaneRule, PaneCondition, PaneTest, PaneColor, PaneFormat, describeRule, rulePreview,
//          newHighlightRule, newColorScaleRule, HIGHLIGHT_PRESETS, SCALE_PRESETS, CONDITION_CHOICES,
//          conditionNeeds.
// Why: The pane edits the same rule list an agent does, through the same edit, so a rule made by
//      hand and one made by Moss are one thing.

import {
  SHEET_PALETTE,
  type SheetHue,
  type SheetShade,
} from "@moss/shared/spaceItems/sheetWorkbook";

import { SHEET_WHITE } from "~/theme/sheetPalette";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export type PaneColor =
  | { readonly kind: "none" }
  | { readonly kind: "standard"; readonly hue: SheetHue; readonly shade: SheetShade }
  | { readonly kind: "rgb"; readonly hex: string };

export interface PaneFormat {
  readonly fillColor?: PaneColor;
  readonly font?: {
    readonly bold?: boolean;
    readonly italic?: boolean;
    readonly strikethrough?: boolean;
    readonly color?: PaneColor;
  };
}

export type PaneOperand =
  | { readonly kind: "number"; readonly number: number }
  | { readonly kind: "daysFromToday"; readonly days: number }
  | { readonly kind: "sameRowInColumn"; readonly c: string };

export type PaneCondition =
  | { readonly kind: "isBlank" | "isNotBlank" | "isAnError" | "appearsMoreThanOnce" }
  | {
      readonly kind:
        | "textIs"
        | "textIsNot"
        | "textContains"
        | "textDoesNotContain"
        | "textStartsWith"
        | "textEndsWith";
      readonly text: string;
    }
  | { readonly kind: "booleanIs"; readonly value: boolean }
  | {
      readonly kind: "numberIs";
      readonly comparison:
        | "equalTo"
        | "notEqualTo"
        | "greaterThan"
        | "greaterThanOrEqualTo"
        | "lessThan"
        | "lessThanOrEqualTo";
      readonly operand: PaneOperand;
    }
  | {
      readonly kind: "numberIsBetween" | "numberIsNotBetween";
      readonly oneEnd: PaneOperand;
      readonly otherEnd: PaneOperand;
    };

export interface PaneTest {
  readonly tested:
    | { readonly kind: "theCellItself" }
    | { readonly kind: "sameRowInColumn"; readonly c: string };
  readonly condition: PaneCondition;
}

type Anchor =
  | { readonly kind: "smallestNumber" }
  | { readonly kind: "largestNumber" }
  | { readonly kind: "number"; readonly number: number }
  | { readonly kind: "percentile"; readonly percentile: number };
interface Stop {
  readonly anchor: Anchor;
  readonly color: PaneColor;
}

export type PaneRule =
  | {
      readonly cells: readonly string[];
      readonly effect: {
        readonly kind: "formatWhere";
        readonly allOf: readonly PaneTest[];
        readonly format: PaneFormat;
      };
    }
  | {
      readonly cells: readonly string[];
      readonly effect: {
        readonly kind: "colorScale";
        readonly lowest: Stop;
        readonly middle: Stop | null;
        readonly highest: Stop;
      };
    };

export function paneColorHex(color: PaneColor | undefined): string | null {
  if (!color || color.kind === "none") return null;
  if (color.kind === "rgb") return color.hex;
  return SHEET_PALETTE[color.hue][color.shade];
}

const standard = (hue: SheetHue, shade: SheetShade): PaneColor => ({
  kind: "standard",
  hue,
  shade,
});

/** Ready-made looks, as a spreadsheet person knows them. */
export const HIGHLIGHT_PRESETS: readonly { readonly label: string; readonly format: PaneFormat }[] =
  [
    {
      label: m(msg("Light red fill, dark red text")),
      format: { fillColor: standard("red", 100), font: { color: standard("red", 800) } },
    },
    {
      label: m(msg("Light yellow fill, dark yellow text")),
      format: { fillColor: standard("yellow", 100), font: { color: standard("yellow", 800) } },
    },
    {
      label: m(msg("Light green fill, dark green text")),
      format: { fillColor: standard("green", 100), font: { color: standard("green", 800) } },
    },
    { label: m(msg("Light blue fill")), format: { fillColor: standard("blue", 100) } },
    { label: m(msg("Red text")), format: { font: { color: standard("red", 600) } } },
    { label: m(msg("Bold")), format: { font: { bold: true } } },
    {
      label: m(msg("Gray text with strikethrough")),
      format: { font: { color: standard("gray", 600), strikethrough: true } },
    },
  ];

const lowest = (color: PaneColor): Stop => ({ anchor: { kind: "smallestNumber" }, color });
const middle = (color: PaneColor): Stop => ({
  anchor: { kind: "percentile", percentile: 50 },
  color,
});
const highest = (color: PaneColor): Stop => ({ anchor: { kind: "largestNumber" }, color });
const WHITE: PaneColor = { kind: "rgb", hex: SHEET_WHITE.toLowerCase() };

export const SCALE_PRESETS: readonly {
  readonly label: string;
  readonly lowest: Stop;
  readonly middle: Stop | null;
  readonly highest: Stop;
}[] = [
  {
    label: m(msg("White → green")),
    lowest: lowest(WHITE),
    middle: null,
    highest: highest(standard("green", 400)),
  },
  {
    label: m(msg("White → red")),
    lowest: lowest(WHITE),
    middle: null,
    highest: highest(standard("red", 400)),
  },
  {
    label: m(msg("Red → yellow → green")),
    lowest: lowest(standard("red", 300)),
    middle: middle(standard("yellow", 200)),
    highest: highest(standard("green", 300)),
  },
  {
    label: m(msg("Green → yellow → red")),
    lowest: lowest(standard("green", 300)),
    middle: middle(standard("yellow", 200)),
    highest: highest(standard("red", 300)),
  },
  {
    label: m(msg("Blue → white → red")),
    lowest: lowest(standard("blue", 300)),
    middle: middle(WHITE),
    highest: highest(standard("red", 300)),
  },
];

/** The conditions the pane offers, in the order a person looks for them. */
export const CONDITION_CHOICES: readonly { readonly value: string; readonly label: string }[] = [
  { value: "numberIs:greaterThan", label: m(msg("Greater than")) },
  { value: "numberIs:greaterThanOrEqualTo", label: m(msg("Greater than or equal to")) },
  { value: "numberIs:lessThan", label: m(msg("Less than")) },
  { value: "numberIs:lessThanOrEqualTo", label: m(msg("Less than or equal to")) },
  { value: "numberIs:equalTo", label: m(msg("Equal to")) },
  { value: "numberIs:notEqualTo", label: m(msg("Not equal to")) },
  { value: "numberIsBetween", label: m(msg("Between")) },
  { value: "numberIsNotBetween", label: m(msg("Not between")) },
  { value: "textContains", label: m(msg("Text contains")) },
  { value: "textDoesNotContain", label: m(msg("Text doesn’t contain")) },
  { value: "textIs", label: m(msg("Text is")) },
  { value: "textIsNot", label: m(msg("Text isn’t")) },
  { value: "textStartsWith", label: m(msg("Text starts with")) },
  { value: "textEndsWith", label: m(msg("Text ends with")) },
  { value: "isBlank", label: m(msg("Is empty")) },
  { value: "isNotBlank", label: m(msg("Is not empty")) },
  { value: "appearsMoreThanOnce", label: m(msg("Appears more than once")) },
  { value: "isAnError", label: m(msg("Is an error")) },
  { value: "booleanIs:true", label: m(msg("Checked")) },
  { value: "booleanIs:false", label: m(msg("Unchecked")) },
];

export function conditionChoice(condition: PaneCondition): string {
  if (condition.kind === "numberIs") return `numberIs:${condition.comparison}`;
  if (condition.kind === "booleanIs") return `booleanIs:${condition.value}`;
  return condition.kind;
}

/** What a condition needs typed in: nothing, one value, two ends, or text. */
export function conditionNeeds(choice: string): "none" | "operand" | "between" | "text" {
  if (choice.startsWith("numberIs:")) return "operand";
  if (choice === "numberIsBetween" || choice === "numberIsNotBetween") return "between";
  if (choice.startsWith("text")) return "text";
  return "none";
}

/** A condition for a choice, keeping what the person typed where it still fits. */
export function conditionFor(choice: string, previous: PaneCondition): PaneCondition {
  const operand: PaneOperand =
    previous.kind === "numberIs"
      ? previous.operand
      : previous.kind === "numberIsBetween" || previous.kind === "numberIsNotBetween"
        ? previous.oneEnd
        : { kind: "number", number: 0 };
  const text = "text" in previous ? previous.text : "";
  if (choice.startsWith("numberIs:"))
    return { kind: "numberIs", comparison: choice.slice(9) as never, operand };
  if (choice === "numberIsBetween" || choice === "numberIsNotBetween")
    return {
      kind: choice,
      oneEnd: operand,
      otherEnd:
        previous.kind === "numberIsBetween" || previous.kind === "numberIsNotBetween"
          ? previous.otherEnd
          : { kind: "number", number: 100 },
    };
  if (choice.startsWith("booleanIs:")) return { kind: "booleanIs", value: choice.endsWith("true") };
  if (choice.startsWith("text")) return { kind: choice as never, text };
  return { kind: choice as never };
}

function operandText(operand: PaneOperand): string {
  if (operand.kind === "number") return String(operand.number);
  if (operand.kind === "sameRowInColumn") return m(msg("Column {c}", { c: operand.c }));
  if (operand.days === 0) return m(msg("Today"));
  return operand.days > 0
    ? m(msg("In {days} days", { days: operand.days }))
    : m(msg("{value}d ago", { value: -operand.days }));
}

function testText(test: PaneTest): string {
  const who =
    test.tested.kind === "sameRowInColumn"
      ? m(msg("Column {c}", { c: test.tested.c }))
      : m(msg("Cell"));
  const c = test.condition;
  switch (c.kind) {
    case "isBlank":
      return m(msg("{who} is empty", { who }));
    case "isNotBlank":
      return m(msg("{who} is not empty", { who }));
    case "isAnError":
      return m(msg("{who} is an error", { who }));
    case "appearsMoreThanOnce":
      return m(msg("{who} appears more than once", { who }));
    case "booleanIs":
      return c.value ? m(msg("{who} is checked", { who })) : m(msg("{who} is unchecked", { who }));
    case "textIs":
      return m(msg("{who} is “{text}”", { who, text: c.text }));
    case "textIsNot":
      return m(msg("{who} is not “{text}”", { who, text: c.text }));
    case "textContains":
      return m(msg("{who} contains “{text}”", { who, text: c.text }));
    case "textDoesNotContain":
      return m(msg("{who} doesn’t contain “{text}”", { who, text: c.text }));
    case "textStartsWith":
      return m(msg("{who} starts with “{text}”", { who, text: c.text }));
    case "textEndsWith":
      return m(msg("{who} ends with “{text}”", { who, text: c.text }));
    case "numberIs": {
      const value = operandText(c.operand);
      switch (c.comparison) {
        case "equalTo":
          return m(msg("{who} equals {value}", { who, value }));
        case "notEqualTo":
          return m(msg("{who} doesn’t equal {value}", { who, value }));
        case "greaterThan":
          return m(msg("{who} is greater than {value}", { who, value }));
        case "greaterThanOrEqualTo":
          return m(msg("{who} is at least {value}", { who, value }));
        case "lessThan":
          return m(msg("{who} is less than {value}", { who, value }));
        case "lessThanOrEqualTo":
          return m(msg("{who} is at most {value}", { who, value }));
      }
    }
    case "numberIsBetween":
      return m(
        msg("{who} is between {value} and {value2}", {
          who,
          value: operandText(c.oneEnd),
          value2: operandText(c.otherEnd),
        }),
      );
    case "numberIsNotBetween":
      return m(
        msg("{who} is not between {value} and {value2}", {
          who,
          value: operandText(c.oneEnd),
          value2: operandText(c.otherEnd),
        }),
      );
  }
}

/** "C2:C7 · Cell is greater than 1000", "Color scale · B2:B20". */
export function describeRule(rule: PaneRule): string {
  const cells = rule.cells.reduce(
    (list, item) => (list ? m(msg("{list}, {item}", { list, item })) : item),
    "",
  );
  if (rule.effect.kind === "colorScale") return m(msg("Color scale · {cells}", { cells }));
  const conditions = rule.effect.allOf
    .map(testText)
    .reduce(
      (first, second) => (first ? m(msg("{first}, and {second}", { first, second })) : second),
      "",
    );
  return `${conditions} · ${cells}`;
}

/** The look a rule gives, for its swatch in the list. */
export function rulePreview(rule: PaneRule): {
  readonly fill: string | null;
  readonly color: string | null;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly strike: boolean;
  readonly gradient: string | null;
} {
  if (rule.effect.kind === "colorScale") {
    const stops = [rule.effect.lowest, rule.effect.middle, rule.effect.highest]
      .filter((stop): stop is Stop => stop !== null)
      .map((stop) => paneColorHex(stop.color) ?? "transparent");
    return {
      fill: null,
      color: null,
      bold: false,
      italic: false,
      strike: false,
      gradient: `linear-gradient(90deg, ${stops.join(", ")})`,
    };
  }
  const f = rule.effect.format;
  return {
    fill: paneColorHex(f.fillColor),
    color: paneColorHex(f.font?.color),
    bold: f.font?.bold === true,
    italic: f.font?.italic === true,
    strike: f.font?.strikethrough === true,
    gradient: null,
  };
}

export function newHighlightRule(cells: string): PaneRule {
  return {
    cells: [cells],
    effect: {
      kind: "formatWhere",
      allOf: [
        {
          tested: { kind: "theCellItself" },
          condition: {
            kind: "numberIs",
            comparison: "greaterThan",
            operand: { kind: "number", number: 0 },
          },
        },
      ],
      format: HIGHLIGHT_PRESETS[0]!.format,
    },
  };
}

export function newColorScaleRule(cells: string): PaneRule {
  const preset = SCALE_PRESETS[2]!;
  return {
    cells: [cells],
    effect: {
      kind: "colorScale",
      lowest: preset.lowest,
      middle: preset.middle,
      highest: preset.highest,
    },
  };
}

/** Moves a rule one place up or down (higher rules win). */
export function moveRule(rules: readonly PaneRule[], index: number, step: -1 | 1): PaneRule[] {
  const next = [...rules];
  const to = index + step;
  if (to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}
