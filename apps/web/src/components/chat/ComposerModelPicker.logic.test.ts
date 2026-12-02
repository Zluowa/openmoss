import { describe, expect, it } from "vitest";

import {
  normalizeStarredModels,
  starredModelKey,
  toggleStarredModel,
  unstarModel,
  type StarredModel,
} from "~/lib/starredModels";
import {
  buildProviderTabRows,
  buildStarredModelOptionsPatch,
  buildStarredTabRows,
  isMossRowLocked,
  modelPickerShortcutRowIndex,
  resolveDefaultRowModel,
} from "./ComposerModelPicker.logic";
import { getComposerTraitSelection } from "./composerTraits";

const CODEX_HIGH_FAST: StarredModel = {
  provider: "codex",
  model: "gpt-5.5",
  effort: "high",
  fastMode: true,
  thinking: null,
};

describe("starred model presets", () => {
  it("skips traits the target model does not expose", () => {
    const selection = getComposerTraitSelection("codex", "gpt-5.5", "", undefined);
    expect(
      buildStarredModelOptionsPatch({
        provider: "codex",
        selection,
        starred: { effort: "not-a-level", fastMode: null, thinking: false },
      }),
    ).toEqual({});
  });

  it("keeps one star per model + traits combination", () => {
    const lowEffort = { ...CODEX_HIGH_FAST, effort: "low" };
    const both = toggleStarredModel(toggleStarredModel([], CODEX_HIGH_FAST), lowEffort);
    expect(both.map(starredModelKey)).toEqual([
      starredModelKey(CODEX_HIGH_FAST),
      starredModelKey(lowEffort),
    ]);
    expect(toggleStarredModel(both, CODEX_HIGH_FAST)).toEqual([lowEffort]);
  });

  it("unstars every preset of a model and keeps the provider's other models", () => {
    const lowEffort = { ...CODEX_HIGH_FAST, effort: "low" };
    const otherModel = { ...CODEX_HIGH_FAST, model: "gpt-5.4" };
    expect(unstarModel([CODEX_HIGH_FAST, otherModel, lowEffort], CODEX_HIGH_FAST)).toEqual([
      otherModel,
    ]);
  });

  it("drops stored entries for unknown providers and duplicates", () => {
    expect(
      normalizeStarredModels([
        CODEX_HIGH_FAST,
        CODEX_HIGH_FAST,
        { ...CODEX_HIGH_FAST, provider: "retired-provider" },
      ]),
    ).toEqual([CODEX_HIGH_FAST]);
  });
});

describe("account-scoped starred presets", () => {
  const WORK_HIGH_FAST: StarredModel = { ...CODEX_HIGH_FAST, instanceId: "codex_work" };

  it("stars the same model and traits separately per account", () => {
    const both = toggleStarredModel(toggleStarredModel([], CODEX_HIGH_FAST), WORK_HIGH_FAST);
    expect(both).toEqual([CODEX_HIGH_FAST, WORK_HIGH_FAST]);
    expect(unstarModel(both, WORK_HIGH_FAST)).toEqual([CODEX_HIGH_FAST]);
  });

  it("stores the default account implicitly so older presets keep their meaning", () => {
    expect(normalizeStarredModels([{ ...CODEX_HIGH_FAST, instanceId: "codex" }])).toEqual([
      CODEX_HIGH_FAST,
    ]);
    expect(starredModelKey({ ...CODEX_HIGH_FAST, instanceId: "codex" })).toBe(
      starredModelKey(CODEX_HIGH_FAST),
    );
  });

  it("builds starred rows from each account's catalog and labels non-default accounts", () => {
    const rows = buildStarredTabRows({
      starredModels: [CODEX_HIGH_FAST, WORK_HIGH_FAST],
      modelOptionsFor: (_provider, instanceId) =>
        instanceId === "codex_work"
          ? [{ slug: "gpt-5.5", name: "GPT-5.5 (work)" }]
          : [{ slug: "gpt-5.5", name: "GPT-5.5" }],
      accountLabelFor: (instanceId) => (instanceId === "codex_work" ? "Work" : undefined),
      query: "",
      current: {
        provider: "codex",
        instanceId: "codex_work",
        model: "gpt-5.5",
        effort: "high",
        fastMode: true,
        thinking: null,
      },
      effortLevelsFor: () => [],
    });

    expect(rows.map((row) => [row.instanceId, row.name, row.selected])).toEqual([
      [undefined, "GPT-5.5", false],
      ["codex_work", "GPT-5.5 (work)", true],
    ]);
    expect(rows[1]?.detail?.startsWith("Work")).toBe(true);
  });
});

describe("Moss lane picker rows", () => {
  it("lists a Moss lane in catalog order even when the agent reports its default first", () => {
    const options = [
      { slug: "moss/kimi-k3", name: "Kimi K3" },
      { slug: "moss/deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { slug: "moss/glm-5.3", name: "GLM-5.3" },
    ];
    const names = (instanceId: string) =>
      buildProviderTabRows({
        provider: "pi",
        instanceId,
        options,
        query: "",
        selectedModel: null,
      }).map((row) => row.name);
    expect(names("pi_moss")).toEqual(["DeepSeek V4 Pro", "GLM-5.3", "Kimi K3"]);
    // A personal account keeps its runtime's own order.
    expect(names("pi_work")).toEqual(["Kimi K3", "DeepSeek V4 Pro", "GLM-5.3"]);
  });
});

describe("OMP picker rows", () => {
  it("does not reinterpret another provider's opaque role: model id", () => {
    const customOption = { slug: "role:custom", name: "Private Model", isCustom: true };
    expect(
      buildProviderTabRows({
        provider: "pi",
        instanceId: "pi_work",
        options: [customOption],
        query: "",
        selectedModel: "role:custom",
      })[0],
    ).toMatchObject({
      provider: "pi",
      instanceId: "pi_work",
      model: "role:custom",
      selectableModel: "role:custom",
      selected: true,
    });
  });

  it("selects the concrete catalog model on its own account without carrying role metadata", () => {
    const legacyOption = {
      slug: "upstream/catalog-model",
      name: "Catalog Model",
      upstreamProviderId: "upstream",
      upstreamProviderName: "Upstream",
      role: { name: "smol", model: "different/model", thinkingLevel: "high" },
    };
    expect(
      buildProviderTabRows({
        provider: "omp",
        instanceId: "omp_work",
        options: [legacyOption],
        query: "",
        selectedModel: "role:smol",
      }),
    ).toEqual([
      {
        key: "omp_work:upstream/catalog-model",
        provider: "omp",
        instanceId: "omp_work",
        model: "upstream/catalog-model",
        selectableModel: "upstream/catalog-model",
        name: "Catalog Model",
        detail: null,
        selected: false,
        groupLabel: "Upstream",
        preset: null,
      },
    ]);
  });

  it("marks stale starred role keys unavailable rather than ranking a replacement", () => {
    const role = {
      ...CODEX_HIGH_FAST,
      provider: "omp" as const,
      model: "role:smol",
      instanceId: "omp_work",
    };
    const customPlaceholder = { slug: "role:smol", name: "Role Smol", isCustom: true };
    const rows = buildStarredTabRows({
      starredModels: [role],
      modelOptionsFor: () => [
        customPlaceholder,
        { slug: "upstream/catalog-model", name: "Catalog Model" },
      ],
      query: "",
      current: { ...role, instanceId: "omp_work" },
      effortLevelsFor: () => [],
    });
    expect(rows[0]).toMatchObject({
      provider: "omp",
      instanceId: "omp_work",
      model: "role:smol",
      selectableModel: null,
      detail: "Unavailable",
      selected: false,
    });
    expect(
      buildProviderTabRows({
        provider: "omp",
        options: [customPlaceholder],
        query: "",
        selectedModel: "role:smol",
      })[0]?.selectableModel,
    ).toBeNull();
  });
});

describe("modelPickerShortcutRowIndex", () => {
  const base = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };

  it("maps mod+digit to a zero-based row", () => {
    expect(modelPickerShortcutRowIndex({ ...base, key: "1", metaKey: true })).toBe(0);
    expect(modelPickerShortcutRowIndex({ ...base, key: "9", ctrlKey: true })).toBe(8);
  });

  it("ignores bare digits and other chords", () => {
    expect(modelPickerShortcutRowIndex({ ...base, key: "1" })).toBeNull();
    expect(modelPickerShortcutRowIndex({ ...base, key: "0", metaKey: true })).toBeNull();
    expect(
      modelPickerShortcutRowIndex({ ...base, key: "2", metaKey: true, altKey: true }),
    ).toBeNull();
  });
});

describe("free-account flagship model locking in picker", () => {
  it("shows flagship models on Moss lanes as locked without hiding them or adding explanatory text", () => {
    const options = [
      { slug: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { slug: "glm-5.3", name: "GLM-5.3" },
      { slug: "glm-5.3-flash", name: "GLM-5.3 Flash" },
      { slug: "minimax-m3", name: "MiniMax M3" },
      { slug: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash" },
      { slug: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
      { slug: "qwen4-max", name: "Qwen4 Max" },
      { slug: "qwen3.8-flash", name: "Qwen3.8 Flash" },
    ];
    const rows = buildProviderTabRows({
      provider: "codex",
      instanceId: "codex_moss",
      options,
      query: "",
      selectedModel: "qwen3.8-flash",
      mossAccountFree: true,
    });
    expect(rows.map((row) => row.model)).toEqual([
      "deepseek-v4-pro",
      "deepseek-v4.1-flash",
      "glm-5.3",
      "glm-5.3-flash",
      "kimi-k3.1-pro",
      "minimax-m3",
      "minimax-m3.1-flash",
      "qwen4-max",
      "qwen3.8-flash",
    ]);
    expect(rows.every((row) => row.detail === null)).toBe(true);
    expect(rows.filter((row) => row.locked).map((row) => row.model)).toEqual([
      "deepseek-v4-pro",
      "glm-5.3",
      "kimi-k3.1-pro",
      "minimax-m3",
      "qwen4-max",
    ]);
    expect(rows.filter((row) => !row.locked).map((row) => row.model)).toEqual([
      "deepseek-v4.1-flash",
      "glm-5.3-flash",
      "minimax-m3.1-flash",
      "qwen3.8-flash",
    ]);
  });

  it("never locks personal accounts or paid/enterprise Moss accounts", () => {
    expect(
      isMossRowLocked({ instanceId: "codex", model: "gpt-6.2-astra", mossAccountFree: true }),
    ).toBe(false);
    expect(
      isMossRowLocked({ instanceId: "codex_byok", model: "gpt-6.2-astra", mossAccountFree: true }),
    ).toBe(false);
    expect(
      isMossRowLocked({ instanceId: "codex_moss", model: "gpt-6.2-astra", mossAccountFree: false }),
    ).toBe(false);
    expect(
      isMossRowLocked({
        instanceId: "claude_moss",
        model: "claude-sonnet-5-5",
        mossAccountFree: true,
      }),
    ).toBe(false);
    expect(
      isMossRowLocked({
        instanceId: "claude_moss",
        model: "claude-opus-5-5",
        mossAccountFree: true,
      }),
    ).toBe(true);
  });

  it("resolves Codex default row to an unlocked light model and replaces dropped defaults", () => {
    const options = [
      { slug: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
    ];
    expect(
      resolveDefaultRowModel({
        provider: "codex",
        instanceId: "codex_moss",
        options,
        configuredDefault: "deepseek-v4-pro",
        mossAccountFree: true,
      }),
    ).toBe("deepseek-v4.1-flash");
    expect(
      resolveDefaultRowModel({
        provider: "codex",
        instanceId: "codex_moss",
        options,
        configuredDefault: "deepseek-v4-flash",
        mossAccountFree: true,
      }),
    ).toBe("deepseek-v4.1-flash");
    expect(
      resolveDefaultRowModel({
        provider: "codex",
        instanceId: "codex_moss",
        options,
        configuredDefault: "deepseek-v4-pro",
        mossAccountFree: false,
      }),
    ).toBe("deepseek-v4-pro");

    // Disabled global default (gpt-6-luna absent from gateway options) falls back to next enabled light model.
    expect(
      resolveDefaultRowModel({
        provider: "codex",
        instanceId: "codex_moss",
        options: [
          { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
          { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
        ],
        configuredDefault: "gpt-6-luna",
        mossAccountFree: true,
        mossAccessLane: "global",
      }),
    ).toBe("deepseek-v4.1-flash");

    // Free CN user whose configured default is Kimi K3 (no vendor light) falls back to CN default.
    expect(
      resolveDefaultRowModel({
        provider: "codex",
        instanceId: "codex_moss",
        options: [
          { slug: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
          { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
          { slug: "qwen3.8-flash", name: "Qwen3.8 Flash" },
        ],
        configuredDefault: "kimi-k3",
        mossAccountFree: true,
        mossAccessLane: "cn",
      }),
    ).toBe("deepseek-v4.1-flash");
  });
});
