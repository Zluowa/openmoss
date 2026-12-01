// FILE: keepAwake.ts
// Purpose: Keep-awake (caffeinate) copy for the Settings "System" section.
// Layer: Web lib (pure)
// Exports: KEEP_AWAKE_MODE_OPTIONS and status label helpers.

import type { KeepAwakeMode, ServerKeepAwakeState } from "@moss/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface KeepAwakeModeOption {
  readonly value: KeepAwakeMode;
  readonly label: string;
  readonly description: string;
}

export const KEEP_AWAKE_ROW_TITLE = "Keep computer awake";

export const KEEP_AWAKE_MODE_OPTIONS: readonly KeepAwakeModeOption[] = [
  {
    value: "always",
    label: m(msg("On")),
    description: m(msg("Keep this computer awake at all times.")),
  },
  {
    value: "agent",
    label: m(msg("Agent")),
    description: m(msg("Keep this computer awake while an agent is working.")),
  },
  { value: "off", label: m(msg("Off")), description: m(msg("Let the system sleep normally.")) },
];

export function keepAwakeModeLabel(mode: KeepAwakeMode): string {
  return KEEP_AWAKE_MODE_OPTIONS.find((option) => option.value === mode)?.label ?? mode;
}

export function keepAwakeActivityLabel(active: boolean): "Active" | "Idle" {
  return active ? "Active" : "Idle";
}

const KEEP_AWAKE_ACTIVITY_TEXT: Record<ReturnType<typeof keepAwakeActivityLabel>, string> = {
  Active: msg("Active"),
  Idle: msg("Idle"),
};

export function keepAwakeStatusLabel(state: Pick<ServerKeepAwakeState, "mode" | "active">): string {
  const activity = m(KEEP_AWAKE_ACTIVITY_TEXT[keepAwakeActivityLabel(state.active)]);
  return `${keepAwakeModeLabel(state.mode)} · ${activity}`;
}
