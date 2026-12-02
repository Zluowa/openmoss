import {
  isMossModelEnabledOnUpstream,
  MOSS_MANAGED_MODEL_DEFINITIONS,
  MOSS_UPSTREAM_PROVIDERS,
  type MossManagedModelDefinition,
  mossLaneEngineDefaultModel,
} from "./mossRealmCatalog";

export const MANAGED_GATEWAY_TEXT_ENDPOINTS = [
  "/v1/chat/completions",
  "/v1/messages",
  "/v1/responses",
] as const;

export const MANAGED_GATEWAY_AUDIO_ENDPOINT = "/v1/audio/transcriptions" as const;

export type ManagedGatewayTextPath = (typeof MANAGED_GATEWAY_TEXT_ENDPOINTS)[number];
export type ManagedGatewayPath =
  | ManagedGatewayTextPath
  | "/v1/models"
  | typeof MANAGED_GATEWAY_AUDIO_ENDPOINT;
export type ManagedGatewayDocumentationSupport =
  | "protocol_documented"
  | "catalog_only"
  | "unsupported_modality";
export type ManagedGatewayValidationStatus = "live_passed" | "needs_probe" | "blocked";

export interface ManagedGatewayModelRecord {
  readonly id: string;
  readonly family: "codex" | "claude" | "openai-chat" | "deepseek" | "kimi" | "other";
  readonly documentationSupport: ManagedGatewayDocumentationSupport;
  readonly validationStatus: ManagedGatewayValidationStatus;
  readonly endpoints: ReadonlyArray<ManagedGatewayTextPath>;
  readonly source:
    | "openrouter-chat-completions-doc"
    | "openrouter-messages-doc"
    | "openrouter-responses-doc"
    | "openrouter-live-catalog";
}

export interface ManagedGatewayAudioEntitlement {
  readonly id: "whisper-1";
  readonly documentationSupport: "protocol_documented";
  readonly validationStatus: "needs_probe" | "live_passed";
  readonly endpoint: typeof MANAGED_GATEWAY_AUDIO_ENDPOINT;
  readonly source: "openrouter-whisper-doc";
}

function gatewayRecordFamily(
  definition: MossManagedModelDefinition,
): ManagedGatewayModelRecord["family"] {
  if (definition.family === "openai") return "codex";
  if (definition.family === "claude") return "claude";
  if (definition.family === "deepseek") return "deepseek";
  if (definition.family === "kimi") return "kimi";
  return "other";
}

function gatewayRecordEndpoints(
  definition: MossManagedModelDefinition,
): ReadonlyArray<ManagedGatewayTextPath> {
  const endpoints = new Set<ManagedGatewayTextPath>();
  for (const provider of MOSS_UPSTREAM_PROVIDERS) {
    const binding = definition.upstream[provider];
    if (!binding) continue;
    for (const endpoint of binding.endpoints) {
      endpoints.add(endpoint);
    }
  }
  return [...endpoints];
}

/**
 * Canonical managed-gateway capability catalog derived from `MOSS_MANAGED_MODEL_DEFINITIONS`.
 * Setting `enabled: false` on a row marks its record `needs_probe` and switches it off
 * everywhere. The deployable Edge Function keeps a checked mirror at
 * `supabase/functions/moss-model-gateway/modelCatalog.ts`.
 */
export const MANAGED_GATEWAY_MODEL_RECORDS: ReadonlyArray<ManagedGatewayModelRecord> =
  MOSS_MANAGED_MODEL_DEFINITIONS.map((definition) => ({
    id: definition.id,
    family: gatewayRecordFamily(definition),
    documentationSupport: "catalog_only",
    validationStatus: definition.enabled ? "live_passed" : "needs_probe",
    endpoints: gatewayRecordEndpoints(definition),
    source: "openrouter-live-catalog",
  }));

export const MANAGED_GATEWAY_AUDIO_ENTITLEMENT: ManagedGatewayAudioEntitlement = {
  id: "whisper-1",
  documentationSupport: "protocol_documented",
  validationStatus: "live_passed",
  endpoint: MANAGED_GATEWAY_AUDIO_ENDPOINT,
  source: "openrouter-whisper-doc",
};

const MANAGED_GATEWAY_MODEL_RECORD_BY_ID: ReadonlyMap<string, ManagedGatewayModelRecord> = new Map(
  MANAGED_GATEWAY_MODEL_RECORDS.map((record) => [record.id, record] as const),
);

export function getManagedGatewayModelRecord(model: string): ManagedGatewayModelRecord | null {
  return MANAGED_GATEWAY_MODEL_RECORD_BY_ID.get(model) ?? null;
}

export function isManagedGatewayModelEnabledForPath(
  model: string,
  path: ManagedGatewayPath,
): boolean {
  if (path === MANAGED_GATEWAY_AUDIO_ENDPOINT) return false;
  if (path === "/v1/models") {
    return getManagedGatewayModelRecord(model)?.validationStatus === "live_passed";
  }
  const record = getManagedGatewayModelRecord(model);
  return Boolean(record?.validationStatus === "live_passed" && record.endpoints.includes(path));
}

export const MOSS_SOURCE_MODEL_IDS: ReadonlyArray<string> = MOSS_MANAGED_MODEL_DEFINITIONS.filter(
  (definition) => definition.enabled && definition.family !== "claude",
).map((definition) => definition.id);

export const MOSS_CODEX_RESPONSES_MODEL_IDS: ReadonlyArray<string> = MOSS_SOURCE_MODEL_IDS.filter(
  (model) =>
    MOSS_UPSTREAM_PROVIDERS.some(
      (provider) =>
        isMossModelEnabledOnUpstream(model, provider, "/v1/responses") ||
        isMossModelEnabledOnUpstream(model, provider, "/v1/chat/completions"),
    ),
);

export function isManagedGatewayAudioModelEnabled(model: string): boolean {
  return (
    model === MANAGED_GATEWAY_AUDIO_ENTITLEMENT.id &&
    MANAGED_GATEWAY_AUDIO_ENTITLEMENT.validationStatus === "live_passed"
  );
}

export function filterManagedGatewayModelsForPath(
  models: readonly string[] | undefined,
  path: ManagedGatewayPath,
): ReadonlyArray<string> {
  return (models ?? []).filter((model) => isManagedGatewayModelEnabledForPath(model, path));
}

export const MANAGED_GATEWAY_CODEX_ENABLED_MODELS = MOSS_CODEX_RESPONSES_MODEL_IDS;

export const MANAGED_GATEWAY_CLAUDE_ENABLED_MODELS = MANAGED_GATEWAY_MODEL_RECORDS.filter(
  (record) =>
    record.family === "claude" &&
    record.validationStatus === "live_passed" &&
    record.endpoints.includes("/v1/messages"),
).map((record) => record.id);

function enabledChatModelIdsForFamily(
  family: "deepseek" | "kimi" | "glm" | "qwen" | "minimax",
): ReadonlyArray<string> {
  return MOSS_MANAGED_MODEL_DEFINITIONS.filter(
    (definition) =>
      definition.enabled &&
      definition.family === family &&
      MOSS_UPSTREAM_PROVIDERS.some((provider) =>
        isMossModelEnabledOnUpstream(definition.id, provider, "/v1/chat/completions"),
      ),
  ).map((definition) => definition.id);
}

export const MANAGED_GATEWAY_DEEPSEEK_CHAT_ENABLED_MODEL_IDS =
  enabledChatModelIdsForFamily("deepseek");

export const MANAGED_GATEWAY_KIMI_CHAT_ENABLED_MODEL_IDS = enabledChatModelIdsForFamily("kimi");

const MANAGED_GATEWAY_OPENCODE_CHAT_MODEL_IDS: ReadonlyArray<string> = MOSS_SOURCE_MODEL_IDS.filter(
  (model) =>
    MOSS_UPSTREAM_PROVIDERS.some((provider) =>
      isMossModelEnabledOnUpstream(model, provider, "/v1/chat/completions"),
    ),
);

export const MANAGED_GATEWAY_OPENCODE_ENABLED_MODELS = MANAGED_GATEWAY_OPENCODE_CHAT_MODEL_IDS.map(
  (model) => `moss/${model}`,
);

export const MANAGED_GATEWAY_CODEX_DEFAULT_MODEL = mossLaneEngineDefaultModel("global", "codex");

export const MANAGED_GATEWAY_CLAUDE_DEFAULT_MODEL = mossLaneEngineDefaultModel(
  "global",
  "claude-code",
);

const MANAGED_GATEWAY_OPENCODE_DEFAULT_BARE = mossLaneEngineDefaultModel("global", "opencode");

export const MANAGED_GATEWAY_OPENCODE_DEFAULT_MODEL = MANAGED_GATEWAY_OPENCODE_DEFAULT_BARE
  ? `moss/${MANAGED_GATEWAY_OPENCODE_DEFAULT_BARE}`
  : null;
