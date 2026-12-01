import type { ServerProviderStatus, ServerProviderUsageSnapshot } from "@moss/contracts";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

/** Installation/auth health is independent of permission to run background work. */
export function providerSetupStatusLabel(input: {
  readonly status: ServerProviderStatus | undefined;
  readonly reconciled: boolean;
  readonly disabled: boolean;
}): string {
  if (input.disabled) return m(msg("Disabled · enable to check setup"));
  if (!input.reconciled || !input.status) return m(msg("Checking setup"));
  const status = input.status;
  // Missing CLIs and failed probes both report available=false. The server's
  // message supplies the specific diagnosis alongside this label in Settings.
  if (!status.available) return m(msg("Unavailable"));
  if (status.authStatus === "unauthenticated") return m(msg("Needs sign-in"));
  if (status.status !== "ready") return m(msg("Needs attention"));
  if (status.authStatus === "unknown") {
    return (status.driver ?? status.provider) === "opencode"
      ? m(msg("Installed · authentication managed by OpenCode"))
      : m(msg("Installed · sign-in not verified"));
  }
  return m(msg("Connected"));
}

export type ProviderAccountStatusTone = "ready" | "warning" | "error" | "idle";

export interface ProviderAccountStatusSummary {
  readonly tone: ProviderAccountStatusTone;
  /** Short state title shown on the account's row. */
  readonly headline: string;
  /** The server's diagnosis, when it adds something the headline does not say. */
  readonly detail: string | null;
}

// One title per account row, in the state words every agent uses. The local switch wins over
// a stale status: an account that was just turned off reads "Not enabled" before the server
// reports it.
export function providerAccountStatusSummary(input: {
  readonly status: ServerProviderStatus | undefined;
  readonly enabled: boolean;
  readonly usageSnapshot?: ServerProviderUsageSnapshot | undefined;
}): ProviderAccountStatusSummary {
  if (!input.enabled) {
    return { tone: "idle", headline: m(msg("Not enabled")), detail: null };
  }
  const status = input.status;
  if (!status) {
    return { tone: "idle", headline: m(msg("Checking…")), detail: null };
  }
  const detail = status.message?.trim() || null;
  if (!status.available) {
    return { tone: "error", headline: m(msg("Can't start")), detail };
  }
  if (status.authStatus === "unauthenticated") {
    return { tone: "warning", headline: m(msg("Not signed in")), detail };
  }
  if (status.status === "error") {
    return { tone: "error", headline: m(msg("Can't start")), detail };
  }
  if (status.status === "warning") {
    return { tone: "warning", headline: m(msg("Needs attention")), detail };
  }
  if (status.authStatus === "authenticated") {
    const claude = (status.driver ?? status.provider) === "claudeAgent";
    const usage = input.usageSnapshot;
    if (claude && usage && (usage.status === "needs-auth" || usage.status === "error")) {
      return {
        tone: "warning",
        headline: m(msg("Usage needs attention")),
        detail:
          usage.detail ??
          m(msg("Claude usage could not be verified. The CLI reports a local sign-in.")),
      };
    }
    return { tone: "ready", headline: m(msg("Connected")), detail };
  }
  return { tone: "ready", headline: m(msg("Connected")), detail };
}
