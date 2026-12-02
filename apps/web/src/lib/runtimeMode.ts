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
import type { MossLocaleCode } from "~/uiLocale";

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

const RUNTIME_MODE_MESSAGES: Record<
  RuntimeMode,
  { readonly label: string; readonly description: string }
> = {
  "approval-required": {
    label: msg("Ask for approval"),
    description: msg("Always ask to edit external files and use the internet"),
  },
  auto: {
    label: msg("Approve for me"),
    description: msg("Only ask for actions detected as potentially unsafe"),
  },
  "full-access": {
    label: msg("Full access"),
    description: msg("Unrestricted access to the internet and any file on your computer"),
  },
};

export const RUNTIME_MODE_PRESENTATION: Record<
  RuntimeMode,
  { readonly label: string; readonly description: string }
> = {
  "approval-required": {
    get label() {
      return m(RUNTIME_MODE_MESSAGES["approval-required"].label);
    },
    get description() {
      return m(RUNTIME_MODE_MESSAGES["approval-required"].description);
    },
  },
  auto: {
    get label() {
      return m(RUNTIME_MODE_MESSAGES.auto.label);
    },
    get description() {
      return m(RUNTIME_MODE_MESSAGES.auto.description);
    },
  },
  "full-access": {
    get label() {
      return m(RUNTIME_MODE_MESSAGES["full-access"].label);
    },
    get description() {
      return m(RUNTIME_MODE_MESSAGES["full-access"].description);
    },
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
    "approval-required": msg("Moss asks before editing files, running commands, or using the web"),
    auto: msg("Auto mode: a classifier approves or blocks each action and asks you when unsure"),
    "full-access": msg("Moss runs every action without asking, with full access to your computer"),
  },
  codex: {
    "approval-required": msg(
      "Read-only sandbox: Moss asks before editing files or running commands",
    ),
    auto: msg(
      "Moss edits inside the project; a reviewer decides on anything that needs more access",
    ),
    "full-access": msg(
      "No sandbox: Moss runs everything without asking, with full access to your computer",
    ),
  },
};

export function runtimeModePresentation(
  mode: RuntimeMode,
  provider: ProviderKind | undefined,
  locale?: MossLocaleCode,
): { readonly label: string; readonly description: string } {
  const options = locale ? { $locale: locale } : undefined;
  const generic = RUNTIME_MODE_MESSAGES[mode];
  const providerDescription = provider
    ? PROVIDER_RUNTIME_MODE_DESCRIPTIONS[provider]?.[mode]
    : undefined;
  return {
    label: m(generic.label, options),
    description: m(providerDescription ?? generic.description, options),
  };
}
