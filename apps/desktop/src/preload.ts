import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  BrowserAnnotationEvent,
  BrowserUseOpenPanelRequest,
  DesktopAgentCursorStyle,
  DesktopBridge,
  DesktopComputerPreviewFrame,
  DesktopPageAppNodeApiEvent,
  DesktopPageAppPermissionsSummary,
  DesktopPageAppPickedInMenuEvent,
  DesktopRealtimeVoiceOverlayBridge,
  DesktopRealtimeVoiceOverlayPresentation,
  DesktopDiagnosticActivity,
  InstalledDesktopPageApp,
  PageAppId,
} from "@moss/contracts";
import { normalizeDesktopWsUrl, resolveDesktopWsUrlFromEnv } from "./desktopWsBridge";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";
import { SELF_REPORT_PRELOAD_ARGUMENT } from "./selfReportArgument";
import { decodeMcpAppSandboxHostPortEnvelope } from "./mcpAppSandbox/preloadProtocol";
import {
  createConnectorOAuthCallbackBridge,
  type ConnectorOAuthCallbackIpcRenderer,
} from "./connectorOAuthCallbackPreload";
import {
  createPluginDeepLinkBridge,
  type PluginDeepLinkIpcRenderer,
} from "./pluginDeepLinkPreload";
import {
  type DesktopRealtimeVoiceOverlayPointerDragEvent,
  isDesktopRealtimeVoiceOverlayCommand,
  normalizeDesktopRealtimeVoiceOverlayCommandRequest,
  normalizeDesktopRealtimeVoiceOverlayHandoff,
  normalizeDesktopRealtimeVoiceOverlayPointerDragEvent,
  normalizeDesktopRealtimeVoiceOverlayPublication,
  REALTIME_VOICE_OVERLAY_PRELOAD_ARGUMENT,
  REALTIME_VOICE_OVERLAY_POINTER_DRAG_IPC_CHANNEL,
} from "./realtimeVoiceOverlay";
import {
  parseQuitConfirmationRequest,
  parseQuitConfirmationResponse,
} from "./runningChatsQuitGuard";

const IPC = DESKTOP_IPC_CHANNELS;
const isRealtimeVoiceOverlay = process.argv.includes(REALTIME_VOICE_OVERLAY_PRELOAD_ARGUMENT);
let realtimeVoiceToggleSubscriberCount = 0;
let realtimeVoiceCommandSubscriberCount = 0;
// Live computerPreview.onFrame listeners in this renderer.
let computerPreviewListenerCount = 0;

function closeMcpAppPorts(ports: readonly { close: () => void }[]): void {
  for (const port of ports) {
    try {
      port.close();
    } catch {
      // Stale/closed transfer.
    }
  }
}

function installMcpAppTrustedPortBroker(): void {
  const acceptedHandoffs = new Set<string>();
  ipcRenderer.on(IPC.mcpApps.trustedMessage, (event, payload: unknown) => {
    const envelope = decodeMcpAppSandboxHostPortEnvelope(payload);
    const origin = window.location.origin;
    if (
      !envelope ||
      origin === "null" ||
      envelope.origin === "null" ||
      event.ports.length !== envelope.portNames.length + 1
    ) {
      closeMcpAppPorts(event.ports);
      return;
    }
    const handoffKey = `${envelope.sandboxId}:${envelope.initId}`;
    if (acceptedHandoffs.has(handoffKey)) {
      closeMcpAppPorts(event.ports);
      return;
    }
    acceptedHandoffs.add(handoffKey);
    if (acceptedHandoffs.size > 256) {
      const oldest = acceptedHandoffs.values().next().value;
      if (typeof oldest === "string") acceptedHandoffs.delete(oldest);
    }
    try {
      window.postMessage(envelope, origin, [...event.ports]);
    } catch {
      closeMcpAppPorts(event.ports);
      acceptedHandoffs.delete(handoffKey);
    }
  });
}

type DesktopRealtimeVoiceOverlayPrivateBridge = DesktopRealtimeVoiceOverlayBridge & {
  /** Renderer-only hint used to keep the transparent native window click-through. */
  setPointerInteractive(interactive: boolean): void;
  /** Narrow pointer lifecycle used to move the native window without exposing Electron APIs. */
  sendPointerDrag(event: DesktopRealtimeVoiceOverlayPointerDragEvent): void;
};

function isRealtimeVoiceOverlayPresentation(
  value: unknown,
): value is DesktopRealtimeVoiceOverlayPresentation {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  const publication = normalizeDesktopRealtimeVoiceOverlayPublication(candidate);
  return (
    publication !== null &&
    typeof candidate.revision === "number" &&
    Number.isSafeInteger(candidate.revision) &&
    candidate.revision >= 0 &&
    typeof candidate.generation === "number" &&
    Number.isSafeInteger(candidate.generation) &&
    candidate.generation >= 0 &&
    typeof candidate.mediaOwnerActive === "boolean"
  );
}

function getDesktopWsUrl(): string | null {
  try {
    const ipcWsUrl = normalizeDesktopWsUrl(ipcRenderer.sendSync(IPC.wsUrl));
    return ipcWsUrl ?? resolveDesktopWsUrlFromEnv(process.env);
  } catch {
    return resolveDesktopWsUrlFromEnv(process.env);
  }
}

function getBetaDiagnosticsBridge(): DesktopBridge["betaDiagnostics"] {
  try {
    if (ipcRenderer.sendSync(IPC.betaDiagnostics.enabled) !== true) return undefined;
    return {
      rendererReady: () => ipcRenderer.send(IPC.betaDiagnostics.rendererReady),
      reportError: (error) => ipcRenderer.send(IPC.betaDiagnostics.reportError, error),
      reportIssue: (issue) => ipcRenderer.invoke(IPC.betaDiagnostics.reportIssue, issue),
      getReportStatus: (id) => ipcRenderer.invoke(IPC.betaDiagnostics.getReportStatus, id),
      recordActivity: (breadcrumb) =>
        ipcRenderer.send(IPC.betaDiagnostics.recordActivity, breadcrumb),
    };
  } catch {
    return undefined;
  }
}

function parseBrowserOpenPanelRequest(payload: unknown): BrowserUseOpenPanelRequest | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const threadId = (payload as { readonly threadId?: unknown }).threadId;
  if (typeof threadId !== "string" || threadId.trim().length === 0) {
    return null;
  }
  return { threadId: threadId as BrowserUseOpenPanelRequest["threadId"] };
}

// Structured clone delivers a Node Buffer as Uint8Array; the JSON-era
// {type:"Buffer",data:[...]} shape is normalized too so the listener always
// receives a plain Uint8Array.
function computerPreviewFrameBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (
    value !== null &&
    typeof value === "object" &&
    (value as { readonly type?: unknown }).type === "Buffer" &&
    Array.isArray((value as { readonly data?: unknown }).data)
  ) {
    return Uint8Array.from((value as { readonly data: readonly number[] }).data);
  }
  return null;
}

function parseComputerPreviewFrame(payload: unknown): DesktopComputerPreviewFrame | null {
  if (!payload || typeof payload !== "object") return null;
  const frame = payload as Record<string, unknown>;
  if (typeof frame.windowId !== "number" || !Number.isFinite(frame.windowId)) return null;
  if (typeof frame.seq !== "number" || !Number.isFinite(frame.seq)) return null;
  const jpeg = computerPreviewFrameBytes(frame.jpeg);
  if (!jpeg || jpeg.byteLength === 0) return null;
  return { windowId: frame.windowId, seq: frame.seq, jpeg };
}

function parseBrowserAnnotationEvent(payload: unknown): BrowserAnnotationEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const event = payload as Record<string, unknown>;
  if (
    !["started", "cancelled", "document-changed", "markers-synced", "committed"].includes(
      String(event.kind),
    ) ||
    typeof event.threadId !== "string" ||
    typeof event.tabId !== "string" ||
    !event.document ||
    typeof event.document !== "object" ||
    !event.source ||
    typeof event.source !== "object"
  ) {
    return null;
  }
  const document = event.document as Record<string, unknown>;
  const source = event.source as Record<string, unknown>;
  if (
    typeof document.token !== "string" ||
    typeof document.key !== "string" ||
    typeof document.url !== "string" ||
    typeof source.url !== "string" ||
    typeof source.pageTitle !== "string"
  ) {
    return null;
  }
  return payload as BrowserAnnotationEvent;
}

const betaDiagnosticsBridge = getBetaDiagnosticsBridge();
let lastBrowserResize = -Infinity;
function recordBrowserActivity(activity: DesktopDiagnosticActivity): void {
  try {
    if (!betaDiagnosticsBridge?.recordActivity) return;
    if (activity === "browser.resize") {
      const now = Date.now();
      if (now - lastBrowserResize < 1_000) return;
      lastBrowserResize = now;
    }
    betaDiagnosticsBridge.recordActivity({ activity, phase: "started" });
  } catch {
    /* best effort */
  }
}

// Only when main started this window with self-report enabled (see selfReport.ts).
const selfReportBridge: DesktopBridge["selfReport"] = process.argv.includes(
  SELF_REPORT_PRELOAD_ARGUMENT,
)
  ? {
      enabled: true,
      resize: (size) => ipcRenderer.invoke(IPC.selfReport.resize, size),
      capture: (request) => ipcRenderer.invoke(IPC.selfReport.capture, request),
      restore: () => ipcRenderer.invoke(IPC.selfReport.restore),
      placement: () => ipcRenderer.invoke(IPC.selfReport.placement),
    }
  : undefined;

const desktopBridge = {
  ...(betaDiagnosticsBridge ? { betaDiagnostics: betaDiagnosticsBridge } : {}),
  ...(selfReportBridge ? { selfReport: selfReportBridge } : {}),
  getWsUrl: getDesktopWsUrl,
  whenBackendReady: () => ipcRenderer.invoke(IPC.backendReady),
  remoteComputers: {
    list: () => ipcRenderer.invoke(IPC.remoteComputers.list),
    pair: (input) => ipcRenderer.invoke(IPC.remoteComputers.pair, input),
    cancelPairing: (id) => ipcRenderer.invoke(IPC.remoteComputers.cancelPairing, id),
    connect: (id) => ipcRenderer.invoke(IPC.remoteComputers.connect, id),
    disconnect: (id) => ipcRenderer.invoke(IPC.remoteComputers.disconnect, id),
    remove: (id) => ipcRenderer.invoke(IPC.remoteComputers.remove, id),
  },
  ssh: {
    list: () => ipcRenderer.invoke(IPC.ssh.list),
    listConfigHosts: () => ipcRenderer.invoke(IPC.ssh.listConfigHosts),
    save: (input) => ipcRenderer.invoke(IPC.ssh.save, input),
    remove: (id) => ipcRenderer.invoke(IPC.ssh.remove, id),
    connect: (input) => ipcRenderer.invoke(IPC.ssh.connect, input),
    disconnect: (id) => ipcRenderer.invoke(IPC.ssh.disconnect, id),
    pickIdentityFile: () => ipcRenderer.invoke(IPC.ssh.pickIdentity),
  },
  // Fail closed: if main can't answer, nothing should be sent.
  getErrorReportsEnabled: () => {
    try {
      return ipcRenderer.sendSync(IPC.errorReports.get) === true;
    } catch {
      return false;
    }
  },
  setErrorReportsEnabled: (enabled) => ipcRenderer.invoke(IPC.errorReports.set, enabled),
  previewChannel: {
    get: () => ipcRenderer.invoke(IPC.previewChannel.get),
    set: (on: boolean) => ipcRenderer.invoke(IPC.previewChannel.set, on),
  },
  reportBackendLink: (event) => ipcRenderer.send(IPC.backendLink, event),
  flushStorage: () => ipcRenderer.send(IPC.flushStorage),
  backendStartup: {
    getFailure: () => ipcRenderer.invoke(IPC.backendStartup.getFailure),
    onFailure: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, failure: unknown) => {
        if (typeof failure !== "object") return;
        listener(failure as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.backendStartup.failure, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.backendStartup.failure, wrappedListener);
      };
    },
    retry: () => ipcRenderer.invoke(IPC.backendStartup.retry),
    openLogFolder: () => ipcRenderer.invoke(IPC.backendStartup.openLogFolder),
  },
  // Absolute path for OS-dropped File objects (folders with spaces/parens, etc.).
  getPathForFile: (file: File) => {
    try {
      const path = webUtils.getPathForFile(file);
      return typeof path === "string" && path.trim().length > 0 ? path : null;
    } catch {
      return null;
    }
  },
  pickFolder: () => ipcRenderer.invoke(IPC.pickFolder),
  saveFile: (input) => ipcRenderer.invoke(IPC.saveFile, input),
  confirm: (message) => ipcRenderer.invoke(IPC.confirm, message),
  setTheme: (theme, startupBackgrounds) =>
    ipcRenderer.invoke(IPC.setTheme, theme, startupBackgrounds),
  setWindowMaterial: (input) => ipcRenderer.invoke(IPC.setWindowMaterial, input),
  setUiLocale: (locale) => ipcRenderer.invoke(IPC.setUiLocale, locale),
  setDockIconPreference: (preference) => ipcRenderer.invoke(IPC.setDockIconPreference, preference),
  getAppIcon: () => ipcRenderer.invoke(IPC.getAppIcon),
  getAppFileIcon: (path) => ipcRenderer.invoke(IPC.getAppFileIcon, path),
  setAppIcon: (icon) => ipcRenderer.invoke(IPC.setAppIcon, icon),
  showContextMenu: (items, position) => ipcRenderer.invoke(IPC.contextMenu, items, position),
  showApplicationMenu: (menu, position) => ipcRenderer.invoke(IPC.applicationMenu, menu, position),
  openExternal: (url: string) => ipcRenderer.invoke(IPC.openExternal, url),
  openMossCanvasApp: (input?: { surface?: string }) =>
    ipcRenderer.invoke(IPC.openMossCanvasApp, input ?? {}),
  startGoogleLoopback: () => ipcRenderer.invoke(IPC.googleLoopbackStart),
  expectGoogleLoopbackFlow: (port: number, flowId: string, expiresAt: string) =>
    ipcRenderer.invoke(IPC.googleLoopbackExpect, { port, flowId, expiresAt }),
  closeGoogleLoopback: () => ipcRenderer.invoke(IPC.googleLoopbackClose),
  showInFolder: (path: string) => ipcRenderer.invoke(IPC.showInFolder, path),
  shell: {
    showInFolder: (path: string) => ipcRenderer.invoke(IPC.showInFolder, path),
  },
  clipboard: {
    writeThreadId: (threadId: string) => ipcRenderer.invoke(IPC.clipboardWriteThreadId, threadId),
    writeImagePngDataUrl: (dataUrl: string) => ipcRenderer.invoke(IPC.clipboardWriteImage, dataUrl),
  },
  windowControls: {
    minimize: () => ipcRenderer.invoke(IPC.windowMinimize),
    toggleMaximize: () => ipcRenderer.invoke(IPC.windowToggleMaximize),
    close: () => ipcRenderer.invoke(IPC.windowClose),
    getState: () => ipcRenderer.invoke(IPC.windowGetState),
    onState: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
        if (typeof state !== "object" || state === null) return;
        listener(state as Parameters<typeof listener>[0]);
      };

      ipcRenderer.on(IPC.windowState, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.windowState, wrappedListener);
      };
    },
  },
  customTitleBar: {
    getState: () => ipcRenderer.invoke(IPC.customTitleBarGetState),
    setPreference: (enabled) => ipcRenderer.invoke(IPC.customTitleBarSetPreference, enabled),
    relaunch: () => ipcRenderer.invoke(IPC.customTitleBarRelaunch),
  },
  desktopBehavior: {
    getState: () => ipcRenderer.invoke(IPC.desktopBehavior.getState),
    setCloseToTray: (enabled) => ipcRenderer.invoke(IPC.desktopBehavior.setCloseToTray, enabled),
    setOpenAtLogin: (enabled) => ipcRenderer.invoke(IPC.desktopBehavior.setOpenAtLogin, enabled),
    updateTrayStatus: (input) => ipcRenderer.invoke(IPC.desktopBehavior.updateTrayStatus, input),
  },
  phoneAccess: {
    getState: () => ipcRenderer.invoke(IPC.phoneAccess.getState),
    set: (input) => ipcRenderer.invoke(IPC.phoneAccess.set, input),
  },
  computerPreview: {
    onFrame: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        const frame = parseComputerPreviewFrame(payload);
        if (frame) listener(frame);
      };

      ipcRenderer.on(IPC.computerPreviewFrame, wrappedListener);
      // A frame listener is the preview's demand signal: the main process runs
      // the native capture helper only while this window has one.
      computerPreviewListenerCount += 1;
      if (computerPreviewListenerCount === 1) ipcRenderer.send(IPC.computerPreviewSubscribe);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        ipcRenderer.removeListener(IPC.computerPreviewFrame, wrappedListener);
        computerPreviewListenerCount -= 1;
        if (computerPreviewListenerCount === 0) ipcRenderer.send(IPC.computerPreviewUnsubscribe);
      };
    },
  },
  // The renderer mirrors the agent cursor colors on change; the main process
  // owns persistence and the live push to a running driver generation.
  computer: {
    setCursorStyle: (style: DesktopAgentCursorStyle | null) =>
      ipcRenderer.invoke(IPC.computerSetCursorStyle, style),
  },
  audioLevel: {
    setSource: (source, microphoneId) =>
      ipcRenderer.invoke(IPC.audioLevel.setSource, source, microphoneId ?? null),
    listMicrophones: () => ipcRenderer.invoke(IPC.audioLevel.listMicrophones),
    onLevel: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, level: unknown) => {
        if (typeof level !== "number" || !Number.isFinite(level)) return;
        listener(level);
      };

      ipcRenderer.on(IPC.audioLevel.level, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.audioLevel.level, wrappedListener);
      };
    },
  },
  onMenuAction: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, action: unknown) => {
      if (typeof action !== "string") return;
      listener(action);
    };

    ipcRenderer.on(IPC.menuAction, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IPC.menuAction, wrappedListener);
    };
  },
  setMenuShortcuts: (shortcuts) => ipcRenderer.invoke(IPC.setMenuShortcuts, shortcuts),
  onQuitConfirmationRequest: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      const request = parseQuitConfirmationRequest(payload);
      if (request) listener(request);
    };

    ipcRenderer.on(IPC.quitConfirmationRequest, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IPC.quitConfirmationRequest, wrappedListener);
    };
  },
  replyQuitConfirmation: (response) => {
    const parsed = parseQuitConfirmationResponse(response);
    if (!parsed) return;
    ipcRenderer.send(IPC.quitConfirmationResponse, parsed);
  },
  getZoomFactor: () => {
    const factor = ipcRenderer.sendSync(IPC.zoomFactor);
    return typeof factor === "number" && Number.isFinite(factor) && factor > 0 ? factor : 1;
  },
  onZoomFactorChange: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, factor: unknown) => {
      if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0) return;
      listener(factor);
    };

    ipcRenderer.on(IPC.zoomFactorChanged, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IPC.zoomFactorChanged, wrappedListener);
    };
  },
  beta: {
    getState: () => ipcRenderer.invoke(IPC.beta.getState),
    install: () => ipcRenderer.invoke(IPC.beta.install),
    launch: () => ipcRenderer.invoke(IPC.beta.launch),
    importAndLaunch: () => ipcRenderer.invoke(IPC.beta.importAndLaunch),
    leave: (input: { readonly moveToTrash: boolean }) => ipcRenderer.invoke(IPC.beta.leave, input),
  },
  getUpdateState: () => ipcRenderer.invoke(IPC.updateGetState),
  checkForUpdates: () => ipcRenderer.invoke(IPC.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(IPC.updateDownload),
  installUpdate: () => ipcRenderer.invoke(IPC.updateInstall),
  onUpdateState: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (typeof state !== "object" || state === null) return;
      listener(state as Parameters<typeof listener>[0]);
    };

    ipcRenderer.on(IPC.updateState, wrappedListener);
    return () => {
      ipcRenderer.removeListener(IPC.updateState, wrappedListener);
    };
  },
  agentRuntimes: {
    getState: () => ipcRenderer.invoke(IPC.agentRuntimes.getState),
    onState: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, states: unknown) => {
        if (!Array.isArray(states)) return;
        listener(states as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.agentRuntimes.state, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.agentRuntimes.state, wrappedListener);
      };
    },
    retry: () => ipcRenderer.invoke(IPC.agentRuntimes.retry),
    setBusy: (busy) => ipcRenderer.invoke(IPC.agentRuntimes.setBusy, busy === true),
  },
  connectorOAuth: createConnectorOAuthCallbackBridge(
    ipcRenderer as unknown as ConnectorOAuthCallbackIpcRenderer,
  ),
  pluginDeepLinks: createPluginDeepLinkBridge(ipcRenderer as unknown as PluginDeepLinkIpcRenderer),
  notifications: {
    isSupported: () => ipcRenderer.invoke(IPC.notificationsIsSupported),
    show: (input) => ipcRenderer.invoke(IPC.notificationsShow, input),
  },
  realtimeVoice: {
    setGlobalShortcut: (shortcut) =>
      ipcRenderer.invoke(IPC.realtimeVoice.setGlobalShortcut, shortcut),
    captureScreenContext: () => ipcRenderer.invoke(IPC.realtimeVoice.captureScreenContext),
    onToggle: (listener) => {
      const wrappedListener = () => listener();
      ipcRenderer.on(IPC.realtimeVoice.toggle, wrappedListener);
      realtimeVoiceToggleSubscriberCount += 1;
      if (realtimeVoiceToggleSubscriberCount === 1) {
        ipcRenderer.send(IPC.realtimeVoice.ownerSubscribe, "toggle");
      }
      return () => {
        ipcRenderer.removeListener(IPC.realtimeVoice.toggle, wrappedListener);
        realtimeVoiceToggleSubscriberCount = Math.max(0, realtimeVoiceToggleSubscriberCount - 1);
        if (realtimeVoiceToggleSubscriberCount === 0) {
          ipcRenderer.send(IPC.realtimeVoice.ownerUnsubscribe, "toggle");
        }
      };
    },
    overlay: {
      publish: (snapshot) => ipcRenderer.invoke(IPC.realtimeVoice.overlayPublish, snapshot),
      onCommand: (listener) => {
        const wrappedListener = (
          _event: Electron.IpcRendererEvent,
          command: unknown,
          handoffValue: unknown,
        ) => {
          const handoff = normalizeDesktopRealtimeVoiceOverlayHandoff(handoffValue);
          if (isDesktopRealtimeVoiceOverlayCommand(command) && handoff !== undefined) {
            listener(command, handoff);
          }
        };
        ipcRenderer.on(IPC.realtimeVoice.overlayCommand, wrappedListener);
        realtimeVoiceCommandSubscriberCount += 1;
        if (realtimeVoiceCommandSubscriberCount === 1) {
          ipcRenderer.send(IPC.realtimeVoice.ownerSubscribe, "command");
        }
        return () => {
          ipcRenderer.removeListener(IPC.realtimeVoice.overlayCommand, wrappedListener);
          realtimeVoiceCommandSubscriberCount = Math.max(
            0,
            realtimeVoiceCommandSubscriberCount - 1,
          );
          if (realtimeVoiceCommandSubscriberCount === 0) {
            ipcRenderer.send(IPC.realtimeVoice.ownerUnsubscribe, "command");
          }
        };
      },
    },
  },
  appSnap: {
    captureCurrentApp: (requestId) => ipcRenderer.invoke(IPC.appSnap.captureCurrentApp, requestId),
    cancelCapture: (requestId) => ipcRenderer.invoke(IPC.appSnap.cancelCapture, requestId),
    getState: (permissions) => ipcRenderer.invoke(IPC.appSnap.getState, permissions),
    setEnabled: (enabled) => ipcRenderer.invoke(IPC.appSnap.setEnabled, enabled),
    checkShortcut: (shortcut) => ipcRenderer.invoke(IPC.appSnap.checkShortcut, shortcut),
    setShortcut: (shortcut) => ipcRenderer.invoke(IPC.appSnap.setShortcut, shortcut),
    requestPermissions: (permissions) =>
      ipcRenderer.invoke(IPC.appSnap.requestPermissions, permissions),
    startPermissionSetup: (permissions) =>
      ipcRenderer.invoke(IPC.appSnap.startPermissionSetup, permissions),
    listPendingCaptures: () => ipcRenderer.invoke(IPC.appSnap.listPendingCaptures),
    acknowledgeCapture: (captureId) =>
      ipcRenderer.invoke(IPC.appSnap.acknowledgeCapture, captureId),
    listWindows: () => ipcRenderer.invoke(IPC.appSnap.listWindows),
    captureWindow: (input) => ipcRenderer.invoke(IPC.appSnap.captureWindow, input),
    openPermissionSettings: (pane) => ipcRenderer.invoke(IPC.appSnap.openPermissionSettings, pane),
    restartApp: () => ipcRenderer.invoke(IPC.appSnap.restartApp),
    showPermissionGuide: (pane) => ipcRenderer.invoke(IPC.appSnap.showPermissionGuide, pane),
    hidePermissionGuide: () => ipcRenderer.invoke(IPC.appSnap.hidePermissionGuide),
    onPermissionGuideState: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
        if (typeof state !== "string") return;
        listener(state as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.appSnap.permissionGuideState, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.appSnap.permissionGuideState, wrappedListener);
    },
    onCaptured: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, capture: unknown) => {
        if (typeof capture !== "object" || capture === null) return;
        listener(capture as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.appSnap.captured, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.appSnap.captured, wrappedListener);
    },
    onError: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, error: unknown) => {
        if (typeof error !== "object" || error === null) return;
        listener(error as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.appSnap.error, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.appSnap.error, wrappedListener);
    },
    onState: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
        if (typeof state !== "object" || state === null) return;
        listener(state as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.appSnap.state, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.appSnap.state, wrappedListener);
    },
  },
  storageMigration: {
    readSnapshot: () => ipcRenderer.sendSync(IPC.storageMigration.read),
    acknowledgeSnapshot: () => ipcRenderer.invoke(IPC.storageMigration.acknowledge),
  },
  server: {
    transcribeVoice: (input) => ipcRenderer.invoke(IPC.transcribeVoice, input),
  },
  browser: {
    open: (input) => {
      recordBrowserActivity("browser.open");
      return ipcRenderer.invoke(IPC.browser.open, input);
    },
    close: (input) => ipcRenderer.invoke(IPC.browser.close, input),
    hide: (input) => ipcRenderer.invoke(IPC.browser.hide, input),
    getState: (input) => ipcRenderer.invoke(IPC.browser.getState, input),
    setPanelBounds: async (input) => {
      recordBrowserActivity("browser.resize");
      ipcRenderer.send(IPC.browser.setBounds, input);
    },
    attachWebview: (input) => ipcRenderer.invoke(IPC.browser.attachWebview, input),
    detachWebview: (input) => ipcRenderer.invoke(IPC.browser.detachWebview, input),
    copyLink: (input) => ipcRenderer.invoke(IPC.browser.requestCopyLink, input),
    copyScreenshotToClipboard: (input) =>
      ipcRenderer.invoke(IPC.browser.copyScreenshotToClipboard, input),
    captureScreenshot: (input) => ipcRenderer.invoke(IPC.browser.captureScreenshot, input),
    navigate: (input) => {
      recordBrowserActivity("browser.navigate");
      return ipcRenderer.invoke(IPC.browser.navigate, input);
    },
    reload: (input) => ipcRenderer.invoke(IPC.browser.reload, input),
    goBack: (input) => ipcRenderer.invoke(IPC.browser.goBack, input),
    goForward: (input) => ipcRenderer.invoke(IPC.browser.goForward, input),
    newTab: (input) => ipcRenderer.invoke(IPC.browser.newTab, input),
    closeTab: (input) => ipcRenderer.invoke(IPC.browser.closeTab, input),
    selectTab: (input) => ipcRenderer.invoke(IPC.browser.selectTab, input),
    openDevTools: (input) => ipcRenderer.invoke(IPC.browser.openDevTools, input),
    capturePreview: (input) => ipcRenderer.invoke(IPC.browser.capturePreview, input),
    vault: {
      snapshot: () => ipcRenderer.invoke(IPC.browser.vault.snapshot),
      configure: (input) => ipcRenderer.invoke(IPC.browser.vault.configure, input),
      remove: (input) => ipcRenderer.invoke(IPC.browser.vault.remove, input),
      respond: (input) => ipcRenderer.invoke(IPC.browser.vault.respond, input),
      setupMaster: (input) => ipcRenderer.invoke(IPC.browser.vault.setupMaster, input),
      unlock: (input) => ipcRenderer.invoke(IPC.browser.vault.unlock, input),
      lock: () => ipcRenderer.invoke(IPC.browser.vault.lock),
      reveal: (input) => ipcRenderer.invoke(IPC.browser.vault.reveal, input),
      cookieSources: () => ipcRenderer.invoke(IPC.browser.vault.cookieSources),
      cookieProfiles: (input) => ipcRenderer.invoke(IPC.browser.vault.cookieProfiles, input),
      importCookies: (input) => ipcRenderer.invoke(IPC.browser.vault.importCookies, input),
      onChanged: (listener) => {
        const wrapped = () => listener();
        ipcRenderer.on(IPC.browser.vault.changed, wrapped);
        return () => ipcRenderer.removeListener(IPC.browser.vault.changed, wrapped);
      },
    },
    annotations: {
      start: (input) => ipcRenderer.invoke(IPC.browser.annotations.start, input),
      cancel: (input) => ipcRenderer.invoke(IPC.browser.annotations.cancel, input),
      syncMarkers: (input) => ipcRenderer.invoke(IPC.browser.annotations.syncMarkers, input),
      onEvent: (listener) => {
        const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          const annotationEvent = parseBrowserAnnotationEvent(payload);
          if (annotationEvent) listener(annotationEvent);
        };
        ipcRenderer.on(IPC.browser.annotations.event, wrappedListener);
        return () => ipcRenderer.removeListener(IPC.browser.annotations.event, wrappedListener);
      },
    },
    panel: {
      getPreferences: () => ipcRenderer.invoke(IPC.browser.panel.getPreferences),
      addAllowedSite: (site) => ipcRenderer.invoke(IPC.browser.panel.addAllowedSite, site),
      removeAllowedSite: (site) => ipcRenderer.invoke(IPC.browser.panel.removeAllowedSite, site),
      setCookieRetention: (value) =>
        ipcRenderer.invoke(IPC.browser.panel.setCookieRetention, value),
      clearBrowsingData: () => ipcRenderer.invoke(IPC.browser.panel.clearBrowsingData),
      getDefaultBrowserName: () => ipcRenderer.invoke(IPC.browser.panel.getDefaultBrowserName),
      openInBrowser: (url) => ipcRenderer.invoke(IPC.browser.panel.openInBrowser, url),
      saveScreenshot: (input) => ipcRenderer.invoke(IPC.browser.panel.saveScreenshot, input),
      pickHtmlFile: () => ipcRenderer.invoke(IPC.browser.panel.pickHtmlFile),
      allowNavigation: (input) => ipcRenderer.invoke(IPC.browser.panel.allowNavigation, input),
      onBlockedNavigation: (listener) => {
        const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          if (typeof payload !== "object" || payload === null) return;
          const record = payload as Record<string, unknown>;
          if (
            typeof record.threadId !== "string" ||
            typeof record.tabId !== "string" ||
            typeof record.url !== "string"
          ) {
            return;
          }
          listener(payload as Parameters<typeof listener>[0]);
        };
        ipcRenderer.on(IPC.browser.panel.blockedNavigation, wrappedListener);
        return () =>
          ipcRenderer.removeListener(IPC.browser.panel.blockedNavigation, wrappedListener);
      },
    },
    onState: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
        if (typeof state !== "object" || state === null) return;
        listener(state as Parameters<typeof listener>[0]);
      };

      ipcRenderer.on(IPC.browser.state, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.browser.state, wrappedListener);
      };
    },
    onBrowserUseOpenPanelRequest: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        const request = parseBrowserOpenPanelRequest(payload);
        if (request) {
          listener(request);
        }
      };
      ipcRenderer.on(IPC.browser.requestOpenPanel, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.browser.requestOpenPanel, wrappedListener);
      };
    },
    onBrowserCopyLink: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (typeof payload !== "object" || payload === null) return;
        listener(payload as Parameters<typeof listener>[0]);
      };
      ipcRenderer.on(IPC.browser.copyLink, wrappedListener);
      return () => {
        ipcRenderer.removeListener(IPC.browser.copyLink, wrappedListener);
      };
    },
  },
  safariAccess: {
    getInfo: () => ipcRenderer.invoke(IPC.safariAccess.getInfo),
    openSettings: () => ipcRenderer.invoke(IPC.safariAccess.openSettings),
    revealApp: () => ipcRenderer.invoke(IPC.safariAccess.revealApp),
  },
  mcpApps: {
    register: (input) => ipcRenderer.invoke(IPC.mcpApps.register, input),
    unregister: (input) => ipcRenderer.invoke(IPC.mcpApps.unregister, input),
    requestPermissions: (sandboxId, permissions) =>
      ipcRenderer.invoke(IPC.mcpApps.requestPermissions, sandboxId, permissions),
    openExternal: (url) => ipcRenderer.invoke(IPC.mcpApps.openExternal, url),
    saveDownload: (input) => ipcRenderer.invoke(IPC.mcpApps.saveDownload, input),
  },
  pageApps: {
    isAvailable: () => ipcRenderer.invoke(IPC.pageApps.isAvailable),
    getPolicyState: () => ipcRenderer.invoke(IPC.pageApps.getPolicyState),
    installFromPage: (input) => ipcRenderer.invoke(IPC.pageApps.installFromPage, input),
    requestInstall: (input) => ipcRenderer.invoke(IPC.pageApps.requestInstall, input),
    isInstalled: (appId) => ipcRenderer.invoke(IPC.pageApps.isInstalled, appId),
    getInstalled: (appId) => ipcRenderer.invoke(IPC.pageApps.getInstalled, appId),
    listInstalled: () => ipcRenderer.invoke(IPC.pageApps.listInstalled),
    openInstalled: (input) => ipcRenderer.invoke(IPC.pageApps.openInstalled, input),
    uninstall: (input) => ipcRenderer.invoke(IPC.pageApps.uninstall, input),
    setDesktopShortcut: (input) => ipcRenderer.invoke(IPC.pageApps.setDesktopShortcut, input),
    showInFolder: (input) => ipcRenderer.invoke(IPC.pageApps.showInFolder, input),
    openPermissions: (input) => ipcRenderer.invoke(IPC.pageApps.openPermissions, input),
    getPermissions: (input) => ipcRenderer.invoke(IPC.pageApps.getPermissions, input),
    requestPermissions: (input) => ipcRenderer.invoke(IPC.pageApps.requestPermissions, input),
    setPermission: (input) => ipcRenderer.invoke(IPC.pageApps.setPermission, input),
    syncAppVersion: (input) => ipcRenderer.invoke(IPC.pageApps.syncAppVersion, input),
    reportAppGone: (input) => ipcRenderer.invoke(IPC.pageApps.reportAppGone, input),
    offerInMenu: (offers) => ipcRenderer.invoke(IPC.pageApps.offerInMenu, offers),
    onPickedInMenu: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (!payload || typeof payload !== "object") return;
        const record = payload as { appId?: unknown };
        if (typeof record.appId === "string") {
          listener(payload as DesktopPageAppPickedInMenuEvent);
        }
      };
      ipcRenderer.on(IPC.pageApps.pickedInMenu, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.pageApps.pickedInMenu, wrappedListener);
    },
    onInstalledChanged: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, apps: unknown) => {
        if (Array.isArray(apps)) {
          listener(apps as readonly InstalledDesktopPageApp[]);
        }
      };
      ipcRenderer.on(IPC.pageApps.installedChanged, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.pageApps.installedChanged, wrappedListener);
    },
    onPermissionsChanged: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (!payload || typeof payload !== "object") return;
        const record = payload as { appId?: unknown; permissions?: unknown };
        if (
          typeof record.appId === "string" &&
          record.permissions &&
          typeof record.permissions === "object"
        ) {
          listener({
            appId: record.appId as PageAppId,
            permissions: record.permissions as DesktopPageAppPermissionsSummary,
          });
        }
      };
      ipcRenderer.on(IPC.pageApps.permissionsChanged, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.pageApps.permissionsChanged, wrappedListener);
    },
    invokeDesktopApi: (input) => ipcRenderer.invoke(IPC.pageApps.invokeDesktopApi, input),
    onDesktopApiEvent: (listener) => {
      const wrappedListener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (!payload || typeof payload !== "object") return;
        listener(payload as DesktopPageAppNodeApiEvent);
      };
      ipcRenderer.on(IPC.pageApps.desktopApiEvent, wrappedListener);
      return () => ipcRenderer.removeListener(IPC.pageApps.desktopApiEvent, wrappedListener);
    },
  },
} satisfies DesktopBridge;

const realtimeVoiceOverlayBridge = {
  getState: async () => {
    const value: unknown = await ipcRenderer.invoke(IPC.realtimeVoice.overlayGetState);
    if (!isRealtimeVoiceOverlayPresentation(value)) {
      throw new Error("Invalid Realtime Voice overlay state.");
    }
    return value;
  },
  sendCommand: (request) => {
    const normalized = normalizeDesktopRealtimeVoiceOverlayCommandRequest(request);
    return normalized
      ? ipcRenderer.invoke(IPC.realtimeVoice.overlaySendCommand, normalized)
      : Promise.resolve(false);
  },
  setPointerInteractive: (interactive) => {
    if (typeof interactive === "boolean") {
      ipcRenderer.send(IPC.realtimeVoice.overlayPointerInteractivity, interactive);
    }
  },
  sendPointerDrag: (event) => {
    const normalized = normalizeDesktopRealtimeVoiceOverlayPointerDragEvent(event);
    if (normalized) {
      ipcRenderer.send(REALTIME_VOICE_OVERLAY_POINTER_DRAG_IPC_CHANNEL, normalized);
    }
  },
  onState: (listener) => {
    const wrappedListener = (_event: Electron.IpcRendererEvent, state: unknown) => {
      if (isRealtimeVoiceOverlayPresentation(state)) listener(state);
    };
    ipcRenderer.on(IPC.realtimeVoice.overlayState, wrappedListener);
    return () => ipcRenderer.removeListener(IPC.realtimeVoice.overlayState, wrappedListener);
  },
} satisfies DesktopRealtimeVoiceOverlayPrivateBridge;

if (isRealtimeVoiceOverlay) {
  contextBridge.exposeInMainWorld("realtimeVoiceOverlay", realtimeVoiceOverlayBridge);
} else {
  installMcpAppTrustedPortBroker();
  contextBridge.exposeInMainWorld("desktopBridge", desktopBridge);
  contextBridge.exposeInMainWorld("mossCanvasBridge", {
    open: (input: { source?: string; surface?: string } = {}) =>
      ipcRenderer.invoke(IPC.openMossCanvasApp, {
        surface: typeof input?.surface === "string" ? input.surface : "images",
      }),
  });
}
