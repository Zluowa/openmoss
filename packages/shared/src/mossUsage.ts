// FILE: mossUsage.ts
// Purpose: What the usage page says, as the desktop's usage settings decide it: the Moss
//          account's state (connected, signed out, checking…), which providers get a card
//          (an account not signed in has no usage to show), and the words. One source for
//          the desktop and the phone; plain functions and tables, no DOM.
// Layer: Shared (desktop and phone)
// Exports: MossUsageState, resolveMossUsageState, shouldShowUsageCard, MOSS_USAGE_MESSAGES,
//          mossUsageMessage

export type MossUsageState = "checking" | "ready" | "enterprise" | "signed-out" | "unavailable";

export function resolveMossUsageState(input: {
  accountState:
    | {
        readonly authenticated: boolean;
        readonly configured: boolean;
        readonly modelGatewayConfigured?: boolean | undefined;
      }
    | null
    | undefined;
  phoneState: { readonly authenticated: boolean; readonly configured: boolean } | null | undefined;
  enterpriseState?:
    | {
        readonly authenticated: boolean;
        readonly configured: boolean;
        readonly active?: boolean | undefined;
        readonly modelGatewayStatus?: string | null | undefined;
      }
    | null
    | undefined;
  pending: boolean;
  failed: boolean;
}): MossUsageState {
  if (
    input.enterpriseState?.authenticated &&
    (input.enterpriseState.active ||
      (!input.phoneState?.authenticated && !input.accountState?.authenticated))
  ) {
    if (!input.enterpriseState.configured) {
      return "unavailable";
    }
    const gatewayStatus = input.enterpriseState.modelGatewayStatus;
    if (gatewayStatus === "auth-denied" || gatewayStatus === "no-entitlement") {
      return "unavailable";
    }
    return "enterprise";
  }
  if (input.phoneState?.authenticated) {
    // Phone and Google accounts are separate authorities. A phone session's
    // readiness is determined by the phone realm's own `configured` flag;
    // consulting the cloud account's modelGatewayConfigured value makes a
    // valid domestic session look unavailable whenever the global realm is
    // intentionally not configured (for example, on a CN-only deployment).
    return input.phoneState.configured ? "ready" : "unavailable";
  }
  if (input.accountState?.authenticated) {
    return input.accountState.modelGatewayConfigured ? "ready" : "unavailable";
  }
  // The phone and cloud queries resolve independently. If neither authority
  // has confirmed an authenticated account yet, keep the surface in its
  // loading state for the entire refresh window.
  if (input.pending) {
    return "checking";
  }
  if (input.failed && !input.accountState && !input.phoneState && !input.enterpriseState) {
    return "unavailable";
  }
  if (
    input.accountState?.configured ||
    input.phoneState?.configured ||
    input.enterpriseState?.configured
  ) {
    return "signed-out";
  }
  return "unavailable";
}

/** Accounts that are not signed in have no usage to show; signing in happens elsewhere. */
export function shouldShowUsageCard(snapshot: { readonly status?: string | null | undefined }) {
  return (snapshot.status ?? "ok") !== "needs-auth";
}

const MOSS_USAGE_MESSAGES_EN = {
  "settings.usage.status.notSignedIn": "Not signed in",
  "settings.usage.status.connected": "Connected",
  "settings.usage.status.unavailable": "Unavailable",
  "settings.usage.moss.checking": "Checking your Moss account…",
  "settings.usage.moss.retryAction": "Retry",
  "settings.usage.personal.title": "Provider usage",
  "settings.usage.personal.emptyTitle": "No personal CLI accounts connected",
};

export type MossUsageMessageKey = keyof typeof MOSS_USAGE_MESSAGES_EN;

export const MOSS_USAGE_MESSAGES = {
  en: MOSS_USAGE_MESSAGES_EN,
  zh: {
    "settings.usage.status.notSignedIn": "未登录",
    "settings.usage.status.connected": "已连接",
    "settings.usage.status.unavailable": "暂不可用",
    "settings.usage.moss.checking": "正在检查你的 Moss 账号…",
    "settings.usage.moss.retryAction": "重试",
    "settings.usage.personal.title": "个人模型账号限额",
    "settings.usage.personal.emptyTitle": "尚未连接个人模型账号",
  } satisfies Record<MossUsageMessageKey, string>,
} as const;

export function mossUsageMessage(
  locale: keyof typeof MOSS_USAGE_MESSAGES,
  key: MossUsageMessageKey,
): string {
  return MOSS_USAGE_MESSAGES[locale][key];
}

/** The Moss account's state as the usage page's status word. */
export function mossUsageStatusKey(state: MossUsageState): MossUsageMessageKey {
  return state === "ready" || state === "enterprise"
    ? "settings.usage.status.connected"
    : state === "signed-out"
      ? "settings.usage.status.notSignedIn"
      : state === "checking"
        ? "settings.usage.moss.checking"
        : "settings.usage.status.unavailable";
}
