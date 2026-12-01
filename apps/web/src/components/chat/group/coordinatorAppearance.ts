import { MOSSBOT_AVATARS } from "~/components/mossbot/MossbotAvatar";
// FILE: coordinatorAppearance.ts
// Purpose: Fixed icon and color sets for the group coordinator identity, plus the
//          resolver that maps stored config keys to a renderable icon + classes.
//          Unknown or cleared keys fall back to today's bot glyph and inherited
//          text color so old/partial configs always render.
// Layer: Web logic

import {
  BookIcon,
  BotIcon,
  BrainIcon,
  BugIcon,
  FastModeIcon,
  FlagIcon,
  FlaskConicalIcon,
  GiftIcon,
  GlobeIcon,
  GoalIcon,
  LightbulbIcon,
  PluginIcon,
  SkillCubeIcon,
  StarIcon,
  WorkflowIcon,
  ZapIcon,
  type LucideIcon,
} from "~/lib/icons";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface CoordinatorIconOption {
  readonly key: string;
  readonly label: string;
  readonly Icon: LucideIcon;
}

export interface CoordinatorColorOption {
  readonly key: string;
  readonly label: string;
  // Text color applied to the coordinator glyph; "" keeps the inherited row color.
  readonly iconClassName: string;
  // Fill used for the settings-dialog swatch button.
  readonly swatchClassName: string;
}

export const COORDINATOR_ICON_OPTIONS: ReadonlyArray<CoordinatorIconOption> = [
  { key: "bot", label: m(msg("Bot")), Icon: BotIcon },
  { key: "brain", label: m(msg("Brain")), Icon: BrainIcon },
  { key: "lightbulb", label: m(msg("Lightbulb")), Icon: LightbulbIcon },
  { key: "flask", label: m(msg("Flask")), Icon: FlaskConicalIcon },
  { key: "target", label: m(msg("Target")), Icon: GoalIcon },
  { key: "agents", label: m(msg("Agents")), Icon: WorkflowIcon },
  { key: "zap", label: m(msg("Zap")), Icon: ZapIcon },
  { key: "fast", label: m(msg("Fast mode")), Icon: FastModeIcon },
  { key: "star", label: m(msg("Star")), Icon: StarIcon },
  { key: "globe", label: m(msg("Globe")), Icon: GlobeIcon },
  { key: "puzzle", label: m(msg("Puzzle")), Icon: PluginIcon },
  { key: "blocks", label: m(msg("Blocks")), Icon: SkillCubeIcon },
  { key: "gift", label: m(msg("Gift")), Icon: GiftIcon },
  { key: "book", label: m(msg("Book")), Icon: BookIcon },
  { key: "bug", label: m(msg("Bug")), Icon: BugIcon },
  { key: "flag", label: m(msg("Flag")), Icon: FlagIcon },
];

// Mid-tone palette colors read against both light and dark surfaces without
// per-theme variants; "default" intentionally carries no color class.
export const COORDINATOR_COLOR_OPTIONS: ReadonlyArray<CoordinatorColorOption> = [
  {
    key: "default",
    label: m(msg("Default")),
    iconClassName: "",
    swatchClassName: "bg-muted-foreground/60",
  },
  {
    key: "blue",
    label: m(msg("Blue")),
    iconClassName: "text-blue-500",
    swatchClassName: "bg-blue-500",
  },
  {
    key: "violet",
    label: m(msg("Violet")),
    iconClassName: "text-violet-500",
    swatchClassName: "bg-violet-500",
  },
  {
    key: "green",
    label: m(msg("Green")),
    iconClassName: "text-emerald-500",
    swatchClassName: "bg-emerald-500",
  },
  {
    key: "amber",
    label: m(msg("Amber")),
    iconClassName: "text-amber-500",
    swatchClassName: "bg-amber-500",
  },
  {
    key: "rose",
    label: m(msg("Rose")),
    iconClassName: "text-rose-500",
    swatchClassName: "bg-rose-500",
  },
  {
    key: "cyan",
    label: m(msg("Cyan")),
    iconClassName: "text-cyan-500",
    swatchClassName: "bg-cyan-500",
  },
  {
    key: "orange",
    label: m(msg("Orange")),
    iconClassName: "text-orange-500",
    swatchClassName: "bg-orange-500",
  },
];

export const DEFAULT_COORDINATOR_ICON_KEY = "bot";
export const DEFAULT_COORDINATOR_COLOR_KEY = "default";

export interface CoordinatorAppearance {
  readonly Icon: LucideIcon;
  readonly iconClassName: string;
  readonly iconKey: string;
  readonly colorKey: string;
}

export function resolveCoordinatorAppearance(input: {
  readonly coordinatorIcon?: string | null | undefined;
  readonly coordinatorColor?: string | null | undefined;
}): CoordinatorAppearance {
  const iconOption = [...COORDINATOR_ICON_OPTIONS, ...MOSSBOT_AVATARS].find(
    (option) => option.key === input.coordinatorIcon,
  );
  const colorOption = COORDINATOR_COLOR_OPTIONS.find(
    (option) => option.key === input.coordinatorColor,
  );
  return {
    Icon: iconOption?.Icon ?? BotIcon,
    iconClassName: colorOption?.iconClassName ?? "",
    iconKey: iconOption?.key ?? DEFAULT_COORDINATOR_ICON_KEY,
    colorKey: colorOption?.key ?? DEFAULT_COORDINATOR_COLOR_KEY,
  };
}
