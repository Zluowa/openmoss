// FILE: useAppSnapWindows.ts
// Purpose: Subscribes to AppSnap desktop state and lists capturable windows while a picker is open.
// Layer: Chat composer state
// Depends on: the desktop AppSnap bridge and the shared capture attach helper.

import type { DesktopAppSnapState, DesktopAppSnapWindowEntry, ThreadId } from "@moss/contracts";
import { useEffect, useRef, useState } from "react";

import { attachAppSnapCapture } from "~/appSnapAttach";
import { markAppSnapCaptureArrived } from "~/lib/appSnapArrival";
import { toastManager } from "../ui/toast";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const APP_SNAP_WINDOW_LIST_ATTEMPT_LIMIT = 2;

export function appSnapUnavailableMessage(state: DesktopAppSnapState): string {
  if (!state.enabled || state.status === "disabled") return m(msg("Enable AppSnap in Settings"));
  if (state.status === "permission-required")
    return m(msg("Finish AppSnap permissions in Settings"));
  if (state.status === "starting") return m(msg("AppSnap is starting…"));
  return state.message?.trim() || m(msg("AppSnap is unavailable."));
}

export type AppSnapWindowPicker = {
  /** True when this build can capture windows for the given thread at all. */
  available: boolean;
  /** Null while the list is still loading. */
  windows: DesktopAppSnapWindowEntry[] | null;
  /** Set when listing failed or AppSnap is not ready — render instead of the list. */
  unavailableMessage: string | null;
  busy: boolean;
  captureWindow: (windowId: number) => void;
};

/**
 * Owns the AppSnap listing lifecycle for a picker that is open/closed by the caller.
 * Listing is bounded: a ready state lists once, and a failed list is retried at most
 * once on a later ready state so a broken bridge cannot spin.
 */
export function useAppSnapWindows(input: {
  open: boolean;
  threadId?: ThreadId;
}): AppSnapWindowPicker {
  const gt = useGT();

  const requestIdRef = useRef(0);
  const mountedRef = useRef(false);
  const [windows, setWindows] = useState<DesktopAppSnapWindowEntry[] | null>(null);
  const [state, setState] = useState<DesktopAppSnapState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const bridge = window.desktopBridge?.appSnap;
  const threadId = input.threadId;
  const available = Boolean(threadId && bridge);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!input.open || !bridge) return;

    setWindows(null);
    setError(null);
    setState(null);

    let disposed = false;
    let listedForReadyState = false;
    let windowListAttempts = 0;

    const applyState = (nextState: DesktopAppSnapState) => {
      if (disposed) return;
      setState(nextState);

      if (nextState.status !== "ready") {
        listedForReadyState = false;
        windowListAttempts = 0;
        requestIdRef.current += 1;
        setError(null);
        setWindows([]);
        return;
      }
      if (listedForReadyState || windowListAttempts >= APP_SNAP_WINDOW_LIST_ATTEMPT_LIMIT) {
        return;
      }
      listedForReadyState = true;
      windowListAttempts += 1;

      const requestId = ++requestIdRef.current;
      setError(null);
      setWindows(null);
      if (!bridge.listWindows) {
        setWindows([]);
        return;
      }
      void bridge
        .listWindows()
        .then((listed) => {
          if (!disposed && requestIdRef.current === requestId) {
            setWindows(listed);
          }
        })
        .catch((listError) => {
          if (!disposed && requestIdRef.current === requestId) {
            listedForReadyState = false;
            setError(
              listError instanceof Error ? listError.message : gt("Could not list windows."),
            );
          }
        });
    };

    const unsubscribe = bridge.onState(applyState);
    const requestId = ++requestIdRef.current;
    void bridge
      .getState()
      .then((initialState) => {
        if (!disposed && requestIdRef.current === requestId) applyState(initialState);
      })
      .catch((stateError) => {
        if (!disposed && requestIdRef.current === requestId) {
          setError(
            stateError instanceof Error ? stateError.message : gt("Could not list windows."),
          );
        }
      });

    return () => {
      disposed = true;
      requestIdRef.current += 1;
      unsubscribe();
    };
  }, [bridge, input.open, gt]);

  const captureWindow = (windowId: number) => {
    const activeBridge = window.desktopBridge?.appSnap;
    if (!activeBridge || !activeBridge.captureWindow || !threadId || busy) return;
    setBusy(true);
    void activeBridge
      .captureWindow({ windowId })
      .then(async (capture) => {
        markAppSnapCaptureArrived(capture.id);
        await attachAppSnapCapture(threadId, capture, () =>
          activeBridge.acknowledgeCapture(capture.id),
        );
      })
      .catch((captureError) => {
        toastManager.add({
          type: "error",
          title: gt("AppSnap failed"),
          description:
            captureError instanceof Error
              ? captureError.message
              : gt("Could not capture the window."),
          data: { allowCrossThreadVisibility: true },
        });
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false);
      });
  };

  const unavailableMessage =
    error ?? (state && state.status !== "ready" ? appSnapUnavailableMessage(state) : null);

  return { available, windows, unavailableMessage, busy, captureWindow };
}
