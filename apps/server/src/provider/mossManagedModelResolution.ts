import type { ModelSelection, ProviderKind, ServerSettings } from "@moss/contracts";
import {
  getMossManagedModelDefinition,
  isMossAccessLane,
  isMossManagedInstanceId,
  resolveMossEffectiveModel,
  resolveMossModelReplacement,
  type MossAccessLane,
  type MossAgentEngine,
} from "@moss/shared/mossRealmCatalog";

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

export function readMossManagedAccountContext(input: {
  readonly instanceConfig?: unknown;
  readonly settings?: Pick<ServerSettings, "providerInstances"> | undefined;
}): {
  readonly realm: MossAccessLane | null;
  readonly isFreeAccount: boolean;
  readonly enabledModelIds: ReadonlyArray<string> | undefined;
} {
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

export function resolveServerMossManagedModelSelection(input: {
  readonly modelSelection: ModelSelection | undefined;
  readonly provider: ProviderKind;
  readonly instanceId: string;
  readonly instanceConfig?: unknown;
  readonly settings?: Pick<ServerSettings, "providerInstances"> | undefined;
}): ModelSelection | undefined {
  const selection = input.modelSelection;
  if (!selection) return undefined;
  const own = asRecord(input.instanceConfig);
  if (!isMossManagedInstanceId(input.instanceId) && own?.managed !== true) {
    return selection;
  }

  const context = readMossManagedAccountContext({
    instanceConfig: input.instanceConfig,
    settings: input.settings,
  });
  const normalizedRequest =
    input.provider === "claudeAgent"
      ? normalizeClaudeModelAlias(selection.model)
      : selection.model;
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
  "CLAUDE_CODE_SUBAGENT_MODEL",
] as const;

export function resolveClaudeManagedRoleModels(input: {
  readonly realm: MossAccessLane | null | undefined;
  readonly isFreeAccount: boolean;
  readonly enabledModelIds?: ReadonlyArray<string> | undefined;
}): Readonly<Record<(typeof MOSS_CLAUDE_MANAGED_ROLE_ENV_KEYS)[number], string>> | undefined {
  const resolveRole = (requestedModel: string | null) =>
    resolveMossEffectiveModel({
      requestedModel,
      lane: input.realm,
      engine: "claude-code",
      isFreeAccount: input.isFreeAccount,
      ...(input.enabledModelIds ? { enabledModelIds: input.enabledModelIds } : {}),
    });
  const opus = resolveRole("claude-opus-5-5");
  const sonnet = resolveRole("claude-sonnet-5-5");
  const haiku = resolveRole("claude-haiku-4-5");
  const subagent = resolveRole(null);
  if (!opus || !sonnet || !haiku || !subagent) return undefined;
  return {
    ANTHROPIC_DEFAULT_OPUS_MODEL: opus,
    ANTHROPIC_DEFAULT_SONNET_MODEL: sonnet,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: haiku,
    CLAUDE_CODE_SUBAGENT_MODEL: subagent,
  };
}
