// FILE: DesktopSettingsPanels.tsx
// Purpose: Own settings panels whose behavior depends on browser or desktop-native lifecycles.
// Layer: Settings UI components
// Exports: NotificationsSettingsPanel, AppSnapSettingsPanel, BetaChannelSettingsPanel,
//          UpdatesSettingsSection

import {
  type DesktopAppSnapPlatform,
  type DesktopAppSnapSettingsPane,
  type DesktopAppSnapState,
  type DesktopBetaActionResult,
  type DesktopBetaChannelState,
  type DesktopUpdateState,
  type ResolvedKeybindingsConfig,
} from "@moss/contracts";
import {
  appSnapShortcutStorageKey,
  normalizeAppSnapShortcutForPlatform,
} from "@moss/shared/appSnapShortcut";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import type { AppSettingsBinding } from "~/appSettings";
import { createLatestAppSnapRequestGuard } from "~/appSnap.logic";
import { useRefreshOnWindowReturn } from "~/hooks/useRefreshOnWindowReturn";
import { playAppSnapCaptureSound } from "~/lib/appSnapSound";
import { cn, getNavigatorPlatform, isMacPlatform, isWindowsPlatform } from "~/lib/utils";
import { isElectron } from "~/env";
import {
  buildNotificationSettingsSupportText,
  readBrowserNotificationPermissionState,
  requestBrowserNotificationPermission,
} from "~/notifications/taskCompletion";
import { SETTINGS_CARD_ROW_TITLE_CLASS_NAME } from "~/settingsPanelStyles";
import {
  APP_SNAP_PERMISSION_PANES,
  AppSnapPermissionSection,
  useAppSnapPermissionGuideBridge,
} from "./AppSnapPermissionSection";
import { AppSnapShortcutControl } from "./AppSnapShortcutControl";
import { SettingResetButton } from "./SettingControls";
import { SettingsCard, SettingsRow, SettingsSection } from "./SettingsPanelPrimitives";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { MossLogo } from "~/components/MossLogo";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { serverConfigQueryOptions } from "~/lib/serverReactQuery";
import { DisclosureRegion } from "~/components/ui/DisclosureRegion";
import { APP_VERSION } from "~/branding";
import {
  getDesktopUpdateDownloadPercent,
  resolveDesktopUpdateButtonAction,
} from "~/components/desktopUpdate.logic";
import { useTranslation } from "~/localization";
import { persistAppStateNow } from "~/store";
import { MossReleaseHistory } from "./MossReleaseHistory";
import { useGT, T, Var, msg } from "gt-react";
import { m } from "~/i18n/catalog";

/**
 * A few words under the AppSnap switch, only when the user has something to do:
 * use the desktop app, grant a permission, or fix the error it names. On, off and
 * starting are what the switch already shows.
 */
function appSnapStatusText(state: DesktopAppSnapState | null): string | null {
  if (!window.desktopBridge?.appSnap || state?.supported === false) {
    return m(msg("Works in the Moss desktop app"));
  }
  if (state?.status === "permission-required") return m(msg("Needs your permission"));
  if (state?.status === "error") return state.message?.trim() || m(msg("AppSnap needs attention"));
  return null;
}

function resolveAppSnapPlatform(state: DesktopAppSnapState | null): DesktopAppSnapPlatform {
  if (state?.platform) return state.platform;
  const nav = getNavigatorPlatform();
  if (isWindowsPlatform(nav)) return "windows";
  if (isMacPlatform(nav)) return "macos";
  return "other";
}

const EMPTY_KEYBINDINGS: ResolvedKeybindingsConfig = [];

export function NotificationsSettingsPanel({
  settings,
  defaults,
  updateSettings,
  active,
}: AppSettingsBinding & { readonly active: boolean }) {
  const gt = useGT();

  const [browserNotificationPermission, setBrowserNotificationPermission] = useState(
    readBrowserNotificationPermissionState(),
  );

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      setBrowserNotificationPermission(readBrowserNotificationPermissionState());
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, []);

  async function setSystemNotificationsEnabled(nextEnabled: boolean) {
    if (!nextEnabled) {
      updateSettings({ enableSystemTaskCompletionNotifications: false });
      return;
    }

    if (isElectron) {
      updateSettings({ enableSystemTaskCompletionNotifications: true });
      return;
    }

    const permission = await requestBrowserNotificationPermission();
    setBrowserNotificationPermission(permission);

    if (permission === "granted") {
      updateSettings({ enableSystemTaskCompletionNotifications: true });
      return;
    }

    updateSettings({ enableSystemTaskCompletionNotifications: false });
    toastManager.add({
      type: permission === "denied" ? "warning" : "error",
      title: gt("Desktop notifications unavailable"),
      description: buildNotificationSettingsSupportText(permission),
    });
  }

  async function sendTestNotification() {
    const title = m(msg("Activity notification"));
    const body = "Notification test for chats and terminal agents.";

    if (window.desktopBridge) {
      const shown = await window.desktopBridge.notifications.show({ title, body, silent: false });
      toastManager.add({
        type: shown ? "success" : "warning",
        title: shown ? gt("Test notification sent") : gt("Notifications unavailable"),
        description: shown
          ? gt("Your operating system should show the notification.")
          : gt("Desktop notifications are not supported on this device."),
      });
      return;
    }

    const permission = await requestBrowserNotificationPermission();
    setBrowserNotificationPermission(permission);
    if (permission !== "granted") {
      toastManager.add({
        type: permission === "denied" ? "warning" : "error",
        title: gt("Desktop notifications unavailable"),
        description: buildNotificationSettingsSupportText(permission),
      });
      return;
    }

    const notification = new Notification(title, { body, tag: "moss:test-notification" });
    notification.addEventListener("click", () => {
      window.focus();
    });
    toastManager.add({
      type: "success",
      title: gt("Test notification sent"),
      description: gt("Your browser should show the notification."),
    });
  }

  if (!active) return null;

  return (
    <div className="space-y-6">
      <SettingsSection title={gt("Activity alerts")}>
        <SettingsRow
          title={gt("Activity toasts")}
          resetAction={
            settings.enableTaskCompletionToasts !== defaults.enableTaskCompletionToasts ? (
              <SettingResetButton
                label={gt("activity toasts")}
                onClick={() =>
                  updateSettings({
                    enableTaskCompletionToasts: defaults.enableTaskCompletionToasts,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.enableTaskCompletionToasts}
              onCheckedChange={(checked) =>
                updateSettings({ enableTaskCompletionToasts: Boolean(checked) })
              }
              aria-label={gt("Activity toast notifications")}
            />
          }
        />

        <SettingsRow
          title={gt("Desktop notifications")}
          status={buildNotificationSettingsSupportText(browserNotificationPermission)}
          resetAction={
            settings.enableSystemTaskCompletionNotifications !==
            defaults.enableSystemTaskCompletionNotifications ? (
              <SettingResetButton
                label={gt("desktop notifications")}
                onClick={() =>
                  updateSettings({
                    enableSystemTaskCompletionNotifications:
                      defaults.enableSystemTaskCompletionNotifications,
                  })
                }
              />
            ) : null
          }
          control={
            <div className="flex w-full items-center gap-2 sm:w-auto sm:justify-end">
              <Button size="xs" variant="outline" onClick={() => void sendTestNotification()}>
                <T>Test</T>
              </Button>
              <Switch
                checked={settings.enableSystemTaskCompletionNotifications}
                onCheckedChange={(checked) => {
                  void setSystemNotificationsEnabled(Boolean(checked));
                }}
                aria-label={gt("Desktop activity notifications")}
              />
            </div>
          }
        />

        <SettingsRow
          title={gt("Wait for subagents")}
          resetAction={
            settings.notifyAfterSubagentsFinish !== defaults.notifyAfterSubagentsFinish ? (
              <SettingResetButton
                label={gt("wait for subagents")}
                onClick={() =>
                  updateSettings({
                    notifyAfterSubagentsFinish: defaults.notifyAfterSubagentsFinish,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.notifyAfterSubagentsFinish}
              onCheckedChange={(checked) =>
                updateSettings({ notifyAfterSubagentsFinish: Boolean(checked) })
              }
              aria-label={gt("Wait for subagents before alerting")}
            />
          }
        />
      </SettingsSection>
    </div>
  );
}

export function AppSnapSettingsPanel({
  settings,
  defaults,
  updateSettings,
  active,
}: AppSettingsBinding & { readonly active: boolean }) {
  const gt = useGT();

  const [appSnapState, setAppSnapState] = useState<DesktopAppSnapState | null>(null);
  const [openGuidePane, setOpenGuidePane] = useState<DesktopAppSnapSettingsPane | null>(null);
  const appSnapRequestGuardRef = useRef(createLatestAppSnapRequestGuard());
  const serverConfigQuery = useQuery({ ...serverConfigQueryOptions(), enabled: active });
  const keybindings = serverConfigQuery.data?.keybindings ?? EMPTY_KEYBINDINGS;

  // getState publishes through onState below. A passive refresh must not
  // invalidate an enable request that is waiting for the macOS permission dialog.
  useRefreshOnWindowReturn(() => window.desktopBridge?.appSnap?.getState(), active);

  // Panel-level on purpose: hooks above the `!active` return stay mounted while
  // the surface is hidden, so a dismissed coach still clears the remembered
  // pane instead of resurrecting the guide on return.
  useAppSnapPermissionGuideBridge({
    onStateChange: setAppSnapState,
    onGuidePaneChange: setOpenGuidePane,
  });

  useEffect(() => {
    const bridge = window.desktopBridge?.appSnap;
    if (!bridge) return;
    let disposed = false;
    const unsubscribe = bridge.onState((state) => {
      if (!disposed) setAppSnapState(state);
    });
    void bridge
      .getState()
      .then((state) => {
        if (!disposed) setAppSnapState(state);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, []);

  async function setAppSnapEnabled(nextEnabled: boolean) {
    const requestGuard = appSnapRequestGuardRef.current;
    const requestId = requestGuard.begin();
    const bridge = window.desktopBridge?.appSnap;
    if (!bridge) {
      toastManager.add({
        type: "warning",
        title: gt("AppSnap unavailable"),
        description: gt("AppSnap requires the Moss desktop app."),
      });
      return;
    }

    try {
      if (nextEnabled && appSnapState?.platform !== "windows") {
        const permissionState = await bridge.requestPermissions();
        if (!requestGuard.isCurrent(requestId)) return;
        setAppSnapState(permissionState);
      }
      if (!requestGuard.isCurrent(requestId)) return;
      updateSettings({ enableAppSnap: nextEnabled });
      const state = await bridge.setEnabled(nextEnabled);
      if (!requestGuard.isCurrent(requestId)) return;
      setAppSnapState(state);
      if (nextEnabled && state.status === "permission-required") {
        if (state.inputMonitoringPermission !== "granted") {
          setOpenGuidePane("input-monitoring");
        } else if (state.screenRecordingPermission !== "granted") {
          setOpenGuidePane("screen-recording");
        }
      } else if (nextEnabled && state.status === "error") {
        toastManager.add({
          type: "warning",
          title: gt("Finish AppSnap setup"),
          description:
            state.message ??
            (state.platform === "windows"
              ? gt("Choose an available shortcut in Settings, then try again.")
              : gt("Allow the required macOS permissions, then try again.")),
        });
      }
    } catch {
      if (!requestGuard.isCurrent(requestId)) return;
      updateSettings({ enableAppSnap: false });
      toastManager.add({ type: "error", title: gt("AppSnap setup failed") });
    }
  }

  const supported = appSnapState?.supported === true;
  const enabled = supported && settings.enableAppSnap;
  const platform = resolveAppSnapPlatform(appSnapState);
  const effectiveShortcut = normalizeAppSnapShortcutForPlatform(settings.appSnapShortcut, platform);
  const statusText = appSnapStatusText(appSnapState);
  const shortcutError =
    enabled && appSnapState?.status === "error" ? (appSnapState.message ?? null) : null;

  if (!active) return null;

  return (
    <div className="space-y-4">
      <SettingsCard>
        <SettingsRow
          title={gt("Turn on AppSnap")}
          status={
            statusText ? (
              <span
                className={cn(
                  "text-ui-sm",
                  appSnapState?.status === "error" ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {statusText}
              </span>
            ) : undefined
          }
          resetAction={
            settings.enableAppSnap !== defaults.enableAppSnap ? (
              <SettingResetButton
                label="AppSnap"
                onClick={() => void setAppSnapEnabled(defaults.enableAppSnap)}
              />
            ) : null
          }
          control={
            <Switch
              checked={enabled}
              disabled={!supported}
              onCheckedChange={(checked) => void setAppSnapEnabled(Boolean(checked))}
              aria-label={gt("Enable AppSnap")}
            />
          }
        />
        <SettingsRow
          title={gt("Shortcut")}
          description={
            effectiveShortcut.kind === "both-option-keys"
              ? gt("Press both keys at once")
              : undefined
          }
          control={
            <AppSnapShortcutControl
              key={`${platform}:${appSnapShortcutStorageKey(effectiveShortcut)}`}
              shortcut={effectiveShortcut}
              platform={platform}
              enabled={enabled}
              stateError={shortcutError}
              keybindings={keybindings}
              onSaved={(shortcut, state) => {
                updateSettings({
                  appSnapShortcut: shortcut as typeof settings.appSnapShortcut,
                });
                setAppSnapState(state);
              }}
            />
          }
        />
        <SettingsRow
          title={gt("Send to")}
          control={
            <span className="text-ui leading-snug font-medium text-muted-foreground">
              <T>Automatic</T>
            </span>
          }
        />
        <SettingsRow
          title={gt("Play sound")}
          resetAction={
            settings.appSnapPlaySound !== defaults.appSnapPlaySound ? (
              <SettingResetButton
                label={gt("capture sound")}
                onClick={() => updateSettings({ appSnapPlaySound: defaults.appSnapPlaySound })}
              />
            ) : null
          }
          control={
            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="ghost"
                className="text-muted-foreground"
                onClick={() => void playAppSnapCaptureSound()}
              >
                <T>Preview</T>
              </Button>
              <Switch
                checked={settings.appSnapPlaySound}
                onCheckedChange={(checked) =>
                  updateSettings({ appSnapPlaySound: Boolean(checked) })
                }
                aria-label={gt("Play a sound when an AppSnap is captured")}
              />
            </div>
          }
        />
      </SettingsCard>

      {supported && appSnapState?.platform === "macos" ? (
        <AppSnapPermissionSection
          panes={APP_SNAP_PERMISSION_PANES}
          feature="AppSnap"
          state={appSnapState}
          onStateChange={setAppSnapState}
          guidePane={openGuidePane}
          onGuidePaneChange={setOpenGuidePane}
        />
      ) : null}
    </div>
  );
}

/**
 * Beta → stable: opens stable Moss and quits beta. Beta data is never copied
 * back because beta can hold data for features stable does not have yet.
 */
function LeaveBetaDialog({
  open,
  canMoveToTrash,
  onOpenChange,
  onLeave,
}: {
  readonly open: boolean;
  readonly canMoveToTrash: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onLeave: (moveToTrash: boolean) => Promise<DesktopBetaActionResult>;
}) {
  const gt = useGT();

  const [moveToTrash, setMoveToTrash] = useState(true);
  const [pending, setPending] = useState(false);
  const trashCheckboxId = useId();

  async function leave() {
    setPending(true);
    try {
      const result = await onLeave(canMoveToTrash && moveToTrash).catch(
        (): DesktopBetaActionResult => ({ ok: false }),
      );
      if (!result.ok) {
        toastManager.add({
          type: "warning",
          title: gt("Could not switch back to Moss"),
          description: gt("Open Moss from your Applications folder."),
        });
        onOpenChange(false);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Switch back to Moss?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              Moss opens with the chats and settings it had before you tried Beta. Beta closes, and
              any chats still running in Beta stop.
            </T>
          </AlertDialogDescription>
          <AlertDialogDescription>
            <T>
              Anything you did in Beta stays in Beta. It can't be moved into Moss, because Beta can
              include features Moss doesn't have yet.
            </T>
          </AlertDialogDescription>
          {canMoveToTrash ? (
            <label
              htmlFor={trashCheckboxId}
              className="flex cursor-interaction select-none items-start gap-2 pt-2 text-ui text-foreground"
            >
              <Checkbox
                id={trashCheckboxId}
                className="mt-0.5"
                checked={moveToTrash}
                disabled={pending}
                onCheckedChange={(checked) => setMoveToTrash(checked === true)}
              />
              <span className="space-y-0.5">
                <span className="block">
                  <T>Move Moss Beta to the Trash</T>
                </span>
                <span className="block text-ui-sm text-muted-foreground">
                  <T>
                    Your Beta data is kept, so you can pick up where you left off if you come back.
                  </T>
                </span>
              </span>
            </label>
          ) : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose disabled={pending} render={<Button variant="outline" size="sm" />}>
            <T>Stay on Beta</T>
          </AlertDialogClose>
          <Button size="sm" disabled={pending} onClick={() => void leave()}>
            {pending ? gt("Switching…") : gt("Switch to Moss")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function BetaChannelMark() {
  const gt = useGT();

  return <MossLogo alt={gt("Moss Beta")} className="mt-0.5 size-9 shrink-0" />;
}

/**
 * Stable → Moss Beta handoff. Rendered inside General settings; visible only
 * on desktop builds, with the full action card on production and a status card
 * (plus diagnostics disclosure) on beta.
 */
export function BetaChannelSettingsPanel({ active }: { readonly active: boolean }) {
  const gt = useGT();

  const betaBridge = isElectron ? window.desktopBridge?.beta : undefined;
  const betaStateQuery = useQuery({
    queryKey: ["desktop-beta-channel-state"],
    queryFn: () => betaBridge!.getState(),
    enabled: active && betaBridge !== undefined,
    // Poll fast while a download/install is in flight so the progress row moves.
    refetchInterval: (query) =>
      query.state.data?.install && query.state.data.install.phase !== "error" ? 500 : 30_000,
  });
  const [actionPending, setActionPending] = useState<"copy" | "open" | "install" | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const state: DesktopBetaChannelState | null = betaStateQuery.data ?? null;

  if (!active || !betaBridge || !state?.supported) return null;

  const refresh = () => void betaStateQuery.refetch();

  async function copyDataAndLaunch() {
    setActionPending("copy");
    try {
      const result = await betaBridge!.importAndLaunch();
      if (!result.ok) {
        toastManager.add({
          type: "warning",
          title: gt("Could not start the beta handoff"),
          description: gt("Try again from Settings → General."),
        });
        return;
      }
      toastManager.add({
        type: "success",
        title: gt("Opening Moss Beta"),
      });
      refresh();
    } finally {
      setActionPending(null);
    }
  }

  async function launchBeta() {
    setActionPending("open");
    try {
      const result = await betaBridge!.launch();
      if (!result.ok) {
        toastManager.add({
          type: "warning",
          title: gt("Could not open Moss Beta"),
          description: gt("The beta install was not found."),
        });
      }
      refresh();
    } finally {
      setActionPending(null);
    }
  }

  async function installBeta() {
    setActionPending("install");
    try {
      const result = await betaBridge!.install();
      if (!result.ok) {
        toastManager.add({
          type: "warning",
          title: gt("Could not install Moss Beta"),
          description: gt("Try again from Settings → General."),
        });
      }
      refresh();
    } finally {
      setActionPending(null);
    }
  }

  async function openStableDownloadPage() {
    if (state?.stableDownloadUrl && window.desktopBridge?.openExternal) {
      await window.desktopBridge.openExternal(state.stableDownloadUrl);
    }
  }

  async function openDownloadPage() {
    if (state?.downloadUrl && window.desktopBridge?.openExternal) {
      await window.desktopBridge.openExternal(state.downloadUrl);
    }
  }

  if (state.flavor === "beta") {
    return (
      <SettingsCard divided={false} className="flex items-start gap-3 px-4 py-3.5">
        <BetaChannelMark />
        <div className="min-w-0 flex-1 space-y-1">
          <p className={SETTINGS_CARD_ROW_TITLE_CLASS_NAME}>
            <T>You're on Moss Beta</T>
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            {state.stableInstalled ? (
              <Button size="xs" variant="outline" onClick={() => setLeaveDialogOpen(true)}>
                <T>Switch back to Moss</T>
              </Button>
            ) : (
              <Button size="xs" variant="outline" onClick={() => void openStableDownloadPage()}>
                <T>Get Moss</T>
              </Button>
            )}
          </div>
        </div>
        <LeaveBetaDialog
          open={leaveDialogOpen}
          canMoveToTrash={state.canMoveBetaToTrash}
          onOpenChange={setLeaveDialogOpen}
          onLeave={(moveToTrash) => betaBridge!.leave({ moveToTrash })}
        />
      </SettingsCard>
    );
  }

  // The stable build does not advertise Beta at the top of General (owner walk 2026-11-24, P-1):
  // updates arrive through the preview channel row instead.
  if (state.flavor !== "production" || !state.installed) return null;

  return (
    <SettingsCard divided={false} className="px-4 py-3.5">
      <div className="flex items-start gap-3">
        <BetaChannelMark />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2">
            <p className={SETTINGS_CARD_ROW_TITLE_CLASS_NAME}>
              <T>Moss Beta</T>
            </p>
            {state.installed && state.version ? (
              <span className="text-ui-xs text-muted-foreground">v{state.version} installed</span>
            ) : state.installed ? (
              <span className="text-ui-xs text-muted-foreground">
                <T>Installed</T>
              </span>
            ) : null}
          </div>
          {state.lastImportAt ? (
            <p className="text-ui-xs text-muted-foreground">
              <T>
                Last copied your data <Var>{new Date(state.lastImportAt).toLocaleString()}</Var>.
              </T>
            </p>
          ) : null}
          {state.lastImportError ? (
            <p className="text-ui-xs text-destructive">
              <T>Last import failed.</T>
            </p>
          ) : null}
          {state.install?.phase === "error" ? (
            <p className="text-ui-xs text-destructive">
              <T>Install failed.</T>
            </p>
          ) : state.install ? (
            <p className="text-ui-xs text-muted-foreground">
              {state.install.phase === "downloading"
                ? gt("Downloading Moss Beta{value}", {
                    value: state.install.percent !== null ? ` — ${state.install.percent}%` : "…",
                  })
                : state.install.phase === "verifying"
                  ? gt("Verifying the download…")
                  : state.install.phase === "installing"
                    ? gt("Installing Moss Beta…")
                    : gt("Opening Moss Beta…")}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            {!state.installed ? (
              state.canInstall ? (
                <>
                  <Button
                    size="xs"
                    disabled={actionPending !== null}
                    onClick={() => void installBeta()}
                  >
                    {actionPending === "install" ? gt("Installing…") : gt("Install Moss Beta")}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={actionPending !== null}
                    onClick={() => setCopyDialogOpen(true)}
                  >
                    {actionPending === "copy" ? gt("Installing…") : gt("Copy my data and open")}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={actionPending !== null}
                    onClick={() => void openDownloadPage()}
                  >
                    <T>Download page</T>
                  </Button>
                </>
              ) : (
                <Button size="xs" onClick={() => void openDownloadPage()}>
                  <T>Get Moss Beta</T>
                </Button>
              )
            ) : (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={actionPending !== null || state.running}
                  title={
                    state.running
                      ? gt("Quit Moss Beta first so it can pick up the import on its next launch.")
                      : undefined
                  }
                  onClick={() => setCopyDialogOpen(true)}
                >
                  {actionPending === "copy"
                    ? gt("Copying…")
                    : state.lastImportAt
                      ? gt("Re-copy my data and open")
                      : gt("Copy my data and open")}
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={actionPending !== null}
                  onClick={() => void launchBeta()}
                >
                  {actionPending === "open" ? gt("Opening…") : gt("Open Beta")}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
      <AlertDialog open={copyDialogOpen} onOpenChange={setCopyDialogOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Replace Moss Beta data?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>Chats and projects created only in Beta will be lost.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              <T>Keep Beta data</T>
            </AlertDialogClose>
            <Button
              size="sm"
              disabled={actionPending !== null}
              onClick={() => {
                setCopyDialogOpen(false);
                void copyDataAndLaunch();
              }}
            >
              <T>Replace Beta data and open</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsCard>
  );
}

/**
 * General › Updates: the version running now with one action for where the updater stands
 * (检查更新, then 下载 or 重启并更新), the preview channel switch, and the release notes in
 * place. The preview channel (code updates) gets new versions as small background updates
 * that start at the next launch; the desktop writes a marker the shell's boot reads, so the
 * change takes effect the next time Moss starts. Packaged Windows builds only.
 */
export function UpdatesSettingsSection({ active }: { readonly active: boolean }) {
  const gt = useGT();

  const { t, format } = useTranslation();
  const previewBridge = isElectron ? window.desktopBridge?.previewChannel : undefined;
  const previewQuery = useQuery({
    queryKey: ["desktop-preview-channel-state"],
    queryFn: () => previewBridge!.get(),
    enabled: active && previewBridge !== undefined,
  });
  const [previewPending, setPreviewPending] = useState(false);
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const update = useDesktopUpdateState(active);
  const preview = previewQuery.data ?? null;
  if (!active) return null;

  const changePreview = async (on: boolean) => {
    if (!previewBridge) return;
    setPreviewPending(true);
    try {
      await previewBridge.set(on);
      await previewQuery.refetch();
    } catch {
      toastManager.add({
        type: "error",
        title: gt("Couldn't change the preview channel. Try again."),
      });
    } finally {
      setPreviewPending(false);
    }
  };
  const previewStatus =
    !preview || preview.on === preview.activeNow
      ? null
      : preview.on
        ? m(msg("Starts the next time Moss opens."))
        : m(msg("Stops the next time Moss opens."));

  const state = update.state;
  const action = state?.enabled ? resolveDesktopUpdateButtonAction(state) : "none";
  const newVersion = state ? (state.downloadedVersion ?? state.availableVersion) : null;
  const updateStatus = !state?.enabled
    ? undefined
    : state.status === "checking"
      ? t("settings.updates.checking")
      : state.status === "up-to-date"
        ? t("settings.updates.upToDate")
        : state.status === "downloading"
          ? format("settings.updates.downloading", {
              percent: getDesktopUpdateDownloadPercent(state) ?? 0,
            })
          : state.status === "downloaded" && newVersion
            ? format("settings.updates.downloaded", { version: newVersion })
            : state.status === "available" && newVersion
              ? format("settings.updates.available", { version: newVersion })
              : state.status === "error"
                ? t("settings.updates.unavailable")
                : undefined;

  return (
    <SettingsSection title={gt("Updates")}>
      <SettingsRow
        title={gt("Version")}
        status={updateStatus}
        control={
          <>
            <span className="text-ui leading-snug font-medium text-muted-foreground tabular-nums">
              {APP_VERSION}
            </span>
            {action !== "none" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={update.pending || state?.status === "checking"}
                onClick={() => void update.run(action)}
              >
                {t(
                  action === "install"
                    ? "settings.updates.install"
                    : action === "download"
                      ? "settings.updates.download"
                      : "settings.updates.check",
                )}
              </Button>
            ) : null}
          </>
        }
      />
      {previewBridge && preview?.supported ? (
        <SettingsRow
          title={gt("Preview channel: get updates sooner")}
          status={previewStatus}
          control={
            <Switch
              checked={preview.on}
              disabled={previewPending}
              onCheckedChange={(next) => void changePreview(Boolean(next))}
              aria-label={gt("Preview channel: get updates sooner")}
            />
          }
        />
      ) : null}
      <SettingsRow
        title={gt("Release notes")}
        control={
          <Button
            size="xs"
            variant="outline"
            aria-expanded={releaseNotesOpen}
            onClick={() => setReleaseNotesOpen((open) => !open)}
          >
            {releaseNotesOpen ? gt("Hide") : gt("View")}
          </Button>
        }
      >
        {/* In place, not a dialog over the settings dialog. */}
        <DisclosureRegion open={releaseNotesOpen}>
          <MossReleaseHistory className="pt-2" />
        </DisclosureRegion>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * The desktop updater's state while the section is open, and the one action it offers. The
 * sidebar's update button and its toasts stay the place that reports failures; this row only
 * says where things stand.
 */
function useDesktopUpdateState(active: boolean) {
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const bridge = isElectron ? window.desktopBridge : undefined;
    if (!active || typeof bridge?.getUpdateState !== "function") return;
    let disposed = false;
    const unsubscribe = bridge.onUpdateState((next) => {
      if (!disposed) setState(next);
    });
    void bridge
      .getUpdateState()
      .then((next) => {
        if (!disposed) setState((current) => current ?? next);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [active]);

  const run = async (action: "check" | "download" | "install") => {
    const bridge = window.desktopBridge;
    if (!bridge || pending) return;
    setPending(true);
    try {
      if (action === "check") {
        setState(await bridge.checkForUpdates());
      } else if (action === "download") {
        setState((await bridge.downloadUpdate()).state);
      } else {
        persistAppStateNow();
        setState((await bridge.installUpdate()).state);
      }
    } catch {
      setState((current) =>
        current ? { ...current, status: "error", errorContext: "check" } : current,
      );
    } finally {
      setPending(false);
    }
  };

  return { state, pending, run };
}
