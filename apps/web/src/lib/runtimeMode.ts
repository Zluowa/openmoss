import { MOSS_HELP_SITE_URL } from "@moss/shared/desktopIdentity";
import type {
  ProviderKind,
  ProviderModelDescriptor,
  RuntimeMode,
  ServerProviderStatus,
} from "@moss/contracts";
import {
  normalizeRuntimeModeForProvider,
  providerSupportsAutoRuntimeMode,
} from "@moss/shared/runtimeMode";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export { normalizeRuntimeModeForProvider, providerSupportsAutoRuntimeMode };

export function providerModelSupportsAutoRuntimeMode(
  provider: ProviderKind,
  runtimeModel?: ProviderModelDescriptor,
  providerStatus?: ServerProviderStatus | null,
): boolean {
  if (!providerSupportsAutoRuntimeMode(provider)) {
    return false;
  }
  return (
    providerStatus?.supportsAutoRuntimeMode === true &&
    (provider !== "claudeAgent" || runtimeModel?.supportsAutoMode === true)
  );
}

// Documentation target for the permissions-mode dropdown.
export const RUNTIME_PERMISSIONS_LEARN_MORE_URL = MOSS_HELP_SITE_URL;

export const RUNTIME_MODE_PRESENTATION: Record<
  RuntimeMode,
  { readonly label: string; readonly description: string }
> = {
  "approval-required": {
    label: m(msg("Ask for approval")),
    description: m(msg("Always ask to edit external files and use the internet")),
  },
  auto: {
    label: m(msg("Approve for me")),
    description: m(msg("Only ask for actions detected as potentially unsafe")),
  },
  "full-access": {
    label: m(msg("Full access")),
    description: m(msg("Unrestricted access to the internet and any file on your computer")),
  },
};

/**
 * Where a mode maps onto a provider's own mechanism, say what happens there, in Moss's name. Claude and
 * Codex implement the three modes differently (Claude Code's permission modes vs Codex's
 * sandbox + approval policy); every other provider keeps the generic wording above.
 */
const PROVIDER_RUNTIME_MODE_DESCRIPTIONS: Partial<
  Record<ProviderKind, Record<RuntimeMode, string>>
> = {
  claudeAgent: {
    "approval-required": "Moss asks before editing files, running commands, or using the web",
    auto: "Auto mode: a classifier approves or blocks each action and asks you when unsure",
    "full-access": "Moss runs every action without asking, with full access to your computer",
  },
  codex: {
    "approval-required": "Read-only sandbox: Moss asks before editing files or running commands",
    auto: "Moss edits inside the project; a reviewer decides on anything that needs more access",
    "full-access":
      "No sandbox: Moss runs everything without asking, with full access to your computer",
  },
};

export function runtimeModePresentation(
  mode: RuntimeMode,
  provider: ProviderKind | undefined,
): { readonly label: string; readonly description: string } {
  const description = provider ? PROVIDER_RUNTIME_MODE_DESCRIPTIONS[provider]?.[mode] : undefined;
  const presentation = RUNTIME_MODE_PRESENTATION[mode];
  return description ? { ...presentation, description } : presentation;
}
