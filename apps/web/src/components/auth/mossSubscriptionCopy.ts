import {
  MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE,
  MOSS_AUTO_RENEW_AGREEMENT_SECTIONS,
  type AutoRenewAgreementSectionId,
  type MossSubscriptionCopyKey,
  type MossSubscriptionTextDescriptor,
} from "@moss/shared/mossSubscriptionPlans";
import { msg } from "gt-react";

import { m } from "~/i18n/catalog";
import type { MossLocaleCode } from "~/uiLocale";

const SUBSCRIPTION_COPY_MESSAGES: Readonly<Record<MossSubscriptionCopyKey, string>> = {
  plansTitle: msg("Plans"),
  monthly: msg("Monthly"),
  yearly: msg("Annual"),
  once: msg("One-time"),
  currentPlan: msg("Current plan"),
  subscribe: msg("Subscribe"),
  upgradeNow: msg("Upgrade now"),
  downgradeNextPeriod: msg("Downgrade next period"),
  scheduledNext: msg("Scheduled for next period"),
  effectiveNow: msg("Effective immediately"),
  effectiveNextPeriod: msg("Next billing period"),
  autoRenew: msg("Auto-renew"),
  autoRenewAgreement: msg("Auto-renewal agreement"),
  cancelAutoRenew: msg("Cancel auto-renew"),
  cancelAutoRenewConfirmTitle: msg("Cancel auto-renew?"),
  cancelAutoRenewConfirmAction: msg("Confirm cancel"),
  keepAutoRenewAction: msg("Keep"),
  cancelAutoRenewNotApplied: msg("Could not cancel auto-renew. Please try again."),
  addonPacksTitle: msg("Add-on packs"),
  neverExpires: msg("Never expires"),
  paymentHistoryTitle: msg("Payment history"),
  paymentHistoryEmpty: msg("No payment records"),
  paymentHistoryError: msg("Could not load payment history."),
  paymentStepTitle: msg("Payment"),
  wechatPay: msg("WeChat Pay"),
  alipay: msg("Alipay"),
  stripe: msg("Stripe"),
  taxExclusive: msg("Plus tax"),
  plansNotPurchasable: msg("Plans are not available for purchase in this region yet."),
  statusIdle: msg("Select payment method"),
  statusCreating: msg("Preparing payment"),
  statusWaiting: msg("Waiting for payment"),
  statusPaid: msg("Payment complete"),
  statusRefunded: msg("Order could not be applied and has been automatically refunded."),
  statusRefundPending: msg("Order could not be applied; automatic refund is in progress."),
  statusExpired: msg("QR code expired"),
  statusRefused: msg("Payment request was refused."),
  retryPayment: msg("Try again"),
  close: msg("Close"),
  dismiss: msg("Dismiss"),
  paidStatus: msg("Paid"),
  refundingStatus: msg("Refunding"),
  refundedStatus: msg("Refunded"),
  downgradeConfirmAction: msg("Confirm downgrade"),
  downgradeEffectiveNextPeriod: msg("Takes effect next billing period"),
  downgradeAlipayResignNotice: msg(
    "Alipay auto-renewal amounts are fixed. Your current agreement will end after this period with no charge, and you can re-subscribe to the new plan.",
  ),
  cancel: msg("Cancel"),
  retry: msg("Retry"),
  openHostedCheckout: msg("Continue to payment"),
  saveQrImage: msg("Save image"),
  qrImageSaved: msg("Image saved to gallery"),
  qrImageSaveFailed: msg("Could not save image. Please try again."),
  errorPaymentRefused: msg("Payment request was refused."),
  errorUpgradeNotHigher: msg("Choose a higher plan to upgrade."),
  errorDowngradeNotLower: msg("Choose a lower plan to downgrade."),
  errorDowngradeRequiresAutoRenew: msg(
    "Downgrading for the next period is only available while auto-renew is on.",
  ),
  errorNoActiveSubscription: msg("No active subscription was found for this account."),
  errorAutoRenewMonthlyOnly: msg("Auto-renew is only available for monthly plans."),
  errorAlipayCapExceeded: msg("This amount exceeds Alipay auto-renewal limits."),
  errorSubscriptionExists: msg("You already have an active subscription."),
  errorPaymentUnavailable: msg("This payment method is currently unavailable."),
  errorActionUnavailable: msg("This action is currently unavailable."),
  errorClosePreviousOrderFailed: msg(
    "Could not close the previous order. Continue with your existing order below.",
  ),
  errorCheckoutExpired: msg("This payment session has expired. Please start again."),
  errorServiceUnavailable: msg(
    "The payment service is temporarily unavailable. Try again shortly.",
  ),
  errorUnauthorized: msg("Please sign in again to continue."),
  errorGeneric: msg("Payment request could not be completed. Please try again."),
};

export function subscriptionCopy(key: MossSubscriptionCopyKey, locale: MossLocaleCode): string {
  return m(SUBSCRIPTION_COPY_MESSAGES[key], { $locale: locale });
}

export function subscriptionText(
  descriptor: MossSubscriptionTextDescriptor,
  locale: MossLocaleCode,
): string {
  switch (descriptor.key) {
    case "usageUsed":
      return m(msg("Used {percent}%", { $locale: locale, percent: descriptor.percent }));
    case "renewalDate":
      return m(msg("Renews {date}", { $locale: locale, date: descriptor.date }));
    case "validUntil":
      return m(msg("Valid until {date}", { $locale: locale, date: descriptor.date }));
    case "nextPeriodPlan":
      return m(msg("Next period: {planName}", { $locale: locale, planName: descriptor.planName }));
    case "downgradeConfirmTitle":
      return m(
        msg("Switch to {planName} next period", {
          $locale: locale,
          planName: descriptor.planName,
        }),
      );
    case "downgradeEffectiveAfterDate":
      return m(
        msg("Current plan stays active until {date}; switches next period", {
          $locale: locale,
          date: descriptor.date,
        }),
      );
    case "downgradeEffectiveNextPeriod":
      return subscriptionCopy("downgradeEffectiveNextPeriod", locale);
    case "renewalReminderGlobal":
      return m(msg("Auto-renews on {date}", { $locale: locale, date: descriptor.date }));
    case "renewalReminderOnPlans":
      return m(
        msg("Renews on {date} · {amount}", {
          $locale: locale,
          date: descriptor.date,
          amount: descriptor.amount,
        }),
      );
    case "downgradeResignReminder":
      return m(
        msg("Current period ends on {date}; please re-subscribe to {planName}", {
          $locale: locale,
          date: descriptor.date,
          planName: descriptor.planName,
        }),
      );
    case "planWithCycle": {
      const cycle = subscriptionCopy(descriptor.cycleKey, locale);
      return m(
        msg("{planName} ({cycle})", {
          $locale: locale,
          planName: descriptor.planName,
          cycle,
        }),
      );
    }
    case "previousPlanNowActive":
      return m(
        msg("{planName} is now active", {
          $locale: locale,
          planName: descriptor.planName,
        }),
      );
  }
}

interface AgreementSectionContent {
  readonly heading: string;
  readonly intro: string | null;
  readonly items: ReadonlyArray<string>;
}

const AGREEMENT_TITLE = msg("Moss Auto-Renewal Service Agreement");
const AGREEMENT_PROVIDER = msg('Service Provider: 提市科技（上海）有限公司 ("we" or "us")');

const AGREEMENT_SECTION_MESSAGES: Readonly<
  Record<AutoRenewAgreementSectionId, AgreementSectionContent>
> = {
  whatItIs: {
    heading: msg("1. What this is"),
    intro: msg(
      'When you purchase a Moss plan and actively check "Auto-renew", you agree to this agreement. The checkbox is unchecked by default. If left unchecked, you will not be charged again when your plan expires.',
    ),
    items: [],
  },
  amountAndTiming: {
    heading: msg("2. How much and when we charge"),
    intro: null,
    items: [
      msg(
        "Each charge is the monthly price of the plan shown on the payment page when you subscribe.",
      ),
      msg(
        "Billing begins one day before each monthly period ends; once payment succeeds, the next month's usage becomes available immediately.",
      ),
      msg(
        "Charges use the same payment method you chose when subscribing: WeChat Pay, Alipay, or bank card.",
      ),
      msg(
        "If we change pricing, we will notify you in advance; if you disagree, you may cancel anytime and the month you already paid for is unaffected.",
      ),
    ],
  },
  preDebitNotice: {
    heading: msg("3. Reminder before billing"),
    intro: msg(
      "Five days before each charge, we will remind you inside Moss, and phone-registered accounts will also receive an SMS. WeChat Pay or Alipay may also send separate billing notifications.",
    ),
    items: [],
  },
  usageAccounting: {
    heading: msg("4. How usage is counted"),
    intro: null,
    items: [
      msg("Each month's usage runs from the moment payment succeeds until the next billing date."),
      msg("Unused usage from the current month does not roll over to the next month."),
      msg(
        "Separately purchased add-on packs are unaffected, and unused add-on usage never expires.",
      ),
    ],
  },
  failedDebit: {
    heading: msg("5. If a charge fails"),
    intro: msg(
      "After a failed charge, we will retry once per day for the next three days. If payment still fails after three days, auto-renewal stops and the plan expires. You can re-subscribe anytime afterward.",
    ),
    items: [],
  },
  howToCancel: {
    heading: msg("6. How to cancel"),
    intro: msg(
      "You can cancel anytime. After canceling, you will not be charged again and the month already paid for remains usable until the end of the period. Any of the following methods works:",
    ),
    items: [
      msg("In Moss: Settings → Plans → Cancel auto-renew."),
      msg(
        "In WeChat: Me → Services → Wallet → Bills → find Moss → Manage auto-debit → Turn off auto-debit.",
      ),
      msg(
        "In Alipay: Me → Settings → Payment Settings → Password-free / Auto-debit → Moss → Close service.",
      ),
      msg("For bank card payments, cancel in Moss Settings."),
    ],
  },
  refunds: {
    heading: msg("7. Refunds"),
    intro: msg(
      "Successfully charged monthly fees are non-refundable. If we overcharge you due to an error on our side, we will refund the amount to your original payment method.",
    ),
    items: [],
  },
  contact: {
    heading: msg("8. Contact us"),
    intro: msg("If you have questions about billing, please call 13162097636 (9:00 to 17:00)."),
    items: [],
  },
};

export interface AutoRenewAgreementDocument {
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

export function getAutoRenewAgreementDocument(
  locale: MossLocaleCode,
  effectiveDate: string | null = MOSS_AUTO_RENEW_AGREEMENT_EFFECTIVE_DATE,
): AutoRenewAgreementDocument {
  const trimmedDate = effectiveDate?.trim() || null;
  return {
    title: m(AGREEMENT_TITLE, { $locale: locale }),
    updatedLine: trimmedDate
      ? m(msg("Effective date: {date}", { $locale: locale, date: trimmedDate }))
      : null,
    providerLine: m(AGREEMENT_PROVIDER, { $locale: locale }),
    sections: MOSS_AUTO_RENEW_AGREEMENT_SECTIONS.map((spec) => {
      const content = AGREEMENT_SECTION_MESSAGES[spec.id];
      return {
        id: spec.id,
        heading: m(content.heading, { $locale: locale }),
        intro: content.intro ? m(content.intro, { $locale: locale }) : null,
        items: content.items.map((item) => m(item, { $locale: locale })),
      };
    }),
  };
}
