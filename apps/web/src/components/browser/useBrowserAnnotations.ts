// FILE: useBrowserAnnotations.ts
// Purpose: Owns the continuous desktop annotation session and marker projection lifecycle.
// Layer: BrowserPanel hook

import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  BrowserAnnotationEvent,
  BrowserAnnotationMethods,
  BrowserAnnotationSession,
  ThreadId,
} from "@moss/contracts";

import type { BrowserAnnotationDraft } from "../../lib/browserAnnotations";
import {
  browserAnnotationDraftFromCommittedEvent,
  browserAnnotationMarkers,
  browserAnnotationTheme,
  formatBrowserAnnotationActionError,
  isBrowserAnnotationEventInScope,
} from "../BrowserPanel.logic";

interface PendingBrowserAnnotationSession {
  readonly requestId: number;
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly session: BrowserAnnotationSession | null;
}

const ANNOTATION_START_VISIBILITY_RETRIES = 4;
export interface BrowserAnnotationsController {
  readonly active: boolean;
  readonly starting: boolean;
  readonly toggle: () => void;
}

interface UseBrowserAnnotationsInput {
  readonly methods: BrowserAnnotationMethods | undefined;
  readonly threadId: ThreadId;
  readonly activeTabId: string | null;
  readonly browserStateVersion: number;
  readonly enabled: boolean;
  readonly annotations: readonly BrowserAnnotationDraft[];
  readonly addAnnotation: (
    threadId: ThreadId,
    annotation: Omit<BrowserAnnotationDraft, "ordinal">,
  ) => boolean;
  readonly onError: (message: string | null) => void;
  /** An element was picked and added to the composer (its box lets the panel shoot it). */
  readonly onPicked?: (event: Extract<BrowserAnnotationEvent, { kind: "committed" }>) => void;
}

// Main survives renderer reloads, so a module-local 1,2,3 counter could move
// backwards and leave stale badges projected after the web shell reloads.
let nextProjectionVersion = Date.now() * 1_000;

function nextBrowserAnnotationProjectionVersion(): number {
  nextProjectionVersion = Math.max(nextProjectionVersion + 1, Date.now() * 1_000);
  return nextProjectionVersion;
}

function sessionFromStartedEvent(
  event: Extract<BrowserAnnotationEvent, { kind: "started" }>,
): BrowserAnnotationSession {
  return {
    sessionId: event.sessionId,
    threadId: event.threadId,
    tabId: event.tabId,
    document: event.document,
    source: event.source,
  };
}

export function useBrowserAnnotations({
  methods,
  threadId,
  activeTabId,
  browserStateVersion,
  enabled,
  annotations,
  addAnnotation,
  onError,
  onPicked,
}: UseBrowserAnnotationsInput): BrowserAnnotationsController {
  const [phase, setPhase] = useState<"idle" | "starting" | "active">("idle");
  const [documentRevision, setDocumentRevision] = useState(0);
  const pendingRef = useRef<PendingBrowserAnnotationSession | null>(null);
  const requestIdRef = useRef(0);
  const currentScopeRef = useRef({ threadId, activeTabId, enabled, methods });
  currentScopeRef.current = { threadId, activeTabId, enabled, methods };
  const onPickedRef = useRef(onPicked);
  onPickedRef.current = onPicked;

  const clearLocalSession = useCallback(() => {
    requestIdRef.current += 1;
    pendingRef.current = null;
    setPhase("idle");
  }, []);

  const cancelPendingSession = useCallback(
    (surfaceError: boolean) => {
      const pending = pendingRef.current;
      clearLocalSession();
      if (!methods || !pending) {
        return;
      }
      void methods
        .cancel({ threadId: pending.threadId, tabId: pending.tabId })
        .catch((error: unknown) => {
          if (surfaceError) {
            onError(formatBrowserAnnotationActionError(error, "cancel"));
          }
        });
    },
    [clearLocalSession, methods, onError],
  );

  const toggle = useCallback(() => {
    if (pendingRef.current) {
      cancelPendingSession(true);
      return;
    }
    if (!methods || !enabled || !activeTabId) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    pendingRef.current = {
      requestId,
      threadId,
      tabId: activeTabId,
      session: null,
    };
    setPhase("starting");
    onError(null);

    // The page's native view takes a frame or two to come back after something covered
    // it (the drawing still, a menu, the dock opening): main then answers "not visible".
    // Ask again briefly before treating that as a real failure.
    const tabId = activeTabId;
    const startSession = async () => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await methods.start({
            threadId,
            tabId,
            theme: browserAnnotationTheme(document.documentElement),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "";
          if (
            attempt >= ANNOTATION_START_VISIBILITY_RETRIES ||
            !/not (?:currently )?visible/i.test(message) ||
            pendingRef.current?.requestId !== requestId
          ) {
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, 120 * (attempt + 1)));
        }
      }
    };
    void startSession().then(
      (session) => {
        const pending = pendingRef.current;
        const scope = currentScopeRef.current;
        if (
          !pending ||
          pending.requestId !== requestId ||
          pending.threadId !== session.threadId ||
          pending.tabId !== session.tabId ||
          scope.threadId !== session.threadId ||
          scope.activeTabId !== session.tabId ||
          !scope.enabled
        ) {
          void methods.cancel({ threadId: session.threadId, tabId: session.tabId }).catch(() => {});
          return;
        }
        pendingRef.current = { ...pending, session };
        setPhase("active");
      },
      (error: unknown) => {
        if (pendingRef.current?.requestId !== requestId) {
          return;
        }
        clearLocalSession();
        onError(formatBrowserAnnotationActionError(error, "start"));
      },
    );
  }, [activeTabId, cancelPendingSession, clearLocalSession, enabled, methods, onError, threadId]);

  useEffect(() => {
    if (!methods) {
      return;
    }
    const unsubscribe = methods.onEvent((event) => {
      const scope = currentScopeRef.current;
      if (
        !isBrowserAnnotationEventInScope(event, {
          threadId: scope.threadId,
          tabId: scope.activeTabId,
        })
      ) {
        return;
      }

      const pending = pendingRef.current;
      if (event.kind === "started") {
        if (!pending || pending.tabId !== event.tabId || !scope.enabled) {
          return;
        }
        pendingRef.current = { ...pending, session: sessionFromStartedEvent(event) };
        setPhase("active");
        return;
      }

      if (event.kind === "committed") {
        if (
          !pending?.session ||
          !isBrowserAnnotationEventInScope(event, {
            threadId: scope.threadId,
            tabId: scope.activeTabId,
            sessionId: pending.session.sessionId,
            documentToken: pending.session.document.token,
          })
        ) {
          return;
        }
        const added = addAnnotation(
          scope.threadId,
          browserAnnotationDraftFromCommittedEvent(event),
        );
        if (!added) {
          cancelPendingSession(false);
          onError(m(msg("This draft can't accept another browser annotation.")));
        } else {
          onError(null);
          onPickedRef.current?.(event);
        }
        return;
      }

      if (event.kind === "cancelled") {
        if (
          pending &&
          (event.sessionId === null ||
            (pending.session !== null && event.sessionId === pending.session.sessionId))
        ) {
          clearLocalSession();
        }
        return;
      }

      if (event.kind === "document-changed") {
        if (pending?.session && event.document.token !== pending.session.document.token) {
          clearLocalSession();
        }
        setDocumentRevision((revision) => revision + 1);
      }
    });
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, [addAnnotation, cancelPendingSession, clearLocalSession, methods, onError]);

  useEffect(() => {
    const pending = pendingRef.current;
    if (
      !pending ||
      (enabled && methods && threadId === pending.threadId && activeTabId === pending.tabId)
    ) {
      return;
    }
    cancelPendingSession(false);
  }, [activeTabId, cancelPendingSession, enabled, methods, threadId]);

  useEffect(() => {
    if (!methods || !enabled || !activeTabId) {
      return;
    }
    const version = nextBrowserAnnotationProjectionVersion();
    void methods
      .syncMarkers({
        threadId,
        tabId: activeTabId,
        version,
        markers: browserAnnotationMarkers(annotations, activeTabId),
      })
      .catch((error: unknown) => {
        const scope = currentScopeRef.current;
        if (
          scope.enabled &&
          scope.methods === methods &&
          scope.threadId === threadId &&
          scope.activeTabId === activeTabId
        ) {
          onError(formatBrowserAnnotationActionError(error, "sync"));
        }
      });
  }, [
    activeTabId,
    annotations,
    browserStateVersion,
    documentRevision,
    enabled,
    methods,
    onError,
    threadId,
  ]);

  useEffect(
    () => () => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (!methods || !pending) {
        return;
      }
      void methods.cancel({ threadId: pending.threadId, tabId: pending.tabId }).catch(() => {});
    },
    [methods, threadId],
  );

  useEffect(() => {
    if (phase === "idle") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      cancelPendingSession(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [cancelPendingSession, phase]);

  return {
    active: phase !== "idle",
    starting: phase === "starting",
    toggle,
  };
}
