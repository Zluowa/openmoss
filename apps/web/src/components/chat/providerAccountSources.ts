// FILE: providerAccountSources.ts
// Purpose: Keeps simple account-source labels aligned with their provider-instance identities.
// Layer: Chat composer domain logic
// Depends on: provider instance identifiers only.

import type { ProviderInstanceId, ProviderKind, ServerProviderStatus } from "@moss/contracts";
import { MOSS_MANAGED_CLI_INSTANCE_IDS } from "@moss/shared/mossRealmCatalog";

import {
  isProviderUsable,
  mossDefaultManagedInstanceIdForProvider,
  providerStatusInstanceKey,
} from "~/lib/providerAvailability";
import { isProviderKind } from "~/providerOrdering";

export const MOSS_MANAGED_SOURCE_INSTANCE_IDS = new Set<ProviderInstanceId>(
  MOSS_MANAGED_CLI_INSTANCE_IDS as ReadonlyArray<ProviderInstanceId>,
);

/**
 * Historical server-owned ids kept protected until the server cleanup retires
 * them. `codex_byok` was the single-model Moss Key, removed at server startup.
 */
export const MOSS_LEGACY_SOURCE_INSTANCE_IDS = new Set<ProviderInstanceId>(["codex_byok"]);

export type ComposerAccountSourceKind = "moss" | "personal" | "profile";

export function isMossManagedSourceInstanceId(instanceId: ProviderInstanceId): boolean {
  return MOSS_MANAGED_SOURCE_INSTANCE_IDS.has(instanceId);
}

export function isMossLegacySourceInstanceId(instanceId: ProviderInstanceId): boolean {
  return MOSS_LEGACY_SOURCE_INSTANCE_IDS.has(instanceId);
}

export function isMossProtectedSourceInstanceId(instanceId: ProviderInstanceId): boolean {
  return isMossManagedSourceInstanceId(instanceId) || isMossLegacySourceInstanceId(instanceId);
}

/**
 * Reduces implementation-specific provider-instance ids to the small source
 * vocabulary the composer exposes. Codex and Claude account names remain
 * available in settings, but the compact picker deliberately presents both as
 * the same user-owned source family.
 */
export function resolveComposerAccountSourceKind(input: {
  readonly instanceId: ProviderInstanceId;
  readonly provider: ProviderKind;
}): ComposerAccountSourceKind {
  if (
    isMossManagedSourceInstanceId(input.instanceId) ||
    isMossLegacySourceInstanceId(input.instanceId)
  ) {
    return "moss";
  }
  if (input.provider === "codex" || input.provider === "claudeAgent") return "personal";
  return "profile";
}

/**
 * Keeps the model menu scoped to the source the user picked. Moss is the one
 * intentional multi-provider model group for managed GPT and Claude. Pi keeps
 * its own engine catalog even though it uses the same Moss account.
 */
export function resolveComposerModelSourceProviders(input: {
  readonly selectedProviderInstanceId: ProviderInstanceId;
  readonly selectedProvider: ProviderKind;
  readonly providerInstances: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly provider: ProviderKind;
  }>;
}): ReadonlyArray<ProviderKind> {
  if (
    input.selectedProviderInstanceId === "codex_moss" ||
    input.selectedProviderInstanceId === "claude_moss"
  ) {
    return ["codex", "claudeAgent"];
  }

  const selectedInstance = input.providerInstances.find(
    (instance) => instance.instanceId === input.selectedProviderInstanceId,
  );
  return [selectedInstance?.provider ?? input.selectedProvider];
}

/** The Moss provider instance that serves an agent, when Moss can serve it at all. */
export function mossSourceInstanceIdForAgent(
  provider: ProviderKind,
): ProviderInstanceId | undefined {
  return mossDefaultManagedInstanceIdForProvider(provider);
}

export function mossManagedSourceInstanceIdForProvider(
  activeInstanceId: ProviderInstanceId,
  targetProvider: ProviderKind,
): ProviderInstanceId | undefined {
  if (!isMossManagedSourceInstanceId(activeInstanceId)) {
    return undefined;
  }
  return mossSourceInstanceIdForAgent(targetProvider);
}

/**
 * Preserve the user's visible source family when a model choice crosses from
 * Moss GPT to Moss Claude (or back). Without this mapping the generic picker
 * would choose the first personal account for the target provider.
 */
export function resolveLinkedSourceProviderInstanceId(input: {
  readonly activeInstanceId: ProviderInstanceId;
  readonly targetProvider: ProviderKind;
  readonly providerInstances: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly provider: ProviderKind;
  }>;
  readonly isSelectable: (instanceId: ProviderInstanceId) => boolean;
}): ProviderInstanceId | undefined {
  if (!isMossManagedSourceInstanceId(input.activeInstanceId)) {
    return undefined;
  }

  const linkedInstanceId = mossManagedSourceInstanceIdForProvider(
    input.activeInstanceId,
    input.targetProvider,
  );
  if (!linkedInstanceId) {
    return undefined;
  }

  const linkedInstance = input.providerInstances.find(
    (instance) =>
      instance.instanceId === linkedInstanceId && instance.provider === input.targetProvider,
  );
  return linkedInstance && input.isSelectable(linkedInstanceId) ? linkedInstanceId : undefined;
}

/**
 * Resolves the exact identity for the model picker's provider switch. Managed
 * Moss targets deliberately remain identity-bearing when missing or unhealthy
 * so the caller fails closed instead of falling through to a personal account.
 */
export function resolveProviderInstanceIdForProviderSwitch(input: {
  readonly activeProvider: ProviderKind;
  readonly activeInstanceId: ProviderInstanceId;
  readonly targetProvider: ProviderKind;
  readonly targetInstances: ReadonlyArray<{
    readonly instanceId: ProviderInstanceId;
    readonly isDefault: boolean;
  }>;
  readonly isSelectable: (instanceId: ProviderInstanceId) => boolean;
}): ProviderInstanceId {
  if (input.activeProvider === input.targetProvider) {
    return input.activeInstanceId;
  }

  const managedTarget = mossManagedSourceInstanceIdForProvider(
    input.activeInstanceId,
    input.targetProvider,
  );
  if (managedTarget) {
    return managedTarget;
  }

  return (
    input.targetInstances.find((instance) => input.isSelectable(instance.instanceId))?.instanceId ??
    input.targetInstances.find((instance) => instance.isDefault)?.instanceId ??
    input.targetInstances[0]!.instanceId
  );
}

/**
 * Agents a working Moss lane runs right now. Their own signed-out login is then nothing
 * to ask about: the welcome tour and the model picker say connected instead of 登录.
 * Settings says connected through Moss and still offers the own account's 登录.
 */
export function providersServedByMoss(
  statuses: ReadonlyArray<ServerProviderStatus>,
): ReadonlySet<ProviderKind> {
  const served = new Set<ProviderKind>();
  for (const status of statuses) {
    const driver = status.driver ?? status.provider;
    if (
      isProviderKind(driver) &&
      isMossManagedSourceInstanceId(providerStatusInstanceKey(status)) &&
      isProviderUsable(status)
    ) {
      served.add(driver);
    }
  }
  return served;
}
