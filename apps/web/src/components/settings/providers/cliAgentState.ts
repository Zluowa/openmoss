import type { ProviderKind, ServerProviderStatus } from "@moss/contracts";

import { supportsAgentSignIn } from "~/lib/agentSignIn";
import { resolveAgentReadiness, type AgentReadiness } from "~/lib/providerAvailability";
import { PROVIDER_READINESS_LABEL_KEY } from "~/lib/providerReadinessCopy";
import type { TranslationKey } from "~/localization";

export type CliAgentTone = "ready" | "attention" | "off" | "pending";

export interface CliAgentState {
  readonly readiness: AgentReadiness | null;
  /** The one word the row and the page header show. */
  readonly labelKey: TranslationKey | null;
  readonly tone: CliAgentTone;
  /**
   * The one button the state carries, the same wherever the agent shows: `signInGuide` is a
   * 登录 that opens the agent's own sign-in page when Moss cannot run the sign-in itself.
   */
  readonly action: "install" | "signIn" | "signInGuide" | "guide" | null;
}

/**
 * One state per agent: an agent Moss serves is usable even when its own CLI is signed out,
 * so it reads 已连接 instead of three facts about accounts.
 */
export function resolveCliAgentState(input: {
  readonly provider: ProviderKind;
  readonly enabled: boolean;
  readonly statusReconciled: boolean;
  readonly providerStatus: ServerProviderStatus | undefined;
  readonly servedByMoss: boolean;
}): CliAgentState {
  if (!input.enabled) return { readiness: null, labelKey: null, tone: "off", action: null };
  const readiness =
    input.statusReconciled && input.providerStatus
      ? resolveAgentReadiness(input.providerStatus)
      : null;
  if (!readiness || readiness.state === "checking") {
    return {
      readiness,
      labelKey: PROVIDER_READINESS_LABEL_KEY.checking,
      tone: "pending",
      action: null,
    };
  }
  if (readiness.state === "ready" || (readiness.state === "needsLogin" && input.servedByMoss)) {
    return { readiness, labelKey: PROVIDER_READINESS_LABEL_KEY.ready, tone: "ready", action: null };
  }
  const labelKey = PROVIDER_READINESS_LABEL_KEY[readiness.state];
  if (readiness.state === "notInstalled") {
    return { readiness, labelKey, tone: "attention", action: "install" };
  }
  if (readiness.state === "needsLogin") {
    return {
      readiness,
      labelKey,
      tone: "attention",
      action: supportsAgentSignIn(input.provider, input.providerStatus) ? "signIn" : "signInGuide",
    };
  }
  return { readiness, labelKey, tone: "attention", action: "guide" };
}

export const CLI_AGENT_TONE_DOT_CLASS: Record<CliAgentTone, string> = {
  ready: "bg-success",
  attention: "bg-warning",
  off: "bg-muted-foreground/35",
  pending: "bg-muted-foreground/45",
};
