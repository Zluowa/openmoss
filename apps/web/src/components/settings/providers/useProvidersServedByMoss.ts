// FILE: useProvidersServedByMoss.ts
// Purpose: The one rule for which agents Moss serves: a working Moss lane runs the agent and
//          Moss's model access is allowed for it. Such an agent reads 已连接 even when its own
//          CLI is signed out (see `resolveCliAgentState`). Settings and the welcome tour use it.
// Layer: Web hook

import type { ProviderKind, ServerProviderStatus, ServerSettings } from "@moss/contracts";
import { isMossManagedCliAuthorized } from "@moss/shared/providerInstances";
import { useMemo } from "react";

import { providersServedByMoss } from "~/components/chat/providerAccountSources";

export function useProvidersServedByMoss(
  statuses: ReadonlyArray<ServerProviderStatus>,
  settings: Pick<ServerSettings, "mossCliModelAuthEnabled" | "mossCliModelAuthDisabledProviders">,
): ReadonlySet<ProviderKind> {
  const { mossCliModelAuthEnabled, mossCliModelAuthDisabledProviders } = settings;
  return useMemo(() => {
    const served = new Set<ProviderKind>();
    for (const driver of providersServedByMoss(statuses)) {
      if (
        isMossManagedCliAuthorized(
          { mossCliModelAuthEnabled, mossCliModelAuthDisabledProviders },
          driver,
        )
      ) {
        served.add(driver);
      }
    }
    return served;
  }, [statuses, mossCliModelAuthEnabled, mossCliModelAuthDisabledProviders]);
}
