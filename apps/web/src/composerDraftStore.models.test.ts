import {
  ProviderInstanceId,
  SUPPORTED_PROVIDER_KINDS,
  ThreadId,
  type ModelSelection,
} from "@moss/contracts";
import { getDefaultModel } from "@moss/shared/model";
import { beforeEach, describe, expect, it } from "vitest";
import {
  deriveEffectiveComposerModelState,
  resolvePreferredComposerModelSelection,
  stickyActiveProviderForNewChat,
  useComposerDraftStore,
} from "./composerDraftStore";
import { normalizeModelSelection } from "./composerDraftModels";
import {
  modelSelection,
  providerModelOptions,
  resetComposerDraftStore,
} from "./composerDraftStoreTestFixtures";

describe("supported CLI selections keep their exact draft identity", () => {
  beforeEach(() => resetComposerDraftStore());

  it.each(
    SUPPORTED_PROVIDER_KINDS.flatMap((provider) =>
      [provider, `${provider}_custom`].map((instanceId) => ({
        provider,
        instanceId: ProviderInstanceId.makeUnsafe(instanceId),
      })),
    ),
  )(
    "preserves $provider / $instanceId through the live and sticky setters",
    ({ provider, instanceId }) => {
      const threadId = ThreadId.makeUnsafe("all-cli-live-identity");
      const selection = modelSelection(
        provider,
        getDefaultModel(provider) ?? `${provider}/selected-model`,
        undefined,
        instanceId,
      );
      useComposerDraftStore.getState().setModelSelectionAndSticky(threadId, selection);
      const state = useComposerDraftStore.getState();
      expect(state.draftsByThreadId[threadId]?.activeProvider).toBe(instanceId);
      expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider[instanceId]).toEqual(
        selection,
      );
      expect(state.stickyActiveProvider).toBe(instanceId);
      expect(state.stickyModelSelectionByProvider[instanceId]).toEqual(selection);
    },
  );

  it.each([
    { thinkingLevel: "LOW" },
    { thinkingLevel: "HIGH" },
    { thinkingBudget: -1 },
    { thinkingBudget: 0 },
    { thinkingBudget: 512 },
  ] as const)(
    "preserves contract-valid Gemini options %j without moving them to another driver",
    (options) => {
      const selection = modelSelection("gemini", "custom/gemini-model", options, "gemini_work");
      expect(normalizeModelSelection(selection)).toEqual(selection);
    },
  );

  it("does not put Antigravity effort fields into a native Gemini selection", () => {
    expect(
      normalizeModelSelection({
        provider: "gemini",
        instanceId: "gemini_work",
        model: "custom/gemini-model",
        options: { thinkingLevel: "HIGH", reasoningEffort: "high" },
      }),
    ).toEqual(
      modelSelection("gemini", "custom/gemini-model", { thinkingLevel: "HIGH" }, "gemini_work"),
    );
  });

  it("retains the retired Kilo decoding compatibility and its saved instance", () => {
    expect(
      normalizeModelSelection({
        provider: "kilo",
        instanceId: "kilo_saved",
        model: "openai/legacy-model",
        options: { variant: "build" },
      }),
    ).toEqual(
      modelSelection("opencode", "openai/legacy-model", { variant: "build" }, "kilo_saved"),
    );
  });

  it("still migrates an explicitly Antigravity effort suffix without treating Gemini as that driver", () => {
    expect(
      normalizeModelSelection({
        provider: "antigravity",
        model: "Gemini 3.5 Flash (High)",
      }),
    ).toEqual(modelSelection("antigravity", "Gemini 3.5 Flash", { reasoningEffort: "high" }));
  });
});

const defaultInstanceIdForProvider = (provider: string) =>
  provider === "codex" ? ("codex_moss" as const) : undefined;

describe("resolvePreferredComposerModelSelection", () => {
  it("preserves a case-insensitive 1M Claude model variant during normalization", () => {
    expect(
      normalizeModelSelection({ provider: "claudeAgent", model: "claude-fable-5-1[1M]" }),
    ).toEqual(modelSelection("claudeAgent", "claude-fable-5-1[1m]"));
    expect(
      normalizeModelSelection({
        provider: "claudeAgent",
        model: "claude-fable-5-1[1m]",
        options: { autoCompactWindow: "200k" },
      }),
    ).toEqual(modelSelection("claudeAgent", "claude-fable-5-1[1m]", { autoCompactWindow: "200k" }));
  });

  it("opens an agent nothing picked on the default provider, and keeps any named one", () => {
    const empty = resolvePreferredComposerModelSelection({
      draft: null,
      threadModelSelection: null,
      projectModelSelection: null,
      defaultProvider: "codex",
      defaultInstanceIdForProvider,
    });
    expect(empty.provider).toBe("codex");
    expect(empty.instanceId).toBe("codex_moss");
    // Pi has no static default model, so its fallback Codex chat takes the default too.
    expect(
      resolvePreferredComposerModelSelection({
        draft: null,
        threadModelSelection: null,
        projectModelSelection: null,
        defaultProvider: "pi",
        defaultInstanceIdForProvider,
      }).instanceId,
    ).toBe("codex_moss");
    // The person picked their own login: it stays.
    expect(
      resolvePreferredComposerModelSelection({
        draft: {
          modelSelectionByProvider: {
            codex: modelSelection("codex", "gpt-5.4", undefined, "codex"),
          },
          activeProvider: "codex",
        },
        threadModelSelection: null,
        projectModelSelection: null,
        defaultInstanceIdForProvider,
      }),
    ).toEqual(modelSelection("codex", "gpt-5.4", undefined, "codex"));
    // A saved thread selection keeps its historical meaning.
    expect(
      resolvePreferredComposerModelSelection({
        draft: null,
        threadModelSelection: modelSelection("codex", "gpt-5.4"),
        projectModelSelection: null,
        fresh: true,
        defaultInstanceIdForProvider,
      }),
    ).toEqual(modelSelection("codex", "gpt-5.4"));
  });

  it("prefers the active draft provider selection over thread and project defaults", () => {
    expect(
      resolvePreferredComposerModelSelection({
        draft: {
          modelSelectionByProvider: {
            claudeAgent: modelSelection("claudeAgent", "claude-opus-4-6", {
              effort: "max",
            }),
          },
          activeProvider: "claudeAgent",
        },
        threadModelSelection: modelSelection("codex", "gpt-5"),
        projectModelSelection: modelSelection("codex", "gpt-5.4"),
      }),
    ).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        effort: "max",
      }),
    );
  });

  it("uses only the active provider selection for terminal-first promotion", () => {
    const cursorSelection = modelSelection("cursor", "cursor-auto", {
      reasoningEffort: "high",
    });
    expect(
      resolvePreferredComposerModelSelection({
        draft: {
          modelSelectionByProvider: {
            codex: modelSelection("codex", "gpt-5.6-sol", { reasoningEffort: "ultra" }),
            cursor: cursorSelection,
          },
          activeProvider: "cursor",
        },
        threadModelSelection: null,
        projectModelSelection: null,
      }),
    ).toEqual(cursorSelection);
  });

  it("does not infer an active instance from arbitrary same-provider draft selections", () => {
    const resolved = resolvePreferredComposerModelSelection({
      draft: {
        modelSelectionByProvider: {
          claude_work: modelSelection(
            "claudeAgent",
            "claude-sonnet-work",
            undefined,
            "claude_work",
          ),
          claude_personal: modelSelection(
            "claudeAgent",
            "claude-sonnet-personal",
            undefined,
            "claude_personal",
          ),
        },
        activeProvider: null,
      },
      threadModelSelection: null,
      projectModelSelection: null,
      defaultProvider: "claudeAgent",
      resolveProviderForInstanceId: (instanceId) =>
        instanceId === ProviderInstanceId.makeUnsafe("claude_work") ||
        instanceId === ProviderInstanceId.makeUnsafe("claude_personal")
          ? "claudeAgent"
          : null,
    });

    expect(resolved).toEqual({
      provider: "claudeAgent",
      instanceId: "claudeAgent",
      model: "claude-opus-5-5",
    });
  });
});

describe("OMP role-era persisted selections", () => {
  const customModelsByProvider = {
    codex: [],
    claudeAgent: [],
    cursor: [],
    devin: [],
    antigravity: [],
    grok: [],
    droid: [],
    opencode: [],
    pi: [],
    omp: [],
  };
  const catalog = {
    omp: [{ slug: "upstream/catalog-model", name: "Catalog Model" }],
  };

  beforeEach(() => {
    resetComposerDraftStore();
  });

  it("normalizes the old concrete model + thinking shape without changing the account", () => {
    expect(
      normalizeModelSelection({
        provider: "omp",
        instanceId: "omp_work",
        model: "upstream/catalog-model",
        options: { thinkingLevel: "high", role: "smol" },
        role: { name: "smol", model: "different/model" },
      }),
    ).toEqual({
      provider: "omp",
      instanceId: "omp_work",
      model: "upstream/catalog-model",
      options: { thinkingLevel: "high" },
    });
  });

  it.each(["role:smol", "opaque-custom-selector", "provider/router:max", "@smol", "pi/slow"])(
    "keeps hydrated OMP selector %s and its account until an explicit model selection",
    (model) => {
      const threadId = ThreadId.makeUnsafe("thread-omp-legacy-model");
      const rawSelection = {
        provider: "omp",
        instanceId: "omp_work",
        model,
        options: { thinkingLevel: "high" },
      };
      const store = useComposerDraftStore.getState();
      const merged = useComposerDraftStore.persist.getOptions().merge!(
        {
          draftsByThreadId: {
            [threadId]: {
              modelSelectionByProvider: { omp_work: rawSelection },
              activeProvider: "omp_work",
              prompt: "Keep this prompt",
            },
          },
          stickyModelSelectionByProvider: { omp_work: rawSelection },
          stickyActiveProvider: "omp_work",
        },
        store,
      );
      const draft = merged.draftsByThreadId[threadId]!;
      expect(draft.modelSelectionByProvider.omp_work).toEqual(rawSelection);
      expect(merged.stickyModelSelectionByProvider.omp_work).toEqual(rawSelection);
      expect(draft.prompt).toBe("Keep this prompt");
      const input = {
        draft,
        selectedProvider: "omp" as const,
        selectedProviderInstanceId: "omp_work",
        threadModelSelection: modelSelection(
          "omp",
          "upstream/catalog-model",
          undefined,
          "omp_work",
        ),
        projectModelSelection: modelSelection("codex", "gpt-5.5"),
        customModelsByProvider,
        availableModelOptionsByProvider: catalog,
      };
      expect(deriveEffectiveComposerModelState(input)).toMatchObject({
        selectedModel: model,
        modelOptions: { omp: { thinkingLevel: "high" } },
      });
      expect(resolvePreferredComposerModelSelection(input)).toEqual(rawSelection);
      store.setModelSelection(
        threadId,
        modelSelection("omp", "upstream/catalog-model", undefined, "omp_work"),
      );
      const selectedDraft = useComposerDraftStore.getState().draftsByThreadId[threadId];
      expect(
        deriveEffectiveComposerModelState({ ...input, draft: selectedDraft }).selectedModel,
      ).toBe("upstream/catalog-model");
      expect(
        resolvePreferredComposerModelSelection({ ...input, draft: selectedDraft }),
      ).toMatchObject({
        provider: "omp",
        instanceId: "omp_work",
        model: "upstream/catalog-model",
      });
    },
  );

  it.each(["thread", "project"] as const)(
    "preserves a stale %s role key for actionable rejection, not a catalog fallback",
    (source) => {
      const staleSelection = modelSelection(
        "omp",
        "role:smol",
        { thinkingLevel: "high" },
        "omp_work",
      );
      const input = {
        draft: null,
        selectedProvider: "omp" as const,
        selectedProviderInstanceId: "omp_work",
        threadModelSelection: source === "thread" ? staleSelection : null,
        projectModelSelection:
          source === "project"
            ? staleSelection
            : modelSelection("omp", "upstream/catalog-model", undefined, "omp_work"),
        customModelsByProvider,
        availableModelOptionsByProvider: catalog,
      };
      expect(deriveEffectiveComposerModelState(input).selectedModel).toBe("role:smol");
      expect(resolvePreferredComposerModelSelection(input)).toEqual(staleSelection);
    },
  );

  it("does not borrow another OMP account's selection or thinking options", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {
          omp_work: modelSelection("omp", "work/custom", { thinkingLevel: "high" }, "omp_work"),
        },
        activeProvider: "omp_work",
      },
      selectedProvider: "omp",
      selectedProviderInstanceId: "omp_personal",
      threadModelSelection: modelSelection(
        "omp",
        "role:smol",
        { thinkingLevel: "low" },
        "omp_work",
      ),
      projectModelSelection: modelSelection(
        "omp",
        "personal/custom",
        { thinkingLevel: "medium" },
        "omp_personal",
      ),
      customModelsByProvider,
      availableModelOptionsByProvider: catalog,
    });
    expect(state).toEqual({
      selectedModel: "personal/custom",
      modelOptions: { omp: { thinkingLevel: "medium" } },
    });
  });
});

describe("composerDraftStore modelSelection", () => {
  const threadId = ThreadId.makeUnsafe("thread-model-options");

  beforeEach(() => {
    resetComposerDraftStore();
  });

  it("preserves provider instance ids when reusing existing model options", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelection(
      threadId,
      modelSelection("codex", "gpt-5.3-codex", { reasoningEffort: "xhigh" }, "codex_work"),
    );

    store.setModelSelection(threadId, modelSelection("codex", "gpt-5.4", undefined, "codex_work"));

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
        .codex_work,
    ).toEqual(modelSelection("codex", "gpt-5.4", { reasoningEffort: "xhigh" }, "codex_work"));
  });

  it("keeps same-provider instance selections in separate draft slots", () => {
    const store = useComposerDraftStore.getState();
    const personal = modelSelection(
      "claudeAgent",
      "claude-sonnet-personal",
      undefined,
      "claude_personal",
    );
    const work = modelSelection(
      "claudeAgent",
      "claude-sonnet-work",
      { effort: "max" },
      "claude_work",
    );

    store.setModelSelection(threadId, personal);
    store.setModelSelection(threadId, work);

    const selections =
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider;
    expect(selections?.claude_personal).toEqual(personal);
    expect(selections?.claude_work).toEqual(work);
  });

  it.each(["max"])(
    "retains runtime-discovered Codex %s effort in thread and sticky selections",
    (reasoningEffort) => {
      const store = useComposerDraftStore.getState();
      const selection = modelSelection("codex", "gpt-5.6-sol", { reasoningEffort });

      store.setModelSelection(threadId, selection);
      store.setStickyModelSelection(selection);

      const state = useComposerDraftStore.getState();
      expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.codex).toEqual(selection);
      expect(state.stickyModelSelectionByProvider.codex).toEqual(selection);
    },
  );

  it("drops malformed Codex reasoning efforts while preserving other options", () => {
    const store = useComposerDraftStore.getState();

    store.setProviderModelOptions(
      threadId,
      "codex",
      { reasoningEffort: "   ", fastMode: true },
      { model: "gpt-5.6-sol" },
    );

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.codex,
    ).toEqual(modelSelection("codex", "gpt-5.6-sol", { fastMode: true }));
  });

  it("preserves Devin model options in the draft", () => {
    const store = useComposerDraftStore.getState();

    store.setProviderModelOptions(threadId, "devin", { fastMode: true }, { model: "adaptive" });

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.devin,
    ).toEqual(modelSelection("devin", "adaptive", { fastMode: true }));
  });

  it("seeds a per-provider model selection without switching the active provider", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelection(threadId, modelSelection("codex", "gpt-5.4"));

    store.seedModelSelection(threadId, modelSelection("claudeAgent", "claude-opus-4-5"));

    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.activeProvider).toBe("codex");
    expect(draft?.modelSelectionByProvider.codex).toEqual(modelSelection("codex", "gpt-5.4"));
    expect(draft?.modelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-5"),
    );
    // A later explicit pick can still switch providers — the seed is only a default.
    store.setModelSelection(threadId, modelSelection("claudeAgent", "claude-fable-5"));
    expect(useComposerDraftStore.getState().draftsByThreadId[threadId]?.activeProvider).toBe(
      "claudeAgent",
    );
  });

  it("does not create an active provider when seeding an untouched draft", () => {
    const store = useComposerDraftStore.getState();

    store.seedModelSelection(threadId, modelSelection("claudeAgent", "claude-opus-4-5"));

    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.activeProvider).toBeNull();
    expect(draft?.modelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-5"),
    );
  });

  it("stores Antigravity base models and effort options separately", () => {
    const store = useComposerDraftStore.getState();
    const selection = modelSelection("antigravity", "Gemini 3.5 Flash", {
      reasoningEffort: "high",
    });

    store.setModelSelection(threadId, selection);
    store.setStickyModelSelection(selection);

    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.antigravity).toEqual(
      selection,
    );
    expect(state.draftsByThreadId[threadId]?.activeProvider).toBe("antigravity");
    expect(state.stickyModelSelectionByProvider.antigravity).toEqual(selection);
    expect(state.stickyActiveProvider).toBe("antigravity");
  });

  it("replaces only the targeted provider options on the current model selection", () => {
    const store = useComposerDraftStore.getState();

    store.setModelSelection(
      threadId,
      modelSelection("claudeAgent", "claude-opus-4-6", {
        effort: "max",
        fastMode: true,
      }),
    );
    store.setStickyModelSelection(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        effort: "max",
        fastMode: true,
      }),
    );

    store.setProviderModelOptions(
      threadId,
      "claudeAgent",
      {
        thinking: false,
      },
      { persistSticky: true },
    );

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
        .claudeAgent,
    ).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        thinking: false,
      }),
    );
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        thinking: false,
      }),
    );
  });

  it("keeps explicit default-state overrides on the selection", () => {
    const store = useComposerDraftStore.getState();

    store.setModelSelection(
      threadId,
      modelSelection("claudeAgent", "claude-opus-4-6", {
        effort: "max",
      }),
    );

    store.setProviderModelOptions(threadId, "claudeAgent", {
      thinking: true,
    });

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
        .claudeAgent,
    ).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        thinking: true,
      }),
    );
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider).toEqual({});
  });

  it("keeps explicit off/default codex overrides on the selection", () => {
    const store = useComposerDraftStore.getState();

    store.setModelSelection(threadId, modelSelection("codex", "gpt-5.4", { fastMode: true }));

    store.setProviderModelOptions(threadId, "codex", {
      reasoningEffort: "high",
      fastMode: false,
    });

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.codex,
    ).toEqual(
      modelSelection("codex", "gpt-5.4", {
        reasoningEffort: "high",
        fastMode: false,
      }),
    );
  });

  it.each([{ label: "omitted", options: undefined }])(
    "updates only the draft when sticky persistence is $label",
    ({ options }) => {
      const store = useComposerDraftStore.getState();

      store.setStickyModelSelection(
        modelSelection("claudeAgent", "claude-opus-4-6", { effort: "max" }),
      );
      store.setModelSelection(
        threadId,
        modelSelection("claudeAgent", "claude-opus-4-6", { effort: "max" }),
      );

      store.setProviderModelOptions(threadId, "claudeAgent", { thinking: false }, options);

      expect(
        useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
          .claudeAgent,
      ).toEqual(
        modelSelection("claudeAgent", "claude-opus-4-6", {
          thinking: false,
        }),
      );
      expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.claudeAgent).toEqual(
        modelSelection("claudeAgent", "claude-opus-4-6", { effort: "max" }),
      );
    },
  );

  it("does not clear other provider options when setting options for a single provider", () => {
    const store = useComposerDraftStore.getState();

    // Set options for both providers
    store.setModelOptions(
      threadId,
      providerModelOptions({
        codex: { fastMode: true },
        claudeAgent: { effort: "max" },
      }),
    );

    // Now set options for only codex — claudeAgent should be untouched
    store.setModelOptions(threadId, providerModelOptions({ codex: { reasoningEffort: "xhigh" } }));

    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.modelSelectionByProvider.codex?.options).toEqual({ reasoningEffort: "xhigh" });
    expect(draft?.modelSelectionByProvider.claudeAgent?.options).toEqual({ effort: "max" });
  });

  it("preserves other provider options when switching the active model selection", () => {
    const store = useComposerDraftStore.getState();

    store.setModelOptions(
      threadId,
      providerModelOptions({
        codex: { fastMode: true },
        claudeAgent: { effort: "max" },
      }),
    );

    store.setModelSelection(threadId, modelSelection("claudeAgent", "claude-opus-4-6"));

    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.modelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", { effort: "max" }),
    );
    expect(draft?.modelSelectionByProvider.codex?.options).toEqual({ fastMode: true });
    expect(draft?.activeProvider).toBe("claudeAgent");
  });

  it("creates the first sticky snapshot from provider option changes", () => {
    const store = useComposerDraftStore.getState();

    store.setModelSelection(threadId, modelSelection("codex", "gpt-5.4"));

    store.setProviderModelOptions(
      threadId,
      "codex",
      {
        fastMode: true,
      },
      { persistSticky: true },
    );

    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex).toEqual(
      modelSelection("codex", "gpt-5.4", {
        fastMode: true,
      }),
    );
  });

  it("prefers the active OpenCode thread model over a stale draft default when runtime models are available", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {
          opencode: modelSelection("opencode", "openai/gpt-5"),
        },
        activeProvider: "opencode",
      },
      selectedProvider: "opencode",
      threadModelSelection: modelSelection("opencode", "opencode/gpt-5-nano"),
      projectModelSelection: null,
      customModelsByProvider: {
        codex: [],
        claudeAgent: [],
        cursor: [],
        gemini: [],
        antigravity: [],
        grok: [],
        droid: [],
        opencode: [],
        pi: [],
        devin: [],
        hermes: [],
        kilo: [],
        omp: [],
        kimi: [],
        minimax: [],
        zcode: [],
      },
      availableModelOptionsByProvider: {
        opencode: [{ slug: "opencode/gpt-5-nano", name: "GPT-5 Nano" }],
      },
    });

    expect(state.selectedModel).toBe("opencode/gpt-5-nano");
  });

  it("uses only the selected instance's draft model and options", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {
          codex_work: modelSelection(
            "codex",
            "gpt-5-work",
            { reasoningEffort: "xhigh" },
            "codex_work",
          ),
          codex_personal: modelSelection(
            "codex",
            "gpt-5-personal",
            { reasoningEffort: "low" },
            "codex_personal",
          ),
        },
        activeProvider: "codex",
      },
      selectedProvider: "codex",
      selectedProviderInstanceId: "codex_work",
      threadModelSelection: null,
      projectModelSelection: null,
      customModelsByProvider: {
        codex: ["gpt-5-work", "gpt-5-personal"],
        claudeAgent: [],
        cursor: [],
        gemini: [],
        antigravity: [],
        grok: [],
        droid: [],
        opencode: [],
        pi: [],
        devin: [],
        hermes: [],
        kilo: [],
        omp: [],
        kimi: [],
        minimax: [],
        zcode: [],
      },
    });

    expect(state.selectedModel).toBe("gpt-5-work");
    expect(state.modelOptions?.codex).toEqual({ reasoningEffort: "xhigh" });
  });

  it("preserves the persisted OpenCode thread model when discovery omits it", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {},
        activeProvider: "opencode",
      },
      selectedProvider: "opencode",
      threadModelSelection: modelSelection("opencode", "openai/gpt-5.4"),
      projectModelSelection: null,
      customModelsByProvider: {
        codex: [],
        claudeAgent: [],
        cursor: [],
        gemini: [],
        antigravity: [],
        grok: [],
        droid: [],
        opencode: [],
        pi: [],
        devin: [],
        hermes: [],
        kilo: [],
        omp: [],
        kimi: [],
        minimax: [],
        zcode: [],
      },
      availableModelOptionsByProvider: {
        opencode: [
          { slug: "openai/gpt-5-codex", name: "GPT-5-Codex" },
          { slug: "openai/gpt-5.4-mini", name: "GPT-5.4 Mini" },
        ],
      },
    });

    expect(state.selectedModel).toBe("openai/gpt-5.4");
  });

  it("falls back to the first exposed OpenCode runtime model when the draft selection is stale", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {
          opencode: modelSelection("opencode", "openai/gpt-5"),
        },
        activeProvider: "opencode",
      },
      selectedProvider: "opencode",
      threadModelSelection: null,
      projectModelSelection: null,
      customModelsByProvider: {
        codex: [],
        claudeAgent: [],
        cursor: [],
        gemini: [],
        antigravity: [],
        grok: [],
        droid: [],
        opencode: [],
        pi: [],
        devin: [],
        hermes: [],
        kilo: [],
        omp: [],
        kimi: [],
        minimax: [],
        zcode: [],
      },
      availableModelOptionsByProvider: {
        opencode: [
          { slug: "opencode/gpt-5-nano", name: "GPT-5 Nano" },
          { slug: "opencode/big-pickle", name: "Big Pickle" },
        ],
      },
    });

    expect(state.selectedModel).toBe("opencode/gpt-5-nano");
  });

  it("preserves a selected Pi custom model when discovery omits it", () => {
    const state = deriveEffectiveComposerModelState({
      draft: {
        modelSelectionByProvider: {
          pi: modelSelection("pi", "openai/gpt-5.5"),
        },
        activeProvider: "pi",
      },
      selectedProvider: "pi",
      threadModelSelection: null,
      projectModelSelection: null,
      customModelsByProvider: {
        codex: [],
        claudeAgent: [],
        cursor: [],
        gemini: [],
        antigravity: [],
        grok: [],
        droid: [],
        opencode: [],
        pi: [],
        devin: [],
        hermes: [],
        kilo: [],
        omp: [],
        kimi: [],
        minimax: [],
        zcode: [],
      },
      availableModelOptionsByProvider: {
        pi: [
          { slug: "openai/gpt-5.1", name: "GPT-5.1" },
          { slug: "anthropic/claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
        ],
      },
    });

    expect(state.selectedModel).toBe("openai/gpt-5.5");
  });
});

describe("composerDraftStore setModelSelection", () => {
  const threadId = ThreadId.makeUnsafe("thread-model");

  beforeEach(() => {
    resetComposerDraftStore();
  });

  it("preserves newly discovered Droid effort strings in composer state", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelection(threadId, modelSelection("droid", "future-droid-model"));

    store.setProviderModelOptions(threadId, "droid", { reasoningEffort: "ultra" });

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.droid,
    ).toEqual(modelSelection("droid", "future-droid-model", { reasoningEffort: "ultra" }));
  });

  it("drops a runtime Codex effort when switching models before terminal promotion", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelectionAndSticky(
      threadId,
      modelSelection("codex", "gpt-5.6-sol", {
        reasoningEffort: "ultra",
        fastMode: true,
      }),
    );

    store.setModelSelectionAndSticky(threadId, modelSelection("codex", "gpt-5.4"));

    const state = useComposerDraftStore.getState();
    const draft = state.draftsByThreadId[threadId];
    const expectedSelection = modelSelection("codex", "gpt-5.4", { fastMode: true });
    expect(draft?.modelSelectionByProvider.codex).toEqual(expectedSelection);
    expect(state.stickyModelSelectionByProvider.codex).toEqual(expectedSelection);
    expect(
      resolvePreferredComposerModelSelection({
        draft,
        threadModelSelection: null,
        projectModelSelection: null,
      }),
    ).toEqual(expectedSelection);
  });

  it("retains a runtime Codex effort when reselecting the same model", () => {
    const store = useComposerDraftStore.getState();
    const selection = modelSelection("codex", "gpt-5.6-sol", {
      reasoningEffort: "max",
      fastMode: true,
    });
    store.setModelSelectionAndSticky(threadId, selection);

    store.setModelSelectionAndSticky(threadId, modelSelection("codex", "gpt-5.6-sol"));

    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.codex).toEqual(selection);
    expect(state.stickyModelSelectionByProvider.codex).toEqual(selection);
  });

  it("preserves a built-in Codex effort supported by both models", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelectionAndSticky(
      threadId,
      modelSelection("codex", "gpt-5.5", { reasoningEffort: "xhigh", fastMode: true }),
    );

    store.setModelSelectionAndSticky(threadId, modelSelection("codex", "gpt-5.4"));

    const expectedSelection = modelSelection("codex", "gpt-5.4", {
      reasoningEffort: "xhigh",
      fastMode: true,
    });
    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.codex).toEqual(
      expectedSelection,
    );
    expect(state.stickyModelSelectionByProvider.codex).toEqual(expectedSelection);
  });

  it("restores Cursor state without transferring the active Codex effort", () => {
    const store = useComposerDraftStore.getState();
    const cursorSelection = modelSelection("cursor", "cursor-auto", {
      reasoningEffort: "high",
    });
    store.setModelSelectionAndSticky(threadId, cursorSelection);
    store.setModelSelectionAndSticky(
      threadId,
      modelSelection("codex", "gpt-5.6-sol", { reasoningEffort: "ultra" }),
    );

    store.setModelSelectionAndSticky(threadId, modelSelection("cursor", "cursor-auto"));

    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.cursor).toEqual(
      cursorSelection,
    );
    expect(state.stickyModelSelectionByProvider.cursor).toEqual(cursorSelection);
  });

  it("uses destination defaults when switching providers without saved state", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelectionAndSticky(
      threadId,
      modelSelection("codex", "gpt-5.6-sol", { reasoningEffort: "ultra" }),
    );

    store.setModelSelectionAndSticky(threadId, modelSelection("claudeAgent", "claude-opus-4-6"));

    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6"),
    );
    expect(state.stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6"),
    );
  });
});

describe("composerDraftStore sticky composer settings", () => {
  beforeEach(() => {
    resetComposerDraftStore();
  });

  it("stores a sticky model selection", () => {
    const store = useComposerDraftStore.getState();

    store.setStickyModelSelection(
      modelSelection("codex", "gpt-5.3-codex", {
        reasoningEffort: "medium",
        fastMode: true,
      }),
    );

    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.codex).toEqual(
      modelSelection("codex", "gpt-5.3-codex", {
        reasoningEffort: "medium",
        fastMode: true,
      }),
    );
    expect(useComposerDraftStore.getState().stickyActiveProvider).toBe("codex");
  });

  it("preserves Claude Auto support through sticky updates, options, and hydration", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-claude-auto-capability");
    const selection: ModelSelection = {
      provider: "claudeAgent",
      model: "claude-haiku-4-5",
      supportsAutoMode: false,
    };

    store.setModelSelectionAndSticky(threadId, selection);
    store.setProviderModelOptions(
      threadId,
      "claudeAgent",
      { effort: "high" },
      { persistSticky: true },
    );

    const state = useComposerDraftStore.getState();
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.claudeAgent).toEqual({
      ...selection,
      options: { effort: "high" },
    });
    expect(state.stickyModelSelectionByProvider.claudeAgent).toEqual({
      ...selection,
      options: { effort: "high" },
    });

    const persistApi = useComposerDraftStore.persist as unknown as {
      getOptions: () => {
        merge: (persistedState: unknown, currentState: unknown) => unknown;
      };
    };
    const merged = persistApi.getOptions().merge(
      {
        draftsByThreadId: {
          [threadId]: state.draftsByThreadId[threadId],
        },
        draftThreadsByThreadId: {},
        projectDraftThreadIdByProjectId: {},
        stickyModelSelectionByProvider: {
          claudeAgent: state.stickyModelSelectionByProvider.claudeAgent,
        },
        stickyActiveProvider: "claudeAgent",
      },
      useComposerDraftStore.getState(),
    ) as {
      draftsByThreadId: typeof state.draftsByThreadId;
      stickyModelSelectionByProvider: Partial<Record<ModelSelection["provider"], ModelSelection>>;
    };

    const hydratedClaudeSelection =
      merged.draftsByThreadId[threadId]?.modelSelectionByProvider.claudeAgent;
    expect(
      hydratedClaudeSelection?.provider === "claudeAgent"
        ? hydratedClaudeSelection.supportsAutoMode
        : undefined,
    ).toBe(false);
    expect(merged.stickyModelSelectionByProvider.claudeAgent).toMatchObject({
      supportsAutoMode: false,
    });
  });

  it("does not copy Claude Auto support metadata to a different model", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-claude-auto-model-switch");
    store.setModelSelection(threadId, {
      provider: "claudeAgent",
      model: "claude-haiku-4-5",
      supportsAutoMode: false,
    });

    store.setModelSelection(threadId, {
      provider: "claudeAgent",
      model: "claude-sonnet-5",
    });

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
        .claudeAgent,
    ).toEqual({
      provider: "claudeAgent",
      model: "claude-sonnet-5",
    });
  });

  it("preserves current sticky model fields during storage-version migration", () => {
    const persistApi = useComposerDraftStore.persist as unknown as {
      getOptions: () => {
        migrate: (persistedState: unknown, version: number) => unknown;
      };
    };
    const migratedState = persistApi.getOptions().migrate(
      {
        draftsByThreadId: {},
        draftThreadsByThreadId: {},
        projectDraftThreadIdByProjectId: {},
        stickyModelSelectionByProvider: {
          claudeAgent: modelSelection("claudeAgent", "claude-opus-4-6", {
            effort: "max",
          }),
        },
        stickyActiveProvider: "claudeAgent",
        stickyProvider: "codex",
        stickyModel: "gpt-5",
      },
      4,
    ) as {
      stickyModelSelectionByProvider: Partial<Record<ModelSelection["provider"], ModelSelection>>;
      stickyActiveProvider: ModelSelection["provider"] | null;
    };

    expect(migratedState.stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", {
        effort: "max",
      }),
    );
    expect(migratedState.stickyActiveProvider).toBe("claudeAgent");
  });

  it("applies sticky activeProvider to new drafts", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-active-provider");

    store.setStickyModelSelection(modelSelection("claudeAgent", "claude-opus-4-6"));
    store.applyStickyState(threadId);

    expect(useComposerDraftStore.getState().draftsByThreadId[threadId]).toMatchObject({
      modelSelectionByProvider: {
        claudeAgent: modelSelection("claudeAgent", "claude-opus-4-6"),
      },
      activeProvider: "claudeAgent",
    });
  });
  it("overrides a sticky activeProvider with the saved default provider on a fresh draft", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-saved-default");
    store.setStickyModelSelection(modelSelection("pi", "pi-auto"));
    store.applyStickyState(threadId);
    store.setModelSelection(threadId, modelSelection("devin", "adaptive"));
    expect(useComposerDraftStore.getState().draftsByThreadId[threadId]).toMatchObject({
      modelSelectionByProvider: {
        pi: modelSelection("pi", "pi-auto"),
        devin: modelSelection("devin", "adaptive"),
      },
      activeProvider: "devin",
    });
  });

  it("opens a new chat on the default agent, not on another agent picked in an earlier chat", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-follows-default");
    // Pi picked in an earlier chat; Settings → 通用 says Codex.
    store.setStickyModelSelection(modelSelection("pi", "pi-auto"));
    store.applyStickyState(threadId, "codex");
    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.activeProvider ?? null).toBeNull();
    // Pi's model is still remembered for when Pi is picked again.
    expect(draft?.modelSelectionByProvider.pi).toEqual(modelSelection("pi", "pi-auto"));
  });

  it("keeps the last-used account of the default agent (its Moss lane) for a new chat", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-default-account");
    const moss = modelSelection(
      "codex",
      "gpt-5.4",
      undefined,
      ProviderInstanceId.makeUnsafe("codex_moss"),
    );
    store.setStickyModelSelection(moss);
    store.applyStickyState(threadId, "codex");
    expect(useComposerDraftStore.getState().draftsByThreadId[threadId]?.activeProvider).toBe(
      "codex_moss",
    );
    expect(
      stickyActiveProviderForNewChat(
        ProviderInstanceId.makeUnsafe("codex_moss"),
        { [ProviderInstanceId.makeUnsafe("codex_moss")]: moss },
        "claudeAgent",
      ),
    ).toBeNull();
  });

  it("does not overwrite existing model-scoped options with another sticky model", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-model-scope");
    const currentSelection = modelSelection("codex", "gpt-5.4", {
      reasoningEffort: "xhigh",
    });
    store.setStickyModelSelection(
      modelSelection("codex", "gpt-5.6-sol", { reasoningEffort: "ultra" }),
    );
    store.setModelSelection(threadId, currentSelection);

    store.applyStickyState(threadId);

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.codex,
    ).toEqual(currentSelection);
  });

  it("restores sticky options for the same provider and model", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-same-model");
    const stickySelection = modelSelection("codex", "gpt-5.4", {
      reasoningEffort: "xhigh",
    });
    store.setStickyModelSelection(stickySelection);
    store.setModelSelection(threadId, modelSelection("codex", "gpt-5.4"));

    store.applyStickyState(threadId);

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider.codex,
    ).toEqual(stickySelection);
  });

  it("drops sticky Claude options entirely when only the context window was set", () => {
    const store = useComposerDraftStore.getState();

    store.setStickyModelSelection(
      modelSelection("claudeAgent", "claude-opus-4-6", { contextWindow: "1m" }),
    );

    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6"),
    );
  });

  it("keeps the Claude auto-compact budget thread-local", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-auto-compact-window");

    store.setProviderModelOptions(
      threadId,
      "claudeAgent",
      { effort: "xhigh", autoCompactWindow: "1m" },
      { persistSticky: true, model: "claude-opus-4-7" },
    );

    expect(
      useComposerDraftStore.getState().draftsByThreadId[threadId]?.modelSelectionByProvider
        .claudeAgent?.options,
    ).toEqual({ effort: "xhigh", autoCompactWindow: "1m" });
    expect(useComposerDraftStore.getState().stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-7", { effort: "xhigh" }),
    );
  });

  it("does not persist Claude context window changes through sticky provider options", () => {
    const store = useComposerDraftStore.getState();
    const threadId = ThreadId.makeUnsafe("thread-sticky-context-window");

    store.setProviderModelOptions(
      threadId,
      "claudeAgent",
      { effort: "xhigh", contextWindow: "1m" },
      { persistSticky: true, model: "claude-opus-4-7" },
    );

    const state = useComposerDraftStore.getState();
    // The thread keeps its own choice and migrates the legacy field name.
    expect(state.draftsByThreadId[threadId]?.modelSelectionByProvider.claudeAgent?.options).toEqual(
      {
        effort: "xhigh",
        autoCompactWindow: "1m",
      },
    );
    // The sticky snapshot only carries options that are safe to inherit.
    expect(state.stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-7", { effort: "xhigh" }),
    );
  });

  it("sanitizes a persisted sticky Claude context window during hydration", () => {
    const persistApi = useComposerDraftStore.persist as unknown as {
      getOptions: () => {
        merge: (persistedState: unknown, currentState: unknown) => unknown;
      };
    };
    const merged = persistApi.getOptions().merge(
      {
        draftsByThreadId: {},
        draftThreadsByThreadId: {},
        projectDraftThreadIdByProjectId: {},
        stickyModelSelectionByProvider: {
          claudeAgent: modelSelection("claudeAgent", "claude-opus-4-6", {
            effort: "max",
            contextWindow: "1m",
          }),
        },
        stickyActiveProvider: "claudeAgent",
      },
      useComposerDraftStore.getState(),
    ) as {
      stickyModelSelectionByProvider: Partial<Record<ModelSelection["provider"], ModelSelection>>;
    };

    expect(merged.stickyModelSelectionByProvider.claudeAgent).toEqual(
      modelSelection("claudeAgent", "claude-opus-4-6", { effort: "max" }),
    );
  });
});

describe("composerDraftStore provider-scoped option updates", () => {
  const threadId = ThreadId.makeUnsafe("thread-provider");

  beforeEach(() => {
    resetComposerDraftStore();
  });

  it("retains off-provider option memory without changing the active selection", () => {
    const store = useComposerDraftStore.getState();
    store.setModelSelection(
      threadId,
      modelSelection("codex", "gpt-5.3-codex", {
        reasoningEffort: "medium",
      }),
    );
    store.setProviderModelOptions(threadId, "claudeAgent", { effort: "max" });
    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.modelSelectionByProvider.codex).toEqual(
      modelSelection("codex", "gpt-5.3-codex", { reasoningEffort: "medium" }),
    );
    expect(draft?.modelSelectionByProvider.claudeAgent?.options).toEqual({ effort: "max" });
    expect(draft?.activeProvider).toBe("codex");
  });

  it("retains Grok reasoning effort in provider-scoped options", () => {
    const store = useComposerDraftStore.getState();

    store.setProviderModelOptions(
      threadId,
      "grok",
      { reasoningEffort: "high" },
      { model: "grok-build" },
    );

    const draft = useComposerDraftStore.getState().draftsByThreadId[threadId];
    expect(draft?.modelSelectionByProvider.grok).toEqual(
      modelSelection("grok", "grok-build", {
        reasoningEffort: "high",
      }),
    );
  });

  it("continues a Moss conversation on a dropped model using the vendor's same-class replacement", () => {
    const codexOptions = [
      { slug: "qwen3.8-flash", name: "Qwen3.8 Flash" },
      { slug: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
      { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
    ];
    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "kimi-k3",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: { codex: codexOptions },
      }).selectedModel,
    ).toBe("kimi-k3.1-pro");

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "deepseek-v4-flash",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: { codex: codexOptions },
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");

    // Personal (non-Moss) accounts are not rewritten by Moss replacements.
    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "claudeAgent",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("claudeAgent"),
        threadModelSelection: {
          provider: "claudeAgent",
          instanceId: ProviderInstanceId.makeUnsafe("claudeAgent"),
          model: "claude-sonnet-4-6",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: {
          claudeAgent: [
            { slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" },
            { slug: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
          ],
        },
      }).selectedModel,
    ).toBe("claude-sonnet-4-6");
  });

  it("silently resolves old flagship conversations for free users to vendor light or lane default", () => {
    const cnOptions = [
      { slug: "deepseek-v4-pro", name: "DeepSeek V4 Pro" },
      { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
      { slug: "glm-5.3", name: "GLM-5.3" },
      { slug: "glm-5.3-flash", name: "GLM-5.3 Flash" },
      { slug: "kimi-k3.1-pro", name: "Kimi K3.1 Pro" },
      { slug: "minimax-m3", name: "MiniMax M3" },
      { slug: "minimax-m3.1-flash", name: "MiniMax M3.1 Flash" },
      { slug: "qwen4-max", name: "Qwen4 Max" },
      { slug: "qwen3.8-flash", name: "Qwen3.8 Flash" },
    ];
    const cnOpenCodeOptions = cnOptions.map((option) => ({
      ...option,
      slug: `moss/${option.slug}`,
    }));

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "deepseek-v4-pro",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: { codex: cnOptions },
        mossAccountFree: true,
        mossAccessLane: "cn",
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "claudeAgent",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("claude_moss"),
        threadModelSelection: {
          provider: "claudeAgent",
          instanceId: ProviderInstanceId.makeUnsafe("claude_moss"),
          model: "deepseek-v4-pro",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: { claudeAgent: cnOptions },
        mossAccountFree: true,
        mossAccessLane: "cn",
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "opencode",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("opencode_moss"),
        threadModelSelection: {
          provider: "opencode",
          instanceId: ProviderInstanceId.makeUnsafe("opencode_moss"),
          model: "moss/kimi-k3",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: { opencode: cnOpenCodeOptions },
        mossAccountFree: true,
        mossAccessLane: "cn",
      }).selectedModel,
    ).toBe("moss/deepseek-v4.1-flash");

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "gpt-5.6-terra",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: {
          codex: [
            { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
            { slug: "gpt-6-luna", name: "GPT-6 Luna" },
            ...cnOptions,
          ],
        },
        mossAccountFree: false,
        mossAccessLane: "global",
      }).selectedModel,
    ).toBe("gpt-6-luna");

    // Disabled default (gpt-6-luna omitted by gateway) falls back to the next enabled light model.
    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "gpt-6.2-astra",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: {
          codex: [
            { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
            { slug: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash" },
            { slug: "glm-5.3-flash", name: "GLM-5.3 Flash" },
          ],
        },
        mossAccountFree: true,
        mossAccessLane: "global",
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");

    expect(
      resolvePreferredComposerModelSelection({
        draft: null,
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "deepseek-v4-pro",
        },
        projectModelSelection: null,
        mossAccountFree: true,
        mossAccessLane: "cn",
      }).model,
    ).toBe("deepseek-v4.1-flash");

    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_byok"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_byok"),
          model: "gpt-6.2-astra",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        availableModelOptionsByProvider: {
          codex: [{ slug: "gpt-6.2-astra", name: "GPT-6.2 Astra" }],
        },
        mossAccountFree: true,
        mossAccessLane: "global",
      }).selectedModel,
    ).toBe("gpt-6.2-astra");

    // Unknown lane never picks an overseas-only model like GPT-6 Luna; it uses DeepSeek V4.1 Flash.
    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: null,
        projectModelSelection: null,
        customModelsByProvider: {},
        mossAccountFree: true,
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");
    expect(
      deriveEffectiveComposerModelState({
        draft: null,
        selectedProvider: "codex",
        selectedProviderInstanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
        threadModelSelection: {
          provider: "codex",
          instanceId: ProviderInstanceId.makeUnsafe("codex_moss"),
          model: "gpt-6-luna",
        },
        projectModelSelection: null,
        customModelsByProvider: {},
        mossAccountFree: false,
      }).selectedModel,
    ).toBe("deepseek-v4.1-flash");
  });
});
