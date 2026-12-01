// FILE: approvalParamLabels.ts
// Purpose: Readable names for the argument rows an approval card shows (Computer actions'
//          arguments above all), so a person reads "App Finder" rather than `app Finder`.
// Layer: Web chat presentation
// Why: approval rows carry the tool's own argument names; a row that names its own
//      `displayName` keeps it.

import { msg } from "gt-react";

import { translateMessage } from "~/i18n/catalog";
import type { MossLocaleCode } from "~/uiLocale";

const APPROVAL_PARAM_LABELS: ReadonlyMap<string, string> = new Map(
  Object.entries({
    action: msg("Action", { $context: "approval card argument" }),
    amount: msg("Amount", { $context: "approval card argument" }),
    app: msg("App", { $context: "approval card argument" }),
    bundle_id: msg("App ID", { $context: "approval card argument" }),
    button: msg("Mouse button", { $context: "approval card argument" }),
    delta_x: msg("Horizontal scroll", { $context: "approval card argument" }),
    delta_y: msg("Vertical scroll", { $context: "approval card argument" }),
    direction: msg("Direction", { $context: "approval card argument" }),
    element: msg("Element", { $context: "approval card argument" }),
    element_index: msg("Element", { $context: "approval card argument" }),
    height: msg("Height", { $context: "approval card argument" }),
    input_route: msg("Input method", { $context: "approval card argument" }),
    items: msg("Items", { $context: "approval card argument" }),
    key: msg("Key", { $context: "approval card argument" }),
    keys: msg("Keys", { $context: "approval card argument" }),
    mode: msg("Mode", { $context: "approval card argument" }),
    path: msg("Path", { $context: "approval card argument" }),
    pid: msg("Process", { $context: "approval card argument" }),
    query: msg("Query", { $context: "approval card argument" }),
    steps: msg("Steps", { $context: "approval card argument" }),
    to_x: msg("End X", { $context: "approval card argument" }),
    to_y: msg("End Y", { $context: "approval card argument" }),
    url: msg("URL", { $context: "approval card argument" }),
    width: msg("Width", { $context: "approval card argument" }),
    window_id: msg("Window", { $context: "approval card argument" }),
    x: msg("X", { $context: "approval card argument" }),
    y: msg("Y", { $context: "approval card argument" }),
    zoom: msg("Zoom", { $context: "approval card argument" }),
  }),
);

/** The label of an approval row: its own display name, else a known name in the UI language. */
export function approvalParamLabel(
  parameter: { readonly name: string; readonly displayName?: string },
  locale: MossLocaleCode,
): string {
  if (parameter.displayName) return parameter.displayName;
  const label = APPROVAL_PARAM_LABELS.get(parameter.name);
  return label === undefined ? parameter.name : translateMessage(locale, label);
}
