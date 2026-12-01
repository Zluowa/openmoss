// FILE: useOnboarding.ts
// Purpose: Decide when the welcome tour opens (first run with no ordinary projects), keep that
//          decision revisable until authoritative data lands, and persist completion to the
//          server with an installation-scoped local fallback reconciled on later launches.
//          The tour waits while a sign-in page is showing: its 登录 Moss leaves it unfinished,
//          so it comes back after signing in or on 返回 until it is finished or skipped.
// Layer: Web hook
// Depends on: app settings, server settings/config queries, orchestration store, spaces rule.

import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { Schema } from "effect";
import { useEffect, useRef, useState } from "react";

import { useAppSettings } from "../appSettings";
import { flushLocalStorageToDisk, useLocalStorage } from "../hooks/useLocalStorage";
import { serverConfigQueryOptions, serverSettingsQueryOptions } from "../lib/serverReactQuery";
import { isOrdinarySpaceProject } from "../lib/spaces";
import {
  EMPTY_PROJECT_IMPORT_ANNOUNCEMENT_SEEN,
  PROJECT_IMPORT_ANNOUNCEMENT_STORAGE_KEY,
  ProjectImportAnnouncementSeenSchema,
} from "../projectImport/useProjectImportAnnouncement";
import { useStore } from "../store";
import { useWorkspacePathsStore } from "../workspacePathsStore";
import {
  resolveLocalOnboardingCompletion,
  resolveOnboardingCompletionToReconcile,
  resolveOnboardingGate,
  type LocalOnboardingCompletion,
} from "./logic";
import { useOnboardingDialogStore } from "./onboardingDialogStore";

// v2: the marker carries the installation it was recorded against.
const ONBOARDING_STORAGE_KEY = "moss:onboarding:v2";

const OnboardingStorageSchema = Schema.Struct({
  completedAt: Schema.NullOr(Schema.String),
  installationKey: Schema.NullOr(Schema.String),
});

const INITIAL_STORAGE: LocalOnboardingCompletion = { completedAt: null, installationKey: null };

/** The sign-in pages (/login and its methods); the tour never covers them. */
function isSignInPath(pathname: string): boolean {
  return pathname === "/login" || pathname.startsWith("/login/");
}

export interface UseOnboardingResult {
  readonly isOpen: boolean;
  /** Marks the tour finished (or skipped) and closes it. */
  readonly complete: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function useOnboarding(): UseOnboardingResult {
  const [storage, setStorage] = useLocalStorage(
    ONBOARDING_STORAGE_KEY,
    INITIAL_STORAGE,
    OnboardingStorageSchema,
  );
  const [, setProjectImportAnnouncementSeen] = useLocalStorage(
    PROJECT_IMPORT_ANNOUNCEMENT_STORAGE_KEY,
    EMPTY_PROJECT_IMPORT_ANNOUNCEMENT_SEEN,
    ProjectImportAnnouncementSeenSchema,
  );
  const [sessionCompletion, setSessionCompletion] =
    useState<LocalOnboardingCompletion>(INITIAL_STORAGE);
  const { updateSettingsAndWait } = useAppSettings();
  const settingsQuery = useQuery(serverSettingsQueryOptions());
  // The worktrees directory lives under the server's state directory, so it identifies
  // the installation this browser is currently talking to.
  const installationKeyQuery = useQuery({
    ...serverConfigQueryOptions(),
    select: (config) => config.worktreesDir,
  });
  const installationKey = installationKeyQuery.data ?? null;
  // A Settings replay can finish before config arrives. Keep that dismissal in memory,
  // then bind it to the first known identity so another installation can still open its tour.
  useEffect(() => {
    if (
      installationKey !== null &&
      sessionCompletion.completedAt !== null &&
      sessionCompletion.installationKey === null
    ) {
      setSessionCompletion({ ...sessionCompletion, installationKey });
    }
  }, [installationKey, sessionCompletion]);
  const sessionCompletedAt =
    sessionCompletion.installationKey === null
      ? sessionCompletion.completedAt
      : resolveLocalOnboardingCompletion(sessionCompletion, installationKey);
  const threadsHydrated = useStore((store) => store.threadsHydrated);
  const homeDir = useWorkspacePathsStore((store) => store.homeDir);
  const chatWorkspaceRoot = useWorkspacePathsStore((store) => store.chatWorkspaceRoot);
  const studioWorkspaceRoot = useWorkspacePathsStore((store) => store.studioWorkspaceRoot);
  const groupsWorkspaceRoot = useWorkspacePathsStore((store) => store.groupsWorkspaceRoot);
  // The Home chat and Groups containers are created automatically, so "no projects yet"
  // must count ordinary projects only or the tour would never show.
  const projectCount = useStore(
    (store) =>
      store.projects.filter((project) =>
        isOrdinarySpaceProject(project, {
          homeDir,
          chatWorkspaceRoot,
          studioWorkspaceRoot,
          groupsWorkspaceRoot,
        }),
      ).length,
  );
  const isOpen = useOnboardingDialogStore((store) => store.isOpen);
  const openReason = useOnboardingDialogStore((store) => store.openReason);
  const engaged = useOnboardingDialogStore((store) => store.engaged);
  const openStore = useOnboardingDialogStore((store) => store.open);
  const closeStore = useOnboardingDialogStore((store) => store.close);
  const markStartupGateSettled = useOnboardingDialogStore((store) => store.markStartupGateSettled);
  // The beta welcome sheet owns first-run on beta builds; the tour waits for it.
  const betaWelcomePending = useOnboardingDialogStore((store) => store.betaWelcomePending);
  const onSignInPage = useRouterState({
    select: (state) => isSignInPath(state.location.pathname),
  });

  const settingsSettled = settingsQuery.isSuccess || settingsQuery.isError;
  const settingsAvailable = settingsQuery.isSuccess;
  const serverCompletedAt = settingsQuery.data?.onboardingCompletedAt ?? null;
  const localCompletedAt = resolveLocalOnboardingCompletion(storage, installationKey);

  const gate = resolveOnboardingGate({
    installationKeyStatus: installationKey !== null ? "success" : installationKeyQuery.status,
    threadsHydrated,
    settingsSettled,
    projectCount,
    serverCompletedAt,
    localCompletedAt: localCompletedAt ?? sessionCompletedAt,
  });

  // Open on the first "show"; revise a first-run open back to closed if authoritative data
  // later proves the install is configured (desktop can hydrate from a transient empty
  // startup snapshot, and an errored settings query can recover with a server marker), but
  // only while the user is still reading the intro/tour and has made no setup choices.
  useEffect(() => {
    if (gate === "pending" || betaWelcomePending) return;
    markStartupGateSettled();
    if (gate === "show" && !isOpen && !onSignInPage) {
      openStore("first-run");
      return;
    }
    if (gate === "hidden" && isOpen && openReason === "first-run" && !engaged) {
      closeStore();
    }
  }, [
    betaWelcomePending,
    closeStore,
    engaged,
    gate,
    isOpen,
    markStartupGateSettled,
    onSignInPage,
    openReason,
    openStore,
  ]);

  // Reconcile the server marker once per session: a completion whose write failed, or an
  // installation that predates the tour. Failures leave the local marker in place so the
  // next launch retries.
  const reconcileAttemptedRef = useRef(false);
  const completedAtToReconcile = resolveOnboardingCompletionToReconcile({
    threadsHydrated,
    settingsAvailable,
    projectCount,
    serverCompletedAt,
    localCompletedAt,
    now: new Date().toISOString(),
  });
  useEffect(() => {
    if (completedAtToReconcile === null || reconcileAttemptedRef.current) {
      return;
    }
    reconcileAttemptedRef.current = true;
    void updateSettingsAndWait({ onboardingCompletedAt: completedAtToReconcile } as Parameters<
      typeof updateSettingsAndWait
    >[0]);
  }, [completedAtToReconcile, updateSettingsAndWait]);

  const complete = () => {
    const completedAt = new Date().toISOString();
    setSessionCompletion({ completedAt, installationKey });
    // Keep the fallback scoped even when Settings manually opens the tour before config
    // arrives. Only a known installation can safely retain a failed server write.
    if (installationKey !== null) {
      setStorage({ completedAt, installationKey });
      // A new installation has just seen its welcome flow. Record this here, before
      // delayed startup probes mount announcements, so it is not greeted twice.
      if (openReason === "first-run") {
        // Its project step opens on importing conversations, so the older "Import projects"
        // announcement has nothing left to say on this installation.
        setProjectImportAnnouncementSeen((seen) =>
          seen.includes(installationKey) ? seen : [...seen, installationKey],
        );
      }
      // The server marker below lands on disk at once; these local ones would otherwise
      // wait for Chromium's delayed commit, and a stop in between would replay the
      // highlights and announcements to a brand-new user on the next launch.
      flushLocalStorageToDisk();
    }
    closeStore();
    if (serverCompletedAt === null) {
      void updateSettingsAndWait({ onboardingCompletedAt: completedAt } as Parameters<
        typeof updateSettingsAndWait
      >[0]);
    }
  };

  const onOpenChange = (open: boolean) => {
    if (!open) {
      complete();
    }
  };

  return {
    isOpen,
    complete,
    onOpenChange,
  };
}
