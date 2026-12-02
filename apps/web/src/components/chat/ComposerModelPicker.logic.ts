// FILE: ComposerModelPicker.logic.ts
// Purpose: Pure helpers turning composer trait state into starred presets and back.
// Layer: Chat composer state helpers
// Depends on: composer trait resolution and the starred model storage shape.

import type { ModelSlug, ProviderInstanceId, ProviderKind } from "@moss/contracts";
import { getDefaultModel, resolveSelectableModel } from "@moss/shared/model";
import {
  isMossModelAllowedForFreeAccount,
  sortByMossCatalogOrder,
  type MossAccessLane,
} from "@moss/shared/mossRealmCatalog";

import { resolveMossManagedModelForComposer } from "../../composerDraftModels";

import { type StarredModel, starredModelInstanceId, starredModelKey } from "~/lib/starredModels";
import {
  formatProviderModelOptionName,
  getOmpModelSelectionIssue,
  groupProviderModelOptions,
  type ProviderModelOption,
} from "../../providerModelOptions";
import {
  type getComposerTraitSelection,
  planComposerEffortChange,
  supportsComposerFastModeControl,
} from "./composerTraits";
import { isMossManagedSourceInstanceId } from "./providerAccountSources";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

type ComposerTraitSelection = ReturnType<typeof getComposerTraitSelection>;

/** Tab id of the starred presets list; every other tab id is a provider account
 *  (instance id; a provider's default account shares the provider id). */
// The colon keeps it outside the account id alphabet, so no account can claim it.
export const STARRED_TAB = ":starred";
export type ComposerModelPickerTab = typeof STARRED_TAB | ProviderInstanceId;

/** Marks the open picker so global mod+digit handlers (thread jump) yield to its rows. */
export const MODEL_PICKER_POPUP_ATTRIBUTE = "data-model-picker-popup";

export function isModelPickerShortcutScopeActive(): boolean {
  return (
    typeof document !== "undefined" &&
    document.querySelector(`[${MODEL_PICKER_POPUP_ATTRIBUTE}]`) !== null
  );
}

/** Rows beyond this index get no ⌘N hint. */
export const MODEL_PICKER_SHORTCUT_ROW_LIMIT = 9;

// Snapshot the traits a star should restore. Controls the model does not expose stay
// `null` so applying the preset never invents an option the provider would reject.
export function resolveStarredTraits(
  selection: Pick<
    ComposerTraitSelection,
    | "caps"
    | "effort"
    | "effortLevels"
    | "fastModeDescriptor"
    | "fastModeEnabled"
    | "thinkingEnabled"
  >,
): Pick<StarredModel, "effort" | "fastMode" | "thinking"> {
  return {
    effort: selection.effortLevels.length > 0 ? selection.effort : null,
    fastMode: supportsComposerFastModeControl(selection) ? selection.fastModeEnabled : null,
    thinking: selection.thinkingEnabled,
  };
}

// Option patch that restores a preset's traits on its model. `selection` must be the
// target model's trait selection so option ids and supported levels come from it.
export function buildStarredModelOptionsPatch(input: {
  provider: ProviderKind;
  selection: ComposerTraitSelection;
  starred: Pick<StarredModel, "effort" | "fastMode" | "thinking">;
}): Record<string, unknown> {
  const { provider, selection, starred } = input;
  const patch: Record<string, unknown> = {};
  if (starred.effort !== null) {
    const plan = planComposerEffortChange({
      provider,
      // A preset is applied independently of the prompt's Ultrathink lock.
      selection: { ...selection, ultrathinkPromptControlled: false },
      prompt: "",
      value: starred.effort,
    });
    if (plan?.kind === "options") {
      Object.assign(patch, plan.patch);
    }
  }
  if (starred.fastMode !== null && supportsComposerFastModeControl(selection)) {
    patch.fastMode = starred.fastMode;
  }
  if (starred.thinking !== null && selection.thinkingEnabled !== null) {
    patch.thinking = starred.thinking;
  }
  return patch;
}

// "High · Fast" style summary of a preset, labelled through the target model's ladder.
export function formatStarredTraitsLabel(
  starred: Pick<StarredModel, "effort" | "fastMode" | "thinking">,
  effortLevels: ComposerTraitSelection["effortLevels"],
): string {
  const effortLabel =
    starred.effort !== null
      ? (effortLevels.find((level) => level.value === starred.effort)?.label ?? starred.effort)
      : null;
  return [
    effortLabel,
    effortLabel === null && starred.thinking !== null
      ? `Thinking ${starred.thinking ? "On" : m(msg("Off"))}`
      : null,
    starred.fastMode ? m(msg("Fast")) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

// A preset counts as "current" when every trait it pins matches the composer's.
export function starredTraitsMatch(
  starred: Pick<StarredModel, "effort" | "fastMode" | "thinking">,
  current: Pick<StarredModel, "effort" | "fastMode" | "thinking">,
): boolean {
  return (
    (starred.effort === null || starred.effort === current.effort) &&
    (starred.fastMode === null || starred.fastMode === current.fastMode) &&
    (starred.thinking === null || starred.thinking === current.thinking)
  );
}

// One row of the picker list, already resolved to what selecting it commits.
export type ComposerModelPickerRow = {
  isDefaultRow?: boolean;
  locked?: boolean;
  key: string;
  provider: ProviderKind;
  /** Non-default account the row runs in; undefined means the default account. */
  instanceId?: string;
  model: string;
  selectableModel: ModelSlug | null;
  name: string;
  /** Muted text after the name: the trait summary of a starred preset. */
  detail: string | null;
  selected: boolean;
  groupLabel: string | null;
  /** Present on starred rows: the preset to restore and to un-star. */
  preset: StarredModel | null;
};

export function isMossRowLocked(input: {
  readonly instanceId?: string | undefined;
  readonly model: string;
  readonly mossAccountFree?: boolean | undefined;
}): boolean {
  return (
    input.mossAccountFree === true &&
    Boolean(
      input.instanceId && isMossManagedSourceInstanceId(input.instanceId as ProviderInstanceId),
    ) &&
    !isMossModelAllowedForFreeAccount(input.model)
  );
}

// Codex Desktop keeps a first-class Default row above the model list. It represents the
// recommended model while retaining explicit model rows below it. Only materialize the
// slug when the account's catalog actually advertises it, so a stale catalog can never
// dispatch an unselectable model.
export function resolveDefaultRowModel(input: {
  provider: ProviderKind;
  instanceId?: string;
  options: ReadonlyArray<ProviderModelOption>;
  /** The model the account's own config sets (config.toml `model`), which Default means. */
  configuredDefault?: string | null | undefined;
  mossAccountFree?: boolean;
  mossAccessLane?: MossAccessLane | null | undefined;
}): ModelSlug | null {
  if (input.provider !== "codex") return null;
  const isMossInstance = Boolean(
    input.instanceId && isMossManagedSourceInstanceId(input.instanceId as ProviderInstanceId),
  );
  if (isMossInstance) {
    const resolved = resolveMossManagedModelForComposer({
      requestedModel: input.configuredDefault ?? null,
      provider: input.provider,
      instanceId: input.instanceId,
      mossAccountFree: input.mossAccountFree,
      mossAccessLane: input.mossAccessLane,
      enabledModelIds: input.options.map((option) => option.slug),
    });
    return resolved ? resolveSelectableModel(input.provider, resolved, input.options) : null;
  }
  const configured = input.configuredDefault
    ? resolveSelectableModel(input.provider, input.configuredDefault, input.options)
    : null;
  if (configured) return configured;
  const defaultModel = getDefaultModel(input.provider);
  return defaultModel ? resolveSelectableModel(input.provider, defaultModel, input.options) : null;
}

export function buildProviderTabRows(input: {
  provider: ProviderKind;
  /** The tab's selected account; the default account is left implicit. */
  instanceId?: string;
  options: ReadonlyArray<ProviderModelOption>;
  query: string;
  selectedModel: string | null;
  mossAccountFree?: boolean;
}): ComposerModelPickerRow[] {
  const { provider, query } = input;
  const filteredOptions =
    query.length > 0
      ? input.options.filter((option) =>
          // Descriptions are not shown, so they must not produce invisible matches.
          [option.name, option.slug, option.upstreamProviderName, option.upstreamProviderId]
            .join(" ")
            .toLowerCase()
            .includes(query),
        )
      : input.options;
  // A Moss lane lists its models in the one catalog order, so the same row (and Ctrl
  // number) is the same model in every agent. Pi and OpenCode arrive default-first.
  const orderedOptions =
    input.instanceId && isMossManagedSourceInstanceId(input.instanceId as ProviderInstanceId)
      ? sortByMossCatalogOrder(filteredOptions)
      : filteredOptions;
  return groupProviderModelOptions(orderedOptions).flatMap((group) =>
    group.options.map((option) => {
      const locked = isMossRowLocked({
        instanceId: input.instanceId,
        model: option.slug,
        mossAccountFree: input.mossAccountFree,
      });
      return {
        key: `${input.instanceId ?? provider}:${option.slug}`,
        provider,
        ...(input.instanceId && input.instanceId !== provider
          ? { instanceId: input.instanceId }
          : {}),
        model: option.slug,
        selectableModel:
          provider === "omp" && getOmpModelSelectionIssue(option.slug, input.options)
            ? null
            : option.slug,
        ...(locked ? { locked: true } : {}),
        name: option.name,
        detail: null,
        selected: !locked && option.slug === input.selectedModel,
        groupLabel: group.label,
        preset: null,
      };
    }),
  );
}

export function buildStarredTabRows(input: {
  starredModels: ReadonlyArray<StarredModel>;
  /** Model catalog of one account (instance id; the default shares the provider id). */
  modelOptionsFor: (
    provider: ProviderKind,
    instanceId: string,
  ) => ReadonlyArray<ProviderModelOption>;
  /** Name of the account a preset runs in; undefined while its provider has only one. */
  accountLabelFor?: (instanceId: string) => string | undefined;
  query: string;
  current: { provider: ProviderKind; instanceId: string; model: string } & Pick<
    StarredModel,
    "effort" | "fastMode" | "thinking"
  >;
  effortLevelsFor: (
    provider: ProviderKind,
    model: string,
  ) => ComposerTraitSelection["effortLevels"];
  mossAccountFree?: boolean;
}): ComposerModelPickerRow[] {
  return input.starredModels.flatMap((entry) => {
    const instanceId = starredModelInstanceId(entry);
    const options = input.modelOptionsFor(entry.provider, instanceId);
    const accountLabel = input.accountLabelFor?.(instanceId);
    const selectableModel =
      entry.provider === "omp" && getOmpModelSelectionIssue(entry.model, options)
        ? null
        : resolveSelectableModel(entry.provider, entry.model, options);
    const locked =
      selectableModel !== null &&
      isMossRowLocked({
        instanceId,
        model: selectableModel,
        mossAccountFree: input.mossAccountFree,
      });
    const name =
      options.find((option) => option.slug === selectableModel)?.name ??
      formatProviderModelOptionName({ provider: entry.provider, slug: entry.model });
    if (
      input.query.length > 0 &&
      !`${name} ${entry.model} ${entry.provider} ${accountLabel ?? ""}`
        .toLowerCase()
        .includes(input.query)
    ) {
      return [];
    }
    const traitsLabel = formatStarredTraitsLabel(
      entry,
      input.effortLevelsFor(entry.provider, entry.model),
    );
    return [
      {
        key: starredModelKey(entry),
        provider: entry.provider,
        ...(instanceId !== entry.provider ? { instanceId } : {}),
        model: entry.model,
        selectableModel,
        ...(locked ? { locked: true } : {}),
        name,
        detail:
          selectableModel === null
            ? m(msg("Unavailable"))
            : [accountLabel, traitsLabel].filter(Boolean).join(" · ") || null,
        selected:
          !locked &&
          selectableModel !== null &&
          entry.provider === input.current.provider &&
          instanceId === input.current.instanceId &&
          selectableModel === input.current.model &&
          starredTraitsMatch(entry, input.current),
        groupLabel: null,
        preset: entry,
      },
    ];
  });
}

// Index (0-based) of the picker row a mod+digit chord addresses, or null.
export function modelPickerShortcutRowIndex(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): number | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return null;
  if (!/^[1-9]$/u.test(event.key)) return null;
  return Number(event.key) - 1;
}
