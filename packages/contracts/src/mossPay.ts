import { Schema } from "effect";

import { IsoDateTime, NonNegativeInt, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas";

// Moss 会员/积分支付契约。档位与积分包的数字由 memfire `moss_plans` /
// `moss_point_packages` / `moss_subscription_plans` / `moss_addon_packs` 表配置，前端只读，不写死。

export const MossPayOrderType = Schema.Literals([
  "plan",
  "plan_upgrade",
  "points",
  "pack",
  "media_topup",
]);
export type MossPayOrderType = typeof MossPayOrderType.Type;

export const MossPayOrderKind = Schema.Literals([
  "plan",
  "plan_upgrade",
  "pack",
  "subscription",
  "media_topup",
]);
export type MossPayOrderKind = typeof MossPayOrderKind.Type;

export const MossPayReleaseMode = Schema.Literals(["legacy", "subscriptions"]);
export type MossPayReleaseMode = typeof MossPayReleaseMode.Type;

export const MossPayMarket = Schema.Literals(["cn", "global"]);
export type MossPayMarket = typeof MossPayMarket.Type;

export const MossPayCurrency = Schema.Literals(["CNY", "USD"]);
export type MossPayCurrency = typeof MossPayCurrency.Type;

export const MossPaySubscriptionTier = Schema.Literals(["go", "pro", "max", "ultra"]);
export type MossPaySubscriptionTier = typeof MossPaySubscriptionTier.Type;

export const MossPayBillingCycle = Schema.Literals(["monthly", "yearly", "once"]);
export type MossPayBillingCycle = typeof MossPayBillingCycle.Type;

export const MossPaySubscriptionBillingCycle = Schema.Literals(["monthly", "yearly"]);
export type MossPaySubscriptionBillingCycle = typeof MossPaySubscriptionBillingCycle.Type;

export const MossPaySubscriptionRailId = Schema.Literals([
  "wechat_papay",
  "alipay_cycle",
  "stripe",
]);
export type MossPaySubscriptionRailId = typeof MossPaySubscriptionRailId.Type;

export const MossPaySubscriptionStatus = Schema.Literals([
  "signing",
  "active",
  "renewal_due",
  "past_due",
  "cancelled",
  "expired",
]);
export type MossPaySubscriptionStatus = typeof MossPaySubscriptionStatus.Type;

export const MossPaySubscriptionPlan = Schema.Struct({
  code: TrimmedNonEmptyString,
  market: MossPayMarket,
  tier: MossPaySubscriptionTier,
  displayName: Schema.String,
  displayMultiple: Schema.NullOr(PositiveInt),
  currency: MossPayCurrency,
  monthlyPriceMinor: PositiveInt,
  annualPriceMinor: Schema.NullOr(PositiveInt),
  taxExclusive: Schema.Boolean,
  sortOrder: Schema.Number,
});
export type MossPaySubscriptionPlan = typeof MossPaySubscriptionPlan.Type;

export const MossPayAddonPack = Schema.Struct({
  code: TrimmedNonEmptyString,
  market: MossPayMarket,
  displayName: Schema.String,
  displayMultiple: Schema.optional(Schema.NullOr(PositiveInt)),
  currency: MossPayCurrency,
  priceMinor: PositiveInt,
  expires: Schema.Literal(false),
  taxExclusive: Schema.Boolean,
  sortOrder: Schema.Number,
});
export type MossPayAddonPack = typeof MossPayAddonPack.Type;

export const MossPayPlan = Schema.Struct({
  code: TrimmedNonEmptyString,
  displayName: Schema.String,
  monthlyPriceCny: Schema.Number,
  /** Internal display unit: provider-cost cents for cost v1, weighted credits during rollout. */
  monthlyCreditLimit: Schema.Number,
  /** Rolling five-hour guardrail, expressed in the same billing-model unit. */
  fiveHourCreditLimit: Schema.Number,
  /** Rolling seven-day guardrail, expressed in the same billing-model unit. */
  weeklyCreditLimit: Schema.Number,
  /** Product estimate only; actual tasks vary by model, cache hits, context, and output. */
  standardTaskEstimate: Schema.Number,
  /** Versioned settlement policy so clients never infer token equivalence. */
  billingModel: Schema.Literals(["cost_budget_v1", "weighted_credits_v1"]),
  /** Legacy transition fields; retained while older gateway deployments drain. */
  monthlyTokenLimit: Schema.Number,
  monthlyRequestLimit: Schema.Number,
  modelAllowlist: Schema.Array(Schema.String),
  monthlyRealtimeCostLimitNanoUsd: Schema.Number,
  monthlyRealtimeSessionLimit: Schema.Number,
  realtimeModelAllowlist: Schema.Array(Schema.String),
  estimatedRealtimeMinutes: Schema.Number,
  sortOrder: Schema.Number,
});
export type MossPayPlan = typeof MossPayPlan.Type;

export const MossPayPointPackage = Schema.Struct({
  code: TrimmedNonEmptyString,
  displayName: Schema.String,
  priceCny: Schema.Number,
  points: Schema.Number,
  tokensPerPoint: Schema.Number,
  sortOrder: Schema.Number,
});
export type MossPayPointPackage = typeof MossPayPointPackage.Type;

export const MossPayRailId = Schema.Literals(["wechat_pay", "alipay", "stripe_checkout"]);
export type MossPayRailId = typeof MossPayRailId.Type;

export const MossPayPaymentMethod = Schema.Struct({
  id: MossPayRailId,
  displayName: Schema.String,
  kind: Schema.Literals(["qr", "hosted"]),
});
export type MossPayPaymentMethod = typeof MossPayPaymentMethod.Type;

/** Exact nano-CNY amounts never pass through JavaScript floating point. */
export const MossMediaNanoCny = Schema.String.check(
  Schema.makeFilter(
    (value) => /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n,
  ),
);

export const MossPayMediaWallet = Schema.Struct({
  walletKind: Schema.Literals(["media_cost_v1"]),
  currency: Schema.Literals(["CNY"]),
  pointsPerCny: Schema.Literals([100]),
  availableNanoCny: MossMediaNanoCny,
  heldNanoCny: MossMediaNanoCny,
  /** Missing only on older deployments. Reviews never imply a completed refund. */
  reviewRequired: Schema.optional(Schema.Boolean),
});
export type MossPayMediaWallet = typeof MossPayMediaWallet.Type;

export const MossPayMediaTopupPackage = Schema.Struct({
  code: TrimmedNonEmptyString,
  displayName: Schema.String,
  currency: Schema.Literals(["CNY", "USD"]),
  amountMinor: PositiveInt,
  rail: MossPayRailId,
  available: Schema.Boolean,
  creditNanoCny: Schema.NullOr(MossMediaNanoCny),
  fxVersion: Schema.NullOr(TrimmedNonEmptyString),
});
export type MossPayMediaTopupPackage = typeof MossPayMediaTopupPackage.Type;

export const MossAccountNotificationType = Schema.Literals([
  "annual_heads_up_15d",
  "renewal_reminder_5d",
  "wechat_pre_debit",
  "downgrade_resign_required",
]);
export type MossAccountNotificationType = typeof MossAccountNotificationType.Type;

export const MossAccountNotification = Schema.Struct({
  id: TrimmedNonEmptyString,
  subscriptionId: Schema.NullOr(TrimmedNonEmptyString),
  noticeType: MossAccountNotificationType,
  title: Schema.String,
  body: Schema.String,
  payload: Schema.Record(Schema.String, Schema.Unknown),
  readAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type MossAccountNotification = typeof MossAccountNotification.Type;

export const MossPayCatalog = Schema.Struct({
  releaseMode: Schema.optional(MossPayReleaseMode),
  market: Schema.optional(MossPayMarket),
  currency: Schema.optional(MossPayCurrency),
  plans: Schema.Array(MossPayPlan),
  subscriptionPlans: Schema.optional(Schema.Array(MossPaySubscriptionPlan)),
  addonPacks: Schema.optional(Schema.Array(MossPayAddonPack)),
  pointPackages: Schema.Array(MossPayPointPackage),
  /** Available payment rails for the verified account realm. */
  paymentMethods: Schema.Array(MossPayPaymentMethod),
  /** False when this region's payment provider can't sell a plan yet. Absent when unknown. */
  plansPurchasable: Schema.optional(Schema.Boolean),
  /** Independent media cost wallet; absent while a regional deployment rolls out. */
  mediaTopupPackages: Schema.optional(Schema.Array(MossPayMediaTopupPackage)),
  mediaWallet: Schema.optional(Schema.NullOr(MossPayMediaWallet)),
  /** Account notifications returned by moss-pay (e.g., 5-day renewal reminders). */
  accountNotifications: Schema.optional(Schema.Array(MossAccountNotification)),
});
export type MossPayCatalog = typeof MossPayCatalog.Type;

export const MossPayPaymentRecordRail = Schema.Literals([
  "wechat_pay",
  "alipay",
  "wechat_papay",
  "alipay_cycle",
  "stripe_checkout",
  "stripe",
]);
export type MossPayPaymentRecordRail = typeof MossPayPaymentRecordRail.Type;

export const MossPayCreateOrderInput = Schema.Struct({
  orderType: MossPayOrderType,
  itemCode: TrimmedNonEmptyString,
  billingCycle: Schema.optional(MossPayBillingCycle),
  rail: Schema.optional(MossPayRailId),
  closeOutTradeNo: Schema.optional(TrimmedNonEmptyString),
  /** Required by the server for media_topup; retry an uncertain request with the same key. */
  idempotencyKey: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
});
export type MossPayCreateOrderInput = typeof MossPayCreateOrderInput.Type;

export const MossPayOrderRefundStatus = Schema.Literals(["pending", "refunded", "review_required"]);
export type MossPayOrderRefundStatus = typeof MossPayOrderRefundStatus.Type;

export const MossPayOrder = Schema.Struct({
  outTradeNo: Schema.String,
  orderType: MossPayOrderType,
  orderKind: Schema.optional(MossPayOrderKind),
  itemCode: Schema.String,
  billingCycle: Schema.optional(MossPayBillingCycle),
  autoRenew: Schema.optional(Schema.Boolean),
  amountCny: Schema.Number,
  /** Exact settled minor units used to derive the revenue-backed cost budget. */
  amountMinor: Schema.Number,
  currency: Schema.Literals(["CNY", "USD"]),
  status: Schema.String,
  rail: Schema.optional(MossPayPaymentRecordRail),
  codeUrl: Schema.NullOr(Schema.String),
  checkoutUrl: Schema.NullOr(Schema.String),
  applied: Schema.optional(Schema.Boolean),
  subscriptionId: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  errorCode: Schema.optional(Schema.NullOr(Schema.String)),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  refundStatus: Schema.optional(Schema.NullOr(MossPayOrderRefundStatus)),
  mediaCreditNanoCny: Schema.optional(MossMediaNanoCny),
  fxVersion: Schema.optional(TrimmedNonEmptyString),
  identityRealm: Schema.optional(Schema.Literals(["memfire-phone", "supabase-google"])),
  checkoutError: Schema.optional(Schema.NullOr(Schema.String)),
  refundReviewRequired: Schema.optional(Schema.Boolean),
});
export type MossPayOrder = typeof MossPayOrder.Type;

export function isMossPayOrderSettled(status: string, refundReviewRequired = false): boolean {
  return status === "fulfilled" && !refundReviewRequired;
}

export const MossPayGetOrderInput = Schema.Struct({
  outTradeNo: TrimmedNonEmptyString,
});
export type MossPayGetOrderInput = typeof MossPayGetOrderInput.Type;

export const MossPayCloseOrderInput = Schema.Struct({
  outTradeNo: TrimmedNonEmptyString,
});
export type MossPayCloseOrderInput = typeof MossPayCloseOrderInput.Type;

export const MossPayCloseOrderResult = Schema.Struct({
  closed: Schema.Boolean,
  alreadyClosed: Schema.Boolean,
  alreadyPaid: Schema.Boolean,
  outTradeNo: TrimmedNonEmptyString,
  status: Schema.NullOr(Schema.String),
});
export type MossPayCloseOrderResult = typeof MossPayCloseOrderResult.Type;

export const MossPaySubscription = Schema.Struct({
  id: TrimmedNonEmptyString,
  planCode: TrimmedNonEmptyString,
  nextPlanCode: Schema.optional(Schema.NullOr(TrimmedNonEmptyString)),
  requiresResign: Schema.optional(Schema.Boolean),
  billingCycle: MossPaySubscriptionBillingCycle,
  rail: MossPaySubscriptionRailId,
  status: MossPaySubscriptionStatus,
  contractId: Schema.NullOr(TrimmedNonEmptyString),
  amountMinor: PositiveInt,
  monthlyAmountMinor: PositiveInt,
  currency: MossPayCurrency,
  periodIndex: NonNegativeInt,
  currentPeriodStart: Schema.NullOr(IsoDateTime),
  currentPeriodEnd: Schema.NullOr(IsoDateTime),
  quotaPeriodStart: Schema.NullOr(IsoDateTime),
  quotaPeriodEnd: Schema.NullOr(IsoDateTime),
  graceUntil: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type MossPaySubscription = typeof MossPaySubscription.Type;

export const MossPayCurrentSubscription = Schema.Struct({
  subscription: Schema.NullOr(MossPaySubscription),
  accountNotifications: Schema.Array(MossAccountNotification),
});
export type MossPayCurrentSubscription = typeof MossPayCurrentSubscription.Type;

export const MossPayCreateSubscriptionInput = Schema.Struct({
  planCode: TrimmedNonEmptyString,
  billingCycle: MossPaySubscriptionBillingCycle,
  rail: Schema.Literals(["wechat_papay", "alipay_cycle"]),
  closeOutTradeNo: Schema.optional(TrimmedNonEmptyString),
});
export type MossPayCreateSubscriptionInput = typeof MossPayCreateSubscriptionInput.Type;

export const MossPayUpgradeSubscriptionInput = Schema.Struct({
  planCode: TrimmedNonEmptyString,
  billingCycle: MossPaySubscriptionBillingCycle,
  autoRenew: Schema.optional(Schema.Boolean),
  rail: MossPayRailId,
  closeOutTradeNo: Schema.optional(TrimmedNonEmptyString),
});
export type MossPayUpgradeSubscriptionInput = typeof MossPayUpgradeSubscriptionInput.Type;

export const MossPayDowngradeSubscriptionInput = Schema.Struct({
  subscriptionId: TrimmedNonEmptyString,
  nextPlanCode: Schema.NullOr(TrimmedNonEmptyString),
});
export type MossPayDowngradeSubscriptionInput = typeof MossPayDowngradeSubscriptionInput.Type;

export const MossPayDowngradeSubscriptionResult = Schema.Struct({
  applied: Schema.Boolean,
  subscriptionId: TrimmedNonEmptyString,
  planCode: TrimmedNonEmptyString,
  nextPlanCode: Schema.NullOr(TrimmedNonEmptyString),
  nextPlanDisplayName: Schema.NullOr(Schema.String),
  effectiveAt: Schema.NullOr(IsoDateTime),
  requiresResign: Schema.Boolean,
  reason: Schema.optional(Schema.String),
});
export type MossPayDowngradeSubscriptionResult = typeof MossPayDowngradeSubscriptionResult.Type;

export const MossPaySubscriptionCheckout = Schema.Struct({
  subscriptionId: TrimmedNonEmptyString,
  outTradeNo: TrimmedNonEmptyString,
  planCode: TrimmedNonEmptyString,
  billingCycle: MossPaySubscriptionBillingCycle,
  rail: Schema.Literals(["wechat_papay", "alipay_cycle"]),
  amountMinor: PositiveInt,
  monthlyAmountMinor: PositiveInt,
  currency: MossPayCurrency,
  status: MossPaySubscriptionStatus,
  codeUrl: Schema.NullOr(Schema.String),
});
export type MossPaySubscriptionCheckout = typeof MossPaySubscriptionCheckout.Type;

export const MossPayCancelSubscriptionInput = Schema.Struct({
  subscriptionId: TrimmedNonEmptyString,
});
export type MossPayCancelSubscriptionInput = typeof MossPayCancelSubscriptionInput.Type;

export const MossPayCancelSubscriptionResult = Schema.Struct({
  applied: Schema.Boolean,
  alreadyApplied: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  currentPeriodEnd: Schema.NullOr(IsoDateTime),
  reason: Schema.optional(Schema.String),
});
export type MossPayCancelSubscriptionResult = typeof MossPayCancelSubscriptionResult.Type;

export const MossPayPaymentRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  paidAt: IsoDateTime,
  itemCode: TrimmedNonEmptyString,
  displayName: Schema.optional(Schema.NullOr(Schema.String)),
  orderType: Schema.Literals(["plan", "plan_upgrade", "pack", "subscription"]),
  billingCycle: Schema.NullOr(MossPayBillingCycle),
  amountMinor: PositiveInt,
  currency: MossPayCurrency,
  rail: Schema.NullOr(MossPayPaymentRecordRail),
  status: Schema.Literals(["paid", "fulfilled", "refunding", "refunded"]),
});
export type MossPayPaymentRecord = typeof MossPayPaymentRecord.Type;

export const MossPayPaymentHistory = Schema.Struct({
  records: Schema.Array(MossPayPaymentRecord),
});
export type MossPayPaymentHistory = typeof MossPayPaymentHistory.Type;

export const MossPayDismissNotificationInput = Schema.Struct({
  notificationId: TrimmedNonEmptyString,
});
export type MossPayDismissNotificationInput = typeof MossPayDismissNotificationInput.Type;

export const MossPayDismissNotificationResult = Schema.Struct({
  dismissed: Schema.Boolean,
  readAt: Schema.optional(Schema.NullOr(IsoDateTime)),
});
export type MossPayDismissNotificationResult = typeof MossPayDismissNotificationResult.Type;

export const MossPayQuotaPolicyMode = Schema.Literals(["metered", "unlimited", "unavailable"]);
export type MossPayQuotaPolicyMode = typeof MossPayQuotaPolicyMode.Type;

export const MossPayBillingModel = Schema.Literals([
  "cost_budget_v1",
  "wallet_credits_v1",
  "weighted_credits_v1",
  "legacy_tokens",
]);
export type MossPayBillingModel = typeof MossPayBillingModel.Type;

export const MossPayUsageWindowKey = Schema.Literals([
  "five_hour",
  "weekly",
  "monthly",
  "lifetime",
]);
export type MossPayUsageWindowKey = typeof MossPayUsageWindowKey.Type;

export const MossPayUsageLimit = Schema.Struct({
  key: MossPayUsageWindowKey,
  /** Exact provider/accounting window duration when known. */
  durationSeconds: Schema.NullOr(PositiveInt),
  /** Provider-cost cents for cost v1, weighted credits for v1, or legacy tokens. */
  limit: Schema.NullOr(Schema.Number),
  used: Schema.Number,
  resetsAt: Schema.NullOr(IsoDateTime),
});
export type MossPayUsageLimit = typeof MossPayUsageLimit.Type;

// 账号当前额度与积分快照（账号页展示用）。
export const MossPayQuota = Schema.Struct({
  planCode: Schema.NullOr(Schema.String),
  billingModel: MossPayBillingModel,
  /** Canonical Codex-style windows, ordered by the server. */
  usageLimits: Schema.Array(MossPayUsageLimit),
  /** Explicit policy state; unavailable is never inferred as unlimited. */
  quotaPolicyMode: MossPayQuotaPolicyMode,
  periodStart: Schema.NullOr(IsoDateTime),
  periodEnd: Schema.NullOr(IsoDateTime),
  /** Opaque provider identity for this exact window; never synthesized by the client. */
  windowId: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  /**
   * Opaque server role/source for the window (for example `weekly` or `primary`).
   * Clients must not infer a natural calendar boundary from this value.
   */
  windowSource: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  /** Provider duration, or the exact difference between valid provider period bounds. */
  windowDurationSeconds: Schema.NullOr(PositiveInt),
  /**
   * Provider-defined token bound. Null never implies unlimited; only the
   * explicit unlimited policy with both request/token bounds null is unlimited.
   */
  tokenLimit: Schema.NullOr(Schema.Number),
  tokensUsed: Schema.Number,
  /** Provider-defined request bound. Null is unknown unless policy mode is explicitly unlimited. */
  requestLimit: Schema.NullOr(Schema.Number),
  requestsUsed: Schema.Number,
  creditBalance: Schema.Number,
  realtimeConfigured: Schema.Boolean,
  realtimeModelAllowlist: Schema.Array(Schema.String),
  realtimeCostLimitNanoUsd: Schema.NullOr(Schema.Number),
  realtimeCostUsedNanoUsd: Schema.Number,
  realtimeCostReservedNanoUsd: Schema.Number,
  realtimeSessionLimit: Schema.NullOr(Schema.Number),
  realtimeSessionsUsed: Schema.Number,
  realtimeEstimatedMinutesRemaining: Schema.NullOr(Schema.Number),
  isFreeAccount: Schema.optional(Schema.Boolean),
  accountLane: Schema.optional(Schema.Literals(["cn", "global", "enterprise"])),
  releaseMode: Schema.optional(MossPayReleaseMode),
  /** Account notifications (e.g., 5-day renewal reminders); absent on older deployments. */
  accountNotifications: Schema.optional(Schema.Array(MossAccountNotification)),
});
export type MossPayQuota = typeof MossPayQuota.Type;
