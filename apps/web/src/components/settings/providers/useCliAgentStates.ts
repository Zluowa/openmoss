import type { ProviderKind, ServerProviderStatus } from "@moss/contracts";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";

import { useAppSettings } from "~/appSettings";
import { useAgentRuntimeDownloads } from "~/hooks/useAgentRuntimeDownloads";
import { useProviderStatusesForLocalConfig } from "~/hooks/useProviderStatusesForLocalConfig";
import { pendingAgentRuntimeFor } from "~/lib/agentRuntimePreparation";
import { providerStatusInstanceKey } from "~/lib/providerAvailability";
import { hasReconciledServerProviderStatuses } from "~/lib/serverReactQuery";
import { isProviderKind } from "~/providerOrdering";
import { isMossActiveProvider } from "~/providerProductCatalog";
import { type CliAgentState, resolveCliAgentState } from "./cliAgentState";
import { useProvidersServedByMoss } from "./useProvidersServedByMoss";

/**
 * Every agent's status and its one state, from the same statuses everywhere (Settings, the
 * first-run setup): the local config's statuses, which include the instances Moss serves.
 */
export function useCliAgentStates(): {
  readonly statusByProvider: ReadonlyMap<ProviderKind, ServerProviderStatus>;
  readonly servedByMoss: ReadonlySet<ProviderKind>;
  readonly statusReconciled: boolean;
  readonly stateOf: (provider: ProviderKind, enabled: boolean) => CliAgentState;
} {
  const queryClient = useQueryClient();
  const { settings } = useAppSettings();
  const statuses = useProviderStatusesForLocalConfig();
  const runtimeStates = useAgentRuntimeDownloads();
  const statusReconciled = hasReconciledServerProviderStatuses(queryClient);
  const servedByMoss = useProvidersServedByMoss(statuses, settings);
  const statusByProvider = useMemo(
    () =>
      new Map<ProviderKind, ServerProviderStatus>(
        statuses.flatMap((status) => {
          const driver = status.driver ?? status.provider;
          return isProviderKind(driver) &&
            isMossActiveProvider(driver) &&
            providerStatusInstanceKey(status) === driver
            ? [[driver, status] as const]
            : [];
        }),
      ),
    [statuses],
  );
  const stateOf = useCallback(
    (provider: ProviderKind, enabled: boolean) =>
      resolveCliAgentState({
        provider,
        enabled,
        statusReconciled,
        providerStatus: statusByProvider.get(provider),
        servedByMoss: servedByMoss.has(provider),
        runtimeDownload: pendingAgentRuntimeFor(provider, runtimeStates),
      }),
    [runtimeStates, servedByMoss, statusByProvider, statusReconciled],
  );
  return { statusByProvider, servedByMoss, statusReconciled, stateOf };
}
