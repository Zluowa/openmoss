import {
  parseDesktopStartupBackgrounds,
  readDesktopStartupBackground,
  readDesktopThemePreference,
  writeDesktopThemePreference,
} from "./desktopThemePreference";
import { showDiagnosticStartupDialog } from "./startupDiagnosticDialog";
import { createBundledMossCanvas, resolveBundledMossCanvasRoot } from "./mossCanvasRuntime";
import {
  type AgentRuntimeDownloads,
  type AgentRuntimeDownloadState,
  createAgentRuntimeDownloads,
  loadAgentRuntimePins,
} from "./agentRuntimeDownloads";
import { notifyBackendAgentRuntimeReady } from "./agentRuntimeNotice";
import { defaultAgentRuntimeStoreRoot } from "@moss/shared/agentRuntimeStore";
import { MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY } from "@moss/shared/codexRuntime";
import { ensureDownloadDirectories } from "./downloadDirectories";
import { BackendIssueDetector } from "./backendIssueDetector";
import { CuaDriverHost, sweepOrphanedCuaDriversInBackground } from "./cuaDriverHost";
import {
  backendCompileCacheEnv,
  pruneBackendCompileCaches,
  resolveBackendCompileCacheDir,
} from "./backendCompileCache";
import { createLinuxCuaDriverHost } from "./linuxCuaDriverHost";
import { LinuxEscapeKillSwitchMonitor, linuxEscapeSession } from "./linuxEscapeKillSwitchMonitor";
import { ComputerFrameTap } from "./computerFrameTap";
import { ComputerShield } from "./computerShield";
import { registerComputerDesktopLifecycle } from "./computerDesktopLifecycle";
import { COMPUTER_PERMISSION_KINDS } from "@moss/shared/computerGrants";
import { MODEL_SCREEN_IMAGE_MAX_DIMENSION } from "@moss/shared/modelImageBudget";

// FILE: main.ts
// Purpose: Starts the Electron shell, backend process, native menus, IPC bridges, and updater.
// Layer: Desktop main process
// Depends on: Electron, backend startup helpers, browser manager, and update runtime.

import * as ChildProcess from "node:child_process";
import * as Crypto from "node:crypto";
import * as FS from "node:fs";
import * as OS from "node:os";
import * as Path from "node:path";
// Electron-only builtin that sees app.asar as a real file instead of a virtual
// directory — required to stat the archive itself for swap detection.
import * as OriginalFS from "original-fs";

import {
  app,
  BrowserWindow,
  clipboard,
  crashReporter,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  Notification,
  nativeImage,
  nativeTheme,
  protocol,
  powerMonitor,
  screen,
  session,
  shell,
  safeStorage,
  systemPreferences,
  Tray,
} from "electron";
import { configureElectronNetwork } from "betterwright/electron";
import type {
  BrowserWindowConstructorOptions,
  FileFilter,
  IpcMainEvent,
  MenuItemConstructorOptions,
  MessageBoxOptions,
  WebFrameMain,
} from "electron";
import * as Effect from "effect/Effect";
import type {
  DesktopAppIcon,
  DesktopBackendStartupFailure,
  DesktopBehaviorState,
  DesktopDockIconPreference,
  DesktopPhoneAccessState,
  DesktopPluginDeepLinkAudit,
  DesktopRealtimeVoiceOverlayCommand,
  DesktopRealtimeVoiceOverlayHandoff,
  DesktopTheme,
  ContextMenuIconKey,
  ContextMenuShortcutKey,
  DesktopUpdateActionResult,
  DesktopPreviewChannelState,
  DesktopUpdateState,
} from "@moss/contracts";
import {
  autoUpdater,
  BaseUpdater,
  CancellationToken,
  type UpdateDownloadedEvent,
} from "electron-updater";

import { isKeyboardShortcutsHelpChord } from "@moss/shared/browserShortcuts";
import { getMacTrafficLightPosition } from "@moss/shared/desktopChrome";
import { DEVICE_HELPER_SOURCE_DIR_ENV } from "@moss/shared/deviceHelperCache";
import {
  desktopUpdateChannel,
  MOSS_SOURCE_DESKTOP_BUILD_MARKER,
  MOSS_DESKTOP_SMOKE_USER_DATA_ENV,
  MOSS_DESKTOP_BUNDLE_ID_ENV,
  canOverrideDesktopSmokeUserData,
  resolveMossDesktopRuntimeFlavor,
  mossDesktopIdentity,
} from "@moss/shared/desktopIdentity";
import { decodeNativeOutput } from "@moss/shared/platformEncoding";
import { CUA_HOST_SOCKET_ENV, cuaRequest, type CuaReply } from "@moss/shared/cuaDriverProtocol";
import { resolveMossDownloadChannel } from "@moss/shared/mossDownloadChannel";
import {
  MOSS_PRODUCTION_PUBLIC_CONFIG_FILE,
  splitMossServiceUrlList,
  type MossProductionPublicConfig,
} from "@moss/shared/mossProductionPublicConfig";
import { MOSS_ERROR_REPORTS_ENABLED_ENV } from "@moss/shared/observability";
import { NetService } from "@moss/shared/Net";
import { applyShellEnvironmentHydrationMarker } from "@moss/shared/shell";
import { readAppFileIconDataUrl } from "./appFileIcon";
import { createWindowsAppMetadataResolver } from "./windowsAppMetadata";
import { RotatingFileSink } from "@moss/shared/logging";
import {
  MIGRATION_DIVERGENCE_CONSENT_ENV,
  MIGRATION_RUNTIME_SOURCE_DIGEST_ENV,
  type MigrationRuntimeIdentityMismatch,
  type MigrationSchemaTooNewStartupBlock,
} from "@moss/shared/migrationRecovery";
import {
  ensureStaticSnapshot,
  findAsarArchivePath,
  pruneStaticSnapshotCache,
} from "@moss/shared/staticSnapshot";
import { isBackendReadinessAborted, waitForHttpReady } from "./backendReadiness";
import {
  PHONE_ACCESS_RESOLUTION_OFF,
  parsePhoneAccessRequest,
  phoneAccessBackendEnv,
  readPhoneAccessPreference,
  resolvePhoneAccessEndpoint,
  resolvePhoneAccessState,
  writePhoneAccessPreference,
  type PhoneAccessResolution,
} from "./phoneAccess";
import { resolveBackendNodeArgs, withBackendEnvProxyOptIn } from "./backendNodeOptions";
import { canonicalFilesystemHelperBackendEnv } from "./canonicalFilesystemHelperRuntime";
import { windowsJobLauncherBackendEnv } from "./windowsJobLauncherRuntime";
import {
  keepSelfReportWindowOffscreen,
  registerSelfReportIpc,
  resolveSelfReportPolicy,
  resolveSelfReportWindowPlacement,
  SELF_REPORT_PRELOAD_ARGUMENT,
} from "./selfReport";
import {
  isBackendStartupReadyResponse,
  monitorBackendStartupHealth,
  waitForBackendStartupReady,
} from "./backendStartupReadiness";
import {
  retainLiveBackendAfterShutdownFailure,
  requireWindowsBackendExit,
  runAfterDesktopShutdown,
  shouldDeferDesktopWindowClose,
  startDesktopBackendShutdownRequest,
  stopPosixBackendAndWait,
  stopWindowsBackendAndWait,
} from "./backendShutdown";
import { raiseDesktopExitPriority } from "./desktopExitPriority";
import {
  bundleSignatureFromStats,
  isBundleStable,
  isBundleSwapped,
  isWatchableBundlePath,
  type BundleSignature,
} from "./bundleSwapDetection";
import { DesktopBetaChannel, readBetaImportResult, resolveBetaHomeDir } from "./betaChannel";
import type { ExpectedTeamId } from "./betaInstaller";
import {
  BetaDiagnostics,
  readLogTail,
  resolveBetaDiagnosticsEndpoint,
  type BetaDiagnosticsEventName,
} from "./betaDiagnostics";
import { attachBetaRendererDiagnostics } from "./betaRendererDiagnostics";
import { showDesktopConfirmDialog } from "./confirmDialog";
import { DesktopPageAppsManager } from "./pageApps/manager";
import {
  applyPageAppPermissionsPolicyHeaders,
  shouldStandInForQuit,
} from "./pageApps/windowManager";
import { DesktopUiLocalePersistenceCoordinator } from "./desktopUiLocalePersistence";
import {
  buildContextMenuTemplate,
  createContextMenuOneShotResolver,
  normalizeContextMenuItems,
} from "./contextMenu";
import {
  desktopAppIconFromDockPreference,
  desktopAppIconResourceName,
  isDesktopAppIcon,
  readDesktopAppIconPreference,
  shouldUpdateDesktopAppIcon,
  usesMacBundleAppIcon,
  writeDesktopAppIconPreference,
} from "./desktopAppIcon";
import { createDesktopNotificationRetainer } from "./notificationRetention";
import {
  applyWindowsTaskbarIcon,
  collectWindowsShortcutPaths,
  nextWindowsShellIconCacheKey,
  resolveWindowsShellIconCacheDirectory,
  syncWindowsShortcutIcons,
  windowsShellIconContentKey,
  windowsShellIconCachePath,
} from "./windowsTaskbarIcon";
import {
  applyWindowsShellAppUserModel,
  ensureWindowsShellAppUserModelHelper,
  nativeWindowHandleToHwnd,
} from "./windowsShellAppUserModel";
import { createExclusiveApplyQueue } from "./exclusiveApplyQueue";
import { extractIcoPngImages, toWindowsShellIco } from "./windowsShellIco";
import {
  makeUpdateInstallPreparationCoordinator,
  type UpdateInstallPreparationAttempt,
} from "./updateInstallPreparation";
import {
  makeDeferredDesktopQuitIntentCoordinator,
  settleDeferredDesktopQuitAfterUpdaterFailure,
} from "./desktopQuitIntent";
import {
  makeRunningChatsQuitGuard,
  quitConfirmationPresentationForPlatform,
  shouldPromptForRunningChatsBeforeQuit,
} from "./runningChatsQuitGuard";
import {
  isCloseToTraySupported,
  readDesktopPreferences,
  readLoginItemState,
  resolveDesktopPreferencesPath,
  updateDesktopPreferences,
  writeLoginItemEnabled,
  type DesktopPreferences,
} from "./desktopPreferences";
import {
  createDesktopTrayController,
  normalizeTrayRunningTaskCount,
  resolveDesktopTrayIcon,
  shouldHideWindowToTrayOnClose,
  type DesktopTrayController,
} from "./desktopTray";
import { registerDesktopTerminationSignalHandlers } from "./processTerminationSignals";
import {
  hasVerifiedDesktopMigrationRestore,
  hasPendingDesktopMigrationRecovery,
  invalidMigrationStartupRecoveryChoices,
  requiresDesktopMigrationRecovery,
  recoverDesktopMigrationIfRequired,
  resolveDesktopMigrationRecoveryPaths,
  resolveDesktopMigrationRestoreCandidate,
  restoreDesktopMigrationBackup,
  type DesktopMigrationRecoveryDecision,
  type DesktopMigrationRecoveryOutcome,
  type DesktopMigrationRecoveryPaths,
} from "./desktopMigrationRecovery";
import {
  LSREGISTER_PATH,
  parseLastLaunchVersion,
  resolveLaunchVersionRecordPath,
  resolveMacAppBundlePath,
  serializeLaunchVersionRecord,
  shouldRefreshIconCache,
} from "./macIconCacheRefresh";
import { persistMacAppIcon } from "./macAppIcon";
import {
  MAC_WINDOW_VIBRANCY,
  createWindowMaterialApplier,
  parseDesktopWindowMaterial,
  type WindowMaterialAddon,
} from "./windowMaterial";
import { collectMacUpdateDiagnostics } from "./macUpdateDiagnostics";
import {
  applyMacUpdateNoticeResult,
  fetchMacUpdateNotice,
  MOSS_DOWNLOAD_PAGE_URL,
  resolveDesktopUpdateDelivery,
} from "./macUpdateNotice";
import { BackendLinkDropLog } from "./backendLinkDropLog";
import { createRendererStorageFlusher } from "./rendererStorageFlush";
import { openInitialBackendWindow } from "./initialBackendWindowOpen";
import {
  handleDesktopSecondInstance,
  isBackgroundDesktopLaunch,
  showDesktopQuitConfirmationWindow,
  showDesktopStartupWindow,
} from "./desktopStartupPolicy";
import {
  shouldAllowMediaPermissionCheck,
  shouldAllowMediaPermissionRequest,
} from "./mediaPermissions";
import { isClipboardWritePermission, writeMainWindowThreadId } from "./clipboardPermissions";
import { createRealtimeVoiceMediaRequestPolicy } from "./realtimeVoiceMediaRequestPolicy";
import {
  installResumableUpdateDownloader,
  type ResumableDownloaderTarget,
} from "./resumableUpdateDownload";
import { hardenElectronUpdater } from "./electronUpdaterSecurity";
import {
  describeUpdateFeed,
  isUpdateIntegrityFailure,
  readAccessLaneFromSettingsFile,
  resolveDesktopUpdateFeeds,
  resolveDesktopUpdateMirrors,
  resolveMirrorManualDownloadUrl,
  UpdateFeedRouter,
} from "./updateFeedRouter";
import { ServerListeningDetector } from "./serverListeningDetector";
import { BackendStartupBlockDetector, type BackendStartupBlock } from "./backendStartupBlock";
import {
  databaseLockedStartupFailure,
  STARTUP_BLOCK_RENDERER_WAIT_MS,
  waitForStartupFailureRenderer,
} from "./backendStartupBlockPresentation";
import {
  BACKEND_MAX_CONSECUTIVE_START_FAILURES,
  BackendOutputTailDetector,
  BackendSupervisionPolicy,
  backendExitLogDetail,
  formatBackendStartupFailureDetails,
  summarizeBackendFailureOutput,
} from "./backendSupervisionPolicy";
import { captureBackendProcessOutput } from "./backendProcessOutput";
import { syncShellEnvironment } from "./syncShellEnvironment";
import {
  embeddedDesktopMigrationRuntimeSourceDigest,
  inspectDesktopMigrationRuntimeIdentity,
} from "./migrationBundleIdentity";
import { MigrationConsentHandoff } from "./migrationConsentHandoff";
import {
  RENDERER_MAX_AUTOMATIC_RELOADS,
  RendererCrashPolicy,
  type RendererCrashResponse,
} from "./rendererCrashRecovery";
import {
  type DownloadProgressSample,
  getAutoUpdateDisabledReason,
  getDownloadStallTimeoutMessage,
  hasDownloadProgressAdvanced,
  isExpectedStalledDownloadCancellationError,
  isUpdateVersionAllowedForFlavor,
  isUpdateVersionNewer,
  shouldBroadcastDownloadProgress,
  shouldCheckForUpdatesOnForeground,
} from "./updateState";
import {
  registerDesktopVoiceTranscriptionHandler,
  requestDesktopBackendVoiceTranscription,
} from "./voiceTranscription";
import { isMossGoogleOAuthExternalUrl } from "./mossGoogleOAuthExternalUrl";
import { MOSS_SUPABASE_GOOGLE_AUTH_ENV_KEYS } from "@moss/shared/supabaseMossAuth";
import { createMossGoogleLoopbackManager } from "./mossGoogleLoopback";
import {
  readDesktopErrorReportsPreference,
  writeDesktopErrorReportsPreference,
} from "./observability/desktopSentryEnv";
import {
  captureSentryException,
  DESKTOP_SENTRY_BACKEND_ENV,
  desktopErrorReportsEnabled,
  flushSentry,
  setDesktopErrorReportsEnabled,
} from "./observability/sentry";
import {
  applyDesktopPhysicalZoomAction,
  DEFAULT_DESKTOP_MENU_ACCELERATORS,
  type DesktopMenuAccelerators,
  resolveDesktopMenuAccelerator,
  resolveDesktopPhysicalZoomAction,
  resolveDesktopZoomShortcutAction,
  resolveKeyboardShortcutsMenuAccelerator,
  resolveReportedMenuAccelerators,
  sameDesktopMenuAccelerators,
  shouldUseNativeZoomMenuRoles,
} from "./menuShortcuts";
import {
  createInitialDesktopUpdateState,
  reduceDesktopUpdateStateOnCheckFailure,
  reduceDesktopUpdateStateOnCheckStart,
  reduceDesktopUpdateStateOnDownloadComplete,
  reduceDesktopUpdateStateOnDownloadFailure,
  reduceDesktopUpdateStateOnDownloadProgress,
  reduceDesktopUpdateStateOnDownloadStart,
  reduceDesktopUpdateStateOnInstallFailure,
  reduceDesktopUpdateStateOnInstallRestartFailure,
  reduceDesktopUpdateStateOnInstallStart,
  reduceDesktopUpdateStateOnNoUpdate,
  reduceDesktopUpdateStateOnUpdateAvailable,
} from "./updateMachine";
import {
  desktopText,
  getDesktopLocale,
  isNativeMenuLocale,
  setDesktopLocale,
  translateNativeMenuLabel,
  type LocalizedText,
  type NativeMenuLocale,
} from "./nativeMenuLocalization";
import {
  PendingUpdateCacheClearQueue,
  resolveElectronUpdaterCacheDirName,
  resolveElectronUpdaterLegacyZipPath,
  resolveElectronUpdaterPendingCacheDir,
} from "./updatePendingCache";
import {
  clearInstallMarker,
  createUpdateInstallMarker,
  markInstallHandoffSync,
  readInstallMarker,
  recordInstallMarkerFailureSync,
  resolveInstallMarkerOutcome,
  writeInstallMarker,
  type UpdateInstallHandoffExpectation,
  type UpdateInstallMarker,
} from "./updateInstallMarker";
import {
  fingerprintUpdateArtifact,
  verifyUpdateArtifactIdentity,
  type UpdateArtifactIdentity,
} from "./updateArtifactIdentity";
import { buildGitHubReleasesPageUrl, resolveGitHubUpdateSource } from "./githubUpdateFeed";
import { isArm64HostRunningIntelBuild, resolveDesktopRuntimeInfo } from "./runtimeArch";
import { BROWSER_SESSION_PARTITION, DesktopBrowserManager } from "./browserManager";
import { BrowserSessionRestore } from "./browserAutomation/browserSessionRestore";
import { createCookieSessionBackend } from "./browserAutomation/electronCookieSession";
import { BrowserVault } from "./browserAutomation/browserVault";
import { BrowserVaultCapture } from "./browserAutomation/browserVaultCapture";
import { registerBrowserVaultIpc } from "./browserVaultIpc";
import { registerSafariAccessIpc } from "./safariAccessIpc";
import { showInFileManager } from "./showInFileManager";
import { BrowserCookieImport } from "./browserAutomation/browserCookieImport";
import {
  registerBrowserIpcHandlers,
  sendBrowserAnnotationEvent,
  sendBrowserCopyLink,
  sendBrowserState,
} from "./browserIpc";
import {
  clearBrowserPanelData,
  registerBrowserPanelIpcHandlers,
  sendBrowserBlockedNavigation,
} from "./browserPanelIpc";
import { BrowserPanelPreferenceStore } from "./browserPanelPreferences";
import {
  BrowserHostPipeServer,
  MOSS_BROWSER_HOST_PIPE_PATH,
  resolveBrowserHostPipeBackendEnv,
} from "./browserUsePipeServer";
import { normalizeDesktopWsUrl, resolveDesktopWsUrlFromEnv } from "./desktopWsBridge";
import {
  repairBrowserProfileFromBridgeManifest,
  migrateRetiredBrowserPartitions,
  resolveDesktopAppDataBase,
  resolveDesktopUserDataPath,
} from "./desktopUserDataProfile";
import { handleDesktopStdioError, isBrokenPipeError } from "./desktopProcessErrors";
import { createDesktopStaticProtocolResolver } from "./desktopStaticProtocol";
import {
  buildStaticSnapshotProgressPageUrl,
  createStaticSnapshotProgressTracker,
  type StaticSnapshotProgressWindow,
} from "./staticSnapshotProgress";
import { createCodeUpdateHealthTracker, readCodeUpdateBootHandle } from "./codeUpdateHealth";
import {
  resolveCodeUpdateClientConfig,
  runCodeUpdateCheck,
  type CodeUpdateApplyRequest,
} from "./codeUpdateClient";
import type { CodeUpdateApplyReport } from "@moss/shared/codeUpdate";
import { MOSS_DOWNLOAD_SOURCES, mossDownloadSourceOrder } from "@moss/shared/mossDownloadSources";
import {
  CODE_UPDATE_PREVIEW_MARKER_FILE,
  CODE_UPDATE_PREVIEW_MARKER_ON,
  isCodeUpdatePreviewMarkerOn,
  resolveCodeUpdateStoreDir,
} from "@moss/shared/codeUpdateState";
import {
  readCustomTitleBarPreference,
  resolveDesktopCustomTitleBarState,
  resolveDesktopTitleBarFrameOptions,
  writeCustomTitleBarPreference,
} from "./desktopCustomTitleBar";
import {
  normalizeAgentCursorStylePreference,
  readAgentCursorPreference,
  writeAgentCursorPreference,
} from "./agentCursorPreference";
import {
  buildMossAuthProtocolClientArguments,
  buildMossAuthCallbackRendererUrl,
  isMossAuthProtocolRelayProcess,
  resolveMossAuthCallbackRoute,
  resolveMossAuthCallbackRouteFromArgv,
  shouldRegisterMossAuthCallbackProtocolClient,
} from "./mossAuthDeepLink";
import {
  loadMossProductionPublicConfig,
  mergeMossProductionPublicConfigIntoEnv,
} from "./mossProductionPublicConfig";
import {
  MOSS_BUNDLED_CLAUDE_PATH_ENV_KEY,
  prepareBundledClaudeStartupVersion,
  resolveBundledClaudeBinary,
} from "./bundledClaude";
import {
  MOSS_BUNDLED_CODEX_PATH_ENV_KEY,
  resolveBundledCodexBinary,
  resolveBundledCodexBinaryAsync,
  toBundledCodexBackendEnv,
} from "./bundledCodex";
import {
  readDesktopWindowState,
  resolveVisibleWindowBounds,
  writeDesktopWindowState,
} from "./windowState";
import {
  acknowledgeMossStorageSnapshot,
  readMossStorageSnapshot,
  resolveMossStorageSnapshotPath,
} from "./desktopStorageMigration";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";
import { SshConnectionManager } from "./sshConnections";
import { RemoteComputersManager } from "./remoteComputers";
import {
  openRemoteComputerWorkspace as createRemoteComputerWorkspace,
  type RemoteComputerWorkspaceInput,
} from "./remoteComputerWorkspace";
import { sshWorkspaceTransport } from "./sshWorkspacePolicy";
import { DesktopAppSnapManager } from "./appSnapManager";
import {
  DesktopAppSnapCaptureOverlay,
  shouldShowAppSnapCaptureOverlay,
} from "./appSnapCaptureOverlay";
import { bringMainWindowToFrontForAppSnap } from "./appSnapWindowReturn";
import { notifyBackendComputerEmergencyStop } from "./computerEmergencyStopNotice";
import { EscapeKillSwitchMonitor } from "./escapeKillSwitchMonitor";
import {
  AudioLevelMonitor,
  listAudioInputDevices,
  MAX_MICROPHONE_ID_LENGTH,
} from "./audioLevelMonitor";
import { AUDIO_TRAIL_BETA_FEATURE, isBetaFeatureEnabled } from "@moss/shared/betaFeatures";
import { DesktopRealtimeVoiceShortcutManager } from "./realtimeVoiceShortcut";
import {
  buildDesktopRealtimeVoiceOverlayUrl,
  type DesktopRealtimeVoiceOverlayPlacement,
  type DesktopRealtimeVoiceOverlayPointerDragEvent,
  DesktopRealtimeVoiceOwnerMessageBuffer,
  DesktopRealtimeVoiceOverlayStateModel,
  isDesktopRealtimeVoiceOverlayInteractiveScreenPoint,
  isDesktopRealtimeVoiceOverlayCommandRequestCurrent,
  normalizeDesktopRealtimeVoiceOverlayPointerDragEvent,
  normalizeDesktopRealtimeVoiceOverlayCommandRequest,
  REALTIME_VOICE_OVERLAY_LAYOUT_CHANGED_TYPE,
  REALTIME_VOICE_OVERLAY_ORB_SIZE,
  REALTIME_VOICE_OVERLAY_PLACEMENT,
  REALTIME_VOICE_OVERLAY_PRELOAD_ARGUMENT,
  REALTIME_VOICE_OVERLAY_POINTER_DRAG_IPC_CHANNEL,
  REALTIME_VOICE_OVERLAY_SESSION_PARTITION,
  REALTIME_VOICE_OVERLAY_SIZE,
  resolveDesktopRealtimeVoiceOverlayBounds,
  resolveDesktopRealtimeVoiceOverlayDragLayout,
  resolveDesktopRealtimeVoiceOverlayGeometry,
  resolveDesktopRealtimeVoiceOverlayHandoffPosition,
  resolveDesktopRealtimeVoiceOverlayHandoffStartBounds,
  resolveDesktopRealtimeVoiceOverlayHandoffTargetBounds,
  shouldShowDesktopRealtimeVoiceOverlay,
  shouldThrottleDesktopRealtimeVoiceOwner,
} from "./realtimeVoiceOverlay";
import { hardenBrowserAnnotationWebviewPreferences } from "./browserAnnotations/webviewSecurity";
import { LOCAL_HTML_PREVIEW_SCHEME } from "./localHtmlPreviewProtocol";
import {
  shouldBlockLocalHtmlPreviewFrameNavigation,
  shouldDenyLocalHtmlPreviewWindowOpen,
} from "./localHtmlPreviewFrameGuard";
import { McpAppSandboxRuntime } from "./mcpAppSandbox/runtime";
import {
  APP_SNAP_SETTINGS_PANE_URLS,
  registerAppSnapIpcHandlers,
  sendAppSnapCaptured,
  sendAppSnapError,
  sendAppSnapPermissionGuideState,
  sendAppSnapState,
} from "./appSnapIpc";
import {
  CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS,
  ConnectorOAuthCallbackInbox,
  type ConnectorOAuthCallbackAppEvents,
  type ConnectorOAuthProtocolClient,
  installConnectorOAuthCallbackAppEvents,
  registerConnectorOAuthProtocolClient,
} from "./connectorOAuthCallback";
import {
  MossPluginDeepLinkAckWatchdog,
  MossPluginDeepLinkNavigationQueue,
  installMossPluginDeepLinkAppEvents,
  isDesktopPluginDeepLinkNavigationResult,
  resolveMossPluginDeepLinkRetryDelay,
  type MossPluginDeepLinkAppEvents,
} from "./pluginDeepLink";

const requestedSourceBuildMarker = process.env.MOSS_SOURCE_DESKTOP_BUILD_MARKER;
if (
  requestedSourceBuildMarker !== undefined &&
  requestedSourceBuildMarker !== MOSS_SOURCE_DESKTOP_BUILD_MARKER
) {
  throw new Error("The source desktop launcher and built main are incompatible. Rebuild Moss.");
}

// Capture the real archive identity before any explicit app.asar lookup. Static
// snapshotting and the runtime watcher both use this same generation as their
// baseline, so a replacement during startup cannot silently become "normal."
const startupBundleIdentity = captureStartupBundleIdentity();

// Deliberately still on the pre-`whenReady()` path. On posix it is normally a cache read
// (see `createCachedLoginShellEnvironmentReader`); only a first launch, a changed shell
// startup file, or an aged-out entry pays the ~1s login-shell probe again.
// The reads a few lines below decide where this install's data lives, and two of them
// depend on what this probe brings in: `resolveUserDataPath()` takes the Electron profile
// directory from XDG_CONFIG_HOME on Linux, which the login-shell probe captures, and
// `BASE_DIR` prefers MOSS_HOME, which the Windows registry read hydrates whenever the
// user set it persistently. Resolving either against an unhydrated environment would
// silently relocate an existing user's profile and data directory.
// (The probe also carries PATH, SSH_AUTH_SOCK, HOMEBREW_*, and HTTP(S)/ALL/NO_PROXY
// for later provider spawns. Dock launches otherwise lose the login-shell proxy.
// APPDATA on Windows is inherited from the process env, not hydrated here.)
const shellEnvironmentSync = syncShellEnvironment();

const IPC = DESKTOP_IPC_CHANNELS;
let sshConnectionManager: SshConnectionManager | undefined;
let remoteComputersManager: RemoteComputersManager | undefined;
const sshWorkspaceUrls = new Map<number, string>();
const sshWorkspaceKinds = new Map<number, "ssh" | "paired">();
const mcpAppSandboxRuntime = new McpAppSandboxRuntime({
  // Inter for widget host styles, read from the served web build.
  loadFont: async () => {
    const staticDir = resolveServedStaticRoot()?.dir ?? resolveDesktopStaticDir();
    if (!staticDir) return null;
    return FS.promises.readFile(
      Path.join(staticDir, "inline-visualization-libs", "inter-latin.woff2"),
    );
  },
});
const MAX_CLIPBOARD_IMAGE_DATA_URL_LENGTH = 16 * 1024 * 1024;
const packagedDesktopFlavor = app.isPackaged
  ? (
      JSON.parse(FS.readFileSync(Path.join(app.getAppPath(), "package.json"), "utf8")) as {
        mossDesktopFlavor?: unknown;
      }
    ).mossDesktopFlavor
  : undefined;
const isSourceDesktopBuild =
  requestedSourceBuildMarker === MOSS_SOURCE_DESKTOP_BUILD_MARKER &&
  packagedDesktopFlavor === undefined;
const isDevelopment =
  (!app.isPackaged || isSourceDesktopBuild) && Boolean(process.env.VITE_DEV_SERVER_URL);
const desktopFlavor = resolveMossDesktopRuntimeFlavor({
  isPackaged: app.isPackaged,
  isDevelopment,
  packagedFlavor: packagedDesktopFlavor,
  requestedFlavor: process.env.MOSS_DESKTOP_FLAVOR,
  allowDevelopmentOverride: isSourceDesktopBuild,
});
const desktopIdentity = mossDesktopIdentity(desktopFlavor);
// Beta never honors the stable home override: a globally exported stable home
// would make beta open (and migrate) stable's database. MOSS_HOME stays the
// branded stable override; MOSS_HOME is accepted as an upstream alias.
const BASE_DIR =
  (desktopFlavor === "beta"
    ? process.env.MOSS_BETA_HOME?.trim()
    : process.env.MOSS_HOME?.trim() || process.env.MOSS_HOME?.trim()) ||
  Path.join(OS.homedir(), desktopIdentity.defaultHomeDirectoryName);
const STATE_DIR = Path.join(BASE_DIR, "userdata");
const DESKTOP_WINDOW_STATE_PATH = Path.join(STATE_DIR, "desktop-window-state.json");
const DESKTOP_THEME_PATH = Path.join(STATE_DIR, "desktop-theme");
nativeTheme.themeSource = readDesktopThemePreference(DESKTOP_THEME_PATH);
let desktopThemePersistence = Promise.resolve();
const DESKTOP_UI_LOCALE_PATH = Path.join(STATE_DIR, "desktop-ui-locale");
const DESKTOP_ERROR_REPORTS_PATH = Path.join(STATE_DIR, "desktop-error-reports");
setDesktopErrorReportsEnabled(readDesktopErrorReportsPreference(DESKTOP_ERROR_REPORTS_PATH));
const DESKTOP_APP_ICON_PATH = Path.join(STATE_DIR, "desktop-app-icon");
const DESKTOP_CUSTOM_TITLE_BAR_PATH = Path.join(STATE_DIR, "desktop-custom-title-bar.json");
const DESKTOP_PREFERENCES_PATH = resolveDesktopPreferencesPath(STATE_DIR);
// Written by the renderer-mirrored agent cursor colors; read at each driver
// session open so a persisted custom cursor survives app restarts.
const AGENT_CURSOR_PREFERENCE_PATH = Path.join(STATE_DIR, "agent-cursor-colors.json");
// "Allow phone connections": read before every backend start (see phoneAccess.ts).
const PHONE_ACCESS_PREFERENCE_PATH = Path.join(STATE_DIR, "phone-access.json");
const DESKTOP_SCHEME = desktopIdentity.scheme;
const ROOT_DIR = Path.resolve(__dirname, "../../..");
const APP_DISPLAY_NAME = desktopIdentity.displayName;
const APP_USER_MODEL_ID = desktopIdentity.bundleId;
const remoteDebuggingPort = process.env.MOSS_REMOTE_DEBUGGING_PORT?.trim();
if (
  isDevelopment &&
  remoteDebuggingPort &&
  /^\d+$/.test(remoteDebuggingPort) &&
  Number(remoteDebuggingPort) >= 1024 &&
  Number(remoteDebuggingPort) <= 65_535
) {
  app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
  app.commandLine.appendSwitch("remote-debugging-port", remoteDebuggingPort);
}
const COMMIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/i;
const COMMIT_HASH_DISPLAY_LENGTH = 12;
const LOG_DIR = Path.join(STATE_DIR, "logs");
const DESKTOP_LOG_FILE_NAME = "desktop-main.log";
const BACKEND_LOG_FILE_NAME = "server-child.log";
const LOG_FILE_MAX_BYTES = 10 * 1024 * 1024;
const LOG_FILE_MAX_FILES = 10;
const APP_RUN_ID = Crypto.randomBytes(6).toString("hex");
const DESKTOP_BACKEND_SHUTDOWN_TOKEN = Crypto.randomBytes(32).toString("hex");
const DESKTOP_BROWSER_HOST_CAPABILITY = Crypto.randomBytes(32).toString("base64url");
const DESKTOP_BROWSER_HOST_CAPABILITY_FD = 3;
// Electron's single-instance lock is scoped through userData on Windows/Linux.
// Set the flavor-specific profile first so Stable, Dev, and Canary never contend
// for the same lock even when they use the same Electron executable.
const mossAuthProtocolRelay = isMossAuthProtocolRelayProcess(process.argv);
const userDataPath = resolveUserDataPath();
app.setPath("userData", userDataPath);

// Beta-only diagnostics: constructed solely when the baked build flavor is
// "beta", so production binaries never run a collection path. The payload
// schema is an allowlist; error text may still contain fragments of user data,
// and Electron crash dumps are raw process memory.
const betaDiagnostics =
  desktopFlavor === "beta" &&
  resolveBetaDiagnosticsEndpoint(process.env) !== null &&
  desktopErrorReportsEnabled()
    ? new BetaDiagnostics({
        homeDir: BASE_DIR,
        appVersion: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        sampleMemory: () => {
          const counters = { mainRssMb: 0, rendererRssMb: 0, gpuRssMb: 0, utilityRssMb: 0 };
          for (const metric of app.getAppMetrics()) {
            const mib = metric.memory.workingSetSize / 1024;
            switch (metric.type) {
              case "Browser":
                counters.mainRssMb += mib;
                break;
              case "Tab":
                counters.rendererRssMb += mib;
                break;
              case "GPU":
                counters.gpuRssMb += mib;
                break;
              case "Utility":
                counters.utilityRssMb += mib;
                break;
            }
          }
          return counters;
        },
      })
    : null;

if (betaDiagnostics) {
  crashReporter.start({
    productName: APP_DISPLAY_NAME,
    companyName: "Moss",
    submitURL: `${resolveBetaDiagnosticsEndpoint(process.env)}/v1/crash`,
    uploadToServer: true,
    compress: true,
    globalExtra: {
      installId: betaDiagnostics.installId,
      flavor: "beta",
      appVersion: app.getVersion(),
    },
  });
}

const trackBetaDiagnostics = (
  event: BetaDiagnosticsEventName,
  payload: Parameters<BetaDiagnostics["track"]>[1],
): void => {
  betaDiagnostics?.track(event, payload);
};

// Handle launcher pipe failures at their source. The file log remains available
// after stdout/stderr closes; unrelated stream/process errors still propagate.
process.stdout.on("error", handleDesktopStdioError);
process.stderr.on("error", handleDesktopStdioError);

// Monitor-only: observes uncaught exceptions for diagnostics without changing
// Node's exit behavior — the POSIX EPIPE filter and the default crash path
// stay exactly as before.
process.on("uncaughtExceptionMonitor", (error: unknown) => {
  betaDiagnostics?.trackError("main", error);
});

const HOOLA_CANVAS_BRIDGE_DESCRIPTOR_PATH = Path.join(userDataPath, "hoola-canvas-bridge.json");
const hasSingleInstanceLock = app.requestSingleInstanceLock();
const AUTO_UPDATE_STARTUP_DELAY_MS = 15_000;
const AUTO_UPDATE_POLL_INTERVAL_MS = 4 * 60 * 60 * 1000;
const AUTO_UPDATE_FOREGROUND_RECHECK_MIN_INTERVAL_MS = 5 * 60 * 1000;
const AUTO_UPDATE_FOREGROUND_RECHECK_MIN_BACKGROUND_MS = 30 * 1000;
const AUTO_UPDATE_CHECK_TIMEOUT_MS = 45 * 1000;
const AUTO_UPDATE_DOWNLOAD_STALL_TIMEOUT_MS = 60 * 1000;
// Upper bound on how long we wait for electron-updater to release a cancelled
// download before allowing a retry, so a wedged updater promise can't block updates.
const AUTO_UPDATE_DOWNLOAD_SETTLE_TIMEOUT_MS = 20 * 1000;
const AUTO_UPDATE_STALLED_DOWNLOAD_CANCELLATION_SUPPRESSION_MS = 2 * 60 * 1000;
// How long we give quitAndInstall() to actually quit/relaunch the app before we
// conclude the OS installer never started (unsigned/quarantined build, read-only
// install dir, blocked NSIS run) and surface the manual-download fallback.
const AUTO_UPDATE_INSTALL_WATCHDOG_MS = 15 * 1000;
const AUTO_UPDATE_DIAGNOSTICS_TIMEOUT_MS = 2_800;
// The OS key store can pend forever on an unanswered securityd prompt (locked
// keychain, signature change, wedged SecurityAgent). Startup must not wait on
// it: session cookies are disposable, a bricked launch is not.
const BROWSER_SESSION_RESTORE_TIMEOUT_MS = 5_000;
// User-driven like the menu and renderer reasons, so it must not be filtered
// out by the automatic-activity suppression a previous install failure arms.
const UPDATE_CHECK_REASON_MIGRATION_RECOVERY = "migration recovery";
const UPDATE_CHECK_REASON_MIRROR_DOWNLOAD_FALLBACK = "mirror download fallback";
const UPDATE_INSTALL_MARKER_FILE_NAME = "pending-update-install.json";
const BACKEND_FORCE_KILL_DELAY_MS = 8_000;
const BACKEND_SHUTDOWN_TIMEOUT_MS = 10_000;
// Provider finalizers stop every owned runtime concurrently, but POSIX leaves
// extra headroom for the rest of the Effect scope to close cleanly.
const POSIX_BACKEND_TERMINATE_DELAY_MS = 15_000;
const POSIX_BACKEND_FORCE_KILL_DELAY_MS = 18_000;
const POSIX_BACKEND_SHUTDOWN_TIMEOUT_MS = 20_000;
const BACKEND_MAX_OLD_SPACE_ENV_KEYS = [
  "MOSS_BACKEND_MAX_OLD_SPACE_MB",
  "MOSS_BACKEND_MAX_OLD_SPACE_MB",
  "T3CODE_BACKEND_MAX_OLD_SPACE_MB",
  "DPCODE_BACKEND_MAX_OLD_SPACE_MB",
] as const;
const DESKTOP_UPDATE_ALLOW_PRERELEASE = desktopFlavor === "beta";
const BROWSER_PERF_SAMPLE_INTERVAL_MS = 5_000;
const DESKTOP_MENU_ZOOM_FACTOR_STEP = 1.1;
// User keybindings mirrored onto View menu items. Every window reports the same
// server-owned keybindings, so the latest report wins.
let desktopMenuAccelerators: DesktopMenuAccelerators = DEFAULT_DESKTOP_MENU_ACCELERATORS;
const DESKTOP_MENU_MIN_ZOOM_FACTOR = 0.25;
const DESKTOP_MENU_MAX_ZOOM_FACTOR = 5;
const MOSS_BROWSER_LABEL = "Moss browser";
const browserPerfLoggingEnabled =
  process.env.MOSS_BROWSER_PERF === "1" ||
  process.env.DPCODE_BROWSER_PERF === "1" ||
  process.env.T3CODE_BROWSER_PERF === "1";

type DesktopUpdateErrorContext = DesktopUpdateState["errorContext"];

let mainWindow: BrowserWindow | null = null;
// Self-report tools for agents checking Moss's own screen (selfReport.ts): development builds,
// or a packaged build started with MOSS_SELF_REPORT=1 in an isolated profile. Off otherwise.
const selfReportPolicy = resolveSelfReportPolicy({ isPackaged: app.isPackaged, env: process.env });
// MOSS_SELF_REPORT_WINDOW=offscreen with self-report on: acceptance runs keep the window off
// the person's screen and never take focus.
const selfReportWindowPlacement = resolveSelfReportWindowPlacement({
  policy: selfReportPolicy,
  env: process.env,
});
if (selfReportWindowPlacement === "offscreen") {
  // Every window of this instance (progress, main, child windows), as it is created.
  app.on("browser-window-created", (_event, created) => {
    keepSelfReportWindowOffscreen(created, screen, ({ x, y }) =>
      writeDesktopLogHeader(`self-report window off-screen at ${x},${y}`),
    );
  });
}
const appContentLoadedWindows = new WeakSet<BrowserWindow>();
const appRendererReadyWindows = new WeakSet<BrowserWindow>();
let pendingMossAuthCallbackRoute: string | null = null;
let mossAuthCallbackNavigationInFlight: Promise<void> | null = null;
/** Whether the live BrowserWindow was created with `frame: false` (win32/linux). */
let customTitleBarActive = false;
let backendProcess: ChildProcess.ChildProcess | null = null;
let backendPort = 0;
let backendAuthToken = "";
let hoolaCanvasBridgeToken = "";
const bundledMossCanvas = createBundledMossCanvas(() => ({
  baseUrl: backendHttpUrl,
  token: backendAuthToken,
}));
let backendHttpUrl = "";
let backendWsUrl = "";
/** How the running (or starting) backend is exposed to phones. */
let phoneAccessResolution: PhoneAccessResolution = PHONE_ACCESS_RESOLUTION_OFF;
let phoneAccessApplyInFlight: Promise<DesktopPhoneAccessState> | null = null;
// A backend stopped to apply a setting is not a crash: its exit must neither
// count against the restart budget nor schedule a second start.
const backendChildrenStoppedOnPurpose = new WeakSet<ChildProcess.ChildProcess>();
let backendReadinessAbortController: AbortController | null = null;
let backendInitialWindowOpenInFlight: Promise<void> | null = null;
// Guards every blocking backend-lifecycle dialog (startup block, give-up) so a
// crash loop can never stack modal windows on top of each other.
let backendLifecycleDialogInFlight: Promise<void> | null = null;
let backendListeningDetector: ServerListeningDetector | null = null;
const backendSupervision = new BackendSupervisionPolicy();
const backendLinkDropLog = new BackendLinkDropLog(writeDesktopLogHeader);
const flushRendererStorage = createRendererStorageFlusher({});
// Survives window recreation on purpose: a renderer that keeps dying must not refill
// its reload budget just because the crash produced a new window.
const rendererCrashPolicy = new RendererCrashPolicy();
let rendererCrashDialogInFlight: Promise<void> | null = null;
let lastBackendFailureDetail: string | null = null;
// Set while supervision has given up on the backend. A window that renders it
// replaces its loading state with the failure and its actions.
let backendStartupFailure: DesktopBackendStartupFailure | null = null;
// Renderers that asked for the give-up state; until one has, a native dialog
// stands in (an older renderer, or one that never finished loading).
const backendStartupFailureRenderers = new Set<number>();
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let isQuitting = false;
let explicitQuitRequested = false;
let isUpdaterInstallPreparing = false;
let isUpdaterQuitAndInstallInFlight = false;
const updateInstallPreparation = makeUpdateInstallPreparationCoordinator();
const deferredDesktopQuitIntent = makeDeferredDesktopQuitIntentCoordinator();
const runningChatsQuitGuard = makeRunningChatsQuitGuard();
let nativeQuitConfirmationPromise: Promise<boolean> | null = null;
let desktopShutdownPromise: Promise<void> | null = null;
let desktopStartupBlockedForDatabaseRestore = false;
const migrationConsentHandoff = new MigrationConsentHandoff();
let desktopShutdownComplete = false;
let desktopProtocolRegistered = false;
let aboutCommitHashCache: string | null | undefined;
let appUpdateYmlCache: Record<string, string> | null | undefined;
const contextMenuIconCache = new Map<ContextMenuIconKey, Electron.NativeImage | null>();
let desktopLogSink: RotatingFileSink | null = null;
let backendLogSink: RotatingFileSink | null = null;
let restoreStdIoCapture: (() => void) | null = null;
let unreadBackgroundNotificationCount = 0;
const desktopNotificationRetainer = createDesktopNotificationRetainer<Notification>();
let browserPerfInterval: ReturnType<typeof setInterval> | null = null;
setDesktopLocale(readPersistedDesktopUiLocale());
let desktopPreferences: DesktopPreferences = readDesktopPreferences(
  DESKTOP_PREFERENCES_PATH,
  process.platform,
);
let latestTrayRunningTaskCount = 0;
let desktopTray: DesktopTrayController | null = null;
const desktopUiLocalePersistence = new DesktopUiLocalePersistenceCoordinator({
  initialLocale: getDesktopLocale(),
  onDisplayLocaleChange: (locale) => {
    setDesktopLocale(locale);
    configureApplicationMenu();
    desktopTray?.setLocale(locale);
  },
  persistLocale: persistDesktopUiLocale,
});
const annotationGuestPreload = Path.join(__dirname, "guestPreload.js");
const browserOsKeyStore = {
  available: async () => {
    await app.whenReady();
    return (
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text")
    );
  },
  encrypt: (value: string) => safeStorage.encryptString(value),
  decrypt: (value: Buffer) => safeStorage.decryptString(value),
};
const browserVault = new BrowserVault(Path.join(BASE_DIR, "browser-vault"), browserOsKeyStore);
let browserSessionRestore: BrowserSessionRestore | undefined;
const browserVaultCapture = new BrowserVaultCapture(browserVault);
const browserPanelPreferences = new BrowserPanelPreferenceStore(BASE_DIR);
const browserManager = new DesktopBrowserManager({
  localPageAllowedSites: () => browserPanelPreferences.allowedSites(),
  onLocalPageNavigationBlocked: (event) => {
    sendBrowserBlockedNavigation(mainWindow?.webContents, event);
  },
  onRuntimeReady: (runtime) => browserVaultCapture.register(runtime),
  onHumanControl: (threadId) => browserVaultCapture.noteHumanActivity(threadId),
  annotationPreloadPath: annotationGuestPreload,
  beforeInputEvent: (event, input) => {
    if (
      isKeyboardShortcutsHelpChord(
        {
          type: input.type,
          key: input.key,
          code: input.code,
          meta: input.meta,
          ctrl: input.control,
          shift: input.shift,
          alt: input.alt,
          repeat: input.isAutoRepeat,
        },
        {
          isMac: process.platform === "darwin",
          isWindows: process.platform === "win32",
        },
      )
    ) {
      event.preventDefault();
      dispatchMenuAction("show-shortcuts");
      return true;
    }

    const target = resolveMenuTargetWindow()?.webContents;
    if (!target) return false;
    return (
      handleDesktopPhysicalZoomShortcut(event, input, target) ||
      handleDesktopZoomShortcut(event, input, target)
    );
  },
});
let browserHostPipeServer: BrowserHostPipeServer | null = null;
let appSnapManager: DesktopAppSnapManager | null = null;
let appSnapCaptureOverlay: DesktopAppSnapCaptureOverlay | null = null;
let desktopPageAppsManager: DesktopPageAppsManager | null = null;

function resolvePageAppRouteUrl(appId: string): string {
  const base = resolveRendererAppEntryUrl();
  try {
    const url = new URL(base);
    url.hash = `/apps/${encodeURIComponent(appId)}`;
    return url.toString();
  } catch {
    return `${base}#/apps/${encodeURIComponent(appId)}`;
  }
}

function resolvePageAppFrameOrigin(appId: string): string {
  const label = appId.toLowerCase();
  try {
    const serverUrl = new URL(backendHttpUrl || "http://127.0.0.1");
    const port = serverUrl.port ? `:${serverUrl.port}` : "";
    return `http://${label}.moss-app.localhost${port}`;
  } catch {
    return `http://${label}.moss-app.localhost`;
  }
}

function getDesktopPageAppsManager(): DesktopPageAppsManager {
  if (!desktopPageAppsManager) {
    desktopPageAppsManager = new DesktopPageAppsManager({
      userDataDir: userDataPath,
      stateDir: STATE_DIR,
      executablePath: process.execPath,
      resolveAppRouteUrl: resolvePageAppRouteUrl,
      resolveFrameOrigin: resolvePageAppFrameOrigin,
      getMainWindow: () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null),
      onApplicationMenuRefresh: () => configureApplicationMenu(),
      onQuitAfterStandIn: () => void confirmRunningChatsThenQuit("page-apps-stand-in-complete"),
    });
  }
  return desktopPageAppsManager;
}
let realtimeVoiceShortcutManager: DesktopRealtimeVoiceShortcutManager | null = null;
let realtimeVoiceOverlayWindow: BrowserWindow | null = null;
let realtimeVoiceOverlayRendererReady = false;
let realtimeVoiceOverlayRecreateTimer: ReturnType<typeof setTimeout> | null = null;
let realtimeVoiceOverlayStabilityTimer: ReturnType<typeof setTimeout> | null = null;
let realtimeVoiceOverlayMotionTimer: ReturnType<typeof setTimeout> | null = null;
let realtimeVoiceOverlayFailureCount = 0;
let realtimeVoiceOverlayLastHandoffSequence = 0;
let realtimeVoiceOverlayPendingHandoff: DesktopRealtimeVoiceOverlayHandoff | null = null;
let realtimeVoiceOverlayVisibleRevisionFloor: number | null = null;
let realtimeVoiceOverlayPointerInteractive = false;
let realtimeVoiceOverlayPlacement: DesktopRealtimeVoiceOverlayPlacement =
  REALTIME_VOICE_OVERLAY_PLACEMENT;
let realtimeVoiceOverlayUserPositioned = false;
let realtimeVoiceOverlayPointerDrag: {
  readonly pointerId: number;
  readonly pointerOffsetInOrb: { readonly x: number; readonly y: number };
  hasMoved: boolean;
} | null = null;
const realtimeVoiceOverlayState = new DesktopRealtimeVoiceOverlayStateModel();
const realtimeVoiceOwnerMessages = new DesktopRealtimeVoiceOwnerMessageBuffer();
let configuredUpdaterCacheDirName: string | null = null;
const connectorOAuthCallbackInbox = new ConnectorOAuthCallbackInbox();
let connectorOAuthSubscriberWebContentsId: number | null = null;
const pluginDeepLinkNavigationQueue = new MossPluginDeepLinkNavigationQueue(DESKTOP_SCHEME);
let pluginDeepLinkSubscriberWebContentsId: number | null = null;
let pluginDeepLinkRetryTimer: ReturnType<typeof setTimeout> | null = null;
let pluginDeepLinkConsecutiveFailures = 0;
let lastPluginDeepLinkAudit: DesktopPluginDeepLinkAudit | null = null;
const pluginDeepLinkAckWatchdog = new MossPluginDeepLinkAckWatchdog((deliveryId) => {
  if (!pluginDeepLinkNavigationQueue.getInFlightDelivery(deliveryId)) {
    return;
  }
  pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
  writeDesktopLogHeader("Moss plugin deep-link renderer acknowledgement timed out");
  schedulePluginDeepLinkRetry();
});

if (hasSingleInstanceLock) {
  installConnectorOAuthCallbackAppEvents({
    app: app as unknown as ConnectorOAuthCallbackAppEvents,
    inbox: connectorOAuthCallbackInbox,
    initialArgv: process.argv,
    onCallbackAccepted: () => {
      flushConnectorOAuthCallbacks();
      focusMainWindow();
    },
  });
  installMossPluginDeepLinkAppEvents({
    app: app as unknown as MossPluginDeepLinkAppEvents,
    queue: pluginDeepLinkNavigationQueue,
    initialArgv: process.argv,
    onDeepLinkRecognized: () => {
      writeDesktopLogHeader("Moss plugin deep link recognized");
      resetPluginDeepLinkRetry();
      flushPendingPluginDeepLinkNavigation();
      focusMainWindow();
    },
  });
}

browserManager.subscribe((state) => {
  sendBrowserState(mainWindow?.webContents, state);
});

browserManager.subscribeCopyLink((event) => {
  sendBrowserCopyLink(mainWindow?.webContents, event);
});

browserManager.subscribeAnnotationEvents((event) => {
  sendBrowserAnnotationEvent(mainWindow?.webContents, event);
});

function startBrowserPerformanceLogging(): void {
  if (browserPerfInterval || !browserPerfLoggingEnabled) {
    return;
  }

  browserPerfInterval = setInterval(() => {
    const snapshot = browserManager.getPerformanceSnapshot();
    const trackedProcessIds = new Set(snapshot.trackedProcessIds);
    const processMetrics = app
      .getAppMetrics()
      .filter((metric) => trackedProcessIds.has(metric.pid))
      .map((metric) => ({
        pid: metric.pid,
        type: metric.type,
        cpu: Number(metric.cpu.percentCPUUsage.toFixed(1)),
        memMb: Math.round(metric.memory.workingSetSize / 1024),
        name: metric.name,
      }));

    console.info(`[${MOSS_BROWSER_LABEL} perf]`, {
      ...snapshot.counters,
      trackedProcessIds: snapshot.trackedProcessIds,
      processes: processMetrics,
    });
  }, BROWSER_PERF_SAMPLE_INTERVAL_MS);
  browserPerfInterval.unref();
}

async function ensureBrowserHostPipeServer(browserSessionReady?: Promise<void>): Promise<void> {
  if (browserHostPipeServer || !MOSS_BROWSER_HOST_PIPE_PATH) {
    return;
  }
  const server = new BrowserHostPipeServer(browserManager, {
    capability: DESKTOP_BROWSER_HOST_CAPABILITY,
    ...(browserSessionReady ? { browserSessionReady } : {}),
    requestOpenPanel: (threadId) => {
      if (!threadId) return;
      mainWindow?.webContents.send(IPC.browser.requestOpenPanel, { threadId });
    },
  });
  await server.start();
  browserHostPipeServer = server;
}

let destructiveMenuIconCache: Electron.NativeImage | null | undefined;
const desktopRuntimeInfo = resolveDesktopRuntimeInfo({
  platform: process.platform,
  processArch: process.arch,
  runningUnderArm64Translation: app.runningUnderARM64Translation === true,
});
const initialUpdateState = (): DesktopUpdateState =>
  createInitialDesktopUpdateState(
    app.getVersion(),
    desktopRuntimeInfo,
    desktopFlavor === "development" ? "production" : desktopFlavor,
  );

function logTimestamp(): string {
  return new Date().toISOString();
}

function logScope(scope: string): string {
  return `${scope} run=${APP_RUN_ID}`;
}

function sanitizeLogValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function writeDesktopLogHeader(message: string): void {
  if (!desktopLogSink) return;
  desktopLogSink.write(`[${logTimestamp()}] [${logScope("desktop")}] ${message}\n`);
}

function writeBackendSessionBoundary(phase: "START" | "END", details: string): void {
  if (!backendLogSink) return;
  const normalizedDetails = sanitizeLogValue(details);
  backendLogSink.write(
    `[${logTimestamp()}] ---- APP SESSION ${phase} run=${APP_RUN_ID} ${normalizedDetails} ----\n`,
  );
}

function safeConsoleError(...args: Parameters<typeof console.error>): void {
  try {
    console.error(...args);
  } catch (error: unknown) {
    if (!isBrokenPipeError(error)) {
      throw error;
    }
  }
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function getSafeExternalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }

  return parsedUrl.toString();
}

function getSafeTheme(rawTheme: unknown): DesktopTheme | null {
  if (rawTheme === "light" || rawTheme === "dark" || rawTheme === "system") {
    return rawTheme;
  }

  return null;
}

function getDesktopWindowState(window: BrowserWindow): {
  isMaximized: boolean;
  isFullscreen: boolean;
} {
  return {
    isMaximized: window.isMaximized(),
    isFullscreen: window.isFullScreen(),
  };
}

function emitDesktopWindowState(window: BrowserWindow | null = mainWindow): void {
  if (!window || window.isDestroyed()) return;
  window.webContents.send(IPC.windowState, getDesktopWindowState(window));
}

function isSaveFileInput(input: unknown): input is {
  defaultFilename: string;
  contents: string;
  filters?: FileFilter[];
} {
  if (!input || typeof input !== "object") {
    return false;
  }
  const record = input as Record<string, unknown>;
  if (typeof record.defaultFilename !== "string" || record.defaultFilename.trim().length === 0) {
    return false;
  }
  if (typeof record.contents !== "string") {
    return false;
  }
  if (record.filters === undefined) {
    return true;
  }
  if (!Array.isArray(record.filters)) {
    return false;
  }
  return record.filters.every((filter) => {
    if (!filter || typeof filter !== "object") return false;
    const filterRecord = filter as Record<string, unknown>;
    return (
      typeof filterRecord.name === "string" &&
      Array.isArray(filterRecord.extensions) &&
      filterRecord.extensions.every((extension) => typeof extension === "string")
    );
  });
}

async function waitForBackendHttpReady(
  baseUrl: string,
  options?: Parameters<typeof waitForHttpReady>[1],
): Promise<void> {
  cancelBackendReadinessWait();
  const controller = new AbortController();
  backendReadinessAbortController = controller;

  try {
    await waitForHttpReady(baseUrl, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    if (backendReadinessAbortController === controller) {
      backendReadinessAbortController = null;
    }
  }
}

function cancelBackendReadinessWait(): void {
  backendReadinessAbortController?.abort();
  backendReadinessAbortController = null;
}

/**
 * Decides how the next backend is exposed to phones. It never throws: a busy port
 * narrows the exposure and is reported in Settings instead of keeping Moss from
 * starting. Off (no phone-access.json) reads one file and probes nothing.
 */
async function resolvePhoneAccessForBackendStart(): Promise<void> {
  const preference = readPhoneAccessPreference(PHONE_ACCESS_PREFERENCE_PATH);
  try {
    phoneAccessResolution = await resolvePhoneAccessEndpoint({
      preference,
      isDevelopment,
      canListen: (port, host) =>
        Effect.service(NetService).pipe(
          Effect.flatMap((net) => net.canListenOnHost(port, host)),
          Effect.provide(NetService.layer),
          Effect.runPromise,
        ),
    });
  } catch (error) {
    safeConsoleError("[desktop] phone access could not be prepared", error);
    phoneAccessResolution = { endpoint: { mode: "off" }, error: "port-unavailable" };
  }
  const { endpoint } = phoneAccessResolution;
  if (endpoint.mode !== "off" && endpoint.port !== preference.port) {
    try {
      writePhoneAccessPreference(PHONE_ACCESS_PREFERENCE_PATH, {
        ...preference,
        port: endpoint.port,
      });
    } catch (error) {
      safeConsoleError("[desktop] failed to remember the phone access port", error);
    }
  }
}

async function reserveBackendEndpoint(reason: string): Promise<void> {
  await resolvePhoneAccessForBackendStart();
  const phoneEndpoint = phoneAccessResolution.endpoint;
  // Phones keep one address across restarts; the desktop alone can follow a new port.
  backendPort =
    phoneEndpoint.mode === "off"
      ? await Effect.service(NetService).pipe(
          Effect.flatMap((net) => net.reserveLoopbackPort()),
          Effect.provide(NetService.layer),
          Effect.runPromise,
        )
      : phoneEndpoint.port;
  backendHttpUrl = `http://127.0.0.1:${backendPort}`;
  backendWsUrl = `ws://127.0.0.1:${backendPort}/?token=${encodeURIComponent(backendAuthToken)}`;
  process.env.MOSS_DESKTOP_WS_URL = backendWsUrl;
  writeDesktopLogHeader(
    `${reason} resolved backend endpoint port=${backendPort} phoneAccess=${phoneEndpoint.mode}`,
  );
}

async function getDesktopPhoneAccessState(): Promise<DesktopPhoneAccessState> {
  return resolvePhoneAccessState({
    preference: readPhoneAccessPreference(PHONE_ACCESS_PREFERENCE_PATH),
    endpoint: phoneAccessResolution.endpoint,
    error: phoneAccessResolution.error,
    isDevelopment,
  });
}

/**
 * Stores the choice and restarts the backend onto its new address with the same
 * stop and start every other deliberate restart uses. Resolves once the backend
 * answers again, so Settings can show the result rather than a guess. A backend
 * that starts with the setting off signs every paired phone out before it listens.
 */
async function applyDesktopPhoneAccessRequest(request: {
  readonly enabled: boolean;
}): Promise<DesktopPhoneAccessState> {
  const current = readPhoneAccessPreference(PHONE_ACCESS_PREFERENCE_PATH);
  const next = { ...current, enabled: request.enabled };
  writePhoneAccessPreference(PHONE_ACCESS_PREFERENCE_PATH, next);
  const unchanged = current.enabled === next.enabled && phoneAccessResolution.error === null;
  if (isDevelopment || isQuitting || unchanged) return getDesktopPhoneAccessState();

  writeDesktopLogHeader(`phone access setting changed enabled=${next.enabled}; restarting backend`);
  if (backendProcess) backendChildrenStoppedOnPurpose.add(backendProcess);
  try {
    await stopBackendAndWaitForExit();
  } catch (error) {
    // The old backend is still running on its old address; say so instead of
    // starting a second one against the same data.
    safeConsoleError("[desktop] backend did not stop for the phone access change", error);
    return { ...(await getDesktopPhoneAccessState()), error: "restart-failed" };
  }
  await restartBackendAfterCrash("phone access setting changed", "lifecycle");
  await waitForHttpReady(backendHttpUrl, { path: "/health", timeoutMs: 120_000 }).catch(
    () => undefined,
  );
  return getDesktopPhoneAccessState();
}

async function waitForBackendWindowReady(baseUrl: string): Promise<"listening" | "http"> {
  return await waitForBackendStartupReady({
    listeningPromise: backendListeningDetector?.promise ?? null,
    waitForHttpReady: () =>
      waitForBackendHttpReady(baseUrl, {
        path: "/health",
        // The child supervisor, not elapsed wall time, owns the terminal
        // condition. Large projection catch-up can legitimately outlive a
        // minute; this observer is cancelled when that child exits or the app
        // shuts down.
        timeoutMs: null,
        isReady: isBackendStartupReadyResponse,
      }),
    cancelHttpWait: cancelBackendReadinessWait,
  });
}

function ensureInitialBackendWindowOpen(
  baseUrl: string,
  options: { readonly background?: boolean } = {},
): void {
  if (isQuitting) return;
  openInitialBackendWindow({
    isDevelopment,
    baseUrl,
    hasExistingWindow: () => resolveDesktopContentWindow() !== null,
    createWindow: () => {
      mainWindow = createWindow({ deferAppLoad: true, background: options.background ?? false });
    },
    loadWindowApp: () => {
      const window = resolveDesktopContentWindow();
      if (!window || window.isDestroyed() || isQuitting) {
        return;
      }
      loadWindowApp(window, options);
      writeDesktopLogHeader("bootstrap renderer load requested");
    },
    getReadinessInFlight: () => backendInitialWindowOpenInFlight,
    setReadinessInFlight: (promise) => {
      backendInitialWindowOpenInFlight = promise;
    },
    waitForBackendWindowReady: (url) =>
      waitForBackendWindowReady(url).then((source) => {
        codeUpdateHealth.backendReady();
        return source;
      }),
    writeLog: writeDesktopLogHeader,
    isReadinessAborted: isBackendReadinessAborted,
    formatErrorMessage,
    warn: (message, error) => {
      console.warn(message, error);
    },
  });
}

function writeDesktopStreamChunk(
  streamName: "stdout" | "stderr",
  chunk: unknown,
  encoding: BufferEncoding | undefined,
): void {
  if (!desktopLogSink) return;
  // Raw bytes on Windows can be a native tool's message in the system code page; the log
  // is UTF-8, so re-encode those instead of writing mojibake.
  const buffer = Buffer.isBuffer(chunk)
    ? process.platform === "win32"
      ? Buffer.from(decodeNativeOutput(chunk), "utf8")
      : chunk
    : Buffer.from(String(chunk), typeof chunk === "string" ? encoding : undefined);
  desktopLogSink.write(`[${logTimestamp()}] [${logScope(streamName)}] `);
  desktopLogSink.write(buffer);
  if (buffer.length === 0 || buffer[buffer.length - 1] !== 0x0a) {
    desktopLogSink.write("\n");
  }
}

function installStdIoCapture(): void {
  if (!app.isPackaged || desktopLogSink === null || restoreStdIoCapture !== null) {
    return;
  }

  const originalStdoutWrite = process.stdout.write.bind(process.stdout);
  const originalStderrWrite = process.stderr.write.bind(process.stderr);

  const patchWrite =
    (streamName: "stdout" | "stderr", originalWrite: typeof process.stdout.write) =>
    (
      chunk: string | Uint8Array,
      encodingOrCallback?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void,
    ): boolean => {
      const encoding = typeof encodingOrCallback === "string" ? encodingOrCallback : undefined;
      writeDesktopStreamChunk(streamName, chunk, encoding);
      if (typeof encodingOrCallback === "function") {
        return originalWrite(chunk, encodingOrCallback);
      }
      if (callback !== undefined) {
        return originalWrite(chunk, encoding, callback);
      }
      if (encoding !== undefined) {
        return originalWrite(chunk, encoding);
      }
      return originalWrite(chunk);
    };

  process.stdout.write = patchWrite("stdout", originalStdoutWrite);
  process.stderr.write = patchWrite("stderr", originalStderrWrite);

  restoreStdIoCapture = () => {
    process.stdout.write = originalStdoutWrite;
    process.stderr.write = originalStderrWrite;
    restoreStdIoCapture = null;
  };
}

function initializePackagedLogging(): void {
  if (!app.isPackaged) return;
  try {
    desktopLogSink = new RotatingFileSink({
      filePath: Path.join(LOG_DIR, DESKTOP_LOG_FILE_NAME),
      maxBytes: LOG_FILE_MAX_BYTES,
      maxFiles: LOG_FILE_MAX_FILES,
      keepFileOpen: true,
    });
    backendLogSink = new RotatingFileSink({
      filePath: Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME),
      maxBytes: LOG_FILE_MAX_BYTES,
      maxFiles: LOG_FILE_MAX_FILES,
      keepFileOpen: true,
    });
    installStdIoCapture();
    writeDesktopLogHeader(`runtime log capture enabled logDir=${LOG_DIR}`);
  } catch (error) {
    // Logging setup should never block app startup.
    console.error("[desktop] failed to initialize packaged logging", error);
  }
}

initializePackagedLogging();

function getDestructiveMenuIcon(): Electron.NativeImage | undefined {
  if (process.platform !== "darwin") return undefined;
  if (destructiveMenuIconCache !== undefined) {
    return destructiveMenuIconCache ?? undefined;
  }
  try {
    const icon = nativeImage.createFromNamedImage("NSTrashFull").resize({
      width: 14,
      height: 14,
    });
    if (icon.isEmpty()) {
      destructiveMenuIconCache = null;
      return undefined;
    }
    icon.setTemplateImage(true);
    destructiveMenuIconCache = icon;
    return icon;
  } catch {
    destructiveMenuIconCache = null;
    return undefined;
  }
}

// Context-menu artwork is selected by a closed semantic key from the renderer.
// These are macOS-owned template image names, never renderer-supplied paths or
// bytes. Keeping the lookup here also means browser payloads cannot influence
// native image decoding.
const CONTEXT_MENU_NATIVE_IMAGE_NAMES: Readonly<Record<ContextMenuIconKey, string>> = {
  pin: "NSBookmarksTemplate",
  rename: "NSTouchBarComposeTemplate",
  "mark-unread": "NSInfo",
  "clear-notification": "NSCaution",
  archive: "NSFolderBurnable",
  handoff: "NSShareTemplate",
  copy: "NSTouchBarFolderCopyToTemplate",
  "copy-path": "NSPathTemplate",
  "copy-thread-id": "NSTouchBarTextBoxTemplate",
  "open-with": "NSActionTemplate",
  "open-path-in-terminal": "NSComputer",
  "return-to-single-chat": "NSGoBackTemplate",
  delete: "NSTrashFull",
};

function resolveContextMenuIcon(iconKey: ContextMenuIconKey): Electron.NativeImage | undefined {
  if (process.platform !== "darwin") return undefined;
  if (contextMenuIconCache.has(iconKey)) {
    return contextMenuIconCache.get(iconKey) ?? undefined;
  }

  try {
    const image = nativeImage
      .createFromNamedImage(CONTEXT_MENU_NATIVE_IMAGE_NAMES[iconKey])
      .resize({
        width: 14,
        height: 14,
      });
    if (image.isEmpty()) {
      contextMenuIconCache.set(iconKey, null);
      return undefined;
    }
    image.setTemplateImage(true);
    contextMenuIconCache.set(iconKey, image);
    return image;
  } catch {
    contextMenuIconCache.set(iconKey, null);
    return undefined;
  }
}

const CONTEXT_MENU_NATIVE_SHORTCUTS: Readonly<Record<ContextMenuShortcutKey, string>> = {
  pin: "Alt+CmdOrCtrl+P",
  rename: "Alt+CmdOrCtrl+R",
  "mark-unread": "Shift+CmdOrCtrl+U",
  archive: "Shift+CmdOrCtrl+A",
};

function resolveContextMenuShortcut(shortcutKey: ContextMenuShortcutKey): string {
  return CONTEXT_MENU_NATIVE_SHORTCUTS[shortcutKey];
}
let updatePollTimer: ReturnType<typeof setInterval> | null = null;
let updateStartupTimer: ReturnType<typeof setTimeout> | null = null;
let updateCheckInFlight = false;
let updateDownloadInFlight = false;
let activeUpdateCheck: Promise<void> | null = null;
let settleActiveUpdateCheck: (() => void) | null = null;
let activeUpdateDownload: Promise<{ accepted: boolean; completed: boolean }> | null = null;
let updaterConfigured = false;
// A Mac build without a Developer ID only announces new versions (macUpdateNotice.ts).
let macUpdateNoticeOnly = false;
let updateState: DesktopUpdateState = initialUpdateState();
let updateBackgroundedAtMs: number | null = null;
let updateBackgroundBlurTimer: ReturnType<typeof setTimeout> | null = null;
let updateCheckTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
let updateDownloadStallTimer: ReturnType<typeof setTimeout> | null = null;
let updateInstallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let automaticUpdateActivitySuppressed = false;
let updateDownloadCancellationToken: CancellationToken | null = null;
let rejectUpdateDownloadStall: ((error: Error) => void) | null = null;
let lastUpdateDownloadProgressSample: DownloadProgressSample | null = null;
let stalledDownloadCancellationSuppressionsRemaining = 0;
let stalledDownloadCancellationSuppressionExpiresAtMs = 0;
let downloadedUpdateArtifact: {
  readonly version: string;
  readonly identity: UpdateArtifactIdentity;
} | null = null;
let downloadedUpdateIdentityTask: Promise<void> | null = null;
let activeUpdateInstallHandoff: UpdateInstallHandoffExpectation | null = null;
const pendingUpdateCacheClearQueue = new PendingUpdateCacheClearQueue();
let officialUpdateReleaseUrl: string | null = null;
const updateFeedRouter = new UpdateFeedRouter({
  getUpdater: () => autoUpdater,
  resolveFeeds: async () =>
    resolveDesktopUpdateFeeds({
      mirrors: resolveDesktopUpdateMirrors(process.env),
      channel: resolveMossDownloadChannel({
        // The server's settings file; it keeps the account's lane on the managed instances.
        lane: await readAccessLaneFromSettingsFile(Path.join(STATE_DIR, "settings.json")),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    }),
});

function resolveUpdaterErrorContext(): DesktopUpdateErrorContext {
  if (isUpdaterInstallPreparing || isUpdaterQuitAndInstallInFlight) return "install";
  if (updateDownloadInFlight) return "download";
  if (updateCheckInFlight) return "check";
  return updateState.errorContext;
}

function clearUpdaterInstallInFlightAfterError(input?: {
  readonly preservePendingPreparation?: boolean;
}): boolean {
  const preparationCancelled = updateInstallPreparation.cancel();
  if (preparationCancelled && input?.preservePendingPreparation) {
    return true;
  }
  if (!isUpdaterInstallPreparing && !isUpdaterQuitAndInstallInFlight) {
    return preparationCancelled;
  }
  isUpdaterInstallPreparing = false;
  isUpdaterQuitAndInstallInFlight = false;
  activeUpdateInstallHandoff = null;
  isQuitting = false;
  return preparationCancelled;
}

function deferDesktopQuitUntilUpdaterSettles(reason: string): void {
  const deferred = deferredDesktopQuitIntent.defer(reason);
  writeDesktopLogHeader(
    deferred
      ? `${reason} deferred until updater install preparation settles`
      : `${reason} waiting for previously deferred quit after updater install preparation`,
  );
}

function replayDeferredDesktopQuitAfterUpdaterSettles(): boolean {
  const outcome = settleDeferredDesktopQuitAfterUpdaterFailure(deferredDesktopQuitIntent, {
    replayQuit: (intent) => {
      writeDesktopLogHeader(`${intent.reason} replaying deferred quit after updater settled`);
      requestGracefulAppQuit(intent.reason);
    },
    // Preflight callers only need to replay a pending quit. Full install
    // recovery separately decides whether the stopped backend must be resumed.
    resumeApp: () => undefined,
  });
  return outcome !== "resumed-app";
}

function recoverDesktopAfterUpdaterInstallFailure(): void {
  if (replayDeferredDesktopQuitAfterUpdaterSettles()) return;

  // A second updater failure signal can race the replay above (for example,
  // before-quit handoff validation followed by the cancelled preparation).
  // Once graceful shutdown owns the lifecycle, do not revive the backend or
  // enqueue another quit chain.
  if (desktopShutdownPromise !== null || isQuitting) {
    return;
  }

  // The backend was already stopped for install preparation. When no quit was
  // requested in the meantime, restore the live app and its update polling.
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (process.platform === "win32") {
        mainWindow.setSkipTaskbar(false);
      }
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
    } catch {
      // Best-effort window restore when recovering from a failed updater handoff.
    }
  }
  startBackend();
  scheduleUpdatePoll();
}

function clearUpdateInstallWatchdogTimer(): void {
  if (updateInstallWatchdogTimer) {
    clearTimeout(updateInstallWatchdogTimer);
    updateInstallWatchdogTimer = null;
  }
}

function getUpdateInstallMarkerPath(): string {
  return Path.join(app.getPath("userData"), UPDATE_INSTALL_MARKER_FILE_NAME);
}

function recordInstallMarkerFailure(
  nowIso: string,
  expected: UpdateInstallHandoffExpectation | null,
): number {
  if (!expected) {
    console.error(
      "[desktop-updater] Could not record durable install failure without an exact active attempt.",
    );
    return Math.max(1, updateState.installFailureCount + 1);
  }
  const result = recordInstallMarkerFailureSync(getUpdateInstallMarkerPath(), expected, nowIso);
  if (result.status === "missing" || result.status === "invalid") {
    console.error(
      `[desktop-updater] Could not record durable install failure: marker is ${result.status}${result.status === "invalid" ? ` (${result.error})` : ""}.`,
    );
    return Math.max(1, updateState.installFailureCount + 1);
  }
  if (result.status === "mismatch") {
    console.error(
      "[desktop-updater] Refusing to record install failure against a different durable attempt.",
    );
    return Math.max(1, updateState.installFailureCount + 1);
  }
  if (result.status === "write-failed") {
    console.error(
      `[desktop-updater] Failed to persist install failure marker: ${formatErrorMessage(result.error)}`,
    );
  }
  return result.marker.consecutiveFailures;
}

async function logMacUpdateDiagnostics(context: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    const diagnostics = await Promise.race([
      collectMacUpdateDiagnostics(APP_USER_MODEL_ID),
      new Promise<string>((resolve) => {
        timeout = setTimeout(
          () => resolve("Diagnostic collection timed out."),
          AUTO_UPDATE_DIAGNOSTICS_TIMEOUT_MS,
        );
      }),
    ]);
    if (diagnostics) {
      console.info(`[desktop-updater] diagnostics (${context})\n${diagnostics}`);
    }
  } catch (error) {
    console.info(
      `[desktop-updater] diagnostics (${context}) unavailable: ${formatErrorMessage(error)}`,
    );
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

// quitAndInstall() is a fire-and-forget void call with no success signal: when
// the OS installer silently fails the app never quits and the user is left with
// no feedback (the "update doesn't work for some people" report). If the process
// is still alive after the watchdog window, recover and surface an actionable
// install failure so the UI can offer the manual-download fallback.
function armInstallWatchdog(): void {
  clearUpdateInstallWatchdogTimer();
  updateInstallWatchdogTimer = setTimeout(() => {
    updateInstallWatchdogTimer = null;
    if (!isUpdaterQuitAndInstallInFlight) {
      return;
    }
    const failedHandoff = activeUpdateInstallHandoff;
    clearUpdaterInstallInFlightAfterError();
    const consecutiveFailures = recordInstallMarkerFailure(new Date().toISOString(), failedHandoff);
    setUpdateState({
      ...reduceDesktopUpdateStateOnInstallFailure(
        updateState,
        "The update couldn’t be installed automatically.",
      ),
      installFailureCount: consecutiveFailures,
    });
    console.error(
      "[desktop-updater] quitAndInstall did not exit the app within the watchdog window; surfacing manual-download fallback.",
    );
    recoverDesktopAfterUpdaterInstallFailure();
  }, AUTO_UPDATE_INSTALL_WATCHDOG_MS);
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: "hoola-local",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  {
    scheme: DESKTOP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      // Let V8 persist compiled bytecode for renderer bundles served over this scheme
      // (Chromium only code-caches http(s) by default), so cold launches skip
      // recompiling the multi-MB app bundle.
      codeCache: true,
    },
  },
  {
    scheme: LOCAL_HTML_PREVIEW_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      // Local pages run in an opaque sandbox origin; their module scripts and fonts
      // load from their own folder through CORS (the page policy allows exactly that).
      corsEnabled: true,
    },
  },
  {
    scheme: "moss-mcp-sandbox",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function resolveAppRoot(): string {
  if (!app.isPackaged) {
    return ROOT_DIR;
  }
  // The archive this code runs from: app.getAppPath() for the installed code, the store's archive
  // for a code update (codeUpdateBoot.ts). Computed here, not read from ROOT_DIR: this runs during
  // module initialisation (captureStartupBundleIdentity), before that constant exists.
  return Path.resolve(__dirname, "../../..");
}

/**
 * Read the baked-in app-update.yml config (if applicable). The file ships inside
 * the package and never changes at runtime, so the parsed result is cached to keep
 * repeated callers off the synchronous-FS path on the main thread.
 */
function readAppUpdateYml(): Record<string, string> | null {
  if (appUpdateYmlCache !== undefined) {
    return appUpdateYmlCache;
  }
  appUpdateYmlCache = parseAppUpdateYml();
  return appUpdateYmlCache;
}

function parseAppUpdateYml(): Record<string, string> | null {
  try {
    // electron-updater reads from process.resourcesPath in packaged builds,
    // or dev-app-update.yml via app.getAppPath() in dev.
    const ymlPath = app.isPackaged
      ? Path.join(process.resourcesPath, "app-update.yml")
      : Path.join(app.getAppPath(), "dev-app-update.yml");
    const raw = FS.readFileSync(ymlPath, "utf-8");
    // The YAML is simple key-value pairs — avoid pulling in a YAML parser by
    // doing a line-based parse (fields: provider, owner, repo, releaseType, …).
    const entries: Record<string, string> = {};
    for (const line of raw.split("\n")) {
      const match = line.match(/^(\w+):\s*(.+)$/);
      if (match?.[1] && match[2]) entries[match[1]] = match[2].trim();
    }
    return entries.provider ? entries : null;
  } catch {
    return null;
  }
}

function normalizeFullCommitHash(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  if (!COMMIT_HASH_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

function normalizeCommitHash(value: unknown): string | null {
  return normalizeFullCommitHash(value)?.slice(0, COMMIT_HASH_DISPLAY_LENGTH) ?? null;
}

function resolveEmbeddedFullCommitHash(): string | null {
  // A code update names its own commit; package.json keeps naming the installed shell's.
  try {
    const identity = JSON.parse(
      FS.readFileSync(Path.join(__dirname, "moss-code.json"), "utf8"),
    ) as {
      commit?: unknown;
    };
    const commit = normalizeFullCommitHash(identity.commit);
    if (commit) return commit;
  } catch {
    // Not a code update.
  }
  const packageJsonPath = Path.join(resolveAppRoot(), "package.json");
  if (!FS.existsSync(packageJsonPath)) {
    return null;
  }

  try {
    const raw = FS.readFileSync(packageJsonPath, "utf8");
    const parsed = JSON.parse(raw) as { mossCommitHash?: unknown };
    return normalizeFullCommitHash(parsed.mossCommitHash);
  } catch {
    return null;
  }
}

function resolveEmbeddedCommitHash(): string | null {
  return normalizeCommitHash(resolveEmbeddedFullCommitHash());
}

function resolveBackendCommitHash(): string | null {
  if (app.isPackaged) return resolveEmbeddedFullCommitHash();
  return normalizeFullCommitHash(process.env.MOSS_COMMIT_HASH);
}

declare const __MOSS_WINDOWS_UPDATER_PUBLISHER__: string;

function resolveEmbeddedWindowsPublisherSubjects(): string[] {
  if (!app.isPackaged || process.platform !== "win32") {
    return [];
  }

  const subject = __MOSS_WINDOWS_UPDATER_PUBLISHER__.trim();
  return subject ? [subject] : [];
}

function resolveAboutCommitHash(): string | null {
  if (aboutCommitHashCache !== undefined) {
    return aboutCommitHashCache;
  }

  const envCommitHash = normalizeCommitHash(process.env.MOSS_COMMIT_HASH);
  if (envCommitHash) {
    aboutCommitHashCache = envCommitHash;
    return aboutCommitHashCache;
  }

  // Only packaged builds are required to expose commit metadata.
  if (!app.isPackaged) {
    aboutCommitHashCache = null;
    return aboutCommitHashCache;
  }

  aboutCommitHashCache = resolveEmbeddedCommitHash();

  return aboutCommitHashCache;
}

function resolveBackendEntry(): string {
  return Path.join(resolveAppRoot(), "apps/server/dist/index.mjs");
}

function resolveBackendCwd(): string {
  if (!app.isPackaged) {
    return resolveAppRoot();
  }
  return OS.homedir();
}

async function requireCurrentDesktopMigrationBundle(): Promise<boolean> {
  try {
    const mismatch = inspectDesktopMigrationRuntimeIdentity({
      appRoot: resolveAppRoot(),
      isPackaged: app.isPackaged,
      embeddedDigest: embeddedDesktopMigrationRuntimeSourceDigest(),
    });
    return mismatch ? rejectDesktopMigrationBundleMismatch(mismatch) : true;
  } catch (error) {
    return rejectUnverifiableDesktopMigrationBundle(error);
  }
}

async function rejectUnverifiableDesktopMigrationBundle(error: unknown): Promise<false> {
  const message = formatErrorMessage(error);
  writeDesktopLogHeader(`migration bundle source check failed message=${message}`);
  await dialog.showMessageBox({
    type: "error",
    title: desktopText({
      en: "Moss could not verify its server build",
      "zh-CN": "Moss 无法验证它的服务器构建",
      ja: "Moss がサーバービルドを検証できませんでした",
      ko: "Moss가 서버 빌드를 확인하지 못했습니다",
      de: "Moss konnte seinen Server-Build nicht überprüfen",
      fr: "Moss n’a pas pu vérifier sa version du serveur",
      es: "Moss no pudo verificar su compilación del servidor",
      "pt-BR": "O Moss não conseguiu verificar o build do servidor",
      ru: "Moss не удалось проверить сборку сервера",
      pl: "Moss nie może zweryfikować kompilacji serwera",
      sv: "Moss kunde inte verifiera sitt serverbygge",
    }),
    message: desktopText({
      en: "The migration source could not be checked safely.",
      "zh-CN": "无法安全地检查迁移代码。",
      ja: "移行コードを安全に確認できませんでした。",
      ko: "마이그레이션 코드를 안전하게 확인할 수 없습니다.",
      de: "Der Migrationscode konnte nicht sicher geprüft werden.",
      fr: "Le code de migration n’a pas pu être vérifié en toute sécurité.",
      es: "No se pudo comprobar de forma segura el código de migración.",
      "pt-BR": "Não foi possível verificar o código de migração com segurança.",
      ru: "Не удалось безопасно проверить код миграции.",
      pl: "Nie udało się bezpiecznie sprawdzić kodu migracji.",
      sv: "Migreringskoden kunde inte kontrolleras på ett säkert sätt.",
    }),
    detail: desktopText(
      {
        en: "{message}\n\nRebuild with bun run build:desktop before starting Moss. The database was not opened.",
        "zh-CN":
          "{message}\n\n请先运行 bun run build:desktop 重新构建，再启动 Moss。数据库没有被打开。",
        ja: "{message}\n\nMoss を起動する前に bun run build:desktop で再ビルドしてください。データベースは開かれていません。",
        ko: "{message}\n\nMoss를 시작하기 전에 bun run build:desktop으로 다시 빌드하세요. 데이터베이스는 열리지 않았습니다.",
        de: "{message}\n\nBaue Moss mit bun run build:desktop neu, bevor du es startest. Die Datenbank wurde nicht geöffnet.",
        fr: "{message}\n\nRecompilez avec bun run build:desktop avant de démarrer Moss. La base de données n’a pas été ouverte.",
        es: "{message}\n\nVuelve a compilar con bun run build:desktop antes de iniciar Moss. La base de datos no se abrió.",
        "pt-BR":
          "{message}\n\nRecompile com bun run build:desktop antes de iniciar o Moss. O banco de dados não foi aberto.",
        ru: "{message}\n\nПересоберите приложение командой bun run build:desktop, прежде чем запускать Moss. База данных не открывалась.",
        pl: "{message}\n\nPrzed uruchomieniem Moss przebuduj go poleceniem bun run build:desktop. Baza danych nie została otwarta.",
        sv: "{message}\n\nBygg om med bun run build:desktop innan du startar Moss. Databasen öppnades inte.",
      },
      { message },
    ),
    buttons: nativeDialogButtons(["Quit"]),
    defaultId: 0,
    noLink: true,
  });
  requestGracefulAppQuit("migration bundle source check failed");
  return false;
}

async function rejectDesktopMigrationBundleMismatch(
  mismatch: MigrationRuntimeIdentityMismatch,
): Promise<false> {
  writeDesktopLogHeader(
    `migration bundle source mismatch expected=${mismatch.expectedDigest} actual=${mismatch.actualDigest}`,
  );
  await dialog.showMessageBox({
    type: "error",
    title: desktopText({
      en: "Moss's server build is stale",
      "zh-CN": "Moss 的服务器构建已过期",
      ja: "Moss のサーバービルドが古くなっています",
      ko: "Moss 서버 빌드가 오래되었습니다",
      de: "Der Server-Build von Moss ist veraltet",
      fr: "La version du serveur de Moss est obsolète",
      es: "La compilación del servidor de Moss está desactualizada",
      "pt-BR": "O build do servidor do Moss está desatualizado",
      ru: "Сборка сервера Moss устарела",
      pl: "Kompilacja serwera Moss jest nieaktualna",
      sv: "Moss serverbygge är inaktuellt",
    }),
    message: desktopText({
      en: "The built migration code does not match this checkout.",
      "zh-CN": "已构建的迁移代码与当前检出不一致。",
      ja: "ビルド済みの移行コードがこのチェックアウトと一致しません。",
      ko: "빌드된 마이그레이션 코드가 현재 체크아웃과 일치하지 않습니다.",
      de: "Der gebaute Migrationscode passt nicht zu diesem Checkout.",
      fr: "Le code de migration compilé ne correspond pas à cette copie de travail.",
      es: "El código de migración compilado no coincide con esta copia de trabajo.",
      "pt-BR": "O código de migração compilado não corresponde a este checkout.",
      ru: "Собранный код миграций не совпадает с текущей рабочей копией.",
      pl: "Zbudowany kod migracji nie pasuje do tej kopii roboczej.",
      sv: "Den byggda migreringskoden matchar inte den här utcheckningen.",
    }),
    detail: desktopText(
      {
        en: "Expected {expected}, but the desktop bundle contains {actual}.\n\nRebuild with bun run build:desktop before starting Moss. The database was not opened.",
        "zh-CN":
          "预期为 {expected}，但桌面包中是 {actual}。\n\n请先运行 bun run build:desktop 重新构建，再启动 Moss。数据库没有被打开。",
        ja: "{expected} のはずが、デスクトップバンドルには {actual} が含まれています。\n\nMoss を起動する前に bun run build:desktop で再ビルドしてください。データベースは開かれていません。",
        ko: "{expected}이(가) 필요하지만 데스크톱 번들에는 {actual}이(가) 들어 있습니다.\n\nMoss를 시작하기 전에 bun run build:desktop으로 다시 빌드하세요. 데이터베이스는 열리지 않았습니다.",
        de: "Erwartet wurde {expected}, aber das Desktop-Bundle enthält {actual}.\n\nBaue Moss mit bun run build:desktop neu, bevor du es startest. Die Datenbank wurde nicht geöffnet.",
        fr: "{expected} était attendu, mais le paquet de bureau contient {actual}.\n\nRecompilez avec bun run build:desktop avant de démarrer Moss. La base de données n’a pas été ouverte.",
        es: "Se esperaba {expected}, pero el paquete de escritorio contiene {actual}.\n\nVuelve a compilar con bun run build:desktop antes de iniciar Moss. La base de datos no se abrió.",
        "pt-BR":
          "Era esperado {expected}, mas o pacote do desktop contém {actual}.\n\nRecompile com bun run build:desktop antes de iniciar o Moss. O banco de dados não foi aberto.",
        ru: "Ожидалось {expected}, но в пакете приложения находится {actual}.\n\nПересоберите приложение командой bun run build:desktop, прежде чем запускать Moss. База данных не открывалась.",
        pl: "Oczekiwano {expected}, ale pakiet aplikacji zawiera {actual}.\n\nPrzed uruchomieniem Moss przebuduj go poleceniem bun run build:desktop. Baza danych nie została otwarta.",
        sv: "Förväntade {expected}, men skrivbordspaketet innehåller {actual}.\n\nBygg om med bun run build:desktop innan du startar Moss. Databasen öppnades inte.",
      },
      { expected: mismatch.expectedDigest, actual: mismatch.actualDigest },
    ),
    buttons: nativeDialogButtons(["Quit"]),
    defaultId: 0,
    noLink: true,
  });
  requestGracefulAppQuit("stale migration bundle");
  return false;
}

function desktopMigrationRecoveryPaths(): DesktopMigrationRecoveryPaths {
  return resolveDesktopMigrationRecoveryPaths({
    baseDir: BASE_DIR,
    appRoot: resolveAppRoot(),
    isDevelopment,
  });
}

function isDesktopMigrationRecoveryPending(): boolean {
  try {
    // Deliberately not "a marker exists": while the backend still has resume
    // attempts left, a failed start is an ordinary restart, not a recovery
    // prompt. Escalating early would bury the self-heal under a dialog.
    return requiresDesktopMigrationRecovery(desktopMigrationRecoveryPaths());
  } catch (error) {
    // An unreadable marker path must not break crash supervision.
    writeDesktopLogHeader(
      `migration recovery marker check failed message=${formatErrorMessage(error)}`,
    );
    return false;
  }
}

/** Joins user-facing options as "a, b or c". */
function formatRecoveryOptionList(options: ReadonlyArray<string>): string {
  if (options.length <= 1) return options[0] ?? "";
  return `${options.slice(0, -1).join(desktopText({ en: ", ", "zh-CN": "、", ja: "、", ko: ", ", de: ", ", fr: ", ", es: ", ", "pt-BR": ", ", ru: ", ", pl: ", ", sv: ", " }))}${desktopText({ en: " or ", "zh-CN": " 或 ", ja: "、または", ko: " 또는 ", de: " oder ", fr: " ou ", es: " o ", "pt-BR": " ou ", ru: " или ", pl: " lub ", sv: " eller " })}${options[options.length - 1]}`;
}

async function handleDesktopMigrationRecovery(): Promise<DesktopMigrationRecoveryOutcome> {
  const paths = desktopMigrationRecoveryPaths();
  desktopStartupBlockedForDatabaseRestore = true;
  const outcome = await recoverDesktopMigrationIfRequired({
    // The gate opens only once the backend has spent its resume budget, while
    // the post-restore verification checks the marker file itself.
    requiresRecovery: () => requiresDesktopMigrationRecovery(paths),
    markerRemains: () => hasPendingDesktopMigrationRecovery(paths),
    choose: async ({ previousFailure }) => {
      // The user is here because Moss cannot open its database, so the
      // in-app update button is unreachable by definition. A newer build is
      // often the actual fix, and this dialog is the only surface left to
      // offer it from: installing it in place when the updater can reach the
      // feed, and handing over the download page otherwise.
      const releaseUrl = updateState.releaseUrl;
      const canInstallUpdate = canInstallUpdateFromRecovery();
      const restoreFailed = previousFailure?.attempt === "restore";
      const choices: Array<{
        readonly label: string;
        readonly detail: string;
        readonly decision: DesktopMigrationRecoveryDecision;
      }> = [
        restoreFailed
          ? {
              label: "Try restore again",
              detail: desktopText({
                en: "retry the verified backup restore",
                "zh-CN": "重试恢复已验证的备份",
                ja: "検証済みバックアップの復元を再試行する",
                ko: "검증된 백업 복원 다시 시도",
                de: "die überprüfte Sicherung erneut wiederherstellen",
                fr: "réessayer de restaurer la sauvegarde vérifiée",
                es: "volver a intentar restaurar la copia verificada",
                "pt-BR": "tentar restaurar novamente o backup verificado",
                ru: "повторить восстановление из проверенной копии",
                pl: "ponowić przywracanie zweryfikowanej kopii",
                sv: "försöka återställa den verifierade säkerhetskopian igen",
              }),
              decision: "restore",
            }
          : {
              label: "Restore backup and restart",
              detail: desktopText({
                en: "restore the verified pre-migration backup and restart",
                "zh-CN": "恢复迁移前已验证的备份并重启",
                ja: "移行前の検証済みバックアップを復元して再起動する",
                ko: "마이그레이션 전 검증된 백업을 복원하고 재시작",
                de: "die überprüfte Sicherung von vor der Migration wiederherstellen und neu starten",
                fr: "restaurer la sauvegarde vérifiée d’avant la migration et redémarrer",
                es: "restaurar la copia verificada previa a la migración y reiniciar",
                "pt-BR": "restaurar o backup verificado de antes da migração e reiniciar",
                ru: "восстановить проверенную копию, сделанную до миграции, и перезапустить",
                pl: "przywrócić zweryfikowaną kopię sprzed migracji i uruchomić ponownie",
                sv: "återställa den verifierade säkerhetskopian från före migreringen och starta om",
              }),
              decision: "restore",
            },
      ];
      if (canInstallUpdate) {
        choices.push({
          label: "Update Moss and restart",
          detail: desktopText({
            en: "install the newest Moss release, which may already contain the fix",
            "zh-CN": "安装最新的 Moss 版本（可能已包含修复）",
            ja: "修正が含まれている可能性がある最新の Moss をインストールする",
            ko: "수정 사항이 포함되었을 수 있는 최신 Moss 설치",
            de: "die neueste Moss-Version installieren, die den Fehler vielleicht schon behebt",
            fr: "installer la dernière version de Moss, qui contient peut-être déjà le correctif",
            es: "instalar la versión más reciente de Moss, que quizá ya incluya la solución",
            "pt-BR": "instalar a versão mais recente do Moss, que talvez já traga a correção",
            ru: "установить новейшую версию Moss, в которой ошибка, возможно, уже исправлена",
            pl: "zainstalować najnowszą wersję Moss, która może już zawierać poprawkę",
            sv: "installera den senaste versionen av Moss, som kanske redan innehåller korrigeringen",
          }),
          decision: "install-update",
        });
      }
      if (releaseUrl !== null) {
        choices.push({
          label: "Download latest release",
          detail: canInstallUpdate
            ? desktopText({
                en: "download that release in a browser",
                "zh-CN": "在浏览器中下载该版本",
                ja: "そのバージョンをブラウザでダウンロードする",
                ko: "브라우저에서 해당 버전 다운로드",
                de: "diese Version im Browser herunterladen",
                fr: "télécharger cette version dans un navigateur",
                es: "descargar esa versión en un navegador",
                "pt-BR": "baixar essa versão no navegador",
                ru: "скачать эту версию в браузере",
                pl: "pobrać tę wersję w przeglądarce",
                sv: "ladda ned den versionen i en webbläsare",
              })
            : desktopText({
                en: "download the latest Moss release in a browser",
                "zh-CN": "在浏览器中下载最新的 Moss 版本",
                ja: "最新の Moss をブラウザでダウンロードする",
                ko: "브라우저에서 최신 Moss 다운로드",
                de: "die neueste Moss-Version im Browser herunterladen",
                fr: "télécharger la dernière version de Moss dans un navigateur",
                es: "descargar la versión más reciente de Moss en un navegador",
                "pt-BR": "baixar a versão mais recente do Moss no navegador",
                ru: "скачать последнюю версию Moss в браузере",
                pl: "pobrać najnowszą wersję Moss w przeglądarce",
                sv: "ladda ned den senaste versionen av Moss i en webbläsare",
              }),
          decision: "open-release-page",
        });
      }
      choices.push({
        label: "Quit",
        detail: desktopText({
          en: "quit without opening the database",
          "zh-CN": "退出，不打开数据库",
          ja: "データベースを開かずに終了する",
          ko: "데이터베이스를 열지 않고 종료",
          de: "beenden, ohne die Datenbank zu öffnen",
          fr: "quitter sans ouvrir la base de données",
          es: "salir sin abrir la base de datos",
          "pt-BR": "sair sem abrir o banco de dados",
          ru: "выйти, не открывая базу данных",
          pl: "zakończyć bez otwierania bazy danych",
          sv: "avsluta utan att öppna databasen",
        }),
        decision: "quit",
      });

      const options = formatRecoveryOptionList(choices.map((choice) => choice.detail));
      const result = await dialog.showMessageBox({
        type: previousFailure === null ? "warning" : "error",
        title:
          previousFailure === null
            ? desktopText({
                en: "Moss needs to recover its database",
                "zh-CN": "Moss 需要恢复数据库",
                ja: "Moss はデータベースを復旧する必要があります",
                ko: "Moss에서 데이터베이스를 복구해야 합니다",
                de: "Moss muss seine Datenbank wiederherstellen",
                fr: "Moss doit récupérer sa base de données",
                es: "Moss necesita recuperar su base de datos",
                "pt-BR": "O Moss precisa recuperar o banco de dados",
                ru: "Moss нужно восстановить базу данных",
                pl: "Moss musi odzyskać bazę danych",
                sv: "Moss behöver återställa sin databas",
              })
            : restoreFailed
              ? desktopText({
                  en: "Migration recovery failed",
                  "zh-CN": "迁移恢复失败",
                  ja: "移行の復旧に失敗しました",
                  ko: "마이그레이션 복구에 실패했습니다",
                  de: "Wiederherstellung der Migration fehlgeschlagen",
                  fr: "Échec de la récupération de la migration",
                  es: "Falló la recuperación de la migración",
                  "pt-BR": "Falha na recuperação da migração",
                  ru: "Не удалось восстановить миграцию",
                  pl: "Odzyskiwanie migracji nie powiodło się",
                  sv: "Återställningen av migreringen misslyckades",
                })
              : desktopText({
                  en: "Moss could not update itself",
                  "zh-CN": "Moss 无法自行更新",
                  ja: "Moss をアップデートできませんでした",
                  ko: "Moss를 업데이트하지 못했습니다",
                  de: "Moss konnte sich nicht aktualisieren",
                  fr: "Moss n’a pas pu se mettre à jour",
                  es: "Moss no pudo actualizarse",
                  "pt-BR": "O Moss não conseguiu se atualizar",
                  ru: "Moss не удалось обновиться",
                  pl: "Moss nie może się zaktualizować",
                  sv: "Moss kunde inte uppdatera sig själv",
                }),
        message:
          previousFailure === null
            ? desktopText({
                en: "Moss stopped a database migration before it could finish safely.",
                "zh-CN": "Moss 在数据库迁移安全完成前停止了它。",
                ja: "データベースの移行が安全に完了する前に、Moss が移行を停止しました。",
                ko: "데이터베이스 마이그레이션이 안전하게 끝나기 전에 Moss가 중지했습니다.",
                de: "Moss hat eine Datenbankmigration angehalten, bevor sie sicher abgeschlossen war.",
                fr: "Moss a arrêté une migration de la base de données avant qu’elle ne se termine en toute sécurité.",
                es: "Moss detuvo una migración de la base de datos antes de que terminara de forma segura.",
                "pt-BR":
                  "O Moss interrompeu uma migração do banco de dados antes que ela terminasse com segurança.",
                ru: "Moss остановил миграцию базы данных до её безопасного завершения.",
                pl: "Moss zatrzymał migrację bazy danych, zanim bezpiecznie się zakończyła.",
                sv: "Moss stoppade en databasmigrering innan den hann slutföras säkert.",
              })
            : restoreFailed
              ? desktopText({
                  en: "The saved database backup could not be restored.",
                  "zh-CN": "无法恢复已保存的数据库备份。",
                  ja: "保存済みのデータベースバックアップを復元できませんでした。",
                  ko: "저장된 데이터베이스 백업을 복원할 수 없습니다.",
                  de: "Die gespeicherte Datenbanksicherung konnte nicht wiederhergestellt werden.",
                  fr: "La sauvegarde enregistrée de la base de données n’a pas pu être restaurée.",
                  es: "No se pudo restaurar la copia de seguridad guardada de la base de datos.",
                  "pt-BR": "Não foi possível restaurar o backup salvo do banco de dados.",
                  ru: "Не удалось восстановить сохранённую копию базы данных.",
                  pl: "Nie udało się przywrócić zapisanej kopii bazy danych.",
                  sv: "Den sparade säkerhetskopian av databasen kunde inte återställas.",
                })
              : desktopText({
                  en: "The newest Moss release could not be installed.",
                  "zh-CN": "无法安装最新的 Moss 版本。",
                  ja: "最新の Moss をインストールできませんでした。",
                  ko: "최신 Moss를 설치할 수 없습니다.",
                  de: "Die neueste Moss-Version konnte nicht installiert werden.",
                  fr: "La dernière version de Moss n’a pas pu être installée.",
                  es: "No se pudo instalar la versión más reciente de Moss.",
                  "pt-BR": "Não foi possível instalar a versão mais recente do Moss.",
                  ru: "Не удалось установить последнюю версию Moss.",
                  pl: "Nie udało się zainstalować najnowszej wersji Moss.",
                  sv: "Den senaste versionen av Moss kunde inte installeras.",
                }),
        detail: `${previousFailure === null ? "" : `${previousFailure.message}\n\n`}${desktopText({ en: "You can {options}. No provider or chat process will start until recovery succeeds.", "zh-CN": "你可以{options}。恢复成功前，不会启动任何服务商或对话进程。", ja: "{options}ことができます。復旧が完了するまで、プロバイダーやチャットのプロセスは起動しません。", ko: "{options} 중에서 선택할 수 있습니다. 복구가 완료될 때까지 제공자나 채팅 프로세스는 시작되지 않습니다.", de: "Du kannst {options}. Bis die Wiederherstellung gelingt, startet kein Anbieter- oder Chat-Prozess.", fr: "Vous pouvez {options}. Aucun processus de fournisseur ou de conversation ne démarrera avant la fin de la récupération.", es: "Puedes {options}. No se iniciará ningún proceso de proveedor ni de chat hasta que la recuperación termine.", "pt-BR": "Você pode {options}. Nenhum processo de provedor ou de conversa será iniciado até a recuperação terminar.", ru: "Вы можете {options}. Пока восстановление не завершится, процессы провайдеров и чатов не запустятся.", pl: "Możesz {options}. Dopóki odzyskiwanie się nie powiedzie, nie uruchomi się żaden proces dostawcy ani czatu.", sv: "Du kan {options}. Inga leverantörs- eller chattprocesser startar förrän återställningen har lyckats." }, { options })}`,
        buttons: nativeDialogButtons(choices.map((choice) => choice.label)),
        defaultId: 0,
        cancelId: choices.length - 1,
        noLink: true,
      });
      return choices[result.response]?.decision ?? "quit";
    },
    installUpdate: installLatestUpdateForMigrationRecovery,
    openReleasePage: () => {
      const releaseUrl = updateState.releaseUrl;
      if (releaseUrl !== null) void shell.openExternal(releaseUrl);
    },
    restore: () =>
      restoreDesktopMigrationBackup({
        executablePath: process.execPath,
        nodeArgs: backendNodeArgs(),
        paths,
        cwd: resolveBackendCwd(),
        env: process.env,
      }),
    requestRestart: () => app.relaunch(),
    requestQuit: (reason) => requestGracefulAppQuit(reason),
    formatError: formatErrorMessage,
    log: writeDesktopLogHeader,
  });
  if (outcome === "continue") {
    desktopStartupBlockedForDatabaseRestore = false;
  }
  return outcome;
}

function resolveDesktopStaticDir(): string | null {
  const appRoot = resolveAppRoot();
  const candidates = [
    Path.join(appRoot, "apps/server/dist/client"),
    Path.join(appRoot, "apps/web/dist"),
  ];

  for (const candidate of candidates) {
    if (FS.existsSync(Path.join(candidate, "index.html"))) {
      return candidate;
    }
  }

  return null;
}

interface ServedStaticRoot {
  readonly dir: string;
  /** True when serving a real-disk snapshot instead of reading through the asar. */
  readonly snapshotted: boolean;
}

interface BundleIdentity {
  readonly path: string;
  readonly signature: BundleSignature | null;
}

class BundleChangedDuringStartupError extends Error {
  readonly bundlePath: string;
  readonly baseline: BundleSignature | null;
  readonly current: BundleSignature | null;

  constructor(input: {
    bundlePath: string;
    baseline: BundleSignature | null;
    current: BundleSignature | null;
  }) {
    super("The packaged application changed while its static assets were being prepared.");
    this.name = "BundleChangedDuringStartupError";
    this.bundlePath = input.bundlePath;
    this.baseline = input.baseline;
    this.current = input.current;
  }
}

// Code updates (CODE-UPDATES.md): the shell's boot entry chose the code this process runs; this
// code tells it when it is healthy and, with the switch on, looks for the next code update.
const codeUpdateBoot = readCodeUpdateBootHandle();
const codeUpdateHealth = createCodeUpdateHealthTracker({
  onHealthy: () => {
    // With the switch off there is no boot handle: nothing is logged, nothing is scheduled.
    if (!codeUpdateBoot) return;
    writeDesktopLogHeader(`code-update healthy id=${codeUpdateBoot.id ?? "installed"}`);
    codeUpdateBoot.reportHealthy();
    scheduleCodeUpdateChecks();
  },
  onProblem: (reason) => {
    if (codeUpdateBoot?.trial) writeDesktopLogHeader(`code-update health problem ${reason}`);
  },
});
let codeUpdateTimer: NodeJS.Timeout | null = null;

function logCodeUpdateBoot(): void {
  if (!codeUpdateBoot) return;
  for (const event of codeUpdateBoot.events) {
    writeDesktopLogHeader(event);
    // A rejection (load-error, timeout, crash-loop, damaged, shell-changed) is reported through
    // the existing diagnostics event; the boot that decided it cannot report anything itself.
    const rejected = /^code-update rejected id=\S+ reason=(\S+)/u.exec(event);
    if (rejected) {
      trackBetaDiagnostics("update.error", {
        kind: "update",
        outcome: "error",
        errorContext: "install",
        message: `code update rolled back: ${rejected[1]}`,
      });
    }
  }
  writeDesktopLogHeader(
    `code-update running id=${codeUpdateBoot.id ?? "installed"} trial=${codeUpdateBoot.trial} commit=${resolveEmbeddedFullCommitHash() ?? "unknown"} shell=${codeUpdateBoot.shellCommit ?? "unknown"} root=${resolveAppRoot()}`,
  );
}

/**
 * Prepares the static snapshot the next start of a just-applied code update would otherwise copy
 * while 正在启动 Moss… is shown (3,800-6,000 files: 6-15 s on NVMe, about a minute on a slow disk).
 * Same key as computeServedStaticRoot, so that start finds it and reuses it. Runs in the
 * background and never prunes: the snapshot this process serves stays.
 */
async function prepareCodeUpdateStaticSnapshot(id: string, archive: string): Promise<void> {
  const signature = readBundleSignature(archive);
  if (!signature) return;
  const startedAtMs = Date.now();
  try {
    const snapshot = await ensureStaticSnapshot({
      sourceDir: Path.join(archive, "apps", "server", "dist", "client"),
      cacheRoot: Path.join(app.getPath("userData"), "static-snapshots"),
      signature: `${signature.size}-${signature.mtimeMs}-${signature.inode}`,
      prune: false,
    });
    writeDesktopLogHeader(
      `code-update static snapshot ${snapshot.reused ? "already there" : "prepared"} id=${id} in ${Date.now() - startedAtMs}ms`,
    );
  } catch (error) {
    // The next start copies it as it does today.
    writeDesktopLogHeader(
      `code-update static snapshot not prepared id=${id}: ${formatErrorMessage(error)}`,
    );
  }
}

/** The Settings switch for the preview channel: the marker file the boot reads at the next start. */
function previewChannelMarkerPath(): string {
  return Path.join(
    resolveCodeUpdateStoreDir({
      env: process.env,
      platform: process.platform,
      homeDir: OS.homedir(),
    }),
    CODE_UPDATE_PREVIEW_MARKER_FILE,
  );
}

async function readPreviewChannelState(): Promise<DesktopPreviewChannelState> {
  const supported = app.isPackaged && process.platform !== "darwin";
  const text = supported
    ? await FS.promises.readFile(previewChannelMarkerPath(), "utf8").catch(() => "")
    : "";
  return { supported, on: isCodeUpdatePreviewMarkerOn(text), activeNow: codeUpdateBoot !== null };
}

async function writePreviewChannelMarker(on: boolean): Promise<void> {
  if (!app.isPackaged || process.platform === "darwin") return;
  const marker = previewChannelMarkerPath();
  if (on) {
    await FS.promises.mkdir(Path.dirname(marker), { recursive: true });
    await FS.promises.writeFile(
      marker,
      `${CODE_UPDATE_PREVIEW_MARKER_ON}
`,
    );
  } else {
    await FS.promises.rm(marker, { force: true });
  }
  writeDesktopLogHeader(
    `code-update preview channel switched ${on ? "on" : "off"} (from the next start)`,
  );
}

/** The apply step in a plain-Node child: Electron's fs here would read the archives as folders. */
function applyCodeUpdateInChild(request: CodeUpdateApplyRequest): Promise<CodeUpdateApplyReport> {
  return new Promise((resolve, reject) => {
    const requestFile = Path.join(request.storeDir, `apply-${process.pid}-${Date.now()}.json`);
    FS.writeFileSync(requestFile, JSON.stringify(request));
    const child = ChildProcess.spawn(
      process.execPath,
      [Path.join(__dirname, "codeUpdateApply.js"), requestFile],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let stdout = "";
    let stderr = "";
    let settled = false;
    // The result line settles it, not the exit: a child can linger after its work is done
    // (codeUpdateApply.ts), and the next start must not wait on that.
    const settle = (line: string): boolean => {
      let result: { ok: true; report: CodeUpdateApplyReport } | { ok: false; error: string };
      try {
        result = JSON.parse(line) as typeof result;
      } catch {
        return false;
      }
      settled = true;
      FS.rmSync(requestFile, { force: true });
      if (result.ok) resolve(result.report);
      else reject(new Error(result.error));
      return true;
    };
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      const lines = stdout.split("\n");
      stdout = lines.pop() ?? "";
      for (const line of lines) if (!settled && line.trim()) settle(line.trim());
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2000);
    });
    child.on("error", (error) => {
      if (!settled) reject(error);
    });
    child.on("exit", () => {
      if (settled || settle(stdout.trim())) return;
      FS.rmSync(requestFile, { force: true });
      reject(new Error(`apply step ended without a result: ${stderr.slice(-300)}`));
    });
  });
}

function scheduleCodeUpdateChecks(): void {
  if (!app.isPackaged || !codeUpdateBoot || codeUpdateTimer || isQuitting) return;
  // Before the account's lane is wired in, the locale and time zone pick the order (#691's rule).
  const config = resolveCodeUpdateClientConfig(
    process.env,
    mossDownloadSourceOrder({
      lane: null,
      locale: app.getLocale(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
    process.platform,
    // The boot only hands over a handle when code updates are on (variable or Settings switch).
    true,
  );
  if (!config) return;
  if ("error" in config) {
    writeDesktopLogHeader(`code-update off: ${config.error}`);
    return;
  }
  const run = () => {
    codeUpdateTimer = null;
    if (isQuitting) return;
    void runCodeUpdateCheck({
      config,
      boot: codeUpdateBoot,
      fetch: (url, init) => net.fetch(url, { headers: init.headers, signal: init.signal }),
      apply: applyCodeUpdateInChild,
      log: writeDesktopLogHeader,
      installedArchiveBytes: readBundleSignature(codeUpdateBoot.installedArchive)?.size ?? 0,
      ...(config.testFreeBytes !== null ? { freeBytes: async () => config.testFreeBytes } : {}),
      afterApply: (id, archive) => void prepareCodeUpdateStaticSnapshot(id, archive),
      onProblem: (problem) =>
        trackBetaDiagnostics("update.error", {
          kind: "update",
          outcome: "error",
          errorContext: problem.stage,
          message: problem.message,
        }),
    }).finally(() => {
      if (isQuitting) return;
      codeUpdateTimer = setTimeout(run, config.intervalMs);
      codeUpdateTimer.unref();
    });
  };
  codeUpdateTimer = setTimeout(run, config.firstCheckMs);
  codeUpdateTimer.unref();
}

let servedStaticRootCache: ServedStaticRoot | null = null;
let staticSnapshotProgressWindow: BrowserWindow | null = null;
const staticSnapshotProgress = createStaticSnapshotProgressTracker({
  openWindow: openStaticSnapshotProgressWindow,
  finishingHeading: () =>
    desktopText({
      en: "Starting Moss…",
      "zh-CN": "正在启动 Moss…",
      ja: "Moss を起動しています…",
      ko: "Moss 시작 중…",
      de: "Moss wird gestartet…",
      fr: "Démarrage de Moss…",
      es: "Iniciando Moss…",
      "pt-BR": "Iniciando o Moss…",
      ru: "Запуск Moss…",
      pl: "Uruchamianie Moss…",
      sv: "Startar Moss…",
    }),
});

// Serving static assets straight out of app.asar is vulnerable to the archive
// being replaced beneath the running app (Electron caches the header per process,
// so every later read returns bytes from the wrong offsets). Extract the client
// to a per-archive snapshot on real disk and serve that instead — both for the
// moss:// protocol here and, via MOSS_STATIC_DIR, for the backend's HTTP static
// route. Prepared once before bootstrap so one app run serves one coherent asset
// generation.
function resolveServedStaticRoot(): ServedStaticRoot | null {
  return servedStaticRootCache;
}

async function prepareServedStaticRoot(): Promise<void> {
  servedStaticRootCache = await computeServedStaticRoot();
}

async function computeServedStaticRoot(): Promise<ServedStaticRoot | null> {
  const sourceDir = resolveDesktopStaticDir();
  if (!sourceDir) {
    return null;
  }
  const archivePath = findAsarArchivePath(sourceDir);
  if (!archivePath) {
    // Plain-directory client (dev, unpacked build): real files already survive swaps.
    void pruneStaticSnapshotCache(Path.join(app.getPath("userData"), "static-snapshots"));
    return { dir: sourceDir, snapshotted: false };
  }
  const startupArchiveSignature =
    startupBundleIdentity && Path.resolve(startupBundleIdentity.path) === Path.resolve(archivePath)
      ? startupBundleIdentity.signature
      : undefined;
  if (startupArchiveSignature === null) {
    throw new BundleChangedDuringStartupError({
      bundlePath: archivePath,
      baseline: null,
      current: readBundleSignature(archivePath),
    });
  }
  const archiveSignature = startupArchiveSignature ?? readBundleSignature(archivePath);
  if (!archiveSignature) {
    return { dir: sourceDir, snapshotted: false };
  }
  const startedAtMs = Date.now();
  let snapshot: Awaited<ReturnType<typeof ensureStaticSnapshot>>;
  try {
    snapshot = await ensureStaticSnapshot({
      sourceDir,
      cacheRoot: Path.join(app.getPath("userData"), "static-snapshots"),
      signature: `${archiveSignature.size}-${archiveSignature.mtimeMs}-${archiveSignature.inode}`,
      onProgress: (progress) => {
        if (progress.copiedFiles === 0) {
          writeDesktopLogHeader(`static snapshot copy start files=${progress.totalFiles}`);
        }
        staticSnapshotProgress.report(progress);
      },
      // A newly-created snapshot could otherwise contain reads from both archive
      // generations. This keeps it from ever being published for a future launch.
      assertSourceUnchanged: () => {
        if (!isBundleStable(archiveSignature, readBundleSignature(archivePath))) {
          throw new Error("The packaged application changed during the static snapshot copy.");
        }
      },
    });
  } catch (error) {
    const currentArchiveSignature = readBundleSignature(archivePath);
    if (!isBundleStable(archiveSignature, currentArchiveSignature)) {
      throw new BundleChangedDuringStartupError({
        bundlePath: archivePath,
        baseline: archiveSignature,
        current: currentArchiveSignature,
      });
    }
    console.warn(
      "[desktop] Failed to snapshot static assets; serving from the archive",
      formatErrorMessage(error),
    );
    return { dir: sourceDir, snapshotted: false };
  }

  const currentArchiveSignature = readBundleSignature(archivePath);
  if (!isBundleStable(archiveSignature, currentArchiveSignature)) {
    // Any snapshot left here holds one complete generation, and the signature
    // keeps the replacement generation from reusing it. Its next launch prunes it.
    throw new BundleChangedDuringStartupError({
      bundlePath: archivePath,
      baseline: archiveSignature,
      current: currentArchiveSignature,
    });
  }

  writeDesktopLogHeader(
    `static snapshot ${snapshot.reused ? "reused" : "created"} dir=${snapshot.dir} in ${Date.now() - startedAtMs}ms`,
  );
  return { dir: snapshot.dir, snapshotted: true };
}

function handleFatalStartupError(stage: string, error: unknown): void {
  const message = formatErrorMessage(error);
  const detail =
    error instanceof Error && typeof error.stack === "string" ? `\n${error.stack}` : "";
  writeDesktopLogHeader(`fatal startup error stage=${stage} message=${message}`);
  captureSentryException(new Error("Moss desktop startup failed"), {
    errorSource: "desktop-startup",
    stage: stage.slice(0, 96),
    errorClass: error instanceof Error ? error.name.slice(0, 96) : "UnknownError",
  });
  console.error(`[desktop] fatal startup error (${stage})`, error);
  if (!isQuitting) {
    isQuitting = true;
    dialog.showErrorBox(
      desktopText({
        en: "Moss failed to start",
        "zh-CN": "Moss 启动失败",
        ja: "Moss を起動できませんでした",
        ko: "Moss를 시작하지 못했습니다",
        de: "Moss konnte nicht gestartet werden",
        fr: "Moss n’a pas pu démarrer",
        es: "Moss no pudo iniciarse",
        "pt-BR": "O Moss não conseguiu iniciar",
        ru: "Не удалось запустить Moss",
        pl: "Nie udało się uruchomić Moss",
        sv: "Moss kunde inte starta",
      }),
      `${desktopText({ en: "Stage", "zh-CN": "阶段", ja: "段階", ko: "단계", de: "Phase", fr: "Étape", es: "Etapa", "pt-BR": "Etapa", ru: "Этап", pl: "Etap", sv: "Steg" })}: ${stage}\n${message}${detail}`,
    );
  }
  requestGracefulAppQuit(`fatal startup (${stage})`);
}

function registerDesktopProtocol(): void {
  if (isDevelopment || desktopProtocolRegistered) return;

  // An unreadable first observation cannot be replaced by a later baseline:
  // Electron may already hold the header for the generation that disappeared.
  if (startupBundleIdentity && !startupBundleIdentity.signature) {
    throw new BundleChangedDuringStartupError({
      bundlePath: startupBundleIdentity.path,
      baseline: null,
      current: readBundleSignature(startupBundleIdentity.path),
    });
  }

  const staticRoot = resolveServedStaticRoot()?.dir ?? null;
  if (!staticRoot) {
    throw new Error(
      "Desktop static bundle missing. Build apps/server (with bundled client) first.",
    );
  }

  const resolveStaticRequest = createDesktopStaticProtocolResolver(staticRoot);

  protocol.registerFileProtocol(DESKTOP_SCHEME, (request, callback) => {
    callback(resolveStaticRequest(request.url));
  });

  desktopProtocolRegistered = true;
}

function isAuxiliaryDesktopWindow(window: BrowserWindow): boolean {
  return isRealtimeVoiceOverlayWindow(window) || window === staticSnapshotProgressWindow;
}

function resolveDesktopContentWindow(): BrowserWindow | null {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return (
    BrowserWindow.getAllWindows().find(
      (window) => !window.isDestroyed() && !isAuxiliaryDesktopWindow(window),
    ) ?? null
  );
}

// macOS keeps the app menu usable with no window open. A renderer can't load until
// the static assets are ready, so until then the menu has nothing to act on.
function canOpenRendererWindow(): boolean {
  return isDevelopment || desktopProtocolRegistered;
}

function dispatchMenuAction(action: string): void {
  if (!canOpenRendererWindow()) return;
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const existingWindow =
    focusedWindow && !isAuxiliaryDesktopWindow(focusedWindow)
      ? focusedWindow
      : resolveDesktopContentWindow();
  const targetWindow = existingWindow ?? createWindow();
  if (!existingWindow) {
    mainWindow = targetWindow;
  }

  const send = () => {
    if (targetWindow.isDestroyed()) return;
    targetWindow.webContents.send(IPC.menuAction, action);
    if (targetWindow.isMinimized()) {
      targetWindow.restore();
    }
    if (!targetWindow.isVisible()) {
      targetWindow.show();
    }
    targetWindow.focus();
  };

  if (targetWindow.webContents.isLoadingMainFrame()) {
    targetWindow.webContents.once("did-finish-load", send);
    return;
  }

  send();
}

function resolveMenuTargetWindow(): BrowserWindow | null {
  const focusedWindow = BrowserWindow.getFocusedWindow();
  return focusedWindow && !isAuxiliaryDesktopWindow(focusedWindow)
    ? focusedWindow
    : resolveDesktopContentWindow();
}

function sendDesktopZoomFactor(webContents: Electron.WebContents): void {
  if (webContents.isDestroyed()) return;
  webContents.send(IPC.zoomFactorChanged, webContents.getZoomFactor());
}

/** The frame's URL, then each ancestor's, up to the top frame. */
function webFrameChainUrls(frame: WebFrameMain | null | undefined): string[] {
  const urls: string[] = [];
  for (let current = frame ?? null; current !== null; ) {
    try {
      urls.push(current.url);
      current = current.parent;
    } catch {
      // A disposed frame cannot be read; what was collected still decides.
      break;
    }
  }
  return urls;
}

function attachDesktopZoomFactorSync(window: BrowserWindow): void {
  const notify = () => sendDesktopZoomFactor(window.webContents);
  window.webContents.on("zoom-changed", notify);
  window.webContents.on("did-finish-load", notify);
}

function adjustWebContentsZoom(webContents: Electron.WebContents, multiplier: number): void {
  const nextZoomFactor = Math.min(
    DESKTOP_MENU_MAX_ZOOM_FACTOR,
    Math.max(DESKTOP_MENU_MIN_ZOOM_FACTOR, webContents.getZoomFactor() * multiplier),
  );
  webContents.setZoomFactor(nextZoomFactor);
}

function handleDesktopPhysicalZoomShortcut(
  event: Electron.Event,
  input: Electron.Input,
  target: Electron.WebContents,
): boolean {
  const action = resolveDesktopPhysicalZoomAction(process.platform, input);
  if (!action || target.isDestroyed()) {
    return false;
  }

  event.preventDefault();
  applyDesktopPhysicalZoomAction(target, action);
  return true;
}

function attachDesktopPhysicalZoomShortcuts(window: BrowserWindow): void {
  window.webContents.on("before-input-event", (event, input) => {
    if (handleDesktopPhysicalZoomShortcut(event, input, window.webContents)) return;
    handleDesktopZoomShortcut(event, input, window.webContents);
  });
}

function handleDesktopZoomShortcut(
  event: Electron.Event,
  input: Electron.Input,
  target: Electron.WebContents,
): boolean {
  const action = resolveDesktopZoomShortcutAction(process.platform, input);
  if (!action || target.isDestroyed()) {
    return false;
  }

  event.preventDefault();
  if (action === "resetZoom") {
    target.setZoomFactor(1);
  } else {
    // Same 1.1 step as the View-menu click handlers so keyboard and menu
    // zoom can never drift apart.
    adjustWebContentsZoom(
      target,
      action === "zoomIn" ? DESKTOP_MENU_ZOOM_FACTOR_STEP : 1 / DESKTOP_MENU_ZOOM_FACTOR_STEP,
    );
  }
  return true;
}

function resetWindowZoomFromMenu(): void {
  resolveMenuTargetWindow()?.webContents.setZoomFactor(1);
}

function adjustWindowZoomFromMenu(multiplier: number): void {
  const webContents = resolveMenuTargetWindow()?.webContents;
  if (!webContents) return;
  adjustWebContentsZoom(webContents, multiplier);
}

function readPersistedDesktopUiLocale(): NativeMenuLocale {
  try {
    const locale = FS.readFileSync(DESKTOP_UI_LOCALE_PATH, "utf8").trim();
    if (isNativeMenuLocale(locale)) return locale;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
      console.warn("[desktop] Could not read the saved UI locale; using Simplified Chinese.");
    }
  }
  return "zh-CN";
}

async function persistDesktopUiLocale(locale: NativeMenuLocale): Promise<void> {
  await FS.promises.mkdir(Path.dirname(DESKTOP_UI_LOCALE_PATH), { recursive: true });
  await FS.promises.writeFile(DESKTOP_UI_LOCALE_PATH, `${locale}\n`, "utf8");
}

function nativeDialogButtons(labels: readonly string[]): string[] {
  return labels.map((label) => translateNativeMenuLabel(label, getDesktopLocale()));
}

function localizeNativeMenu(menu: Menu): void {
  for (const item of menu.items) {
    if (item.label) {
      item.label = translateNativeMenuLabel(item.label, getDesktopLocale());
    }
    if (item.submenu) {
      localizeNativeMenu(item.submenu);
    }
  }
}

function buildLocalizedNativeMenu(template: readonly MenuItemConstructorOptions[]): Menu {
  const menu = Menu.buildFromTemplate([...template]);
  const refreshLabels = () => localizeNativeMenu(menu);
  refreshLabels();
  menu.on("menu-will-show", refreshLabels);
  return menu;
}

const AUTO_UPDATE_DISABLED_REASONS: Readonly<Record<string, LocalizedText>> = {
  "Automatic updates are not available because no update feed is configured.": {
    en: "Automatic updates are not available because no update feed is configured.",
    "zh-CN": "自动更新不可用，因为尚未配置更新源。",
    ja: "更新元が設定されていないため、自動アップデートは利用できません。",
    ko: "업데이트 피드가 설정되지 않아 자동 업데이트를 사용할 수 없습니다.",
    de: "Automatische Updates sind nicht verfügbar, weil keine Update-Quelle eingerichtet ist.",
    fr: "Les mises à jour automatiques ne sont pas disponibles, car aucune source de mise à jour n’est configurée.",
    es: "Las actualizaciones automáticas no están disponibles porque no hay ninguna fuente de actualizaciones configurada.",
    "pt-BR":
      "As atualizações automáticas não estão disponíveis porque nenhuma fonte de atualização foi configurada.",
    ru: "Автоматические обновления недоступны: источник обновлений не настроен.",
    pl: "Automatyczne aktualizacje są niedostępne, ponieważ nie skonfigurowano źródła aktualizacji.",
    sv: "Automatiska uppdateringar är inte tillgängliga eftersom ingen uppdateringskälla är konfigurerad.",
  },
  "Automatic updates are only available in packaged production builds.": {
    en: "Automatic updates are only available in packaged production builds.",
    "zh-CN": "自动更新仅适用于已打包的正式版本。",
    ja: "自動アップデートはパッケージ化された正式版でのみ利用できます。",
    ko: "자동 업데이트는 패키징된 정식 빌드에서만 사용할 수 있습니다.",
    de: "Automatische Updates gibt es nur in gepackten Release-Builds.",
    fr: "Les mises à jour automatiques ne sont disponibles que dans les versions de production empaquetées.",
    es: "Las actualizaciones automáticas solo están disponibles en compilaciones de producción empaquetadas.",
    "pt-BR": "As atualizações automáticas só estão disponíveis em builds de produção empacotados.",
    ru: "Автоматические обновления доступны только в собранных релизных версиях.",
    pl: "Automatyczne aktualizacje są dostępne tylko w spakowanych wersjach produkcyjnych.",
    sv: "Automatiska uppdateringar finns bara i paketerade produktionsversioner.",
  },
  "Automatic updates are disabled by the MOSS_DISABLE_AUTO_UPDATE setting.": {
    en: "Automatic updates are disabled by the MOSS_DISABLE_AUTO_UPDATE setting.",
    "zh-CN": "MOSS_DISABLE_AUTO_UPDATE 设置已禁用自动更新。",
    ja: "MOSS_DISABLE_AUTO_UPDATE の設定により、自動アップデートは無効になっています。",
    ko: "MOSS_DISABLE_AUTO_UPDATE 설정으로 자동 업데이트가 꺼져 있습니다.",
    de: "Automatische Updates sind durch die Einstellung MOSS_DISABLE_AUTO_UPDATE deaktiviert.",
    fr: "Les mises à jour automatiques sont désactivées par le réglage MOSS_DISABLE_AUTO_UPDATE.",
    es: "Las actualizaciones automáticas están desactivadas por el ajuste MOSS_DISABLE_AUTO_UPDATE.",
    "pt-BR":
      "As atualizações automáticas estão desativadas pela configuração MOSS_DISABLE_AUTO_UPDATE.",
    ru: "Автоматические обновления отключены параметром MOSS_DISABLE_AUTO_UPDATE.",
    pl: "Automatyczne aktualizacje są wyłączone przez ustawienie MOSS_DISABLE_AUTO_UPDATE.",
    sv: "Automatiska uppdateringar är avstängda av inställningen MOSS_DISABLE_AUTO_UPDATE.",
  },
  "Automatic updates on Linux require running the AppImage build.": {
    en: "Automatic updates on Linux require running the AppImage build.",
    "zh-CN": "Linux 上的自动更新需要运行 AppImage 版本。",
    ja: "Linux で自動アップデートを使うには AppImage 版を実行する必要があります。",
    ko: "Linux에서 자동 업데이트를 사용하려면 AppImage 빌드를 실행해야 합니다.",
    de: "Für automatische Updates unter Linux muss die AppImage-Version laufen.",
    fr: "Sous Linux, les mises à jour automatiques nécessitent la version AppImage.",
    es: "En Linux, las actualizaciones automáticas requieren ejecutar la versión AppImage.",
    "pt-BR": "No Linux, as atualizações automáticas exigem a versão AppImage.",
    ru: "В Linux автоматические обновления работают только в версии AppImage.",
    pl: "W systemie Linux automatyczne aktualizacje wymagają uruchomienia wersji AppImage.",
    sv: "På Linux kräver automatiska uppdateringar att AppImage-versionen körs.",
  },
};

function localizeAutoUpdateDisabledReason(reason: string): string {
  const text = AUTO_UPDATE_DISABLED_REASONS[reason];
  return text ? desktopText(text) : reason;
}

// A configured app-update.yml (or the mock-updates flag) is the prerequisite for any
// auto-update activity; centralized so the menu and the enable check stay in lockstep.
function hasConfiguredUpdateFeed(): boolean {
  return readAppUpdateYml() !== null || Boolean(process.env.MOSS_DESKTOP_MOCK_UPDATES);
}

function resolveAutoUpdateDisabledReason(): string | null {
  return getAutoUpdateDisabledReason({
    isDevelopment,
    isPackaged: app.isPackaged,
    platform: process.platform,
    appImage: process.env.APPIMAGE,
    disabledByEnv:
      desktopIdentity.usesScriptedUpdates || process.env.MOSS_DISABLE_AUTO_UPDATE === "1",
    hasUpdateFeedConfig: hasConfiguredUpdateFeed(),
  });
}

function handleCheckForUpdatesMenuClick(): void {
  if (!canOpenRendererWindow()) return;
  const disabledReason = resolveAutoUpdateDisabledReason();
  if (disabledReason) {
    console.info("[desktop-updater] Manual update check requested, but updates are disabled.");
    void dialog.showMessageBox({
      type: "info",
      title: desktopText({
        en: "Updates unavailable",
        "zh-CN": "更新不可用",
        ja: "アップデートは利用できません",
        ko: "업데이트를 사용할 수 없음",
        de: "Updates nicht verfügbar",
        fr: "Mises à jour indisponibles",
        es: "Actualizaciones no disponibles",
        "pt-BR": "Atualizações indisponíveis",
        ru: "Обновления недоступны",
        pl: "Aktualizacje niedostępne",
        sv: "Uppdateringar är inte tillgängliga",
      }),
      message: desktopText({
        en: "Automatic updates are not available right now.",
        "zh-CN": "自动更新当前不可用。",
        ja: "現在、自動アップデートは利用できません。",
        ko: "지금은 자동 업데이트를 사용할 수 없습니다.",
        de: "Automatische Updates sind gerade nicht verfügbar.",
        fr: "Les mises à jour automatiques ne sont pas disponibles pour le moment.",
        es: "Las actualizaciones automáticas no están disponibles en este momento.",
        "pt-BR": "As atualizações automáticas não estão disponíveis no momento.",
        ru: "Автоматические обновления сейчас недоступны.",
        pl: "Automatyczne aktualizacje są teraz niedostępne.",
        sv: "Automatiska uppdateringar är inte tillgängliga just nu.",
      }),
      detail: localizeAutoUpdateDisabledReason(disabledReason),
      buttons: [
        desktopText({
          en: "OK",
          "zh-CN": "好",
          ja: "OK",
          ko: "확인",
          de: "OK",
          fr: "OK",
          es: "Aceptar",
          "pt-BR": "OK",
          ru: "ОК",
          pl: "OK",
          sv: "OK",
        }),
      ],
    });
    return;
  }

  if (!resolveDesktopContentWindow()) {
    mainWindow = createWindow();
  }
  void checkForUpdatesFromMenu();
}

async function checkForUpdatesFromMenu(): Promise<void> {
  await checkForUpdates("menu");

  if (updateState.status === "up-to-date") {
    void dialog.showMessageBox({
      type: "info",
      title: desktopText({
        en: "You're up to date!",
        "zh-CN": "已是最新版本",
        ja: "最新の状態です",
        ko: "최신 버전입니다",
        de: "Moss ist auf dem neuesten Stand",
        fr: "Vous êtes à jour",
        es: "Ya tienes la última versión",
        "pt-BR": "Você está atualizado",
        ru: "Установлена последняя версия",
        pl: "Masz najnowszą wersję",
        sv: "Moss är uppdaterat",
      }),
      message: desktopText(
        {
          en: "Moss {version} is currently the newest version available.",
          "zh-CN": "Moss {version} 已是当前可用的最新版本。",
          ja: "Moss {version} は現在入手できる最新バージョンです。",
          ko: "Moss {version}이(가) 현재 사용 가능한 최신 버전입니다.",
          de: "Moss {version} ist die neueste verfügbare Version.",
          fr: "Moss {version} est actuellement la version la plus récente.",
          es: "Moss {version} es la versión más reciente disponible.",
          "pt-BR": "O Moss {version} é a versão mais recente disponível.",
          ru: "Moss {version} — это последняя доступная версия.",
          pl: "Moss {version} to obecnie najnowsza dostępna wersja.",
          sv: "Moss {version} är den senaste tillgängliga versionen.",
        },
        { version: updateState.currentVersion },
      ),
      buttons: [
        desktopText({
          en: "OK",
          "zh-CN": "好",
          ja: "OK",
          ko: "확인",
          de: "OK",
          fr: "OK",
          es: "Aceptar",
          "pt-BR": "OK",
          ru: "ОК",
          pl: "OK",
          sv: "OK",
        }),
      ],
    });
  } else if (updateState.status === "available" && updateState.manualDownloadUrl) {
    const downloadUrl = updateState.manualDownloadUrl;
    const version = updateState.availableVersion ?? "";
    void dialog
      .showMessageBox({
        type: "info",
        title: desktopText({
          en: "Update found",
          "zh-CN": "发现更新",
          ja: "アップデートが見つかりました",
          ko: "업데이트 발견",
          de: "Update gefunden",
          fr: "Mise à jour trouvée",
          es: "Actualización encontrada",
          "pt-BR": "Atualização encontrada",
          ru: "Найдено обновление",
          pl: "Znaleziono aktualizację",
          sv: "Uppdatering hittades",
        }),
        message: desktopText(
          {
            en: "Moss {version} is available",
            "zh-CN": "Moss {version} 已发布",
            ja: "Moss {version} が公開されています",
            ko: "Moss {version}을(를) 사용할 수 있습니다",
            de: "Moss {version} ist verfügbar",
            fr: "Moss {version} est disponible",
            es: "Moss {version} está disponible",
            "pt-BR": "O Moss {version} está disponível",
            ru: "Доступна версия Moss {version}",
            pl: "Dostępna jest wersja Moss {version}",
            sv: "Moss {version} finns tillgängligt",
          },
          { version },
        ),
        detail: desktopText({
          en: "Download the new version from the Moss website and replace this app. Your chats and settings stay.",
          "zh-CN": "请从 Moss 官网下载新版本并替换当前应用，对话和设置都会保留。",
          ja: "Moss の Web サイトから新しいバージョンをダウンロードし、このアプリと置き換えてください。チャットと設定はそのまま残ります。",
          ko: "Moss 웹사이트에서 새 버전을 다운로드해 이 앱을 교체하세요. 채팅과 설정은 그대로 유지됩니다.",
          de: "Lade die neue Version von der Moss-Website herunter und ersetze diese App. Deine Chats und Einstellungen bleiben erhalten.",
          fr: "Téléchargez la nouvelle version sur le site de Moss et remplacez cette app. Vos conversations et réglages sont conservés.",
          es: "Descarga la nueva versión desde el sitio web de Moss y reemplaza esta app. Tus chats y ajustes se conservan.",
          "pt-BR":
            "Baixe a nova versão no site do Moss e substitua este app. Suas conversas e configurações são mantidas.",
          ru: "Скачайте новую версию с сайта Moss и замените ею это приложение. Чаты и настройки сохранятся.",
          pl: "Pobierz nową wersję ze strony Moss i zastąp nią tę aplikację. Twoje czaty i ustawienia zostaną zachowane.",
          sv: "Ladda ned den nya versionen från Moss webbplats och ersätt den här appen. Dina chattar och inställningar finns kvar.",
        }),
        buttons: [
          desktopText({
            en: "Go to download",
            "zh-CN": "前往下载",
            ja: "ダウンロードへ",
            ko: "다운로드하러 가기",
            de: "Zum Download",
            fr: "Aller au téléchargement",
            es: "Ir a la descarga",
            "pt-BR": "Ir para o download",
            ru: "Перейти к загрузке",
            pl: "Przejdź do pobierania",
            sv: "Gå till nedladdning",
          }),
          desktopText({
            en: "Later",
            "zh-CN": "稍后",
            ja: "後で",
            ko: "나중에",
            de: "Später",
            fr: "Plus tard",
            es: "Más tarde",
            "pt-BR": "Depois",
            ru: "Позже",
            pl: "Później",
            sv: "Senare",
          }),
        ],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) void shell.openExternal(downloadUrl);
      });
  } else if (updateState.status === "available") {
    const version = updateState.availableVersion ?? "";
    void dialog
      .showMessageBox({
        type: "info",
        title: desktopText({
          en: "Update found",
          "zh-CN": "发现更新",
          ja: "アップデートが見つかりました",
          ko: "업데이트 발견",
          de: "Update gefunden",
          fr: "Mise à jour trouvée",
          es: "Actualización encontrada",
          "pt-BR": "Atualização encontrada",
          ru: "Найдено обновление",
          pl: "Znaleziono aktualizację",
          sv: "Uppdatering hittades",
        }),
        message: version
          ? desktopText(
              {
                en: "Moss {version} is available.",
                "zh-CN": "发现 Moss {version} 新版本。",
                ja: "Moss {version} が公開されています。",
                ko: "Moss {version}을(를) 사용할 수 있습니다.",
                de: "Moss {version} ist verfügbar.",
                fr: "Moss {version} est disponible.",
                es: "Moss {version} está disponible.",
                "pt-BR": "O Moss {version} está disponível.",
                ru: "Доступна версия Moss {version}.",
                pl: "Dostępna jest wersja Moss {version}.",
                sv: "Moss {version} finns tillgängligt.",
              },
              { version },
            )
          : desktopText({
              en: "A Moss update is available.",
              "zh-CN": "发现 Moss 新版本。",
              ja: "Moss のアップデートがあります。",
              ko: "Moss 업데이트를 사용할 수 있습니다.",
              de: "Ein Update für Moss ist verfügbar.",
              fr: "Une mise à jour de Moss est disponible.",
              es: "Hay una actualización de Moss disponible.",
              "pt-BR": "Há uma atualização do Moss disponível.",
              ru: "Доступно обновление Moss.",
              pl: "Dostępna jest aktualizacja Moss.",
              sv: "En uppdatering av Moss finns tillgänglig.",
            }),
        detail: desktopText({
          en: "Click Download update or use the update button in the sidebar to start downloading.",
          "zh-CN": "点击“立即下载”或侧边栏左下角的更新按钮即可开始下载。",
          ja: "「アップデートをダウンロード」をクリックするか、サイドバーのアップデートボタンを使うとダウンロードが始まります。",
          ko: "‘업데이트 다운로드’를 클릭하거나 사이드바의 업데이트 버튼을 사용하면 다운로드가 시작됩니다.",
          de: "Klicke auf „Update herunterladen“ oder auf die Update-Schaltfläche in der Seitenleiste, um den Download zu starten.",
          fr: "Cliquez sur « Télécharger la mise à jour » ou utilisez le bouton de mise à jour dans la barre latérale pour lancer le téléchargement.",
          es: "Haz clic en «Descargar actualización» o usa el botón de actualización de la barra lateral para empezar la descarga.",
          "pt-BR":
            "Clique em “Baixar atualização” ou use o botão de atualização na barra lateral para começar o download.",
          ru: "Нажмите «Скачать обновление» или кнопку обновления на боковой панели, чтобы начать загрузку.",
          pl: "Kliknij „Pobierz aktualizację” lub użyj przycisku aktualizacji na pasku bocznym, aby rozpocząć pobieranie.",
          sv: "Klicka på ”Ladda ned uppdatering” eller använd uppdateringsknappen i sidofältet för att börja ladda ned.",
        }),
        buttons: [
          desktopText({
            en: "Download update",
            "zh-CN": "立即下载",
            ja: "アップデートをダウンロード",
            ko: "업데이트 다운로드",
            de: "Update herunterladen",
            fr: "Télécharger la mise à jour",
            es: "Descargar actualización",
            "pt-BR": "Baixar atualização",
            ru: "Скачать обновление",
            pl: "Pobierz aktualizację",
            sv: "Ladda ned uppdatering",
          }),
          desktopText({
            en: "Later",
            "zh-CN": "稍后",
            ja: "後で",
            ko: "나중에",
            de: "Später",
            fr: "Plus tard",
            es: "Más tarde",
            "pt-BR": "Depois",
            ru: "Позже",
            pl: "Później",
            sv: "Senare",
          }),
        ],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (response === 0) void downloadAvailableUpdate();
      });
  } else if (updateState.status === "downloading") {
    void dialog.showMessageBox({
      type: "info",
      title: desktopText({
        en: "Update found",
        "zh-CN": "发现更新",
        ja: "アップデートが見つかりました",
        ko: "업데이트 발견",
        de: "Update gefunden",
        fr: "Mise à jour trouvée",
        es: "Actualización encontrada",
        "pt-BR": "Atualização encontrada",
        ru: "Найдено обновление",
        pl: "Znaleziono aktualizację",
        sv: "Uppdatering hittades",
      }),
      message: desktopText({
        en: "Moss is downloading the update.",
        "zh-CN": "Moss 正在下载更新。",
        ja: "Moss はアップデートをダウンロードしています。",
        ko: "Moss가 업데이트를 다운로드하고 있습니다.",
        de: "Moss lädt das Update herunter.",
        fr: "Moss télécharge la mise à jour.",
        es: "Moss está descargando la actualización.",
        "pt-BR": "O Moss está baixando a atualização.",
        ru: "Moss загружает обновление.",
        pl: "Moss pobiera aktualizację.",
        sv: "Moss laddar ned uppdateringen.",
      }),
      buttons: [
        desktopText({
          en: "OK",
          "zh-CN": "好",
          ja: "OK",
          ko: "확인",
          de: "OK",
          fr: "OK",
          es: "Aceptar",
          "pt-BR": "OK",
          ru: "ОК",
          pl: "OK",
          sv: "OK",
        }),
      ],
    });
  } else if (updateState.status === "downloaded") {
    void dialog.showMessageBox({
      type: "info",
      title: desktopText({
        en: "Update ready",
        "zh-CN": "更新已就绪",
        ja: "アップデートの準備ができました",
        ko: "업데이트 준비 완료",
        de: "Update bereit",
        fr: "Mise à jour prête",
        es: "Actualización lista",
        "pt-BR": "Atualização pronta",
        ru: "Обновление готово",
        pl: "Aktualizacja gotowa",
        sv: "Uppdateringen är klar",
      }),
      message: desktopText({
        en: "Click Update in the sidebar when you’re ready to restart and install it.",
        "zh-CN": "准备好重启并安装时，请点击侧边栏中的“更新”。",
        ja: "再起動してインストールする準備ができたら、サイドバーの「アップデート」をクリックしてください。",
        ko: "재시작하고 설치할 준비가 되면 사이드바에서 ‘업데이트’를 클릭하세요.",
        de: "Klicke in der Seitenleiste auf „Aktualisieren“, wenn du neu starten und das Update installieren möchtest.",
        fr: "Cliquez sur « Mettre à jour » dans la barre latérale quand vous êtes prêt à redémarrer et à l’installer.",
        es: "Haz clic en «Actualizar» en la barra lateral cuando quieras reiniciar e instalarla.",
        "pt-BR": "Clique em “Atualizar” na barra lateral quando quiser reiniciar e instalar.",
        ru: "Когда будете готовы перезапустить и установить обновление, нажмите «Обновить» на боковой панели.",
        pl: "Gdy zechcesz uruchomić ponownie i zainstalować aktualizację, kliknij „Zaktualizuj” na pasku bocznym.",
        sv: "Klicka på ”Uppdatera” i sidofältet när du vill starta om och installera den.",
      }),
      buttons: [
        desktopText({
          en: "OK",
          "zh-CN": "好",
          ja: "OK",
          ko: "확인",
          de: "OK",
          fr: "OK",
          es: "Aceptar",
          "pt-BR": "OK",
          ru: "ОК",
          pl: "OK",
          sv: "OK",
        }),
      ],
    });
  } else if (updateState.status === "error") {
    void dialog.showMessageBox({
      type: "warning",
      title: desktopText({
        en: "Update check failed",
        "zh-CN": "检查更新失败",
        ja: "アップデートを確認できませんでした",
        ko: "업데이트 확인 실패",
        de: "Suche nach Updates fehlgeschlagen",
        fr: "Échec de la recherche de mises à jour",
        es: "No se pudieron buscar actualizaciones",
        "pt-BR": "Falha ao verificar atualizações",
        ru: "Не удалось проверить обновления",
        pl: "Sprawdzanie aktualizacji nie powiodło się",
        sv: "Det gick inte att söka efter uppdateringar",
      }),
      message: desktopText({
        en: "Could not check for updates.",
        "zh-CN": "无法检查更新。",
        ja: "アップデートを確認できませんでした。",
        ko: "업데이트를 확인할 수 없습니다.",
        de: "Es konnte nicht nach Updates gesucht werden.",
        fr: "Impossible de rechercher les mises à jour.",
        es: "No se pudo comprobar si hay actualizaciones.",
        "pt-BR": "Não foi possível verificar se há atualizações.",
        ru: "Не удалось проверить наличие обновлений.",
        pl: "Nie można sprawdzić aktualizacji.",
        sv: "Det gick inte att söka efter uppdateringar.",
      }),
      detail:
        updateState.message ??
        desktopText({
          en: "An unknown error occurred. Please try again later.",
          "zh-CN": "发生未知错误，请稍后重试。",
          ja: "不明なエラーが発生しました。しばらくしてからもう一度お試しください。",
          ko: "알 수 없는 오류가 발생했습니다. 잠시 후 다시 시도하세요.",
          de: "Ein unbekannter Fehler ist aufgetreten. Bitte versuche es später erneut.",
          fr: "Une erreur inconnue s’est produite. Réessayez plus tard.",
          es: "Se produjo un error desconocido. Vuelve a intentarlo más tarde.",
          "pt-BR": "Ocorreu um erro desconhecido. Tente novamente mais tarde.",
          ru: "Произошла неизвестная ошибка. Повторите попытку позже.",
          pl: "Wystąpił nieznany błąd. Spróbuj ponownie później.",
          sv: "Ett okänt fel uppstod. Försök igen senare.",
        }),
      buttons: [
        desktopText({
          en: "OK",
          "zh-CN": "好",
          ja: "OK",
          ko: "확인",
          de: "OK",
          fr: "OK",
          es: "Aceptar",
          "pt-BR": "OK",
          ru: "ОК",
          pl: "OK",
          sv: "OK",
        }),
      ],
    });
  }
}

function configureApplicationMenu(): void {
  const template: MenuItemConstructorOptions[] = [];
  const keyboardShortcutsAccelerator = resolveKeyboardShortcutsMenuAccelerator(process.platform);
  const acceleratorProps = (
    accelerator: MenuItemConstructorOptions["accelerator"] | null,
  ): Pick<MenuItemConstructorOptions, "accelerator"> => {
    if (!accelerator) return {};
    const resolved = resolveDesktopMenuAccelerator(process.platform, accelerator);
    return resolved ? { accelerator: resolved } : {};
  };
  const zoomMenuItems: MenuItemConstructorOptions[] = shouldUseNativeZoomMenuRoles(process.platform)
    ? [
        { role: "resetZoom" },
        { role: "zoomIn", ...acceleratorProps("CmdOrCtrl+=") },
        { role: "zoomIn", ...acceleratorProps("CmdOrCtrl+Plus"), visible: false },
        { role: "zoomOut" },
      ]
    : [
        { label: "Reset Zoom", click: () => resetWindowZoomFromMenu() },
        {
          label: "Zoom In",
          click: () => adjustWindowZoomFromMenu(DESKTOP_MENU_ZOOM_FACTOR_STEP),
        },
        {
          label: "Zoom Out",
          click: () => adjustWindowZoomFromMenu(1 / DESKTOP_MENU_ZOOM_FACTOR_STEP),
        },
      ];

  if (process.platform === "darwin") {
    template.push({
      label: app.name,
      submenu: [
        { role: "about" },
        {
          label: "Check for Updates...",
          click: () => handleCheckForUpdatesMenuClick(),
        },
        { type: "separator" },
        {
          label: "Settings...",
          accelerator: "CmdOrCtrl+,",
          click: () => dispatchMenuAction("open-settings"),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    });
  }

  const fileAppsMenu = desktopPageAppsManager?.buildFileAppsMenu(getDesktopLocale()) ?? null;

  template.push(
    {
      label: "File",
      id: "moss-file",
      submenu: [
        ...(process.platform === "darwin"
          ? []
          : [
              {
                label: "Settings...",
                ...acceleratorProps("CmdOrCtrl+,"),
                click: () => dispatchMenuAction("open-settings"),
              },
              { type: "separator" as const },
            ]),
        ...(fileAppsMenu ? [fileAppsMenu, { type: "separator" as const }] : []),
        { role: process.platform === "darwin" ? "close" : "quit" },
      ],
    },
    { id: "moss-edit", role: "editMenu" },
    {
      label: "View",
      id: "moss-view",
      submenu: [
        {
          label: "New Terminal Tab",
          ...acceleratorProps(desktopMenuAccelerators["terminal.new"]),
          click: () => dispatchMenuAction("new-terminal-tab"),
        },
        { type: "separator" },
        {
          label: "Toggle Sidebar",
          ...acceleratorProps(desktopMenuAccelerators["sidebar.toggle"]),
          click: () => dispatchMenuAction("toggle-sidebar"),
        },
        {
          label: "Toggle Browser",
          ...acceleratorProps(desktopMenuAccelerators["browser.toggle"]),
          click: () => dispatchMenuAction("toggle-browser"),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        ...zoomMenuItems,
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      id: "moss-help",
      submenu: [
        {
          label: "Keyboard Shortcuts",
          ...(keyboardShortcutsAccelerator ? { accelerator: keyboardShortcutsAccelerator } : {}),
          click: () => dispatchMenuAction("show-shortcuts"),
        },
        { type: "separator" },
        {
          label: "Check for Updates...",
          click: () => handleCheckForUpdatesMenuClick(),
        },
      ],
    },
  );

  Menu.setApplicationMenu(buildLocalizedNativeMenu(template));
}

function resolveResourcePath(fileName: string): string | null {
  const candidates = [
    Path.join(__dirname, "../resources", fileName),
    Path.join(__dirname, "../prod-resources", fileName),
    Path.join(process.resourcesPath, "resources", fileName),
    Path.join(process.resourcesPath, fileName),
  ];

  for (const candidate of candidates) {
    if (FS.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function resolveIconPath(ext: "ico" | "icns" | "png"): string | null {
  return resolveResourcePath(`icon.${ext}`);
}

function resolveNotificationIconPath(): string | null {
  if (process.platform === "darwin") {
    return null;
  }
  if (process.platform === "win32") {
    return (
      resolveResourcePath("moss.png") ?? resolveResourcePath("moss.png") ?? resolveIconPath("ico")
    );
  }
  return (
    resolveResourcePath("moss.png") ?? resolveResourcePath("moss.png") ?? resolveIconPath("png")
  );
}

function loadWindowMaterialAddon(): WindowMaterialAddon | null {
  const addonPath = app.isPackaged
    ? Path.resolve(process.resourcesPath, "..", "Frameworks", "moss-window-material.node")
    : Path.resolve(
        __dirname,
        "..",
        ".electron-runtime",
        "window-material",
        "moss-window-material.node",
      );
  try {
    const addonModule: { exports: Partial<WindowMaterialAddon> } = { exports: {} };
    process.dlopen(addonModule, addonPath);
    const { setBackgroundBlurRadius } = addonModule.exports;
    if (typeof setBackgroundBlurRadius !== "function") {
      throw new Error("setBackgroundBlurRadius export is missing");
    }
    return { setBackgroundBlurRadius };
  } catch (error) {
    console.warn(
      `[desktop] Window blur addon unavailable, keeping vibrancy: ${formatErrorMessage(error)}`,
    );
    return null;
  }
}

const applyWindowMaterial = createWindowMaterialApplier(loadWindowMaterialAddon);

function resolveAppSnapHelperPath(): string {
  if (app.isPackaged) {
    return Path.resolve(process.resourcesPath, "..", "Helpers", "moss-appsnap-helper");
  }
  return Path.resolve(__dirname, "..", ".electron-runtime", "appsnap", "moss-appsnap-helper");
}

/// The .app bundle that owns this process; the permission guide drags this
/// bundle into the System Settings privacy lists.
function resolveAppSnapAppBundlePath(): string {
  let directory = Path.dirname(app.getPath("exe"));
  while (directory !== Path.dirname(directory)) {
    if (directory.endsWith(".app")) return directory;
    directory = Path.dirname(directory);
  }
  return app.getPath("exe");
}

function ensureMainWindowForAppSnap(): BrowserWindow | null {
  if (mainWindow?.isDestroyed()) {
    mainWindow = null;
  }
  if (!mainWindow && backendPort > 0 && !isQuitting) {
    mainWindow = createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  bringMainWindowToFrontForAppSnap(mainWindow, {
    platform: process.platform,
    showApp: () => app.show(),
    focusApp: (options) => app.focus(options),
  });
  return mainWindow;
}

function ensureMainWindowForRealtimeVoice(): BrowserWindow | null {
  if (mainWindow?.isDestroyed()) {
    mainWindow = null;
  }
  if (!mainWindow && backendPort > 0 && !isQuitting) {
    // A global shortcut must have exactly one renderer/WebRTC owner, but it
    // should not pull the full task window over the user's current app.
    mainWindow = createWindow({ suppressInitialShow: true });
  }
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

function isRealtimeVoiceOverlayWindow(window: BrowserWindow | null): boolean {
  return Boolean(window && realtimeVoiceOverlayWindow === window && !window.isDestroyed());
}

function clearRealtimeVoiceOverlayRecreateTimer(): void {
  if (!realtimeVoiceOverlayRecreateTimer) return;
  clearTimeout(realtimeVoiceOverlayRecreateTimer);
  realtimeVoiceOverlayRecreateTimer = null;
}

function initializeDesktopAppSnap(): void {
  if (appSnapManager) return;
  appSnapCaptureOverlay =
    process.platform === "win32"
      ? new DesktopAppSnapCaptureOverlay({
          platform: process.platform,
          shouldShow: () =>
            shouldShowAppSnapCaptureOverlay({
              platform: process.platform,
              highContrast: nativeTheme.shouldUseHighContrastColors,
              offscreen: selfReportWindowPlacement === "offscreen",
              disabled: process.env.MOSS_DISABLE_CAPTURE_OVERLAY === "1",
            }),
          toDipBounds: (bounds) => {
            try {
              return screen.screenToDipRect(null, bounds);
            } catch {
              return bounds;
            }
          },
          getDisplayBounds: (bounds) => {
            const display = screen.getDisplayMatching(bounds);
            return display?.bounds ?? null;
          },
          createWindow: async (htmlDataUrl) => {
            const overlay = new BrowserWindow({
              show: false,
              frame: false,
              transparent: true,
              backgroundColor: "#00000000",
              resizable: false,
              movable: false,
              minimizable: false,
              maximizable: false,
              fullscreenable: false,
              focusable: false,
              skipTaskbar: true,
              hasShadow: false,
              alwaysOnTop: true,
              webPreferences: {
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                backgroundThrottling: false,
              },
            });
            overlay.setAlwaysOnTop(true, "screen-saver");
            overlay.setIgnoreMouseEvents(true, { forward: true });
            overlay.setContentProtection(true);
            await overlay.loadURL(htmlDataUrl);
            return {
              isDestroyed: () => overlay.isDestroyed(),
              setBounds: (bounds, animate) => overlay.setBounds(bounds, animate),
              showInactive: () => overlay.showInactive(),
              hide: () => overlay.hide(),
              destroy: () => overlay.destroy(),
              executePlay: async () =>
                Boolean(
                  await overlay.webContents.executeJavaScript(
                    "typeof window.__mossPlayAppSnapOverlay === 'function' ? window.__mossPlayAppSnapOverlay() : false",
                  ),
                ),
            };
          },
        })
      : null;
  const resolveWindowsApps =
    process.platform === "win32"
      ? createWindowsAppMetadataResolver({
          listApps: async () => {
            if (!cuaHostEndpoint) return [];
            try {
              const reply = await cuaRequest<CuaReply>(
                cuaHostEndpoint,
                {
                  method: "call",
                  name: "list_apps",
                  args: {},
                  capability: DESKTOP_BROWSER_HOST_CAPABILITY,
                },
                { timeoutMs: 2_000 },
              );
              const rows = reply.result?.structuredContent?.apps;
              if (!Array.isArray(rows)) return [];
              const parsed: Array<{
                pid: number;
                name?: string | null;
                launchPath?: string | null;
              }> = [];
              for (const value of rows) {
                if (!value || typeof value !== "object") continue;
                const row = value as Record<string, unknown>;
                const pid = row.pid;
                if (typeof pid !== "number" || !Number.isSafeInteger(pid) || pid <= 0) continue;
                const rawName = row.name ?? row.app_name;
                const rawLaunchPath = row.launch_path;
                parsed.push({
                  pid,
                  name: typeof rawName === "string" ? rawName : null,
                  launchPath: typeof rawLaunchPath === "string" ? rawLaunchPath : null,
                });
              }
              return parsed;
            } catch {
              return [];
            }
          },
          getFileIcon: (exePath) =>
            readAppFileIconDataUrl(exePath, (p) => app.getFileIcon(p, { size: "normal" })),
        })
      : undefined;
  appSnapManager = new DesktopAppSnapManager({
    platform: process.platform,
    helperPath: resolveAppSnapHelperPath(),
    captureDirectory: Path.join(app.getPath("userData"), "appsnap", "tmp"),
    excludedBundleId: APP_USER_MODEL_ID,
    appDisplayName: APP_DISPLAY_NAME,
    appBundlePath: resolveAppSnapAppBundlePath(),
    cuaEndpoint: () => cuaHostEndpoint,
    cuaCapability: DESKTOP_BROWSER_HOST_CAPABILITY,
    ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
    warmCuaHost: () => cuaDriverHost?.prewarm({ warmWindowListing: process.platform === "win32" }),
    warmCaptureOverlay: () => appSnapCaptureOverlay?.prewarm(),
    onCaptureFeedback: (bounds) => appSnapCaptureOverlay?.play(bounds),
    ...(resolveWindowsApps ? { resolveWindowsApps } : {}),
    shortcutRegistry: globalShortcut,
    openSettingsPane: (pane) => {
      const paneUrl = APP_SNAP_SETTINGS_PANE_URLS[pane];
      if (paneUrl) void shell.openExternal(paneUrl).catch(() => undefined);
    },
    // Best effort: quit System Settings after a permission setup session lands
    // every grant, so the user is not left staring at a pane they are done with.
    closeSettingsApp: () => {
      try {
        const child = ChildProcess.execFile("/usr/bin/osascript", [
          "-e",
          'tell application "System Settings" to quit',
          "-e",
          'tell application "System Preferences" to quit',
        ]);
        child.on("error", () => undefined);
      } catch {
        // Grants already landed; a lingering Settings window is not a failure.
      }
    },
    onState: (state) => {
      sendAppSnapEvent(mainWindow, (webContents) => sendAppSnapState(webContents, state));
    },
    onPermissionGuideState: (state) => {
      sendAppSnapEvent(mainWindow, (webContents) =>
        sendAppSnapPermissionGuideState(webContents, state),
      );
    },
    onCaptured: (capture) => {
      const window = ensureMainWindowForAppSnap();
      if (sendAppSnapEvent(window, (webContents) => sendAppSnapCaptured(webContents, capture))) {
        return;
      }
      // The renderer is still loading: replay the event once the main frame is
      // ready. The renderer dedupes by capture id, and the capture also stays
      // in the pending queue as a fallback for the next mount.
      if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
        window.webContents.once("did-finish-load", () => {
          sendAppSnapEvent(window, (webContents) => sendAppSnapCaptured(webContents, capture));
        });
      }
    },
    onError: (error, focusApp) => {
      const window = focusApp ? ensureMainWindowForAppSnap() : mainWindow;
      if (!sendAppSnapEvent(window, (webContents) => sendAppSnapError(webContents, error))) {
        showDesktopNotification({
          title: error.code === "pending-capture-overflow" ? "AppSnap discarded" : "AppSnap failed",
          body: error.message,
        });
      }
    },
  });
}

function clearRealtimeVoiceOverlayStabilityTimer(): void {
  if (!realtimeVoiceOverlayStabilityTimer) return;
  clearTimeout(realtimeVoiceOverlayStabilityTimer);
  realtimeVoiceOverlayStabilityTimer = null;
}

function clearRealtimeVoiceOverlayMotionTimer(): void {
  if (!realtimeVoiceOverlayMotionTimer) return;
  clearTimeout(realtimeVoiceOverlayMotionTimer);
  realtimeVoiceOverlayMotionTimer = null;
}

function shouldReduceRealtimeVoiceOverlayMotion(): boolean {
  if (nativeTheme.shouldUseHighContrastColors) return true;
  if (process.platform !== "darwin") return false;
  try {
    return systemPreferences.getUserDefault("reduceMotion", "boolean") === true;
  } catch {
    return false;
  }
}

function queueRealtimeVoiceOverlayHandoff(
  handoff: DesktopRealtimeVoiceOverlayHandoff | null,
): void {
  if (
    !handoff ||
    handoff.from !== "main-thread" ||
    !handoff.origin ||
    handoff.sequence <= realtimeVoiceOverlayLastHandoffSequence
  ) {
    return;
  }
  realtimeVoiceOverlayPendingHandoff = handoff;
}

function animateRealtimeVoiceOverlayHandoff(window: BrowserWindow): void {
  const handoff = realtimeVoiceOverlayPendingHandoff;
  if (
    !handoff ||
    !handoff.origin ||
    window.isDestroyed() ||
    !realtimeVoiceOverlayRendererReady ||
    !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
  ) {
    return;
  }

  realtimeVoiceOverlayPendingHandoff = null;
  realtimeVoiceOverlayLastHandoffSequence = handoff.sequence;
  clearRealtimeVoiceOverlayMotionTimer();
  const generation = realtimeVoiceOverlayState.current.generation;
  const geometry = resolveDesktopRealtimeVoiceOverlayGeometry(
    REALTIME_VOICE_OVERLAY_SIZE,
    realtimeVoiceOverlayPlacement,
  );
  const start = resolveDesktopRealtimeVoiceOverlayHandoffStartBounds(
    handoff.origin,
    REALTIME_VOICE_OVERLAY_SIZE,
    geometry?.orbCenterOffset,
  );
  const target = resolveDesktopRealtimeVoiceOverlayHandoffTargetBounds(
    handoff.origin,
    (point) => screen.getDisplayNearestPoint(point).workArea,
  );
  if (shouldReduceRealtimeVoiceOverlayMotion()) {
    window.setBounds(target, false);
    if (!window.isVisible()) window.showInactive();
    syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window);
    return;
  }

  window.setBounds(start, false);
  if (!window.isVisible()) window.showInactive();
  syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window);

  const distance = Math.hypot(target.x - start.x, target.y - start.y);
  const durationMs = Math.min(650, Math.max(360, Math.round(360 + distance * 0.08)));
  const startedAt = Date.now();
  const advance = (): void => {
    realtimeVoiceOverlayMotionTimer = null;
    if (
      window.isDestroyed() ||
      realtimeVoiceOverlayState.current.generation !== generation ||
      !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
    ) {
      return;
    }
    const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
    const position = resolveDesktopRealtimeVoiceOverlayHandoffPosition({
      from: start,
      to: target,
      velocity: handoff.velocity,
      progress,
      durationMs,
    });
    window.setBounds({ ...target, ...position }, false);
    syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window);
    if (progress >= 1) return;
    realtimeVoiceOverlayMotionTimer = setTimeout(advance, 16);
    realtimeVoiceOverlayMotionTimer.unref();
  };
  advance();
}

function realtimeVoiceOverlayRendererState(): typeof realtimeVoiceOverlayState.current & {
  readonly type: typeof REALTIME_VOICE_OVERLAY_LAYOUT_CHANGED_TYPE;
  readonly layout: { readonly placement: DesktopRealtimeVoiceOverlayPlacement };
} {
  return {
    ...realtimeVoiceOverlayState.current,
    type: REALTIME_VOICE_OVERLAY_LAYOUT_CHANGED_TYPE,
    layout: { placement: realtimeVoiceOverlayPlacement },
  };
}

function clearRealtimeVoiceOverlayPointerDrag(): void {
  realtimeVoiceOverlayPointerDrag = null;
}

function moveRealtimeVoiceOverlayPointerDrag(
  window: BrowserWindow,
  event: Extract<
    DesktopRealtimeVoiceOverlayPointerDragEvent,
    { readonly type: "avatar-overlay-drag-move" | "avatar-overlay-drag-end" }
  >,
): void {
  const drag = realtimeVoiceOverlayPointerDrag;
  if (!drag || drag.pointerId !== event.pointerId || window.isDestroyed()) return;
  const pointerScreenPoint = { x: event.pointerScreenX, y: event.pointerScreenY };
  const display = screen.getDisplayNearestPoint(pointerScreenPoint);
  const layout = resolveDesktopRealtimeVoiceOverlayDragLayout({
    pointerScreenPoint,
    pointerOffsetInOrb: drag.pointerOffsetInOrb,
    workArea: display.workArea,
  });
  drag.hasMoved = true;
  realtimeVoiceOverlayPlacement = layout.placement;
  realtimeVoiceOverlayUserPositioned = true;
  window.setBounds(layout.bounds, false);
  sendRealtimeVoiceOverlayState();
  syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window, true);
}

function startRealtimeVoiceOverlayReleaseMomentum(
  window: BrowserWindow,
  velocity: { readonly x: number; readonly y: number },
): void {
  clearRealtimeVoiceOverlayMotionTimer();
  let velocityX = velocity.x;
  let velocityY = velocity.y;
  const startedAt = Date.now();
  let previousAt = startedAt;
  const advance = (): void => {
    realtimeVoiceOverlayMotionTimer = null;
    if (
      window.isDestroyed() ||
      !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
    ) {
      return;
    }
    const now = Date.now();
    const elapsedMs = Math.min(32, Math.max(0, now - previousAt));
    previousAt = now;
    const geometry = resolveDesktopRealtimeVoiceOverlayGeometry(
      window.getBounds(),
      realtimeVoiceOverlayPlacement,
    );
    if (!geometry) return;
    const bounds = window.getBounds();
    const nextOrbTopLeft = {
      x: bounds.x + geometry.slot.left + (velocityX * elapsedMs) / 1_000,
      y: bounds.y + geometry.slot.top + (velocityY * elapsedMs) / 1_000,
    };
    const display = screen.getDisplayNearestPoint({
      x: Math.round(nextOrbTopLeft.x + REALTIME_VOICE_OVERLAY_ORB_SIZE.width / 2),
      y: Math.round(nextOrbTopLeft.y + REALTIME_VOICE_OVERLAY_ORB_SIZE.height / 2),
    });
    const layout = resolveDesktopRealtimeVoiceOverlayDragLayout({
      pointerScreenPoint: nextOrbTopLeft,
      pointerOffsetInOrb: { x: 0, y: 0 },
      workArea: display.workArea,
    });
    const placementChanged = realtimeVoiceOverlayPlacement !== layout.placement;
    realtimeVoiceOverlayPlacement = layout.placement;
    realtimeVoiceOverlayUserPositioned = true;
    window.setBounds(layout.bounds, false);
    if (placementChanged) sendRealtimeVoiceOverlayState();
    syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window, true);

    const damping = 0.88 ** (elapsedMs / 16);
    velocityX *= damping;
    velocityY *= damping;
    if (now - startedAt >= 900 || Math.hypot(velocityX, velocityY) < 65) return;
    realtimeVoiceOverlayMotionTimer = setTimeout(advance, 16);
    realtimeVoiceOverlayMotionTimer.unref();
  };
  realtimeVoiceOverlayMotionTimer = setTimeout(advance, 16);
  realtimeVoiceOverlayMotionTimer.unref();
}

function handleRealtimeVoiceOverlayPointerDrag(
  window: BrowserWindow,
  event: DesktopRealtimeVoiceOverlayPointerDragEvent,
): void {
  if (event.type === "avatar-overlay-drag-release") {
    if (realtimeVoiceOverlayPointerDrag !== null) return;
    startRealtimeVoiceOverlayReleaseMomentum(window, {
      x: event.velocityX,
      y: event.velocityY,
    });
    return;
  }
  if (event.type === "avatar-overlay-drag-start") {
    const geometry = resolveDesktopRealtimeVoiceOverlayGeometry(
      window.getContentBounds(),
      realtimeVoiceOverlayPlacement,
    );
    if (!geometry) return;
    const pointerOffsetInOrb = {
      x: event.pointerWindowX - geometry.slot.left,
      y: event.pointerWindowY - geometry.slot.top,
    };
    if (
      pointerOffsetInOrb.x < 0 ||
      pointerOffsetInOrb.y < 0 ||
      pointerOffsetInOrb.x > REALTIME_VOICE_OVERLAY_ORB_SIZE.width ||
      pointerOffsetInOrb.y > REALTIME_VOICE_OVERLAY_ORB_SIZE.height
    ) {
      return;
    }
    clearRealtimeVoiceOverlayMotionTimer();
    realtimeVoiceOverlayPendingHandoff = null;
    realtimeVoiceOverlayPointerDrag = {
      pointerId: event.pointerId,
      pointerOffsetInOrb,
      hasMoved: false,
    };
    setRealtimeVoiceOverlayPointerInteractivity(window, true, true, {
      x: event.pointerScreenX,
      y: event.pointerScreenY,
    });
    return;
  }
  const drag = realtimeVoiceOverlayPointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (event.type === "avatar-overlay-drag-move" || drag.hasMoved) {
    moveRealtimeVoiceOverlayPointerDrag(window, event);
  }
  if (event.type === "avatar-overlay-drag-end") {
    clearRealtimeVoiceOverlayPointerDrag();
    syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window, true);
  }
}

function sendRealtimeVoiceOverlayState(): void {
  const window = realtimeVoiceOverlayWindow;
  if (
    !window ||
    window.isDestroyed() ||
    window.webContents.isDestroyed() ||
    !realtimeVoiceOverlayRendererReady
  ) {
    return;
  }
  window.webContents.send(IPC.realtimeVoice.overlayState, realtimeVoiceOverlayRendererState());
}

/**
 * Keep the transparent Codex-sized viewport click-through except while the
 * the shared geometry or renderer reports that the cursor/focus is inside the
 * orb/control hit regions. `forward: true` preserves renderer mousemove
 * delivery without blocking the desktop underneath.
 */
function setRealtimeVoiceOverlayPointerInteractivity(
  window: BrowserWindow,
  interactive: boolean,
  force = false,
  cursorScreenPoint?: { readonly x: number; readonly y: number },
): void {
  if (window.isDestroyed() || (!force && realtimeVoiceOverlayPointerInteractive === interactive)) {
    return;
  }
  realtimeVoiceOverlayPointerInteractive = interactive;
  if (!interactive) {
    window.setIgnoreMouseEvents(true, { forward: true });
    return;
  }
  window.setIgnoreMouseEvents(false);
  if (window.webContents.isDestroyed()) return;
  const bounds = window.getContentBounds();
  const cursor = cursorScreenPoint ?? screen.getCursorScreenPoint();
  const x = cursor.x - bounds.x;
  const y = cursor.y - bounds.y;
  if (x < 0 || y < 0 || x > bounds.width || y > bounds.height) return;
  window.webContents.sendInputEvent({ type: "mouseMove", x, y, movementX: 0, movementY: 0 });
}

function syncRealtimeVoiceOverlayPointerInteractivityAtCursor(
  window: BrowserWindow,
  force = false,
): void {
  if (window.isDestroyed()) return;
  const bounds = window.getContentBounds();
  const cursor = screen.getCursorScreenPoint();
  setRealtimeVoiceOverlayPointerInteractivity(
    window,
    isDesktopRealtimeVoiceOverlayInteractiveScreenPoint(
      cursor,
      bounds,
      realtimeVoiceOverlayPlacement,
    ),
    force,
    cursor,
  );
}

function repositionRealtimeVoiceOverlay(window: BrowserWindow, preserveDisplay = false): void {
  if (window.isDestroyed()) return;
  const display = preserveDisplay
    ? screen.getDisplayMatching(window.getBounds())
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  realtimeVoiceOverlayPlacement = REALTIME_VOICE_OVERLAY_PLACEMENT;
  realtimeVoiceOverlayUserPositioned = false;
  window.setBounds(resolveDesktopRealtimeVoiceOverlayBounds(display.workArea), false);
  sendRealtimeVoiceOverlayState();
  if (window.isVisible()) syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window);
}

function showRealtimeVoiceOverlay(window: BrowserWindow, forcePointerSync = false): void {
  if (
    window.isDestroyed() ||
    !realtimeVoiceOverlayRendererReady ||
    !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
  ) {
    return;
  }
  const wasVisible = window.isVisible();
  if (!wasVisible) {
    if (!realtimeVoiceOverlayUserPositioned) repositionRealtimeVoiceOverlay(window);
    // Showing status must not steal focus from the application the user was in
    // when they invoked the global shortcut. Clicking the accessible controls
    // still activates this focusable panel normally.
    window.showInactive();
  }
  syncRealtimeVoiceOverlayPointerInteractivityAtCursor(window, forcePointerSync || !wasVisible);
}

function scheduleRealtimeVoiceOverlayRecreate(): void {
  if (
    isQuitting ||
    realtimeVoiceOverlayRecreateTimer ||
    !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
  ) {
    return;
  }
  const delays = [100, 500, 2_000, 5_000] as const;
  const delay = delays[Math.min(realtimeVoiceOverlayFailureCount, delays.length - 1)] ?? 5_000;
  realtimeVoiceOverlayRecreateTimer = setTimeout(() => {
    realtimeVoiceOverlayRecreateTimer = null;
    ensureRealtimeVoiceOverlayWindow();
  }, delay);
  realtimeVoiceOverlayRecreateTimer.unref();
}

function createRealtimeVoiceOverlayWindow(): BrowserWindow {
  realtimeVoiceOverlayPlacement = REALTIME_VOICE_OVERLAY_PLACEMENT;
  realtimeVoiceOverlayUserPositioned = false;
  clearRealtimeVoiceOverlayPointerDrag();
  const overlayUrl = buildDesktopRealtimeVoiceOverlayUrl();
  const bounds = resolveDesktopRealtimeVoiceOverlayBounds(
    screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea,
  );
  const window = new BrowserWindow({
    ...bounds,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    backgroundColor: "#00000000",
    focusable: true,
    frame: false,
    fullscreenable: false,
    hasShadow: false,
    maximizable: false,
    minimizable: false,
    movable: true,
    resizable: false,
    show: false,
    skipTaskbar: true,
    title: "Moss Realtime Voice",
    transparent: true,
    ...(process.platform === "darwin"
      ? { enableLargerThanScreen: true, hiddenInMissionControl: true, type: "panel" as const }
      : {}),
    webPreferences: {
      accessibleTitle: "Moss Realtime Voice",
      additionalArguments: [REALTIME_VOICE_OVERLAY_PRELOAD_ARGUMENT],
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      partition: REALTIME_VOICE_OVERLAY_SESSION_PARTITION,
      preload: Path.join(__dirname, "preload.js"),
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  });
  window.accessibleTitle = "Moss Realtime Voice";
  realtimeVoiceOverlayWindow = window;
  realtimeVoiceOverlayRendererReady = false;
  setRealtimeVoiceOverlayPointerInteractivity(window, false, true);
  window.setAlwaysOnTop(true, "floating");
  try {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  } catch {
    // Some Linux window managers do not expose an all-workspaces primitive.
  }
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== overlayUrl) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event) => event.preventDefault());
  window.webContents.on("did-start-loading", () => {
    realtimeVoiceOverlayRendererReady = false;
    clearRealtimeVoiceOverlayStabilityTimer();
  });
  window.webContents.on("did-finish-load", () => {
    if (!isRealtimeVoiceOverlayWindow(window)) return;
    realtimeVoiceOverlayRendererReady = true;
    clearRealtimeVoiceOverlayStabilityTimer();
    realtimeVoiceOverlayStabilityTimer = setTimeout(() => {
      realtimeVoiceOverlayStabilityTimer = null;
      if (isRealtimeVoiceOverlayWindow(window)) realtimeVoiceOverlayFailureCount = 0;
    }, 10_000);
    realtimeVoiceOverlayStabilityTimer.unref();
    sendRealtimeVoiceOverlayState();
    animateRealtimeVoiceOverlayHandoff(window);
    showRealtimeVoiceOverlay(window, true);
  });
  const fail = (reason: string): void => {
    if (!isRealtimeVoiceOverlayWindow(window)) return;
    captureSentryException(new Error("Moss desktop realtime overlay failed"), {
      errorSource: "desktop-realtime-overlay",
      reason: reason.slice(0, 120),
    });
    writeDesktopLogHeader(
      `realtime voice overlay renderer failed reason=${sanitizeLogValue(reason)}`,
    );
    clearRealtimeVoiceOverlayStabilityTimer();
    clearRealtimeVoiceOverlayMotionTimer();
    realtimeVoiceOverlayFailureCount += 1;
    realtimeVoiceOverlayRendererReady = false;
    window.destroy();
  };
  window.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame) fail(`load code=${code} message=${description}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    fail(`process reason=${details.reason} exitCode=${details.exitCode}`);
  });
  window.on("closed", () => {
    if (realtimeVoiceOverlayWindow === window) {
      clearRealtimeVoiceOverlayStabilityTimer();
      realtimeVoiceOverlayWindow = null;
      realtimeVoiceOverlayRendererReady = false;
      realtimeVoiceOverlayPointerInteractive = false;
      clearRealtimeVoiceOverlayPointerDrag();
      scheduleRealtimeVoiceOverlayRecreate();
    }
  });
  void window
    .loadURL(overlayUrl)
    .catch((error) => fail(`load promise message=${formatErrorMessage(error)}`));
  return window;
}

function ensureRealtimeVoiceOverlayWindow(): BrowserWindow | null {
  if (
    isQuitting ||
    !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
  ) {
    return null;
  }
  clearRealtimeVoiceOverlayRecreateTimer();
  const current = realtimeVoiceOverlayWindow;
  if (current && !current.isDestroyed()) {
    return current;
  }
  return createRealtimeVoiceOverlayWindow();
}

function applyRealtimeVoiceOverlayPresentation(): void {
  const presentation = realtimeVoiceOverlayState.current;
  const snapshot = presentation.snapshot;
  const shouldShow = shouldShowDesktopRealtimeVoiceOverlay(snapshot);
  if (shouldShow && realtimeVoiceOverlayVisibleRevisionFloor === null) {
    realtimeVoiceOverlayVisibleRevisionFloor = presentation.revision;
  }
  queueRealtimeVoiceOverlayHandoff(presentation.handoff);
  if (!presentation.mediaOwnerActive) realtimeVoiceOwnerMessages.clearOverlayCommands();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.setBackgroundThrottling(
      shouldThrottleDesktopRealtimeVoiceOwner(presentation),
    );
  }
  if (!shouldShow) {
    realtimeVoiceOverlayVisibleRevisionFloor = null;
    clearRealtimeVoiceOverlayMotionTimer();
    realtimeVoiceOverlayPendingHandoff = null;
    if (!presentation.mediaOwnerActive) realtimeVoiceOverlayLastHandoffSequence = 0;
    realtimeVoiceOwnerMessages.clearOverlayCommands();
    clearRealtimeVoiceOverlayPointerDrag();
    clearRealtimeVoiceOverlayRecreateTimer();
    const window = realtimeVoiceOverlayWindow;
    if (window && !window.isDestroyed()) {
      setRealtimeVoiceOverlayPointerInteractivity(window, false);
      sendRealtimeVoiceOverlayState();
      window.hide();
    }
    return;
  }
  const window = ensureRealtimeVoiceOverlayWindow();
  if (!window) return;
  sendRealtimeVoiceOverlayState();
  animateRealtimeVoiceOverlayHandoff(window);
  showRealtimeVoiceOverlay(window);
}

function withdrawRealtimeVoiceOverlayForOwnerLoss(
  options: { readonly preservePendingToggle?: boolean } = {},
): void {
  realtimeVoiceOwnerMessages.resetForOwnerReload({
    preserveToggle: options.preservePendingToggle === true,
  });
  const current = realtimeVoiceOverlayState.current;
  if (current.snapshot === null && !current.mediaOwnerActive) return;
  realtimeVoiceOverlayState.update({ snapshot: null, mediaOwnerActive: false, handoff: null });
  applyRealtimeVoiceOverlayPresentation();
}

function disposeRealtimeVoiceOverlay(): void {
  clearRealtimeVoiceOverlayRecreateTimer();
  clearRealtimeVoiceOverlayStabilityTimer();
  clearRealtimeVoiceOverlayMotionTimer();
  realtimeVoiceOverlayPendingHandoff = null;
  realtimeVoiceOverlayLastHandoffSequence = 0;
  realtimeVoiceOverlayVisibleRevisionFloor = null;
  realtimeVoiceOwnerMessages.resetForOwnerReload();
  realtimeVoiceOverlayState.update({ snapshot: null, mediaOwnerActive: false, handoff: null });
  const window = realtimeVoiceOverlayWindow;
  realtimeVoiceOverlayWindow = null;
  realtimeVoiceOverlayRendererReady = false;
  realtimeVoiceOverlayPointerInteractive = false;
  realtimeVoiceOverlayPlacement = REALTIME_VOICE_OVERLAY_PLACEMENT;
  realtimeVoiceOverlayUserPositioned = false;
  clearRealtimeVoiceOverlayPointerDrag();
  if (window && !window.isDestroyed()) window.destroy();
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.setBackgroundThrottling(true);
  }
}

function flushPendingRealtimeVoiceOwnerMessages(): void {
  const window = mainWindow;
  if (
    !window ||
    window.isDestroyed() ||
    window.webContents.isDestroyed() ||
    window.webContents.isLoadingMainFrame()
  ) {
    return;
  }
  const presentation = realtimeVoiceOverlayState.current;
  const visibleRevisionFloor = realtimeVoiceOverlayVisibleRevisionFloor;
  const pending = realtimeVoiceOwnerMessages.drain(
    presentation.generation,
    visibleRevisionFloor ?? presentation.revision + 1,
    presentation.revision,
  );
  if (pending.toggle) window.webContents.send(IPC.realtimeVoice.toggle);
  for (const { command, handoff } of pending.commands) {
    window.webContents.send(IPC.realtimeVoice.overlayCommand, command, handoff);
  }
}

function requestRealtimeVoiceOwnerToggle(): boolean {
  const window = ensureMainWindowForRealtimeVoice();
  if (!window || window.webContents.isDestroyed()) return false;
  if (
    realtimeVoiceOwnerMessages.hasSubscription("toggle") &&
    !window.webContents.isLoadingMainFrame()
  ) {
    window.webContents.send(IPC.realtimeVoice.toggle);
  } else {
    // Toggle parity avoids starting a call later after the user pressed the
    // shortcut twice while the owner renderer was reloading.
    realtimeVoiceOwnerMessages.queueToggle();
  }
  return true;
}

function dispatchRealtimeVoiceOverlayCommand(
  command: DesktopRealtimeVoiceOverlayCommand,
  generation: number,
  revision: number,
): boolean {
  const presentation = realtimeVoiceOverlayState.current;
  if (
    !isDesktopRealtimeVoiceOverlayCommandRequestCurrent(
      { command, generation, revision },
      presentation,
      realtimeVoiceOverlayVisibleRevisionFloor,
    )
  ) {
    return false;
  }
  const window = ensureMainWindowForRealtimeVoice();
  if (!window || window.webContents.isDestroyed()) return false;
  const overlay = realtimeVoiceOverlayWindow;
  const overlayBounds = overlay && !overlay.isDestroyed() ? overlay.getBounds() : null;
  const overlayGeometry = overlayBounds
    ? resolveDesktopRealtimeVoiceOverlayGeometry(overlayBounds, realtimeVoiceOverlayPlacement)
    : null;
  const handoff: DesktopRealtimeVoiceOverlayHandoff | null =
    command === "handoff"
      ? {
          sequence: revision,
          from: "global-overlay",
          origin:
            overlayBounds && overlayGeometry
              ? {
                  centerX: overlayBounds.x + overlayGeometry.orbCenterOffset.x,
                  centerY: overlayBounds.y + overlayGeometry.orbCenterOffset.y,
                  width: REALTIME_VOICE_OVERLAY_ORB_SIZE.width,
                  height: REALTIME_VOICE_OVERLAY_ORB_SIZE.height,
                }
              : null,
          velocity: { x: 0, y: 0 },
        }
      : null;
  if (command === "focus" || command === "handoff") {
    focusMainWindow({ stealAppFocus: true });
  }
  if (
    realtimeVoiceOwnerMessages.hasSubscription("command") &&
    !window.webContents.isLoadingMainFrame()
  ) {
    window.webContents.send(IPC.realtimeVoice.overlayCommand, command, handoff);
  } else if (presentation.mediaOwnerActive) {
    realtimeVoiceOwnerMessages.queueCommand(command, generation, revision, handoff);
  } else if (command === "focus" || command === "handoff") {
    // A failed surface must always offer a reliable path back to the main task,
    // even after media cleanup removed the command subscriber.
    return true;
  } else {
    return false;
  }
  return true;
}

function repositionRealtimeVoiceOverlayAfterDisplayChange(): void {
  const window = realtimeVoiceOverlayWindow;
  if (!window || window.isDestroyed()) return;
  clearRealtimeVoiceOverlayMotionTimer();
  realtimeVoiceOverlayPendingHandoff = null;
  repositionRealtimeVoiceOverlay(window, true);
}

function canSendAppSnapEvent(window: BrowserWindow | null): window is BrowserWindow {
  return Boolean(
    window &&
    !window.isDestroyed() &&
    !window.webContents.isDestroyed() &&
    !window.webContents.isLoadingMainFrame(),
  );
}

function sendAppSnapEvent(
  window: BrowserWindow | null,
  send: (webContents: BrowserWindow["webContents"]) => void,
): boolean {
  if (!canSendAppSnapEvent(window)) return false;
  send(window.webContents);
  return true;
}

function initializeRealtimeVoiceShortcut(): void {
  if (realtimeVoiceShortcutManager) return;
  realtimeVoiceShortcutManager = new DesktopRealtimeVoiceShortcutManager({
    registry: globalShortcut,
    platform: process.platform,
    onToggle: () => void requestRealtimeVoiceOwnerToggle(),
  });
}

// Keep the app badge aligned with desktop notifications that arrive off-focus.
function syncUnreadNotificationBadge(): void {
  app.setBadgeCount(unreadBackgroundNotificationCount);
}

// Count minimized, hidden, or unfocused windows as background notification targets.
function isMainWindowForeground(window: BrowserWindow | null): boolean {
  if (!window || window.isDestroyed()) {
    return false;
  }
  return window.isVisible() && !window.isMinimized() && window.isFocused();
}

function incrementUnreadNotificationBadge(): void {
  unreadBackgroundNotificationCount = Math.min(unreadBackgroundNotificationCount + 1, 99);
  syncUnreadNotificationBadge();
}

function clearUnreadNotificationBadge(): void {
  if (unreadBackgroundNotificationCount === 0) {
    return;
  }
  unreadBackgroundNotificationCount = 0;
  syncUnreadNotificationBadge();
}

function resolveRendererAppEntryUrl(): string {
  return isDevelopment ? (process.env.VITE_DEV_SERVER_URL as string) : desktopIdentity.entryUrl;
}

function focusDesktopWindow(window: BrowserWindow): void {
  if (window.isDestroyed()) {
    return;
  }
  if (window.isMinimized()) {
    window.restore();
  }
  if (!window.isVisible()) {
    window.show();
  }
  if (process.platform === "darwin") {
    app.focus({ steal: true });
  }
  window.focus();
}

function showDesktopWindowAtLaunchSize(
  window: BrowserWindow,
  options: { readonly background?: boolean } = {},
): void {
  if (window.isDestroyed() || window.isVisible()) {
    return;
  }
  showDesktopStartupWindow(window, {
    background: options.background ?? false,
    center: true,
    focus: () => focusDesktopWindow(window),
  });
  emitDesktopWindowState(window);
}

/**
 * Deliver a validated app route to the mounted renderer. The renderer performs
 * a TanStack PUSH and ACKs only after navigation succeeds, preserving Back.
 */
function flushPendingPluginDeepLinkNavigation(): void {
  const targetWindow = resolveDesktopContentWindow();
  if (
    !targetWindow ||
    targetWindow.isDestroyed() ||
    targetWindow.webContents.isDestroyed() ||
    !appRendererReadyWindows.has(targetWindow) ||
    pluginDeepLinkSubscriberWebContentsId !== targetWindow.webContents.id
  ) {
    return;
  }

  const navigation = pluginDeepLinkNavigationQueue.beginDelivery();
  if (!navigation) {
    return;
  }

  try {
    targetWindow.webContents.send(IPC.pluginDeepLinks.navigate, navigation);
    pluginDeepLinkAckWatchdog.arm(navigation.deliveryId);
    focusDesktopWindow(targetWindow);
  } catch {
    pluginDeepLinkAckWatchdog.clear();
    pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
    pluginDeepLinkSubscriberWebContentsId = null;
    writeDesktopLogHeader("Moss plugin deep-link IPC delivery failed");
    console.warn("[desktop] Failed to deliver a Moss plugin deep link to the renderer.");
  }
}

function clearPluginDeepLinkRetryTimer(): void {
  if (!pluginDeepLinkRetryTimer) {
    return;
  }
  clearTimeout(pluginDeepLinkRetryTimer);
  pluginDeepLinkRetryTimer = null;
}

function resetPluginDeepLinkRetry(): void {
  clearPluginDeepLinkRetryTimer();
  pluginDeepLinkConsecutiveFailures = 0;
}

function schedulePluginDeepLinkRetry(): void {
  if (pluginDeepLinkRetryTimer || isQuitting) {
    return;
  }
  const delayMs = resolveMossPluginDeepLinkRetryDelay(pluginDeepLinkConsecutiveFailures);
  if (delayMs === null) {
    writeDesktopLogHeader("Moss plugin deep-link renderer navigation retained after retry limit");
    return;
  }
  pluginDeepLinkConsecutiveFailures += 1;
  pluginDeepLinkRetryTimer = setTimeout(() => {
    pluginDeepLinkRetryTimer = null;
    flushPendingPluginDeepLinkNavigation();
  }, delayMs);
  pluginDeepLinkRetryTimer.unref();
}

/**
 * Navigate only after the real renderer has loaded. Packaged startup first
 * shows a local splash while the backend becomes ready, so an OAuth callback
 * received during launch must remain queued instead of replacing that splash.
 */
function flushPendingMossAuthCallback(): void {
  if (mossAuthCallbackNavigationInFlight || !pendingMossAuthCallbackRoute) {
    return;
  }

  const targetWindow = resolveDesktopContentWindow();
  if (!targetWindow || targetWindow.isDestroyed() || !appRendererReadyWindows.has(targetWindow)) {
    return;
  }

  const route = pendingMossAuthCallbackRoute;
  pendingMossAuthCallbackRoute = null;
  const targetUrl = buildMossAuthCallbackRendererUrl(resolveRendererAppEntryUrl(), route);
  let navigationSucceeded = false;

  mossAuthCallbackNavigationInFlight = targetWindow
    .loadURL(targetUrl)
    .then(() => {
      navigationSucceeded = true;
      appRendererReadyWindows.add(targetWindow);
      focusDesktopWindow(targetWindow);
      flushPendingPluginDeepLinkNavigation();
    })
    .catch(() => {
      // Do not log the URL or Electron's error: either may contain the short-lived
      // authorization code. Keep it queued for the next safe navigation attempt.
      pendingMossAuthCallbackRoute ??= route;
      writeDesktopLogHeader("Moss auth callback renderer navigation failed");
      console.warn("[desktop] Failed to navigate to the Moss authentication callback.");
    })
    .finally(() => {
      mossAuthCallbackNavigationInFlight = null;
      if (navigationSucceeded && pendingMossAuthCallbackRoute) {
        flushPendingMossAuthCallback();
      }
    });
}

/**
 * The Google loopback return is on only when the backend's Google config turns it on:
 * the same projection of the release config and launch environment the backend gets.
 */
function googleLoopbackRedirectEnabled(): boolean {
  const env = mergeMossProductionPublicConfigIntoEnv(process.env, desktopProductionPublicConfig(), {
    isPackaged: app.isPackaged,
  });
  return env[MOSS_SUPABASE_GOOGLE_AUTH_ENV_KEYS.loopbackRedirect]?.trim() === "enabled";
}

/** The one-use 127.0.0.1 listener of the Google sign-in in progress, if any. */
const googleLoopback = createMossGoogleLoopbackManager({
  enabled: googleLoopbackRedirectEnabled,
  onCallback: (route) => {
    pendingMossAuthCallbackRoute = route;
    writeDesktopLogHeader("Moss auth callback accepted from the loopback listener");
    focusMainWindow({ stealAppFocus: true });
    flushPendingMossAuthCallback();
  },
});

function closeGoogleLoopback(): void {
  googleLoopback.close();
}

function queueMossAuthCallback(rawUrl: unknown): boolean {
  const route = resolveMossAuthCallbackRoute(rawUrl);
  if (!route) {
    return false;
  }
  // The deep link won the race; the loopback listener has nothing left to wait for.
  closeGoogleLoopback();
  pendingMossAuthCallbackRoute = route;
  writeDesktopLogHeader("Moss auth callback accepted");
  flushPendingMossAuthCallback();
  return true;
}

function queueMossAuthCallbackFromArgv(argv: ReadonlyArray<string>): boolean {
  const route = resolveMossAuthCallbackRouteFromArgv(argv);
  if (!route) {
    return false;
  }
  closeGoogleLoopback();
  pendingMossAuthCallbackRoute = route;
  writeDesktopLogHeader("Moss auth callback accepted from process arguments");
  flushPendingMossAuthCallback();
  return true;
}

function registerMossAuthCallbackProtocolClient(): void {
  if (!shouldRegisterMossAuthCallbackProtocolClient(process.env)) return;
  let registered = false;
  try {
    if (!app.isPackaged && process.defaultApp) {
      const protocolClientArguments = buildMossAuthProtocolClientArguments(
        process.argv,
        userDataPath,
      );
      registered =
        protocolClientArguments !== null &&
        app.setAsDefaultProtocolClient(DESKTOP_SCHEME, process.execPath, protocolClientArguments);
    } else {
      registered = app.setAsDefaultProtocolClient(DESKTOP_SCHEME);
    }
  } catch {
    // Some development hosts cannot own a custom scheme until the app is
    // packaged; release artifacts also declare the scheme in their build config.
  }

  writeDesktopLogHeader(
    registered
      ? "Moss auth callback protocol client registered"
      : "Moss auth callback protocol client registration unavailable",
  );
}

// Reuse the existing desktop window when the app is launched again so users
// don't end up with multiple packaged instances racing the same local state.
function focusMainWindow(options: { stealAppFocus?: boolean } = {}): void {
  desktopPageAppsManager?.windowManager.leaveStandInForQuit();
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = null;
    if (staticSnapshotProgressWindow) {
      if (staticSnapshotProgressWindow.isMinimized()) staticSnapshotProgressWindow.restore();
      staticSnapshotProgressWindow.focus();
    }
    return;
  }
  if (process.platform === "win32") {
    mainWindow.setSkipTaskbar(false);
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  if (process.platform === "darwin" && options.stealAppFocus === true) {
    // BrowserWindow.focus() alone does not activate an app while another macOS
    // application owns focus. Only AppSnap is an explicit global user gesture;
    // notification clicks and ordinary activation keep their existing focus policy.
    app.show();
    app.focus({ steal: true });
  }
  mainWindow.focus();
}

function getDesktopBehaviorState(): DesktopBehaviorState {
  const closeToTraySupported = isCloseToTraySupported(process.platform);
  const loginItem = readLoginItemState({
    app,
    platform: process.platform,
    execPath: process.execPath,
  });
  return {
    closeToTray: closeToTraySupported ? desktopPreferences.closeToTray : false,
    closeToTraySupported,
    openAtLogin: loginItem.openAtLogin,
    openAtLoginSupported: loginItem.supported,
  };
}

function openOrFocusMainWindowFromTray(): void {
  const existing = resolveDesktopContentWindow();
  if (!existing) {
    if (!canOpenRendererWindow()) {
      focusMainWindow({ stealAppFocus: true });
      return;
    }
    mainWindow = createWindow();
  }
  focusMainWindow({ stealAppFocus: true });
}

function showTrayFirstHideNotification(): void {
  try {
    if (!Notification.isSupported()) {
      return;
    }
    const iconPath = resolveNotificationIconPath();
    const notification = new Notification({
      title: desktopText({
        en: "Moss minimized to tray",
        "zh-CN": "Moss 已最小化到托盘",
        ja: "Moss をトレイにしまいました",
        ko: "Moss가 트레이로 최소화되었습니다",
        de: "Moss wurde in den Infobereich minimiert",
        fr: "Moss a été réduit dans la zone de notification",
        es: "Moss se minimizó en la bandeja",
        "pt-BR": "O Moss foi minimizado para a bandeja",
        ru: "Moss свёрнут в трей",
        pl: "Moss zminimalizowano do zasobnika",
        sv: "Moss har minimerats till systemfältet",
      }),
      body: desktopText({
        en: "Click the tray icon to reopen. Background tasks will keep running.",
        "zh-CN": "点击托盘图标可重新打开，后台任务将继续运行",
        ja: "トレイアイコンをクリックすると再び開きます。バックグラウンドのタスクは実行を続けます。",
        ko: "트레이 아이콘을 클릭하면 다시 열립니다. 백그라운드 작업은 계속 실행됩니다.",
        de: "Klicke auf das Symbol im Infobereich, um Moss wieder zu öffnen. Hintergrundaufgaben laufen weiter.",
        fr: "Cliquez sur l’icône de la zone de notification pour rouvrir Moss. Les tâches en arrière-plan continuent.",
        es: "Haz clic en el icono de la bandeja para volver a abrirlo. Las tareas en segundo plano seguirán ejecutándose.",
        "pt-BR":
          "Clique no ícone da bandeja para reabrir. As tarefas em segundo plano continuarão rodando.",
        ru: "Нажмите значок в трее, чтобы открыть снова. Фоновые задачи продолжат работу.",
        pl: "Kliknij ikonę w zasobniku, aby otworzyć ponownie. Zadania w tle będą nadal działać.",
        sv: "Klicka på ikonen i systemfältet för att öppna igen. Bakgrundsuppgifter fortsätter att köras.",
      }),
      ...(iconPath ? { icon: iconPath } : {}),
    });
    notification.on("click", () => {
      openOrFocusMainWindowFromTray();
    });
    desktopNotificationRetainer.retain(notification);
    notification.show();
  } catch (error: unknown) {
    console.warn(`[desktop] Failed to show tray hide notification: ${formatErrorMessage(error)}`);
  }
}

function initializeDesktopTray(): void {
  if (desktopTray) {
    return;
  }
  const icon = resolveDesktopTrayIcon({
    resolveResourcePath,
    nativeImageApi: nativeImage,
    platform: process.platform,
  });
  desktopTray = createDesktopTrayController({
    icon,
    createTray: (trayIcon) => new Tray(trayIcon),
    buildMenu: (template) => Menu.buildFromTemplate(template),
    initialLocale: getDesktopLocale(),
    initialRunningTaskCount: latestTrayRunningTaskCount,
    appName: APP_DISPLAY_NAME,
    onOpen: () => {
      openOrFocusMainWindowFromTray();
    },
    onNewChat: () => {
      dispatchMenuAction("new-thread");
    },
    onOpenSettings: () => {
      dispatchMenuAction("open-settings");
    },
    onCheckUpdates: () => {
      openOrFocusMainWindowFromTray();
      handleCheckForUpdatesMenuClick();
    },
    onQuit: () => {
      explicitQuitRequested = true;
      app.quit();
    },
    onError: (error) => {
      console.warn(`[desktop] Desktop tray warning: ${formatErrorMessage(error)}`);
    },
  });
}

function flushConnectorOAuthCallbacks(): number {
  const window = mainWindow;
  if (
    !window ||
    window.isDestroyed() ||
    window.webContents.isDestroyed() ||
    connectorOAuthSubscriberWebContentsId !== window.webContents.id
  ) {
    return 0;
  }

  return connectorOAuthCallbackInbox.drain((callback) => {
    try {
      window.webContents.send(CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS.event, callback);
      return true;
    } catch {
      return false;
    }
  });
}

// Show a native OS notification and refocus the app window when the alert is clicked.
function showDesktopNotification(input: {
  title: string;
  body?: string;
  silent?: boolean;
  suppressWhenForeground?: boolean;
  threadId?: string;
}): boolean {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const threadId = typeof input.threadId === "string" ? input.threadId.trim() : "";
  if (title.length === 0 || !Notification.isSupported()) {
    return false;
  }
  if (input.suppressWhenForeground === true && isMainWindowForeground(mainWindow)) {
    return false;
  }

  const iconPath = resolveNotificationIconPath();
  const notification = new Notification({
    title,
    body,
    silent: input.silent === true,
    ...(iconPath ? { icon: iconPath } : {}),
  });
  if (!isMainWindowForeground(mainWindow)) {
    incrementUnreadNotificationBadge();
  }

  notification.on("click", () => {
    clearUnreadNotificationBadge();
    focusMainWindow();
    if (!mainWindow) {
      return;
    }
    if (threadId.length > 0) {
      mainWindow.webContents.send(IPC.menuAction, `notification-open-thread:${threadId}`);
    }
  });

  desktopNotificationRetainer.retain(notification);
  notification.show();
  return true;
}

/**
 * Resolve the Electron userData directory path.
 *
 * Packaged Moss uses its own profile namespace so legacy Moss browser state,
 * cookies, and authentication cannot be imported implicitly.
 */
function resolveUserDataPath(): string {
  const appDataBase = resolveDesktopAppDataBase();
  return resolveDesktopUserDataPath({
    appDataBase,
    isDevelopment,
    userDataDirectoryName: desktopIdentity.userDataDirectoryName,
    testOverridePath: canOverrideDesktopSmokeUserData({
      packagedFlavor: packagedDesktopFlavor,
      sourceBuildMarker: requestedSourceBuildMarker,
    })
      ? process.env[MOSS_DESKTOP_SMOKE_USER_DATA_ENV]
      : undefined,
    overridePath: process.env.MOSS_DESKTOP_USER_DATA_DIR,
    commandLineOverridePath: app.commandLine.getSwitchValue("user-data-dir"),
  });
}

function repairBrowserProfileBeforeElectronReady(userDataPath: string): void {
  const browserProfileRepair = repairBrowserProfileFromBridgeManifest(userDataPath);
  if (browserProfileRepair.status === "repaired") {
    console.info("[desktop] Completed Moss browser profile bridge repair", {
      targetPath: browserProfileRepair.targetPath,
      copiedEntries: browserProfileRepair.copiedEntries,
    });
  } else if (browserProfileRepair.status === "repair-failed") {
    console.warn("[desktop] Failed to complete Moss browser profile bridge repair", {
      targetPath: browserProfileRepair.targetPath,
      error: browserProfileRepair.error,
    });
  }

  const retiredPartitionMigration = migrateRetiredBrowserPartitions(userDataPath);
  if (retiredPartitionMigration.status === "migrated") {
    console.info("[desktop] Retired predecessor browser partitions into recoverable archives", {
      targetPath: retiredPartitionMigration.targetPath,
      copiedEntries: retiredPartitionMigration.copiedEntries,
      retiredPartitionCount: retiredPartitionMigration.retiredPartitionCount,
    });
  } else if (retiredPartitionMigration.status === "migration-failed") {
    console.warn("[desktop] Failed to retire predecessor browser partitions", {
      targetPath: retiredPartitionMigration.targetPath,
      retiredPartitionCount: retiredPartitionMigration.retiredPartitionCount,
      error: retiredPartitionMigration.error,
    });
  }
}

function configureAppIdentity(): void {
  app.setName(APP_DISPLAY_NAME);
  const commitHash = resolveAboutCommitHash();
  app.setAboutPanelOptions({
    applicationName: APP_DISPLAY_NAME,
    applicationVersion: app.getVersion(),
    version: commitHash ?? "unknown",
    copyright: `© ${new Date().getFullYear()} Moss`,
  });

  if (process.platform === "win32") {
    app.setAppUserModelId(APP_USER_MODEL_ID);
  }
}

// Older macOS needs pre-rounded artwork as a runtime Dock override. macOS 26+
// renders the Icon Composer asset for Stable Default and Beta Beta choices.
const DESKTOP_DOCK_ICON_PREFERENCE_SET = new Set<DesktopDockIconPreference>([
  "app-default",
  "moss-black",
  "moss-coral",
]);

function normalizeDockIconPreference(value: unknown): DesktopDockIconPreference {
  return typeof value === "string" &&
    DESKTOP_DOCK_ICON_PREFERENCE_SET.has(value as DesktopDockIconPreference)
    ? (value as DesktopDockIconPreference)
    : "app-default";
}

// The packaged bundle icon is a solid, pre-rounded ICNS so Tahoe does not reinterpret
// the mark as Icon Composer glass. Older macOS gets the same literal rounded artwork as
// a runtime dock override because it does not apply the modern system mask itself.
function usesLegacyMacDockIcon(): boolean {
  if (process.platform !== "darwin") return false;
  const darwinMajor = Number.parseInt(OS.release().split(".")[0] ?? "", 10);
  return Number.isFinite(darwinMajor) && darwinMajor < 25;
}

function readDesktopAppIcon(): DesktopAppIcon {
  const requestedFallback = desktopFlavor === "beta" ? "beta" : "default";
  const fallbackIcon = isDesktopAppIcon(requestedFallback) ? requestedFallback : "default";
  return readDesktopAppIconPreference(DESKTOP_APP_ICON_PATH, {
    fallbackIcon,
    // Stable leaves a Beta choice inert. Builds without the Beta icon retain
    // the token too, so returning to a build that supports it restores it.
    inactiveIcons: desktopFlavor === "beta" && isDesktopAppIcon("beta") ? [] : ["beta"],
    onResetError: (error) => {
      safeConsoleError("[desktop] Failed to reset unrecognized app icon preference", error);
    },
  });
}

function persistDesktopAppIcon(icon: DesktopAppIcon): void {
  writeDesktopAppIconPreference(DESKTOP_APP_ICON_PATH, icon);
}

function windowsShortcutSearchDirectories(): string[] {
  const appData = process.env.APPDATA?.trim() ?? "";
  const programData =
    process.env.ProgramData?.trim() ?? Path.join(Path.parse(OS.homedir()).root, "ProgramData");
  return [
    Path.join(OS.homedir(), "Desktop"),
    Path.join(OS.homedir(), "OneDrive", "Desktop"),
    Path.join(programData, "Microsoft", "Windows", "Start Menu", "Programs"),
    Path.join(OS.homedir(), "..", "Public", "Desktop"),
    ...(appData.length > 0
      ? [
          Path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs"),
          Path.join(
            appData,
            "Microsoft",
            "Internet Explorer",
            "Quick Launch",
            "User Pinned",
            "TaskBar",
          ),
        ]
      : []),
  ];
}

function syncWindowsTaskbarShortcuts(shellIconPath: string): string[] {
  // Always point shortcuts at the materialized ICO. Reverting to process.execPath
  // leaves Explorer serving the previous custom icon from its AUMID cache.
  const shortcutIconPath = shellIconPath;
  const shortcutPaths = collectWindowsShortcutPaths({
    directories: windowsShortcutSearchDirectories(),
    readdir: (directory) => FS.readdirSync(directory),
    isDirectory: (path) => {
      try {
        return FS.statSync(path).isDirectory();
      } catch {
        return false;
      }
    },
  });
  const { matched } = syncWindowsShortcutIcons({
    iconPath: shortcutIconPath,
    iconIndex: 0,
    appId: APP_USER_MODEL_ID,
    executablePath: process.execPath,
    shortcutPaths,
    readShortcut: (shortcutPath) => {
      try {
        return shell.readShortcutLink(shortcutPath);
      } catch {
        return null;
      }
    },
    updateShortcut: (shortcutPath, iconPath, iconIndex) => {
      try {
        const current = shell.readShortcutLink(shortcutPath);
        return shell.writeShortcutLink(shortcutPath, "update", {
          ...current,
          icon: iconPath,
          iconIndex,
          appUserModelId: APP_USER_MODEL_ID,
        });
      } catch {
        return false;
      }
    },
  });
  return matched;
}

function materializeWindowsShellIcon(icon: DesktopAppIcon, sourcePath: string): string {
  const bytes = toWindowsTaskbarIcoBytes(sourcePath);
  const contentKey = windowsShellIconContentKey(
    icon,
    bytes,
    app.isPackaged ? app.getVersion() : null,
  );
  const cacheKey = nextWindowsShellIconCacheKey(contentKey);
  const fallbackDirectory = Path.join(STATE_DIR, "taskbar-icons");
  const directories = [
    ...new Set([
      resolveWindowsShellIconCacheDirectory({
        executablePath: process.execPath,
        fallbackDirectory,
      }),
      fallbackDirectory,
    ]),
  ];
  let lastError: unknown;
  for (const directory of directories) {
    try {
      FS.mkdirSync(directory, { recursive: true });
      const destinationPath = windowsShellIconCachePath(directory, cacheKey);
      if (FS.existsSync(destinationPath)) return destinationPath;
      try {
        FS.writeFileSync(destinationPath, bytes);
      } catch (error) {
        if (!FS.existsSync(destinationPath)) throw error;
      }
      return destinationPath;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to materialize Windows shell icon");
}

const windowsTaskbarIcoBytesCache = new Map<string, Buffer>();

function toWindowsTaskbarIcoBytes(sourcePath: string): Buffer {
  const cached = windowsTaskbarIcoBytesCache.get(sourcePath);
  if (cached) return cached;
  const sourceBytes = FS.readFileSync(sourcePath);
  try {
    if (extractIcoPngImages(sourceBytes).length === 0) {
      windowsTaskbarIcoBytesCache.set(sourcePath, sourceBytes);
      return sourceBytes;
    }
    const converted = toWindowsShellIco(sourceBytes, (png, size) => {
      const image = nativeImage.createFromBuffer(png);
      if (image.isEmpty()) return null;
      const resized = image.resize({ width: size, height: size });
      const bgra = resized.toBitmap();
      if (bgra.length !== size * size * 4) return null;
      return { width: size, height: size, bgra };
    });
    windowsTaskbarIcoBytesCache.set(sourcePath, converted);
    return converted;
  } catch {
    return sourceBytes;
  }
}

let windowsShellStampTimer: ReturnType<typeof setImmediate> | null = null;
let windowsShellStampResolve: (() => void) | null = null;
let desktopAppIconApplyTail: Promise<void> = Promise.resolve();

async function syncMacAppBundleIcon(image: Electron.NativeImage | null): Promise<void> {
  // Do not customize the shared Electron executable used by development runs.
  if (!app.isPackaged) return;
  const bundlePath = resolveMacAppBundlePath(process.execPath, process.platform);
  if (!bundlePath) return;
  await persistMacAppIcon({
    bundlePath,
    cacheDirectory: Path.join(STATE_DIR, "mac-app-icons"),
    png: image?.toPNG() ?? null,
  });
}

function cancelDeferredWindowsShellStamp(): void {
  if (windowsShellStampTimer === null) return;
  clearImmediate(windowsShellStampTimer);
  windowsShellStampTimer = null;
  const resolve = windowsShellStampResolve;
  windowsShellStampResolve = null;
  resolve?.();
}

function stampWindowsShellAppUserModel(
  input: Parameters<typeof applyWindowsShellAppUserModel>[0],
  options?: {
    flush?: boolean;
  },
): void {
  try {
    applyWindowsShellAppUserModel(input, Path.join(STATE_DIR, "taskbar-icons"), options);
  } catch (error) {
    console.warn(
      `[desktop] Failed to stamp Windows AppUserModel icon properties: ${formatErrorMessage(error)}`,
    );
  }
}

function queueWindowsShellAppUserModelStamp(
  input: Parameters<typeof applyWindowsShellAppUserModel>[0],
  options?: {
    flush?: boolean;
    immediate?: boolean;
  },
): Promise<void> {
  cancelDeferredWindowsShellStamp();
  if (options?.immediate === true) {
    stampWindowsShellAppUserModel(input, options);
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    windowsShellStampResolve = resolve;
    windowsShellStampTimer = setImmediate(() => {
      windowsShellStampTimer = null;
      windowsShellStampResolve = null;
      stampWindowsShellAppUserModel(input, options);
      resolve();
    });
  });
}

async function applyDesktopAppIcon(
  icon: DesktopAppIcon,
  window: BrowserWindow | null = mainWindow,
  options?: { reregisterTaskbarButton?: boolean; flushShellIconCache?: boolean },
): Promise<void> {
  return enqueueDesktopAppIconJob(() => applyDesktopAppIconUnlocked(icon, window, options));
}

function applyPersistedDesktopAppIcon(
  window: BrowserWindow | null = mainWindow,
  options?: { reregisterTaskbarButton?: boolean; flushShellIconCache?: boolean },
): Promise<void> {
  return enqueueDesktopAppIconJob(() =>
    applyDesktopAppIconUnlocked(readDesktopAppIcon(), window, options),
  );
}

function enqueueDesktopAppIconJob(job: () => Promise<void>): Promise<void> {
  const run = desktopAppIconApplyTail.then(job, job);
  desktopAppIconApplyTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function applyDesktopAppIconUnlocked(
  icon: DesktopAppIcon,
  window: BrowserWindow | null = mainWindow,
  options?: { reregisterTaskbarButton?: boolean; flushShellIconCache?: boolean },
): Promise<void> {
  if (
    process.platform !== "darwin" &&
    process.platform !== "linux" &&
    process.platform !== "win32"
  ) {
    return;
  }
  if (
    usesMacBundleAppIcon({
      icon,
      platform: process.platform,
      usesLegacyDockIcon: usesLegacyMacDockIcon(),
      isBetaFlavor: desktopFlavor === "beta",
    })
  ) {
    // Remove the persistent override before asking AppKit to reload the bundle
    // icon, otherwise it can read the previous custom artwork again.
    await syncMacAppBundleIcon(null);
    app.dock?.setIcon(null as unknown as Electron.NativeImage);
    return;
  }

  const resourceName = desktopAppIconResourceName({
    icon,
    platform: process.platform,
    isDarkAppearance: process.platform === "darwin" && nativeTheme.shouldUseDarkColors,
    isBetaFlavor: desktopFlavor === "beta",
  });
  const iconPath = resolveResourcePath(resourceName);
  if (!iconPath) return;

  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) return;

  if (process.platform === "darwin") {
    app.dock?.setIcon(image);
    await syncMacAppBundleIcon(image);
    return;
  }
  if (process.platform === "win32") {
    let shellIconPath = iconPath;
    try {
      shellIconPath = materializeWindowsShellIcon(icon, iconPath);
    } catch (error) {
      console.warn(
        `[desktop] Failed to materialize Windows taskbar icon: ${formatErrorMessage(error)}`,
      );
    }
    let matchedShortcuts: string[] = [];
    try {
      matchedShortcuts = syncWindowsTaskbarShortcuts(shellIconPath);
    } catch (error) {
      console.warn(`[desktop] Failed to sync Windows shortcut icons: ${formatErrorMessage(error)}`);
    }
    let hwnd: bigint | null = null;
    try {
      const handle = window?.getNativeWindowHandle();
      if (handle) hwnd = nativeWindowHandleToHwnd(handle);
    } catch {
      hwnd = null;
    }
    // Never block window creation/show on Explorer COM. The helper used to
    // wait on a synchronous window icon message while Electron waited in
    // spawnSync — deadlock, no window. Stamp properties on the next turn.
    try {
      applyWindowsTaskbarIcon({
        window,
        iconPath: shellIconPath,
        identity: {
          appId: APP_USER_MODEL_ID,
          relaunchCommand: `"${process.execPath}"`,
          relaunchDisplayName: APP_DISPLAY_NAME,
        },
        reregisterTaskbarButton: false,
      });
    } catch (error) {
      console.warn(`[desktop] Failed to apply Windows taskbar icon: ${formatErrorMessage(error)}`);
      try {
        window?.setIcon(shellIconPath);
      } catch (iconError) {
        console.warn(
          `[desktop] Failed to set Windows window icon: ${formatErrorMessage(iconError)}`,
        );
      }
    }
    // User-initiated changes stamp immediately so Explorer can finish before
    // the next click. Startup still defers so window creation is not blocked.
    await queueWindowsShellAppUserModelStamp(
      {
        appId: APP_USER_MODEL_ID,
        iconPath: shellIconPath,
        relaunchCommand: `"${process.execPath}"`,
        displayName: APP_DISPLAY_NAME,
        shortcutPaths: matchedShortcuts,
        hwnd,
      },
      {
        flush: options?.flushShellIconCache === true,
        immediate: options?.flushShellIconCache === true,
      },
    );
    return;
  }
  window?.setIcon(image);
}

function updateDesktopAppIcon(icon: DesktopAppIcon): void {
  if (!shouldUpdateDesktopAppIcon(readDesktopAppIcon(), icon)) return;
  persistDesktopAppIcon(icon);
  void applyDesktopAppIcon(icon).catch((error) =>
    safeConsoleError("[desktop] Failed to apply the app icon", error),
  );
}

function applyInitialMacDockIcon(): void {
  if (process.platform !== "darwin" || !app.dock) {
    return;
  }
  void applyPersistedDesktopAppIcon().catch((error) => {
    safeConsoleError("[desktop] Failed to persist the macOS app icon", error);
  });
}

function registerMacAppearanceIconSync(): void {
  if (process.platform !== "darwin") {
    return;
  }
  // macOS does not swap a runtime dock image when the system appearance
  // changes, so re-apply the persisted preference. On macOS 26, Stable's
  // Default and Beta's Beta choices use the bundle icon, which adapts on its own.
  nativeTheme.on("updated", () => {
    void applyPersistedDesktopAppIcon().catch((error) => {
      safeConsoleError("[desktop] Failed to persist the macOS app icon", error);
    });
  });
}

function readLaunchVersionRecordContents(): string | null {
  try {
    return FS.readFileSync(resolveLaunchVersionRecordPath(app.getPath("userData")), "utf8");
  } catch {
    // No prior record (fresh profile) or an unreadable file.
    return null;
  }
}

function persistLastLaunchVersion(version: string): void {
  const recordPath = resolveLaunchVersionRecordPath(app.getPath("userData"));
  try {
    // The userData directory is not guaranteed to exist this early on a clean
    // first launch, so ensure it before writing or the record silently fails to
    // persist and the refresh re-runs on every launch.
    FS.mkdirSync(Path.dirname(recordPath), { recursive: true });
    FS.writeFileSync(recordPath, serializeLaunchVersionRecord(version));
  } catch (error) {
    console.warn("[desktop] Failed to persist last launch version", error);
  }
}

// macOS keeps an aggressive Launch Services / IconServices cache keyed by bundle
// path + identifier. electron-updater swaps the bundle in place, so after an
// update the refreshed icon.icns is already on disk while the dock and Finder
// keep painting the previous icon — most visibly on Tahoe. When the version
// changes across launches, force Launch Services to re-read the bundle so the
// new icon shows on every surface. Best-effort: never blocks startup.
function refreshMacIconCacheOnVersionChange(): void {
  if (process.platform !== "darwin" || !app.isPackaged) {
    return;
  }

  const currentVersion = app.getVersion();
  const previousVersion = parseLastLaunchVersion(readLaunchVersionRecordContents());
  if (!shouldRefreshIconCache(previousVersion, currentVersion)) {
    return;
  }

  // Record the new version before refreshing so a failed re-registration is not
  // retried on every launch; the icon then heals on the next version bump
  // instead of spawning lsregister each time.
  persistLastLaunchVersion(currentVersion);

  const bundlePath = resolveMacAppBundlePath(process.execPath, process.platform);
  if (!bundlePath || !FS.existsSync(LSREGISTER_PATH)) {
    return;
  }

  // Bump the bundle mtime so Launch Services notices the swap, then re-register
  // it. The codesign signature covers Contents, not the bundle directory mtime,
  // so this is signature-safe; the bundle may be read-only for this user, in
  // which case the re-registration below still nudges the cache.
  try {
    const now = new Date();
    FS.utimesSync(bundlePath, now, now);
  } catch {
    // Read-only bundle: fall through to lsregister.
  }

  const child = ChildProcess.spawn(LSREGISTER_PATH, ["-f", bundlePath], { stdio: "ignore" });
  child.unref();
  child.once("error", (error) => {
    console.warn("[desktop] Failed to refresh macOS icon cache after update", error);
  });
  child.once("exit", (code) => {
    console.info(
      `[desktop] Refreshed macOS icon registration after update ${previousVersion ?? "(none)"} -> ${currentVersion} (lsregister exit ${code ?? "unknown"}).`,
    );
  });
}

// How often the bundle-swap watcher stats app.asar. A stat is cheap; the cost of
// missing a swap is every subsequent asar read returning bytes from the wrong
// file (invisible icons, corrupted lazy-loaded route chunks), so poll briskly.
const BUNDLE_SWAP_POLL_INTERVAL_MS = 15_000;

let bundleSwapPollTimer: NodeJS.Timeout | null = null;
let bundleSwapPromptOpen = false;

function readBundleSignature(bundlePath: string): BundleSignature | null {
  try {
    return bundleSignatureFromStats(OriginalFS.statSync(bundlePath));
  } catch {
    return null;
  }
}

function captureStartupBundleIdentity(): BundleIdentity | null {
  if (!app.isPackaged) {
    return null;
  }
  const bundlePath = resolveAppRoot();
  if (!isWatchableBundlePath(bundlePath)) {
    return null;
  }
  return { path: bundlePath, signature: readBundleSignature(bundlePath) };
}

function restartAfterStartupBundleSwap(error: BundleChangedDuringStartupError): void {
  const baselineSize = error.baseline?.size ?? "unreadable";
  const currentSize = error.current?.size ?? "unreadable";
  writeDesktopLogHeader(
    `bundle changed during startup path=${error.bundlePath} size=${baselineSize}->${currentSize}`,
  );
  console.warn("[desktop] Packaged application changed during startup; restarting", error);

  void dialog
    .showMessageBox({
      type: "warning",
      title: desktopText({
        en: "Moss needs to restart",
        "zh-CN": "Moss 需要重新启动",
        ja: "Moss を再起動する必要があります",
        ko: "Moss를 다시 시작해야 합니다",
        de: "Moss muss neu gestartet werden",
        fr: "Moss doit redémarrer",
        es: "Moss necesita reiniciarse",
        "pt-BR": "O Moss precisa ser reiniciado",
        ru: "Moss нужно перезапустить",
        pl: "Moss wymaga ponownego uruchomienia",
        sv: "Moss måste startas om",
      }),
      message: desktopText({
        en: "Moss changed while it was opening.",
        "zh-CN": "Moss 在启动过程中发生了变化。",
        ja: "Moss の起動中にアプリが変更されました。",
        ko: "Moss가 열리는 동안 앱이 변경되었습니다.",
        de: "Moss wurde während des Startens verändert.",
        fr: "Moss a été modifié pendant son ouverture.",
        es: "Moss cambió mientras se abría.",
        "pt-BR": "O Moss foi alterado enquanto abria.",
        ru: "Moss изменился во время запуска.",
        pl: "Moss zmienił się podczas uruchamiania.",
        sv: "Moss ändrades medan den öppnades.",
      }),
      detail: desktopText({
        en: "The current process cannot safely read the replaced application bundle. Restart Moss to finish opening with one consistent version.",
        "zh-CN": "当前进程无法安全读取已替换的应用包。请重新启动 Moss，以同一版本完成启动。",
        ja: "現在のプロセスは置き換えられたアプリケーションバンドルを安全に読み込めません。Moss を再起動し、同じバージョンで起動を完了してください。",
        ko: "현재 프로세스가 교체된 앱 번들을 안전하게 읽을 수 없습니다. Moss를 다시 시작해 하나의 버전으로 실행을 완료하세요.",
        de: "Der laufende Prozess kann das ersetzte App-Paket nicht sicher lesen. Starte Moss neu, damit es mit einer einheitlichen Version fertig startet.",
        fr: "Le processus actuel ne peut pas lire en toute sécurité le paquet d’application remplacé. Redémarrez Moss pour terminer l’ouverture avec une seule et même version.",
        es: "El proceso actual no puede leer de forma segura el paquete de la aplicación reemplazado. Reinicia Moss para terminar de abrirlo con una única versión.",
        "pt-BR":
          "O processo atual não consegue ler com segurança o pacote do app substituído. Reinicie o Moss para concluir a abertura com uma única versão.",
        ru: "Текущий процесс не может безопасно прочитать заменённый пакет приложения. Перезапустите Moss, чтобы завершить запуск с одной версией.",
        pl: "Bieżący proces nie może bezpiecznie odczytać zastąpionego pakietu aplikacji. Uruchom ponownie Moss, aby dokończyć uruchamianie w jednej wersji.",
        sv: "Den aktuella processen kan inte läsa det ersatta programpaketet på ett säkert sätt. Starta om Moss för att slutföra starten med en och samma version.",
      }),
      buttons: [
        desktopText({
          en: "Restart Moss",
          "zh-CN": "重新启动 Moss",
          ja: "Moss を再起動",
          ko: "Moss 다시 시작",
          de: "Moss neu starten",
          fr: "Redémarrer Moss",
          es: "Reiniciar Moss",
          "pt-BR": "Reiniciar o Moss",
          ru: "Перезапустить Moss",
          pl: "Uruchom ponownie Moss",
          sv: "Starta om Moss",
        }),
      ],
      defaultId: 0,
    })
    .catch(() => undefined)
    .then(() => {
      app.relaunch();
      requestGracefulAppQuit("startup-bundle-swap");
    });
}

// Electron caches the asar header per process, so once app.asar changes on disk
// (updater retry racing a relaunch, a reinstall, a build copied over the bundle)
// every archive read in this process — the moss:// protocol, the backend's static
// files, lazily-loaded renderer chunks — resolves to stale offsets and silently
// returns the wrong bytes. Detect the swap and offer a restart; continuing is
// never safe.
function startBundleSwapWatcher(): void {
  if (!app.isPackaged || bundleSwapPollTimer) {
    return;
  }
  const bundlePath = resolveAppRoot();
  if (!isWatchableBundlePath(bundlePath)) {
    return;
  }
  let baseline =
    startupBundleIdentity && Path.resolve(startupBundleIdentity.path) === Path.resolve(bundlePath)
      ? (startupBundleIdentity.signature ?? readBundleSignature(bundlePath))
      : readBundleSignature(bundlePath);
  if (!baseline) {
    return;
  }

  bundleSwapPollTimer = setInterval(() => {
    // The updater owns the quit/relaunch during its own install handoff, and a
    // quitting app is about to re-read the new archive anyway.
    if (isQuitting || isUpdaterInstallPreparing || bundleSwapPromptOpen) {
      return;
    }
    const current = readBundleSignature(bundlePath);
    if (!baseline || !isBundleSwapped(baseline, current)) {
      return;
    }
    writeDesktopLogHeader(
      `bundle swap detected path=${bundlePath} size=${baseline.size}->${current?.size ?? "unknown"}`,
    );
    // Re-arm on the new identity so declining the restart still catches the
    // next replacement instead of re-prompting for the same one.
    baseline = current;
    bundleSwapPromptOpen = true;
    void dialog
      .showMessageBox({
        type: "warning",
        title: desktopText({
          en: "Moss was replaced on disk",
          "zh-CN": "磁盘上的 Moss 已被替换",
          ja: "ディスク上の Moss が置き換えられました",
          ko: "디스크의 Moss가 교체되었습니다",
          de: "Moss wurde auf dem Datenträger ersetzt",
          fr: "Moss a été remplacé sur le disque",
          es: "Moss se reemplazó en el disco",
          "pt-BR": "O Moss foi substituído no disco",
          ru: "Moss на диске был заменён",
          pl: "Moss został zastąpiony na dysku",
          sv: "Moss har ersatts på disken",
        }),
        message: desktopText({
          en: "The installed Moss app changed while it was running.",
          "zh-CN": "已安装的 Moss 应用在运行期间发生了变化。",
          ja: "インストール済みの Moss アプリが実行中に変更されました。",
          ko: "설치된 Moss 앱이 실행 중에 변경되었습니다.",
          de: "Die installierte Moss-App wurde während der Ausführung verändert.",
          fr: "L’app Moss installée a été modifiée pendant son exécution.",
          es: "La app de Moss instalada cambió mientras se ejecutaba.",
          "pt-BR": "O app Moss instalado foi alterado enquanto estava em execução.",
          ru: "Установленное приложение Moss изменилось во время работы.",
          pl: "Zainstalowana aplikacja Moss zmieniła się podczas działania.",
          sv: "Den installerade Moss-appen ändrades medan den kördes.",
        }),
        detail: desktopText({
          en: "The interface keeps running from a safeguarded copy, but parts of the app loaded later can still read the replaced file. Restart now to pick up the new version safely.",
          "zh-CN":
            "界面会继续从受保护的副本运行，但稍后加载的部分仍可能读取已替换的文件。请立即重启，以安全使用新版本。",
          ja: "インターフェイスは保護されたコピーから動作し続けますが、後から読み込まれる部分は置き換えられたファイルを読む可能性があります。新しいバージョンを安全に使うため、今すぐ再起動してください。",
          ko: "인터페이스는 보호된 사본에서 계속 실행되지만, 나중에 불러오는 부분은 교체된 파일을 읽을 수 있습니다. 새 버전을 안전하게 사용하려면 지금 다시 시작하세요.",
          de: "Die Oberfläche läuft aus einer geschützten Kopie weiter, aber später geladene Teile können noch die ersetzte Datei lesen. Starte jetzt neu, um die neue Version sicher zu verwenden.",
          fr: "L’interface continue de fonctionner depuis une copie protégée, mais les parties chargées plus tard peuvent encore lire le fichier remplacé. Redémarrez maintenant pour utiliser la nouvelle version en toute sécurité.",
          es: "La interfaz sigue funcionando desde una copia protegida, pero las partes que se carguen después aún pueden leer el archivo reemplazado. Reinicia ahora para usar la nueva versión de forma segura.",
          "pt-BR":
            "A interface continua rodando a partir de uma cópia protegida, mas partes carregadas depois ainda podem ler o arquivo substituído. Reinicie agora para usar a nova versão com segurança.",
          ru: "Интерфейс продолжает работать из защищённой копии, но части, загружаемые позже, могут прочитать заменённый файл. Перезапустите приложение сейчас, чтобы безопасно перейти на новую версию.",
          pl: "Interfejs nadal działa z chronionej kopii, ale części ładowane później mogą odczytać zastąpiony plik. Uruchom ponownie teraz, aby bezpiecznie korzystać z nowej wersji.",
          sv: "Gränssnittet fortsätter att köras från en skyddad kopia, men delar som läses in senare kan fortfarande läsa den ersatta filen. Starta om nu för att använda den nya versionen på ett säkert sätt.",
        }),
        buttons: [
          desktopText({
            en: "Restart Now",
            "zh-CN": "立即重启",
            ja: "今すぐ再起動",
            ko: "지금 다시 시작",
            de: "Jetzt neu starten",
            fr: "Redémarrer maintenant",
            es: "Reiniciar ahora",
            "pt-BR": "Reiniciar agora",
            ru: "Перезапустить сейчас",
            pl: "Uruchom ponownie teraz",
            sv: "Starta om nu",
          }),
          desktopText({
            en: "Later",
            "zh-CN": "稍后",
            ja: "後で",
            ko: "나중에",
            de: "Später",
            fr: "Plus tard",
            es: "Más tarde",
            "pt-BR": "Depois",
            ru: "Позже",
            pl: "Później",
            sv: "Senare",
          }),
        ],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        bundleSwapPromptOpen = false;
        if (response === 0) {
          app.relaunch();
          requestGracefulAppQuit("bundle-swap-restart");
        }
      })
      .catch(() => {
        bundleSwapPromptOpen = false;
      });
  }, BUNDLE_SWAP_POLL_INTERVAL_MS);
  bundleSwapPollTimer.unref();
}

function clearUpdatePollTimer(): void {
  if (updateStartupTimer) {
    clearTimeout(updateStartupTimer);
    updateStartupTimer = null;
  }
  if (updatePollTimer) {
    clearInterval(updatePollTimer);
    updatePollTimer = null;
  }
}

// Starts the periodic background update check. Used by configureAutoUpdater and
// by the install watchdog recovery so polling resumes after a silent install
// failure instead of staying off until the next app restart.
function scheduleUpdatePoll(): void {
  if (updatePollTimer || automaticUpdateActivitySuppressed) {
    return;
  }
  updatePollTimer = setInterval(() => {
    void checkForUpdates("poll");
  }, AUTO_UPDATE_POLL_INTERVAL_MS);
  updatePollTimer.unref();
}

function isExplicitUpdateCheckReason(reason: string): boolean {
  return (
    reason === "menu" || reason === "renderer" || reason === UPDATE_CHECK_REASON_MIGRATION_RECOVERY
  );
}

function emitUpdateState(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || isRealtimeVoiceOverlayWindow(window)) continue;
    window.webContents.send(IPC.updateState, updateState);
  }
}

function setUpdateState(patch: Partial<DesktopUpdateState>): void {
  const previous = updateState;
  updateState = { ...updateState, ...patch };
  emitUpdateState();
  betaDiagnostics?.trackUpdateStateChange(previous, updateState);
}

function shouldEnableAutoUpdates(): boolean {
  return resolveAutoUpdateDisabledReason() === null;
}

function isAcceptableUpdateVersion(version: string | null | undefined): boolean {
  return (
    typeof version === "string" &&
    isUpdateVersionAllowedForFlavor(version, desktopFlavor) &&
    isUpdateVersionNewer(app.getVersion(), version)
  );
}

function describeRejectedUpdateVersion(version: string): string {
  if (!isUpdateVersionAllowedForFlavor(version, desktopFlavor)) {
    return `version ${version} is not on the "${desktopFlavor}" flavor's update lane`;
  }
  return `version ${version} is not newer than current ${app.getVersion()}`;
}

function getUpdaterCachePathArgs(): {
  cacheDirName: string | null;
  platform: NodeJS.Platform;
  homeDir: string;
  localAppData: string | null;
  xdgCacheHome: string | null;
} {
  return {
    cacheDirName: configuredUpdaterCacheDirName,
    platform: process.platform,
    homeDir: OS.homedir(),
    localAppData: process.env.LOCALAPPDATA ?? null,
    xdgCacheHome: process.env.XDG_CACHE_HOME ?? null,
  };
}

function getPendingUpdateCacheDir(): string | null {
  return resolveElectronUpdaterPendingCacheDir(getUpdaterCachePathArgs());
}

function clearLegacyUpdaterZipAfterVerifiedInstall(): void {
  const legacyZipPath = resolveElectronUpdaterLegacyZipPath(getUpdaterCachePathArgs());
  if (!legacyZipPath) {
    return;
  }
  try {
    FS.rmSync(legacyZipPath, { force: true });
    console.info("[desktop-updater] Cleared legacy top-level update.zip after verified install.");
  } catch (error) {
    console.warn(
      `[desktop-updater] Failed to clear legacy top-level update.zip: ${formatErrorMessage(error)}`,
    );
  }
}

function quarantineInstallMarker(reason: string): void {
  console.warn(`[desktop-updater] Discarding update install marker (${reason}).`);
  try {
    clearInstallMarker(getUpdateInstallMarkerPath());
  } catch (error) {
    console.warn(
      `[desktop-updater] Failed to delete quarantined update install marker: ${formatErrorMessage(error)}`,
    );
  }
}

function processInstallMarkerOnStartup(): void {
  const filePath = getUpdateInstallMarkerPath();
  const readResult = readInstallMarker(filePath);
  if (readResult.status === "missing") {
    return;
  }
  if (readResult.status === "invalid") {
    quarantineInstallMarker(`invalid or unreadable: ${readResult.error}`);
    return;
  }

  const marker = readResult.marker;
  const nowIso = new Date().toISOString();
  const outcome = resolveInstallMarkerOutcome(marker, app.getVersion(), nowIso);
  if (outcome === "success") {
    console.info(
      `[desktop-updater] Update to ${marker.toVersion} installed successfully (from ${marker.fromVersion})`,
    );
    try {
      clearInstallMarker(filePath);
    } catch (error) {
      console.warn(
        `[desktop-updater] Failed to clear successful update install marker: ${formatErrorMessage(error)}`,
      );
    }
    clearLegacyUpdaterZipAfterVerifiedInstall();
    return;
  }
  if (outcome === "stale" || outcome === "invalid") {
    quarantineInstallMarker(outcome);
    return;
  }

  let consecutiveFailures = marker.consecutiveFailures;
  if (outcome === "failure") {
    consecutiveFailures += 1;
    const failedMarker: UpdateInstallMarker = {
      ...marker,
      phase: "failed",
      consecutiveFailures,
      lastFailureAt: nowIso,
    };
    try {
      writeInstallMarker(filePath, failedMarker);
    } catch (error) {
      console.error(
        `[desktop-updater] Failed to persist restart install failure: ${formatErrorMessage(error)}`,
      );
    }
  }

  automaticUpdateActivitySuppressed = true;
  const message = `Moss restarted, but update ${marker.toVersion} was not installed. Try again.`;
  setUpdateState(
    reduceDesktopUpdateStateOnInstallRestartFailure(
      updateState,
      marker.toVersion,
      consecutiveFailures,
      message,
    ),
  );
  console.error(
    `[desktop-updater] UPDATE INSTALL FAILED: still running ${app.getVersion()} after attempting ${marker.toVersion}; consecutive failures=${consecutiveFailures}. Automatic update checks are suppressed until the user retries.`,
  );
  void logMacUpdateDiagnostics("startup install verification failure");
}

// electron-updater can leave a same-version ZIP in `pending` after a restart or
// a failed install attempt. Clearing it prevents stale "ready" states.
async function clearPendingUpdateCache(reason: string): Promise<void> {
  const pendingDir = getPendingUpdateCacheDir();
  if (!pendingDir || updateDownloadInFlight) {
    return;
  }
  try {
    await FS.promises.rm(pendingDir, { recursive: true, force: true });
    console.info(`[desktop-updater] Cleared pending update cache (${reason}).`);
  } catch (error) {
    console.warn(
      `[desktop-updater] Failed to clear pending update cache (${reason}): ${formatErrorMessage(error)}`,
    );
  }
}

// Terminal updater events can arrive before downloadUpdate() settles; defer cache deletion
// until the updater has released its in-flight download bookkeeping.
function clearPendingUpdateCacheWhenSafe(reason: string): void {
  pendingUpdateCacheClearQueue.request(reason, updateDownloadInFlight, (safeReason) => {
    void clearPendingUpdateCache(safeReason);
  });
}

function clearUpdateBackgroundBlurTimer(): void {
  if (updateBackgroundBlurTimer) {
    clearTimeout(updateBackgroundBlurTimer);
    updateBackgroundBlurTimer = null;
  }
}

// Fail closed if electron-updater never emits a terminal check outcome.
function clearUpdateCheckTimeoutTimer(): void {
  if (updateCheckTimeoutTimer) {
    clearTimeout(updateCheckTimeoutTimer);
    updateCheckTimeoutTimer = null;
  }
}

// A mainland user whose mirror is down needs to hear that both sources failed; the official
// source's raw error alone reads like a problem they could fix by retrying GitHub.
function describeUpdateFailure(detail: string): string {
  if (!updateFeedRouter.isFallingBack) {
    return detail;
  }
  if (isUpdateIntegrityFailure(detail)) {
    return desktopText(
      {
        en: "The domestic update source is unavailable, and the installer from the official source failed its security check, so it was discarded. ({detail})",
        "zh-CN":
          "国内更新源暂时不可用，官方更新源的安装包又没有通过安全校验，已丢弃，没有安装。（{detail}）",
        ja: "国内の更新元が利用できず、公式の更新元から取得したインストーラーもセキュリティチェックに通らなかったため、破棄しました。インストールはしていません。（{detail}）",
        ko: "국내 업데이트 소스를 사용할 수 없고 공식 소스의 설치 파일도 보안 검사를 통과하지 못해 폐기했습니다. 설치하지 않았습니다. ({detail})",
        de: "Die inländische Update-Quelle ist nicht erreichbar, und das Installationsprogramm der offiziellen Quelle hat die Sicherheitsprüfung nicht bestanden. Es wurde verworfen und nicht installiert. ({detail})",
        fr: "La source de mise à jour locale est indisponible et le programme d’installation de la source officielle n’a pas passé le contrôle de sécurité ; il a donc été supprimé sans être installé. ({detail})",
        es: "La fuente de actualizaciones nacional no está disponible y el instalador de la fuente oficial no superó la comprobación de seguridad, así que se descartó sin instalarse. ({detail})",
        "pt-BR":
          "A fonte de atualização local está indisponível e o instalador da fonte oficial não passou na verificação de segurança, por isso foi descartado sem ser instalado. ({detail})",
        ru: "Внутренний источник обновлений недоступен, а установщик из официального источника не прошёл проверку безопасности, поэтому он удалён и не установлен. ({detail})",
        pl: "Krajowe źródło aktualizacji jest niedostępne, a instalator z oficjalnego źródła nie przeszedł kontroli bezpieczeństwa, więc został odrzucony i nie zainstalowano go. ({detail})",
        sv: "Den inhemska uppdateringskällan är inte tillgänglig och installationsprogrammet från den officiella källan klarade inte säkerhetskontrollen, så det kastades utan att installeras. ({detail})",
      },
      { detail },
    );
  }
  return desktopText(
    {
      en: "The domestic update source is unavailable and the official source failed too. Check your network and try again. ({detail})",
      "zh-CN":
        "国内更新源暂时不可用，已改用官方更新源，但也没有成功。请检查网络后重试。（{detail}）",
      ja: "国内の更新元が利用できず、公式の更新元でも失敗しました。ネットワークを確認してもう一度お試しください。（{detail}）",
      ko: "국내 업데이트 소스를 사용할 수 없어 공식 소스로 전환했지만 그것도 실패했습니다. 네트워크를 확인하고 다시 시도하세요. ({detail})",
      de: "Die inländische Update-Quelle ist nicht erreichbar, und auch die offizielle Quelle ist fehlgeschlagen. Prüfe deine Netzwerkverbindung und versuche es erneut. ({detail})",
      fr: "La source de mise à jour locale est indisponible et la source officielle a également échoué. Vérifiez votre connexion réseau, puis réessayez. ({detail})",
      es: "La fuente de actualizaciones nacional no está disponible y la fuente oficial también falló. Revisa tu conexión de red y vuelve a intentarlo. ({detail})",
      "pt-BR":
        "A fonte de atualização local está indisponível e a fonte oficial também falhou. Verifique sua rede e tente novamente. ({detail})",
      ru: "Внутренний источник обновлений недоступен, и официальный источник тоже не сработал. Проверьте подключение к сети и повторите попытку. ({detail})",
      pl: "Krajowe źródło aktualizacji jest niedostępne, a oficjalne źródło również zawiodło. Sprawdź połączenie sieciowe i spróbuj ponownie. ({detail})",
      sv: "Den inhemska uppdateringskällan är inte tillgänglig och den officiella källan misslyckades också. Kontrollera nätverket och försök igen. ({detail})",
    },
    { detail },
  );
}

function armUpdateCheckTimeout(reason: string): void {
  clearUpdateCheckTimeoutTimer();
  updateCheckTimeoutTimer = setTimeout(() => {
    updateCheckTimeoutTimer = null;
    if (updateState.status !== "checking") {
      return;
    }
    updateCheckInFlight = false;
    // electron-updater may never settle its own promise, so this is also where
    // anyone awaiting the check has to be released.
    settleActiveUpdateCheck?.();
    setUpdateState(
      reduceDesktopUpdateStateOnCheckFailure(
        updateState,
        describeUpdateFailure("Timed out while checking for updates. Try again."),
        new Date().toISOString(),
      ),
    );
    console.error(`[desktop-updater] Update check timed out (${reason}).`);
  }, AUTO_UPDATE_CHECK_TIMEOUT_MS);
  updateCheckTimeoutTimer.unref();
}

function clearUpdateDownloadStallTimer(): void {
  if (updateDownloadStallTimer) {
    clearTimeout(updateDownloadStallTimer);
    updateDownloadStallTimer = null;
  }
}

function clearStalledDownloadCancellationSuppression(): void {
  stalledDownloadCancellationSuppressionsRemaining = 0;
  stalledDownloadCancellationSuppressionExpiresAtMs = 0;
}

function armStalledDownloadCancellationSuppression(): void {
  stalledDownloadCancellationSuppressionsRemaining += 1;
  stalledDownloadCancellationSuppressionExpiresAtMs =
    Date.now() + AUTO_UPDATE_STALLED_DOWNLOAD_CANCELLATION_SUPPRESSION_MS;
}

function isStalledDownloadCancellationSuppressionArmed(): boolean {
  if (stalledDownloadCancellationSuppressionsRemaining <= 0) {
    return false;
  }
  if (Date.now() <= stalledDownloadCancellationSuppressionExpiresAtMs) {
    return true;
  }
  clearStalledDownloadCancellationSuppression();
  return false;
}

function consumeStalledDownloadCancellationSuppression(): void {
  stalledDownloadCancellationSuppressionsRemaining = Math.max(
    0,
    stalledDownloadCancellationSuppressionsRemaining - 1,
  );
  if (stalledDownloadCancellationSuppressionsRemaining === 0) {
    stalledDownloadCancellationSuppressionExpiresAtMs = 0;
  }
}

/** True while an app update is being downloaded; quitting would stop it. */
function isAppUpdateDownloadInProgress(): boolean {
  return updateDownloadInFlight && updateState.status === "downloading";
}

// Bounds a silent updater download while allowing slow downloads that keep making progress.
function armUpdateDownloadStallTimer(reason: string): void {
  clearUpdateDownloadStallTimer();
  updateDownloadStallTimer = setTimeout(() => {
    updateDownloadStallTimer = null;
    if (!updateDownloadInFlight || updateState.status !== "downloading") {
      return;
    }

    const error = new Error(getDownloadStallTimeoutMessage(AUTO_UPDATE_DOWNLOAD_STALL_TIMEOUT_MS));
    console.error(`[desktop-updater] ${error.message} (${reason}).`);
    armStalledDownloadCancellationSuppression();
    rejectUpdateDownloadStall?.(error);
    updateDownloadCancellationToken?.cancel();
  }, AUTO_UPDATE_DOWNLOAD_STALL_TIMEOUT_MS);
  updateDownloadStallTimer.unref();
}

function updateDownloadStallTimerOnProgress(progress: DownloadProgressSample): void {
  if (!updateDownloadInFlight) {
    return;
  }
  if (!hasDownloadProgressAdvanced(lastUpdateDownloadProgressSample, progress)) {
    return;
  }
  lastUpdateDownloadProgressSample = {
    percent: progress.percent ?? null,
    transferred: progress.transferred ?? null,
  };
  armUpdateDownloadStallTimer(`download progress ${Math.floor(progress.percent ?? 0)}%`);
}

function isDesktopAppForegrounded(): boolean {
  return BrowserWindow.getAllWindows().some(
    (window) => !window.isDestroyed() && window.isFocused(),
  );
}

function markDesktopAppBackgrounded(): void {
  clearUpdateBackgroundBlurTimer();
  updateBackgroundBlurTimer = setTimeout(() => {
    updateBackgroundBlurTimer = null;
    if (isDesktopAppForegrounded()) {
      return;
    }
    updateBackgroundedAtMs = Date.now();
  }, 0);
}

function handleDesktopAppForegrounded(): void {
  clearUpdateBackgroundBlurTimer();
  clearUnreadNotificationBadge();
  const foregroundedAtMs = Date.now();
  const backgroundedAtMs = updateBackgroundedAtMs;
  updateBackgroundedAtMs = null;
  const shouldCheck = shouldCheckForUpdatesOnForeground({
    checkedAt: updateState.checkedAt,
    backgroundedAtMs,
    foregroundedAtMs,
    minBackgroundDurationMs: AUTO_UPDATE_FOREGROUND_RECHECK_MIN_BACKGROUND_MS,
    minIntervalMs: AUTO_UPDATE_FOREGROUND_RECHECK_MIN_INTERVAL_MS,
  });
  if (!shouldCheck) {
    return;
  }
  void checkForUpdates("foreground");
}

/**
 * Publishes the running check so a caller that needs its *outcome* — migration
 * recovery — can join it. `checkForUpdates` is a deliberate no-op while another
 * check holds the lock, and without this the caller would read the intermediate
 * "checking" state as a failed download.
 *
 * The returned finish is idempotent and only clears state it still owns, so the
 * check-timeout path can settle a stuck check without stranding a later one.
 */
function beginActiveUpdateCheck(): () => void {
  // Assigned by the executor, which runs before the constructor returns.
  let settle!: () => void;
  const check = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const finish = (): void => {
    settle();
    if (activeUpdateCheck === check) {
      activeUpdateCheck = null;
      settleActiveUpdateCheck = null;
    }
  };
  activeUpdateCheck = check;
  settleActiveUpdateCheck = finish;
  return finish;
}

async function checkForMacUpdateNotice(reason: string): Promise<void> {
  if (isQuitting || updateCheckInFlight) return;
  updateCheckInFlight = true;
  const finishCheck = beginActiveUpdateCheck();
  try {
    const result = await fetchMacUpdateNotice({
      sources:
        MOSS_DOWNLOAD_SOURCES[
          mossDownloadSourceOrder({
            lane: null,
            locale: app.getLocale(),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })
        ],
      fetch: (url, init) => net.fetch(url, { signal: init.signal }),
    });
    setUpdateState(
      applyMacUpdateNoticeResult(updateState, result, {
        acceptVersion: isAcceptableUpdateVersion,
        checkedAt: new Date().toISOString(),
      }),
    );
    console.info(
      `[desktop-updater] Update notice (${reason}): ${result.status === "found" ? result.version : result.status === "failed" ? result.message : "none published"}.`,
    );
  } finally {
    updateCheckInFlight = false;
    finishCheck();
  }
}

async function checkForUpdates(
  reason: string,
  options?: { readonly allowDuringActiveDownload?: boolean },
): Promise<void> {
  if (macUpdateNoticeOnly) {
    await checkForMacUpdateNotice(reason);
    return;
  }
  if (isQuitting || isUpdaterInstallPreparing || !updaterConfigured || updateCheckInFlight) return;
  if (
    !options?.allowDuringActiveDownload &&
    (updateDownloadInFlight || activeUpdateDownload !== null)
  ) {
    console.info(
      `[desktop-updater] Skipping update check (${reason}) while download is in flight.`,
    );
    return;
  }
  if (automaticUpdateActivitySuppressed) {
    if (!isExplicitUpdateCheckReason(reason)) {
      console.info(
        `[desktop-updater] Skipping automatic update check (${reason}) after an unverified install failure.`,
      );
      return;
    }
    automaticUpdateActivitySuppressed = false;
    console.info(
      `[desktop-updater] User requested update recovery (${reason}); automatic checks are enabled for this session.`,
    );
    scheduleUpdatePoll();
  }
  if (
    updateState.status === "checking" ||
    updateState.status === "downloading" ||
    updateState.status === "downloaded"
  ) {
    console.info(
      `[desktop-updater] Skipping update check (${reason}) while status=${updateState.status}.`,
    );
    return;
  }
  updateCheckInFlight = true;
  const finishCheck = beginActiveUpdateCheck();
  setUpdateState(reduceDesktopUpdateStateOnCheckStart(updateState, new Date().toISOString()));
  armUpdateCheckTimeout(reason);
  console.info(`[desktop-updater] Checking for updates (${reason})...`);

  try {
    await updateFeedRouter.check({
      explicit: isExplicitUpdateCheckReason(reason),
      onFallback: (failedFeed, error, nextFeed) => {
        console.warn(
          `[desktop-updater] Update feed ${describeUpdateFeed(failedFeed)} failed (${reason}), trying ${describeUpdateFeed(nextFeed)}: ${formatErrorMessage(error)}`,
        );
        // The next feed gets a full budget of its own.
        armUpdateCheckTimeout(reason);
      },
    });
  } catch (error: unknown) {
    clearUpdateCheckTimeoutTimer();
    const message = describeUpdateFailure(error instanceof Error ? error.message : String(error));
    setUpdateState(
      reduceDesktopUpdateStateOnCheckFailure(updateState, message, new Date().toISOString()),
    );
    console.error(`[desktop-updater] Failed to check for updates: ${message}`);
  } finally {
    updateCheckInFlight = false;
    finishCheck();
  }
}

async function downloadAvailableUpdate(): Promise<{
  accepted: boolean;
  completed: boolean;
}> {
  if (activeUpdateDownload !== null) {
    return activeUpdateDownload;
  }
  const task = runDownloadAvailableUpdate().finally(() => {
    if (activeUpdateDownload === task) {
      activeUpdateDownload = null;
    }
  });
  activeUpdateDownload = task;
  return task;
}

function isInstallFailureRequiringRecheck(state: DesktopUpdateState): boolean {
  return (
    state.status === "error" &&
    state.errorContext === "install" &&
    state.downloadedVersion === null &&
    state.availableVersion !== null
  );
}

async function runDownloadAvailableUpdate(): Promise<{
  accepted: boolean;
  completed: boolean;
}> {
  let retriedInstallCheck = false;
  if (updaterConfigured && isInstallFailureRequiringRecheck(updateState)) {
    retriedInstallCheck = true;
    const inFlightCheck = activeUpdateCheck;
    if (inFlightCheck !== null) {
      await inFlightCheck;
    }
    await checkForUpdates("renderer", { allowDuringActiveDownload: true });
    if (updateState.status !== "available") {
      return { accepted: true, completed: downloadedUpdateArtifact !== null };
    }
  }
  let result = await downloadAvailableUpdateFromActiveFeed();
  let mirrorFallbackAttempts = 0;
  while (result.failedOnMirror && mirrorFallbackAttempts < 3) {
    mirrorFallbackAttempts += 1;
    // Skips that mirror for a while: the check below starts at the next mirror, and reaches the
    // official feed only once every mirror has failed.
    updateFeedRouter.suspendActiveMirror();
    console.warn("[desktop-updater] Mirror download failed; retrying through the next feed.");
    const inFlightCheck = activeUpdateCheck;
    if (inFlightCheck !== null) {
      await inFlightCheck;
    }
    await checkForUpdates(UPDATE_CHECK_REASON_MIRROR_DOWNLOAD_FALLBACK, {
      allowDuringActiveDownload: true,
    });
    if (updateState.status !== "available") {
      return { accepted: true, completed: downloadedUpdateArtifact !== null };
    }
    result = await downloadAvailableUpdateFromActiveFeed();
  }
  return {
    accepted: result.accepted || retriedInstallCheck || mirrorFallbackAttempts > 0,
    completed: result.completed || downloadedUpdateArtifact !== null,
  };
}

async function downloadAvailableUpdateFromActiveFeed(): Promise<{
  accepted: boolean;
  completed: boolean;
  failedOnMirror?: boolean;
}> {
  if (!updaterConfigured || updateDownloadInFlight || updateState.status !== "available") {
    return { accepted: false, completed: false };
  }
  if (!isAcceptableUpdateVersion(updateState.availableVersion)) {
    const rejected =
      typeof updateState.availableVersion === "string"
        ? describeRejectedUpdateVersion(updateState.availableVersion)
        : "no acceptable update version recorded";
    await clearPendingUpdateCache(`staged update rejected: ${rejected}`);
    setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
    console.info(`[desktop-updater] Ignoring stale available update: ${rejected}.`);
    return { accepted: false, completed: false };
  }
  updateDownloadInFlight = true;
  downloadedUpdateArtifact = null;
  downloadedUpdateIdentityTask = null;
  setUpdateState(reduceDesktopUpdateStateOnDownloadStart(updateState));
  // Keep existing cancellation suppressions across immediate retries; the old
  // updater cancellation can arrive after a new download has already started.
  lastUpdateDownloadProgressSample = null;
  const cancellationToken = new CancellationToken();
  updateDownloadCancellationToken = cancellationToken;
  const downloadStalled = new Promise<never>((_, reject) => {
    rejectUpdateDownloadStall = reject;
  });
  armUpdateDownloadStallTimer("download start");
  console.info("[desktop-updater] Downloading update...");

  // Track electron-updater's own download promise separately from the stall race.
  // When the stall timer wins the race it cancels this promise, but the updater
  // keeps its internal download promise set until that cancellation unwinds. We
  // observe its settlement here (so a late rejection can't surface as an unhandled
  // rejection) and wait on it before releasing the in-flight flag below.
  let updaterDownloadSettled = false;
  const updaterDownloadPromise = autoUpdater.downloadUpdate(cancellationToken);
  const updaterDownloadSettledPromise = updaterDownloadPromise.then(
    () => {
      updaterDownloadSettled = true;
    },
    () => {
      updaterDownloadSettled = true;
    },
  );

  try {
    await Promise.race([updaterDownloadPromise, downloadStalled]);
    const identityTask = downloadedUpdateIdentityTask;
    if (identityTask) {
      await identityTask;
    }
    return {
      accepted: true,
      completed: downloadedUpdateArtifact !== null,
    };
  } catch (error: unknown) {
    const message = describeUpdateFailure(error instanceof Error ? error.message : String(error));
    setUpdateState(reduceDesktopUpdateStateOnDownloadFailure(updateState, message));
    console.error(
      `[desktop-updater] Failed to download update from ${describeUpdateFeed(updateFeedRouter.feed)}: ${message}`,
    );
    return {
      accepted: true,
      completed: false,
      failedOnMirror: updateFeedRouter.feed.id === "cn-mirror",
    };
  } finally {
    clearUpdateDownloadStallTimer();
    // Hold the in-flight flag until the updater download actually settles, so an
    // immediate retry can't grab the still-cancelling promise (which would reject
    // as "cancelled"). Bounded so a stuck updater promise can't wedge updates.
    if (!updaterDownloadSettled) {
      await Promise.race([
        updaterDownloadSettledPromise,
        new Promise<void>((resolve) => {
          setTimeout(resolve, AUTO_UPDATE_DOWNLOAD_SETTLE_TIMEOUT_MS).unref();
        }),
      ]);
    }
    if (updateDownloadCancellationToken === cancellationToken) {
      updateDownloadCancellationToken = null;
    }
    rejectUpdateDownloadStall = null;
    lastUpdateDownloadProgressSample = null;
    updateDownloadInFlight = false;
    const pendingCacheClearReason = pendingUpdateCacheClearQueue.consumeAfterDownload();
    if (pendingCacheClearReason) {
      await clearPendingUpdateCache(pendingCacheClearReason);
    }
  }
}

/**
 * Whether the recovery prompt can offer an in-place update.
 *
 * Deliberately permissive about the current status: the check has usually not
 * run yet at this point in startup, so "we do not know of an update" is not a
 * reason to hide the option. Only a completed check that found nothing newer
 * is, because then updating provably cannot repair anything.
 */
function canInstallUpdateFromRecovery(): boolean {
  return updaterConfigured && updateState.status !== "up-to-date";
}

/**
 * Drives check → download → install for an install whose database is wedged.
 *
 * This is the only recovery option that needs nothing from the user afterwards,
 * so it runs the whole updater sequence rather than stopping at "an update is
 * available". Resolves to a message to show in the next prompt when the update
 * could not be installed, or to null once the install handoff has started.
 */
async function installLatestUpdateForMigrationRecovery(): Promise<string | null> {
  if (!updaterConfigured) {
    return resolveAutoUpdateDisabledReason() ?? "Automatic updates are not available.";
  }

  if (updateState.status !== "downloaded") {
    const inFlightDownload = activeUpdateDownload;
    if (inFlightDownload !== null) {
      await inFlightDownload;
    }
  }

  if (updateState.status !== "downloaded") {
    // The automatic startup check is armed before this prompt appears, so one
    // may already be running. Joining it is what gets a real answer: starting a
    // second check here would return without doing anything and leave the
    // status at "checking", which reads as a download failure below.
    const inFlightCheck = activeUpdateCheck;
    if (inFlightCheck === null) {
      await checkForUpdates(UPDATE_CHECK_REASON_MIGRATION_RECOVERY);
    } else {
      await inFlightCheck;
    }
    if (updateState.status === "available") {
      await downloadAvailableUpdate();
    }
  }

  if (updateState.status === "up-to-date") {
    return `Moss ${app.getVersion()} is already the newest release, so updating cannot repair this database.`;
  }
  if (updateState.status !== "downloaded") {
    return updateState.message ?? "The update could not be downloaded.";
  }

  await installDownloadedUpdate();
  // quitAndInstall never resolves — the process exits under it. A handoff that
  // silently fails is cleared by the install watchdog instead, and waiting for
  // that verdict is what keeps a failed install from leaving a live app with
  // no window and no way back to this prompt.
  await waitForMigrationRecoveryInstallHandoff();
  if (isUpdaterQuitAndInstallInFlight) {
    return null;
  }
  return updateState.message ?? "The downloaded update could not be installed.";
}

/**
 * Waits out the install watchdog window, which is the earliest a failed handoff
 * can be known: nothing else clears `isUpdaterQuitAndInstallInFlight`, so there
 * is nothing to poll for. A successful handoff exits the process well before
 * this resolves.
 */
async function waitForMigrationRecoveryInstallHandoff(): Promise<void> {
  if (!isUpdaterQuitAndInstallInFlight) return;
  await new Promise<void>((resolve) => {
    setTimeout(resolve, AUTO_UPDATE_INSTALL_WATCHDOG_MS + 2_000).unref();
  });
}

async function runDownloadedUpdateInstall(
  preparationAttempt: UpdateInstallPreparationAttempt,
): Promise<{
  accepted: boolean;
  completed: boolean;
}> {
  const versionToInstall = updateState.downloadedVersion ?? updateState.availableVersion;
  if (!versionToInstall || !isAcceptableUpdateVersion(versionToInstall)) {
    const rejected = versionToInstall
      ? describeRejectedUpdateVersion(versionToInstall)
      : "no update version recorded";
    await clearPendingUpdateCache(`downloaded update rejected: ${rejected}`);
    setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
    console.info(`[desktop-updater] Ignoring stale downloaded update: ${rejected}.`);
    return { accepted: false, completed: false };
  }

  const artifact =
    downloadedUpdateArtifact?.version === versionToInstall
      ? downloadedUpdateArtifact.identity
      : null;
  if (!artifact || !(await verifyUpdateArtifactIdentity(artifact))) {
    downloadedUpdateArtifact = null;
    await clearPendingUpdateCache("downloaded artifact identity is missing or changed");
    const message = "The downloaded update could not be reverified. Download it again.";
    setUpdateState(reduceDesktopUpdateStateOnDownloadFailure(updateState, message));
    console.error(`[desktop-updater] Refusing install handoff: ${message}`);
    return { accepted: false, completed: false };
  }
  updateInstallPreparation.requireActive(preparationAttempt);

  const markerPath = getUpdateInstallMarkerPath();
  const existingMarkerResult = readInstallMarker(markerPath);
  const existingMarker =
    existingMarkerResult.status === "valid" &&
    existingMarkerResult.marker.toVersion === versionToInstall
      ? existingMarkerResult.marker
      : null;
  const marker = createUpdateInstallMarker({
    fromVersion: app.getVersion(),
    toVersion: versionToInstall,
    requestedAt: new Date().toISOString(),
    consecutiveFailures: existingMarker?.consecutiveFailures ?? 0,
    lastFailureAt: existingMarker?.lastFailureAt ?? null,
    artifact,
  });
  const handoffExpectation: UpdateInstallHandoffExpectation = {
    attemptId: marker.attemptId,
    artifact,
  };
  let markerWritten = false;
  let artifactInvalidated = false;
  try {
    isQuitting = true;
    clearUpdatePollTimer();
    await stopDesktopOwnedRuntimesAndBackend();
    remoteComputersManager = undefined;
    sshConnectionManager = undefined;
    await bundledMossCanvas.shutdown().catch(() => undefined);
    appSnapCaptureOverlay?.dispose();
    appSnapCaptureOverlay = null;
    disposeRealtimeVoiceOverlay();
    updateInstallPreparation.requireActive(preparationAttempt);
    await logMacUpdateDiagnostics("before install handoff");
    updateInstallPreparation.requireActive(preparationAttempt);
    if (!(await verifyUpdateArtifactIdentity(artifact))) {
      artifactInvalidated = true;
      downloadedUpdateArtifact = null;
      await clearPendingUpdateCache("downloaded artifact changed during install preparation");
      throw new Error(
        "The downloaded update changed during install preparation. Download it again.",
      );
    }
    updateInstallPreparation.requireActive(preparationAttempt);
    writeInstallMarker(markerPath, marker);
    markerWritten = true;
    if (!markInstallHandoffSync(markerPath, handoffExpectation)) {
      throw new Error("Durable update install marker changed before install handoff.");
    }
    activeUpdateInstallHandoff = handoffExpectation;
    isUpdaterQuitAndInstallInFlight = true;
    autoUpdater.quitAndInstall();
    updateInstallPreparation.requireActive(preparationAttempt);
    armInstallWatchdog();
    return { accepted: true, completed: false };
  } catch (error: unknown) {
    const message = formatErrorMessage(error);
    clearUpdaterInstallInFlightAfterError();
    const consecutiveFailures = markerWritten
      ? recordInstallMarkerFailure(new Date().toISOString(), handoffExpectation)
      : updateState.installFailureCount;
    setUpdateState({
      ...(artifactInvalidated
        ? reduceDesktopUpdateStateOnDownloadFailure(updateState, message)
        : reduceDesktopUpdateStateOnInstallFailure(updateState, message)),
      installFailureCount: consecutiveFailures,
    });
    console.error(`[desktop-updater] Failed to install update: ${message}`);
    recoverDesktopAfterUpdaterInstallFailure();
    return { accepted: true, completed: false };
  }
}

async function installDownloadedUpdate(): Promise<{
  accepted: boolean;
  completed: boolean;
}> {
  if (isQuitting || !updaterConfigured || updateState.status !== "downloaded") {
    return { accepted: false, completed: false };
  }
  const preparationAttempt = updateInstallPreparation.begin();
  if (preparationAttempt === null) {
    return { accepted: false, completed: false };
  }
  isUpdaterInstallPreparing = true;
  try {
    // A retry must not retain the last failure while the new handoff is pending.
    setUpdateState(reduceDesktopUpdateStateOnInstallStart(updateState));
    return await runDownloadedUpdateInstall(preparationAttempt);
  } finally {
    if (!isUpdaterQuitAndInstallInFlight && isUpdaterInstallPreparing) {
      clearUpdaterInstallInFlightAfterError();
      // Validation can reject a stale or changed artifact before the backend is
      // stopped and before the main install try/catch starts. A quit deferred
      // during that asynchronous validation still has to be replayed.
      replayDeferredDesktopQuitAfterUpdaterSettles();
    }
    updateInstallPreparation.release(preparationAttempt);
  }
}

async function recordDownloadedUpdateIdentity(info: UpdateDownloadedEvent): Promise<void> {
  clearUpdateDownloadStallTimer();
  if (!isAcceptableUpdateVersion(info.version)) {
    downloadedUpdateArtifact = null;
    clearPendingUpdateCacheWhenSafe(
      `downloaded update rejected: ${describeRejectedUpdateVersion(info.version)}`,
    );
    setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
    console.info(
      `[desktop-updater] Ignoring downloaded update: ${describeRejectedUpdateVersion(info.version)}.`,
    );
    return;
  }

  try {
    const identity = await fingerprintUpdateArtifact(info.downloadedFile);
    if (!isAcceptableUpdateVersion(info.version)) {
      downloadedUpdateArtifact = null;
      clearPendingUpdateCacheWhenSafe(
        `downloaded update rejected after fingerprinting: ${describeRejectedUpdateVersion(info.version)}`,
      );
      setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
      return;
    }
    downloadedUpdateArtifact = { version: info.version, identity };
    setUpdateState(reduceDesktopUpdateStateOnDownloadComplete(updateState, info.version));
    console.info(
      `[desktop-updater] Update downloaded and fingerprinted: ${info.version} (${identity.size} bytes, sha512=${identity.sha512.slice(0, 16)}…).`,
    );
  } catch (error) {
    downloadedUpdateArtifact = null;
    clearPendingUpdateCacheWhenSafe("downloaded artifact fingerprint failed");
    const message = `The downloaded update could not be verified: ${formatErrorMessage(error)}`;
    setUpdateState(reduceDesktopUpdateStateOnDownloadFailure(updateState, message));
    console.error(`[desktop-updater] ${message}`);
  }
}

function configureAutoUpdater(): void {
  const appUpdateYml = readAppUpdateYml();
  configuredUpdaterCacheDirName = resolveElectronUpdaterCacheDirName(appUpdateYml, app.getName());
  const githubUpdateSource = resolveGitHubUpdateSource(appUpdateYml);
  const releaseUrl =
    githubUpdateSource === null ? null : buildGitHubReleasesPageUrl(githubUpdateSource);
  officialUpdateReleaseUrl = releaseUrl;
  const enabled = shouldEnableAutoUpdates();
  setUpdateState({
    ...createInitialDesktopUpdateState(
      app.getVersion(),
      desktopRuntimeInfo,
      desktopFlavor === "development" ? "production" : desktopFlavor,
    ),
    enabled,
    status: enabled ? "idle" : "disabled",
    releaseUrl,
  });
  processInstallMarkerOnStartup();
  if (!enabled) {
    configuredUpdaterCacheDirName = null;
    return;
  }
  if (
    resolveDesktopUpdateDelivery({
      platform: process.platform,
      isPackaged: app.isPackaged,
      readTeamId: ownAppTeamId,
    }) === "manual-download"
  ) {
    // Squirrel.Mac would refuse any other build after the whole zip was downloaded, so
    // electron-updater is never asked: new versions are announced with the download page.
    macUpdateNoticeOnly = true;
    configuredUpdaterCacheDirName = null;
    setUpdateState({ manualDownloadUrl: MOSS_DOWNLOAD_PAGE_URL });
    console.info(
      "[desktop-updater] This Mac build has no Developer ID signature; new versions link to the download page.",
    );
    scheduleStartupUpdateChecks();
    return;
  }
  updaterConfigured = true;
  hardenElectronUpdater(
    { BaseUpdater },
    autoUpdater,
    process.platform,
    app.isPackaged ? resolveEmbeddedWindowsPublisherSubjects() : null,
  );

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  // The dedicated channel keeps the permanent compatibility release on the
  // default feed while Moss versions advance independently.
  autoUpdater.channel = desktopUpdateChannel(desktopFlavor);
  autoUpdater.allowPrerelease = DESKTOP_UPDATE_ALLOW_PRERELEASE;
  autoUpdater.allowDowngrade = false;
  // Match electron-updater's native GitHub provider path; the packaged
  // app-update.yml owns the official feed, and generic feeds stay mock-only. The
  // one other production feed is the signed domestic mirror (updateFeedRouter).
  // macOS release builds repack and validate the Squirrel update zip, then omit
  // the stale zip blockmap so ShipIt always installs the exact signed payload.
  autoUpdater.disableDifferentialDownload =
    process.platform === "darwin" || isArm64HostRunningIntelBuild(desktopRuntimeInfo);
  // electron-updater has no working idle timeout on macOS (its socket timeout is
  // wired to a `socket` event Electron's net.request never emits) and never
  // resumes from a byte offset, so a stalled CDN transfer hangs for minutes
  // until TCP recovers on its own. installResumableUpdateDownloader replaces the
  // download transfer with a stall-aware, resumable one and installs a real idle
  // timeout, so an intermittent stall becomes a brief reconnect-and-resume
  // instead of a multi-minute freeze. Independent of the zip-validation fix.
  if (!installResumableUpdateDownloader(autoUpdater as unknown as ResumableDownloaderTarget)) {
    console.warn(
      "[desktop-updater] Could not install resumable update downloader; falling back to default transfer.",
    );
  }
  let lastLoggedDownloadMilestone = -1;

  if (isArm64HostRunningIntelBuild(desktopRuntimeInfo)) {
    console.info(
      "[desktop-updater] Apple Silicon host detected while running Intel build; updates will switch to arm64 packages.",
    );
  }

  autoUpdater.on("checking-for-update", () => {
    console.info("[desktop-updater] Looking for updates...");
  });
  autoUpdater.on("update-available", (info) => {
    clearUpdateCheckTimeoutTimer();
    downloadedUpdateArtifact = null;
    if (!isAcceptableUpdateVersion(info.version)) {
      void clearPendingUpdateCache(
        `available update rejected: ${describeRejectedUpdateVersion(info.version)}`,
      );
      setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
      lastLoggedDownloadMilestone = -1;
      console.info(
        `[desktop-updater] Ignoring available update: ${describeRejectedUpdateVersion(info.version)}.`,
      );
      return;
    }
    const activeFeed = updateFeedRouter.feed;
    setUpdateState({
      ...reduceDesktopUpdateStateOnUpdateAvailable(
        updateState,
        info.version,
        new Date().toISOString(),
      ),
      releaseUrl:
        activeFeed.id === "cn-mirror"
          ? (resolveMirrorManualDownloadUrl(activeFeed.mirror, info.files) ??
            officialUpdateReleaseUrl)
          : officialUpdateReleaseUrl,
    });
    lastLoggedDownloadMilestone = -1;
    console.info(
      `[desktop-updater] Update available from ${describeUpdateFeed(activeFeed)}: ${info.version} (waiting for user to start download)`,
    );
  });
  autoUpdater.on("update-not-available", () => {
    clearUpdateCheckTimeoutTimer();
    downloadedUpdateArtifact = null;
    void clearPendingUpdateCache("no newer update available");
    setUpdateState(reduceDesktopUpdateStateOnNoUpdate(updateState, new Date().toISOString()));
    lastLoggedDownloadMilestone = -1;
    console.info("[desktop-updater] No updates available.");
  });
  autoUpdater.on("error", (error) => {
    clearUpdateCheckTimeoutTimer();
    const message = formatErrorMessage(error);
    const errorContext = resolveUpdaterErrorContext();
    if (
      isExpectedStalledDownloadCancellationError({
        suppressionArmed: isStalledDownloadCancellationSuppressionArmed(),
        errorContext,
        message,
      })
    ) {
      consumeStalledDownloadCancellationSuppression();
      console.warn("[desktop-updater] Ignored expected cancellation after stalled download.");
      return;
    }
    const failedHandoff = activeUpdateInstallHandoff;
    const installPreparationPending = clearUpdaterInstallInFlightAfterError({
      preservePendingPreparation: true,
    });
    if (errorContext === "download") {
      downloadedUpdateArtifact = null;
    }
    const installFailureCount =
      errorContext === "install"
        ? recordInstallMarkerFailure(new Date().toISOString(), failedHandoff)
        : updateState.installFailureCount;
    if (!updateCheckInFlight && !updateDownloadInFlight) {
      setUpdateState({
        status: "error",
        message,
        checkedAt: new Date().toISOString(),
        downloadPercent: null,
        errorContext,
        canRetry: updateState.availableVersion !== null || updateState.downloadedVersion !== null,
        installFailureCount,
      });
    }
    console.error(`[desktop-updater] Updater error: ${message}`);
    if (errorContext === "install" && !installPreparationPending) {
      recoverDesktopAfterUpdaterInstallFailure();
    }
  });
  autoUpdater.on("download-progress", (progress) => {
    const percent = Math.floor(progress.percent);
    updateDownloadStallTimerOnProgress(progress);
    if (
      shouldBroadcastDownloadProgress(updateState, progress.percent) ||
      updateState.message !== null
    ) {
      setUpdateState(reduceDesktopUpdateStateOnDownloadProgress(updateState, progress.percent));
    }
    const milestone = percent - (percent % 10);
    if (milestone > lastLoggedDownloadMilestone) {
      lastLoggedDownloadMilestone = milestone;
      console.info(`[desktop-updater] Download progress: ${percent}%`);
    }
  });
  autoUpdater.on("update-downloaded", (info) => {
    const task = recordDownloadedUpdateIdentity(info);
    downloadedUpdateIdentityTask = task;
    const clearTask = () => {
      if (downloadedUpdateIdentityTask === task) downloadedUpdateIdentityTask = null;
    };
    void task.then(clearTask, clearTask);
  });

  scheduleStartupUpdateChecks();
}

function scheduleStartupUpdateChecks(): void {
  clearUpdatePollTimer();

  if (automaticUpdateActivitySuppressed) {
    console.info(
      "[desktop-updater] Startup and periodic update checks suppressed after failed install verification.",
    );
    return;
  }

  updateStartupTimer = setTimeout(() => {
    updateStartupTimer = null;
    void checkForUpdates("startup");
  }, AUTO_UPDATE_STARTUP_DELAY_MS);
  updateStartupTimer.unref();

  scheduleUpdatePoll();
}

function backendCompileCacheDir(): string {
  return resolveBackendCompileCacheDir(STATE_DIR, app.getVersion());
}

// Builds process-local Node args so provider/tool children do not inherit Moss's heap guard.
function backendNodeArgs(): string[] {
  const configuredMaxOldSpaceMb =
    BACKEND_MAX_OLD_SPACE_ENV_KEYS.map((key) => process.env[key]).find(
      (value) => value !== undefined && value.trim().length > 0,
    ) ?? null;
  return resolveBackendNodeArgs({
    configuredMaxOldSpaceMb,
    existingNodeOptions: process.env.NODE_OPTIONS,
    totalMemoryBytes: OS.totalmem(),
  });
}

let bundledCodexBackendEnvCache: NodeJS.ProcessEnv | null = null;
let productionPublicConfigLoaded = false;
let productionPublicConfigCache: MossProductionPublicConfig | null = null;

/**
 * Dev convenience: packaged builds read the bundled resource, while source-tree
 * dev launches pick up the repo-root config when it exists, so account flows
 * (phone OTP / Google OAuth / managed cloud routing) stay testable without
 * hand-exporting the env projection. Missing file keeps cloud auth disabled.
 */
function resolveDevProductionPublicConfigPath(): string | null {
  if (app.isPackaged) return null;
  const candidate = Path.resolve(__dirname, "../../..", MOSS_PRODUCTION_PUBLIC_CONFIG_FILE);
  return FS.existsSync(candidate) ? candidate : null;
}

function desktopProductionPublicConfig(): MossProductionPublicConfig | null {
  if (productionPublicConfigLoaded) {
    return productionPublicConfigCache;
  }
  productionPublicConfigLoaded = true;
  const devResourcePath = resolveDevProductionPublicConfigPath();
  productionPublicConfigCache = loadMossProductionPublicConfig({
    isPackaged: app.isPackaged || devResourcePath !== null,
    resourcePath: app.isPackaged
      ? resolveResourcePath(MOSS_PRODUCTION_PUBLIC_CONFIG_FILE)
      : devResourcePath,
  });
  return productionPublicConfigCache;
}

// A `download` build ships the Codex and Claude Code runtimes as archives Moss fetches after
// install (agentRuntimeDownloads.ts); a bundled build carries them in resources/ as before.
let agentRuntimeDownloads: AgentRuntimeDownloads | null = null;
let agentRuntimeStates: ReadonlyArray<AgentRuntimeDownloadState> = [];
const AGENT_RUNTIME_PATH_ENV_KEYS: Readonly<Record<string, string>> = {
  codex: MOSS_BUNDLED_CODEX_PATH_ENV_KEY,
  claude: MOSS_BUNDLED_CLAUDE_PATH_ENV_KEY,
};

/** Test kits point downloads at a local mirror; everyone else uses Moss's own sources. */
function agentRuntimeSourceBases(): ReadonlyArray<string> {
  const override = process.env.MOSS_RUNTIME_SOURCE_BASES?.trim();
  if (override)
    return override
      .split(",")
      .map((base) => base.trim())
      .filter(Boolean);
  return MOSS_DOWNLOAD_SOURCES[
    mossDownloadSourceOrder({
      lane: null,
      locale: app.getLocale(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    })
  ];
}

function emitAgentRuntimeStates(states: ReadonlyArray<AgentRuntimeDownloadState>): void {
  agentRuntimeStates = states;
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || isRealtimeVoiceOverlayWindow(window)) continue;
    window.webContents.send(IPC.agentRuntimes.state, states);
  }
}

async function startAgentRuntimeDownloads(): Promise<void> {
  if (!app.isPackaged) return;
  const pins = await loadAgentRuntimePins({
    appPath: app.getAppPath(),
    platform: process.platform,
    arch: process.arch,
  });
  if (!pins) return;
  writeDesktopLogHeader(
    `agent runtimes: download build, ${pins.map((pin) => `${pin.name} ${pin.version}`).join(", ")}`,
  );
  agentRuntimeDownloads = createAgentRuntimeDownloads({
    pins,
    storeRoot: defaultAgentRuntimeStoreRoot({
      env: process.env,
      platform: process.platform,
      homeDir: OS.homedir(),
    }),
    sourceBases: agentRuntimeSourceBases,
    // Electron's network stack: the system proxy, PAC files and certificates apply, as in Chrome.
    fetch: (url, init) => net.fetch(url, { headers: init.headers, signal: init.signal }),
    onChange: emitAgentRuntimeStates,
    onReady: (name, executablePath) => {
      writeDesktopLogHeader(`agent runtimes: ${name} ready`);
      refreshDesktopVoiceEnvironment();
      void notifyBackendAgentRuntimeReady({
        backendHttpUrl: () => (backendProcess ? backendHttpUrl : ""),
        shutdownToken: DESKTOP_BACKEND_SHUTDOWN_TOKEN,
        ready: [{ name, executablePath }],
        onError: (message) => safeConsoleError(`[desktop] ${message}`),
      });
    },
    onReport: (report) => {
      writeDesktopLogHeader(
        `agent runtimes: ${report.name} ${report.outcome} in ${report.durationMs} ms (source ${report.download?.sourceIndex ?? -1}, ${report.download?.switches ?? 0} switches, ${report.download?.retries ?? 0} retries)`,
      );
      betaDiagnostics?.trackAgentRuntimeFetch(report);
    },
    log: (message) => safeConsoleError(`[desktop] ${message}`),
  });
  powerMonitor.on("resume", () => agentRuntimeDownloads?.retry());
  await agentRuntimeDownloads.start();
}

/**
 * The environment desktop voice transcription resolves Codex from. It is read on every call, so a
 * runtime that finishes downloading is used from then on.
 */
let desktopVoiceEnvironmentCache: NodeJS.ProcessEnv | null = null;
function desktopVoiceEnvironment(): NodeJS.ProcessEnv {
  desktopVoiceEnvironmentCache ??= {
    ...process.env,
    ...(agentRuntimeDownloads ? agentRuntimeBackendEnv() : bundledCodexBackendEnv()),
  };
  return desktopVoiceEnvironmentCache;
}
function refreshDesktopVoiceEnvironment(): void {
  if (!desktopVoiceEnvironmentCache || !agentRuntimeDownloads) return;
  delete desktopVoiceEnvironmentCache[MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY];
  Object.assign(desktopVoiceEnvironmentCache, agentRuntimeBackendEnv());
}

/** In a `download` build: the runtimes installed so far, and the rest marked as being prepared. */
function agentRuntimeBackendEnv(): NodeJS.ProcessEnv {
  if (!agentRuntimeDownloads) return {};
  const ready = agentRuntimeDownloads.readyPaths();
  const env: NodeJS.ProcessEnv = {};
  for (const [name, executablePath] of ready) {
    const key = AGENT_RUNTIME_PATH_ENV_KEYS[name];
    if (key) env[key] = executablePath;
  }
  const pending = agentRuntimeStates
    .map((state) => state.name)
    .filter((name) => !ready.has(name) && AGENT_RUNTIME_PATH_ENV_KEYS[name]);
  if (pending.length > 0) env[MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY] = pending.join(",");
  return env;
}

function bundledCodexBackendEnv(): NodeJS.ProcessEnv {
  if (!app.isPackaged) return {};
  if (bundledCodexBackendEnvCache) return bundledCodexBackendEnvCache;

  const resolution = resolveBundledCodexBinary({
    resourcesPath: process.resourcesPath,
    platform: process.platform,
    arch: process.arch,
  });
  if (!resolution.ok) {
    safeConsoleError(`[desktop] ${resolution.message}`);
  }

  bundledCodexBackendEnvCache = toBundledCodexBackendEnv(resolution);
  return bundledCodexBackendEnvCache;
}
let cuaDriverHost: CuaDriverHost | undefined;
let disposeComputerDesktopLifecycle: (() => void) | undefined;
let cuaHostEndpoint: string | undefined;
let escapeKillSwitchMonitor: EscapeKillSwitchMonitor | undefined;
let audioLevelMonitor: AudioLevelMonitor | undefined;
// Renderers currently subscribed to audio levels, keyed by webContents id.
const audioLevelSubscribers = new Map<
  number,
  { readonly contents: Electron.WebContents; readonly release: () => void }
>();
let linuxEscapeKillSwitchMonitor: LinuxEscapeKillSwitchMonitor | undefined;
let computerFrameTap: ComputerFrameTap | undefined;
// Main-window renderers whose preview currently wants tap frames, keyed by
// webContents id. The native capture helper runs only while this is non-empty.
const computerPreviewSubscribers = new Map<number, () => void>();

function syncComputerFrameTapDemand(): void {
  computerFrameTap?.setSubscribed(computerPreviewSubscribers.size > 0);
}

function stopComputerInputFromEscape(): void {
  // Native interruption owns the drain. The backend notice only relays the
  // interrupted state; a slow provider must not delay the local stop.
  if (!cuaDriverHost?.emergencyStopInput()) return;
  notifyBackendComputerEmergencyStop({
    backendHttpUrl,
    shutdownToken: DESKTOP_BACKEND_SHUTDOWN_TOKEN,
    onError: (message) => safeConsoleError(`[desktop] ${message}`),
  });
}

async function attachCuaHost(host: CuaDriverHost): Promise<void> {
  cuaHostEndpoint = await host.listen();
  cuaDriverHost = host;
  disposeComputerDesktopLifecycle = registerComputerDesktopLifecycle(powerMonitor, host, (error) =>
    safeConsoleError("[desktop] computer input pause failed", error),
  );
  // If Windows AppSnap was enabled before the CUA host came online, reconcile
  // right away so the global shortcut registers and the driver pre-warms.
  if (process.platform === "win32") {
    void appSnapManager?.refreshState().catch(() => undefined);
  }
}

async function startCuaHost(): Promise<void> {
  if (cuaDriverHost) return;
  if (process.platform === "linux") {
    linuxEscapeKillSwitchMonitor ??= new LinuxEscapeKillSwitchMonitor({
      shortcutRegistry: globalShortcut,
      sessionType: linuxEscapeSession(
        app.commandLine.getSwitchValue("ozone-platform") ||
          app.commandLine.getSwitchValue("ozone-platform-hint") ||
          process.env.ELECTRON_OZONE_PLATFORM_HINT,
      ),
      onEscape: stopComputerInputFromEscape,
      onStateChange: (state) => cuaDriverHost?.inputMonitorStateChanged(state),
      onError: (message) => safeConsoleError(`[desktop] Escape monitor: ${message}`),
    });
    await attachCuaHost(
      createLinuxCuaDriverHost({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appRoot: resolveAppRoot(),
        bundleId: desktopIdentity.bundleId,
        capability: DESKTOP_BROWSER_HOST_CAPABILITY,
        inputMonitor: linuxEscapeKillSwitchMonitor,
        ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((metric) => metric.pid)]),
      }),
    );
    return;
  }

  // Windows uses the same upstream Cua Driver host as the standalone
  // deployment path. It must be started before the backend so the server can
  // route computer.getStatus/getState and input calls through the private
  // named pipe. There is no macOS TCC helper, frame tap, or Escape listener
  // on Windows; the driver's own UIA/display integration reports its native
  // readiness through check_permissions.
  if (process.platform === "win32") {
    const host = new CuaDriverHost({
      binaryPath: app.isPackaged
        ? Path.join(process.resourcesPath, "cua-driver", "cua-driver.exe")
        : Path.join(resolveAppRoot(), "apps/desktop/resources/cua-driver/cua-driver.exe"),
      isPackaged: app.isPackaged,
      bundleId: desktopIdentity.bundleId,
      capability: DESKTOP_BROWSER_HOST_CAPABILITY,
      nativeRevision: null,
      // Computer use must never bind the app hosting it: the integrated
      // browser's webviews live in this app's own renderer pids.
      ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)]),
      // No physical-input listener on Windows: the idle clock keeps foreground
      // input out of a window someone is typing in.
      systemIdleSeconds: () => powerMonitor.getSystemIdleTime(),
      cursorStyle: () => readAgentCursorPreference(AGENT_CURSOR_PREFERENCE_PATH),
      // Windows permissions are owned by the Cua Driver/OS. The upstream
      // check_permissions call is intentionally allowed through; setup cannot
      // open a macOS privacy pane and therefore reports a precise remediation.
      setup: async () => {
        throw new Error(
          "Allow Moss the UI Automation and screen access Windows asks for, then refresh.",
        );
      },
      normalizeOverview: (result) => {
        const image = result.content?.find((part) => part.type === "image" && part.data);
        if (!image?.data) return result;
        const native = nativeImage.createFromBuffer(Buffer.from(image.data, "base64"));
        const size = native.getSize();
        if (Math.max(size.width, size.height) <= MODEL_SCREEN_IMAGE_MAX_DIMENSION) return result;
        const ratio = MODEL_SCREEN_IMAGE_MAX_DIMENSION / Math.max(size.width, size.height);
        const scaled = native.resize({
          width: Math.round(size.width * ratio),
          height: Math.round(size.height * ratio),
          quality: "best",
        });
        image.data = scaled.toPNG().toString("base64");
        return result;
      },
    });
    await attachCuaHost(host);
    return;
  }

  // There is no safe host implementation for an unknown Electron platform.
  if (process.platform !== "darwin") return;

  const frameTap = new ComputerFrameTap({
    helperPath: resolveAppSnapHelperPath(),
    send: (channel, frame) => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send(channel, frame);
      }
    },
    onError: (error) => safeConsoleError("[desktop] computer frame tap failed", error),
  });
  computerFrameTap = frameTap;
  syncComputerFrameTapDemand();
  const host = new CuaDriverHost({
    onInputMonitorArmedChange: (armed) => escapeKillSwitchMonitor?.setArmed(armed),
    inputMonitorState: () =>
      escapeKillSwitchMonitor?.state ?? { ready: false, error: "input_monitor_starting" },
    activateInputMonitor: async () => {
      await escapeKillSwitchMonitor?.activate();
    },
    binaryPath: app.isPackaged
      ? Path.join(process.resourcesPath, "cua-driver", "cua-driver")
      : Path.join(resolveAppRoot(), "apps/desktop/resources/cua-driver/cua-driver"),
    isPackaged: app.isPackaged,
    bundleId: desktopIdentity.bundleId,
    capability: DESKTOP_BROWSER_HOST_CAPABILITY,
    // Computer use must never bind the app hosting it: the integrated
    // browser's webviews live in this app's own renderer pids.
    ownPids: () => new Set([process.pid, ...app.getAppMetrics().map((m) => m.pid)]),
    systemIdleSeconds: () => powerMonitor.getSystemIdleTime(),
    // Stock by default: a missing preference file reads as null and the host
    // sends no style call at all.
    cursorStyle: () => readAgentCursorPreference(AGENT_CURSOR_PREFERENCE_PATH),
    checkPermissions: async (options) => {
      // The AppSnap manager owns the shared native permission helper; lazily
      // starting it here keeps the CUA host working even when AppSnap itself is
      // still disabled.
      initializeDesktopAppSnap();
      const state = await appSnapManager!.refreshState(COMPUTER_PERMISSION_KINDS, {
        force: options?.force === true,
      });
      if (
        state.status === "error" &&
        (state.accessibilityPermission === "unknown" ||
          state.inputMonitoringPermission === "unknown" ||
          state.screenRecordingPermission === "unknown")
      ) {
        throw new Error(state.message ?? "The native helper could not verify macOS permissions.");
      }
      if (
        host.isInputMonitorRequested &&
        state.inputMonitoringPermission === "granted" &&
        escapeKillSwitchMonitor?.state.error === "input-monitoring-required"
      ) {
        await escapeKillSwitchMonitor.activate(true);
      }
      return {
        accessibility: state.accessibilityPermission === "granted",
        inputMonitoring: state.inputMonitoringPermission === "granted",
        screenRecording: state.screenRecordingPermission === "granted",
      };
    },
    setup: async () => {
      initializeDesktopAppSnap();
      await appSnapManager!.startPermissionSetup(COMPUTER_PERMISSION_KINDS);
    },
    releaseHeldInput: async () => {
      // Same lazily-started shared helper as the permission checks: the AppSnap
      // binary posts the releases, and it exists whether or not AppSnap itself
      // is enabled.
      initializeDesktopAppSnap();
      await appSnapManager!.releaseHeldInput();
    },
    frameTap,
    // The masked-activation shield host: same AppSnap helper binary, its own
    // long-lived process, lazily spawned on the first engage. Always wired —
    // the server decides per call whether the armed flag + per-app opt-in
    // name a masked activation, and a missing surface must fail closed there
    // rather than degrade to an unmasked raise.
    shield: new ComputerShield({
      helperPath: resolveAppSnapHelperPath(),
      onError: (error) => safeConsoleError("[desktop] computer shield failed", error),
    }),
    normalizeOverview: (result) => {
      const image = result.content?.find((part) => part.type === "image" && part.data);
      if (!image?.data) return result;
      const native = nativeImage.createFromBuffer(Buffer.from(image.data, "base64"));
      const size = native.getSize();
      if (Math.max(size.width, size.height) <= MODEL_SCREEN_IMAGE_MAX_DIMENSION) return result;
      const ratio = MODEL_SCREEN_IMAGE_MAX_DIMENSION / Math.max(size.width, size.height);
      const scaled = native.resize({
        width: Math.round(size.width * ratio),
        height: Math.round(size.height * ratio),
        quality: "best",
      });
      image.data = scaled.toPNG().toString("base64");
      return result;
    },
  });
  await attachCuaHost(host);
  // The physical Escape kill switch lives in a dedicated helper process: its
  // listen-only event tap can report a hardware Escape even while Electron's
  // main process is busy. Readiness is exposed through Computer status and
  // gates input until Input Monitoring and the listener are both healthy.
  if (!escapeKillSwitchMonitor) {
    escapeKillSwitchMonitor = new EscapeKillSwitchMonitor({
      helperPath: resolveAppSnapHelperPath(),
      onPhysicalInput: (event) => {
        cuaDriverHost?.physicalInput(event);
      },
      onStateChange: (state) => cuaDriverHost?.inputMonitorStateChanged(state),
      onEscape: stopComputerInputFromEscape,
      onError: (message) => safeConsoleError(`[desktop] Escape monitor: ${message}`),
    });
  }
}

function backendEnv(): NodeJS.ProcessEnv {
  const servedStaticRoot = resolveServedStaticRoot();
  const migrationSourceDigest = embeddedDesktopMigrationRuntimeSourceDigest();
  const migrationDivergenceConsent = migrationConsentHandoff.take();
  // A download build ships no Claude in resources/: resolving it there is a fatal startup error.
  const bundledClaudePath = agentRuntimeDownloads
    ? undefined
    : resolveBundledClaudeBinary({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
      });
  const productionPublicConfig = desktopProductionPublicConfig();
  const commitHash = resolveBackendCommitHash();
  const env = resolveBrowserHostPipeBackendEnv(
    mergeMossProductionPublicConfigIntoEnv(
      {
        ...windowsJobLauncherBackendEnv({
          inheritedEnv: canonicalFilesystemHelperBackendEnv({
            inheritedEnv: process.env,
            platform: process.platform,
            isPackaged: app.isPackaged,
            resourcesPath: process.resourcesPath,
            desktopMainDirname: __dirname,
          }),
          platform: process.platform,
          isPackaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          desktopMainDirname: __dirname,
        }),
        // Keep HTTP static assets on the same swap-immune snapshot as the
        // desktop protocol so an in-place update cannot split versions.
        ...(servedStaticRoot?.snapshotted ? { MOSS_STATIC_DIR: servedStaticRoot.dir } : {}),
        ...(app.isPackaged
          ? { [DEVICE_HELPER_SOURCE_DIR_ENV]: Path.join(process.resourcesPath, "device-helper") }
          : {}),
        ...(migrationSourceDigest
          ? { [MIGRATION_RUNTIME_SOURCE_DIGEST_ENV]: migrationSourceDigest }
          : {}),
        ...(migrationDivergenceConsent
          ? { [MIGRATION_DIVERGENCE_CONSENT_ENV]: migrationDivergenceConsent }
          : {}),
        MOSS_MODE: "desktop",
        MOSS_DESKTOP_VERSION: app.getVersion(),
        ...(commitHash ? { MOSS_COMMIT_HASH: commitHash } : {}),
        MOSS_NO_BROWSER: "1",
        MOSS_PORT: String(backendPort),
        ...phoneAccessBackendEnv(phoneAccessResolution.endpoint),
        MOSS_HOME: BASE_DIR,
        MOSS_AUTH_TOKEN: backendAuthToken,
        MOSS_HOOLA_CANVAS_BRIDGE_TOKEN: hoolaCanvasBridgeToken,
        MOSS_DESKTOP_SHUTDOWN_TOKEN: DESKTOP_BACKEND_SHUTDOWN_TOKEN,
        MOSS_APPSNAP_HELPER_PATH: resolveAppSnapHelperPath(),
        ...(agentRuntimeDownloads
          ? agentRuntimeBackendEnv()
          : {
              ...(bundledClaudePath
                ? { [MOSS_BUNDLED_CLAUDE_PATH_ENV_KEY]: bundledClaudePath }
                : {}),
              ...bundledCodexBackendEnv(),
            }),
        ...DESKTOP_SENTRY_BACKEND_ENV,
        [MOSS_ERROR_REPORTS_ENABLED_ENV]: desktopErrorReportsEnabled() ? "1" : "0",
        ...(cuaHostEndpoint ? { [CUA_HOST_SOCKET_ENV]: cuaHostEndpoint } : {}),
        [MOSS_DESKTOP_BUNDLE_ID_ENV]: desktopIdentity.bundleId,
      },
      productionPublicConfig,
      { isPackaged: app.isPackaged },
    ),
    browserHostPipeServer ? MOSS_BROWSER_HOST_PIPE_PATH : null,
    browserHostPipeServer ? DESKTOP_BROWSER_HOST_CAPABILITY_FD : null,
  );

  if (!isDevelopment || env.VITE_DEV_SERVER_URL?.trim().length === 0) {
    delete env.VITE_DEV_SERVER_URL;
  }

  // Mark the child only when the desktop probe really hydrated PATH. A failed
  // desktop probe must still allow the backend to recover independently.
  return withBackendEnvProxyOptIn(
    applyShellEnvironmentHydrationMarker(env, shellEnvironmentSync.pathHydrated),
  );
}

function removeHoolaCanvasBridgeDescriptor(): void {
  try {
    FS.unlinkSync(HOOLA_CANVAS_BRIDGE_DESCRIPTOR_PATH);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "ENOENT") {
      console.warn("[desktop] Failed to remove Hoola canvas bridge descriptor");
    }
  }
}

function publishHoolaCanvasBridgeDescriptor(): void {
  if (
    !Number.isInteger(backendPort) ||
    backendPort < 1 ||
    backendPort > 65_535 ||
    !/^[A-Za-z0-9_-]{32,256}$/u.test(hoolaCanvasBridgeToken)
  ) {
    throw new Error("Hoola canvas bridge endpoint is not ready.");
  }
  FS.mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
  const temporaryPath = `${HOOLA_CANVAS_BRIDGE_DESCRIPTOR_PATH}.${process.pid}.tmp`;
  const issuedAt = Date.now();
  const descriptor = {
    version: 1,
    pid: process.pid,
    port: backendPort,
    baseUrl: `http://127.0.0.1:${backendPort}/hoola-canvas-bridge`,
    // Canvas account/session calls use Moss' canonical native WebSocket RPC.
    // Keep this in the private descriptor so a separate Moss Canvas window can
    // reuse the already logged-in Moss process without a second account or a
    // Hoola web fallback. The bearer never reaches a renderer.
    wsUrl: backendWsUrl,
    token: hoolaCanvasBridgeToken,
    issuedAt,
    expiresAt: issuedAt + 12 * 60 * 60_000,
  };
  try {
    FS.writeFileSync(temporaryPath, `${JSON.stringify(descriptor)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    FS.chmodSync(temporaryPath, 0o600);
    FS.renameSync(temporaryPath, HOOLA_CANVAS_BRIDGE_DESCRIPTOR_PATH);
  } catch (error) {
    try {
      FS.unlinkSync(temporaryPath);
    } catch {
      // The atomic temp was never created or was already renamed.
    }
    throw error;
  }
}

function scheduleBackendRestart(reason: string): void {
  const response = backendSupervision.respondToStartFailure({
    quitting: isQuitting,
    restartPending: restartTimer !== null,
    migrationRecoveryMarkerPresent: isDesktopMigrationRecoveryPending(),
  });

  switch (response.kind) {
    case "ignore":
      return;
    case "recover-migration":
      // The marker is written mid-session by the migration that just killed the
      // backend, so bootstrap's one-shot check never saw it. Recovery owns the
      // process from here; respawning would only repeat the failed migration.
      writeDesktopLogHeader(
        `migration recovery marker detected after backend failure reason=${sanitizeLogValue(reason)}`,
      );
      safeConsoleError(
        `[desktop] backend failed with a pending migration recovery (${reason}); opening recovery`,
      );
      void runMidSessionMigrationRecovery(reason);
      return;
    case "give-up":
      writeDesktopLogHeader(
        `backend supervision gave up failures=${response.failures} reason=${sanitizeLogValue(reason)} lastError=${backendExitLogDetail(lastBackendFailureDetail ?? "") || "none"}`,
      );
      safeConsoleError(
        `[desktop] backend failed to start ${response.failures} times in a row (${reason}); no further restarts will be attempted`,
      );
      presentBackendStartupGiveUp(reason, response.failures);
      return;
    case "retry":
      safeConsoleError(
        `[desktop] backend exited unexpectedly (${reason}); restarting in ${response.delayMs}ms (attempt ${response.attempt}/${BACKEND_MAX_CONSECUTIVE_START_FAILURES})`,
      );
      restartTimer = setTimeout(() => {
        restartTimer = null;
        void restartBackendAfterCrash(reason);
      }, response.delayMs);
      return;
  }
}

// Runs the same recovery flow bootstrap uses, but for a marker that appeared while
// the app was already running. Shown once per app run — the policy owns that latch.
async function runMidSessionMigrationRecovery(reason: string): Promise<void> {
  const outcome = await handleDesktopMigrationRecovery();
  if (outcome !== "continue") return;

  // The marker vanished between the crash check and the recovery run (another
  // process cleared it), so fall back to the normal supervised restart.
  await restartBackendAfterCrash(reason);
}

function backendFailureDialogDetail(reason: string): string {
  const summary = summarizeBackendFailureOutput(lastBackendFailureDetail ?? "");
  const cause = summary.length > 0 ? summary : reason;
  return [
    cause,
    desktopText({
      en: "Moss paused automatic restarts so a failing backend can't keep respawning in the background.",
      "zh-CN": "Moss 已暂停自动重启，以免出错的后端在后台不断重新启动。",
      ja: "失敗し続けるバックエンドがバックグラウンドで再起動を繰り返さないよう、Moss は自動再起動を一時停止しました。",
      ko: "오류가 난 백엔드가 백그라운드에서 계속 다시 시작되지 않도록 Moss가 자동 재시작을 일시 중지했습니다.",
      de: "Moss hat automatische Neustarts pausiert, damit ein fehlerhaftes Backend nicht ständig im Hintergrund neu startet.",
      fr: "Moss a suspendu les redémarrages automatiques pour qu’un backend défaillant ne se relance pas sans cesse en arrière-plan.",
      es: "Moss pausó los reinicios automáticos para que un backend con fallos no siga reiniciándose en segundo plano.",
      "pt-BR":
        "O Moss pausou as reinicializações automáticas para que um back-end com falha não continue reiniciando em segundo plano.",
      ru: "Moss приостановил автоматические перезапуски, чтобы сбойный бэкенд не перезапускался в фоне снова и снова.",
      pl: "Moss wstrzymał automatyczne ponowne uruchamianie, aby wadliwy backend nie uruchamiał się bez końca w tle.",
      sv: "Moss har pausat automatiska omstarter så att en felande backend inte fortsätter att starta om i bakgrunden.",
    }),
    `${desktopText({ en: "Log file:", "zh-CN": "日志文件：", ja: "ログファイル:", ko: "로그 파일:", de: "Protokolldatei:", fr: "Fichier journal :", es: "Archivo de registro:", "pt-BR": "Arquivo de log:", ru: "Файл журнала:", pl: "Plik logu:", sv: "Loggfil:" })}\n${Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME)}`,
  ].join("\n\n");
}

async function openDesktopLogDirectory(): Promise<void> {
  try {
    await FS.promises.mkdir(LOG_DIR, { recursive: true });
    const errorMessage = await shell.openPath(LOG_DIR);
    if (errorMessage.trim().length > 0) {
      throw new Error(errorMessage);
    }
  } catch (error) {
    safeConsoleError(`[desktop] failed to open log directory: ${formatErrorMessage(error)}`);
  }
}

function setBackendStartupFailure(failure: DesktopBackendStartupFailure | null): void {
  if (backendStartupFailure === null && failure === null) return;
  backendStartupFailure = failure;
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed() || isRealtimeVoiceOverlayWindow(window)) continue;
    window.webContents.send(IPC.backendStartup.failure, failure);
  }
}

function hasBackendStartupFailureRenderer(): boolean {
  return BrowserWindow.getAllWindows().some(
    (window) =>
      !window.isDestroyed() &&
      !window.webContents.isCrashed() &&
      backendStartupFailureRenderers.has(window.webContents.id),
  );
}

const backendStartupFailureRendererListeners = new Set<() => void>();

function onBackendStartupFailureRenderer(listener: () => void): () => void {
  backendStartupFailureRendererListeners.add(listener);
  return () => {
    backendStartupFailureRendererListeners.delete(listener);
  };
}

function trackBackendStartupFailureRenderer(contents: Electron.WebContents): void {
  if (backendStartupFailureRenderers.has(contents.id)) return;
  const id = contents.id;
  backendStartupFailureRenderers.add(id);
  const forget = () => backendStartupFailureRenderers.delete(id);
  // A reload or crash drops the page that drew it; the next page asks again.
  contents.once("did-start-loading", forget);
  contents.once("render-process-gone", forget);
  contents.once("destroyed", forget);
  for (const listener of [...backendStartupFailureRendererListeners]) listener();
}

/** The window a startup dialog belongs to, so the dialog cannot open behind it. */
function startupDialogParent(): BrowserWindow | null {
  const window = mainWindow;
  return window && !window.isDestroyed() && window.isVisible() ? window : null;
}

async function retryBackendAfterStartupFailure(): Promise<void> {
  if (backendStartupFailure === null || isQuitting) return;
  writeDesktopLogHeader(
    `backend start retried from the window kind=${backendStartupFailure.kind ?? "gave-up"}`,
  );
  await restartBackendAfterCrash("manual retry after backend startup failure", "lifecycle");
}

/**
 * Replaces the eternal loading skeleton once supervision stops respawning the
 * backend: the window shows the failure with its actions, or, when no window
 * can draw it, a blocking native dialog does.
 */
function presentBackendStartupGiveUp(reason: string, failures: number): void {
  if (isQuitting) return;
  setBackendStartupFailure({
    kind: "gave-up",
    failures,
    logFilePath: Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME),
    details: formatBackendStartupFailureDetails({
      appVersion: app.getVersion(),
      platform: `${process.platform} ${process.arch}`,
      failures,
      reason,
      output: lastBackendFailureDetail ?? "",
      logFilePath: Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME),
    }),
  });
  if (hasBackendStartupFailureRenderer()) return;
  if (backendLifecycleDialogInFlight) return;

  const detail = backendFailureDialogDetail(reason);
  const task = (async () => {
    for (;;) {
      const result = await showDiagnosticStartupDialog(
        {
          type: "error",
          title: desktopText({
            en: "Moss's backend didn't start",
            "zh-CN": "Moss 后端没有启动",
            ja: "Moss のバックエンドが起動しませんでした",
            ko: "Moss 백엔드가 시작되지 않았습니다",
            de: "Das Backend von Moss ist nicht gestartet",
            fr: "Le backend de Moss n’a pas démarré",
            es: "El backend de Moss no se inició",
            "pt-BR": "O back-end do Moss não iniciou",
            ru: "Бэкенд Moss не запустился",
            pl: "Backend Moss się nie uruchomił",
            sv: "Moss backend startade inte",
          }),
          message: desktopText(
            {
              en: "Moss's backend failed to start {count} times in a row.",
              "zh-CN": "Moss 后端连续 {count} 次启动失败。",
              ja: "Moss のバックエンドの起動が {count} 回連続で失敗しました。",
              ko: "Moss 백엔드가 {count}번 연속으로 시작에 실패했습니다.",
              de: "Das Backend von Moss ist {count}-mal hintereinander nicht gestartet.",
              fr: "Le backend de Moss n’a pas pu démarrer {count} fois de suite.",
              es: "El backend de Moss no pudo iniciarse {count} veces seguidas.",
              "pt-BR": "O back-end do Moss falhou ao iniciar {count} vezes seguidas.",
              ru: "Бэкенд Moss не смог запуститься {count} раз подряд.",
              pl: "Backend Moss nie uruchomił się {count} razy z rzędu.",
              sv: "Moss backend misslyckades med att starta {count} gånger i rad.",
            },
            { count: BACKEND_MAX_CONSECUTIVE_START_FAILURES },
          ),
          detail,
          buttons: nativeDialogButtons(["Try again", "Open logs", "Quit"]),
          defaultId: 0,
          cancelId: 2,
          noLink: true,
        },
        null,
        null,
        startupDialogParent(),
      );

      if (result.response === 1) {
        await openDesktopLogDirectory();
        continue;
      }

      if (result.response === 0) {
        // A user-driven retry is a fresh lifecycle start, not another crash cycle.
        backendLifecycleDialogInFlight = null;
        await restartBackendAfterCrash("manual retry after backend startup failure", "lifecycle");
        return;
      }

      requestGracefulAppQuit("backend failed to start");
      return;
    }
  })().finally(() => {
    if (backendLifecycleDialogInFlight === task) {
      backendLifecycleDialogInFlight = null;
    }
  });
  backendLifecycleDialogInFlight = task;
}

function schemaTooNewRestoreDetail(
  block: MigrationSchemaTooNewStartupBlock,
  restoreCandidate: ReturnType<typeof resolveDesktopMigrationRestoreCandidate>,
): string {
  if (restoreCandidate) {
    return desktopText(
      {
        en: "Moss verified the exact pre-migration backup at:\n{path}\n\nIts tracker ends at migration {migration}; its shared lineage is compatible with this build, and it passed SQLite integrity checking.",
        "zh-CN":
          "Moss 已验证这份迁移前备份：\n{path}\n\n它的迁移记录到 {migration} 为止；迁移历史与这个版本兼容，并已通过 SQLite 完整性检查。",
        ja: "Moss は移行前のバックアップを検証しました:\n{path}\n\n移行記録は {migration} までで、移行履歴はこのバージョンと互換性があり、SQLite の整合性チェックにも合格しています。",
        ko: "Moss가 마이그레이션 전 백업을 확인했습니다:\n{path}\n\n마이그레이션 기록은 {migration}까지이며, 마이그레이션 이력이 이 버전과 호환되고 SQLite 무결성 검사도 통과했습니다.",
        de: "Moss hat die Sicherung von vor der Migration überprüft:\n{path}\n\nIhr Migrationsverlauf endet bei {migration}, ist mit diesem Build kompatibel und hat die SQLite-Integritätsprüfung bestanden.",
        fr: "Moss a vérifié la sauvegarde d’avant la migration :\n{path}\n\nSon historique s’arrête à la migration {migration} ; il est compatible avec cette version et a réussi le contrôle d’intégrité SQLite.",
        es: "Moss verificó la copia de seguridad previa a la migración en:\n{path}\n\nSu historial termina en la migración {migration}, es compatible con esta versión y superó la comprobación de integridad de SQLite.",
        "pt-BR":
          "O Moss verificou o backup de antes da migração em:\n{path}\n\nO histórico dele termina na migração {migration}, é compatível com esta versão e passou na verificação de integridade do SQLite.",
        ru: "Moss проверил резервную копию, сделанную до миграции:\n{path}\n\nЕё история миграций заканчивается на {migration}, совместима с этой версией, а сама копия прошла проверку целостности SQLite.",
        pl: "Moss zweryfikował kopię sprzed migracji:\n{path}\n\nJej historia migracji kończy się na {migration}, jest zgodna z tą wersją, a kopia przeszła kontrolę integralności SQLite.",
        sv: "Moss har verifierat säkerhetskopian från före migreringen:\n{path}\n\nDess migreringshistorik slutar vid {migration}, är kompatibel med den här versionen och klarade SQLite-integritetskontrollen.",
      },
      { path: restoreCandidate.backupPath, migration: restoreCandidate.backupMigrationId },
    );
  }

  if (block.recovery.kind === "restore-available") {
    return desktopText({
      en: "The recorded backup does not match this desktop database exactly, so Moss will not restore it.",
      "zh-CN": "记录的备份与这个桌面数据库不完全一致，所以 Moss 不会恢复它。",
      ja: "記録されたバックアップはこのデスクトップのデータベースと完全には一致しないため、Moss は復元しません。",
      ko: "기록된 백업이 이 데스크톱 데이터베이스와 정확히 일치하지 않아 Moss가 복원하지 않습니다.",
      de: "Die erfasste Sicherung passt nicht genau zu dieser Desktop-Datenbank, daher stellt Moss sie nicht wieder her.",
      fr: "La sauvegarde enregistrée ne correspond pas exactement à cette base de données, Moss ne la restaurera donc pas.",
      es: "La copia registrada no coincide exactamente con esta base de datos de escritorio, así que Moss no la restaurará.",
      "pt-BR":
        "O backup registrado não corresponde exatamente a este banco de dados do desktop, então o Moss não vai restaurá-lo.",
      ru: "Записанная резервная копия не полностью совпадает с этой базой данных, поэтому Moss не будет её восстанавливать.",
      pl: "Zapisana kopia nie pasuje dokładnie do tej bazy danych, więc Moss jej nie przywróci.",
      sv: "Den registrerade säkerhetskopian matchar inte den här databasen exakt, så Moss återställer den inte.",
    });
  }

  switch (block.recovery.reason) {
    case "missing-provenance":
      return desktopText({
        en: "No completed migration backup record exists for this database, so Moss cannot choose a backup safely.",
        "zh-CN": "这个数据库没有已完成的迁移备份记录，所以 Moss 无法安全地选择备份。",
        ja: "このデータベースには完了した移行バックアップの記録がないため、Moss は安全にバックアップを選べません。",
        ko: "이 데이터베이스에는 완료된 마이그레이션 백업 기록이 없어 Moss가 안전하게 백업을 선택할 수 없습니다.",
        de: "Für diese Datenbank gibt es keinen Eintrag einer abgeschlossenen Migrationssicherung, daher kann Moss keine Sicherung sicher auswählen.",
        fr: "Aucun enregistrement de sauvegarde de migration terminée n’existe pour cette base de données ; Moss ne peut donc pas choisir une sauvegarde en toute sécurité.",
        es: "No hay ningún registro de copia de migración completada para esta base de datos, así que Moss no puede elegir una copia de forma segura.",
        "pt-BR":
          "Não existe registro de backup de migração concluída para este banco de dados, então o Moss não consegue escolher um backup com segurança.",
        ru: "Для этой базы данных нет записи о завершённой резервной копии миграции, поэтому Moss не может безопасно выбрать копию.",
        pl: "Dla tej bazy danych nie ma zapisu ukończonej kopii migracji, więc Moss nie może bezpiecznie wybrać kopii.",
        sv: "Det finns ingen post om en slutförd migreringssäkerhetskopia för den här databasen, så Moss kan inte välja en säkerhetskopia på ett säkert sätt.",
      });
    case "invalid-provenance":
      return desktopText({
        en: "The completed migration backup record does not describe this exact database state.",
        "zh-CN": "已完成的迁移备份记录与这个数据库的确切状态不符。",
        ja: "完了した移行バックアップの記録が、このデータベースの正確な状態と一致しません。",
        ko: "완료된 마이그레이션 백업 기록이 이 데이터베이스의 정확한 상태와 맞지 않습니다.",
        de: "Der Eintrag der abgeschlossenen Migrationssicherung beschreibt nicht genau diesen Datenbankzustand.",
        fr: "L’enregistrement de la sauvegarde de migration ne correspond pas exactement à l’état de cette base de données.",
        es: "El registro de la copia de migración completada no corresponde exactamente al estado de esta base de datos.",
        "pt-BR":
          "O registro do backup de migração concluída não corresponde exatamente ao estado deste banco de dados.",
        ru: "Запись о завершённой резервной копии миграции не соответствует точному состоянию этой базы данных.",
        pl: "Zapis ukończonej kopii migracji nie odpowiada dokładnie stanowi tej bazy danych.",
        sv: "Posten om den slutförda migreringssäkerhetskopian stämmer inte exakt med databasens tillstånd.",
      });
    case "invalid-backup":
      return desktopText({
        en: "The exact recorded backup is missing, unreadable, or failed SQLite integrity checking.",
        "zh-CN": "记录的备份缺失、无法读取，或未通过 SQLite 完整性检查。",
        ja: "記録されたバックアップが見つからないか、読み込めないか、SQLite の整合性チェックに失敗しました。",
        ko: "기록된 백업이 없거나 읽을 수 없거나 SQLite 무결성 검사를 통과하지 못했습니다.",
        de: "Die erfasste Sicherung fehlt, ist nicht lesbar oder hat die SQLite-Integritätsprüfung nicht bestanden.",
        fr: "La sauvegarde enregistrée est introuvable, illisible ou a échoué au contrôle d’intégrité SQLite.",
        es: "La copia registrada falta, no se puede leer o no superó la comprobación de integridad de SQLite.",
        "pt-BR":
          "O backup registrado está ausente, ilegível ou não passou na verificação de integridade do SQLite.",
        ru: "Записанная резервная копия отсутствует, не читается или не прошла проверку целостности SQLite.",
        pl: "Zapisanej kopii brakuje, nie da się jej odczytać lub nie przeszła kontroli integralności SQLite.",
        sv: "Den registrerade säkerhetskopian saknas, går inte att läsa eller klarade inte SQLite-integritetskontrollen.",
      });
    case "incompatible-backup":
      return desktopText({
        en: "The exact recorded backup has a schema or migration lineage this Moss build cannot open safely.",
        "zh-CN": "记录的备份使用了这个版本的 Moss 无法安全打开的架构或迁移历史。",
        ja: "記録されたバックアップには、このバージョンの Moss では安全に開けないスキーマまたは移行履歴が含まれています。",
        ko: "기록된 백업에 이 버전의 Moss가 안전하게 열 수 없는 스키마 또는 마이그레이션 이력이 있습니다.",
        de: "Die erfasste Sicherung hat ein Schema oder einen Migrationsverlauf, den dieser Moss-Build nicht sicher öffnen kann.",
        fr: "La sauvegarde enregistrée utilise un schéma ou un historique de migration que cette version de Moss ne peut pas ouvrir en toute sécurité.",
        es: "La copia registrada tiene un esquema o historial de migraciones que esta versión de Moss no puede abrir de forma segura.",
        "pt-BR":
          "O backup registrado tem um esquema ou histórico de migração que esta versão do Moss não consegue abrir com segurança.",
        ru: "У записанной резервной копии схема или история миграций, которые эта версия Moss не может безопасно открыть.",
        pl: "Zapisana kopia ma schemat lub historię migracji, których ta wersja Moss nie może bezpiecznie otworzyć.",
        sv: "Den registrerade säkerhetskopian har ett schema eller en migreringshistorik som den här versionen av Moss inte kan öppna säkert.",
      });
  }
}

async function handleDesktopSchemaTooNewRecovery(
  block: MigrationSchemaTooNewStartupBlock,
  diagnosticId: string | null = null,
): Promise<void> {
  const paths = desktopMigrationRecoveryPaths();
  const restoreCandidate = resolveDesktopMigrationRestoreCandidate(paths, block);
  desktopStartupBlockedForDatabaseRestore = true;

  await recoverDesktopMigrationIfRequired({
    requiresRecovery: () => true,
    markerRemains: () =>
      restoreCandidate === null ||
      !hasVerifiedDesktopMigrationRestore(paths, restoreCandidate.backupPath),
    choose: async ({ previousFailure }) => {
      const restoreFailed = previousFailure?.attempt === "restore";
      const canInstallUpdate = canInstallUpdateFromRecovery();
      const releaseUrl = updateState.releaseUrl;
      const choices: Array<{
        readonly label: string;
        readonly decision: DesktopMigrationRecoveryDecision;
      }> = [];

      if (restoreCandidate) {
        choices.push({
          label: restoreFailed ? "Try restore again" : "Restore backup and restart",
          decision: "restore",
        });
      }
      if (canInstallUpdate) {
        choices.push({ label: "Update Moss and restart", decision: "install-update" });
      }
      if (releaseUrl !== null) {
        choices.push({ label: "Download latest release", decision: "open-release-page" });
      }
      choices.push(
        { label: "Open logs", decision: "open-logs" },
        { label: "Quit", decision: "quit" },
      );

      const result = await showDiagnosticStartupDialog(
        {
          type: previousFailure === null ? "warning" : "error",
          title:
            previousFailure === null
              ? desktopText({
                  en: "This database is newer than Moss",
                  "zh-CN": "这个数据库比当前的 Moss 更新",
                  ja: "このデータベースは現在の Moss より新しいバージョンのものです",
                  ko: "이 데이터베이스는 현재 Moss보다 새 버전입니다",
                  de: "Diese Datenbank ist neuer als Moss",
                  fr: "Cette base de données est plus récente que Moss",
                  es: "Esta base de datos es más reciente que Moss",
                  "pt-BR": "Este banco de dados é mais novo que o Moss",
                  ru: "Эта база данных новее, чем Moss",
                  pl: "Ta baza danych jest nowsza niż Moss",
                  sv: "Databasen är nyare än Moss",
                })
              : restoreFailed
                ? desktopText({
                    en: "Database restore failed",
                    "zh-CN": "数据库恢复失败",
                    ja: "データベースの復元に失敗しました",
                    ko: "데이터베이스 복원 실패",
                    de: "Wiederherstellung der Datenbank fehlgeschlagen",
                    fr: "Échec de la restauration de la base de données",
                    es: "Falló la restauración de la base de datos",
                    "pt-BR": "Falha ao restaurar o banco de dados",
                    ru: "Не удалось восстановить базу данных",
                    pl: "Przywracanie bazy danych nie powiodło się",
                    sv: "Det gick inte att återställa databasen",
                  })
                : desktopText({
                    en: "Moss could not update itself",
                    "zh-CN": "Moss 无法自行更新",
                    ja: "Moss をアップデートできませんでした",
                    ko: "Moss를 업데이트하지 못했습니다",
                    de: "Moss konnte sich nicht aktualisieren",
                    fr: "Moss n’a pas pu se mettre à jour",
                    es: "Moss no pudo actualizarse",
                    "pt-BR": "O Moss não conseguiu se atualizar",
                    ru: "Moss не удалось обновиться",
                    pl: "Moss nie może się zaktualizować",
                    sv: "Moss kunde inte uppdatera sig själv",
                  }),
          message:
            previousFailure === null
              ? desktopText(
                  {
                    en: "Database migration {database} is newer than this build supports ({supported}).",
                    "zh-CN": "数据库迁移 {database} 比这个版本支持的更新（{supported}）。",
                    ja: "データベースの移行 {database} は、このバージョンが対応する範囲（{supported}）より新しいものです。",
                    ko: "데이터베이스 마이그레이션 {database}이(가) 이 버전이 지원하는 범위({supported})보다 최신입니다.",
                    de: "Die Datenbankmigration {database} ist neuer, als dieser Build unterstützt ({supported}).",
                    fr: "La migration {database} de la base de données est plus récente que ce que prend en charge cette version ({supported}).",
                    es: "La migración de base de datos {database} es más reciente de lo que admite esta versión ({supported}).",
                    "pt-BR":
                      "A migração do banco de dados {database} é mais nova do que esta versão suporta ({supported}).",
                    ru: "Миграция базы данных {database} новее, чем поддерживает эта версия ({supported}).",
                    pl: "Migracja bazy danych {database} jest nowsza, niż obsługuje ta wersja ({supported}).",
                    sv: "Databasmigreringen {database} är nyare än vad den här versionen stöder ({supported}).",
                  },
                  {
                    database: block.databaseMigrationId,
                    supported: block.latestSupportedMigrationId,
                  },
                )
              : restoreFailed
                ? desktopText({
                    en: "The verified database backup could not be restored.",
                    "zh-CN": "无法恢复已验证的数据库备份。",
                    ja: "検証済みのデータベースバックアップを復元できませんでした。",
                    ko: "검증된 데이터베이스 백업을 복원할 수 없습니다.",
                    de: "Die überprüfte Datenbanksicherung konnte nicht wiederhergestellt werden.",
                    fr: "La sauvegarde vérifiée de la base de données n’a pas pu être restaurée.",
                    es: "No se pudo restaurar la copia verificada de la base de datos.",
                    "pt-BR": "Não foi possível restaurar o backup verificado do banco de dados.",
                    ru: "Не удалось восстановить проверенную копию базы данных.",
                    pl: "Nie udało się przywrócić zweryfikowanej kopii bazy danych.",
                    sv: "Den verifierade säkerhetskopian av databasen kunde inte återställas.",
                  })
                : desktopText({
                    en: "The newest Moss release could not be installed.",
                    "zh-CN": "无法安装最新的 Moss 版本。",
                    ja: "最新の Moss をインストールできませんでした。",
                    ko: "최신 Moss를 설치할 수 없습니다.",
                    de: "Die neueste Moss-Version konnte nicht installiert werden.",
                    fr: "La dernière version de Moss n’a pas pu être installée.",
                    es: "No se pudo instalar la versión más reciente de Moss.",
                    "pt-BR": "Não foi possível instalar a versão mais recente do Moss.",
                    ru: "Не удалось установить последнюю версию Moss.",
                    pl: "Nie udało się zainstalować najnowszej wersji Moss.",
                    sv: "Den senaste versionen av Moss kunde inte installeras.",
                  }),
          detail:
            `${previousFailure === null ? "" : `${previousFailure.message}\n\n`}` +
            `${schemaTooNewRestoreDetail(block, restoreCandidate)}\n\n` +
            desktopText({
              en: "The backend and provider processes will remain stopped until you update, restore, or quit.",
              "zh-CN": "在你更新、恢复或退出之前，后端和服务商进程会保持停止。",
              ja: "アップデート、復元、終了のいずれかを選ぶまで、バックエンドとプロバイダーのプロセスは停止したままです。",
              ko: "업데이트, 복원 또는 종료할 때까지 백엔드와 제공자 프로세스는 중지된 상태로 유지됩니다.",
              de: "Backend- und Anbieterprozesse bleiben gestoppt, bis du aktualisierst, wiederherstellst oder beendest.",
              fr: "Les processus du backend et des fournisseurs restent arrêtés jusqu’à ce que vous mettiez à jour, restauriez ou quittiez.",
              es: "Los procesos del backend y de los proveedores seguirán detenidos hasta que actualices, restaures o salgas.",
              "pt-BR":
                "Os processos do back-end e dos provedores continuarão parados até você atualizar, restaurar ou sair.",
              ru: "Процессы бэкенда и провайдеров останутся остановленными, пока вы не обновите, не восстановите или не закроете приложение.",
              pl: "Procesy backendu i dostawców pozostaną zatrzymane, dopóki nie zaktualizujesz, nie przywrócisz lub nie zakończysz.",
              sv: "Backend- och leverantörsprocesserna förblir stoppade tills du uppdaterar, återställer eller avslutar.",
            }),
          buttons: nativeDialogButtons(choices.map((choice) => choice.label)),
          defaultId: 0,
          cancelId: choices.length - 1,
          noLink: true,
        },
        diagnosticId,
        betaDiagnostics,
        startupDialogParent(),
      );
      return choices[result.response]?.decision ?? "quit";
    },
    installUpdate: installLatestUpdateForMigrationRecovery,
    openReleasePage: () => {
      const releaseUrl = updateState.releaseUrl;
      if (releaseUrl !== null) void shell.openExternal(releaseUrl);
    },
    openLogs: openDesktopLogDirectory,
    restore: async () => {
      if (!restoreCandidate) {
        throw new Error("No exact compatible migration backup is available.");
      }
      await restoreDesktopMigrationBackup({
        executablePath: process.execPath,
        nodeArgs: backendNodeArgs(),
        paths,
        cwd: resolveBackendCwd(),
        env: process.env,
        expectedBackupPath: restoreCandidate.backupPath,
        expectedProvenancePath: restoreCandidate.provenancePath,
        verifyRestore: () => hasVerifiedDesktopMigrationRestore(paths, restoreCandidate.backupPath),
        restoreVerificationFailure:
          "Migration restore completed without exact completed-provenance verification.",
      });
    },
    requestRestart: () => app.relaunch(),
    requestQuit: (reason) => requestGracefulAppQuit(reason),
    formatError: formatErrorMessage,
    log: writeDesktopLogHeader,
  });
}

function handleBackendStartupBlock(block: BackendStartupBlock): void {
  if (isQuitting || backendLifecycleDialogInFlight) return;

  const diagnosticId =
    betaDiagnostics?.trackIssue("main", {
      code: `startup.${block.kind}`,
      ...(block.kind === "database-locked"
        ? { reason: block.ownerPid === null ? "unknown-owner" : "live-owner" }
        : {}),
    }) ?? null;
  const showBlockDialog = (options: MessageBoxOptions) =>
    showDiagnosticStartupDialog(options, diagnosticId, betaDiagnostics, startupDialogParent());
  const task = (async () => {
    if (block.kind === "migration-schema-too-new") {
      await handleDesktopSchemaTooNewRecovery(block.block, diagnosticId);
      return;
    }

    if (block.kind === "migration-startup-block-invalid") {
      desktopStartupBlockedForDatabaseRestore = true;
      await recoverDesktopMigrationIfRequired({
        requiresRecovery: () => true,
        markerRemains: () => true,
        choose: async ({ previousFailure }) => {
          const releaseUrl = updateState.releaseUrl;
          const choices = invalidMigrationStartupRecoveryChoices({
            canInstallUpdate: canInstallUpdateFromRecovery(),
            canOpenReleasePage: releaseUrl !== null,
          });
          const result = await showBlockDialog({
            type: "error",
            title:
              previousFailure === null
                ? desktopText({
                    en: "Moss could not verify migration recovery",
                    "zh-CN": "Moss 无法验证迁移恢复",
                    ja: "Moss は移行の復旧を検証できませんでした",
                    ko: "Moss가 마이그레이션 복구를 확인하지 못했습니다",
                    de: "Moss konnte die Wiederherstellung der Migration nicht überprüfen",
                    fr: "Moss n’a pas pu vérifier la récupération de la migration",
                    es: "Moss no pudo verificar la recuperación de la migración",
                    "pt-BR": "O Moss não conseguiu verificar a recuperação da migração",
                    ru: "Moss не удалось проверить восстановление миграции",
                    pl: "Moss nie może zweryfikować odzyskiwania migracji",
                    sv: "Moss kunde inte verifiera återställningen av migreringen",
                  })
                : desktopText({
                    en: "Moss could not update itself",
                    "zh-CN": "Moss 无法自行更新",
                    ja: "Moss をアップデートできませんでした",
                    ko: "Moss를 업데이트하지 못했습니다",
                    de: "Moss konnte sich nicht aktualisieren",
                    fr: "Moss n’a pas pu se mettre à jour",
                    es: "Moss no pudo actualizarse",
                    "pt-BR": "O Moss não conseguiu se atualizar",
                    ru: "Moss не удалось обновиться",
                    pl: "Moss nie może się zaktualizować",
                    sv: "Moss kunde inte uppdatera sig själv",
                  }),
            message:
              previousFailure === null
                ? desktopText({
                    en: "The backend stopped for database safety, but its recovery details were invalid.",
                    "zh-CN": "为保证数据库安全，后端已停止，但它的恢复信息无效。",
                    ja: "データベース保護のためバックエンドは停止しましたが、その復旧情報が無効でした。",
                    ko: "데이터베이스 보호를 위해 백엔드가 중지되었지만 복구 정보가 올바르지 않습니다.",
                    de: "Das Backend wurde zum Schutz der Datenbank gestoppt, aber seine Wiederherstellungsdaten sind ungültig.",
                    fr: "Le backend s’est arrêté pour protéger la base de données, mais ses informations de récupération étaient invalides.",
                    es: "El backend se detuvo para proteger la base de datos, pero sus datos de recuperación no eran válidos.",
                    "pt-BR":
                      "O back-end parou para proteger o banco de dados, mas os dados de recuperação eram inválidos.",
                    ru: "Бэкенд остановлен ради сохранности базы данных, но его данные для восстановления недействительны.",
                    pl: "Backend zatrzymał się dla bezpieczeństwa bazy danych, ale jego dane odzyskiwania są nieprawidłowe.",
                    sv: "Backend stoppades för databasens säkerhet, men dess återställningsuppgifter var ogiltiga.",
                  })
                : desktopText({
                    en: "The newest Moss release could not be installed.",
                    "zh-CN": "无法安装最新的 Moss 版本。",
                    ja: "最新の Moss をインストールできませんでした。",
                    ko: "최신 Moss를 설치할 수 없습니다.",
                    de: "Die neueste Moss-Version konnte nicht installiert werden.",
                    fr: "La dernière version de Moss n’a pas pu être installée.",
                    es: "No se pudo instalar la versión más reciente de Moss.",
                    "pt-BR": "Não foi possível instalar a versão mais recente do Moss.",
                    ru: "Не удалось установить последнюю версию Moss.",
                    pl: "Nie udało się zainstalować najnowszej wersji Moss.",
                    sv: "Den senaste versionen av Moss kunde inte installeras.",
                  }),
            detail:
              `${previousFailure === null ? "" : `${previousFailure.message}\n\n`}` +
              desktopText({
                en: "Moss will keep the backend and provider processes stopped. The recovery record is not trusted, so restoring from it is disabled; choose one of the safe actions below.",
                "zh-CN":
                  "Moss 会让后端和服务商进程保持停止。恢复记录不可信，因此已禁止从它恢复；请选择下面的安全操作之一。",
                ja: "Moss はバックエンドとプロバイダーのプロセスを停止したままにします。復旧記録が信頼できないため、そこからの復元は無効になっています。以下の安全な操作のいずれかを選んでください。",
                ko: "Moss는 백엔드와 제공자 프로세스를 중지된 상태로 둡니다. 복구 기록을 신뢰할 수 없어 이 기록으로 복원하는 기능은 꺼져 있습니다. 아래의 안전한 작업 중 하나를 선택하세요.",
                de: "Moss lässt Backend- und Anbieterprozesse gestoppt. Der Wiederherstellungseintrag ist nicht vertrauenswürdig, daher ist die Wiederherstellung daraus deaktiviert. Wähle eine der sicheren Aktionen unten.",
                fr: "Moss garde les processus du backend et des fournisseurs arrêtés. L’enregistrement de récupération n’est pas fiable, la restauration à partir de celui-ci est donc désactivée ; choisissez l’une des actions sûres ci-dessous.",
                es: "Moss mantendrá detenidos los procesos del backend y de los proveedores. El registro de recuperación no es fiable, así que restaurar desde él está desactivado; elige una de las acciones seguras de abajo.",
                "pt-BR":
                  "O Moss manterá os processos do back-end e dos provedores parados. O registro de recuperação não é confiável, por isso restaurar a partir dele está desativado; escolha uma das ações seguras abaixo.",
                ru: "Moss оставит процессы бэкенда и провайдеров остановленными. Записи о восстановлении нельзя доверять, поэтому восстановление из неё отключено; выберите одно из безопасных действий ниже.",
                pl: "Moss pozostawi procesy backendu i dostawców zatrzymane. Zapis odzyskiwania nie jest wiarygodny, więc przywracanie z niego jest wyłączone; wybierz jedną z bezpiecznych czynności poniżej.",
                sv: "Moss låter backend- och leverantörsprocesserna förbli stoppade. Återställningsposten är inte tillförlitlig, så återställning från den är avstängd. Välj en av de säkra åtgärderna nedan.",
              }),
            buttons: nativeDialogButtons(choices.map((choice) => choice.label)),
            defaultId: 0,
            cancelId: choices.length - 1,
            noLink: true,
          });
          return choices[result.response]?.decision ?? "quit";
        },
        installUpdate: installLatestUpdateForMigrationRecovery,
        openReleasePage: () => {
          const releaseUrl = updateState.releaseUrl;
          if (releaseUrl !== null) void shell.openExternal(releaseUrl);
        },
        openLogs: openDesktopLogDirectory,
        restore: async () => {
          throw new Error("Invalid migration recovery details cannot authorize a restore.");
        },
        requestRestart: () => undefined,
        requestQuit: (reason) => requestGracefulAppQuit(reason),
        formatError: formatErrorMessage,
        log: writeDesktopLogHeader,
      });
      return;
    }

    if (block.kind === "migration-divergence-consent-required") {
      const challenge = block.challenge;
      const result = await showBlockDialog({
        type: "warning",
        title: desktopText({
          en: "Moss found a different database migration history",
          "zh-CN": "Moss 发现了不同的数据库迁移历史",
          ja: "Moss が異なるデータベース移行履歴を検出しました",
          ko: "Moss가 다른 데이터베이스 마이그레이션 이력을 발견했습니다",
          de: "Moss hat einen abweichenden Migrationsverlauf der Datenbank gefunden",
          fr: "Moss a trouvé un historique de migration différent pour la base de données",
          es: "Moss encontró un historial de migraciones distinto en la base de datos",
          "pt-BR": "O Moss encontrou um histórico de migração diferente no banco de dados",
          ru: "Moss обнаружил другую историю миграций базы данных",
          pl: "Moss znalazł inną historię migracji bazy danych",
          sv: "Moss hittade en annan migreringshistorik för databasen",
        }),
        message: desktopText(
          {
            en: "Migration {migration} does not match this build.",
            "zh-CN": "迁移 {migration} 与这个版本不一致。",
            ja: "移行 {migration} がこのバージョンと一致しません。",
            ko: "마이그레이션 {migration}이(가) 이 버전과 일치하지 않습니다.",
            de: "Die Migration {migration} passt nicht zu diesem Build.",
            fr: "La migration {migration} ne correspond pas à cette version.",
            es: "La migración {migration} no coincide con esta versión.",
            "pt-BR": "A migração {migration} não corresponde a esta versão.",
            ru: "Миграция {migration} не совпадает с этой версией.",
            pl: "Migracja {migration} nie pasuje do tej wersji.",
            sv: "Migreringen {migration} matchar inte den här versionen.",
          },
          { migration: challenge.firstDivergedId },
        ),
        detail: desktopText(
          {
            en: 'The database records "{recorded}", while this build expects "{expected}". Continuing will first save an exact backup in:\n{backup}\n\nMoss will then rewrite tracker rows from migration {migration} and replay through {target}. If that fails, the database stays as it is. Older builds may no longer be able to open the upgraded database. No provider or chat process will start until you choose.',
            "zh-CN":
              "数据库记录的是“{recorded}”，而这个版本期望的是“{expected}”。继续时会先把完整备份保存到：\n{backup}\n\n然后 Moss 会从迁移 {migration} 开始改写记录，并重放到 {target}。如果失败，数据库会保持原样。旧版本可能无法再打开升级后的数据库。在你选择之前，不会启动任何服务商或对话进程。",
            ja: "データベースには「{recorded}」と記録されていますが、このバージョンは「{expected}」を想定しています。続行すると、まず完全なバックアップを次の場所に保存します:\n{backup}\n\nその後、Moss は移行 {migration} から記録を書き換え、{target} まで再実行します。失敗した場合、データベースは元のままです。古いバージョンではアップグレード後のデータベースを開けなくなる可能性があります。選択するまで、プロバイダーやチャットのプロセスは起動しません。",
            ko: "데이터베이스에는 “{recorded}”(으)로 기록되어 있지만 이 버전은 “{expected}”을(를) 기대합니다. 계속하면 먼저 전체 백업을 다음 위치에 저장합니다:\n{backup}\n\n그런 다음 Moss가 마이그레이션 {migration}부터 기록을 다시 쓰고 {target}까지 다시 실행합니다. 실패하면 데이터베이스는 그대로 유지됩니다. 이전 버전에서는 업그레이드된 데이터베이스를 열지 못할 수 있습니다. 선택하기 전까지 제공자나 채팅 프로세스는 시작되지 않습니다.",
            de: "Die Datenbank verzeichnet „{recorded}“, dieser Build erwartet aber „{expected}“. Beim Fortfahren wird zuerst eine vollständige Sicherung gespeichert unter:\n{backup}\n\nDanach schreibt Moss die Einträge ab Migration {migration} neu und spielt sie bis {target} erneut ab. Schlägt das fehl, bleibt die Datenbank unverändert. Ältere Builds können die aktualisierte Datenbank danach eventuell nicht mehr öffnen. Bis du dich entscheidest, startet kein Anbieter- oder Chat-Prozess.",
            fr: "La base de données indique « {recorded} », alors que cette version attend « {expected} ». Si vous continuez, une sauvegarde complète sera d’abord enregistrée dans :\n{backup}\n\nMoss réécrira ensuite l’historique à partir de la migration {migration} et le rejouera jusqu’à {target}. En cas d’échec, la base de données reste inchangée. Les versions plus anciennes pourraient ne plus ouvrir la base de données mise à niveau. Aucun processus de fournisseur ou de conversation ne démarrera avant votre choix.",
            es: "La base de datos registra «{recorded}», pero esta versión espera «{expected}». Si continúas, primero se guardará una copia de seguridad completa en:\n{backup}\n\nDespués, Moss reescribirá el historial desde la migración {migration} y lo volverá a aplicar hasta {target}. Si falla, la base de datos se queda como está. Es posible que las versiones anteriores ya no puedan abrir la base de datos actualizada. No se iniciará ningún proceso de proveedor ni de chat hasta que elijas.",
            "pt-BR":
              "O banco de dados registra “{recorded}”, mas esta versão espera “{expected}”. Ao continuar, primeiro será salvo um backup completo em:\n{backup}\n\nDepois, o Moss vai reescrever o histórico a partir da migração {migration} e reaplicá-lo até {target}. Se isso falhar, o banco de dados continua como está. Versões mais antigas talvez não consigam mais abrir o banco de dados atualizado. Nenhum processo de provedor ou de conversa será iniciado até você escolher.",
            ru: "В базе данных записано «{recorded}», а эта версия ожидает «{expected}». Если продолжить, сначала будет сохранена полная резервная копия в:\n{backup}\n\nЗатем Moss перепишет записи начиная с миграции {migration} и заново применит их до {target}. Если это не удастся, база данных останется без изменений. Старые версии могут перестать открывать обновлённую базу данных. Пока вы не сделаете выбор, процессы провайдеров и чатов не запустятся.",
            pl: "Baza danych zawiera zapis „{recorded}”, a ta wersja oczekuje „{expected}”. Jeśli kontynuujesz, najpierw zostanie zapisana pełna kopia w:\n{backup}\n\nNastępnie Moss przepisze zapisy od migracji {migration} i odtworzy je do {target}. Jeśli to się nie uda, baza danych pozostanie bez zmian. Starsze wersje mogą już nie otworzyć zaktualizowanej bazy danych. Dopóki nie dokonasz wyboru, nie uruchomi się żaden proces dostawcy ani czatu.",
            sv: "Databasen har registrerat ”{recorded}”, men den här versionen förväntar sig ”{expected}”. Om du fortsätter sparas först en fullständig säkerhetskopia i:\n{backup}\n\nSedan skriver Moss om posterna från migrering {migration} och spelar upp dem igen till och med {target}. Om det misslyckas förblir databasen som den är. Äldre versioner kanske inte längre kan öppna den uppgraderade databasen. Inga leverantörs- eller chattprocesser startar förrän du har valt.",
          },
          {
            recorded: challenge.recordedName,
            expected: challenge.expectedName,
            backup: challenge.backupDirectory,
            migration: challenge.firstDivergedId,
            target: challenge.targetVersion,
          },
        ),
        buttons: nativeDialogButtons(["Back up and continue", "Quit"]),
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response === 0) {
        migrationConsentHandoff.approve(challenge.consentToken);
        backendLifecycleDialogInFlight = null;
        await restartBackendAfterCrash("approved migration lineage repair", "lifecycle");
      } else {
        requestGracefulAppQuit("migration lineage repair declined");
      }
      return;
    }

    if (
      block.kind === "migration-repair-failed" ||
      block.kind === "migration-lineage-unsupported"
    ) {
      const failure = block.kind === "migration-repair-failed" ? block.failure : null;
      const releaseUrl = updateState.releaseUrl;
      const labels = [
        ...(releaseUrl === null ? [] : ["Download latest release"]),
        "Open logs",
        "Quit",
      ];
      for (;;) {
        const result = await showBlockDialog({
          type: "warning",
          title: failure
            ? desktopText({
                en: "Moss could not upgrade this database",
                "zh-CN": "Moss 无法升级这个数据库",
                ja: "Moss はこのデータベースをアップグレードできませんでした",
                ko: "Moss가 이 데이터베이스를 업그레이드하지 못했습니다",
                de: "Moss konnte diese Datenbank nicht aktualisieren",
                fr: "Moss n’a pas pu mettre à niveau cette base de données",
                es: "Moss no pudo actualizar esta base de datos",
                "pt-BR": "O Moss não conseguiu atualizar este banco de dados",
                ru: "Moss не удалось обновить эту базу данных",
                pl: "Moss nie może zaktualizować tej bazy danych",
                sv: "Moss kunde inte uppgradera databasen",
              })
            : desktopText({
                en: "Moss can't open this database",
                "zh-CN": "Moss 无法打开这个数据库",
                ja: "Moss はこのデータベースを開けません",
                ko: "Moss가 이 데이터베이스를 열 수 없습니다",
                de: "Moss kann diese Datenbank nicht öffnen",
                fr: "Moss ne peut pas ouvrir cette base de données",
                es: "Moss no puede abrir esta base de datos",
                "pt-BR": "O Moss não consegue abrir este banco de dados",
                ru: "Moss не может открыть эту базу данных",
                pl: "Moss nie może otworzyć tej bazy danych",
                sv: "Moss kan inte öppna databasen",
              }),
          message: failure
            ? desktopText({
                en: "The upgrade did not finish, and your database was left as it was.",
                "zh-CN": "这次升级没有完成，你的数据库保持原样。",
                ja: "アップグレードは完了せず、データベースは元のままです。",
                ko: "업그레이드가 완료되지 않았으며 데이터베이스는 그대로 유지되었습니다.",
                de: "Die Aktualisierung wurde nicht abgeschlossen, deine Datenbank ist unverändert.",
                fr: "La mise à niveau ne s’est pas terminée et votre base de données est restée inchangée.",
                es: "La actualización no terminó y tu base de datos se quedó como estaba.",
                "pt-BR": "A atualização não terminou, e seu banco de dados ficou como estava.",
                ru: "Обновление не завершилось, база данных осталась без изменений.",
                pl: "Aktualizacja się nie zakończyła, a baza danych pozostała bez zmian.",
                sv: "Uppgraderingen slutfördes inte och databasen lämnades som den var.",
              })
            : desktopText({
                en: "This database's migration history isn't one Moss can repair safely.",
                "zh-CN": "这个数据库的迁移历史不在 Moss 能安全修复的范围内。",
                ja: "このデータベースの移行履歴は、Moss が安全に修復できる範囲外です。",
                ko: "이 데이터베이스의 마이그레이션 이력은 Moss가 안전하게 복구할 수 있는 범위를 벗어납니다.",
                de: "Den Migrationsverlauf dieser Datenbank kann Moss nicht sicher reparieren.",
                fr: "Moss ne peut pas réparer en toute sécurité l’historique de migration de cette base de données.",
                es: "Moss no puede reparar de forma segura el historial de migraciones de esta base de datos.",
                "pt-BR":
                  "O Moss não consegue reparar com segurança o histórico de migração deste banco de dados.",
                ru: "Moss не может безопасно исправить историю миграций этой базы данных.",
                pl: "Moss nie może bezpiecznie naprawić historii migracji tej bazy danych.",
                sv: "Moss kan inte reparera databasens migreringshistorik på ett säkert sätt.",
              }),
          detail: failure
            ? desktopText(
                {
                  en: "A backup from before the attempt is at:\n{backup}\n\nAsking again would fail the same way, so this version won't retry. A newer Moss version may be able to upgrade it.\n\nReason: {reason}",
                  "zh-CN":
                    "尝试之前的备份保存在：\n{backup}\n\n再试一次也会同样失败，所以这个版本不会重试。更新的 Moss 版本可能可以升级它。\n\n原因：{reason}",
                  ja: "試行前のバックアップの場所:\n{backup}\n\nもう一度試しても同じように失敗するため、このバージョンは再試行しません。新しいバージョンの Moss ならアップグレードできる可能性があります。\n\n理由: {reason}",
                  ko: "시도 전 백업 위치:\n{backup}\n\n다시 시도해도 같은 방식으로 실패하므로 이 버전은 재시도하지 않습니다. 최신 버전의 Moss에서는 업그레이드할 수 있을 수도 있습니다.\n\n이유: {reason}",
                  de: "Eine Sicherung von vor dem Versuch liegt unter:\n{backup}\n\nEin erneuter Versuch würde genauso scheitern, daher versucht es diese Version nicht noch einmal. Eine neuere Moss-Version kann die Datenbank eventuell aktualisieren.\n\nGrund: {reason}",
                  fr: "Une sauvegarde d’avant la tentative se trouve dans :\n{backup}\n\nUn nouvel essai échouerait de la même manière, cette version ne réessaiera donc pas. Une version plus récente de Moss pourra peut-être la mettre à niveau.\n\nRaison : {reason}",
                  es: "Hay una copia de seguridad de antes del intento en:\n{backup}\n\nVolver a intentarlo fallaría de la misma forma, así que esta versión no lo reintentará. Una versión más reciente de Moss quizá pueda actualizarla.\n\nMotivo: {reason}",
                  "pt-BR":
                    "Um backup de antes da tentativa está em:\n{backup}\n\nTentar de novo falharia da mesma forma, então esta versão não vai tentar novamente. Uma versão mais nova do Moss talvez consiga atualizá-lo.\n\nMotivo: {reason}",
                  ru: "Резервная копия, сделанная перед попыткой, находится здесь:\n{backup}\n\nПовторная попытка завершится так же, поэтому эта версия не будет пробовать снова. Более новая версия Moss, возможно, сможет обновить базу.\n\nПричина: {reason}",
                  pl: "Kopia sprzed próby znajduje się w:\n{backup}\n\nPonowna próba zakończyłaby się tak samo, więc ta wersja jej nie ponowi. Nowsza wersja Moss może ją zaktualizować.\n\nPowód: {reason}",
                  sv: "En säkerhetskopia från före försöket finns i:\n{backup}\n\nEtt nytt försök skulle misslyckas på samma sätt, så den här versionen försöker inte igen. En nyare version av Moss kanske kan uppgradera den.\n\nOrsak: {reason}",
                },
                { backup: failure.backupPath, reason: failure.reason },
              )
            : desktopText({
                en: "Your database was not changed, and no provider or chat process was started. A newer Moss version may be able to open it.",
                "zh-CN":
                  "你的数据库没有被更改，也没有启动任何服务商或对话进程。更新的 Moss 版本可能可以打开它。",
                ja: "データベースは変更されておらず、プロバイダーやチャットのプロセスも起動していません。新しいバージョンの Moss なら開ける可能性があります。",
                ko: "데이터베이스는 변경되지 않았고 제공자나 채팅 프로세스도 시작되지 않았습니다. 최신 버전의 Moss에서는 열 수 있을 수도 있습니다.",
                de: "Deine Datenbank wurde nicht verändert, und es wurde kein Anbieter- oder Chat-Prozess gestartet. Eine neuere Moss-Version kann sie eventuell öffnen.",
                fr: "Votre base de données n’a pas été modifiée et aucun processus de fournisseur ou de conversation n’a démarré. Une version plus récente de Moss pourra peut-être l’ouvrir.",
                es: "Tu base de datos no se modificó y no se inició ningún proceso de proveedor ni de chat. Una versión más reciente de Moss quizá pueda abrirla.",
                "pt-BR":
                  "Seu banco de dados não foi alterado, e nenhum processo de provedor ou de conversa foi iniciado. Uma versão mais nova do Moss talvez consiga abri-lo.",
                ru: "База данных не изменена, процессы провайдеров и чатов не запускались. Более новая версия Moss, возможно, сможет её открыть.",
                pl: "Baza danych nie została zmieniona i nie uruchomiono żadnego procesu dostawcy ani czatu. Nowsza wersja Moss może ją otworzyć.",
                sv: "Databasen har inte ändrats och inga leverantörs- eller chattprocesser har startats. En nyare version av Moss kanske kan öppna den.",
              }),
          buttons: nativeDialogButtons(labels),
          defaultId: 0,
          cancelId: labels.length - 1,
          noLink: true,
        });
        const label = labels[result.response];
        if (label === "Download latest release" && releaseUrl !== null) {
          void shell.openExternal(releaseUrl);
          continue;
        }
        if (label === "Open logs") {
          await openDesktopLogDirectory();
          continue;
        }
        requestGracefulAppQuit(block.kind);
        return;
      }
    }

    if (block.kind === "migration-runtime-identity-mismatch") {
      await showBlockDialog({
        type: "error",
        title: desktopText({
          en: "Moss's server build does not match",
          "zh-CN": "Moss 的服务器版本不匹配",
          ja: "Moss のサーバーのバージョンが一致しません",
          ko: "Moss 서버 버전이 일치하지 않습니다",
          de: "Der Server-Build von Moss passt nicht",
          fr: "La version du serveur de Moss ne correspond pas",
          es: "La compilación del servidor de Moss no coincide",
          "pt-BR": "O build do servidor do Moss não corresponde",
          ru: "Версия сервера Moss не совпадает",
          pl: "Wersja serwera Moss się nie zgadza",
          sv: "Moss serverversion matchar inte",
        }),
        message: desktopText({
          en: "The desktop and server migration code came from different builds.",
          "zh-CN": "桌面端和服务器的迁移代码来自不同的构建。",
          ja: "デスクトップとサーバーの移行コードが別々のビルドから来ています。",
          ko: "데스크톱과 서버의 마이그레이션 코드가 서로 다른 빌드에서 왔습니다.",
          de: "Der Migrationscode von Desktop und Server stammt aus unterschiedlichen Builds.",
          fr: "Le code de migration du bureau et du serveur provient de versions différentes.",
          es: "El código de migración del escritorio y del servidor procede de compilaciones distintas.",
          "pt-BR": "O código de migração do desktop e do servidor vem de builds diferentes.",
          ru: "Код миграций приложения и сервера взят из разных сборок.",
          pl: "Kod migracji aplikacji i serwera pochodzi z różnych kompilacji.",
          sv: "Migreringskoden för skrivbordsappen och servern kommer från olika byggen.",
        }),
        detail: app.isPackaged
          ? desktopText({
              en: "Update or reinstall Moss before starting it again. The database was not opened.",
              "zh-CN": "请先更新或重新安装 Moss，再重新启动。数据库没有被打开。",
              ja: "Moss をアップデートまたは再インストールしてから、もう一度起動してください。データベースは開かれていません。",
              ko: "Moss를 업데이트하거나 다시 설치한 후 다시 시작하세요. 데이터베이스는 열리지 않았습니다.",
              de: "Aktualisiere oder installiere Moss neu, bevor du es wieder startest. Die Datenbank wurde nicht geöffnet.",
              fr: "Mettez à jour ou réinstallez Moss avant de le redémarrer. La base de données n’a pas été ouverte.",
              es: "Actualiza o reinstala Moss antes de volver a iniciarlo. La base de datos no se abrió.",
              "pt-BR":
                "Atualize ou reinstale o Moss antes de iniciá-lo novamente. O banco de dados não foi aberto.",
              ru: "Обновите или переустановите Moss, прежде чем запускать его снова. База данных не открывалась.",
              pl: "Zaktualizuj lub zainstaluj ponownie Moss, zanim uruchomisz go znowu. Baza danych nie została otwarta.",
              sv: "Uppdatera eller installera om Moss innan du startar det igen. Databasen öppnades inte.",
            })
          : desktopText({
              en: "Rebuild with bun run build:desktop before starting Moss again. The database was not opened.",
              "zh-CN": "请先运行 bun run build:desktop 重新构建，再启动 Moss。数据库没有被打开。",
              ja: "もう一度 Moss を起動する前に bun run build:desktop で再ビルドしてください。データベースは開かれていません。",
              ko: "Moss를 다시 시작하기 전에 bun run build:desktop으로 다시 빌드하세요. 데이터베이스는 열리지 않았습니다.",
              de: "Baue Moss mit bun run build:desktop neu, bevor du es wieder startest. Die Datenbank wurde nicht geöffnet.",
              fr: "Recompilez avec bun run build:desktop avant de redémarrer Moss. La base de données n’a pas été ouverte.",
              es: "Vuelve a compilar con bun run build:desktop antes de iniciar Moss de nuevo. La base de datos no se abrió.",
              "pt-BR":
                "Recompile com bun run build:desktop antes de iniciar o Moss novamente. O banco de dados não foi aberto.",
              ru: "Пересоберите приложение командой bun run build:desktop, прежде чем снова запускать Moss. База данных не открывалась.",
              pl: "Przed ponownym uruchomieniem Moss przebuduj go poleceniem bun run build:desktop. Baza danych nie została otwarta.",
              sv: "Bygg om med bun run build:desktop innan du startar Moss igen. Databasen öppnades inte.",
            }),
        buttons: nativeDialogButtons(["Quit"]),
        defaultId: 0,
        noLink: true,
      });
      requestGracefulAppQuit("migration bundle identity mismatch");
      return;
    }

    if (block.kind === "migration-recovery-required") {
      const result = await showBlockDialog({
        type: "warning",
        title: desktopText({
          en: "Moss needs to recover its database",
          "zh-CN": "Moss 需要恢复数据库",
          ja: "Moss はデータベースを復旧する必要があります",
          ko: "Moss에서 데이터베이스를 복구해야 합니다",
          de: "Moss muss seine Datenbank wiederherstellen",
          fr: "Moss doit récupérer sa base de données",
          es: "Moss necesita recuperar su base de datos",
          "pt-BR": "O Moss precisa recuperar o banco de dados",
          ru: "Moss нужно восстановить базу данных",
          pl: "Moss musi odzyskać bazę danych",
          sv: "Moss behöver återställa sin databas",
        }),
        message: desktopText({
          en: "A database migration did not finish safely.",
          "zh-CN": "有一次数据库迁移没有安全完成。",
          ja: "データベースの移行が安全に完了しませんでした。",
          ko: "데이터베이스 마이그레이션이 안전하게 완료되지 않았습니다.",
          de: "Eine Datenbankmigration wurde nicht sicher abgeschlossen.",
          fr: "Une migration de la base de données ne s’est pas terminée en toute sécurité.",
          es: "Una migración de la base de datos no terminó de forma segura.",
          "pt-BR": "Uma migração do banco de dados não terminou com segurança.",
          ru: "Миграция базы данных не завершилась безопасно.",
          pl: "Migracja bazy danych nie zakończyła się bezpiecznie.",
          sv: "En databasmigrering slutfördes inte på ett säkert sätt.",
        }),
        detail: desktopText({
          en: "Restart Moss to open the verified backup recovery flow. Provider and chat processes will remain stopped until recovery completes.",
          "zh-CN":
            "请重启 Moss 以打开已验证备份的恢复流程。恢复完成前，服务商和对话进程会保持停止。",
          ja: "Moss を再起動して、検証済みバックアップからの復旧を開始してください。復旧が完了するまで、プロバイダーとチャットのプロセスは停止したままです。",
          ko: "Moss를 다시 시작해 검증된 백업 복구 과정을 여세요. 복구가 끝날 때까지 제공자와 채팅 프로세스는 중지된 상태로 유지됩니다.",
          de: "Starte Moss neu, um die Wiederherstellung aus der überprüften Sicherung zu öffnen. Anbieter- und Chat-Prozesse bleiben bis zum Abschluss gestoppt.",
          fr: "Redémarrez Moss pour lancer la récupération depuis la sauvegarde vérifiée. Les processus des fournisseurs et des conversations restent arrêtés jusqu’à la fin de la récupération.",
          es: "Reinicia Moss para abrir la recuperación desde la copia verificada. Los procesos de proveedores y de chat seguirán detenidos hasta que termine la recuperación.",
          "pt-BR":
            "Reinicie o Moss para abrir a recuperação a partir do backup verificado. Os processos de provedores e de conversas continuarão parados até a recuperação terminar.",
          ru: "Перезапустите Moss, чтобы начать восстановление из проверенной копии. До его завершения процессы провайдеров и чатов останутся остановленными.",
          pl: "Uruchom ponownie Moss, aby rozpocząć odzyskiwanie z zweryfikowanej kopii. Do jego zakończenia procesy dostawców i czatów pozostaną zatrzymane.",
          sv: "Starta om Moss för att öppna återställningen från den verifierade säkerhetskopian. Leverantörs- och chattprocesserna förblir stoppade tills återställningen är klar.",
        }),
        buttons: nativeDialogButtons(["Restart and recover", "Quit"]),
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (result.response === 0) {
        app.relaunch();
        requestGracefulAppQuit("migration recovery required");
      } else {
        requestGracefulAppQuit("migration recovery declined");
      }
      return;
    }

    // The window draws the block itself (Chinese copy, retry, log location). The
    // native dialog is only the fallback for a window that never loads.
    setBackendStartupFailure(
      databaseLockedStartupFailure({
        ownerPid: block.ownerPid,
        appVersion: app.getVersion(),
        platform: `${process.platform} ${process.arch}`,
        output: lastBackendFailureDetail ?? "",
        logFilePath: Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME),
      }),
    );
    const shownInWindow = await waitForStartupFailureRenderer({
      isPresent: hasBackendStartupFailureRenderer,
      subscribe: onBackendStartupFailureRenderer,
      timeoutMs: STARTUP_BLOCK_RENDERER_WAIT_MS,
    });
    writeDesktopLogHeader(
      `database lifecycle lock blocked startup ownerPid=${block.ownerPid ?? "unknown"} shownIn=${shownInWindow ? "window" : "native-dialog"}`,
    );
    if (shownInWindow || isQuitting) return;
    // A window that loads while the native dialog is open takes over: the
    // dialog closes and the person answers in the window instead.
    const windowTookOver = new AbortController();
    const stopWatchingWindow = onBackendStartupFailureRenderer(() => {
      if (hasBackendStartupFailureRenderer()) windowTookOver.abort();
    });
    const processDetail =
      block.ownerPid === null
        ? desktopText({
            en: "Moss could not verify the database lock. The lock may be left over from an interrupted startup, or another server may still be using it.",
            "zh-CN":
              "Moss 无法验证数据库锁。这个锁可能是上次启动中断后留下的，也可能有其他服务器仍在使用它。",
            ja: "Moss はデータベースのロックを確認できませんでした。このロックは中断された起動の名残か、別のサーバーがまだ使用している可能性があります。",
            ko: "Moss가 데이터베이스 잠금을 확인하지 못했습니다. 중단된 시작에서 남은 잠금이거나 다른 서버가 아직 사용 중일 수 있습니다.",
            de: "Moss konnte die Datenbanksperre nicht überprüfen. Sie stammt vielleicht von einem abgebrochenen Start, oder ein anderer Server verwendet sie noch.",
            fr: "Moss n’a pas pu vérifier le verrou de la base de données. Il reste peut-être d’un démarrage interrompu, ou un autre serveur l’utilise encore.",
            es: "Moss no pudo verificar el bloqueo de la base de datos. Puede ser un resto de un inicio interrumpido, o puede que otro servidor aún lo esté usando.",
            "pt-BR":
              "O Moss não conseguiu verificar o bloqueio do banco de dados. Ele pode ter sobrado de uma inicialização interrompida, ou outro servidor ainda pode estar usando-o.",
            ru: "Moss не удалось проверить блокировку базы данных. Она могла остаться после прерванного запуска, или её всё ещё использует другой сервер.",
            pl: "Moss nie może zweryfikować blokady bazy danych. Mogła zostać po przerwanym uruchomieniu albo nadal używa jej inny serwer.",
            sv: "Moss kunde inte verifiera databaslåset. Det kan vara kvar från en avbruten start, eller så används det fortfarande av en annan server.",
          })
        : desktopText(
            {
              en: "Another Moss server (process {pid}) is already using this database.",
              "zh-CN": "另一个 Moss 服务器（进程 {pid}）正在使用这个数据库。",
              ja: "別の Moss サーバー（プロセス {pid}）がこのデータベースを使用しています。",
              ko: "다른 Moss 서버(프로세스 {pid})가 이미 이 데이터베이스를 사용 중입니다.",
              de: "Ein anderer Moss-Server (Prozess {pid}) verwendet diese Datenbank bereits.",
              fr: "Un autre serveur Moss (processus {pid}) utilise déjà cette base de données.",
              es: "Otro servidor de Moss (proceso {pid}) ya está usando esta base de datos.",
              "pt-BR":
                "Outro servidor do Moss (processo {pid}) já está usando este banco de dados.",
              ru: "Другой сервер Moss (процесс {pid}) уже использует эту базу данных.",
              pl: "Inny serwer Moss (proces {pid}) już używa tej bazy danych.",
              sv: "En annan Moss-server (process {pid}) använder redan databasen.",
            },
            { pid: block.ownerPid },
          );
    for (;;) {
      const result = await showBlockDialog({
        type: "warning",
        title:
          block.ownerPid === null
            ? desktopText({
                en: "Moss could not verify database ownership",
                "zh-CN": "Moss 无法确认数据库的占用者",
                ja: "Moss はデータベースの使用元を確認できませんでした",
                ko: "Moss가 데이터베이스 사용 주체를 확인하지 못했습니다",
                de: "Moss konnte nicht feststellen, wer die Datenbank verwendet",
                fr: "Moss n’a pas pu vérifier qui utilise la base de données",
                es: "Moss no pudo verificar quién usa la base de datos",
                "pt-BR": "O Moss não conseguiu verificar quem está usando o banco de dados",
                ru: "Moss не удалось определить, кто использует базу данных",
                pl: "Moss nie może ustalić, kto używa bazy danych",
                sv: "Moss kunde inte verifiera vem som använder databasen",
              })
            : desktopText({
                en: "Moss is already running elsewhere",
                "zh-CN": "Moss 已在其他地方运行",
                ja: "Moss はすでに別の場所で実行されています",
                ko: "Moss가 이미 다른 곳에서 실행 중입니다",
                de: "Moss läuft bereits an anderer Stelle",
                fr: "Moss est déjà en cours d’exécution ailleurs",
                es: "Moss ya se está ejecutando en otro lugar",
                "pt-BR": "O Moss já está em execução em outro lugar",
                ru: "Moss уже запущен в другом месте",
                pl: "Moss działa już w innym miejscu",
                sv: "Moss körs redan någon annanstans",
              }),
        message:
          block.ownerPid === null
            ? desktopText({
                en: "Moss could not safely open your local data.",
                "zh-CN": "Moss 无法安全地打开你的本地数据。",
                ja: "Moss はローカルデータを安全に開けませんでした。",
                ko: "Moss가 로컬 데이터를 안전하게 열 수 없습니다.",
                de: "Moss konnte deine lokalen Daten nicht sicher öffnen.",
                fr: "Moss n’a pas pu ouvrir vos données locales en toute sécurité.",
                es: "Moss no pudo abrir tus datos locales de forma segura.",
                "pt-BR": "O Moss não conseguiu abrir seus dados locais com segurança.",
                ru: "Moss не удалось безопасно открыть ваши локальные данные.",
                pl: "Moss nie może bezpiecznie otworzyć Twoich danych lokalnych.",
                sv: "Moss kunde inte öppna dina lokala data på ett säkert sätt.",
              })
            : desktopText({
                en: "Your local Moss data is in use by another process.",
                "zh-CN": "你的本地 Moss 数据正被另一个进程使用。",
                ja: "ローカルの Moss データが別のプロセスで使用されています。",
                ko: "로컬 Moss 데이터를 다른 프로세스가 사용 중입니다.",
                de: "Deine lokalen Moss-Daten werden von einem anderen Prozess verwendet.",
                fr: "Vos données Moss locales sont utilisées par un autre processus.",
                es: "Otro proceso está usando tus datos locales de Moss.",
                "pt-BR": "Seus dados locais do Moss estão sendo usados por outro processo.",
                ru: "Ваши локальные данные Moss используются другим процессом.",
                pl: "Twoje lokalne dane Moss są używane przez inny proces.",
                sv: "Dina lokala Moss-data används av en annan process.",
              }),
        detail:
          `${processDetail}\n\n` +
          desktopText({
            en: "Close any other Moss app or development server using this data, then try again. If this keeps happening, open the logs to see the underlying lock error. Your data has not been changed.",
            "zh-CN":
              "请关闭正在使用这些数据的其他 Moss 应用或开发服务器，然后重试。如果问题持续出现，请打开日志查看底层的锁错误。你的数据没有被更改。",
            ja: "このデータを使用しているほかの Moss アプリや開発サーバーを閉じてから、もう一度お試しください。繰り返し発生する場合は、ログを開いて根本のロックエラーを確認してください。データは変更されていません。",
            ko: "이 데이터를 사용하는 다른 Moss 앱이나 개발 서버를 닫은 후 다시 시도하세요. 계속 발생하면 로그를 열어 원인이 된 잠금 오류를 확인하세요. 데이터는 변경되지 않았습니다.",
            de: "Schließe andere Moss-Apps oder Entwicklungsserver, die diese Daten verwenden, und versuche es erneut. Wenn das weiter passiert, öffne die Protokolle, um den zugrunde liegenden Sperrfehler zu sehen. Deine Daten wurden nicht verändert.",
            fr: "Fermez toute autre app Moss ou tout serveur de développement qui utilise ces données, puis réessayez. Si le problème persiste, ouvrez les journaux pour voir l’erreur de verrou sous-jacente. Vos données n’ont pas été modifiées.",
            es: "Cierra cualquier otra app de Moss o servidor de desarrollo que use estos datos y vuelve a intentarlo. Si sigue ocurriendo, abre los registros para ver el error de bloqueo subyacente. Tus datos no se han modificado.",
            "pt-BR":
              "Feche qualquer outro app do Moss ou servidor de desenvolvimento que use esses dados e tente novamente. Se continuar acontecendo, abra os logs para ver o erro de bloqueio subjacente. Seus dados não foram alterados.",
            ru: "Закройте другие приложения Moss или серверы разработки, использующие эти данные, и повторите попытку. Если ошибка повторяется, откройте журналы, чтобы увидеть исходную ошибку блокировки. Ваши данные не изменены.",
            pl: "Zamknij inne aplikacje Moss lub serwery deweloperskie używające tych danych i spróbuj ponownie. Jeśli problem się powtarza, otwórz logi, aby zobaczyć źródłowy błąd blokady. Twoje dane nie zostały zmienione.",
            sv: "Stäng andra Moss-appar eller utvecklingsservrar som använder de här data och försök igen. Om det fortsätter att hända kan du öppna loggarna och se det underliggande låsfelet. Dina data har inte ändrats.",
          }) +
          `\n\n${desktopText({ en: "Log file:", "zh-CN": "日志文件：", ja: "ログファイル:", ko: "로그 파일:", de: "Protokolldatei:", fr: "Fichier journal :", es: "Archivo de registro:", "pt-BR": "Arquivo de log:", ru: "Файл журнала:", pl: "Plik logu:", sv: "Loggfil:" })}\n${Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME)}`,
        buttons: nativeDialogButtons(["Try again", "Open logs", "Quit"]),
        defaultId: 0,
        cancelId: 2,
        noLink: true,
        signal: windowTookOver.signal,
      });
      if (windowTookOver.signal.aborted) {
        stopWatchingWindow();
        return;
      }
      if (result.response === 1) {
        await openDesktopLogDirectory();
        continue;
      }
      stopWatchingWindow();
      if (result.response === 0) {
        // Let a fast failed retry present the block again instead of racing this
        // dialog task's finalizer and leaving the window inert.
        backendLifecycleDialogInFlight = null;
        await restartBackendAfterCrash("database lifecycle lock retry", "lifecycle");
      } else {
        requestGracefulAppQuit("database lifecycle lock");
      }
      return;
    }
  })().finally(() => {
    if (backendLifecycleDialogInFlight === task) {
      backendLifecycleDialogInFlight = null;
    }
  });
  backendLifecycleDialogInFlight = task;
}

async function restartBackendAfterCrash(
  reason: string,
  trigger: BackendStartTrigger = "crash-restart",
): Promise<void> {
  if (isQuitting || backendProcess) {
    return;
  }

  if (trigger === "lifecycle") {
    // Reset before reserving the port so a user-driven retry gets a full restart
    // budget even when the retry itself fails before the process is spawned.
    backendSupervision.reset();
  }

  cancelBackendReadinessWait();
  // The aborted observer settles on a later microtask. Clear its identity now
  // so the replacement child always gets a fresh readiness observation even
  // when the renderer window survived the crash.
  backendInitialWindowOpenInFlight = null;
  try {
    await reserveBackendEndpoint("backend restart");
  } catch (error) {
    scheduleBackendRestart(
      `failed to reserve restart port after ${reason}: ${formatErrorMessage(error)}`,
    );
    return;
  }

  startBackend(trigger);
  ensureInitialBackendWindowOpen(backendHttpUrl);
}

/**
 * "lifecycle" covers every deliberate start — bootstrap, a failed update install
 * handing the backend back, or a user-driven retry — and clears the crash backoff
 * and circuit breaker. Only the supervised crash path keeps the failure count.
 */
type BackendStartTrigger = "lifecycle" | "crash-restart";

/**
 * Emits beta.installed once, on the first backend readiness while the
 * install-pending marker exists. The marker is written when the install id is
 * created, so a first launch whose backend never came up reports on the next
 * launch instead. The server consumes any pending import marker before it
 * listens, so import-result.json is final at this point.
 */
let betaInstalledEventEmitted = false;
function maybeTrackBetaInstalled(): void {
  if (!betaDiagnostics || betaInstalledEventEmitted || !betaDiagnostics.hasInstallPending()) {
    return;
  }
  betaInstalledEventEmitted = true;
  const result = readBetaImportResult(BASE_DIR);
  trackBetaDiagnostics("beta.installed", {
    kind: "beta",
    outcome: result === null ? "fresh" : result.ok ? "imported" : "import-failed",
  });
  betaDiagnostics.clearInstallPending();
}

function startBackend(trigger: BackendStartTrigger = "lifecycle"): void {
  if (isQuitting || backendProcess) return;
  // Recovery owns the database until it clears the marker. Callers that restart
  // the backend after an unrelated failure — a given-up update install, say —
  // must not hand it a database the user is being asked how to repair.
  if (desktopStartupBlockedForDatabaseRestore) {
    writeDesktopLogHeader("backend start suppressed while migration recovery is pending");
    return;
  }

  if (trigger === "lifecycle") {
    backendSupervision.reset();
    setBackendStartupFailure(null);
  }

  const backendEntry = resolveBackendEntry();
  if (!FS.existsSync(backendEntry)) {
    scheduleBackendRestart(`missing server entry at ${backendEntry}`);
    return;
  }

  const child = ChildProcess.spawn(process.execPath, [...backendNodeArgs(), backendEntry], {
    cwd: resolveBackendCwd(),
    // In Electron main, process.execPath points to the Electron binary.
    // Run the child in Node mode so this backend process does not become a GUI app instance.
    env: {
      ...backendEnv(),
      // Most of a backend boot is compiling its modules; Node keeps the result on disk.
      ...backendCompileCacheEnv(process.env, backendCompileCacheDir()),
      ELECTRON_RUN_AS_NODE: "1",
      MOSS_DESKTOP_PARENT_STDIN: "1",
      MOSS_SERVER_ENTRY: backendEntry,
      MOSS_CANVAS_BUNDLE_DIR: resolveBundledMossCanvasRoot(),
      MOSS_CANVAS_STATIC_DIR: app.isPackaged
        ? Path.join(resolveBundledMossCanvasRoot(), "apps", "codex-canvas", "dist")
        : process.env.MOSS_CANVAS_STATIC_DIR ||
          Path.join(resolveBundledMossCanvasRoot(), "apps", "codex-canvas", "dist"),
    },
    // On Windows, a non-detached Node child causes libuv to put the Electron
    // main process into its global kill-on-close Job. Keep the backend in its
    // own process group; shutdown still owns and waits for this ChildProcess.
    detached: process.platform === "win32",
    // Keep stdin open for the desktop lifetime so a detached backend can release
    // its database and provider children after the desktop crashes.
    // Keep output piped in every environment so startup blockers and readiness
    // are observable even when packaged log setup is unavailable. The fourth
    // pipe carries the browser-host capability and must never be inherited.
    stdio: ["pipe", "pipe", "pipe", "pipe"],
  });
  child.stdin.on("error", (error) => {
    if (!isBrokenPipeError(error)) {
      safeConsoleError("[desktop] backend owner pipe failed", error);
    }
  });
  const capabilityPipe = child.stdio[DESKTOP_BROWSER_HOST_CAPABILITY_FD];
  if (capabilityPipe && "end" in capabilityPipe) {
    capabilityPipe.on("error", (error) => {
      if (!isBrokenPipeError(error)) {
        safeConsoleError("[desktop] failed to deliver browser host capability", error);
      }
    });
    capabilityPipe.end(DESKTOP_BROWSER_HOST_CAPABILITY);
  } else {
    child.kill();
    scheduleBackendRestart("browser host capability pipe was unavailable");
    return;
  }
  const listeningDetector = new ServerListeningDetector();
  const startupBlockDetector = new BackendStartupBlockDetector();
  const outputTailDetector = new BackendOutputTailDetector();
  backendListeningDetector = listeningDetector;
  backendProcess = child;
  cuaDriverHost?.resume();
  try {
    publishHoolaCanvasBridgeDescriptor();
  } catch {
    removeHoolaCanvasBridgeDescriptor();
    console.warn("[desktop] Failed to publish Hoola canvas bridge descriptor");
  }
  const backendBaseUrl = backendHttpUrl;
  let backendSessionClosed = false;
  const closeBackendSession = (details: string) => {
    if (backendSessionClosed) return;
    backendSessionClosed = true;
    writeBackendSessionBoundary("END", details);
  };
  writeBackendSessionBoundary(
    "START",
    `pid=${child.pid ?? "unknown"} port=${backendPort} cwd=${resolveBackendCwd()}`,
  );
  const backendLogDestination = backendLogSink;
  const backendOutputCapture = captureBackendProcessOutput({
    stdout: child.stdout,
    stderr: child.stderr,
    ...(backendLogDestination ? { writeLog: (chunk) => backendLogDestination.write(chunk) } : {}),
    writeStdout: (chunk) => {
      process.stdout.write(chunk);
    },
    writeStderr: (chunk) => {
      process.stderr.write(chunk);
    },
    detectors: [
      listeningDetector,
      startupBlockDetector,
      outputTailDetector,
      ...(betaDiagnostics
        ? [
            new BackendIssueDetector((issue) => {
              betaDiagnostics.trackIssue("main", issue);
            }),
          ]
        : []),
    ],
  });

  // Readiness is authoritative even when the optional log marker is delayed or
  // absent. A successful spawn alone must never reset crash supervision.
  const startupHealthMonitor = monitorBackendStartupHealth({
    waitUntilReady: (signal) =>
      waitForHttpReady(backendBaseUrl, {
        path: "/health",
        timeoutMs: null,
        signal,
        isReady: isBackendStartupReadyResponse,
      }),
    isCurrent: () => backendProcess === child,
    onReady: () => {
      backendSupervision.recordReadiness();
      // Startup blocks are classified only before readiness; stop scanning
      // every later output chunk for the rest of this backend's life.
      startupBlockDetector.freeze();
      maybeTrackBetaInstalled();
    },
  });

  child.on("error", (error) => {
    startupHealthMonitor.abort();
    if (backendListeningDetector === listeningDetector) {
      listeningDetector.fail(error);
      backendListeningDetector = null;
    }
    if (backendProcess === child) {
      backendProcess = null;
    }
    closeBackendSession(`pid=${child.pid ?? "unknown"} error=${error.message}`);
    lastBackendFailureDetail = error.message;
    scheduleBackendRestart(error.message);
  });

  child.on("exit", (code, signal) => {
    if (!isQuitting) codeUpdateHealth.problem(`backend exit code=${code ?? "null"}`);
    startupHealthMonitor.abort();
    backendLinkDropLog.recordBackendExit(`code=${code ?? "null"} signal=${signal ?? "null"}`);
    // Output can drain after a failed stop has restored the app's running state.
    const expectedExit = isQuitting;
    if (backendListeningDetector === listeningDetector) {
      listeningDetector.fail(
        new Error(
          `backend exited before logging readiness (code=${code ?? "null"} signal=${signal ?? "null"})`,
        ),
      );
      backendListeningDetector = null;
    }
    if (backendProcess === child) {
      backendProcess = null;
    }
    void backendOutputCapture.drained.then(() => {
      closeBackendSession(
        `pid=${child.pid ?? "unknown"} code=${code ?? "null"} signal=${signal ?? "null"}`,
      );
      if (isQuitting || backendChildrenStoppedOnPurpose.has(child)) return;
      const startupBlock = startupBlockDetector.read();
      if (startupBlock) {
        // The window's "copy details" shows the backend's own error lines.
        lastBackendFailureDetail = outputTailDetector.read();
        handleBackendStartupBlock(startupBlock);
        return;
      }
      const reason = `code=${code ?? "null"} signal=${signal ?? "null"}`;
      lastBackendFailureDetail = outputTailDetector.read();
      writeDesktopLogHeader(
        `backend exited unexpectedly ${reason} lastError=${backendExitLogDetail(lastBackendFailureDetail) || "none"}`,
      );
      if (!expectedExit)
        trackBetaDiagnostics("app.child-process-crash", {
          kind: "crash",
          processType: "backend",
          reason,
          // Guarded explicitly: on stable builds betaDiagnostics is null and the
          // log file must not be touched at all.
          logTail: betaDiagnostics
            ? readLogTail(Path.join(LOG_DIR, BACKEND_LOG_FILE_NAME))
            : undefined,
        });
      scheduleBackendRestart(reason);
    });
  });
}

function takeBackendProcessForShutdown(): ChildProcess.ChildProcess | null {
  cancelBackendReadinessWait();
  backendListeningDetector = null;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }

  const child = backendProcess;
  backendProcess = null;
  return child;
}

async function stopBackendAndWaitForExit(): Promise<void> {
  await cuaDriverHost?.suspend();
  const child = takeBackendProcessForShutdown();
  if (!child) return;
  const backendChild = child;
  if (backendChild.exitCode !== null || backendChild.signalCode !== null) return;

  if (process.platform === "win32") {
    // Keep only fixed lifecycle categories here: never log the loopback URL,
    // shutdown credential, or arbitrary transport errors.
    const logShutdown = (detail: string) => {
      try {
        writeDesktopLogHeader(`Windows backend shutdown ${detail}`);
      } catch {
        // Diagnostics cannot change the owned child's shutdown outcome.
      }
    };
    try {
      const result = await stopWindowsBackendAndWait({
        child: backendChild,
        backendHttpUrl,
        shutdownToken: DESKTOP_BACKEND_SHUTDOWN_TOKEN,
        forceKillDelayMs: BACKEND_FORCE_KILL_DELAY_MS,
        timeoutMs: BACKEND_SHUTDOWN_TIMEOUT_MS,
        startRequest: (input) => {
          logShutdown("request started");
          try {
            const request = startDesktopBackendShutdownRequest(input);
            void request.outcome.then(
              (outcome) =>
                logShutdown(
                  outcome.type === "response"
                    ? `request response status=${outcome.statusCode}`
                    : `request ${outcome.type}`,
                ),
              () => logShutdown("request rejected"),
            );
            return request;
          } catch (error) {
            logShutdown("request construction failed");
            throw error;
          }
        },
        forceTerminate: (ownedChild) => {
          logShutdown("fallback requested");
          try {
            logShutdown(`fallback sent=${ownedChild.kill("SIGTERM")}`);
          } catch (error) {
            logShutdown("fallback failed");
            throw error;
          }
        },
      });
      logShutdown(
        `result=${result.type} forced=${result.forced} exitCode=${backendChild.exitCode} signal=${backendChild.signalCode}`,
      );
      requireWindowsBackendExit(result);
    } catch (error) {
      backendProcess = retainLiveBackendAfterShutdownFailure(backendProcess, backendChild);
      throw error;
    }
    return;
  }

  try {
    await stopPosixBackendAndWait({
      child: backendChild,
      backendHttpUrl,
      shutdownToken: DESKTOP_BACKEND_SHUTDOWN_TOKEN,
      terminateDelayMs: POSIX_BACKEND_TERMINATE_DELAY_MS,
      forceKillDelayMs: POSIX_BACKEND_FORCE_KILL_DELAY_MS,
      timeoutMs: POSIX_BACKEND_SHUTDOWN_TIMEOUT_MS,
    });
  } catch (error) {
    backendProcess = retainLiveBackendAfterShutdownFailure(backendProcess, backendChild);
    throw error;
  }
}

/** Stop every desktop-owned remote runtime before Electron is allowed to quit.
 * SSH cleanup has a proof-bearing async contract: a rejected proof must keep the
 * app's shutdown failure visible instead of letting will-quit abandon a proxy. */
async function stopDesktopOwnedRuntimesAndBackend(): Promise<void> {
  remoteComputersManager?.dispose();
  const results = await Promise.allSettled([
    stopBackendAndWaitForExit(),
    sshConnectionManager?.dispose() ?? Promise.resolve(),
  ]);
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failed) throw failed.reason;
}

async function disposeBrowserHostPipeServerForShutdown(reason: string): Promise<void> {
  disposeComputerDesktopLifecycle?.();
  disposeComputerDesktopLifecycle = undefined;
  escapeKillSwitchMonitor?.dispose();
  escapeKillSwitchMonitor = undefined;
  audioLevelMonitor?.dispose();
  audioLevelMonitor = undefined;
  audioLevelSubscribers.clear();
  linuxEscapeKillSwitchMonitor?.dispose();
  linuxEscapeKillSwitchMonitor = undefined;
  await cuaDriverHost?.dispose();
  cuaDriverHost = undefined;
  computerFrameTap = undefined;
  cuaHostEndpoint = undefined;
  const pipeServer = browserHostPipeServer;
  browserHostPipeServer = null;
  if (!pipeServer) return;

  try {
    await pipeServer.dispose();
  } catch (error: unknown) {
    const message = formatErrorMessage(error);
    writeDesktopLogHeader(`${reason} browser host pipe dispose failed message=${message}`);
    console.warn(`[desktop] Failed to dispose browser host pipe during ${reason}: ${message}`);
  }
}

function hideDesktopWindowForImmediateQuit(): void {
  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    return;
  }
  try {
    if (process.platform === "win32") {
      window.setSkipTaskbar(true);
    }
    window.hide();
  } catch (error: unknown) {
    writeDesktopLogHeader(`hide window for quit failed message=${formatErrorMessage(error)}`);
  }
}

// Keeps Electron alive long enough for backend finalizers to reap provider child processes.
async function shutdownDesktopRuntime(reason: string): Promise<void> {
  if (desktopShutdownPromise) {
    return desktopShutdownPromise;
  }

  isQuitting = true;
  hideDesktopWindowForImmediateQuit();
  staticSnapshotProgress.close();
  backendLinkDropLog.finish("app-quit");
  writeDesktopLogHeader(`${reason} shutdown start`);
  const shutdown = runAfterDesktopShutdown(
    stopDesktopOwnedRuntimesAndBackend(),
    async () => {
      clearUpdateBackgroundBlurTimer();
      clearUpdateCheckTimeoutTimer();
      clearUpdatePollTimer();
      cancelBackendReadinessWait();
      appSnapManager?.dispose();
      appSnapManager = null;
      appSnapCaptureOverlay?.dispose();
      appSnapCaptureOverlay = null;
      desktopPageAppsManager?.dispose();
      desktopPageAppsManager = null;
      realtimeVoiceShortcutManager?.dispose();
      realtimeVoiceShortcutManager = null;
      screen.removeListener("display-added", repositionRealtimeVoiceOverlayAfterDisplayChange);
      screen.removeListener("display-removed", repositionRealtimeVoiceOverlayAfterDisplayChange);
      screen.removeListener(
        "display-metrics-changed",
        repositionRealtimeVoiceOverlayAfterDisplayChange,
      );
      disposeRealtimeVoiceOverlay();
      await bundledMossCanvas.shutdown();
      await disposeBrowserHostPipeServerForShutdown(reason);
      browserManager.dispose();
      await browserVaultCapture.dispose();
      await browserSessionRestore?.shutdown();
      browserVault.dispose();
      restoreStdIoCapture?.();
      if (betaDiagnostics) {
        trackBetaDiagnostics("app.exit", { kind: "lifecycle" });
        await betaDiagnostics.dispose().catch(() => undefined);
      }
      desktopShutdownComplete = true;
      writeDesktopLogHeader(`${reason} shutdown cleanup complete`);
    },
    { runAfterShutdownFailure: true },
  );
  desktopShutdownPromise = shutdown;

  try {
    await shutdown;
    writeDesktopLogHeader(`${reason} shutdown complete`);
  } catch (error) {
    if (desktopShutdownPromise === shutdown) {
      desktopShutdownPromise = null;
    }
    throw error;
  } finally {
    // Release the persistent log descriptors after the final shutdown log.
    // A later quit-path write simply reopens the file; close() is idempotent.
    backendLogSink?.close();
    desktopLogSink?.close();
  }
}

function isMainRendererAvailable(): boolean {
  return Boolean(
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.webContents.isDestroyed() &&
    !mainWindow.webContents.isCrashed(),
  );
}

async function confirmRunningChatsThenQuit(reason: string): Promise<void> {
  if (
    !shouldPromptForRunningChatsBeforeQuit(reason) ||
    runningChatsQuitGuard.hasAllowedQuit() ||
    isQuitting ||
    desktopShutdownPromise !== null ||
    desktopShutdownComplete
  ) {
    requestGracefulAppQuit(reason);
    return;
  }

  const window = mainWindow;
  const updateDownloading = isAppUpdateDownloadInProgress();
  if (!isMainRendererAvailable()) {
    // Without a renderer only the main process can say what is running. Ask about a
    // download it owns; on macOS chats can also keep running with every window closed,
    // so keep the plain confirmation there. Otherwise quit straight away.
    const message = updateDownloading
      ? desktopText(
          {
            en: "A {app} update is still downloading. Quit anyway?",
            "zh-CN": "{app} 更新仍在下载。仍要退出吗？",
            ja: "{app} のアップデートをまだダウンロード中です。終了しますか？",
            ko: "{app} 업데이트를 아직 다운로드하고 있습니다. 그래도 종료할까요?",
            de: "Ein Update für {app} wird noch heruntergeladen. Trotzdem beenden?",
            fr: "Une mise à jour de {app} est encore en cours de téléchargement. Quitter quand même ?",
            es: "Todavía se está descargando una actualización de {app}. ¿Salir de todos modos?",
            "pt-BR": "Uma atualização do {app} ainda está sendo baixada. Sair mesmo assim?",
            ru: "Обновление {app} ещё загружается. Всё равно выйти?",
            pl: "Aktualizacja {app} wciąż się pobiera. Zakończyć mimo to?",
            sv: "En uppdatering av {app} laddas fortfarande ned. Vill du avsluta ändå?",
          },
          { app: APP_DISPLAY_NAME },
        )
      : process.platform === "darwin"
        ? desktopText(
            {
              en: "Quit {app}?",
              "zh-CN": "退出 {app}？",
              ja: "{app} を終了しますか？",
              ko: "{app}을(를) 종료할까요?",
              de: "{app} beenden?",
              fr: "Quitter {app} ?",
              es: "¿Salir de {app}?",
              "pt-BR": "Sair do {app}?",
              ru: "Завершить {app}?",
              pl: "Zakończyć {app}?",
              sv: "Avsluta {app}?",
            },
            { app: APP_DISPLAY_NAME },
          )
        : null;
    if (message === null) {
      requestGracefulAppQuit(reason);
      return;
    }
    nativeQuitConfirmationPromise ??= showDesktopConfirmDialog(message, null, getDesktopLocale())
      .catch((error) => {
        console.warn("[desktop] Failed to confirm app quit", error);
        return false;
      })
      .finally(() => {
        nativeQuitConfirmationPromise = null;
      });
    if (await nativeQuitConfirmationPromise) {
      requestGracefulAppQuit(reason);
    } else {
      explicitQuitRequested = false;
    }
    return;
  }
  const presentation = quitConfirmationPresentationForPlatform();
  const allowed = await runningChatsQuitGuard.askRenderer({
    send: (request) => {
      if (!isMainRendererAvailable() || !window) {
        throw new Error("Renderer unavailable.");
      }
      window.webContents.send(IPC.quitConfirmationRequest, request);
    },
    // The window is only brought forward when there is running work to show; an idle
    // app quits without flashing a hidden window.
    onPrompt: () => {
      if (!window || window.isDestroyed()) return;
      desktopPageAppsManager?.windowManager.leaveStandInForQuit();
      if (process.platform === "win32") window.setSkipTaskbar(false);
      showDesktopQuitConfirmationWindow(window, {
        background: isBackgroundDesktopLaunch(process.argv),
      });
    },
    isRendererAvailable: isMainRendererAvailable,
    updateDownloading,
    presentation,
  });
  if (!allowed) {
    explicitQuitRequested = false;
    writeDesktopLogHeader(`${reason} stayed because chats are still running`);
    return;
  }
  requestGracefulAppQuit(reason);
}

function ownMacAppBundlePath(): string {
  return Path.resolve(process.execPath, "..", "..", "..");
}

/**
 * Team id of the running app's signature, used to verify a downloaded beta
 * bundle before it is installed. Unsigned builds (dev, local, demo) yield
 * "not set" or a "not signed" exit — the install then skips the check. Any
 * other lookup failure on a packaged app resolves to "unavailable" so the
 * installer fails closed instead of silently skipping verification; a lookup
 * failure must never break startup.
 */
function ownAppTeamId(): ExpectedTeamId {
  if (process.platform !== "darwin" || !app.isPackaged) return null;
  try {
    const result = ChildProcess.spawnSync(
      "codesign",
      ["-dv", "--verbose=4", ownMacAppBundlePath()],
      { encoding: "utf8" },
    );
    if (result.status !== 0) {
      const output = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
      return /not signed|unsigned/i.test(output) ? null : "unavailable";
    }
    const teamId = /^TeamIdentifier=(\S+)$/m.exec(result.stderr ?? "")?.[1];
    if (teamId === undefined) return "unavailable";
    return teamId === "not set" ? null : teamId;
  } catch {
    return "unavailable";
  }
}

/** Only ever trash the packaged beta bundle this process runs from. */
function isTrashableBetaBundle(): boolean {
  return (
    desktopFlavor === "beta" &&
    process.platform === "darwin" &&
    app.isPackaged &&
    Path.basename(ownMacAppBundlePath()) === `${APP_DISPLAY_NAME}.app`
  );
}

function requestGracefulAppQuit(reason: string): void {
  if (isUpdaterInstallPreparing) {
    deferDesktopQuitUntilUpdaterSettles(reason);
    return;
  }

  explicitQuitRequested = true;

  void runAfterDesktopShutdown(shutdownDesktopRuntime(reason), () => app.quit()).catch(
    (error: unknown) => {
      captureSentryException(new Error("Moss desktop shutdown failed"), {
        errorSource: "desktop-shutdown",
        reason: reason.slice(0, 120),
        errorClass: error instanceof Error ? error.name.slice(0, 96) : "UnknownError",
      });
      void flushSentry();
      const message = formatErrorMessage(error);
      writeDesktopLogHeader(`${reason} shutdown failed message=${message}`);
      console.warn(`[desktop] Shutdown failed during ${reason}: ${message}`);
      app.exit(1);
    },
  );
}

/** Shared sandbox for SSH and paired computers. Remote content gets transport only,
 * never the local desktop bridge, keys, files, provider logins or settings IPC. */
function openRemoteComputerWorkspace(input: RemoteComputerWorkspaceInput) {
  return createRemoteComputerWorkspace(input, {
    preloadPath: Path.join(__dirname, "sshWorkspacePreload.js"),
    workspaceUrls: sshWorkspaceUrls,
    confirmExternalLink: async ({ window, name, url }) => {
      const result = await dialog.showMessageBox(window, {
        type: "question",
        buttons: [
          desktopText({
            en: "Open",
            "zh-CN": "打开",
            ja: "開く",
            ko: "열기",
            de: "Öffnen",
            fr: "Ouvrir",
            es: "Abrir",
            "pt-BR": "Abrir",
            ru: "Открыть",
            pl: "Otwórz",
            sv: "Öppna",
          }),
          desktopText({
            en: "Cancel",
            "zh-CN": "取消",
            ja: "キャンセル",
            ko: "취소",
            de: "Abbrechen",
            fr: "Annuler",
            es: "Cancelar",
            "pt-BR": "Cancelar",
            ru: "Отмена",
            pl: "Anuluj",
            sv: "Avbryt",
          }),
        ],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: desktopText({
          en: "Open link",
          "zh-CN": "打开链接",
          ja: "リンクを開く",
          ko: "링크 열기",
          de: "Link öffnen",
          fr: "Ouvrir le lien",
          es: "Abrir enlace",
          "pt-BR": "Abrir link",
          ru: "Открыть ссылку",
          pl: "Otwórz link",
          sv: "Öppna länk",
        }),
        message: desktopText(
          {
            en: "{name} wants to open a link in your browser.",
            "zh-CN": "「{name}」想在浏览器中打开一个链接。",
            ja: "「{name}」がブラウザでリンクを開こうとしています。",
            ko: "“{name}”에서 브라우저로 링크를 열려고 합니다.",
            de: "„{name}“ möchte einen Link in deinem Browser öffnen.",
            fr: "« {name} » veut ouvrir un lien dans votre navigateur.",
            es: "«{name}» quiere abrir un enlace en tu navegador.",
            "pt-BR": "“{name}” quer abrir um link no seu navegador.",
            ru: "«{name}» хочет открыть ссылку в браузере.",
            pl: "„{name}” chce otworzyć link w przeglądarce.",
            sv: "”{name}” vill öppna en länk i din webbläsare.",
          },
          { name },
        ),
        detail: url.length > 300 ? `${url.slice(0, 300)}…` : url,
      });
      return result.response === 0;
    },
    workspaceKinds: sshWorkspaceKinds,
    ...getIconOption(),
  });
}

function registerIpcHandlers(): void {
  sshConnectionManager ??= new SshConnectionManager({
    rootDir: Path.join(app.getPath("userData"), "ssh"),
    version: app.getVersion(),
    publicEnvironment: mergeMossProductionPublicConfigIntoEnv({}, desktopProductionPublicConfig(), {
      isPackaged: app.isPackaged,
    }),
    runtimeArchive: () =>
      FS.promises.readFile(
        app.isPackaged
          ? Path.join(process.resourcesPath, "ssh-runtime.tar.gz")
          : (process.env.MOSS_SSH_RUNTIME_ARCHIVE_PATH ??
              Path.resolve(__dirname, "../ssh-runtime.tar.gz")),
      ),
    openWorkspace: ({ id, name, origin, wsUrl, onClosed }) => {
      const transport = sshWorkspaceTransport(wsUrl);
      const workspace = openRemoteComputerWorkspace({
        id,
        name,
        origin,
        token: transport.token,
        onClosed,
        kind: "ssh",
      });
      void workspace.ready.catch(() => undefined);
      return workspace.close;
    },
  });
  remoteComputersManager ??= new RemoteComputersManager({
    rootDir: Path.join(app.getPath("userData"), "remote-computers"),
    keyStore: browserOsKeyStore,
    openWorkspace: async (input) => {
      const workspace = openRemoteComputerWorkspace({ ...input, kind: "paired" });
      await workspace.ready;
      return workspace.close;
    },
  });
  const requireRemoteComputersOwner = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error("Remote computer settings require the local Moss window.");
    return remoteComputersManager!;
  };
  for (const channel of Object.values(IPC.remoteComputers)) ipcMain.removeHandler(channel);
  ipcMain.handle(IPC.remoteComputers.list, (event) => requireRemoteComputersOwner(event).list());
  ipcMain.handle(IPC.remoteComputers.pair, (event, input) =>
    requireRemoteComputersOwner(event).pair(input),
  );
  ipcMain.handle(IPC.remoteComputers.cancelPairing, (event, id) =>
    requireRemoteComputersOwner(event).cancelPairing(id),
  );
  ipcMain.handle(IPC.remoteComputers.connect, (event, id) =>
    requireRemoteComputersOwner(event).connect(id),
  );
  ipcMain.handle(IPC.remoteComputers.disconnect, (event, id) =>
    requireRemoteComputersOwner(event).disconnect(id),
  );
  ipcMain.handle(IPC.remoteComputers.remove, (event, id) =>
    requireRemoteComputersOwner(event).remove(id),
  );
  const requireSshOwner = (event: Electron.IpcMainInvokeEvent) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw new Error("SSH settings require the local Moss window.");
    return sshConnectionManager!;
  };
  for (const channel of Object.values(IPC.ssh)) ipcMain.removeHandler(channel);
  ipcMain.handle(IPC.ssh.list, (event) => requireSshOwner(event).list());
  ipcMain.handle(IPC.ssh.listConfigHosts, (event) => requireSshOwner(event).listConfigHosts());
  ipcMain.handle(IPC.ssh.save, (event, input) => requireSshOwner(event).save(input));
  ipcMain.handle(IPC.ssh.remove, (event, id) => requireSshOwner(event).remove(id));
  ipcMain.handle(IPC.ssh.connect, (event, input) => requireSshOwner(event).connect(input));
  ipcMain.handle(IPC.ssh.disconnect, (event, id) => requireSshOwner(event).disconnect(id));
  ipcMain.handle(IPC.ssh.pickIdentity, async (event) => {
    requireSshOwner(event);
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: desktopText({
        en: "Choose SSH identity file",
        "zh-CN": "选择 SSH 身份文件",
        ja: "SSH ID ファイルを選択",
        ko: "SSH ID 파일 선택",
        de: "SSH-Identitätsdatei wählen",
        fr: "Choisir le fichier d’identité SSH",
        es: "Elegir archivo de identidad SSH",
        "pt-BR": "Escolher arquivo de identidade SSH",
        ru: "Выберите файл идентификации SSH",
        pl: "Wybierz plik tożsamości SSH",
        sv: "Välj SSH-identitetsfil",
      }),
      properties: ["openFile"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
  ipcMain.removeAllListeners(IPC.ssh.workspaceUrl);
  ipcMain.on(IPC.ssh.workspaceUrl, (event: IpcMainEvent) => {
    event.returnValue =
      event.senderFrame === event.sender.mainFrame
        ? (sshWorkspaceUrls.get(event.sender.id) ?? null)
        : null;
  });
  ipcMain.removeAllListeners(IPC.ssh.workspaceKind);
  ipcMain.on(IPC.ssh.workspaceKind, (event: IpcMainEvent) => {
    event.returnValue =
      event.senderFrame === event.sender.mainFrame
        ? (sshWorkspaceKinds.get(event.sender.id) ?? null)
        : null;
  });
  const registerIpcHandle = (
    channel: string,
    handler: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown,
  ): void => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        return await handler(event, ...args);
      } catch (error) {
        // IPC handlers intentionally rethrow so the renderer keeps its native
        // rejection contract; the static event gives Sentry a safe signal for
        // failures that callers handle instead of letting them escape globally.
        captureSentryException(new Error("Moss desktop IPC handler failed"), {
          errorSource: "desktop-ipc",
          channel: channel.slice(0, 120),
          errorClass: error instanceof Error ? error.name.slice(0, 96) : "UnknownError",
        });
        throw error;
      }
    });
  };

  const storageSnapshotPath = resolveMossStorageSnapshotPath(app.getPath("userData"));

  ipcMain.removeAllListeners(IPC.errorReports.get);
  ipcMain.on(IPC.errorReports.get, (event: IpcMainEvent) => {
    event.returnValue = desktopErrorReportsEnabled();
  });

  ipcMain.removeHandler(IPC.errorReports.set);
  registerIpcHandle(IPC.errorReports.set, async (_event, rawEnabled: unknown) => {
    if (typeof rawEnabled !== "boolean") return;
    // Applied before the save, so turning reports off works even if the disk doesn't.
    setDesktopErrorReportsEnabled(rawEnabled);
    await writeDesktopErrorReportsPreference(DESKTOP_ERROR_REPORTS_PATH, rawEnabled);
  });

  ipcMain.removeHandler(IPC.previewChannel.get);
  registerIpcHandle(IPC.previewChannel.get, async () => readPreviewChannelState());
  ipcMain.removeHandler(IPC.previewChannel.set);
  registerIpcHandle(IPC.previewChannel.set, async (_event, rawOn: unknown) => {
    if (typeof rawOn === "boolean") await writePreviewChannelMarker(rawOn);
    return readPreviewChannelState();
  });

  ipcMain.removeAllListeners(IPC.betaDiagnostics.enabled);
  ipcMain.on(IPC.betaDiagnostics.enabled, (event: IpcMainEvent) => {
    event.returnValue = Boolean(
      betaDiagnostics &&
      event.sender === mainWindow?.webContents &&
      event.senderFrame === event.sender.mainFrame,
    );
  });

  ipcMain.removeAllListeners(IPC.browser.webMcpCompatibilityPolicy);
  ipcMain.on(IPC.browser.webMcpCompatibilityPolicy, (event: IpcMainEvent) => {
    event.returnValue = browserManager.isWebMcpCompatibilityAllowed(event.sender.id);
  });

  ipcMain.removeAllListeners(IPC.storageMigration.read);
  ipcMain.on(IPC.storageMigration.read, (event: IpcMainEvent) => {
    event.returnValue = readMossStorageSnapshot(storageSnapshotPath);
  });

  ipcMain.removeHandler(IPC.storageMigration.acknowledge);
  registerIpcHandle(IPC.storageMigration.acknowledge, async () => {
    await acknowledgeMossStorageSnapshot(storageSnapshotPath);
  });

  ipcMain.removeAllListeners(IPC.wsUrl);
  ipcMain.on(IPC.wsUrl, (event: IpcMainEvent) => {
    // The backend port is reserved at runtime, so preload asks main for the
    // live URL instead of trusting build-time or inherited renderer env.
    event.returnValue =
      normalizeDesktopWsUrl(backendWsUrl) ?? resolveDesktopWsUrlFromEnv(process.env);
  });

  ipcMain.removeHandler(IPC.backendReady);
  ipcMain.handle(IPC.backendReady, async () => {
    await backendInitialWindowOpenInFlight;
  });

  ipcMain.removeAllListeners(IPC.backendLink);
  ipcMain.on(IPC.backendLink, (event: IpcMainEvent, input: unknown) => {
    // Shutdown closes the socket on purpose, and only the main window's transport counts,
    // so one drop stays one line however many windows are open.
    const window = mainWindow;
    if (
      isQuitting ||
      !window ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      event.sender.id !== window.webContents.id
    ) {
      return;
    }
    backendLinkDropLog.receive(input);
  });

  ipcMain.removeAllListeners(IPC.flushStorage);
  ipcMain.on(IPC.flushStorage, (event: IpcMainEvent) => {
    if (event.sender.isDestroyed()) return;
    flushRendererStorage(event.sender.session);
  });

  ipcMain.removeAllListeners(IPC.zoomFactor);
  ipcMain.on(IPC.zoomFactor, (event: IpcMainEvent) => {
    event.returnValue = event.sender.getZoomFactor();
  });

  ipcMain.removeAllListeners(IPC.pluginDeepLinks.subscribe);
  ipcMain.on(IPC.pluginDeepLinks.subscribe, (event: IpcMainEvent) => {
    const window = mainWindow;
    if (
      !window ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      event.sender.id !== window.webContents.id
    ) {
      return;
    }

    // A new preload/router subscription supersedes an attempt that may have
    // been lost during reload. The canonical route remains queued.
    pluginDeepLinkAckWatchdog.clear();
    pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
    pluginDeepLinkSubscriberWebContentsId = event.sender.id;
    resetPluginDeepLinkRetry();
    flushPendingPluginDeepLinkNavigation();
  });

  ipcMain.removeAllListeners(IPC.pluginDeepLinks.unsubscribe);
  ipcMain.on(IPC.pluginDeepLinks.unsubscribe, (event: IpcMainEvent) => {
    if (pluginDeepLinkSubscriberWebContentsId !== event.sender.id) {
      return;
    }
    pluginDeepLinkSubscriberWebContentsId = null;
    pluginDeepLinkAckWatchdog.clear();
    pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
    clearPluginDeepLinkRetryTimer();
  });

  ipcMain.removeAllListeners(IPC.pluginDeepLinks.result);
  ipcMain.on(IPC.pluginDeepLinks.result, (event: IpcMainEvent, value: unknown) => {
    const window = mainWindow;
    if (
      !window ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      event.sender.id !== window.webContents.id ||
      pluginDeepLinkSubscriberWebContentsId !== event.sender.id ||
      !isDesktopPluginDeepLinkNavigationResult(value)
    ) {
      return;
    }

    const delivery = pluginDeepLinkNavigationQueue.getInFlightDelivery(value.deliveryId);
    if (!delivery) {
      return;
    }
    pluginDeepLinkAckWatchdog.clear(value.deliveryId);
    if (!pluginDeepLinkNavigationQueue.settleDelivery(value.deliveryId, value.accepted)) {
      return;
    }
    lastPluginDeepLinkAudit = {
      deliveryIdSha256: Crypto.createHash("sha256").update(delivery.deliveryId).digest("hex"),
      coldStart: delivery.coldStart,
      source: delivery.source,
      rendererAcknowledged: value.accepted,
    };
    writeDesktopLogHeader(
      `Moss plugin deep-link renderer result source=${delivery.source} coldStart=${delivery.coldStart} accepted=${value.accepted} deliverySha256=${lastPluginDeepLinkAudit.deliveryIdSha256}`,
    );
    if (!value.accepted) {
      writeDesktopLogHeader("Moss plugin deep-link renderer navigation deferred for retry");
      schedulePluginDeepLinkRetry();
      return;
    }

    resetPluginDeepLinkRetry();
    writeDesktopLogHeader("Moss plugin deep-link renderer navigation acknowledged");
    focusDesktopWindow(window);
    flushPendingPluginDeepLinkNavigation();
  });

  ipcMain.removeHandler(IPC.pluginDeepLinks.getLastAudit);
  registerIpcHandle(IPC.pluginDeepLinks.getLastAudit, (event) => {
    const window = mainWindow;
    if (
      !window ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      event.sender.id !== window.webContents.id
    ) {
      return null;
    }
    return lastPluginDeepLinkAudit;
  });

  ipcMain.removeAllListeners(CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS.subscribe);
  ipcMain.on(CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS.subscribe, (event: IpcMainEvent) => {
    const window = mainWindow;
    if (
      !window ||
      window.isDestroyed() ||
      window.webContents.isDestroyed() ||
      event.sender.id !== window.webContents.id
    ) {
      return;
    }

    connectorOAuthSubscriberWebContentsId = event.sender.id;
    flushConnectorOAuthCallbacks();
  });

  ipcMain.removeAllListeners(CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS.unsubscribe);
  ipcMain.on(CONNECTOR_OAUTH_CALLBACK_IPC_CHANNELS.unsubscribe, (event: IpcMainEvent) => {
    if (connectorOAuthSubscriberWebContentsId === event.sender.id) {
      connectorOAuthSubscriberWebContentsId = null;
    }
  });

  ipcMain.removeHandler(IPC.pickFolder);
  registerIpcHandle(IPC.pickFolder, async () => {
    const owner = resolveMenuTargetWindow();
    const result = owner
      ? await dialog.showOpenDialog(owner, {
          title: desktopText({
            en: "Choose project folder",
            "zh-CN": "选择项目文件夹",
            ja: "プロジェクトフォルダーを選択",
            ko: "프로젝트 폴더 선택",
            de: "Projektordner wählen",
            fr: "Choisir le dossier du projet",
            es: "Elegir carpeta del proyecto",
            "pt-BR": "Escolher pasta do projeto",
            ru: "Выберите папку проекта",
            pl: "Wybierz folder projektu",
            sv: "Välj projektmapp",
          }),
          buttonLabel: desktopText({
            en: "Select folder",
            "zh-CN": "选择文件夹",
            ja: "フォルダーを選択",
            ko: "폴더 선택",
            de: "Ordner auswählen",
            fr: "Sélectionner le dossier",
            es: "Seleccionar carpeta",
            "pt-BR": "Selecionar pasta",
            ru: "Выбрать папку",
            pl: "Wybierz folder",
            sv: "Välj mapp",
          }),
          properties: ["openDirectory", "createDirectory"],
        })
      : await dialog.showOpenDialog({
          title: desktopText({
            en: "Choose project folder",
            "zh-CN": "选择项目文件夹",
            ja: "プロジェクトフォルダーを選択",
            ko: "프로젝트 폴더 선택",
            de: "Projektordner wählen",
            fr: "Choisir le dossier du projet",
            es: "Elegir carpeta del proyecto",
            "pt-BR": "Escolher pasta do projeto",
            ru: "Выберите папку проекта",
            pl: "Wybierz folder projektu",
            sv: "Välj projektmapp",
          }),
          buttonLabel: desktopText({
            en: "Select folder",
            "zh-CN": "选择文件夹",
            ja: "フォルダーを選択",
            ko: "폴더 선택",
            de: "Ordner auswählen",
            fr: "Sélectionner le dossier",
            es: "Seleccionar carpeta",
            "pt-BR": "Selecionar pasta",
            ru: "Выбрать папку",
            pl: "Wybierz folder",
            sv: "Välj mapp",
          }),
          properties: ["openDirectory", "createDirectory"],
        });
    if (result.canceled) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.removeHandler(IPC.saveFile);
  registerIpcHandle(IPC.saveFile, async (_event, input: unknown) => {
    if (!isSaveFileInput(input)) {
      throw new Error("Invalid save file input.");
    }

    const owner = resolveMenuTargetWindow();
    const options = {
      defaultPath: input.defaultFilename,
      ...(input.filters ? { filters: input.filters } : {}),
    };
    const result = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);

    if (result.canceled || !result.filePath) {
      return null;
    }

    await FS.promises.writeFile(result.filePath, input.contents, "utf8");
    return result.filePath;
  });

  ipcMain.removeHandler(IPC.confirm);
  registerIpcHandle(IPC.confirm, async (_event, message: unknown) => {
    if (typeof message !== "string") {
      return false;
    }

    const owner = resolveMenuTargetWindow();
    return showDesktopConfirmDialog(message, owner, getDesktopLocale());
  });

  ipcMain.removeAllListeners(IPC.quitConfirmationResponse);
  ipcMain.on(IPC.quitConfirmationResponse, (_event, payload: unknown) => {
    runningChatsQuitGuard.receiveResponse(payload);
  });

  ipcMain.removeHandler(IPC.setMenuShortcuts);
  ipcMain.handle(IPC.setMenuShortcuts, (_event, rawShortcuts: unknown) => {
    const accelerators = resolveReportedMenuAccelerators(rawShortcuts, process.platform);
    if (!accelerators || sameDesktopMenuAccelerators(accelerators, desktopMenuAccelerators)) return;
    desktopMenuAccelerators = accelerators;
    if (app.isReady()) configureApplicationMenu();
  });

  ipcMain.removeHandler(IPC.setTheme);
  registerIpcHandle(IPC.setTheme, async (_event, rawTheme: unknown, rawBackgrounds: unknown) => {
    const theme = getSafeTheme(rawTheme);
    if (!theme) {
      return;
    }

    nativeTheme.themeSource = theme;
    desktopThemePersistence = desktopThemePersistence
      .catch(() => {})
      .then(() =>
        writeDesktopThemePreference(
          DESKTOP_THEME_PATH,
          theme,
          parseDesktopStartupBackgrounds(rawBackgrounds),
        ),
      );
    await desktopThemePersistence;
  });

  ipcMain.removeHandler(IPC.setWindowMaterial);
  ipcMain.handle(IPC.setWindowMaterial, (event, rawInput: unknown) => {
    const input = parseDesktopWindowMaterial(rawInput);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (process.platform !== "darwin" || !input || !window) return false;
    return applyWindowMaterial(window, input);
  });
  ipcMain.removeHandler(IPC.setUiLocale);
  registerIpcHandle(IPC.setUiLocale, async (_event, rawLocale: unknown) => {
    if (!isNativeMenuLocale(rawLocale)) {
      return;
    }
    try {
      await desktopUiLocalePersistence.update(rawLocale);
    } catch {
      console.warn("[desktop] Could not save the UI locale for the next launch.");
    }
  });

  ipcMain.removeHandler(IPC.setDockIconPreference);
  registerIpcHandle(IPC.setDockIconPreference, async (_event, rawPreference: unknown) => {
    // Older renderers still call this macOS-only bridge. Converge that choice
    // into the same durable authority used by get/setAppIcon so restart behavior
    // is deterministic and the two IPC paths cannot drift.
    const preference = normalizeDockIconPreference(rawPreference);
    updateDesktopAppIcon(desktopAppIconFromDockPreference(preference));
  });

  ipcMain.removeHandler(IPC.getAppIcon);
  registerIpcHandle(IPC.getAppIcon, () => readDesktopAppIcon());

  // Settings › Computer use draws each app row with that app's own icon.
  ipcMain.removeHandler(IPC.getAppFileIcon);
  registerIpcHandle(IPC.getAppFileIcon, (_event, rawPath: unknown) =>
    readAppFileIconDataUrl(rawPath, (path) => app.getFileIcon(path, { size: "normal" })),
  );

  ipcMain.removeHandler(IPC.setAppIcon);
  const enqueueDesktopAppIconApply = createExclusiveApplyQueue(async (icon: DesktopAppIcon) => {
    const shouldPersist = shouldUpdateDesktopAppIcon(readDesktopAppIcon(), icon);
    if (shouldPersist) persistDesktopAppIcon(icon);
    // Renderer hydration mirrors this native preference. Explicit clicks on
    // macOS/Windows can retry a failed shell update even if the choice is saved.
    if (!shouldPersist && process.platform !== "win32" && process.platform !== "darwin") return;
    await applyDesktopAppIcon(icon, mainWindow, { flushShellIconCache: true });
  });
  ipcMain.handle(IPC.setAppIcon, async (_event, rawIcon: unknown) => {
    if (!isDesktopAppIcon(rawIcon) || (rawIcon === "beta" && desktopFlavor !== "beta")) return;
    await enqueueDesktopAppIconApply(rawIcon);
  });

  ipcMain.removeHandler(IPC.applicationMenu);
  registerIpcHandle(IPC.applicationMenu, async (event, menuId: unknown, position: unknown) => {
    const target = mainWindow;
    if (
      !target ||
      target.isDestroyed() ||
      event.sender !== target.webContents ||
      typeof menuId !== "string" ||
      !["file", "edit", "view", "help"].includes(menuId) ||
      !position ||
      typeof position !== "object" ||
      !("x" in position) ||
      !("y" in position) ||
      typeof position.x !== "number" ||
      typeof position.y !== "number" ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y)
    )
      return;
    const menu = Menu.getApplicationMenu()?.getMenuItemById(`moss-${menuId}`)?.submenu;
    if (!menu) return;
    const [width = 0, height = 0] = target.getContentSize();
    const zoom = target.webContents.getZoomFactor();
    const x = Math.min(width, Math.max(0, Math.floor(position.x * zoom)));
    const y = Math.min(height, Math.max(0, Math.floor(position.y * zoom)));
    await new Promise<void>((resolve) =>
      menu.popup({
        window: target,
        x,
        y,
        callback: resolve,
      }),
    );
  });

  ipcMain.removeHandler(IPC.contextMenu);
  registerIpcHandle(
    IPC.contextMenu,
    async (_event, items: unknown, position?: { x: number; y: number }) => {
      const normalizedItems = normalizeContextMenuItems(items);
      if (normalizedItems.length === 0) {
        return null;
      }

      const popupPosition =
        position &&
        Number.isFinite(position.x) &&
        Number.isFinite(position.y) &&
        position.x >= 0 &&
        position.y >= 0
          ? {
              x: Math.floor(position.x),
              y: Math.floor(position.y),
            }
          : null;

      const window = resolveMenuTargetWindow();
      if (!window) return null;

      return new Promise<string | null>((resolve) => {
        const settle = createContextMenuOneShotResolver(resolve);
        const template = buildContextMenuTemplate(normalizedItems, {
          translateLabel: (label) => translateNativeMenuLabel(label, getDesktopLocale()),
          onLeafSelected: settle,
          destructiveIcon: getDestructiveMenuIcon(),
          resolveIcon: resolveContextMenuIcon,
          resolveShortcut: resolveContextMenuShortcut,
        });
        if (template.length === 0) {
          settle(null);
          return;
        }

        try {
          const menu = buildLocalizedNativeMenu(template);
          menu.popup({
            window,
            ...popupPosition,
            callback: () => settle(null),
          });
        } catch {
          settle(null);
        }
      });
    },
  );

  async function openMossCanvasDesktopApp(): Promise<boolean> {
    try {
      return await bundledMossCanvas.open();
    } catch {
      writeDesktopLogHeader("Moss Canvas workspace could not be opened");
      return false;
    }
  }

  ipcMain.removeHandler(IPC.openExternal);
  registerIpcHandle(IPC.openExternal, async (_event, rawUrl: unknown) => {
    const externalUrl = getSafeExternalUrl(rawUrl);
    if (!externalUrl) {
      return false;
    }

    try {
      const configuredGoogleAuthUrl =
        desktopProductionPublicConfig()?.authRealms["supabase-google"].authUrl ??
        process.env.MOSS_SUPABASE_GOOGLE_URL;
      if (
        isMossGoogleOAuthExternalUrl(
          externalUrl,
          configuredGoogleAuthUrl,
          googleLoopback.activePort(),
        )
      ) {
        // Development builds can coexist with another Moss (Dev), and macOS
        // lets the most recently registered bundle steal the shared `moss:`
        // callback. Refresh this exact app's claim immediately before opening
        // the verified Moss Google authorization URL.
        registerMossAuthCallbackProtocolClient();
      }
      await shell.openExternal(externalUrl);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.removeHandler(IPC.googleLoopbackStart);
  registerIpcHandle(IPC.googleLoopbackStart, async () => await googleLoopback.start());

  ipcMain.removeHandler(IPC.googleLoopbackExpect);
  registerIpcHandle(IPC.googleLoopbackExpect, async (_event, rawInput: unknown) => {
    const input =
      rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : null;
    return googleLoopback.expect(input?.port, input?.flowId, input?.expiresAt);
  });

  ipcMain.removeHandler(IPC.googleLoopbackClose);
  registerIpcHandle(IPC.googleLoopbackClose, async () => {
    googleLoopback.close();
  });

  ipcMain.removeHandler(IPC.openMossCanvasApp);
  registerIpcHandle(IPC.openMossCanvasApp, async (_event, _input: unknown) => {
    return await openMossCanvasDesktopApp();
  });

  ipcMain.removeHandler(IPC.clipboardWriteThreadId);
  registerIpcHandle(IPC.clipboardWriteThreadId, (event, threadId: unknown) =>
    writeMainWindowThreadId(
      event,
      mainWindow?.webContents,
      resolveRendererAppEntryUrl(),
      threadId,
      (text) => clipboard.writeText(text),
    ),
  );
  ipcMain.removeHandler(IPC.clipboardWriteImage);
  registerIpcHandle(IPC.clipboardWriteImage, async (_event, rawDataUrl: unknown) => {
    if (typeof rawDataUrl !== "string") {
      return false;
    }
    if (rawDataUrl.length > MAX_CLIPBOARD_IMAGE_DATA_URL_LENGTH) {
      return false;
    }

    const dataUrl = rawDataUrl.trim();
    if (!dataUrl.startsWith("data:image/png;base64,")) {
      return false;
    }

    const image = nativeImage.createFromDataURL(dataUrl);
    if (image.isEmpty()) {
      return false;
    }

    clipboard.writeImage(image);
    return true;
  });

  ipcMain.removeHandler(IPC.showInFolder);
  registerIpcHandle(IPC.showInFolder, async (_event, rawPath: unknown) => {
    if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
      throw new Error("Missing folder path.");
    }
    const resolvedPath = Path.resolve(rawPath);

    let stats: FS.Stats;
    try {
      stats = await FS.promises.stat(resolvedPath);
    } catch {
      throw new Error(`Folder not found: ${resolvedPath}`);
    }

    await showInFileManager(resolvedPath, stats.isDirectory(), process.platform, shell);
  });

  ipcMain.removeHandler(IPC.windowMinimize);
  registerIpcHandle(IPC.windowMinimize, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    window?.minimize();
  });

  ipcMain.removeHandler(IPC.windowToggleMaximize);
  registerIpcHandle(IPC.windowToggleMaximize, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    if (!window) {
      return { isMaximized: false, isFullscreen: false };
    }
    if (window.isMaximized()) {
      window.unmaximize();
    } else {
      window.maximize();
    }
    const state = getDesktopWindowState(window);
    window.webContents.send(IPC.windowState, state);
    return state;
  });

  ipcMain.removeHandler(IPC.windowClose);
  registerIpcHandle(IPC.windowClose, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    window?.close();
  });

  ipcMain.removeHandler(IPC.windowGetState);
  registerIpcHandle(IPC.windowGetState, async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
    return window ? getDesktopWindowState(window) : { isMaximized: false, isFullscreen: false };
  });

  ipcMain.removeHandler(IPC.customTitleBarGetState);
  registerIpcHandle(IPC.customTitleBarGetState, async () => getDesktopCustomTitleBarState());

  ipcMain.removeHandler(IPC.customTitleBarSetPreference);
  registerIpcHandle(IPC.customTitleBarSetPreference, async (_event, rawEnabled: unknown) => {
    if (typeof rawEnabled !== "boolean") {
      return getDesktopCustomTitleBarState();
    }
    const state = getDesktopCustomTitleBarState();
    if (!state.supported) {
      return state;
    }
    writeCustomTitleBarPreference(DESKTOP_CUSTOM_TITLE_BAR_PATH, rawEnabled);
    return getDesktopCustomTitleBarState();
  });

  ipcMain.removeHandler(IPC.customTitleBarRelaunch);
  registerIpcHandle(IPC.customTitleBarRelaunch, async () => {
    app.relaunch();
    requestGracefulAppQuit("custom-title-bar-relaunch");
  });

  ipcMain.removeHandler(IPC.desktopBehavior.getState);
  registerIpcHandle(IPC.desktopBehavior.getState, async () => getDesktopBehaviorState());

  ipcMain.removeHandler(IPC.desktopBehavior.setCloseToTray);
  registerIpcHandle(IPC.desktopBehavior.setCloseToTray, async (_event, rawEnabled: unknown) => {
    if (typeof rawEnabled !== "boolean" || !isCloseToTraySupported(process.platform)) {
      return getDesktopBehaviorState();
    }
    desktopPreferences = updateDesktopPreferences(
      DESKTOP_PREFERENCES_PATH,
      { closeToTray: rawEnabled },
      process.platform,
    );
    return getDesktopBehaviorState();
  });

  ipcMain.removeHandler(IPC.desktopBehavior.setOpenAtLogin);
  registerIpcHandle(IPC.desktopBehavior.setOpenAtLogin, async (_event, rawEnabled: unknown) => {
    if (typeof rawEnabled !== "boolean") {
      return getDesktopBehaviorState();
    }
    writeLoginItemEnabled({
      app,
      enabled: rawEnabled,
      platform: process.platform,
      execPath: process.execPath,
    });
    return getDesktopBehaviorState();
  });

  ipcMain.removeHandler(IPC.desktopBehavior.updateTrayStatus);
  registerIpcHandle(IPC.desktopBehavior.updateTrayStatus, async (_event, rawInput: unknown) => {
    const runningTaskCount =
      rawInput && typeof rawInput === "object"
        ? (rawInput as { readonly runningTaskCount?: unknown }).runningTaskCount
        : 0;
    latestTrayRunningTaskCount = normalizeTrayRunningTaskCount(runningTaskCount);
    desktopTray?.setRunningTaskCount(latestTrayRunningTaskCount);
  });

  ipcMain.removeHandler(IPC.phoneAccess.getState);
  registerIpcHandle(IPC.phoneAccess.getState, async () => getDesktopPhoneAccessState());

  ipcMain.removeHandler(IPC.phoneAccess.set);
  registerIpcHandle(IPC.phoneAccess.set, async (_event, rawRequest: unknown) => {
    const request = parsePhoneAccessRequest(rawRequest);
    if (!request) throw new Error("Invalid phone access request.");
    // One restart at a time: a second click waits for the first, then applies.
    const previous = phoneAccessApplyInFlight ?? Promise.resolve();
    const apply = previous.then(
      () => applyDesktopPhoneAccessRequest(request),
      () => applyDesktopPhoneAccessRequest(request),
    );
    phoneAccessApplyInFlight = apply;
    try {
      return await apply;
    } finally {
      if (phoneAccessApplyInFlight === apply) phoneAccessApplyInFlight = null;
    }
  });

  ipcMain.removeHandler(IPC.computerSetCursorStyle);
  ipcMain.handle(IPC.computerSetCursorStyle, async (_event, rawStyle: unknown) => {
    // The renderer's mirrored value is the authority for this preference: the
    // normalized style is persisted first, so even a failed live push leaves
    // the next generation correct. Stock removes the stored override.
    const style = normalizeAgentCursorStylePreference(rawStyle);
    writeAgentCursorPreference(AGENT_CURSOR_PREFERENCE_PATH, style);
    if (cuaDriverHost) {
      await cuaDriverHost.setCursorStyle(style).catch((error: unknown) => {
        safeConsoleError("[desktop] live cursor style push failed", error);
      });
    }
  });

  ipcMain.removeAllListeners(IPC.computerPreviewSubscribe);
  ipcMain.on(IPC.computerPreviewSubscribe, (event: IpcMainEvent) => {
    const sender = event.sender;
    // Frames are only ever sent to the main window; other renderers cannot
    // consume them and must not keep the capture helper alive.
    if (
      computerPreviewSubscribers.has(sender.id) ||
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.webContents.id !== sender.id
    ) {
      return;
    }
    // A closed or reloaded window must not keep the capture helper alive.
    const release = () => {
      sender.off("destroyed", release);
      sender.off("did-navigate", release);
      if (computerPreviewSubscribers.get(sender.id) !== release) return;
      computerPreviewSubscribers.delete(sender.id);
      syncComputerFrameTapDemand();
    };
    sender.once("destroyed", release);
    sender.once("did-navigate", release);
    computerPreviewSubscribers.set(sender.id, release);
    syncComputerFrameTapDemand();
  });
  ipcMain.removeAllListeners(IPC.computerPreviewUnsubscribe);
  ipcMain.on(IPC.computerPreviewUnsubscribe, (event: IpcMainEvent) => {
    computerPreviewSubscribers.get(event.sender.id)?.();
  });

  ipcMain.removeHandler(IPC.audioLevel.setSource);
  ipcMain.handle(
    IPC.audioLevel.setSource,
    async (event, rawSource: unknown, rawMicrophoneId: unknown) => {
      // Authoritative gate: macOS only; channel availability follows the shared feature list.
      if (
        process.platform !== "darwin" ||
        !isBetaFeatureEnabled(AUDIO_TRAIL_BETA_FEATURE, desktopFlavor)
      ) {
        return "unsupported";
      }
      const sender = event.sender;
      const source =
        rawSource === "system" || rawSource === "microphone" || rawSource === "both"
          ? rawSource
          : null;
      const microphoneId =
        typeof rawMicrophoneId === "string" &&
        rawMicrophoneId.length > 0 &&
        rawMicrophoneId.length <= MAX_MICROPHONE_ID_LENGTH
          ? rawMicrophoneId
          : null;
      audioLevelMonitor ??= new AudioLevelMonitor({
        helperPath: resolveAppSnapHelperPath(),
        onLevel: (level) => {
          for (const { contents } of audioLevelSubscribers.values()) {
            if (!contents.isDestroyed()) contents.send(IPC.audioLevel.level, level);
          }
        },
        onError: (message) => safeConsoleError(`[desktop] Audio level: ${message}`),
      });
      if (source && !audioLevelSubscribers.has(sender.id)) {
        // A closed or reloaded window must not keep the audio tap or microphone alive.
        const release = () => {
          sender.off("destroyed", release);
          sender.off("did-navigate", release);
          audioLevelSubscribers.delete(sender.id);
          audioLevelMonitor?.setSubscription(sender.id, null);
        };
        sender.once("destroyed", release);
        sender.once("did-navigate", release);
        audioLevelSubscribers.set(sender.id, { contents: sender, release });
      } else if (!source) {
        audioLevelSubscribers.get(sender.id)?.release();
      }
      return audioLevelMonitor.setSubscription(sender.id, source, microphoneId);
    },
  );

  ipcMain.removeHandler(IPC.audioLevel.listMicrophones);
  ipcMain.handle(IPC.audioLevel.listMicrophones, async () => {
    if (
      process.platform !== "darwin" ||
      !isBetaFeatureEnabled(AUDIO_TRAIL_BETA_FEATURE, desktopFlavor)
    ) {
      return [];
    }
    return listAudioInputDevices(resolveAppSnapHelperPath());
  });

  const betaChannel = new DesktopBetaChannel({
    platform: process.platform,
    homeDir: OS.homedir(),
    betaHomeDir: resolveBetaHomeDir(),
    flavor:
      desktopFlavor === "beta"
        ? "beta"
        : desktopFlavor === "canary"
          ? "canary"
          : desktopFlavor === "cua"
            ? "cua"
            : "production",
    feedUrlOverride: process.env.MOSS_BETA_FEED_URL,
    installDirOverride: process.env.MOSS_BETA_INSTALL_DIR,
    expectedTeamId: ownAppTeamId(),
    betaUserDataDir: process.env.MOSS_BETA_USER_DATA,
    stableExecutablePath: desktopFlavor === "production" ? process.execPath : undefined,
    stableHomeDir: desktopFlavor === "production" ? BASE_DIR : undefined,
    canTrashOwnBundle: isTrashableBetaBundle(),
  });

  ipcMain.removeHandler(IPC.beta.getState);
  ipcMain.handle(IPC.beta.getState, async () => betaChannel.getState());

  ipcMain.removeHandler(IPC.beta.install);
  ipcMain.handle(IPC.beta.install, async () => betaChannel.install());

  ipcMain.removeHandler(IPC.beta.launch);
  ipcMain.handle(IPC.beta.launch, async () => betaChannel.launch());

  ipcMain.removeHandler(IPC.beta.importAndLaunch);
  ipcMain.handle(IPC.beta.importAndLaunch, async () => betaChannel.importAndLaunch(BASE_DIR));

  ipcMain.removeHandler(IPC.beta.leave);
  ipcMain.handle(IPC.beta.leave, async (_event, rawInput: unknown) => {
    const result = await betaChannel.leave();
    if (!result.ok) return result;
    const moveToTrash =
      typeof rawInput === "object" &&
      rawInput !== null &&
      (rawInput as { moveToTrash?: unknown }).moveToTrash === true;
    if (moveToTrash && isTrashableBetaBundle()) {
      try {
        await shell.trashItem(ownMacAppBundlePath());
      } catch (error) {
        return {
          ok: false,
          error: "internal" as const,
          message: `Moss is open, but Moss Beta could not be moved to the Trash: ${formatErrorMessage(error)}`,
        };
      }
    }
    trackBetaDiagnostics("beta.left", {
      kind: "beta",
      outcome: moveToTrash && isTrashableBetaBundle() ? "trash" : "keep",
    });
    // The quit path flushes queued events via dispose() with the bounded
    // timeout; the event above is already queued by then.
    setImmediate(() => requestGracefulAppQuit("beta-leave"));
    return result;
  });

  ipcMain.removeHandler(IPC.backendStartup.getFailure);
  registerIpcHandle(IPC.backendStartup.getFailure, async (event) => {
    trackBackendStartupFailureRenderer(event.sender);
    return backendStartupFailure;
  });

  ipcMain.removeHandler(IPC.backendStartup.retry);
  registerIpcHandle(IPC.backendStartup.retry, async () => {
    await retryBackendAfterStartupFailure();
  });

  ipcMain.removeHandler(IPC.backendStartup.openLogFolder);
  registerIpcHandle(IPC.backendStartup.openLogFolder, async () => {
    await openDesktopLogDirectory();
  });

  ipcMain.removeHandler(IPC.updateGetState);
  registerIpcHandle(IPC.updateGetState, async () => updateState);
  registerIpcHandle(IPC.agentRuntimes.getState, async () => agentRuntimeStates);
  registerIpcHandle(IPC.agentRuntimes.retry, async () => {
    agentRuntimeDownloads?.retry();
  });
  registerIpcHandle(IPC.agentRuntimes.setBusy, async (_event, busy: unknown) => {
    agentRuntimeDownloads?.setBusy(busy === true);
  });

  ipcMain.removeHandler(IPC.updateCheck);
  registerIpcHandle(IPC.updateCheck, async () => {
    await checkForUpdates("renderer");
    return updateState;
  });

  ipcMain.removeHandler(IPC.updateDownload);
  registerIpcHandle(IPC.updateDownload, async () => {
    const result = await downloadAvailableUpdate();
    return {
      accepted: result.accepted,
      completed: result.completed,
      state: updateState,
    } satisfies DesktopUpdateActionResult;
  });

  ipcMain.removeHandler(IPC.updateInstall);
  registerIpcHandle(IPC.updateInstall, async () => {
    if (isQuitting) {
      return {
        accepted: false,
        completed: false,
        state: updateState,
      } satisfies DesktopUpdateActionResult;
    }
    const result = await installDownloadedUpdate();
    return {
      accepted: result.accepted,
      completed: result.completed,
      state: updateState,
    } satisfies DesktopUpdateActionResult;
  });

  ipcMain.removeHandler(IPC.notificationsIsSupported);
  registerIpcHandle(IPC.notificationsIsSupported, async () => Notification.isSupported());

  ipcMain.removeHandler(IPC.notificationsShow);
  registerIpcHandle(
    IPC.notificationsShow,
    async (
      _event,
      input:
        | {
            title?: unknown;
            body?: unknown;
            silent?: unknown;
            suppressWhenForeground?: unknown;
            threadId?: unknown;
          }
        | null
        | undefined,
    ) =>
      showDesktopNotification({
        title: typeof input?.title === "string" ? input.title : "",
        body: typeof input?.body === "string" ? input.body : "",
        silent: input?.silent === true,
        suppressWhenForeground: input?.suppressWhenForeground === true,
        ...(typeof input?.threadId === "string" ? { threadId: input.threadId } : {}),
      }),
  );
  if (appSnapManager) {
    registerAppSnapIpcHandlers(ipcMain, appSnapManager, {
      openPermissionSettingsPane: (pane) => {
        const paneUrl = APP_SNAP_SETTINGS_PANE_URLS[pane];
        if (!paneUrl) return Promise.resolve(false);
        return shell
          .openExternal(paneUrl)
          .then(() => true)
          .catch(() => false);
      },
      restartApp: () => {
        app.relaunch();
        requestGracefulAppQuit("appsnap-permission-relaunch");
      },
    });
  }
  ipcMain.removeHandler(IPC.realtimeVoice.setGlobalShortcut);
  registerIpcHandle(
    IPC.realtimeVoice.setGlobalShortcut,
    async (_event, shortcut: unknown) =>
      realtimeVoiceShortcutManager?.setShortcut(shortcut) ?? {
        registered: false,
        shortcut: null,
        reason: "Global shortcut registration is unavailable.",
      },
  );
  ipcMain.removeHandler(IPC.realtimeVoice.captureScreenContext);
  registerIpcHandle(IPC.realtimeVoice.captureScreenContext, async () => {
    if (!appSnapManager) throw new Error("Screen context is unavailable in this desktop build.");
    return appSnapManager.captureNow();
  });
  ipcMain.removeAllListeners(IPC.realtimeVoice.ownerSubscribe);
  ipcMain.on(IPC.realtimeVoice.ownerSubscribe, (event, kind: unknown) => {
    const owner = mainWindow;
    if (
      !owner ||
      owner.isDestroyed() ||
      owner.webContents.isDestroyed() ||
      event.sender.id !== owner.webContents.id ||
      (kind !== "toggle" && kind !== "command")
    ) {
      return;
    }
    realtimeVoiceOwnerMessages.subscribe(kind);
    flushPendingRealtimeVoiceOwnerMessages();
  });
  ipcMain.removeAllListeners(IPC.realtimeVoice.ownerUnsubscribe);
  ipcMain.on(IPC.realtimeVoice.ownerUnsubscribe, (event, kind: unknown) => {
    const owner = mainWindow;
    if (
      !owner ||
      owner.isDestroyed() ||
      owner.webContents.isDestroyed() ||
      event.sender.id !== owner.webContents.id ||
      (kind !== "toggle" && kind !== "command")
    ) {
      return;
    }
    realtimeVoiceOwnerMessages.unsubscribe(kind);
  });
  ipcMain.removeHandler(IPC.realtimeVoice.overlayPublish);
  registerIpcHandle(IPC.realtimeVoice.overlayPublish, async (event, publication: unknown) => {
    const owner = mainWindow;
    if (
      !owner ||
      owner.isDestroyed() ||
      owner.webContents.isDestroyed() ||
      event.sender.id !== owner.webContents.id
    ) {
      throw new Error("Only the main Realtime Voice renderer may publish overlay state.");
    }
    if (!realtimeVoiceOverlayState.update(publication)) {
      throw new Error("Invalid Realtime Voice overlay state.");
    }
    applyRealtimeVoiceOverlayPresentation();
  });
  ipcMain.removeHandler(IPC.realtimeVoice.overlayGetState);
  registerIpcHandle(IPC.realtimeVoice.overlayGetState, async (event) => {
    const overlay = realtimeVoiceOverlayWindow;
    if (
      !overlay ||
      overlay.isDestroyed() ||
      overlay.webContents.isDestroyed() ||
      event.sender.id !== overlay.webContents.id
    ) {
      throw new Error("Realtime Voice overlay state is unavailable to this renderer.");
    }
    return realtimeVoiceOverlayRendererState();
  });
  ipcMain.removeHandler(IPC.realtimeVoice.overlaySendCommand);
  registerIpcHandle(IPC.realtimeVoice.overlaySendCommand, async (event, request: unknown) => {
    const overlay = realtimeVoiceOverlayWindow;
    const commandRequest = normalizeDesktopRealtimeVoiceOverlayCommandRequest(request);
    const presentation = realtimeVoiceOverlayState.current;
    if (
      !overlay ||
      overlay.isDestroyed() ||
      overlay.webContents.isDestroyed() ||
      event.sender.id !== overlay.webContents.id ||
      !commandRequest ||
      (commandRequest.command === "handoff" &&
        realtimeVoiceOverlayPointerDrag?.hasMoved === true) ||
      !isDesktopRealtimeVoiceOverlayCommandRequestCurrent(
        commandRequest,
        presentation,
        realtimeVoiceOverlayVisibleRevisionFloor,
      ) ||
      !shouldShowDesktopRealtimeVoiceOverlay(presentation.snapshot)
    ) {
      return false;
    }
    if (commandRequest.command === "handoff") clearRealtimeVoiceOverlayPointerDrag();
    return dispatchRealtimeVoiceOverlayCommand(
      commandRequest.command,
      commandRequest.generation,
      commandRequest.revision,
    );
  });
  ipcMain.removeAllListeners(REALTIME_VOICE_OVERLAY_POINTER_DRAG_IPC_CHANNEL);
  ipcMain.on(REALTIME_VOICE_OVERLAY_POINTER_DRAG_IPC_CHANNEL, (event, value: unknown) => {
    const overlay = realtimeVoiceOverlayWindow;
    const pointerDragEvent = normalizeDesktopRealtimeVoiceOverlayPointerDragEvent(value);
    if (
      !pointerDragEvent ||
      !overlay ||
      overlay.isDestroyed() ||
      overlay.webContents.isDestroyed() ||
      event.sender.id !== overlay.webContents.id ||
      !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
    ) {
      return;
    }
    handleRealtimeVoiceOverlayPointerDrag(overlay, pointerDragEvent);
  });
  ipcMain.removeAllListeners(IPC.realtimeVoice.overlayPointerInteractivity);
  ipcMain.on(IPC.realtimeVoice.overlayPointerInteractivity, (event, interactive: unknown) => {
    const overlay = realtimeVoiceOverlayWindow;
    if (
      typeof interactive !== "boolean" ||
      !overlay ||
      overlay.isDestroyed() ||
      overlay.webContents.isDestroyed() ||
      event.sender.id !== overlay.webContents.id ||
      !shouldShowDesktopRealtimeVoiceOverlay(realtimeVoiceOverlayState.current.snapshot)
    ) {
      return;
    }
    // Renderer pointer transitions are already edge-triggered. Force each of
    // those transitions through to the native window because the main process
    // also performs stationary-cursor synchronization; otherwise the two
    // caches can disagree and leave the first control click passing through.
    setRealtimeVoiceOverlayPointerInteractivity(overlay, interactive, true);
  });
  registerDesktopVoiceTranscriptionHandler(desktopVoiceEnvironment(), {
    transcribeViaMossBackend: (input) =>
      requestDesktopBackendVoiceTranscription(input, {
        backendHttpUrl,
        backendAuthToken,
        locale: app.getLocale(),
      }),
  });
  startBrowserPerformanceLogging();
  registerBrowserIpcHandlers(ipcMain, browserManager);
  registerBrowserPanelIpcHandlers(ipcMain, {
    browserManager,
    preferences: browserPanelPreferences,
    getWindow: () => mainWindow,
  });
  // "Keep cookies: Until quit". Clearing at the next start is what makes it hold:
  // clearing on quit is best effort, since the app may exit before it finishes.
  if (browserPanelPreferences.get().cookieRetention === "untilQuit") {
    void clearBrowserPanelData();
  }
  registerSafariAccessIpc(ipcMain, {
    platform: process.platform,
    systemVersion: process.getSystemVersion(),
    execPath: process.execPath,
    appName: app.getName(),
    isTrustedRenderer: (id) => browserManager.isTrustedRenderer(id),
    openExternal: (url) => shell.openExternal(url),
    showItemInFolder: (path) => shell.showItemInFolder(path),
  });
  registerBrowserVaultIpc(
    ipcMain,
    browserManager,
    browserVault,
    () => mainWindow?.webContents.send(IPC.browser.vault.changed),
    new BrowserCookieImport(
      Path.join(BASE_DIR, "browser-engine"),
      browserManager,
      async () => browserHostPipeServer?.waitForIdle(),
      async (domains) => {
        if (!browserSessionRestore) throw new Error("Browser session restoration is unavailable.");
        await browserSessionRestore.rememberImport(domains);
      },
    ),
  );
}

function getIconOption(): { icon: string } | Record<string, never> {
  if (process.platform === "darwin") return {}; // macOS uses .icns from app bundle
  if (process.platform !== "linux" && process.platform !== "win32") return {};
  const icon = readDesktopAppIcon();
  const resourceName = desktopAppIconResourceName({
    icon,
    platform: process.platform,
    isDarkAppearance: false,
    isBetaFlavor: desktopFlavor === "beta",
  });
  const iconPath = resolveResourcePath(resourceName);
  if (!iconPath) return {};
  if (process.platform !== "win32") return { icon: iconPath };
  try {
    return { icon: materializeWindowsShellIcon(icon, iconPath) };
  } catch (error) {
    console.warn(
      `[desktop] Failed to materialize Windows window icon: ${formatErrorMessage(error)}`,
    );
    return { icon: iconPath };
  }
}

// macOS backs the shell with window vibrancy, so the window is created transparent
// (`#00000000`) over the vibrancy material. The renderer's translucency settings then swap
// vibrancy for an adjustable desktop blur (see windowMaterial.ts). Windows/Linux have no vibrancy:
// a transparent window there leaves backdrop-filter surfaces bleeding through and, on
// fractional DPI, rendering blurry. So off macOS we create an opaque window and skip the
// macOS-only options. Restore the saved active palette before the first renderer
// paint, so the native placeholder and the HTML splash have the same background.
function getWindowMaterialOptions(): BrowserWindowConstructorOptions {
  if (process.platform !== "darwin") {
    return { backgroundColor: resolveStartupPageBackground() };
  }
  return {
    vibrancy: MAC_WINDOW_VIBRANCY,
    // "followWindow" lets macOS drop vibrancy blending to inactive when the
    // window is backgrounded, so WindowServer stops continuously recompositing
    // it. "active" forced full-cost blending even when the app was unfocused.
    visualEffectState: "followWindow",
    backgroundColor: "#00000000",
  };
}

// macOS keeps native traffic lights inset into the renderer's top chrome. Windows and
// Linux can use a frameless shell with renderer-owned minimize/maximize/close controls
// (see Settings → Appearance → Use custom title bar). `frame` is fixed at construction.
function getTitleBarOptions(): BrowserWindowConstructorOptions {
  if (process.platform === "darwin") {
    return {
      titleBarStyle: "hiddenInset",
      // Derived from the shared chat-surface header geometry (@moss/shared/desktopChrome)
      // so the native lights and the renderer's leading toggle/arrow controls always share
      // the same vertical center. Tune the height/radius there, never the raw px here.
      trafficLightPosition: getMacTrafficLightPosition(),
    };
  }
  const preference = readCustomTitleBarPreference(DESKTOP_CUSTOM_TITLE_BAR_PATH);
  const frameOptions = resolveDesktopTitleBarFrameOptions({
    platform: process.platform,
    preference,
  });
  customTitleBarActive = "frame" in frameOptions && frameOptions.frame === false;
  return frameOptions;
}

function getDesktopCustomTitleBarState() {
  return resolveDesktopCustomTitleBarState({
    platform: process.platform,
    preference: readCustomTitleBarPreference(DESKTOP_CUSTOM_TITLE_BAR_PATH),
    active: customTitleBarActive,
  });
}

function resolveStartupPageBackground(): string {
  return readDesktopStartupBackground(DESKTOP_THEME_PATH, nativeTheme.shouldUseDarkColors);
}

function resolveStartupPageColor(): string {
  return nativeTheme.shouldUseDarkColors ? "#f5f5f5" : "#262626";
}

function resolveStartupMarkHtml(size: number): string {
  const staticDir = resolveDesktopStaticDir();
  const rendererMark = staticDir ? Path.join(staticDir, "moss-logo-coral.png") : null;
  const iconPath =
    rendererMark && FS.existsSync(rendererMark) ? rendererMark : resolveResourcePath("moss.png");
  const iconDataUrl = iconPath
    ? nativeImage.createFromPath(iconPath).resize({ width: size, height: size }).toDataURL()
    : null;
  return iconDataUrl
    ? `<img src="${iconDataUrl}" width="${size}" height="${size}" alt="Moss" />`
    : `<span>Moss</span>`;
}

function openStaticSnapshotProgressWindow(): StaticSnapshotProgressWindow {
  const window = new BrowserWindow({
    width: 440,
    height: 300,
    show: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    ...getIconOption(),
    title: APP_DISPLAY_NAME,
    backgroundColor: resolveStartupPageBackground(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.removeMenu();
  staticSnapshotProgressWindow = window;
  // Closing it is the user giving up on this launch. The staging copy is left for
  // the next launch to prune.
  window.on("close", () => {
    if (staticSnapshotProgressWindow !== window) return;
    staticSnapshotProgressWindow = null;
    requestGracefulAppQuit("static snapshot progress window closed");
  });
  void window
    .loadURL(
      buildStaticSnapshotProgressPageUrl({
        title: APP_DISPLAY_NAME,
        heading: desktopText({
          en: "Preparing this version of Moss",
          "zh-CN": "正在准备这个版本的 Moss",
          ja: "このバージョンの Moss を準備しています",
          ko: "이 버전의 Moss를 준비하는 중",
          de: "Diese Version von Moss wird vorbereitet",
          fr: "Préparation de cette version de Moss",
          es: "Preparando esta versión de Moss",
          "pt-BR": "Preparando esta versão do Moss",
          ru: "Подготовка этой версии Moss",
          pl: "Przygotowywanie tej wersji Moss",
          sv: "Förbereder den här versionen av Moss",
        }),
        detail: desktopText({
          en: "The first launch of a new version copies its interface files. On a slow disk this can take a few minutes. If you close Moss now, this step starts over next time.",
          "zh-CN":
            "第一次打开新版本时需要复制界面文件。硬盘较慢时可能要几分钟。现在关闭的话，下次会重新开始这一步。",
          ja: "新しいバージョンを初めて起動するときは、インターフェイスのファイルをコピーします。ディスクが遅い場合は数分かかることがあります。今 Moss を閉じると、次回この手順が最初からやり直しになります。",
          ko: "새 버전을 처음 실행할 때는 인터페이스 파일을 복사합니다. 디스크가 느리면 몇 분 걸릴 수 있습니다. 지금 Moss를 닫으면 다음에 이 단계를 처음부터 다시 시작합니다.",
          de: "Beim ersten Start einer neuen Version werden ihre Oberflächendateien kopiert. Auf einem langsamen Datenträger kann das einige Minuten dauern. Wenn du Moss jetzt schließt, beginnt dieser Schritt beim nächsten Mal von vorn.",
          fr: "Au premier lancement d’une nouvelle version, ses fichiers d’interface sont copiés. Sur un disque lent, cela peut prendre quelques minutes. Si vous fermez Moss maintenant, cette étape reprendra depuis le début la prochaine fois.",
          es: "La primera vez que se abre una versión nueva se copian sus archivos de interfaz. En un disco lento puede tardar unos minutos. Si cierras Moss ahora, este paso empezará de nuevo la próxima vez.",
          "pt-BR":
            "Na primeira abertura de uma nova versão, os arquivos da interface são copiados. Em um disco lento, isso pode levar alguns minutos. Se você fechar o Moss agora, esta etapa recomeça na próxima vez.",
          ru: "При первом запуске новой версии копируются файлы интерфейса. На медленном диске это может занять несколько минут. Если закрыть Moss сейчас, в следующий раз этот шаг начнётся заново.",
          pl: "Przy pierwszym uruchomieniu nowej wersji kopiowane są pliki interfejsu. Na wolnym dysku może to potrwać kilka minut. Jeśli zamkniesz teraz Moss, ten krok zacznie się od nowa następnym razem.",
          sv: "Första gången en ny version startas kopieras dess gränssnittsfiler. På en långsam disk kan det ta några minuter. Om du stänger Moss nu börjar det här steget om nästa gång.",
        }),
        background: resolveStartupPageBackground(),
        color: resolveStartupPageColor(),
        markHtml: resolveStartupMarkHtml(48),
      }),
    )
    .catch((error: unknown) => {
      console.warn(`[desktop] Failed to load the progress page: ${formatErrorMessage(error)}`);
    });
  // Not waiting for ready-to-show: on the disks this window exists for, starting
  // a renderer can take seconds too, and an empty window beats no window.
  showDesktopStartupWindow(window, {
    background:
      isBackgroundDesktopLaunch(process.argv) || selfReportWindowPlacement === "offscreen",
  });
  return {
    onPageLoaded: (listener) => {
      window.webContents.once("did-finish-load", listener);
    },
    runPageScript: (script) => {
      if (window.isDestroyed()) return;
      void window.webContents.executeJavaScript(script).catch(() => undefined);
    },
    setTaskbarProgress: (fraction) => {
      if (window.isDestroyed()) return;
      window.setProgressBar(fraction);
    },
    close: () => {
      if (staticSnapshotProgressWindow !== window) return;
      staticSnapshotProgressWindow = null;
      window.destroy();
    },
  };
}

function resolveStartupWindowUrl(): string {
  const background = resolveStartupPageBackground();
  const fallbackColor = resolveStartupPageColor();
  const mark = resolveStartupMarkHtml(72);
  const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'" />
    <meta name="color-scheme" content="light dark" />
    <title>${APP_DISPLAY_NAME}</title>
    <style>
      html, body { width: 100%; height: 100%; margin: 0; }
      body { display: grid; place-items: center; background: ${background}; color: ${fallbackColor}; font: 600 20px -apple-system, BlinkMacSystemFont, sans-serif; }
      img { display: block; border-radius: 16px; }
    </style>
  </head>
  <body>${mark}</body>
</html>`;
  return `data:text/html;charset=UTF-8,${encodeURIComponent(html)}`;
}

function loadWindowApp(
  window: BrowserWindow,
  options: { readonly suppressInitialShow?: boolean; readonly background?: boolean } = {},
): void {
  if (window.isDestroyed() || appContentLoadedWindows.has(window)) {
    return;
  }
  appContentLoadedWindows.add(window);

  const callbackRouteAtLoadStart = pendingMossAuthCallbackRoute;
  const appUrl = callbackRouteAtLoadStart
    ? buildMossAuthCallbackRendererUrl(resolveRendererAppEntryUrl(), callbackRouteAtLoadStart)
    : resolveRendererAppEntryUrl();
  void window
    .loadURL(appUrl)
    .then(() => {
      appRendererReadyWindows.add(window);
      // `ready-to-show` can be missed by a dev restart while Vite and the
      // backend become ready independently. Once the renderer is confirmed
      // loaded, make the same launch geometry visible as a safe fallback.
      if (!options.suppressInitialShow) {
        showDesktopWindowAtLaunchSize(window, options);
      }
      if (callbackRouteAtLoadStart && pendingMossAuthCallbackRoute === callbackRouteAtLoadStart) {
        pendingMossAuthCallbackRoute = null;
        focusDesktopWindow(window);
      }
      flushPendingMossAuthCallback();
      flushPendingPluginDeepLinkNavigation();
    })
    .catch((error) => {
      appContentLoadedWindows.delete(window);
      if (!window.isDestroyed() && !isQuitting) {
        if (callbackRouteAtLoadStart) {
          // Avoid including the callback target (and its authorization code) in logs.
          console.warn("[desktop] Failed to load the renderer authentication callback.");
        } else {
          console.warn(`[desktop] Failed to load renderer at ${appUrl}`, error);
        }
      }
    });
  if (isDevelopment && process.env.MOSS_OPEN_DEVTOOLS === "1") {
    window.webContents.openDevTools({ mode: "detach" });
  }
}

function createWindow(
  requestedOptions: {
    readonly deferAppLoad?: boolean;
    readonly suppressInitialShow?: boolean;
    readonly background?: boolean;
  } = {},
): BrowserWindow {
  // Off-screen acceptance runs show the window without activating it.
  const options =
    selfReportWindowPlacement === "offscreen"
      ? { ...requestedOptions, background: true }
      : requestedOptions;
  let hasFinishedInitialLoad = false;
  const savedWindowState = readDesktopWindowState(DESKTOP_WINDOW_STATE_PATH);
  const primaryDisplay = screen.getPrimaryDisplay();
  const restoredBounds = savedWindowState
    ? resolveVisibleWindowBounds({
        savedBounds: savedWindowState.bounds,
        displayWorkAreas: [
          primaryDisplay.workArea,
          ...screen
            .getAllDisplays()
            .filter((display) => display.id !== primaryDisplay.id)
            .map((display) => display.workArea),
        ],
        minimumWidth: 840,
        minimumHeight: 620,
      })
    : { width: 1100, height: 780 };
  const window = new BrowserWindow({
    ...restoredBounds,
    minWidth: 840,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    ...getIconOption(),
    title: APP_DISPLAY_NAME,
    ...getTitleBarOptions(),
    ...getWindowMaterialOptions(),
    webPreferences: {
      preload: Path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      // Let Chromium throttle renderer timers/rAF when the window is hidden.
      backgroundThrottling: true,
      ...(selfReportPolicy.enabled ? { additionalArguments: [SELF_REPORT_PRELOAD_ARGUMENT] } : {}),
    },
  });
  const windowWebContentsId = window.webContents.id;
  mcpAppSandboxRuntime.attachOwner(window);
  browserManager.setWindow(window);
  attachDesktopZoomFactorSync(window);
  attachRendererCrashRecovery(window);
  attachDesktopPhysicalZoomShortcuts(window);
  if (betaDiagnostics) {
    attachBetaRendererDiagnostics(window.webContents, betaDiagnostics);
  }

  window.webContents.on("will-attach-webview", (event, webPreferences, params) => {
    if (
      mcpAppSandboxRuntime.handleWillAttachWebview(
        windowWebContentsId,
        event,
        webPreferences,
        params,
        Path.join(__dirname, "mcpSandboxPreload.js"),
      )
    ) {
      return;
    }
    const partition = params.partition;
    if (
      partition === undefined ||
      !hardenBrowserAnnotationWebviewPreferences({
        partition,
        expectedPartition: BROWSER_SESSION_PARTITION,
        preloadPath: annotationGuestPreload,
        webPreferences,
      })
    ) {
      event.preventDefault();
    }
  });

  window.webContents.on("did-attach-webview", (_event, guest) => {
    mcpAppSandboxRuntime.handleDidAttachWebview(windowWebContentsId, guest);
  });

  // Rendered HTML file previews are iframes on the backend's grant route. Their
  // response policy blocks every fetch, but only the main process can stop a
  // script from navigating its own frame to carry data out in the URL.
  window.webContents.on("will-frame-navigate", (event) => {
    if (
      shouldBlockLocalHtmlPreviewFrameNavigation({
        isMainFrame: event.isMainFrame,
        frameChainUrls: webFrameChainUrls(event.frame),
        targetUrl: event.url,
      })
    ) {
      event.preventDefault();
    }
  });

  window.webContents.on("context-menu", (event, params) => {
    event.preventDefault();

    const menuTemplate: MenuItemConstructorOptions[] = [];

    const menuOffers = desktopPageAppsManager?.getMenuOffers() ?? [];
    if (menuOffers.length > 0) {
      const topOffer = menuOffers[0]!;
      const offerInstalled = desktopPageAppsManager?.isInstalled(topOffer.appId) ?? false;
      menuTemplate.push(
        {
          label: offerInstalled
            ? desktopText(
                {
                  en: "Open “{title}”",
                  "zh-CN": "打开 “{title}”",
                  ja: "「{title}」を開く",
                  ko: "“{title}” 열기",
                  de: "„{title}“ öffnen",
                  fr: "Ouvrir « {title} »",
                  es: "Abrir «{title}»",
                  "pt-BR": "Abrir “{title}”",
                  ru: "Открыть «{title}»",
                  pl: "Otwórz „{title}”",
                  sv: "Öppna ”{title}”",
                },
                { title: topOffer.title },
              )
            : desktopText(
                {
                  en: "Install “{title}” as App…",
                  "zh-CN": "将 “{title}” 安装为应用…",
                  ja: "「{title}」をアプリとしてインストール…",
                  ko: "“{title}”을(를) 앱으로 설치…",
                  de: "„{title}“ als App installieren…",
                  fr: "Installer « {title} » comme app…",
                  es: "Instalar «{title}» como app…",
                  "pt-BR": "Instalar “{title}” como app…",
                  ru: "Установить «{title}» как приложение…",
                  pl: "Zainstaluj „{title}” jako aplikację…",
                  sv: "Installera ”{title}” som app…",
                },
                { title: topOffer.title },
              ),
          click: () => {
            desktopPageAppsManager?.emitPickedInMenu(
              topOffer.appId,
              offerInstalled ? "open" : "install",
            );
          },
        },
        { type: "separator" },
      );
    }

    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        menuTemplate.push({
          label: suggestion,
          click: () => window.webContents.replaceMisspelling(suggestion),
        });
      }
      if (params.dictionarySuggestions.length === 0) {
        menuTemplate.push({ label: "No suggestions", enabled: false });
      }
      menuTemplate.push({ type: "separator" });
    }

    if (params.mediaType === "image") {
      menuTemplate.push({
        label: "Copy Image",
        click: () => window.webContents.copyImageAt(params.x, params.y),
      });
      menuTemplate.push({ type: "separator" });
    }

    menuTemplate.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    );

    buildLocalizedNativeMenu(menuTemplate).popup({ window });
  });

  window.webContents.setWindowOpenHandler(({ url, referrer }) => {
    if (shouldDenyLocalHtmlPreviewWindowOpen({ url, referrerUrl: referrer.url })) {
      return { action: "deny" };
    }
    const externalUrl = getSafeExternalUrl(url);
    if (externalUrl) {
      void shell.openExternal(externalUrl);
    }
    return { action: "deny" };
  });

  window.on("page-title-updated", (event) => {
    event.preventDefault();
    window.setTitle(APP_DISPLAY_NAME);
  });
  window.webContents.on("did-finish-load", () => {
    if (mainWindow === window) codeUpdateHealth.windowLoaded();
    hasFinishedInitialLoad = true;
    window.setTitle(APP_DISPLAY_NAME);
    emitUpdateState();
    if (mainWindow === window) flushPendingRealtimeVoiceOwnerMessages();
  });
  window.webContents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument && mainWindow === window) {
      // Navigation destroys the AudioWorklet/WebRTC owner. Never leave a stale
      // auxiliary status surface claiming that the call is still connected.
      // The first hidden load may already have a shortcut toggle queued by the
      // caller that created this owner; later navigations must drop old input.
      withdrawRealtimeVoiceOverlayForOwnerLoss({
        preservePendingToggle: !hasFinishedInitialLoad,
      });
    }
  });
  window.webContents.on("did-start-loading", () => {
    if (pluginDeepLinkSubscriberWebContentsId === window.webContents.id) {
      pluginDeepLinkSubscriberWebContentsId = null;
      pluginDeepLinkAckWatchdog.clear();
      pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
      clearPluginDeepLinkRetryTimer();
    }
  });
  window.once("ready-to-show", () => {
    if (options.suppressInitialShow) {
      if (savedWindowState?.isMaximized) window.maximize();
      return;
    }
    // Preserve Moss's deliberate 1100x780 first-launch geometry, while restoring
    // subsequent window bounds and maximized state from the upstream state store.
    if (!savedWindowState) {
      showDesktopWindowAtLaunchSize(window, options);
    } else {
      showDesktopStartupWindow(window, {
        background: options.background ?? false,
        maximized: savedWindowState.isMaximized,
      });
    }
    if (process.platform === "win32") {
      // Re-materialize the version-tagged ICO, resync shortcuts, and stamp
      // AppUserModel properties via the deferred setImmediate path (never
      // immediate/spawnSync on startup), including when no saved window state exists.
      void applyPersistedDesktopAppIcon(window);
    }
    emitDesktopWindowState(window);
  });
  // Registered after the reveal above, so there's never a moment with no window.
  window.once("ready-to-show", () => {
    staticSnapshotProgress.close();
  });

  window.on("maximize", () => emitDesktopWindowState(window));
  window.on("unmaximize", () => emitDesktopWindowState(window));
  window.on("enter-full-screen", () => emitDesktopWindowState(window));
  window.on("leave-full-screen", () => emitDesktopWindowState(window));
  // No confirmation for closing the window on macOS: the app and its running work stay
  // up, so there is nothing to lose. Quitting asks only while work is running.
  window.on("close", (event) => {
    try {
      writeDesktopWindowState(DESKTOP_WINDOW_STATE_PATH, {
        version: 1,
        bounds: window.getNormalBounds(),
        isMaximized: window.isMaximized(),
      });
    } catch (error) {
      console.warn(`[desktop] Failed to persist window state: ${formatErrorMessage(error)}`);
    }

    if (
      desktopTray?.isActive() &&
      shouldHideWindowToTrayOnClose({
        platform: process.platform,
        closeToTray: desktopPreferences.closeToTray,
        explicitQuitRequested,
        shutdownComplete: desktopShutdownComplete,
        updaterHandoffActive: isUpdaterQuitAndInstallInFlight,
      })
    ) {
      event.preventDefault();
      window.hide();
      if (!desktopPreferences.hasShownTrayHint) {
        showTrayFirstHideNotification();
        desktopPreferences = updateDesktopPreferences(
          DESKTOP_PREFERENCES_PATH,
          { hasShownTrayHint: true },
          process.platform,
        );
      }
      return;
    }

    if (
      shouldDeferDesktopWindowClose({
        platform: process.platform,
        shutdownComplete: desktopShutdownComplete,
        updaterHandoffActive: isUpdaterQuitAndInstallInFlight,
      })
    ) {
      event.preventDefault();
      void confirmRunningChatsThenQuit("window-close");
      return;
    }

    if (
      process.platform === "linux" &&
      !desktopShutdownComplete &&
      !isUpdaterQuitAndInstallInFlight
    ) {
      event.preventDefault();
      void confirmRunningChatsThenQuit("window-close");
    }
  });

  if (options.deferAppLoad) {
    void window.loadURL(resolveStartupWindowUrl());
  } else {
    loadWindowApp(window, options);
  }

  if (process.platform === "linux" || process.platform === "win32") {
    try {
      void applyPersistedDesktopAppIcon(window, { reregisterTaskbarButton: false });
    } catch (error) {
      console.warn(`[desktop] Failed to apply startup app icon: ${formatErrorMessage(error)}`);
    }
  }

  window.on("closed", () => {
    if (connectorOAuthSubscriberWebContentsId === windowWebContentsId) {
      connectorOAuthSubscriberWebContentsId = null;
    }
    if (pluginDeepLinkSubscriberWebContentsId === windowWebContentsId) {
      pluginDeepLinkSubscriberWebContentsId = null;
      pluginDeepLinkAckWatchdog.clear();
      pluginDeepLinkNavigationQueue.cancelInFlightDelivery();
      clearPluginDeepLinkRetryTimer();
    }
    runningChatsQuitGuard.cancelPending();
    if (mainWindow === window) {
      mainWindow = null;
      realtimeVoiceOwnerMessages.resetForOwnerReload();
      // The auxiliary surface never outlives its sole media-owner renderer.
      disposeRealtimeVoiceOverlay();
    }
    browserManager.setWindow(null);
  });

  return window;
}

/**
 * Renderer crashes used to be entirely invisible to the main process: no listener, no
 * log line, no telemetry, and no way back — a renderer OOM kill just left the user
 * staring at a blank window. Recovery is deliberately narrow: only reasons the renderer
 * can actually come back from reload, and only a few times, because a deterministic
 * crash reloading forever is worse than one blank window.
 */
function attachRendererCrashRecovery(window: BrowserWindow): void {
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  const clearReloadTimer = (): void => {
    if (reloadTimer === null) return;
    clearTimeout(reloadTimer);
    reloadTimer = null;
  };

  window.webContents.on("render-process-gone", (_event, details) => {
    const description = `reason=${details.reason} exitCode=${details.exitCode}`;
    codeUpdateHealth.problem(`renderer gone ${description}`);
    writeDesktopLogHeader(`renderer process gone ${description}`);
    safeConsoleError(`[desktop] renderer process gone (${description})`);
    // A renderer that dies while hosting the quit-confirmation ask can never
    // answer it — declining would abandon a requested quit and (worse) show
    // the recovery prompt below, leaving a dead-UI app alive forever. Allow
    // the pending ask and count it as quitting for the crash policy.
    const quitAskPending = runningChatsQuitGuard.hasPendingAsk();
    runningChatsQuitGuard.allowPending();
    // A pending quit ask has not started shutdown: an unexpected crash while
    // that ask is open still belongs in diagnostics, even though recovery quits.
    if (!isQuitting && details.reason !== "clean-exit")
      trackBetaDiagnostics("app.renderer-crash", {
        kind: "crash",
        processType: "renderer",
        reason: details.reason,
        // Guarded explicitly: on stable builds betaDiagnostics is null and the
        // log file must not be touched at all.
        logTail: betaDiagnostics
          ? readLogTail(Path.join(LOG_DIR, DESKTOP_LOG_FILE_NAME))
          : undefined,
      });
    captureSentryException(new Error("Moss desktop renderer process gone"), {
      errorSource: "desktop-renderer",
      reason: String(details.reason).slice(0, 64),
      exitCode: details.exitCode ?? "none",
    });
    if (mainWindow === window) withdrawRealtimeVoiceOverlayForOwnerLoss();

    const response = rendererCrashPolicy.respondToCrash({
      reason: details.reason,
      quitting: isQuitting || quitAskPending,
      nowMs: Date.now(),
    });

    switch (response.kind) {
      case "ignore":
        return;
      case "reload":
        writeDesktopLogHeader(
          `renderer reload scheduled attempt=${response.attempt}/${RENDERER_MAX_AUTOMATIC_RELOADS} delayMs=${response.delayMs}`,
        );
        clearReloadTimer();
        reloadTimer = setTimeout(() => {
          reloadTimer = null;
          if (isQuitting || window.isDestroyed()) return;
          window.webContents.reload();
        }, response.delayMs);
        return;
      case "prompt":
        writeDesktopLogHeader(
          `renderer recovery prompt cause=${response.cause} crashes=${response.crashes}`,
        );
        presentRendererCrashRecovery(window, details.reason, response);
        return;
    }
  });

  // A hung renderer is not a crash — Chromium keeps the process alive — so it never
  // reaches the listener above. Logging both edges makes a freeze that the user
  // reports as "the app died" distinguishable from an actual crash in the same log.
  window.webContents.on("unresponsive", () => {
    captureSentryException(new Error("Moss desktop renderer unresponsive"), {
      errorSource: "desktop-renderer",
      boundary: "unresponsive",
    });
    writeDesktopLogHeader("renderer unresponsive");
  });
  window.webContents.on("responsive", () => {
    writeDesktopLogHeader("renderer responsive");
  });

  window.webContents.on("did-start-loading", () => {
    runningChatsQuitGuard.cancelPending();
  });

  window.on("closed", clearReloadTimer);
}

/**
 * Replaces the blank window with a blocking, actionable one once automatic recovery
 * stops (or was never allowed for this crash reason).
 */
function presentRendererCrashRecovery(
  window: BrowserWindow,
  reason: string,
  response: Extract<RendererCrashResponse, { kind: "prompt" }>,
): void {
  if (isQuitting || rendererCrashDialogInFlight) return;

  const message =
    response.cause === "reload-budget-exhausted"
      ? desktopText(
          {
            en: "Moss's window crashed {count} times in a row.",
            "zh-CN": "Moss 窗口连续崩溃了 {count} 次。",
            ja: "Moss のウインドウが {count} 回連続でクラッシュしました。",
            ko: "Moss 창이 {count}번 연속으로 충돌했습니다.",
            de: "Das Fenster von Moss ist {count}-mal hintereinander abgestürzt.",
            fr: "La fenêtre de Moss a planté {count} fois de suite.",
            es: "La ventana de Moss falló {count} veces seguidas.",
            "pt-BR": "A janela do Moss travou {count} vezes seguidas.",
            ru: "Число сбоев окна Moss подряд: {count}.",
            pl: "Okno Moss uległo awarii {count} razy z rzędu.",
            sv: "Moss fönster kraschade {count} gånger i rad.",
          },
          { count: response.crashes },
        )
      : desktopText({
          en: "Moss's window stopped unexpectedly.",
          "zh-CN": "Moss 窗口意外停止。",
          ja: "Moss のウインドウが予期せず停止しました。",
          ko: "Moss 창이 예기치 않게 멈췄습니다.",
          de: "Das Fenster von Moss wurde unerwartet beendet.",
          fr: "La fenêtre de Moss s’est arrêtée de façon inattendue.",
          es: "La ventana de Moss se detuvo de forma inesperada.",
          "pt-BR": "A janela do Moss parou inesperadamente.",
          ru: "Окно Moss неожиданно остановилось.",
          pl: "Okno Moss nieoczekiwanie przestało działać.",
          sv: "Moss fönster stoppades oväntat.",
        });
  const detail = [
    desktopText(
      {
        en: "The window's renderer process exited ({reason}).",
        "zh-CN": "窗口的渲染进程已退出（{reason}）。",
        ja: "ウインドウのレンダラープロセスが終了しました（{reason}）。",
        ko: "창의 렌더러 프로세스가 종료되었습니다({reason}).",
        de: "Der Renderer-Prozess des Fensters wurde beendet ({reason}).",
        fr: "Le processus de rendu de la fenêtre s’est arrêté ({reason}).",
        es: "El proceso de renderizado de la ventana terminó ({reason}).",
        "pt-BR": "O processo de renderização da janela foi encerrado ({reason}).",
        ru: "Процесс отрисовки окна завершился ({reason}).",
        pl: "Proces renderujący okna zakończył działanie ({reason}).",
        sv: "Fönstrets renderingsprocess avslutades ({reason}).",
      },
      { reason },
    ),
    response.cause === "reload-budget-exhausted"
      ? desktopText({
          en: "Moss paused automatic reloads so a repeating crash can't keep reloading in the background.",
          "zh-CN": "Moss 已暂停自动重新加载，以免反复崩溃的窗口在后台不断重新加载。",
          ja: "繰り返しクラッシュするウインドウがバックグラウンドで再読み込みを続けないよう、Moss は自動再読み込みを一時停止しました。",
          ko: "반복해서 충돌하는 창이 백그라운드에서 계속 새로 고쳐지지 않도록 Moss가 자동 새로 고침을 일시 중지했습니다.",
          de: "Moss hat das automatische Neuladen pausiert, damit ein wiederholt abstürzendes Fenster nicht ständig im Hintergrund neu lädt.",
          fr: "Moss a suspendu les rechargements automatiques pour qu’une fenêtre qui plante à répétition ne se recharge pas sans cesse en arrière-plan.",
          es: "Moss pausó las recargas automáticas para que una ventana que falla una y otra vez no siga recargándose en segundo plano.",
          "pt-BR":
            "O Moss pausou as recargas automáticas para que uma janela que trava repetidamente não continue recarregando em segundo plano.",
          ru: "Moss приостановил автоматическую перезагрузку, чтобы постоянно падающее окно не перезагружалось в фоне снова и снова.",
          pl: "Moss wstrzymał automatyczne przeładowywanie, aby okno, które ciągle ulega awarii, nie przeładowywało się bez końca w tle.",
          sv: "Moss har pausat automatisk omläsning så att ett fönster som kraschar upprepade gånger inte fortsätter att läsas in i bakgrunden.",
        })
      : desktopText({
          en: "This exit reason repeats on reload, so Moss did not retry automatically.",
          "zh-CN": "这个退出原因在重新加载后会重复出现，所以 Moss 没有自动重试。",
          ja: "この終了理由は再読み込みしても繰り返されるため、Moss は自動で再試行しませんでした。",
          ko: "이 종료 원인은 새로 고쳐도 반복되므로 Moss가 자동으로 다시 시도하지 않았습니다.",
          de: "Dieser Beendigungsgrund tritt nach dem Neuladen erneut auf, daher hat Moss es nicht automatisch erneut versucht.",
          fr: "Cette cause d’arrêt se reproduit après rechargement, Moss n’a donc pas réessayé automatiquement.",
          es: "Este motivo de cierre se repite al recargar, así que Moss no lo volvió a intentar automáticamente.",
          "pt-BR":
            "Esse motivo de encerramento se repete ao recarregar, então o Moss não tentou novamente de forma automática.",
          ru: "Эта причина завершения повторяется после перезагрузки, поэтому Moss не стал повторять попытку автоматически.",
          pl: "Ta przyczyna zakończenia powtarza się po przeładowaniu, więc Moss nie ponowił próby automatycznie.",
          sv: "Den här avslutsorsaken upprepas vid omläsning, så Moss försökte inte igen automatiskt.",
        }),
    `${desktopText({ en: "Log file:", "zh-CN": "日志文件：", ja: "ログファイル:", ko: "로그 파일:", de: "Protokolldatei:", fr: "Fichier journal :", es: "Archivo de registro:", "pt-BR": "Arquivo de log:", ru: "Файл журнала:", pl: "Plik logu:", sv: "Loggfil:" })}\n${Path.join(LOG_DIR, DESKTOP_LOG_FILE_NAME)}`,
  ].join("\n\n");

  const task = (async () => {
    for (;;) {
      const result = await dialog.showMessageBox({
        type: "error",
        title: desktopText({
          en: "Moss's window stopped",
          "zh-CN": "Moss 窗口已停止",
          ja: "Moss のウインドウが停止しました",
          ko: "Moss 창이 멈췄습니다",
          de: "Das Fenster von Moss wurde beendet",
          fr: "La fenêtre de Moss s’est arrêtée",
          es: "La ventana de Moss se detuvo",
          "pt-BR": "A janela do Moss parou",
          ru: "Окно Moss остановилось",
          pl: "Okno Moss przestało działać",
          sv: "Moss fönster har stoppats",
        }),
        message,
        detail,
        buttons: nativeDialogButtons(["Reload", "Open logs", "Quit"]),
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      });

      if (result.response === 1) {
        await openDesktopLogDirectory();
        continue;
      }

      if (result.response === 0) {
        // A user-driven reload is a fresh start, not a continuation of the streak.
        rendererCrashPolicy.reset();
        if (!window.isDestroyed()) {
          window.webContents.reload();
        }
        return;
      }

      requestGracefulAppQuit("renderer crashed");
      return;
    }
  })().finally(() => {
    if (rendererCrashDialogInFlight === task) {
      rendererCrashDialogInFlight = null;
    }
  });
  rendererCrashDialogInFlight = task;
}

function configureMediaPermissions(): void {
  const trustedRendererUrl = resolveRendererAppEntryUrl();
  const resolveTrustedWebContents = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return null;
    }
    return mainWindow.webContents;
  };

  for (const targetSession of [
    session.defaultSession,
    session.fromPartition(BROWSER_SESSION_PARTITION),
    session.fromPartition(REALTIME_VOICE_OVERLAY_SESSION_PARTITION),
  ]) {
    if (!targetSession) continue;

    targetSession.setPermissionCheckHandler(
      (webContents, permission, requestingOrigin, details) => {
        if (isClipboardWritePermission(webContents, permission, details, requestingOrigin)) {
          return true;
        }
        if (
          !shouldAllowMediaPermissionCheck({
            permission,
            webContents,
            trustedWebContents: resolveTrustedWebContents(),
            trustedRendererUrl,
            requestingOrigin,
            details,
          })
        ) {
          return false;
        }

        return (
          process.platform !== "darwin" ||
          systemPreferences.getMediaAccessStatus("microphone") === "granted"
        );
      },
    );

    targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      if (isClipboardWritePermission(webContents, permission, details)) {
        callback(true);
        return;
      }
      if (
        !shouldAllowMediaPermissionRequest({
          permission,
          webContents,
          trustedWebContents: resolveTrustedWebContents(),
          trustedRendererUrl,
          details,
        })
      ) {
        callback(false);
        return;
      }

      if (process.platform === "darwin") {
        const status = systemPreferences.getMediaAccessStatus("microphone");
        if (status === "granted") {
          callback(true);
          return;
        }

        void systemPreferences
          .askForMediaAccess("microphone")
          .then(callback, () => callback(false));
        return;
      }

      callback(true);
    });
  }
}

function configureRealtimeVoiceMediaRequests(): void {
  const productionPublicConfig = desktopProductionPublicConfig();
  const cnRealm = productionPublicConfig?.authRealms["memfire-phone"];
  const realtimeRelayUrl = app.isPackaged
    ? cnRealm?.realtimeRelayUrl
    : process.env.MOSS_MEMFIRE_PHONE_REALTIME_RELAY_URL;
  const realtimeRelayFallbackUrls = app.isPackaged
    ? (cnRealm?.realtimeRelayFallbackUrls ?? [])
    : splitMossServiceUrlList(process.env.MOSS_MEMFIRE_PHONE_REALTIME_RELAY_FALLBACK_URLS);
  const policy = createRealtimeVoiceMediaRequestPolicy({
    realtimeRelayUrl,
    realtimeRelayFallbackUrls,
    trustedRendererUrl: resolveRendererAppEntryUrl(),
  });
  if (policy === null) {
    return;
  }

  for (const targetSession of [
    session.defaultSession,
    session.fromPartition(REALTIME_VOICE_OVERLAY_SESSION_PARTITION),
  ]) {
    targetSession.webRequest.onBeforeSendHeaders((details, callback) => {
      callback({ requestHeaders: policy(details) });
    });
  }
}

// Override Electron's userData path before the `ready` event so that
// Chromium session data uses a filesystem-friendly directory name.
// Must be called synchronously at the top level — before `app.whenReady()`.
if (hasSingleInstanceLock && !mossAuthProtocolRelay) {
  repairBrowserProfileBeforeElectronReady(userDataPath);
}

configureAppIdentity();
configureElectronNetwork();

if (!hasSingleInstanceLock || mossAuthProtocolRelay) {
  app.quit();
} else {
  if (shouldRegisterMossAuthCallbackProtocolClient(process.env)) {
    registerMossAuthCallbackProtocolClient();
  } else {
    writeDesktopLogHeader("Moss auth callback protocol client registration disabled");
  }
  queueMossAuthCallbackFromArgv(process.argv);

  // macOS delivers custom-scheme launches through open-url, including during
  // startup before app.whenReady() has resolved.
  app.on("open-url", (event, url) => {
    if (queueMossAuthCallback(url)) {
      event.preventDefault();
    }
  });

  // Windows and Linux pass a protocol activation to the primary process via
  // second-instance argv. Ordinary launches retain refocus; an explicit
  // --background launch only queues callbacks and leaves the foreground alone.
  app.on("second-instance", (_event, argv) => {
    if (getDesktopPageAppsManager().handleSecondInstanceArgv(argv)) {
      return;
    }
    handleDesktopSecondInstance(argv, {
      queueAuthCallback: queueMossAuthCallbackFromArgv,
      focusWindow: focusMainWindow,
    });
  });
}

// Restores the imported browser session's cookies. Never rejects: a failure or timeout
// leaves the browser without saved cookies, as before.
async function restoreBrowserSession(restore: BrowserSessionRestore): Promise<void> {
  try {
    let restoreTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        restore.initialize().finally(() => clearTimeout(restoreTimer)),
        new Promise<never>((_, reject) => {
          restoreTimer = setTimeout(
            () => reject(new Error("Browser session restoration timed out.")),
            BROWSER_SESSION_RESTORE_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(restoreTimer);
    }
  } catch {
    console.warn(
      "[Moss browser] Secure session restoration is unavailable; no saved session cookies were restored.",
    );
  }
}

async function bootstrap(): Promise<void> {
  writeDesktopLogHeader("bootstrap start");
  logCodeUpdateBoot();
  const background = isBackgroundDesktopLaunch(process.argv);
  const pageApps = getDesktopPageAppsManager();
  const coldStartPageApp = pageApps.inspectInitialArgv(process.argv) !== null;
  if (!(await requireCurrentDesktopMigrationBundle())) {
    return;
  }
  // Ahead of the recovery gate on purpose. A startup that blocks below returns
  // early, and every path that could ship the fix for whatever blocked it lives
  // after that return: an install wedged on a bad migration would be unable to
  // update out of it, which is exactly how 0.6.0 stranded its users. The
  // updater touches no database state, so configuring it first is safe.
  configureAutoUpdater();

  const migrationRecoveryOutcome = await handleDesktopMigrationRecovery();
  if (migrationRecoveryOutcome !== "continue") {
    return;
  }

  // A `download` build knows here which runtimes are installed; missing ones download in the
  // background from now on, the default agent's first.
  await startAgentRuntimeDownloads();

  // The packaged runtime is byte-pinned at build time. Its first Windows start
  // can still take longer than a warm synchronous --version check. Validate
  // asynchronously before backendEnv consumes it, retaining version drift guards.
  if (!agentRuntimeDownloads) {
    await prepareBundledClaudeStartupVersion({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    });
  }
  if (app.isPackaged && !agentRuntimeDownloads) {
    const codex = await resolveBundledCodexBinaryAsync({
      resourcesPath: process.resourcesPath,
      platform: process.platform,
      arch: process.arch,
    });
    if (!codex.ok) safeConsoleError(`[desktop] ${codex.message}`);
    bundledCodexBackendEnvCache = toBundledCodexBackendEnv(codex);
  }

  backendAuthToken = Crypto.randomBytes(24).toString("hex");
  hoolaCanvasBridgeToken = Crypto.randomBytes(32).toString("base64url");
  await reserveBackendEndpoint("bootstrap");

  browserSessionRestore = new BrowserSessionRestore(
    Path.join(BASE_DIR, "browser-session-restore"),
    createCookieSessionBackend(BROWSER_SESSION_PARTITION),
    browserOsKeyStore,
  );
  // Saved cookies feed neither the backend nor the window, so they are restored while the
  // backend starts. Browser tools and the first window wait for them below, so no page in
  // the browser partition loads before they are back.
  const browserSessionRestored = restoreBrowserSession(browserSessionRestore);

  registerIpcHandlers();
  mcpAppSandboxRuntime.registerIpcHandlers();
  getDesktopPageAppsManager().registerIpcHandlers();
  if (selfReportPolicy.enabled) {
    registerSelfReportIpc({
      ipcMain,
      userDataDir: app.getPath("userData"),
      screen,
      mainWindowFor: (event) =>
        mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
          ? mainWindow
          : null,
    });
    writeDesktopLogHeader(`self-report tools enabled (${selfReportPolicy.reason})`);
  }
  writeDesktopLogHeader("bootstrap ipc handlers registered");
  try {
    await ensureBrowserHostPipeServer(browserSessionRestored);
  } catch (error) {
    console.warn("[Moss browser] Failed to start browser host pipe", error);
  }
  await startCuaHost();
  startBackend();
  writeDesktopLogHeader("bootstrap backend start requested");
  void pruneBackendCompileCaches(backendCompileCacheDir());
  if (process.platform === "darwin" || process.platform === "linux") {
    // Reaps drivers left by a host that died. It feeds nothing above, so it no longer
    // holds the backend's start behind a synchronous process listing.
    void sweepOrphanedCuaDriversInBackground();
  }

  // The window's webviews are browser-partition pages: they must not load before saved
  // cookies are restored.
  await browserSessionRestored;

  if (isDevelopment) {
    void waitForBackendWindowReady(backendHttpUrl)
      .then((source) => {
        writeDesktopLogHeader(`bootstrap backend ready source=${source}`);
        if (coldStartPageApp && pageApps.launchPendingColdStartApp()) {
          writeDesktopLogHeader("bootstrap standalone page app launched");
          return;
        }
        if (!mainWindow) {
          mainWindow = createWindow({ background });
          writeDesktopLogHeader("bootstrap main window created");
        }
      })
      .catch((error) => {
        if (isBackendReadinessAborted(error)) {
          return;
        }
        writeDesktopLogHeader(
          `bootstrap backend readiness warning message=${formatErrorMessage(error)}`,
        );
        console.warn("[desktop] backend readiness check timed out during dev bootstrap", error);
        if (coldStartPageApp && pageApps.launchPendingColdStartApp()) {
          return;
        }
        if (!mainWindow) {
          mainWindow = createWindow({ background });
          writeDesktopLogHeader("bootstrap main window created after readiness warning");
        }
      });
    return;
  }

  if (coldStartPageApp) {
    void waitForBackendWindowReady(backendHttpUrl)
      .then(() => {
        if (!pageApps.launchPendingColdStartApp()) {
          ensureInitialBackendWindowOpen(backendHttpUrl, { background });
        }
      })
      .catch(() => {
        ensureInitialBackendWindowOpen(backendHttpUrl, { background });
      });
    return;
  }

  ensureInitialBackendWindowOpen(backendHttpUrl, { background });
}

app.on("before-quit", (event) => {
  writeDesktopLogHeader("before-quit received");
  if (desktopShutdownComplete) {
    return;
  }

  if (isUpdaterQuitAndInstallInFlight) {
    // Electron's updater owns this quit; canceling it would turn install into a plain app quit.
    try {
      if (
        !activeUpdateInstallHandoff ||
        !markInstallHandoffSync(getUpdateInstallMarkerPath(), activeUpdateInstallHandoff)
      ) {
        throw new Error("Durable update install handoff no longer matches the active attempt.");
      }
    } catch (error) {
      event.preventDefault();
      const failedHandoff = activeUpdateInstallHandoff;
      clearUpdaterInstallInFlightAfterError();
      const consecutiveFailures = recordInstallMarkerFailure(
        new Date().toISOString(),
        failedHandoff,
      );
      setUpdateState({
        ...reduceDesktopUpdateStateOnInstallFailure(
          updateState,
          "The downloaded update could not be handed to the installer safely.",
        ),
        installFailureCount: consecutiveFailures,
      });
      console.error(
        `[desktop-updater] Refused mismatched install handoff during quit: ${formatErrorMessage(error)}`,
      );
      recoverDesktopAfterUpdaterInstallFailure();
      return;
    }
    // Keep any deferred plain-quit intent until the process actually exits.
    // before-quit is not proof of a successful updater handoff: the watchdog
    // can still discover that quitAndInstall left this process alive.
    if (deferredDesktopQuitIntent.observeUpdaterQuitAttempt()) {
      writeDesktopLogHeader("deferred quit preserved through updater quit-and-install attempt");
    }
    hideDesktopWindowForImmediateQuit();
    writeDesktopLogHeader("before-quit allowing updater quit-and-install");
    return;
  }

  if (isUpdaterInstallPreparing) {
    // Keep user/system quits from preempting the pending updater install with a plain app.quit().
    deferDesktopQuitUntilUpdaterSettles("before-quit");
    event.preventDefault();
    return;
  }

  if (
    !runningChatsQuitGuard.hasPendingAsk() &&
    shouldStandInForQuit({
      openStandaloneCount: desktopPageAppsManager?.windowManager.getInstalledOpenCount() ?? 0,
      updaterQuitAndInstall: isUpdaterQuitAndInstallInFlight,
      desktopShutdownComplete,
    })
  ) {
    event.preventDefault();
    desktopPageAppsManager?.windowManager.enterStandInForQuit();
    hideDesktopWindowForImmediateQuit();
    writeDesktopLogHeader("Moss quit with standalone page apps open; staying alive out of sight");
    return;
  }

  explicitQuitRequested = true;
  event.preventDefault();
  void confirmRunningChatsThenQuit("before-quit");
});

app.on("will-quit", () => {
  desktopTray?.destroy();
  desktopTray = null;
  if (isUpdaterQuitAndInstallInFlight) {
    browserManager.dispose();
    backendLogSink?.close();
    desktopLogSink?.close();
  }
  removeHoolaCanvasBridgeDescriptor();
  if (browserPanelPreferences.get().cookieRetention === "untilQuit") {
    void clearBrowserPanelData();
  }
});

// Last lifecycle event, also after app.exit(): from here on only process teardown is left.
app.on("quit", () => {
  raiseDesktopExitPriority({
    listHelperPids: () => app.getAppMetrics().map((metric) => metric.pid),
  });
});

if (hasSingleInstanceLock) {
  app
    .whenReady()
    .then(() => {
      ensureDownloadDirectories(app);
      writeDesktopLogHeader("app ready");
      if (betaDiagnostics) {
        betaDiagnostics.start();
        const previousLaunchVersion = parseLastLaunchVersion(readLaunchVersionRecordContents());
        trackBetaDiagnostics("app.start", {
          kind: "lifecycle",
          osVersion: process.getSystemVersion(),
          locale: app.getLocale(),
        });
        if (previousLaunchVersion !== null && previousLaunchVersion !== app.getVersion()) {
          // A version change across launches means an update install landed.
          trackBetaDiagnostics("update.installed", {
            kind: "update",
            outcome: "ok",
            targetVersion: app.getVersion(),
          });
        }
      }
      configureAppIdentity();
      if (process.platform === "win32") {
        try {
          ensureWindowsShellAppUserModelHelper(Path.join(STATE_DIR, "taskbar-icons"));
        } catch (error) {
          console.warn(
            `[desktop] Failed to prepare Windows shell icon helper: ${formatErrorMessage(error)}`,
          );
        }
      }
      applyInitialMacDockIcon();
      registerMacAppearanceIconSync();
      refreshMacIconCacheOnVersionChange();
      configureMediaPermissions();
      configureRealtimeVoiceMediaRequests();
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        const nextHeaders = applyPageAppPermissionsPolicyHeaders(details);
        callback(nextHeaders ? { responseHeaders: nextHeaders } : {});
      });
      initializeDesktopAppSnap();
      initializeRealtimeVoiceShortcut();
      screen.on("display-added", repositionRealtimeVoiceOverlayAfterDisplayChange);
      screen.on("display-removed", repositionRealtimeVoiceOverlayAfterDisplayChange);
      screen.on("display-metrics-changed", repositionRealtimeVoiceOverlayAfterDisplayChange);
      getDesktopPageAppsManager().pruneStaleInstalled();
      getDesktopPageAppsManager().startPolicyPolling();
      configureApplicationMenu();
      if (isCloseToTraySupported(process.platform)) {
        initializeDesktopTray();
      }
      if (
        registerConnectorOAuthProtocolClient(app as unknown as ConnectorOAuthProtocolClient) ===
        "failed"
      ) {
        console.warn("[desktop] Failed to register the connector OAuth callback protocol.");
      }
      mcpAppSandboxRuntime.registerProtocol();
      // Not awaited: the first launch of a new archive copies thousands of files,
      // and the app events below must be wired up while that runs.
      void prepareServedStaticRoot()
        .then(() => {
          staticSnapshotProgress.finish();
          if (isQuitting) return;
          registerDesktopProtocol();
          startBundleSwapWatcher();
          return bootstrap();
        })
        .catch((error) => {
          if (error instanceof BundleChangedDuringStartupError) {
            restartAfterStartupBundleSwap(error);
            return;
          }
          handleFatalStartupError("bootstrap", error);
        });

      app.on("browser-window-blur", () => {
        markDesktopAppBackgrounded();
      });

      if (betaDiagnostics) {
        app.on("child-process-gone", (_event, details) => {
          // GPU/utility process crashes; details.reason is a fixed Electron enum.
          if (isQuitting || details.reason === "clean-exit") return;
          trackBetaDiagnostics("app.child-process-crash", {
            kind: "crash",
            processType: details.type,
            reason: details.reason,
            logTail: readLogTail(Path.join(LOG_DIR, DESKTOP_LOG_FILE_NAME)),
          });
        });
      }

      app.on("browser-window-focus", () => {
        handleDesktopAppForegrounded();
      });

      app.on("activate", () => {
        if (desktopStartupBlockedForDatabaseRestore || isQuitting) {
          return;
        }
        handleDesktopAppForegrounded();
        // Auxiliary always-on-top surfaces never satisfy the app's content
        // window lifecycle. Dock activation must recreate/focus the real owner.
        if (!resolveDesktopContentWindow()) {
          if (!isDevelopment) {
            ensureInitialBackendWindowOpen(backendHttpUrl);
            return;
          }
          void waitForBackendWindowReady(backendHttpUrl)
            .catch((error) => {
              if (isBackendReadinessAborted(error)) {
                return;
              }
              console.warn(
                "[desktop] backend readiness check timed out during dev activate",
                error,
              );
            })
            .finally(() => {
              if (!mainWindow) {
                mainWindow = createWindow();
              }
            });
          return;
        }
        focusMainWindow();
      });
    })
    .catch((error) => {
      handleFatalStartupError("whenReady", error);
    });
}

// GPU, utility, and pepper process failures never reach the window's renderer listener,
// so without this they are invisible too. Chromium respawns these itself — the value is
// the log line that explains a sudden loss of GPU acceleration or a dead audio/network
// service. Clean exits are routine teardown, so they stay out of the log.
app.on("child-process-gone", (_event, details) => {
  if (details.reason === "clean-exit") return;
  captureSentryException(new Error("Moss desktop child process gone"), {
    errorSource: "desktop-child-process",
    processType: String(details.type).slice(0, 64),
    reason: String(details.reason).slice(0, 64),
    exitCode: details.exitCode ?? "none",
  });
  const attributes = [
    `type=${details.type}`,
    `reason=${details.reason}`,
    `exitCode=${details.exitCode}`,
    ...(details.serviceName ? [`service=${details.serviceName}`] : []),
    ...(details.name ? [`name=${sanitizeLogValue(details.name)}`] : []),
  ].join(" ");
  writeDesktopLogHeader(`child process gone ${attributes}`);
  safeConsoleError(`[desktop] child process gone (${attributes})`);
});

app.on("window-all-closed", () => {
  const trayKeepsAppAlive = Boolean(desktopTray?.isActive() && desktopPreferences.closeToTray);
  if (
    process.platform !== "darwin" &&
    (explicitQuitRequested || desktopShutdownComplete || !trayKeepsAppAlive)
  ) {
    app.quit();
  }
});

if (process.platform !== "win32") {
  process.on("uncaughtException", (error: unknown) => {
    if (!isBrokenPipeError(error)) {
      captureSentryException(new Error("Moss desktop uncaught exception"), {
        errorSource: "desktop-process",
        boundary: "uncaught-exception",
        errorClass: error instanceof Error ? error.name.slice(0, 96) : "UnknownError",
      });
      void flushSentry();
      throw error;
    }
    if (desktopShutdownPromise) return;
    writeDesktopLogHeader("EPIPE received");
    requestGracefulAppQuit("EPIPE");
  });

  registerDesktopTerminationSignalHandlers({
    ready: app.whenReady(),
    source: process,
    isShutdownStarted: () => desktopShutdownPromise !== null,
    onSignal: (signal) => {
      writeDesktopLogHeader(`${signal} received`);
      requestGracefulAppQuit(signal);
    },
  });
}
