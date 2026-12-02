import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_SERVER_SETTINGS,
  MODEL_OPTIONS_BY_PROVIDER,
  ProviderCatalogSnapshotInput,
  type ProviderCatalogInstanceModels,
  type ProviderCatalogSnapshotResult,
  type ProviderComposerCapabilities,
  ProviderGetComposerCapabilitiesInput,
  type ProviderKind,
  ProviderListAgentsInput,
  ProviderListCommandsInput,
  ProviderListModelsInput,
  type ProviderListModelsResult,
  ProviderListPluginsInput,
  ProviderModelDescriptor,
  ProviderAddMarketplaceInput,
  type ProviderCatalogEntry,
  type ProviderCatalogResourceKind,
  ProviderInstallPluginInput,
  ProviderListAppsInput,
  ProviderReadAppToolsInput,
  ProviderReadAppConnectorInput,
  ProviderReadAppConnectorTermsInput,
  ProviderStartAppConnectionInput,
  ProviderCompleteAppConnectionInput,
  ProviderListMcpInput,
  type ProviderListMcpResult,
  type ProviderMcpServerDescriptor,
  ProviderListSkillsInput,
  type ProviderListSkillsResult,
  ProviderReadPluginInput,
  ProviderRemoveMarketplaceInput,
  ProviderSetAppEnabledInput,
  ProviderSetPluginEnabledInput,
  type ProviderSetPluginEnabledResult,
  ProviderUninstallPluginInput,
  ProviderUpgradeMarketplaceInput,
  type ProviderListPluginsResult,
  type ProviderStartOptions,
  type ProviderSkillDescriptor,
  PROVIDER_PLUGIN_LISTING_LOAD_ERROR_SUFFIX,
  isSupportedProviderKind,
} from "@moss/contracts";
import {
  providerStartOptionsFromInstance,
  withServerSelectedAgentProgram,
  resolveProviderInstance,
} from "@moss/shared/providerInstances";
import { expandHomePath } from "@moss/shared/mossHome";
import { getProviderOptionDescriptors } from "@moss/shared/model";
import { Effect, Exit, Layer, Option, Queue, Schema, SchemaIssue, Semaphore } from "effect";

import { ServerConfig } from "../../config.ts";
import { gateBetaOnlyProviders, ServerSettingsService } from "../../serverSettings.ts";
import { ProviderValidationError } from "../Errors.ts";
import type { ProviderDiscoveryError } from "../Services/ProviderDiscoveryService.ts";
import { ProviderAdapterRegistry } from "../Services/ProviderAdapterRegistry.ts";
import { ProviderHealth } from "../Services/ProviderHealth.ts";
import {
  ProviderDiscoveryService,
  type ProviderDiscoveryCatalogSelectionBoundary,
  type ProviderDiscoveryCatalogSelectionIssueInput,
  type ProviderDiscoveryCatalogSelectionVerifyInput,
  type ProviderDiscoveryServiceShape,
} from "../Services/ProviderDiscoveryService.ts";
import {
  MossMarketplaceSelectionTicketError,
  MossMarketplaceSelectionTicketService,
} from "../mossMarketplaceSelectionTicket.ts";
import {
  MOSS_PLUGIN_CATALOG_DEFAULT_BASE_URL,
  MOSS_PLUGIN_CATALOG_MARKETPLACE_NAME,
  mossPluginCatalogEntryForPluginId,
  mossPluginCatalogIconUrl,
} from "@moss/shared/mossPluginCatalog";
import {
  isMossPluginCatalogMarketplacePath,
  mossPluginCatalogMarketplacePath,
  mossPluginCatalogRoot,
} from "../../pluginCatalog/mossPluginCatalogStore.ts";
import { browseMossMarketplace } from "../mossMarketplaceAggregation.ts";
import { discoverMcpCatalog } from "../mcpCatalog.ts";
import {
  discoverMossPluginCatalog,
  isMossPluginMarketplacePath,
  readMossPluginDetail,
} from "../pluginsCatalog.ts";
import { discoverMossPluginRuntime } from "../mossPluginRuntime.ts";
import type { MossPluginProductionApprovalService } from "../mossPluginApprovalService.ts";
import {
  CurrentMossProjectionAuthorityContext,
  type MossProjectionAuthorityFactory,
} from "../mossProjectionAuthorityFactory.ts";
import {
  type PersistedModelCatalogEntryInput,
  makeProviderModelDiscoveryCache,
  providerModelDiscoveryCacheKey,
} from "../providerModelDiscoveryCache.ts";
import {
  readProviderModelCatalogCache,
  resolveProviderModelCatalogCachePath,
  writeProviderModelCatalogCache,
} from "../providerModelCatalogCache.ts";
import {
  discoverSkillsCatalog,
  filterDisabledSkills,
  mergeSkillsIntoCatalog,
} from "../skillsCatalog.ts";
import { openCodeCompatibleConfigFingerprint } from "../openCodeConfigPaths.ts";
import { buildProviderProcessEnv } from "../providerProcessEnv.ts";
import { OPENCODE_CLI_SPEC } from "../opencodeRuntime.ts";
import { providerNeutralDirectory } from "../neutralDirectory.ts";
import { resolveOmpCliBinaryPath } from "../acp/OmpAcpSupport.ts";
import { makeCodexStateBindingSelection } from "../codexStateBinding.ts";
import { makeClaudeStateBindingSelection } from "../claudeStateBinding.ts";

const decodeInputOrValidationError = <S extends Schema.Top>(input: {
  readonly operation: string;
  readonly schema: S;
  readonly payload: unknown;
}) =>
  Schema.decodeUnknownEffect(input.schema)(input.payload).pipe(
    Effect.mapError(
      (schemaError) =>
        new ProviderValidationError({
          operation: input.operation,
          issue: SchemaIssue.makeFormatterDefault()(schemaError.issue),
          cause: schemaError,
        }),
    ),
  );

const disabledCapabilitiesForProvider = (
  provider: ProviderComposerCapabilities["provider"],
): ProviderComposerCapabilities => ({
  provider,
  supportsSkillMentions: false,
  supportsSkillDiscovery: false,
  supportsNativeSlashCommandDiscovery: false,
  supportsPluginMentions: false,
  supportsPluginDiscovery: false,
  supportsRuntimeModelList: false,
  supportsThreadCompaction: false,
  supportsThreadImport: false,
});

const decodeProviderModelDescriptorOption = Schema.decodeUnknownOption(ProviderModelDescriptor);

function isolateMalformedModelDescriptors(input: {
  readonly provider: ProviderListModelsInput["provider"];
  readonly result: ProviderListModelsResult;
}): Effect.Effect<ProviderListModelsResult> {
  const models = input.result.models.flatMap((model) => {
    const decoded = decodeProviderModelDescriptorOption(model);
    return Option.isSome(decoded) ? [decoded.value] : [];
  });
  const omittedCount = input.result.models.length - models.length;
  if (omittedCount === 0) {
    return Effect.succeed(input.result);
  }
  return Effect.logWarning("provider model discovery omitted malformed descriptors", {
    provider: input.provider,
    source: input.result.source ?? "unknown",
    omittedCount,
  }).pipe(
    Effect.as({
      ...input.result,
      models,
    }),
  );
}

const PROVIDER_DISCOVERY_OPTION_KEYS = {
  codex: ["binaryPath", "homePath", "shadowHomePath", "accountId", "environment"],
  claudeAgent: ["binaryPath", "homePath", "environment"],
  cursor: ["binaryPath", "apiEndpoint", "environment"],
  devin: ["binaryPath", "environment"],
  antigravity: ["binaryPath", "environment"],
  grok: ["binaryPath", "environment"],
  droid: ["binaryPath", "environment"],
  opencode: ["binaryPath", "serverUrl", "serverPassword", "experimentalWebSockets", "environment"],
  pi: ["binaryPath", "agentDir", "environment"],
  hermes: ["binaryPath", "homePath", "environment"],
  omp: ["binaryPath", "agentDir", "environment"],
  kimi: ["binaryPath", "homePath", "environment"],
  minimax: ["binaryPath", "homePath", "environment"],
  zcode: ["binaryPath", "homePath", "environment"],
} as const satisfies Partial<Record<ProviderKind, readonly string[]>>;

export interface ProviderDiscoveryServiceLiveOptions {
  /** Server-owned authorization action; never a workspace-provided issuer. */
  readonly pluginApprovalService?: MossPluginProductionApprovalService;
  /** Resolves the same connection/workspace-scoped authority used by ProviderService. */
  readonly projectionAuthorityFactory?: MossProjectionAuthorityFactory;
  /** How long an agent's own plugin or skill listing may take; then Moss's catalog is served alone. */
  readonly nativeListingTimeoutMs?: number;
  /** How long preparing an account's discovery options (its Codex/Claude home) may take. */
  readonly discoveryPrepareTimeoutMs?: number;
}

/**
 * A listing can wait on an agent process that never starts (acceptance 2026-11-11:
 * Settings › Plugins stayed loading for minutes after a cold start and the server log said
 * nothing). These limits make every listing answer, and say in the log what was slow.
 */
export const PROVIDER_NATIVE_LISTING_TIMEOUT_MS = 30_000;
export const PROVIDER_DISCOVERY_PREPARE_TIMEOUT_MS = 15_000;
const PROVIDER_DISCOVERY_SLOW_LOG_MS = 5_000;

class ProviderDiscoveryTimeoutError extends Error {
  override readonly name = "ProviderDiscoveryTimeoutError";
}

/** Fails with a timeout error the existing fallbacks already handle, and logs it once. */
const withDiscoveryDeadline =
  (input: {
    readonly operation: string;
    readonly provider: string;
    readonly instanceId: string;
    readonly timeoutMs: number;
  }) =>
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E | ProviderDiscoveryTimeoutError, R> =>
    Effect.gen(function* () {
      const startedAt = Date.now();
      const outcome = yield* effect.pipe(Effect.timeoutOption(input.timeoutMs));
      const durationMs = Date.now() - startedAt;
      if (Option.isNone(outcome)) {
        yield* Effect.logWarning("provider discovery timed out", {
          operation: input.operation,
          provider: input.provider,
          instanceId: input.instanceId,
          timeoutMs: input.timeoutMs,
        });
        return yield* Effect.fail(
          new ProviderDiscoveryTimeoutError(
            `${input.operation} did not answer within ${Math.ceil(input.timeoutMs / 1000)} s.`,
          ),
        );
      }
      if (durationMs >= PROVIDER_DISCOVERY_SLOW_LOG_MS) {
        yield* Effect.logInfo("provider discovery was slow", {
          operation: input.operation,
          provider: input.provider,
          instanceId: input.instanceId,
          durationMs,
        });
      }
      return outcome.value;
    });

const mcpCatalogReadAdmission = Semaphore.makeUnsafe(1);

const OMP_MODEL_DISCOVERY_FRESH_TTL_MS = 5 * 60_000;

const DISCOVERY_PROVIDER_KINDS = new Set<ProviderListModelsInput["provider"]>([
  "codex",
  "claudeAgent",
  "cursor",
  "antigravity",
  "grok",
  "droid",
  "opencode",
  "pi",
  "hermes",
  "devin",
  "omp",
  "kimi",
  "minimax",
  "zcode",
]);

function isDiscoveryProviderKind(value: string): value is ProviderListModelsInput["provider"] {
  return DISCOVERY_PROVIDER_KINDS.has(value as ProviderListModelsInput["provider"]);
}

function staticFallbackModelsForProvider(provider: ProviderListModelsInput["provider"]): {
  readonly models: ProviderModelDescriptor[];
  readonly defaultModel?: string;
} {
  const definitions = MODEL_OPTIONS_BY_PROVIDER[provider] ?? [];
  if (definitions.length === 0) return { models: [] };
  const models: ProviderModelDescriptor[] = definitions.map((definition) => {
    const optionDescriptors = getProviderOptionDescriptors({
      provider,
      caps: definition.capabilities,
    });
    return {
      slug: definition.slug,
      name: definition.name,
      ...(optionDescriptors.length > 0 ? { optionDescriptors: [...optionDescriptors] } : {}),
      ...(definition.capabilities.supportsFastMode ? { supportsFastMode: true } : {}),
      ...(definition.capabilities.supportsThinkingToggle ? { supportsThinkingToggle: true } : {}),
    };
  });
  const defaultModel =
    provider in DEFAULT_MODEL_BY_PROVIDER
      ? DEFAULT_MODEL_BY_PROVIDER[provider as keyof typeof DEFAULT_MODEL_BY_PROVIDER]
      : undefined;
  return { models, ...(defaultModel ? { defaultModel } : {}) };
}

type ProviderDiscoveryCatalogLookup = (input: {
  readonly kind: ProviderCatalogResourceKind;
  readonly candidateId: string;
}) => Promise<ProviderCatalogEntry | null>;

export function createProviderDiscoveryCatalogSelectionBoundary(options: {
  readonly lookup: ProviderDiscoveryCatalogLookup;
  readonly ticketService?: MossMarketplaceSelectionTicketService;
}): ProviderDiscoveryCatalogSelectionBoundary {
  const ticketService = options.ticketService ?? new MossMarketplaceSelectionTicketService();
  const selectionTicketValidationError = (operation: string, error: unknown) =>
    new ProviderValidationError({
      operation,
      issue:
        error instanceof MossMarketplaceSelectionTicketError
          ? error.code
          : "Catalog selection ticket validation failed.",
      cause: error,
    });
  const lookup = async (input: {
    readonly kind: ProviderCatalogResourceKind;
    readonly candidateId: string;
  }): Promise<ProviderCatalogEntry> => {
    const candidateId = input.candidateId.trim();
    if (!candidateId) {
      throw new MossMarketplaceSelectionTicketError("SELECTION_TICKET_INVALID");
    }
    const entry = await options.lookup({ ...input, candidateId });
    if (!entry || entry.kind !== input.kind || entry.id !== candidateId) {
      throw new MossMarketplaceSelectionTicketError("SELECTION_TICKET_INVALID");
    }
    return entry;
  };
  const issue = (input: ProviderDiscoveryCatalogSelectionIssueInput) =>
    Effect.tryPromise({
      try: async () =>
        ticketService.issue({
          entry: await lookup(input),
          authenticatedActorId: input.authenticatedActorId,
          selectionContext: input.selectionContext,
          ...(input.artifact !== undefined ? { artifact: input.artifact } : {}),
        }),
      catch: (error) =>
        selectionTicketValidationError("ProviderDiscoveryService.catalogSelection.issue", error),
    });
  const verify = (input: ProviderDiscoveryCatalogSelectionVerifyInput) =>
    Effect.tryPromise({
      try: async () =>
        ticketService.verify(
          {
            token: input.token,
            currentEntry: await lookup(input),
            authenticatedActorId: input.authenticatedActorId,
            selectionContext: input.selectionContext,
            ...(input.artifact !== undefined ? { artifact: input.artifact } : {}),
          },
          ...(input.consume === undefined ? [] : [{ consume: input.consume }]),
        ),
      catch: (error) =>
        selectionTicketValidationError("ProviderDiscoveryService.catalogSelection.verify", error),
    });
  return { issue, verify };
}

const make = (options: ProviderDiscoveryServiceLiveOptions = {}) =>
  Effect.gen(function* () {
    const registry = yield* ProviderAdapterRegistry;
    const serverConfig = yield* ServerConfig;
    const serverSettings = yield* ServerSettingsService;
    const nativeListingTimeoutMs =
      options.nativeListingTimeoutMs ?? PROVIDER_NATIVE_LISTING_TIMEOUT_MS;
    const discoveryPrepareTimeoutMs =
      options.discoveryPrepareTimeoutMs ?? PROVIDER_DISCOVERY_PREPARE_TIMEOUT_MS;
    const selectCodexState = yield* makeCodexStateBindingSelection({
      stateDir: serverConfig.stateDir,
      runtimeHomePath: serverConfig.baseDir,
      readSettings: () => Effect.runSync(serverSettings.getSettings),
    });
    const selectClaudeState = yield* makeClaudeStateBindingSelection({
      stateDir: serverConfig.stateDir,
      readSettings: () => Effect.runSync(serverSettings.getSettings),
    });
    const providerHealth = yield* ProviderHealth;
    // One catalog cache for every provider: adapters that spawn a CLI/ACP process
    // per listModels call share stale-while-revalidate, single-flight, and
    // failure-replay behaviour with adapters that reuse a running process.
    // Snapshots persist to stateDir so a restart reopens the picker with
    // last-known models instead of a fresh discovery wait.
    const resolveProjectionAuthorityForMutation = (operation: string) =>
      Effect.gen(function* () {
        if (!options.projectionAuthorityFactory) {
          return yield* new ProviderValidationError({
            operation,
            issue: "A server-scoped workspace authority is required for Moss plugin mutation.",
          });
        }
        const context = yield* CurrentMossProjectionAuthorityContext;
        if (!context) {
          return yield* new ProviderValidationError({
            operation,
            issue: "A server-scoped workspace authority is required for Moss plugin mutation.",
          });
        }
        const authority = yield* Effect.tryPromise(() =>
          options.projectionAuthorityFactory!.resolve(context),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new ProviderValidationError({
                operation,
                issue: "The server-scoped workspace authority is unavailable.",
                cause,
              }),
          ),
        );
        if (!authority) {
          return yield* new ProviderValidationError({
            operation,
            issue: "The registered workspace or authenticated connection is unavailable.",
          });
        }
        return yield* Effect.try({
          try: () => {
            authority.assertLive();
            return authority;
          },
          catch: (cause) =>
            new ProviderValidationError({
              operation,
              issue: "The server-scoped workspace authority handle is stale or revoked.",
              cause,
            }),
        });
      });
    const selectionTicketService = new MossMarketplaceSelectionTicketService();
    const catalogSelection = createProviderDiscoveryCatalogSelectionBoundary({
      ticketService: selectionTicketService,
      lookup: async ({ kind, candidateId }) => {
        const page = await browseMossMarketplace({
          kind,
          stateDir: serverConfig.stateDir,
          forceReload: true,
          query: { query: candidateId, includeStale: true, limit: 100 },
        });
        return (
          page.entries.find((entry) => entry.kind === kind && entry.id === candidateId) ?? null
        );
      },
    });

    const catalogCachePath = resolveProviderModelCatalogCachePath({
      stateDir: serverConfig.stateDir,
    });
    const persistedCatalogs = yield* readProviderModelCatalogCache(catalogCachePath);
    // Writes serialize through a queue so concurrent cache mutations can't race
    // the atomic file write.
    const catalogWriteQueue =
      yield* Queue.unbounded<ReadonlyArray<PersistedModelCatalogEntryInput>>();
    const writeCatalogSnapshot = (entries: ReadonlyArray<PersistedModelCatalogEntryInput>) =>
      writeProviderModelCatalogCache({ filePath: catalogCachePath, entries }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("failed to persist provider model catalogs", {
            path: catalogCachePath,
            issues: cause.toString(),
          }),
        ),
      );
    // Registered before the writer fiber: finalizers run LIFO, so at scope close
    // the writer is interrupted first and this then drains anything still queued.
    // The newest snapshot always reaches disk even on shutdown.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        // Queue.takeAll would block on an empty queue; takeUnsafe drains
        // synchronously so the newest queued snapshot wins.
        let latest: ReadonlyArray<PersistedModelCatalogEntryInput> | undefined;
        for (
          let taken = Queue.takeUnsafe(catalogWriteQueue);
          taken !== undefined;
          taken = Queue.takeUnsafe(catalogWriteQueue)
        ) {
          if (Exit.isSuccess(taken)) latest = taken.value;
        }
        return latest === undefined ? Effect.void : writeCatalogSnapshot(latest);
      }),
    );
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.flatMap(Queue.take(catalogWriteQueue), (first) => {
          // Coalesce bursts: each queued item is a full snapshot, so drain to the
          // newest before writing (e.g. several providers discovered at boot).
          let latest = first;
          for (
            let taken = Queue.takeUnsafe(catalogWriteQueue);
            taken !== undefined;
            taken = Queue.takeUnsafe(catalogWriteQueue)
          ) {
            if (Exit.isSuccess(taken)) latest = taken.value;
          }
          return writeCatalogSnapshot(latest);
        }),
      ),
    );
    const modelDiscoveryCache = makeProviderModelDiscoveryCache<ProviderDiscoveryError>({
      persistedCatalogs,
      onCatalogsChanged: (entries) => {
        Queue.offerUnsafe(catalogWriteQueue, entries);
      },
    });
    const snapshotRefreshAdmission = Semaphore.makeUnsafe(2);
    const snapshotRefreshInflight = new Set<string>();
    const applyProviderStartOptions = <T extends { readonly provider: ProviderKind }>(
      parsed: T,
      providerOptions: ProviderStartOptions | undefined,
      replaceProviderOptions: boolean,
    ): T => {
      const base = { ...parsed } as Record<string, unknown>;
      if (parsed.provider === "codex" || parsed.provider === "claudeAgent") {
        delete base.binaryPath;
      }
      if (replaceProviderOptions) {
        const optionKeys = isSupportedProviderKind(parsed.provider)
          ? (PROVIDER_DISCOVERY_OPTION_KEYS[parsed.provider] ?? [])
          : [];
        for (const key of optionKeys) {
          delete base[key];
        }
      }
      // Kilo is retired and has no start-options slot; it decodes to opencode.
      const providerConfig =
        parsed.provider === "kilo" ? undefined : providerOptions?.[parsed.provider];
      if (!providerConfig || typeof providerConfig !== "object") {
        return base as T;
      }
      const overlay = Object.fromEntries(
        Object.entries(providerConfig).filter(([, value]) => value !== undefined && value !== ""),
      );
      return { ...base, ...overlay } as T;
    };

    const resolveDiscoveryInput = <
      T extends { readonly provider: ProviderKind; readonly instanceId?: string | undefined },
    >(
      parsed: T,
    ): Effect.Effect<
      T & {
        readonly provider: ProviderKind;
        readonly instanceId: string;
        readonly instanceEnabled: boolean;
      },
      ProviderValidationError,
      never
    > =>
      Effect.gen(function* () {
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.orElseSucceed(() => gateBetaOnlyProviders(DEFAULT_SERVER_SETTINGS)),
        );
        const instance = resolveProviderInstance(settings, {
          provider: parsed.provider,
          ...(parsed.instanceId ? { instanceId: parsed.instanceId } : {}),
        });
        if (!instance) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.resolveDiscoveryInput",
            issue: `Unknown provider instance '${parsed.instanceId}'.`,
          });
        }
        if (parsed.provider !== instance.driver) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.resolveDiscoveryInput",
            issue: `Requested provider '${parsed.provider}' does not match provider instance '${instance.instanceId}' driver '${instance.driver}'.`,
          });
        }
        const resolved = {
          ...parsed,
          provider: instance.driver as ProviderKind,
          instanceId: instance.instanceId,
          instanceEnabled: instance.enabled,
        } as T & {
          readonly provider: ProviderKind;
          readonly instanceId: string;
          readonly instanceEnabled: boolean;
        };
        if (!instance.enabled) return resolved;
        const providerOptions = yield* Effect.tryPromise({
          try: async () =>
            selectClaudeState(
              instance.instanceId,
              await selectCodexState(
                instance.instanceId,
                withServerSelectedAgentProgram(
                  instance,
                  providerStartOptionsFromInstance(instance),
                ),
              ),
            ),
          catch: (cause) =>
            new ProviderValidationError({
              operation: "ProviderDiscoveryService.resolveDiscoveryInput",
              issue: cause instanceof Error ? cause.message : "历史与账户目录无法验证。",
              cause,
            }),
        }).pipe(
          withDiscoveryDeadline({
            operation: "account preparation",
            provider: instance.driver,
            instanceId: instance.instanceId,
            timeoutMs: discoveryPrepareTimeoutMs,
          }),
          Effect.mapError((error) =>
            error instanceof ProviderDiscoveryTimeoutError
              ? new ProviderValidationError({
                  operation: "ProviderDiscoveryService.resolveDiscoveryInput",
                  issue: "账户准备超时，请稍后重试。",
                  cause: error,
                })
              : error,
          ),
        );
        return applyProviderStartOptions(
          resolved,
          providerOptions,
          parsed.instanceId !== undefined,
        );
      });

    const getComposerCapabilities: ProviderDiscoveryServiceShape["getComposerCapabilities"] = (
      input,
    ) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.getComposerCapabilities",
          schema: ProviderGetComposerCapabilitiesInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          return disabledCapabilitiesForProvider(resolved.provider);
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        const capabilities = adapter.getComposerCapabilities
          ? yield* adapter.getComposerCapabilities()
          : disabledCapabilitiesForProvider(resolved.provider);
        // The unified Moss skills catalog backs skill discovery for every
        // provider, including ones without native skill support.
        return {
          ...capabilities,
          supportsSkillMentions: true,
          supportsSkillDiscovery: true,
        };
      });

    const listSkills: ProviderDiscoveryServiceShape["listSkills"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listSkills",
          schema: ProviderListSkillsInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          return {
            skills: [],
            source: "disabled",
            cached: false,
          };
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        const nativeResult: ProviderListSkillsResult | null = adapter.listSkills
          ? yield* adapter.listSkills(resolved).pipe(
              withDiscoveryDeadline({
                operation: "skill listing",
                provider: resolved.provider,
                instanceId: resolved.instanceId,
                timeoutMs: nativeListingTimeoutMs,
              }),
              Effect.catch((error) =>
                Effect.logWarning(
                  "provider-native skill discovery failed; serving the Moss skills catalog only",
                  { provider: resolved.provider, error },
                ).pipe(Effect.as(null)),
              ),
            )
          : null;
        const catalogSkills = yield* Effect.tryPromise(() =>
          discoverSkillsCatalog({
            cwd: parsed.cwd,
            homeDir: serverConfig.homeDir,
            mossBaseDir: serverConfig.baseDir,
            provider: resolved.provider,
            ...(parsed.forceReload !== undefined ? { forceReload: parsed.forceReload } : {}),
            ...(parsed.agentDir !== undefined ? { agentDir: parsed.agentDir } : undefined),
          }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("moss skills catalog discovery failed", {
              provider: resolved.provider,
              cause,
            }).pipe(Effect.as([] as ProviderSkillDescriptor[])),
          ),
        );
        const merged = mergeSkillsIntoCatalog({
          native: nativeResult?.skills ?? [],
          catalog: catalogSkills,
        });
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.orElseSucceed(() => gateBetaOnlyProviders(DEFAULT_SERVER_SETTINGS)),
        );
        return {
          skills: parsed.includeDisabled
            ? merged
            : filterDisabledSkills(merged, settings.skills.disabled),
          source: nativeResult?.source ? `${nativeResult.source}+moss.catalog` : "moss.catalog",
          cached: nativeResult?.cached ?? false,
        } satisfies ProviderListSkillsResult;
      });

    const listCommands: ProviderDiscoveryServiceShape["listCommands"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listCommands",
          schema: ProviderListCommandsInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          return {
            commands: [],
            source: "disabled",
            cached: false,
          };
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.listCommands) {
          return {
            commands: [],
            source: "unsupported",
            cached: false,
          };
        }
        if (resolved.provider !== "claudeAgent") {
          return yield* adapter.listCommands(resolved);
        }
        // Server-owned like the session start options, so discovery lists the
        // same commands a new Claude session will actually have.
        const settings = yield* serverSettings.getSettings.pipe(
          Effect.orElseSucceed(() => gateBetaOnlyProviders(DEFAULT_SERVER_SETTINGS)),
        );
        return yield* adapter.listCommands({
          ...resolved,
          enableArtifacts: settings.providers.claudeAgent.enableArtifacts,
        });
      });

    const listPlugins: ProviderDiscoveryServiceShape["listPlugins"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listPlugins",
          schema: ProviderListPluginsInput,
          payload: input,
        });

        const nativeLaneEffect: Effect.Effect<ProviderListPluginsResult, never, never> = Effect.gen(
          function* () {
            const resolved = yield* resolveDiscoveryInput(parsed);
            if (!resolved.instanceEnabled) {
              return {
                marketplaces: [],
                marketplaceLoadErrors: [],
                remoteSyncError: null,
                featuredPluginIds: [],
                source: "disabled",
                cached: false,
              } satisfies ProviderListPluginsResult;
            }
            const adapter = yield* registry.getByProvider(resolved.provider);
            if (!adapter.listPlugins) {
              return {
                marketplaces: [],
                marketplaceLoadErrors: [],
                remoteSyncError: null,
                featuredPluginIds: [],
                source: "unsupported",
                cached: false,
              } satisfies ProviderListPluginsResult;
            }
            return yield* adapter.listPlugins(resolved).pipe(
              withDiscoveryDeadline({
                operation: "plugin listing",
                provider: resolved.provider,
                instanceId: resolved.instanceId,
                timeoutMs: nativeListingTimeoutMs,
              }),
            );
          },
        ).pipe(
          Effect.catch((error) =>
            Effect.logWarning(
              "provider-native plugin discovery failed; serving the Moss plugin catalog only",
              { provider: parsed.provider, error },
            ).pipe(
              Effect.as({
                marketplaces: [],
                marketplaceLoadErrors: [
                  {
                    marketplacePath: `${parsed.provider}${PROVIDER_PLUGIN_LISTING_LOAD_ERROR_SUFFIX}`,
                    message:
                      error instanceof Error
                        ? error.message
                        : "Provider-native plugin discovery failed.",
                  },
                ],
                remoteSyncError: null,
                featuredPluginIds: [],
                source: "error",
                cached: false,
              } satisfies ProviderListPluginsResult),
            ),
          ),
        );

        const mossCatalogEffect = Effect.tryPromise(() =>
          discoverMossPluginCatalog({ cwd: parsed.cwd ?? null }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("moss plugin catalog discovery failed", {
              provider: parsed.provider,
              cause,
            }).pipe(Effect.as({ marketplace: null, loadErrors: [] })),
          ),
        );

        const remoteCatalogTimeoutMs = Math.min(nativeListingTimeoutMs, 8_000);
        const remoteCatalogEffect = parsed.catalog
          ? Effect.tryPromise(() =>
              browseMossMarketplace({
                kind: "plugin",
                stateDir: serverConfig.stateDir,
                query: parsed.catalog,
                forceReload: parsed.forceReload,
              }),
            ).pipe(
              withDiscoveryDeadline({
                operation: "remote plugin catalog",
                provider: parsed.provider,
                instanceId: parsed.instanceId ?? parsed.provider,
                timeoutMs: remoteCatalogTimeoutMs,
              }),
              Effect.catchCause((cause) =>
                Effect.logWarning("remote Moss plugin catalog discovery failed", {
                  provider: parsed.provider,
                  cause,
                }).pipe(Effect.as(undefined)),
              ),
            )
          : Effect.succeed(undefined);

        // Run local Moss catalog, remote aggregated catalog, and provider-native
        // discovery in parallel so disabled or stalled CLIs never hide or block
        // Moss's own marketplace.
        const { nativeResult, mossCatalog, remoteCatalog } = yield* Effect.all(
          {
            nativeResult: nativeLaneEffect,
            mossCatalog: mossCatalogEffect,
            remoteCatalog: remoteCatalogEffect,
          },
          { concurrency: "unbounded" },
        );

        const mossMarketplace = mossCatalog.marketplace;
        const nativeMarketplaces = mossMarketplace
          ? nativeResult.marketplaces.filter(
              (marketplace) => marketplace.path !== mossMarketplace.path,
            )
          : nativeResult.marketplaces;
        return {
          ...nativeResult,
          marketplaces: mossMarketplace
            ? [mossMarketplace, ...nativeMarketplaces]
            : nativeMarketplaces,
          marketplaceLoadErrors: [...mossCatalog.loadErrors, ...nativeResult.marketplaceLoadErrors],
          source: mossMarketplace
            ? nativeResult.source && nativeResult.source !== "disabled"
              ? `${nativeResult.source}+moss.plugins`
              : "moss.plugins"
            : nativeResult.source,
          ...(remoteCatalog ? { catalog: remoteCatalog } : {}),
        } satisfies ProviderListPluginsResult;
      });

    const cachedMossCatalogPluginDetail = (input: {
      readonly pluginName: string;
      readonly marketplacePath?: string | null | undefined;
      readonly remoteMarketplaceName?: string | null | undefined;
    }) => {
      const catalogRoot = mossPluginCatalogRoot(serverConfig.stateDir);
      const targetsMossCatalog =
        input.remoteMarketplaceName === MOSS_PLUGIN_CATALOG_MARKETPLACE_NAME ||
        isMossPluginCatalogMarketplacePath(catalogRoot, input.marketplacePath);
      if (!targetsMossCatalog) return null;
      const entry = mossPluginCatalogEntryForPluginId(
        `${input.pluginName}@${MOSS_PLUGIN_CATALOG_MARKETPLACE_NAME}`,
      );
      if (!entry) return null;
      const marketplacePath =
        input.marketplacePath ?? mossPluginCatalogMarketplacePath(catalogRoot);
      const logoUrl = mossPluginCatalogIconUrl(MOSS_PLUGIN_CATALOG_DEFAULT_BASE_URL, entry);
      const summary = {
        id: `${entry.name}@${MOSS_PLUGIN_CATALOG_MARKETPLACE_NAME}`,
        remotePluginId: null,
        name: entry.name,
        version: entry.version,
        localVersion: null,
        shareContext: null,
        availability: "AVAILABLE" as const,
        keywords: [],
        source: { type: "local" as const, path: marketplacePath },
        installed: false,
        enabled: false,
        installPolicy: "AVAILABLE" as const,
        installPolicySource: null,
        authPolicy: "ON_USE" as const,
        interface: {
          displayName: entry.displayName,
          shortDescription: entry.description,
          longDescription: entry.description,
          developerName: entry.developerName,
          category: entry.category,
          capabilities: [],
          websiteUrl: entry.websiteUrl,
          privacyPolicyUrl: null,
          termsOfServiceUrl: null,
          defaultPrompt: null,
          brandColor: null,
          composerIcon: null,
          composerIconUrl: null,
          logo: null,
          logoDark: null,
          logoUrl,
          logoUrlDark: null,
          screenshots: [],
          screenshotUrls: [],
        },
      };
      return {
        plugin: {
          marketplaceName: MOSS_PLUGIN_CATALOG_MARKETPLACE_NAME,
          marketplacePath,
          summary,
          shareUrl: null,
          description: entry.description,
          skills: entry.skills.map((skill) => ({
            name: skill.name,
            description: skill.description,
            path: `${marketplacePath}/plugins/${entry.name}/skills/${skill.name}/SKILL.md`,
            enabled: true,
          })),
          hooks: [],
          apps: [],
          appTemplates: [],
          mcpServers: [...entry.mcpServers],
        },
        source: "moss.catalog-metadata",
        cached: true,
      };
    };

    const readPlugin: ProviderDiscoveryServiceShape["readPlugin"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.readPlugin",
          schema: ProviderReadPluginInput,
          payload: input,
        });
        if (
          typeof parsed.marketplacePath === "string" &&
          isMossPluginMarketplacePath(parsed.marketplacePath)
        ) {
          const marketplacePath = parsed.marketplacePath;
          return yield* Effect.tryPromise(() =>
            readMossPluginDetail({
              marketplacePath,
              pluginName: parsed.pluginName,
            }),
          ).pipe(
            Effect.map((plugin) => ({
              plugin,
              source: "moss.plugins",
              cached: false,
            })),
            Effect.mapError(
              (error) =>
                new ProviderValidationError({
                  operation: "ProviderDiscoveryService.readPlugin",
                  issue: error instanceof Error ? error.message : String(error),
                  cause: error,
                }),
            ),
          );
        }
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          const catalogDetail = cachedMossCatalogPluginDetail(parsed);
          if (catalogDetail) return catalogDetail;
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.readPlugin",
            issue: `Provider instance '${resolved.instanceId}' is disabled in Moss settings.`,
          });
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.readPlugin) {
          const catalogDetail = cachedMossCatalogPluginDetail(parsed);
          if (catalogDetail) return catalogDetail;
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.readPlugin",
            issue: `Plugin discovery is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.readPlugin(resolved);
      });

    const installPlugin: ProviderDiscoveryServiceShape["installPlugin"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.installPlugin",
          schema: ProviderInstallPluginInput,
          payload: input,
        });
        if (
          typeof parsed.marketplacePath === "string" &&
          isMossPluginMarketplacePath(parsed.marketplacePath)
        ) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.installPlugin",
            issue: "Moss catalog resources are not native Codex plugins.",
          });
        }
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.installPlugin) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.installPlugin",
            issue: `Plugin installation is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.installPlugin(resolved);
      });

    const addMarketplace: ProviderDiscoveryServiceShape["addMarketplace"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.addMarketplace",
          schema: ProviderAddMarketplaceInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.addMarketplace) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.addMarketplace",
            issue: `Marketplace installation is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.addMarketplace(resolved);
      });

    const removeMarketplace: ProviderDiscoveryServiceShape["removeMarketplace"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.removeMarketplace",
          schema: ProviderRemoveMarketplaceInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.removeMarketplace) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.removeMarketplace",
            issue: `Marketplace removal is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.removeMarketplace(resolved);
      });

    const upgradeMarketplace: ProviderDiscoveryServiceShape["upgradeMarketplace"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.upgradeMarketplace",
          schema: ProviderUpgradeMarketplaceInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.upgradeMarketplace) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.upgradeMarketplace",
            issue: `Marketplace upgrades are unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.upgradeMarketplace(resolved);
      });

    const uninstallPlugin: ProviderDiscoveryServiceShape["uninstallPlugin"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.uninstallPlugin",
          schema: ProviderUninstallPluginInput,
          payload: input,
        });
        if (parsed.pluginId.startsWith("moss:")) {
          if (!parsed.cwd || !options.pluginApprovalService) {
            return yield* new ProviderValidationError({
              operation: "ProviderDiscoveryService.uninstallPlugin",
              issue: "Moss plugin authorization is unavailable on this server boundary.",
            });
          }
          const projectionAuthority = yield* resolveProjectionAuthorityForMutation(
            "ProviderDiscoveryService.uninstallPlugin",
          );
          yield* Effect.promise(() =>
            options.pluginApprovalService!.revoke({
              cwd: parsed.cwd!,
              pluginId: parsed.pluginId,
              ...(projectionAuthority ? { projectionAuthority } : {}),
            }),
          );
          return {};
        }
        const cwd = parsed.cwd;
        if (cwd) {
          const mossCatalog = yield* Effect.tryPromise(() =>
            discoverMossPluginCatalog({ cwd }),
          ).pipe(
            Effect.mapError(
              (error) =>
                new ProviderValidationError({
                  operation: "ProviderDiscoveryService.uninstallPlugin",
                  issue: "Unable to verify canonical Moss plugin ownership.",
                  cause: error,
                }),
            ),
          );
          if (mossCatalog.marketplace?.plugins.some((plugin) => plugin.id === parsed.pluginId)) {
            return yield* new ProviderValidationError({
              operation: "ProviderDiscoveryService.uninstallPlugin",
              issue: "Moss catalog resources must be removed through the canonical resource API.",
            });
          }
        }
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.uninstallPlugin) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.uninstallPlugin",
            issue: `Plugin removal is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.uninstallPlugin(resolved);
      });

    const setPluginEnabled: ProviderDiscoveryServiceShape["setPluginEnabled"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.setPluginEnabled",
          schema: ProviderSetPluginEnabledInput,
          payload: input,
        });
        if (parsed.pluginId.startsWith("moss:")) {
          if (!parsed.cwd || !options.pluginApprovalService) {
            return yield* new ProviderValidationError({
              operation: "ProviderDiscoveryService.setPluginEnabled",
              issue: "Moss plugin authorization is unavailable on this server boundary.",
            });
          }
          const runtime = yield* Effect.tryPromise(() =>
            discoverMossPluginRuntime({ cwd: parsed.cwd! }),
          ).pipe(
            Effect.mapError(
              (error) =>
                new ProviderValidationError({
                  operation: "ProviderDiscoveryService.setPluginEnabled",
                  issue: "Unable to discover the canonical Moss plugin for authorization.",
                  cause: error,
                }),
            ),
          );
          const plugin = runtime.plugins.find((candidate) => candidate.id === parsed.pluginId);
          if (!plugin) {
            return yield* new ProviderValidationError({
              operation: "ProviderDiscoveryService.setPluginEnabled",
              issue: `Canonical Moss plugin '${parsed.pluginId}' was not found in the workspace.`,
            });
          }
          const projectionAuthority = yield* resolveProjectionAuthorityForMutation(
            "ProviderDiscoveryService.setPluginEnabled",
          );
          yield* Effect.tryPromise(() =>
            options.pluginApprovalService!.authorize({
              cwd: parsed.cwd!,
              plugin,
              enabled: parsed.enabled,
              ...(projectionAuthority ? { projectionAuthority } : {}),
            }),
          ).pipe(
            Effect.mapError(
              (error) =>
                new ProviderValidationError({
                  operation: "ProviderDiscoveryService.setPluginEnabled",
                  issue: error instanceof Error ? error.message : String(error),
                  cause: error,
                }),
            ),
          );
          return { status: "ok" } satisfies ProviderSetPluginEnabledResult;
        }
        const cwd = parsed.cwd;
        if (cwd) {
          const mossCatalog = yield* Effect.tryPromise(() =>
            discoverMossPluginCatalog({ cwd }),
          ).pipe(
            Effect.mapError(
              (error) =>
                new ProviderValidationError({
                  operation: "ProviderDiscoveryService.setPluginEnabled",
                  issue: "Unable to verify canonical Moss plugin ownership.",
                  cause: error,
                }),
            ),
          );
          if (mossCatalog.marketplace?.plugins.some((plugin) => plugin.id === parsed.pluginId)) {
            return yield* new ProviderValidationError({
              operation: "ProviderDiscoveryService.setPluginEnabled",
              issue: "Moss catalog resources must be updated through the canonical resource API.",
            });
          }
        }
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.setPluginEnabled) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.setPluginEnabled",
            issue: `Plugin configuration is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.setPluginEnabled(resolved);
      });

    const listApps: ProviderDiscoveryServiceShape["listApps"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listApps",
          schema: ProviderListAppsInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.listApps) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.listApps",
            issue: `App discovery is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.listApps(resolved);
      });

    const setAppEnabled: ProviderDiscoveryServiceShape["setAppEnabled"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.setAppEnabled",
          schema: ProviderSetAppEnabledInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.setAppEnabled) {
          return yield* new ProviderValidationError({
            operation: "ProviderDiscoveryService.setAppEnabled",
            issue: `App configuration is unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* adapter.setAppEnabled(resolved);
      });

    const connectorOperation = <
      K extends
        | "readAppTools"
        | "readAppConnector"
        | "readAppConnectorTerms"
        | "startAppConnection"
        | "completeAppConnection",
    >(
      name: K,
      schema:
        | typeof ProviderReadAppToolsInput
        | typeof ProviderReadAppConnectorInput
        | typeof ProviderReadAppConnectorTermsInput
        | typeof ProviderStartAppConnectionInput
        | typeof ProviderCompleteAppConnectionInput,
      input: Parameters<ProviderDiscoveryServiceShape[K]>[0],
    ) =>
      Effect.gen(function* () {
        const operation = `ProviderDiscoveryService.${name}`;
        const parsed = yield* decodeInputOrValidationError({ operation, schema, payload: input });
        const resolved = yield* resolveDiscoveryInput(parsed);
        const adapter = yield* registry.getByProvider(resolved.provider);
        const method = adapter[name];
        if (!method) {
          return yield* new ProviderValidationError({
            operation,
            issue: `App connector operations are unavailable for provider '${resolved.provider}'.`,
          });
        }
        return yield* method(resolved as never);
      }) as ReturnType<ProviderDiscoveryServiceShape[K]>;

    const readAppTools: ProviderDiscoveryServiceShape["readAppTools"] = (input) =>
      connectorOperation("readAppTools", ProviderReadAppToolsInput, input);
    const readAppConnector: ProviderDiscoveryServiceShape["readAppConnector"] = (input) =>
      connectorOperation("readAppConnector", ProviderReadAppConnectorInput, input);
    const readAppConnectorTerms: ProviderDiscoveryServiceShape["readAppConnectorTerms"] = (input) =>
      connectorOperation("readAppConnectorTerms", ProviderReadAppConnectorTermsInput, input);
    const startAppConnection: ProviderDiscoveryServiceShape["startAppConnection"] = (input) =>
      connectorOperation("startAppConnection", ProviderStartAppConnectionInput, input);
    const completeAppConnection: ProviderDiscoveryServiceShape["completeAppConnection"] = (input) =>
      connectorOperation("completeAppConnection", ProviderCompleteAppConnectionInput, input);

    const listMcp: ProviderDiscoveryServiceShape["listMcp"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listMcp",
          schema: ProviderListMcpInput,
          payload: input,
        });
        const servers = yield* Effect.tryPromise(() =>
          discoverMcpCatalog({
            cwd: parsed.cwd ?? null,
            homeDir: serverConfig.homeDir,
            mossBaseDir: serverConfig.baseDir,
            provider: parsed.provider,
          }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("moss mcp catalog discovery failed", {
              provider: parsed.provider,
              cause,
            }).pipe(Effect.as([] as ProviderMcpServerDescriptor[])),
          ),
        );
        const remoteCatalogTimeoutMs = Math.min(nativeListingTimeoutMs, 8_000);
        const remoteCatalog = parsed.catalog
          ? yield* mcpCatalogReadAdmission
              .withPermitsIfAvailable(1)(
                Effect.tryPromise(() =>
                  browseMossMarketplace({
                    kind: "mcp",
                    stateDir: serverConfig.stateDir,
                    query: parsed.catalog,
                    forceReload: parsed.forceReload,
                  }),
                ).pipe(
                  withDiscoveryDeadline({
                    operation: "remote MCP catalog",
                    provider: parsed.provider,
                    instanceId: parsed.provider,
                    timeoutMs: remoteCatalogTimeoutMs,
                  }),
                  Effect.catchCause((cause) =>
                    Effect.logWarning("remote Moss MCP catalog discovery failed", {
                      provider: parsed.provider,
                      cause,
                    }).pipe(Effect.as(undefined)),
                  ),
                ),
              )
              .pipe(
                Effect.flatMap(
                  Option.match({
                    onNone: () =>
                      Effect.logWarning("remote Moss MCP catalog admission busy", {
                        provider: parsed.provider,
                      }).pipe(Effect.as(undefined)),
                    onSome: Effect.succeed,
                  }),
                ),
              )
          : undefined;
        return {
          servers,
          source: "moss.mcp-catalog",
          cached: false,
          ...(remoteCatalog ? { catalog: remoteCatalog } : {}),
        } satisfies ProviderListMcpResult;
      });

    const listModels: ProviderDiscoveryServiceShape["listModels"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listModels",
          schema: ProviderListModelsInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          return {
            models: [],
            source: "disabled",
            cached: false,
          };
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.listModels) {
          return {
            models: [],
            source: "unsupported",
            cached: false,
          };
        }
        const providerStatuses = yield* providerHealth.getStatuses;
        const status = providerStatuses.find(
          (entry) =>
            (entry.driver ?? entry.provider) === resolved.provider &&
            (entry.instanceId ?? entry.provider) === resolved.instanceId,
        );
        // Short-circuit uninstalled CLIs across every provider before spawning any
        // subprocess or returning a static fallback catalog (e.g. Devin).
        if (parsed.refresh !== "now") {
          const notInstalled =
            status?.readiness?.state === "notInstalled" ||
            (resolved.provider === "omp" &&
              status?.readiness?.state !== "ready" &&
              resolveOmpCliBinaryPath(resolved.binaryPath) === "omp");
          if (notInstalled) {
            return { models: [], source: "not-installed", cached: true };
          }
        }
        const listModelsFromAdapter = adapter.listModels;
        const discover = (input: Parameters<typeof listModelsFromAdapter>[0]) =>
          Effect.suspend(() => listModelsFromAdapter(input)).pipe(
            Effect.flatMap((result) =>
              isolateMalformedModelDescriptors({ provider: resolved.provider, result }),
            ),
          );
        const allowCwdFallback = parsed.cwd === undefined;
        // OMP uses the shared persisted disk cache with a shorter 5-minute fresh window so
        // cold restarts answer immediately via SWR instead of blocking 30s on `omp models`.
        if (resolved.provider === "omp") {
          const cacheKey = providerModelDiscoveryCacheKey(resolved);
          return yield* modelDiscoveryCache.lookup(cacheKey, discover(resolved), parsed.refresh, {
            freshTtlMs: OMP_MODEL_DISCOVERY_FRESH_TTL_MS,
            allowCwdFallback,
          });
        }
        const discoveryInput =
          resolved.provider === "opencode"
            ? {
                ...resolved,
                cwd: resolved.cwd
                  ? expandHomePath(resolved.cwd)
                  : providerNeutralDirectory(serverConfig.stateDir),
              }
            : resolved;
        const cacheKey = providerModelDiscoveryCacheKey(discoveryInput);
        const runtimeVersion =
          resolved.provider === "claudeAgent" ? (status?.version ?? null) : undefined;
        // OpenCode discovery shells out to the CLI, which reads its own config
        // file. Editing that file (for example renaming a model) changes nothing
        // else in the key, so fold in a fingerprint of the files the CLI will
        // actually read. Without this, the fresh window and the persisted
        // snapshot keep serving the old names across restarts.
        const configFingerprint =
          resolved.provider === "opencode"
            ? yield* Effect.tryPromise(() =>
                openCodeCompatibleConfigFingerprint({
                  homeDir: serverConfig.homeDir,
                  cwd: discoveryInput.cwd,
                  dataDirectoryName: OPENCODE_CLI_SPEC.dataDirectoryName,
                  env: buildProviderProcessEnv({
                    driver: "opencode",
                    instanceId: resolved.instanceId,
                    homeDir: serverConfig.homeDir,
                    isolationRootDir: serverConfig.stateDir,
                    skipHomePreparation: true,
                    // Only config locations matter here: skip the system proxy read.
                    readSystemProxy: () => ({}),
                    ...(resolved.environment !== undefined
                      ? { environment: resolved.environment }
                      : {}),
                  }),
                }),
              ).pipe(Effect.orElseSucceed(() => null))
            : undefined;
        return yield* modelDiscoveryCache.lookup(
          {
            ...cacheKey,
            ...(runtimeVersion !== undefined ? { runtimeVersion } : {}),
            ...(configFingerprint !== undefined ? { configFingerprint } : {}),
          },
          discover(
            discoveryInput.provider === "opencode" && !discoveryInput.serverUrl
              ? { ...discoveryInput, localConfigRevision: configFingerprint ?? "no-local-config" }
              : discoveryInput,
          ),
          parsed.refresh,
          { allowCwdFallback },
        );
      });

    const getCatalogSnapshot: NonNullable<ProviderDiscoveryServiceShape["getCatalogSnapshot"]> = (
      input,
    ) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.getCatalogSnapshot",
          schema: ProviderCatalogSnapshotInput,
          payload: input,
        });
        const providerStatuses = yield* providerHealth.getStatuses;
        const modelsByInstance: Record<string, ProviderCatalogInstanceModels> = {};
        const staleToRefresh: Array<{
          readonly provider: ProviderListModelsInput["provider"];
          readonly instanceId: ProviderCatalogInstanceModels["instanceId"];
        }> = [];
        for (const status of providerStatuses) {
          const rawProvider = status.driver ?? status.provider;
          if (!isDiscoveryProviderKind(rawProvider)) continue;
          if (status.enabled === false || status.readiness?.state !== "ready") continue;
          const instanceId = status.instanceId ?? rawProvider;
          const hit = modelDiscoveryCache.peekBestForInstance(
            rawProvider,
            instanceId,
            parsed.cwd ?? null,
            rawProvider === "omp" ? OMP_MODEL_DISCOVERY_FRESH_TTL_MS : undefined,
          );
          if (hit) {
            modelsByInstance[instanceId] = {
              provider: rawProvider,
              instanceId,
              models: hit.result.models,
              ...(hit.result.defaultModel ? { defaultModel: hit.result.defaultModel } : {}),
              cached: true,
              stale: hit.stale,
              source: hit.result.source ?? "cache",
            };
            if (hit.stale) staleToRefresh.push({ provider: rawProvider, instanceId });
            continue;
          }
          const fallback = staticFallbackModelsForProvider(rawProvider);
          if (fallback.models.length > 0) {
            modelsByInstance[instanceId] = {
              provider: rawProvider,
              instanceId,
              models: fallback.models,
              ...(fallback.defaultModel ? { defaultModel: fallback.defaultModel } : {}),
              cached: false,
              stale: true,
              source: "static-fallback",
            };
          }
          // A provider never discovered here is not started for a background listing; it is
          // discovered when someone uses it.
        }
        if (parsed.refreshStale !== false) {
          for (const target of staleToRefresh) {
            const inflightKey = `${target.provider}:${target.instanceId}:${parsed.cwd ?? ""}`;
            if (snapshotRefreshInflight.has(inflightKey)) continue;
            snapshotRefreshInflight.add(inflightKey);
            yield* snapshotRefreshAdmission
              .withPermits(1)(
                listModels({
                  provider: target.provider,
                  instanceId: target.instanceId,
                  ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
                }),
              )
              .pipe(
                Effect.catchCause(() => Effect.void),
                Effect.ensuring(Effect.sync(() => snapshotRefreshInflight.delete(inflightKey))),
                Effect.forkDetach,
              );
          }
        }
        return {
          providers: [...providerStatuses],
          modelsByInstance,
        } satisfies ProviderCatalogSnapshotResult;
      });

    const listAgents: ProviderDiscoveryServiceShape["listAgents"] = (input) =>
      Effect.gen(function* () {
        const parsed = yield* decodeInputOrValidationError({
          operation: "ProviderDiscoveryService.listAgents",
          schema: ProviderListAgentsInput,
          payload: input,
        });
        const resolved = yield* resolveDiscoveryInput(parsed);
        if (!resolved.instanceEnabled) {
          return {
            agents: [],
            source: "disabled",
            cached: false,
          };
        }
        const adapter = yield* registry.getByProvider(resolved.provider);
        if (!adapter.listAgents) {
          return {
            agents: [],
            source: "unsupported",
            cached: false,
          };
        }
        return yield* adapter.listAgents(resolved);
      });

    return {
      catalogSelection,
      getComposerCapabilities,
      listCommands,
      listSkills,
      listPlugins,
      readPlugin,
      addMarketplace,
      removeMarketplace,
      upgradeMarketplace,
      installPlugin,
      uninstallPlugin,
      setPluginEnabled,
      listApps,
      setAppEnabled,
      readAppTools,
      readAppConnector,
      readAppConnectorTerms,
      startAppConnection,
      completeAppConnection,
      listModels,
      getCatalogSnapshot,
      listAgents,
      listMcp,
    } satisfies ProviderDiscoveryServiceShape;
  });

export const ProviderDiscoveryServiceLive = Layer.effect(ProviderDiscoveryService, make());

export function makeProviderDiscoveryServiceLive(options?: ProviderDiscoveryServiceLiveOptions) {
  return Layer.effect(ProviderDiscoveryService, make(options));
}
