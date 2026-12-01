// FILE: terminalCloseConfirmation.ts
// Purpose: Shares terminal-tab close confirmation copy and dialog plumbing across chat and workspace surfaces.
// Layer: UI logic helper
// Depends on: Native dialog contract from the app shell.

import type { NativeApi } from "@moss/contracts";

import type { MossLocaleCode } from "~/appSettings";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

// Prefer title overrides, then persisted labels, so confirmation copy matches visible tab names.
export function resolveTerminalCloseTitle(options: {
  terminalId: string;
  terminalLabelsById: Record<string, string>;
  terminalTitleOverridesById: Record<string, string>;
}): string {
  return (
    options.terminalTitleOverridesById[options.terminalId]?.trim() ||
    options.terminalLabelsById[options.terminalId]?.trim() ||
    m(msg("Terminal"))
  );
}

function buildTerminalCloseConfirmationMessage(options: {
  terminalTitle: string | null | undefined;
  willDeleteThread: boolean;
  locale: MossLocaleCode;
}): string {
  const { locale } = options;
  const terminalTitle = options.terminalTitle?.trim();
  return [
    terminalTitle
      ? m(msg('Close terminal "{terminalTitle}"?', { $locale: locale, terminalTitle }))
      : m(msg("Close this terminal?", { $locale: locale })),
    options.willDeleteThread
      ? m(
          msg(
            "This permanently clears the terminal history for this tab and deletes the empty terminal thread.",
            { $locale: locale },
          ),
        )
      : m(msg("This permanently clears the terminal history for this tab.", { $locale: locale })),
  ].join("\n");
}

export function shouldPromptForTerminalClose(options: {
  confirmationEnabled: boolean;
  runningTerminalIds: readonly string[];
  terminalAttentionStatesById: Record<string, unknown>;
  terminalId: string;
}): boolean {
  if (!options.confirmationEnabled) {
    return false;
  }
  return (
    options.runningTerminalIds.includes(options.terminalId) ||
    options.terminalAttentionStatesById[options.terminalId] !== undefined
  );
}

export async function confirmTerminalTabClose(options: {
  api: Pick<NativeApi, "dialogs"> | null | undefined;
  enabled: boolean;
  terminalTitle: string | null | undefined;
  willDeleteThread?: boolean;
  locale: MossLocaleCode;
}): Promise<boolean> {
  if (!options.enabled || !options.api) {
    return true;
  }

  return options.api.dialogs.confirm(
    buildTerminalCloseConfirmationMessage({
      terminalTitle: options.terminalTitle,
      willDeleteThread: options.willDeleteThread ?? false,
      locale: options.locale ?? "en",
    }),
  );
}
