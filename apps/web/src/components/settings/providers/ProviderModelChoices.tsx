// FILE: ProviderModelChoices.tsx
// Purpose: The model choices of features outside a chat (commit notes, the canvas) and the
//          saved custom model names, shown in 模型与智能体 › 偏好与默认设置.
// Layer: Settings panel

import {
  DEFAULT_GIT_TEXT_GENERATION_MODEL,
  GIT_TEXT_GENERATION_PROVIDERS,
  PROVIDER_DISPLAY_NAMES,
  type GitTextGenerationProvider,
  type ProviderKind,
} from "@moss/contracts";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { getModelOptions, normalizeModelSlug } from "@moss/shared/model";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import {
  CUSTOM_MODEL_EDITOR_PROVIDER_SETTINGS,
  type AppSettings,
  MAX_CUSTOM_MODEL_LENGTH,
  getCustomModelsForProvider,
  getProviderInstanceOptions,
  isGitTextGenerationSettingsDirty,
  patchCustomModels,
} from "~/appSettings";
import { useProviderModelCatalog } from "~/hooks/useProviderModelCatalog";
import { isMossActiveProvider } from "~/providerProductCatalog";
import { PlusIcon, XIcon } from "~/lib/icons";
import { resolveProviderDiscoveryCwd } from "~/lib/providerDiscovery";
import { serverConfigQueryOptions } from "~/lib/serverReactQuery";
import { cn } from "~/lib/utils";
import { settingRowAnchorId } from "~/settingsNavigation";
import {
  SETTINGS_CARD_ROW_CLASS_NAME,
  SETTINGS_INSET_LIST_CLASS_NAME,
} from "~/settingsPanelStyles";
import { useTranslation } from "~/localization";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

import { Button } from "~/components/ui/button";
import { DisclosureRegion } from "~/components/ui/DisclosureRegion";
import { IconButton } from "~/components/ui/icon-button";
import { Input } from "~/components/ui/input";
import { Select, SelectItem, SelectTrigger, SelectValue } from "~/components/ui/select";
import {
  SettingResetButton,
  SettingsSelectControl,
  useSettingsRestoreSignal,
} from "../SettingControls";
import { SettingsRow, SettingsSection, SettingsSelectPopup } from "../SettingsPanelPrimitives";

const GIT_WRITING_MODEL_TITLE = "Model that writes commit notes";
const CANVAS_MODEL_TITLE = "Canvas model";
const CUSTOM_MODELS_TITLE = "Custom models";

/** Deep-link anchors of the rows below; a link to one opens 偏好与默认设置. */
export const PROVIDER_MODEL_CHOICE_TARGETS = [
  settingRowAnchorId(GIT_WRITING_MODEL_TITLE),
  settingRowAnchorId(CANVAS_MODEL_TITLE),
  settingRowAnchorId(CUSTOM_MODELS_TITLE),
] as const;

type CustomModelValidationResult =
  | { readonly model: string; readonly error?: never }
  | { readonly model?: never; readonly error: string };

export function validateCustomModelInput(input: {
  readonly provider: ProviderKind;
  readonly value: string;
  readonly savedModels: readonly string[];
}): CustomModelValidationResult {
  const normalized = normalizeModelSlug(input.value, input.provider);
  if (!normalized) {
    return { error: m(msg("Enter a model slug.")) };
  }
  if (getModelOptions(input.provider).some((option) => option.slug === normalized)) {
    return { error: m(msg("That model is already built in.")) };
  }
  if (normalized.length > MAX_CUSTOM_MODEL_LENGTH) {
    return {
      error: m(
        msg("Model slugs must be {MAX_CUSTOM_MODEL_LENGTH} characters or less.", {
          MAX_CUSTOM_MODEL_LENGTH,
        }),
      ),
    };
  }
  if (input.savedModels.includes(normalized)) {
    return { error: m(msg("That custom model is already saved.")) };
  }
  return { model: normalized };
}

function isCustomModelEditorProvider(value: string | null): value is ProviderKind {
  return CUSTOM_MODEL_EDITOR_PROVIDER_SETTINGS.some((config) => config.provider === value);
}

export function ProviderModelChoices({
  settings,
  defaults,
  updateSettings,
  resetEpoch,
}: {
  readonly settings: AppSettings;
  readonly defaults: AppSettings;
  readonly updateSettings: (patch: Partial<AppSettings>) => void;
  readonly resetEpoch: number;
}) {
  const gt = useGT();
  const { t } = useTranslation();
  const serverConfigQuery = useQuery(serverConfigQueryOptions());
  const [selectedCustomModelProvider, setSelectedCustomModelProvider] =
    useState<ProviderKind>("codex");
  const [customModelInputByProvider, setCustomModelInputByProvider] = useState<
    Partial<Record<ProviderKind, string>>
  >({});
  const [customModelErrorByProvider, setCustomModelErrorByProvider] = useState<
    Partial<Record<ProviderKind, string | null>>
  >({});
  const [showAllCustomModels, setShowAllCustomModels] = useState(false);
  const enabledCustomModelProviderSettings = useMemo(
    () =>
      CUSTOM_MODEL_EDITOR_PROVIDER_SETTINGS.filter(
        (config) =>
          isMossActiveProvider(config.provider) &&
          !settings.disabledProviders.includes(config.provider),
      ),
    [settings.disabledProviders],
  );

  useSettingsRestoreSignal(resetEpoch, () => {
    setSelectedCustomModelProvider("codex");
    setCustomModelInputByProvider({});
    setCustomModelErrorByProvider({});
    setShowAllCustomModels(false);
  });

  const { textGenerationModel, textGenerationProvider, textGenerationProviderInstanceId } =
    settings;
  const currentGitTextGenerationProvider = textGenerationProvider ?? "codex";
  const currentGitTextGenerationInstanceId =
    textGenerationProviderInstanceId ?? currentGitTextGenerationProvider;
  const currentGitTextGenerationModel = textGenerationModel ?? DEFAULT_GIT_TEXT_GENERATION_MODEL;
  const gitWritingModelHintByProvider = useMemo<Partial<Record<ProviderKind, string | null>>>(
    () => ({ [currentGitTextGenerationProvider]: currentGitTextGenerationModel }),
    [currentGitTextGenerationModel, currentGitTextGenerationProvider],
  );
  const providerModelDiscoveryCwd = resolveProviderDiscoveryCwd({
    activeThreadWorktreePath: null,
    activeProjectCwd: null,
    serverCwd: serverConfigQuery.data?.cwd ?? null,
  });
  const { modelOptionsByProviderInstance: gitWritingCatalogOptionsByInstance } =
    useProviderModelCatalog({
      selectedProvider: currentGitTextGenerationProvider,
      selectedProviderInstanceId: currentGitTextGenerationInstanceId,
      discoveryEnabled: true,
      cwd: providerModelDiscoveryCwd,
      modelHintByProvider: gitWritingModelHintByProvider,
      prefetchProviders: GIT_TEXT_GENERATION_PROVIDERS,
    });
  const providerInstanceOptions = useMemo(() => getProviderInstanceOptions(settings), [settings]);
  const gitTextGenerationPickerOptions = useMemo(
    () =>
      providerInstanceOptions.flatMap((instance) =>
        !settings.disabledProviders.includes(instance.provider) &&
        (instance.enabled || instance.instanceId === currentGitTextGenerationInstanceId) &&
        GIT_TEXT_GENERATION_PROVIDERS.includes(instance.provider as GitTextGenerationProvider)
          ? (gitWritingCatalogOptionsByInstance[instance.instanceId] ?? []).map((option) => ({
              key: `${instance.instanceId}:${instance.provider}:${option.slug}`,
              value: `${instance.instanceId}:${instance.provider}:${option.slug}`,
              instance,
              option: { ...option, provider: instance.provider },
            }))
          : [],
      ),
    [
      currentGitTextGenerationInstanceId,
      gitWritingCatalogOptionsByInstance,
      providerInstanceOptions,
      settings.disabledProviders,
    ],
  );
  const currentGitTextGenerationValue = `${currentGitTextGenerationInstanceId}:${currentGitTextGenerationProvider}:${currentGitTextGenerationModel}`;
  const selectedGitTextGenerationPickerOption = gitTextGenerationPickerOptions.find(
    (entry) => entry.value === currentGitTextGenerationValue,
  );
  const selectedGitTextGenerationModelName =
    selectedGitTextGenerationPickerOption?.option.name ??
    gitWritingCatalogOptionsByInstance[currentGitTextGenerationInstanceId]?.find(
      (option) => option.slug === currentGitTextGenerationModel,
    )?.name ??
    currentGitTextGenerationModel;
  const selectedGitTextGenerationInstanceLabel =
    selectedGitTextGenerationPickerOption?.instance.label ??
    providerInstanceOptions.find(
      (option) => option.instanceId === currentGitTextGenerationInstanceId,
    )?.label;
  const selectedGitTextGenerationModelLabel =
    selectedGitTextGenerationInstanceLabel &&
    selectedGitTextGenerationInstanceLabel !==
      PROVIDER_DISPLAY_NAMES[currentGitTextGenerationProvider]
      ? `${selectedGitTextGenerationInstanceLabel} · ${selectedGitTextGenerationModelName}`
      : selectedGitTextGenerationModelName;
  const selectedCustomModelProviderSettings =
    enabledCustomModelProviderSettings.find(
      (config) => config.provider === selectedCustomModelProvider,
    ) ?? enabledCustomModelProviderSettings[0];
  const activeCustomModelProvider =
    selectedCustomModelProviderSettings?.provider ?? selectedCustomModelProvider;
  const selectedCustomModelInput = customModelInputByProvider[activeCustomModelProvider] ?? "";
  const selectedCustomModelError = customModelErrorByProvider[activeCustomModelProvider] ?? null;
  const savedCustomModelRows = useMemo(
    () =>
      enabledCustomModelProviderSettings.flatMap((config) =>
        getCustomModelsForProvider(settings, config.provider).map((slug) => ({
          key: `${config.provider}:${slug}`,
          provider: config.provider,
          providerTitle: config.title,
          slug,
        })),
      ),
    [enabledCustomModelProviderSettings, settings],
  );
  const visibleCustomModelRows = savedCustomModelRows.slice(0, 5);
  const overflowCustomModelRows = savedCustomModelRows.slice(5);

  const addCustomModel = useCallback(
    (provider: ProviderKind) => {
      const customModels = getCustomModelsForProvider(settings, provider);
      const result = validateCustomModelInput({
        provider,
        value: customModelInputByProvider[provider] ?? "",
        savedModels: customModels,
      });
      if ("error" in result) {
        setCustomModelErrorByProvider((existing) => ({
          ...existing,
          [provider]: result.error,
        }));
        return;
      }

      updateSettings(patchCustomModels(provider, [...customModels, result.model]));
      setCustomModelInputByProvider((existing) => ({ ...existing, [provider]: "" }));
      setCustomModelErrorByProvider((existing) => ({ ...existing, [provider]: null }));
    },
    [customModelInputByProvider, settings, updateSettings],
  );

  const removeCustomModel = useCallback(
    (provider: ProviderKind, slug: string) => {
      const customModels = getCustomModelsForProvider(settings, provider);
      updateSettings(
        patchCustomModels(
          provider,
          customModels.filter((model) => model !== slug),
        ),
      );
      setCustomModelErrorByProvider((existing) => ({ ...existing, [provider]: null }));
    },
    [settings, updateSettings],
  );

  const renderCustomModelRow = (
    row: (typeof savedCustomModelRows)[number],
    removeFirstBorder: boolean,
  ) => (
    <div
      key={row.key}
      className={cn(
        "group grid grid-cols-[minmax(5rem,6rem)_minmax(0,1fr)_auto] items-center gap-3 border-t border-[color:var(--color-border)] px-4 py-2",
        removeFirstBorder && "first:border-t-0",
      )}
    >
      <span className="truncate text-ui leading-snug text-muted-foreground">
        {row.providerTitle}
      </span>
      <code className="min-w-0 truncate text-ui-lg leading-snug text-foreground">{row.slug}</code>
      <IconButton
        label={gt("Remove {slug}", { slug: row.slug })}
        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 hover:opacity-100 focus-visible:opacity-100"
        onClick={() => removeCustomModel(row.provider, row.slug)}
      >
        <XIcon />
      </IconButton>
    </div>
  );

  const customBoardModel = settings.boardAssistCustomModel;
  const customBoardOptionValue = customBoardModel
    ? `${customBoardModel.instanceId ?? customBoardModel.provider}:${customBoardModel.provider}:${customBoardModel.model}`
    : "__none__";
  const matchedCustomBoardOption = gitTextGenerationPickerOptions.find(
    (entry) => entry.value === customBoardOptionValue,
  );
  const customBoardLabel = customBoardModel
    ? matchedCustomBoardOption
      ? `${matchedCustomBoardOption.instance.label} / ${matchedCustomBoardOption.option.name}`
      : `${customBoardModel.provider} / ${customBoardModel.model}`
    : t("settings.models.canvasModel.unset");

  return (
    <>
      <SettingsSection title={t("settings.providers.featureModels.title")}>
        <SettingsRow
          title={gt("Model that writes commit notes")}
          resetAction={
            isGitTextGenerationSettingsDirty(settings, defaults) ? (
              <SettingResetButton
                label={gt("Model that writes commit notes")}
                onClick={() =>
                  updateSettings({
                    textGenerationProvider: defaults.textGenerationProvider,
                    textGenerationProviderInstanceId: defaults.textGenerationProviderInstanceId,
                    textGenerationModel: defaults.textGenerationModel,
                  })
                }
              />
            ) : null
          }
          control={
            <SettingsSelectControl
              value={currentGitTextGenerationValue}
              onValueChange={(value) => {
                if (!value) return;
                const [instanceId, provider, ...modelParts] = value.split(":");
                const model = modelParts.join(":");
                if (!instanceId || !provider || !model) return;
                updateSettings({
                  textGenerationProvider: provider as ProviderKind,
                  textGenerationProviderInstanceId: instanceId,
                  textGenerationModel: model,
                });
              }}
              ariaLabel={gt("Model that writes commit notes")}
              triggerClassName="w-full sm:w-52"
              valueContent={selectedGitTextGenerationModelLabel}
            >
              {gitTextGenerationPickerOptions.map(({ instance, key, option, value }) => (
                <SelectItem hideIndicator key={key} value={value}>
                  {instance.label} / {option.name}
                </SelectItem>
              ))}
            </SettingsSelectControl>
          }
        />
        <SettingsRow
          title={gt("Canvas model")}
          resetAction={
            customBoardModel !== defaults.boardAssistCustomModel ? (
              <SettingResetButton
                label={gt("Canvas model")}
                onClick={() =>
                  updateSettings({ boardAssistCustomModel: defaults.boardAssistCustomModel })
                }
              />
            ) : null
          }
          control={
            <SettingsSelectControl
              value={customBoardOptionValue}
              onValueChange={(value) => {
                if (value === "__none__") {
                  updateSettings({ boardAssistCustomModel: null });
                  return;
                }
                if (!value) return;
                const [instanceId, provider, ...modelParts] = value.split(":");
                const model = modelParts.join(":");
                if (!instanceId || !provider || !model) return;
                updateSettings({
                  boardAssistCustomModel: {
                    provider: provider as ProviderKind,
                    instanceId,
                    model,
                  } as AppSettings["boardAssistCustomModel"],
                });
              }}
              ariaLabel={gt("Canvas model")}
              triggerClassName="w-full sm:w-52"
              valueContent={customBoardLabel}
            >
              <SelectItem hideIndicator value="__none__">
                {t("settings.models.canvasModel.unset")}
              </SelectItem>
              {gitTextGenerationPickerOptions.map(({ instance, key, option, value }) => (
                <SelectItem hideIndicator key={`canvas:${key}`} value={value}>
                  {instance.label} / {option.name}
                </SelectItem>
              ))}
            </SettingsSelectControl>
          }
        />
      </SettingsSection>

      <div id={settingRowAnchorId(CUSTOM_MODELS_TITLE)} className="scroll-mt-24">
        <SettingsSection title={gt("Custom models")}>
          <div className={SETTINGS_CARD_ROW_CLASS_NAME}>
            <div>
              {selectedCustomModelProviderSettings ? (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Select
                    value={activeCustomModelProvider}
                    onValueChange={(value) => {
                      if (isCustomModelEditorProvider(value)) {
                        setSelectedCustomModelProvider(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      className="w-full sm:w-40"
                      aria-label={gt("Custom model provider")}
                    >
                      <SelectValue>{selectedCustomModelProviderSettings.title}</SelectValue>
                    </SelectTrigger>
                    <SettingsSelectPopup align="start">
                      {enabledCustomModelProviderSettings.map((config) => (
                        <SelectItem hideIndicator key={config.provider} value={config.provider}>
                          {config.title}
                        </SelectItem>
                      ))}
                    </SettingsSelectPopup>
                  </Select>
                  <Input
                    id="custom-model-slug"
                    size="sm"
                    variant="soft"
                    value={selectedCustomModelInput}
                    onChange={(event) => {
                      const value = event.target.value;
                      setCustomModelInputByProvider((existing) => ({
                        ...existing,
                        [activeCustomModelProvider]: value,
                      }));
                      if (selectedCustomModelError) {
                        setCustomModelErrorByProvider((existing) => ({
                          ...existing,
                          [activeCustomModelProvider]: null,
                        }));
                      }
                    }}
                    onKeyDown={(event) => {
                      if (isImeComposingKeyEvent(event)) return;
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      addCustomModel(activeCustomModelProvider);
                    }}
                    placeholder={gt("Model name")}
                    spellCheck={false}
                  />
                  <Button
                    className="shrink-0"
                    size="sm"
                    variant="outline"
                    onClick={() => addCustomModel(activeCustomModelProvider)}
                  >
                    <PlusIcon className="size-4" />
                    <T>Add</T>
                  </Button>
                </div>
              ) : (
                <p className="text-ui text-muted-foreground">
                  <T>Enable a provider in Settings → Providers to add custom models.</T>
                </p>
              )}

              {selectedCustomModelError ? (
                <p className="mt-2 text-ui leading-snug text-destructive">
                  {selectedCustomModelError}
                </p>
              ) : null}

              {savedCustomModelRows.length > 0 ? (
                <div className={cn("mt-3", SETTINGS_INSET_LIST_CLASS_NAME)}>
                  {visibleCustomModelRows.map((row) => renderCustomModelRow(row, true))}
                  {overflowCustomModelRows.length > 0 ? (
                    <>
                      <DisclosureRegion open={showAllCustomModels}>
                        <div>
                          {overflowCustomModelRows.map((row) => renderCustomModelRow(row, false))}
                        </div>
                      </DisclosureRegion>
                      <button
                        type="button"
                        className="mt-2 text-ui leading-snug text-muted-foreground transition-colors hover:text-foreground"
                        aria-expanded={showAllCustomModels}
                        onClick={() => setShowAllCustomModels((value) => !value)}
                      >
                        {showAllCustomModels
                          ? gt("Show less")
                          : gt("Show more ({overflowCustomModelRowsCount})", {
                              overflowCustomModelRowsCount: overflowCustomModelRows.length,
                            })}
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </SettingsSection>
      </div>
    </>
  );
}
