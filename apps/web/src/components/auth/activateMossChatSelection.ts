import type { QueryClient } from "@tanstack/react-query";
import type { ThreadId } from "@moss/contracts";
import { ProviderInstanceId, type ModelSelection, type ServerSettings } from "@moss/contracts";
import type { JsonObject } from "effect/Schema";
import {
  isMossAccessLane,
  mossLaneEngineDefaultModel,
  resolveMossEffectiveModel,
  type MossAccessLane,
} from "@moss/shared/mossRealmCatalog";

import { inferMossAccessLane } from "~/composerDraftModels";
import { useComposerDraftStore } from "~/composerDraftStore";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import { readCachedMossAccountTierState } from "./useMossPayQuotaQuery";

const immediateManagedCodexModel = mossLaneEngineDefaultModel("global", "codex");
const immediateCnManagedCodexModel = mossLaneEngineDefaultModel("cn", "codex");
if (!immediateManagedCodexModel) {
  throw new Error("The managed Codex default model is required for login-to-chat.");
}
if (!immediateCnManagedCodexModel) {
  throw new Error("The CN managed Codex default model is required for phone login-to-chat.");
}

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const MOSS_MANAGED_CODEX_INSTANCE_ID = ProviderInstanceId.makeUnsafe("codex_moss");

export const MOSS_IMMEDIATE_MODEL_SELECTION: ModelSelection = {
  provider: "codex",
  instanceId: MOSS_MANAGED_CODEX_INSTANCE_ID,
  model: immediateManagedCodexModel,
};

export const MOSS_CN_IMMEDIATE_MODEL_SELECTION: ModelSelection = {
  provider: "codex",
  instanceId: MOSS_MANAGED_CODEX_INSTANCE_ID,
  model: immediateCnManagedCodexModel,
};

function resolveManagedLoginSelection(
  selection: ModelSelection,
  settings: ServerSettings | undefined,
  isFreeAccount: boolean,
  cachedLane: MossAccessLane | null,
): ModelSelection | null {
  if (selection.instanceId !== "codex_moss") return selection;
  const config = settings?.providerInstances?.codex_moss?.config;
  const allowlist =
    isJsonObject(config) && Array.isArray(config.modelAllowlist)
      ? config.modelAllowlist.filter(
          (entry): entry is string => typeof entry === "string" && entry.trim().length > 0,
        )
      : undefined;
  const configRealm = isJsonObject(config) && isMossAccessLane(config.realm) ? config.realm : null;
  const lane = inferMossAccessLane({
    lane: configRealm ?? cachedLane,
    enabledModelIds: allowlist,
  });
  const effectiveModel = resolveMossEffectiveModel({
    requestedModel: selection.model,
    lane,
    engine: "codex",
    isFreeAccount,
    ...(allowlist && allowlist.length > 0 ? { enabledModelIds: allowlist } : {}),
  });
  if (effectiveModel) {
    return effectiveModel === selection.model
      ? selection
      : { provider: "codex", instanceId: MOSS_MANAGED_CODEX_INSTANCE_ID, model: effectiveModel };
  }
  if (allowlist && allowlist.length > 0) {
    const configuredDefault =
      isJsonObject(config) && typeof config.defaultModel === "string"
        ? config.defaultModel
        : undefined;
    const fallbackModel =
      configuredDefault && allowlist.includes(configuredDefault) ? configuredDefault : allowlist[0];
    return fallbackModel
      ? { provider: "codex", instanceId: MOSS_MANAGED_CODEX_INSTANCE_ID, model: fallbackModel }
      : null;
  }
  return MOSS_IMMEDIATE_MODEL_SELECTION;
}

export function activateMossChatSelection(
  queryClient: QueryClient,
  fallback?: ModelSelection,
  options?: { readonly isFreeAccount?: boolean; readonly lane?: MossAccessLane | null },
): boolean {
  const settings = queryClient.getQueryData<ServerSettings>(serverQueryKeys.settings());
  const selection = settings?.textGenerationModelSelection ?? fallback;
  if (!selection) return false;
  const cachedTier = readCachedMossAccountTierState(queryClient);
  const isFreeAccount = options?.isFreeAccount ?? cachedTier.isFreeAccount;
  const cachedLane = options?.lane !== undefined ? options.lane : cachedTier.lane;
  const resolvedSelection = resolveManagedLoginSelection(
    selection,
    settings,
    isFreeAccount,
    cachedLane,
  );
  if (!resolvedSelection) return false;
  activateModelSelectionForLocalDrafts(resolvedSelection);
  return true;
}

function activateModelSelectionForLocalDrafts(selection: ModelSelection): void {
  const store = useComposerDraftStore.getState();
  store.setStickyModelSelection(selection);
  const localDraftThreadIds = Object.entries(store.draftThreadsByThreadId)
    .filter(([, draftThread]) => draftThread.promotedTo === undefined)
    .map(([threadId]) => threadId as ThreadId);
  for (const threadId of localDraftThreadIds) {
    useComposerDraftStore.getState().setModelSelection(threadId, selection);
  }
}
