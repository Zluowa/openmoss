import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildMossManagedRelayInstances,
  inspectMossManagedRelayInstances,
  mapMossManagedRelayInstances,
  matchesMossManagedRelayInstances,
} from "./managedRelayProviders";

const gatewayBaseUrl = "https://moss-cn-models.inkcomicai.com/functions/v1/moss-model-gateway/v1";
const env = { MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL: gatewayBaseUrl };
const stateDir = resolve("/moss-test/state");
const build = (accessToken = "initial-token") =>
  buildMossManagedRelayInstances({
    stateDir,
    accessToken,
    gatewayBaseUrl,
    runtimeGeneration: "generation-1",
    realm: "cn",
    env,
  });

describe("managed CLI relay ownership", () => {
  it("provisions distinct CLI homes and never serializes the bearer into configuration", () => {
    const instances = build();
    expect(Object.keys(instances).sort()).toEqual([
      "grok_moss",
      "hermes_moss",
      "kimi_moss",
      "minimax_moss",
      "zcode_moss",
    ]);
    for (const driver of ["grok", "hermes", "kimi", "minimax", "zcode"] as const) {
      expect(instances[`${driver}_moss`]?.config).toMatchObject({
        homePath: join(stateDir, "provider-homes", driver, "cn"),
      });
    }
    expect(instances.kimi_moss?.config).toMatchObject({ modelAllowlist: ["kimi-k3.1-pro"] });
    expect(instances.minimax_moss?.config).toMatchObject({
      modelAllowlist: ["minimax-m3", "minimax-m3.1-flash"],
    });
    expect(instances.zcode_moss?.config).toMatchObject({
      modelAllowlist: ["glm-5.3", "glm-5.3-flash"],
    });
    for (const instance of Object.values(instances)) {
      expect(JSON.stringify(instance.config)).not.toContain("initial-token");
      expect(instance.environment?.filter((entry) => entry.sensitive)).toEqual([
        expect.objectContaining({ name: "MOSS_ACCESS_TOKEN", value: "initial-token" }),
      ]);
    }
    expect(inspectMossManagedRelayInstances(instances, stateDir, env)).toEqual({
      owned: instances,
      hasCollision: false,
    });
  });

  it.each(["grok_moss", "hermes_moss", "kimi_moss", "minimax_moss", "zcode_moss"])(
    "does not adopt a foreign or moved reserved home: %s",
    (id) => {
      const instances = build();
      const instance = instances[id]!;
      const changed = {
        ...instances,
        [id]: {
          ...instance,
          config: { ...(instance.config as object), homePath: "/personal/cli" },
        },
      };
      const result = inspectMossManagedRelayInstances(changed, stateDir, env);
      expect(result.hasCollision).toBe(true);
      expect(result.owned[id]).toBeUndefined();
      expect(Object.keys(result.owned)).toHaveLength(4);
    },
  );

  it("treats rotated credentials and missing relay records as stale", () => {
    expect(matchesMossManagedRelayInstances(build(), build())).toBe(true);
    expect(matchesMossManagedRelayInstances(build(), build("rotated-token"))).toBe(false);
    expect(matchesMossManagedRelayInstances({}, build())).toBe(false);
    expect(matchesMossManagedRelayInstances(build(), {})).toBe(false);
  });

  it("fences only exact managed records and recognizes credential-free cleanup tombstones", () => {
    const instances = build();
    const personal = { ...instances.grok_moss!, displayName: "Personal" };
    const fenced = mapMossManagedRelayInstances(
      { ...instances, grok_personal: personal },
      (instance) => ({
        ...instance,
        enabled: false,
        environment: [],
        config: { ...(instance.config as object), managedCleanupState: "pending-v1" },
      }),
    );
    expect(fenced.grok_personal).toBeUndefined();
    expect(JSON.stringify(fenced)).not.toContain("initial-token");
    expect(inspectMossManagedRelayInstances(fenced, stateDir, env)).toEqual({
      owned: fenced,
      hasCollision: false,
    });
    expect(matchesMossManagedRelayInstances(fenced, build())).toBe(false);
  });

  it("omits managed relays that have no enabled models in the global realm", () => {
    const globalGatewayUrl =
      "https://moss-global-models.inkcomicai.com/functions/v1/moss-model-gateway/v1";
    const globalEnv = { MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL: globalGatewayUrl };
    const globalInstances = buildMossManagedRelayInstances({
      stateDir,
      accessToken: "global-token",
      gatewayBaseUrl: globalGatewayUrl,
      runtimeGeneration: "generation-global",
      realm: "global",
      env: globalEnv,
    });
    expect(Object.keys(globalInstances).toSorted()).toEqual([
      "grok_moss",
      "hermes_moss",
      "minimax_moss",
      "zcode_moss",
    ]);
    expect(globalInstances.kimi_moss).toBeUndefined();
    expect(globalInstances.minimax_moss?.config).toMatchObject({
      modelAllowlist: ["minimax-m3"],
    });
    expect(inspectMossManagedRelayInstances(globalInstances, stateDir, globalEnv)).toEqual({
      owned: globalInstances,
      hasCollision: false,
    });
    expect(matchesMossManagedRelayInstances(globalInstances, globalInstances)).toBe(true);
    expect(matchesMossManagedRelayInstances(build(), globalInstances)).toBe(false);
  });

  it("recognizes pre-upgrade global managed relays for cleanup/reprovision without relaxing collision checks", () => {
    const globalGatewayUrl =
      "https://moss-global-models.inkcomicai.com/functions/v1/moss-model-gateway/v1";
    const globalEnv = { MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL: globalGatewayUrl };
    const cnInstances = build("global-upgrade-token");
    const preUpgradeGlobal = Object.fromEntries(
      Object.entries(cnInstances).map(([id, instance]) => {
        const driver = instance.driver;
        const homePath = join(stateDir, "provider-homes", driver, "global");
        const config = {
          ...(instance.config as Record<string, unknown>),
          realm: "global",
          homePath,
          gatewayBaseUrl: globalGatewayUrl,
        };
        const environment = (instance.environment ?? []).map((entry) => {
          if (entry.name === "GROK_HOME") return { ...entry, value: homePath };
          if (entry.sensitive) return entry;
          const parsed = JSON.parse(entry.value!) as Record<string, unknown>;
          const updated =
            driver === "hermes"
              ? {
                  ...parsed,
                  realm: "global",
                  gatewayBaseUrl: globalGatewayUrl,
                  configuration: {
                    ...(parsed.configuration as Record<string, unknown>),
                    custom_providers: (
                      (parsed.configuration as { custom_providers: Array<Record<string, unknown>> })
                        .custom_providers ?? []
                    ).map((provider) => ({ ...provider, base_url: globalGatewayUrl })),
                  },
                }
              : { ...parsed, realm: "global", gatewayBaseUrl: globalGatewayUrl, homePath };
          return { ...entry, value: JSON.stringify(updated) };
        });
        return [id, { ...instance, config, environment }];
      }),
    );

    const inspected = inspectMossManagedRelayInstances(preUpgradeGlobal, stateDir, globalEnv);
    expect(inspected.hasCollision).toBe(false);
    expect(Object.keys(inspected.owned).toSorted()).toEqual([
      "grok_moss",
      "hermes_moss",
      "kimi_moss",
      "minimax_moss",
      "zcode_moss",
    ]);

    const currentGlobal = buildMossManagedRelayInstances({
      stateDir,
      accessToken: "global-upgrade-token",
      gatewayBaseUrl: globalGatewayUrl,
      runtimeGeneration: "generation-1",
      realm: "global",
      env: globalEnv,
    });
    expect(matchesMossManagedRelayInstances(preUpgradeGlobal, currentGlobal)).toBe(false);

    const tamperedKimi = {
      ...preUpgradeGlobal,
      kimi_moss: {
        ...preUpgradeGlobal.kimi_moss!,
        config: {
          ...(preUpgradeGlobal.kimi_moss!.config as Record<string, unknown>),
          binaryPath: "/untrusted/kimi",
        },
      },
    };
    expect(inspectMossManagedRelayInstances(tamperedKimi, stateDir, globalEnv).hasCollision).toBe(
      true,
    );
  });
});
