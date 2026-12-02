import type {
  ModelSelection,
  ProviderInstanceConfig,
  ProviderKind,
  ServerSettings,
  ServerSettingsPatch,
} from "@moss/contracts";
import {
  getMossManagedModelDefinition,
  isMossAccessLane,
  isMossManagedInstanceId,
  MOSS_MANAGED_CLI_INSTANCE_IDS,
  resolveMossEffectiveModel,
  resolveMossModelReplacement,
  type MossAccessLane,
  type MossAgentEngine,
} from "@moss/shared/mossRealmCatalog";
import { Duration, Effect, Option } from "effect";

import type { MossPayServiceShape } from "../account/Services/MossPayService.ts";
import type { ServerSettingsShape } from "../serverSettings.ts";

const CLAUDE_SHORT_ALIAS_MAP: Readonly<Record<string, string>> = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-sonnet-5-5",
  fable: "claude-fable-5-2",
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readStringArray(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return items.length > 0 ? items : undefined;
}

export function normalizeClaudeModelAlias(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  const lower = trimmed.toLowerCase();
  const withoutContextTag = lower.replace(/\[(?:1m|200k)\]$/u, "");
  return CLAUDE_SHORT_ALIAS_MAP[withoutContextTag] ?? trimmed;
}

export function mossAgentEngineForProviderKind(provider: ProviderKind): MossAgentEngine {
  if (provider === "codex") return "codex";
  if (provider === "claudeAgent") return "claude-code";
  if (provider === "opencode") return "opencode";
  return "other";
}

function inferServerLane(input: {
  readonly explicitRealm: MossAccessLane | null;
  readonly enabledModelIds: ReadonlyArray<string> | undefined;
}): MossAccessLane | null {
  if (input.explicitRealm) return input.explicitRealm;
  const ids = input.enabledModelIds;
  if (!ids || ids.length === 0) return null;
  let hasDomestic = false;
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const slash = trimmed.lastIndexOf("/");
    const bare = (slash >= 0 ? trimmed.slice(slash + 1) : trimmed).toLowerCase();
    const def = getMossManagedModelDefinition(resolveMossModelReplacement(bare));
    if (!def) continue;
    if (!def.lanes.includes("cn")) return "global";
    hasDomestic = true;
  }
  return hasDomestic ? "cn" : null;
}

export interface MossManagedAccountContext {
  readonly realm: MossAccessLane | null;
  readonly isFreeAccount: boolean;
  readonly enabledModelIds: ReadonlyArray<string> | undefined;
}

export function readMossManagedAccountContext(input: {
  readonly instanceConfig?: unknown;
  readonly settings?: Pick<ServerSettings, "providerInstances"> | undefined;
}): MossManagedAccountContext {
  const own = asRecord(input.instanceConfig);
  const codexMoss = asRecord(input.settings?.providerInstances?.codex_moss?.config);
  const claudeMoss = asRecord(input.settings?.providerInstances?.claude_moss?.config);

  const explicitRealm = isMossAccessLane(own?.realm)
    ? own.realm
    : isMossAccessLane(codexMoss?.realm)
      ? codexMoss.realm
      : isMossAccessLane(claudeMoss?.realm)
        ? claudeMoss.realm
        : null;

  const isFreeAccount =
    typeof own?.isFreeAccount === "boolean"
      ? own.isFreeAccount
      : own?.accountTier === "free"
        ? true
        : typeof codexMoss?.isFreeAccount === "boolean"
          ? codexMoss.isFreeAccount
          : codexMoss?.accountTier === "free"
            ? true
            : typeof claudeMoss?.isFreeAccount === "boolean"
              ? claudeMoss.isFreeAccount
              : claudeMoss?.accountTier === "free";

  const enabledModelIds =
    readStringArray(own?.modelAllowlist) ?? readStringArray(own?.customModels);

  const realm = inferServerLane({ explicitRealm, enabledModelIds });
  return { realm, isFreeAccount, enabledModelIds };
}

function isMossManagedProviderConfig(instanceId: string, instanceConfig?: unknown): boolean {
  const own = asRecord(instanceConfig);
  return isMossManagedInstanceId(instanceId) || own?.managed === true;
}

// The other Moss lanes read the tier from codex_moss/claude_moss. Their stored record must stay
// exactly what provisioning wrote, or Moss stops recognizing it as its own and disables the lanes.
const MOSS_MANAGED_TIERLESS_INSTANCE_IDS: ReadonlySet<string> = new Set(
  MOSS_MANAGED_CLI_INSTANCE_IDS.filter((id) => id !== "codex_moss" && id !== "claude_moss"),
);

function buildSavedMossManagedAccountTierPatch(
  settings: Pick<ServerSettings, "providerInstances">,
  isFreeAccount: boolean,
): ServerSettingsPatch | null {
  const instances = settings.providerInstances;
  if (!instances) return null;
  let changed = false;
  const nextInstances: Record<string, ProviderInstanceConfig> = {};
  for (const [instanceId, instance] of Object.entries(instances)) {
    if (!instance) continue;
    if (!isMossManagedProviderConfig(instanceId, instance.config)) {
      nextInstances[instanceId] = instance;
      continue;
    }
    const configRecord = asRecord(instance.config);
    if (MOSS_MANAGED_TIERLESS_INSTANCE_IDS.has(instanceId)) {
      if (configRecord === undefined || !("isFreeAccount" in configRecord)) {
        nextInstances[instanceId] = instance;
        continue;
      }
      const { isFreeAccount: _stamped, ...config } = configRecord;
      changed = true;
      nextInstances[instanceId] = { ...instance, config };
      continue;
    }
    if (configRecord?.isFreeAccount === isFreeAccount) {
      nextInstances[instanceId] = instance;
      continue;
    }
    changed = true;
    nextInstances[instanceId] = {
      ...instance,
      config: {
        ...(configRecord ?? {}),
        isFreeAccount,
      },
    };
  }
  return changed ? { providerInstances: nextInstances } : null;
}

export function syncSavedMossManagedAccountTier(
  serverSettings: Pick<ServerSettingsShape, "getSettings" | "updateSettings">,
  isFreeAccount: boolean,
): Effect.Effect<void> {
  return serverSettings.getSettings.pipe(
    Effect.flatMap((settings) => {
      if (!buildSavedMossManagedAccountTierPatch(settings, isFreeAccount)) {
        return Effect.void;
      }
      return serverSettings
        .updateSettings(
          {},
          (current) => buildSavedMossManagedAccountTierPatch(current, isFreeAccount) ?? {},
        )
        .pipe(Effect.asVoid);
    }),
    Effect.catch(() => Effect.void),
  );
}

const LIVE_ACCOUNT_TIER_LOOKUP_TIMEOUT = Duration.seconds(3);

export function resolveLiveMossManagedAccountContext(input: {
  readonly instanceId: string;
  readonly instanceConfig?: unknown;
  readonly settings?: Pick<ServerSettings, "providerInstances"> | undefined;
  readonly mossPay?: Pick<MossPayServiceShape, "getQuota" | "getAccountTier"> | undefined;
  readonly serverSettings?: Pick<ServerSettingsShape, "getSettings" | "updateSettings"> | undefined;
}): Effect.Effect<MossManagedAccountContext> {
  const saved = readMossManagedAccountContext({
    instanceConfig: input.instanceConfig,
    settings: input.settings,
  });
  if (!input.mossPay || !isMossManagedProviderConfig(input.instanceId, input.instanceConfig)) {
    return Effect.succeed(saved);
  }
  const liveEffect: Effect.Effect<{
    readonly isFreeAccount?: boolean | undefined;
    readonly accountLane?: MossAccessLane | undefined;
  } | null> = (
    input.mossPay.getAccountTier
      ? input.mossPay.getAccountTier().pipe(
          Effect.map((tier) => ({
            isFreeAccount: tier.isFreeAccount,
            accountLane: tier.accountLane,
          })),
        )
      : input.mossPay.getQuota().pipe(
          Effect.map((quota) => ({
            isFreeAccount: quota.isFreeAccount,
            accountLane: isMossAccessLane(quota.accountLane) ? quota.accountLane : undefined,
          })),
        )
  ).pipe(
    Effect.timeoutOption(LIVE_ACCOUNT_TIER_LOOKUP_TIMEOUT),
    Effect.map((option) => (Option.isSome(option) ? option.value : null)),
    Effect.catch(() => Effect.succeed(null)),
  );
  return liveEffect.pipe(
    Effect.flatMap((live) => {
      if (!live || typeof live.isFreeAccount !== "boolean") {
        return Effect.succeed(saved);
      }
      const nextContext: MossManagedAccountContext = {
        ...saved,
        isFreeAccount: live.isFreeAccount,
        realm: saved.realm ?? live.accountLane ?? null,
      };
      if (!input.serverSettings) {
        return Effect.succeed(nextContext);
      }
      return syncSavedMossManagedAccountTier(input.serverSettings, live.isFreeAccount).pipe(
        Effect.as(nextContext),
      );
    }),
  );
}

export function resolveServerMossManagedModelSelection(input: {
  readonly modelSelection: ModelSelection | undefined;
  readonly provider: ProviderKind;
  readonly instanceId: string;
  readonly instanceConfig?: unknown;
  readonly settings?: Pick<ServerSettings, "providerInstances"> | undefined;
  readonly accountContext?: MossManagedAccountContext | undefined;
}): ModelSelection | undefined {
  const selection = input.modelSelection;
  if (!selection) return undefined;
  if (!isMossManagedProviderConfig(input.instanceId, input.instanceConfig)) {
    return selection;
  }

  const context =
    input.accountContext ??
    readMossManagedAccountContext({
      instanceConfig: input.instanceConfig,
      settings: input.settings,
    });
  const normalizedRequest =
    input.provider === "claudeAgent" ? normalizeClaudeModelAlias(selection.model) : selection.model;
  const resolvedModel = resolveMossEffectiveModel({
    requestedModel: normalizedRequest,
    lane: context.realm,
    engine: mossAgentEngineForProviderKind(input.provider),
    isFreeAccount: context.isFreeAccount,
    ...(context.enabledModelIds ? { enabledModelIds: context.enabledModelIds } : {}),
  });
  if (!resolvedModel || resolvedModel === selection.model) {
    return selection;
  }
  return {
    ...selection,
    model: resolvedModel,
  } as ModelSelection;
}

export const MOSS_CLAUDE_MANAGED_ROLE_ENV_KEYS = [
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
] as const;

export function resolveClaudeManagedRoleModels(input: {
  readonly realm: MossAccessLane | null | undefined;
  readonly isFreeAccount: boolean;
  readonly enabledModelIds?: ReadonlyArray<string> | undefined;
}): Readonly<Record<(typeof MOSS_CLAUDE_MANAGED_ROLE_ENV_KEYS)[number], string>> | undefined {
  if (!input.isFreeAccount) return undefined;
  const resolveRole = (requestedModel: string | null) =>
    resolveMossEffectiveModel({
      requestedModel,
      lane: input.realm,
      engine: "claude-code",
      isFreeAccount: true,
      ...(input.enabledModelIds ? { enabledModelIds: input.enabledModelIds } : {}),
    });
  const opus = resolveRole("claude-opus-5-5");
  const sonnet = resolveRole("claude-sonnet-5-5");
  const haiku = resolveRole("claude-haiku-4-5");
  if (!opus || !sonnet || !haiku) return undefined;
  return {
    ANTHROPIC_DEFAULT_OPUS_MODEL: opus,
    ANTHROPIC_DEFAULT_SONNET_MODEL: sonnet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: haiku,
  };
}
