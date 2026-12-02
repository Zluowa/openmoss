import { describe, expect, it } from "vitest";

import {
  MOSS_AUTO_RENEW_AGREEMENT_COMPANY_NAME,
  MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE,
  MOSS_AUTO_RENEW_AGREEMENT_SECTIONS,
  MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_PHONE,
  MOSS_SUBSCRIPTION_COPY,
  MOSS_SUBSCRIPTION_QR_TTL_MS,
  areSubscriptionPlansPurchasable,
  buildAddonPackCards,
  buildDowngradeConfirmation,
  buildPaymentStepModel,
  buildPlanCards,
  buildSharedAutoRenewAgreement,
  buildSubscriptionSummary,
  canCancelAutoRenew,
  canPurchaseAddonPacks,
  canScheduleDowngrade,
  classifyPaymentError,
  closePaymentFlow,
  computeUsagePercent,
  createInitialPaymentFlowState,
  formatMoneyMinor,
  formatPaymentHistoryRows,
  formatSharedSubscriptionCopy,
  formatSharedSubscriptionText,
  getActivePollingCheckout,
  getPaymentFlowStatusCopyKey,
  interpretCancelSubscriptionResult,
  isSamePaymentTarget,
  isSubscriptionsRelease,
  isUnsupportedEndpointError,
  mapPaymentErrorToCopyKey,
  openPaymentFlow,
  receivePaymentFlowCheckout,
  receivePaymentFlowCreateError,
  receivePaymentFlowOrderPoll,
  receivePaymentFlowPollError,
  receivePaymentFlowPreviousAlreadyPaid,
  receivePaymentFlowSubscriptionPoll,
  resolveCheckoutRoute,
  resolveEffectiveBillingCycle,
  resolveOrderPaymentFlowState,
  resolvePaymentStepDisplayPrice,
  resolvePlanChangeAction,
  resolveSubscriptionPaymentFlowState,
  restorePreviousUnpaidCheckout,
  selectActiveRenewalReminder,
  selectPaymentFlowMethod,
  shouldPollPaymentFlow,
  shouldRefreshOnAppResume,
  togglePaymentFlowAutoRenew,
  type AddonPackInput,
  type SubscriptionPlanInput,
  type SubscriptionRecordInput,
} from "./mossSubscriptionPlans";

const CN_PLANS: ReadonlyArray<SubscriptionPlanInput> = [
  {
    code: "go_cn",
    market: "cn",
    tier: "go",
    displayName: "Go",
    displayMultiple: null,
    currency: "CNY",
    monthlyPriceMinor: 4900,
    annualPriceMinor: null,
    taxExclusive: false,
    sortOrder: 10,
  },
  {
    code: "pro_cn",
    market: "cn",
    tier: "pro",
    displayName: "Pro",
    displayMultiple: 1,
    currency: "CNY",
    monthlyPriceMinor: 12900,
    annualPriceMinor: 129000,
    taxExclusive: false,
    sortOrder: 20,
  },
  {
    code: "max_cn",
    market: "cn",
    tier: "max",
    displayName: "Max",
    displayMultiple: 5,
    currency: "CNY",
    monthlyPriceMinor: 64900,
    annualPriceMinor: 649000,
    taxExclusive: false,
    sortOrder: 30,
  },
  {
    code: "ultra_cn",
    market: "cn",
    tier: "ultra",
    displayName: "Ultra",
    displayMultiple: 10,
    currency: "CNY",
    monthlyPriceMinor: 129900,
    annualPriceMinor: 1299000,
    taxExclusive: false,
    sortOrder: 40,
  },
];

const CN_PACKS: ReadonlyArray<AddonPackInput> = [
  {
    code: "pack_cn_small",
    market: "cn",
    displayName: "加量包 A",
    displayMultiple: 1,
    currency: "CNY",
    priceMinor: 1000,
    expires: false,
    taxExclusive: false,
    sortOrder: 10,
  },
  {
    code: "pack_cn_medium",
    market: "cn",
    displayName: "加量包 B",
    displayMultiple: 4,
    currency: "CNY",
    priceMinor: 5000,
    expires: false,
    taxExclusive: false,
    sortOrder: 20,
  },
  {
    code: "pack_cn_large",
    market: "cn",
    displayName: "加量包 C",
    displayMultiple: 12,
    currency: "CNY",
    priceMinor: 10000,
    expires: false,
    taxExclusive: false,
    sortOrder: 30,
  },
];

const ACTIVE_PRO_SUB: SubscriptionRecordInput = {
  id: "sub-1",
  planCode: "pro_cn",
  nextPlanCode: null,
  billingCycle: "monthly",
  rail: "wechat_papay",
  status: "active",
  contractId: "wx-contract-1",
  amountMinor: 12900,
  monthlyAmountMinor: 12900,
  currency: "CNY",
  periodIndex: 1,
  currentPeriodStart: "2026-12-01T00:00:00.000Z",
  currentPeriodEnd: "2027-01-01T00:00:00.000Z",
  quotaPeriodStart: "2026-12-01T00:00:00.000Z",
  quotaPeriodEnd: "2027-01-01T00:00:00.000Z",
  graceUntil: null,
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("mossSubscriptionPlans", () => {
  it("gates subscription release and plansPurchasable via one shared decision", () => {
    expect(isSubscriptionsRelease({ releaseMode: "subscriptions" })).toBe(true);
    expect(isSubscriptionsRelease({ releaseMode: "legacy" })).toBe(false);
    expect(isSubscriptionsRelease({})).toBe(false);
    expect(isSubscriptionsRelease(null)).toBe(false);

    expect(areSubscriptionPlansPurchasable({ plansPurchasable: true })).toBe(true);
    expect(areSubscriptionPlansPurchasable({ plansPurchasable: undefined })).toBe(true);
    expect(areSubscriptionPlansPurchasable({ plansPurchasable: false })).toBe(false);
    expect(areSubscriptionPlansPurchasable(null)).toBe(false);
  });

  it("never offers downgrade next period when auto-renew is off and surfaces scheduled nextPlanCode", () => {
    const nonRenewingMaxSub: SubscriptionRecordInput = {
      ...ACTIVE_PRO_SUB,
      planCode: "max_cn",
      status: "cancelled",
      contractId: null,
    };
    expect(canScheduleDowngrade(nonRenewingMaxSub)).toBe(false);
    expect(
      resolvePlanChangeAction({
        currentPlanCode: "max_cn",
        targetPlanCode: "pro_cn",
        plans: CN_PLANS,
        subscription: nonRenewingMaxSub,
      }),
    ).toBe("none");
    expect(
      resolvePlanChangeAction({
        currentPlanCode: "max_cn",
        targetPlanCode: "ultra_cn",
        plans: CN_PLANS,
        subscription: nonRenewingMaxSub,
      }),
    ).toBe("upgrade_now");

    const yearlySub: SubscriptionRecordInput = {
      ...ACTIVE_PRO_SUB,
      planCode: "max_cn",
      billingCycle: "yearly",
      status: "active",
      contractId: "wx-contract-yearly",
    };
    expect(canScheduleDowngrade(yearlySub)).toBe(false);
    expect(
      resolvePlanChangeAction({
        currentPlanCode: "max_cn",
        targetPlanCode: "pro_cn",
        plans: CN_PLANS,
        subscription: yearlySub,
      }),
    ).toBe("none");

    const renewingMaxSubWithDowngrade: SubscriptionRecordInput = {
      ...ACTIVE_PRO_SUB,
      planCode: "max_cn",
      nextPlanCode: "pro_cn",
      status: "active",
      contractId: "wx-contract-2",
    };
    expect(canScheduleDowngrade(renewingMaxSubWithDowngrade)).toBe(true);
    const cards = buildPlanCards({
      plans: CN_PLANS,
      currentPlanCode: "max_cn",
      subscription: renewingMaxSubWithDowngrade,
      selectedCycle: "yearly",
      purchasable: true,
    });
    expect(
      cards.map((c) => [
        c.name,
        c.multipleLabel,
        c.action,
        c.canSelect,
        c.effectiveBillingCycle,
        c.monthlyOnlyBadge,
        c.isScheduledNext,
      ]),
    ).toEqual([
      ["Go", null, "downgrade_next_period", true, "monthly", true, false],
      ["Pro", "1×", "scheduled_next", false, "yearly", false, true],
      ["Max", "5×", "current", false, "yearly", false, false],
      ["Ultra", "10×", "upgrade_now", true, "yearly", false, false],
    ]);
    const serialized = JSON.stringify(cards);
    expect(serialized).not.toMatch(/[¥$]|4900|12900|64900|129900|\b49\b|\b129\b|\b649\b|\b1299\b/);

    const summary = buildSubscriptionSummary({
      subscription: renewingMaxSubWithDowngrade,
      quota: null,
      plans: CN_PLANS,
      nowMs: Date.parse("2026-12-10T00:00:00.000Z"),
    });
    expect(summary.nextPlanCode).toBe("pro_cn");
    expect(summary.nextPlanName).toBe("Pro");
    expect(summary.nextPlanText).toEqual({ key: "nextPeriodPlan", planName: "Pro" });
  });

  it("enforces one single billing-cycle rule and never permits buying annual of the current monthly plan", () => {
    expect(resolveEffectiveBillingCycle(CN_PLANS[0]!, "yearly")).toBe("monthly");
    expect(resolveEffectiveBillingCycle(CN_PLANS[1]!, "yearly")).toBe("yearly");
    const cards = buildPlanCards({
      plans: CN_PLANS,
      currentPlanCode: "pro_cn",
      subscription: ACTIVE_PRO_SUB,
      selectedCycle: "yearly",
      purchasable: true,
    });
    const proCard = cards.find((c) => c.code === "pro_cn");
    expect(proCard?.isCurrent).toBe(true);
    expect(proCard?.action).toBe("current");
    expect(proCard?.canSelect).toBe(false);

    const disabledCards = buildPlanCards({
      plans: CN_PLANS,
      currentPlanCode: null,
      subscription: null,
      selectedCycle: "monthly",
      purchasable: false,
    });
    expect(disabledCards.every((c) => c.canSelect === false)).toBe(true);
  });

  it("reads add-on pack displayName and displayMultiple directly from server catalog without price ratios", () => {
    const packCards = buildAddonPackCards(CN_PACKS);
    expect(packCards).toEqual([
      {
        code: "pack_cn_small",
        name: "加量包 A",
        multipleLabel: "1×",
        neverExpiresKey: "neverExpires",
      },
      {
        code: "pack_cn_medium",
        name: "加量包 B",
        multipleLabel: "4×",
        neverExpiresKey: "neverExpires",
      },
      {
        code: "pack_cn_large",
        name: "加量包 C",
        multipleLabel: "12×",
        neverExpiresKey: "neverExpires",
      },
    ]);
    expect(JSON.stringify(packCards)).not.toMatch(/[¥$]|1000|5000|10000/);

    expect(canPurchaseAddonPacks({ subscription: null, quota: null })).toBe(false);
    expect(canPurchaseAddonPacks({ subscription: ACTIVE_PRO_SUB, quota: null })).toBe(true);
  });

  it("routes upgrades to plan_change, monthly auto-renew to subscription, and never pre-ticks auto-renew", () => {
    const upgradeStep = buildPaymentStepModel({
      target: { kind: "plan", planCode: "max_cn", billingCycle: "monthly" },
      plans: CN_PLANS,
      addonPacks: CN_PACKS,
      market: "cn",
      currentPlanCode: "pro_cn",
      subscription: ACTIVE_PRO_SUB,
    });
    expect(upgradeStep?.defaultAutoRenewChecked).toBe(false);
    expect(upgradeStep?.planChangeAction).toBe("upgrade_now");
    expect(upgradeStep?.effectiveTimingKey).toBe("effectiveNow");
    expect("agreementUrl" in (upgradeStep ?? {})).toBe(false);
    expect(MOSS_AUTO_RENEW_AGREEMENT_SECTIONS).toHaveLength(8);

    expect(
      resolveCheckoutRoute({
        target: { kind: "plan", planCode: "max_cn", billingCycle: "monthly" },
        rail: "wechat_pay",
        autoRenewChecked: false,
        planChangeAction: "upgrade_now",
      }),
    ).toEqual({
      kind: "plan_upgrade",
      planCode: "max_cn",
      billingCycle: "monthly",
      autoRenew: false,
      rail: "wechat_pay",
    });

    expect(
      resolveCheckoutRoute({
        target: { kind: "plan", planCode: "max_cn", billingCycle: "monthly" },
        rail: "wechat_pay",
        autoRenewChecked: true,
        planChangeAction: "upgrade_now",
      }),
    ).toEqual({
      kind: "plan_upgrade",
      planCode: "max_cn",
      billingCycle: "monthly",
      autoRenew: true,
      rail: "wechat_pay",
    });

    expect(
      resolveCheckoutRoute({
        target: { kind: "plan", planCode: "pro_cn", billingCycle: "monthly" },
        rail: "wechat_pay",
        autoRenewChecked: true,
        planChangeAction: "subscribe",
      }),
    ).toEqual({
      kind: "subscription",
      planCode: "pro_cn",
      billingCycle: "monthly",
      rail: "wechat_papay",
    });
  });

  it("drives one shared payment flow: no auto-create on open/toggle, closes previous unpaid order on reopen, shows server order price, keeps polling on transient errors, stops on close", () => {
    const startMs = Date.parse("2026-12-02T00:00:00.000Z");
    const target = { kind: "plan" as const, planCode: "pro_cn", billingCycle: "monthly" as const };
    const model = buildPaymentStepModel({
      target,
      plans: CN_PLANS,
      addonPacks: CN_PACKS,
      market: "cn",
    })!;

    let state = openPaymentFlow(createInitialPaymentFlowState(), target);
    expect(state.phase).toBe("idle");
    expect(state.autoRenewChecked).toBe(false);
    expect(state.selectedRail).toBeNull();
    expect(shouldPollPaymentFlow(state)).toBe(false);

    state = togglePaymentFlowAutoRenew(state, true, model.autoRenewEligible);
    expect(state.phase).toBe("idle");
    expect(state.autoRenewChecked).toBe(true);
    expect(state.activeCheckout).toBeNull();

    state = togglePaymentFlowAutoRenew(state, false, model.autoRenewEligible);
    const selected1 = selectPaymentFlowMethod(state, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: model.autoRenewEligible,
    });
    expect(selected1.command.closePrevious).toBeNull();
    expect(selected1.command.route).toEqual({
      kind: "order",
      orderType: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      rail: "wechat_pay",
    });
    expect(selected1.state.phase).toBe("creating");

    state = receivePaymentFlowCheckout(
      selected1.state,
      {
        kind: "order",
        outTradeNo: "MOSS_FIRST_1",
        orderType: "plan",
        amountMinor: 11900,
        currency: "CNY",
        codeUrl: "weixin://pay/1",
        checkoutUrl: null,
        status: "pending",
      },
      startMs,
    );
    expect(state.phase).toBe("waiting");
    expect(shouldPollPaymentFlow(state)).toBe(true);
    expect(resolvePaymentStepDisplayPrice(model, state.activeCheckout)).toEqual({
      amountMinor: 11900,
      currency: "CNY",
      formatted: "¥119",
      fromServerOrder: true,
    });

    state = receivePaymentFlowPollError(
      state,
      { code: "gateway_unavailable", message: "network timeout" },
      startMs + 5_000,
    );
    expect(state.phase).toBe("waiting");
    expect(shouldPollPaymentFlow(state)).toBe(true);

    state = receivePaymentFlowPollError(state, new TypeError("Failed to fetch"), startMs + 10_000);
    expect(state.phase).toBe("waiting");
    expect(shouldPollPaymentFlow(state)).toBe(true);

    const closed = closePaymentFlow(state);
    // Round 3 Finding 6: open order keeps polling in background until final
    expect(shouldPollPaymentFlow(closed)).toBe(true);
    expect(getActivePollingCheckout(closed)?.outTradeNo).toBe("MOSS_FIRST_1");
    expect(shouldRefreshOnAppResume(closed)).toBe(true);
    expect(closed.lastUnpaidCheckout).toMatchObject({
      kind: "order",
      outTradeNo: "MOSS_FIRST_1",
      target,
      rail: "wechat_pay",
    });

    const reopened = openPaymentFlow(closed, target);
    expect(reopened.phase).toBe("idle");
    expect(reopened.autoRenewChecked).toBe(false);
    const selected2 = selectPaymentFlowMethod(reopened, {
      rail: "alipay",
      planChangeAction: "subscribe",
      autoRenewEligible: model.autoRenewEligible,
    });
    expect(selected2.command.closePrevious).toMatchObject({
      kind: "order",
      outTradeNo: "MOSS_FIRST_1",
      target,
    });

    const refundedState = receivePaymentFlowOrderPoll(
      receivePaymentFlowCheckout(
        selected2.state,
        {
          kind: "order",
          outTradeNo: "MOSSUP_2",
          orderType: "plan_upgrade",
          amountMinor: 64900,
          currency: "CNY",
          codeUrl: "https://qr.alipay.com/2",
          checkoutUrl: null,
          status: "pending",
        },
        startMs + 20_000,
      ),
      {
        outTradeNo: "MOSSUP_2",
        amountMinor: 64900,
        currency: "CNY",
        status: "refunded",
        applied: false,
        refundStatus: "refunded",
        errorCode: "payment_refused",
        reason: "target_plan_not_higher",
      },
      startMs + 25_000,
    );
    expect(refundedState.phase).toBe("refunded");
    expect(shouldPollPaymentFlow(refundedState)).toBe(false);
    expect(getPaymentFlowStatusCopyKey("refunded")).toBe("statusRefunded");

    const refusedOnCreate = receivePaymentFlowCreateError(selected2.state, {
      code: "payment_refused:target_plan_not_higher",
      message: "Payment request refused.",
    });
    expect(refusedOnCreate.phase).toBe("refused");
    expect(refusedOnCreate.errorKey).toBe("errorUpgradeNotHigher");
  });

  it("classifies transient vs refusal errors and keeps subscription polling alive across network errors", () => {
    const startMs = Date.parse("2026-12-02T00:00:00.000Z");
    expect(classifyPaymentError({ code: "gateway_unavailable" })).toBe("transient");
    expect(classifyPaymentError(new TypeError("network error"))).toBe("transient");
    expect(classifyPaymentError({ code: "payment_refused" })).toBe("refused");
    expect(classifyPaymentError({ code: "checkout_retry_expired" })).toBe("expired");
    expect(mapPaymentErrorToCopyKey({ code: "payment_refused" })).toBe("errorPaymentRefused");

    expect(
      resolveOrderPaymentFlowState({
        order: { status: "paid", applied: true },
        createdAtMs: startMs,
        nowMs: startMs + 5_000,
      }),
    ).toBe("paid");
    expect(
      resolveOrderPaymentFlowState({
        order: { status: "paid" },
        createdAtMs: startMs,
        nowMs: startMs + 5_000,
      }),
    ).toBe("waiting");
    expect(
      resolveOrderPaymentFlowState({
        order: { status: "pending" },
        pollError: { code: "gateway_unavailable" },
        createdAtMs: startMs,
        nowMs: startMs + 5_000,
      }),
    ).toBe("waiting");
    expect(
      resolveSubscriptionPaymentFlowState({
        checkout: { subscriptionId: "sub-1", status: "signing" },
        pollError: new Error("Failed to fetch"),
        createdAtMs: startMs,
        nowMs: startMs + 5_000,
      }),
    ).toBe("waiting");
    expect(
      resolveSubscriptionPaymentFlowState({
        checkout: { subscriptionId: "sub-1", status: "signing" },
        pollError: { code: "payment_refused" },
        createdAtMs: startMs,
        nowMs: startMs + 5_000,
      }),
    ).toBe("refused");
    expect(
      resolveSubscriptionPaymentFlowState({
        checkout: { subscriptionId: "sub-1", status: "signing" },
        createdAtMs: startMs,
        nowMs: startMs + MOSS_SUBSCRIPTION_QR_TTL_MS,
      }),
    ).toBe("expired");

    const subState = receivePaymentFlowSubscriptionPoll(
      receivePaymentFlowCheckout(
        selectPaymentFlowMethod(
          togglePaymentFlowAutoRenew(
            openPaymentFlow(createInitialPaymentFlowState(), {
              kind: "plan",
              planCode: "pro_cn",
              billingCycle: "monthly",
            }),
            true,
            true,
          ),
          { rail: "wechat_pay", planChangeAction: "subscribe", autoRenewEligible: true },
        ).state,
        {
          kind: "subscription",
          subscriptionId: "sub-1",
          outTradeNo: "MOSSUB1",
          amountMinor: 12900,
          currency: "CNY",
          codeUrl: "weixin://papay/1",
          status: "signing",
        },
        startMs,
      ),
      { id: "sub-1", status: "active" },
      startMs + 5_000,
    );
    expect(subState.phase).toBe("paid");
  });

  it("interprets cancel auto-renew applied:false and errors truthfully", () => {
    expect(
      interpretCancelSubscriptionResult(
        {
          applied: true,
          alreadyApplied: false,
          status: "cancelled",
          currentPeriodEnd: "2027-01-01T00:00:00.000Z",
        },
        null,
      ),
    ).toEqual({ ok: true, validUntilDate: "2027-01-01" });

    expect(
      interpretCancelSubscriptionResult(
        {
          applied: false,
          alreadyApplied: false,
          status: "active",
          currentPeriodEnd: null,
          reason: "contract_unsign_pending",
        },
        null,
      ),
    ).toEqual({
      ok: false,
      errorKey: "cancelAutoRenewNotApplied",
      serverReason: "contract_unsign_pending",
    });

    expect(interpretCancelSubscriptionResult(null, { code: "gateway_unavailable" })).toEqual({
      ok: false,
      errorKey: "errorServiceUnavailable",
      serverReason: null,
    });
  });

  it("filters out media_topup from payment history and formats plan/plan_change/pack rows with descriptors", () => {
    const rows = formatPaymentHistoryRows({
      records: [
        {
          id: "MOSS_MEDIA_1",
          paidAt: "2026-12-03T04:00:00.000Z",
          itemCode: "cn-cny-10",
          orderType: "media_topup",
          billingCycle: "once",
          amountMinor: 1000,
          currency: "CNY",
          rail: "wechat_pay",
          status: "fulfilled",
        },
        {
          id: "MOSS_UPGRADE_1",
          paidAt: "2026-12-02T04:00:00.000Z",
          itemCode: "max_cn",
          orderType: "plan_upgrade",
          billingCycle: "monthly",
          amountMinor: 64900,
          currency: "CNY",
          rail: "alipay",
          status: "refunded",
        },
        {
          id: "MOSS_PACK_1",
          paidAt: "2026-12-01T04:00:00.000Z",
          itemCode: "pack_cn_medium",
          orderType: "pack",
          billingCycle: "once",
          amountMinor: 5000,
          currency: "CNY",
          rail: "wechat_pay",
          status: "fulfilled",
        },
      ],
      plans: CN_PLANS,
      addonPacks: CN_PACKS,
    });
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id)).toEqual(["MOSS_UPGRADE_1", "MOSS_PACK_1"]);
    expect(rows[0]).toMatchObject({
      id: "MOSS_UPGRADE_1",
      dateLabel: "2026-12-02",
      itemName: "Max",
      billingCycleKey: "monthly",
      amountLabel: "¥649",
      methodKey: "alipay",
      status: "refunded",
      statusKey: "refundedStatus",
    });
    expect(rows[1]).toMatchObject({
      id: "MOSS_PACK_1",
      dateLabel: "2026-12-01",
      itemName: "加量包 B",
      billingCycleKey: null,
      amountLabel: "¥50",
      methodKey: "wechatPay",
      status: "fulfilled",
      statusKey: "paidStatus",
    });
  });

  it("checks both future renewal date and active auto-renew on reminders, and omits money amount outside plans page", () => {
    const notifications = [
      {
        id: "n-1",
        subscriptionId: "sub-1",
        noticeType: "renewal_reminder_5d" as const,
        title: "自动续费提醒",
        body: "您的 Moss 订阅将于 2027-01-01 自动续费 ¥129.00",
        payload: { renewal_date_cst: "2027-01-01", amount_minor: 12900, currency: "CNY" },
        readAt: null,
        createdAt: "2026-12-27T02:00:00.000Z",
      },
    ];

    const globalReminder = selectActiveRenewalReminder({
      notifications,
      subscription: ACTIVE_PRO_SUB,
      surface: "global",
      nowMs: Date.parse("2026-12-28T00:00:00.000Z"),
    });
    expect(globalReminder).toEqual({
      id: "n-1",
      noticeType: "renewal_reminder_5d",
      dateLabel: "2027-01-01",
      text: { key: "renewalReminderGlobal", date: "2027-01-01" },
    });
    expect(JSON.stringify(globalReminder)).not.toMatch(/[¥$]|129/);

    expect(
      selectActiveRenewalReminder({
        notifications,
        subscription: { ...ACTIVE_PRO_SUB, status: "cancelled", contractId: null },
        surface: "global",
        nowMs: Date.parse("2026-12-28T00:00:00.000Z"),
      }),
    ).toBeNull();

    expect(
      selectActiveRenewalReminder({
        notifications,
        subscription: ACTIVE_PRO_SUB,
        surface: "global",
        nowMs: Date.parse("2027-01-02T00:00:00.000Z"),
      }),
    ).toBeNull();

    const monthTwoSub: SubscriptionRecordInput = {
      ...ACTIVE_PRO_SUB,
      currentPeriodEnd: "2027-02-01T00:00:00.000Z",
    };
    const staleOnly = [
      {
        ...notifications[0]!,
        id: "n-stale-month-1",
        payload: { renewal_date_cst: "2027-01-01", amount_minor: 12900, currency: "CNY" },
      },
    ];
    expect(
      selectActiveRenewalReminder({
        notifications: staleOnly,
        subscription: monthTwoSub,
        surface: "global",
        nowMs: Date.parse("2027-01-27T00:00:00.000Z"),
      }),
    ).toBeNull();

    const staleThenUpcoming = [
      ...staleOnly,
      {
        ...notifications[0]!,
        id: "n-upcoming-month-2",
        body: "您的 Moss 订阅将于 2027-02-01 自动续费 ¥129.00",
        payload: { renewal_date_cst: "2027-02-01", amount_minor: 12900, currency: "CNY" },
      },
    ];
    expect(
      selectActiveRenewalReminder({
        notifications: staleThenUpcoming,
        subscription: monthTwoSub,
        surface: "global",
        nowMs: Date.parse("2027-01-27T00:00:00.000Z"),
      }),
    ).toEqual({
      id: "n-upcoming-month-2",
      noticeType: "renewal_reminder_5d",
      dateLabel: "2027-02-01",
      text: { key: "renewalReminderGlobal", date: "2027-02-01" },
    });

    const plansReminder = selectActiveRenewalReminder({
      notifications,
      subscription: ACTIVE_PRO_SUB,
      surface: "plans",
      nowMs: Date.parse("2026-12-28T00:00:00.000Z"),
    });
    expect(plansReminder).toEqual({
      id: "n-1",
      noticeType: "renewal_reminder_5d",
      dateLabel: "2027-01-01",
      amountLabel: "¥129",
      text: { key: "renewalReminderOnPlans", date: "2027-01-01", amount: "¥129" },
    });

    expect(
      buildDowngradeConfirmation({
        targetPlanName: "Pro",
        currentPeriodEnd: "2027-01-01T00:00:00.000Z",
        rail: "alipay_cycle",
      }),
    ).toEqual({
      titleText: { key: "downgradeConfirmTitle", planName: "Pro" },
      effectiveText: { key: "downgradeEffectiveAfterDate", date: "2027-01-01" },
      alipayResignNoticeKey: "downgradeAlipayResignNotice",
      confirmKey: "downgradeConfirmAction",
      cancelKey: "cancel",
    });

    expect(
      computeUsagePercent({
        planCode: "pro_cn",
        usageLimits: [{ key: "monthly", limit: 200, used: 50 }],
      }),
    ).toBe(25);
    expect(formatMoneyMinor(12950, "CNY")).toBe("¥129.50");
    expect(formatMoneyMinor(2000, "USD")).toBe("$20");
    expect(canCancelAutoRenew(ACTIVE_PRO_SUB)).toBe(true);
  });

  it("Round 3 Finding 1: binds open order to plan+cycle and reports previous_paid when old order for another plan was paid", () => {
    const startMs = Date.parse("2026-12-02T00:00:00.000Z");
    const proMonthly = { kind: "plan", planCode: "pro_cn", billingCycle: "monthly" } as const;
    const proYearly = { kind: "plan", planCode: "pro_cn", billingCycle: "yearly" } as const;
    const maxMonthly = { kind: "plan", planCode: "max_cn", billingCycle: "monthly" } as const;

    expect(isSamePaymentTarget(proMonthly, proMonthly)).toBe(true);
    expect(isSamePaymentTarget(proMonthly, proYearly)).toBe(false);
    expect(isSamePaymentTarget(proMonthly, maxMonthly)).toBe(false);

    let state = openPaymentFlow(createInitialPaymentFlowState(), proMonthly);
    const sel1 = selectPaymentFlowMethod(state, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    state = receivePaymentFlowCheckout(
      sel1.state,
      {
        kind: "order",
        outTradeNo: "MOSS_PRO_1",
        orderType: "plan",
        amountMinor: 12900,
        currency: "CNY",
        codeUrl: "weixin://pro-1",
        checkoutUrl: null,
        status: "pending",
      },
      startMs,
    );
    state = closePaymentFlow(state);
    state = openPaymentFlow(state, maxMonthly);

    const sel2 = selectPaymentFlowMethod(state, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    expect(sel2.command.closePrevious?.target).toEqual(proMonthly);

    // Closing Pro's order reports alreadyPaid while Max dialog is open -> MUST NOT say Max is paid
    const otherPaid = receivePaymentFlowPreviousAlreadyPaid(
      sel2.state,
      sel2.command.closePrevious!,
    );
    expect(otherPaid.phase).toBe("previous_paid");
    expect(otherPaid.settledTarget).toEqual(proMonthly);
    expect(otherPaid.activeCheckout).toBeNull();
    expect(otherPaid.lastUnpaidCheckout).toBeNull();

    // Same plan + different cycle (Pro monthly vs Pro yearly) -> also previous_paid
    let stateCycle = openPaymentFlow(createInitialPaymentFlowState(), proMonthly);
    const selCycle1 = selectPaymentFlowMethod(stateCycle, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    stateCycle = receivePaymentFlowCheckout(
      selCycle1.state,
      {
        kind: "order",
        outTradeNo: "MOSS_PRO_M",
        orderType: "plan",
        amountMinor: 12900,
        currency: "CNY",
        codeUrl: "weixin://pro-m",
        checkoutUrl: null,
        status: "pending",
      },
      startMs,
    );
    stateCycle = openPaymentFlow(closePaymentFlow(stateCycle), proYearly);
    const selCycle2 = selectPaymentFlowMethod(stateCycle, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: false,
    });
    const cycleDiff = receivePaymentFlowPreviousAlreadyPaid(
      selCycle2.state,
      selCycle2.command.closePrevious!,
    );
    expect(cycleDiff.phase).toBe("previous_paid");
    expect(cycleDiff.settledTarget).toEqual(proMonthly);

    // Same plan + same cycle -> normal paid
    const sameTarget = receivePaymentFlowPreviousAlreadyPaid(
      { ...sel2.state, target: proMonthly },
      sel2.command.closePrevious!,
    );
    expect(sameTarget.phase).toBe("paid");
    expect(sameTarget.settledTarget).toEqual(proMonthly);
  });

  it("Round 3 Finding 3: restores existing unpaid order when closing previous order fails", () => {
    const startMs = Date.parse("2026-12-02T00:00:00.000Z");
    const proMonthly = { kind: "plan", planCode: "pro_cn", billingCycle: "monthly" } as const;
    const maxMonthly = { kind: "plan", planCode: "max_cn", billingCycle: "monthly" } as const;

    let state = openPaymentFlow(createInitialPaymentFlowState(), proMonthly);
    const sel1 = selectPaymentFlowMethod(state, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    state = receivePaymentFlowCheckout(
      sel1.state,
      {
        kind: "order",
        outTradeNo: "MOSS_PRO_OPEN",
        orderType: "plan",
        amountMinor: 12900,
        currency: "CNY",
        codeUrl: "weixin://pro-open",
        checkoutUrl: null,
        status: "pending",
      },
      startMs,
    );
    state = openPaymentFlow(closePaymentFlow(state), maxMonthly);
    const sel2 = selectPaymentFlowMethod(state, {
      rail: "alipay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    const restored = restorePreviousUnpaidCheckout(sel2.state, sel2.command.closePrevious!);
    expect(restored.phase).toBe("waiting");
    expect(restored.target).toEqual(proMonthly);
    expect(restored.selectedRail).toBe("wechat_pay");
    expect(restored.activeCheckout?.outTradeNo).toBe("MOSS_PRO_OPEN");
    expect(restored.activeCheckout?.codeUrl).toBe("weixin://pro-open");
    expect(restored.lastUnpaidCheckout).toBeNull();
    expect(restored.errorKey).toBe("errorClosePreviousOrderFailed");
    expect(shouldPollPaymentFlow(restored)).toBe(true);
  });

  it("Round 3 Finding 4: matches only exact expired-order server codes, never arbitrary 'expired' substrings", () => {
    expect(classifyPaymentError({ code: "order_expired" })).toBe("expired");
    expect(classifyPaymentError({ reason: "order_expired" })).toBe("expired");
    expect(classifyPaymentError({ error: "order_expired" })).toBe("expired");
    expect(classifyPaymentError({ code: "checkout_retry_expired" })).toBe("expired");
    expect(classifyPaymentError("order_expired")).toBe("expired");

    // Arbitrary messages containing "expired" MUST NOT be classified as expired QR
    expect(classifyPaymentError(new Error("Session expired, please log in"))).toBe("transient");
    expect(classifyPaymentError(new Error("JWT token expired"))).toBe("transient");
    expect(classifyPaymentError({ code: "unauthorized", message: "Token expired" })).toBe(
      "refused",
    );
    expect(
      classifyPaymentError({ code: "gateway_error", message: "TLS certificate expired" }),
    ).toBe("transient");
    expect(classifyPaymentError({ code: "payment_refused", reason: "subscription_expired" })).toBe(
      "refused",
    );
  });

  it("Round 3 Finding 6: background polling runs after dialog close until order reaches final state", () => {
    const startMs = Date.parse("2026-12-02T00:00:00.000Z");
    const target = { kind: "plan", planCode: "pro_cn", billingCycle: "monthly" } as const;
    let state = openPaymentFlow(createInitialPaymentFlowState(), target);
    const sel = selectPaymentFlowMethod(state, {
      rail: "wechat_pay",
      planChangeAction: "subscribe",
      autoRenewEligible: true,
    });
    state = receivePaymentFlowCheckout(
      sel.state,
      {
        kind: "order",
        outTradeNo: "MOSS_BG_1",
        orderType: "plan",
        amountMinor: 12900,
        currency: "CNY",
        codeUrl: "weixin://bg-1",
        checkoutUrl: null,
        status: "pending",
      },
      startMs,
    );
    state = closePaymentFlow(state);
    expect(state.open).toBe(false);
    expect(shouldPollPaymentFlow(state)).toBe(true);
    expect(getActivePollingCheckout(state)?.outTradeNo).toBe("MOSS_BG_1");

    // Still pending -> keeps polling
    state = receivePaymentFlowOrderPoll(
      state,
      {
        outTradeNo: "MOSS_BG_1",
        amountMinor: 12900,
        currency: "CNY",
        status: "pending",
      },
      startMs + 3_000,
    );
    expect(shouldPollPaymentFlow(state)).toBe(true);
    expect(state.backgroundSettledPhase).toBeNull();

    // Transient network error while closed -> keeps polling
    state = receivePaymentFlowPollError(
      state,
      { code: "gateway_unavailable", message: "offline" },
      startMs + 6_000,
    );
    expect(shouldPollPaymentFlow(state)).toBe(true);

    // Paid in background while window stayed in front -> stops polling and flags settlement
    state = receivePaymentFlowOrderPoll(
      state,
      {
        outTradeNo: "MOSS_BG_1",
        amountMinor: 12900,
        currency: "CNY",
        status: "fulfilled",
        applied: true,
      },
      startMs + 9_000,
    );
    expect(shouldPollPaymentFlow(state)).toBe(false);
    expect(state.lastUnpaidCheckout).toBeNull();
    expect(state.backgroundSettledPhase).toBe("paid");
    expect(state.settledTarget).toEqual(target);
  });

  it("Round 3 Finding 8: maps unsupported_endpoint to errorActionUnavailable (not errorGeneric)", () => {
    expect(isUnsupportedEndpointError({ code: "unsupported_endpoint" })).toBe(true);
    expect(isUnsupportedEndpointError(new Error("unsupported_endpoint"))).toBe(true);
    expect(isUnsupportedEndpointError({ code: "gateway_error" })).toBe(false);
    expect(mapPaymentErrorToCopyKey({ code: "unsupported_endpoint" })).toBe(
      "errorActionUnavailable",
    );
    expect(mapPaymentErrorToCopyKey(new Error("subscriptions_unavailable"))).toBe(
      "errorActionUnavailable",
    );
  });

  it("Round 3 Findings 5 & 9: shared canonical copy & factual agreement text with zero draft/placeholders", () => {
    expect(MOSS_AUTO_RENEW_AGREEMENT_COMPANY_NAME).toBe("提市科技（上海）有限公司");
    expect(MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_PHONE).toBe("13162097636");
    expect(
      MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE === null ||
        typeof MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE === "string",
    ).toBe(true);

    expect(MOSS_SUBSCRIPTION_COPY.plansNotPurchasable.zh).toBe(
      formatSharedSubscriptionCopy("plansNotPurchasable", "zh"),
    );
    expect(formatSharedSubscriptionCopy("scheduledNext", "zh")).toBe("已预约下周期");
    expect(formatSharedSubscriptionCopy("statusCreating", "zh")).toBe("正在准备支付");
    expect(
      formatSharedSubscriptionText({ key: "previousPlanNowActive", planName: "Pro" }, "zh"),
    ).toContain("Pro");

    const zhDoc = buildSharedAutoRenewAgreement("zh");
    expect(zhDoc.title).not.toMatch(/草稿|待主人同意|draft/i);
    expect(zhDoc.providerLine).toContain("提市科技（上海）有限公司");
    const zhContact = zhDoc.sections.find((s) => s.id === "contact");
    expect(zhContact?.intro).toContain("13162097636");
    expect(zhContact?.intro).toContain("9:00");
    expect(zhContact?.intro).toContain("17:00");
    const zhAllText = [
      zhDoc.title,
      zhDoc.updatedLine ?? "",
      zhDoc.providerLine,
      ...zhDoc.sections.flatMap((s) => [s.heading, s.intro ?? "", ...s.items]),
    ].join("\n");
    expect(zhAllText).not.toMatch(/【[^】]*】|\[[^\]]*\]/);

    const enDoc = buildSharedAutoRenewAgreement("en", "2026-12-15");
    expect(enDoc.title).not.toMatch(/draft/i);
    expect(enDoc.updatedLine).toContain("2026-12-15");
    expect(enDoc.providerLine).toContain("提市科技（上海）有限公司");
    const enContact = enDoc.sections.find((s) => s.id === "contact");
    expect(enContact?.intro).toContain("13162097636");
    expect(enContact?.intro).toContain("9:00 to 17:00");
  });
});
