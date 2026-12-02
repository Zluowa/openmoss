export type SubscriptionReleaseMode = "legacy" | "subscriptions";
export type SubscriptionMarket = "cn" | "global";
export type SubscriptionCurrency = "CNY" | "USD";
export type SubscriptionTier = "go" | "pro" | "max" | "ultra";
export type SubscriptionBillingCycle = "monthly" | "yearly";
export type SubscriptionPayRail = "wechat_pay" | "alipay" | "stripe_checkout";
export type SubscriptionAutoRenewRail = "wechat_papay" | "alipay_cycle";
export type SubscriptionStatus =
  | "signing"
  | "active"
  | "renewal_due"
  | "past_due"
  | "cancelled"
  | "expired";

export type PlanChangeAction =
  | "subscribe"
  | "current"
  | "upgrade_now"
  | "downgrade_next_period"
  | "scheduled_next"
  | "none";

export type PaymentFlowPhase =
  | "idle"
  | "creating"
  | "waiting"
  | "paid"
  | "previous_paid"
  | "refunded"
  | "refund_pending"
  | "expired"
  | "refused";

export type MossSubscriptionCopyKey =
  | "plansTitle"
  | "monthly"
  | "yearly"
  | "once"
  | "currentPlan"
  | "subscribe"
  | "upgradeNow"
  | "downgradeNextPeriod"
  | "scheduledNext"
  | "effectiveNow"
  | "effectiveNextPeriod"
  | "autoRenew"
  | "autoRenewAgreement"
  | "cancelAutoRenew"
  | "cancelAutoRenewConfirmTitle"
  | "cancelAutoRenewConfirmAction"
  | "keepAutoRenewAction"
  | "cancelAutoRenewNotApplied"
  | "addonPacksTitle"
  | "neverExpires"
  | "paymentHistoryTitle"
  | "paymentHistoryEmpty"
  | "paymentHistoryError"
  | "paymentStepTitle"
  | "wechatPay"
  | "alipay"
  | "stripe"
  | "taxExclusive"
  | "plansNotPurchasable"
  | "statusIdle"
  | "statusCreating"
  | "statusWaiting"
  | "statusPaid"
  | "statusRefunded"
  | "statusRefundPending"
  | "statusExpired"
  | "statusRefused"
  | "retryPayment"
  | "close"
  | "dismiss"
  | "paidStatus"
  | "refundingStatus"
  | "refundedStatus"
  | "downgradeConfirmAction"
  | "downgradeEffectiveNextPeriod"
  | "downgradeAlipayResignNotice"
  | "cancel"
  | "retry"
  | "openHostedCheckout"
  | "saveQrImage"
  | "qrImageSaved"
  | "qrImageSaveFailed"
  | "errorPaymentRefused"
  | "errorUpgradeNotHigher"
  | "errorDowngradeNotLower"
  | "errorDowngradeRequiresAutoRenew"
  | "errorNoActiveSubscription"
  | "errorAutoRenewMonthlyOnly"
  | "errorAlipayCapExceeded"
  | "errorSubscriptionExists"
  | "errorPaymentUnavailable"
  | "errorActionUnavailable"
  | "errorClosePreviousOrderFailed"
  | "errorCheckoutExpired"
  | "errorServiceUnavailable"
  | "errorUnauthorized"
  | "errorGeneric";

export type MossSubscriptionTextDescriptor =
  | { readonly key: "usageUsed"; readonly percent: number }
  | { readonly key: "renewalDate"; readonly date: string }
  | { readonly key: "validUntil"; readonly date: string }
  | { readonly key: "nextPeriodPlan"; readonly planName: string }
  | { readonly key: "downgradeConfirmTitle"; readonly planName: string }
  | { readonly key: "downgradeEffectiveAfterDate"; readonly date: string }
  | { readonly key: "downgradeEffectiveNextPeriod" }
  | { readonly key: "renewalReminderGlobal"; readonly date: string }
  | { readonly key: "renewalReminderOnPlans"; readonly date: string; readonly amount: string }
  | { readonly key: "downgradeResignReminder"; readonly date: string; readonly planName: string }
  | {
      readonly key: "planWithCycle";
      readonly planName: string;
      readonly cycleKey: "monthly" | "yearly";
    }
  | { readonly key: "previousPlanNowActive"; readonly planName: string };

export type AutoRenewAgreementSectionId =
  | "whatItIs"
  | "amountAndTiming"
  | "preDebitNotice"
  | "usageAccounting"
  | "failedDebit"
  | "howToCancel"
  | "refunds"
  | "contact";

export interface AutoRenewAgreementSectionSpec {
  readonly id: AutoRenewAgreementSectionId;
  readonly itemCount: number;
  readonly hasIntro: boolean;
}

export const MOSS_AUTO_RENEW_AGREEMENT_SECTIONS: ReadonlyArray<AutoRenewAgreementSectionSpec> = [
  { id: "whatItIs", itemCount: 0, hasIntro: true },
  { id: "amountAndTiming", itemCount: 4, hasIntro: false },
  { id: "preDebitNotice", itemCount: 0, hasIntro: true },
  { id: "usageAccounting", itemCount: 3, hasIntro: false },
  { id: "failedDebit", itemCount: 0, hasIntro: true },
  { id: "howToCancel", itemCount: 4, hasIntro: true },
  { id: "refunds", itemCount: 0, hasIntro: true },
  { id: "contact", itemCount: 0, hasIntro: true },
];

export const MOSS_AUTO_RENEW_AGREEMENT_COMPANY_NAME = "提市科技（上海）有限公司";
export const MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_PHONE = "13162097636";
export const MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_HOURS_EN = "9:00 to 17:00";
export const MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_HOURS_ZH = "9:00–17:00";
export const MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE: string | null = null;

export interface SharedLocalizedCopy {
  readonly en: string;
  readonly zh: string;
}

export const MOSS_SUBSCRIPTION_COPY: Readonly<
  Record<MossSubscriptionCopyKey, SharedLocalizedCopy>
> = {
  plansTitle: { en: "Plans", zh: "方案" },
  monthly: { en: "Monthly", zh: "按月" },
  yearly: { en: "Annual", zh: "按年" },
  once: { en: "One-time", zh: "一次性" },
  currentPlan: { en: "Current plan", zh: "当前方案" },
  subscribe: { en: "Subscribe", zh: "订阅" },
  upgradeNow: { en: "Upgrade now", zh: "立即升级" },
  downgradeNextPeriod: { en: "Downgrade next period", zh: "下周期降级" },
  scheduledNext: { en: "Scheduled for next period", zh: "已预约下周期" },
  effectiveNow: { en: "Effective immediately", zh: "立即生效" },
  effectiveNextPeriod: { en: "Next billing period", zh: "下周期生效" },
  autoRenew: { en: "Auto-renew", zh: "自动续费" },
  autoRenewAgreement: { en: "Auto-renewal agreement", zh: "自动续费协议" },
  cancelAutoRenew: { en: "Cancel auto-renew", zh: "取消自动续费" },
  cancelAutoRenewConfirmTitle: { en: "Cancel auto-renew?", zh: "确认取消自动续费" },
  cancelAutoRenewConfirmAction: { en: "Confirm cancel", zh: "确认取消" },
  keepAutoRenewAction: { en: "Keep", zh: "保留" },
  cancelAutoRenewNotApplied: {
    en: "Could not cancel auto-renew. Please try again.",
    zh: "取消自动续费未生效，请重试。",
  },
  addonPacksTitle: { en: "Add-on packs", zh: "加量包" },
  neverExpires: { en: "Never expires", zh: "永久有效" },
  paymentHistoryTitle: { en: "Payment history", zh: "付款记录" },
  paymentHistoryEmpty: { en: "No payment records", zh: "暂无付款记录" },
  paymentHistoryError: { en: "Could not load payment history.", zh: "无法加载付款记录。" },
  paymentStepTitle: { en: "Payment", zh: "付款" },
  wechatPay: { en: "WeChat Pay", zh: "微信支付" },
  alipay: { en: "Alipay", zh: "支付宝" },
  stripe: { en: "Stripe", zh: "Stripe" },
  taxExclusive: { en: "Plus tax", zh: "不含税" },
  plansNotPurchasable: {
    en: "Plans are not available for purchase in this region yet.",
    zh: "当前地区暂未开放购买方案。",
  },
  statusIdle: { en: "Select payment method", zh: "选择支付方式" },
  statusCreating: { en: "Preparing payment", zh: "正在准备支付" },
  statusWaiting: { en: "Waiting for payment", zh: "等待扫码支付" },
  statusPaid: { en: "Payment complete", zh: "支付成功" },
  statusRefunded: {
    en: "Order could not be applied and has been automatically refunded.",
    zh: "订单未能生效，已自动退款。",
  },
  statusRefundPending: {
    en: "Order could not be applied; automatic refund is in progress.",
    zh: "订单未能生效，正在自动退款。",
  },
  statusExpired: { en: "QR code expired", zh: "二维码已过期" },
  statusRefused: { en: "Payment request was refused.", zh: "支付请求被拒绝。" },
  retryPayment: { en: "Try again", zh: "重试" },
  close: { en: "Close", zh: "关闭" },
  dismiss: { en: "Dismiss", zh: "知道了" },
  paidStatus: { en: "Paid", zh: "已支付" },
  refundingStatus: { en: "Refunding", zh: "退款中" },
  refundedStatus: { en: "Refunded", zh: "已退款" },
  downgradeConfirmAction: { en: "Confirm downgrade", zh: "确认下周期降级" },
  downgradeEffectiveNextPeriod: {
    en: "Takes effect next billing period",
    zh: "下个计费周期生效",
  },
  downgradeAlipayResignNotice: {
    en: "Alipay auto-renewal amounts are fixed. Your current agreement will end after this period with no charge, and you can re-subscribe to the new plan.",
    zh: "支付宝自动续费金额固定。本周期结束后原协议将自动解约且不再扣款，届时可重新开通新方案。",
  },
  cancel: { en: "Cancel", zh: "取消" },
  retry: { en: "Retry", zh: "重试" },
  openHostedCheckout: { en: "Continue to payment", zh: "前往支付" },
  saveQrImage: { en: "Save image", zh: "保存图片" },
  qrImageSaved: {
    en: "Image saved to gallery",
    zh: "已保存图片，可在微信或支付宝相册中扫码",
  },
  qrImageSaveFailed: {
    en: "Could not save image. Please try again.",
    zh: "保存图片失败，请重试。",
  },
  errorPaymentRefused: { en: "Payment request was refused.", zh: "支付请求被拒绝。" },
  errorUpgradeNotHigher: { en: "Choose a higher plan to upgrade.", zh: "只能升级到更高的方案。" },
  errorDowngradeNotLower: {
    en: "Choose a lower plan to downgrade.",
    zh: "只能降级到更低的方案。",
  },
  errorDowngradeRequiresAutoRenew: {
    en: "Downgrading for the next period is only available while auto-renew is on.",
    zh: "仅开启自动续费的订阅支持预约下周期降级。",
  },
  errorNoActiveSubscription: {
    en: "No active subscription was found for this account.",
    zh: "当前没有生效中的订阅。",
  },
  errorAutoRenewMonthlyOnly: {
    en: "Auto-renew is only available for monthly plans.",
    zh: "仅按月方案支持自动续费。",
  },
  errorAlipayCapExceeded: {
    en: "This amount exceeds Alipay auto-renewal limits.",
    zh: "该金额超出支付宝免密单笔扣款上限。",
  },
  errorSubscriptionExists: {
    en: "You already have an active subscription.",
    zh: "当前已有生效中的订阅。",
  },
  errorPaymentUnavailable: {
    en: "This payment method is currently unavailable.",
    zh: "当前支付方式暂时不可用。",
  },
  errorActionUnavailable: {
    en: "This action is currently unavailable.",
    zh: "该操作暂不可用。",
  },
  errorClosePreviousOrderFailed: {
    en: "Could not close the previous order. Continue with your existing order below.",
    zh: "未能关闭上一笔未完成订单，请继续处理下方已有订单。",
  },
  errorCheckoutExpired: {
    en: "This payment session has expired. Please start again.",
    zh: "本次支付已过期，请重新发起。",
  },
  errorServiceUnavailable: {
    en: "The payment service is temporarily unavailable. Try again shortly.",
    zh: "支付服务暂时不可用，请稍后重试。",
  },
  errorUnauthorized: { en: "Please sign in again to continue.", zh: "请重新登录后继续。" },
  errorGeneric: {
    en: "Payment request could not be completed. Please try again.",
    zh: "支付请求未能完成，请重试。",
  },
};

export const MOSS_SUBSCRIPTION_TEXT_TEMPLATES: Readonly<
  Record<MossSubscriptionTextDescriptor["key"], SharedLocalizedCopy>
> = {
  usageUsed: { en: "Used {percent}%", zh: "已用 {percent}%" },
  renewalDate: { en: "Renews {date}", zh: "续费日期 {date}" },
  validUntil: { en: "Valid until {date}", zh: "有效期至 {date}" },
  nextPeriodPlan: { en: "Next period: {planName}", zh: "下期起：{planName}" },
  downgradeConfirmTitle: {
    en: "Switch to {planName} next period",
    zh: "下周期切换至 {planName}",
  },
  downgradeEffectiveAfterDate: {
    en: "Current plan stays active until {date}; switches next period",
    zh: "当前方案有效期至 {date}，下周期生效",
  },
  downgradeEffectiveNextPeriod: {
    en: "Takes effect next billing period",
    zh: "下个计费周期生效",
  },
  renewalReminderGlobal: { en: "Auto-renews on {date}", zh: "将于 {date} 自动续费" },
  renewalReminderOnPlans: { en: "Renews on {date} · {amount}", zh: "{date} 续费 {amount}" },
  downgradeResignReminder: {
    en: "Current period ends on {date}; please re-subscribe to {planName}",
    zh: "当前周期将于 {date} 结束，请重新开通 {planName}",
  },
  planWithCycle: { en: "{planName} ({cycle})", zh: "{planName}（{cycle}）" },
  previousPlanNowActive: { en: "{planName} is now active", zh: "{planName} 已生效" },
};

export interface SharedAgreementSectionCopy {
  readonly heading: SharedLocalizedCopy;
  readonly intro: SharedLocalizedCopy | null;
  readonly items: ReadonlyArray<SharedLocalizedCopy>;
}

export const MOSS_AUTO_RENEW_AGREEMENT_COPY: {
  readonly title: SharedLocalizedCopy;
  readonly effectiveDateTemplate: SharedLocalizedCopy;
  readonly providerLine: SharedLocalizedCopy;
  readonly sections: Readonly<Record<AutoRenewAgreementSectionId, SharedAgreementSectionCopy>>;
} = {
  title: {
    en: "Moss Auto-Renewal Service Agreement",
    zh: "Moss 自动续费服务协议",
  },
  effectiveDateTemplate: {
    en: "Effective date: {date}",
    zh: "生效日期：{date}",
  },
  providerLine: {
    en: `Service Provider: ${MOSS_AUTO_RENEW_AGREEMENT_COMPANY_NAME} ("we" or "us")`,
    zh: `服务提供方：${MOSS_AUTO_RENEW_AGREEMENT_COMPANY_NAME}（以下称“我们”）`,
  },
  sections: {
    whatItIs: {
      heading: { en: "1. What this is", zh: "一、这是什么" },
      intro: {
        en: 'When you purchase a Moss plan and actively check "Auto-renew", you agree to this agreement. The checkbox is unchecked by default. If left unchecked, you will not be charged again when your plan expires.',
        zh: "你在 Moss 购买套餐时，如果主动勾选“自动续费”，就表示同意本协议。勾选框默认不勾选。不勾选，套餐到期后不会再扣款。",
      },
      items: [],
    },
    amountAndTiming: {
      heading: { en: "2. How much and when we charge", zh: "二、扣多少钱、什么时候扣" },
      intro: null,
      items: [
        {
          en: "Each charge is the monthly price of the plan shown on the payment page when you subscribe.",
          zh: "每次扣款的金额，就是你开通时在付款页面看到的那个套餐的月价格。",
        },
        {
          en: "Billing begins one day before each monthly period ends; once payment succeeds, the next month's usage becomes available immediately.",
          zh: "每个月到期前一天开始扣款，扣款成功后，下一个月的用量立即可用。",
        },
        {
          en: "Charges use the same payment method you chose when subscribing: WeChat Pay, Alipay, or bank card.",
          zh: "扣款方式就是你开通时用的方式：微信支付、支付宝或银行卡。",
        },
        {
          en: "If we change pricing, we will notify you in advance; if you disagree, you may cancel anytime and the month you already paid for is unaffected.",
          zh: "我们如果要调整价格，会提前通知你；你不同意，可以随时取消，已经付过的那个月不受影响。",
        },
      ],
    },
    preDebitNotice: {
      heading: { en: "3. Reminder before billing", zh: "三、扣款前提醒" },
      intro: {
        en: "Five days before each charge, we will remind you inside Moss, and phone-registered accounts will also receive an SMS. WeChat Pay or Alipay may also send separate billing notifications.",
        zh: "每次扣款前五天，我们会在 Moss 里提醒你，手机号注册的账号同时发短信。微信支付或支付宝也可能另外给你发扣款通知。",
      },
      items: [],
    },
    usageAccounting: {
      heading: { en: "4. How usage is counted", zh: "四、用量怎么算" },
      intro: null,
      items: [
        {
          en: "Each month's usage runs from the moment payment succeeds until the next billing date.",
          zh: "每个月的用量从扣款成功那一刻起算，到下一个扣款日为止。",
        },
        {
          en: "Unused usage from the current month does not roll over to the next month.",
          zh: "当月没用完的用量，不会转到下个月。",
        },
        {
          en: "Separately purchased add-on packs are unaffected, and unused add-on usage never expires.",
          zh: "另外购买的加量包不受影响，没用完的一直有效。",
        },
      ],
    },
    failedDebit: {
      heading: { en: "5. If a charge fails", zh: "五、扣款失败怎么办" },
      intro: {
        en: "After a failed charge, we will retry once per day for the next three days. If payment still fails after three days, auto-renewal stops and the plan expires. You can re-subscribe anytime afterward.",
        zh: "扣款失败后，我们会在接下来三天里每天再试一次。三天都没扣成，自动续费就会停止，套餐到期。之后你还可以随时重新开通。",
      },
      items: [],
    },
    howToCancel: {
      heading: { en: "6. How to cancel", zh: "六、怎么取消" },
      intro: {
        en: "You can cancel anytime. After canceling, you will not be charged again and the month already paid for remains usable until the end of the period. Any of the following methods works:",
        zh: "你可以随时取消，取消后不会再扣款，已经付过的那个月可以用到月底。以下任意一种方式都可以：",
      },
      items: [
        {
          en: "In Moss: Settings → Plans → Cancel auto-renew.",
          zh: "在 Moss：设置 → 套餐 → 取消自动续费。",
        },
        {
          en: "In WeChat: Me → Services → Wallet → Bills → find Moss → Manage auto-debit → Turn off auto-debit.",
          zh: "在微信：我 → 服务 → 钱包 → 账单 → 找到 Moss → 管理扣费服务 → 关闭扣费服务。",
        },
        {
          en: "In Alipay: Me → Settings → Payment Settings → Password-free / Auto-debit → Moss → Close service.",
          zh: "在支付宝：我的 → 设置 → 支付设置 → 免密支付/自动扣款 → Moss → 关闭服务。",
        },
        {
          en: "For bank card payments, cancel in Moss Settings.",
          zh: "银行卡付款的，在 Moss 设置里取消。",
        },
      ],
    },
    refunds: {
      heading: { en: "7. Refunds", zh: "七、退款" },
      intro: {
        en: "Successfully charged monthly fees are non-refundable. If we overcharge you due to an error on our side, we will refund the amount to your original payment method.",
        zh: "已经扣款成功的当月费用不退。如果是我们的原因多扣了钱，我们会原路退回。",
      },
      items: [],
    },
    contact: {
      heading: { en: "8. Contact us", zh: "八、联系我们" },
      intro: {
        en: `If you have questions about billing, please call ${MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_PHONE} (${MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_HOURS_EN}).`,
        zh: `对扣款有疑问，请致电客服电话 ${MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_PHONE}（服务时间 ${MOSS_AUTO_RENEW_AGREEMENT_SUPPORT_HOURS_ZH}）。`,
      },
      items: [],
    },
  },
};

function interpolateTemplate(
  template: string,
  params: Readonly<Record<string, string | number>>,
): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

export function formatSharedSubscriptionCopy(
  key: MossSubscriptionCopyKey,
  locale: "zh" | "en",
): string {
  return MOSS_SUBSCRIPTION_COPY[key][locale];
}

export function formatSharedSubscriptionText(
  descriptor: MossSubscriptionTextDescriptor,
  locale: "zh" | "en",
): string {
  const template = MOSS_SUBSCRIPTION_TEXT_TEMPLATES[descriptor.key][locale];
  switch (descriptor.key) {
    case "usageUsed":
      return interpolateTemplate(template, { percent: descriptor.percent });
    case "renewalDate":
    case "validUntil":
    case "downgradeEffectiveAfterDate":
    case "renewalReminderGlobal":
      return interpolateTemplate(template, { date: descriptor.date });
    case "nextPeriodPlan":
    case "downgradeConfirmTitle":
    case "previousPlanNowActive":
      return interpolateTemplate(template, { planName: descriptor.planName });
    case "downgradeEffectiveNextPeriod":
      return template;
    case "renewalReminderOnPlans":
      return interpolateTemplate(template, { date: descriptor.date, amount: descriptor.amount });
    case "downgradeResignReminder":
      return interpolateTemplate(template, {
        date: descriptor.date,
        planName: descriptor.planName,
      });
    case "planWithCycle":
      return interpolateTemplate(template, {
        planName: descriptor.planName,
        cycle: formatSharedSubscriptionCopy(descriptor.cycleKey, locale),
      });
  }
}

export interface SharedAutoRenewAgreementDocument {
  readonly title: string;
  readonly updatedLine: string | null;
  readonly providerLine: string;
  readonly sections: ReadonlyArray<{
    readonly id: AutoRenewAgreementSectionId;
    readonly heading: string;
    readonly intro: string | null;
    readonly items: ReadonlyArray<string>;
  }>;
}

export function buildSharedAutoRenewAgreement(
  locale: "zh" | "en",
  effectiveDate: string | null = MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE,
): SharedAutoRenewAgreementDocument {
  const trimmedDate = effectiveDate?.trim() || null;
  return {
    title: MOSS_AUTO_RENEW_AGREEMENT_COPY.title[locale],
    updatedLine: trimmedDate
      ? interpolateTemplate(MOSS_AUTO_RENEW_AGREEMENT_COPY.effectiveDateTemplate[locale], {
          date: trimmedDate,
        })
      : null,
    providerLine: MOSS_AUTO_RENEW_AGREEMENT_COPY.providerLine[locale],
    sections: MOSS_AUTO_RENEW_AGREEMENT_SECTIONS.map((spec) => {
      const content = MOSS_AUTO_RENEW_AGREEMENT_COPY.sections[spec.id];
      return {
        id: spec.id,
        heading: content.heading[locale],
        intro: content.intro ? content.intro[locale] : null,
        items: content.items.map((item) => item[locale]),
      };
    }),
  };
}

export const MOSS_SUBSCRIPTION_QR_TTL_MS = 2 * 60 * 60 * 1_000;

export interface SubscriptionPlanInput {
  readonly code: string;
  readonly market: SubscriptionMarket;
  readonly tier: SubscriptionTier;
  readonly displayName: string;
  readonly displayMultiple: number | null;
  readonly currency: SubscriptionCurrency;
  readonly monthlyPriceMinor: number;
  readonly annualPriceMinor: number | null;
  readonly taxExclusive: boolean;
  readonly sortOrder: number;
}

export interface AddonPackInput {
  readonly code: string;
  readonly market: SubscriptionMarket;
  readonly displayName: string;
  readonly displayMultiple?: number | null | undefined;
  readonly currency: SubscriptionCurrency;
  readonly priceMinor: number;
  readonly expires: false;
  readonly taxExclusive: boolean;
  readonly sortOrder: number;
}

export interface SubscriptionRecordInput {
  readonly id: string;
  readonly planCode: string;
  readonly nextPlanCode?: string | null | undefined;
  readonly requiresResign?: boolean | undefined;
  readonly billingCycle: SubscriptionBillingCycle;
  readonly rail: SubscriptionAutoRenewRail | "stripe";
  readonly status: SubscriptionStatus;
  readonly contractId: string | null;
  readonly amountMinor: number;
  readonly monthlyAmountMinor: number;
  readonly currency: SubscriptionCurrency;
  readonly periodIndex: number;
  readonly currentPeriodStart: string | null;
  readonly currentPeriodEnd: string | null;
  readonly quotaPeriodStart: string | null;
  readonly quotaPeriodEnd: string | null;
  readonly graceUntil: string | null;
  readonly createdAt: string;
}

export interface PaymentRecordInput {
  readonly id: string;
  readonly paidAt: string;
  readonly itemCode: string;
  readonly displayName?: string | null | undefined;
  readonly orderType: "plan" | "plan_upgrade" | "pack" | "subscription" | "media_topup" | string;
  readonly billingCycle: "monthly" | "yearly" | "once" | null;
  readonly amountMinor: number;
  readonly currency: SubscriptionCurrency;
  readonly rail:
    | "wechat_pay"
    | "alipay"
    | "wechat_papay"
    | "alipay_cycle"
    | "stripe_checkout"
    | "stripe"
    | null;
  readonly status: "paid" | "fulfilled" | "refunding" | "refunded";
}

export interface RenewalNoticeInput {
  readonly id: string;
  readonly subscriptionId: string | null;
  readonly noticeType: string;
  readonly title: string;
  readonly body: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly readAt: string | null;
  readonly createdAt: string;
}

export interface QuotaUsageInput {
  readonly planCode: string | null;
  readonly isFreeAccount?: boolean | undefined;
  readonly periodEnd?: string | null | undefined;
  readonly usageLimits: ReadonlyArray<{
    readonly key: "five_hour" | "weekly" | "monthly" | "lifetime";
    readonly limit: number | null;
    readonly used: number;
    readonly resetsAt?: string | null | undefined;
  }>;
}

export interface PlanCardViewModel {
  readonly code: string;
  readonly tier: SubscriptionTier;
  readonly name: string;
  readonly multipleLabel: string | null;
  readonly isCurrent: boolean;
  readonly isScheduledNext: boolean;
  readonly hasAnnual: boolean;
  readonly effectiveBillingCycle: SubscriptionBillingCycle;
  readonly monthlyOnlyBadge: boolean;
  readonly action: PlanChangeAction;
  readonly actionKey: MossSubscriptionCopyKey | null;
  readonly canSelect: boolean;
}

export interface AddonPackCardViewModel {
  readonly code: string;
  readonly name: string;
  readonly multipleLabel: string | null;
  readonly neverExpiresKey: "neverExpires";
}

export type PaymentStepTarget =
  | {
      readonly kind: "plan";
      readonly planCode: string;
      readonly billingCycle: SubscriptionBillingCycle;
    }
  | {
      readonly kind: "pack";
      readonly packCode: string;
    };

export interface PaymentMethodOption {
  readonly id: SubscriptionPayRail;
  readonly labelKey: "wechatPay" | "alipay" | "stripe";
  readonly kind: "qr" | "hosted";
  readonly autoRenewRail: SubscriptionAutoRenewRail | null;
}

export interface PaymentStepViewModel {
  readonly targetKind: "plan" | "pack";
  readonly itemCode: string;
  readonly itemTitle: string;
  readonly billingCycle: "monthly" | "yearly" | "once";
  readonly billingCycleKey: "monthly" | "yearly" | "once";
  readonly catalogAmountMinor: number;
  readonly currency: SubscriptionCurrency;
  readonly taxExclusive: boolean;
  readonly taxExclusiveKey: "taxExclusive" | null;
  readonly autoRenewEligible: boolean;
  readonly defaultAutoRenewChecked: false;
  readonly autoRenewKey: "autoRenew";
  readonly agreementKey: "autoRenewAgreement";
  readonly paymentMethods: ReadonlyArray<PaymentMethodOption>;
  readonly planChangeAction: PlanChangeAction | null;
  readonly effectiveTimingKey: "effectiveNow" | "effectiveNextPeriod" | null;
}

export type CheckoutRoute =
  | {
      readonly kind: "plan_upgrade";
      readonly planCode: string;
      readonly billingCycle: SubscriptionBillingCycle;
      readonly autoRenew: boolean;
      readonly rail: SubscriptionPayRail;
    }
  | {
      readonly kind: "subscription";
      readonly planCode: string;
      readonly billingCycle: "monthly";
      readonly rail: SubscriptionAutoRenewRail;
    }
  | {
      readonly kind: "order";
      readonly orderType: "plan" | "pack";
      readonly itemCode: string;
      readonly billingCycle: "monthly" | "yearly" | "once";
      readonly rail: SubscriptionPayRail;
    };

export type PaymentFlowCheckoutRef =
  | {
      readonly kind: "order";
      readonly outTradeNo: string;
      readonly orderType: "plan" | "plan_upgrade" | "pack";
      readonly amountMinor: number;
      readonly currency: SubscriptionCurrency;
      readonly codeUrl: string | null;
      readonly checkoutUrl: string | null;
      readonly status: string;
      readonly applied?: boolean | undefined;
      readonly refundStatus?: "pending" | "refunded" | "review_required" | null | undefined;
      readonly errorCode?: string | null | undefined;
      readonly reason?: string | null | undefined;
      readonly refundReviewRequired?: boolean | undefined;
    }
  | {
      readonly kind: "subscription";
      readonly subscriptionId: string;
      readonly outTradeNo: string;
      readonly amountMinor: number;
      readonly currency: SubscriptionCurrency;
      readonly codeUrl: string | null;
      readonly status: SubscriptionStatus;
    };

export type PreviousUnpaidCheckout =
  | {
      readonly kind: "order";
      readonly outTradeNo: string;
      readonly target: PaymentStepTarget;
      readonly rail: SubscriptionPayRail | null;
      readonly checkout: Extract<PaymentFlowCheckoutRef, { readonly kind: "order" }>;
      readonly createdAtMs: number | null;
    }
  | {
      readonly kind: "subscription";
      readonly subscriptionId: string;
      readonly outTradeNo: string;
      readonly target: PaymentStepTarget;
      readonly rail: SubscriptionPayRail | null;
      readonly checkout: Extract<PaymentFlowCheckoutRef, { readonly kind: "subscription" }>;
      readonly createdAtMs: number | null;
    };

export interface PaymentFlowState {
  readonly open: boolean;
  readonly target: PaymentStepTarget | null;
  readonly settledTarget: PaymentStepTarget | null;
  readonly backgroundSettledPhase: "paid" | "refunded" | "refund_pending" | null;
  readonly phase: PaymentFlowPhase;
  readonly autoRenewChecked: boolean;
  readonly selectedRail: SubscriptionPayRail | null;
  readonly activeCheckout: PaymentFlowCheckoutRef | null;
  readonly lastUnpaidCheckout: PreviousUnpaidCheckout | null;
  readonly createdAtMs: number | null;
  readonly subscriptionPolled: boolean;
  readonly errorKey: MossSubscriptionCopyKey | null;
  readonly serverReason: string | null;
}

export interface PaymentFlowSelectionResult {
  readonly state: PaymentFlowState;
  readonly command: {
    readonly closePrevious: PreviousUnpaidCheckout | null;
    readonly route: CheckoutRoute;
  };
}

export interface DisplayedPaymentPrice {
  readonly amountMinor: number;
  readonly currency: SubscriptionCurrency;
  readonly formatted: string;
  readonly fromServerOrder: boolean;
}

export interface SubscriptionSummaryViewModel {
  readonly hasActivePlan: boolean;
  readonly currentPlanCode: string | null;
  readonly currentPlanName: string | null;
  readonly nextPlanCode: string | null;
  readonly nextPlanName: string | null;
  readonly nextPlanText: { readonly key: "nextPeriodPlan"; readonly planName: string } | null;
  readonly requiresResign: boolean;
  readonly billingCycleKey: "monthly" | "yearly" | null;
  readonly usagePercent: number | null;
  readonly usagePercentText: { readonly key: "usageUsed"; readonly percent: number } | null;
  readonly renewalDateIso: string | null;
  readonly renewalDateText: { readonly key: "renewalDate"; readonly date: string } | null;
  readonly validUntilText: { readonly key: "validUntil"; readonly date: string } | null;
  readonly isAutoRenewing: boolean;
  readonly canCancelAutoRenew: boolean;
  readonly canScheduleDowngrade: boolean;
}

export interface PaymentHistoryRowViewModel {
  readonly id: string;
  readonly dateLabel: string;
  readonly itemName: string;
  readonly billingCycleKey: "monthly" | "yearly" | null;
  readonly amountLabel: string;
  readonly methodKey: "wechatPay" | "alipay" | "stripe" | null;
  readonly status: "paid" | "fulfilled" | "refunding" | "refunded";
  readonly statusKey: "paidStatus" | "refundingStatus" | "refundedStatus";
}

export interface GlobalRenewalReminderViewModel {
  readonly id: string;
  readonly noticeType: "renewal_reminder_5d" | "annual_heads_up_15d" | "downgrade_resign_required";
  readonly dateLabel: string;
  readonly text:
    | { readonly key: "renewalReminderGlobal"; readonly date: string }
    | { readonly key: "downgradeResignReminder"; readonly date: string; readonly planName: string };
}

export interface PlansRenewalReminderViewModel {
  readonly id: string;
  readonly noticeType: "renewal_reminder_5d" | "annual_heads_up_15d" | "downgrade_resign_required";
  readonly dateLabel: string;
  readonly amountLabel: string | null;
  readonly text:
    | { readonly key: "renewalReminderOnPlans"; readonly date: string; readonly amount: string }
    | { readonly key: "renewalReminderGlobal"; readonly date: string }
    | { readonly key: "downgradeResignReminder"; readonly date: string; readonly planName: string };
}

export interface DowngradeConfirmationViewModel {
  readonly titleText: { readonly key: "downgradeConfirmTitle"; readonly planName: string };
  readonly effectiveText:
    | { readonly key: "downgradeEffectiveAfterDate"; readonly date: string }
    | { readonly key: "downgradeEffectiveNextPeriod" };
  readonly alipayResignNoticeKey: "downgradeAlipayResignNotice" | null;
  readonly confirmKey: "downgradeConfirmAction";
  readonly cancelKey: "cancel";
}

export type CancelSubscriptionOutcome =
  | { readonly ok: true; readonly validUntilDate: string | null }
  | {
      readonly ok: false;
      readonly errorKey: MossSubscriptionCopyKey;
      readonly serverReason: string | null;
    };

export type PaymentErrorClass = "transient" | "expired" | "refused";

const TIER_RANK: Readonly<Record<SubscriptionTier, number>> = {
  go: 1,
  pro: 2,
  max: 3,
  ultra: 4,
};

const FREE_PLAN_CODES = new Set(["free", "starter", "starter-trial"]);

const PLAN_HISTORY_ORDER_TYPES = new Set(["plan", "plan_upgrade", "pack", "subscription"]);

export function isSubscriptionsRelease(
  catalog: { readonly releaseMode?: string | null } | null | undefined,
): boolean {
  return catalog?.releaseMode === "subscriptions";
}

export function areSubscriptionPlansPurchasable(
  catalog: { readonly plansPurchasable?: boolean | undefined } | null | undefined,
): boolean {
  return catalog !== null && catalog !== undefined && catalog.plansPurchasable !== false;
}

export function formatPlanMultiple(displayMultiple: number | null | undefined): string | null {
  if (
    typeof displayMultiple !== "number" ||
    !Number.isFinite(displayMultiple) ||
    displayMultiple <= 0
  ) {
    return null;
  }
  return `${Math.round(displayMultiple)}×`;
}

export function formatMoneyMinor(amountMinor: number, currency: SubscriptionCurrency): string {
  const safeMinor = Number.isFinite(amountMinor) ? Math.max(0, Math.round(amountMinor)) : 0;
  const symbol = currency === "USD" ? "$" : "¥";
  const whole = Math.floor(safeMinor / 100);
  const frac = safeMinor % 100;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (frac === 0) {
    return `${symbol}${wholeFormatted}`;
  }
  return `${symbol}${wholeFormatted}.${frac.toString().padStart(2, "0")}`;
}

export function formatZhDate(isoOrDate: string | null | undefined): string | null {
  if (typeof isoOrDate !== "string") return null;
  const trimmed = isoOrDate.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  const shanghai = new Date(parsedMs + 8 * 60 * 60 * 1_000);
  const year = shanghai.getUTCFullYear();
  const month = String(shanghai.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shanghai.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function computeUsagePercent(quota: QuotaUsageInput | null | undefined): number | null {
  if (!quota || !Array.isArray(quota.usageLimits) || quota.usageLimits.length === 0) return null;
  const primary =
    quota.usageLimits.find((entry) => entry.key === "monthly") ??
    quota.usageLimits.find((entry) => entry.key === "lifetime") ??
    quota.usageLimits[0];
  if (!primary || primary.limit === null || !Number.isFinite(primary.limit)) return null;
  if (primary.limit <= 0) return primary.used > 0 ? 100 : 0;
  const raw = (Math.max(0, primary.used) / primary.limit) * 100;
  return Math.min(100, Math.max(0, Math.round(raw)));
}

export function hasAnyAnnualPlan(plans: ReadonlyArray<SubscriptionPlanInput>): boolean {
  return plans.some((plan) => plan.annualPriceMinor !== null && plan.annualPriceMinor > 0);
}

export function planSupportsCycle(
  plan: Pick<SubscriptionPlanInput, "annualPriceMinor">,
  cycle: SubscriptionBillingCycle,
): boolean {
  if (cycle === "monthly") return true;
  return plan.annualPriceMinor !== null && plan.annualPriceMinor > 0;
}

export function resolveEffectiveBillingCycle(
  plan: Pick<SubscriptionPlanInput, "annualPriceMinor">,
  selectedCycle: SubscriptionBillingCycle,
): SubscriptionBillingCycle {
  return selectedCycle === "yearly" && planSupportsCycle(plan, "yearly") ? "yearly" : "monthly";
}

function tierFromPlanCode(
  planCode: string | null | undefined,
  plans?: ReadonlyArray<SubscriptionPlanInput>,
): SubscriptionTier | null {
  if (!planCode) return null;
  const matched = plans?.find((plan) => plan.code === planCode);
  if (matched) return matched.tier;
  const prefix = planCode.split("_")[0]?.toLowerCase();
  if (prefix === "go" || prefix === "pro" || prefix === "max" || prefix === "ultra") {
    return prefix;
  }
  return null;
}

export function isSubscriptionLive(
  subscription: SubscriptionRecordInput | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!subscription) return false;
  if (subscription.status === "signing" || subscription.status === "expired") return false;
  if (subscription.status === "cancelled" && subscription.currentPeriodEnd) {
    const endMs = Date.parse(subscription.currentPeriodEnd);
    if (Number.isFinite(endMs) && endMs <= nowMs) return false;
  }
  return true;
}

export function canCancelAutoRenew(
  subscription: SubscriptionRecordInput | null | undefined,
): boolean {
  if (!subscription) return false;
  return (
    (subscription.status === "active" ||
      subscription.status === "renewal_due" ||
      subscription.status === "past_due") &&
    subscription.contractId !== null
  );
}

export function canScheduleDowngrade(
  subscription: SubscriptionRecordInput | null | undefined,
): boolean {
  return canCancelAutoRenew(subscription) && subscription?.billingCycle === "monthly";
}

export function resolvePlanChangeAction(input: {
  readonly currentPlanCode: string | null | undefined;
  readonly targetPlanCode: string;
  readonly plans?: ReadonlyArray<SubscriptionPlanInput> | undefined;
  readonly subscription?: SubscriptionRecordInput | null | undefined;
}): PlanChangeAction {
  const { currentPlanCode, targetPlanCode, plans, subscription } = input;
  if (!currentPlanCode || FREE_PLAN_CODES.has(currentPlanCode.toLowerCase())) {
    return "subscribe";
  }
  if (currentPlanCode === targetPlanCode) {
    return "current";
  }
  const currentTier = tierFromPlanCode(currentPlanCode, plans);
  const targetTier = tierFromPlanCode(targetPlanCode, plans);
  if (!currentTier || !targetTier) return "subscribe";
  const currentRank = TIER_RANK[currentTier];
  const targetRank = TIER_RANK[targetTier];
  if (targetRank === currentRank) return "current";
  if (targetRank > currentRank) return "upgrade_now";
  if (!canScheduleDowngrade(subscription)) {
    return "none";
  }
  if (subscription?.nextPlanCode === targetPlanCode) {
    return "scheduled_next";
  }
  return "downgrade_next_period";
}

function actionKeyFor(action: PlanChangeAction): MossSubscriptionCopyKey | null {
  switch (action) {
    case "current":
      return "currentPlan";
    case "upgrade_now":
      return "upgradeNow";
    case "downgrade_next_period":
      return "downgradeNextPeriod";
    case "scheduled_next":
      return "scheduledNext";
    case "subscribe":
      return "subscribe";
    case "none":
      return null;
  }
}

export function buildPlanCards(input: {
  readonly plans: ReadonlyArray<SubscriptionPlanInput>;
  readonly currentPlanCode: string | null | undefined;
  readonly subscription?: SubscriptionRecordInput | null | undefined;
  readonly selectedCycle?: SubscriptionBillingCycle | undefined;
  readonly purchasable?: boolean | undefined;
}): ReadonlyArray<PlanCardViewModel> {
  const selectedCycle = input.selectedCycle ?? "monthly";
  const purchasable = input.purchasable ?? true;
  return input.plans
    .toSorted((a, b) => a.sortOrder - b.sortOrder)
    .map((plan) => {
      const hasAnnual = planSupportsCycle(plan, "yearly");
      const effectiveBillingCycle = resolveEffectiveBillingCycle(plan, selectedCycle);
      const action = resolvePlanChangeAction({
        currentPlanCode: input.currentPlanCode,
        targetPlanCode: plan.code,
        plans: input.plans,
        subscription: input.subscription,
      });
      const selectableAction =
        action === "subscribe" || action === "upgrade_now" || action === "downgrade_next_period";
      return {
        code: plan.code,
        tier: plan.tier,
        name: plan.displayName,
        multipleLabel: plan.tier === "go" ? null : formatPlanMultiple(plan.displayMultiple),
        isCurrent: action === "current",
        isScheduledNext: action === "scheduled_next",
        hasAnnual,
        effectiveBillingCycle,
        monthlyOnlyBadge: selectedCycle === "yearly" && !hasAnnual,
        action,
        actionKey: actionKeyFor(action),
        canSelect: purchasable && selectableAction,
      };
    });
}

export function canPurchaseAddonPacks(input: {
  readonly subscription?: SubscriptionRecordInput | null | undefined;
  readonly quota?: QuotaUsageInput | null | undefined;
  readonly nowMs?: number | undefined;
}): boolean {
  if (isSubscriptionLive(input.subscription, input.nowMs)) return true;
  if (
    input.quota &&
    input.quota.isFreeAccount === false &&
    typeof input.quota.planCode === "string" &&
    input.quota.planCode.trim().length > 0 &&
    !FREE_PLAN_CODES.has(input.quota.planCode.trim().toLowerCase())
  ) {
    return true;
  }
  return false;
}

export function buildAddonPackCards(
  packs: ReadonlyArray<AddonPackInput>,
): ReadonlyArray<AddonPackCardViewModel> {
  return packs
    .toSorted((a, b) => a.sortOrder - b.sortOrder)
    .map((pack) => ({
      code: pack.code,
      name: pack.displayName,
      multipleLabel: formatPlanMultiple(pack.displayMultiple),
      neverExpiresKey: "neverExpires",
    }));
}

export function buildPaymentMethodsForMarket(
  market: SubscriptionMarket,
): ReadonlyArray<PaymentMethodOption> {
  if (market === "global") {
    return [
      {
        id: "stripe_checkout",
        labelKey: "stripe",
        kind: "hosted",
        autoRenewRail: null,
      },
    ];
  }
  return [
    {
      id: "wechat_pay",
      labelKey: "wechatPay",
      kind: "qr",
      autoRenewRail: "wechat_papay",
    },
    {
      id: "alipay",
      labelKey: "alipay",
      kind: "qr",
      autoRenewRail: "alipay_cycle",
    },
  ];
}

export function buildPaymentStepModel(input: {
  readonly target: PaymentStepTarget;
  readonly plans: ReadonlyArray<SubscriptionPlanInput>;
  readonly addonPacks: ReadonlyArray<AddonPackInput>;
  readonly market: SubscriptionMarket;
  readonly currentPlanCode?: string | null | undefined;
  readonly subscription?: SubscriptionRecordInput | null | undefined;
}): PaymentStepViewModel | null {
  const paymentMethods = buildPaymentMethodsForMarket(input.market);

  if (input.target.kind === "plan") {
    const targetPlan = input.target;
    const plan = input.plans.find((entry) => entry.code === targetPlan.planCode);
    if (!plan) return null;
    const cycle = resolveEffectiveBillingCycle(plan, targetPlan.billingCycle);
    const amountMinor = cycle === "yearly" ? plan.annualPriceMinor : plan.monthlyPriceMinor;
    if (amountMinor === null || amountMinor <= 0) return null;
    const action = resolvePlanChangeAction({
      currentPlanCode: input.currentPlanCode,
      targetPlanCode: plan.code,
      plans: input.plans,
      subscription: input.subscription,
    });
    const effectiveTimingKey =
      action === "upgrade_now"
        ? "effectiveNow"
        : action === "downgrade_next_period"
          ? "effectiveNextPeriod"
          : null;
    return {
      targetKind: "plan",
      itemCode: plan.code,
      itemTitle: plan.displayName,
      billingCycle: cycle,
      billingCycleKey: cycle,
      catalogAmountMinor: amountMinor,
      currency: plan.currency,
      taxExclusive: plan.taxExclusive,
      taxExclusiveKey: plan.taxExclusive ? "taxExclusive" : null,
      autoRenewEligible: cycle === "monthly" && input.market === "cn",
      defaultAutoRenewChecked: false,
      autoRenewKey: "autoRenew",
      agreementKey: "autoRenewAgreement",
      paymentMethods,
      planChangeAction: action,
      effectiveTimingKey,
    };
  }

  const targetPack = input.target;
  const pack = input.addonPacks.find((entry) => entry.code === targetPack.packCode);
  if (!pack) return null;
  return {
    targetKind: "pack",
    itemCode: pack.code,
    itemTitle: pack.displayName,
    billingCycle: "once",
    billingCycleKey: "once",
    catalogAmountMinor: pack.priceMinor,
    currency: pack.currency,
    taxExclusive: pack.taxExclusive,
    taxExclusiveKey: pack.taxExclusive ? "taxExclusive" : null,
    autoRenewEligible: false,
    defaultAutoRenewChecked: false,
    autoRenewKey: "autoRenew",
    agreementKey: "autoRenewAgreement",
    paymentMethods,
    planChangeAction: null,
    effectiveTimingKey: null,
  };
}

export function resolvePaymentStepDisplayPrice(
  model: Pick<PaymentStepViewModel, "catalogAmountMinor" | "currency">,
  activeCheckout: Pick<PaymentFlowCheckoutRef, "amountMinor" | "currency"> | null | undefined,
): DisplayedPaymentPrice {
  if (
    activeCheckout &&
    Number.isFinite(activeCheckout.amountMinor) &&
    activeCheckout.amountMinor > 0
  ) {
    return {
      amountMinor: activeCheckout.amountMinor,
      currency: activeCheckout.currency,
      formatted: formatMoneyMinor(activeCheckout.amountMinor, activeCheckout.currency),
      fromServerOrder: true,
    };
  }
  return {
    amountMinor: model.catalogAmountMinor,
    currency: model.currency,
    formatted: formatMoneyMinor(model.catalogAmountMinor, model.currency),
    fromServerOrder: false,
  };
}

export function resolveCheckoutRoute(input: {
  readonly target: PaymentStepTarget;
  readonly rail: SubscriptionPayRail;
  readonly autoRenewChecked: boolean;
  readonly planChangeAction?: PlanChangeAction | null | undefined;
}): CheckoutRoute {
  if (input.target.kind === "plan" && input.planChangeAction === "upgrade_now") {
    const autoRenew =
      input.target.billingCycle === "monthly" &&
      input.autoRenewChecked &&
      (input.rail === "wechat_pay" || input.rail === "alipay");
    return {
      kind: "plan_upgrade",
      planCode: input.target.planCode,
      billingCycle: input.target.billingCycle,
      autoRenew,
      rail: input.rail,
    };
  }
  if (
    input.target.kind === "plan" &&
    input.target.billingCycle === "monthly" &&
    input.autoRenewChecked &&
    (input.rail === "wechat_pay" || input.rail === "alipay")
  ) {
    return {
      kind: "subscription",
      planCode: input.target.planCode,
      billingCycle: "monthly",
      rail: input.rail === "wechat_pay" ? "wechat_papay" : "alipay_cycle",
    };
  }
  if (input.target.kind === "plan") {
    return {
      kind: "order",
      orderType: "plan",
      itemCode: input.target.planCode,
      billingCycle: input.target.billingCycle,
      rail: input.rail,
    };
  }
  return {
    kind: "order",
    orderType: "pack",
    itemCode: input.target.packCode,
    billingCycle: "once",
    rail: input.rail,
  };
}

const EXPIRED_ORDER_ERROR_CODES = new Set([
  "order_expired",
  "checkout_retry_expired",
  "payment_refused:order_expired",
]);

function extractErrorFields(error: unknown): {
  readonly code: string;
  readonly reason: string;
  readonly errorField: string;
  readonly exactString: string;
  readonly message: string;
  readonly combined: string;
} {
  if (!error) {
    return { code: "", reason: "", errorField: "", exactString: "", message: "", combined: "" };
  }
  if (typeof error === "string") {
    const trimmed = error.trim();
    const lower = trimmed.toLowerCase();
    return {
      code: "",
      reason: "",
      errorField: "",
      exactString: lower,
      message: error,
      combined: lower,
    };
  }
  if (typeof error === "object") {
    const record = error as {
      code?: unknown;
      reason?: unknown;
      error?: unknown;
      message?: unknown;
    };
    const code = typeof record.code === "string" ? record.code.trim() : "";
    const reason = typeof record.reason === "string" ? record.reason.trim() : "";
    const errorField = typeof record.error === "string" ? record.error.trim() : "";
    const message = typeof record.message === "string" ? record.message : "";
    return {
      code: code.toLowerCase(),
      reason: reason.toLowerCase(),
      errorField: errorField.toLowerCase(),
      exactString: "",
      message,
      combined: `${code} ${reason} ${errorField} ${message}`.toLowerCase(),
    };
  }
  return { code: "", reason: "", errorField: "", exactString: "", message: "", combined: "" };
}

function isExactExpiredOrderError(fields: ReturnType<typeof extractErrorFields>): boolean {
  return (
    EXPIRED_ORDER_ERROR_CODES.has(fields.code) ||
    EXPIRED_ORDER_ERROR_CODES.has(fields.reason) ||
    EXPIRED_ORDER_ERROR_CODES.has(fields.errorField) ||
    EXPIRED_ORDER_ERROR_CODES.has(fields.exactString)
  );
}

export function isUnsupportedEndpointError(error: unknown): boolean {
  const fields = extractErrorFields(error);
  return (
    fields.code === "unsupported_endpoint" ||
    fields.reason === "unsupported_endpoint" ||
    fields.errorField === "unsupported_endpoint" ||
    fields.exactString === "unsupported_endpoint" ||
    fields.exactString === "subscriptions_unavailable" ||
    fields.combined.includes("unsupported_endpoint") ||
    fields.combined.includes("subscriptions_unavailable")
  );
}

export function isSamePaymentTarget(
  a: PaymentStepTarget | null | undefined,
  b: PaymentStepTarget | null | undefined,
): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === "plan" && b.kind === "plan") {
    return a.planCode === b.planCode && a.billingCycle === b.billingCycle;
  }
  if (a.kind === "pack" && b.kind === "pack") {
    return a.packCode === b.packCode;
  }
  return false;
}

export function classifyPaymentError(error: unknown): PaymentErrorClass {
  const fields = extractErrorFields(error);
  const { code, combined } = fields;
  if (isExactExpiredOrderError(fields)) {
    return "expired";
  }
  if (
    isUnsupportedEndpointError(error) ||
    code === "payment_refused" ||
    code.startsWith("payment_refused:") ||
    code === "unauthorized" ||
    code === "not_configured" ||
    combined.includes("payment_refused") ||
    combined.includes("target_plan_not_higher") ||
    combined.includes("target_plan_not_lower") ||
    combined.includes("auto_renew_not_enabled") ||
    combined.includes("auto_renew_monthly_only") ||
    combined.includes("no_active_subscription") ||
    combined.includes("alipay_single_amount_cap_exceeded") ||
    combined.includes("subscription_exists") ||
    combined.includes("payment_unavailable") ||
    combined.includes("plan_retired") ||
    combined.includes("plan_not_released")
  ) {
    return "refused";
  }
  return "transient";
}

export function mapPaymentErrorToCopyKey(error: unknown): MossSubscriptionCopyKey {
  const fields = extractErrorFields(error);
  const { code, combined } = fields;
  if (isUnsupportedEndpointError(error)) {
    return "errorActionUnavailable";
  }
  if (combined.includes("target_plan_not_higher") || combined.includes("upgrade_not_higher")) {
    return "errorUpgradeNotHigher";
  }
  if (combined.includes("target_plan_not_lower")) {
    return "errorDowngradeNotLower";
  }
  if (
    combined.includes("auto_renew_not_enabled") ||
    combined.includes("downgrade_requires_auto_renew")
  ) {
    return "errorDowngradeRequiresAutoRenew";
  }
  if (combined.includes("no_active_subscription")) {
    return "errorNoActiveSubscription";
  }
  if (combined.includes("auto_renew_monthly_only")) {
    return "errorAutoRenewMonthlyOnly";
  }
  if (combined.includes("alipay_single_amount_cap_exceeded")) {
    return "errorAlipayCapExceeded";
  }
  if (combined.includes("subscription_exists")) {
    return "errorSubscriptionExists";
  }
  if (combined.includes("payment_unavailable")) {
    return "errorPaymentUnavailable";
  }
  if (isExactExpiredOrderError(fields)) {
    return "errorCheckoutExpired";
  }
  if (code === "unauthorized") {
    return "errorUnauthorized";
  }
  if (code === "gateway_unavailable" || code === "not_configured") {
    return "errorServiceUnavailable";
  }
  if (
    code === "payment_refused" ||
    code.startsWith("payment_refused:") ||
    combined.includes("payment_refused")
  ) {
    return "errorPaymentRefused";
  }
  return "errorGeneric";
}

export function resolveOrderPaymentFlowState(input: {
  readonly creating?: boolean | undefined;
  readonly order?: {
    readonly status: string;
    readonly applied?: boolean | undefined;
    readonly refundStatus?: "pending" | "refunded" | "review_required" | null | undefined;
    readonly errorCode?: string | null | undefined;
    readonly refundReviewRequired?: boolean | undefined;
  } | null;
  readonly createError?: unknown;
  readonly pollError?: unknown;
  readonly createdAtMs?: number | null | undefined;
  readonly nowMs?: number | undefined;
}): PaymentFlowPhase {
  if (input.creating) return "creating";
  if (input.createError) {
    return classifyPaymentError(input.createError) === "expired" ? "expired" : "refused";
  }
  if (input.pollError) {
    const kind = classifyPaymentError(input.pollError);
    if (kind === "expired") return "expired";
    if (kind === "refused") return "refused";
  }
  const order = input.order;
  if (!order) return "idle";
  if (order.status === "refunded" || order.refundStatus === "refunded") return "refunded";
  if (
    order.status === "refunding" ||
    order.refundStatus === "pending" ||
    order.refundStatus === "review_required" ||
    order.refundReviewRequired === true
  ) {
    return "refund_pending";
  }
  if (
    (order.status === "fulfilled" && order.applied !== false) ||
    (order.status === "paid" && order.applied === true)
  ) {
    return "paid";
  }
  if (order.status === "expired") return "expired";
  if (
    order.status === "failed" ||
    order.status === "refused" ||
    order.status === "closed" ||
    order.errorCode === "payment_refused"
  ) {
    return "refused";
  }
  if (
    typeof input.createdAtMs === "number" &&
    (input.nowMs ?? Date.now()) - input.createdAtMs >= MOSS_SUBSCRIPTION_QR_TTL_MS
  ) {
    return "expired";
  }
  return "waiting";
}

export function resolveSubscriptionPaymentFlowState(input: {
  readonly creating?: boolean | undefined;
  readonly checkout?: {
    readonly subscriptionId: string;
    readonly status: SubscriptionStatus;
  } | null;
  readonly currentSubscription?: {
    readonly id: string;
    readonly status: SubscriptionStatus;
  } | null;
  readonly polled?: boolean | undefined;
  readonly createError?: unknown;
  readonly pollError?: unknown;
  readonly createdAtMs?: number | null | undefined;
  readonly nowMs?: number | undefined;
}): PaymentFlowPhase {
  if (input.creating) return "creating";
  if (input.createError) {
    return classifyPaymentError(input.createError) === "expired" ? "expired" : "refused";
  }
  if (input.pollError) {
    const kind = classifyPaymentError(input.pollError);
    if (kind === "expired") return "expired";
    if (kind === "refused") return "refused";
  }
  const checkout = input.checkout;
  if (!checkout) return "idle";
  const current = input.currentSubscription;
  if (current && current.id === checkout.subscriptionId) {
    if (
      current.status === "active" ||
      current.status === "renewal_due" ||
      current.status === "past_due"
    ) {
      return "paid";
    }
    if (current.status === "expired" || current.status === "cancelled") {
      return "expired";
    }
  } else if (input.polled && current === null) {
    return "expired";
  }
  if (
    typeof input.createdAtMs === "number" &&
    (input.nowMs ?? Date.now()) - input.createdAtMs >= MOSS_SUBSCRIPTION_QR_TTL_MS
  ) {
    return "expired";
  }
  return "waiting";
}

function toPreviousUnpaidCheckout(state: PaymentFlowState): PreviousUnpaidCheckout | null {
  const { activeCheckout: checkout, phase, target, selectedRail, createdAtMs } = state;
  if (!checkout || phase !== "waiting" || !target) return null;
  return checkout.kind === "subscription"
    ? {
        kind: "subscription",
        subscriptionId: checkout.subscriptionId,
        outTradeNo: checkout.outTradeNo,
        target,
        rail: selectedRail,
        checkout,
        createdAtMs,
      }
    : {
        kind: "order",
        outTradeNo: checkout.outTradeNo,
        target,
        rail: selectedRail,
        checkout,
        createdAtMs,
      };
}

export function createInitialPaymentFlowState(): PaymentFlowState {
  return {
    open: false,
    target: null,
    settledTarget: null,
    backgroundSettledPhase: null,
    phase: "idle",
    autoRenewChecked: false,
    selectedRail: null,
    activeCheckout: null,
    lastUnpaidCheckout: null,
    createdAtMs: null,
    subscriptionPolled: false,
    errorKey: null,
    serverReason: null,
  };
}

export function openPaymentFlow(
  state: PaymentFlowState,
  target: PaymentStepTarget,
): PaymentFlowState {
  const unpaid = toPreviousUnpaidCheckout(state) ?? state.lastUnpaidCheckout;
  return {
    open: true,
    target,
    settledTarget: null,
    backgroundSettledPhase: null,
    phase: "idle",
    autoRenewChecked: false,
    selectedRail: null,
    activeCheckout: null,
    lastUnpaidCheckout: unpaid,
    createdAtMs: null,
    subscriptionPolled: false,
    errorKey: null,
    serverReason: null,
  };
}

export function togglePaymentFlowAutoRenew(
  state: PaymentFlowState,
  checked: boolean,
  autoRenewEligible: boolean,
): PaymentFlowState {
  if (!autoRenewEligible) {
    return state.autoRenewChecked ? { ...state, autoRenewChecked: false } : state;
  }
  const unpaid = toPreviousUnpaidCheckout(state) ?? state.lastUnpaidCheckout;
  return {
    ...state,
    autoRenewChecked: checked,
    phase: "idle",
    settledTarget: null,
    selectedRail: null,
    activeCheckout: null,
    lastUnpaidCheckout: unpaid,
    createdAtMs: null,
    subscriptionPolled: false,
    errorKey: null,
    serverReason: null,
  };
}

export function selectPaymentFlowMethod(
  state: PaymentFlowState,
  input: {
    readonly rail: SubscriptionPayRail;
    readonly planChangeAction?: PlanChangeAction | null | undefined;
    readonly autoRenewEligible: boolean;
  },
): PaymentFlowSelectionResult {
  if (!state.target) {
    throw new Error("Payment flow has no target");
  }
  const closePrevious = toPreviousUnpaidCheckout(state) ?? state.lastUnpaidCheckout;
  const route = resolveCheckoutRoute({
    target: state.target,
    rail: input.rail,
    autoRenewChecked: input.autoRenewEligible ? state.autoRenewChecked : false,
    planChangeAction: input.planChangeAction,
  });
  return {
    state: {
      ...state,
      phase: "creating",
      settledTarget: null,
      backgroundSettledPhase: null,
      selectedRail: input.rail,
      activeCheckout: null,
      lastUnpaidCheckout: null,
      createdAtMs: null,
      subscriptionPolled: false,
      errorKey: null,
      serverReason: null,
    },
    command: {
      closePrevious,
      route,
    },
  };
}

export function receivePaymentFlowPreviousAlreadyPaid(
  state: PaymentFlowState,
  previous: PreviousUnpaidCheckout,
): PaymentFlowState {
  const sameTarget = isSamePaymentTarget(previous.target, state.target);
  return {
    ...state,
    phase: sameTarget ? "paid" : "previous_paid",
    settledTarget: previous.target,
    activeCheckout: null,
    lastUnpaidCheckout: null,
    createdAtMs: null,
    subscriptionPolled: false,
    errorKey: null,
    serverReason: null,
  };
}

export function restorePreviousUnpaidCheckout(
  state: PaymentFlowState,
  previous: PreviousUnpaidCheckout,
): PaymentFlowState {
  return {
    ...state,
    target: previous.target,
    settledTarget: null,
    phase: "waiting",
    selectedRail: previous.rail,
    activeCheckout: previous.checkout,
    lastUnpaidCheckout: null,
    createdAtMs: previous.createdAtMs,
    subscriptionPolled: false,
    errorKey: "errorClosePreviousOrderFailed",
    serverReason: null,
  };
}

export function receivePaymentFlowCheckout(
  state: PaymentFlowState,
  checkout: PaymentFlowCheckoutRef,
  nowMs = Date.now(),
): PaymentFlowState {
  const phase =
    checkout.kind === "subscription"
      ? resolveSubscriptionPaymentFlowState({
          checkout,
          createdAtMs: nowMs,
          nowMs,
        })
      : resolveOrderPaymentFlowState({
          order: checkout,
          createdAtMs: nowMs,
          nowMs,
        });
  return {
    ...state,
    phase,
    settledTarget: phase === "paid" ? state.target : null,
    activeCheckout: checkout,
    createdAtMs: nowMs,
    subscriptionPolled: false,
    errorKey:
      phase === "refused" && checkout.kind === "order"
        ? mapPaymentErrorToCopyKey({ code: checkout.errorCode, reason: checkout.reason })
        : null,
    serverReason: checkout.kind === "order" ? (checkout.reason ?? null) : null,
  };
}

export function receivePaymentFlowOrderPoll(
  state: PaymentFlowState,
  order: {
    readonly outTradeNo: string;
    readonly amountMinor: number;
    readonly currency: SubscriptionCurrency;
    readonly status: string;
    readonly codeUrl?: string | null | undefined;
    readonly checkoutUrl?: string | null | undefined;
    readonly applied?: boolean | undefined;
    readonly refundStatus?: "pending" | "refunded" | "review_required" | null | undefined;
    readonly errorCode?: string | null | undefined;
    readonly reason?: string | null | undefined;
    readonly refundReviewRequired?: boolean | undefined;
  },
  nowMs = Date.now(),
): PaymentFlowState {
  if (!state.open && state.lastUnpaidCheckout?.kind === "order") {
    if (state.lastUnpaidCheckout.outTradeNo !== order.outTradeNo) return state;
    const prevCheckout = state.lastUnpaidCheckout.checkout;
    const nextCheckout: Extract<PaymentFlowCheckoutRef, { readonly kind: "order" }> = {
      ...prevCheckout,
      amountMinor: order.amountMinor,
      currency: order.currency,
      status: order.status,
      codeUrl: order.codeUrl !== undefined ? order.codeUrl : prevCheckout.codeUrl,
      checkoutUrl: order.checkoutUrl !== undefined ? order.checkoutUrl : prevCheckout.checkoutUrl,
      applied: order.applied,
      refundStatus: order.refundStatus,
      errorCode: order.errorCode,
      reason: order.reason ?? prevCheckout.reason ?? null,
      refundReviewRequired: order.refundReviewRequired,
    };
    const phase = resolveOrderPaymentFlowState({
      order: nextCheckout,
      createdAtMs: state.lastUnpaidCheckout.createdAtMs,
      nowMs,
    });
    if (phase === "waiting") {
      return {
        ...state,
        lastUnpaidCheckout: {
          ...state.lastUnpaidCheckout,
          checkout: nextCheckout,
        },
      };
    }
    const backgroundSettledPhase =
      phase === "paid" || phase === "refunded" || phase === "refund_pending" ? phase : null;
    return {
      ...state,
      lastUnpaidCheckout: null,
      backgroundSettledPhase,
      settledTarget: phase === "paid" ? state.lastUnpaidCheckout.target : state.settledTarget,
    };
  }
  if (!state.activeCheckout || state.activeCheckout.kind !== "order") return state;
  if (state.activeCheckout.outTradeNo !== order.outTradeNo) return state;
  const nextCheckout: PaymentFlowCheckoutRef = {
    ...state.activeCheckout,
    amountMinor: order.amountMinor,
    currency: order.currency,
    status: order.status,
    codeUrl: order.codeUrl !== undefined ? order.codeUrl : state.activeCheckout.codeUrl,
    checkoutUrl:
      order.checkoutUrl !== undefined ? order.checkoutUrl : state.activeCheckout.checkoutUrl,
    applied: order.applied,
    refundStatus: order.refundStatus,
    errorCode: order.errorCode,
    reason: order.reason ?? state.activeCheckout.reason ?? null,
    refundReviewRequired: order.refundReviewRequired,
  };
  const phase = resolveOrderPaymentFlowState({
    order: nextCheckout,
    createdAtMs: state.createdAtMs,
    nowMs,
  });
  return {
    ...state,
    phase,
    settledTarget: phase === "paid" ? state.target : state.settledTarget,
    activeCheckout: nextCheckout,
    errorKey:
      phase === "refused"
        ? mapPaymentErrorToCopyKey({ code: nextCheckout.errorCode, reason: nextCheckout.reason })
        : phase === "waiting"
          ? state.errorKey
          : null,
    serverReason: nextCheckout.reason ?? null,
  };
}

export function receivePaymentFlowSubscriptionPoll(
  state: PaymentFlowState,
  currentSubscription: {
    readonly id: string;
    readonly status: SubscriptionStatus;
  } | null,
  nowMs = Date.now(),
): PaymentFlowState {
  if (!state.open && state.lastUnpaidCheckout?.kind === "subscription") {
    const phase = resolveSubscriptionPaymentFlowState({
      checkout: state.lastUnpaidCheckout.checkout,
      currentSubscription,
      polled: true,
      createdAtMs: state.lastUnpaidCheckout.createdAtMs,
      nowMs,
    });
    if (phase === "waiting") {
      return state;
    }
    return {
      ...state,
      lastUnpaidCheckout: null,
      backgroundSettledPhase: phase === "paid" ? "paid" : null,
      settledTarget: phase === "paid" ? state.lastUnpaidCheckout.target : state.settledTarget,
    };
  }
  if (!state.activeCheckout || state.activeCheckout.kind !== "subscription") return state;
  const phase = resolveSubscriptionPaymentFlowState({
    checkout: state.activeCheckout,
    currentSubscription,
    polled: true,
    createdAtMs: state.createdAtMs,
    nowMs,
  });
  return {
    ...state,
    phase,
    settledTarget: phase === "paid" ? state.target : state.settledTarget,
    subscriptionPolled: true,
  };
}

export function receivePaymentFlowPollError(
  state: PaymentFlowState,
  error: unknown,
  nowMs = Date.now(),
): PaymentFlowState {
  if (!state.open && state.lastUnpaidCheckout !== null) {
    const kind = classifyPaymentError(error);
    if (
      kind === "expired" ||
      kind === "refused" ||
      (typeof state.lastUnpaidCheckout.createdAtMs === "number" &&
        nowMs - state.lastUnpaidCheckout.createdAtMs >= MOSS_SUBSCRIPTION_QR_TTL_MS)
    ) {
      return {
        ...state,
        lastUnpaidCheckout: null,
      };
    }
    return state;
  }
  if (state.phase !== "waiting" || !state.activeCheckout) return state;
  const kind = classifyPaymentError(error);
  if (kind === "expired") {
    return {
      ...state,
      phase: "expired",
      errorKey: "errorCheckoutExpired",
    };
  }
  if (kind === "refused") {
    return {
      ...state,
      phase: "refused",
      errorKey: mapPaymentErrorToCopyKey(error),
    };
  }
  if (
    typeof state.createdAtMs === "number" &&
    nowMs - state.createdAtMs >= MOSS_SUBSCRIPTION_QR_TTL_MS
  ) {
    return {
      ...state,
      phase: "expired",
    };
  }
  return state;
}

export function receivePaymentFlowCreateError(
  state: PaymentFlowState,
  error: unknown,
): PaymentFlowState {
  const kind = classifyPaymentError(error);
  const { message } = extractErrorFields(error);
  return {
    ...state,
    phase: kind === "expired" ? "expired" : "refused",
    errorKey: mapPaymentErrorToCopyKey(error),
    serverReason: message || null,
  };
}

export function closePaymentFlow(state: PaymentFlowState): PaymentFlowState {
  const unpaid = toPreviousUnpaidCheckout(state) ?? state.lastUnpaidCheckout;
  return {
    ...state,
    open: false,
    phase: "idle",
    activeCheckout: null,
    lastUnpaidCheckout: unpaid,
    createdAtMs: null,
    subscriptionPolled: false,
    errorKey: null,
  };
}

export function clearPaymentFlowLastUnpaid(state: PaymentFlowState): PaymentFlowState {
  return state.lastUnpaidCheckout === null ? state : { ...state, lastUnpaidCheckout: null };
}

export function getActivePollingCheckout(state: PaymentFlowState): PaymentFlowCheckoutRef | null {
  if (state.open && state.phase === "waiting" && state.activeCheckout !== null) {
    return state.activeCheckout;
  }
  if (!state.open && state.lastUnpaidCheckout !== null) {
    return state.lastUnpaidCheckout.checkout;
  }
  return null;
}

export function shouldPollPaymentFlow(state: PaymentFlowState): boolean {
  return getActivePollingCheckout(state) !== null;
}

export function shouldRefreshOnAppResume(state: PaymentFlowState): boolean {
  return !state.open && state.lastUnpaidCheckout !== null;
}

export function getPaymentFlowStatusCopyKey(phase: PaymentFlowPhase): MossSubscriptionCopyKey {
  switch (phase) {
    case "idle":
      return "statusIdle";
    case "creating":
      return "statusCreating";
    case "waiting":
      return "statusWaiting";
    case "paid":
    case "previous_paid":
      return "statusPaid";
    case "refunded":
      return "statusRefunded";
    case "refund_pending":
      return "statusRefundPending";
    case "expired":
      return "statusExpired";
    case "refused":
      return "statusRefused";
  }
}

export function buildSubscriptionSummary(input: {
  readonly subscription: SubscriptionRecordInput | null | undefined;
  readonly quota: QuotaUsageInput | null | undefined;
  readonly plans: ReadonlyArray<SubscriptionPlanInput>;
  readonly nowMs?: number | undefined;
}): SubscriptionSummaryViewModel {
  const liveSub = isSubscriptionLive(input.subscription, input.nowMs)
    ? (input.subscription ?? null)
    : null;
  const currentPlanCode = liveSub?.planCode ?? input.quota?.planCode ?? null;
  const matchedPlan = currentPlanCode
    ? input.plans.find((entry) => entry.code === currentPlanCode)
    : undefined;
  const nextPlanCode =
    liveSub && canScheduleDowngrade(liveSub) && liveSub.nextPlanCode ? liveSub.nextPlanCode : null;
  const nextPlan = nextPlanCode
    ? input.plans.find((entry) => entry.code === nextPlanCode)
    : undefined;
  const nextPlanName = nextPlan?.displayName ?? nextPlanCode;
  const hasActivePlan = canPurchaseAddonPacks({
    subscription: liveSub,
    quota: input.quota,
    nowMs: input.nowMs,
  });
  const usagePercent = computeUsagePercent(input.quota);
  const isAutoRenewing = canCancelAutoRenew(liveSub);
  const periodEndIso = liveSub?.currentPeriodEnd ?? input.quota?.periodEnd ?? null;
  const periodEndDate = formatZhDate(periodEndIso);

  return {
    hasActivePlan,
    currentPlanCode,
    currentPlanName: matchedPlan?.displayName ?? null,
    nextPlanCode,
    nextPlanName,
    nextPlanText: nextPlanName ? { key: "nextPeriodPlan", planName: nextPlanName } : null,
    requiresResign: Boolean(liveSub?.requiresResign && nextPlanCode),
    billingCycleKey: liveSub ? liveSub.billingCycle : null,
    usagePercent,
    usagePercentText: usagePercent === null ? null : { key: "usageUsed", percent: usagePercent },
    renewalDateIso: periodEndIso,
    renewalDateText:
      isAutoRenewing && periodEndDate ? { key: "renewalDate", date: periodEndDate } : null,
    validUntilText:
      liveSub && !isAutoRenewing && periodEndDate
        ? { key: "validUntil", date: periodEndDate }
        : null,
    isAutoRenewing,
    canCancelAutoRenew: isAutoRenewing,
    canScheduleDowngrade: canScheduleDowngrade(liveSub),
  };
}

export function buildDowngradeConfirmation(input: {
  readonly targetPlanName: string;
  readonly currentPeriodEnd: string | null | undefined;
  readonly rail?: SubscriptionAutoRenewRail | "stripe" | null | undefined;
}): DowngradeConfirmationViewModel {
  const date = formatZhDate(input.currentPeriodEnd);
  return {
    titleText: { key: "downgradeConfirmTitle", planName: input.targetPlanName },
    effectiveText: date
      ? { key: "downgradeEffectiveAfterDate", date }
      : { key: "downgradeEffectiveNextPeriod" },
    alipayResignNoticeKey: input.rail === "alipay_cycle" ? "downgradeAlipayResignNotice" : null,
    confirmKey: "downgradeConfirmAction",
    cancelKey: "cancel",
  };
}

export function interpretCancelSubscriptionResult(
  result: {
    readonly applied: boolean;
    readonly alreadyApplied?: boolean | undefined;
    readonly status?: string | null | undefined;
    readonly currentPeriodEnd?: string | null | undefined;
    readonly reason?: string | null | undefined;
  } | null,
  error: unknown,
): CancelSubscriptionOutcome {
  if (error) {
    return {
      ok: false,
      errorKey: mapPaymentErrorToCopyKey(error),
      serverReason: null,
    };
  }
  if (!result) {
    return {
      ok: false,
      errorKey: "cancelAutoRenewNotApplied",
      serverReason: null,
    };
  }
  if (result.applied || result.alreadyApplied) {
    return {
      ok: true,
      validUntilDate: formatZhDate(result.currentPeriodEnd),
    };
  }
  return {
    ok: false,
    errorKey: "cancelAutoRenewNotApplied",
    serverReason: typeof result.reason === "string" && result.reason.trim() ? result.reason : null,
  };
}

function methodKeyForRail(
  rail: PaymentRecordInput["rail"],
): "wechatPay" | "alipay" | "stripe" | null {
  if (rail === "wechat_pay" || rail === "wechat_papay") return "wechatPay";
  if (rail === "alipay" || rail === "alipay_cycle") return "alipay";
  if (rail === "stripe_checkout" || rail === "stripe") return "stripe";
  return null;
}

export function formatPaymentHistoryRows(input: {
  readonly records: ReadonlyArray<PaymentRecordInput>;
  readonly plans: ReadonlyArray<SubscriptionPlanInput>;
  readonly addonPacks: ReadonlyArray<AddonPackInput>;
}): ReadonlyArray<PaymentHistoryRowViewModel> {
  return input.records
    .filter((record) => PLAN_HISTORY_ORDER_TYPES.has(record.orderType))
    .map((record) => {
      const plan = input.plans.find((entry) => entry.code === record.itemCode);
      const pack = input.addonPacks.find((entry) => entry.code === record.itemCode);
      const billingCycleKey =
        record.orderType !== "pack" &&
        (record.billingCycle === "monthly" || record.billingCycle === "yearly")
          ? record.billingCycle
          : null;
      const itemName =
        plan?.displayName ?? pack?.displayName ?? (record.displayName?.trim() || record.itemCode);
      const statusKey =
        record.status === "refunded"
          ? "refundedStatus"
          : record.status === "refunding"
            ? "refundingStatus"
            : "paidStatus";
      return {
        id: record.id,
        dateLabel: formatZhDate(record.paidAt) ?? record.paidAt.slice(0, 10),
        itemName,
        billingCycleKey,
        amountLabel: formatMoneyMinor(record.amountMinor, record.currency),
        methodKey: methodKeyForRail(record.rail),
        status: record.status,
        statusKey,
      };
    });
}

function isRenewalDateAhead(input: {
  readonly dateLabel: string;
  readonly subscriptionPeriodEnd: string | null | undefined;
  readonly nowMs: number;
}): boolean {
  const todayZh = formatZhDate(new Date(input.nowMs).toISOString());
  if (!todayZh) return false;
  if (input.dateLabel < todayZh) return false;
  const endMs = input.subscriptionPeriodEnd ? Date.parse(input.subscriptionPeriodEnd) : Number.NaN;
  if (Number.isFinite(endMs) && endMs <= input.nowMs) {
    return false;
  }
  if (input.dateLabel === todayZh) {
    return Number.isFinite(endMs) && endMs > input.nowMs;
  }
  return true;
}

export function selectActiveRenewalReminder(input: {
  readonly notifications: ReadonlyArray<RenewalNoticeInput> | null | undefined;
  readonly subscription: SubscriptionRecordInput | null | undefined;
  readonly surface: "global";
  readonly nowMs?: number | undefined;
}): GlobalRenewalReminderViewModel | null;
export function selectActiveRenewalReminder(input: {
  readonly notifications: ReadonlyArray<RenewalNoticeInput> | null | undefined;
  readonly subscription: SubscriptionRecordInput | null | undefined;
  readonly surface: "plans";
  readonly nowMs?: number | undefined;
}): PlansRenewalReminderViewModel | null;
export function selectActiveRenewalReminder(input: {
  readonly notifications: ReadonlyArray<RenewalNoticeInput> | null | undefined;
  readonly subscription: SubscriptionRecordInput | null | undefined;
  readonly surface?: "global" | "plans" | undefined;
  readonly nowMs?: number | undefined;
}): GlobalRenewalReminderViewModel | PlansRenewalReminderViewModel | null {
  if (!input.notifications || input.notifications.length === 0) return null;
  if (!canCancelAutoRenew(input.subscription)) return null;
  const nowMs = input.nowMs ?? Date.now();
  const surface = input.surface ?? "global";

  for (const item of input.notifications) {
    if (
      item.noticeType !== "renewal_reminder_5d" &&
      item.noticeType !== "annual_heads_up_15d" &&
      item.noticeType !== "downgrade_resign_required"
    ) {
      continue;
    }
    if (item.readAt !== null) continue;
    if (item.subscriptionId !== null && item.subscriptionId !== input.subscription?.id) continue;

    const payloadDate =
      typeof item.payload.renewal_date_cst === "string"
        ? formatZhDate(item.payload.renewal_date_cst)
        : typeof item.payload.effective_at === "string"
          ? formatZhDate(item.payload.effective_at)
          : null;
    const bodyDateMatch = item.body.match(/\d{4}-\d{2}-\d{2}/);
    const dateLabel =
      payloadDate ?? bodyDateMatch?.[0] ?? formatZhDate(input.subscription?.currentPeriodEnd) ?? "";
    if (!dateLabel) continue;

    if (
      !isRenewalDateAhead({
        dateLabel,
        subscriptionPeriodEnd: input.subscription?.currentPeriodEnd,
        nowMs,
      })
    ) {
      continue;
    }

    if (item.noticeType === "downgrade_resign_required") {
      const planName =
        typeof item.payload.next_plan_display_name === "string" &&
        item.payload.next_plan_display_name.trim()
          ? item.payload.next_plan_display_name.trim()
          : typeof item.payload.next_plan_code === "string" && item.payload.next_plan_code.trim()
            ? item.payload.next_plan_code.trim()
            : (input.subscription?.nextPlanCode ?? "");
      const text = { key: "downgradeResignReminder" as const, date: dateLabel, planName };
      return surface === "global"
        ? { id: item.id, noticeType: item.noticeType, dateLabel, text }
        : { id: item.id, noticeType: item.noticeType, dateLabel, amountLabel: null, text };
    }

    if (surface === "global") {
      return {
        id: item.id,
        noticeType: item.noticeType,
        dateLabel,
        text: { key: "renewalReminderGlobal", date: dateLabel },
      };
    }

    const rawAmountMinor = item.payload.amount_minor;
    const amountMinor =
      typeof rawAmountMinor === "number"
        ? rawAmountMinor
        : typeof rawAmountMinor === "string"
          ? Number(rawAmountMinor)
          : Number.NaN;
    const currency: SubscriptionCurrency = item.payload.currency === "USD" ? "USD" : "CNY";
    const bodyAmountMatch = item.body.match(/[¥$][0-9,]+(?:\.[0-9]{1,2})?/);
    const amountLabel =
      Number.isFinite(amountMinor) && amountMinor > 0
        ? formatMoneyMinor(amountMinor, currency)
        : (bodyAmountMatch?.[0] ?? null);

    return {
      id: item.id,
      noticeType: item.noticeType,
      dateLabel,
      amountLabel,
      text: amountLabel
        ? { key: "renewalReminderOnPlans", date: dateLabel, amount: amountLabel }
        : { key: "renewalReminderGlobal", date: dateLabel },
    };
  }

  return null;
}
