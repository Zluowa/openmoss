// FILE: composerDraftModels.ts
// Purpose: Normalizes provider-scoped model selections and resolves effective composer models.
// Exports: Model state helpers used by persistence, actions, and the public facade.

import {
  GEMINI_THINKING_BUDGET_OPTIONS,
  GEMINI_THINKING_LEVEL_OPTIONS,
  GROK_REASONING_EFFORT_OPTIONS,
  ProviderInstanceId,
  ProviderKind,
  type ClaudeCodeEffort,
  type CodexReasoningEffort,
  type CursorModelOptions,
  type DevinModelOptions,
  type DroidReasoningEffort,
  type GrokReasoningEffort,
  type ModelSelection,
  type ModelSlug,
  type OmpModelOptions,
  type PiThinkingLevel,
  type ProviderModelOptions,
} from "@moss/contracts";
import * as Schema from "effect/Schema";

import {
  getDefaultModel,
  normalizeGrokModelOptions,
  normalizeModelSlug,
  normalizeOmpModelOptions,
  resolveModelSlugForProvider,
  resolveSelectableModel,
} from "@moss/shared/model";
import {
  getMossManagedModelDefinition,
  isMossManagedInstanceId,
  resolveMossEffectiveModel,
  resolveMossModelReplacement,
  type MossAccessLane,
  type MossAgentEngine,
} from "@moss/shared/mossRealmCatalog";
import { resolveAppModelSelection } from "./appSettings";
import type {
  ComposerThreadDraftState,
  ModelSelectionByProviderInstance,
} from "./composerDraftDomain";
import { classifyProviderReasoningEffortSupport } from "./lib/codexReasoningEffort";

export const COMPOSER_PROVIDER_KINDS = [
  "codex",
  "claudeAgent",
  "cursor",
  "gemini",
  "hermes",
  "devin",
  "antigravity",
  "grok",
  "droid",
  "opencode",
  "pi",
  "omp",
  "kimi",
  "minimax",
  "zcode",
] as const satisfies readonly ProviderKind[];

const isProviderKind = Schema.is(ProviderKind);
const isProviderInstanceId = Schema.is(ProviderInstanceId);

// Providers whose model catalog exists only at runtime (no static option list).
const DYNAMIC_CATALOG_COMPOSER_PROVIDERS: ReadonlySet<ProviderKind> = new Set<ProviderKind>([
  "pi",
  "omp",
  "hermes",
  "kimi",
  "minimax",
  "zcode",
]);

const GROK_REASONING_EFFORT_SET = new Set<string>(GROK_REASONING_EFFORT_OPTIONS);

export const LegacyCodexFields = Schema.Struct({
  effort: Schema.optionalKey(Schema.String),
  codexFastMode: Schema.optionalKey(Schema.Boolean),
  serviceTier: Schema.optionalKey(Schema.String),
});

export type LegacyCodexFields = typeof LegacyCodexFields.Type;

const ANTIGRAVITY_REASONING_EFFORT_SET = new Set(["low", "medium", "high", "thinking"]);

export interface EffectiveComposerModelState {
  selectedModel: ModelSlug;
  modelOptions: ProviderModelOptions | null;
}

function mergeProviderModelOptionsFromSelections(
  ...selections: ReadonlyArray<ModelSelection | null | undefined>
): ProviderModelOptions | null {
  const result: Partial<Record<ProviderKind, ProviderModelOptions[ProviderKind]>> = {};
  for (const selection of selections) {
    if (!selection) continue;
    if (selection.options) {
      result[selection.provider] = selection.options;
    } else {
      delete result[selection.provider];
    }
  }
  return Object.keys(result).length > 0 ? (result as ProviderModelOptions) : null;
}

function modelSelectionMatchesProviderInstance(
  selection: ModelSelection | null | undefined,
  provider: ProviderKind,
  instanceId: ProviderInstanceId | null | undefined,
): selection is ModelSelection {
  if (!selection || selection.provider !== provider) {
    return false;
  }
  return (selection.instanceId ?? selection.provider) === (instanceId ?? provider);
}

function deriveEffectiveComposerModelOptions(input: {
  draft:
    | Pick<ComposerThreadDraftState, "modelSelectionByProvider" | "activeProvider">
    | null
    | undefined;
  selectedProvider: ProviderKind;
  selectedProviderInstanceId?: ProviderInstanceId | null | undefined;
  threadModelSelection: ModelSelection | null | undefined;
  projectModelSelection: ModelSelection | null | undefined;
}): ProviderModelOptions | null {
  const selectionForTarget = (selection: ModelSelection | null | undefined) =>
    selection?.provider !== input.selectedProvider ||
    modelSelectionMatchesProviderInstance(
      selection,
      input.selectedProvider,
      input.selectedProviderInstanceId,
    )
      ? selection
      : null;
  const baseOptions = mergeProviderModelOptionsFromSelections(
    selectionForTarget(input.projectModelSelection),
    selectionForTarget(input.threadModelSelection),
  );
  const draftSelections = input.draft?.modelSelectionByProvider;
  if (!draftSelections) {
    return baseOptions;
  }

  const result: Partial<Record<ProviderKind, ProviderModelOptions[ProviderKind]>> = baseOptions
    ? { ...baseOptions }
    : {};
  for (const selection of Object.values(draftSelections)) {
    if (!selection) continue;
    const provider = selection.provider;
    if (
      provider === input.selectedProvider &&
      !modelSelectionMatchesProviderInstance(
        selection,
        input.selectedProvider,
        input.selectedProviderInstanceId,
      )
    ) {
      continue;
    }
    if (selection.options) {
      result[provider] = selection.options;
    } else {
      delete result[provider];
    }
  }
  return Object.keys(result).length > 0 ? (result as ProviderModelOptions) : null;
}

export function normalizeProviderKind(value: unknown): ProviderKind | null {
  if (value === "kilo") {
    return "opencode";
  }
  return isProviderKind(value) ? value : null;
}

function trimStringOrUndefined(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function normalizeProviderInstanceId(value: unknown): ProviderInstanceId | undefined {
  const trimmed = trimStringOrUndefined(value);
  return trimmed !== undefined && isProviderInstanceId(trimmed) ? trimmed : undefined;
}

export function providerInstanceModelSelectionKey(
  provider: ProviderKind,
  instanceId?: ProviderInstanceId | null | undefined,
): ProviderInstanceId {
  return normalizeProviderInstanceId(instanceId) ?? (provider as ProviderInstanceId);
}

export function modelSelectionStorageKey(selection: ModelSelection): ProviderInstanceId {
  return providerInstanceModelSelectionKey(selection.provider, selection.instanceId);
}

export function readModelSelectionForProviderInstance(
  selections: ModelSelectionByProviderInstance | null | undefined,
  provider: ProviderKind,
  instanceId?: ProviderInstanceId | null | undefined,
): ModelSelection | undefined {
  return selections?.[providerInstanceModelSelectionKey(provider, instanceId)];
}

export function normalizeModelSelectionMapByInstance(
  selections: ModelSelectionByProviderInstance,
): ModelSelectionByProviderInstance {
  const result: ModelSelectionByProviderInstance = {};
  for (const selection of Object.values(selections)) {
    if (selection) {
      result[modelSelectionStorageKey(selection)] = selection;
    }
  }
  return result;
}

function booleanOrUndefined(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function isGrokReasoningEffort(value: unknown): value is GrokReasoningEffort {
  return typeof value === "string" && GROK_REASONING_EFFORT_SET.has(value);
}

export function makeModelSelection(
  provider: ProviderKind,
  model: string,
  options?: ProviderModelOptions[ProviderKind],
  supportsAutoMode?: boolean,
  instanceId?: ProviderInstanceId | null | undefined,
): ModelSelection {
  const instance = normalizeProviderInstanceId(instanceId);
  switch (provider) {
    case "antigravity":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? {
              options: options as Extract<ModelSelection, { provider: "antigravity" }>["options"],
            }
          : {}),
      };
    case "codex":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "codex" }>["options"] }
          : {}),
      };
    case "claudeAgent":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? {
              options: options as Extract<ModelSelection, { provider: "claudeAgent" }>["options"],
            }
          : {}),
        ...(typeof supportsAutoMode === "boolean" ? { supportsAutoMode } : {}),
      };
    case "cursor":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "cursor" }>["options"] }
          : {}),
      };
    case "gemini":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "gemini" }>["options"] }
          : {}),
      };
    case "hermes":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "hermes" }>["options"] }
          : {}),
      };
    case "devin":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "devin" }>["options"] }
          : {}),
      };
    case "grok":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "grok" }>["options"] }
          : {}),
      };
    case "droid":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "droid" }>["options"] }
          : {}),
      };
    case "opencode":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "opencode" }>["options"] }
          : {}),
      };
    case "pi":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "pi" }>["options"] }
          : {}),
      };
    case "omp":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "omp" }>["options"] }
          : {}),
      };
    case "kimi":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "kimi" }>["options"] }
          : {}),
      };
    case "minimax":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "minimax" }>["options"] }
          : {}),
      };
    case "zcode":
      return {
        provider,
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "zcode" }>["options"] }
          : {}),
      };
    case "kilo":
      // Kilo is retired; historical selections decode to OpenCode.
      return {
        provider: "opencode",
        model,
        ...(instance ? { instanceId: instance } : {}),
        ...(options
          ? { options: options as Extract<ModelSelection, { provider: "opencode" }>["options"] }
          : {}),
      };
  }
}

export function normalizeProviderModelOptions(
  value: unknown,
  provider?: ProviderKind | null,
  legacy?: LegacyCodexFields,
): ProviderModelOptions | null {
  const candidate = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const codexCandidate =
    candidate?.codex && typeof candidate.codex === "object"
      ? (candidate.codex as Record<string, unknown>)
      : null;
  const claudeCandidate =
    candidate?.claudeAgent && typeof candidate.claudeAgent === "object"
      ? (candidate.claudeAgent as Record<string, unknown>)
      : null;
  const cursorCandidate =
    candidate?.cursor && typeof candidate.cursor === "object"
      ? (candidate.cursor as Record<string, unknown>)
      : null;
  const geminiCandidate =
    candidate?.gemini && typeof candidate.gemini === "object"
      ? (candidate.gemini as Record<string, unknown>)
      : null;
  const devinCandidate =
    candidate?.devin && typeof candidate.devin === "object"
      ? (candidate.devin as Record<string, unknown>)
      : null;
  const antigravityCandidate =
    candidate?.antigravity && typeof candidate.antigravity === "object"
      ? (candidate.antigravity as Record<string, unknown>)
      : null;
  const grokCandidate =
    candidate?.grok && typeof candidate.grok === "object"
      ? (candidate.grok as Record<string, unknown>)
      : null;
  const droidCandidate =
    candidate?.droid && typeof candidate.droid === "object"
      ? (candidate.droid as Record<string, unknown>)
      : null;
  const openCodeCandidate =
    candidate?.opencode && typeof candidate.opencode === "object"
      ? (candidate.opencode as Record<string, unknown>)
      : null;
  const piCandidate =
    candidate?.pi && typeof candidate.pi === "object"
      ? (candidate.pi as Record<string, unknown>)
      : null;
  const ompCandidate =
    candidate?.omp && typeof candidate.omp === "object"
      ? (candidate.omp as Record<string, unknown>)
      : null;
  const kimi = normalizeAcpAgentModelOptionsCandidate(candidate?.kimi);
  const minimax = normalizeAcpAgentModelOptionsCandidate(candidate?.minimax);
  const zcode = normalizeAcpAgentModelOptionsCandidate(candidate?.zcode);

  const codexReasoningEffort: CodexReasoningEffort | undefined =
    trimStringOrUndefined(codexCandidate?.reasoningEffort) ??
    (provider === "codex" ? trimStringOrUndefined(legacy?.effort) : undefined);
  const codexFastMode =
    codexCandidate?.fastMode === true
      ? true
      : codexCandidate?.fastMode === false
        ? false
        : (provider === "codex" && legacy?.codexFastMode === true) ||
            (typeof legacy?.serviceTier === "string" && legacy.serviceTier === "fast")
          ? true
          : undefined;
  const codex =
    codexReasoningEffort !== undefined || codexFastMode !== undefined
      ? {
          ...(codexReasoningEffort !== undefined ? { reasoningEffort: codexReasoningEffort } : {}),
          ...(codexFastMode !== undefined ? { fastMode: codexFastMode } : {}),
        }
      : undefined;

  const claudeThinking = booleanOrUndefined(claudeCandidate?.thinking);
  const claudeEffort: ClaudeCodeEffort | undefined =
    claudeCandidate?.effort === "low" ||
    claudeCandidate?.effort === "medium" ||
    claudeCandidate?.effort === "high" ||
    claudeCandidate?.effort === "xhigh" ||
    claudeCandidate?.effort === "max" ||
    claudeCandidate?.effort === "ultrathink" ||
    claudeCandidate?.effort === "ultracode"
      ? claudeCandidate.effort
      : undefined;
  const claudeFastMode = booleanOrUndefined(claudeCandidate?.fastMode);
  const claudeAutoCompactWindow =
    trimStringOrUndefined(claudeCandidate?.autoCompactWindow) ??
    trimStringOrUndefined(claudeCandidate?.contextWindow);
  const claude =
    claudeThinking !== undefined ||
    claudeEffort !== undefined ||
    claudeFastMode !== undefined ||
    claudeAutoCompactWindow !== undefined
      ? {
          ...(claudeThinking !== undefined ? { thinking: claudeThinking } : {}),
          ...(claudeEffort !== undefined ? { effort: claudeEffort } : {}),
          ...(claudeFastMode !== undefined ? { fastMode: claudeFastMode } : {}),
          ...(claudeAutoCompactWindow !== undefined
            ? { autoCompactWindow: claudeAutoCompactWindow }
            : {}),
        }
      : undefined;

  const cursorReasoningEffort = trimStringOrUndefined(cursorCandidate?.reasoningEffort);
  const cursorFastMode = booleanOrUndefined(cursorCandidate?.fastMode);
  const cursorThinking = booleanOrUndefined(cursorCandidate?.thinking);
  const cursorContextWindow = trimStringOrUndefined(cursorCandidate?.contextWindow);
  const cursor: CursorModelOptions | undefined =
    cursorReasoningEffort !== undefined ||
    cursorFastMode !== undefined ||
    cursorThinking !== undefined ||
    cursorContextWindow !== undefined
      ? {
          ...(cursorReasoningEffort !== undefined
            ? { reasoningEffort: cursorReasoningEffort }
            : {}),
          ...(cursorFastMode !== undefined ? { fastMode: cursorFastMode } : {}),
          ...(cursorThinking !== undefined ? { thinking: cursorThinking } : {}),
          ...(cursorContextWindow !== undefined ? { contextWindow: cursorContextWindow } : {}),
        }
      : undefined;

  const antigravityReasoningEffort = trimStringOrUndefined(antigravityCandidate?.reasoningEffort);
  const antigravity =
    antigravityReasoningEffort !== undefined
      ? { reasoningEffort: antigravityReasoningEffort }
      : undefined;
  const geminiThinkingLevel = GEMINI_THINKING_LEVEL_OPTIONS.find(
    (value) => value === geminiCandidate?.thinkingLevel,
  );
  const geminiThinkingBudget = GEMINI_THINKING_BUDGET_OPTIONS.find(
    (value) => value === geminiCandidate?.thinkingBudget,
  );
  const gemini =
    geminiThinkingLevel !== undefined || geminiThinkingBudget !== undefined
      ? {
          ...(geminiThinkingLevel !== undefined ? { thinkingLevel: geminiThinkingLevel } : {}),
          ...(geminiThinkingBudget !== undefined ? { thinkingBudget: geminiThinkingBudget } : {}),
        }
      : undefined;
  const grokReasoningEffort: GrokReasoningEffort | undefined = isGrokReasoningEffort(
    grokCandidate?.reasoningEffort,
  )
    ? grokCandidate.reasoningEffort
    : undefined;
  const grok =
    grokReasoningEffort !== undefined ? { reasoningEffort: grokReasoningEffort } : undefined;
  const droidReasoningEffort: DroidReasoningEffort | undefined = trimStringOrUndefined(
    droidCandidate?.reasoningEffort,
  );
  const droid =
    droidReasoningEffort !== undefined ? { reasoningEffort: droidReasoningEffort } : undefined;
  const openCodeVariant = trimStringOrUndefined(openCodeCandidate?.variant);
  const openCodeAgent = trimStringOrUndefined(openCodeCandidate?.agent);
  const opencode =
    openCodeVariant !== undefined || openCodeAgent !== undefined
      ? {
          ...(openCodeVariant !== undefined ? { variant: openCodeVariant } : {}),
          ...(openCodeAgent !== undefined ? { agent: openCodeAgent } : {}),
        }
      : undefined;
  const piThinkingLevel: PiThinkingLevel | undefined =
    piCandidate?.thinkingLevel === "off" ||
    piCandidate?.thinkingLevel === "minimal" ||
    piCandidate?.thinkingLevel === "low" ||
    piCandidate?.thinkingLevel === "medium" ||
    piCandidate?.thinkingLevel === "high" ||
    piCandidate?.thinkingLevel === "xhigh" ||
    piCandidate?.thinkingLevel === "max"
      ? piCandidate.thinkingLevel
      : undefined;
  const pi = piThinkingLevel !== undefined ? { thinkingLevel: piThinkingLevel } : undefined;
  const devinFastMode = booleanOrUndefined(devinCandidate?.fastMode);
  const devinReasoningEffort = trimStringOrUndefined(devinCandidate?.reasoningEffort);
  const devinThinking = booleanOrUndefined(devinCandidate?.thinking);
  const devinContextWindow = trimStringOrUndefined(devinCandidate?.contextWindow);
  const devinModelVariant = trimStringOrUndefined(devinCandidate?.modelVariant);
  const devin: DevinModelOptions | undefined =
    devinReasoningEffort !== undefined ||
    devinFastMode !== undefined ||
    devinThinking !== undefined ||
    devinContextWindow !== undefined ||
    devinModelVariant !== undefined
      ? {
          ...(devinReasoningEffort !== undefined ? { reasoningEffort: devinReasoningEffort } : {}),
          ...(devinFastMode !== undefined ? { fastMode: devinFastMode } : {}),
          ...(devinThinking !== undefined ? { thinking: devinThinking } : {}),
          ...(devinContextWindow !== undefined ? { contextWindow: devinContextWindow } : {}),
          ...(devinModelVariant !== undefined ? { modelVariant: devinModelVariant } : {}),
        }
      : undefined;
  const omp = normalizeOmpModelOptions(ompCandidate as OmpModelOptions | null | undefined);
  if (
    !codex &&
    !claude &&
    !cursor &&
    !gemini &&
    !devin &&
    !antigravity &&
    !grok &&
    !droid &&
    !opencode &&
    !pi &&
    !omp &&
    !kimi &&
    !minimax &&
    !zcode
  ) {
    return null;
  }
  return {
    ...(codex ? { codex } : {}),
    ...(claude ? { claudeAgent: claude } : {}),
    ...(cursor ? { cursor } : {}),
    ...(gemini ? { gemini } : {}),
    ...(devin ? { devin } : {}),
    ...(antigravity ? { antigravity } : {}),
    ...(grok ? { grok } : {}),
    ...(droid ? { droid } : {}),
    ...(opencode ? { opencode } : {}),
    ...(pi ? { pi } : {}),
    ...(omp ? { omp } : {}),
    ...(kimi ? { kimi } : {}),
    ...(minimax ? { minimax } : {}),
    ...(zcode ? { zcode } : {}),
  };
}

// Kimi Code, MiniMax Code and ZCode share one option shape: an open
// `reasoningEffort` string whose value set is discovered per model at runtime.
function normalizeAcpAgentModelOptionsCandidate(
  value: unknown,
): { readonly reasoningEffort: string } | undefined {
  const candidate = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const reasoningEffort = trimStringOrUndefined(candidate?.reasoningEffort);
  return reasoningEffort !== undefined ? { reasoningEffort } : undefined;
}

export function normalizeModelSelection(
  value: unknown,
  legacy?: {
    provider?: unknown;
    model?: unknown;
    modelOptions?: unknown;
    legacyCodex?: LegacyCodexFields;
  },
): ModelSelection | null {
  const candidate = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const rawProvider = candidate?.provider ?? legacy?.provider;
  const provider = normalizeProviderKind(rawProvider);
  if (provider === null) {
    return null;
  }
  const rawModel = candidate?.model ?? legacy?.model;
  if (typeof rawModel !== "string") {
    return null;
  }
  const instanceId = normalizeProviderInstanceId(candidate?.instanceId);
  const antigravityLegacyMatch =
    provider === "antigravity" ? rawModel.trim().match(/^(.*?)\s+\(([^()]+)\)$/u) : null;
  const antigravityLegacyEffort = antigravityLegacyMatch?.[2]?.trim().toLowerCase();
  const hasLegacyAntigravityEffort =
    antigravityLegacyMatch?.[1] !== undefined &&
    antigravityLegacyEffort !== undefined &&
    ANTIGRAVITY_REASONING_EFFORT_SET.has(antigravityLegacyEffort);
  const normalizedRawModel = hasLegacyAntigravityEffort
    ? antigravityLegacyMatch[1]!.trim()
    : rawModel;
  const model = normalizeModelSlug(normalizedRawModel, provider);
  if (!model) {
    return null;
  }
  const modelOptions = normalizeProviderModelOptions(
    candidate?.options ? { [provider]: candidate.options } : legacy?.modelOptions,
    provider,
    provider === "codex" ? legacy?.legacyCodex : undefined,
  );
  const options =
    provider === "codex"
      ? modelOptions?.codex
      : provider === "claudeAgent"
        ? modelOptions?.claudeAgent
        : provider === "antigravity"
          ? modelOptions?.antigravity
          : provider === "gemini"
            ? modelOptions?.gemini
            : provider === "grok"
              ? normalizeGrokModelOptions(model, modelOptions?.grok)
              : provider === "droid"
                ? modelOptions?.droid
                : provider === "cursor"
                  ? modelOptions?.cursor
                  : provider === "opencode"
                    ? modelOptions?.opencode
                    : provider === "pi"
                      ? modelOptions?.pi
                      : provider === "devin"
                        ? modelOptions?.devin
                        : provider === "omp"
                          ? modelOptions?.omp
                          : provider === "kimi" || provider === "minimax" || provider === "zcode"
                            ? modelOptions?.[provider]
                            : undefined;
  const normalizedOptions =
    provider === "antigravity" && hasLegacyAntigravityEffort
      ? {
          reasoningEffort: modelOptions?.antigravity?.reasoningEffort ?? antigravityLegacyEffort,
        }
      : options;
  return makeModelSelection(
    provider,
    model,
    normalizedOptions,
    provider === "claudeAgent" && typeof candidate?.supportsAutoMode === "boolean"
      ? candidate.supportsAutoMode
      : undefined,
    instanceId,
  );
}

export function reconcileProviderScopedModelSelection(
  requested: ModelSelection,
  current: ModelSelection | null | undefined,
): ModelSelection {
  if (
    requested.options !== undefined ||
    !modelSelectionMatchesProviderInstance(current, requested.provider, requested.instanceId)
  ) {
    return requested;
  }
  if (current.model === requested.model) {
    const currentSupportsAutoMode =
      current.provider === "claudeAgent" ? current.supportsAutoMode : undefined;
    return makeModelSelection(
      requested.provider,
      requested.model,
      current.options,
      requested.provider === "claudeAgent"
        ? (requested.supportsAutoMode ?? currentSupportsAutoMode)
        : undefined,
      requested.instanceId,
    );
  }
  if (
    current.provider !== "codex" &&
    current.provider !== "cursor" &&
    current.provider !== "claudeAgent"
  ) {
    return requested;
  }
  let preservedOptions = current.options;
  const effort =
    current.provider === "claudeAgent"
      ? current.options?.effort
      : current.provider === "codex" || current.provider === "cursor"
        ? current.options?.reasoningEffort
        : undefined;
  if (
    effort !== undefined &&
    classifyProviderReasoningEffortSupport({
      provider: requested.provider,
      model: requested.model,
      effort,
    }) !== "supported"
  ) {
    if (current.provider === "claudeAgent") {
      const { effort: _effort, ...remainingOptions } = current.options ?? {};
      preservedOptions = Object.keys(remainingOptions).length > 0 ? remainingOptions : undefined;
    } else if (current.provider === "codex" || current.provider === "cursor") {
      const { reasoningEffort: _reasoningEffort, ...remainingOptions } = current.options ?? {};
      preservedOptions = Object.keys(remainingOptions).length > 0 ? remainingOptions : undefined;
    }
  }
  return makeModelSelection(
    requested.provider,
    requested.model,
    preservedOptions,
    requested.provider === "claudeAgent" ? requested.supportsAutoMode : undefined,
    requested.instanceId,
  );
}

export function stripNonStickyModelOptions(selection: ModelSelection): ModelSelection {
  if (
    selection.provider !== "claudeAgent" ||
    (!selection.options?.contextWindow && !selection.options?.autoCompactWindow)
  ) {
    return selection;
  }
  const {
    contextWindow: _contextWindow,
    autoCompactWindow: _autoCompactWindow,
    ...rest
  } = selection.options;
  return makeModelSelection(
    selection.provider,
    selection.model,
    Object.keys(rest).length > 0 ? rest : undefined,
    selection.supportsAutoMode,
    selection.instanceId,
  );
}

export function sanitizeStickyModelSelectionMap(
  map: ModelSelectionByProviderInstance,
): ModelSelectionByProviderInstance {
  let next = map;
  for (const [key, selection] of Object.entries(map)) {
    if (
      selection?.provider === "claudeAgent" &&
      (selection.options?.contextWindow || selection.options?.autoCompactWindow)
    ) {
      if (next === map) next = { ...map };
      next[key as ProviderInstanceId] = stripNonStickyModelOptions(selection);
    }
  }
  return next;
}

export function legacySyncModelSelectionOptions(
  modelSelection: ModelSelection | null,
  modelOptions: ProviderModelOptions | null | undefined,
): ModelSelection | null {
  if (modelSelection === null) {
    return null;
  }
  const normalizedOptions =
    modelSelection.provider === "grok"
      ? normalizeGrokModelOptions(modelSelection.model, modelOptions?.grok)
      : modelOptions?.[modelSelection.provider];
  return makeModelSelection(
    modelSelection.provider,
    modelSelection.model,
    normalizedOptions,
    modelSelection.provider === "claudeAgent" ? modelSelection.supportsAutoMode : undefined,
    modelSelection.instanceId,
  );
}

export function legacyMergeModelSelectionIntoProviderModelOptions(
  modelSelection: ModelSelection | null,
  currentModelOptions: ProviderModelOptions | null | undefined,
): ProviderModelOptions | null {
  if (modelSelection?.options === undefined) {
    return normalizeProviderModelOptions(currentModelOptions);
  }
  return legacyReplaceProviderModelOptions(
    normalizeProviderModelOptions(currentModelOptions),
    modelSelection.provider,
    modelSelection.options,
  );
}

function legacyReplaceProviderModelOptions(
  currentModelOptions: ProviderModelOptions | null | undefined,
  provider: ProviderKind,
  nextProviderOptions: ProviderModelOptions[ProviderKind] | null | undefined,
): ProviderModelOptions | null {
  const { [provider]: _discardedProviderModelOptions, ...otherProviderModelOptions } =
    currentModelOptions ?? {};
  const normalizedNextProviderOptions = normalizeProviderModelOptions(
    { [provider]: nextProviderOptions },
    provider,
  );

  return normalizeProviderModelOptions({
    ...otherProviderModelOptions,
    ...(normalizedNextProviderOptions ? normalizedNextProviderOptions : {}),
  });
}

export function legacyToModelSelectionByProvider(
  modelSelection: ModelSelection | null,
  modelOptions: ProviderModelOptions | null | undefined,
): ModelSelectionByProviderInstance {
  const result: ModelSelectionByProviderInstance = {};
  // Add entries from the options bag (for non-active providers)
  if (modelOptions) {
    for (const provider of COMPOSER_PROVIDER_KINDS) {
      const options = modelOptions[provider];
      if (options && Object.keys(options).length > 0) {
        const model =
          modelSelection?.provider === provider ? modelSelection.model : getDefaultModel(provider);
        if (model) {
          result[providerInstanceModelSelectionKey(provider)] = makeModelSelection(
            provider,
            model,
            provider === "grok" ? normalizeGrokModelOptions(model, modelOptions.grok) : options,
          );
        }
      }
    }
  }
  // Add/overwrite the active selection (it's authoritative for its provider)
  if (modelSelection) {
    result[modelSelectionStorageKey(modelSelection)] = modelSelection;
  }
  return result;
}

export function mossAgentEngineForProvider(provider: ProviderKind): MossAgentEngine {
  if (provider === "codex") return "codex";
  if (provider === "claudeAgent") return "claude-code";
  if (provider === "opencode") return "opencode";
  return "other";
}

export function inferMossAccessLane(input: {
  readonly lane?: MossAccessLane | null | undefined;
  readonly enabledModelIds?: ReadonlyArray<string> | undefined;
}): MossAccessLane | null {
  if (input.lane) return input.lane;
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

export function resolveMossManagedModelForComposer(input: {
  readonly requestedModel: string | null | undefined;
  readonly provider: ProviderKind;
  readonly instanceId?: ProviderInstanceId | string | null | undefined;
  readonly mossAccountFree?: boolean | undefined;
  readonly mossAccessLane?: MossAccessLane | null | undefined;
  readonly enabledModelIds?: ReadonlyArray<string> | undefined;
}): string | null {
  if (!isMossManagedInstanceId(input.instanceId)) {
    return input.requestedModel ?? null;
  }
  const hasEnabledList = input.enabledModelIds !== undefined && input.enabledModelIds.length > 0;
  const resolved = resolveMossEffectiveModel({
    requestedModel: input.requestedModel,
    lane: inferMossAccessLane({
      lane: input.mossAccessLane,
      enabledModelIds: input.enabledModelIds,
    }),
    engine: mossAgentEngineForProvider(input.provider),
    isFreeAccount: input.mossAccountFree === true,
    ...(hasEnabledList ? { enabledModelIds: input.enabledModelIds } : {}),
  });
  if (resolved !== null) {
    return resolved;
  }
  return input.requestedModel ? resolveMossModelReplacement(input.requestedModel) : null;
}

export function deriveEffectiveComposerModelState(input: {
  draft:
    | Pick<ComposerThreadDraftState, "modelSelectionByProvider" | "activeProvider">
    | null
    | undefined;
  selectedProvider: ProviderKind;
  selectedProviderInstanceId?: ProviderInstanceId | null | undefined;
  threadModelSelection: ModelSelection | null | undefined;
  projectModelSelection: ModelSelection | null | undefined;
  discoveredDefaultModelSelection?: ModelSelection | null | undefined;
  customModelsByProvider: Partial<Record<ProviderKind, readonly string[]>>;
  availableModelOptionsByProvider?: Partial<
    Record<ProviderKind, ReadonlyArray<{ slug: string; name: string }>>
  >;
  mossAccountFree?: boolean | undefined;
  mossAccessLane?: MossAccessLane | null | undefined;
}): EffectiveComposerModelState {
  const selectionMatchesSelectedInstance = (
    selection: ModelSelection | null | undefined,
  ): selection is ModelSelection =>
    modelSelectionMatchesProviderInstance(
      selection,
      input.selectedProvider,
      input.selectedProviderInstanceId,
    );
  const isMossManagedInstance = isMossManagedInstanceId(input.selectedProviderInstanceId);
  const availableOptions = input.availableModelOptionsByProvider?.[input.selectedProvider];
  const enabledModelIds =
    isMossManagedInstance && availableOptions && availableOptions.length > 0
      ? availableOptions.map((option) => option.slug)
      : undefined;
  const normalizeManagedModel = (candidate: string | null | undefined): string | null => {
    if (!candidate) return null;
    if (!isMossManagedInstance) return candidate;
    return resolveMossManagedModelForComposer({
      requestedModel: candidate,
      provider: input.selectedProvider,
      instanceId: input.selectedProviderInstanceId,
      mossAccountFree: input.mossAccountFree,
      mossAccessLane: input.mossAccessLane,
      enabledModelIds,
    });
  };
  const resolveAvailableModel = (candidate: string | null | undefined): ModelSlug | null => {
    if (!availableOptions || availableOptions.length === 0) {
      return null;
    }
    return resolveSelectableModel(
      input.selectedProvider,
      normalizeManagedModel(candidate),
      availableOptions,
    );
  };
  const managedLaneDefault = isMossManagedInstance
    ? resolveMossManagedModelForComposer({
        requestedModel: null,
        provider: input.selectedProvider,
        instanceId: input.selectedProviderInstanceId,
        mossAccountFree: input.mossAccountFree,
        mossAccessLane: input.mossAccessLane,
        enabledModelIds,
      })
    : null;
  const baseModel = resolveModelSlugForProvider(
    input.selectedProvider,
    normalizeManagedModel(
      selectionMatchesSelectedInstance(input.threadModelSelection)
        ? input.threadModelSelection.model
        : null,
    ) ??
      normalizeManagedModel(
        selectionMatchesSelectedInstance(input.projectModelSelection)
          ? input.projectModelSelection.model
          : null,
      ) ??
      managedLaneDefault ??
      getDefaultModel(input.selectedProvider),
  );
  const persistedThreadModel = selectionMatchesSelectedInstance(input.threadModelSelection)
    ? (() => {
        const replaced = normalizeManagedModel(input.threadModelSelection.model)!;
        return normalizeModelSlug(replaced, input.selectedProvider) ?? replaced;
      })()
    : null;
  const persistedProjectModel = selectionMatchesSelectedInstance(input.projectModelSelection)
    ? (() => {
        const replaced = normalizeManagedModel(input.projectModelSelection.model)!;
        return normalizeModelSlug(replaced, input.selectedProvider) ?? replaced;
      })()
    : null;
  const activeSelection = readModelSelectionForProviderInstance(
    input.draft?.modelSelectionByProvider,
    input.selectedProvider,
    input.selectedProviderInstanceId,
  );
  // OMP selections are explicit, potentially opaque selectors, not catalog
  // rankings. Keep the requested model ahead of older selections and defaults,
  // including obsolete picker-only role keys: the picker explains the required
  // selection, and the OMP send boundary rejects them rather than substituting.
  if (input.selectedProvider === "omp") {
    const requestedSelection =
      (selectionMatchesSelectedInstance(activeSelection) ? activeSelection : null) ??
      (selectionMatchesSelectedInstance(input.threadModelSelection)
        ? input.threadModelSelection
        : null) ??
      (selectionMatchesSelectedInstance(input.projectModelSelection)
        ? input.projectModelSelection
        : null);
    if (requestedSelection) {
      return {
        selectedModel:
          normalizeModelSlug(requestedSelection.model, "omp") ?? requestedSelection.model,
        modelOptions: deriveEffectiveComposerModelOptions(input),
      };
    }
  }
  const normalizedDraftModel = normalizeManagedModel(activeSelection?.model);
  const selectedDraftModel = normalizedDraftModel
    ? resolveAppModelSelection(
        input.selectedProvider,
        input.customModelsByProvider,
        normalizedDraftModel,
      )
    : null;
  // pi, omp, hermes and the ACP agents serve fully dynamic catalogs, so a draft
  // model can be absent from the option list; keep it ahead of the
  // first-catalog-entry fallback.
  const unlistedDraftModel = DYNAMIC_CATALOG_COMPOSER_PROVIDERS.has(input.selectedProvider)
    ? selectedDraftModel
    : null;
  // Discovery may improve an untouched new composer, but saved user choices
  // (including project defaults and sticky drafts) remain authoritative.
  const discoveredDefault =
    !activeSelection &&
    !persistedThreadModel &&
    !persistedProjectModel &&
    selectionMatchesSelectedInstance(input.discoveredDefaultModelSelection)
      ? input.discoveredDefaultModelSelection
      : null;
  const discoveredDefaultModel = resolveAvailableModel(discoveredDefault?.model);
  const availableFallback =
    (managedLaneDefault && availableOptions
      ? resolveSelectableModel(input.selectedProvider, managedLaneDefault, availableOptions)
      : null) ??
    availableOptions?.[0]?.slug ??
    null;
  const isManagedMossCodex =
    input.selectedProvider === "codex" && input.selectedProviderInstanceId === "codex_moss";
  const selectedModel =
    resolveAvailableModel(activeSelection?.model) ??
    resolveAvailableModel(
      selectionMatchesSelectedInstance(input.threadModelSelection)
        ? input.threadModelSelection.model
        : null,
    ) ??
    resolveAvailableModel(
      selectionMatchesSelectedInstance(input.projectModelSelection)
        ? input.projectModelSelection.model
        : null,
    ) ??
    resolveAvailableModel(selectedDraftModel) ??
    (isManagedMossCodex
      ? (discoveredDefaultModel ?? availableFallback)
      : (persistedThreadModel ??
        persistedProjectModel ??
        unlistedDraftModel ??
        discoveredDefaultModel ??
        availableFallback)) ??
    selectedDraftModel ??
    baseModel ??
    getDefaultModel("codex");
  const baseOptions = deriveEffectiveComposerModelOptions(input);
  const discoveredOptions = discoveredDefaultModel ? (discoveredDefault?.options ?? null) : null;
  const modelOptions = discoveredOptions
    ? { ...baseOptions, [input.selectedProvider]: discoveredOptions }
    : baseOptions;

  return {
    selectedModel,
    modelOptions,
  };
}

export function resolvePreferredComposerModelSelection(input: {
  draft:
    | Pick<ComposerThreadDraftState, "modelSelectionByProvider" | "activeProvider">
    | null
    | undefined;
  threadModelSelection: ModelSelection | null | undefined;
  projectModelSelection: ModelSelection | null | undefined;
  defaultProvider?: ProviderKind | null | undefined;
  // Fresh bootstrap has no thread history yet, so explicit thread/project
  // selections and the persisted provider beat stale sticky draft state.
  fresh?: boolean;
  resolveProviderForInstanceId?: (
    instanceId: ProviderInstanceId,
  ) => ProviderKind | null | undefined;
  /** The instance an agent uses when nothing picked one (`newChatProviderInstanceIdFrom`).
   *  Without it an unpicked agent keeps its bare provider id, its own local login. */
  defaultInstanceIdForProvider?: (provider: ProviderKind) => ProviderInstanceId | undefined;
  mossAccountFree?: boolean | undefined;
  mossAccessLane?: MossAccessLane | null | undefined;
  enabledModelIds?: ReadonlyArray<string> | undefined;
}): ModelSelection {
  // The draft's selection is the user's most recently used target: a fresh draft
  // is seeded from the sticky (last-used) state, so this precedence is what
  // makes a new chat reopen with the model and options used last time. Project
  // and global defaults only apply when nothing has been used yet.
  const activeInstanceId = input.draft?.activeProvider ?? null;
  const activeDraftSelection = activeInstanceId
    ? input.draft?.modelSelectionByProvider[activeInstanceId]
    : undefined;
  const draftProviderWithSelection = activeDraftSelection?.provider ?? null;
  const activeInstanceProvider = activeInstanceId
    ? (activeDraftSelection?.provider ??
      input.resolveProviderForInstanceId?.(activeInstanceId) ??
      normalizeProviderKind(activeInstanceId))
    : null;
  const preferredProvider = input.fresh
    ? (input.threadModelSelection?.provider ??
      input.projectModelSelection?.provider ??
      input.defaultProvider ??
      draftProviderWithSelection ??
      activeInstanceProvider ??
      "codex")
    : (activeInstanceProvider ??
      draftProviderWithSelection ??
      input.threadModelSelection?.provider ??
      input.projectModelSelection?.provider ??
      input.defaultProvider ??
      "codex");

  const preferredPersistedSelection =
    input.threadModelSelection?.provider === preferredProvider
      ? input.threadModelSelection
      : input.projectModelSelection?.provider === preferredProvider
        ? input.projectModelSelection
        : null;
  // A selection that never named an instance keeps its historical meaning; only an agent
  // nothing has picked yet takes the default provider (Moss while signed in).
  const preferredInstanceId = providerInstanceModelSelectionKey(
    preferredProvider,
    activeInstanceProvider === preferredProvider
      ? activeInstanceId
      : preferredPersistedSelection
        ? preferredPersistedSelection.instanceId
        : input.defaultInstanceIdForProvider?.(preferredProvider),
  );
  const persistedSelection =
    (modelSelectionMatchesProviderInstance(
      input.threadModelSelection,
      preferredProvider,
      preferredInstanceId,
    )
      ? input.threadModelSelection
      : null) ??
    (modelSelectionMatchesProviderInstance(
      input.projectModelSelection,
      preferredProvider,
      preferredInstanceId,
    )
      ? input.projectModelSelection
      : null);
  const draftSelection = readModelSelectionForProviderInstance(
    input.draft?.modelSelectionByProvider,
    preferredProvider,
    preferredInstanceId,
  );

  // Providers without a static default model (pi, omp, hermes, retired kinds)
  // fall back to Codex for an empty draft.
  const preferredDefaultModel = getDefaultModel(preferredProvider);
  const fallbackProvider = preferredDefaultModel === null ? "codex" : preferredProvider;
  const fallbackInstanceId =
    fallbackProvider === preferredProvider
      ? preferredInstanceId
      : providerInstanceModelSelectionKey(
          fallbackProvider,
          input.defaultInstanceIdForProvider?.(fallbackProvider),
        );

  const chosen =
    (input.fresh
      ? (persistedSelection ?? draftSelection)
      : (draftSelection ?? persistedSelection)) ??
    makeModelSelection(
      fallbackProvider,
      preferredDefaultModel ?? getDefaultModel("codex"),
      undefined,
      undefined,
      fallbackInstanceId,
    );
  const chosenInstanceId = chosen.instanceId ?? chosen.provider;
  if (!isMossManagedInstanceId(chosenInstanceId)) {
    return chosen;
  }
  const effectiveModel = resolveMossManagedModelForComposer({
    requestedModel: chosen.model,
    provider: chosen.provider,
    instanceId: chosenInstanceId,
    mossAccountFree: input.mossAccountFree,
    mossAccessLane: input.mossAccessLane,
    enabledModelIds: input.enabledModelIds,
  });
  return effectiveModel && effectiveModel !== chosen.model
    ? { ...chosen, model: effectiveModel }
    : chosen;
}

/**
 * The remembered account a new chat opens on. A new chat opens on the agent it defaults to
 * (Settings → 通用 → 默认服务商, or the project's default); the last-used account is kept
 * only when it belongs to that agent (Moss or a local login, and its model). Picking
 * another agent in one chat never moves where new chats open.
 */
export function stickyActiveProviderForNewChat(
  stickyActiveProvider: ProviderInstanceId | null | undefined,
  stickyModelSelectionByProvider: ModelSelectionByProviderInstance,
  newChatProvider: ProviderKind,
): ProviderInstanceId | null {
  if (!stickyActiveProvider) {
    return null;
  }
  const provider =
    stickyModelSelectionByProvider[stickyActiveProvider]?.provider ??
    (Schema.is(ProviderKind)(stickyActiveProvider) ? stickyActiveProvider : null);
  return provider === newChatProvider ? stickyActiveProvider : null;
}
