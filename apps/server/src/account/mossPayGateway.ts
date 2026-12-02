import { Data } from "effect";
import type { MossManagedGatewayAuthority } from "../provider/mossManagedGatewayTrust";
import {
  fetchViaMossServiceEntries,
  mossCnPayEntries,
  type MossServiceEntryRouter,
} from "./mossServiceEntries";

// Moss 会员/积分支付的网关客户端。moss server 不直接碰微信支付或 Stripe，
// 而是把请求转发到该账号区域的 /moss-pay/* 路由，用 gateway access token 鉴权。
// 国内手机号走广州源站 WeChat Native；Google 走全球 Stripe Checkout。
// 档位/积分包数字由该账号 authority 所属数据库配置。

export type MossPayErrorCode =
  | "not_configured"
  | "unauthorized"
  | "gateway_unavailable"
  | "gateway_error"
  | "payment_refused"
  | "unsupported_endpoint"
  | "order_expired"
  | "checkout_retry_expired"
  | "invalid_response";

const PAYMENT_REFUSED_ERRORS = new Set([
  "payment_refused",
  "subscription_exists",
  "no_active_subscription",
  "target_plan_not_higher",
  "target_plan_not_lower",
  "auto_renew_not_enabled",
  "auto_renew_monthly_only",
  "payment_unavailable",
  "alipay_single_amount_cap_exceeded",
  "plan_retired",
  "plan_not_released",
  "packs_not_released",
  "subscriptions_not_released",
  "annual_not_available",
  "yearly_margin_exceeded",
  "invalid_rail",
  "invalid_item",
  "invalid_plan",
  "plan_market_mismatch",
  "pack_market_mismatch",
]);

const SAFE_REASON_PATTERN = /^[a-z0-9_]{1,64}$/u;

function safeMachineReason(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_REASON_PATTERN.test(value) ? value : undefined;
}

export class MossPayError extends Data.TaggedError("MossPayError")<{
  readonly code: MossPayErrorCode;
  readonly message: string;
  readonly reason?: string;
  readonly realm?: MossManagedGatewayAuthority;
  readonly cause?: unknown;
}> {}

export interface MossPayGatewayOrder {
  readonly outTradeNo: string;
  readonly codeUrl?: string;
}

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

const phonePayNotConfigured = () =>
  new MossPayError({
    code: "not_configured",
    realm: "memfire-phone",
    message: "微信支付暂不可用，请稍后重试。",
  });

/**
 * Route using the validated credential realm, never a model hostname heuristic.
 * Phone payments require their own explicit endpoint (and use only the entries
 * listed for payments, in their failover order). A model gateway migration
 * cannot silently move the WeChat endpoint or capture Google account tokens.
 */
export function resolveMossPayBaseUrl(
  input: { readonly realm: MossManagedGatewayAuthority; readonly modelGatewayUrl: string },
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (input.realm === "memfire-phone") {
    const entries = mossCnPayEntries(env);
    if (entries) return entries.current();
    throw phonePayNotConfigured();
  }
  if (input.realm !== "supabase-google") {
    throw new MossPayError({
      code: "not_configured",
      message: "A verified payment account realm is required.",
    });
  }
  // modelGatewayUrl 形如 https://host/functions/v1/moss-model-gateway/v1
  // moss-pay 路由形如  https://host/functions/v1/moss-pay/...
  const url = new URL(input.modelGatewayUrl);
  const path = url.pathname.replace(/\/moss-model-gateway\/?.*$/, "");
  url.pathname = `${path}/moss-pay`;
  url.search = "";
  url.hash = "";
  return trimTrailingSlash(url.toString());
}

async function parseJson(resp: Response): Promise<Record<string, unknown>> {
  const text = await resp.text();
  try {
    const value = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function mossPayFetch(input: {
  readonly realm: MossManagedGatewayAuthority;
  readonly modelGatewayUrl: string;
  readonly accessToken: string | null;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: Record<string, unknown>;
  readonly allowConflictErrors?: ReadonlyArray<string>;
  /** The CN payment entries; tests pass their own. */
  readonly phonePayEntries?: MossServiceEntryRouter | null;
}): Promise<Record<string, unknown>> {
  const phoneEntries =
    input.realm === "memfire-phone"
      ? input.phonePayEntries === undefined
        ? mossCnPayEntries()
        : input.phonePayEntries
      : null;
  if (input.realm === "memfire-phone" && !phoneEntries) throw phonePayNotConfigured();
  const base = phoneEntries ? await phoneEntries.ensure() : resolveMossPayBaseUrl(input);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (input.accessToken) headers.Authorization = `Bearer ${input.accessToken}`;
  if (input.body) headers["Content-Type"] = "application/json";
  const send = (entry: string) =>
    fetch(`${entry}${input.path}`, {
      method: input.method,
      headers,
      ...(input.body ? { body: JSON.stringify(input.body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  const unreachable = (cause: unknown) =>
    new MossPayError({
      code: "gateway_unavailable",
      message: "The Moss payment service is unreachable right now.",
      cause,
    });
  // Below HTTP only, the entry becomes suspect and the entries are re-checked. A read (GET:
  // catalog, order status) is tried once on the next usable entry; anything else, an order
  // above all, is never sent twice: it reports the outage and the next attempt uses it.
  let resp: Response;
  try {
    resp = await fetchViaMossServiceEntries({
      entry: base,
      send,
      retryOnNextEntry: input.method === "GET",
      router: phoneEntries,
    });
  } catch (cause) {
    throw unreachable(cause);
  }
  const json = await parseJson(resp);
  if (resp.status === 401 || resp.status === 403) {
    throw new MossPayError({
      code: "unauthorized",
      message: "A valid Moss account session is required to use payments.",
    });
  }
  if (!resp.ok) {
    if (
      resp.status === 409 &&
      typeof json.error === "string" &&
      input.allowConflictErrors?.includes(json.error)
    ) {
      return json;
    }
    if (resp.status === 409 && json.error === "media_checkout_retry_expired") {
      throw new MossPayError({
        code: "checkout_retry_expired",
        message: "This checkout request expired. Close it and start a new top-up to continue.",
      });
    }
    if (
      (resp.status === 400 || resp.status === 409 || resp.status === 410) &&
      (json.error === "order_expired" || json.code === "order_expired")
    ) {
      throw new MossPayError({
        code: "order_expired",
        message: "This payment order has expired. Please start a new payment.",
      });
    }
    if (resp.status === 404 && json.error === "unsupported_endpoint") {
      throw new MossPayError({
        code: "unsupported_endpoint",
        message: "The requested Moss payment endpoint is unavailable.",
      });
    }
    if (
      (resp.status === 400 || resp.status === 409) &&
      (json.code === "payment_refused" ||
        (typeof json.error === "string" && PAYMENT_REFUSED_ERRORS.has(json.error)))
    ) {
      const reason = safeMachineReason(json.reason) ?? safeMachineReason(json.error);
      throw new MossPayError({
        code: "payment_refused",
        ...(reason !== undefined ? { reason } : {}),
        message: "Payment request refused.",
      });
    }
    throw new MossPayError({
      code: "gateway_error",
      message:
        typeof json.error === "string"
          ? `Payment service error: ${json.error}`
          : `Payment service returned ${resp.status}.`,
    });
  }
  return json;
}
