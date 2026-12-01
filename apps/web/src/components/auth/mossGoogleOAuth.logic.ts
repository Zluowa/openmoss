import { buildMossGoogleAuthLoopbackRedirectUrl } from "@moss/shared/supabaseMossAuth";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
const SUPABASE_PROJECT_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.supabase\.co$/u;
const OPAQUE_FLOW_ID = /^[A-Za-z0-9._~-]{32,512}$/u;
const PKCE_CHALLENGE = /^[A-Za-z0-9._~-]{43,128}$/u;

export class MossGoogleOAuthBoundaryError extends Error {
  readonly code: "authorization_result_invalid" | "authorization_open_failed";

  constructor(code: MossGoogleOAuthBoundaryError["code"], message: string) {
    super(message);
    this.name = "MossGoogleOAuthBoundaryError";
    this.code = code;
  }
}

function singleSearchValue(url: URL, name: string): string | null {
  const values = url.searchParams.getAll(name);
  return values.length === 1 ? (values[0] ?? null) : null;
}

export function requireSupabaseGoogleAuthorizationUrl(input: {
  readonly authorizationUrl: string;
  readonly flowId: string;
  readonly expiresAt: string;
  /** The desktop's loopback listener port when the flow was started with one. */
  readonly loopbackPort?: number | null;
  readonly now?: () => number;
}): string {
  const invalid = () =>
    new MossGoogleOAuthBoundaryError(
      "authorization_result_invalid",
      "Google sign-in could not be started safely.",
    );
  if (
    input.authorizationUrl !== input.authorizationUrl.trim() ||
    input.authorizationUrl.length === 0 ||
    input.authorizationUrl.length > 4_096 ||
    !OPAQUE_FLOW_ID.test(input.flowId)
  ) {
    throw invalid();
  }
  const loopbackRedirect =
    input.loopbackPort === undefined || input.loopbackPort === null
      ? null
      : buildMossGoogleAuthLoopbackRedirectUrl(input.loopbackPort);
  if (input.loopbackPort !== undefined && input.loopbackPort !== null && !loopbackRedirect) {
    throw invalid();
  }
  const expectedRedirect = `${loopbackRedirect ?? "moss://auth/callback"}?flow_id=${input.flowId}`;

  let url: URL;
  try {
    url = new URL(input.authorizationUrl);
  } catch {
    throw invalid();
  }
  if (
    url.protocol !== "https:" ||
    !SUPABASE_PROJECT_HOST.test(url.hostname) ||
    url.username !== "" ||
    url.password !== "" ||
    url.port !== "" ||
    url.pathname !== "/auth/v1/authorize" ||
    url.hash !== "" ||
    singleSearchValue(url, "provider") !== "google" ||
    singleSearchValue(url, "redirect_to") !== expectedRedirect ||
    url.searchParams.has("state") ||
    singleSearchValue(url, "code_challenge_method") !== "s256" ||
    !PKCE_CHALLENGE.test(singleSearchValue(url, "code_challenge") ?? "")
  ) {
    throw invalid();
  }

  const expiresAt = Date.parse(input.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= (input.now ?? Date.now)()) {
    throw invalid();
  }
  return input.authorizationUrl;
}

/** One short line: Google could not be reached, or its sign-in could not be opened. */
export function mossGoogleOAuthStartErrorMessage(error: unknown): string {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  return code === "network_error"
    ? m(msg("Can't reach Google."))
    : m(msg("Can't open Google sign-in. Try again."));
}

/** The desktop's one-use 127.0.0.1 listener, when this runs in the desktop app. */
export interface MossGoogleOAuthLoopback {
  readonly start: () => Promise<{ readonly port: number } | null>;
  readonly expect: (port: number, flowId: string, expiresAt: string) => Promise<boolean>;
  readonly close: () => Promise<void>;
}

export async function beginMossGoogleOAuth(input: {
  readonly start: (options: { readonly loopbackPort?: number }) => Promise<{
    readonly authorizationUrl: string;
    readonly flowId: string;
    readonly expiresAt: string;
  }>;
  readonly openExternal: (url: string) => Promise<boolean | void>;
  readonly onFlowOpened?: (flow: {
    readonly flowId: string;
    readonly expiresAt: string;
  }) => void | Promise<void>;
  /** Only given when the deployment allows the loopback return and a desktop bridge exists. */
  readonly loopback?: MossGoogleOAuthLoopback | null;
  readonly now?: () => number;
}): Promise<void> {
  const loopback = input.loopback ?? null;
  // The listener learns its flow id before the browser opens: port first, then the
  // server flow bound to that port, then the flow id handed to that same listener.
  let loopbackPort = loopback ? ((await loopback.start().catch(() => null))?.port ?? null) : null;
  try {
    let result = await input.start(loopbackPort === null ? {} : { loopbackPort });
    if (loopback && loopbackPort !== null) {
      const listening = await loopback
        .expect(loopbackPort, result.flowId, result.expiresAt)
        .catch(() => false);
      if (!listening) {
        // Today's moss:// return; the new flow replaces the one bound to the lost port.
        loopbackPort = null;
        await loopback.close().catch(() => undefined);
        result = await input.start({});
      }
    }
    const authorizationUrl = requireSupabaseGoogleAuthorizationUrl({
      ...result,
      loopbackPort,
      ...(input.now ? { now: input.now } : {}),
    });
    if ((await input.openExternal(authorizationUrl)) === false) {
      throw new MossGoogleOAuthBoundaryError(
        "authorization_open_failed",
        "Google sign-in could not be opened.",
      );
    }
    await input.onFlowOpened?.({ flowId: result.flowId, expiresAt: result.expiresAt });
  } catch (error) {
    // A sign-in that never reached the browser leaves no listener behind.
    if (loopback && loopbackPort !== null) await loopback.close().catch(() => undefined);
    throw error;
  }
}

const PASTE_MAX_LENGTH = 16_384;
const PASTE_CODE_MAX_LENGTH = 4_096;
const BARE_CODE = /^[A-Za-z0-9._~-]{8,4096}$/u;
const OAUTH_ERROR = /^[A-Za-z0-9_]{1,64}$/u;
const PASTE_PARAMETERS = new Set(["code", "flow_id", "error", "error_code", "error_description"]);

export type MossGoogleOAuthPasteResult =
  | {
      readonly ok: true;
      readonly search:
        | { readonly code: string; readonly flowId: string }
        | { readonly oauthError: "access_denied" | "failed"; readonly flowId: string };
    }
  | { readonly ok: false; readonly reason: "no_flow" | "wrong_flow" | "invalid" };

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit <= 0x1f || codeUnit === 0x7f) return true;
  }
  return false;
}

function isPastedCallbackLocation(url: URL): boolean {
  if (url.username !== "" || url.password !== "") return false;
  if (url.protocol === "moss:") {
    return url.host === "auth" && url.pathname === "/callback";
  }
  return (
    url.protocol === "http:" &&
    /^[0-9]{4,5}$/u.test(url.port) &&
    buildMossGoogleAuthLoopbackRedirectUrl(Number(url.port)) === `${url.origin}${url.pathname}`
  );
}

/**
 * Reads what someone pasted when the browser did not return to Moss: a moss:// or
 * http://127.0.0.1 callback link, or a bare code. It is only ever for the sign-in
 * waiting right now; a link from any other flow is refused.
 */
export function parseMossGoogleOAuthPaste(
  raw: string,
  waitingFlowId: string | null,
): MossGoogleOAuthPasteResult {
  if (waitingFlowId === null || !OPAQUE_FLOW_ID.test(waitingFlowId)) {
    return { ok: false, reason: "no_flow" };
  }
  const value = raw.trim();
  if (value.length === 0 || value.length > PASTE_MAX_LENGTH || hasControlCharacter(value)) {
    return { ok: false, reason: "invalid" };
  }
  if (!value.includes("://")) {
    return BARE_CODE.test(value)
      ? { ok: true, search: { code: value, flowId: waitingFlowId } }
      : { ok: false, reason: "invalid" };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!isPastedCallbackLocation(url)) return { ok: false, reason: "invalid" };
  const names = [...url.searchParams.keys()];
  if (names.some((name) => !PASTE_PARAMETERS.has(name)) || new Set(names).size !== names.length) {
    return { ok: false, reason: "invalid" };
  }
  const flowId = url.searchParams.get("flow_id");
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (flowId === null || !OPAQUE_FLOW_ID.test(flowId)) return { ok: false, reason: "invalid" };

  let search: Extract<MossGoogleOAuthPasteResult, { ok: true }>["search"];
  if (error !== null) {
    // Auth repeats a failure in the fragment; only the fixed outcome is kept.
    if (code !== null || !OAUTH_ERROR.test(error)) return { ok: false, reason: "invalid" };
    search = { oauthError: error === "access_denied" ? "access_denied" : "failed", flowId };
  } else {
    if (
      code === null ||
      code.trim().length === 0 ||
      code.length > PASTE_CODE_MAX_LENGTH ||
      hasControlCharacter(code) ||
      url.hash !== "" ||
      url.searchParams.has("error_code") ||
      url.searchParams.has("error_description")
    ) {
      return { ok: false, reason: "invalid" };
    }
    search = { code, flowId };
  }
  if (flowId !== waitingFlowId) return { ok: false, reason: "wrong_flow" };
  return { ok: true, search };
}
