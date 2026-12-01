import { isMossEnterpriseApiKey } from "@moss/shared/mossRealmCatalog";

/** Returns the field error for a pasted key, or null when it can be submitted. */
export function validateMossEnterpriseKeyInput(value: string): string | null {
  const key = value.trim();
  if (key.length === 0) return "请输入企业密钥。";
  if (/[\r\n]/u.test(value) || value.includes("\u0000")) return "密钥只能是一行。";
  if (!isMossEnterpriseApiKey(key)) return "密钥格式不对。";
  return null;
}

const ERROR_COPY: Readonly<Record<string, string>> = {
  invalid_key: "密钥格式不对。",
  key_rejected: "密钥无效或已停用，请联系管理员。",
  no_entitlement: "这个密钥没有可用额度，请联系管理员。",
  gateway_unavailable: "暂时连不上 Moss，请检查网络后重试。",
  not_configured: "这个版本的 Moss 不支持企业密钥，请更新 Moss。",
  not_signed_in: "请先用企业密钥登录。",
  persistence_failed: "无法在本机保存密钥，请重试。",
};

/** Copy for a saved key the gateway no longer accepts; null while it is usable. */
export function mossEnterpriseKeyStatusNotice(
  status: "ready" | "auth-denied" | "no-entitlement" | "transport-degraded" | undefined,
): string | null {
  if (status === "auth-denied") return ERROR_COPY.key_rejected ?? null;
  if (status === "no-entitlement") return ERROR_COPY.no_entitlement ?? null;
  return null;
}

export function mossEnterpriseKeyErrorMessage(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  return (code && ERROR_COPY[code]) ?? "暂时无法用企业密钥登录，请重试。";
}
