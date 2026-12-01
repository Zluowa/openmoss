import type { DesktopAgentRuntimeState, ProviderKind, ServerProviderStatus } from "@moss/contracts";

import { supportsAgentSignIn } from "~/lib/agentSignIn";
import { resolveAgentReadiness, type AgentReadiness } from "~/lib/providerAvailability";
import { PROVIDER_READINESS_LABEL_KEY } from "~/lib/providerReadinessCopy";
import type { TranslationKey } from "~/localization";

export type CliAgentTone = "ready" | "attention" | "off" | "pending";

export interface CliAgentState {
  readonly readiness: AgentReadiness | null;
  /** The one word the row and the page header show. */
  readonly labelKey: TranslationKey | null;
  readonly labelValues?: Readonly<Record<string, number>>;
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
  /** Moss's own copy of this agent in a download build (`agentRuntimeStateFor`, any phase), else null. */
  readonly runtimeDownload: DesktopAgentRuntimeState | null;
}): CliAgentState {
  if (!input.enabled) return { readiness: null, labelKey: null, tone: "off", action: null };
  const readiness =
    input.statusReconciled && input.providerStatus
      ? resolveAgentReadiness(input.providerStatus)
      : null;
  if (readiness?.state === "ready" || (readiness?.state === "needsLogin" && input.servedByMoss)) {
    return { readiness, labelKey: PROVIDER_READINESS_LABEL_KEY.ready, tone: "ready", action: null };
  }
  // Moss's own copy decides while it downloads, and until the server has seen the finished one.
  const own = input.runtimeDownload;
  if (
    own &&
    (own.phase !== "ready" ||
      !readiness ||
      readiness.state === "checking" ||
      readiness.state === "notInstalled")
  ) {
    return runtimeDownloadState(readiness, own);
  }
  if (!readiness || readiness.state === "checking") {
    return {
      readiness,
      labelKey: PROVIDER_READINESS_LABEL_KEY.checking,
      tone: "pending",
      action: null,
    };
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

/** 下载中 42% while bytes arrive, 下载暂停 while it waits for the network or a retry, else 准备中. */
function runtimeDownloadState(
  readiness: AgentReadiness | null,
  download: DesktopAgentRuntimeState,
): CliAgentState {
  if (download.phase === "failed" || download.phase === "waiting")
    return { readiness, labelKey: "agentRuntime.row.stalled", tone: "attention", action: null };
  if (download.phase === "downloading" && download.bytes > 0 && download.total > 0)
    return {
      readiness,
      labelKey: "agentRuntime.row.downloading",
      labelValues: { percent: Math.min(99, Math.floor((download.bytes / download.total) * 100)) },
      tone: "pending",
      action: null,
    };
  return { readiness, labelKey: "agentRuntime.row.preparing", tone: "pending", action: null };
}

export const CLI_AGENT_TONE_DOT_CLASS: Record<CliAgentTone, string> = {
  ready: "bg-success",
  attention: "bg-warning",
  off: "bg-muted-foreground/35",
  pending: "bg-muted-foreground/45",
};
