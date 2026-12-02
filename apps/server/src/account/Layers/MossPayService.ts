import type {
  MossAccountNotification,
  MossAccountNotificationType,
  MossPayAddonPack,
  MossPayBillingCycle,
  MossPayCancelSubscriptionInput,
  MossPayCancelSubscriptionResult,
  MossPayCatalog,
  MossPayCloseOrderInput,
  MossPayCloseOrderResult,
  MossPayCreateOrderInput,
  MossPayCreateSubscriptionInput,
  MossPayCurrentSubscription,
  MossPayDismissNotificationInput,
  MossPayDismissNotificationResult,
  MossPayDowngradeSubscriptionInput,
  MossPayDowngradeSubscriptionResult,
  MossPayGetOrderInput,
  MossPayOrder,
  MossPayOrderKind,
  MossPayOrderRefundStatus,
  MossPayPaymentHistory,
  MossPayPaymentRecord,
  MossPayPaymentRecordRail,
  MossPayQuota,
  MossPaySubscription,
  MossPaySubscriptionCheckout,
  MossPaySubscriptionPlan,
  MossPaySubscriptionRailId,
  MossPaySubscriptionStatus,
  MossPaySubscriptionTier,
  MossPayUpgradeSubscriptionInput,
} from "@moss/contracts";
import { MossPayMediaTopupPackage, MossPayMediaWallet, MossMediaNanoCny } from "@moss/contracts";
import { MOSS_CLOUD_REGION_HEADER } from "@moss/shared/mossProductionPublicConfig";
import { Effect, Layer, Option, Schema } from "effect";

import { MossEnterpriseKeyAccount } from "../Services/MossEnterpriseKeyAccount";
import { MossPhoneAccountService } from "../Services/MossPhoneAccountService";
import type {
  MossMemFirePhoneAuthorityCredential,
  MossPhoneAccountServiceShape,
} from "../Services/MossPhoneAccountService";
import { MossCloudAccountService } from "../Services/MossCloudAccountService";
import type {
  MossCloudAccountServiceShape,
  MossSupabaseGoogleAuthorityCredential,
} from "../Services/MossCloudAccountService";
import { MossAccountServiceError } from "../mossAccountErrors";
import { MossCloudAccountServiceError } from "../mossCloudAccountErrors";
import { MossPayError, mossPayFetch } from "../mossPayGateway";
import {
  fetchViaMossServiceEntries,
  isMossRealtimeRelayEntry,
  mossRealtimeRelayEntries,
  parseMossRealtimeRelayEntry,
} from "../mossServiceEntries";
import {
  MossPayService,
  type MossPayAccountTier,
  type MossPayServiceShape,
} from "../Services/MossPayService";
import { isTrustedMossManagedGatewayUrlForAuthority } from "../../provider/mossManagedGatewayTrust";
import { syncSavedMossManagedAccountTier } from "../../provider/mossManagedModelResolution";
import { ServerSettingsService } from "../../serverSettings";

const SAFE_MOSS_PAY_ERROR_MESSAGES = {
  not_configured: "The Moss payment service is not configured on this server.",
  unauthorized: "A valid Moss account session is required to use payments.",
  gateway_unavailable: "The Moss payment service is unreachable right now.",
  gateway_error: "The Moss payment request failed.",
  payment_refused: "Payment request refused.",
  unsupported_endpoint: "The requested Moss payment endpoint is unavailable.",
  order_expired: "This payment order has expired. Please start a new payment.",
  checkout_retry_expired:
    "This checkout request expired. Close it and start a new top-up to continue.",
  invalid_response: "The Moss payment service returned an invalid response.",
} as const;

export const sanitizeMossPayError = (cause: unknown): MossPayError => {
  if (cause instanceof MossPayError) {
    return new MossPayError({
      code: cause.code,
      ...(cause.reason === undefined ? {} : { reason: cause.reason }),
      ...(cause.realm === undefined ? {} : { realm: cause.realm }),
      message:
        cause.code === "not_configured" && cause.realm === "memfire-phone"
          ? "微信支付暂不可用，请稍后重试。"
          : SAFE_MOSS_PAY_ERROR_MESSAGES[cause.code],
    });
  }
  const authenticationFailure =
    cause instanceof MossCloudAccountServiceError || cause instanceof MossAccountServiceError;
  const temporarilyUnavailable =
    (cause instanceof MossCloudAccountServiceError && cause.code === "network_error") ||
    (cause instanceof MossAccountServiceError &&
      cause.code === "authentication_service_unavailable");
  return new MossPayError({
    code: temporarilyUnavailable
      ? "gateway_unavailable"
      : authenticationFailure
        ? "unauthorized"
        : "gateway_error",
    message: temporarilyUnavailable
      ? SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_unavailable
      : authenticationFailure
        ? SAFE_MOSS_PAY_ERROR_MESSAGES.unauthorized
        : SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_error,
  });
};

export const toMossPayError = sanitizeMossPayError;

/**
 * Resolves exactly one account credential for a payment/quota request. The
 * phone service serializes validation and token resolution, avoiding an
 * identity-switch race. Cloud is consulted only for a typed signed-out result;
 * transient or persistence failures never substitute another credential.
 */
export type MossPayAuthorityCredential =
  | MossMemFirePhoneAuthorityCredential
  | MossSupabaseGoogleAuthorityCredential;

export function resolveMossPayAuthorityCredential(input: {
  readonly phoneAccount: Pick<MossPhoneAccountServiceShape, "getAuthorityCredential"> &
    Partial<Pick<MossPhoneAccountServiceShape, "getSession">>;
  readonly cloudAccount: Pick<MossCloudAccountServiceShape, "getAuthorityCredential"> &
    Partial<Pick<MossCloudAccountServiceShape, "getState">>;
}): Effect.Effect<
  MossPayAuthorityCredential,
  MossAccountServiceError | MossCloudAccountServiceError
> {
  const resolvePhoneFirst = (): Effect.Effect<
    MossPayAuthorityCredential,
    MossAccountServiceError | MossCloudAccountServiceError
  > =>
    input.phoneAccount.getAuthorityCredential().pipe(
      Effect.flatMap((credential) =>
        credential.realm === "memfire-phone"
          ? Effect.succeed<MossPayAuthorityCredential>(credential)
          : Effect.fail(
              new MossAccountServiceError({
                code: "invalid_authentication_response",
                message: "The phone account authority is invalid.",
              }),
            ),
      ),
      Effect.catch(
        (
          error,
        ): Effect.Effect<
          MossPayAuthorityCredential,
          MossAccountServiceError | MossCloudAccountServiceError
        > =>
          error.code !== "authentication_required"
            ? Effect.fail(error)
            : input.cloudAccount.getAuthorityCredential().pipe(
                Effect.flatMap((credential) =>
                  credential.realm === "supabase-google"
                    ? Effect.succeed<MossPayAuthorityCredential>(credential)
                    : Effect.fail(
                        new MossCloudAccountServiceError({
                          code: "provider_error",
                          message: "The Google account authority is invalid.",
                        }),
                      ),
                ),
              ),
      ),
    );

  if (!input.phoneAccount.getSession || !input.cloudAccount.getState) {
    return resolvePhoneFirst();
  }

  return Effect.all([
    Effect.result(input.phoneAccount.getSession()),
    Effect.result(input.cloudAccount.getState()),
  ]).pipe(
    Effect.flatMap(([phoneResult, cloudResult]) => {
      const preferGlobal =
        phoneResult._tag === "Success" &&
        cloudResult._tag === "Success" &&
        cloudResult.success.authenticated === true &&
        cloudResult.success.account !== null &&
        (cloudResult.success.activeRealm === "global" ||
          phoneResult.success.activeRealm === "global");
      if (!preferGlobal) {
        return resolvePhoneFirst();
      }
      return input.cloudAccount.getAuthorityCredential().pipe(
        Effect.flatMap((credential) =>
          credential.realm === "supabase-google"
            ? Effect.succeed<MossPayAuthorityCredential>(credential)
            : Effect.fail(
                new MossCloudAccountServiceError({
                  code: "provider_error",
                  message: "The Google account authority is invalid.",
                }),
              ),
        ),
        Effect.catch(
          (
            error,
          ): Effect.Effect<
            MossPayAuthorityCredential,
            MossAccountServiceError | MossCloudAccountServiceError
          > =>
            error.code !== "authentication_required"
              ? Effect.fail(error)
              : input.phoneAccount.getAuthorityCredential().pipe(
                  Effect.flatMap((credential) =>
                    credential.realm === "memfire-phone"
                      ? Effect.succeed<MossPayAuthorityCredential>(credential)
                      : Effect.fail(
                          new MossAccountServiceError({
                            code: "invalid_authentication_response",
                            message: "The phone account authority is invalid.",
                          }),
                        ),
                  ),
                ),
        ),
      );
    }),
  );
}

const asArray = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null,
      )
    : [];

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const firstDefined = (...values: ReadonlyArray<unknown>): unknown =>
  values.find((value) => value !== undefined && value !== null);

const asSafeString = (value: unknown, maxLength = 80): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null;
};

const asIsoDateTime = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
};

const asNonNegativeInteger = (value: unknown, fallback = 0): number => {
  if (value === "" || value === null || value === undefined) return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
};

const asNonNegativeNumber = (value: unknown, fallback = 0): number => {
  if (value === "" || value === null || value === undefined) return fallback;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

const asNullableNonNegativeInteger = (value: unknown): number | null => {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
};

const asPositiveInteger = (value: unknown): number | null => {
  const parsed = asNullableNonNegativeInteger(value);
  return parsed !== null && parsed > 0 ? parsed : null;
};

const asStringArray = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value)
    ? value.flatMap((entry) => {
        const normalized = asSafeString(entry, 200);
        return normalized === null ? [] : [normalized];
      })
    : [];

const asQuotaPolicyMode = (value: unknown): "metered" | "unlimited" | "unavailable" =>
  value === "metered" || value === "unlimited" ? value : "unavailable";

const WEIGHTED_PLAN_FALLBACKS = {
  basic: { monthly: 87, fiveHour: 12, weekly: 24, tasks: 30 },
  plus: { monthly: 174, fiveHour: 24, weekly: 48, tasks: 60 },
  pro: { monthly: 435, fiveHour: 60, weekly: 120, tasks: 150 },
  max: { monthly: 1_044, fiveHour: 144, weekly: 288, tasks: 360 },
} as const;

function creditLimitFromPlanRow(
  row: Record<string, unknown>,
  directSnakeKey: string,
  directCamelKey: string,
  microsKey: string,
  fallback: number,
): number {
  const direct = firstDefined(row[directSnakeKey], row[directCamelKey]);
  if (direct !== undefined) return asNonNegativeNumber(direct, fallback);
  const micros = asNonNegativeNumber(row[microsKey], Number.NaN);
  return Number.isNaN(micros) ? fallback : micros / 1_000_000;
}

function weightedPlanPolicy(code: string, row: Record<string, unknown>) {
  const fallback = WEIGHTED_PLAN_FALLBACKS[code as keyof typeof WEIGHTED_PLAN_FALLBACKS] ?? {
    monthly: 0,
    fiveHour: 0,
    weekly: 0,
    tasks: 0,
  };
  const isCostBudgetV1 = row.billing_model === "cost_budget_v1";
  const isWeightedV1 = row.billing_model === "weighted_credits_v1";
  const costCentLimit = (key: string, fallbackValue: number): number => {
    // NULL is the authority saying it has no number: lifetime plans have no rolling windows, and
    // a monthly budget needs an exchange rate. Only a column it doesn't have yet falls back.
    if (row[key] === null) return 0;
    const nanoUsd = asNonNegativeNumber(row[key], Number.NaN);
    return Number.isNaN(nanoUsd) ? fallbackValue : nanoUsd / 10_000_000;
  };
  return {
    billingModel: isCostBudgetV1 ? ("cost_budget_v1" as const) : ("weighted_credits_v1" as const),
    monthlyCreditLimit: isCostBudgetV1
      ? costCentLimit("monthly_service_cost_limit_nano_usd", fallback.monthly)
      : isWeightedV1
        ? creditLimitFromPlanRow(
            row,
            "monthly_credit_limit",
            "monthlyCreditLimit",
            "monthly_credit_limit_micros",
            fallback.monthly,
          )
        : fallback.monthly,
    fiveHourCreditLimit: isCostBudgetV1
      ? costCentLimit("five_hour_service_cost_limit_nano_usd", fallback.fiveHour)
      : isWeightedV1
        ? creditLimitFromPlanRow(
            row,
            "five_hour_credit_limit",
            "fiveHourCreditLimit",
            "five_hour_credit_limit_micros",
            fallback.fiveHour,
          )
        : fallback.fiveHour,
    weeklyCreditLimit: isCostBudgetV1
      ? costCentLimit("weekly_service_cost_limit_nano_usd", fallback.weekly)
      : isWeightedV1
        ? creditLimitFromPlanRow(
            row,
            "weekly_credit_limit",
            "weeklyCreditLimit",
            "weekly_credit_limit_micros",
            fallback.weekly,
          )
        : fallback.weekly,
    standardTaskEstimate:
      isWeightedV1 || isCostBudgetV1
        ? asNonNegativeInteger(row.standard_task_estimate, fallback.tasks)
        : fallback.tasks,
  };
}

export function paymentMethodsForRealm(
  realm: MossPayAuthorityCredential["realm"],
): MossPayCatalog["paymentMethods"] {
  return realm === "supabase-google"
    ? [{ id: "stripe_checkout", displayName: "Stripe", kind: "hosted" }]
    : [{ id: "wechat_pay", displayName: "提市微信支付", kind: "qr" }];
}

/** The authority says whether its rail is open. A deployment that sends no list implies it is. */
export function catalogPaymentMethods(
  json: Record<string, unknown>,
  realm: MossPayAuthorityCredential["realm"],
): MossPayCatalog["paymentMethods"] {
  const rails = paymentMethodsForRealm(realm);
  if (!Array.isArray(json.payment_methods)) return rails;
  const offered = asArray(json.payment_methods).map((method) => method.id);
  return rails.filter((rail) => offered.includes(rail.id));
}

const VALID_SUBSCRIPTION_TIERS = new Set<MossPaySubscriptionTier>(["go", "pro", "max", "ultra"]);
const VALID_SUBSCRIPTION_RAILS = new Set<MossPaySubscriptionRailId>([
  "wechat_papay",
  "alipay_cycle",
  "stripe",
]);
const VALID_SUBSCRIPTION_STATUSES = new Set<MossPaySubscriptionStatus>([
  "signing",
  "active",
  "renewal_due",
  "past_due",
  "cancelled",
  "expired",
]);
const VALID_PAYMENT_RECORD_RAILS = new Set<MossPayPaymentRecordRail>([
  "wechat_pay",
  "alipay",
  "wechat_papay",
  "alipay_cycle",
  "stripe_checkout",
  "stripe",
]);

function normalizeSubscriptionPlans(raw: unknown): ReadonlyArray<MossPaySubscriptionPlan> {
  return asArray(raw).flatMap((row) => {
    const code = asSafeString(row.code, 64);
    const market = row.market === "cn" || row.market === "global" ? row.market : null;
    const tier =
      typeof row.tier === "string" &&
      VALID_SUBSCRIPTION_TIERS.has(row.tier as MossPaySubscriptionTier)
        ? (row.tier as MossPaySubscriptionTier)
        : null;
    const displayName = asSafeString(firstDefined(row.display_name, row.displayName), 64);
    const currency = row.currency === "CNY" || row.currency === "USD" ? row.currency : null;
    const monthlyPriceMinor = asPositiveInteger(
      firstDefined(row.monthly_price_minor, row.monthlyPriceMinor),
    );
    const rawAnnual = firstDefined(row.annual_price_minor, row.annualPriceMinor);
    const annualPriceMinor =
      rawAnnual === null || rawAnnual === undefined ? null : asPositiveInteger(rawAnnual);
    const rawMultiple = firstDefined(row.display_multiple, row.displayMultiple);
    const displayMultiple =
      rawMultiple === null || rawMultiple === undefined ? null : asPositiveInteger(rawMultiple);
    if (!code || !market || !tier || !displayName || !currency || monthlyPriceMinor === null) {
      return [];
    }
    return [
      {
        code,
        market,
        tier,
        displayName,
        displayMultiple,
        currency,
        monthlyPriceMinor,
        annualPriceMinor,
        taxExclusive: Boolean(firstDefined(row.tax_exclusive, row.taxExclusive, false)),
        sortOrder: Number(firstDefined(row.sort_order, row.sortOrder, 0)),
      },
    ];
  });
}

function normalizeAddonPacks(raw: unknown): ReadonlyArray<MossPayAddonPack> {
  return asArray(raw).flatMap((row) => {
    const code = asSafeString(row.code, 64);
    const market = row.market === "cn" || row.market === "global" ? row.market : null;
    const displayName = asSafeString(firstDefined(row.display_name, row.displayName), 64);
    const rawMultiple = firstDefined(row.display_multiple, row.displayMultiple);
    const displayMultiple =
      rawMultiple === null || rawMultiple === undefined ? null : asPositiveInteger(rawMultiple);
    const currency = row.currency === "CNY" || row.currency === "USD" ? row.currency : null;
    const priceMinor = asPositiveInteger(firstDefined(row.price_minor, row.priceMinor));
    if (!code || !market || !displayName || !currency || priceMinor === null) {
      return [];
    }
    return [
      {
        code,
        market,
        displayName,
        displayMultiple,
        currency,
        priceMinor,
        expires: false as const,
        taxExclusive: Boolean(firstDefined(row.tax_exclusive, row.taxExclusive, false)),
        sortOrder: Number(firstDefined(row.sort_order, row.sortOrder, 0)),
      },
    ];
  });
}

export function normalizeMossPaySubscription(raw: unknown): MossPaySubscription | null {
  if (raw === null || raw === undefined) return null;
  const row = asRecord(raw);
  const id = asSafeString(row.id, 128);
  const planCode = asSafeString(firstDefined(row.plan_code, row.planCode), 64);
  const rawNextPlanCode = firstDefined(row.next_plan_code, row.nextPlanCode);
  const nextPlanCode =
    rawNextPlanCode === null || rawNextPlanCode === undefined
      ? null
      : asSafeString(rawNextPlanCode, 64);
  const requiresResign = firstDefined(row.requires_resign, row.requiresResign);
  const billingCycle = firstDefined(row.billing_cycle, row.billingCycle);
  const rail = row.rail;
  const status = row.status;
  const amountMinor = asPositiveInteger(firstDefined(row.amount_minor, row.amountMinor));
  const monthlyAmountMinor = asPositiveInteger(
    firstDefined(row.monthly_amount_minor, row.monthlyAmountMinor),
  );
  const currency = row.currency === "USD" ? "USD" : row.currency === "CNY" ? "CNY" : null;
  const createdAt = asIsoDateTime(firstDefined(row.created_at, row.createdAt));
  if (
    !id ||
    !planCode ||
    (billingCycle !== "monthly" && billingCycle !== "yearly") ||
    typeof rail !== "string" ||
    !VALID_SUBSCRIPTION_RAILS.has(rail as MossPaySubscriptionRailId) ||
    typeof status !== "string" ||
    !VALID_SUBSCRIPTION_STATUSES.has(status as MossPaySubscriptionStatus) ||
    amountMinor === null ||
    monthlyAmountMinor === null ||
    !currency ||
    !createdAt
  ) {
    return null;
  }
  const rawContractId = firstDefined(row.contract_id, row.contractId);
  return {
    id,
    planCode,
    ...(rawNextPlanCode !== undefined ? { nextPlanCode } : {}),
    ...(typeof requiresResign === "boolean" ? { requiresResign } : {}),
    billingCycle,
    rail: rail as MossPaySubscriptionRailId,
    status: status as MossPaySubscriptionStatus,
    contractId:
      rawContractId === null || rawContractId === undefined
        ? null
        : asSafeString(rawContractId, 200),
    amountMinor,
    monthlyAmountMinor,
    currency,
    periodIndex: asNonNegativeInteger(firstDefined(row.period_index, row.periodIndex), 0),
    currentPeriodStart: asIsoDateTime(
      firstDefined(row.current_period_start, row.currentPeriodStart),
    ),
    currentPeriodEnd: asIsoDateTime(firstDefined(row.current_period_end, row.currentPeriodEnd)),
    quotaPeriodStart: asIsoDateTime(firstDefined(row.quota_period_start, row.quotaPeriodStart)),
    quotaPeriodEnd: asIsoDateTime(firstDefined(row.quota_period_end, row.quotaPeriodEnd)),
    graceUntil: asIsoDateTime(firstDefined(row.grace_until, row.graceUntil)),
    createdAt,
  };
}

export function normalizeMossPaySubscriptionCheckout(
  json: Record<string, unknown>,
): MossPaySubscriptionCheckout {
  const subscriptionId = asSafeString(firstDefined(json.subscription_id, json.subscriptionId), 128);
  const outTradeNo = asSafeString(firstDefined(json.out_trade_no, json.outTradeNo), 64);
  const planCode = asSafeString(firstDefined(json.plan_code, json.planCode), 64);
  const billingCycle = firstDefined(json.billing_cycle, json.billingCycle);
  const rail = json.rail;
  const amountMinor = asPositiveInteger(firstDefined(json.amount_minor, json.amountMinor));
  const monthlyAmountMinor = asPositiveInteger(
    firstDefined(json.monthly_amount_minor, json.monthlyAmountMinor, amountMinor),
  );
  const currency = json.currency === "USD" ? "USD" : json.currency === "CNY" ? "CNY" : null;
  const status = json.status;
  if (
    !subscriptionId ||
    !outTradeNo ||
    !planCode ||
    (billingCycle !== "monthly" && billingCycle !== "yearly") ||
    (rail !== "wechat_papay" && rail !== "alipay_cycle") ||
    amountMinor === null ||
    monthlyAmountMinor === null ||
    !currency ||
    typeof status !== "string" ||
    !VALID_SUBSCRIPTION_STATUSES.has(status as MossPaySubscriptionStatus)
  ) {
    throw invalidAuthorityResponse();
  }
  const rawCodeUrl = firstDefined(json.code_url, json.codeUrl);
  return {
    subscriptionId,
    outTradeNo,
    planCode,
    billingCycle,
    rail,
    amountMinor,
    monthlyAmountMinor,
    currency,
    status: status as MossPaySubscriptionStatus,
    codeUrl: typeof rawCodeUrl === "string" && rawCodeUrl.trim().length > 0 ? rawCodeUrl : null,
  };
}

function asBillingCycle(value: unknown): MossPayBillingCycle | null {
  return value === "monthly" || value === "yearly" || value === "once" ? value : null;
}

function asPaymentRecordRail(value: unknown): MossPayPaymentRecordRail | null {
  return typeof value === "string" &&
    VALID_PAYMENT_RECORD_RAILS.has(value as MossPayPaymentRecordRail)
    ? (value as MossPayPaymentRecordRail)
    : null;
}

function asPaymentHistoryOrderType(
  rawOrderKind: unknown,
  rawOrderType: unknown,
): MossPayPaymentRecord["orderType"] | null {
  const value = rawOrderKind ?? rawOrderType;
  if (value === "media_topup") return null;
  if (value === "plan_upgrade") return "plan_upgrade";
  if (value === "subscription") return "subscription";
  if (value === "points" || value === "pack") return "pack";
  if (value === "plan") return "plan";
  return null;
}

function asPaymentHistoryStatus(value: unknown): MossPayPaymentRecord["status"] | null {
  return value === "paid" || value === "fulfilled" || value === "refunding" || value === "refunded"
    ? value
    : null;
}

export function normalizeMossPayGatewayOrdersHistory(raw: unknown): MossPayPaymentHistory {
  const records: MossPayPaymentRecord[] = [];
  for (const order of asArray(raw)) {
    const status = asPaymentHistoryStatus(order.status);
    if (!status) continue;
    const orderType = asPaymentHistoryOrderType(
      firstDefined(order.order_kind, order.orderKind),
      firstDefined(order.order_type, order.orderType),
    );
    if (!orderType) continue;
    const outTradeNo = asSafeString(firstDefined(order.out_trade_no, order.outTradeNo), 64);
    const itemCode = asSafeString(
      firstDefined(order.item_code, order.itemCode, order.plan_code, order.planCode),
      64,
    );
    const displayName = asSafeString(firstDefined(order.display_name, order.displayName), 80);
    const amountMinor = asPositiveInteger(
      firstDefined(order.amount_minor, order.amountMinor, order.amount_fen),
    );
    const paidAt = asIsoDateTime(
      firstDefined(order.paid_at, order.paidAt, order.fulfilled_at, order.created_at),
    );
    if (!outTradeNo || !itemCode || amountMinor === null || !paidAt) continue;
    records.push({
      id: outTradeNo,
      paidAt,
      itemCode,
      ...(displayName !== null ? { displayName } : {}),
      orderType,
      billingCycle:
        orderType === "pack"
          ? "once"
          : asBillingCycle(firstDefined(order.billing_cycle, order.billingCycle)),
      amountMinor,
      currency: order.currency === "USD" ? "USD" : "CNY",
      rail: asPaymentRecordRail(order.rail),
      status,
    });
  }
  records.sort((a, b) => Date.parse(b.paidAt) - Date.parse(a.paidAt));
  return { records };
}

export function normalizeMossPayPaymentHistory(input: {
  readonly orders: ReadonlyArray<Record<string, unknown>>;
  readonly charges: ReadonlyArray<Record<string, unknown>>;
  readonly subscriptions: ReadonlyArray<Record<string, unknown>>;
}): MossPayPaymentHistory {
  const subsById = new Map<string, Record<string, unknown>>();
  for (const sub of input.subscriptions) {
    const id = asSafeString(sub.id, 128);
    if (id) subsById.set(id, sub);
  }

  const seenTradeNos = new Set<string>();
  const records: MossPayPaymentRecord[] = [];

  for (const order of input.orders) {
    const status = asPaymentHistoryStatus(order.status);
    if (!status) continue;
    const orderType = asPaymentHistoryOrderType(
      firstDefined(order.order_kind, order.orderKind),
      firstDefined(order.order_type, order.orderType),
    );
    if (!orderType) continue;
    const outTradeNo = asSafeString(firstDefined(order.out_trade_no, order.outTradeNo), 64);
    const itemCode = asSafeString(firstDefined(order.item_code, order.itemCode), 64);
    const displayName = asSafeString(firstDefined(order.display_name, order.displayName), 80);
    const amountMinor = asPositiveInteger(
      firstDefined(order.amount_fen, order.amount_minor, order.amountMinor),
    );
    const paidAt = asIsoDateTime(
      firstDefined(order.paid_at, order.paidAt, order.fulfilled_at, order.created_at),
    );
    if (!outTradeNo || !itemCode || amountMinor === null || !paidAt) continue;
    seenTradeNos.add(outTradeNo);
    records.push({
      id: outTradeNo,
      paidAt,
      itemCode,
      ...(displayName !== null ? { displayName } : {}),
      orderType,
      billingCycle:
        orderType === "pack"
          ? "once"
          : asBillingCycle(firstDefined(order.billing_cycle, order.billingCycle)),
      amountMinor,
      currency: order.currency === "USD" ? "USD" : "CNY",
      rail: asPaymentRecordRail(order.rail),
      status,
    });
  }

  for (const charge of input.charges) {
    const status = asPaymentHistoryStatus(charge.status);
    if (!status) continue;
    const paidTradeNo = asSafeString(
      firstDefined(charge.paid_out_trade_no, charge.paidOutTradeNo),
      64,
    );
    if (paidTradeNo && seenTradeNos.has(paidTradeNo)) continue;
    const id = paidTradeNo ?? asSafeString(charge.id, 128);
    const subscriptionId = asSafeString(
      firstDefined(charge.subscription_id, charge.subscriptionId),
      128,
    );
    const sub = subscriptionId ? subsById.get(subscriptionId) : undefined;
    const itemCode = asSafeString(firstDefined(sub?.plan_code, sub?.planCode), 64);
    const amountMinor = asPositiveInteger(
      firstDefined(
        charge.paid_amount_minor,
        charge.paidAmountMinor,
        charge.amount_minor,
        charge.amountMinor,
      ),
    );
    const paidAt = asIsoDateTime(
      firstDefined(charge.paid_at, charge.paidAt, charge.created_at, charge.createdAt),
    );
    if (!id || !itemCode || amountMinor === null || !paidAt) continue;
    records.push({
      id,
      paidAt,
      itemCode,
      orderType: "subscription",
      billingCycle: asBillingCycle(firstDefined(sub?.billing_cycle, sub?.billingCycle)),
      amountMinor,
      currency: charge.currency === "USD" ? "USD" : "CNY",
      rail: asPaymentRecordRail(sub?.rail),
      status,
    });
  }

  records.sort((a, b) => Date.parse(b.paidAt) - Date.parse(a.paidAt));
  return { records };
}

export function normalizeMossPayCatalogPayload(
  json: Record<string, unknown>,
  paymentMethods: MossPayCatalog["paymentMethods"],
  mediaRail: string | undefined = paymentMethods[0]?.id,
): MossPayCatalog {
  const accountNotifications = normalizeAccountNotifications(
    firstDefined(json.account_notifications, json.accountNotifications),
  );
  if (json.catalog_version === "subscriptions_v1") {
    const market = json.market === "global" ? "global" : "cn";
    const currency = json.currency === "USD" ? "USD" : "CNY";
    const subscriptionPlans = normalizeSubscriptionPlans(json.plans);
    const addonPacks = normalizeAddonPacks(firstDefined(json.addon_packs, json.addonPacks));
    const plansPurchasable =
      typeof json.plans_purchasable === "boolean" ? json.plans_purchasable : undefined;
    const resolvedPaymentMethods: MossPayCatalog["paymentMethods"] =
      market === "cn" && plansPurchasable === true
        ? [
            { id: "wechat_pay", displayName: "微信支付", kind: "qr" },
            { id: "alipay", displayName: "支付宝", kind: "qr" },
          ]
        : paymentMethods;
    return {
      releaseMode: "subscriptions",
      market,
      currency,
      plans: [],
      subscriptionPlans,
      addonPacks,
      pointPackages: [],
      paymentMethods: resolvedPaymentMethods,
      ...(plansPurchasable !== undefined ? { plansPurchasable } : {}),
      ...normalizeMediaCatalog(json, mediaRail),
      ...(accountNotifications !== undefined ? { accountNotifications } : {}),
    };
  }
  return {
    paymentMethods,
    ...(typeof json.plans_purchasable === "boolean"
      ? { plansPurchasable: json.plans_purchasable }
      : {}),
    plans: asArray(json.plans)
      .map((plan) => {
        const code = String(plan.code ?? "");
        const canonicalDisplayName = (
          { basic: "Basic", plus: "Plus", pro: "Pro", max: "Max" } as const
        )[code as "basic" | "plus" | "pro" | "max"];
        return {
          code,
          displayName:
            canonicalDisplayName ??
            String(plan.display_name ?? plan.displayName ?? plan.code ?? ""),
          monthlyPriceCny: Number(plan.monthly_price_cny ?? plan.monthlyPriceCny ?? 0),
          ...weightedPlanPolicy(code, plan),
          monthlyTokenLimit: Number(plan.monthly_token_limit ?? plan.monthlyTokenLimit ?? 0),
          monthlyRequestLimit: Number(plan.monthly_request_limit ?? plan.monthlyRequestLimit ?? 0),
          modelAllowlist: Array.isArray(plan.model_allowlist)
            ? plan.model_allowlist.map(String)
            : [],
          monthlyRealtimeCostLimitNanoUsd: Number(
            plan.monthly_realtime_cost_limit_nano_usd ?? plan.monthlyRealtimeCostLimitNanoUsd ?? 0,
          ),
          monthlyRealtimeSessionLimit: Number(
            plan.monthly_realtime_session_limit ?? plan.monthlyRealtimeSessionLimit ?? 0,
          ),
          realtimeModelAllowlist: Array.isArray(plan.realtime_model_allowlist)
            ? plan.realtime_model_allowlist.map(String)
            : [],
          estimatedRealtimeMinutes: Number(
            plan.estimated_realtime_minutes ?? plan.estimatedRealtimeMinutes ?? 0,
          ),
          sortOrder: Number(plan.sort_order ?? plan.sortOrder ?? 0),
        };
      })
      .filter((plan) => plan.code.length > 0 && plan.monthlyPriceCny > 0),
    // Legacy point SKUs are not cost-backed and must remain unavailable even
    // while one regional catalog is waiting for the database migration.
    pointPackages: [],
    ...normalizeMediaCatalog(json, mediaRail),
    ...(accountNotifications !== undefined ? { accountNotifications } : {}),
  };
}

function normalizeMediaCatalog(
  json: Record<string, unknown>,
  rail: string | undefined,
): Pick<MossPayCatalog, "mediaTopupPackages" | "mediaWallet"> {
  if (json.media_topup_packages === undefined && json.media_wallet === undefined) return {};
  if (!Array.isArray(json.media_topup_packages)) throw invalidAuthorityResponse();
  try {
    const packages = json.media_topup_packages.map((value) => {
      const row = value as Record<string, unknown>;
      const item = Schema.decodeUnknownSync(MossPayMediaTopupPackage)({
        code: row.code,
        displayName: row.display_name,
        currency: row.currency,
        amountMinor: row.amount_minor,
        rail: row.rail,
        available: row.available,
        creditNanoCny: row.credit_nano_cny,
        fxVersion: row.fx_version,
      });
      if (
        item.rail !== rail ||
        (rail === "wechat_pay" ? item.currency !== "CNY" : item.currency !== "USD") ||
        (item.available &&
          (item.creditNanoCny === null || item.creditNanoCny === "0" || item.fxVersion === null))
      )
        throw invalidAuthorityResponse();
      return item;
    });
    return {
      mediaTopupPackages: packages,
      mediaWallet:
        json.media_wallet === null
          ? null
          : Schema.decodeUnknownSync(MossPayMediaWallet)(json.media_wallet),
    };
  } catch (cause) {
    throw invalidAuthorityResponse(cause);
  }
}

const VALID_ORDER_KINDS = new Set<MossPayOrderKind>([
  "plan",
  "plan_upgrade",
  "pack",
  "subscription",
  "media_topup",
]);

const VALID_REFUND_STATUSES = new Set<MossPayOrderRefundStatus>([
  "pending",
  "refunded",
  "review_required",
]);

export function parseMossPayOrder(
  json: Record<string, unknown>,
  fallback: {
    orderType: MossPayCreateOrderInput["orderType"];
    itemCode: string;
    outTradeNo?: string;
  },
  realm: MossPayAuthorityCredential["realm"],
): MossPayOrder {
  const rail: MossPayPaymentRecordRail =
    typeof json.rail === "string" &&
    VALID_PAYMENT_RECORD_RAILS.has(json.rail as MossPayPaymentRecordRail)
      ? (json.rail as MossPayPaymentRecordRail)
      : realm === "supabase-google"
        ? "stripe_checkout"
        : "wechat_pay";
  const checkoutUrl =
    typeof json.checkout_url === "string"
      ? json.checkout_url
      : typeof json.checkoutUrl === "string"
        ? json.checkoutUrl
        : null;
  const codeUrl =
    typeof json.code_url === "string"
      ? json.code_url
      : typeof json.codeUrl === "string"
        ? json.codeUrl
        : null;
  const orderType = json.order_type ?? json.orderType ?? fallback.orderType;
  const rawOrderKind = firstDefined(json.order_kind, json.orderKind);
  const orderKind =
    typeof rawOrderKind === "string" && VALID_ORDER_KINDS.has(rawOrderKind as MossPayOrderKind)
      ? (rawOrderKind as MossPayOrderKind)
      : undefined;
  const billingCycle = asBillingCycle(firstDefined(json.billing_cycle, json.billingCycle));
  const rawAutoRenew = firstDefined(json.auto_renew, json.autoRenew);
  const applied = typeof json.applied === "boolean" ? json.applied : undefined;
  const subscriptionId = asSafeString(
    firstDefined(json.subscription_id, json.subscriptionId, json.target_subscription_id),
    128,
  );
  const errorCode = asSafeString(firstDefined(json.error_code, json.errorCode), 64);
  const reason = asSafeString(json.reason, 64);
  const rawRefundStatus = firstDefined(json.refund_status, json.refundStatus);
  const refundStatus =
    typeof rawRefundStatus === "string" &&
    VALID_REFUND_STATUSES.has(rawRefundStatus as MossPayOrderRefundStatus)
      ? (rawRefundStatus as MossPayOrderRefundStatus)
      : rawRefundStatus === null
        ? null
        : undefined;
  const refundReviewRequired =
    json.refund_review_required !== undefined
      ? json.refund_review_required
      : json.refundReviewRequired;
  if (refundReviewRequired !== undefined && typeof refundReviewRequired !== "boolean")
    throw invalidAuthorityResponse();
  if (fallback.orderType === "media_topup" && orderType !== "media_topup")
    throw invalidAuthorityResponse();
  if (orderType === "media_topup") {
    if (
      json.identity_realm !== realm ||
      rail !== paymentMethodsForRealm(realm)[0]?.id ||
      json.currency !== (realm === "memfire-phone" ? "CNY" : "USD") ||
      !Number.isSafeInteger(json.amount_minor) ||
      Number(json.amount_minor) <= 0 ||
      typeof json.fx_version !== "string" ||
      !json.fx_version ||
      json.credit_nano_cny === "0" ||
      (checkoutUrl !== null && !checkoutUrl.startsWith("https://")) ||
      (codeUrl !== null && !codeUrl.startsWith("weixin://"))
    )
      throw invalidAuthorityResponse();
    try {
      Schema.decodeUnknownSync(MossMediaNanoCny)(json.credit_nano_cny);
    } catch (cause) {
      throw invalidAuthorityResponse(cause);
    }
  }
  const hasQrRail =
    rail === "wechat_pay" ||
    rail === "alipay" ||
    rail === "wechat_papay" ||
    rail === "alipay_cycle";
  return {
    outTradeNo: String(json.out_trade_no ?? json.outTradeNo ?? fallback.outTradeNo ?? ""),
    orderType:
      orderType === "plan" ||
      orderType === "plan_upgrade" ||
      orderType === "points" ||
      orderType === "pack" ||
      orderType === "media_topup"
        ? orderType
        : fallback.orderType,
    ...(orderKind !== undefined ? { orderKind } : {}),
    itemCode: String(
      json.item_code ?? json.itemCode ?? json.plan_code ?? json.planCode ?? fallback.itemCode,
    ),
    ...(billingCycle !== null ? { billingCycle } : {}),
    ...(typeof rawAutoRenew === "boolean" ? { autoRenew: rawAutoRenew } : {}),
    amountCny: Number(json.amount_cny ?? json.amountCny ?? 0),
    amountMinor: Number(
      json.amount_minor ?? json.amountMinor ?? json.amount_cny ?? json.amountCny ?? 0,
    ),
    currency: json.currency === "USD" ? "USD" : "CNY",
    status: String(json.status ?? "pending"),
    rail,
    codeUrl: hasQrRail ? codeUrl : null,
    checkoutUrl: rail === "stripe_checkout" || rail === "stripe" ? checkoutUrl : null,
    ...(applied !== undefined ? { applied } : {}),
    ...(subscriptionId !== null ? { subscriptionId } : {}),
    ...(errorCode !== null ? { errorCode } : {}),
    ...(reason !== null ? { reason } : {}),
    ...(refundStatus !== undefined ? { refundStatus } : {}),
    ...(refundReviewRequired !== undefined ? { refundReviewRequired } : {}),
    ...(orderType === "media_topup"
      ? {
          mediaCreditNanoCny: String(json.credit_nano_cny),
          fxVersion: String(json.fx_version),
          identityRealm: realm,
          checkoutError: typeof json.checkout_error === "string" ? json.checkout_error : null,
        }
      : {}),
  };
}

const AUTHORITY_REST_RESPONSE_LIMIT_BYTES = 64 * 1_024;

class AuthorityMissingQuotaPolicyColumnError extends Error {
  constructor() {
    super("account_quotas quota policy column is unavailable");
    this.name = "AuthorityMissingQuotaPolicyColumnError";
  }
}

class AuthorityMissingWalletPrepaidColumnError extends Error {
  constructor() {
    super("credit_wallets prepaid micros column is unavailable");
    this.name = "AuthorityMissingWalletPrepaidColumnError";
  }
}

function isMissingAuthorityColumnResponse(
  expectedResource: string,
  column: string,
  resource: string,
  query: URLSearchParams,
  status: number,
  body: string,
): boolean {
  if (
    resource !== expectedResource ||
    !query.get("select")?.split(",").includes(column) ||
    (status !== 400 && status !== 422)
  ) {
    return false;
  }
  try {
    const value = JSON.parse(body) as Record<string, unknown>;
    const code = value.code;
    const message = value.message;
    return (
      (code === "42703" &&
        (message === `column ${expectedResource}.${column} does not exist` ||
          message === `column ${column} does not exist`)) ||
      (code === "PGRST204" &&
        message ===
          `Could not find the '${column}' column of '${expectedResource}' in the schema cache`)
    );
  } catch {
    return false;
  }
}

function isMissingQuotaPolicyColumnResponse(
  resource: string,
  query: URLSearchParams,
  status: number,
  body: string,
): boolean {
  return isMissingAuthorityColumnResponse(
    "account_quotas",
    "quota_policy_mode",
    resource,
    query,
    status,
    body,
  );
}

function isMissingWalletPrepaidColumnResponse(
  resource: string,
  query: URLSearchParams,
  status: number,
  body: string,
): boolean {
  return isMissingAuthorityColumnResponse(
    "credit_wallets",
    "text_credit_prepaid_micros",
    resource,
    query,
    status,
    body,
  );
}

const invalidAuthorityResponse = (cause?: unknown): MossPayError =>
  new MossPayError({
    code: "invalid_response",
    message: SAFE_MOSS_PAY_ERROR_MESSAGES.invalid_response,
    ...(cause === undefined ? {} : { cause }),
  });

/**
 * Postgres `BIGINT MAX` (`9223372036854775807`, rounded to `2 ** 63` by JSON.parse) is stored
 * in `account_quotas` (`request_limit`, `realtime_session_limit`) for lifetime plans whose spend
 * is governed by a credit/cost budget rather than a request or session ceiling.
 */
const POSTGRES_BIGINT_MAX_NUMBER = 2 ** 63;

function isUnboundedPostgresBigint(value: unknown): boolean {
  return (
    value === POSTGRES_BIGINT_MAX_NUMBER ||
    (typeof value === "string" && value.trim() === "9223372036854775807")
  );
}

/** Postgres `'infinity'::timestamptz` marks a lifetime quota window with no reset date. */
function isInfiniteTimestamp(value: unknown): boolean {
  return typeof value === "string" && /^\+?infinity$/iu.test(value.trim());
}

function requireSafeString(value: unknown, maxLength = 200): string {
  const normalized = asSafeString(value, maxLength);
  if (normalized === null) throw invalidAuthorityResponse();
  return normalized;
}

function requireIsoDateTime(value: unknown): string {
  const normalized = asIsoDateTime(value);
  if (normalized === null) throw invalidAuthorityResponse();
  return normalized;
}

function requirePeriodEnd(value: unknown): string | null {
  if (isInfiniteTimestamp(value)) return null;
  return requireIsoDateTime(value);
}

function requireNonNegativeInteger(value: unknown): number {
  const normalized = asNullableNonNegativeInteger(value);
  if (normalized === null) throw invalidAuthorityResponse();
  return normalized;
}

function requireNullableNonNegativeInteger(value: unknown): number | null {
  if (value === null) return null;
  return requireNonNegativeInteger(value);
}

function requireNullableLimitInteger(value: unknown): number | null {
  if (value === null || isUnboundedPostgresBigint(value)) return null;
  return requireNonNegativeInteger(value);
}

function requireStringArray(value: unknown): ReadonlyArray<string> {
  if (!Array.isArray(value)) throw invalidAuthorityResponse();
  const normalized = value.map((entry) => requireSafeString(entry, 200));
  if (new Set(normalized).size !== normalized.length) throw invalidAuthorityResponse();
  return normalized;
}

async function readBoundedResponseText(response: Response): Promise<string> {
  const declaredLength = response.headers.get("content-length");
  if (declaredLength !== null) {
    const length = Number(declaredLength);
    if (Number.isFinite(length) && length > AUTHORITY_REST_RESPONSE_LIMIT_BYTES) {
      throw invalidAuthorityResponse();
    }
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > AUTHORITY_REST_RESPONSE_LIMIT_BYTES) {
        await reader.cancel();
        throw invalidAuthorityResponse();
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

const PUBLIC_CATALOG_PLAN_SELECT =
  "code,display_name,monthly_price_cny,monthly_token_limit,monthly_request_limit,model_allowlist,sort_order,realtime_model_allowlist,monthly_realtime_cost_limit_nano_usd,monthly_realtime_session_limit,billing_model,monthly_credit_limit_micros,five_hour_credit_limit_micros,weekly_credit_limit_micros,monthly_service_cost_limit_nano_usd,five_hour_service_cost_limit_nano_usd,weekly_service_cost_limit_nano_usd,usage_cost_budget_bps,operating_cost_reserve_bps,gross_cost_ceiling_bps,standard_task_estimate";
const LEGACY_PUBLIC_CATALOG_PLAN_SELECT =
  "code,display_name,monthly_price_cny,monthly_token_limit,monthly_request_limit,model_allowlist,sort_order,realtime_model_allowlist,monthly_realtime_cost_limit_nano_usd,monthly_realtime_session_limit";
const PUBLIC_CATALOG_POINT_SELECT =
  "code,display_name,price_cny,points,tokens_per_point,sort_order";

function configuredPublicCatalogAuthorities(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ReadonlyArray<{ readonly baseUrl: string; readonly publishableKey: string }> {
  return [
    [env.MOSS_MEMFIRE_PHONE_URL, env.MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY],
    [env.MOSS_SUPABASE_GOOGLE_URL, env.MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY],
  ].flatMap(([rawUrl, rawKey]) => {
    const publishableKey = rawKey?.trim();
    if (!rawUrl?.trim() || !publishableKey) return [];
    try {
      const url = new URL(rawUrl);
      const path = url.pathname.replace(/\/+$/u, "") || "/";
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        path !== "/"
      ) {
        return [];
      }
      return [{ baseUrl: url.origin, publishableKey }];
    } catch {
      return [];
    }
  });
}

async function fetchPublicCatalogRows(input: {
  readonly baseUrl: string;
  readonly publishableKey: string;
  readonly resource: "moss_plans" | "moss_point_packages";
  readonly select: string;
}): Promise<{ readonly rows: ReadonlyArray<Record<string, unknown>>; readonly status: number }> {
  const url = new URL(`/rest/v1/${input.resource}`, input.baseUrl);
  url.search = new URLSearchParams({
    select: input.select,
    enabled: "eq.true",
    order: "sort_order.asc",
  }).toString();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        apikey: input.publishableKey,
        authorization: `Bearer ${input.publishableKey}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (cause) {
    throw new MossPayError({
      code: "gateway_unavailable",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_unavailable,
      cause,
    });
  }
  const text = await readBoundedResponseText(response);
  if (!response.ok) return { rows: [], status: response.status };
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) throw new Error("not an array");
    return {
      status: response.status,
      rows: value.filter(
        (entry): entry is Record<string, unknown> =>
          typeof entry === "object" && entry !== null && !Array.isArray(entry),
      ),
    };
  } catch (cause) {
    throw invalidAuthorityResponse(cause);
  }
}

async function fetchPublicAuthorityCatalog(): Promise<MossPayCatalog> {
  let lastFailure: unknown;
  for (const authority of configuredPublicCatalogAuthorities()) {
    try {
      let plans = await fetchPublicCatalogRows({
        ...authority,
        resource: "moss_plans",
        select: PUBLIC_CATALOG_PLAN_SELECT,
      });
      if (plans.status === 400 || plans.status === 422) {
        plans = await fetchPublicCatalogRows({
          ...authority,
          resource: "moss_plans",
          select: LEGACY_PUBLIC_CATALOG_PLAN_SELECT,
        });
      }
      if (plans.status !== 200) {
        throw new MossPayError({
          code: "gateway_error",
          message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_error,
        });
      }
      const pointPackages = await fetchPublicCatalogRows({
        ...authority,
        resource: "moss_point_packages",
        select: PUBLIC_CATALOG_POINT_SELECT,
      });
      return normalizeMossPayCatalogPayload(
        {
          plans: plans.rows,
          point_packages: pointPackages.status === 200 ? pointPackages.rows : [],
        },
        [],
      );
    } catch (cause) {
      lastFailure = cause;
    }
  }
  if (lastFailure instanceof MossPayError) throw lastFailure;
  throw new MossPayError({
    code: "not_configured",
    message: SAFE_MOSS_PAY_ERROR_MESSAGES.not_configured,
  });
}

export function configuredAuthorityRest(input: {
  readonly credential: MossPayAuthorityCredential;
  readonly env?: Readonly<Record<string, string | undefined>>;
}): { readonly baseUrl: string; readonly publishableKey: string } {
  const env = input.env ?? process.env;
  const authorityUrlKey =
    input.credential.realm === "memfire-phone"
      ? "MOSS_MEMFIRE_PHONE_URL"
      : "MOSS_SUPABASE_GOOGLE_URL";
  const publishableKeyName =
    input.credential.realm === "memfire-phone"
      ? "MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY"
      : "MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY";
  const configuredUrlValue = env[authorityUrlKey]?.trim();
  const publishableKey = env[publishableKeyName]?.trim();
  if (!configuredUrlValue || !publishableKey) {
    throw new MossPayError({
      code: "not_configured",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.not_configured,
    });
  }

  try {
    const configuredUrl = new URL(configuredUrlValue);
    const issuer = new URL(input.credential.issuer);
    const configuredPath = configuredUrl.pathname.replace(/\/+$/u, "") || "/";
    const issuerPath = issuer.pathname.replace(/\/+$/u, "");
    if (
      configuredUrl.protocol !== "https:" ||
      issuer.protocol !== "https:" ||
      configuredUrl.username ||
      configuredUrl.password ||
      configuredUrl.search ||
      configuredUrl.hash ||
      configuredPath !== "/" ||
      issuer.username ||
      issuer.password ||
      issuer.search ||
      issuer.hash ||
      issuerPath !== "/auth/v1" ||
      issuer.origin !== configuredUrl.origin
    ) {
      throw new Error("authority mismatch");
    }
    return { baseUrl: configuredUrl.origin, publishableKey };
  } catch (cause) {
    if (cause instanceof MossPayError) throw cause;
    throw new MossPayError({
      code: "not_configured",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.not_configured,
    });
  }
}

async function fetchAuthorityRows(input: {
  readonly baseUrl: string;
  readonly publishableKey: string;
  readonly accessToken: string;
  readonly resource: string;
  readonly query: URLSearchParams;
}): Promise<ReadonlyArray<Record<string, unknown>>> {
  const url = new URL(`/rest/v1/${input.resource}`, input.baseUrl);
  url.search = input.query.toString();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        accept: "application/json",
        apikey: input.publishableKey,
        authorization: `Bearer ${input.accessToken}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (cause) {
    throw new MossPayError({
      code: "gateway_unavailable",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_unavailable,
      cause,
    });
  }
  const responseText = response.ok ? null : await readBoundedResponseText(response);
  if (
    responseText !== null &&
    isMissingQuotaPolicyColumnResponse(input.resource, input.query, response.status, responseText)
  ) {
    throw new AuthorityMissingQuotaPolicyColumnError();
  }
  if (
    responseText !== null &&
    isMissingWalletPrepaidColumnResponse(input.resource, input.query, response.status, responseText)
  ) {
    throw new AuthorityMissingWalletPrepaidColumnError();
  }
  if (response.status === 401 || response.status === 403) {
    throw new MossPayError({
      code: "unauthorized",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.unauthorized,
    });
  }
  if (!response.ok) {
    throw new MossPayError({
      code: "gateway_error",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_error,
    });
  }
  const text = responseText ?? (await readBoundedResponseText(response));
  try {
    const value = JSON.parse(text) as unknown;
    if (!Array.isArray(value)) throw new Error("not an array");
    return value.filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === "object" && entry !== null && !Array.isArray(entry),
    );
  } catch (cause) {
    if (cause instanceof MossPayError) throw cause;
    throw invalidAuthorityResponse(cause);
  }
}

async function fetchAuthorityCreditUsageSnapshot(input: {
  readonly baseUrl: string;
  readonly publishableKey: string;
  readonly accessToken: string;
}): Promise<Record<string, unknown> | null> {
  const url = new URL("/rest/v1/rpc/moss_get_credit_usage_snapshot", input.baseUrl);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        apikey: input.publishableKey,
        authorization: `Bearer ${input.accessToken}`,
      },
      body: "{}",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (cause) {
    throw new MossPayError({
      code: "gateway_unavailable",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_unavailable,
      cause,
    });
  }
  const text = await readBoundedResponseText(response);
  if (response.status === 401 || response.status === 403) {
    throw new MossPayError({
      code: "unauthorized",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.unauthorized,
    });
  }
  if (!response.ok) {
    try {
      const error = JSON.parse(text) as Record<string, unknown>;
      if (
        (response.status === 404 || response.status === 400) &&
        (error.code === "PGRST202" || error.code === "42883")
      ) {
        return null;
      }
    } catch {
      // A non-JSON failure is a real authority error, not rollout fallback.
    }
    throw new MossPayError({
      code: "gateway_error",
      message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_error,
    });
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch (cause) {
    throw invalidAuthorityResponse(cause);
  }
}

async function fetchAuthorityAccountTier(input: {
  readonly baseUrl: string;
  readonly publishableKey: string;
  readonly accessToken: string;
}): Promise<{ readonly isFreeAccount: boolean } | null> {
  const url = new URL("/rest/v1/rpc/moss_resolve_account_tier", input.baseUrl);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        apikey: input.publishableKey,
        authorization: `Bearer ${input.accessToken}`,
      },
      body: "{}",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return null;
  }
  const text = await readBoundedResponseText(response).catch(() => "");
  if (!response.ok) return null;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const isFree = (parsed as { is_free_account?: unknown }).is_free_account;
    return typeof isFree === "boolean" ? { isFreeAccount: isFree } : null;
  } catch {
    return null;
  }
}

async function fetchAuthorityAccountQuota(credential: MossPayAuthorityCredential): Promise<{
  readonly account: Record<string, unknown>;
  readonly realtime: Record<string, unknown>;
}> {
  const authority = configuredAuthorityRest({ credential });
  const now = new Date().toISOString();
  const shared = {
    baseUrl: authority.baseUrl,
    publishableKey: authority.publishableKey,
    accessToken: credential.accessToken,
  };
  const fetchWalletRows = async () => {
    try {
      return await fetchAuthorityRows({
        ...shared,
        resource: "credit_wallets",
        query: new URLSearchParams({ select: "balance,text_credit_prepaid_micros", limit: "1" }),
      });
    } catch (firstFailure) {
      if (!(firstFailure instanceof AuthorityMissingWalletPrepaidColumnError)) {
        throw firstFailure;
      }
      return fetchAuthorityRows({
        ...shared,
        resource: "credit_wallets",
        query: new URLSearchParams({ select: "balance", limit: "1" }),
      });
    }
  };
  const [entitlements, wallets, creditUsageSnapshot, accountTier] = await Promise.all([
    fetchAuthorityRows({
      ...shared,
      resource: "account_entitlements",
      query: new URLSearchParams({
        select: "id,plan_code,realtime_model_allowlist",
        product: "eq.moss",
        status: "in.(trialing,active)",
        starts_at: `lte.${now}`,
        or: `(expires_at.is.null,expires_at.gt.${now})`,
        order: "starts_at.desc",
        limit: "1",
      }),
    }),
    fetchWalletRows(),
    fetchAuthorityCreditUsageSnapshot(shared),
    fetchAuthorityAccountTier(shared),
  ]);
  const entitlement = entitlements[0];
  if (!entitlement) throw invalidAuthorityResponse();
  const entitlementId = requireSafeString(entitlement.id);
  const planCode = requireSafeString(entitlement.plan_code, 80);
  const realtimeModelAllowlist =
    entitlement.realtime_model_allowlist === null ||
    entitlement.realtime_model_allowlist === undefined
      ? []
      : requireStringArray(entitlement.realtime_model_allowlist);
  const quotaQuery = (includePolicy: boolean) =>
    new URLSearchParams({
      select: includePolicy
        ? "id,entitlement_id,period_start,period_end,request_limit,requests_used,token_limit,quota_policy_mode,input_tokens_used,output_tokens_used,realtime_cost_limit_nano_usd,realtime_cost_used_nano_usd,realtime_cost_reserved_nano_usd,realtime_session_limit,realtime_sessions_used"
        : "id,entitlement_id,period_start,period_end,request_limit,requests_used,token_limit,input_tokens_used,output_tokens_used,realtime_cost_limit_nano_usd,realtime_cost_used_nano_usd,realtime_cost_reserved_nano_usd,realtime_session_limit,realtime_sessions_used",
      entitlement_id: `eq.${entitlementId}`,
      period_start: `lte.${now}`,
      period_end: `gt.${now}`,
      order: "period_start.desc",
      limit: "1",
    });
  let quotas: ReadonlyArray<Record<string, unknown>>;
  try {
    quotas = await fetchAuthorityRows({
      ...shared,
      resource: "account_quotas",
      query: quotaQuery(true),
    });
  } catch (firstFailure) {
    if (!(firstFailure instanceof AuthorityMissingQuotaPolicyColumnError)) {
      throw firstFailure;
    }
    // The first request proved only that this deployment predates the explicit
    // policy column. The fallback is a distinct network/auth operation; let
    // its real 401/5xx/timeout classification propagate to the caller.
    quotas = await fetchAuthorityRows({
      ...shared,
      resource: "account_quotas",
      query: quotaQuery(false),
    });
  }
  const quota = quotas[0];
  const wallet = wallets[0];
  const isCostBudgetV1 = creditUsageSnapshot?.billing_model === "cost_budget_v1";
  const isWalletCreditsV1 = creditUsageSnapshot?.billing_model === "wallet_credits_v1";
  const hasAuthoritativeFreeWalletSnapshot =
    isWalletCreditsV1 &&
    creditUsageSnapshot !== null &&
    normalizeCreditUsageLimits(creditUsageSnapshot).length > 0;
  const walletBalance = wallet
    ? requireNonNegativeInteger(wallet.balance)
    : hasAuthoritativeFreeWalletSnapshot
      ? requireNonNegativeInteger(creditUsageSnapshot.wallet_balance)
      : (() => {
          throw invalidAuthorityResponse();
        })();
  const rawPrepaidMicros =
    !wallet ||
    wallet.text_credit_prepaid_micros === undefined ||
    wallet.text_credit_prepaid_micros === null
      ? null
      : asNullableNonNegativeInteger(wallet.text_credit_prepaid_micros);
  const walletPrepaidMicros =
    rawPrepaidMicros !== null && rawPrepaidMicros < 1_000_000 ? rawPrepaidMicros : 0;

  if (!quota) {
    if (!hasAuthoritativeFreeWalletSnapshot) {
      throw invalidAuthorityResponse();
    }
    return {
      account: {
        plan_code: planCode,
        period_start: null,
        period_end: null,
        window_id: null,
        token_limit: null,
        tokens_used: 0,
        request_limit: null,
        quota_policy_mode: "metered",
        requests_used: 0,
        credit_balance: walletBalance,
        wallet_prepaid_micros: walletPrepaidMicros,
        credit_usage_snapshot: creditUsageSnapshot,
        ...(accountTier ? { is_free_account: accountTier.isFreeAccount } : {}),
      },
      realtime: {
        configured: false,
        model_allowlist: realtimeModelAllowlist,
        plan_limit_nano_usd: null,
        plan_used_nano_usd: 0,
        plan_reserved_nano_usd: 0,
        session_limit: null,
        sessions_used: 0,
        estimated_minutes_remaining: null,
      },
    };
  }
  if (quota.entitlement_id !== entitlementId) throw invalidAuthorityResponse();
  const periodStart = requireIsoDateTime(quota.period_start);
  const periodEnd = requirePeriodEnd(quota.period_end);
  if (periodEnd !== null && Date.parse(periodEnd) <= Date.parse(periodStart)) {
    throw invalidAuthorityResponse();
  }
  const requestLimit = requireNullableLimitInteger(quota.request_limit);
  const tokenLimit = requireNullableLimitInteger(quota.token_limit);
  const inputTokens = requireNonNegativeInteger(quota.input_tokens_used);
  const outputTokens = requireNonNegativeInteger(quota.output_tokens_used);
  if (inputTokens > Number.MAX_SAFE_INTEGER - outputTokens) throw invalidAuthorityResponse();
  const tokensUsed = inputTokens + outputTokens;
  const quotaPolicyModeRaw = asQuotaPolicyMode(quota.quota_policy_mode);
  const explicitUnlimited =
    quotaPolicyModeRaw === "unlimited" && requestLimit === null && tokenLimit === null;
  const validLegacyQuotaPolicy =
    explicitUnlimited || (quotaPolicyModeRaw === "metered" && requestLimit !== null);
  const quotaPolicyMode = explicitUnlimited
    ? "unlimited"
    : isCostBudgetV1 || isWalletCreditsV1
      ? "metered"
      : validLegacyQuotaPolicy
        ? quotaPolicyModeRaw
        : quotaPolicyModeRaw === "unavailable" && requestLimit !== null
          ? "metered"
          : "unavailable";
  return {
    account: {
      plan_code: planCode,
      period_start: periodStart,
      period_end: periodEnd,
      window_id: requireSafeString(quota.id),
      token_limit: tokenLimit,
      tokens_used: tokensUsed,
      request_limit: requestLimit,
      quota_policy_mode: quotaPolicyMode,
      requests_used: requireNonNegativeInteger(quota.requests_used),
      credit_balance: walletBalance,
      wallet_prepaid_micros: walletPrepaidMicros,
      credit_usage_snapshot: creditUsageSnapshot,
      ...(accountTier ? { is_free_account: accountTier.isFreeAccount } : {}),
    },
    realtime: {
      configured: realtimeModelAllowlist.length > 0,
      model_allowlist: realtimeModelAllowlist,
      plan_limit_nano_usd: requireNullableNonNegativeInteger(quota.realtime_cost_limit_nano_usd),
      plan_used_nano_usd: requireNonNegativeInteger(quota.realtime_cost_used_nano_usd),
      plan_reserved_nano_usd: requireNonNegativeInteger(quota.realtime_cost_reserved_nano_usd),
      session_limit: requireNullableLimitInteger(quota.realtime_session_limit),
      sessions_used: requireNonNegativeInteger(quota.realtime_sessions_used),
      estimated_minutes_remaining: null,
    },
  };
}

const VALID_ACCOUNT_NOTIFICATION_TYPES = new Set<MossAccountNotificationType>([
  "annual_heads_up_15d",
  "renewal_reminder_5d",
  "wechat_pre_debit",
  "downgrade_resign_required",
]);

function normalizeAccountNotifications(
  raw: unknown,
): ReadonlyArray<MossAccountNotification> | undefined {
  if (raw === undefined) return undefined;
  return asArray(raw).flatMap((row) => {
    const id = asSafeString(row.id, 128);
    const noticeType = firstDefined(row.notice_type, row.noticeType);
    const title = asSafeString(row.title, 200);
    const body = asSafeString(row.body, 1000);
    const createdAt = asIsoDateTime(firstDefined(row.created_at, row.createdAt));
    if (
      !id ||
      typeof noticeType !== "string" ||
      !VALID_ACCOUNT_NOTIFICATION_TYPES.has(noticeType as MossAccountNotificationType) ||
      !title ||
      !body ||
      !createdAt
    ) {
      return [];
    }
    const rawSubId = firstDefined(row.subscription_id, row.subscriptionId);
    const subscriptionId =
      rawSubId === null || rawSubId === undefined ? null : asSafeString(rawSubId, 128);
    const rawReadAt = firstDefined(row.read_at, row.readAt);
    const readAt = rawReadAt === null || rawReadAt === undefined ? null : asIsoDateTime(rawReadAt);
    return [
      {
        id,
        subscriptionId,
        noticeType: noticeType as MossAccountNotificationType,
        title,
        body,
        payload: asRecord(row.payload),
        readAt,
        createdAt,
      },
    ];
  });
}

function normalizeCreditUsageLimits(
  snapshot: Record<string, unknown>,
): MossPayQuota["usageLimits"] {
  const validKeys = new Set(["five_hour", "weekly", "monthly", "lifetime"] as const);
  return asArray(snapshot.usage_limits ?? snapshot.usageLimits).flatMap((row) => {
    const key = row.key;
    if (
      typeof key !== "string" ||
      !validKeys.has(key as "five_hour" | "weekly" | "monthly" | "lifetime")
    ) {
      return [];
    }
    const rawLimit = firstDefined(row.limit, row.credit_limit, row.creditLimit);
    const limit = rawLimit === null ? null : asNonNegativeNumber(rawLimit, Number.NaN);
    const used = asNonNegativeNumber(
      firstDefined(row.used, row.credits_used, row.creditsUsed),
      Number.NaN,
    );
    if (Number.isNaN(limit) || Number.isNaN(used)) return [];
    const rawDuration = firstDefined(row.duration_seconds, row.durationSeconds);
    return [
      {
        key: key as "five_hour" | "weekly" | "monthly" | "lifetime",
        durationSeconds: rawDuration === null ? null : asPositiveInteger(rawDuration),
        limit,
        used,
        resetsAt: asIsoDateTime(firstDefined(row.resets_at, row.resetsAt)),
      },
    ];
  });
}

/**
 * Converts the account and realtime quota payloads into a safe, provider-window-preserving
 * snapshot. The account gateway remains authoritative: no natural week or month is invented.
 */
export function normalizeMossPayQuota(
  json: Record<string, unknown>,
  realtime: Record<string, unknown> | null,
): MossPayQuota {
  const providerWindow = asRecord(firstDefined(json.quota_window, json.quotaWindow, json.window));
  const periodStart = asIsoDateTime(
    firstDefined(
      providerWindow.period_start,
      providerWindow.periodStart,
      json.period_start,
      json.periodStart,
    ),
  );
  const periodEnd = asIsoDateTime(
    firstDefined(
      providerWindow.period_end,
      providerWindow.periodEnd,
      json.period_end,
      json.periodEnd,
    ),
  );
  const explicitDurationSeconds = asPositiveInteger(
    firstDefined(
      providerWindow.duration_seconds,
      providerWindow.durationSeconds,
      json.window_duration_seconds,
      json.windowDurationSeconds,
      json.duration_seconds,
      json.durationSeconds,
    ),
  );
  const derivedDurationSeconds = (() => {
    if (periodStart === null || periodEnd === null) return null;
    const duration = (Date.parse(periodEnd) - Date.parse(periodStart)) / 1_000;
    return Number.isSafeInteger(duration) && duration > 0 ? duration : null;
  })();
  const realtimePayload = realtime ?? {};
  const realtimeModelAllowlist = asStringArray(
    firstDefined(realtimePayload.modelAllowlist, realtimePayload.model_allowlist),
  );
  const tokenLimit = asNullableNonNegativeInteger(firstDefined(json.token_limit, json.tokenLimit));
  const requestLimit = asNullableNonNegativeInteger(
    firstDefined(json.request_limit, json.requestLimit),
  );
  const rawQuotaPolicyMode = asQuotaPolicyMode(
    firstDefined(json.quota_policy_mode, json.quotaPolicyMode),
  );
  const creditUsageSnapshot = asRecord(
    firstDefined(json.credit_usage_snapshot, json.creditUsageSnapshot),
  );
  const isCostBudgetV1 = creditUsageSnapshot.billing_model === "cost_budget_v1";
  const isWalletCreditsV1 = creditUsageSnapshot.billing_model === "wallet_credits_v1";
  const explicitUnlimited =
    rawQuotaPolicyMode === "unlimited" && requestLimit === null && tokenLimit === null;
  const validLegacyQuotaPolicy =
    explicitUnlimited || (rawQuotaPolicyMode === "metered" && requestLimit !== null);
  const quotaPolicyMode = explicitUnlimited
    ? "unlimited"
    : isCostBudgetV1 || isWalletCreditsV1
      ? "metered"
      : validLegacyQuotaPolicy
        ? rawQuotaPolicyMode
        : rawQuotaPolicyMode === "unavailable" && requestLimit !== null
          ? "metered"
          : "unavailable";
  const realtimeUnlimited = quotaPolicyMode === "unlimited" && realtimeModelAllowlist.length > 0;
  const creditBalance = asNonNegativeInteger(firstDefined(json.credit_balance, json.creditBalance));
  const rawWalletPrepaidMicros = asNullableNonNegativeInteger(
    firstDefined(json.wallet_prepaid_micros, json.walletPrepaidMicros),
  );
  const walletPrepaidMicros =
    rawWalletPrepaidMicros !== null && rawWalletPrepaidMicros < 1_000_000
      ? rawWalletPrepaidMicros
      : 0;
  const rawWeightedUsageLimits =
    creditUsageSnapshot.billing_model === "weighted_credits_v1" ||
    isCostBudgetV1 ||
    isWalletCreditsV1
      ? normalizeCreditUsageLimits(creditUsageSnapshot)
      : [];
  // Free accounts settle against `credit_wallets.balance` in whole-unit chunks with the
  // unspent fraction held in `text_credit_prepaid_micros`. Reflect that fraction in the
  // lifetime meter so a small chat smoothly steps down from 100% rather than dropping 20% at once.
  const snapshotWalletBalance = asNullableNonNegativeInteger(
    firstDefined(creditUsageSnapshot.wallet_balance, creditUsageSnapshot.walletBalance),
  );
  const weightedUsageLimits =
    isWalletCreditsV1 && walletPrepaidMicros > 0 && snapshotWalletBalance === creditBalance
      ? rawWeightedUsageLimits.map((entry) =>
          entry.key === "lifetime" && entry.limit !== null && entry.limit > 0
            ? {
                ...entry,
                used: Math.max(
                  0,
                  Math.min(
                    entry.limit,
                    entry.limit - (creditBalance + walletPrepaidMicros / 1_000_000),
                  ),
                ),
              }
            : entry,
        )
      : rawWeightedUsageLimits;
  const legacyWindowKey =
    explicitDurationSeconds !== null && Math.abs(explicitDurationSeconds - 18_000) <= 900
      ? "five_hour"
      : explicitDurationSeconds !== null && Math.abs(explicitDurationSeconds - 604_800) <= 30_240
        ? "weekly"
        : "monthly";
  const legacyUsageLimits: MossPayQuota["usageLimits"] =
    weightedUsageLimits.length > 0 || quotaPolicyMode === "unavailable"
      ? []
      : [
          {
            key: legacyWindowKey,
            durationSeconds: explicitDurationSeconds ?? derivedDurationSeconds,
            limit: quotaPolicyMode === "unlimited" ? null : tokenLimit,
            used: asNonNegativeInteger(firstDefined(json.tokens_used, json.tokensUsed)),
            resetsAt: periodEnd,
          },
        ];

  const rawIsFreeAccount = firstDefined(json.is_free_account, json.isFreeAccount);
  const isFreeAccount = typeof rawIsFreeAccount === "boolean" ? rawIsFreeAccount : undefined;
  const rawAccountLane = firstDefined(json.account_lane, json.accountLane);
  const accountLane =
    rawAccountLane === "cn" || rawAccountLane === "global" || rawAccountLane === "enterprise"
      ? rawAccountLane
      : undefined;

  return {
    planCode: asSafeString(firstDefined(json.plan_code, json.planCode), 80),
    ...(isFreeAccount !== undefined ? { isFreeAccount } : {}),
    ...(accountLane !== undefined ? { accountLane } : {}),
    billingModel:
      weightedUsageLimits.length > 0
        ? isCostBudgetV1
          ? "cost_budget_v1"
          : isWalletCreditsV1
            ? "wallet_credits_v1"
            : "weighted_credits_v1"
        : "legacy_tokens",
    usageLimits: weightedUsageLimits.length > 0 ? weightedUsageLimits : legacyUsageLimits,
    quotaPolicyMode,
    periodStart,
    periodEnd,
    windowId: asSafeString(
      firstDefined(
        providerWindow.source_window_id,
        providerWindow.sourceWindowId,
        providerWindow.window_id,
        providerWindow.windowId,
        providerWindow.window_key,
        providerWindow.windowKey,
        json.source_window_id,
        json.sourceWindowId,
        json.window_id,
        json.windowId,
        json.window_key,
        json.windowKey,
      ),
      200,
    ),
    windowSource: asSafeString(
      firstDefined(
        providerWindow.source_role,
        providerWindow.sourceRole,
        providerWindow.window_source,
        providerWindow.windowSource,
        json.window_source,
        json.windowSource,
        json.source_role,
        json.sourceRole,
        json.quota_period,
        json.quotaPeriod,
        json.period_type,
        json.periodType,
      ),
      80,
    ),
    windowDurationSeconds: explicitDurationSeconds ?? derivedDurationSeconds,
    tokenLimit,
    tokensUsed: asNonNegativeInteger(firstDefined(json.tokens_used, json.tokensUsed)),
    requestLimit,
    requestsUsed: asNonNegativeInteger(firstDefined(json.requests_used, json.requestsUsed)),
    creditBalance: asNonNegativeInteger(firstDefined(json.credit_balance, json.creditBalance)),
    realtimeConfigured:
      realtimePayload.configured === true ||
      (realtimeUnlimited && realtimeModelAllowlist.length > 0),
    realtimeModelAllowlist,
    realtimeCostLimitNanoUsd: asNullableNonNegativeInteger(
      firstDefined(realtimePayload.planLimitNanoUsd, realtimePayload.plan_limit_nano_usd),
    ),
    realtimeCostUsedNanoUsd: asNonNegativeInteger(
      firstDefined(realtimePayload.planUsedNanoUsd, realtimePayload.plan_used_nano_usd),
    ),
    realtimeCostReservedNanoUsd: asNonNegativeInteger(
      firstDefined(realtimePayload.planReservedNanoUsd, realtimePayload.plan_reserved_nano_usd),
    ),
    realtimeSessionLimit: asNullableNonNegativeInteger(
      firstDefined(realtimePayload.sessionLimit, realtimePayload.session_limit),
    ),
    realtimeSessionsUsed: asNonNegativeInteger(
      firstDefined(realtimePayload.sessionsUsed, realtimePayload.sessions_used),
    ),
    realtimeEstimatedMinutesRemaining: asNullableNonNegativeInteger(
      firstDefined(
        realtimePayload.estimatedMinutesRemaining,
        realtimePayload.estimated_minutes_remaining,
      ),
    ),
    ...(() => {
      const accountNotifications = normalizeAccountNotifications(
        firstDefined(json.account_notifications, json.accountNotifications),
      );
      return accountNotifications !== undefined ? { accountNotifications } : {};
    })(),
  };
}

/**
 * The realtime relay entry the credential is bound to, when it is one of its own realm's
 * listed entries (any of them: the entries reach the same relay), else null. Another realm's
 * entry, or anything unlisted, never receives the bearer.
 */
export function boundRealtimeRelayOrigin(
  credential: Pick<MossPayAuthorityCredential, "realm" | "realtimeRelayUrl">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const region = credential.realm === "memfire-phone" ? "cn" : "global";
  const bound = parseMossRealtimeRelayEntry(credential.realtimeRelayUrl);
  return bound && isMossRealtimeRelayEntry(region, bound, env) ? bound : null;
}

async function fetchRealtimeQuota(
  credential: MossPayAuthorityCredential,
): Promise<Record<string, unknown> | null> {
  const origin = boundRealtimeRelayOrigin(credential);
  if (!origin) return null;
  const cloudRegion = credential.realm === "memfire-phone" ? "cn" : "global";
  try {
    // A read: through the entry in use, and once more on the next entry after a reset.
    const response = await fetchViaMossServiceEntries({
      entry: origin,
      router: mossRealtimeRelayEntries(cloudRegion),
      retryOnNextEntry: true,
      send: (entry) =>
        fetch(`${entry}/v1/realtime/quota`, {
          method: "GET",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${credential.accessToken}`,
            [MOSS_CLOUD_REGION_HEADER]: cloudRegion,
          },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        }),
    });
    const text = await response.text();
    if (!response.ok || Buffer.byteLength(text) > 64 * 1_024) return null;
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    return record.cloudRegion === cloudRegion ? record : null;
  } catch {
    return null;
  }
}

export const MOSS_ACCOUNT_TIER_CACHE_TTL_MS = 30_000;

export function makeMossPayServiceLive(options?: {
  readonly now?: () => number;
  readonly tierCacheTtlMs?: number;
  readonly onReady?: (service: MossPayServiceShape) => void;
}) {
  const now = options?.now ?? Date.now;
  const tierCacheTtlMs = options?.tierCacheTtlMs ?? MOSS_ACCOUNT_TIER_CACHE_TTL_MS;
  return Layer.effect(
    MossPayService,
    Effect.gen(function* () {
      const cloudAccount = yield* MossCloudAccountService;
      const phoneAccount = yield* MossPhoneAccountService;
      const enterpriseKeyAccount = yield* Effect.serviceOption(MossEnterpriseKeyAccount);
      const serverSettings = yield* Effect.serviceOption(ServerSettingsService);
      let cachedTier: {
        readonly key: string;
        readonly value: MossPayAccountTier;
        readonly fetchedAt: number;
      } | null = null;
      let lastCatalogReleaseMode: "legacy" | "subscriptions" | null = null;

      const recordObservedTier = (key: string, value: MossPayAccountTier): Effect.Effect<void> => {
        cachedTier = { key, value, fetchedAt: now() };
        if (Option.isNone(serverSettings)) return Effect.void;
        return syncSavedMossManagedAccountTier(serverSettings.value, value.isFreeAccount);
      };

      const isEnterpriseKeyActive = (): Effect.Effect<boolean> =>
        Option.isSome(enterpriseKeyAccount)
          ? enterpriseKeyAccount.value.getState().pipe(
              Effect.map((state) => state.active === true),
              Effect.orElseSucceed(() => false),
            )
          : Effect.succeed(false);

      const withGateway = <A>(
        fn: (input: {
          modelGatewayUrl: string;
          accessToken: string;
          credential: MossPayAuthorityCredential;
        }) => Promise<A>,
      ): Effect.Effect<A, MossPayError> =>
        Effect.gen(function* () {
          const credential = yield* resolveMossPayAuthorityCredential({
            phoneAccount,
            cloudAccount,
          }).pipe(Effect.mapError(toMossPayError));
          if (
            !isTrustedMossManagedGatewayUrlForAuthority(credential.gatewayBaseUrl, credential.realm)
          ) {
            return yield* Effect.fail(
              new MossPayError({
                code: "not_configured",
                message: SAFE_MOSS_PAY_ERROR_MESSAGES.not_configured,
              }),
            );
          }
          return yield* Effect.tryPromise({
            try: () =>
              fn({
                modelGatewayUrl: credential.gatewayBaseUrl,
                accessToken: credential.accessToken,
                credential,
              }),
            catch: toMossPayError,
          });
        });

      const getCatalog = (): Effect.Effect<MossPayCatalog, MossPayError> => {
        const publicCatalog = () =>
          Effect.tryPromise({
            try: fetchPublicAuthorityCatalog,
            catch: toMossPayError,
          });
        const regionalGatewayCatalog = () =>
          withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
            const json = await mossPayFetch({
              realm: credential.realm,
              modelGatewayUrl,
              accessToken,
              method: "GET",
              path: "/catalog",
            });
            return normalizeMossPayCatalogPayload(
              json,
              catalogPaymentMethods(json, credential.realm),
              paymentMethodsForRealm(credential.realm)[0]?.id,
            );
          });
        // Authenticated catalogs include the owner's independent media wallet.
        // Retain public membership discovery when account restore is unavailable.
        return regionalGatewayCatalog().pipe(
          Effect.tap((catalog) =>
            Effect.sync(() => {
              lastCatalogReleaseMode =
                catalog.releaseMode === "subscriptions" ? "subscriptions" : "legacy";
            }),
          ),
          Effect.catch((error) =>
            error.code === "not_configured" && error.realm === "memfire-phone"
              ? Effect.fail(error)
              : publicCatalog().pipe(Effect.catch(() => Effect.fail(error))),
          ),
        );
      };

      const getQuota = (): Effect.Effect<MossPayQuota, MossPayError> =>
        Effect.gen(function* () {
          const enterpriseActive = yield* isEnterpriseKeyActive();
          const { quota, cacheKey } = yield* withGateway(async ({ credential }) => {
            const [authorityQuota, relayQuota] = await Promise.all([
              fetchAuthorityAccountQuota(credential),
              fetchRealtimeQuota(credential),
            ]);
            const normalized = normalizeMossPayQuota(
              authorityQuota.account,
              relayQuota ?? authorityQuota.realtime,
            );
            const accountLane: "cn" | "global" | "enterprise" = enterpriseActive
              ? "enterprise"
              : credential.realm === "memfire-phone"
                ? "cn"
                : "global";
            return {
              quota: {
                ...normalized,
                accountLane,
                ...(lastCatalogReleaseMode !== null ? { releaseMode: lastCatalogReleaseMode } : {}),
                ...(enterpriseActive ? { isFreeAccount: false } : {}),
              },
              cacheKey: enterpriseActive
                ? "enterprise"
                : `${credential.realm}:${credential.accessToken}`,
            };
          });
          if (typeof quota.isFreeAccount === "boolean") {
            yield* recordObservedTier(cacheKey, {
              isFreeAccount: quota.isFreeAccount,
              accountLane: quota.accountLane ?? (enterpriseActive ? "enterprise" : "cn"),
            });
          }
          return quota;
        });

      const getAccountTier = (): Effect.Effect<MossPayAccountTier, MossPayError> =>
        Effect.gen(function* () {
          const enterpriseActive = yield* isEnterpriseKeyActive();
          if (enterpriseActive) {
            const value: MossPayAccountTier = {
              isFreeAccount: false,
              accountLane: "enterprise",
            };
            yield* recordObservedTier("enterprise", value);
            return value;
          }
          const credential = yield* resolveMossPayAuthorityCredential({
            phoneAccount,
            cloudAccount,
          }).pipe(Effect.mapError(toMossPayError));
          const cacheKey = `${credential.realm}:${credential.accessToken}`;
          if (
            cachedTier !== null &&
            cachedTier.key === cacheKey &&
            now() - cachedTier.fetchedAt < tierCacheTtlMs
          ) {
            return cachedTier.value;
          }
          const resolved = yield* Effect.tryPromise({
            try: async () => {
              const authority = configuredAuthorityRest({ credential });
              return fetchAuthorityAccountTier({
                baseUrl: authority.baseUrl,
                publishableKey: authority.publishableKey,
                accessToken: credential.accessToken,
              });
            },
            catch: toMossPayError,
          });
          if (!resolved) {
            return yield* Effect.fail(
              new MossPayError({
                code: "gateway_unavailable",
                message: SAFE_MOSS_PAY_ERROR_MESSAGES.gateway_unavailable,
              }),
            );
          }
          const value: MossPayAccountTier = {
            isFreeAccount: resolved.isFreeAccount,
            accountLane: credential.realm === "memfire-phone" ? "cn" : "global",
          };
          yield* recordObservedTier(cacheKey, value);
          return value;
        });

      const createOrder = (
        input: MossPayCreateOrderInput,
      ): Effect.Effect<MossPayOrder, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: "/orders",
            body: {
              order_type: input.orderType,
              item_code: input.itemCode,
              ...(input.billingCycle === undefined ? {} : { billing_cycle: input.billingCycle }),
              ...(input.rail === undefined ? {} : { rail: input.rail }),
              ...(input.closeOutTradeNo === undefined
                ? {}
                : { close_out_trade_no: input.closeOutTradeNo }),
              ...(input.idempotencyKey === undefined
                ? {}
                : { idempotency_key: input.idempotencyKey }),
            },
          });
          return parseMossPayOrder(json, input, credential.realm);
        });

      const getOrder = (input: MossPayGetOrderInput): Effect.Effect<MossPayOrder, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "GET",
            path: `/orders/${encodeURIComponent(input.outTradeNo)}`,
          });
          return parseMossPayOrder(
            json,
            { orderType: "points", itemCode: "", outTradeNo: input.outTradeNo },
            credential.realm,
          );
        });

      const closeOrder = (
        input: MossPayCloseOrderInput,
      ): Effect.Effect<MossPayCloseOrderResult, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: `/orders/${encodeURIComponent(input.outTradeNo)}/close`,
            body: {},
            allowConflictErrors: ["order_already_paid"],
          });
          return {
            closed: json.closed === true,
            alreadyClosed: Boolean(firstDefined(json.already_closed, json.alreadyClosed, false)),
            alreadyPaid: Boolean(firstDefined(json.already_paid, json.alreadyPaid, false)),
            outTradeNo:
              asSafeString(firstDefined(json.out_trade_no, json.outTradeNo), 64) ??
              input.outTradeNo,
            status: typeof json.status === "string" ? json.status : null,
          };
        });

      const getSubscription = (): Effect.Effect<MossPayCurrentSubscription, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          try {
            const json = await mossPayFetch({
              realm: credential.realm,
              modelGatewayUrl,
              accessToken,
              method: "GET",
              path: "/subscriptions/current",
            });
            const subscription = normalizeMossPaySubscription(json.subscription);
            const accountNotifications =
              normalizeAccountNotifications(
                firstDefined(json.account_notifications, json.accountNotifications),
              ) ?? [];
            return {
              subscription,
              accountNotifications,
            };
          } catch (error) {
            if (error instanceof MossPayError && error.code === "unsupported_endpoint") {
              return { subscription: null, accountNotifications: [] };
            }
            throw error;
          }
        });

      const createSubscription = (
        input: MossPayCreateSubscriptionInput,
      ): Effect.Effect<MossPaySubscriptionCheckout, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: "/subscriptions",
            body: {
              plan_code: input.planCode,
              billing_cycle: input.billingCycle,
              rail: input.rail,
              ...(input.closeOutTradeNo === undefined
                ? {}
                : { close_out_trade_no: input.closeOutTradeNo }),
            },
          });
          return normalizeMossPaySubscriptionCheckout(json);
        });

      const upgradeSubscription = (
        input: MossPayUpgradeSubscriptionInput,
      ): Effect.Effect<MossPayOrder, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: "/subscriptions/upgrade",
            body: {
              plan_code: input.planCode,
              billing_cycle: input.billingCycle,
              auto_renew: input.autoRenew === true,
              rail: input.rail,
              ...(input.closeOutTradeNo === undefined
                ? {}
                : { close_out_trade_no: input.closeOutTradeNo }),
            },
          });
          return parseMossPayOrder(
            json,
            { orderType: "plan_upgrade", itemCode: input.planCode },
            credential.realm,
          );
        });

      const downgradeSubscription = (
        input: MossPayDowngradeSubscriptionInput,
      ): Effect.Effect<MossPayDowngradeSubscriptionResult, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: `/subscriptions/${encodeURIComponent(input.subscriptionId)}/downgrade`,
            body: {
              next_plan_code: input.nextPlanCode,
            },
          });
          const subscriptionId =
            asSafeString(firstDefined(json.subscription_id, json.subscriptionId), 128) ??
            input.subscriptionId;
          const planCode = asSafeString(firstDefined(json.plan_code, json.planCode), 64);
          if (!planCode) {
            throw invalidAuthorityResponse();
          }
          const rawNextPlanCode = firstDefined(json.next_plan_code, json.nextPlanCode);
          const nextPlanCode =
            rawNextPlanCode === null || rawNextPlanCode === undefined
              ? null
              : asSafeString(rawNextPlanCode, 64);
          const rawNextPlanDisplayName = firstDefined(
            json.next_plan_display_name,
            json.nextPlanDisplayName,
          );
          const nextPlanDisplayName =
            typeof rawNextPlanDisplayName === "string" && rawNextPlanDisplayName.trim().length > 0
              ? rawNextPlanDisplayName.trim()
              : null;
          const reason = typeof json.reason === "string" ? json.reason : undefined;
          return {
            applied: json.applied === true,
            subscriptionId,
            planCode,
            nextPlanCode,
            nextPlanDisplayName,
            effectiveAt: asIsoDateTime(firstDefined(json.effective_at, json.effectiveAt)),
            requiresResign: Boolean(firstDefined(json.requires_resign, json.requiresResign, false)),
            ...(reason !== undefined ? { reason } : {}),
          };
        });

      const cancelSubscription = (
        input: MossPayCancelSubscriptionInput,
      ): Effect.Effect<MossPayCancelSubscriptionResult, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: `/subscriptions/${encodeURIComponent(input.subscriptionId)}/cancel`,
            body: {},
          });
          let currentPeriodEnd = asIsoDateTime(
            firstDefined(json.current_period_end, json.currentPeriodEnd),
          );
          if (currentPeriodEnd === null) {
            const currentJson = await mossPayFetch({
              realm: credential.realm,
              modelGatewayUrl,
              accessToken,
              method: "GET",
              path: "/subscriptions/current",
            }).catch(() => null);
            const sub = currentJson ? normalizeMossPaySubscription(currentJson.subscription) : null;
            if (sub && sub.id === input.subscriptionId) {
              currentPeriodEnd = sub.currentPeriodEnd;
            }
          }
          const reason = typeof json.reason === "string" ? json.reason : undefined;
          return {
            applied: json.applied === true,
            alreadyApplied: Boolean(firstDefined(json.already_applied, json.alreadyApplied, false)),
            status: typeof json.status === "string" ? json.status : null,
            currentPeriodEnd,
            ...(reason !== undefined ? { reason } : {}),
          };
        });

      const getPaymentHistory = (): Effect.Effect<MossPayPaymentHistory, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          try {
            const json = await mossPayFetch({
              realm: credential.realm,
              modelGatewayUrl,
              accessToken,
              method: "GET",
              path: "/orders?limit=50",
            });
            if (!Array.isArray(json.orders)) {
              throw invalidAuthorityResponse();
            }
            return normalizeMossPayGatewayOrdersHistory(json.orders);
          } catch (error) {
            if (error instanceof MossPayError && error.code === "unsupported_endpoint") {
              return { records: [] };
            }
            throw error;
          }
        });

      const dismissNotification = (
        input: MossPayDismissNotificationInput,
      ): Effect.Effect<MossPayDismissNotificationResult, MossPayError> =>
        withGateway(async ({ modelGatewayUrl, accessToken, credential }) => {
          const json = await mossPayFetch({
            realm: credential.realm,
            modelGatewayUrl,
            accessToken,
            method: "POST",
            path: `/notifications/${encodeURIComponent(input.notificationId)}/read`,
            body: {},
          });
          const readAt = asIsoDateTime(firstDefined(json.read_at, json.readAt));
          return {
            dismissed: json.updated === true || readAt !== null,
            ...(readAt !== null ? { readAt } : {}),
          };
        });

      const service: MossPayServiceShape = {
        getCatalog,
        getQuota,
        getAccountTier,
        createOrder,
        getOrder,
        closeOrder,
        getSubscription,
        createSubscription,
        upgradeSubscription,
        downgradeSubscription,
        cancelSubscription,
        getPaymentHistory,
        dismissNotification,
      };
      options?.onReady?.(service);
      return service;
    }),
  );
}

export const MossPayServiceLive = makeMossPayServiceLive();
