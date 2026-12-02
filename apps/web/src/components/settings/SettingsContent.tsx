// FILE: SettingsContent.tsx
// Purpose: The right-hand side of the Settings dialog: the active page's title and its
//          grouped rows. The dialog owns the frame and navigation; this owns the pages.
// Layer: Settings UI
// Exports: SettingsContent, providerDocLabelKey

import {
  type DesktopAudioInputDevice,
  PROVIDER_DISPLAY_NAMES,
  type SidechatExpiry,
} from "@moss/contracts";
import {
  settingsSectionTranslationKeys,
  useTranslation,
  type TranslationKey,
} from "~/localization";
import { VISIBLE_PROVIDER_DESCRIPTORS } from "~/betaFeatures";
import { sameAppSnapShortcut } from "@moss/shared/appSnapShortcut";
import { desktopFlavorFromProtocol } from "@moss/shared/betaFeatures";
import { SafariAccessSetupButton } from "~/components/SafariAccessOnboarding";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import {
  DEFAULT_DIFF_RENDER_MODE,
  DIFF_RENDER_MODE_STORAGE_KEY,
  DiffRenderModeSchema,
  type DiffRenderMode,
} from "~/diffRenderMode";

import {
  type AppSettings,
  type FollowUpBehavior,
  type GitHubLinkOpenTarget,
  type MessageTrailAudioSource,
  type VoiceEnterBehavior,
  type UiDensity,
  MAX_CHAT_FONT_SIZE_PX,
  MAX_TERMINAL_FONT_SIZE_PX,
  MIN_CHAT_FONT_SIZE_PX,
  MIN_TERMINAL_FONT_SIZE_PX,
  defaultDesktopAppIconForFlavor,
  normalizeChatFontSizePx,
  normalizeTerminalFontFamily,
  normalizeTerminalFontSizePx,
  isGitTextGenerationSettingsDirty,
  TERMINAL_FONT_FAMILY_SUGGESTIONS,
  useAppSettings,
} from "~/appSettings";
import { AboutSettingsSection, KeybindingsFileRow } from "./AdvancedSettingsPanel";
import { ComputerSettingsPanel } from "./ComputerSettingsPanel";
import { PluginLibrary } from "~/components/PluginLibrary";
import type { SettingsOpenRequest } from "~/settingsDialogStore";
import type { SettingsLocation } from "~/settingsLocation";
import { ComputerHistorySettingsPanel } from "./ComputerHistorySettingsPanel";
import { ConnectionsSettingsPanel } from "./ConnectionsSettingsPanel";
import { connectionTabFromSearch, type ConnectionTab } from "~/connectionSettingsNavigation";
import { RealtimeVoiceSettingsPanel } from "./RealtimeVoiceSettingsPanel";
import { AppIconPicker } from "./AppIconPicker";
import { ArchivedSettingsPanel, WorktreesSettingsPanel } from "./ConversationStorageSettingsPanels";
import {
  AppSnapSettingsPanel,
  BetaChannelSettingsPanel,
  UpdatesSettingsSection,
  NotificationsSettingsPanel,
} from "./DesktopSettingsPanels";
import { DesktopTraySettingsSection } from "./DesktopTraySettingsSection";
import { ImportSettingsPanel } from "./ImportSettingsPanel";
import { GitWritingStyleSection } from "./GitWritingStyleSection";
import { isProviderInstallSettingsDirty, ProvidersSettingsPanel } from "./ProvidersSettingsPanel";
import { ProviderOptionLabel } from "~/components/ProviderIcon";
import {
  KeyboardShortcutsResetButton,
  KeyboardShortcutsSettingsPanel,
} from "./KeyboardShortcutsSettingsPanel";
import { AccountSettingsPanel } from "./AccountSettingsPanel";
import { DeveloperSettingsPanel } from "./DeveloperSettingsPanel";
import { ProfileSettingsPanel } from "./ProfileSettingsPanel";
import { UsageSettingsPanel } from "./UsageSettingsPanel";
import {
  SettingsRestoreDefaultsButton,
  SettingsSegmentedControl,
  SettingsSelectControl,
} from "./SettingControls";
import { LanguageSettingsRow } from "./LanguageSettingsRow";
import { SettingsRow, SettingsSection, SettingsSectionShell } from "./SettingsPanelPrimitives";
import { ThemeModePicker } from "./ThemeModePicker";
import { ThemePackEditor } from "~/components/ThemePackEditor";
import { clearPublishedAgentTheme } from "~/components/AgentThemeSync";
import { Button } from "~/components/ui/button";
import { useOnboardingDialogStore } from "~/onboarding/onboardingDialogStore";
import { Input } from "~/components/ui/input";
import { SelectItem } from "~/components/ui/select";
import { ErrorReportsSettingsSection } from "./ErrorReportsSettingsSection";
import { AgentFeedbackSettingsSection } from "./AgentFeedbackSettingsSection";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { useDesktopCustomTitleBarState } from "~/hooks/useDesktopCustomTitleBar";
import { useKeepAwakeState } from "~/hooks/useKeepAwakeState";
import { KeepAwakeSettingsSection } from "~/components/KeepAwakeControls";
import { useTheme } from "~/hooks/useTheme";
import { isUiDensity } from "~/lib/appDensity";
import { isChatWidthMode, type ChatWidthMode } from "~/lib/chatWidth";
import { isElectron } from "~/env";
import {
  cn,
  getNavigatorPlatform,
  isLinuxPlatform,
  isMacPlatform,
  isWindowsPlatform,
} from "~/lib/utils";
import { ensureNativeApi, readNativeApi } from "~/nativeApi";
import { isProviderKind, sameProviderOrder } from "~/providerOrdering";
import {
  normalizeSettingsSection,
  SETTINGS_TARGETS,
  settingRowAnchorId,
} from "~/settingsNavigation";
import { isAudioLevelAvailable } from "~/lib/audioLevel";
import { PageHeader } from "~/components/ui/page-header";
import { useSettingsPageStartsAtTop, useSettingsTargetScroll } from "./useSettingsTargetScroll";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

// ── Settings taxonomy ──────────────────────────────────────────────────────

/** The face the terminal uses when no font is set (stored as an empty string). */
const DEFAULT_TERMINAL_FONT_NAME = "JetBrains Mono";

const UI_DENSITY_OPTIONS = [
  {
    value: "compact",
    label: m(msg("Compact")),
    description: m(msg("Tighter spacing everywhere.")),
  },
  {
    value: "comfortable",
    label: m(msg("Comfortable")),
    description: m(msg("Balanced spacing for everyday use.")),
  },
  {
    value: "spacious",
    label: m(msg("Spacious")),
    description: m(msg("More room around everything.")),
  },
] as const satisfies ReadonlyArray<{
  value: UiDensity;
  label: string;
  description: string;
}>;

const CHAT_WIDTH_OPTIONS = [
  {
    value: "standard",
    label: m(msg("Standard")),
  },
  {
    value: "wide",
    label: m(msg("Wide")),
  },
  {
    value: "full",
    label: m(msg("Full")),
  },
] as const satisfies ReadonlyArray<{
  value: ChatWidthMode;
  label: string;
}>;

const PROVIDER_SELECT_OPTIONS = VISIBLE_PROVIDER_DESCRIPTORS.map((descriptor) => descriptor.kind);

const TIMESTAMP_FORMAT_LABELS = {
  locale: msg("System default"),
  "12-hour": msg("12-hour"),
  "24-hour": msg("24-hour"),
} as const;

const SIDEBAR_PROJECT_SORT_ORDER_LABELS = {
  updated_at: msg("Recently active"),
  created_at: msg("Recently added"),
  manual: msg("Manual order"),
} as const;

const SIDEBAR_THREAD_SORT_ORDER_LABELS = {
  updated_at: msg("Recently active"),
  created_at: msg("Newest first"),
} as const;

const FOLLOW_UP_BEHAVIOR_OPTIONS = [
  { value: "queue", labelKey: "settings.behavior.followUp.option.queue" },
  { value: "steer", labelKey: "settings.behavior.followUp.option.steer" },
] as const satisfies ReadonlyArray<{ value: FollowUpBehavior; labelKey: TranslationKey }>;

const SIDECHAT_EXPIRY_OPTIONS = [
  { value: "1h", label: m(msg("1 hour")) },
  { value: "24h", label: m(msg("24 hours")) },
  { value: "never", label: m(msg("Never")) },
] as const satisfies ReadonlyArray<{ value: SidechatExpiry; label: string }>;

const GITHUB_LINK_OPEN_TARGET_LABELS = {
  app: msg("In Moss"),
  browser: msg("In-app browser"),
  external: msg("External browser"),
} as const satisfies Record<GitHubLinkOpenTarget, string>;

const MESSAGE_TRAIL_AUDIO_SOURCE_OPTIONS = [
  { value: "off", label: m(msg("Off")) },
  { value: "system", label: m(msg("Mac audio")) },
  { value: "microphone", label: m(msg("Microphone")) },
  { value: "both", label: m(msg("Both")) },
] as const satisfies ReadonlyArray<{ value: MessageTrailAudioSource; label: string }>;

// Select items need a non-empty value; "" in settings means the Mac's default input.
const MAC_DEFAULT_MICROPHONE_VALUE = "mac-default";

function microphoneLabel(device: DesktopAudioInputDevice): string {
  return device.bluetooth ? `${device.name} (Bluetooth)` : device.name;
}

function MessageTrailMicrophoneRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (microphoneId: string) => void;
}) {
  const gt = useGT();

  const [devices, setDevices] = useState<readonly DesktopAudioInputDevice[]>([]);

  // Listing only reads device names; plugging a device in or out refreshes it.
  useEffect(() => {
    const audioLevel = window.desktopBridge?.audioLevel;
    if (!audioLevel) return;
    let cancelled = false;
    const refresh = () => {
      void audioLevel
        .listMicrophones()
        .then((next) => {
          if (!cancelled) setDevices(next);
        })
        .catch(() => undefined);
    };
    refresh();
    navigator.mediaDevices?.addEventListener("devicechange", refresh);
    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener("devicechange", refresh);
    };
  }, []);

  const macDefault = devices.find((device) => device.default);
  const selected = devices.find((device) => device.id === value);
  const macDefaultLabel = macDefault
    ? `Mac default: ${microphoneLabel(macDefault)}`
    : "Mac default";
  const valueContent = !value
    ? macDefaultLabel
    : selected
      ? microphoneLabel(selected)
      : m(msg("Not connected"));

  return (
    <SettingsRow
      title={gt("Message trail microphone")}
      control={
        <SettingsSelectControl
          value={value || MAC_DEFAULT_MICROPHONE_VALUE}
          onValueChange={(next) => onChange(next === MAC_DEFAULT_MICROPHONE_VALUE ? "" : next)}
          ariaLabel={gt("Message trail microphone")}
          triggerClassName="w-full sm:w-64"
          valueContent={valueContent}
        >
          <SelectItem hideIndicator value={MAC_DEFAULT_MICROPHONE_VALUE}>
            {macDefaultLabel}
          </SelectItem>
          {devices.map((device) => (
            <SelectItem hideIndicator key={device.id} value={device.id}>
              {microphoneLabel(device)}
            </SelectItem>
          ))}
          {value && !selected ? (
            <SelectItem hideIndicator value={value}>
              <T>Not connected</T>
            </SelectItem>
          ) : null}
        </SettingsSelectControl>
      }
    />
  );
}

const VOICE_ENTER_BEHAVIOR_OPTIONS = [
  { value: "stop", label: m(msg("Stop")) },
  { value: "send", label: m(msg("Stop and send")) },
] as const satisfies ReadonlyArray<{ value: VoiceEnterBehavior; label: string }>;

// ── Settings UI primitives ────────────────────────────────────────────────

// Shared settings controls live in ~/components/settings/SettingControls.

function isProviderSelectOption(value: string): value is (typeof PROVIDER_SELECT_OPTIONS)[number] {
  return (PROVIDER_SELECT_OPTIONS as ReadonlyArray<string>).includes(value);
}
// Keys of AppSettings whose value is a plain boolean — the only ones that can be
// driven by the shared on/off toggle row below.
type BooleanSettingKey = {
  [Key in keyof AppSettings]-?: AppSettings[Key] extends boolean ? Key : never;
}[keyof AppSettings];

// ── Route screen ───────────────────────────────────────────────────────────

export function SettingsContent({
  location,
  onNavigate,
}: {
  readonly location: SettingsLocation;
  readonly onNavigate: (request: SettingsOpenRequest) => void;
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const [defaultDiffRenderMode, setDefaultDiffRenderMode] = useLocalStorage(
    DIFF_RENDER_MODE_STORAGE_KEY,
    DEFAULT_DIFF_RENDER_MODE,
    DiffRenderModeSchema,
  );
  const routeSearch = location as unknown as Record<string, unknown>;
  const activeSection = normalizeSettingsSection(location.section);
  const [lastConnectionTab, setLastConnectionTab] = useState<ConnectionTab>("devices");
  const connectionTab = connectionTabFromSearch(routeSearch, lastConnectionTab);
  useEffect(() => {
    if (activeSection === "connections") setLastConnectionTab(connectionTab);
  }, [activeSection, connectionTab]);
  const selectConnectionTab = (tab: ConnectionTab) => {
    setLastConnectionTab(tab);
    onNavigate({ section: "connections", connectionTab: tab });
  };
  const settingsTarget = typeof routeSearch.target === "string" ? routeSearch.target : null;
  const settingsProviderTarget =
    typeof routeSearch.provider === "string" && isProviderKind(routeSearch.provider)
      ? routeSearch.provider
      : null;

  const { isDefaultThemePack, resetAllThemes, resolvedTheme, theme, setTheme, systemUiFont } =
    useTheme();
  const {
    settings,
    defaults,
    updateSettings,
    updateSettingsAndWait,
    resetSettings,
    serverSettings,
  } = useAppSettings();
  const publishedAgentTheme = serverSettings?.agentTheme;
  const keepAwake = useKeepAwakeState();
  const [resetEpoch, setResetEpoch] = useState(0);
  const platform = getNavigatorPlatform();
  const desktopFlavor = useMemo(
    () =>
      desktopFlavorFromProtocol(
        typeof window === "undefined" ? undefined : window.location?.protocol,
        import.meta.env.DEV,
      ),
    [],
  );
  const defaultDesktopAppIcon = defaultDesktopAppIconForFlavor(desktopFlavor);
  const shouldShowFontSmoothing = isMacPlatform(platform);
  const supportsCustomTitleBarSetting =
    isElectron && (isWindowsPlatform(platform) || isLinuxPlatform(platform));
  const customTitleBarState = useDesktopCustomTitleBarState();
  const customTitleBarRestartRequired =
    customTitleBarState.supported && settings.useCustomTitleBar !== customTitleBarState.active;
  const customTitleBarPreferenceDirty =
    supportsCustomTitleBarSetting &&
    (settings.useCustomTitleBar !== defaults.useCustomTitleBar ||
      (customTitleBarState.supported &&
        customTitleBarState.preference !== defaults.useCustomTitleBar));

  function showCustomTitleBarRestartToast(): void {
    toastManager.add({
      type: "warning",
      title: gt("Restart to apply title bar"),
      description: gt("Applies the next time Moss opens."),
      actionProps: {
        "aria-label": gt("Restart Moss"),
        children: gt("Restart"),
        onClick: () => {
          void window.desktopBridge?.customTitleBar?.relaunch();
        },
      },
    });
  }

  async function persistCustomTitleBarPreference(
    enabled: boolean,
  ): Promise<{ readonly restartRequired: boolean } | null> {
    try {
      const bridge = window.desktopBridge?.customTitleBar;
      if (!bridge) throw new Error("Desktop title bar bridge is unavailable.");
      const state = await bridge.setPreference(enabled);
      if (!state.supported || state.preference !== enabled) {
        throw new Error("Desktop title bar preference was not persisted.");
      }
      return state;
    } catch {
      toastManager.add({ type: "error", title: gt("Could not update title bar") });
      return null;
    }
  }

  async function applyCustomTitleBarPreference(enabled: boolean): Promise<void> {
    const previous = settings.useCustomTitleBar;
    updateSettings({ useCustomTitleBar: enabled });
    const state = await persistCustomTitleBarPreference(enabled);
    if (state === null) {
      updateSettings({ useCustomTitleBar: previous });
      return;
    }
    if (state.restartRequired) showCustomTitleBarRestartToast();
  }

  // The terminal font is picked like every other choice on the page; a face typed in an older
  // version stays in the list so it is not lost.
  const terminalFontValue = settings.terminalFontFamily.trim() || DEFAULT_TERMINAL_FONT_NAME;
  const terminalFontOptions = TERMINAL_FONT_FAMILY_SUGGESTIONS.includes(terminalFontValue)
    ? TERMINAL_FONT_FAMILY_SUGGESTIONS
    : [terminalFontValue, ...TERMINAL_FONT_FAMILY_SUGGESTIONS];

  const isGitTextGenerationModelDirty = isGitTextGenerationSettingsDirty(settings, defaults);
  const isInstallSettingsDirty = isProviderInstallSettingsDirty(settings, defaults);
  const hiddenProviderCount = new Set(settings.hiddenProviders).size;
  const enabledProviderSelectOptions = PROVIDER_SELECT_OPTIONS.filter(
    (provider) => !settings.disabledProviders.includes(provider),
  );
  const isProviderOrderDirty = !sameProviderOrder(settings.providerOrder, defaults.providerOrder);
  const isProviderActivityDirty =
    settings.disabledProviders.length !== defaults.disabledProviders.length ||
    settings.disabledProviders.some(
      (provider, index) => provider !== defaults.disabledProviders[index],
    );

  // Deep links and sidebar search targets all resolve to stable DOM ids in the active panel.
  const pageScrollRef = useRef<HTMLDivElement>(null);
  useSettingsPageStartsAtTop(pageScrollRef, activeSection);
  useSettingsTargetScroll(activeSection, settingsTarget);

  const changedSettingLabels = [
    ...(theme !== "system" ? [m(msg("Theme"))] : []),
    // resetAllThemes() restores both theme packs and the default-UI-font preference.
    ...(!isDefaultThemePack("dark") ? [m(msg("Dark theme pack"))] : []),
    ...(!isDefaultThemePack("light") ? [m(msg("Light theme pack"))] : []),
    ...(!systemUiFont ? [m(msg("UI font"))] : []),
    ...(settings.defaultProvider !== defaults.defaultProvider ? [m(msg("Default provider"))] : []),
    ...(settings.defaultThreadEnvMode !== defaults.defaultThreadEnvMode ? ["New thread mode"] : []),
    ...(settings.composerPredictionsEnabled !== defaults.composerPredictionsEnabled
      ? [m(msg("Show predictions"))]
      : []),
    ...(settings.anchorSentMessagesToTop !== defaults.anchorSentMessagesToTop
      ? [m(msg("Move sent messages to top"))]
      : []),
    ...(settings.archiveDeletesOrphanedWorktree !== defaults.archiveDeletesOrphanedWorktree
      ? [m(msg("Delete worktree on archive"))]
      : []),
    ...(settings.sidebarProjectSortOrder !== defaults.sidebarProjectSortOrder
      ? [m(msg("Project sort order"))]
      : []),
    ...(settings.sidebarThreadSortOrder !== defaults.sidebarThreadSortOrder
      ? [m(msg("Thread sort order"))]
      : []),
    ...(settings.sidebarThreadAttentionFirst !== defaults.sidebarThreadAttentionFirst
      ? [m(msg("Working and unread on top"))]
      : []),
    ...(settings.showChatsSection !== defaults.showChatsSection ? ["Chats section"] : []),
    ...(settings.showAutomationRunThreads !== defaults.showAutomationRunThreads
      ? [m(msg("Automation runs"))]
      : []),
    ...(settings.uiDensity !== defaults.uiDensity ? [m(msg("UI density"))] : []),
    ...(settings.chatWidth !== defaults.chatWidth ? [m(msg("Chat width"))] : []),
    ...(settings.desktopAppIcon !== defaultDesktopAppIcon ? [m(msg("App icon"))] : []),
    ...(customTitleBarPreferenceDirty ? ["Custom title bar"] : []),
    ...(settings.chatFontSizePx !== defaults.chatFontSizePx ? [m(msg("Base font size"))] : []),
    ...(settings.terminalFontSizePx !== defaults.terminalFontSizePx
      ? [m(msg("Terminal font size"))]
      : []),
    ...(settings.terminalFontFamily !== defaults.terminalFontFamily
      ? [m(msg("Terminal font"))]
      : []),
    ...(shouldShowFontSmoothing &&
    settings.enableNativeFontSmoothing !== defaults.enableNativeFontSmoothing
      ? [m(msg("Font smoothing"))]
      : []),
    ...(settings.timestampFormat !== defaults.timestampFormat ? [m(msg("Time format"))] : []),
    ...(settings.enableTaskCompletionToasts !== defaults.enableTaskCompletionToasts
      ? [m(msg("Activity toasts"))]
      : []),
    ...(settings.enableSystemTaskCompletionNotifications !==
    defaults.enableSystemTaskCompletionNotifications
      ? [m(msg("Desktop notifications"))]
      : []),
    ...(settings.notifyAfterSubagentsFinish !== defaults.notifyAfterSubagentsFinish
      ? [m(msg("Wait for subagents"))]
      : []),
    ...(settings.enableAssistantStreaming !== defaults.enableAssistantStreaming
      ? [m(msg("Assistant output"))]
      : []),
    ...(settings.collapseFinishedTurns !== defaults.collapseFinishedTurns
      ? [m(msg("Fold finished turns"))]
      : []),
    ...(settings.composerEffortSlider !== defaults.composerEffortSlider
      ? [m(msg("Effort slider"))]
      : []),
    ...(settings.showRateLimitWarnings !== defaults.showRateLimitWarnings
      ? [m(msg("Rate limit warnings"))]
      : []),
    ...(settings.messageTrailAudioSource !== defaults.messageTrailAudioSource
      ? [m(msg("Message trail sound"))]
      : []),
    ...(settings.messageTrailMicrophoneId !== defaults.messageTrailMicrophoneId
      ? [m(msg("Message trail microphone"))]
      : []),
    ...(settings.followUpBehavior !== defaults.followUpBehavior
      ? [m(msg("Follow-up behavior"))]
      : []),
    ...(settings.sidechatExpiry !== defaults.sidechatExpiry ? [m(msg("Side chat expiry"))] : []),
    ...(settings.voiceEnterBehavior !== defaults.voiceEnterBehavior
      ? [m(msg("Enter while dictating"))]
      : []),
    ...(settings.autoOpenDevicePane !== defaults.autoOpenDevicePane
      ? [m(msg("Automatically open simulator"))]
      : []),
    ...(settings.enableAppSnap !== defaults.enableAppSnap ? ["AppSnap"] : []),
    ...(!sameAppSnapShortcut(settings.appSnapShortcut, defaults.appSnapShortcut)
      ? ["AppSnap shortcut"]
      : []),
    ...(settings.appSnapPlaySound !== defaults.appSnapPlaySound ? ["AppSnap capture sound"] : []),
    ...(settings.computerControlEnabled !== defaults.computerControlEnabled
      ? [m(msg("Computer control"))]
      : []),
    ...(settings.autoOpenComputerPane !== defaults.autoOpenComputerPane
      ? ["Computer preview auto-open"]
      : []),
    ...(settings.agentCursorColorMode !== defaults.agentCursorColorMode
      ? [m(msg("Agent cursor colors"))]
      : []),
    ...(settings.enableProviderUpdateChecks !== defaults.enableProviderUpdateChecks
      ? [m(msg("Provider update checks"))]
      : []),
    ...(settings.lowerProviderProcessPriority !== defaults.lowerProviderProcessPriority
      ? [m(msg("Keep Moss responsive"))]
      : []),
    ...(defaultDiffRenderMode !== DEFAULT_DIFF_RENDER_MODE ? [m(msg("Show changes"))] : []),
    ...(settings.diffWordWrap !== defaults.diffWordWrap
      ? [m(msg("Wrap long lines in changes"))]
      : []),
    ...(settings.githubLinkOpenTarget !== defaults.githubLinkOpenTarget
      ? [m(msg("Open GitHub links"))]
      : []),
    ...(settings.showPullRequestDiffColors !== defaults.showPullRequestDiffColors
      ? [m(msg("Pull request diff colors"))]
      : []),
    ...(settings.githubInboxIncludeUpstreams !== defaults.githubInboxIncludeUpstreams
      ? [m(msg("Also show the original project"))]
      : []),
    ...(settings.issueSourceHiddenTeams.length > 0 ? [m(msg("Task trackers"))] : []),
    ...(settings.confirmThreadDelete !== defaults.confirmThreadDelete
      ? [m(msg("Delete confirmation"))]
      : []),
    ...(settings.confirmThreadArchive !== defaults.confirmThreadArchive
      ? [m(msg("Archive confirmation"))]
      : []),
    ...(settings.confirmTerminalTabClose !== defaults.confirmTerminalTabClose
      ? [m(msg("Terminal close confirmation"))]
      : []),
    ...(isGitTextGenerationModelDirty ? [m(msg("Model that writes commit notes"))] : []),
    ...(settings.sourceControlWritingStyle !== defaults.sourceControlWritingStyle ||
    settings.sourceControlCustomInstructions !== defaults.sourceControlCustomInstructions
      ? [m(msg("How commit notes are written"))]
      : []),
    ...(settings.customCodexModels.length > 0 ||
    settings.customClaudeModels.length > 0 ||
    settings.customCursorModels.length > 0 ||
    settings.customAntigravityModels.length > 0 ||
    settings.customGrokModels.length > 0 ||
    settings.customOpenCodeModels.length > 0 ||
    settings.customPiModels.length > 0
      ? [m(msg("Custom models"))]
      : []),
    ...(isInstallSettingsDirty ? [m(msg("Provider installs"))] : []),
    ...(isProviderActivityDirty ? [m(msg("Provider activity"))] : []),
    ...(hiddenProviderCount > 0 ? [m(msg("Provider visibility"))] : []),
    ...(isProviderOrderDirty ? ["Provider order"] : []),
  ];

  async function restoreDefaults() {
    if (changedSettingLabels.length === 0) return;

    const api = readNativeApi();
    const confirmed = await (api ?? ensureNativeApi()).dialogs.confirm(
      [
        m(msg("Restore default settings?")),
        `This will reset: ${changedSettingLabels.join(", ")}.`,
      ].join("\n"),
    );
    if (!confirmed) return;

    if (customTitleBarPreferenceDirty) {
      const state = await persistCustomTitleBarPreference(defaults.useCustomTitleBar);
      if (state === null) return;
      if (state.restartRequired) showCustomTitleBarRestartToast();
    }

    setTheme("system");
    resetAllThemes();
    void clearPublishedAgentTheme(publishedAgentTheme);
    setDefaultDiffRenderMode(DEFAULT_DIFF_RENDER_MODE);
    await resetSettings();
    setResetEpoch((current) => current + 1);
  }

  // Shared on/off settings row: a labelled Switch bound to a boolean AppSettings key. The
  // page's one 恢复默认 control puts every row back; rows carry no reset of their own.
  // Rows with bespoke controls (e.g. the desktop-notifications Test button) keep
  // their own markup instead of using this helper.
  const renderBooleanSettingRow = (config: {
    settingKey: BooleanSettingKey;
    title: string;
    /** Only when a person needs it to decide; most rows are their title alone. */
    description?: string | undefined;
    ariaLabel: string;
  }) => {
    const { settingKey, title, description, ariaLabel } = config;
    return (
      <SettingsRow
        title={title}
        description={description}
        control={
          <Switch
            checked={settings[settingKey]}
            onCheckedChange={(checked) =>
              updateSettings({ [settingKey]: Boolean(checked) } as Partial<AppSettings>)
            }
            aria-label={ariaLabel}
          />
        }
      />
    );
  };

  const renderGeneralPanel = () => (
    <div className="space-y-6">
      <SafariAccessSetupButton />
      <BetaChannelSettingsPanel active={true} />
      <UpdatesSettingsSection active={true} />
      <SettingsSection title={gt("Core defaults")}>
        <LanguageSettingsRow />
        <SettingsRow
          title={gt("Default provider")}
          control={
            <SettingsSelectControl
              value={
                settings.disabledProviders.includes(settings.defaultProvider)
                  ? null
                  : settings.defaultProvider
              }
              disabled={enabledProviderSelectOptions.length === 0}
              onValueChange={(value) => {
                if (!isProviderSelectOption(value) || settings.disabledProviders.includes(value))
                  return;
                updateSettings({ defaultProvider: value });
              }}
              ariaLabel={gt("Default provider")}
              valueContent={
                settings.disabledProviders.includes(settings.defaultProvider) ? (
                  "Choose an enabled provider"
                ) : (
                  <ProviderOptionLabel
                    provider={settings.defaultProvider}
                    label={PROVIDER_DISPLAY_NAMES[settings.defaultProvider]}
                  />
                )
              }
            >
              {enabledProviderSelectOptions.map((provider) => (
                <SelectItem hideIndicator key={provider} value={provider}>
                  <ProviderOptionLabel
                    provider={provider}
                    label={PROVIDER_DISPLAY_NAMES[provider]}
                  />
                </SelectItem>
              ))}
            </SettingsSelectControl>
          }
        />

        <SettingsRow
          title={gt("Where new chats work")}
          control={
            <SettingsSelectControl
              value={settings.defaultThreadEnvMode}
              onValueChange={(value) => {
                if (value !== "local" && value !== "worktree") return;
                updateSettings({
                  defaultThreadEnvMode: value,
                });
              }}
              ariaLabel={gt("Default thread mode")}
              valueContent={settings.defaultThreadEnvMode === "worktree" ? "New worktree" : "Local"}
            >
              <SelectItem hideIndicator value="local">
                <T>Local</T>
              </SelectItem>
              <SelectItem hideIndicator value="worktree">
                <T>New worktree</T>
              </SelectItem>
            </SettingsSelectControl>
          }
        />

        {renderBooleanSettingRow({
          settingKey: "composerPredictionsEnabled",
          title: t("settings.general.composerPrediction.title"),
          ariaLabel: t("settings.general.composerPrediction.aria"),
        })}

        {renderBooleanSettingRow({
          settingKey: "archiveDeletesOrphanedWorktree",
          title: gt("Delete worktree on archive"),
          description: gt("Remove an unused worktree after archiving. The branch stays."),
          ariaLabel: gt("Delete worktree on archive"),
        })}

        {renderBooleanSettingRow({
          settingKey: "anchorSentMessagesToTop",
          title: gt("Move sent messages to top"),
          ariaLabel: gt("Move sent messages to top"),
        })}
        <SettingsRow
          title={gt("Welcome tour")}
          control={
            <Button
              size="xs"
              variant="outline"
              onClick={() => useOnboardingDialogStore.getState().openDialog()}
            >
              <T>Open welcome tour</T>
            </Button>
          }
        />
      </SettingsSection>

      <DesktopTraySettingsSection />

      <SettingsSection title={gt("Sidebar organization")}>
        <SettingsRow
          title={gt("Project order")}
          control={
            <SettingsSelectControl
              value={settings.sidebarProjectSortOrder}
              onValueChange={(value) => {
                if (value !== "updated_at" && value !== "created_at" && value !== "manual") {
                  return;
                }
                updateSettings({ sidebarProjectSortOrder: value });
              }}
              ariaLabel={gt("Project sort order")}
              valueContent={m(SIDEBAR_PROJECT_SORT_ORDER_LABELS[settings.sidebarProjectSortOrder])}
            >
              <SelectItem hideIndicator value="updated_at">
                {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS.updated_at)}
              </SelectItem>
              <SelectItem hideIndicator value="created_at">
                {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS.created_at)}
              </SelectItem>
              <SelectItem hideIndicator value="manual">
                {m(SIDEBAR_PROJECT_SORT_ORDER_LABELS.manual)}
              </SelectItem>
            </SettingsSelectControl>
          }
        />

        <SettingsRow
          title={gt("Thread order")}
          control={
            <SettingsSelectControl
              value={settings.sidebarThreadSortOrder}
              onValueChange={(value) => {
                if (value !== "updated_at" && value !== "created_at") {
                  return;
                }
                updateSettings({ sidebarThreadSortOrder: value });
              }}
              ariaLabel={gt("Thread sort order")}
              valueContent={m(SIDEBAR_THREAD_SORT_ORDER_LABELS[settings.sidebarThreadSortOrder])}
            >
              <SelectItem hideIndicator value="updated_at">
                {m(SIDEBAR_THREAD_SORT_ORDER_LABELS.updated_at)}
              </SelectItem>
              <SelectItem hideIndicator value="created_at">
                {m(SIDEBAR_THREAD_SORT_ORDER_LABELS.created_at)}
              </SelectItem>
            </SettingsSelectControl>
          }
        />

        {renderBooleanSettingRow({
          settingKey: "sidebarThreadAttentionFirst",
          title: gt("Working and unread on top"),
          ariaLabel: gt("Move working and unread threads to the top of the sidebar"),
        })}
      </SettingsSection>

      <SettingsSection title={gt("Sidebar sections")}>
        {renderBooleanSettingRow({
          settingKey: "showChatsSection",
          title: gt("Chats"),
          ariaLabel: gt("Show the Chats section in the sidebar"),
        })}

        {renderBooleanSettingRow({
          settingKey: "showAutomationRunThreads",
          title: gt("Automation runs"),
          ariaLabel: gt("Show automation run threads in the sidebar"),
        })}
      </SettingsSection>

      <div id={SETTINGS_TARGETS.environmentPanel}>
        <SettingsSection title={gt("Environment panel")}>
          {renderBooleanSettingRow({
            settingKey: "environmentPanelDefaultOpen",
            title: gt("Open by default"),
            ariaLabel: gt("Open by default"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentSubagents",
            title: gt("Show subagents"),
            ariaLabel: gt("Show subagents"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentUsage",
            title: gt("Show usage"),
            ariaLabel: gt("Show usage"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentRepository",
            title: gt("Show GitHub link"),
            ariaLabel: gt("Show GitHub link"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentPullRequest",
            title: gt("Show code review"),
            ariaLabel: gt("Show code review"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentEditor",
            title: gt("Show Open in editor"),
            ariaLabel: gt("Show Open in editor"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentRecap",
            title: gt("Show chat summary"),
            ariaLabel: gt("Show chat summary"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentPinned",
            title: gt("Show pinned messages"),
            ariaLabel: gt("Show pinned messages"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentInstructions",
            title: gt("Show project instructions"),
            ariaLabel: gt("Show project instructions"),
          })}

          {renderBooleanSettingRow({
            settingKey: "showEnvironmentNotepad",
            title: gt("Show notepad"),
            ariaLabel: gt("Show notepad"),
          })}
        </SettingsSection>
      </div>

      <GitWritingStyleSection
        settings={settings}
        updateSettings={updateSettings}
        resetEpoch={resetEpoch}
      />

      <AgentFeedbackSettingsSection />
      <ErrorReportsSettingsSection
        checked={settings.errorReportsEnabled}
        isDefault={settings.errorReportsEnabled === defaults.errorReportsEnabled}
        defaultValue={defaults.errorReportsEnabled}
        onChange={(errorReportsEnabled) => updateSettings({ errorReportsEnabled })}
      />
      <AboutSettingsSection />
    </div>
  );

  const renderAppearancePanel = () => (
    <div className="space-y-6">
      <SettingsSectionShell title={gt("Theme")}>
        {/* The mode picker is the one settings control that sits directly on the page
            instead of inside a card — the mockups are the whole UI, so boxing them in
            a card reads as chrome around chrome. The anchor keeps search deep-links
            (`?target=setting-theme`) working without the SettingsRow. */}
        <div id={settingRowAnchorId("Theme")} className="scroll-mt-24 pb-1.5">
          <ThemeModePicker
            value={theme}
            onValueChange={setTheme}
            ariaLabel={gt("Theme preference")}
          />
        </div>

        {/* One set of controls: the theme in use. Switch 浅色 / 深色 above to edit the other. */}
        <ThemePackEditor key={resolvedTheme} variant={resolvedTheme} isActive={true} mode={theme} />
      </SettingsSectionShell>

      {isElectron ? (
        <SettingsSection title={gt("App")}>
          <SettingsRow
            title={gt("App icon")}
            control={
              <AppIconPicker
                platform={platform}
                value={settings.desktopAppIcon}
                onValueChange={async (desktopAppIcon) => {
                  if (desktopAppIcon !== settings.desktopAppIcon) {
                    updateSettings({ desktopAppIcon });
                  }
                  await window.desktopBridge?.setAppIcon(desktopAppIcon);
                }}
              />
            }
          />
          {supportsCustomTitleBarSetting ? (
            <SettingsRow
              title={gt("Use custom title bar")}
              status={customTitleBarRestartRequired ? m(msg("Restart required")) : undefined}
              control={
                <div className="flex items-center gap-2">
                  {customTitleBarRestartRequired ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void window.desktopBridge?.customTitleBar?.relaunch();
                      }}
                    >
                      <T>Restart</T>
                    </Button>
                  ) : null}
                  <Switch
                    checked={settings.useCustomTitleBar}
                    onCheckedChange={(checked) => {
                      void applyCustomTitleBarPreference(Boolean(checked));
                    }}
                    aria-label={gt("Use custom title bar")}
                  />
                </div>
              }
            />
          ) : null}
        </SettingsSection>
      ) : null}

      <SettingsSection title={gt("Typography and spacing")}>
        <SettingsRow
          title={gt("UI density")}
          control={
            <SettingsSegmentedControl
              value={settings.uiDensity}
              onValueChange={(value) => {
                if (!isUiDensity(value)) {
                  return;
                }
                updateSettings({ uiDensity: value });
              }}
              ariaLabel={gt("UI density")}
              options={UI_DENSITY_OPTIONS}
            />
          }
        />

        <SettingsRow
          title={gt("Chat width")}
          control={
            <SettingsSegmentedControl
              value={settings.chatWidth}
              onValueChange={(value) => {
                if (!isChatWidthMode(value)) {
                  return;
                }
                updateSettings({ chatWidth: value });
              }}
              ariaLabel={gt("Chat width")}
              options={CHAT_WIDTH_OPTIONS}
            />
          }
        />

        <SettingsRow
          title={gt("Base font size")}
          control={
            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
              <Input
                type="number"
                size="sm"
                min={MIN_CHAT_FONT_SIZE_PX}
                max={MAX_CHAT_FONT_SIZE_PX}
                step={1}
                inputMode="numeric"
                variant="soft"
                className="w-full text-right sm:w-20"
                value={String(settings.chatFontSizePx)}
                onChange={(event) => {
                  const nextValue = event.target.value.trim();
                  if (nextValue.length === 0) return;
                  updateSettings({
                    chatFontSizePx: normalizeChatFontSizePx(Number(nextValue)),
                  });
                }}
                aria-label={gt("Base font size in pixels")}
              />
              <span className="text-ui leading-snug text-muted-foreground">px</span>
            </div>
          }
        />

        <SettingsRow
          title={gt("Terminal font size")}
          control={
            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
              <Input
                type="number"
                size="sm"
                min={MIN_TERMINAL_FONT_SIZE_PX}
                max={MAX_TERMINAL_FONT_SIZE_PX}
                step={1}
                inputMode="numeric"
                variant="soft"
                className="w-full text-right sm:w-20"
                value={String(settings.terminalFontSizePx)}
                onChange={(event) => {
                  const nextValue = event.target.value.trim();
                  if (nextValue.length === 0) return;
                  updateSettings({
                    terminalFontSizePx: normalizeTerminalFontSizePx(Number(nextValue)),
                  });
                }}
                aria-label={gt("Terminal font size in pixels")}
              />
              <span className="text-ui leading-snug text-muted-foreground">px</span>
            </div>
          }
        />

        <SettingsRow
          title={gt("Terminal font")}
          control={
            <SettingsSelectControl
              value={terminalFontValue}
              onValueChange={(value) =>
                updateSettings({
                  // The default face is stored as empty, so picking it again leaves the row clean.
                  terminalFontFamily:
                    value === DEFAULT_TERMINAL_FONT_NAME ? "" : normalizeTerminalFontFamily(value),
                })
              }
              ariaLabel={gt("Terminal font")}
              triggerClassName="w-full sm:w-56"
              valueContent={terminalFontValue}
            >
              {terminalFontOptions.map((font) => (
                <SelectItem hideIndicator key={font} value={font}>
                  {font}
                </SelectItem>
              ))}
            </SettingsSelectControl>
          }
        />

        {shouldShowFontSmoothing
          ? renderBooleanSettingRow({
              settingKey: "enableNativeFontSmoothing",
              title: gt("Font smoothing"),
              description: gt("Lighter, crisper text."),
              ariaLabel: gt("Enable font smoothing"),
            })
          : null}
      </SettingsSection>

      <SettingsSection title={gt("Time and reading")}>
        <SettingsRow
          title={gt("Time format")}
          control={
            <SettingsSelectControl
              value={settings.timestampFormat}
              onValueChange={(value) => {
                if (value !== "locale" && value !== "12-hour" && value !== "24-hour") {
                  return;
                }
                updateSettings({
                  timestampFormat: value,
                });
              }}
              ariaLabel={gt("Timestamp format")}
              triggerClassName="w-full sm:w-40"
              valueContent={m(TIMESTAMP_FORMAT_LABELS[settings.timestampFormat])}
            >
              <SelectItem hideIndicator value="locale">
                {m(TIMESTAMP_FORMAT_LABELS.locale)}
              </SelectItem>
              <SelectItem hideIndicator value="12-hour">
                {m(TIMESTAMP_FORMAT_LABELS["12-hour"])}
              </SelectItem>
              <SelectItem hideIndicator value="24-hour">
                {m(TIMESTAMP_FORMAT_LABELS["24-hour"])}
              </SelectItem>
            </SettingsSelectControl>
          }
        />
      </SettingsSection>
    </div>
  );

  const renderBehaviorPanel = () => (
    <div className="space-y-6">
      <SettingsSection title={gt("Conversation")}>
        <SettingsRow
          title={t("settings.behavior.followUp.title")}
          control={
            <SettingsSegmentedControl
              value={settings.followUpBehavior}
              onValueChange={(value) => updateSettings({ followUpBehavior: value })}
              ariaLabel={t("settings.behavior.followUp.aria")}
              options={FOLLOW_UP_BEHAVIOR_OPTIONS.map(({ labelKey, value }) => ({
                label: t(labelKey),
                value,
              }))}
            />
          }
        />

        <SettingsRow
          title={gt("Side chat expiry")}
          control={
            <SettingsSegmentedControl
              value={settings.sidechatExpiry}
              onValueChange={(value) => updateSettings({ sidechatExpiry: value })}
              ariaLabel={gt("Side chat expiry")}
              options={SIDECHAT_EXPIRY_OPTIONS}
            />
          }
        />

        <SettingsRow
          title={gt("Enter while dictating")}
          control={
            <SettingsSegmentedControl
              value={settings.voiceEnterBehavior}
              onValueChange={(value) => updateSettings({ voiceEnterBehavior: value })}
              ariaLabel={gt("Enter while dictating")}
              options={VOICE_ENTER_BEHAVIOR_OPTIONS}
            />
          }
        />

        {renderBooleanSettingRow({
          settingKey: "enableAssistantStreaming",
          title: gt("Assistant output"),
          ariaLabel: gt("Stream assistant messages"),
        })}

        {renderBooleanSettingRow({
          settingKey: "collapseFinishedTurns",
          title: gt("Fold finished turns"),
          ariaLabel: gt("Fold finished turns"),
        })}

        {renderBooleanSettingRow({
          settingKey: "composerEffortSlider",
          title: gt("Effort slider"),
          ariaLabel: gt("Show effort slider in the composer"),
        })}

        {renderBooleanSettingRow({
          settingKey: "showRateLimitWarnings",
          title: gt("Rate limit warnings"),
          ariaLabel: gt("Show rate limit warnings"),
        })}

        {isAudioLevelAvailable() ? (
          <SettingsRow
            title={gt("Message trail sound")}
            control={
              <SettingsSegmentedControl
                value={settings.messageTrailAudioSource}
                onValueChange={(value) => updateSettings({ messageTrailAudioSource: value })}
                ariaLabel={gt("Message trail sound")}
                options={MESSAGE_TRAIL_AUDIO_SOURCE_OPTIONS}
              />
            }
          />
        ) : null}

        {isAudioLevelAvailable() &&
        (settings.messageTrailAudioSource === "microphone" ||
          settings.messageTrailAudioSource === "both") ? (
          <MessageTrailMicrophoneRow
            value={settings.messageTrailMicrophoneId}
            onChange={(messageTrailMicrophoneId) => updateSettings({ messageTrailMicrophoneId })}
          />
        ) : null}

        {/* The device pane mirrors the iOS Simulator, which only runs on a Mac. */}
        {isElectron && isMacPlatform(platform)
          ? renderBooleanSettingRow({
              settingKey: "autoOpenDevicePane",
              title: gt("Automatically open simulator"),
              ariaLabel: gt("Automatically open simulator"),
            })
          : null}
      </SettingsSection>

      <KeepAwakeSettingsSection
        state={keepAwake}
        mode={settings.keepAwakeMode}
        defaultMode={defaults.keepAwakeMode}
        onSelectMode={(keepAwakeMode) => updateSettings({ keepAwakeMode })}
      />

      <SettingsSection title={gt("Code review")}>
        <SettingsRow
          title={gt("Show changes")}
          control={
            <SettingsSegmentedControl
              value={defaultDiffRenderMode}
              onValueChange={setDefaultDiffRenderMode}
              ariaLabel={gt("Show changes")}
              options={
                [
                  { value: "stacked", label: gt("One column") },
                  { value: "split", label: gt("Side by side") },
                ] satisfies ReadonlyArray<{ value: DiffRenderMode; label: string }>
              }
            />
          }
        />
        <SettingsRow
          title={gt("Open GitHub links")}
          control={
            <SettingsSelectControl
              value={settings.githubLinkOpenTarget}
              onValueChange={(value) => {
                if (value !== "app" && value !== "browser" && value !== "external") {
                  return;
                }
                updateSettings({
                  githubLinkOpenTarget: value,
                });
              }}
              ariaLabel={gt("Open GitHub links")}
              triggerClassName="w-full sm:w-40"
              valueContent={m(GITHUB_LINK_OPEN_TARGET_LABELS[settings.githubLinkOpenTarget])}
            >
              <SelectItem hideIndicator value="app">
                {m(GITHUB_LINK_OPEN_TARGET_LABELS.app)}
              </SelectItem>
              <SelectItem hideIndicator value="browser">
                {m(GITHUB_LINK_OPEN_TARGET_LABELS.browser)}
              </SelectItem>
              <SelectItem hideIndicator value="external">
                {m(GITHUB_LINK_OPEN_TARGET_LABELS.external)}
              </SelectItem>
            </SettingsSelectControl>
          }
        />

        {renderBooleanSettingRow({
          settingKey: "showPullRequestDiffColors",
          title: t("settings.behavior.pullRequestDiffColors.title"),
          ariaLabel: t("settings.behavior.pullRequestDiffColors.aria"),
        })}

        {renderBooleanSettingRow({
          settingKey: "githubInboxIncludeUpstreams",
          title: gt("Also show the original project"),
          ariaLabel: gt("Also show the original project"),
        })}

        {renderBooleanSettingRow({
          settingKey: "diffWordWrap",
          title: gt("Wrap long lines in changes"),
          ariaLabel: gt("Wrap long lines in changes"),
        })}
      </SettingsSection>

      <SettingsSection title={gt("Safety confirmations")}>
        {renderBooleanSettingRow({
          settingKey: "confirmThreadDelete",
          title: gt("Delete confirmation"),
          ariaLabel: gt("Confirm thread deletion"),
        })}

        {renderBooleanSettingRow({
          settingKey: "confirmThreadArchive",
          title: gt("Archive confirmation"),
          ariaLabel: gt("Confirm thread archive"),
        })}

        {renderBooleanSettingRow({
          settingKey: "confirmTerminalTabClose",
          title: gt("Terminal close confirmation"),
          description: gt("Closing a tab clears its history."),
          ariaLabel: gt("Confirm terminal tab close"),
        })}
      </SettingsSection>
    </div>
  );

  const renderRouteOwnedPanel = () => {
    switch (activeSection) {
      case "general":
        return renderGeneralPanel();
      case "import":
        return <ImportSettingsPanel />;
      case "appearance":
        return renderAppearancePanel();
      case "behavior":
        return renderBehaviorPanel();
      case "shortcuts":
        return (
          <div className="space-y-6">
            <KeyboardShortcutsSettingsPanel />
            <KeybindingsFileRow />
          </div>
        );
      case "plugins":
        return (
          <PluginLibrary
            embeddedInSettings
            settingsTab={location.pluginTab ?? "plugins"}
            onSettingsTabChange={(tab) => onNavigate({ section: "plugins", pluginTab: tab })}
          />
        );
      case "history":
        return <ComputerHistorySettingsPanel />;

      case "voice":
        return <RealtimeVoiceSettingsPanel />;
      case "profile":
        return <ProfileSettingsPanel />;
      case "account":
        return <AccountSettingsPanel accountView={location.accountView} onNavigate={onNavigate} />;
      case "developer":
        return <DeveloperSettingsPanel onNavigate={onNavigate} />;
      case "usage":
        return <UsageSettingsPanel />;
      default:
        return null;
    }
  };

  const pageTitle = t(settingsSectionTranslationKeys(activeSection).label);
  // Pages that draw their own header (Profile's hero, Plugins' title with its actions).
  const pageOwnsHeader = activeSection === "plugins" || activeSection === "providers";
  const pageHasNoDefaults =
    activeSection === "profile" ||
    activeSection === "account" ||
    activeSection === "developer" ||
    activeSection === "connections" ||
    activeSection === "computer-use" ||
    activeSection === "archived" ||
    activeSection === "worktrees" ||
    activeSection === "usage" ||
    activeSection === "import" ||
    activeSection === "history";

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        ref={pageScrollRef}
        className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
        data-testid="settings-page-scroll"
      >
        <div
          className={cn(
            "mx-auto w-full",
            activeSection === "plugins"
              ? "pb-12"
              : "max-w-[46rem] px-8 pt-7 pb-12 @max-[40rem]/settings:px-5",
          )}
          data-settings-section={activeSection}
        >
          {!pageOwnsHeader ? (
            <PageHeader
              className="mb-7 py-0"
              title={pageTitle}
              actions={
                activeSection === "shortcuts" ? (
                  <KeyboardShortcutsResetButton />
                ) : pageHasNoDefaults ? null : (
                  <SettingsRestoreDefaultsButton
                    disabled={changedSettingLabels.length === 0}
                    onClick={() => void restoreDefaults()}
                  />
                )
              }
            />
          ) : null}

          {renderRouteOwnedPanel()}
          {/* These workflow owners stay mounted while the dialog is open so drafts, request
              guards, and pending mutations survive page switches; inactive panels render no DOM. */}
          <div className="contents">
            <NotificationsSettingsPanel
              active={activeSection === "notifications"}
              settings={settings}
              defaults={defaults}
              updateSettings={updateSettings}
            />
            <AppSnapSettingsPanel
              active={activeSection === "appsnap"}
              settings={settings}
              defaults={defaults}
              updateSettings={updateSettings}
            />
            <ComputerSettingsPanel
              active={activeSection === "computer-use"}
              settings={settings}
              defaults={defaults}
              updateSettings={updateSettings}
            />
            <ConnectionsSettingsPanel
              active={activeSection === "connections"}
              tab={connectionTab}
              onTabChange={selectConnectionTab}
            />
            <WorktreesSettingsPanel active={activeSection === "worktrees"} />
            <ArchivedSettingsPanel active={activeSection === "archived"} />
            <ProvidersSettingsPanel
              active={activeSection === "providers"}
              providerTarget={settingsProviderTarget}
              target={settingsTarget}
              settings={settings}
              defaults={defaults}
              updateSettings={updateSettings}
              updateSettingsAndWait={updateSettingsAndWait}
              resetEpoch={resetEpoch}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export function providerDocLabelKey(label: string): TranslationKey {
  if (label === "Install") {
    return "settings.providers.docs.install";
  }
  if (label === "Update") {
    return "settings.providers.docs.update";
  }
  if (label === "Config") {
    return "settings.providers.docs.config";
  }
  if (label === "Headless") {
    return "settings.providers.docs.headless";
  }
  if (label === "Reference") {
    return "settings.providers.docs.reference";
  }
  if (label === "Hooks") {
    return "settings.providers.docs.hooks";
  }
  return "settings.providers.docs.title";
}
