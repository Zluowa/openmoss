import type {
  DesktopAgentRuntimeState,
  ProviderKind,
  ServerProviderStatus,
  UnifiedModelProviderConfig,
} from "@moss/contracts";
import { appHistory } from "~/appNavigation";
import { useMossAccountGatewayState } from "~/components/auth/useMossGatewayUnreachable";
import { ProviderBrandTile } from "~/components/ProviderBrandIcons";
import { Button } from "~/components/ui/button";
import { ListRow } from "~/components/ui/list-row";
import { SelectItem } from "~/components/ui/select";
import { StatusDot } from "~/components/ui/status-chip";
import { useAgentRuntimeDownloads } from "~/hooks/useAgentRuntimeDownloads";
import {
  describeAgentRuntimePreparation,
  pendingAgentRuntimeFor,
} from "~/lib/agentRuntimePreparation";
import { ChevronRightIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { SETTINGS_CARD_ROW_CLASS_NAME } from "~/settingsPanelStyles";
import { closeSettings } from "~/settingsDialogStore";
import { SettingsSelectControl } from "../SettingControls";
import { SettingsRow, SettingsSection } from "../SettingsPanelPrimitives";
import { CliAgentAction } from "./CliAgentAction";
import { CLI_AGENT_TONE_DOT_CLASS, type CliAgentState } from "./cliAgentState";
import { cliBrandIconId } from "./providerWorkbenchTypes";

export interface ProvidersHomeCliRow {
  readonly provider: ProviderKind;
  readonly title: string;
  readonly setupDocsHref: string;
  readonly state: CliAgentState;
  readonly providerStatus: ServerProviderStatus | undefined;
}

function RowState({ state }: { readonly state: CliAgentState }) {
  const { t } = useTranslation();
  const label = t(state.labelKey ?? "settings.providers.activity.disabled");
  return (
    <span className="inline-flex items-center gap-1.5 text-ui-sm text-muted-foreground">
      <StatusDot aria-hidden="true" className={CLI_AGENT_TONE_DOT_CLASS[state.tone]} />
      {label}
    </span>
  );
}

/** Moss's own copy of this agent is still downloading: the row shows how far it is. */
function RuntimeDownloadState({ state }: { readonly state: DesktopAgentRuntimeState }) {
  const { format, t } = useTranslation();
  const text = describeAgentRuntimePreparation(state, format);
  const label =
    text.tone === "problem"
      ? t("agentRuntime.row.stalled")
      : text.percent === null
        ? t("agentRuntime.row.preparing")
        : format("agentRuntime.row.downloading", { percent: text.percent });
  return (
    <span
      className="inline-flex items-center gap-1.5 text-ui-sm text-muted-foreground tabular-nums"
      title={format(text.key, text.values)}
      data-agent-runtime-phase={state.phase}
    >
      <StatusDot
        aria-hidden="true"
        className={CLI_AGENT_TONE_DOT_CLASS[text.tone === "problem" ? "attention" : "pending"]}
      />
      {label}
    </span>
  );
}

function sourceLabel(id: string, iconId: string | null, name: string) {
  return (
    <span key={id} className="flex min-w-0 items-center gap-2">
      {iconId ? <ProviderBrandTile variant="bare" iconId={iconId} size="sm" /> : null}
      <span className="truncate">{name}</span>
    </span>
  );
}

const ROW_CHEVRON = <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground/70" />;

export function ProvidersHome(props: {
  readonly source: string;
  readonly onSourceChange: (source: string) => void;
  readonly unifiedProviders: ReadonlyArray<UnifiedModelProviderConfig>;
  readonly cliRows: ReadonlyArray<ProvidersHomeCliRow>;
  readonly onOpenUnified: (id: string) => void;
  readonly onOpenCli: (provider: ProviderKind) => void;
  readonly onOpenPreferences: () => void;
  readonly onOpenGuide: (provider: ProviderKind) => void;
}) {
  const { locale, t } = useTranslation();
  const isZh = locale === "zh-CN";
  const accountState = useMossAccountGatewayState();
  const runtimeStates = useAgentRuntimeDownloads();
  const enabledUnified = props.unifiedProviders.filter((item) => item.enabled);
  const selectedUnified = enabledUnified.find((item) => item.id === props.source);
  const source = selectedUnified
    ? selectedUnified.id
    : props.source === "personal"
      ? "personal"
      : "moss";

  const localLabel = isZh ? "各自的本机账号" : "Each agent's own account";

  const mossAccountAction =
    source !== "moss" ? null : accountState === "signed-out" ? (
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          closeSettings();
          appHistory.push("/login");
        }}
      >
        {t("settings.providers.accounts.signInMoss")}
      </Button>
    ) : accountState === "unreachable" || accountState === "unavailable" ? (
      <span className="text-ui-sm text-muted-foreground">
        {t(
          accountState === "unreachable"
            ? "settings.providers.accounts.unreachable"
            : "settings.providers.accounts.temporarilyUnavailable",
        )}
      </span>
    ) : null;

  return (
    <>
      <SettingsSection title={isZh ? "模型" : "Models"}>
        <SettingsRow
          title={isZh ? "智能体使用的模型" : "Models agents use"}
          control={
            <>
              {mossAccountAction}
              <SettingsSelectControl
                value={source}
                onValueChange={(value) => {
                  if (value) props.onSourceChange(value);
                }}
                ariaLabel={isZh ? "智能体使用的模型" : "Models agents use"}
                triggerClassName="w-full sm:w-48"
                valueContent={
                  selectedUnified
                    ? sourceLabel(selectedUnified.id, selectedUnified.iconId, selectedUnified.name)
                    : source === "personal"
                      ? sourceLabel("personal", null, localLabel)
                      : sourceLabel("moss", "moss", "Moss")
                }
              >
                <SelectItem hideIndicator value="moss">
                  {sourceLabel("moss", "moss", "Moss")}
                </SelectItem>
                <SelectItem hideIndicator value="personal">
                  {sourceLabel("personal", null, localLabel)}
                </SelectItem>
                {enabledUnified.map((item) => (
                  <SelectItem hideIndicator key={item.id} value={item.id}>
                    {sourceLabel(item.id, item.iconId, item.name)}
                  </SelectItem>
                ))}
              </SettingsSelectControl>
            </>
          }
        />
        {props.unifiedProviders.map((item) => (
          <SettingsRow
            key={item.id}
            leading={<ProviderBrandTile variant="bare" iconId={item.iconId} size="sm" />}
            title={item.name}
            onClick={() => props.onOpenUnified(item.id)}
            control={
              <>
                {!item.enabled ? (
                  <span className="text-ui-sm text-muted-foreground">
                    {t("settings.providers.activity.disabled")}
                  </span>
                ) : !item.apiKeyConfigured ? (
                  <span className="text-ui-sm text-muted-foreground">
                    {isZh ? "未填密钥" : "No key"}
                  </span>
                ) : null}
                {ROW_CHEVRON}
              </>
            }
          />
        ))}
      </SettingsSection>

      <SettingsSection title={isZh ? "智能体" : "Agents"}>
        {props.cliRows.map((row) => {
          const downloading =
            row.state.tone === "ready" ? null : pendingAgentRuntimeFor(row.provider, runtimeStates);
          return (
            // A list row: the name gives way in a narrow window, the state and its one action
            // stay on the row's right.
            <ListRow
              key={row.provider}
              className={cn(SETTINGS_CARD_ROW_CLASS_NAME, "rounded-none")}
              leading={
                <ProviderBrandTile
                  variant="bare"
                  iconId={cliBrandIconId(row.provider)}
                  cliProvider={row.provider}
                  size="sm"
                />
              }
              title={row.title}
              onClick={() => props.onOpenCli(row.provider)}
              hitAreaProps={{ "aria-label": row.title }}
              trailing={
                downloading ? (
                  <RuntimeDownloadState state={downloading} />
                ) : (
                  <RowState state={row.state} />
                )
              }
              actions={
                <>
                  {row.state.action && !downloading ? (
                    <CliAgentAction
                      provider={row.provider}
                      title={row.title}
                      setupDocsHref={row.setupDocsHref}
                      state={row.state}
                      providerStatus={row.providerStatus}
                      onOpenGuide={() => props.onOpenGuide(row.provider)}
                    />
                  ) : null}
                  <span className="pointer-events-none">{ROW_CHEVRON}</span>
                </>
              }
            />
          );
        })}
      </SettingsSection>

      <SettingsSection title={isZh ? "通用" : "General"}>
        <SettingsRow
          title={isZh ? "偏好与默认设置" : "Preferences & defaults"}
          onClick={props.onOpenPreferences}
          control={ROW_CHEVRON}
        />
      </SettingsSection>
    </>
  );
}
