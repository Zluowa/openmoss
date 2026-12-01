// FILE: profileAvatarPresets.ts
// Purpose: Catalog of Moss's 20 original Notion-style cute minimal preset avatars
//          served from `apps/web/public/avatars/*.svg`.
// Layer: Web profile feature (pure catalog, no I/O)

import { MOSS_PROFILE_PRESET_AVATAR_ID_PATTERN, type MossProfileAvatar } from "@moss/contracts";
import { msg } from "gt-react";
import type { MossLocaleCode } from "~/appSettings";
import { m } from "~/i18n/catalog";

export type ProfileAvatarPresetCategory = "moss" | "people" | "friends";

export interface ProfileAvatarPreset {
  readonly id: string;
  readonly category: ProfileAvatarPresetCategory;
  /** A `msg()` string; read it through `getProfileAvatarPresetLabel`. */
  readonly label: string;
  readonly src: string;
}

function definePreset(
  id: string,
  category: ProfileAvatarPresetCategory,
  label: string,
): ProfileAvatarPreset {
  return {
    id,
    category,
    label,
    src: `/avatars/${id}.svg`,
  };
}

export const PROFILE_AVATAR_PRESETS: readonly ProfileAvatarPreset[] = [
  // Moss brand & nature
  definePreset("moss-pinwheel", "moss", msg("Moss pinwheel")),
  definePreset("leaf-sprout", "moss", msg("Moss sprout")),
  definePreset("moss-cloud", "moss", msg("Paper cloud")),
  definePreset("moss-mug", "moss", msg("Warm mug")),
  definePreset("moss-star", "moss", msg("Paper star")),
  // Minimal Notion-style faces
  definePreset("smiling-glasses", "people", msg("Round glasses")),
  definePreset("bob-smile", "people", msg("Bob smile")),
  definePreset("beanie-coder", "people", msg("Cozy beanie")),
  definePreset("curly-happy", "people", msg("Curly happy")),
  definePreset("headphones-chill", "people", msg("Headphones")),
  definePreset("beret-artist", "people", msg("Coral beret")),
  definePreset("buns-wink", "people", msg("Twin buns")),
  definePreset("cap-explorer", "people", msg("Explorer cap")),
  // Cute minimal animal companions
  definePreset("moss-cat", "friends", msg("Moss kitty")),
  definePreset("moss-shiba", "friends", msg("Shiba pup")),
  definePreset("moss-bunny", "friends", msg("Little bunny")),
  definePreset("moss-bear", "friends", msg("Scarf bear")),
  definePreset("moss-frog", "friends", msg("Moss frog")),
  definePreset("moss-fox", "friends", msg("Coral fox")),
  definePreset("moss-owl", "friends", msg("Studio owl")),
] as const;

export const DEFAULT_PROFILE_AVATAR_PRESET_ID = "moss-pinwheel";

const PRESET_BY_ID = new Map<string, ProfileAvatarPreset>(
  PROFILE_AVATAR_PRESETS.map((preset) => [preset.id, preset]),
);

export function getProfileAvatarPreset(id: string | null | undefined): ProfileAvatarPreset | null {
  if (!id || !MOSS_PROFILE_PRESET_AVATAR_ID_PATTERN.test(id)) {
    return null;
  }
  return PRESET_BY_ID.get(id) ?? null;
}

export function resolveProfileAvatarPresetSrc(id: string | null | undefined): string | null {
  return getProfileAvatarPreset(id)?.src ?? null;
}

export function resolveProfileAvatarSrc(
  avatar: MossProfileAvatar | null | undefined,
  legacyImage?: string | null,
): string | null {
  if (!avatar) {
    return legacyImage?.trim() || null;
  }
  if (avatar.kind === "preset") {
    return resolveProfileAvatarPresetSrc(avatar.id);
  }
  if (avatar.kind === "upload") {
    return avatar.url.trim() || null;
  }
  return null;
}

export function getProfileAvatarPresetLabel(
  preset: ProfileAvatarPreset,
  locale: MossLocaleCode,
): string {
  return m(preset.label, { $locale: locale });
}
