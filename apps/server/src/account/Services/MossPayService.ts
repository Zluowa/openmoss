import type {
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
  MossPayPaymentHistory,
  MossPayQuota,
  MossPaySubscriptionCheckout,
  MossPayUpgradeSubscriptionInput,
} from "@moss/contracts";
import type { Effect } from "effect";
import { ServiceMap } from "effect";

import type { MossPayError } from "../mossPayGateway";

export interface MossPayAccountTier {
  readonly isFreeAccount: boolean;
  readonly accountLane: "cn" | "global" | "enterprise";
}

export interface MossPayServiceShape {
  readonly getCatalog: () => Effect.Effect<MossPayCatalog, MossPayError>;
  readonly getQuota: () => Effect.Effect<MossPayQuota, MossPayError>;
  readonly getAccountTier?: () => Effect.Effect<MossPayAccountTier, MossPayError>;
  readonly createOrder: (
    input: MossPayCreateOrderInput,
  ) => Effect.Effect<MossPayOrder, MossPayError>;
  readonly getOrder: (input: MossPayGetOrderInput) => Effect.Effect<MossPayOrder, MossPayError>;
  readonly closeOrder?: (
    input: MossPayCloseOrderInput,
  ) => Effect.Effect<MossPayCloseOrderResult, MossPayError>;
  readonly getSubscription?: () => Effect.Effect<MossPayCurrentSubscription, MossPayError>;
  readonly createSubscription?: (
    input: MossPayCreateSubscriptionInput,
  ) => Effect.Effect<MossPaySubscriptionCheckout, MossPayError>;
  readonly upgradeSubscription?: (
    input: MossPayUpgradeSubscriptionInput,
  ) => Effect.Effect<MossPayOrder, MossPayError>;
  readonly downgradeSubscription?: (
    input: MossPayDowngradeSubscriptionInput,
  ) => Effect.Effect<MossPayDowngradeSubscriptionResult, MossPayError>;
  readonly cancelSubscription?: (
    input: MossPayCancelSubscriptionInput,
  ) => Effect.Effect<MossPayCancelSubscriptionResult, MossPayError>;
  readonly getPaymentHistory?: () => Effect.Effect<MossPayPaymentHistory, MossPayError>;
  readonly dismissNotification?: (
    input: MossPayDismissNotificationInput,
  ) => Effect.Effect<MossPayDismissNotificationResult, MossPayError>;
}

export class MossPayService extends ServiceMap.Service<MossPayService, MossPayServiceShape>()(
  "moss/account/Services/MossPayService",
) {}
