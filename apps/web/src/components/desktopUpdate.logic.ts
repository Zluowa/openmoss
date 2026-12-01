// FILE: desktopUpdate.logic.ts
// Purpose: Maps desktop updater state into sidebar button actions and copy.
// Layer: Web UI state helper
// Depends on: Desktop update IPC contracts.

import type { DesktopUpdateActionResult, DesktopUpdateState } from "@moss/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export type DesktopUpdateButtonAction = "check" | "download" | "install" | "none";

type ParsedDesktopUpdateVersion = {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: string | null;
};

function parseDesktopUpdateVersion(version: string): ParsedDesktopUpdateVersion | null {
  const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!match?.[1] || !match[2] || !match[3]) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

export function isDesktopUpdateVersionNewer(
  currentVersion: string,
  candidateVersion: string,
): boolean {
  const current = parseDesktopUpdateVersion(currentVersion);
  const candidate = parseDesktopUpdateVersion(candidateVersion);
  if (!current || !candidate) {
    return candidateVersion.trim() !== currentVersion.trim();
  }

  if (candidate.major !== current.major) return candidate.major > current.major;
  if (candidate.minor !== current.minor) return candidate.minor > current.minor;
  if (candidate.patch !== current.patch) return candidate.patch > current.patch;

  // Stable should replace the same prerelease, but the same stable version and
  // older pending-cache artifacts should not surface as actionable updates.
  return current.prerelease !== null && candidate.prerelease === null;
}

export function hasNewerDesktopUpdateCandidate(state: DesktopUpdateState): boolean {
  const candidateVersion = state.downloadedVersion ?? state.availableVersion;
  return (
    typeof candidateVersion === "string" &&
    isDesktopUpdateVersionNewer(state.currentVersion, candidateVersion)
  );
}

/**
 * A newer version this build cannot install itself (a Mac build without a Developer ID): the
 * update entry only links to the download page, it never downloads or installs.
 */
export function isDesktopUpdateDownloadNotice(
  state: DesktopUpdateState | null,
): state is DesktopUpdateState & { manualDownloadUrl: string; availableVersion: string } {
  return Boolean(
    state?.manualDownloadUrl &&
    state.status === "available" &&
    state.availableVersion &&
    hasNewerDesktopUpdateCandidate(state),
  );
}

export function resolveDesktopUpdateButtonAction(
  state: DesktopUpdateState,
): DesktopUpdateButtonAction {
  if (
    state.status === "idle" ||
    state.status === "checking" ||
    state.status === "up-to-date" ||
    (state.status === "error" && state.errorContext === "check")
  ) {
    return "check";
  }
  // Without an in-app install there is nothing to download or install here.
  if (state.manualDownloadUrl) return "none";
  if (state.status === "available") {
    return hasNewerDesktopUpdateCandidate(state) ? "download" : "none";
  }
  if (state.status === "downloaded") {
    return hasNewerDesktopUpdateCandidate(state) ? "install" : "none";
  }
  if (state.status === "error") {
    if (!hasNewerDesktopUpdateCandidate(state)) {
      return "none";
    }
    if (state.errorContext === "install" && !state.downloadedVersion && state.availableVersion) {
      return "download";
    }
    if (
      state.downloadedVersion &&
      (state.errorContext === "install" || state.errorContext === null)
    ) {
      return "install";
    }
    if (
      state.availableVersion &&
      (state.errorContext === "download" || state.errorContext === null)
    ) {
      return "download";
    }
  }
  return "none";
}

export function shouldShowDesktopUpdateButton(state: DesktopUpdateState | null): boolean {
  if (!state?.enabled) return false;
  // Only show the button when there's actually something to do:
  // a version being prepared, a downloaded update to install, or a retryable error.
  // Update checks stay background-only so periodic polling never flashes sidebar UI.
  const action = resolveDesktopUpdateButtonAction(state);
  const hasNewerCandidate = hasNewerDesktopUpdateCandidate(state);
  return (
    (state.status === "available" ||
      state.status === "downloading" ||
      state.status === "downloaded" ||
      (state.status === "error" && state.errorContext !== "check" && action !== "none")) &&
    hasNewerCandidate
  );
}

export function shouldShowArm64IntelBuildWarning(state: DesktopUpdateState | null): boolean {
  return state?.hostArch === "arm64" && state.appArch === "x64";
}

export function isDesktopUpdateButtonDisabled(state: DesktopUpdateState | null): boolean {
  if (isDesktopUpdateDownloadNotice(state)) return false;
  return state?.status === "downloading" || state?.status === "checking";
}

/**
 * Clamped, integer download percentage to surface on the update button while a
 * download is in flight. Returns null outside the downloading state or when the
 * updater has not reported a finite percentage yet.
 */
export function getDesktopUpdateDownloadPercent(state: DesktopUpdateState | null): number | null {
  if (!state || state.status !== "downloading") return null;
  const percent = state.downloadPercent;
  if (typeof percent !== "number" || !Number.isFinite(percent)) return null;
  return Math.max(0, Math.min(100, Math.floor(percent)));
}

export function getArm64IntelBuildWarningDescription(state: DesktopUpdateState): string {
  if (!shouldShowArm64IntelBuildWarning(state)) {
    return m(msg("This install is using the correct architecture."));
  }

  if (state.status === "downloading") {
    return m(
      msg(
        "This Mac has Apple Silicon, but Moss is still running the Intel build under Rosetta. Moss is preparing the native Apple Silicon update.",
      ),
    );
  }

  const action = resolveDesktopUpdateButtonAction(state);
  if (action === "download") {
    return m(
      msg(
        "This Mac has Apple Silicon, but Moss is still running the Intel build under Rosetta. Click Update to download the native Apple Silicon update.",
      ),
    );
  }
  if (action === "install") {
    return m(
      msg(
        "This Mac has Apple Silicon, but Moss is still running the Intel build under Rosetta. Click Update to restart into the native Apple Silicon build.",
      ),
    );
  }
  return m(
    msg(
      "This Mac has Apple Silicon, but Moss is still running the Intel build under Rosetta. The next app update will replace it with the native Apple Silicon build.",
    ),
  );
}

export function getDesktopUpdateButtonTooltip(
  state: DesktopUpdateState,
  options?: { installing?: boolean },
): string {
  if (options?.installing) {
    return m(msg("Applying update..."));
  }
  if (isDesktopUpdateDownloadNotice(state)) {
    return m(
      msg("Moss {availableVersion} is available", { availableVersion: state.availableVersion }),
    );
  }
  if (state.status === "idle") {
    return m(msg("Check for updates"));
  }
  if (state.status === "checking") {
    return m(msg("Checking for updates..."));
  }
  if (state.status === "up-to-date") {
    return m(
      msg("You're up to date on {currentVersion}. Click to check again.", {
        currentVersion: state.currentVersion,
      }),
    );
  }
  if (state.errorContext === "install" && !state.downloadedVersion && state.availableVersion) {
    return m(
      msg("Moss restarted, but update {availableVersion} was not installed. Click to try again.", {
        availableVersion: state.availableVersion,
      }),
    );
  }
  if (state.errorContext === "download" && state.availableVersion) {
    return m(
      msg("Could not prepare update {availableVersion}. Click to retry.", {
        availableVersion: state.availableVersion,
      }),
    );
  }
  if (state.errorContext === "install" && (state.downloadedVersion || state.availableVersion)) {
    return m(
      msg("Could not install update {value}. Click to retry.", {
        value: state.downloadedVersion ?? state.availableVersion,
      }),
    );
  }
  if (state.status === "available") {
    return state.availableVersion
      ? m(
          msg("Update {availableVersion} is available. Click to download.", {
            availableVersion: state.availableVersion,
          }),
        )
      : m(msg("Update available. Click to download."));
  }
  if (state.status === "downloading") {
    const progress =
      typeof state.downloadPercent === "number" ? ` (${Math.floor(state.downloadPercent)}%)` : "";
    return m(msg("Preparing update{progress}", { progress }));
  }
  if (state.status === "downloaded") {
    const version = state.downloadedVersion ?? state.availableVersion;
    return version
      ? m(msg("Update {value} is ready. Click to restart and install.", { value: version }))
      : m(msg("Update is ready. Click to restart and install."));
  }
  if (state.status === "error") {
    if (state.errorContext === "check") {
      return state.message
        ? m(msg("{message}. Click to check again.", { message: state.message }))
        : m(msg("Update check failed. Click to try again."));
    }
    if (state.errorContext === "download" && state.availableVersion) {
      return m(
        msg("Could not prepare update {availableVersion}. Click to retry.", {
          availableVersion: state.availableVersion,
        }),
      );
    }
    if (state.errorContext === "install" && state.downloadedVersion) {
      return m(
        msg("Could not install update {downloadedVersion}. Click to retry.", {
          downloadedVersion: state.downloadedVersion,
        }),
      );
    }
    return state.message ?? m(msg("Update failed"));
  }
  return m(msg("Update available"));
}

export function getDesktopUpdateActionError(result: DesktopUpdateActionResult): string | null {
  if (!result.accepted || result.completed) return null;
  if (typeof result.state.message !== "string") return null;
  const message = result.state.message.trim();
  return message.length > 0 ? message : null;
}

export function shouldToastDesktopUpdateActionResult(result: DesktopUpdateActionResult): boolean {
  return result.accepted && !result.completed;
}

// installUpdate resolves as soon as the quit-and-install handoff starts, while
// the updater still reports "downloaded". That state means the install is in
// flight, so callers must not treat the accepted-but-incomplete result as done.
export function isDesktopUpdateInstallInFlight(result: DesktopUpdateActionResult): boolean {
  return (
    result.accepted &&
    !result.completed &&
    result.state.status === "downloaded" &&
    result.state.errorContext !== "install"
  );
}

// A download/install request can resolve to "up-to-date" when the offered version
// turned out not to be newer (stale updater state). That is not an error, so the UI
// should show an informational notice instead of silently resetting the button.
export function getDesktopUpdateAlreadyCurrentNotice(
  result: DesktopUpdateActionResult,
): string | null {
  if (result.completed || result.state.status !== "up-to-date") {
    return null;
  }
  return m(
    msg("You're already on the latest version ({currentVersion}).", {
      currentVersion: result.state.currentVersion,
    }),
  );
}

export function shouldRecommendManualDesktopDownload(state: DesktopUpdateState | null): boolean {
  return Boolean(state && state.installFailureCount >= 2 && state.releaseUrl);
}

// Stable identity for an in-app update failure, used to avoid toasting the same
// download/install error twice (e.g. once from the click handler and again when
// the install watchdog pushes the recovered state). Returns null for states that
// have no actionable manual-download fallback (checks, successes, in-progress).
export function getDesktopUpdateErrorSignature(state: DesktopUpdateState | null): string | null {
  if (!state || (state.errorContext !== "download" && state.errorContext !== "install")) {
    return null;
  }
  const version = state.downloadedVersion ?? state.availableVersion ?? "";
  return `${state.errorContext}:${version}:${state.installFailureCount}:${state.message ?? ""}`;
}
