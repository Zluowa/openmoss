// FILE: wsNativeApi.ts
// Purpose: NativeApi implementation backed by the browser WebSocket RPC transport.
// Layer: Web transport adapter
// Exports: createWsNativeApi and event subscription helpers for server push channels.

import {
  type AuthBearerBootstrapResult,
  type AuthBootstrapInput,
  type AuthBootstrapResult,
  type AuthCreatePairingCredentialInput,
  type AuthLogoutResult,
  type AuthRevokeClientSessionInput,
  type AuthRevokePairingLinkInput,
  type AuthWebSocketTokenResult,
  type ExternalMcpCreateIntegrationInput,
  type ExternalMcpCreateIntegrationResult,
  type ExternalMcpIntegration,
  type ExternalMcpRefreshPairingInput,
  type ExternalMcpRevokeIntegrationInput,
  type McpConnectorConnectInput,
  type McpConnectorDisconnectInput,
  type ProviderListPluginsResult,
  type ProviderListSkillsResult,
  type ProviderReadPluginResult,
  type ThreadId,
  type ThreadBrowserState,
  type GitActionProgressEvent,
  type GitWorktreeSetupProgressEvent,
  type GitHubProjectProvisionProgressEvent,
  type OrchestrationEvent,
  type OrchestrationShellStreamItem,
  type OrchestrationThreadStreamItem,
  type ProjectDevServerEvent,
  type ServerProviderStatusesUpdatedPayload,
  type ServerKeepAwakeUpdatedPayload,
  type ServerSettingsUpdatedPayload,
  type MossNormalizedSessionEvent,
  type RealtimeVoiceEvent,
  ServerVoiceTranscriptionResult,
  type TerminalEvent,
  ORCHESTRATION_WS_CHANNELS,
  ORCHESTRATION_WS_METHODS,
  type ContextMenuItem,
  type NativeApi,
  ServerConfigUpdatedPayload,
  WS_CHANNELS,
  WS_METHODS,
  type WsWelcomePayload,
  type WsBootstrapNegotiateResult,
  type AutomationStreamEvent,
  type TodoStreamEvent,
  DEVICE_WS_CHANNELS,
  DEVICE_WS_METHODS,
  type DeviceEvent,
  type ProjectAgentStreamEvent,
  COMPUTER_WS_CHANNELS,
  COMPUTER_WS_METHODS,
  type ComputerEvent,
  type DialogsPickFolderResult,
  ACCOUNT_SIGN_IN_WS_METHODS,
  GUEST_SHARE_WS_METHODS,
  PAGE_TYPES_WS_METHODS,
  PAGE_SHARING_WS_METHODS,
  type PageShareActivityInput,
  type PageShareAppPublicationsInput,
  type PageShareAppPublicationsResult,
  type PageShareActivityResult,
  type PageShareGetInput,
  type PageShareMutateInput,
  type PageShareReplyInput,
  type PageShareState,
  type PageSiteForPageInput,
  type PageSiteForPageResult,
  type PageSiteMutateInput,
  type PageSiteMutateResult,
  type PageSitesListInput,
  type PageSitesListResult,
  type GuestShareCloseInput,
  type AuthAccountDecisionInput,
  type AuthAccountPendingRequests,
  type GuestShareCreateInput,
  type GuestShareCreateResult,
  type GuestShareOwnerEvent,
  type GuestShareResolveMessageInput,
} from "@moss/contracts";
import { VOICE_TRANSCRIPTION_UPLOAD_ROUTE_PATH } from "@moss/shared/binaryTransfer";
import { Schema } from "effect";

import { showConfirmDialogFallback } from "./confirmDialogFallback";
import { TASKS_OFFERED_BY_BUILD } from "./tasksSurface";
import { showContextMenuFallback } from "./contextMenuFallback";
import { requireHttpExternalUrl } from "./lib/externalUrl";
import { registerServerBootSnapshotSource } from "./lib/serverBootSnapshots";
import { WsTransport, type WsThreadStreamFailure, type WsShellStreamFailure } from "./wsTransport";
import { emitWsCompatibilityIssue, emitWsTransportState } from "./wsTransportEvents";
import { resolveWsHttpUrl } from "./lib/wsHttpUrl";
import {
  localizeMossMediaPluginDetail,
  localizeMossMediaPluginsResult,
  localizeMossMediaSkillsResult,
} from "./lib/mossMediaPluginPresentation";
import { documentMossLocale } from "./uiLocale";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export type { WsThreadStreamFailure } from "./wsTransport";

const MOSS_ENTERPRISE_KEY_STATE_RPC_TIMEOUT_MS = 8_000;
// Sign-in verifies the key against the mainland gateway and provisions every
// managed engine before it resolves.
const MOSS_ENTERPRISE_KEY_SIGN_IN_RPC_TIMEOUT_MS = 30_000;
const PROJECT_IMPORT_SCAN_TIMEOUT_MS = 5 * 60_000;

/**
 * Owner side of "share with guest" (`guestShare.*` RPCs). The share lives on the server
 * and reaches guests through the Moss share relay, so these calls are WebSocket-only and
 * sit beside the shared `NativeApi` contract instead of inside it.
 */
export interface GuestShareOwnerApi {
  create: (input: GuestShareCreateInput) => Promise<GuestShareCreateResult>;
  close: (input: GuestShareCloseInput) => Promise<void>;
  resolveMessage: (input: GuestShareResolveMessageInput) => Promise<void>;
  /** Snapshot of every share, then each change; one stream per connection. */
  onEvent: (callback: (event: GuestShareOwnerEvent) => void) => () => void;
}

/**
 * Owner side of 资料空间 sharing and 站点 (`pageSharing.*` RPCs). Like guest shares, links reach
 * guests through the share relay, so these are WebSocket-only.
 */
export interface PageSharingOwnerApi {
  appPublications: (
    input: PageShareAppPublicationsInput,
  ) => Promise<PageShareAppPublicationsResult>;
  get: (input: PageShareGetInput) => Promise<PageShareState>;
  mutate: (input: PageShareMutateInput) => Promise<PageShareState>;
  activity: (input: PageShareActivityInput) => Promise<PageShareActivityResult>;
  reply: (input: PageShareReplyInput) => Promise<PageShareActivityResult>;
  sitesList: (input: PageSitesListInput) => Promise<PageSitesListResult>;
  siteForPage: (input: PageSiteForPageInput) => Promise<PageSiteForPageResult>;
  siteMutate: (input: PageSiteMutateInput) => Promise<PageSiteMutateResult>;
}

/**
 * The confirmation side of account sign-in from the owner's phone
 * (`auth.accountSignIn.*`). Only the local owner, in the Moss window on this computer,
 * is admitted by the server.
 */
export interface AccountSignInOwnerApi {
  /** The phones waiting now, then on every change. */
  onRequests: (callback: (requests: AuthAccountPendingRequests) => void) => () => void;
  approve: (input: AuthAccountDecisionInput) => Promise<void>;
  deny: (input: AuthAccountDecisionInput) => Promise<void>;
}

export interface WsNativeApi extends NativeApi {
  accountSignIn: AccountSignInOwnerApi;
  guestShare: GuestShareOwnerApi;
  pageSharing: PageSharingOwnerApi;
}

let instance: { api: WsNativeApi; transport: WsTransport } | null = null;

export function readWsServerCapabilities(): ReadonlyArray<string> | null {
  return instance?.transport.getCompatibility()?.capabilities ?? null;
}

export function onWsServerCapabilitiesChange(
  listener: (capabilities: ReadonlyArray<string> | null) => void,
  options?: {
    readonly replayCurrent?: boolean;
    /** Only listen to a connection that exists; never open one to listen. */
    readonly attachOnly?: boolean;
  },
): () => void {
  if (!instance && options?.attachOnly !== true) createWsNativeApi();
  const transport = instance?.transport;
  if (!transport) {
    if (options?.replayCurrent) listener(null);
    return () => undefined;
  }
  return transport.onCompatibilityChange(
    (compatibility: WsBootstrapNegotiateResult | null) =>
      listener(compatibility?.capabilities ?? null),
    options,
  );
}

function createListenerRegistry<T>() {
  const listeners = new Set<(payload: T) => void>();
  return {
    get size() {
      return listeners.size;
    },
    subscribe(listener: (payload: T) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(payload: T) {
      for (const listener of listeners) {
        try {
          listener(payload);
        } catch {
          // A listener must not prevent delivery to the remaining subscribers.
        }
      }
    },
    clear() {
      listeners.clear();
    },
  };
}

function subscribeWithReplay<T>(input: {
  readonly registry: {
    subscribe: (listener: (payload: T) => void) => () => unknown;
  };
  readonly listener: (payload: T) => void;
  readonly latest: T | null;
}): () => void {
  const unsubscribe = input.registry.subscribe(input.listener);
  if (input.latest) {
    try {
      input.listener(input.latest);
    } catch {
      // Replay follows the same listener isolation as live delivery.
    }
  }
  return () => void unsubscribe();
}

const welcomeListeners = createListenerRegistry<WsWelcomePayload>();
const serverConfigUpdatedListeners = createListenerRegistry<ServerConfigUpdatedPayload>();
const serverProviderStatusesUpdatedListeners =
  createListenerRegistry<ServerProviderStatusesUpdatedPayload>();
const serverSettingsUpdatedListeners = createListenerRegistry<ServerSettingsUpdatedPayload>();
const serverKeepAwakeUpdatedListeners = createListenerRegistry<ServerKeepAwakeUpdatedPayload>();
const gitActionProgressListeners = createListenerRegistry<GitActionProgressEvent>();
const gitWorktreeSetupProgressListeners = createListenerRegistry<GitWorktreeSetupProgressEvent>();
const projectProvisionProgressListeners =
  createListenerRegistry<GitHubProjectProvisionProgressEvent>();

function omitNullUserInputAnswers(
  command: Parameters<NativeApi["orchestration"]["dispatchCommand"]>[0],
) {
  if (command.type !== "thread.user-input.respond") {
    return command;
  }

  return {
    ...command,
    answers: Object.fromEntries(
      Object.entries(command.answers).filter(
        ([, answer]) => answer !== null && answer !== undefined,
      ),
    ),
  };
}
const terminalEventListeners = createListenerRegistry<TerminalEvent>();
const projectDevServerEventListeners = createListenerRegistry<ProjectDevServerEvent>();
const automationEventListeners = createListenerRegistry<AutomationStreamEvent>();
const todoEventListeners = createListenerRegistry<TodoStreamEvent>();
const deviceEventListeners = createListenerRegistry<DeviceEvent>();
const projectAgentEventListeners = createListenerRegistry<ProjectAgentStreamEvent>();
const computerEventListeners = createListenerRegistry<ComputerEvent>();
const orchestrationDomainEventListeners = createListenerRegistry<OrchestrationEvent>();
const orchestrationShellEventListeners = createListenerRegistry<OrchestrationShellStreamItem>();
const orchestrationThreadEventListeners = createListenerRegistry<OrchestrationThreadStreamItem>();
const shellStreamFailureListeners = createListenerRegistry<WsShellStreamFailure>();
const threadStreamFailureListeners = createListenerRegistry<WsThreadStreamFailure>();
const fallbackBrowserStateListeners = createListenerRegistry<ThreadBrowserState>();
const fallbackBrowserStates = new Map<ThreadId, ThreadBrowserState>();

function clearWsNativeApiListeners(): void {
  welcomeListeners.clear();
  serverConfigUpdatedListeners.clear();
  serverProviderStatusesUpdatedListeners.clear();
  serverSettingsUpdatedListeners.clear();
  serverKeepAwakeUpdatedListeners.clear();
  gitActionProgressListeners.clear();
  gitWorktreeSetupProgressListeners.clear();
  projectProvisionProgressListeners.clear();
  terminalEventListeners.clear();
  projectDevServerEventListeners.clear();
  automationEventListeners.clear();
  todoEventListeners.clear();
  deviceEventListeners.clear();
  projectAgentEventListeners.clear();
  computerEventListeners.clear();
  orchestrationDomainEventListeners.clear();
  orchestrationShellEventListeners.clear();
  orchestrationThreadEventListeners.clear();
  threadStreamFailureListeners.clear();
  shellStreamFailureListeners.clear();
  fallbackBrowserStateListeners.clear();
}

function defaultBrowserState(threadId: ThreadId): ThreadBrowserState {
  return {
    threadId,
    version: 0,
    open: false,
    activeTabId: null,
    tabs: [],
    lastError: null,
  };
}

function defaultBrowserTitle(url: string): string {
  if (url === "about:blank") {
    return m(msg("New tab"));
  }
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

async function requestAuthJson<T>(
  path: string,
  options: {
    readonly method?: "GET" | "POST";
    readonly body?: unknown;
  } = {},
): Promise<T> {
  const hasBody = options.body !== undefined;
  const response = await fetch(resolveWsHttpUrl(path, { includeLegacyToken: false }), {
    method: options.method ?? "GET",
    credentials: "same-origin",
    ...(hasBody
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(options.body),
        }
      : {}),
  });
  const payload = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const message =
      payload &&
      typeof payload === "object" &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `Auth request failed with status ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

async function requestVoiceTranscriptionUpload(
  input: Parameters<NativeApi["server"]["transcribeVoice"]>[0],
) {
  const params = new URLSearchParams({
    provider: input.provider,
    cwd: input.cwd,
    mimeType: input.mimeType,
    sampleRateHz: String(input.sampleRateHz),
    durationMs: String(input.durationMs),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.providerInstanceId ? { providerInstanceId: input.providerInstanceId } : {}),
  });
  const decoded = atob(input.audioBase64);
  const bytes = new Uint8Array(decoded.length);
  for (let index = 0; index < decoded.length; index += 1) {
    bytes[index] = decoded.charCodeAt(index);
  }
  const response = await fetch(
    resolveWsHttpUrl(`${VOICE_TRANSCRIPTION_UPLOAD_ROUTE_PATH}?${params.toString()}`),
    { method: "POST", credentials: "include", body: bytes },
  );
  if (response.status === 404 || response.status === 405) {
    void response.body?.cancel().catch(() => undefined);
    throw new VoiceUploadRouteUnavailableError();
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok || !Schema.is(ServerVoiceTranscriptionResult)(payload)) {
    const record =
      payload !== null && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Readonly<Record<string, unknown>>)
        : null;
    const message =
      typeof record?.error === "string"
        ? record.error
        : response.ok
          ? "The voice transcription service returned an invalid response. Please try again."
          : `Voice transcription failed with status ${response.status}.`;
    // The stable code is what the composer words its toast from (in the UI language).
    throw new VoiceTranscriptionRequestError(
      message,
      typeof record?.code === "string"
        ? record.code
        : response.ok
          ? "VOICE_TRANSCRIPTION_UNAVAILABLE"
          : null,
    );
  }
  return payload;
}

class VoiceUploadRouteUnavailableError extends Error {}

class VoiceTranscriptionRequestError extends Error {
  readonly code: string | undefined;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = "VoiceTranscriptionRequestError";
    if (code) this.code = code;
  }
}

function createFallbackTab(url = "about:blank") {
  return {
    id: crypto.randomUUID(),
    url,
    title: defaultBrowserTitle(url),
    status: "live" as const,
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    faviconUrl: null,
    lastCommittedUrl: url,
    lastError: null,
  };
}

function cloneBrowserState(state: ThreadBrowserState): ThreadBrowserState {
  return {
    ...state,
    tabs: state.tabs.map((tab) => ({ ...tab })),
  };
}

function getFallbackBrowserState(threadId: ThreadId): ThreadBrowserState {
  const existing = fallbackBrowserStates.get(threadId);
  if (existing) {
    return existing;
  }
  const initial = defaultBrowserState(threadId);
  fallbackBrowserStates.set(threadId, initial);
  return initial;
}

function emitFallbackBrowserState(threadId: ThreadId): ThreadBrowserState {
  const state = cloneBrowserState(getFallbackBrowserState(threadId));
  fallbackBrowserStateListeners.emit(state);
  return state;
}

function markFallbackBrowserStateChanged(state: ThreadBrowserState): void {
  state.version += 1;
}

function ensureFallbackBrowserWorkspace(threadId: ThreadId): ThreadBrowserState {
  const state = getFallbackBrowserState(threadId);
  if (state.tabs.length === 0) {
    const tab = createFallbackTab();
    state.tabs = [tab];
    state.activeTabId = tab.id;
  }
  state.open = true;
  return state;
}

function resolveFallbackBrowserTab(state: ThreadBrowserState, tabId?: string) {
  const existing =
    (tabId ? state.tabs.find((tab) => tab.id === tabId) : undefined) ??
    (state.activeTabId ? state.tabs.find((tab) => tab.id === state.activeTabId) : undefined) ??
    state.tabs[0];
  if (existing) {
    return existing;
  }
  const tab = createFallbackTab();
  state.tabs = [tab];
  state.activeTabId = tab.id;
  state.open = true;
  return tab;
}

/**
 * Subscribe to the server welcome message. If a welcome was already received
 * before this call, the listener fires synchronously with the cached payload.
 * This avoids the race between WebSocket connect and React effect registration.
 */
export function onServerWelcome(listener: (payload: WsWelcomePayload) => void): () => void {
  const latestWelcome = instance?.transport.getLatestPush(WS_CHANNELS.serverWelcome)?.data ?? null;
  return subscribeWithReplay({ registry: welcomeListeners, listener, latest: latestWelcome });
}

/**
 * Subscribe to server config update events. Replays the latest update for
 * late subscribers to avoid missing config validation feedback.
 */
export function readLatestServerConfigSnapshot() {
  return instance?.transport.getLatestServerConfigSnapshot() ?? null;
}

export function waitForInitialServerConfigSnapshot(timeoutMs?: number) {
  return instance?.transport.waitForInitialServerConfigSnapshot(timeoutMs) ?? null;
}

export function readLatestServerSettingsSnapshot() {
  return instance?.transport.getLatestServerSettingsSnapshot() ?? null;
}

export function waitForInitialServerSettingsSnapshot(timeoutMs?: number) {
  return instance?.transport.waitForInitialServerSettingsSnapshot(timeoutMs) ?? null;
}

export function onServerConfigUpdated(
  listener: (payload: ServerConfigUpdatedPayload) => void,
): () => void {
  const latestConfig =
    instance?.transport.getLatestPush(WS_CHANNELS.serverConfigUpdated)?.data ?? null;
  return subscribeWithReplay({
    registry: serverConfigUpdatedListeners,
    listener,
    latest: latestConfig,
  });
}

/**
 * Subscribe to provider status updates without forcing a full config reload.
 */
export function onServerProviderStatusesUpdated(
  listener: (payload: ServerProviderStatusesUpdatedPayload) => void,
): () => void {
  const latestProviderStatuses =
    instance?.transport.getLatestPush(WS_CHANNELS.serverProviderStatusesUpdated)?.data ?? null;
  return subscribeWithReplay({
    registry: serverProviderStatusesUpdatedListeners,
    listener,
    latest: latestProviderStatuses,
  });
}

export function onServerSettingsUpdated(
  listener: (payload: ServerSettingsUpdatedPayload) => void,
): () => void {
  const latestSettings =
    instance?.transport.getLatestPush(WS_CHANNELS.serverSettingsUpdated)?.data ?? null;
  return subscribeWithReplay({
    registry: serverSettingsUpdatedListeners,
    listener,
    latest: latestSettings,
  });
}

/** Subscribe to keep-awake (caffeinate) state; replays the latest push. */
export function onServerKeepAwakeUpdated(
  listener: (payload: ServerKeepAwakeUpdatedPayload) => void,
): () => void {
  const latestKeepAwake =
    instance?.transport.getLatestPush(WS_CHANNELS.serverKeepAwakeUpdated)?.data ?? null;
  return subscribeWithReplay({
    registry: serverKeepAwakeUpdatedListeners,
    listener,
    latest: latestKeepAwake,
  });
}

/**
 * Subscribe to unrecoverable per-thread stream failures (retries and reconnect
 * exhausted). Lets thread-detail consumers surface a failed hydration state
 * instead of rendering an empty conversation.
 */
export function onThreadStreamFailure(
  listener: (failure: WsThreadStreamFailure) => void,
): () => void {
  const unsubscribe = threadStreamFailureListeners.subscribe(listener);
  return () => void unsubscribe();
}

/** Subscribe to an exhausted shell stream; retrying it does not reconnect other streams. */
export function onShellStreamFailure(
  listener: (failure: WsShellStreamFailure) => void,
): () => void {
  const unsubscribe = shellStreamFailureListeners.subscribe(listener);
  return () => void unsubscribe();
}

/** Resolves null as soon as `signal` aborts; a later answer from `pending` is dropped. */
function settleNullOnAbort<T>(
  pending: Promise<T | null>,
  signal: AbortSignal | undefined,
): Promise<T | null> {
  if (!signal) return pending;
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(null);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export function createWsNativeApi(): WsNativeApi {
  if (instance) {
    if (instance.transport.getState() !== "disposed") {
      return instance.api;
    }
    instance = null;
  }

  const transport = new WsTransport();
  let unsubscribeDomainEventTransport: (() => void) | null = null;
  // Multiple consumers (Group panel, settings dialog, future surfaces) subscribe to the
  // same project-agent event stream; the transport stream stays open until the last one
  // detaches, so a closed panel can never tear down a dialog's subscription.
  const projectAgentSubscribeCounts = new Map<string, number>();
  transport.onStateChange((state) => emitWsTransportState(state));
  transport.onCompatibilityIssue((issue) => emitWsCompatibilityIssue(issue), {
    replayCurrent: true,
  });

  transport.subscribe(WS_CHANNELS.serverWelcome, (message) => {
    welcomeListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.serverConfigUpdated, (message) => {
    serverConfigUpdatedListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.serverProviderStatusesUpdated, (message) => {
    serverProviderStatusesUpdatedListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.serverSettingsUpdated, (message) => {
    serverSettingsUpdatedListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.serverKeepAwakeUpdated, (message) => {
    serverKeepAwakeUpdatedListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.gitActionProgress, (message) => {
    gitActionProgressListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.gitWorktreeSetupProgress, (message) => {
    gitWorktreeSetupProgressListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.projectProvisionProgress, (message) => {
    projectProvisionProgressListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.terminalEvent, (message) => {
    terminalEventListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.projectDevServerEvent, (message) => {
    projectDevServerEventListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.automationEvent, (message) => {
    automationEventListeners.emit(message.data);
  });
  // Do not open the Tasks stream when the connected server has refused it.
  if (TASKS_OFFERED_BY_BUILD) {
    transport.subscribe(WS_CHANNELS.todoEvent, (message) => {
      todoEventListeners.emit(message.data);
    });
  }
  transport.subscribe(DEVICE_WS_CHANNELS.event, (message) => {
    deviceEventListeners.emit(message.data);
  });
  transport.subscribe(WS_CHANNELS.projectAgentEvent, (message) => {
    projectAgentEventListeners.emit(message.data);
  });
  transport.subscribe(COMPUTER_WS_CHANNELS.event, (message) => {
    computerEventListeners.emit(message.data);
  });
  transport.subscribe(ORCHESTRATION_WS_CHANNELS.shellEvent, (message) => {
    orchestrationShellEventListeners.emit(message.data);
  });
  transport.subscribe(ORCHESTRATION_WS_CHANNELS.threadEvent, (message) => {
    orchestrationThreadEventListeners.emit(message.data);
  });
  transport.onShellStreamFailure((failure) => {
    shellStreamFailureListeners.emit(failure);
  });
  transport.onThreadStreamFailure((failure) => {
    threadStreamFailureListeners.emit(failure);
  });
  const api: WsNativeApi = {
    dialogs: {
      pickFolder: async (options) => {
        if (window.desktopBridge) {
          // Electron's dialog API cannot close a native picker that is already
          // open, so a cancelled request settles as "no folder" right away and
          // the picker's later answer is dropped.
          return settleNullOnAbort(window.desktopBridge.pickFolder(), options?.signal);
        }
        // Browser session: the server raises the OS folder picker on its host
        // (dialogs.pickFolder). A person may keep it open as long as they
        // like, so the request has no deadline; only the caller's signal
        // cancels it. A picker that could not open answers null unless the
        // caller asked to hear about it.
        let result: DialogsPickFolderResult;
        try {
          result = await transport.request<DialogsPickFolderResult>(
            WS_METHODS.dialogsPickFolder,
            {},
            { timeoutMs: null, ...(options?.signal ? { signal: options.signal } : {}) },
          );
        } catch (error) {
          if (!options?.rejectWhenUnavailable || options.signal?.aborted) return null;
          throw error;
        }
        if (result.unavailable === true && options?.rejectWhenUnavailable) {
          throw new Error("Could not open the folder picker.");
        }
        return result.path;
      },
      saveFile: async (input) => {
        if (window.desktopBridge?.saveFile) {
          return window.desktopBridge.saveFile(input);
        }
        const blob = new Blob([input.contents], { type: "text/markdown;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = input.defaultFilename;
          anchor.click();
        } finally {
          URL.revokeObjectURL(url);
        }
        return null;
      },
      confirm: async (message) => {
        return showConfirmDialogFallback(message);
      },
    },
    terminal: {
      open: (input) => transport.request(WS_METHODS.terminalOpen, input),
      write: (input) => transport.request(WS_METHODS.terminalWrite, input),
      ackOutput: (input) => transport.request(WS_METHODS.terminalAckOutput, input),
      resize: (input) => transport.request(WS_METHODS.terminalResize, input),
      clear: (input) => transport.request(WS_METHODS.terminalClear, input),
      restart: (input) => transport.request(WS_METHODS.terminalRestart, input),
      close: (input) => transport.request(WS_METHODS.terminalClose, input),
      onEvent: terminalEventListeners.subscribe,
    },
    projects: {
      discoverScripts: (input) => transport.request(WS_METHODS.projectsDiscoverScripts, input),
      listDirectories: (input) => transport.request(WS_METHODS.projectsListDirectories, input),
      searchEntries: (input) => transport.request(WS_METHODS.projectsSearchEntries, input),
      searchLocalEntries: (input) =>
        transport.request(WS_METHODS.projectsSearchLocalEntries, input),
      searchContent: (input) => transport.request(WS_METHODS.projectsSearchContent, input),
      prewarmSearchIndex: (input) =>
        transport.request(WS_METHODS.projectsPrewarmSearchIndex, input),
      readFile: (input, options) =>
        options?.signal
          ? transport.request(WS_METHODS.projectsReadFile, input, { signal: options.signal })
          : transport.request(WS_METHODS.projectsReadFile, input),
      onFileChange: (input, callback) => transport.subscribeProjectFileChange(input, callback),
      resolveWorkspaceFileReferences: (input) =>
        transport.request(WS_METHODS.projectsResolveWorkspaceFileReferences, input),
      resolveOutOfRootFileReference: (input) =>
        transport.request(WS_METHODS.projectsResolveOutOfRootFileReference, input),
      statThreadOutputFiles: (input) =>
        transport.request(WS_METHODS.projectsStatThreadOutputFiles, input),
      createLocalFilePreviewGrant: (input) =>
        transport.request(WS_METHODS.projectsCreateLocalFilePreviewGrant, input),
      writeFile: (input) => transport.request(WS_METHODS.projectsWriteFile, input),
      runDevServer: (input) => transport.request(WS_METHODS.projectsRunDevServer, input),
      stopDevServer: (input) => transport.request(WS_METHODS.projectsStopDevServer, input),
      listDevServers: () => transport.request(WS_METHODS.projectsListDevServers),
      readDevServerLog: (input) => transport.request(WS_METHODS.projectsReadDevServerLog, input),
      readLaunchConfigurations: (input) =>
        transport.request(WS_METHODS.projectsReadLaunchConfigurations, input),
      onDevServerEvent: projectDevServerEventListeners.subscribe,
      provisionFromGitHub: (input, options) =>
        transport.request(WS_METHODS.projectsProvisionFromGitHub, input, {
          timeoutMs: null,
          ...(options?.signal ? { signal: options.signal } : {}),
        }),
      onProvisionProgress: projectProvisionProgressListeners.subscribe,
    },
    filesystem: {
      browse: (input) => transport.request(WS_METHODS.filesystemBrowse, input),
    },
    studio: {
      listThreadOutputs: (input) => transport.request(WS_METHODS.studioListThreadOutputs, input),
    },
    shell: {
      openInEditor: (cwd, editor) =>
        transport.request(WS_METHODS.shellOpenInEditor, { cwd, editor }),
      openExternal: async (url) => {
        const externalUrl = requireHttpExternalUrl(url);
        if (window.desktopBridge) {
          const opened = await window.desktopBridge.openExternal(externalUrl);
          if (!opened) {
            throw new Error("Unable to open link.");
          }
          return;
        }

        // Some mobile browsers can return null here even when the tab opens.
        // Avoid false negatives and let the browser handle popup policy.
        window.open(externalUrl, "_blank", "noopener,noreferrer");
      },
      showInFolder: async (path) => {
        if (window.desktopBridge) {
          await window.desktopBridge.showInFolder(path);
        }
        // No-op in browser - this is a desktop-only feature
      },
    },
    git: {
      githubRepository: (input) => transport.request(WS_METHODS.gitGithubRepository, input),
      pull: (input) => transport.request(WS_METHODS.gitPull, input),
      status: (input) => transport.request(WS_METHODS.gitStatus, input),
      readWorkingTreeDiff: (input) => transport.request(WS_METHODS.gitReadWorkingTreeDiff, input),
      readFileAtRev: (input) => transport.request(WS_METHODS.gitReadFileAtRev, input),
      workingTreeDiffStats: (input) => transport.request(WS_METHODS.gitWorkingTreeDiffStats, input),
      blameLine: (input) => transport.request(WS_METHODS.gitBlameLine, input),
      summarizeDiff: (input) =>
        transport.request(WS_METHODS.gitSummarizeDiff, input, {
          timeoutMs: null,
        }),
      runStackedAction: (input) =>
        transport.request(WS_METHODS.gitRunStackedAction, input, {
          timeoutMs: null,
        }),
      listBranches: (input) => transport.request(WS_METHODS.gitListBranches, input),
      listRecentCommits: (input) => transport.request(WS_METHODS.gitListRecentCommits, input),
      createWorktree: (input) => transport.request(WS_METHODS.gitCreateWorktree, input),
      // Worktree materialization scales with checkout size; progress events
      // keep the UI honest while the stream runs, so no fixed timeout.
      createDetachedWorktree: (input) =>
        transport.request(WS_METHODS.gitCreateDetachedWorktree, input, {
          timeoutMs: null,
        }),
      removeWorktree: (input) => transport.request(WS_METHODS.gitRemoveWorktree, input),
      createBranch: (input) => transport.request(WS_METHODS.gitCreateBranch, input),
      checkout: (input) => transport.request(WS_METHODS.gitCheckout, input),
      stashAndCheckout: (input) => transport.request(WS_METHODS.gitStashAndCheckout, input),
      stashDrop: (input) => transport.request(WS_METHODS.gitStashDrop, input),
      stashInfo: (input) => transport.request(WS_METHODS.gitStashInfo, input),
      removeIndexLock: (input) => transport.request(WS_METHODS.gitRemoveIndexLock, input),
      init: (input) => transport.request(WS_METHODS.gitInit, input),
      stageFiles: (input) => transport.request(WS_METHODS.gitStageFiles, input),
      unstageFiles: (input) => transport.request(WS_METHODS.gitUnstageFiles, input),
      handoffThread: (input) => transport.request(WS_METHODS.gitHandoffThread, input),
      resolvePullRequest: (input) => transport.request(WS_METHODS.gitResolvePullRequest, input),
      pullRequestSnapshot: (input) => transport.request(WS_METHODS.gitPullRequestSnapshot, input),
      preparePullRequestThread: (input) =>
        transport.request(WS_METHODS.gitPreparePullRequestThread, input),
      onActionProgress: gitActionProgressListeners.subscribe,
      onWorktreeSetupProgress: gitWorktreeSetupProgressListeners.subscribe,
    },
    githubInbox: {
      connection: (input) => transport.request(WS_METHODS.githubInboxConnection, input),
      list: (input) => transport.request(WS_METHODS.githubInboxList, input),
      listMore: (input) => transport.request(WS_METHODS.githubInboxListMore, input),
      issueDetail: (input) => transport.request(WS_METHODS.githubInboxIssueDetail, input),
      issueComment: (input) => transport.request(WS_METHODS.githubInboxIssueComment, input),
      issueUpdate: (input) => transport.request(WS_METHODS.githubInboxIssueUpdate, input),
      issueCandidates: (input) => transport.request(WS_METHODS.githubInboxIssueCandidates, input),
    },
    issueSources: {
      status: (input) => transport.request(WS_METHODS.issueSourcesStatus, input),
      list: (input) => transport.request(WS_METHODS.issueSourcesList, input),
      detail: (input) => transport.request(WS_METHODS.issueSourcesDetail, input),
      update: (input) => transport.request(WS_METHODS.issueSourcesUpdate, input),
      comment: (input) => transport.request(WS_METHODS.issueSourcesComment, input),
      candidates: (input) => transport.request(WS_METHODS.issueSourcesCandidates, input),
    },
    pullRequests: {
      detail: (input) => transport.request(WS_METHODS.pullRequestsDetail, input),
      reviewComments: (input) => transport.request(WS_METHODS.pullRequestsReviewComments, input),
      diff: (input) => transport.request(WS_METHODS.pullRequestsDiff, input),
      action: (input) =>
        transport.request(WS_METHODS.pullRequestsAction, input, { timeoutMs: null }),
      comment: (input) => transport.request(WS_METHODS.pullRequestsComment, input),
      setPinned: (input) => transport.request(WS_METHODS.pullRequestsSetPinned, input),
      getAutoFix: (input) => transport.request(WS_METHODS.pullRequestsGetAutoFix, input),
      setAutoFix: (input) => transport.request(WS_METHODS.pullRequestsSetAutoFix, input),
    },
    contextMenu: {
      show: async <T extends string>(
        items: readonly ContextMenuItem<T>[],
        position?: { x: number; y: number },
      ): Promise<T | null> => {
        // Moss's own menu in the desktop app too, as Claude does: one menu look everywhere,
        // and the OS menu never shows Windows' native chrome in the middle of Moss (W2-1).
        return showContextMenuFallback(items, position);
      },
    },
    server: {
      getConfig: () => transport.request(WS_METHODS.serverGetConfig),
      getEnvironment: () => transport.request(WS_METHODS.serverGetEnvironment),
      getSettings: () => transport.request(WS_METHODS.serverGetSettings),
      probeWorkspaceImport: (input = {}) =>
        transport.request(WS_METHODS.serverWorkspaceImportProbe, input),
      applyWorkspaceImport: (input) =>
        transport.request(WS_METHODS.serverWorkspaceImportApply, input),
      syncWorkspaceImport: (input) =>
        transport.request(WS_METHODS.serverWorkspaceImportSync, input),
      updateSettings: (input) => transport.request(WS_METHODS.serverUpdateSettings, input),
      saveUnifiedProvider: (input) =>
        transport.request(WS_METHODS.serverSaveUnifiedProvider, input),
      deleteUnifiedProvider: (input) =>
        transport.request(WS_METHODS.serverDeleteUnifiedProvider, input),
      testUnifiedProvider: (input) =>
        transport.request(WS_METHODS.serverTestUnifiedProvider, input),
      getAuthSession: () => transport.request(WS_METHODS.serverGetAuthSession),
      bootstrapAuth: (input: AuthBootstrapInput) =>
        requestAuthJson<AuthBootstrapResult>("/api/auth/bootstrap", {
          method: "POST",
          body: input,
        }),
      bootstrapBearerAuth: (input: AuthBootstrapInput) =>
        requestAuthJson<AuthBearerBootstrapResult>("/api/auth/bootstrap/bearer", {
          method: "POST",
          body: input,
        }),
      issueAuthWebSocketToken: () =>
        requestAuthJson<AuthWebSocketTokenResult>("/api/auth/ws-token", { method: "POST" }),
      createAuthPairingToken: (input?: AuthCreatePairingCredentialInput) =>
        transport.request(WS_METHODS.serverCreateAuthPairingToken, input ?? {}),
      listAuthPairingLinks: () => transport.request(WS_METHODS.serverListAuthPairingLinks),
      revokeAuthPairingLink: (input: AuthRevokePairingLinkInput) =>
        transport.request(WS_METHODS.serverRevokeAuthPairingLink, input),
      listAuthClients: () => transport.request(WS_METHODS.serverListAuthClients),
      revokeAuthClient: (input: AuthRevokeClientSessionInput) =>
        transport.request(WS_METHODS.serverRevokeAuthClient, input),
      revokeOtherAuthClients: () => transport.request(WS_METHODS.serverRevokeOtherAuthClients),
      logoutAuthSession: async () => {
        const result = await requestAuthJson<AuthLogoutResult>("/api/auth/logout", {
          method: "POST",
        });
        await transport.dispose();
        return result;
      },
      listExternalMcpIntegrations: () =>
        transport.request(WS_METHODS.serverListExternalMcpIntegrations),
      createExternalMcpIntegration: (input: ExternalMcpCreateIntegrationInput) =>
        transport.request(WS_METHODS.serverCreateExternalMcpIntegration, input),
      revokeExternalMcpIntegration: (input: ExternalMcpRevokeIntegrationInput) =>
        transport.request(WS_METHODS.serverRevokeExternalMcpIntegration, input),
      refreshExternalMcpPairing: (input: ExternalMcpRefreshPairingInput) =>
        transport.request(WS_METHODS.serverRefreshExternalMcpPairing, input),
      listMcpConnectors: () => transport.request(WS_METHODS.serverListMcpConnectors),
      connectMcpConnector: (input: McpConnectorConnectInput) =>
        transport.request(WS_METHODS.serverConnectMcpConnector, input),
      disconnectMcpConnector: (input: McpConnectorDisconnectInput) =>
        transport.request(WS_METHODS.serverDisconnectMcpConnector, input),
      getMcpConnectorSetup: () => transport.request(WS_METHODS.serverGetMcpConnectorSetup),
      listMossServicePlugins: () => transport.request(WS_METHODS.serverListMossServicePlugins),
      setMossServicePluginInstalled: (input) =>
        transport.request(WS_METHODS.serverSetMossServicePluginInstalled, input),
      getHtmlRenderMapConfig: () => transport.request(WS_METHODS.serverGetHtmlRenderMapConfig),
      getMossAppsStatus: () => transport.request(WS_METHODS.mossAppsGetStatus),
      listMossAppToolkits: (input) => transport.request(WS_METHODS.mossAppsListToolkits, input),
      listMossAppConnections: () => transport.request(WS_METHODS.mossAppsListConnections),
      getMossAppConnectFields: (input) =>
        transport.request(WS_METHODS.mossAppsConnectFields, input),
      connectMossApp: (input) => transport.request(WS_METHODS.mossAppsConnect, input),
      disconnectMossApp: (input) => transport.request(WS_METHODS.mossAppsDisconnect, input),
      // Claude runs sequential CLI and auth probes, so a refresh can exceed the
      // generic 60-second RPC deadline. Keep this bounded while allowing slow
      // probes to finish; onboarding shows an error if this deadline expires.
      startProviderLogin: (input) => transport.request(WS_METHODS.serverStartProviderLogin, input),
      cancelProviderLogin: (input) =>
        transport.request(WS_METHODS.serverCancelProviderLogin, input),
      refreshProviders: () =>
        transport.request(WS_METHODS.serverRefreshProviders, undefined, { timeoutMs: 180_000 }),
      // Provider updates run up to 2 minutes server-side; callers wrap this in
      // withProviderUpdateTimeout, which owns the client-side watchdog.
      updateProvider: (input) =>
        transport.request(WS_METHODS.serverUpdateProvider, input, { timeoutMs: null }),
      installProvider: (input) =>
        transport.request(WS_METHODS.serverInstallProvider, input, { timeoutMs: null }),
      manageProviderInstallation: (input) =>
        transport.request(WS_METHODS.serverManageProviderInstallation, input, { timeoutMs: null }),
      listWorktrees: () => transport.request(WS_METHODS.serverListWorktrees),
      listLocalServers: () => transport.request(WS_METHODS.serverListLocalServers),
      stopLocalServer: (input) => transport.request(WS_METHODS.serverStopLocalServer, input),
      getProviderUsageSnapshot: (input) =>
        transport.request(WS_METHODS.serverGetProviderUsageSnapshot, input),
      listProviderUsage: (input) => transport.request(WS_METHODS.serverListProviderUsage, input),
      consumeCodexResetCredit: (input) =>
        transport.request(WS_METHODS.serverConsumeCodexResetCredit, input),
      getDiagnostics: () => transport.request(WS_METHODS.serverGetDiagnostics),
      prepareDevsReport: (input) => transport.request(WS_METHODS.serverPrepareDevsReport, input),
      submitDevsReport: (input) => transport.request(WS_METHODS.serverSubmitDevsReport, input),
      listDevsReports: (input) => transport.request(WS_METHODS.serverListDevsReports, input),
      readThreadDiagnostics: (input) =>
        transport.request(WS_METHODS.serverReadThreadDiagnostics, input),
      generateThreadRecap: (input) =>
        transport.request(WS_METHODS.serverGenerateThreadRecap, input, {
          timeoutMs: null,
        }),
      // The server bounds generation itself; aborting interrupts it there too.
      generateComposerPrediction: (input, options) =>
        transport.request(
          WS_METHODS.serverGenerateComposerPrediction,
          input,
          options?.signal ? { signal: options.signal } : undefined,
        ),
      generateAutomationIntent: (input) =>
        transport.request(WS_METHODS.serverGenerateAutomationIntent, input, {
          timeoutMs: null,
        }),
      prewarmVoice: (input) => transport.request(WS_METHODS.serverPrewarmVoice, input),
      transcribeVoice: async (input) => {
        try {
          return await requestVoiceTranscriptionUpload(input);
        } catch (error) {
          if (!(error instanceof VoiceUploadRouteUnavailableError)) {
            throw error;
          }
          return transport.request(WS_METHODS.serverTranscribeVoice, input, { timeoutMs: null });
        }
      },
      upsertKeybinding: (input) => transport.request(WS_METHODS.serverUpsertKeybinding, input),
      getMossAccountSession: () => transport.request(WS_METHODS.serverMossAccountSession),
      selectMossAccountRealm: (input) =>
        transport.request(WS_METHODS.serverMossAccountSelectRealm, input),
      startMossPhoneLogin: (input) =>
        transport.request(WS_METHODS.serverMossAccountStartPhoneLogin, input),
      verifyMossPhoneLogin: (input) =>
        transport.request(WS_METHODS.serverMossAccountVerifyPhoneLogin, input),
      logoutMossAccount: () => transport.request(WS_METHODS.serverMossAccountLogout),
      getMossCloudAccountState: () => transport.request(WS_METHODS.serverMossCloudAccountState),
      listMossCloudAccounts: () => transport.request(WS_METHODS.serverMossCloudAccountList),
      selectMossCloudAccount: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountSelect, input),
      removeMossCloudAccount: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountRemove, input),
      signUpMossCloudAccount: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountSignUp, input),
      signInMossCloudAccount: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountSignIn, input),
      refreshMossCloudAccount: () => transport.request(WS_METHODS.serverMossCloudAccountRefresh),
      startMossCloudGoogleOAuth: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountStartGoogleOAuth, input ?? {}),
      exchangeMossCloudGoogleOAuthCode: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountExchangeGoogleOAuthCode, input),
      requestMossCloudPasswordReset: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountRequestPasswordReset, input),
      exchangeMossCloudAuthCode: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountExchangeCode, input),
      updateMossCloudPassword: (input) =>
        transport.request(WS_METHODS.serverMossCloudAccountUpdatePassword, input),
      logoutMossCloudAccount: () => transport.request(WS_METHODS.serverMossCloudAccountLogout),
      getMossEnterpriseKeyState: () =>
        transport.request(WS_METHODS.serverMossEnterpriseKeyState, undefined, {
          timeoutMs: MOSS_ENTERPRISE_KEY_STATE_RPC_TIMEOUT_MS,
        }),
      signInMossEnterpriseKey: (input) =>
        transport.request(WS_METHODS.serverMossEnterpriseKeySignIn, input, {
          timeoutMs: MOSS_ENTERPRISE_KEY_SIGN_IN_RPC_TIMEOUT_MS,
        }),
      activateMossEnterpriseKey: () =>
        transport.request(WS_METHODS.serverMossEnterpriseKeyActivate, undefined, {
          timeoutMs: MOSS_ENTERPRISE_KEY_SIGN_IN_RPC_TIMEOUT_MS,
        }),
      signOutMossEnterpriseKey: () => transport.request(WS_METHODS.serverMossEnterpriseKeySignOut),
      listMossDeveloperApiKeys: () => transport.request(WS_METHODS.serverMossDeveloperKeyList),
      createMossDeveloperApiKey: (input) =>
        transport.request(WS_METHODS.serverMossDeveloperKeyCreate, input),
      revokeMossDeveloperApiKey: (input) =>
        transport.request(WS_METHODS.serverMossDeveloperKeyRevoke, input),
      getMossPayCatalog: () => transport.request(WS_METHODS.serverMossPayCatalog),
      getMossPayQuota: () => transport.request(WS_METHODS.serverMossPayQuota),
      createMossPayOrder: (input) => transport.request(WS_METHODS.serverMossPayCreateOrder, input),
      getMossPayOrder: (input) => transport.request(WS_METHODS.serverMossPayGetOrder, input),
      closeMossPayOrder: (input) => transport.request(WS_METHODS.serverMossPayCloseOrder, input),
      getMossPaySubscription: () => transport.request(WS_METHODS.serverMossPaySubscription, {}),
      createMossPaySubscription: (input) =>
        transport.request(WS_METHODS.serverMossPayCreateSubscription, input),
      upgradeMossPaySubscription: (input) =>
        transport.request(WS_METHODS.serverMossPayUpgradeSubscription, input),
      downgradeMossPaySubscription: (input) =>
        transport.request(WS_METHODS.serverMossPayDowngradeSubscription, input),
      cancelMossPaySubscription: (input) =>
        transport.request(WS_METHODS.serverMossPayCancelSubscription, input),
      getMossPayPaymentHistory: () => transport.request(WS_METHODS.serverMossPayPaymentHistory, {}),
      dismissMossPayNotification: (input) =>
        transport.request(WS_METHODS.serverMossPayDismissNotification, input),
    },
    stats: {
      getProfileStats: (input) => transport.request(WS_METHODS.statsGetProfileStats, input),
      getProfileTokenStats: (input) =>
        transport.request(WS_METHODS.statsGetProfileTokenStats, input),
      getRecap: (input) => transport.request(WS_METHODS.statsGetRecap, input),
      getUsageAnalytics: (input) => transport.request(WS_METHODS.statsGetUsageAnalytics, input),
    },
    profile: {
      get: () => transport.request(WS_METHODS.profileGet),
      update: (input) => transport.request(WS_METHODS.profileUpdate, input),
      checkHandle: (input) => transport.request(WS_METHODS.profileCheckHandle, input),
      uploadAvatar: (input) => transport.request(WS_METHODS.profileUploadAvatar, input),
    },
    realtimeVoice: {
      listVoices: () => transport.request(WS_METHODS.realtimeVoiceListVoices),
      claim: (input) => transport.request(WS_METHODS.realtimeVoiceClaim, input),
      releaseClaim: (input) => transport.request(WS_METHODS.realtimeVoiceReleaseClaim, input),
      start: (input) => transport.request(WS_METHODS.realtimeVoiceStart, input),
      reportClientState: (input) =>
        transport.request(WS_METHODS.realtimeVoiceReportClientState, input),
      resolveScreenContext: (input) =>
        transport.request(WS_METHODS.realtimeVoiceResolveScreenContext, input),
      appendText: (input) => transport.request(WS_METHODS.realtimeVoiceAppendText, input),
      appendSpeech: (input) => transport.request(WS_METHODS.realtimeVoiceAppendSpeech, input),
      stop: (input) => transport.request(WS_METHODS.realtimeVoiceStop, input),
      getState: () => transport.request(WS_METHODS.realtimeVoiceGetState),
      onEvent: (callback: (event: RealtimeVoiceEvent) => void) =>
        transport.subscribeRealtimeVoiceEvents(callback),
      editKeybindings: (input) => transport.request(WS_METHODS.serverEditKeybindings, input),
    },
    provider: {
      getComposerCapabilities: (input) =>
        transport.request(WS_METHODS.providerGetComposerCapabilities, input),
      // Compaction is capped server-side per provider (ACP providers allow up
      // to the 10-minute turn-idle ceiling), so the server owns this bound.
      compactThread: (input) =>
        transport.request(WS_METHODS.providerCompactThread, input, { timeoutMs: null }),
      listCommands: (input) => transport.request(WS_METHODS.providerListCommands, input),
      // Moss's own media plugins and skills arrive with English manifest copy;
      // show them in the UI language like the rest of Moss.
      listSkills: (input) =>
        transport
          .request<ProviderListSkillsResult>(WS_METHODS.providerListSkills, input)
          .then((result) => localizeMossMediaSkillsResult(result, documentMossLocale())),
      readSkill: (input) => transport.request(WS_METHODS.providerReadSkill, input),
      listSkillsCatalog: (input) => transport.request(WS_METHODS.providerListSkillsCatalog, input),
      listPlugins: (input) =>
        transport
          .request<ProviderListPluginsResult>(WS_METHODS.providerListPlugins, input)
          .then((result) => localizeMossMediaPluginsResult(result, documentMossLocale())),
      readPlugin: (input) =>
        transport
          .request<ProviderReadPluginResult>(WS_METHODS.providerReadPlugin, input)
          .then((result) => localizeMossMediaPluginDetail(result, documentMossLocale())),
      addMarketplace: (input) => transport.request(WS_METHODS.providerAddMarketplace, input),
      removeMarketplace: (input) => transport.request(WS_METHODS.providerRemoveMarketplace, input),
      upgradeMarketplace: (input) =>
        transport.request(WS_METHODS.providerUpgradeMarketplace, input),
      installPlugin: (input) => transport.request(WS_METHODS.providerInstallPlugin, input),
      uninstallPlugin: (input) => transport.request(WS_METHODS.providerUninstallPlugin, input),
      setPluginEnabled: (input) => transport.request(WS_METHODS.providerSetPluginEnabled, input),
      listApps: (input) => transport.request(WS_METHODS.providerListApps, input),
      setAppEnabled: (input) => transport.request(WS_METHODS.providerSetAppEnabled, input),
      readAppTools: (input) => transport.request(WS_METHODS.providerReadAppTools, input),
      readAppConnector: (input) => transport.request(WS_METHODS.providerReadAppConnector, input),
      readAppConnectorTerms: (input) =>
        transport.request(WS_METHODS.providerReadAppConnectorTerms, input),
      startAppConnection: (input) =>
        transport.request(WS_METHODS.providerStartAppConnection, input),
      completeAppConnection: (input) =>
        transport.request(WS_METHODS.providerCompleteAppConnection, input),
      listModels: (input) => transport.request(WS_METHODS.providerListModels, input),
      listAgents: (input) => transport.request(WS_METHODS.providerListAgents, input),
      listMcp: (input) => transport.request(WS_METHODS.providerListMcp, input),
      catalogSelection: (input) => transport.request(WS_METHODS.providerCatalogSelection, input),
      resourceImportInventory: (input) =>
        transport.request(WS_METHODS.providerResourceImportInventory, input),
      resourceImportPlan: (input) =>
        transport.request(WS_METHODS.providerResourceImportPlan, input),
      resourceImportApply: (input) =>
        transport.request(WS_METHODS.providerResourceImportApply, input),
      resourceImportRollback: (input) =>
        transport.request(WS_METHODS.providerResourceImportRollback, input),
      prepareMossResourceMutation: (input) =>
        transport.request(WS_METHODS.providerPrepareMossResourceMutation, input),
      createMossResource: (input) =>
        transport.request(WS_METHODS.providerCreateMossResource, input),
      deleteMossResource: (input) =>
        transport.request(WS_METHODS.providerDeleteMossResource, input),
      updateMossResource: (input) =>
        transport.request(WS_METHODS.providerUpdateMossResource, input),
      listSessions: () => transport.request(WS_METHODS.providerListSessions, {}),
      getLaunchPlan: (input) => transport.request(WS_METHODS.providerGetLaunchPlan, input),
      getLoopLedgerDashboardSnapshot: (input) =>
        transport.request(WS_METHODS.providerGetLoopLedgerDashboardSnapshot, input),
      submitPermissionAction: (input) =>
        transport.request(WS_METHODS.providerSubmitPermissionAction, input),
      subscribeNormalizedSessionEvents: (input, listener) =>
        transport.subscribeNormalizedSessionEvents(input, (event) =>
          listener(redactMossNormalizedSessionEventForUi(event)),
        ),
    },
    orchestration: {
      getSnapshot: () => transport.request(ORCHESTRATION_WS_METHODS.getSnapshot),
      getShellSnapshot: () => transport.request(ORCHESTRATION_WS_METHODS.getShellSnapshot),
      getThreadDetailSnapshot: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.getThreadDetailSnapshot, input),
      searchThreads: (input) => transport.request(ORCHESTRATION_WS_METHODS.searchThreads, input),
      dispatchCommand: (command) => {
        return transport.request(ORCHESTRATION_WS_METHODS.dispatchCommand, {
          command: omitNullUserInputAnswers(command),
        });
      },
      importThread: (input) => transport.request(ORCHESTRATION_WS_METHODS.importThread, input),
      // Scanning every agent's history and copying one large conversation can each take
      // well over the default minute; the import panel shows progress and offers Stop.
      listProjectImports: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.listProjectImports, input, {
          timeoutMs: PROJECT_IMPORT_SCAN_TIMEOUT_MS,
        }),
      importProject: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.importProject, input, { timeoutMs: null }),
      loadProjectImportHistory: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.loadProjectImportHistory, input),
      regenerateThreadTitle: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.regenerateThreadTitle, input, {
          timeoutMs: null,
        }),
      repairState: () => transport.request(ORCHESTRATION_WS_METHODS.repairState),
      getTurnDiff: (input) => transport.request(ORCHESTRATION_WS_METHODS.getTurnDiff, input),
      getInlineVisual: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.getInlineVisual, input),
      getFullThreadDiff: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.getFullThreadDiff, input),
      replayEvents: (fromSequenceExclusive, threadId) =>
        transport.request(ORCHESTRATION_WS_METHODS.replayEvents, {
          fromSequenceExclusive,
          ...(threadId === undefined ? {} : { threadId }),
        }),
      listProviderDeliveryBlockers: (input = {}) =>
        transport.request(ORCHESTRATION_WS_METHODS.listProviderDeliveryBlockers, input),
      reconcileProviderDelivery: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.reconcileProviderDelivery, input),
      prepareQuitResume: (input) =>
        transport.request(ORCHESTRATION_WS_METHODS.prepareQuitResume, input),
      subscribeShell: () => transport.request<void>(ORCHESTRATION_WS_METHODS.subscribeShell, {}),
      unsubscribeShell: () =>
        transport.request<void>(ORCHESTRATION_WS_METHODS.unsubscribeShell, {}),
      subscribeThread: (input) =>
        transport.request<void>(ORCHESTRATION_WS_METHODS.subscribeThread, input),
      unsubscribeThread: (input) =>
        transport.request<void>(ORCHESTRATION_WS_METHODS.unsubscribeThread, input),
      onDomainEvent: (callback) => {
        const shouldStartTransport = orchestrationDomainEventListeners.size === 0;
        const unsubscribe = orchestrationDomainEventListeners.subscribe(callback);
        if (shouldStartTransport) {
          unsubscribeDomainEventTransport = transport.subscribe(
            ORCHESTRATION_WS_CHANNELS.domainEvent,
            (message) => orchestrationDomainEventListeners.emit(message.data),
          );
        }
        return () => {
          unsubscribe();
          if (orchestrationDomainEventListeners.size === 0) {
            unsubscribeDomainEventTransport?.();
            unsubscribeDomainEventTransport = null;
          }
        };
      },
      onShellEvent: orchestrationShellEventListeners.subscribe,
      onThreadEvent: orchestrationThreadEventListeners.subscribe,
    },
    mossbotRooms: {
      update: (input) => transport.request(WS_METHODS.mossbotRoomUpdate, input),
      cancel: (input) => transport.request(WS_METHODS.mossbotRoomCancel, input),
      list: () => transport.request(WS_METHODS.mossbotRoomList, {}),
      create: (input) => transport.request(WS_METHODS.mossbotRoomCreate, input),
      get: (input) => transport.request(WS_METHODS.mossbotRoomGet, input),
      send: (input) => transport.request(WS_METHODS.mossbotRoomSend, input),
      delete: (input) => transport.request(WS_METHODS.mossbotRoomDelete, input),
    },
    projectAgent: {
      getOverview: (input) => transport.request(WS_METHODS.projectAgentGetOverview, input),
      listSummaries: (input = {}) => transport.request(WS_METHODS.projectAgentListSummaries, input),
      configure: (input) => transport.request(WS_METHODS.projectAgentConfigure, input),
      linkProject: (input) => transport.request(WS_METHODS.projectAgentLinkProject, input),
      unlinkProject: (input) => transport.request(WS_METHODS.projectAgentUnlinkProject, input),
      pauseGroup: (input) => transport.request(WS_METHODS.projectAgentPauseGroup, input),
      resumeGroup: (input) => transport.request(WS_METHODS.projectAgentResumeGroup, input),
      archiveGroup: (input) => transport.request(WS_METHODS.projectAgentArchiveGroup, input),
      unarchiveGroup: (input) => transport.request(WS_METHODS.projectAgentUnarchiveGroup, input),
      restartCoordinator: (input) =>
        transport.request(WS_METHODS.projectAgentRestartCoordinator, input),
      deleteGroup: (input) => transport.request(WS_METHODS.projectAgentDeleteGroup, input),
      resolveWorker: (input) => transport.request(WS_METHODS.projectAgentResolveWorker, input),
      startGoal: (input) => transport.request(WS_METHODS.projectAgentStartGoal, input),
      updateGoal: (input) => transport.request(WS_METHODS.projectAgentUpdateGoal, input),
      pauseGoal: (input) => transport.request(WS_METHODS.projectAgentPauseGoal, input),
      resumeGoal: (input) => transport.request(WS_METHODS.projectAgentResumeGoal, input),
      stopGoal: (input) => transport.request(WS_METHODS.projectAgentStopGoal, input),
      listTasks: (input) => transport.request(WS_METHODS.projectAgentListTasks, input),
      createTask: (input) => transport.request(WS_METHODS.projectAgentCreateTask, input),
      updateTask: (input) => transport.request(WS_METHODS.projectAgentUpdateTask, input),
      listEvidence: (input) => transport.request(WS_METHODS.projectAgentListEvidence, input),
      listThreadIndex: (input) => transport.request(WS_METHODS.projectAgentListThreadIndex, input),
      excludeThread: (input) => transport.request(WS_METHODS.projectAgentExcludeThread, input),
      backfillSummaries: (input) =>
        transport.request(WS_METHODS.projectAgentBackfillSummaries, input),
      listActivity: (input) => transport.request(WS_METHODS.projectAgentListActivity, input),
      listDocuments: (input) => transport.request(WS_METHODS.projectAgentListDocuments, input),
      readDocument: (input) => transport.request(WS_METHODS.projectAgentReadDocument, input),
      writeDocument: (input) => transport.request(WS_METHODS.projectAgentWriteDocument, input),
      exportDocuments: (input) => transport.request(WS_METHODS.projectAgentExportDocuments, input),
      refreshDigest: (input) => transport.request(WS_METHODS.projectAgentRefreshDigest, input),
      library: {
        list: (input) => transport.request(WS_METHODS.projectAgentLibraryList, input),
        mkdir: (input) => transport.request(WS_METHODS.projectAgentLibraryMkdir, input),
        rename: (input) => transport.request(WS_METHODS.projectAgentLibraryRename, input),
        delete: (input) => transport.request(WS_METHODS.projectAgentLibraryDelete, input),
        history: (input) => transport.request(WS_METHODS.projectAgentLibraryHistory, input),
        restore: (input) => transport.request(WS_METHODS.projectAgentLibraryRestore, input),
        status: (input) => transport.request(WS_METHODS.projectAgentLibraryStatus, input),
      },
      subscribe: async (input) => {
        const count = (projectAgentSubscribeCounts.get(input.projectId) ?? 0) + 1;
        projectAgentSubscribeCounts.set(input.projectId, count);
        if (count > 1) return;
        await transport.request(WS_METHODS.subscribeProjectAgentEvents, input);
      },
      unsubscribe: async (input) => {
        const count = (projectAgentSubscribeCounts.get(input.projectId) ?? 0) - 1;
        if (count > 0) {
          projectAgentSubscribeCounts.set(input.projectId, count);
          return;
        }
        projectAgentSubscribeCounts.delete(input.projectId);
        await transport.unsubscribeProjectAgentEvents(input.projectId);
      },
      onEvent: projectAgentEventListeners.subscribe,
    },
    automation: {
      list: (input) => transport.request(WS_METHODS.automationList, input),
      getMemory: (input) => transport.request(WS_METHODS.automationGetMemory, input),
      create: (input) => transport.request(WS_METHODS.automationCreate, input),
      update: (input) => transport.request(WS_METHODS.automationUpdate, input),
      delete: (input) => transport.request(WS_METHODS.automationDelete, input),
      runNow: (input) => transport.request(WS_METHODS.automationRunNow, input),
      cancelRun: (input) => transport.request(WS_METHODS.automationCancelRun, input),
      markRunRead: (input) => transport.request(WS_METHODS.automationMarkRunRead, input),
      archiveRun: (input) => transport.request(WS_METHODS.automationArchiveRun, input),
      resolveProposal: (input) => transport.request(WS_METHODS.automationResolveProposal, input),
      onEvent: automationEventListeners.subscribe,
    },
    todo: {
      list: () => transport.request(WS_METHODS.todoList, {}),
      create: (input) => transport.request(WS_METHODS.todoCreate, input),
      update: (input) => transport.request(WS_METHODS.todoUpdate, input),
      delete: (input) => transport.request(WS_METHODS.todoDelete, input),
      onEvent: todoEventListeners.subscribe,
    },
    secretRequests: {
      answer: (input) => transport.request(WS_METHODS.secretRequestAnswer, input),
    },
    agentFeedback: {
      list: () => transport.request(WS_METHODS.agentFeedbackList, {}),
      dismiss: (input) => transport.request(WS_METHODS.agentFeedbackDismiss, input),
    },
    pages: {
      spaces: (input) => transport.request(WS_METHODS.pagesSpaces, input),
      spaceSync: (input) => transport.request(WS_METHODS.pageSpaceSync, input),
      accountRecovery: (input) => transport.request(WS_METHODS.pageAccountRecovery, input),
      list: (input) => transport.request(WS_METHODS.pagesList, input),
      read: (input) => transport.request(WS_METHODS.pagesRead, input),
      versions: (input) => transport.request(WS_METHODS.pagesVersions, input),
      comments: (input) => transport.request(WS_METHODS.pagesComments, input),
      textComments: (input) => transport.request(WS_METHODS.pagesTextComments, input),
      textCommentMutate: (input) => transport.request(WS_METHODS.pagesTextCommentMutate, input),
      mutate: (input) => transport.request(WS_METHODS.pagesMutate, input),
      realtimeToken: (input) => transport.request(WS_METHODS.pagesRealtimeToken, input),
      drafts: (input) => transport.request(WS_METHODS.pagesDrafts, input),
      draftsMutate: (input) => transport.request(WS_METHODS.pagesDraftsMutate, input),
      outputs: (input) => transport.request(WS_METHODS.pagesOutputs, input),
      outputState: (input) => transport.request(WS_METHODS.pagesOutputState, input),
    },
    pageTypes: {
      read: (input) => transport.request(PAGE_TYPES_WS_METHODS.read, input),
      create: (input) => transport.request(PAGE_TYPES_WS_METHODS.create, input),
      save: (input) => transport.request(PAGE_TYPES_WS_METHODS.save, input),
      dashboard: {
        query: (input) => transport.request(PAGE_TYPES_WS_METHODS.dashboardQuery, input),
        report: (input) => transport.request(PAGE_TYPES_WS_METHODS.dashboardReport, input),
      },
      templates: {
        list: (input) => transport.request(PAGE_TYPES_WS_METHODS.templatesList, input),
        save: (input) => transport.request(PAGE_TYPES_WS_METHODS.templatesSave, input),
        delete: (input) => transport.request(PAGE_TYPES_WS_METHODS.templatesDelete, input),
      },
    },
    library: {
      list: (input) => transport.request(WS_METHODS.libraryList, input ?? {}),
      sync: () => transport.request(WS_METHODS.librarySync, {}),
      favorite: (input) => transport.request(WS_METHODS.libraryFavorite, input),
      move: (input) => transport.request(WS_METHODS.libraryMove, input),
      rename: (input) => transport.request(WS_METHODS.libraryRename, input),
      trash: (input) => transport.request(WS_METHODS.libraryTrash, input),
      restore: (input) => transport.request(WS_METHODS.libraryRestore, input),
      deletePermanently: (input) => transport.request(WS_METHODS.libraryDelete, input),
      createFolder: (input) => transport.request(WS_METHODS.libraryCreateFolder, input),
      renameFolder: (input) => transport.request(WS_METHODS.libraryRenameFolder, input),
      deleteFolder: (input) => transport.request(WS_METHODS.libraryDeleteFolder, input),
      register: (input) => transport.request(WS_METHODS.libraryRegister, input),
      importFiles: (input) => transport.request(WS_METHODS.libraryImport, input),
    },
    device: {
      list: (input) => transport.request(DEVICE_WS_METHODS.list, input),
      // Booting a cold simulator routinely outruns the default RPC deadline.
      boot: (input) => transport.request(DEVICE_WS_METHODS.boot, input, { timeoutMs: null }),
      shutdown: (input) => transport.request(DEVICE_WS_METHODS.shutdown, input),
      attach: (input) => transport.request(DEVICE_WS_METHODS.attach, input),
      detach: (input) => transport.request(DEVICE_WS_METHODS.detach, input),
      getThreadState: (input) => transport.request(DEVICE_WS_METHODS.getThreadState, input),
      tap: (input) => transport.request(DEVICE_WS_METHODS.tap, input),
      swipe: (input) => transport.request(DEVICE_WS_METHODS.swipe, input),
      typeText: (input) => transport.request(DEVICE_WS_METHODS.typeText, input),
      keyEvent: (input) => transport.request(DEVICE_WS_METHODS.keyEvent, input),
      pressButton: (input) => transport.request(DEVICE_WS_METHODS.pressButton, input),
      installApp: (input) =>
        transport.request(DEVICE_WS_METHODS.installApp, input, { timeoutMs: null }),
      launchApp: (input) => transport.request(DEVICE_WS_METHODS.launchApp, input),
      openUrl: (input) => transport.request(DEVICE_WS_METHODS.openUrl, input),
      screenshot: (input) => transport.request(DEVICE_WS_METHODS.screenshot, input),
      startRecording: (input) =>
        transport.request(DEVICE_WS_METHODS.startRecording, input, { timeoutMs: null }),
      stopRecording: (input) =>
        transport.request(DEVICE_WS_METHODS.stopRecording, input, { timeoutMs: null }),
      describeUi: (input) => transport.request(DEVICE_WS_METHODS.describeUi, input),
      // A scroll loop runs several swipe/describe round-trips on the device.
      scrollToElement: (input) =>
        transport.request(DEVICE_WS_METHODS.scrollToElement, input, { timeoutMs: null }),
      onEvent: deviceEventListeners.subscribe,
    },
    computerHistory: {
      getState: (input = {}) => transport.request(WS_METHODS.computerHistoryGetState, input),
      getSettings: (input = {}) => transport.request(WS_METHODS.computerHistoryGetSettings, input),
      updateSettings: (input) => transport.request(WS_METHODS.computerHistoryUpdateSettings, input),
      listApplications: () => transport.request(WS_METHODS.computerHistoryListApplications, {}),
      resolveApplications: (input) =>
        transport.request(WS_METHODS.computerHistoryResolveApplications, input),
      setEnabled: (input) => transport.request(WS_METHODS.computerHistorySetEnabled, input),
      retryActivation: () => transport.request(WS_METHODS.computerHistoryRetryActivation, {}),
      pause: () => transport.request(WS_METHODS.computerHistoryPause, {}),
      resume: () => transport.request(WS_METHODS.computerHistoryResume, {}),
      listHistory: (input = {}) => transport.request(WS_METHODS.computerHistoryListHistory, input),
      listHistorySuggestions: (input = {}) =>
        transport.request(WS_METHODS.computerHistoryListSuggestions, input),
      listHistorySummaryIntervals: (input) =>
        transport.request(WS_METHODS.computerHistoryListSummaryIntervals, input),
      revealInFinder: (input) => transport.request(WS_METHODS.computerHistoryRevealInFinder, input),
      clearHistory: (input) => transport.request(WS_METHODS.computerHistoryClearHistory, input),
    },
    computer: {
      getStatus: (input) => transport.request(COMPUTER_WS_METHODS.getStatus, input),
      getAuditHistory: (input) => transport.request(COMPUTER_WS_METHODS.getAuditHistory, input),
      listUsedApps: (input) => transport.request(COMPUTER_WS_METHODS.listUsedApps, input),
      getState: (input) => transport.request(COMPUTER_WS_METHODS.getState, input),
      provision: (input) =>
        transport.request(COMPUTER_WS_METHODS.provision, input, { timeoutMs: null }),
      getThreadState: (input) => transport.request(COMPUTER_WS_METHODS.getThreadState, input),
      setControlEnabled: (input) => transport.request(COMPUTER_WS_METHODS.setControlEnabled, input),
      inputClick: (input) => transport.request(COMPUTER_WS_METHODS.inputClick, input),
      inputScroll: (input) => transport.request(COMPUTER_WS_METHODS.inputScroll, input),
      inputKey: (input) => transport.request(COMPUTER_WS_METHODS.inputKey, input),
      onEvent: computerEventListeners.subscribe,
    },
    browser: {
      ...(window.desktopBridge?.browser?.vault
        ? { vault: window.desktopBridge.browser.vault }
        : {}),
      open: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.open(input);
        }
        const state = ensureFallbackBrowserWorkspace(input.threadId);
        if (input.initialUrl && state.tabs.length > 0) {
          const activeTab = resolveFallbackBrowserTab(state);
          activeTab.url = input.initialUrl;
          activeTab.title = defaultBrowserTitle(input.initialUrl);
          activeTab.lastCommittedUrl = input.initialUrl;
        }
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      close: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.close(input);
        }
        const state = getFallbackBrowserState(input.threadId);
        state.open = false;
        state.activeTabId = null;
        state.tabs = [];
        state.lastError = null;
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      hide: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.hide(input);
        }
      },
      getState: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.getState(input);
        }
        return cloneBrowserState(getFallbackBrowserState(input.threadId));
      },
      setPanelBounds: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.setPanelBounds(input);
          return;
        }
      },
      attachWebview: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.attachWebview(input);
        }
        return cloneBrowserState(getFallbackBrowserState(input.threadId));
      },
      detachWebview: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.detachWebview(input);
        }
      },
      copyLink: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.copyLink(input);
          return;
        }
        throw new Error("Copying the browser link requires the desktop app.");
      },
      copyScreenshotToClipboard: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.copyScreenshotToClipboard(input);
          return;
        }
        throw new Error("Browser screenshots require the desktop app.");
      },
      captureScreenshot: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.captureScreenshot(input);
        }
        throw new Error("Browser screenshots require the desktop app.");
      },
      capturePreview: async (input) =>
        window.desktopBridge?.browser.capturePreview?.(input) ?? null,
      navigate: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.navigate(input);
        }
        const state = ensureFallbackBrowserWorkspace(input.threadId);
        const tab = resolveFallbackBrowserTab(state, input.tabId);
        tab.url = input.url;
        tab.title = defaultBrowserTitle(input.url);
        tab.lastCommittedUrl = input.url;
        tab.lastError = null;
        tab.status = "live";
        state.activeTabId = tab.id;
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      reload: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.reload(input);
        }
        return cloneBrowserState(getFallbackBrowserState(input.threadId));
      },
      goBack: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.goBack(input);
        }
        return cloneBrowserState(getFallbackBrowserState(input.threadId));
      },
      goForward: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.goForward(input);
        }
        return cloneBrowserState(getFallbackBrowserState(input.threadId));
      },
      newTab: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.newTab(input);
        }
        const state = ensureFallbackBrowserWorkspace(input.threadId);
        const tab = createFallbackTab(input.url);
        state.tabs = [...state.tabs, tab];
        if (input.activate !== false || !state.activeTabId) {
          state.activeTabId = tab.id;
        }
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      closeTab: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.closeTab(input);
        }
        const state = ensureFallbackBrowserWorkspace(input.threadId);
        const nextTabs = state.tabs.filter((tab) => tab.id !== input.tabId);
        if (nextTabs.length === state.tabs.length) {
          return cloneBrowserState(state);
        }
        state.tabs = nextTabs;
        if (nextTabs.length === 0) {
          const replacementTab = createFallbackTab();
          state.tabs = [replacementTab];
          state.activeTabId = replacementTab.id;
          state.lastError = null;
        } else if (!state.tabs.some((tab) => tab.id === state.activeTabId)) {
          state.activeTabId = state.tabs[0]?.id ?? null;
        }
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      selectTab: async (input) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.selectTab(input);
        }
        const state = ensureFallbackBrowserWorkspace(input.threadId);
        const tab = resolveFallbackBrowserTab(state, input.tabId);
        state.activeTabId = tab.id;
        markFallbackBrowserStateChanged(state);
        return emitFallbackBrowserState(input.threadId);
      },
      openDevTools: async (input) => {
        if (window.desktopBridge) {
          await window.desktopBridge.browser.openDevTools(input);
        }
      },
      annotations: {
        start: async (input) => {
          if (window.desktopBridge) {
            return window.desktopBridge.browser.annotations.start(input);
          }
          throw new Error("Browser annotations require the desktop app.");
        },
        cancel: async (input) => {
          if (window.desktopBridge) {
            await window.desktopBridge.browser.annotations.cancel(input);
            return;
          }
          throw new Error("Browser annotations require the desktop app.");
        },
        syncMarkers: async (input) => {
          if (window.desktopBridge) {
            await window.desktopBridge.browser.annotations.syncMarkers(input);
            return;
          }
          throw new Error("Browser annotations require the desktop app.");
        },
        onEvent: (callback) => {
          if (window.desktopBridge) {
            return window.desktopBridge.browser.annotations.onEvent(callback);
          }
          return () => {};
        },
      },
      onState: (callback) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.onState(callback);
        }
        return fallbackBrowserStateListeners.subscribe(callback);
      },
      onCopyLink: (callback) => {
        if (window.desktopBridge) {
          return window.desktopBridge.browser.onBrowserCopyLink(callback);
        }
        return () => {};
      },
      // Desktop only; read through on each access so a bridge that predates the
      // panel methods simply leaves them absent.
      get panel() {
        return window.desktopBridge?.browser.panel;
      },
    },
    accountSignIn: {
      onRequests: (callback) => transport.subscribeAccountSignInRequests(callback),
      approve: (input) => transport.request<void>(ACCOUNT_SIGN_IN_WS_METHODS.approve, input),
      deny: (input) => transport.request<void>(ACCOUNT_SIGN_IN_WS_METHODS.deny, input),
    },
    guestShare: {
      // Creating a link registers the share with the relay over the network.
      create: (input) =>
        transport.request(GUEST_SHARE_WS_METHODS.create, input, { timeoutMs: null }),
      close: (input) => transport.request<void>(GUEST_SHARE_WS_METHODS.close, input),
      resolveMessage: (input) =>
        transport.request<void>(GUEST_SHARE_WS_METHODS.resolveMessage, input),
      onEvent: (callback) => transport.subscribeGuestShareEvents(callback),
    },
    pageSharing: {
      appPublications: (input) => transport.request(PAGE_SHARING_WS_METHODS.appPublications, input),
      // Reads may register the relay publisher first, which waits on the network.
      get: (input) => transport.request(PAGE_SHARING_WS_METHODS.get, input, { timeoutMs: null }),
      mutate: (input) =>
        transport.request(PAGE_SHARING_WS_METHODS.mutate, input, { timeoutMs: null }),
      activity: (input) => transport.request(PAGE_SHARING_WS_METHODS.activity, input),
      reply: (input) => transport.request(PAGE_SHARING_WS_METHODS.reply, input),
      sitesList: (input) =>
        transport.request(PAGE_SHARING_WS_METHODS.sitesList, input, { timeoutMs: null }),
      siteForPage: (input) =>
        transport.request(PAGE_SHARING_WS_METHODS.siteForPage, input, { timeoutMs: null }),
      siteMutate: (input) =>
        transport.request(PAGE_SHARING_WS_METHODS.siteMutate, input, { timeoutMs: null }),
    },
  };

  registerServerBootSnapshotSource(api, {
    readLatestServerConfigSnapshot: () => transport.getLatestServerConfigSnapshot(),
    waitForInitialServerConfigSnapshot: (timeoutMs) =>
      transport.waitForInitialServerConfigSnapshot(timeoutMs),
    readLatestServerSettingsSnapshot: () => transport.getLatestServerSettingsSnapshot(),
    waitForInitialServerSettingsSnapshot: (timeoutMs) =>
      transport.waitForInitialServerSettingsSnapshot(timeoutMs),
  });
  instance = { api, transport };
  return api;
}

// Browser-mode tests mount full app roots repeatedly in one page; reset the
// singleton so each test gets a fresh WebSocket stream and cached push state.
export async function resetWsNativeApiForTest(): Promise<void> {
  const transport = instance?.transport;
  instance = null;
  clearWsNativeApiListeners();
  fallbackBrowserStates.clear();
  await transport?.dispose();
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    void instance?.transport.dispose();
    instance = null;
    clearWsNativeApiListeners();
  });
}

export function redactMossNormalizedSessionEventForUi(
  event: MossNormalizedSessionEvent,
): MossNormalizedSessionEvent {
  if (!Object.prototype.hasOwnProperty.call(event.payload, "rawSource")) {
    return event;
  }

  const payload = { ...event.payload };
  delete payload.rawSource;
  return {
    ...event,
    payload,
  };
}
