import type { ProviderInstanceConfig } from "@moss/contracts";
import {
  getMossManagedModelDefinition,
  isMossAccessLane,
  MOSS_ACCESS_LANE_SPECS,
  mossLaneEngineLineup,
  mossOpenCodeModelLimits,
  type MossAccessLane,
} from "@moss/shared/mossRealmCatalog";
import { isTrustedMossManagedGatewayUrlForAuthority } from "./mossManagedGatewayTrust";
import { normalizeMossManagedOpenCodeGatewayBaseUrl } from "./mossManagedOpenCodeEnvironment";

export const MOSS_MANAGED_PI_PROVIDER_INSTANCE_ID = "pi_moss";
export const MOSS_MANAGED_PI_CONFIG_ENV_KEY = "MOSS_PI_CONFIG_CONTENT";
export const MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY = "MOSS_ACCESS_TOKEN";

export function mossManagedPiModels(realm: MossAccessLane): string[] {
  return mossLaneEngineLineup(realm, "opencode").map((id) => `moss/${id}`);
}

/** No credentials or executable config values are included in this catalog. */
export function buildMossManagedPiConfig(gatewayBaseUrl: string, realm: MossAccessLane) {
  return {
    realm,
    provider: {
      baseUrl: normalizeMossManagedOpenCodeGatewayBaseUrl(gatewayBaseUrl),
      api: "openai-completions" as const,
      authHeader: true,
      compat: { supportsDeveloperRole: false },
      models: mossManagedPiModels(realm).map((slug) => {
        const id = slug.slice("moss/".length);
        const definition = getMossManagedModelDefinition(id)!;
        const limits = mossOpenCodeModelLimits(id)!;
        return {
          id,
          name: definition.displayName,
          reasoning: false,
          input: [...definition.inputModalities] as Array<"text" | "image">,
          contextWindow: limits.context,
          maxTokens: limits.output,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        };
      }),
    },
  };
}

function withoutModelInputs(config: unknown): unknown {
  if (typeof config !== "object" || config === null) return config;
  const record = config as { provider?: { models?: unknown } };
  if (!record.provider || !Array.isArray(record.provider.models)) return config;
  return {
    ...record,
    provider: {
      ...record.provider,
      models: record.provider.models.map((model: unknown) => {
        if (typeof model !== "object" || model === null) return model;
        const { input: _input, ...rest } = model as Record<string, unknown>;
        return rest;
      }),
    },
  };
}

export function readMossManagedPiConfig(
  environment: Readonly<Record<string, string>> | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): ReturnType<typeof buildMossManagedPiConfig> | undefined {
  const raw = environment?.[MOSS_MANAGED_PI_CONFIG_ENV_KEY];
  if (raw === undefined) return undefined;
  const parsed = JSON.parse(raw);
  if (
    !isMossAccessLane(parsed.realm) ||
    typeof parsed.provider?.baseUrl !== "string" ||
    !isTrustedMossManagedGatewayUrlForAuthority(
      parsed.provider.baseUrl,
      MOSS_ACCESS_LANE_SPECS[parsed.realm as MossAccessLane].authority,
      env,
    )
  ) {
    throw new Error("Managed Pi requires a trusted Moss gateway and realm.");
  }
  const expected = buildMossManagedPiConfig(parsed.provider.baseUrl, parsed.realm);
  // Image input always comes from the catalog (returned below). A catalog stored before
  // it did so still proves the same gateway, realm and models until the next reprovision.
  if (JSON.stringify(withoutModelInputs(parsed)) !== JSON.stringify(withoutModelInputs(expected))) {
    throw new Error("Managed Pi model configuration does not match its realm catalog.");
  }
  if (!environment?.[MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY]?.trim()) {
    throw new Error("Managed Pi requires a Moss access token.");
  }
  return expected;
}

export function buildMossManagedPiProviderInstance(input: {
  readonly accessToken: string;
  readonly gatewayBaseUrl: string;
  readonly runtimeGeneration: string;
  readonly agentDir: string;
  readonly realm: MossAccessLane;
  readonly env?: Readonly<Record<string, string | undefined>>;
}) {
  const catalog = buildMossManagedPiConfig(input.gatewayBaseUrl, input.realm);
  const environment = [
    { name: MOSS_MANAGED_PI_CONFIG_ENV_KEY, value: JSON.stringify(catalog), sensitive: false },
    { name: MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY, value: input.accessToken, sensitive: true },
  ];
  readMossManagedPiConfig(
    Object.fromEntries(environment.map((entry) => [entry.name, entry.value])),
    input.env,
  );
  if (!input.runtimeGeneration.trim() || !input.agentDir.trim()) {
    throw new Error("Managed Pi requires an isolated agent directory and runtime generation.");
  }
  const models = mossManagedPiModels(input.realm);
  return {
    driver: "pi",
    displayName: "Moss",
    enabled: true,
    environment,
    config: {
      managed: true,
      realm: input.realm,
      agentDir: input.agentDir,
      gatewayBaseUrl: catalog.provider.baseUrl,
      credentialEnvKey: MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY,
      runtimeGeneration: input.runtimeGeneration,
      customModels: models,
      modelAllowlist: models,
      defaultModel: models[0]!,
    },
  } satisfies ProviderInstanceConfig;
}

const MANAGED_PI_CONFIG_KEYS = new Set([
  "managed",
  "realm",
  "agentDir",
  "gatewayBaseUrl",
  "credentialEnvKey",
  "runtimeGeneration",
  "customModels",
  "modelAllowlist",
  "defaultModel",
]);

function isNonEmptyPiModelSlugs(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry) =>
        typeof entry === "string" &&
        entry.startsWith("moss/") &&
        entry.length > "moss/".length &&
        entry.trim() === entry,
    )
  );
}

function isValidPiTokenEntry(
  token: NonNullable<ProviderInstanceConfig["environment"]>[number] | undefined,
): boolean {
  return (
    token?.name === MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY &&
    token.sensitive === true &&
    ((typeof token.value === "string" && token.value.trim().length > 0 && !token.valueRedacted) ||
      (token.valueRedacted === true &&
        token.valueSecretRef?.startsWith("provider-secret-v2-") === true))
  );
}

function buildStalePiCatalog(
  gatewayBaseUrl: string,
  realm: MossAccessLane,
  models: ReadonlyArray<string>,
  parsed: unknown,
): Record<string, unknown> | undefined {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const parsedProvider = (parsed as { provider?: unknown }).provider;
  if (!parsedProvider || typeof parsedProvider !== "object" || Array.isArray(parsedProvider))
    return undefined;
  const parsedModels = (parsedProvider as { models?: unknown }).models;
  if (!Array.isArray(parsedModels) || parsedModels.length !== models.length) return undefined;
  const reconstructedModels: Array<Record<string, unknown>> = [];
  for (let index = 0; index < models.length; index += 1) {
    const id = models[index]!.slice("moss/".length);
    const entry = parsedModels[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const record = entry as Record<string, unknown>;
    const definition = getMossManagedModelDefinition(id);
    const limits = mossOpenCodeModelLimits(id);
    const name = definition?.displayName ?? (typeof record.name === "string" ? record.name : "");
    const contextWindow =
      limits?.context ??
      (typeof record.contextWindow === "number" &&
      Number.isFinite(record.contextWindow) &&
      record.contextWindow > 0
        ? record.contextWindow
        : undefined);
    const maxTokens =
      limits?.output ??
      (typeof record.maxTokens === "number" &&
      Number.isFinite(record.maxTokens) &&
      record.maxTokens > 0
        ? record.maxTokens
        : undefined);
    if (!name.trim() || contextWindow === undefined || maxTokens === undefined) return undefined;
    let inputField: Array<"text" | "image"> | undefined;
    if ("input" in record) {
      if (
        !Array.isArray(record.input) ||
        record.input.length === 0 ||
        !record.input.every((modality) => modality === "text" || modality === "image")
      ) {
        return undefined;
      }
      inputField = record.input as Array<"text" | "image">;
    }
    reconstructedModels.push({
      id,
      name,
      reasoning: false,
      ...(inputField ? { input: inputField } : {}),
      contextWindow,
      maxTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
  }
  return {
    realm,
    provider: {
      baseUrl: normalizeMossManagedOpenCodeGatewayBaseUrl(gatewayBaseUrl),
      api: "openai-completions",
      authHeader: true,
      compat: { supportsDeveloperRole: false },
      models: reconstructedModels,
    },
  };
}

function isVerifiedStaleCatalogPiProviderInstance(
  instance: ProviderInstanceConfig,
  config: Record<string, unknown>,
  input: {
    readonly allowDisabled?: boolean;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
): boolean {
  const { managedCleanupState, ...actualConfig } = config;
  const configKeys = Object.keys(actualConfig);
  if (
    configKeys.length !== MANAGED_PI_CONFIG_KEYS.size ||
    configKeys.some((key) => !MANAGED_PI_CONFIG_KEYS.has(key))
  ) {
    return false;
  }
  const realm = actualConfig.realm;
  const gatewayBaseUrl = actualConfig.gatewayBaseUrl;
  const agentDir = actualConfig.agentDir;
  const runtimeGeneration = actualConfig.runtimeGeneration;
  const customModels = actualConfig.customModels;
  const modelAllowlist = actualConfig.modelAllowlist;
  if (
    !isMossAccessLane(realm) ||
    typeof gatewayBaseUrl !== "string" ||
    typeof agentDir !== "string" ||
    !agentDir.trim() ||
    actualConfig.credentialEnvKey !== MOSS_MANAGED_PI_CREDENTIAL_ENV_KEY ||
    typeof runtimeGeneration !== "string" ||
    !runtimeGeneration.trim() ||
    !isNonEmptyPiModelSlugs(customModels) ||
    !isNonEmptyPiModelSlugs(modelAllowlist) ||
    JSON.stringify(customModels) !== JSON.stringify(modelAllowlist) ||
    actualConfig.defaultModel !== modelAllowlist[0]
  ) {
    return false;
  }
  try {
    if (normalizeMossManagedOpenCodeGatewayBaseUrl(gatewayBaseUrl) !== gatewayBaseUrl) return false;
  } catch {
    return false;
  }
  if (
    !isTrustedMossManagedGatewayUrlForAuthority(
      gatewayBaseUrl,
      MOSS_ACCESS_LANE_SPECS[realm].authority,
      input.env,
    )
  ) {
    return false;
  }
  if (!instance.enabled) {
    return (
      input.allowDisabled === true &&
      instance.environment?.length === 0 &&
      (managedCleanupState === undefined ||
        managedCleanupState === "pending-v1" ||
        managedCleanupState === "complete-v1")
    );
  }
  if (managedCleanupState !== undefined || instance.environment?.length !== 2) return false;
  const [catalog, token] = instance.environment;
  if (
    catalog?.name !== MOSS_MANAGED_PI_CONFIG_ENV_KEY ||
    catalog.sensitive !== false ||
    typeof catalog.value !== "string" ||
    !isValidPiTokenEntry(token)
  ) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(catalog.value);
    const reconstructed = buildStalePiCatalog(gatewayBaseUrl, realm, modelAllowlist, parsed);
    return reconstructed !== undefined && catalog.value === JSON.stringify(reconstructed);
  } catch {
    return false;
  }
}

export function isVerifiedMossManagedPiProviderInstance(input: {
  readonly instanceId: string;
  readonly instance: ProviderInstanceConfig | undefined;
  readonly allowDisabled?: boolean;
  readonly allowStaleCatalog?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): boolean {
  const instance = input.instance;
  if (!instance || input.instanceId !== MOSS_MANAGED_PI_PROVIDER_INSTANCE_ID) return false;
  const value = instance.config;
  const config =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  if (
    !config ||
    instance.driver !== "pi" ||
    instance.displayName !== "Moss" ||
    config.managed !== true ||
    !isMossAccessLane(config.realm) ||
    typeof config.gatewayBaseUrl !== "string" ||
    typeof config.agentDir !== "string" ||
    typeof config.runtimeGeneration !== "string"
  )
    return false;
  try {
    const expected = buildMossManagedPiProviderInstance({
      accessToken: "structural-proof",
      gatewayBaseUrl: config.gatewayBaseUrl,
      runtimeGeneration: config.runtimeGeneration,
      agentDir: config.agentDir,
      realm: config.realm,
      ...(input.env ? { env: input.env } : {}),
    });
    const { managedCleanupState, ...actualConfig } = config;
    if (JSON.stringify(actualConfig) === JSON.stringify(expected.config)) {
      if (!instance.enabled)
        return (
          input.allowDisabled === true &&
          instance.environment?.length === 0 &&
          (managedCleanupState === undefined ||
            managedCleanupState === "pending-v1" ||
            managedCleanupState === "complete-v1")
        );
      if (managedCleanupState !== undefined || instance.environment?.length !== 2) return false;
      const [catalog, token] = instance.environment;
      return (
        catalog?.name === MOSS_MANAGED_PI_CONFIG_ENV_KEY &&
        catalog.sensitive === false &&
        catalog.value === expected.environment?.[0]?.value &&
        isValidPiTokenEntry(token)
      );
    }
  } catch {
    // Fall through to stale-catalog ownership verification when allowed.
  }
  return input.allowStaleCatalog === true
    ? isVerifiedStaleCatalogPiProviderInstance(instance, config, input)
    : false;
}

/** Secret references/redaction metadata are storage details, not runtime identity. */
export function matchesMossManagedPiProviderInstance(
  actual: ProviderInstanceConfig | undefined,
  expected: ProviderInstanceConfig | undefined,
): boolean {
  if (!expected) return actual === undefined;
  return (
    actual?.enabled === true &&
    actual.driver === expected.driver &&
    actual.displayName === expected.displayName &&
    JSON.stringify(actual.config) === JSON.stringify(expected.config) &&
    actual.environment?.length === expected.environment?.length &&
    expected.environment?.every((entry, index) => {
      const current = actual.environment?.[index];
      return (
        current?.name === entry.name &&
        current.value === entry.value &&
        current.sensitive === entry.sensitive
      );
    }) === true
  );
}
