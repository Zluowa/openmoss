// FILE: ProviderDiscoveryService.test.ts
// Purpose: Verifies the discovery service merges provider-native skills with the
//          unified Moss catalog, filters user-disabled skills, and reports
//          skill discovery as supported for every provider.
// Layer: Server provider tests

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type {
  ProviderComposerCapabilities,
  ProviderKind,
  ProviderListAgentsResult,
  ProviderListCommandsResult,
  ProviderListModelsResult,
  ProviderListPluginsResult,
  ProviderListSkillsResult,
  ServerProviderStatus,
} from "@moss/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Layer, Stream } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  deriveServerPaths,
  resolveDefaultChatWorkspaceRoot,
  resolveDefaultGroupsWorkspaceRoot,
  resolveDefaultStudioWorkspaceRoot,
  ServerConfig,
  type ServerConfigShape,
} from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { ServerSecretStoreLive } from "../../auth/Layers/ServerSecretStore.ts";
import {
  canonicalizeCodexHomeIdentityPath,
  readCodexCredentialFence,
  type CodexCredentialScopeInput,
} from "../../codexHomeIdentity.ts";
import { buildCodexProcessEnv } from "../../codexProcessEnv.ts";
import { codexStateBindingReference } from "../codexStateBinding.ts";
import {
  claudeStateBindingReference,
  readClaudeStateBinding,
  type ClaudeStateBindingOptions,
} from "../claudeStateBinding.ts";
import type { ProviderAdapterError } from "../Errors.ts";
import { ProviderAdapterRequestError } from "../Errors.ts";
import type { ProviderAdapterShape } from "../Services/ProviderAdapter.ts";
import { ProviderAdapterRegistry } from "../Services/ProviderAdapterRegistry.ts";
import { ProviderDiscoveryService } from "../Services/ProviderDiscoveryService.ts";
import { ProviderHealth } from "../Services/ProviderHealth.ts";
import { clearSkillsCatalogCacheForTests } from "../skillsCatalog.ts";
import {
  makeProviderDiscoveryServiceLive,
  ProviderDiscoveryServiceLive,
  type ProviderDiscoveryServiceLiveOptions,
} from "./ProviderDiscoveryService.ts";

let root: string;
let homeDir: string;
let baseDir: string;
let cwd: string;

async function writeSkill(skillDir: string, name: string): Promise<void> {
  await mkdir(skillDir, { recursive: true });
  await writeFile(
    path.join(skillDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${name} description\n---\n\n# ${name}\n`,
  );
}

const makeConfigLayer = (getStatuses: () => readonly ServerProviderStatus[] = () => []) =>
  Layer.effect(
    ServerConfig,
    Effect.gen(function* () {
      const derived = yield* deriveServerPaths(baseDir, undefined);
      return {
        mode: "web",
        port: 0,
        host: undefined,
        cwd,
        homeDir,
        chatWorkspaceRoot: resolveDefaultChatWorkspaceRoot({ homeDir }),
        studioWorkspaceRoot: resolveDefaultStudioWorkspaceRoot({ homeDir }),
        groupsWorkspaceRoot: resolveDefaultGroupsWorkspaceRoot({ homeDir }),
        baseDir,
        ...derived,
        staticDir: undefined,
        devUrl: undefined,
        publicUrl: undefined,
        allowInsecureRemote: false,
        noBrowser: true,
        authToken: undefined,
        autoBootstrapProjectFromCwd: false,
        logProviderEvents: false,
        logWebSocketEvents: false,
      } satisfies ServerConfigShape;
    }),
  ).pipe(
    Layer.provideMerge(
      Layer.succeed(ProviderHealth, {
        getStatuses: Effect.sync(getStatuses),
        refresh: Effect.sync(getStatuses),
        updateProvider: () => Effect.die("Provider updates are not used by discovery tests."),
        installProvider: () => Effect.die("Provider installs are not used by discovery tests."),
        startLogin: () => Effect.die("Provider login is not used by discovery tests."),
        cancelLogin: () => Effect.die("Provider login is not used by discovery tests."),
        streamChanges: Stream.empty,
      }),
    ),
  );

const makeRegistryLayer = (adapter: Partial<ProviderAdapterShape<ProviderAdapterError>>) =>
  Layer.succeed(ProviderAdapterRegistry, {
    getByProvider: () => Effect.succeed(adapter as ProviderAdapterShape<ProviderAdapterError>),
    listProviders: () => Effect.succeed([]),
  });

const runListSkills = (input: {
  adapter: Partial<ProviderAdapterShape<ProviderAdapterError>>;
  disabled?: string[];
  includeDisabled?: boolean;
  provider: Exclude<ProviderKind, "gemini" | "kilo">;
}) => {
  const baseLayer = Layer.mergeAll(
    makeConfigLayer(),
    ServerSettingsService.layerTest({ skills: { disabled: input.disabled ?? [] } }),
    makeRegistryLayer(input.adapter),
  ).pipe(Layer.provideMerge(NodeServices.layer));
  const testLayer = ProviderDiscoveryServiceLive.pipe(Layer.provideMerge(baseLayer));
  const program = Effect.gen(function* () {
    const discovery = yield* ProviderDiscoveryService;
    return yield* discovery.listSkills({
      provider: input.provider,
      cwd,
      ...(input.includeDisabled !== undefined ? { includeDisabled: input.includeDisabled } : {}),
    });
  }).pipe(Effect.provide(testLayer));
  return Effect.runPromise(
    program as unknown as Effect.Effect<ProviderListSkillsResult, never, never>,
  );
};

const runListModels = (input: {
  adapter: Partial<ProviderAdapterShape<ProviderAdapterError>>;
  enabled: boolean;
}) => {
  const baseLayer = Layer.mergeAll(
    makeConfigLayer(),
    ServerSettingsService.layerTest({
      providers: {
        cursor: {
          enabled: input.enabled,
        },
      },
    }),
    makeRegistryLayer(input.adapter),
  ).pipe(Layer.provideMerge(NodeServices.layer));
  const testLayer = ProviderDiscoveryServiceLive.pipe(Layer.provideMerge(baseLayer));
  const program = Effect.gen(function* () {
    const discovery = yield* ProviderDiscoveryService;
    return yield* discovery.listModels({ provider: "cursor" });
  }).pipe(Effect.provide(testLayer));
  return Effect.runPromise(
    program as unknown as Effect.Effect<ProviderListModelsResult, never, never>,
  );
};

const runDiscovery = <A>(input: {
  adapter: Partial<ProviderAdapterShape<ProviderAdapterError>>;
  settings?: Parameters<typeof ServerSettingsService.layerTest>[0];
  stateBindingSecrets?: boolean;
  options?: ProviderDiscoveryServiceLiveOptions;
  effect: Effect.Effect<A, unknown, ProviderDiscoveryService>;
}) => {
  const baseLayer = Layer.mergeAll(
    makeConfigLayer(),
    ...(input.stateBindingSecrets
      ? [ServerSecretStoreLive.pipe(Layer.provide(makeConfigLayer()))]
      : []),
    ServerSettingsService.layerTest(input.settings),
    makeRegistryLayer(input.adapter),
  ).pipe(Layer.provideMerge(NodeServices.layer));
  const testLayer = (
    input.options ? makeProviderDiscoveryServiceLive(input.options) : ProviderDiscoveryServiceLive
  ).pipe(Layer.provideMerge(baseLayer));
  return Effect.runPromise(input.effect.pipe(Effect.provide(testLayer)) as Effect.Effect<A, never>);
};

beforeEach(async () => {
  clearSkillsCatalogCacheForTests();
  root = mkdtempSync(path.join(os.tmpdir(), "discovery-service-"));
  homeDir = path.join(root, "home");
  baseDir = path.join(homeDir, ".moss");
  cwd = path.join(root, "repo");
  await mkdir(cwd, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// Not on Windows: the temp folder sits inside the user profile there, so skill discovery walking
// up from it finds the real ~/.agents and ~/.codex skills.
describe.skipIf(process.platform === "win32")("ProviderDiscoveryService.listSkills", () => {
  it("serves the unified catalog for providers without native skill discovery", async () => {
    await writeSkill(path.join(baseDir, "skills", "portable"), "portable");

    const result = await runListSkills({ adapter: {}, provider: "antigravity" });

    expect(result.skills.map((skill) => skill.name)).toEqual(["portable"]);
  });

  it("prefers provider-native entries and appends catalog-only skills", async () => {
    await writeSkill(path.join(baseDir, "skills", "shared"), "shared");
    await writeSkill(path.join(baseDir, "skills", "portable"), "portable");

    const nativeShared = {
      name: "shared",
      path: path.join(homeDir, ".codex", "skills", "shared", "SKILL.md"),
      enabled: true,
      scope: "user",
    };
    const result = await runListSkills({
      adapter: {
        listSkills: () =>
          Effect.succeed({ skills: [nativeShared], source: "codex-app-server", cached: false }),
      },
      provider: "codex",
    });

    const shared = result.skills.find((skill) => skill.name === "shared");
    expect(shared?.path).toBe(nativeShared.path);
    expect(result.skills.some((skill) => skill.name === "portable")).toBe(true);
  });

  it("filters user-disabled skills from merged results", async () => {
    await writeSkill(path.join(baseDir, "skills", "portable"), "portable");
    await writeSkill(path.join(baseDir, "skills", "muted"), "muted");

    const result = await runListSkills({
      adapter: {},
      disabled: ["Muted"],
      provider: "opencode",
    });

    expect(result.skills.map((skill) => skill.name)).toEqual(["portable"]);
  });

  it("retains disabled native and portable skills for management while the composer stays filtered", async () => {
    await writeSkill(path.join(baseDir, "skills", "portable"), "portable");
    const input = {
      adapter: {
        listSkills: () =>
          Effect.succeed({
            skills: [{ name: "creator:build", path: "/managed/creator/SKILL.md", enabled: true }],
            source: "native",
            cached: false,
          }),
      },
      disabled: ["Creator:Build", "PORTABLE"],
      provider: "codex" as const,
    };
    expect((await runListSkills(input)).skills).toEqual([]);
    const managed = await runListSkills({ ...input, includeDisabled: true });
    expect(managed.skills.map((skill) => skill.name).sort()).toEqual(["creator:build", "portable"]);
    expect((await runListSkills({ ...input, includeDisabled: false })).skills).toEqual([]);
  });

  it("falls back to the catalog when native discovery fails", async () => {
    await writeSkill(path.join(baseDir, "skills", "portable"), "portable");

    const result = await runListSkills({
      adapter: {
        listSkills: () =>
          Effect.fail(
            new ProviderAdapterRequestError({
              provider: "codex",
              method: "skills/list",
              detail: "codex binary missing",
            }),
          ),
      },
      provider: "codex",
    });

    expect(result.skills.map((skill) => skill.name)).toEqual(["portable"]);
  });
});

describe("ProviderDiscoveryService provider instances", () => {
  it("binds all four Claude discovery RPCs to server-selected private accounts", async () => {
    const source = path.join(root, "shared-projects");
    const privateHomes = [path.join(root, "claude-work"), path.join(root, "claude-own")];
    await mkdir(source, { recursive: true });
    for (const [index, directory] of privateHomes.entries()) {
      await mkdir(path.join(directory, ".claude"), { recursive: true });
      await writeFile(
        path.join(directory, ".claude", ".credentials.json"),
        JSON.stringify({ fixture: index }),
      );
    }
    const captured: ClaudeStateBindingOptions[] = [];
    const capture = <T>(options: ClaudeStateBindingOptions, result: T) =>
      Effect.sync(() => {
        captured.push(options);
        return result;
      });
    await runDiscovery({
      stateBindingSecrets: true,
      adapter: {
        listModels: (input) => capture(input, { models: [], source: "stub", cached: false }),
        listCommands: (input) => capture(input, { commands: [], source: "stub", cached: false }),
        listSkills: (input) => capture(input, { skills: [], source: "stub", cached: false }),
        listPlugins: (input) =>
          capture(input, {
            marketplaces: [],
            marketplaceLoadErrors: [],
            remoteSyncError: null,
            featuredPluginIds: [],
            source: "stub",
            cached: false,
          }),
      },
      settings: {
        providers: { claudeAgent: { shareStateAcrossAccounts: true, sharedProjectsPath: source } },
        providerInstances: Object.fromEntries(
          ["claude_work", "claude_own"].map((id, index) => [
            id,
            {
              driver: "claudeAgent",
              config: { homePath: privateHomes[index] },
              environment: [
                { name: "ANTHROPIC_API_KEY", value: `fixture-${index}`, sensitive: true },
              ],
            },
          ]),
        ),
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        for (const instanceId of ["claude_work", "claude_own"]) {
          const input = {
            provider: "claudeAgent" as const,
            instanceId,
            cwd,
            homePath: "/client-forged",
            environment: { ANTHROPIC_API_KEY: "client-forged" },
          };
          yield* discovery.listModels(input);
          yield* discovery.listCommands(input);
          yield* discovery.listSkills(input);
          yield* discovery.listPlugins(input);
        }
      }),
    });
    expect(captured).toHaveLength(8);
    for (const [index, options] of captured.entries()) {
      const account = Math.floor(index / 4);
      expect(options.homePath).toBe(canonicalizeCodexHomeIdentityPath(privateHomes[account]!));
      expect(options.environment?.ANTHROPIC_API_KEY).toBe(`fixture-${account}`);
      expect(readClaudeStateBinding(options)?.record.source.path).toBe(
        canonicalizeCodexHomeIdentityPath(source),
      );
      expect(claudeStateBindingReference(options)).toMatch(/^[a-f0-9]{64}$/);
      expect(
        readFileSync(
          path.join(options.environment!.CLAUDE_CONFIG_DIR!, ".credentials.json"),
          "utf8",
        ),
      ).toBe(JSON.stringify({ fixture: account }));
    }
  });

  it("refuses opted-in Claude discovery without explicit private HOME", async () => {
    const source = path.join(root, "shared-projects");
    await mkdir(source, { recursive: true });
    const listModels = vi.fn(() => Effect.succeed({ models: [], source: "stub", cached: false }));
    await expect(
      runDiscovery({
        stateBindingSecrets: true,
        adapter: { listModels },
        settings: {
          providers: {
            claudeAgent: { shareStateAcrossAccounts: true, sharedProjectsPath: source },
          },
          providerInstances: { claude_work: { driver: "claudeAgent", config: {} } },
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listModels({
            provider: "claudeAgent",
            instanceId: "claude_work",
          });
        }),
      }),
    ).rejects.toThrow(/HOME/);
    expect(listModels).not.toHaveBeenCalled();
  });

  it("binds discovery to explicit shared history and each server-selected private account", async () => {
    const source = path.join(root, "shared-history");
    const privateHomes = [path.join(root, "private-work"), path.join(root, "private-own")];
    for (const directory of [source, ...privateHomes]) await mkdir(directory, { recursive: true });
    await writeFile(path.join(source, "config.toml"), 'model = "source-must-not-be-used"\n');
    await writeFile(path.join(source, "auth.json"), '{"account":"source-must-not-be-used"}');
    for (const [index, directory] of privateHomes.entries()) {
      await writeFile(path.join(directory, "config.toml"), `model = "private-${index}"\n`);
      await writeFile(
        path.join(directory, "auth.json"),
        JSON.stringify({ account: `synthetic-${index}` }),
      );
    }
    const captured: CodexCredentialScopeInput[] = [];
    await runDiscovery({
      stateBindingSecrets: true,
      adapter: {
        listModels: (input) =>
          Effect.sync(() => {
            captured.push(input);
            return { models: [], source: "stub", cached: false };
          }),
      },
      settings: {
        providers: { codex: { homePath: source, shareStateAcrossAccounts: true } },
        providerInstances: {
          codex_work: { driver: "codex", config: { homePath: privateHomes[0], accountId: "work" } },
          codex_own: {
            driver: "codex",
            config: { shadowHomePath: privateHomes[1], accountId: "own" },
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        for (const instanceId of ["codex_work", "codex_own"]) {
          yield* discovery.listModels({
            provider: "codex",
            instanceId,
            homePath: "/client-forged",
            accountId: "other",
          });
        }
      }),
    });
    expect(captured).toHaveLength(2);
    for (const [index, options] of captured.entries()) {
      expect(options.homePath).toBe(canonicalizeCodexHomeIdentityPath(source));
      expect(options.shadowHomePath).toBe(canonicalizeCodexHomeIdentityPath(privateHomes[index]!));
      expect(readCodexCredentialFence(options)?.accountId).toBe(index === 0 ? "work" : "own");
      expect(codexStateBindingReference(options)).toMatch(/^[a-f0-9]{64}$/);
      const env = await buildCodexProcessEnv({ ...options, env: options.environment });
      expect(readFileSync(path.join(env.CODEX_HOME!, "config.toml"), "utf8")).toContain(
        `private-${index}`,
      );
      expect(readFileSync(path.join(env.CODEX_HOME!, "auth.json"), "utf8")).toContain(
        `synthetic-${index}`,
      );
      expect(env.CODEX_SQLITE_HOME).toBe(canonicalizeCodexHomeIdentityPath(source));
    }
  });

  it("refuses opted-in discovery without an explicit private home instead of importing ambient state", async () => {
    const source = path.join(root, "shared-history");
    await mkdir(source, { recursive: true });
    const listModels = vi.fn(() => Effect.succeed({ models: [], source: "stub", cached: false }));
    await expect(
      runDiscovery({
        stateBindingSecrets: true,
        adapter: { listModels },
        settings: {
          providers: { codex: { homePath: source, shareStateAcrossAccounts: true } },
          providerInstances: { codex_work: { driver: "codex", config: { accountId: "work" } } },
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listModels({ provider: "codex", instanceId: "codex_work" });
        }),
      }),
    ).rejects.toThrow();
    expect(listModels).not.toHaveBeenCalled();
    expect(existsSync(path.join(source, ".moss-runtime"))).toBe(false);
  });

  it("clears stale Codex account fields when resolving the explicit default instance", async () => {
    let captured: Record<string, unknown> | undefined;

    const result = await runDiscovery({
      adapter: {
        listModels: (input) =>
          Effect.sync(() => {
            captured = input as unknown as Record<string, unknown>;
            return {
              models: [],
              source: "stub",
              cached: false,
            } satisfies ProviderListModelsResult;
          }),
      },
      settings: {
        providerInstances: {
          codex_work: {
            driver: "codex",
            config: {
              homePath: "/work-codex",
              shadowHomePath: "/work-auth",
              accountId: "work",
            },
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listModels({
          provider: "codex",
          instanceId: "codex",
          homePath: "/stale-home",
          shadowHomePath: "/stale-shadow",
          accountId: "stale",
        });
      }),
    });

    expect(result.source).toBe("stub");
    expect(captured).toMatchObject({ provider: "codex", instanceId: "codex" });
    expect(captured).not.toHaveProperty("homePath");
    expect(captured).not.toHaveProperty("shadowHomePath");
    expect(captured).not.toHaveProperty("accountId");
  });

  it("passes resolved Codex instance options into plugin discovery", async () => {
    let captured: Record<string, unknown> | undefined;

    await runDiscovery({
      adapter: {
        listPlugins: (input) =>
          Effect.sync(() => {
            captured = input as unknown as Record<string, unknown>;
            return {
              marketplaces: [],
              marketplaceLoadErrors: [],
              remoteSyncError: null,
              featuredPluginIds: [],
              source: "stub",
              cached: false,
            } satisfies ProviderListPluginsResult;
          }),
      },
      settings: {
        providerInstances: {
          codex_work: {
            driver: "codex",
            config: {
              homePath: "/work-codex",
              shadowHomePath: "/work-auth",
              accountId: "work",
            },
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listPlugins({
          provider: "codex",
          instanceId: "codex_work",
        });
      }),
    });

    expect(captured).toMatchObject({
      provider: "codex",
      instanceId: "codex_work",
      homePath: "/work-codex",
      shadowHomePath: "/work-auth",
      accountId: "work",
    });
  });

  it("serves the Moss plugin catalog with a load error when provider-native plugin discovery fails", async () => {
    const result = await runDiscovery({
      adapter: {
        listPlugins: () =>
          Effect.fail(
            new ProviderAdapterRequestError({
              provider: "codex",
              method: "plugin/list",
              detail: "EPERM: operation not permitted, symlink",
            }),
          ),
      },
      settings: {
        providerInstances: {
          codex_work: {
            driver: "codex",
            config: {
              homePath: "/work-codex",
              accountId: "work",
            },
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listPlugins({
          provider: "codex",
          instanceId: "codex_work",
        });
      }),
    });

    expect(result.marketplaceLoadErrors).toEqual([
      {
        marketplacePath: "codex-native",
        message: expect.stringContaining("EPERM"),
      },
    ]);
    expect(result.source).toBe("error");
  });

  // Acceptance 2026-11-11: after a cold start Settings › Plugins stayed loading for
  // minutes because the agent's own listing never answered.
  it("answers with Moss's catalog and a load error when the agent's plugin listing never answers", async () => {
    const startedAt = Date.now();
    const result = await runDiscovery({
      adapter: { listPlugins: () => Effect.never },
      options: { nativeListingTimeoutMs: 50 },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listPlugins({ provider: "codex" });
      }),
    });

    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(result.source).toBe("error");
    expect(result.marketplaceLoadErrors).toEqual([
      {
        marketplacePath: "codex-native",
        message: "plugin listing did not answer within 1 s.",
      },
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "serves Moss's skills when the agent's skill listing never answers",
    async () => {
      await writeSkill(path.join(baseDir, "skills", "portable"), "portable");
      const result = await runDiscovery({
        adapter: { listSkills: () => Effect.never },
        options: { nativeListingTimeoutMs: 50 },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listSkills({ provider: "codex", cwd });
        }),
      });

      expect(result.skills.map((skill) => skill.name)).toEqual(["portable"]);
      expect(result.source).toBe("moss.catalog");
    },
  );

  it.each([
    ["plugin", false],
    ["plugin", true],
    ["app", false],
    ["app", true],
  ] as const)("preserves requested %s enabled=%s on an enabled host", async (kind, enabled) => {
    let captured: Record<string, unknown> | undefined;
    await runDiscovery({
      adapter: {
        setPluginEnabled: (input) =>
          Effect.sync(() => {
            captured = input as unknown as Record<string, unknown>;
            return { status: "ok" as const };
          }),
        setAppEnabled: (input) =>
          Effect.sync(() => {
            captured = input as unknown as Record<string, unknown>;
            return { status: "ok" as const };
          }),
      },
      settings: {
        providerInstances: {
          codex_work: {
            driver: "codex",
            enabled: true,
            config: { homePath: "/work-codex", accountId: "work" },
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return kind === "plugin"
          ? yield* discovery.setPluginEnabled({
              provider: "codex",
              instanceId: "codex_work",
              pluginId: "fixture@team",
              enabled,
            })
          : yield* discovery.setAppEnabled({
              provider: "codex",
              instanceId: "codex_work",
              appId: "fixture",
              enabled,
            });
      }),
    });
    expect(captured).toMatchObject({
      provider: "codex",
      instanceId: "codex_work",
      homePath: "/work-codex",
      accountId: "work",
      enabled,
    });
  });

  it("rejects explicit unknown provider instance ids", async () => {
    await expect(
      runDiscovery({
        adapter: {
          listModels: () =>
            Effect.succeed({
              models: [],
              source: "stub",
              cached: false,
            } satisfies ProviderListModelsResult),
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listModels({
            provider: "codex",
            instanceId: "codex_removed",
          });
        }),
      }),
    ).rejects.toThrow("Unknown provider instance 'codex_removed'");
  });

  it("returns an empty disabled result without invoking the instance adapter", async () => {
    let adapterCalls = 0;
    await expect(
      runDiscovery({
        adapter: {
          listModels: () => {
            adapterCalls += 1;
            return Effect.succeed({
              models: [],
              source: "stub",
              cached: false,
            } satisfies ProviderListModelsResult);
          },
        },
        settings: {
          providerInstances: {
            codex_disabled: {
              driver: "codex",
              enabled: false,
              config: {
                homePath: "/disabled-codex",
              },
            },
          },
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listModels({
            provider: "codex",
            instanceId: "codex_disabled",
          });
        }),
      }),
    ).resolves.toEqual({ models: [], source: "disabled", cached: false });
    expect(adapterCalls).toBe(0);
  });
});

describe("ProviderDiscoveryService.getComposerCapabilities", () => {
  it("reports skill discovery as supported even when the adapter declines it", async () => {
    const baseLayer = Layer.mergeAll(
      makeConfigLayer(),
      ServerSettingsService.layerTest(),
      makeRegistryLayer({}),
    ).pipe(Layer.provideMerge(NodeServices.layer));
    const testLayer = ProviderDiscoveryServiceLive.pipe(Layer.provideMerge(baseLayer));

    const program = Effect.gen(function* () {
      const discovery = yield* ProviderDiscoveryService;
      return yield* discovery.getComposerCapabilities({ provider: "grok" });
    }).pipe(Effect.provide(testLayer));
    const capabilities = await Effect.runPromise(
      program as unknown as Effect.Effect<ProviderComposerCapabilities, never, never>,
    );

    expect(capabilities.supportsSkillDiscovery).toBe(true);
    expect(capabilities.supportsSkillMentions).toBe(true);
  });
});

describe("ProviderDiscoveryService.listModels", () => {
  it("caches and persists OMP discovery with a 5-minute fresh window across restarts", async () => {
    let calls = 0;
    const results = await runDiscovery({
      adapter: {
        listModels: () =>
          Effect.sync(() => ({
            models: [{ slug: `upstream/model-${++calls}`, name: "Model" }],
            source: "omp-cli",
            cached: false,
          })),
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        // An installed omp: without one Moss answers empty instead of asking the CLI.
        const binaryPath = process.execPath;
        const first = yield* discovery.listModels({ provider: "omp", cwd, binaryPath });
        const repeatSameCwd = yield* discovery.listModels({ provider: "omp", cwd, binaryPath });
        const second = yield* discovery.listModels({ provider: "omp", cwd: homeDir, binaryPath });
        return { first, repeatSameCwd, second };
      }),
    });

    expect(results.first.models[0]?.slug).toBe("upstream/model-1");
    expect(results.repeatSameCwd.models[0]?.slug).toBe("upstream/model-1");
    expect(results.repeatSameCwd.cached).toBe(true);
    expect(results.second.models[0]?.slug).toBe("upstream/model-2");
    expect(calls).toBe(2);
    const catalogPath = path.join(baseDir, "userdata", "provider-models", "catalogs.json");
    const deadline = Date.now() + 5_000;
    while (!existsSync(catalogPath) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(existsSync(catalogPath)).toBe(true);
  });

  it("answers an empty OMP catalog without spawning when omp is not installed", async () => {
    let calls = 0;
    // A PATH with no `omp` on it, and no health answer yet.
    const pathKeys = Object.keys(process.env).filter((key) => key.toUpperCase() === "PATH");
    const savedPath = pathKeys.map((key) => [key, process.env[key]] as const);
    for (const key of pathKeys) process.env[key] = homeDir;
    try {
      const result = await runDiscovery({
        adapter: {
          listModels: () =>
            Effect.sync(() => {
              calls += 1;
              return { models: [], source: "omp-cli", cached: false };
            }),
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          return yield* discovery.listModels({ provider: "omp", cwd });
        }),
      });
      expect(result).toEqual({ models: [], source: "not-installed", cached: true });
      expect(calls).toBe(0);
    } finally {
      for (const [key, value] of savedPath) process.env[key] = value;
    }
  });

  it("honors an explicit refresh through the decoded discovery request", async () => {
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    let calls = 0;
    try {
      const refreshed = await runDiscovery({
        adapter: {
          listModels: () =>
            Effect.sync(() => ({
              models: [{ slug: `model-${++calls}`, name: "Model" }],
              source: "codex-app-server",
            })),
        },
        effect: Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          yield* discovery.listModels({ provider: "codex", cwd });
          now += 61_000;
          const cached = yield* discovery.listModels({
            provider: "codex",
            cwd,
            refresh: "if-stale",
          });
          expect(cached.models[0]?.slug).toBe("model-1");
          return yield* discovery.listModels({ provider: "codex", cwd, refresh: "now" });
        }),
      });
      expect(refreshed.models[0]?.slug).toBe("model-2");
      expect(calls).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(["running service", "restart"])(
    "refreshes Claude models after a CLI update across a %s",
    async (mode) => {
      let version = "2.1.283";
      let resolvedModel = "claude-sonnet-5";
      let adapterCalls = 0;
      const makeLayer = () =>
        ProviderDiscoveryServiceLive.pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              makeConfigLayer(() => [
                {
                  provider: "claudeAgent",
                  driver: "claudeAgent",
                  instanceId: "claudeAgent",
                  status: "ready",
                  available: true,
                  authStatus: "authenticated",
                  version,
                  checkedAt: "2026-09-30T00:00:00.000Z",
                },
              ]),
              ServerSettingsService.layerTest(),
              makeRegistryLayer({
                listModels: () =>
                  Effect.sync(() => {
                    adapterCalls += 1;
                    return {
                      models: [{ slug: "sonnet", resolvedModel, name: "Sonnet" }],
                      source: "sdk",
                      cached: false,
                    };
                  }),
              }),
            ).pipe(Layer.provideMerge(NodeServices.layer)),
          ),
        );
      const input = { provider: "claudeAgent" as const, cwd };
      const upgrade = () => {
        version = "2.1.284";
        resolvedModel = "claude-sonnet-5-5";
      };
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const discovery = yield* ProviderDiscoveryService;
          const first = yield* discovery.listModels(input);
          expect(first.models[0]?.resolvedModel).toBe("claude-sonnet-5");
          const cached = yield* discovery.listModels(input);
          expect(cached.cached).toBe(true);
          if (mode === "restart") return null;
          upgrade();
          return yield* discovery.listModels(input);
        }).pipe(Effect.provide(makeLayer())),
      );

      let refreshed = result;
      if (mode === "restart") {
        expect(existsSync(path.join(baseDir, "userdata", "provider-models", "catalogs.json"))).toBe(
          true,
        );
        upgrade();
        refreshed = await Effect.runPromise(
          Effect.gen(function* () {
            const discovery = yield* ProviderDiscoveryService;
            return yield* discovery.listModels(input);
          }).pipe(Effect.provide(makeLayer())),
        );
      }
      expect(refreshed?.models[0]?.resolvedModel).toBe("claude-sonnet-5-5");
      expect(refreshed?.cached).toBe(false);
      expect(adapterCalls).toBe(2);
    },
  );

  it("skips OpenCode agent and command discovery until re-enabled", async () => {
    const adapterCalls: string[] = [];
    const adapter: Partial<ProviderAdapterShape<ProviderAdapterError>> = {
      listAgents: () => {
        adapterCalls.push("agents");
        return Effect.succeed({ agents: [], source: "opencode", cached: false });
      },
      listCommands: () => {
        adapterCalls.push("commands");
        return Effect.succeed({ commands: [], source: "opencode", cached: false });
      },
    };
    const baseLayer = Layer.mergeAll(
      makeConfigLayer(),
      ServerSettingsService.layerTest({
        providers: { opencode: { enabled: false } },
      }),
      makeRegistryLayer(adapter),
    ).pipe(Layer.provideMerge(NodeServices.layer));
    const testLayer = ProviderDiscoveryServiceLive.pipe(Layer.provideMerge(baseLayer));

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        const settings = yield* ServerSettingsService;
        const disabledAgents = yield* discovery.listAgents({ provider: "opencode", cwd });
        const disabledCommands = yield* discovery.listCommands({ provider: "opencode", cwd });

        yield* settings.updateSettings({ providers: { opencode: { enabled: true } } });
        const enabledAgents = yield* discovery.listAgents({ provider: "opencode", cwd });
        const enabledCommands = yield* discovery.listCommands({ provider: "opencode", cwd });

        return {
          disabledAgents,
          disabledCommands,
          enabledAgents,
          enabledCommands,
        };
      }).pipe(Effect.provide(testLayer)) as Effect.Effect<
        {
          disabledAgents: ProviderListAgentsResult;
          disabledCommands: ProviderListCommandsResult;
          enabledAgents: ProviderListAgentsResult;
          enabledCommands: ProviderListCommandsResult;
        },
        never,
        never
      >,
    );

    expect(result.disabledAgents).toMatchObject({ agents: [], source: "disabled" });
    expect(result.disabledCommands).toMatchObject({ commands: [], source: "disabled" });
    expect(result.enabledAgents.source).toBe("opencode");
    expect(result.enabledCommands.source).toBe("opencode");
    expect(adapterCalls).toEqual(["agents", "commands"]);
  });

  it("does not invoke the adapter for a disabled provider", async () => {
    let adapterCalls = 0;
    const result = await runListModels({
      adapter: {
        listModels: () => {
          adapterCalls += 1;
          return Effect.succeed({
            models: [{ slug: "cursor-model", name: "Cursor Model" }],
            source: "cursor.cli",
            cached: false,
          });
        },
      },
      enabled: false,
    });

    expect(result).toEqual({
      models: [],
      source: "disabled",
      cached: false,
    });
    expect(adapterCalls).toBe(0);
  });

  it("serves repeat model discovery from the shared cache without re-invoking the adapter", async () => {
    let adapterCalls = 0;
    const baseLayer = Layer.mergeAll(
      makeConfigLayer(),
      ServerSettingsService.layerTest(),
      makeRegistryLayer({
        listModels: (input) => {
          adapterCalls += 1;
          return Effect.succeed({
            models: [
              { slug: input.cwd === cwd ? "project-a" : "project-b", name: "Project Model" },
            ],
            source: "cursor.cli",
            cached: false,
          });
        },
      }),
    ).pipe(Layer.provideMerge(NodeServices.layer));
    const testLayer = ProviderDiscoveryServiceLive.pipe(Layer.provideMerge(baseLayer));

    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        const first = yield* discovery.listModels({ provider: "cursor", cwd });
        const second = yield* discovery.listModels({ provider: "cursor", cwd });
        const otherCwd = yield* discovery.listModels({ provider: "cursor", cwd: homeDir });
        return { first, second, otherCwd };
      }).pipe(Effect.provide(testLayer)) as Effect.Effect<
        Record<"first" | "second" | "otherCwd", ProviderListModelsResult>,
        never,
        never
      >,
    );

    expect(results.first.cached).toBe(false);
    expect(results.second).toEqual({ ...results.first, cached: true });
    expect(results.otherCwd.models).toEqual([{ slug: "project-b", name: "Project Model" }]);
    expect(results.first.models).toEqual([{ slug: "project-a", name: "Project Model" }]);
    expect(results.otherCwd.cached).toBe(false);
    expect(adapterCalls).toBe(2);
  });

  it("rediscovers only the OpenCode account whose explicit config file changed", async () => {
    const workConfig = path.join(root, "work.jsonc");
    const personalConfig = path.join(root, "personal.jsonc");
    await writeFile(workConfig, "{}");
    await writeFile(personalConfig, "{}");
    const listModels = vi.fn(() =>
      Effect.succeed({
        models: [{ slug: "model", name: "Model" }],
        source: "opencode",
        cached: false,
      }),
    );

    await runDiscovery({
      adapter: { listModels },
      settings: {
        providerInstances: {
          opencode_work: {
            driver: "opencode",
            environment: [{ name: "OPENCODE_CONFIG", value: workConfig, sensitive: false }],
          },
          opencode_personal: {
            driver: "opencode",
            environment: [{ name: "OPENCODE_CONFIG", value: personalConfig, sensitive: false }],
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        const work = { provider: "opencode", instanceId: "opencode_work", cwd } as const;
        const personal = { ...work, instanceId: "opencode_personal" } as const;
        yield* discovery.listModels(work);
        yield* discovery.listModels(personal);
        expect((yield* discovery.listModels(work)).cached).toBe(true);
        yield* Effect.promise(() => writeFile(workConfig, '{"model":"fixture/new"}'));
        expect((yield* discovery.listModels(work)).cached).toBe(false);
        expect((yield* discovery.listModels(personal)).cached).toBe(true);
      }),
    });
    expect(listModels).toHaveBeenCalledTimes(3);
  });

  it("omits malformed model descriptors while preserving valid entries", async () => {
    const result = await runListModels({
      adapter: {
        listModels: () =>
          Effect.succeed({
            models: [
              { slug: "valid-model", name: "Valid Model" },
              { slug: "invalid-model", name: " " },
            ],
            source: "cursor.cli",
            cached: false,
          } as ProviderListModelsResult),
      },
      enabled: true,
    });

    expect(result).toEqual({
      models: [{ slug: "valid-model", name: "Valid Model" }],
      source: "cursor.cli",
      cached: false,
    });
  });

  it("serves a persisted catalog on a fresh service without re-invoking the adapter", async () => {
    const catalogPath = path.join(baseDir, "userdata", "provider-models", "catalogs.json");
    let adapterCalls = 0;
    const makeAdapter = () => ({
      listModels: () => {
        adapterCalls += 1;
        return Effect.succeed({
          models: [{ slug: "cursor-model", name: "Cursor Model" }],
          source: "cursor.cli",
          cached: false,
        });
      },
    });
    const makeLayer = () =>
      ProviderDiscoveryServiceLive.pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            makeConfigLayer(),
            ServerSettingsService.layerTest(),
            makeRegistryLayer(makeAdapter()),
          ).pipe(Layer.provideMerge(NodeServices.layer)),
        ),
      );

    const first = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listModels({ provider: "cursor", cwd });
      }).pipe(Effect.provide(makeLayer())) as Effect.Effect<ProviderListModelsResult, never, never>,
    );
    expect(first.cached).toBe(false);
    expect(adapterCalls).toBe(1);

    // The write daemon flushes asynchronously; wait for the snapshot to land.
    const deadline = Date.now() + 5_000;
    while (!existsSync(catalogPath) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(existsSync(catalogPath)).toBe(true);

    // A second service over the same stateDir is a restart: it must answer from
    // the persisted snapshot instead of paying discovery again.
    const second = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listModels({ provider: "cursor", cwd });
      }).pipe(Effect.provide(makeLayer())) as Effect.Effect<ProviderListModelsResult, never, never>,
    );

    expect(second).toEqual({ ...first, cached: true });
    expect(adapterCalls).toBe(1);
  });

  it("ignores a malformed persisted catalog and re-discovers", async () => {
    const catalogPath = path.join(baseDir, "userdata", "provider-models", "catalogs.json");
    // Private mode: atomicWrite refuses group/other-writable parents.
    await mkdir(path.dirname(catalogPath), { recursive: true, mode: 0o700 });
    await writeFile(catalogPath, "{not-json", "utf8");

    let adapterCalls = 0;
    const result = await runListModels({
      adapter: {
        listModels: () => {
          adapterCalls += 1;
          return Effect.succeed({
            models: [{ slug: "cursor-model", name: "Cursor Model" }],
            source: "cursor.cli",
            cached: false,
          });
        },
      },
      enabled: true,
    });

    expect(result.models).toHaveLength(1);
    expect(adapterCalls).toBe(1);
  });

  it("short-circuits notInstalled providers across all CLIs with zero adapter spawns", async () => {
    const providers = ["devin", "cursor", "opencode", "pi", "claudeAgent", "codex"] as const;
    let adapterCalls = 0;
    const statuses = providers.map((provider) => ({
      provider,
      driver: provider,
      instanceId: provider,
      enabled: true,
      status: "error" as const,
      available: false,
      authStatus: "unknown" as const,
      readiness: { state: "notInstalled" as const },
      checkedAt: new Date().toISOString(),
    }));
    const layer = ProviderDiscoveryServiceLive.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          makeConfigLayer(() => statuses),
          ServerSettingsService.layerTest(),
          makeRegistryLayer({
            listModels: () => {
              adapterCalls += 1;
              return Effect.succeed({
                models: [{ slug: "fallback", name: "Fallback" }],
                source: "static",
                cached: false,
              });
            },
          }),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    );

    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* Effect.all(providers.map((provider) => discovery.listModels({ provider })));
      }).pipe(Effect.provide(layer)) as Effect.Effect<ProviderListModelsResult[], never, never>,
    );

    expect(adapterCalls).toBe(0);
    for (const result of results) {
      expect(result).toEqual({ models: [], source: "not-installed", cached: true });
    }
  });

  it("getCatalogSnapshot returns statuses + cached/static models immediately and never spawns uninstalled CLIs", async () => {
    let spawnCount = 0;
    const spawnedProviders: string[] = [];
    const nowIso = new Date().toISOString();
    const statuses = [
      {
        provider: "codex" as const,
        driver: "codex" as const,
        instanceId: "codex" as const,
        enabled: true,
        status: "ready" as const,
        available: true,
        authStatus: "authenticated" as const,
        readiness: { state: "ready" as const },
        checkedAt: nowIso,
      },
      {
        provider: "claudeAgent" as const,
        driver: "claudeAgent" as const,
        instanceId: "claudeAgent" as const,
        enabled: true,
        status: "ready" as const,
        available: true,
        authStatus: "authenticated" as const,
        readiness: { state: "ready" as const },
        checkedAt: nowIso,
      },
      {
        provider: "devin" as const,
        driver: "devin" as const,
        instanceId: "devin" as const,
        enabled: true,
        status: "error" as const,
        available: false,
        authStatus: "unknown" as const,
        readiness: { state: "notInstalled" as const },
        checkedAt: nowIso,
      },
    ];
    const layer = ProviderDiscoveryServiceLive.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          makeConfigLayer(() => statuses),
          ServerSettingsService.layerTest(),
          makeRegistryLayer({
            listModels: (input) => {
              spawnCount += 1;
              spawnedProviders.push(input.provider);
              return Effect.succeed({
                models: [{ slug: `${input.provider}-live`, name: `${input.provider} Live` }],
                source: "live-cli",
                cached: false,
              });
            },
          }),
        ).pipe(Layer.provideMerge(NodeServices.layer)),
      ),
    );

    const snapshot = await Effect.runPromise(
      Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        // Pre-warm codex in cache (simulating Desktop warm catalog with a cwd)
        yield* discovery.listModels({ provider: "codex", cwd });
        const started = performance.now();
        const snap = yield* discovery.getCatalogSnapshot!({ refreshStale: true });
        const elapsedMs = performance.now() - started;
        return { snap, elapsedMs };
      }).pipe(Effect.provide(layer)),
    );

    expect(snapshot.elapsedMs).toBeLessThan(100);
    expect(snapshot.snap.providers).toHaveLength(3);
    // Warm cached codex served directly from cache (even with cwd omitted)
    expect(snapshot.snap.modelsByInstance.codex?.cached).toBe(true);
    expect(snapshot.snap.modelsByInstance.codex?.stale).toBe(false);
    expect(snapshot.snap.modelsByInstance.codex?.models[0]?.slug).toBe("codex-live");
    // Uncached ready claudeAgent served immediately via static fallback
    expect(snapshot.snap.modelsByInstance.claudeAgent?.source).toBe("static-fallback");
    expect((snapshot.snap.modelsByInstance.claudeAgent?.models.length ?? 0) > 0).toBe(true);
    // Uninstalled devin is omitted from modelsByInstance and never spawned
    expect(snapshot.snap.modelsByInstance.devin).toBeUndefined();
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Only the provider discovered before is refreshed; claudeAgent's CLI is not started for it.
    expect(spawnedProviders).toEqual(["codex"]);
    expect(spawnCount).toBe(1);
  });

  it("serves .moss/plugins immediately even when Codex is disabled or its native listing stalls", async () => {
    const mossPluginsDir = path.join(cwd, ".moss", "plugins", "moss-local-demo");
    await mkdir(mossPluginsDir, { recursive: true });
    await writeFile(
      path.join(mossPluginsDir, "plugin.json"),
      JSON.stringify({
        name: "moss-local-demo",
        description: "Local Moss plugin",
      }),
    );

    const disabledResult = await runDiscovery({
      adapter: { listPlugins: () => Effect.never },
      settings: {
        providerInstances: {
          codex: {
            driver: "codex",
            enabled: false,
            config: {},
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listPlugins({ provider: "codex", cwd });
      }),
    });

    expect(disabledResult.source).toBe("moss.plugins");
    expect(disabledResult.marketplaces).toHaveLength(1);
    expect(disabledResult.marketplaces[0]?.plugins.map((p) => p.name)).toContain("moss-local-demo");

    const startedAt = Date.now();
    const stalledResult = await runDiscovery({
      adapter: { listPlugins: () => Effect.never },
      options: { nativeListingTimeoutMs: 50 },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.listPlugins({ provider: "codex", cwd });
      }),
    });

    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(stalledResult.marketplaces[0]?.plugins.map((p) => p.name)).toContain("moss-local-demo");
    expect(stalledResult.source).toBe("error+moss.plugins");
  });

  it("returns cached moss-catalog metadata on readPlugin when Codex is disabled", async () => {
    const detailResult = await runDiscovery({
      adapter: {},
      settings: {
        providerInstances: {
          codex: {
            driver: "codex",
            enabled: false,
            config: {},
          },
        },
      },
      effect: Effect.gen(function* () {
        const discovery = yield* ProviderDiscoveryService;
        return yield* discovery.readPlugin({
          provider: "codex",
          remoteMarketplaceName: "moss-catalog",
          pluginName: "superpowers",
        });
      }),
    });

    expect(detailResult.source).toBe("moss.catalog-metadata");
    expect(detailResult.plugin.summary.name).toBe("superpowers");
    expect(detailResult.plugin.skills.length).toBeGreaterThan(0);
  });
});
