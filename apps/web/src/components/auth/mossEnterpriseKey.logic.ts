import { isMossEnterpriseApiKey } from "@moss/shared/mossRealmCatalog";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

/** Returns the field error for a pasted key, or null when it can be submitted. */
export function validateMossEnterpriseKeyInput(value: string): string | null {
  const key = value.trim();
  if (key.length === 0) return m(msg("Enter your enterprise key."));
  if (/[\r\n]/u.test(value) || value.includes("\u0000"))
    return m(msg("The key must be a single line."));
  if (!isMossEnterpriseApiKey(key)) return m(msg("That key isn't in the right format."));
  return null;
}

const ERROR_COPY = {
  invalid_key: msg("That key isn't in the right format."),
  key_rejected: msg("This key is invalid or has been disabled. Contact your admin."),
  no_entitlement: msg("This key has no quota left. Contact your admin."),
  gateway_unavailable: msg("Can't reach Moss right now. Check your network and try again."),
  not_configured: msg("This version of Moss doesn't support enterprise keys. Update Moss."),
  not_signed_in: msg("Sign in with your enterprise key first."),
  persistence_failed: msg("Couldn't save the key on this computer. Try again."),
} as const;

/** Copy for a saved key the gateway no longer accepts; null while it is usable. */
export function mossEnterpriseKeyStatusNotice(
  status: "ready" | "auth-denied" | "no-entitlement" | "transport-degraded" | undefined,
): string | null {
  if (status === "auth-denied") return m(ERROR_COPY.key_rejected);
  if (status === "no-entitlement") return m(ERROR_COPY.no_entitlement);
  return null;
}

export function mossEnterpriseKeyErrorMessage(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  const copy =
    code && Object.hasOwn(ERROR_COPY, code) ? ERROR_COPY[code as keyof typeof ERROR_COPY] : null;
  return copy ? m(copy) : m(msg("Can't sign in with the enterprise key right now. Try again."));
}
