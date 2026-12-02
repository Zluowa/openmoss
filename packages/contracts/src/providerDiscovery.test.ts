import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { ProviderListModelsResult } from "./providerDiscovery";

const decodeModels = Schema.decodeUnknownSync(ProviderListModelsResult);

describe("ProviderListModelsResult", () => {
  it.each([
    { roles: [{ name: "smol", model: "upstream/model", thinkingLevel: "high" }] },
    { roles: [{ name: "", model: null, thinkingLevel: "retired-level" }] },
    { roles: "invalid legacy roles" },
    { roles: null },
  ])("strips legacy roles without discarding model metadata: %j", ({ roles }) => {
    const catalog = {
      models: [
        {
          slug: "upstream/model",
          name: "Model",
          upstreamProviderId: "upstream",
          supportedReasoningEfforts: [{ value: "high", label: "High" }],
        },
      ],
      source: "omp-cli",
      cached: true,
    };

    expect(decodeModels({ ...catalog, roles })).toEqual(catalog);
  });

  it("still rejects an invalid model catalog when legacy roles are present", () => {
    expect(() => decodeModels({ models: "invalid", roles: [] })).toThrow();
  });

  it("retains optional enabled flag on model descriptors and rejects non-booleans", () => {
    const enabledCatalog = decodeModels({
      models: [
        { slug: "gpt-6-luna", name: "GPT-6 Luna", enabled: true },
        { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra", enabled: false },
      ],
    });
    expect(enabledCatalog.models[0]?.enabled).toBe(true);
    expect(enabledCatalog.models[1]?.enabled).toBe(false);
    expect(() =>
      decodeModels({
        models: [{ slug: "gpt-6-luna", name: "GPT-6 Luna", enabled: "yes" }],
      }),
    ).toThrow();
  });
});
