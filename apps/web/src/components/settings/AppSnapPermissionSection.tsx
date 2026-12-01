// FILE: AppSnapPermissionSection.tsx
// Purpose: The single macOS permission checklist — per-pane Grant buttons that deep-link
//          System Settings, run the floating GrantCoach, and poll until the grant lands. Shared
//          by AppSnap (Input Monitoring + Screen Recording) and Computer control
//          (Accessibility + Screen Recording + Input Monitoring).
// Layer: Settings UI component

import {
  type DesktopAppSnapPermission,
  type DesktopAppSnapPermissionKind,
  type DesktopAppSnapSettingsPane,
  type DesktopAppSnapState,
} from "@moss/contracts";
import { useEffect, useRef } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import { SettingsRow, SettingsSection } from "./SettingsPanelPrimitives";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface AppSnapPermissionPaneDescriptor {
  readonly pane: DesktopAppSnapSettingsPane;
  readonly title: string;
}

/** The AppSnap panel's rows: the legacy pair the feature itself needs. */
export const APP_SNAP_PERMISSION_PANES: readonly AppSnapPermissionPaneDescriptor[] = [
  { pane: "input-monitoring", title: m(msg("Input Monitoring")) },
  { pane: "screen-recording", title: m(msg("Screen Recording")) },
];

/**
 * Computer also needs Input Monitoring for Escape and human takeover. This
 * grant does not enable AppSnap's shortcut. The matching kind list lives in
 * `@moss/shared/computerGrants`.
 */
export const COMPUTER_PERMISSION_PANES: readonly AppSnapPermissionPaneDescriptor[] = [
  { pane: "accessibility", title: m(msg("Accessibility")) },
  { pane: "screen-recording", title: m(msg("Screen Recording")) },
  { pane: "input-monitoring", title: m(msg("Input Monitoring")) },
];

const PANE_LABELS: Record<DesktopAppSnapSettingsPane, string> = {
  accessibility: "Accessibility",
  "input-monitoring": "Input Monitoring",
  "screen-recording": "Screen Recording",
};

export function appSnapPanePermission(
  state: DesktopAppSnapState,
  pane: DesktopAppSnapSettingsPane,
): DesktopAppSnapPermission {
  if (pane === "input-monitoring") return state.inputMonitoringPermission;
  if (pane === "accessibility") return state.accessibilityPermission ?? "unknown";
  return state.screenRecordingPermission;
}

/**
 * Keeps the parent-owned guide state honest while the settings surface lives:
 * a native "granted" refreshes the permission snapshot; a dismissed coach
 * ("closed") clears the remembered pane so it cannot resurrect on the next
 * mount. Panels call this at panel level — hooks above an `if (!active)
 * return null` stay mounted while the surface is hidden, which is exactly
 * when the coach can still report a dismissal.
 */
export function useAppSnapPermissionGuideBridge({
  permissionKinds,
  onStateChange,
  onGuidePaneChange,
}: {
  readonly permissionKinds?: readonly DesktopAppSnapPermissionKind[];
  readonly onStateChange: (state: DesktopAppSnapState) => void;
  readonly onGuidePaneChange: (pane: DesktopAppSnapSettingsPane | null) => void;
}): void {
  const onStateChangeRef = useRef(onStateChange);
  const onGuidePaneChangeRef = useRef(onGuidePaneChange);
  const permissionKindsRef = useRef(permissionKinds);
  onStateChangeRef.current = onStateChange;
  onGuidePaneChangeRef.current = onGuidePaneChange;
  permissionKindsRef.current = permissionKinds;

  useEffect(() => {
    const bridge = window.desktopBridge?.appSnap;
    if (!bridge) return;
    let disposed = false;
    const unsubscribe = bridge.onPermissionGuideState((guideState) => {
      if (disposed) return;
      if (guideState === "granted") {
        // Refresh the real permission state so the success effect can close the
        // guide and show the "Permission granted" toast.
        void bridge
          .getState(permissionKindsRef.current)
          .then((next) => {
            if (!disposed) onStateChangeRef.current(next);
          })
          .catch(() => undefined);
      } else if (guideState === "closed") {
        // The coach was dismissed (e.g., Escape). Close the matching inline
        // guide. The manager only forwards events from the active guide, so a
        // stale 'closed' from a replaced guide cannot close a newer pane.
        onGuidePaneChangeRef.current(null);
      }
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);
}

/**
 * One row per pane: Granted, or a Grant button that opens the System Settings
 * pane and the floating coach, then watches until the grant lands. The parent
 * owns the AppSnap state (it may drive other UI off it); this section owns the
 * open guide and the floating coach sync. `permissionKinds` scopes every helper
 * call — undefined means the helper's legacy pair. The parent must also mount
 * `useAppSnapPermissionGuideBridge` at panel level: this section unmounts with
 * the surface, but the native coach can still report while it is hidden.
 */
export function AppSnapPermissionSection({
  panes,
  permissionKinds,
  feature,
  state,
  onStateChange,
  guidePane,
  onGuidePaneChange,
}: {
  readonly panes: readonly AppSnapPermissionPaneDescriptor[];
  readonly permissionKinds?: readonly DesktopAppSnapPermissionKind[];
  /** Feature name used in the granted toast, e.g. "AppSnap" or "Computer control". */
  readonly feature: string;
  readonly state: DesktopAppSnapState;
  readonly onStateChange: (state: DesktopAppSnapState) => void;
  readonly guidePane: DesktopAppSnapSettingsPane | null;
  readonly onGuidePaneChange: (pane: DesktopAppSnapSettingsPane | null) => void;
}) {
  const gt = useGT();

  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  // macOS fires no event when a TCC permission changes, so an open guide polls
  // the helper's preflight until the grant shows up (or the user restarts).
  useEffect(() => {
    if (!guidePane) return;
    const bridge = window.desktopBridge?.appSnap;
    if (!bridge) return;
    let disposed = false;
    const poll = () => {
      void bridge
        .getState(permissionKinds)
        .then((next) => {
          if (!disposed) onStateChangeRef.current(next);
        })
        .catch(() => undefined);
    };
    poll();
    const interval = setInterval(poll, 2_000);
    return () => {
      disposed = true;
      clearInterval(interval);
    };
  }, [guidePane, permissionKinds]);

  // The floating drag-in coach lives for exactly as long as the open guide.
  // Only hide what this surface showed: mounting with no guide must not close a
  // coach a startPermissionSetup session is still driving. Unmounting with a
  // shown guide hides it, so navigating away cannot strand the coach on screen;
  // pressing Grant again re-shows it.
  const shownGuidePaneRef = useRef<DesktopAppSnapSettingsPane | null>(null);
  useEffect(() => {
    const bridge = window.desktopBridge?.appSnap;
    if (!bridge) return;
    if (guidePane) {
      shownGuidePaneRef.current = guidePane;
      void bridge.showPermissionGuide(guidePane).catch(() => undefined);
    } else if (shownGuidePaneRef.current) {
      shownGuidePaneRef.current = null;
      void bridge.hidePermissionGuide?.();
    }
    return () => {
      if (shownGuidePaneRef.current) {
        shownGuidePaneRef.current = null;
        void window.desktopBridge?.appSnap?.hidePermissionGuide?.();
      }
    };
  }, [guidePane]);

  useEffect(() => {
    if (!guidePane) return;
    if (appSnapPanePermission(state, guidePane) !== "granted") return;
    const paneLabel = PANE_LABELS[guidePane];
    onGuidePaneChange(null);
    toastManager.add({
      type: "success",
      title: gt("Permission granted"),
      description: gt("{paneLabel} is ready for {feature}.", { paneLabel, feature }),
    });
  }, [guidePane, state, feature, onGuidePaneChange, gt]);

  return (
    <SettingsSection title={gt("macOS permissions")}>
      {panes.map(({ pane, title }) => {
        const granted = appSnapPanePermission(state, pane) === "granted";
        return (
          <SettingsRow
            key={pane}
            title={title}
            control={
              granted ? (
                <span className="text-ui-sm text-muted-foreground">
                  <T>Granted</T>
                </span>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    onGuidePaneChange(pane);
                    void window.desktopBridge?.appSnap
                      ?.openPermissionSettings(pane)
                      .catch(() => undefined);
                  }}
                >
                  {guidePane === pane ? <Spinner className="size-3" /> : null}
                  <T>Grant</T>
                </Button>
              )
            }
          />
        );
      })}
    </SettingsSection>
  );
}
