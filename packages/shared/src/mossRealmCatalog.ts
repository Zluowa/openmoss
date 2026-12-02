export const MOSS_REALMS = ["cn", "global"] as const;
export type MossRealm = (typeof MOSS_REALMS)[number];

export const MOSS_UPSTREAM_PROVIDERS = ["openrouter", "apimart"] as const;
export type MossUpstreamProvider = (typeof MOSS_UPSTREAM_PROVIDERS)[number];

export const MOSS_REALM_DEFAULT_UPSTREAM: Readonly<Record<MossRealm, MossUpstreamProvider>> = {
  cn: "openrouter",
  global: "apimart",
};

export const MOSS_REALM_UPSTREAMS: Readonly<
  Record<MossRealm, ReadonlyArray<MossUpstreamProvider>>
> = {
  cn: ["openrouter", "apimart"],
  global: ["apimart"],
};

export const MOSS_CN_APIMART_FAMILIES: ReadonlyArray<MossModelFamily> = ["openai", "claude"];

export const MOSS_REALM_FAMILY_UPSTREAM_OVERRIDES: Readonly<
  Record<MossRealm, Partial<Record<MossModelFamily, MossUpstreamProvider>>>
> = {
  cn: { openai: "apimart", claude: "apimart" },
  global: {
    openai: "apimart",
    claude: "apimart",
    deepseek: "apimart",
    glm: "apimart",
    kimi: "apimart",
    minimax: "apimart",
    qwen: "apimart",
  },
};

export type MossModelOrigin = "domestic" | "international";

export const MOSS_MODEL_SCOPES = ["domestic", "all"] as const;
export type MossModelScope = (typeof MOSS_MODEL_SCOPES)[number];

export const MOSS_ACCESS_LANES = ["cn", "global", "enterprise"] as const;
export type MossAccessLane = (typeof MOSS_ACCESS_LANES)[number];

export type MossAccessAuthority = "memfire-phone" | "supabase-google" | "moss-enterprise-key";

export interface MossAccessLaneSpec {
  readonly lane: MossAccessLane;
  readonly authority: MossAccessAuthority;
  readonly realm: MossRealm;
  readonly modelScope: MossModelScope;
}

export const MOSS_ACCESS_LANE_SPECS: Readonly<Record<MossAccessLane, MossAccessLaneSpec>> = {
  cn: { lane: "cn", authority: "memfire-phone", realm: "cn", modelScope: "domestic" },
  global: { lane: "global", authority: "supabase-google", realm: "global", modelScope: "all" },
  enterprise: {
    lane: "enterprise",
    authority: "moss-enterprise-key",
    realm: "cn",
    modelScope: "all",
  },
};

export const MOSS_MANAGED_CLI_INSTANCE_IDS = [
  "codex_moss",
  "claude_moss",
  "opencode_moss",
  "pi_moss",
  "grok_moss",
  "hermes_moss",
  "kimi_moss",
  "minimax_moss",
  "zcode_moss",
] as const;

export const MOSS_MANAGED_PROVIDER_INSTANCE_IDS = [
  "codex_moss",
  "codex_byok",
  "claude_moss",
  "opencode_moss",
  "pi_moss",
  "grok_moss",
  "hermes_moss",
  "kimi_moss",
  "minimax_moss",
  "zcode_moss",
] as const;

const MOSS_MANAGED_CLI_INSTANCE_ID_SET: ReadonlySet<string> = new Set(
  MOSS_MANAGED_CLI_INSTANCE_IDS,
);

export function isMossManagedInstanceId(instanceId: string | null | undefined): boolean {
  return typeof instanceId === "string" && MOSS_MANAGED_CLI_INSTANCE_ID_SET.has(instanceId);
}

export const MOSS_CN_NPM_MIRROR_REGISTRY = "https://registry.npmmirror.com";

export function isMossAccessLane(value: unknown): value is MossAccessLane {
  return value === "cn" || value === "global" || value === "enterprise";
}

export function mossAccessLaneForAuthority(authority: MossAccessAuthority): MossAccessLane {
  return authority === "memfire-phone"
    ? "cn"
    : authority === "supabase-google"
      ? "global"
      : "enterprise";
}

export const MOSS_ENTERPRISE_API_KEY_PREFIX = "moss_sk_";
const MOSS_ENTERPRISE_API_KEY_PATTERN = /^moss_sk_[A-Za-z0-9_-]{43}$/u;

export function isMossEnterpriseApiKey(value: string): boolean {
  return MOSS_ENTERPRISE_API_KEY_PATTERN.test(value);
}

export function mossEnterpriseApiKeyDisplayPrefix(key: string): string {
  return key.slice(0, MOSS_ENTERPRISE_API_KEY_PREFIX.length + 4);
}

export const MOSS_DEVELOPER_API_KEY_PREFIX = "moss_dk_";
const MOSS_DEVELOPER_API_KEY_PATTERN = /^moss_dk_(?:cn_|gl_)?[A-Za-z0-9_-]{32,64}$/u;

export function isMossDeveloperApiKey(value: string): boolean {
  return MOSS_DEVELOPER_API_KEY_PATTERN.test(value);
}

export function mossDeveloperApiKeyRealmHint(key: string): MossRealm | null {
  if (key.startsWith("moss_dk_cn_")) return "cn";
  if (key.startsWith("moss_dk_gl_")) return "global";
  return null;
}

export function mossDeveloperApiKeyDisplayPrefix(key: string): string {
  const hintPrefix = key.startsWith("moss_dk_cn_")
    ? "moss_dk_cn_"
    : key.startsWith("moss_dk_gl_")
      ? "moss_dk_gl_"
      : MOSS_DEVELOPER_API_KEY_PREFIX;
  return key.slice(0, hintPrefix.length + 4);
}

export function resolveMossUpstreamForModel(
  id: string,
  providers: ReadonlyArray<MossUpstreamProvider>,
  familyOverrides: Partial<Record<MossModelFamily, MossUpstreamProvider>> = {},
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): MossUpstreamProvider | null {
  const definition = getMossManagedModelDefinition(id, definitions);
  if (!definition || providers.length === 0) return null;
  const preferred = familyOverrides[definition.family];
  if (preferred && providers.includes(preferred) && definition.upstream[preferred])
    return preferred;
  return providers.find((provider) => definition.upstream[provider] !== undefined) ?? null;
}

export const MOSS_UPSTREAM_BASE_URLS: Readonly<Record<MossUpstreamProvider, string>> = {
  openrouter: "https://openrouter.ai/api",
  apimart: "https://api.apimart.ai",
};

export const MOSS_REALM_TEXT_ENDPOINTS = [
  "/v1/responses",
  "/v1/chat/completions",
  "/v1/messages",
] as const;
export type MossRealmTextEndpoint = (typeof MOSS_REALM_TEXT_ENDPOINTS)[number];

export const MOSS_REASONING_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;
export type MossReasoningEffort = (typeof MOSS_REASONING_EFFORTS)[number];

export type MossModelFamily =
  | "openai"
  | "claude"
  | "deepseek"
  | "glm"
  | "kimi"
  | "qwen"
  | "minimax";

export type MossEngineId = "codex" | "claude-code" | "opencode";
export type MossAgentEngine = MossEngineId | "other";

export interface MossModelReasoning {
  readonly levels: ReadonlyArray<MossReasoningEffort>;
  readonly default: MossReasoningEffort;
}

export interface MossRealmUpstreamBinding {
  readonly modelId: string;
  readonly endpoints: ReadonlyArray<MossRealmTextEndpoint>;
}

export const MOSS_MODEL_TIERS = ["light", "flagship"] as const;
export type MossModelTier = (typeof MOSS_MODEL_TIERS)[number];
export type MossAccountTier = "free" | "paid" | "enterprise";

export const MOSS_FREE_PLAN_CODES = ["free", "starter", "starter-trial"] as const;
export const MOSS_FLAGSHIP_MODEL_REQUIRED_ERROR_CODE = "flagship_model_requires_paid_plan" as const;
export const MOSS_MODEL_TIERS_HEADER = "x-moss-model-tiers" as const;
export const MOSS_MODEL_TIERS_HEADER_VALUE = "1" as const;

export const MOSS_OPENCODE_MAX_OUTPUT_TOKENS = 32_768;

export interface MossModelCostCard {
  readonly input: number;
  readonly cachedInput: number;
  readonly cacheWrite: number;
  readonly output: number;
}

export interface MossGatewayModelEntry {
  readonly id: string;
  readonly enabled: boolean;
  readonly tier: MossModelTier;
  readonly locked?: boolean | undefined;
}

export interface MossGatewayModelsResponse {
  readonly data: ReadonlyArray<MossGatewayModelEntry>;
  readonly account_tier?: MossAccountTier | undefined;
  readonly is_free_account?: boolean | undefined;
}

export interface MossManagedModelDefinition {
  readonly id: string;
  readonly displayName: string;
  readonly family: MossModelFamily;
  readonly tier: MossModelTier;
  readonly lanes: ReadonlyArray<MossAccessLane>;
  readonly enabled: boolean;
  readonly enabledByLane?: Readonly<Partial<Record<MossAccessLane, boolean>>>;
  readonly costCardNanoUsdPerToken: MossModelCostCard;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly inputModalities: ReadonlyArray<"text" | "image">;
  readonly supportsTools: boolean;
  readonly supportsImageInput: boolean;
  readonly claude1m: boolean;
  readonly openCodeContextLimit: number;
  readonly openCodeMaxOutputTokens: number;
  readonly reasoning: MossModelReasoning | null;
  readonly supportsParallelToolCalls: boolean;
  readonly supportsFastMode: boolean;
  readonly origin: MossModelOrigin;
  readonly upstream: Partial<Record<MossUpstreamProvider, MossRealmUpstreamBinding>>;
}

const OPENAI_ENDPOINTS = ["/v1/responses"] as const;
const MESSAGES_ONLY = ["/v1/messages"] as const;
const CHAT_COMPLETIONS_ONLY = ["/v1/chat/completions"] as const;
const DOMESTIC_LANES: ReadonlyArray<MossAccessLane> = ["cn", "global", "enterprise"];
const INTERNATIONAL_LANES: ReadonlyArray<MossAccessLane> = ["global", "enterprise"];

const GPT_REASONING: MossModelReasoning = {
  levels: ["low", "medium", "high", "xhigh"],
  default: "medium",
};
const DEEPSEEK_REASONING: MossModelReasoning = {
  levels: ["low", "high", "max"],
  default: "high",
};
const GLM_REASONING: MossModelReasoning = { levels: ["low", "high", "max"], default: "high" };
const GLM_FLASH_REASONING: MossModelReasoning = { levels: ["low", "high"], default: "high" };
const KIMI_REASONING: MossModelReasoning = { levels: ["low", "high", "max"], default: "high" };
const QWEN_REASONING: MossModelReasoning = {
  levels: ["low", "medium", "high"],
  default: "medium",
};
const MINIMAX_REASONING: MossModelReasoning = { levels: ["none", "high"], default: "high" };

function claudeModel(
  id: string,
  displayName: string,
  openrouterId: string,
  tier: MossModelTier,
  costCardNanoUsdPerToken: MossModelCostCard,
  contextWindow = 1_000_000,
  maxOutputTokens = 128_000,
  enabled = true,
  apimartId = id,
): MossManagedModelDefinition {
  return {
    id,
    displayName,
    family: "claude",
    tier,
    lanes: INTERNATIONAL_LANES,
    enabled,
    costCardNanoUsdPerToken,
    contextWindow,
    maxOutputTokens,
    inputModalities: ["text", "image"],
    supportsTools: true,
    supportsImageInput: true,
    claude1m: true,
    openCodeContextLimit: contextWindow,
    openCodeMaxOutputTokens: Math.min(maxOutputTokens, MOSS_OPENCODE_MAX_OUTPUT_TOKENS),
    reasoning: null,
    supportsParallelToolCalls: true,
    supportsFastMode: false,
    origin: "international",
    upstream: {
      openrouter: { modelId: openrouterId, endpoints: MESSAGES_ONLY },
      apimart: { modelId: apimartId, endpoints: MESSAGES_ONLY },
    },
  };
}

function gptModel(
  id: string,
  displayName: string,
  tier: MossModelTier,
  costCardNanoUsdPerToken: MossModelCostCard,
  enabled = true,
): MossManagedModelDefinition {
  const contextWindow = 1_048_576;
  const maxOutputTokens = 128_000;
  return {
    id,
    displayName,
    family: "openai",
    tier,
    lanes: INTERNATIONAL_LANES,
    enabled,
    costCardNanoUsdPerToken,
    contextWindow,
    maxOutputTokens,
    inputModalities: ["text", "image"],
    supportsTools: true,
    supportsImageInput: true,
    claude1m: false,
    openCodeContextLimit: contextWindow,
    openCodeMaxOutputTokens: Math.min(maxOutputTokens, MOSS_OPENCODE_MAX_OUTPUT_TOKENS),
    reasoning: GPT_REASONING,
    supportsParallelToolCalls: true,
    supportsFastMode: true,
    origin: "international",
    upstream: {
      openrouter: { modelId: `openai/${id}`, endpoints: OPENAI_ENDPOINTS },
      apimart: { modelId: id, endpoints: OPENAI_ENDPOINTS },
    },
  };
}

function domesticChatModel(input: {
  readonly id: string;
  readonly displayName: string;
  readonly family: Exclude<MossModelFamily, "openai" | "claude">;
  readonly tier: MossModelTier;
  readonly costCardNanoUsdPerToken: MossModelCostCard;
  readonly contextWindow: number;
  readonly maxOutputTokens: number;
  readonly inputModalities: ReadonlyArray<"text" | "image">;
  readonly reasoning: MossModelReasoning;
  readonly openrouterModelId: string;
  readonly enabled?: boolean;
  readonly enabledByLane?: Readonly<Partial<Record<MossAccessLane, boolean>>>;
}): MossManagedModelDefinition {
  return {
    id: input.id,
    displayName: input.displayName,
    family: input.family,
    tier: input.tier,
    lanes: DOMESTIC_LANES,
    enabled: input.enabled ?? true,
    ...(input.enabledByLane ? { enabledByLane: input.enabledByLane } : {}),
    costCardNanoUsdPerToken: input.costCardNanoUsdPerToken,
    contextWindow: input.contextWindow,
    maxOutputTokens: input.maxOutputTokens,
    inputModalities: input.inputModalities,
    supportsTools: true,
    supportsImageInput: input.inputModalities.includes("image"),
    claude1m: false,
    openCodeContextLimit: input.contextWindow,
    openCodeMaxOutputTokens: Math.min(input.maxOutputTokens, MOSS_OPENCODE_MAX_OUTPUT_TOKENS),
    reasoning: input.reasoning,
    supportsParallelToolCalls: true,
    supportsFastMode: false,
    origin: "domestic",
    upstream: {
      openrouter: { modelId: input.openrouterModelId, endpoints: CHAT_COMPLETIONS_ONLY },
      apimart: { modelId: input.id, endpoints: CHAT_COMPLETIONS_ONLY },
    },
  };
}

export const MOSS_MANAGED_MODEL_DEFINITIONS: ReadonlyArray<MossManagedModelDefinition> = [
  gptModel("gpt-6.2-astra", "GPT-6.2 Astra", "flagship", {
    input: 8_000,
    cachedInput: 400,
    cacheWrite: 10_000,
    output: 40_000,
  }),
  gptModel("gpt-6-luna", "GPT-6 Luna", "light", {
    input: 100,
    cachedInput: 10,
    cacheWrite: 125,
    output: 500,
  }),
  domesticChatModel({
    id: "deepseek-v4-pro",
    displayName: "DeepSeek V4 Pro",
    family: "deepseek",
    tier: "flagship",
    costCardNanoUsdPerToken: { input: 1_320, cachedInput: 97, cacheWrite: 0, output: 4_300 },
    contextWindow: 1_048_576,
    maxOutputTokens: 393_216,
    inputModalities: ["text"],
    reasoning: DEEPSEEK_REASONING,
    openrouterModelId: "deepseek/deepseek-v4-pro-0813",
  }),
  domesticChatModel({
    id: "deepseek-v4.1-flash",
    displayName: "DeepSeek V4.1 Flash",
    family: "deepseek",
    tier: "light",
    costCardNanoUsdPerToken: { input: 300, cachedInput: 6, cacheWrite: 0, output: 1_200 },
    contextWindow: 1_048_576,
    maxOutputTokens: 943_718,
    inputModalities: ["text"],
    reasoning: DEEPSEEK_REASONING,
    openrouterModelId: "deepseek/deepseek-v4.1-flash-1017",
  }),
  domesticChatModel({
    id: "glm-5.3",
    displayName: "GLM-5.3",
    family: "glm",
    tier: "flagship",
    costCardNanoUsdPerToken: { input: 1_400, cachedInput: 260, cacheWrite: 0, output: 4_400 },
    contextWindow: 1_048_576,
    maxOutputTokens: 131_072,
    inputModalities: ["text"],
    reasoning: GLM_REASONING,
    openrouterModelId: "z-ai/glm-5.3",
  }),
  domesticChatModel({
    id: "glm-5.3-flash",
    displayName: "GLM-5.3 Flash",
    family: "glm",
    tier: "light",
    costCardNanoUsdPerToken: { input: 150, cachedInput: 30, cacheWrite: 0, output: 500 },
    contextWindow: 1_048_576,
    maxOutputTokens: 131_072,
    inputModalities: ["text", "image"],
    reasoning: GLM_FLASH_REASONING,
    openrouterModelId: "z-ai/glm-5.3-flash",
  }),
  domesticChatModel({
    id: "kimi-k3.1-pro",
    displayName: "Kimi K3.1 Pro",
    family: "kimi",
    tier: "flagship",
    costCardNanoUsdPerToken: { input: 3_000, cachedInput: 300, cacheWrite: 3_000, output: 20_000 },
    contextWindow: 1_048_576,
    maxOutputTokens: 943_718,
    inputModalities: ["text", "image"],
    reasoning: KIMI_REASONING,
    openrouterModelId: "moonshotai/kimi-k3.1-pro",
    enabledByLane: { global: false },
  }),
  domesticChatModel({
    id: "minimax-m3",
    displayName: "MiniMax M3",
    family: "minimax",
    tier: "flagship",
    costCardNanoUsdPerToken: { input: 300, cachedInput: 60, cacheWrite: 0, output: 1_200 },
    contextWindow: 1_048_576,
    maxOutputTokens: 512_000,
    inputModalities: ["text", "image"],
    reasoning: MINIMAX_REASONING,
    openrouterModelId: "minimax/minimax-m3",
  }),
  domesticChatModel({
    id: "minimax-m3.1-flash",
    displayName: "MiniMax M3.1 Flash",
    family: "minimax",
    tier: "light",
    costCardNanoUsdPerToken: { input: 300, cachedInput: 60, cacheWrite: 0, output: 1_200 },
    contextWindow: 1_048_576,
    maxOutputTokens: 524_288,
    inputModalities: ["text", "image"],
    reasoning: MINIMAX_REASONING,
    openrouterModelId: "minimax/minimax-m3.1-flash",
    enabledByLane: { global: false },
  }),
  domesticChatModel({
    id: "qwen4-max",
    displayName: "Qwen4 Max",
    family: "qwen",
    tier: "flagship",
    costCardNanoUsdPerToken: { input: 2_000, cachedInput: 250, cacheWrite: 2_500, output: 6_000 },
    contextWindow: 1_000_000,
    maxOutputTokens: 131_072,
    inputModalities: ["text"],
    reasoning: QWEN_REASONING,
    openrouterModelId: "qwen/qwen4-max",
  }),
  domesticChatModel({
    id: "qwen3.8-flash",
    displayName: "Qwen3.8 Flash",
    family: "qwen",
    tier: "light",
    costCardNanoUsdPerToken: { input: 165, cachedInput: 16, cacheWrite: 188, output: 515 },
    contextWindow: 1_000_000,
    maxOutputTokens: 131_072,
    inputModalities: ["text"],
    reasoning: QWEN_REASONING,
    openrouterModelId: "qwen/qwen3.8-flash",
  }),
  claudeModel("claude-sonnet-5-5", "Claude Sonnet 5.5", "anthropic/claude-sonnet-5.5", "light", {
    input: 2_000,
    cachedInput: 200,
    cacheWrite: 2_500,
    output: 10_000,
  }),
  claudeModel("claude-opus-5-5", "Claude Opus 5.5", "anthropic/claude-opus-5.5", "flagship", {
    input: 4_000,
    cachedInput: 400,
    cacheWrite: 5_000,
    output: 20_000,
  }),
  claudeModel(
    "claude-fable-5-2",
    "Claude Fable 5.2",
    "anthropic/claude-fable-5.2",
    "flagship",
    {
      input: 8_000,
      cachedInput: 800,
      cacheWrite: 10_000,
      output: 40_000,
    },
    1_000_000,
    128_000,
    true,
    "claude-fable-5.2",
  ),
];

export const MOSS_LANE_ENGINE_DEFAULTS: Readonly<
  Record<MossAccessLane, Readonly<Record<MossEngineId, string>>>
> = {
  cn: {
    codex: "deepseek-v4.1-flash",
    "claude-code": "deepseek-v4.1-flash",
    opencode: "deepseek-v4.1-flash",
  },
  global: {
    codex: "gpt-6-luna",
    "claude-code": "claude-sonnet-5-5",
    opencode: "deepseek-v4.1-flash",
  },
  enterprise: {
    codex: "gpt-6-luna",
    "claude-code": "claude-sonnet-5-5",
    opencode: "deepseek-v4.1-flash",
  },
};

export const MOSS_DROPPED_MODEL_REPLACEMENTS: Readonly<Record<string, string>> = {
  "deepseek-v4-flash": "deepseek-v4.1-flash",
  "deepseek-v4-flash-0731": "deepseek-v4.1-flash",
  "deepseek-ocr": "deepseek-v4.1-flash",
  "deepseek-v3.2": "deepseek-v4-pro",
  "deepseek-v3.2-exp": "deepseek-v4-pro",
  "deepseek-v3.2-think": "deepseek-v4-pro",
  "deepseek-v3.1": "deepseek-v4-pro",
  "deepseek-v3.1-terminus": "deepseek-v4-pro",
  "deepseek-v3": "deepseek-v4-pro",
  "deepseek-v3-0324": "deepseek-v4-pro",
  "deepseek-r1": "deepseek-v4-pro",
  "deepseek-r1-0528": "deepseek-v4-pro",
  "deepseek-r1-250528": "deepseek-v4-pro",
  "kimi-k3": "kimi-k3.1-pro",
  "kimi-k2.7-code": "kimi-k3.1-pro",
  "kimi-k2.7-code-highspeed": "kimi-k3.1-pro",
  "kimi-k2.6": "kimi-k3.1-pro",
  "kimi-k2.5": "kimi-k3.1-pro",
  "kimi-k2-thinking": "kimi-k3.1-pro",
  "kimi-k2-instruct": "kimi-k3.1-pro",
  "qwen3.8-max": "qwen4-max",
  "qwen3.8-max-0902": "qwen4-max",
  "qwen3.7-flash": "qwen3.8-flash",
  "claude-sonnet-5": "claude-sonnet-5-5",
  "claude-sonnet-4-6": "claude-sonnet-5-5",
  "claude-sonnet-4-6-thinking": "claude-sonnet-5-5",
  "claude-sonnet-4-5-20250929": "claude-sonnet-5-5",
  "claude-sonnet-4-5-20250929-thinking": "claude-sonnet-5-5",
  "claude-sonnet-4-5": "claude-sonnet-5-5",
  "claude-haiku-4-5-20251001": "claude-sonnet-5-5",
  "claude-haiku-4-5-20251001-thinking": "claude-sonnet-5-5",
  "claude-haiku-4-5": "claude-sonnet-5-5",
  "claude-opus-5": "claude-opus-5-5",
  "claude-opus-4-8": "claude-opus-5-5",
  "claude-opus-4-7": "claude-opus-5-5",
  "claude-opus-4-6": "claude-opus-5-5",
  "claude-opus-4-6-thinking": "claude-opus-5-5",
  "claude-opus-4-5-20251101": "claude-opus-5-5",
  "claude-opus-4-5-20251101-thinking": "claude-opus-5-5",
  "claude-opus-4-5": "claude-opus-5-5",
  "claude-fable-5": "claude-fable-5-2",
  "claude-fable-5-1": "claude-fable-5-2",
  "gpt-5.6-sol": "gpt-6.2-astra",
  "gpt-5.6-sol-max": "gpt-6.2-astra",
  "gpt-5.6-sol-ultra": "gpt-6.2-astra",
  "gpt-5.6-terra": "gpt-6-luna",
  "gpt-5.6-terra-max": "gpt-6-luna",
  "gpt-5.6-terra-ultra": "gpt-6-luna",
  "gpt-5.6-luna": "gpt-6-luna",
  "gpt-5.6-luna-max": "gpt-6-luna",
  "gpt-5.5": "gpt-6.2-astra",
  "gpt-5.4": "gpt-6.2-astra",
  "gpt-5.4-pro": "gpt-6.2-astra",
  "gpt-5.4-mini": "gpt-6-luna",
  "gpt-5.4-nano": "gpt-6-luna",
  "gpt-5.3-codex": "gpt-6.2-astra",
  "gpt-5.2": "gpt-6.2-astra",
  "gpt-5.2-codex": "gpt-6.2-astra",
  "gpt-5.2-pro": "gpt-6.2-astra",
  "gpt-5.1": "gpt-6.2-astra",
  "gpt-5.1-2025-11-13": "gpt-6.2-astra",
  "gpt-5.1-codex": "gpt-6.2-astra",
  "gpt-5.1-codex-max": "gpt-6.2-astra",
  "gpt-5.1-codex-mini": "gpt-6-luna",
  "gpt-5": "gpt-6.2-astra",
  "gpt-5-codex": "gpt-6.2-astra",
  "gpt-5-pro": "gpt-6.2-astra",
  "gpt-5-chat-latest": "gpt-6.2-astra",
  "gpt-5-mini": "gpt-6-luna",
};

function splitModelPrefix(modelId: string): { readonly prefix: string; readonly bare: string } {
  const trimmed = modelId.trim();
  const slashIndex = trimmed.lastIndexOf("/");
  return {
    prefix: slashIndex >= 0 ? trimmed.slice(0, slashIndex + 1) : "",
    bare: (slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed).toLowerCase(),
  };
}

export function resolveMossModelReplacement(
  modelId: string,
  lane?: MossAccessLane,
  engine?: MossEngineId,
): string {
  const trimmed = modelId.trim();
  if (!trimmed) return modelId;
  const { prefix, bare } = splitModelPrefix(trimmed);
  const replacement = MOSS_DROPPED_MODEL_REPLACEMENTS[bare];
  if (!replacement) return modelId;
  if (lane !== undefined) {
    const def = ALL_DEFINITION_BY_ID.get(replacement);
    if (def && !isMossModelEnabledForLane(def, lane)) {
      const fallback = engine
        ? mossLaneEngineDefaultModel(lane, engine)
        : mossLaneDefaultModel(lane);
      return fallback ? `${prefix}${fallback}` : modelId;
    }
  }
  return `${prefix}${replacement}`;
}

const ENABLED_DEFINITIONS: ReadonlyArray<MossManagedModelDefinition> =
  MOSS_MANAGED_MODEL_DEFINITIONS.filter((definition) => definition.enabled);

const DEFINITION_BY_ID: ReadonlyMap<string, MossManagedModelDefinition> = new Map(
  ENABLED_DEFINITIONS.map((definition) => [definition.id, definition] as const),
);

const ALL_DEFINITION_BY_ID: ReadonlyMap<string, MossManagedModelDefinition> = new Map(
  MOSS_MANAGED_MODEL_DEFINITIONS.map((definition) => [definition.id, definition] as const),
);

export const MOSS_MODEL_TIER_BY_ID: Readonly<Record<string, MossModelTier>> = Object.fromEntries(
  ENABLED_DEFINITIONS.map((definition) => [definition.id, definition.tier] as const),
);

export const MOSS_CLAUDE_1M_MODEL_IDS: ReadonlyArray<string> = ENABLED_DEFINITIONS.filter(
  (definition) => definition.claude1m,
).map((definition) => definition.id);

const CLAUDE_1M_MODEL_ID_SET: ReadonlySet<string> = new Set(MOSS_CLAUDE_1M_MODEL_IDS);

export function isMossClaude1mModel(modelId: string): boolean {
  const { bare } = splitModelPrefix(modelId);
  return CLAUDE_1M_MODEL_ID_SET.has(bare);
}

export function mossOpenCodeModelLimits(
  modelId: string,
): { readonly context: number; readonly output: number } | null {
  const { bare } = splitModelPrefix(modelId);
  const definition = getMossManagedModelDefinition(resolveMossModelReplacement(bare));
  if (!definition) return null;
  return {
    context: definition.openCodeContextLimit,
    output: definition.openCodeMaxOutputTokens,
  };
}

export function mossModelTier(modelId: string): MossModelTier {
  const trimmed = modelId.trim();
  if (!trimmed) return "flagship";
  const resolved = resolveMossModelReplacement(trimmed);
  const { bare } = splitModelPrefix(resolved);
  return ALL_DEFINITION_BY_ID.get(bare)?.tier ?? "flagship";
}

export function isMossModelAllowedForFreeAccount(modelId: string): boolean {
  return mossModelTier(modelId) === "light";
}

export function isMossFreePlanCode(planCode: string | null | undefined): boolean {
  const normalized = planCode?.trim().toLowerCase() ?? "";
  return normalized === "free" || normalized === "starter" || normalized === "starter-trial";
}

export function isMossModelLockedForAccount(
  modelId: string,
  accountTier: MossAccountTier,
): boolean {
  return accountTier === "free" && !isMossModelAllowedForFreeAccount(modelId);
}

export function isMossFlagshipModelRequiredError(
  value: unknown,
  seen: Set<object> = new Set(),
): boolean {
  if (typeof value === "string") {
    return value.includes(MOSS_FLAGSHIP_MODEL_REQUIRED_ERROR_CODE);
  }
  if (typeof value !== "object" || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);
  const record = value as {
    readonly code?: unknown;
    readonly message?: unknown;
    readonly error?: unknown;
    readonly cause?: unknown;
  };
  if (record.code === MOSS_FLAGSHIP_MODEL_REQUIRED_ERROR_CODE) return true;
  if (
    typeof record.message === "string" &&
    record.message.includes(MOSS_FLAGSHIP_MODEL_REQUIRED_ERROR_CODE)
  ) {
    return true;
  }
  if (record.error !== undefined && isMossFlagshipModelRequiredError(record.error, seen)) {
    return true;
  }
  if (record.cause !== undefined && isMossFlagshipModelRequiredError(record.cause, seen)) {
    return true;
  }
  return false;
}

export function getMossManagedModelDefinition(
  id: string,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): MossManagedModelDefinition | null {
  if (definitions === MOSS_MANAGED_MODEL_DEFINITIONS) {
    return DEFINITION_BY_ID.get(id) ?? null;
  }
  return definitions.find((definition) => definition.enabled && definition.id === id) ?? null;
}

export function mossModelCardReferenceCost(definition: MossManagedModelDefinition): number {
  return definition.costCardNanoUsdPerToken.input + definition.costCardNanoUsdPerToken.output;
}

export interface MossCatalogFilterOptions {
  readonly enabledModelIds?: ReadonlyArray<string> | ReadonlySet<string> | undefined;
  readonly definitions?: ReadonlyArray<MossManagedModelDefinition> | undefined;
}

type MossDefinitionsOrOptions =
  | ReadonlyArray<MossManagedModelDefinition>
  | MossCatalogFilterOptions;

function normalizeEnabledModelSet(
  enabledModelIds: ReadonlyArray<string> | ReadonlySet<string> | undefined,
): ReadonlySet<string> | null {
  if (enabledModelIds === undefined) return null;
  const set = new Set<string>();
  for (const raw of enabledModelIds) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const { bare } = splitModelPrefix(trimmed);
    if (bare) set.add(bare);
  }
  return set;
}

function unpackCatalogOptions(input?: MossDefinitionsOrOptions): {
  readonly definitions: ReadonlyArray<MossManagedModelDefinition>;
  readonly enabledSet: ReadonlySet<string> | null;
} {
  if (input === undefined) {
    return { definitions: MOSS_MANAGED_MODEL_DEFINITIONS, enabledSet: null };
  }
  if (Array.isArray(input)) {
    return { definitions: input, enabledSet: null };
  }
  const options = input as MossCatalogFilterOptions;
  return {
    definitions: options.definitions ?? MOSS_MANAGED_MODEL_DEFINITIONS,
    enabledSet: normalizeEnabledModelSet(options.enabledModelIds),
  };
}

export function isMossModelEnabledForLane(
  modelOrDefinition: string | MossManagedModelDefinition,
  lane: MossAccessLane,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): boolean {
  const definition =
    typeof modelOrDefinition === "string"
      ? definitions === MOSS_MANAGED_MODEL_DEFINITIONS
        ? ALL_DEFINITION_BY_ID.get(splitModelPrefix(modelOrDefinition).bare)
        : definitions.find((entry) => entry.id === splitModelPrefix(modelOrDefinition).bare)
      : modelOrDefinition;
  if (!definition) return false;
  return definition.enabled && (definition.enabledByLane?.[lane] ?? true);
}

function isDefinitionEnabled(
  definition: MossManagedModelDefinition,
  enabledSet: ReadonlySet<string> | null,
  lane?: MossAccessLane,
): boolean {
  if (enabledSet) return enabledSet.has(definition.id);
  return lane ? isMossModelEnabledForLane(definition, lane) : definition.enabled;
}

export function mossVendorLightModel(
  family: MossModelFamily,
  options?: MossDefinitionsOrOptions,
): string | null {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  return (
    definitions.find(
      (definition) =>
        isDefinitionEnabled(definition, enabledSet) &&
        definition.family === family &&
        definition.tier === "light",
    )?.id ?? null
  );
}

function derivePredictionModels(): {
  readonly byFamily: Readonly<Record<MossModelFamily, string>>;
  readonly byCost: ReadonlyArray<string>;
} {
  const families: ReadonlyArray<MossModelFamily> = [
    "openai",
    "claude",
    "deepseek",
    "glm",
    "kimi",
    "qwen",
    "minimax",
  ];
  const entries = families.map((family) => {
    const candidates = ENABLED_DEFINITIONS.filter((definition) => definition.family === family);
    const familyLanes = MOSS_ACCESS_LANES.filter((lane) =>
      candidates.some(
        (candidate) => candidate.lanes.includes(lane) && isMossModelEnabledForLane(candidate, lane),
      ),
    );
    const universalCandidates = candidates.filter((candidate) =>
      familyLanes.every(
        (lane) => candidate.lanes.includes(lane) && isMossModelEnabledForLane(candidate, lane),
      ),
    );
    const pool = universalCandidates.length > 0 ? universalCandidates : candidates;
    const preferred =
      pool
        .filter((definition) => definition.tier === "light")
        .toSorted(
          (left, right) => mossModelCardReferenceCost(left) - mossModelCardReferenceCost(right),
        )[0] ??
      pool.toSorted(
        (left, right) => mossModelCardReferenceCost(left) - mossModelCardReferenceCost(right),
      )[0];
    return [family, preferred!] as const;
  });
  const byFamily = Object.fromEntries(
    entries.map(([family, definition]) => [family, definition.id] as const),
  ) as Record<MossModelFamily, string>;
  const byCost = entries
    .map(([, definition]) => definition)
    .toSorted((left, right) => {
      const costDiff = mossModelCardReferenceCost(left) - mossModelCardReferenceCost(right);
      if (costDiff !== 0) return costDiff;
      if (left.tier !== right.tier) return left.tier === "light" ? -1 : 1;
      return ENABLED_DEFINITIONS.indexOf(left) - ENABLED_DEFINITIONS.indexOf(right);
    })
    .map((definition) => definition.id);
  return { byFamily, byCost };
}

const DERIVED_PREDICTION_MODELS = derivePredictionModels();

export const MOSS_PREDICTION_MODEL_BY_FAMILY: Readonly<Record<MossModelFamily, string>> =
  DERIVED_PREDICTION_MODELS.byFamily;

export const MOSS_PREDICTION_MODELS_BY_COST: ReadonlyArray<string> =
  DERIVED_PREDICTION_MODELS.byCost;

export function mossCatalogModelDisplayName(slug: string | null | undefined): string | null {
  const trimmed = slug?.trim();
  if (!trimmed) return null;
  const { bare } = splitModelPrefix(trimmed);
  return DEFINITION_BY_ID.get(bare)?.displayName ?? null;
}

const CATALOG_INDEX_BY_ID: ReadonlyMap<string, number> = new Map(
  ENABLED_DEFINITIONS.map((definition, index) => [definition.id, index] as const),
);

export function sortByMossCatalogOrder<T extends { readonly slug: string }>(
  options: ReadonlyArray<T>,
): T[] {
  const indexOf = (slug: string) => CATALOG_INDEX_BY_ID.get(splitModelPrefix(slug).bare);
  return options
    .map((option, position) => ({ option, position, index: indexOf(option.slug) }))
    .toSorted((left, right) => {
      const leftIndex = left.index ?? Number.POSITIVE_INFINITY;
      const rightIndex = right.index ?? Number.POSITIVE_INFINITY;
      return leftIndex === rightIndex ? left.position - right.position : leftIndex - rightIndex;
    })
    .map((entry) => entry.option);
}

export function mossUpstreamBinding(
  id: string,
  provider: MossUpstreamProvider,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): MossRealmUpstreamBinding | null {
  return getMossManagedModelDefinition(id, definitions)?.upstream[provider] ?? null;
}

export function isMossModelEnabledOnUpstream(
  id: string,
  provider: MossUpstreamProvider,
  endpoint: MossRealmTextEndpoint,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): boolean {
  return mossUpstreamBinding(id, provider, definitions)?.endpoints.includes(endpoint) ?? false;
}

export function mossUpstreamModelIds(
  provider: MossUpstreamProvider,
  endpoint?: MossRealmTextEndpoint,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): ReadonlyArray<string> {
  return definitions
    .filter((definition) => {
      if (!definition.enabled) return false;
      const binding = definition.upstream[provider];
      if (!binding) return false;
      return endpoint === undefined || binding.endpoints.includes(endpoint);
    })
    .map((definition) => definition.id);
}

export function isMossModelOriginInScope(origin: MossModelOrigin, scope: MossModelScope): boolean {
  return scope === "all" || origin === "domestic";
}

export function isMossModelInScope(
  id: string,
  scope: MossModelScope,
  definitions: ReadonlyArray<MossManagedModelDefinition> = MOSS_MANAGED_MODEL_DEFINITIONS,
): boolean {
  const definition = getMossManagedModelDefinition(id, definitions);
  return definition === null || isMossModelOriginInScope(definition.origin, scope);
}

function laneUpstreamBinding(
  definition: MossManagedModelDefinition,
  lane: MossAccessLane,
  enabledSet: ReadonlySet<string> | null = null,
): MossRealmUpstreamBinding | undefined {
  if (!isDefinitionEnabled(definition, enabledSet, lane)) return undefined;
  if (!definition.lanes.includes(lane)) return undefined;
  const spec = MOSS_ACCESS_LANE_SPECS[lane];
  if (!isMossModelOriginInScope(definition.origin, spec.modelScope)) return undefined;
  const providers = MOSS_REALM_UPSTREAMS[spec.realm];
  const preferred = MOSS_REALM_FAMILY_UPSTREAM_OVERRIDES[spec.realm][definition.family];
  const provider =
    preferred && providers.includes(preferred) && definition.upstream[preferred]
      ? preferred
      : (providers.find((candidate) => definition.upstream[candidate] !== undefined) ?? null);
  return provider ? definition.upstream[provider] : undefined;
}

export function mossLaneModelIds(
  lane: MossAccessLane,
  endpoint?: MossRealmTextEndpoint,
  options?: MossDefinitionsOrOptions,
): ReadonlyArray<string> {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  return definitions
    .filter((definition) => {
      const binding = laneUpstreamBinding(definition, lane, enabledSet);
      return (
        binding !== undefined && (endpoint === undefined || binding.endpoints.includes(endpoint))
      );
    })
    .map((definition) => definition.id);
}

const ENGINE_ENDPOINT: Readonly<Record<MossEngineId, MossRealmTextEndpoint>> = {
  codex: "/v1/responses",
  "claude-code": "/v1/messages",
  opencode: "/v1/chat/completions",
};

export function mossEngineEndpoint(engine: MossEngineId): MossRealmTextEndpoint {
  return ENGINE_ENDPOINT[engine];
}

function normalizeAgentEngine(engine: MossAgentEngine | undefined): MossEngineId {
  return engine === "codex" || engine === "claude-code" || engine === "opencode"
    ? engine
    : "opencode";
}

export function mossLaneEngineModelIds(
  lane: MossAccessLane,
  engine: MossEngineId,
  options?: MossDefinitionsOrOptions,
): ReadonlyArray<string> {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  if (engine === "opencode") {
    return definitions
      .filter((definition) => {
        const binding = laneUpstreamBinding(definition, lane, enabledSet);
        return binding?.endpoints.includes("/v1/chat/completions") === true;
      })
      .map((definition) => definition.id);
  }
  return definitions
    .filter((definition) => {
      const binding = laneUpstreamBinding(definition, lane, enabledSet);
      if (!binding) return false;
      if (binding.endpoints.includes(ENGINE_ENDPOINT[engine])) return true;
      return (
        definition.family !== "claude" &&
        (engine !== "claude-code" || definition.family !== "openai") &&
        binding.endpoints.includes("/v1/chat/completions")
      );
    })
    .map((definition) => definition.id);
}

export interface ResolveMossEffectiveModelInput {
  readonly requestedModel: string | null | undefined;
  readonly lane: MossAccessLane | null | undefined;
  readonly engine?: MossAgentEngine | undefined;
  readonly isFreeAccount: boolean;
  readonly enabledModelIds?: ReadonlyArray<string> | ReadonlySet<string> | undefined;
  readonly definitions?: ReadonlyArray<MossManagedModelDefinition> | undefined;
}

export function resolveMossEffectiveModel(input: ResolveMossEffectiveModelInput): string | null {
  const definitions = input.definitions ?? MOSS_MANAGED_MODEL_DEFINITIONS;
  const enabledSet = normalizeEnabledModelSet(input.enabledModelIds);
  const lane: MossAccessLane = input.lane ?? "cn";
  const engine = input.engine === undefined ? null : normalizeAgentEngine(input.engine);
  const laneModelIds =
    engine === null
      ? mossLaneModelIds(lane, undefined, {
          definitions,
          enabledModelIds: input.enabledModelIds,
        })
      : mossLaneEngineModelIds(lane, engine, {
          definitions,
          enabledModelIds: input.enabledModelIds,
        });
  if (laneModelIds.length === 0) return null;

  const laneModelSet = new Set(laneModelIds);
  const defById = new Map(definitions.map((definition) => [definition.id, definition] as const));
  const explicitDefault = MOSS_LANE_ENGINE_DEFAULTS[lane][engine ?? "codex"];
  const enabledLightModels = laneModelIds.filter((id) => defById.get(id)?.tier === "light");
  const fallback =
    (laneModelSet.has(explicitDefault) &&
    (!input.isFreeAccount || defById.get(explicitDefault)?.tier === "light")
      ? explicitDefault
      : null) ??
    enabledLightModels[0] ??
    (input.isFreeAccount ? null : (laneModelIds[0] ?? null));

  const trimmed = input.requestedModel?.trim();
  if (!trimmed) return fallback;

  const { prefix, bare } = splitModelPrefix(trimmed);
  const preservedPrefix = prefix.toLowerCase() === "moss/" ? "moss/" : "";
  const withPrefix = (id: string | null): string | null => (id ? `${preservedPrefix}${id}` : null);
  const replaced = resolveMossModelReplacement(bare);
  const definition = defById.get(replaced);

  if (input.isFreeAccount) {
    if (!definition) return withPrefix(fallback);
    if (definition.tier === "flagship") {
      const vendorLight = enabledLightModels.find(
        (id) => defById.get(id)?.family === definition.family,
      );
      return withPrefix(vendorLight ?? fallback);
    }
    return withPrefix(laneModelSet.has(definition.id) ? definition.id : fallback);
  }

  if (
    definition &&
    laneModelSet.has(definition.id) &&
    isDefinitionEnabled(definition, enabledSet, lane)
  ) {
    return withPrefix(definition.id);
  }
  return withPrefix(fallback);
}

export function mossLaneDefaultModel(
  lane: MossAccessLane,
  options?: MossDefinitionsOrOptions,
): string | null {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  return resolveMossEffectiveModel({
    requestedModel: null,
    lane,
    engine: "codex",
    isFreeAccount: false,
    definitions,
    ...(enabledSet ? { enabledModelIds: enabledSet } : {}),
  });
}

export function mossLaneEngineDefaultModel(
  lane: MossAccessLane,
  engine: MossEngineId,
  options?: MossDefinitionsOrOptions,
): string | null {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  return resolveMossEffectiveModel({
    requestedModel: null,
    lane,
    engine,
    isFreeAccount: false,
    definitions,
    ...(enabledSet ? { enabledModelIds: enabledSet } : {}),
  });
}

export function mossLaneEngineFreeDefaultModel(
  lane: MossAccessLane,
  engine: MossEngineId,
  options?: MossDefinitionsOrOptions,
): string | null {
  const { definitions, enabledSet } = unpackCatalogOptions(options);
  return resolveMossEffectiveModel({
    requestedModel: null,
    lane,
    engine,
    isFreeAccount: true,
    definitions,
    ...(enabledSet ? { enabledModelIds: enabledSet } : {}),
  });
}

export function mossLaneEngineLineup(
  lane: MossAccessLane,
  engine: MossEngineId,
  options?: MossDefinitionsOrOptions,
): ReadonlyArray<string> {
  const models = mossLaneEngineModelIds(lane, engine, options);
  const preferred = mossLaneEngineDefaultModel(lane, engine, options);
  return preferred ? [preferred, ...models.filter((model) => model !== preferred)] : models;
}

const EFFORT_ORDINAL: Readonly<Record<MossReasoningEffort, number>> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
};

export function isMossReasoningEffort(value: unknown): value is MossReasoningEffort {
  return typeof value === "string" && Object.hasOwn(EFFORT_ORDINAL, value);
}

export function normalizeMossReasoningEffort(
  id: string,
  requested: unknown,
): MossReasoningEffort | null {
  const reasoning = getMossManagedModelDefinition(id)?.reasoning ?? null;
  if (!reasoning) return null;
  if (!isMossReasoningEffort(requested)) return reasoning.default;
  if (reasoning.levels.includes(requested)) return requested;
  const target = EFFORT_ORDINAL[requested];
  let best: MossReasoningEffort = reasoning.default;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const level of reasoning.levels) {
    const distance = Math.abs(EFFORT_ORDINAL[level] - target);
    if (
      distance < bestDistance ||
      (distance === bestDistance &&
        level !== best &&
        (level === reasoning.default ||
          (best !== reasoning.default && EFFORT_ORDINAL[level] < EFFORT_ORDINAL[best])))
    ) {
      best = level;
      bestDistance = distance;
    }
  }
  return best;
}

const REASONING_LEVEL_DESCRIPTION: Readonly<Record<MossReasoningEffort, string>> = {
  none: "No extended thinking",
  minimal: "Fastest responses with minimal reasoning",
  low: "Fast responses with lighter reasoning",
  medium: "Balances speed and reasoning depth for everyday tasks",
  high: "Greater reasoning depth for complex problems",
  xhigh: "Extra high reasoning depth for complex problems",
  max: "Maximum reasoning depth for the hardest problems",
};

export function mossAutoCompactTokenLimit(
  contextWindow: number,
  maxOutputTokens = 128_000,
): number {
  const framingMargin = Math.max(8_192, Math.floor(contextWindow * 0.01));
  const outputReservation = Math.min(maxOutputTokens, Math.max(0, contextWindow - framingMargin));
  const safeInputBudget = Math.max(1, contextWindow - framingMargin - outputReservation);
  return Math.min(Math.floor(contextWindow * 0.65), safeInputBudget, 680_000);
}

export function buildMossCodexModelCatalogEntry(
  definition: MossManagedModelDefinition,
  priority: number,
): Record<string, unknown> {
  const reasoning = definition.reasoning;
  return {
    slug: definition.id,
    display_name: definition.displayName,
    description: `${definition.displayName} via Moss`,
    default_reasoning_level: reasoning?.default ?? "none",
    supported_reasoning_levels: (reasoning?.levels ?? ["none"]).map((effort) => ({
      effort,
      description: REASONING_LEVEL_DESCRIPTION[effort],
    })),
    shell_type: "shell_command",
    visibility: "list",
    supported_in_api: true,
    priority,
    base_instructions: "",
    supports_reasoning_summaries: reasoning !== null,
    default_reasoning_summary: "none",
    support_verbosity: definition.family === "openai",
    apply_patch_tool_type: "freeform",
    experimental_supported_tools: [],
    truncation_policy: { mode: "tokens", limit: 10_000 },
    supports_parallel_tool_calls: definition.supportsParallelToolCalls,
    input_modalities: [...definition.inputModalities],
    context_window: definition.contextWindow,
    max_context_window: definition.contextWindow,
    effective_context_window_percent: 95,
    auto_compact_token_limit: mossAutoCompactTokenLimit(
      definition.contextWindow,
      definition.maxOutputTokens,
    ),
    ...(definition.supportsFastMode ? { additional_speed_tiers: ["fast"] } : {}),
  };
}
