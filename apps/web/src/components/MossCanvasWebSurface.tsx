// FILE: MossCanvasWebSurface.tsx
// Purpose: Hosts the complete Open Moss Canvas web app inside the Images
//          destination — Codex-style surface chrome with our own canvas
//          features and components in the workspace area.
// Layer: Web destination surface

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useRailShellStore } from "../railShellStore";
import { useDesktopTopBarWindowControlsGutterClassName } from "~/hooks/useDesktopTopBarGutter";
import { cn } from "~/lib/utils";
import { Button } from "./ui/button";

import { resolveWsHttpUrl } from "../lib/wsHttpUrl";
import {
  MOSS_CANVAS_RELOAD_EVENT,
  type MossCanvasImageFocus,
  type MossCanvasReloadDetail,
} from "../lib/mossCanvasBridge";
import { mossCanvasOcclusionRect } from "../lib/mossCanvasOcclusion";
import {
  isMossCanvasLoadHeld,
  noteMossCanvasMounted,
  registerMossCanvasLiveEditor,
  subscribeMossCanvasLoadHolds,
  type MossCanvasLiveEditResult,
} from "../lib/mossCanvasLiveEditors";
import { isEmbeddedBundleVerified, verifyEmbeddedBundle } from "../lib/embeddedBundleCheck";
import {
  isMossImagesAccountIdentityChange,
  useMossImagesAccountBoundary,
} from "../lib/mossImagesAccountBoundary";
import {
  importMossCanvasLocalImages,
  isMossCanvasSignedOut,
  loadMossCanvasBinding,
  MOSS_CANVAS_SIGN_IN_MESSAGE,
  MossCanvasSignInRequiredError,
  type MossCanvasBinding,
  type MossCanvasLocalImage,
  type MossCanvasImageImportCache,
} from "../lib/mossCanvasClient";
import {
  parseMossCanvasComposeContext,
  parseMossCanvasSelection,
  parseMossCanvasImageOpen,
  MOSS_CANVAS_IMAGE_OPEN_CAPABILITY,
  type MossCanvasImageOpen,
  type MossCanvasComposeContext,
  type MossCanvasSelection,
} from "../lib/mossCanvasSelection";
import { openSettings as openSettingsDialog } from "~/settingsDialogStore";
import { msg, useGT, T } from "gt-react";
import { WINDOW_LOCALE, m } from "~/i18n/catalog";

export type MossCanvasComposeContextReader = () => Promise<{
  readonly context: MossCanvasComposeContext;
  readonly binding: MossCanvasBinding;
} | null>;

// The pinned Canvas host can wait 90 seconds for each account/storage request.
// Import completion is awaited separately; leave enough time for the final
// save acknowledgement instead of reporting failure while it is still active.
const CANVAS_FLUSH_TIMEOUT_MS = 100_000;
const STANDALONE_BOARD_FLUSH_TIMEOUT_MS = 5_000;

type CanvasActiveAccountState =
  | { readonly kind: "unhydrated" }
  | { readonly kind: "signed-out" }
  | { readonly kind: "active"; readonly key: string }
  | { readonly kind: "ambiguous"; readonly key: string };

/**
 * Resolves the canonical active account identity from the 8-slot snapshot
 * produced by `readMossImagesAccountIdentity` (`[phoneAuth, phoneUserId,
 * phoneActiveRealm, cloudAuth, cloudAccountId, cloudActiveRealm,
 * enterpriseKeyPrefix, enterpriseActive]`). Precedence mirrors server
 * authority: active enterprise > explicit activeRealm > sole authenticated
 * lane. Unrelated `null -> unauthenticated` hydrations preserve the same key
 * while genuine switches (including an unhydrated lane becoming active
 * alongside a stale cached lane) produce a distinct key.
 */
function resolveCanvasActiveAccount(identityKey: string): CanvasActiveAccountState {
  let raw: unknown;
  try {
    raw = JSON.parse(identityKey);
  } catch {
    return { kind: "ambiguous", key: `raw:${identityKey}` };
  }
  if (!Array.isArray(raw) || raw.length < 8) {
    return { kind: "ambiguous", key: `raw:${identityKey}` };
  }
  const [
    phoneAuth,
    phoneUserId,
    phoneActiveRealm,
    cloudAuth,
    cloudAccountId,
    cloudActiveRealm,
    enterpriseKeyPrefix,
    enterpriseActive,
  ] = raw;

  if (enterpriseActive === true) {
    return {
      kind: "active",
      key: `enterprise:${typeof enterpriseKeyPrefix === "string" ? enterpriseKeyPrefix : ""}`,
    };
  }

  const phoneReady =
    phoneAuth === true && typeof phoneUserId === "string" && phoneUserId.length > 0;
  const cloudReady =
    cloudAuth === true && typeof cloudAccountId === "string" && cloudAccountId.length > 0;
  const cn = phoneActiveRealm === "cn" || cloudActiveRealm === "cn";
  const global = phoneActiveRealm === "global" || cloudActiveRealm === "global";

  if (cn && global) {
    return {
      kind: "ambiguous",
      key: `dual:${phoneReady ? phoneUserId : ""}:${cloudReady ? cloudAccountId : ""}`,
    };
  }
  if (global) {
    if (cloudReady) return { kind: "active", key: `cloud:${cloudAccountId}:global` };
    if (cloudAuth === false) return { kind: "signed-out" };
    return { kind: "unhydrated" };
  }
  if (cn) {
    if (phoneReady) return { kind: "active", key: `phone:${phoneUserId}:cn` };
    if (phoneAuth === false) return { kind: "signed-out" };
    return { kind: "unhydrated" };
  }
  if (phoneReady && cloudReady) {
    return { kind: "ambiguous", key: `dual:${phoneUserId}:${cloudAccountId}` };
  }
  if (phoneReady) return { kind: "active", key: `phone:${phoneUserId}:` };
  if (cloudReady) return { kind: "active", key: `cloud:${cloudAccountId}:` };
  if (phoneAuth === false && cloudAuth === false && enterpriseActive === false) {
    return { kind: "signed-out" };
  }
  return { kind: "unhydrated" };
}

interface MossCanvasWebSurfaceProps {
  readonly onClose: () => void;
  readonly onLeaveGuardChange?: (guard: (() => Promise<boolean>) | null) => void;
  readonly onComposeContextChange?: (reader: MossCanvasComposeContextReader | null) => void;
  readonly threadId?: string | null;
  /** Stable project identity for standalone Canvas documents. */
  readonly projectKey?: string;
  /** Board-owned Canvas project key; used when no conversation thread is present. */
  readonly canvasProjectKey?: string;
  readonly boardScope?: { pageId: string; canvasProjectKey: string; scopeSpaceId: string | null };
  readonly prepareThread?: () => Promise<string | null>;
  readonly image?: MossCanvasImageFocus;
  readonly returnSurface?: "images";
  readonly embedded?: boolean;
  readonly localImages?: {
    readonly images: readonly MossCanvasLocalImage[];
    readonly activeImageId: string;
    readonly cwd?: string;
    readonly action?: MossCanvasImageFocus["action"];
  };
  readonly onSelectionChange?: (selection: MossCanvasSelection, binding: MossCanvasBinding) => void;
  /**
   * Opening an image on the board (double-click, its edit button). With it, the
   * Canvas hands images to Moss's viewer instead of its own preview.
   */
  readonly onImageOpen?: (open: MossCanvasImageOpen, binding: MossCanvasBinding) => void;
  /**
   * Host chrome floating over the Canvas (the conversation's composer). Its
   * rectangle is sent to the Canvas so its panels stay clear of it.
   */
  readonly occludedBy?: HTMLElement | null;
  readonly onImportStateChange?: (state: "loading" | "ready" | "failed") => void;
  /** Host-shell chrome overrides (hide inner bars, keep bottom/right clear of Space Dock). */
  readonly hostChrome?: {
    readonly hideTopBar?: boolean;
    /** The host shows its own 问 Moss beside the title; the canvas bar hides its copy. */
    readonly hideAsk?: boolean;
    /** The host has its own 导出 (设计); the canvas bar hides its PNG/SVG export. */
    readonly hideExport?: boolean;
    readonly bottomInsetPx?: number;
    readonly rightInsetPx?: number;
  };
  /** A 资料空间 board sends a small JPEG of its page after edits settle, for its card. */
  readonly onCover?: (dataUrl: string) => void;
  /** Emitted when the board's "问 Moss" toolbar or selection button is pressed. */
  readonly onAskDock?: (request: {
    prompt?: string;
    selectedShapeIds?: string[];
    selectionText?: string;
    origin?: "toolbar" | "selection" | "comment";
  }) => void;
  /** Default component kits offered by a newly opened document (e.g. `["design"]` for `kind: "design"`). */
  readonly defaultKits?: readonly ("content" | "design")[];
  /** Lossless DesignCanvas sync payload streamed into the unified canvas when hosting `kind: "design"`. */
  readonly designSync?: {
    readonly syncId: string;
    readonly canvas: unknown;
  } | null;
  /** Live debounced snapshot emitted by the unified canvas after user edits on a `kind: "design"` item. */
  readonly onDesignChange?: (snapshot: unknown) => void;
  /** Triggered when the user clicks Play inside a `kind: "design"` unified canvas. */
  readonly onDesignPlay?: (request: {
    readonly shapeId?: string;
    readonly boardId?: string;
  }) => void;
}

function canvasFrame(
  threadId?: string | null,
  projectKey?: string,
  canvasProjectKey?: string,
  boardScope?: MossCanvasWebSurfaceProps["boardScope"],
  image?: MossCanvasImageFocus,
  returnSurface?: "images",
  defaultKits?: readonly ("content" | "design")[],
): { src: string; token: string } | null {
  if (typeof window === "undefined") return null;
  const bridgeWsUrl = window.desktopBridge?.getWsUrl?.();
  const envWsUrl = import.meta.env.VITE_WS_URL as string | undefined;
  const wsUrl =
    typeof bridgeWsUrl === "string" && bridgeWsUrl.length > 0
      ? bridgeWsUrl
      : typeof envWsUrl === "string" && envWsUrl.length > 0
        ? envWsUrl
        : null;
  let token = "";
  if (wsUrl) {
    try {
      token = new URL(wsUrl).searchParams.get("token") ?? "";
    } catch {
      token = "";
    }
  }
  const base = resolveWsHttpUrl("/canvas/");
  const url = new URL(base, window.location.origin);
  url.searchParams.delete("token");
  url.searchParams.set("moss_host", "1");
  url.searchParams.set("moss_locale", WINDOW_LOCALE);
  url.searchParams.delete("moss_token");
  if (threadId) {
    url.searchParams.set("moss_thread", threadId);
    url.searchParams.set("projectId", `thread:${threadId}`);
    url.searchParams.set("projectKey", threadId);
  } else {
    const standaloneProjectKey = canvasProjectKey ?? projectKey;
    if (standaloneProjectKey) {
      url.searchParams.set("projectId", standaloneProjectKey);
      url.searchParams.set("projectKey", standaloneProjectKey);
    }
  }
  if (boardScope) {
    if (threadId || boardScope.canvasProjectKey !== canvasProjectKey)
      throw new Error("Invalid board scope");
    url.searchParams.set("moss_board", boardScope.pageId);
    url.searchParams.set("moss_board_key", boardScope.canvasProjectKey);
    url.searchParams.set("moss_board_space", boardScope.scopeSpaceId ?? "");
  }
  if (image) {
    url.searchParams.set("moss_image_job", image.jobId);
    url.searchParams.set("moss_image_index", String(image.imageIndex));
    url.searchParams.set("moss_image_action", image.action ?? "edit");
  }
  if (returnSurface) url.searchParams.set("moss_return_surface", returnSurface);
  if (defaultKits) url.searchParams.set("moss_default_kits", defaultKits.join(","));
  return { src: url.toString(), token };
}

export function MossCanvasWebSurface({
  onClose,
  onLeaveGuardChange,
  onComposeContextChange,
  threadId,
  projectKey,
  canvasProjectKey,
  boardScope,
  prepareThread,
  image,
  returnSurface,
  embedded = false,
  localImages,
  onSelectionChange,
  onImageOpen,
  occludedBy,
  onImportStateChange,
  hostChrome,
  onAskDock,
  onCover,
  defaultKits,
  designSync,
  onDesignChange,
  onDesignPlay,
}: MossCanvasWebSurfaceProps) {
  const gt = useGT();

  const boundary = useMossImagesAccountBoundary();
  const desktopTopBarWindowControlsGutterClassName =
    useDesktopTopBarWindowControlsGutterClassName();
  const [prepared, setPrepared] = useState(!prepareThread);
  const [resolvedThread, setResolvedThread] = useState(threadId ?? null);
  const [preparationError, setPreparationError] = useState("");
  useEffect(() => {
    let cancelled = false;
    if (threadId || !prepareThread) {
      setResolvedThread(threadId ?? null);
      setPrepared(true);
      setPreparationError("");
      return;
    }
    setPrepared(false);
    setPreparationError("");
    void prepareThread().then(
      (id) => {
        if (!cancelled) {
          if (!id) {
            setPreparationError(m(msg("Choose a working folder for this chat first.")));
            return;
          }
          setResolvedThread(id);
          setPrepared(true);
        }
      },
      () => {
        if (!cancelled)
          setPreparationError(
            m(msg("The canvas working folder isn't ready yet. Try reopening later.")),
          );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [threadId, prepareThread]);
  const defaultKitsKey = defaultKits ? defaultKits.join(",") : "";
  const connection = useMemo(
    () =>
      prepared
        ? canvasFrame(
            resolvedThread,
            projectKey,
            canvasProjectKey,
            boardScope,
            image,
            returnSurface,
            defaultKits,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      prepared,
      resolvedThread,
      projectKey,
      canvasProjectKey,
      boardScope?.pageId,
      boardScope?.canvasProjectKey,
      boardScope?.scopeSpaceId,
      image,
      returnSurface,
      defaultKitsKey,
    ],
  );
  const src = connection?.src ?? null;
  const frame = useRef<HTMLIFrameElement>(null);
  const navigate = useNavigate();
  const [closing, setClosing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [imageImportError, setImageImportError] = useState("");
  const [contextError, setContextError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const transitionRetryCount = useRef(0);
  const transitionRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boundaryIsCurrentRef = useRef(boundary.isCurrent);
  boundaryIsCurrentRef.current = boundary.isCurrent;
  const [signedOutKey, setSignedOutKey] = useState<string | null>(null);
  const signedOutRef = useRef(false);
  // First-time read-only query hydration of the same single account must not
  // destroy and remount the 15+ MB Canvas iframe mid-load. Advance the epoch on
  // any genuine active-identity transition (including unhydrated cloud/enterprise
  // activation, recovery from signedOut/bootstrapError, or hydrating to signed-out),
  // and always advance transitionEpoch when boundary.transitioning unmounts/remounts
  // the iframe so ready/selection/binding state resets cleanly.
  const accountTracker = useRef<{
    identityKey: string | undefined;
    hasAuthenticatedAccount: boolean;
    epoch: number;
  }>({
    identityKey: boundary.identityKey,
    hasAuthenticatedAccount: boundary.hasAuthenticatedAccount,
    epoch: 0,
  });
  const transitionTracker = useRef<{
    transitioning: boolean;
    epoch: number;
  }>({
    transitioning: boundary.transitioning,
    epoch: 0,
  });
  if (transitionTracker.current.transitioning !== boundary.transitioning) {
    transitionTracker.current.epoch += 1;
    transitionTracker.current.transitioning = boundary.transitioning;
  }
  if (boundary.identityKey !== undefined) {
    const previousIdentity = accountTracker.current.identityKey;
    const becameAuthenticated =
      !accountTracker.current.hasAuthenticatedAccount && boundary.hasAuthenticatedAccount;
    const identityChanged =
      previousIdentity !== undefined && previousIdentity !== boundary.identityKey;
    if (identityChanged) {
      const previousActive = resolveCanvasActiveAccount(previousIdentity);
      const nextActive = resolveCanvasActiveAccount(boundary.identityKey);
      const activeAccountChanged =
        previousActive.kind !== "unhydrated" &&
        (previousActive.kind !== nextActive.kind ||
          ("key" in previousActive &&
            "key" in nextActive &&
            previousActive.key !== nextActive.key));
      const hydratedToSignedOut =
        previousActive.kind === "unhydrated" &&
        nextActive.kind === "signed-out" &&
        !signedOutRef.current;
      const recoveredFromErrorOrSignedOut =
        (signedOutRef.current || bootstrapError !== null) && boundary.hasAuthenticatedAccount;
      if (
        isMossImagesAccountIdentityChange(previousIdentity, boundary.identityKey) ||
        activeAccountChanged ||
        hydratedToSignedOut ||
        recoveredFromErrorOrSignedOut
      ) {
        accountTracker.current.epoch += 1;
      }
      accountTracker.current.identityKey = boundary.identityKey;
    } else if (previousIdentity === undefined) {
      accountTracker.current.identityKey = boundary.identityKey;
    } else if (becameAuthenticated && (signedOutRef.current || bootstrapError !== null)) {
      accountTracker.current.epoch += 1;
    }
    accountTracker.current.hasAuthenticatedAccount = boundary.hasAuthenticatedAccount;
  }
  useEffect(() => {
    if (!resolvedThread) return;
    const onReload = (event: Event) => {
      const detail = (event as CustomEvent<MossCanvasReloadDetail | undefined>).detail;
      if (detail?.threadId === resolvedThread) {
        setReloadNonce((current) => current + 1);
      }
    };
    window.addEventListener(MOSS_CANVAS_RELOAD_EVENT, onReload);
    return () => window.removeEventListener(MOSS_CANVAS_RELOAD_EVENT, onReload);
  }, [resolvedThread]);
  const accountFrameKey =
    boundary.identityKey !== undefined ? `epoch:${accountTracker.current.epoch}` : boundary.key;
  const frameKey = JSON.stringify([
    src,
    accountFrameKey,
    transitionTracker.current.epoch,
    reloadNonce,
  ]);
  const currentFrameKey = useRef(frameKey);
  currentFrameKey.current = frameKey;
  const [readyFrameKey, setReadyFrameKey] = useState<string | null>(null);
  const readyFrameKeyRef = useRef(readyFrameKey);
  readyFrameKeyRef.current = readyFrameKey;
  const [bootstrappedFrameKey, setBootstrappedFrameKey] = useState<string | null>(null);
  const bootstrappedFrameKeyRef = useRef(bootstrappedFrameKey);
  bootstrappedFrameKeyRef.current = bootstrappedFrameKey;
  const surfaceReady =
    readyFrameKey === frameKey || (!resolvedThread && bootstrappedFrameKey === frameKey);
  // Tell the ready Canvas where host chrome covers it, in the frame's own
  // coordinates, whenever either moves or resizes.
  useEffect(() => {
    const target = frame.current;
    if (!target || !src || !surfaceReady) return;
    let sent = "";
    const send = () => {
      const window_ = target.contentWindow;
      if (!window_) return;
      const rect = mossCanvasOcclusionRect(
        target.getBoundingClientRect(),
        occludedBy?.getBoundingClientRect(),
      );
      const key = JSON.stringify(rect && Object.values(rect).map(Math.round));
      if (key === sent) return;
      sent = key;
      window_.postMessage(
        { type: "moss-canvas-host-occlusion", version: 1, rect },
        new URL(src).origin,
      );
    };
    send();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(send);
    observer?.observe(target);
    if (occludedBy) observer?.observe(occludedBy);
    window.addEventListener("resize", send);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", send);
    };
  }, [frameKey, surfaceReady, bootstrappedFrameKey, occludedBy, src]);
  // Tell the ready Canvas the surface colour of the pane it sits in, so its
  // board matches Moss (light and dark, and when the theme changes).
  useEffect(() => {
    const target = frame.current;
    if (!target || !src || !surfaceReady) return;
    const send = () => {
      let surface = "";
      for (let node = target.parentElement; node && !surface; node = node.parentElement) {
        const color = getComputedStyle(node).backgroundColor;
        // Skip see-through ancestors ("transparent", "rgba(…, 0)").
        if (color && color !== "transparent" && !/,\s*0\s*\)$/u.test(color)) surface = color;
      }
      target.contentWindow?.postMessage(
        {
          type: "moss-canvas-host-surface",
          version: 1,
          colorScheme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          surface,
        },
        new URL(src).origin,
      );
    };
    send();
    const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(send);
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style"],
    });
    return () => observer?.disconnect();
  }, [frameKey, surfaceReady, bootstrappedFrameKey, src]);
  const hostHideTopBar = hostChrome?.hideTopBar;
  const hostHideAsk = hostChrome?.hideAsk;
  const hostHideExport = hostChrome?.hideExport;
  const hostBottomInsetPx = hostChrome?.bottomInsetPx;
  const hostRightInsetPx = hostChrome?.rightInsetPx;
  useEffect(() => {
    const target = frame.current;
    if (!target || !src || !surfaceReady) return;
    if (
      hostHideTopBar === undefined &&
      hostHideAsk === undefined &&
      hostHideExport === undefined &&
      hostBottomInsetPx === undefined &&
      hostRightInsetPx === undefined
    ) {
      return;
    }
    target.contentWindow?.postMessage(
      {
        type: "moss-canvas-host-chrome",
        version: 1,
        hostChrome: {
          ...(hostHideTopBar !== undefined ? { hideTopBar: hostHideTopBar } : {}),
          ...(hostHideAsk !== undefined ? { hideAsk: hostHideAsk } : {}),
          ...(hostHideExport !== undefined ? { hideExport: hostHideExport } : {}),
          ...(hostBottomInsetPx !== undefined ? { bottomInsetPx: hostBottomInsetPx } : {}),
          ...(hostRightInsetPx !== undefined ? { rightInsetPx: hostRightInsetPx } : {}),
        },
      },
      new URL(src).origin,
    );
  }, [
    frameKey,
    surfaceReady,
    bootstrappedFrameKey,
    src,
    hostHideTopBar,
    hostHideAsk,
    hostHideExport,
    hostBottomInsetPx,
    hostRightInsetPx,
  ]);
  const binding = useRef<MossCanvasBinding | null>(null);
  const latestSelection = useRef<MossCanvasSelection | null>(null);
  const selectionCallback = useRef(onSelectionChange);
  selectionCallback.current = onSelectionChange;
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;
  const boardScopeRef = useRef(boardScope);
  boardScopeRef.current = boardScope;
  const imageOpenCallback = useRef(onImageOpen);
  imageOpenCallback.current = onImageOpen;
  const askDockCallback = useRef(onAskDock);
  askDockCallback.current = onAskDock;
  const coverCallback = useRef(onCover);
  coverCallback.current = onCover;
  const designChangeCallback = useRef(onDesignChange);
  designChangeCallback.current = onDesignChange;
  const designPlayCallback = useRef(onDesignPlay);
  designPlayCallback.current = onDesignPlay;
  const [designBridgeReadyKey, setDesignBridgeReadyKey] = useState<string | null>(null);
  useEffect(() => {
    const target = frame.current;
    if (!target || !src || !designSync) return;
    if (!surfaceReady && designBridgeReadyKey !== frameKey) return;
    target.contentWindow?.postMessage(
      {
        type: "moss-canvas-design-sync",
        version: 1,
        syncId: designSync.syncId,
        canvas: designSync.canvas,
      },
      new URL(src).origin,
    );
  }, [frameKey, surfaceReady, designBridgeReadyKey, src, designSync]);
  // Told to the Canvas with its bootstrap: what this host handles itself.
  const hostCapabilities = [
    ...(onImageOpen ? [MOSS_CANVAS_IMAGE_OPEN_CAPABILITY] : []),
    ...(onAskDock ? ["ask-dock"] : []),
    ...(onDesignPlay ? ["design-play"] : []),
  ];
  const hostCapabilitiesRef = useRef(hostCapabilities);
  hostCapabilitiesRef.current = hostCapabilities;
  const selectionSequence = useRef(0);
  const selectionEpoch = useRef(-1);
  const documentGeneration = useRef(0);
  const flushLatest = useRef<() => Promise<boolean>>(() => Promise.resolve(false));
  const importVersion = useRef(0);
  const importControllers = useRef(new Set<AbortController>());
  const importedImages = useRef<MossCanvasImageImportCache>(new Map());
  const openedAssets = useRef(new Map<string, string>());
  const pendingImport = useRef<{
    id: string;
    version: number;
    resolve: (result: { ok: boolean; errorCode?: string; documentEpoch?: number }) => void;
  } | null>(null);
  const importWork = useRef<Promise<void>>(Promise.resolve());
  const lastFocus = useRef<string | null>(null);
  const requestedFocus = useRef<string | null>(null);
  const failedFocus = useRef<string | null>(null);
  const documentChanged = useRef(false);
  const navigationVersion = useRef(0);
  const [historyWarning, setHistoryWarning] = useState("");
  const importStateCallback = useRef(onImportStateChange);
  importStateCallback.current = onImportStateChange;
  const pendingFlush = useRef<{ id: string; resolve: (ok: boolean) => void } | null>(null);
  const pendingOps = useRef(new Map<string, (result: MossCanvasLiveEditResult) => void>());
  const pendingContext = useRef<{
    id: string;
    epoch: number;
    sequence: number;
    resolve: (context: MossCanvasComposeContext | null) => void;
  } | null>(null);
  const contextFlight = useRef<ReturnType<MossCanvasComposeContextReader> | null>(null);
  const leaving = useRef<Promise<boolean> | null>(null);
  // Once this session has seen the bundle served, the frame starts on the first commit instead of
  // after the probe's round trip (lib/embeddedBundleCheck.ts).
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(() =>
    src && isEmbeddedBundleVerified(src) ? "ready" : "loading",
  );
  // Signed out, the editor's storage can never answer: show what to do instead
  // of an empty editor with placeholders. Re-asked whenever the account changes.
  const signedOut = signedOutKey === frameKey;
  const stateRef = useRef(state);
  stateRef.current = state;
  const bootstrapErrorRef = useRef(bootstrapError);
  bootstrapErrorRef.current = bootstrapError;
  signedOutRef.current = signedOut;
  useEffect(() => {
    if (!resolvedThread || !src || boundary.transitioning) return;
    const controller = new AbortController();
    void isMossCanvasSignedOut(resolvedThread, controller.signal).then((out) => {
      if (!controller.signal.aborted) setSignedOutKey(out ? frameKey : null);
    });
    return () => controller.abort();
  }, [boundary.transitioning, frameKey, resolvedThread, src]);

  useEffect(() => {
    setReadyFrameKey(null);
    setBootstrappedFrameKey(null);
    setDesignBridgeReadyKey(null);
    binding.current = null;
    latestSelection.current = null;
    selectionSequence.current = 0;
    selectionEpoch.current = -1;
    documentGeneration.current += 1;
    documentChanged.current = false;
    importVersion.current += 1;
    importControllers.current.forEach((controller) => controller.abort());
    importControllers.current.clear();
    pendingImport.current?.resolve({ ok: false, errorCode: "cancelled" });
    pendingFlush.current?.resolve(false);
    pendingContext.current?.resolve(null);
    contextFlight.current = null;
    leaving.current = null;
    importWork.current = Promise.resolve();
    navigationVersion.current += 1;
    importedImages.current.clear();
    openedAssets.current.clear();
    lastFocus.current = null;
    requestedFocus.current = null;
    failedFocus.current = null;
    setClosing(false);
    setSaveError("");
    setBootstrapError(null);
    setImageImportError("");
    setContextError("");
    setHistoryWarning("");
    if (transitionRetryTimer.current !== null) {
      clearTimeout(transitionRetryTimer.current);
      transitionRetryTimer.current = null;
    }
    return () => {
      if (transitionRetryTimer.current !== null) {
        clearTimeout(transitionRetryTimer.current);
        transitionRetryTimer.current = null;
      }
      importVersion.current += 1;
      importControllers.current.forEach((controller) => controller.abort());
      importControllers.current.clear();
      documentGeneration.current += 1;
      navigationVersion.current += 1;
      pendingImport.current?.resolve({ ok: false, errorCode: "cancelled" });
      pendingFlush.current?.resolve(false);
      pendingContext.current?.resolve(null);
    };
  }, [frameKey]);

  useEffect(() => {
    if (readyFrameKey !== frameKey || !resolvedThread || !src || documentChanged.current) return;
    const focusKey = localImages
      ? `${localImages.activeImageId}:${localImages.action ?? "canvas"}`
      : null;
    if (requestedFocus.current !== focusKey) {
      requestedFocus.current = focusKey;
      importVersion.current += 1;
      importControllers.current.forEach((controller) => controller.abort());
      pendingImport.current?.resolve({ ok: false, errorCode: "cancelled" });
    }
    const version = importVersion.current;
    const controller = new AbortController();
    importControllers.current.add(controller);
    const generation = documentGeneration.current;
    const current = () =>
      !controller.signal.aborted &&
      currentFrameKey.current === frameKey &&
      generation === documentGeneration.current &&
      importVersion.current === version &&
      boundary.isCurrent();
    // History can grow while a batch is awaiting acknowledgement. Queue the
    // next snapshot behind that work instead of cancelling/replaying its write.
    const previous = importWork.current;
    const work = previous
      .then(async () => {
        if (!current() || (focusKey && failedFocus.current === focusKey)) return;
        importStateCallback.current?.("loading");
        setImageImportError("");
        setHistoryWarning("");
        const lease = await loadMossCanvasBinding(resolvedThread, controller.signal);
        if (!current()) return;
        if (binding.current && JSON.stringify(binding.current) !== JSON.stringify(lease)) {
          throw new Error(gt("The Canvas account or working folder has changed. Open it again."));
        }
        const firstBinding = !binding.current;
        binding.current = lease;
        if (firstBinding && latestSelection.current)
          selectionCallback.current?.(latestSelection.current, lease);
        if (!localImages?.images.length) {
          importStateCallback.current?.("ready");
          return;
        }
        // Reading/importing the selected item first makes its failure authoritative
        // before any optional historical outputs are considered.
        const selected = localImages.images.find((item) => item.id === localImages.activeImageId);
        const images = selected
          ? [selected, ...localImages.images.filter((item) => item !== selected)]
          : localImages.images;
        const { items, unavailable } = await importMossCanvasLocalImages({
          images,
          ...(localImages.cwd ? { cwd: localImages.cwd } : {}),
          binding: lease,
          isCurrent: current,
          activeImageId: localImages.activeImageId,
          cache: importedImages.current,
          signal: controller.signal,
        });
        if (!current()) return;
        const active = items.find((item) => item.sourceId === localImages.activeImageId);
        if (!active) throw new Error(gt("Can't open the selected image. Select it again."));
        const focus = lastFocus.current !== focusKey;
        const changed = items.filter((item) => openedAssets.current.get(item.id) !== item.assetId);
        const queued = focus
          ? [active, ...changed.filter((item) => item.id !== active.id)]
          : changed;
        for (let offset = 0; offset < queued.length; offset += 32) {
          if (!current()) return;
          const batch = queued.slice(offset, offset + 32);
          const focusBatch = focus && offset === 0;
          const epoch = selectionEpoch.current;
          const requestId = crypto.randomUUID();
          const result = await new Promise<{
            ok: boolean;
            errorCode?: string;
            documentEpoch?: number;
          }>((resolve) => {
            const timer = setTimeout(() => finish({ ok: false, errorCode: "timeout" }), 20_000);
            const finish = (value: { ok: boolean; errorCode?: string; documentEpoch?: number }) => {
              clearTimeout(timer);
              if (pendingImport.current?.id === requestId) pendingImport.current = null;
              resolve(value);
            };
            pendingImport.current = { id: requestId, version, resolve: finish };
            if (focusBatch) lastFocus.current = focusKey;
            const target = frame.current?.contentWindow;
            if (!target) {
              finish({ ok: false, errorCode: "frame_unavailable" });
              return;
            }
            try {
              target.postMessage(
                {
                  type: "moss-canvas-open-assets",
                  version: 1,
                  threadId: resolvedThread,
                  requestId,
                  items: batch.map(({ id, title, assetId }) => ({ id, title, assetId })),
                  ...(focusBatch ? { activeImageId: active.id } : {}),
                  ...(epoch >= 1 ? { expectedDocumentEpoch: epoch } : {}),
                  action: focusBatch ? (localImages.action ?? "canvas") : "canvas",
                  focus: focusBatch,
                },
                new URL(src).origin,
              );
            } catch {
              finish({ ok: false, errorCode: "frame_unavailable" });
            }
          });
          if (!current()) return;
          if (
            !result.ok ||
            (result.documentEpoch !== undefined && epoch >= 0 && result.documentEpoch !== epoch)
          ) {
            throw new Error(
              result.errorCode === "canvas_document_changed" ||
                (result.documentEpoch !== undefined && epoch >= 0 && result.documentEpoch !== epoch)
                ? gt("The Canvas document has switched. Go back to the chat and open it again.")
                : result.errorCode === "timeout"
                  ? gt(
                      "Canvas hasn't confirmed the image is open. Go back to the chat and open it again.",
                    )
                  : gt("The image couldn't be opened. Go back to the chat and reopen the canvas."),
            );
          }
          batch.forEach((item) => openedAssets.current.set(item.id, item.assetId));
        }
        if (current()) {
          setHistoryWarning(
            unavailable.length
              ? gt(
                  "{count, plural, one {# earlier image isn't available right now; the rest are open.} other {# earlier images aren't available right now; the rest are open.}}",
                  { count: unavailable.length },
                )
              : "",
          );
          importStateCallback.current?.("ready");
        }
      })
      .catch((cause) => {
        if (!current()) return;
        failedFocus.current = focusKey;
        if (cause instanceof MossCanvasSignInRequiredError) {
          setSignedOutKey(frameKey);
          importStateCallback.current?.("failed");
          return;
        }
        setImageImportError(
          cause instanceof Error
            ? cause.message
            : gt("The image couldn't be opened. Go back to the chat and reopen the canvas."),
        );
        importStateCallback.current?.("failed");
      })
      .finally(() => {
        importControllers.current.delete(controller);
      });
    importWork.current = work;
  }, [readyFrameKey, frameKey, resolvedThread, src, localImages, boundary.isCurrent]);

  useEffect(() => {
    if (!src) {
      setState("unavailable");
      return;
    }
    // Known to be served: the frame is already loading; the probe runs alongside it.
    if (isEmbeddedBundleVerified(src)) setState("ready");
    let cancelled = false;
    // A missing bundle is a visible release failure; never silently substitute
    // the former partial editor for the complete Canvas workspace.
    void verifyEmbeddedBundle(src).then((ok) => {
      if (!cancelled) setState(ok ? "ready" : "unavailable");
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const acceptEpoch = (epoch: unknown): epoch is number => {
      if (
        !Number.isSafeInteger(epoch) ||
        (epoch as number) < 1 ||
        (epoch as number) < selectionEpoch.current
      )
        return false;
      if (selectionEpoch.current >= 1 && (epoch as number) > selectionEpoch.current) {
        documentGeneration.current += 1;
        documentChanged.current = true;
        importControllers.current.forEach((controller) => controller.abort());
        pendingImport.current?.resolve({ ok: false, errorCode: "canvas_document_changed" });
        pendingFlush.current?.resolve(false);
        pendingContext.current?.resolve(null);
        setImageImportError(
          m(msg("The canvas document changed. Go back to the chat and reopen it.")),
        );
        importStateCallback.current?.("failed");
      }
      if ((epoch as number) > selectionEpoch.current) {
        selectionEpoch.current = epoch as number;
        selectionSequence.current = 0;
      }
      return true;
    };
    const receive = (event: MessageEvent) => {
      if (
        !src ||
        currentFrameKey.current !== frameKey ||
        event.source !== frame.current?.contentWindow ||
        event.origin !== new URL(src).origin
      )
        return;
      if (!boundaryIsCurrentRef.current()) return;
      if (
        event.data?.type === "moss-canvas-bootstrap-error" &&
        event.data.version === 1 &&
        typeof event.data.code === "string"
      ) {
        if (
          event.data.code === "account_transition_in_progress" &&
          transitionRetryCount.current < 3
        ) {
          transitionRetryCount.current += 1;
          setReadyFrameKey(null);
          setBootstrappedFrameKey(null);
          if (transitionRetryTimer.current !== null) clearTimeout(transitionRetryTimer.current);
          transitionRetryTimer.current = setTimeout(() => {
            transitionRetryTimer.current = null;
            setReloadNonce((current) => current + 1);
          }, 400 * transitionRetryCount.current);
          return;
        }
        setBootstrapError(event.data.code);
        if (event.data.code === "authentication_required") setSignedOutKey(frameKey);
        setReadyFrameKey(null);
        setBootstrappedFrameKey(null);
        return;
      }
      if (
        event.data?.type === "moss-canvas-ready" &&
        event.data.version === 1 &&
        event.data.threadId === resolvedThread
      ) {
        if (!acceptEpoch(event.data.documentEpoch)) return;
        transitionRetryCount.current = 0;
        setReadyFrameKey(frameKey);
        return;
      }
      if (
        event.data?.type === "moss-canvas-open-assets-result" &&
        event.data.version === 1 &&
        event.data.requestId === pendingImport.current?.id &&
        event.data.threadId === resolvedThread
      ) {
        const epoch = event.data.documentEpoch;
        if (!Number.isSafeInteger(epoch) || epoch < 1) return;
        if (epoch > selectionEpoch.current) {
          acceptEpoch(epoch);
          return;
        }
        pendingImport.current?.resolve({
          ok: event.data.ok === true,
          ...(typeof event.data.errorCode === "string" ? { errorCode: event.data.errorCode } : {}),
          documentEpoch: epoch,
        });
        return;
      }
      if (resolvedThread) {
        const selection = parseMossCanvasSelection(event.data, resolvedThread);
        if (
          selection &&
          (selection.documentEpoch > selectionEpoch.current ||
            (selection.documentEpoch === selectionEpoch.current &&
              selection.sequence > selectionSequence.current))
        ) {
          if (!acceptEpoch(selection.documentEpoch)) return;
          selectionSequence.current = selection.sequence;
          latestSelection.current = selection;
          if (
            pendingContext.current &&
            (pendingContext.current.epoch !== selection.documentEpoch ||
              pendingContext.current.sequence !== selection.sequence)
          )
            pendingContext.current.resolve(null);
          if (binding.current) selectionCallback.current?.(selection, binding.current);
          return;
        }
      }
      if (event.data?.type === "moss-canvas-image-open" && resolvedThread) {
        const open = parseMossCanvasImageOpen(event.data, resolvedThread);
        if (open && binding.current && acceptEpoch(open.documentEpoch))
          imageOpenCallback.current?.(open, binding.current);
        return;
      }
      if (event.data?.type === "moss-canvas-cover" && event.data.version === 1) {
        const currentBoardScope = boardScopeRef.current;
        const dataUrl: unknown = event.data.dataUrl;
        if (
          currentBoardScope &&
          event.data.boardScope?.pageId === currentBoardScope.pageId &&
          event.data.boardScope?.canvasProjectKey === currentBoardScope.canvasProjectKey &&
          typeof dataUrl === "string" &&
          dataUrl.startsWith("data:image/jpeg;base64,") &&
          dataUrl.length <= 600_000
        ) {
          coverCallback.current?.(dataUrl);
        }
        return;
      }
      if (event.data?.type === "moss-canvas-ask-dock" && event.data.version === 1) {
        if (resolvedThread && event.data.threadId !== resolvedThread) return;
        const currentBoardScope = boardScopeRef.current;
        if (
          !resolvedThread &&
          currentBoardScope &&
          (event.data.boardScope?.pageId !== currentBoardScope.pageId ||
            event.data.boardScope?.canvasProjectKey !== currentBoardScope.canvasProjectKey)
        ) {
          return;
        }
        const rawIds: unknown[] = Array.isArray(event.data.selectedShapeIds)
          ? (event.data.selectedShapeIds as unknown[])
          : [];
        const selectedShapeIds = rawIds
          .filter((id: unknown): id is string => typeof id === "string" && id.length <= 128)
          .slice(0, 64);
        const prompt =
          typeof event.data.prompt === "string" ? event.data.prompt.slice(0, 4000) : undefined;
        const selectionText =
          typeof event.data.selectionText === "string"
            ? event.data.selectionText.slice(0, 4000)
            : undefined;
        const origin =
          event.data.origin === "selection" ||
          event.data.origin === "comment" ||
          event.data.origin === "toolbar"
            ? (event.data.origin as "toolbar" | "selection" | "comment")
            : undefined;
        askDockCallback.current?.({
          ...(prompt ? { prompt } : {}),
          ...(selectedShapeIds.length ? { selectedShapeIds } : {}),
          ...(selectionText ? { selectionText } : {}),
          ...(origin ? { origin } : {}),
        });
        return;
      }
      if (event.data?.type === "moss-canvas-design-ready" && event.data.version === 1) {
        setDesignBridgeReadyKey(frameKey);
        return;
      }
      if (
        event.data?.type === "moss-canvas-design-changed" &&
        event.data.version === 1 &&
        event.data.canvas &&
        typeof event.data.canvas === "object"
      ) {
        designChangeCallback.current?.(event.data.canvas);
        return;
      }
      if (event.data?.type === "moss-canvas-design-play" && event.data.version === 1) {
        designPlayCallback.current?.({
          ...(typeof event.data.shapeId === "string" ? { shapeId: event.data.shapeId } : {}),
          ...(typeof event.data.boardId === "string" ? { boardId: event.data.boardId } : {}),
        });
        return;
      }
      if (event.data?.type === "moss-canvas-bootstrap-ready") {
        setBootstrappedFrameKey(frameKey);
        frame.current?.contentWindow?.postMessage(
          {
            type: "moss-canvas-bootstrap",
            token: connection?.token ?? "",
            capabilities: hostCapabilitiesRef.current,
          },
          new URL(src).origin,
        );
        return;
      }
      if (event.data?.type === "moss-canvas-media-import-status") {
        setImageImportError(
          event.data.status === "ready"
            ? ""
            : m(
                msg(
                  "The image hasn't been imported into the canvas. Check your account and the current chat folder.",
                ),
              ),
        );
        return;
      }
      if (
        event.data?.type === "moss-canvas-compose-context-result" &&
        event.data.version === 1 &&
        event.data.threadId === resolvedThread &&
        event.data.requestId === pendingContext.current?.id
      ) {
        const expected = pendingContext.current;
        const context = resolvedThread
          ? parseMossCanvasComposeContext(event.data, resolvedThread)
          : null;
        if (event.data.ok !== true && event.data.errorCode === "canvas_context_truncated") {
          setContextError(
            m(
              msg(
                "Too many annotations or comments selected. Narrow the selection and send again.",
              ),
            ),
          );
        }
        expected?.resolve(
          context &&
            context.documentEpoch === expected.epoch &&
            context.selectionSequence === expected.sequence
            ? context
            : null,
        );
        return;
      }
      if (
        event.data?.type === "moss-canvas-ops-applied" &&
        event.data.version === 1 &&
        event.data.threadId === resolvedThread &&
        typeof event.data.requestId === "string"
      ) {
        const settle = pendingOps.current.get(event.data.requestId);
        pendingOps.current.delete(event.data.requestId);
        const data = event.data as Record<string, unknown>;
        settle?.({
          ok: data.ok === true,
          ...(typeof data.errorCode === "string" ? { errorCode: data.errorCode } : {}),
          ...(data.created && typeof data.created === "object"
            ? { created: data.created as Record<string, string> }
            : {}),
          ...(typeof data.deletedCount === "number" ? { deletedCount: data.deletedCount } : {}),
          ...(Array.isArray(data.shapes) ? { shapes: data.shapes } : {}),
          truncated: data.truncated === true,
          ...(typeof data.saved === "boolean" ? { saved: data.saved } : {}),
        });
        return;
      }
      if (
        event.data?.type === "moss-canvas-flushed" &&
        event.data.requestId === pendingFlush.current?.id
      ) {
        pendingFlush.current?.resolve(event.data.ok === true);
        return;
      }
      if (event.data?.type !== "moss-canvas-navigation") return;
      const destination = event.data.destination;
      if (!["account", "skills", "plugins", "close"].includes(destination)) return;
      const requestVersion = ++navigationVersion.current;
      const generation = documentGeneration.current;
      void flushLatest
        .current()
        .then(async (saved) => {
          if (
            !saved ||
            !boundaryIsCurrentRef.current() ||
            currentFrameKey.current !== frameKey ||
            generation !== documentGeneration.current ||
            requestVersion !== navigationVersion.current
          )
            return;
          if (destination === "account") {
            openSettingsDialog({ section: "usage" });
          } else if (destination === "skills" || destination === "plugins") {
            await navigate({ to: destination === "skills" ? "/skills" : "/plugins" });
          }
          if (
            !boundaryIsCurrentRef.current() ||
            currentFrameKey.current !== frameKey ||
            generation !== documentGeneration.current ||
            requestVersion !== navigationVersion.current
          )
            return;
          if (destination === "account") useRailShellStore.getState().selectRouteItem("settings");
          else if (destination === "skills" || destination === "plugins")
            useRailShellStore.getState().selectRouteItem("skills");
          closeCallback.current();
        })
        .catch(() => {
          if (boundaryIsCurrentRef.current() && requestVersion === navigationVersion.current)
            setSaveError(
              m(
                msg(
                  "The page couldn't be opened. Your canvas and draft are kept. Try again later.",
                ),
              ),
            );
        });
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [src, frameKey, connection, navigate, resolvedThread]);

  // A frame mounted for this conversation counts as an editor for agent edits; while an agent's
  // edit is being written to storage, a new frame waits so it loads the board with that edit.
  useEffect(
    () => (resolvedThread ? noteMossCanvasMounted(resolvedThread) : undefined),
    [resolvedThread],
  );
  const loadHeld = useSyncExternalStore(
    subscribeMossCanvasLoadHolds,
    () => (resolvedThread ? isMossCanvasLoadHeld(resolvedThread) : false),
    () => false,
  );
  // While this conversation's editor is ready, an agent's edit (moss_canvas_mutate) is applied in
  // it, so it appears without a reload and nothing the person drew is overwritten.
  useEffect(() => {
    if (readyFrameKey !== frameKey || !resolvedThread || !src) return;
    const origin = new URL(src).origin;
    const pending = pendingOps.current;
    const unregister = registerMossCanvasLiveEditor(resolvedThread, {
      apply: (requestId, ops) =>
        new Promise<MossCanvasLiveEditResult>((resolve) => {
          const target = frame.current?.contentWindow;
          if (!target || currentFrameKey.current !== frameKey || !boundary.isCurrent()) {
            resolve({ ok: false, errorCode: "canvas_open_required" });
            return;
          }
          const timer = setTimeout(() => {
            pending.delete(requestId);
            resolve({ ok: false, errorCode: "canvas_busy" });
          }, 25_000);
          pending.set(requestId, (result) => {
            clearTimeout(timer);
            resolve(result);
          });
          target.postMessage(
            { type: "moss-canvas-apply-ops", version: 1, threadId: resolvedThread, requestId, ops },
            origin,
          );
        }),
    });
    return () => {
      unregister();
      for (const settle of pending.values()) settle({ ok: false, errorCode: "canvas_busy" });
      pending.clear();
    };
  }, [readyFrameKey, frameKey, resolvedThread, src, boundary.isCurrent]);

  const requestFlush = useCallback((): Promise<boolean> => {
    if (leaving.current) return leaving.current;
    if (!src || !frame.current?.contentWindow) return Promise.resolve(true);
    if (
      stateRef.current !== "ready" ||
      bootstrapErrorRef.current !== null ||
      signedOutRef.current
    ) {
      return Promise.resolve(true);
    }
    const handshakeComplete = resolvedThread
      ? readyFrameKeyRef.current === frameKey
      : bootstrappedFrameKeyRef.current === frameKey;
    if (!handshakeComplete) {
      return Promise.resolve(true);
    }
    const generation = documentGeneration.current;
    const current = () =>
      currentFrameKey.current === frameKey &&
      generation === documentGeneration.current &&
      boundary.isCurrent();
    setClosing(true);
    setSaveError("");
    const saved = (async () => {
      // Imports mutate the document; save only after the latest import sequence
      // settles so closing cannot drop a batch that is already being acknowledged.
      let work: Promise<void>;
      do {
        work = importWork.current;
        await work;
      } while (work !== importWork.current);
      if (!current()) return false;
      const target = frame.current?.contentWindow;
      if (!target) return false;
      const id = crypto.randomUUID();
      const flushTimeoutMs = resolvedThread
        ? CANVAS_FLUSH_TIMEOUT_MS
        : STANDALONE_BOARD_FLUSH_TIMEOUT_MS;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => finish(false), flushTimeoutMs);
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          if (pendingFlush.current?.id === id) pendingFlush.current = null;
          resolve(ok);
        };
        pendingFlush.current = { id, resolve: finish };
        try {
          target.postMessage({ type: "moss-canvas-flush", requestId: id }, new URL(src).origin);
        } catch {
          finish(false);
        }
      });
    })();
    const flight = saved
      .catch(() => false)
      .then((ok) => {
        if (!current()) return false;
        setClosing(false);
        if (!ok) setSaveError(gt("The canvas hasn't finished saving. Try closing it again later."));
        return ok;
      })
      .finally(() => {
        if (leaving.current === flight) leaving.current = null;
      });
    leaving.current = flight;
    return flight;
  }, [src, frameKey, boundary.isCurrent, resolvedThread]);
  flushLatest.current = requestFlush;

  const readComposeContext = useCallback<MossCanvasComposeContextReader>(() => {
    if (contextFlight.current) return contextFlight.current;
    const generation = documentGeneration.current;
    const current = () =>
      currentFrameKey.current === frameKey &&
      generation === documentGeneration.current &&
      boundary.isCurrent() &&
      !documentChanged.current;
    setContextError("");
    const work = (async () => {
      if (!(await requestFlush()) || !current() || !resolvedThread || !src) return null;
      const target = frame.current?.contentWindow;
      const lease = binding.current;
      const epoch = selectionEpoch.current;
      const sequence = selectionSequence.current;
      const selectedItems = latestSelection.current?.items;
      if (!target || !lease || !selectedItems || epoch < 1 || sequence < 1) return null;
      const requestId = crypto.randomUUID();
      const context = await new Promise<MossCanvasComposeContext | null>((resolve) => {
        const timer = setTimeout(() => finish(null), 10_000);
        const finish = (value: MossCanvasComposeContext | null) => {
          clearTimeout(timer);
          if (pendingContext.current?.id === requestId) pendingContext.current = null;
          resolve(value);
        };
        pendingContext.current = { id: requestId, epoch, sequence, resolve: finish };
        try {
          target.postMessage(
            {
              type: "moss-canvas-compose-context",
              version: 1,
              threadId: resolvedThread,
              requestId,
              expectedDocumentEpoch: epoch,
              expectedSelectionSequence: sequence,
            },
            new URL(src).origin,
          );
        } catch {
          finish(null);
        }
      });
      if (context?.items.some((item) => item.context?.truncated) && current()) {
        setContextError(
          gt("Too many annotations or comments selected. Narrow the selection and send again."),
        );
        return null;
      }
      if (
        !context ||
        !current() ||
        selectionEpoch.current !== epoch ||
        selectionSequence.current !== sequence ||
        context.items.length !== selectedItems.length ||
        context.items.some(
          (item, index) =>
            item.shapeId !== selectedItems[index]?.shapeId ||
            item.assetId !== selectedItems[index]?.assetId,
        )
      )
        return null;
      return { context, binding: lease };
    })();
    const flight = work
      .catch(() => null)
      .then((result) => {
        if (!result && current())
          setContextError(
            (existing) =>
              existing ||
              gt(
                "Canvas hasn't confirmed the images or annotations. Check the selection, then send.",
              ),
          );
        return result;
      })
      .finally(() => {
        if (contextFlight.current === flight) contextFlight.current = null;
      });
    contextFlight.current = flight;
    return flight;
  }, [frameKey, boundary.isCurrent, requestFlush, resolvedThread, src]);

  useEffect(() => {
    onComposeContextChange?.(readComposeContext);
    return () => onComposeContextChange?.(null);
  }, [onComposeContextChange, readComposeContext]);

  useEffect(() => {
    onLeaveGuardChange?.(requestFlush);
    return () => onLeaveGuardChange?.(null);
  }, [onLeaveGuardChange, requestFlush]);
  // Reuse the editor's router guard for navigation outside this destination.
  // Browser shutdown cannot await an RPC; Canvas retains its normal autosave.
  useBlocker({ shouldBlockFn: async () => !(await requestFlush()), enableBeforeUnload: false });

  const close = async () => {
    const requestVersion = ++navigationVersion.current;
    if (
      (await requestFlush()) &&
      currentFrameKey.current === frameKey &&
      boundary.isCurrent() &&
      requestVersion === navigationVersion.current
    )
      onClose();
  };

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      {!embedded && (
        <div
          className={cn(
            "flex h-11 shrink-0 items-center justify-between border-b border-border/60 px-4",
            desktopTopBarWindowControlsGutterClassName,
          )}
        >
          <div className="text-ui-sm font-medium text-foreground">
            <T>Canvas</T>
          </div>
          <button
            type="button"
            aria-label={gt("Close canvas")}
            onClick={() => void close()}
            disabled={closing}
            className="no-drag rounded-control px-2 py-1 text-ui-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {closing ? gt("Saving…") : gt("Close")}
          </button>
        </div>
      )}
      {saveError ? (
        <p role="alert" className="px-4 py-2 text-ui-sm text-destructive">
          {saveError}
        </p>
      ) : null}
      {imageImportError ? (
        <p role="alert" className="px-4 py-2 text-ui-sm text-destructive">
          {imageImportError}
        </p>
      ) : null}
      {contextError ? (
        <p role="alert" className="px-4 py-2 text-ui-sm text-destructive">
          {contextError}
        </p>
      ) : null}
      {historyWarning ? (
        <p role="status" className="px-4 py-2 text-ui-sm text-muted-foreground">
          {historyWarning}
        </p>
      ) : null}
      <div className="relative min-h-0 min-w-0 flex-1">
        {preparationError ? (
          <p role="alert" className="px-4 py-2 text-ui-sm text-destructive">
            {preparationError}
          </p>
        ) : !prepared ? (
          <div className="flex h-full items-center justify-center text-ui-sm text-muted-foreground">
            <T>Loading canvas…</T>
          </div>
        ) : signedOut ? (
          <div
            data-moss-canvas-signed-out
            className="flex h-full flex-col items-center justify-center gap-3 text-ui-sm text-muted-foreground"
          >
            <p>{MOSS_CANVAS_SIGN_IN_MESSAGE}</p>
            <Button size="sm" onClick={() => void navigate({ to: "/account" })}>
              <T>Sign in to Moss</T>
            </Button>
          </div>
        ) : bootstrapError ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-ui-sm text-muted-foreground">
            <p>
              {bootstrapError === "authentication_required" ||
              bootstrapError === "account_recovery_required"
                ? gt("Moss sign-in wasn't restored")
                : gt("Canvas failed to start")}
            </p>
            <Button
              size="sm"
              onClick={() => {
                if (
                  bootstrapError === "authentication_required" ||
                  bootstrapError === "account_recovery_required"
                ) {
                  void navigate({ to: "/account" });
                } else {
                  window.location.reload();
                }
              }}
            >
              {bootstrapError === "authentication_required" ||
              bootstrapError === "account_recovery_required"
                ? gt("Sign in to Moss")
                : gt("Reopen canvas")}
            </Button>
          </div>
        ) : state === "ready" && src && !loadHeld && !boundary.transitioning ? (
          <>
            <iframe
              key={frameKey}
              ref={frame}
              src={src}
              onLoad={() => {
                if (!boundaryIsCurrentRef.current() || currentFrameKey.current !== frameKey) return;
                frame.current?.contentWindow?.postMessage(
                  {
                    type: "moss-canvas-bootstrap",
                    token: connection?.token ?? "",
                    capabilities: hostCapabilities,
                  },
                  new URL(src).origin,
                );
                // Standalone boards have no conversation thread, so their
                // Canvas intentionally does not send the conversation ready
                // handshake. The iframe load is the ready signal for this
                // project-backed surface.
                if (!resolvedThread) setReadyFrameKey(frameKey);
              }}
              title={gt("Moss Canvas")}
              className="absolute inset-0 h-full w-full border-0 bg-white"
              allow="clipboard-read; clipboard-write"
            />
            {readyFrameKey !== frameKey && (
              <div
                role="status"
                className="absolute inset-0 z-10 flex items-center justify-center bg-background text-ui-sm text-muted-foreground"
              >
                <T>Loading canvas…</T>
              </div>
            )}
          </>
        ) : state === "unavailable" ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-ui-sm text-muted-foreground">
            <p>
              <T>Canvas workspace is unavailable</T>
            </p>
            <p className="max-w-md text-center text-ui-xs">
              <T>Reopen the canvas. If the problem continues, update Moss.</T>
            </p>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-ui-sm text-muted-foreground">
            <T>Loading canvas…</T>
          </div>
        )}
      </div>
    </div>
  );
}
