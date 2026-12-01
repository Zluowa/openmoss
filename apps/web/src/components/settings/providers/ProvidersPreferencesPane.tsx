import type {
  ProviderInstanceId,
  ServerProviderStatus,
  ServerSettings,
  UnifiedModelProviderConfig,
} from "@moss/contracts";
import type { ReactNode } from "react";
import type { AppSettings, NewChatModelSource } from "~/appSettings";
import { SelectItem } from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { providerStatusInstanceKey } from "~/lib/providerAvailability";
import { isProviderUpdateActive } from "~/providerUpdates";
import { cn } from "~/lib/utils";
import {
  SETTINGS_INSET_LIST_CLASS_NAME,
  SETTINGS_STACKED_ROWS_DIVIDER_CLASS_NAME,
} from "~/settingsPanelStyles";
import {
  SettingResetButton,
  SettingsSegmentedControl,
  type SettingsSegmentedOption,
  SettingsSelectControl,
} from "../SettingControls";
import { SettingsListRow, SettingsRow, SettingsSection } from "../SettingsPanelPrimitives";
import { settingRowAnchorId } from "~/settingsNavigation";
import { PROVIDER_MODEL_CHOICE_TARGETS, ProviderModelChoices } from "./ProviderModelChoices";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const NEW_CHAT_MODEL_SOURCE_OPTIONS: ReadonlyArray<SettingsSegmentedOption<NewChatModelSource>> = [
  { value: "moss", label: "Moss" },
  { value: "own", label: m(msg("Local account")) },
];

/** Deep-link anchors on this pane (settings search results); a link to one opens it. */
export const PROVIDER_PREFERENCES_TARGETS: ReadonlySet<string> = new Set([
  ...PROVIDER_MODEL_CHOICE_TARGETS,
  settingRowAnchorId("Automatic CLI update checks"),
  settingRowAnchorId("Provider updates"),
  settingRowAnchorId("Keep Moss responsive"),
  settingRowAnchorId("Available CLIs"),
]);

export function ProvidersPreferencesPane(props: {
  readonly settings: AppSettings;
  readonly defaults: AppSettings;
  readonly resetEpoch: number;
  readonly serverSettings: ServerSettings | undefined;
  readonly unifiedProviders: ReadonlyArray<UnifiedModelProviderConfig>;
  readonly enabledProviderCount: number;
  readonly availableProviderCount: number;
  readonly visibleAvailableProviderCount: number;
  readonly hasPendingProviderStatuses: boolean;
  readonly isProviderOrderDirty: boolean;
  readonly hiddenProviderCount: number;
  readonly versionCheckSummary: string;
  readonly outdatedProviderStatuses: ReadonlyArray<ServerProviderStatus>;
  readonly updatingProviders: ReadonlySet<ProviderInstanceId>;
  readonly updateSettings: (patch: Partial<AppSettings>) => void;
  readonly onSetDefaultUnifiedProvider: (id: string | null) => Promise<void>;
  readonly renderVisibilityDragList: () => ReactNode;
  readonly renderUpdateAction: (status: ServerProviderStatus, active: boolean) => ReactNode;
  readonly getStatusDisplayName: (status: ServerProviderStatus) => string;
  readonly getUpdateStatusLabel: (status: ServerProviderStatus) => string | null;
}) {
  const gt = useGT();

  const enabledUnified = props.unifiedProviders.filter((item) => item.enabled);
  const selectedGlobalDefault = props.serverSettings?.defaultUnifiedProviderId ?? "moss";
  const selectedGlobalDefaultLabel =
    selectedGlobalDefault === "moss" || !selectedGlobalDefault
      ? gt("Moss (default)")
      : (enabledUnified.find((item) => item.id === selectedGlobalDefault)?.name ??
        gt("Moss (default)"));

  return (
    <div className="space-y-6">
      <SettingsSection title={gt("Defaults")}>
        <SettingsRow
          title={gt("Default provider for new chats")}
          control={
            <SettingsSegmentedControl
              ariaLabel={gt("Default provider for new chats")}
              value={props.settings.newChatModelSource}
              onValueChange={(newChatModelSource) => props.updateSettings({ newChatModelSource })}
              options={NEW_CHAT_MODEL_SOURCE_OPTIONS}
            />
          }
          resetAction={
            props.settings.newChatModelSource !== props.defaults.newChatModelSource ? (
              <SettingResetButton
                label={gt("default provider for new chats")}
                onClick={() =>
                  props.updateSettings({ newChatModelSource: props.defaults.newChatModelSource })
                }
              />
            ) : null
          }
        />

        <SettingsRow
          title={gt("Global default unified provider")}
          description={gt("Inherited by agents without a custom route")}
          control={
            <SettingsSelectControl
              value={selectedGlobalDefault || "moss"}
              onValueChange={(value) =>
                void props.onSetDefaultUnifiedProvider(!value || value === "moss" ? null : value)
              }
              ariaLabel={gt("Global default unified provider")}
              triggerClassName="min-w-44"
              valueContent={<span className="truncate">{selectedGlobalDefaultLabel}</span>}
            >
              <SelectItem hideIndicator value="moss">
                {gt("Moss (default)")}
              </SelectItem>
              {enabledUnified.map((item) => (
                <SelectItem hideIndicator key={item.id} value={item.id}>
                  <span className="truncate">{item.name}</span>
                </SelectItem>
              ))}
            </SettingsSelectControl>
          }
        />
      </SettingsSection>

      <ProviderModelChoices
        settings={props.settings}
        defaults={props.defaults}
        updateSettings={props.updateSettings}
        resetEpoch={props.resetEpoch}
      />

      <SettingsSection title={gt("Updates & performance")}>
        <SettingsRow
          title={gt("Automatic CLI update checks")}
          resetAction={
            props.settings.enableProviderUpdateChecks !==
            props.defaults.enableProviderUpdateChecks ? (
              <SettingResetButton
                label={gt("CLI update checks")}
                onClick={() =>
                  props.updateSettings({
                    enableProviderUpdateChecks: props.defaults.enableProviderUpdateChecks,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={props.settings.enableProviderUpdateChecks}
              onCheckedChange={(checked) =>
                props.updateSettings({ enableProviderUpdateChecks: Boolean(checked) })
              }
              aria-label={gt("Automatic CLI update checks")}
            />
          }
        />

        <SettingsRow title={gt("Provider updates")} status={props.versionCheckSummary}>
          {props.settings.enableProviderUpdateChecks &&
          props.outdatedProviderStatuses.length > 0 ? (
            <div
              className={cn(
                "mt-3",
                SETTINGS_INSET_LIST_CLASS_NAME,
                SETTINGS_STACKED_ROWS_DIVIDER_CLASS_NAME,
              )}
            >
              {props.outdatedProviderStatuses.map((providerStatus) => {
                const instanceId = providerStatusInstanceKey(providerStatus);
                const updateActive =
                  isProviderUpdateActive(providerStatus) || props.updatingProviders.has(instanceId);
                const updateLabel = props.getUpdateStatusLabel(providerStatus);
                return (
                  <SettingsListRow
                    key={instanceId}
                    title={props.getStatusDisplayName(providerStatus)}
                    description={updateLabel || undefined}
                    actions={
                      providerStatus.versionAdvisory?.canUpdate ? (
                        props.renderUpdateAction(providerStatus, updateActive)
                      ) : (
                        <span className="text-ui-sm text-muted-foreground">
                          {gt("Manual update")}
                        </span>
                      )
                    }
                  />
                );
              })}
            </div>
          ) : null}
        </SettingsRow>

        <SettingsRow
          title={gt("Keep Moss responsive")}
          description={gt("Lower agent CPU priority when busy")}
          status={gt(
            "Applies to newly launched agent processes. Restart existing sessions to apply consistently.",
          )}
          resetAction={
            props.settings.lowerProviderProcessPriority !==
            props.defaults.lowerProviderProcessPriority ? (
              <SettingResetButton
                label={gt("Keep Moss responsive")}
                onClick={() =>
                  props.updateSettings({
                    lowerProviderProcessPriority: props.defaults.lowerProviderProcessPriority,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={props.settings.lowerProviderProcessPriority}
              onCheckedChange={(checked) =>
                props.updateSettings({ lowerProviderProcessPriority: Boolean(checked) })
              }
              aria-label={gt("Keep Moss responsive")}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title={gt("Model picker")}>
        <SettingsRow
          title={gt("Available CLIs")}
          description={gt("Drag to reorder or toggle visibility")}
          status={
            props.hasPendingProviderStatuses
              ? gt("Checking installed CLIs")
              : props.availableProviderCount === 0
                ? gt("No CLIs detected")
                : props.visibleAvailableProviderCount < props.availableProviderCount
                  ? gt("{visible} of {count} installed shown", {
                      visible: props.visibleAvailableProviderCount,
                      count: props.availableProviderCount,
                    })
                  : props.isProviderOrderDirty
                    ? gt("{count} installed · custom order", {
                        count: props.availableProviderCount,
                      })
                    : gt("{count} installed", { count: props.availableProviderCount })
          }
          resetAction={
            props.hiddenProviderCount > 0 || props.isProviderOrderDirty ? (
              <SettingResetButton
                label={gt("provider picker")}
                onClick={() =>
                  props.updateSettings({
                    hiddenProviders: props.defaults.hiddenProviders,
                    providerOrder: props.defaults.providerOrder,
                  })
                }
              />
            ) : null
          }
        >
          <div className="mt-3">{props.renderVisibilityDragList()}</div>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}
