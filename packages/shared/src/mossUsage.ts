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

export type MossUsageTone = "healthy" | "warning" | "danger";

const CURRENCY_AMOUNT_PATTERN =
  /[$¥￥€£]|\b(?:USD|CNY|RMB|EUR|GBP|JPY|HKD|TWD)\b|(?:\d\s*(?:元|美元|人民币|美金|块))/i;

export function clampUsagePercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function usedPercentFromRemaining(remainingPercent: number): number {
  if (!Number.isFinite(remainingPercent)) return 0;
  return clampUsagePercent(100 - remainingPercent);
}

export function usedPercentFromRatio(used: number, total: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  return clampUsagePercent((used / total) * 100);
}

export function usedFraction(usedPercent: number): number {
  return clampUsagePercent(usedPercent) / 100;
}

export function usageToneFromUsed(usedPercent: number): MossUsageTone {
  const pct = clampUsagePercent(usedPercent);
  if (pct >= 90) return "danger";
  if (pct >= 75) return "warning";
  return "healthy";
}

export function formatUsedPercent(
  usedPercent: number,
  locale: keyof typeof MOSS_USAGE_MESSAGES,
): string {
  const pct = clampUsagePercent(usedPercent);
  return locale === "zh" ? `已使用 ${pct}%` : `${pct}% used`;
}

export function formatAvailableModelCount(
  count: number,
  locale: keyof typeof MOSS_USAGE_MESSAGES,
): string {
  const safe = Math.max(0, Math.floor(count));
  return locale === "zh"
    ? `${safe} 个可用模型`
    : `${safe} available ${safe === 1 ? "model" : "models"}`;
}

export function formatCompactUsageReset(
  resetText: string | null | undefined,
  locale: keyof typeof MOSS_USAGE_MESSAGES,
): string {
  const trimmed = resetText?.trim() ?? "";
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "reset due" || lower === "resets soon" || trimmed === "即将重置") {
    return locale === "zh" ? "即将重置" : "Resets soon";
  }
  const inPrefix = /^resets?\s+in\s+(.+)$/i.exec(trimmed);
  if (inPrefix?.[1]) {
    const duration = inPrefix[1].trim();
    if (locale === "zh") {
      const zhDuration = duration
        .replace(/(\d+)\s*d\b/gi, "$1天")
        .replace(/(\d+)\s*h\b/gi, "$1小时")
        .replace(/(\d+)\s*m\b/gi, "$1分钟");
      return `${zhDuration}后重置`;
    }
    return duration;
  }
  const zhAfter = /^(.+?)\s*后重置$/.exec(trimmed);
  if (zhAfter?.[1]) {
    return locale === "zh" ? `${zhAfter[1].trim()}后重置` : `Resets in ${zhAfter[1].trim()}`;
  }
  return trimmed;
}

export function hasCurrencyAmount(text: string): boolean {
  return CURRENCY_AMOUNT_PATTERN.test(text);
}

export function filterNonMonetaryUsageLines<
  T extends { readonly label: string; readonly value: string; readonly subtitle?: string },
>(lines: readonly T[]): T[] {
  return lines.filter(
    (line) =>
      !hasCurrencyAmount(line.label) &&
      !hasCurrencyAmount(line.value) &&
      !(line.subtitle && hasCurrencyAmount(line.subtitle)),
  );
}
