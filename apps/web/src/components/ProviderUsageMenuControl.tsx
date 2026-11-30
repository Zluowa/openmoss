// FILE: ProviderUsageMenuControl.tsx
// Purpose: Shared provider-usage chip/menu used in the chat header and Environment panel.

import {
  PROVIDER_DISPLAY_NAMES,
  type ProviderInstanceId,
  type ProviderKind,
  type ServerCodexResetCredits,
  type ServerGetProviderUsageSnapshotResult,
} from "@moss/contracts";
import { providerUsageStatusLineKey } from "~/lib/providerUsageStatusLine";
import { type ReactNode } from "react";

import { useAppSettings } from "~/appSettings";
import { type TranslationKey, useTranslation } from "~/localization";
import {
  type ProviderUsageSummaryData,
  useProviderUsageSummary,
} from "~/hooks/useProviderUsageSummary";
import {
  deriveProviderUsageDisplayRows,
  selectPrimaryProviderUsageDisplayRow,
  type ProviderUsageDisplayRow,
} from "~/lib/providerUsageDisplay";
import type { OpenUsageUsageLine } from "~/lib/openUsageRateLimits";
import type { ProviderRateLimit } from "~/lib/rateLimits";
import { useStore } from "~/store";
import { createAccountRateLimitThreadsSelector } from "~/storeSelectors";

import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { ChatHeaderButton } from "./chat/chatHeaderControls";
import { ProviderIcon } from "./ProviderIcon";
import { ProviderUsagePanelContent } from "./ProviderUsagePanelContent";
import { Menu, MenuTrigger } from "./ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

export interface ProviderUsageMenuModel {
  menuTitle: string;
  primaryRow: ProviderUsageDisplayRow | null;
  rows: ReadonlyArray<ProviderUsageDisplayRow>;
  rateLimits: ReadonlyArray<ProviderRateLimit>;
  usageLines: ReadonlyArray<OpenUsageUsageLine>;
  notice: string | undefined;
  emptyMessage: string | undefined;
  isLoading: boolean;
  resetCredits?: ServerCodexResetCredits | undefined;
}

export function buildProviderUsageMenuModel(input: {
  provider: ProviderKind;
  providerSnapshot?: ServerGetProviderUsageSnapshotResult | undefined;
  usageSummary: ProviderUsageSummaryData & { readonly isLoading: boolean };
  t: (key: TranslationKey) => string;
}): ProviderUsageMenuModel {
  const rows = deriveProviderUsageDisplayRows(input.usageSummary.rateLimits);

  return {
    menuTitle: `${PROVIDER_DISPLAY_NAMES[input.provider]} usage`,
    primaryRow: selectPrimaryProviderUsageDisplayRow(rows),
    rows,
    rateLimits: input.usageSummary.rateLimits,
    usageLines: input.usageSummary.usageLines,
    notice: input.usageSummary.usageNotice,
    emptyMessage: providerUsageEmptyMessage(input.providerSnapshot, input.t),
    isLoading: input.usageSummary.isLoading,
    resetCredits: input.usageSummary.resetCredits,
  };
}

// Module-level: the selector memoizes on store slices, so recreating it per render would
// defeat the memo and rebuild every thread on each streaming flush.
const selectAccountRateLimitThreads = createAccountRateLimitThreadsSelector();

function providerUsageEmptyMessage(
  snapshot: ServerGetProviderUsageSnapshotResult | undefined,
  t: (key: TranslationKey) => string,
): string | undefined {
  const key = providerUsageStatusLineKey(snapshot?.status);
  return key ? t(key) : undefined;
}

export function useProviderUsageMenuModel(
  provider: ProviderKind,
  input: {
    instanceId?: ProviderInstanceId | undefined;
    providerSnapshot?: ServerGetProviderUsageSnapshotResult | undefined;
  } = {},
): ProviderUsageMenuModel {
  const { settings } = useAppSettings();
  const { t } = useTranslation();
  const threads = useStore(selectAccountRateLimitThreads);
  const usageSummary = useProviderUsageSummary({
    provider,
    instanceId: input.instanceId,
    threads,
    codexHomePath: settings.codexHomePath || null,
    providerSnapshot: input.providerSnapshot,
    fetchOpenUsageData: false,
  });

  return buildProviderUsageMenuModel({
    provider,
    providerSnapshot: input.providerSnapshot,
    usageSummary,
    t,
  });
}

export function ProviderUsageMenuPanel({
  provider,
  model,
  showUsageLines = false,
}: {
  provider: ProviderKind;
  model: ProviderUsageMenuModel;
  showUsageLines?: boolean;
}) {
  return (
    <ProviderUsagePanelContent
      provider={provider}
      rateLimits={model.rateLimits}
      usageLines={model.usageLines}
      notice={model.notice}
      emptyMessage={model.emptyMessage}
      isLoading={model.isLoading}
      resetCredits={model.resetCredits}
      resetCreditsSurface="popover"
      showUsageLines={showUsageLines}
      showTitle={false}
      className="px-2 pb-1 pt-1"
    />
  );
}

export function ProviderUsageMenuPopup({
  provider,
  model,
  align: alignProp,
  showUsageLines = false,
  children,
}: {
  provider: ProviderKind;
  model: ProviderUsageMenuModel;
  align?: "start" | "end";
  showUsageLines?: boolean;
  children: ReactNode;
}) {
  const align = alignProp ?? "end";
  return (
    <Menu modal={false}>
      {children}
      <ComposerPickerMenuPopup align={align} side="bottom" className="w-64 min-w-64">
        <ProviderUsagePanelContent
          provider={provider}
          rateLimits={model.rateLimits}
          usageLines={model.usageLines}
          notice={model.notice}
          emptyMessage={model.emptyMessage}
          isLoading={model.isLoading}
          resetCredits={model.resetCredits}
          resetCreditsSurface="popover"
          showUsageLines={showUsageLines}
          showTitle={false}
          className="px-2 pb-1 pt-1"
        />
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

export function ProviderUsageMenuControl({ provider }: { provider: ProviderKind }) {
  const model = useProviderUsageMenuModel(provider);

  if (!model.primaryRow) {
    return null;
  }

  return (
    <ProviderUsageMenuPopup provider={provider} model={model}>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <ChatHeaderButton
                  type="button"
                  tone="plain"
                  className="gap-1.5 px-2"
                  aria-label={model.menuTitle}
                />
              }
            >
              <ProviderIcon provider={provider} tone="header" className="size-4 shrink-0" />
              <span className="truncate font-normal">{model.primaryRow.remainingLabel}</span>
            </MenuTrigger>
          }
        />
        <TooltipPopup side="bottom">{model.menuTitle}</TooltipPopup>
      </Tooltip>
    </ProviderUsageMenuPopup>
  );
}
