// FILE: AdvancedSettingsPanel.tsx
// Purpose: What used to be the "System tools" page, folded into the pages people look in:
//          General › About (sign-out and a repair action, each only when it applies; the
//          version and release notes live in General › Updates) and Keybindings › the config
//          file row.
// Layer: Settings UI components
// Exports: AboutSettingsSection, KeybindingsFileRow

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { logoutCurrentBrowserSession } from "~/authLogout";
import { resolveAndPersistPreferredEditor } from "~/editorPreferences";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { ensureNativeApi, readNativeApi } from "~/nativeApi";
import { serverAuthSessionQueryOptions, serverConfigQueryOptions } from "~/lib/serverReactQuery";
import { useStore } from "~/store";
import { createAllThreadsMessagelessSelector, createThreadShellsSelector } from "~/storeSelectors";
import { SettingsRow, SettingsSection } from "./SettingsPanelPrimitives";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

/**
 * General › About. The repair row only exists when projects are present and no chat
 * history loaded — the one situation it fixes — so nobody else has to read about it.
 */
export function AboutSettingsSection() {
  const gt = useGT();

  const authSessionQuery = useQuery(serverAuthSessionQueryOptions());
  const syncServerReadModel = useStore((store) => store.syncServerReadModel);
  const threadShells = useStore(useMemo(() => createThreadShellsSelector(), []));
  const allThreadsMessageless = useStore(useMemo(() => createAllThreadsMessagelessSelector(), []));
  const projectCount = useStore((store) => store.projects.length);
  const threadsHydrated = useStore((store) => store.threadsHydrated);
  const [isRepairingLocalState, setIsRepairingLocalState] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const shouldOfferRecoveryTools = useMemo(() => {
    if (!threadsHydrated || projectCount === 0) return false;
    return threadShells.length === 0 || allThreadsMessageless;
  }, [allThreadsMessageless, projectCount, threadShells.length, threadsHydrated]);

  const repairLocalState = useCallback(async () => {
    if (isRepairingLocalState) return;
    const api = readNativeApi() ?? ensureNativeApi();
    const confirmed = await api.dialogs.confirm(
      [
        m(msg("Repair local data?")),
        m(msg("Moss rebuilds its project index. Your chats stay.")),
      ].join("\n"),
    );
    if (!confirmed) return;

    setIsRepairingLocalState(true);
    await api.orchestration
      .repairState()
      .then((snapshot) => {
        syncServerReadModel(snapshot);
        toastManager.add({ type: "success", title: gt("Local data repaired") });
      })
      .catch(() => {
        toastManager.add({ type: "error", title: gt("Couldn't repair local data. Try again.") });
      })
      .finally(() => {
        setIsRepairingLocalState(false);
      });
  }, [isRepairingLocalState, syncServerReadModel, gt]);

  const logoutCurrentSession = useCallback(async () => {
    if (
      isLoggingOut ||
      !authSessionQuery.data?.authenticated ||
      !authSessionQuery.data.sessionMethod
    )
      return;
    const api = readNativeApi() ?? ensureNativeApi();
    setIsLoggingOut(true);
    const result = await logoutCurrentBrowserSession({
      confirm: () => api.dialogs.confirm(gt("Sign out this browser?")),
      logout: () => api.server.logoutAuthSession(),
      navigate: (path) => window.location.assign(path),
      onError: () =>
        toastManager.add({ type: "error", title: gt("Couldn't sign out. Try again.") }),
    });
    if (result !== "redirecting") setIsLoggingOut(false);
  }, [
    isLoggingOut,
    authSessionQuery.data?.authenticated,
    authSessionQuery.data?.sessionMethod,
    gt,
  ]);

  const signedInBrowser = Boolean(
    authSessionQuery.data?.authenticated && authSessionQuery.data.sessionMethod,
  );
  if (!shouldOfferRecoveryTools && !signedInBrowser) return null;
  return (
    <SettingsSection title={gt("About")}>
      {shouldOfferRecoveryTools ? (
        <SettingsRow
          title={gt("Repair local data")}
          description={gt("Your chats stay.")}
          control={
            <Button
              size="xs"
              variant="outline"
              disabled={isRepairingLocalState}
              onClick={() => void repairLocalState()}
            >
              {isRepairingLocalState ? gt("Repairing…") : gt("Repair")}
            </Button>
          }
        />
      ) : null}
      {signedInBrowser ? (
        <SettingsRow
          title={gt("This browser")}
          control={
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={isLoggingOut}
              onClick={() => void logoutCurrentSession()}
            >
              {isLoggingOut ? gt("Signing out…") : gt("Sign out")}
            </Button>
          }
        />
      ) : null}
    </SettingsSection>
  );
}

/** Keybindings › the saved bindings file, for people who prefer editing it by hand. */
export function KeybindingsFileRow() {
  const gt = useGT();

  const configQuery = useQuery(serverConfigQueryOptions());
  const [isOpening, setIsOpening] = useState(false);
  const keybindingsConfigPath = configQuery.data?.keybindingsConfigPath ?? null;
  const availableEditors = configQuery.data?.availableEditors;

  const openKeybindingsFile = useCallback(() => {
    if (!keybindingsConfigPath) return;
    const editor = resolveAndPersistPreferredEditor(availableEditors ?? []);
    if (!editor) {
      toastManager.add({ type: "error", title: gt("No editor found to open the file.") });
      return;
    }
    setIsOpening(true);
    void ensureNativeApi()
      .shell.openInEditor(keybindingsConfigPath, editor)
      .catch(() => {
        toastManager.add({ type: "error", title: gt("Couldn't open the file. Try again.") });
      })
      .finally(() => setIsOpening(false));
  }, [availableEditors, keybindingsConfigPath, gt]);

  return (
    <SettingsSection title={gt("Advanced")}>
      <SettingsRow
        title={gt("Keybindings file")}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={!keybindingsConfigPath || isOpening}
            onClick={openKeybindingsFile}
          >
            {isOpening ? gt("Opening…") : gt("Open")}
          </Button>
        }
      />
    </SettingsSection>
  );
}
