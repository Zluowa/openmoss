import type {
  ProviderKind,
  ServerProviderStatus,
  UnifiedModelProviderConfig,
} from "@moss/contracts";
import { appHistory } from "~/appNavigation";
import { useMossAccountGatewayState } from "~/components/auth/useMossGatewayUnreachable";
import { ProviderBrandTile } from "~/components/ProviderBrandIcons";
import { Button } from "~/components/ui/button";
import { SelectItem } from "~/components/ui/select";
import { StatusDot } from "~/components/ui/status-chip";
import { ChevronRightIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";
import { closeSettings } from "~/settingsDialogStore";
import { AgentInstallButton } from "../AgentInstallButton";
import { AgentSignInButton } from "../AgentSignInButton";
import { SettingsSelectControl } from "../SettingControls";
import { SettingsRow, SettingsSection } from "../SettingsPanelPrimitives";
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
          title={isZh ? "智能体使用" : "Agents use"}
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
        {props.cliRows.map((row) => (
          <SettingsRow
            key={row.provider}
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
            control={
              <>
                <RowState state={row.state} />
                {row.state.action === "install" && row.state.readiness ? (
                  <span onClick={(event) => event.stopPropagation()}>
                    <AgentInstallButton
                      provider={row.provider}
                      providerLabel={row.title}
                      readiness={row.state.readiness}
                      status={row.providerStatus}
                      fallbackUrl={row.setupDocsHref}
                    />
                  </span>
                ) : row.state.action === "signIn" ? (
                  <span onClick={(event) => event.stopPropagation()}>
                    <AgentSignInButton
                      provider={row.provider}
                      providerLabel={row.title}
                      status={row.providerStatus}
                    />
                  </span>
                ) : row.state.action === "guide" && row.state.readiness?.state === "needsLogin" ? (
                  <Button
                    type="button"
                    size="xs"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onOpenGuide(row.provider);
                    }}
                  >
                    {isZh ? "登录" : "Sign in"}
                  </Button>
                ) : null}
                {ROW_CHEVRON}
              </>
            }
          />
        ))}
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
