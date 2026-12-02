import type {
  MossPayAddonPack,
  MossPayMarket,
  MossPayOrder,
  MossPaySubscription,
  MossPaySubscriptionCheckout,
  MossPaySubscriptionPlan,
} from "@moss/contracts";
import {
  buildPaymentStepModel,
  closePaymentFlow,
  createInitialPaymentFlowState,
  getActivePollingCheckout,
  getPaymentFlowStatusCopyKey,
  openPaymentFlow,
  receivePaymentFlowCheckout,
  receivePaymentFlowCreateError,
  receivePaymentFlowOrderPoll,
  receivePaymentFlowPollError,
  receivePaymentFlowPreviousAlreadyPaid,
  receivePaymentFlowSubscriptionPoll,
  resolvePaymentStepDisplayPrice,
  restorePreviousUnpaidCheckout,
  selectPaymentFlowMethod,
  togglePaymentFlowAutoRenew,
  type PaymentFlowCheckoutRef,
  type PaymentFlowState,
  type PaymentStepTarget,
  type SubscriptionPayRail,
} from "@moss/shared/mossSubscriptionPlans";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Skeleton } from "~/components/ui/skeleton";
import { CircleAlertIcon, CircleCheckIcon, RotateCcwIcon } from "~/lib/icons";
import { openExternalLink } from "~/lib/linkChips";
import { useTranslation } from "~/localization";

import { MossAutoRenewAgreementDialog } from "./MossAutoRenewAgreementDialog";
import { QrCode } from "./MossPayPanel";
import {
  mossServerQueryKeys,
  serverMossPayCloseOrderMutationOptions,
  serverMossPayCreateOrderMutationOptions,
  serverMossPayCreateSubscriptionMutationOptions,
  serverMossPayOrderQueryOptions,
  serverMossPaySubscriptionQueryOptions,
  serverMossPayUpgradeSubscriptionMutationOptions,
} from "./mossServerReactQuery";
import { subscriptionCopy, subscriptionText } from "./mossSubscriptionCopy";

function resolveTargetDisplayName(
  target: PaymentStepTarget | null,
  plans: ReadonlyArray<MossPaySubscriptionPlan>,
  addonPacks: ReadonlyArray<MossPayAddonPack>,
): string {
  if (!target) return "";
  if (target.kind === "plan") {
    return plans.find((entry) => entry.code === target.planCode)?.displayName ?? target.planCode;
  }
  return addonPacks.find((entry) => entry.code === target.packCode)?.displayName ?? target.packCode;
}

function targetKey(target: PaymentStepTarget | null): string {
  if (!target) return "";
  return target.kind === "plan"
    ? `plan:${target.planCode}:${target.billingCycle}`
    : `pack:${target.packCode}`;
}

function toOrderCheckoutRef(
  order: MossPayOrder,
  fallbackOrderType: "plan" | "plan_upgrade" | "pack",
): PaymentFlowCheckoutRef {
  const orderType =
    order.orderType === "plan_upgrade" || order.orderType === "pack" || order.orderType === "plan"
      ? order.orderType
      : fallbackOrderType;
  return {
    kind: "order",
    outTradeNo: order.outTradeNo,
    orderType,
    amountMinor: order.amountMinor,
    currency: order.currency,
    codeUrl: order.codeUrl,
    checkoutUrl: order.checkoutUrl,
    status: order.status,
    applied: order.applied,
    refundStatus: order.refundStatus,
    errorCode: order.errorCode,
    reason: order.reason,
    refundReviewRequired: order.refundReviewRequired,
  };
}

function toSubscriptionCheckoutRef(checkout: MossPaySubscriptionCheckout): PaymentFlowCheckoutRef {
  return {
    kind: "subscription",
    subscriptionId: checkout.subscriptionId,
    outTradeNo: checkout.outTradeNo,
    amountMinor: checkout.amountMinor,
    currency: checkout.currency,
    codeUrl: checkout.codeUrl,
    status: checkout.status,
  };
}

export function MossSubscriptionPaymentDialog({
  open,
  target,
  plans,
  addonPacks,
  market,
  currentPlanCode,
  subscription,
  accountIdentity,
  flowState: controlledFlowState,
  onFlowStateChange,
  onOpenChange,
  onPaid,
}: {
  readonly open: boolean;
  readonly target: PaymentStepTarget | null;
  readonly plans: ReadonlyArray<MossPaySubscriptionPlan>;
  readonly addonPacks: ReadonlyArray<MossPayAddonPack>;
  readonly market: MossPayMarket;
  readonly currentPlanCode?: string | null | undefined;
  readonly subscription?: MossPaySubscription | null | undefined;
  readonly accountIdentity?: string | null | undefined;
  readonly flowState?: PaymentFlowState | undefined;
  readonly onFlowStateChange?:
    | ((updater: (prev: PaymentFlowState) => PaymentFlowState) => void)
    | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPaid?: () => void;
}) {
  const { locale } = useTranslation();
  const queryClient = useQueryClient();
  const autoRenewId = useId();
  const [agreementOpen, setAgreementOpen] = useState(false);

  const [internalFlowState, setInternalFlowState] = useState<PaymentFlowState>(() =>
    open && target
      ? openPaymentFlow(createInitialPaymentFlowState(), target)
      : createInitialPaymentFlowState(),
  );
  const isControlled = controlledFlowState !== undefined && onFlowStateChange !== undefined;
  const flow = isControlled ? controlledFlowState : internalFlowState;
  const updateFlow = useCallback(
    (updater: (prev: PaymentFlowState) => PaymentFlowState) => {
      if (isControlled) {
        onFlowStateChange(updater);
      } else {
        setInternalFlowState(updater);
      }
    },
    [isControlled, onFlowStateChange],
  );

  const requestSeqRef = useRef(0);
  const subscriptionPollBaselineRef = useRef<number>(0);
  const lastOrderDataUpdatedAtRef = useRef<number>(0);
  const lastOrderErrorUpdatedAtRef = useRef<number>(0);
  const lastSubErrorUpdatedAtRef = useRef<number>(0);
  const settledNotifiedRef = useRef(false);
  const refundInvalidatedRef = useRef(false);

  const effectiveTarget = flow.target ?? target;
  const model = effectiveTarget
    ? buildPaymentStepModel({
        target: effectiveTarget,
        plans,
        addonPacks,
        market,
        currentPlanCode,
        subscription,
      })
    : null;

  const createOrder = useMutation(serverMossPayCreateOrderMutationOptions({ queryClient }));
  const closeOrder = useMutation(serverMossPayCloseOrderMutationOptions());
  const createSubscription = useMutation(
    serverMossPayCreateSubscriptionMutationOptions({ queryClient }),
  );
  const upgradeSubscription = useMutation(
    serverMossPayUpgradeSubscriptionMutationOptions({ queryClient }),
  );

  const currentKey = targetKey(target);
  const previousSyncRef = useRef<string>(`${open}:${currentKey}`);
  useEffect(() => {
    const nextSync = `${open}:${currentKey}`;
    if (nextSync === previousSyncRef.current) return;
    previousSyncRef.current = nextSync;
    requestSeqRef.current += 1;
    settledNotifiedRef.current = false;
    refundInvalidatedRef.current = false;
    if (!open) {
      setAgreementOpen(false);
    }
    if (!isControlled) {
      if (open && target) {
        setInternalFlowState((prev) => openPaymentFlow(prev, target));
      } else {
        setInternalFlowState((prev) => closePaymentFlow(prev));
      }
    }
  }, [currentKey, isControlled, open, target]);

  const activePollingCheckout = getActivePollingCheckout(flow);
  const pollingOrderNo =
    activePollingCheckout?.kind === "order" ? activePollingCheckout.outTradeNo : null;
  const pollingSubActive = activePollingCheckout?.kind === "subscription";

  const orderQuery = useQuery(
    serverMossPayOrderQueryOptions(pollingOrderNo, { enabled: pollingOrderNo !== null }),
  );
  const currentSubQuery = useQuery(
    serverMossPaySubscriptionQueryOptions({
      enabled: pollingSubActive,
      accountIdentity,
      refetchInterval: pollingSubActive ? 3_000 : false,
    }),
  );

  useEffect(() => {
    if (!pollingOrderNo || !orderQuery.data) return;
    if (orderQuery.dataUpdatedAt === lastOrderDataUpdatedAtRef.current) return;
    lastOrderDataUpdatedAtRef.current = orderQuery.dataUpdatedAt;
    const data = orderQuery.data;
    updateFlow((prev) => receivePaymentFlowOrderPoll(prev, data));
  }, [orderQuery.data, orderQuery.dataUpdatedAt, pollingOrderNo, updateFlow]);

  useEffect(() => {
    if (!pollingOrderNo || !orderQuery.error) return;
    if (orderQuery.errorUpdatedAt === lastOrderErrorUpdatedAtRef.current) return;
    lastOrderErrorUpdatedAtRef.current = orderQuery.errorUpdatedAt;
    const error = orderQuery.error;
    updateFlow((prev) => receivePaymentFlowPollError(prev, error));
  }, [orderQuery.error, orderQuery.errorUpdatedAt, pollingOrderNo, updateFlow]);

  useEffect(() => {
    if (!pollingSubActive || currentSubQuery.isFetching) return;
    if (currentSubQuery.dataUpdatedAt <= subscriptionPollBaselineRef.current) return;
    subscriptionPollBaselineRef.current = currentSubQuery.dataUpdatedAt;
    const currentSubscription = currentSubQuery.data?.subscription ?? null;
    updateFlow((prev) => receivePaymentFlowSubscriptionPoll(prev, currentSubscription));
  }, [
    currentSubQuery.data,
    currentSubQuery.dataUpdatedAt,
    currentSubQuery.isFetching,
    pollingSubActive,
    updateFlow,
  ]);

  useEffect(() => {
    if (!pollingSubActive || !currentSubQuery.error) return;
    if (currentSubQuery.errorUpdatedAt === lastSubErrorUpdatedAtRef.current) return;
    lastSubErrorUpdatedAtRef.current = currentSubQuery.errorUpdatedAt;
    const error = currentSubQuery.error;
    updateFlow((prev) => receivePaymentFlowPollError(prev, error));
  }, [currentSubQuery.error, currentSubQuery.errorUpdatedAt, pollingSubActive, updateFlow]);

  const invalidateAfterSettlement = useCallback(() => {
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ["server", "mossPay", "quota"] }),
      queryClient.invalidateQueries({ queryKey: ["server", "mossPay", "subscription"] }),
      queryClient.invalidateQueries({ queryKey: ["server", "mossPay", "paymentHistory"] }),
      queryClient.invalidateQueries({ queryKey: mossServerQueryKeys.mossPayCatalog() }),
    ]);
  }, [queryClient]);

  const settledPaid =
    flow.phase === "paid" ||
    flow.phase === "previous_paid" ||
    flow.backgroundSettledPhase === "paid";
  const settledRefund =
    flow.phase === "refunded" ||
    flow.phase === "refund_pending" ||
    flow.backgroundSettledPhase === "refunded" ||
    flow.backgroundSettledPhase === "refund_pending";

  useEffect(() => {
    if (settledPaid && !settledNotifiedRef.current) {
      settledNotifiedRef.current = true;
      invalidateAfterSettlement();
      onPaid?.();
      return;
    }
    if (settledRefund && !refundInvalidatedRef.current) {
      refundInvalidatedRef.current = true;
      invalidateAfterSettlement();
    }
  }, [invalidateAfterSettlement, onPaid, settledPaid, settledRefund]);

  if (!open || !effectiveTarget || !model) return null;

  const startCheckout = async (rail: SubscriptionPayRail) => {
    const seq = ++requestSeqRef.current;
    settledNotifiedRef.current = false;
    refundInvalidatedRef.current = false;
    const selection = selectPaymentFlowMethod(flow, {
      rail,
      planChangeAction: model.planChangeAction,
      autoRenewEligible: model.autoRenewEligible,
    });
    updateFlow(() => selection.state);

    let closeOutTradeNo: string | undefined;
    const previous = selection.command.closePrevious;
    if (previous) {
      closeOutTradeNo = previous.outTradeNo;
      try {
        const closed = await closeOrder.mutateAsync({ outTradeNo: closeOutTradeNo });
        if (requestSeqRef.current !== seq) return;
        if (closed.alreadyPaid) {
          updateFlow((prev) => receivePaymentFlowPreviousAlreadyPaid(prev, previous));
          return;
        }
        if (!closed.closed && !closed.alreadyClosed) {
          updateFlow((prev) => restorePreviousUnpaidCheckout(prev, previous));
          return;
        }
      } catch {
        if (requestSeqRef.current !== seq) return;
        updateFlow((prev) => restorePreviousUnpaidCheckout(prev, previous));
        return;
      }
    }

    const route = selection.command.route;
    const startedAt = Date.now();
    try {
      if (route.kind === "plan_upgrade") {
        const created = await upgradeSubscription.mutateAsync({
          planCode: route.planCode,
          billingCycle: route.billingCycle,
          autoRenew: route.autoRenew,
          rail: route.rail,
          ...(closeOutTradeNo ? { closeOutTradeNo } : {}),
        });
        if (requestSeqRef.current !== seq) return;
        lastOrderDataUpdatedAtRef.current = 0;
        lastOrderErrorUpdatedAtRef.current = 0;
        updateFlow((prev) =>
          receivePaymentFlowCheckout(prev, toOrderCheckoutRef(created, "plan_upgrade"), startedAt),
        );
        return;
      }
      if (route.kind === "subscription") {
        const created = await createSubscription.mutateAsync({
          planCode: route.planCode,
          billingCycle: route.billingCycle,
          rail: route.rail,
          ...(closeOutTradeNo ? { closeOutTradeNo } : {}),
        });
        if (requestSeqRef.current !== seq) return;
        subscriptionPollBaselineRef.current = Math.max(Date.now(), currentSubQuery.dataUpdatedAt);
        lastSubErrorUpdatedAtRef.current = 0;
        updateFlow((prev) =>
          receivePaymentFlowCheckout(prev, toSubscriptionCheckoutRef(created), startedAt),
        );
        return;
      }
      const created = await createOrder.mutateAsync({
        orderType: route.orderType,
        itemCode: route.itemCode,
        billingCycle: route.billingCycle,
        rail: route.rail,
        ...(closeOutTradeNo ? { closeOutTradeNo } : {}),
      });
      if (requestSeqRef.current !== seq) return;
      lastOrderDataUpdatedAtRef.current = 0;
      lastOrderErrorUpdatedAtRef.current = 0;
      updateFlow((prev) =>
        receivePaymentFlowCheckout(prev, toOrderCheckoutRef(created, route.orderType), startedAt),
      );
    } catch (error) {
      if (requestSeqRef.current !== seq) return;
      updateFlow((prev) => receivePaymentFlowCreateError(prev, error));
    }
  };

  const displayPrice = resolvePaymentStepDisplayPrice(model, flow.activeCheckout);
  const qrCodeUrl = flow.activeCheckout?.codeUrl ?? null;
  const hostedCheckoutUrl =
    flow.activeCheckout?.kind === "order" ? flow.activeCheckout.checkoutUrl : null;
  const selectedMethod =
    model.paymentMethods.find((method) => method.id === flow.selectedRail) ?? null;
  const phase = flow.phase;
  const settledPlanName =
    phase === "previous_paid"
      ? resolveTargetDisplayName(flow.settledTarget, plans, addonPacks)
      : "";
  const statusLabel =
    phase === "previous_paid" && settledPlanName
      ? subscriptionText({ key: "previousPlanNowActive", planName: settledPlanName }, locale)
      : phase === "refused" && flow.errorKey
        ? subscriptionCopy(flow.errorKey, locale)
        : subscriptionCopy(getPaymentFlowStatusCopyKey(phase), locale);
  const waitingNotice =
    phase === "waiting" && flow.errorKey === "errorClosePreviousOrderFailed"
      ? subscriptionCopy(flow.errorKey, locale)
      : null;

  return (
    <>
      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            requestSeqRef.current += 1;
            setAgreementOpen(false);
            updateFlow((prev) => closePaymentFlow(prev));
          }
          onOpenChange(nextOpen);
        }}
        open={open}
      >
        <DialogPopup
          bottomStickOnMobile={false}
          className="max-w-[420px] gap-0"
          data-testid="moss-subscription-payment-dialog"
        >
          <DialogHeader className="items-center px-10 pt-6 pb-3 text-center">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <DialogTitle className="text-base">{model.itemTitle}</DialogTitle>
              <Badge variant="outline">{subscriptionCopy(model.billingCycleKey, locale)}</Badge>
              {model.effectiveTimingKey ? (
                <Badge variant="info">{subscriptionCopy(model.effectiveTimingKey, locale)}</Badge>
              ) : null}
            </div>
            <div className="mt-2 flex items-baseline justify-center gap-1.5">
              <span
                className="text-[32px] leading-9 font-semibold tracking-tight tabular-nums text-foreground"
                data-price-source={displayPrice.fromServerOrder ? "order" : "catalog"}
                data-testid="moss-subscription-payment-price"
              >
                {displayPrice.formatted}
              </span>
              {model.taxExclusiveKey ? (
                <span className="text-ui-xs text-muted-foreground">
                  {subscriptionCopy(model.taxExclusiveKey, locale)}
                </span>
              ) : null}
            </div>
          </DialogHeader>

          <DialogPanel className="flex flex-col items-center gap-4 px-6 pt-2 pb-6">
            {model.autoRenewEligible ? (
              <div className="flex w-full items-center justify-between gap-3 rounded-control border border-border/70 px-3.5 py-2.5">
                <label
                  className="flex cursor-pointer items-center gap-2.5 text-ui text-foreground"
                  htmlFor={autoRenewId}
                >
                  <Checkbox
                    checked={flow.autoRenewChecked}
                    data-testid="moss-subscription-auto-renew-checkbox"
                    id={autoRenewId}
                    onCheckedChange={(checked) => {
                      requestSeqRef.current += 1;
                      updateFlow((prev) =>
                        togglePaymentFlowAutoRenew(prev, checked, model.autoRenewEligible),
                      );
                    }}
                  />
                  <span>{subscriptionCopy(model.autoRenewKey, locale)}</span>
                </label>
                <Button
                  className="h-auto shrink-0 p-0 text-ui-xs"
                  data-testid="moss-subscription-agreement-link"
                  onClick={() => setAgreementOpen(true)}
                  size="xs"
                  type="button"
                  variant="link"
                >
                  {subscriptionCopy(model.agreementKey, locale)}
                </Button>
              </div>
            ) : null}

            <div
              className="grid w-full gap-2"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, model.paymentMethods.length)}, minmax(0, 1fr))`,
              }}
            >
              {model.paymentMethods.map((method) => {
                const active = flow.selectedRail === method.id;
                return (
                  <Button
                    data-testid={`moss-subscription-pay-method-${method.id}`}
                    disabled={phase === "creating" || phase === "paid" || phase === "previous_paid"}
                    key={method.id}
                    onClick={() => void startCheckout(method.id)}
                    size="default"
                    type="button"
                    variant={active ? "default" : "outline"}
                  >
                    {subscriptionCopy(method.labelKey, locale)}
                  </Button>
                );
              })}
            </div>

            <div
              className="flex w-full flex-col items-center gap-3 pt-1"
              data-payment-state={phase}
              data-testid="moss-subscription-payment-state"
            >
              {phase === "creating" ? (
                <>
                  <Skeleton className="size-[220px] rounded-card" />
                  <p className="text-ui-sm text-muted-foreground" role="status">
                    {statusLabel}
                  </p>
                </>
              ) : phase === "waiting" ? (
                <>
                  {waitingNotice ? (
                    <p
                      className="text-center text-ui-xs text-warning"
                      data-testid="moss-subscription-close-failed-notice"
                      role="status"
                    >
                      {waitingNotice}
                    </p>
                  ) : null}
                  {selectedMethod?.kind === "hosted" || hostedCheckoutUrl ? (
                    <>
                      <Button
                        className="w-full"
                        data-testid="moss-subscription-open-hosted-checkout"
                        disabled={!hostedCheckoutUrl}
                        onClick={() => {
                          if (hostedCheckoutUrl) void openExternalLink(hostedCheckoutUrl);
                        }}
                        shape="capsule"
                        type="button"
                      >
                        {subscriptionCopy("openHostedCheckout", locale)}
                      </Button>
                      <p className="text-ui-sm text-muted-foreground" role="status">
                        {statusLabel}
                      </p>
                    </>
                  ) : (
                    <>
                      {qrCodeUrl ? (
                        <div data-testid="moss-subscription-qr">
                          <QrCode size={220} value={qrCodeUrl} />
                        </div>
                      ) : (
                        <Skeleton className="size-[220px] rounded-card" />
                      )}
                      <p className="text-ui-sm text-muted-foreground" role="status">
                        {statusLabel}
                      </p>
                    </>
                  )}
                </>
              ) : phase === "paid" || phase === "previous_paid" ? (
                <div className="flex flex-col items-center gap-3 py-4" role="status">
                  <CircleCheckIcon aria-hidden="true" className="size-8 text-success" />
                  <p className="text-ui-lg font-medium text-foreground">{statusLabel}</p>
                  <Button
                    onClick={() => onOpenChange(false)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {subscriptionCopy("close", locale)}
                  </Button>
                </div>
              ) : phase === "refunded" || phase === "refund_pending" ? (
                <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
                  <CircleAlertIcon aria-hidden="true" className="size-7 text-warning" />
                  <p className="text-ui font-medium text-foreground">{statusLabel}</p>
                  <Button
                    onClick={() => onOpenChange(false)}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {subscriptionCopy("close", locale)}
                  </Button>
                </div>
              ) : phase === "expired" || phase === "refused" ? (
                <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
                  <CircleAlertIcon aria-hidden="true" className="size-7 text-destructive" />
                  <p className="text-ui font-medium text-foreground">{statusLabel}</p>
                  {flow.selectedRail ? (
                    <Button
                      data-testid="moss-subscription-retry-qr"
                      onClick={() => void startCheckout(flow.selectedRail!)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      <RotateCcwIcon aria-hidden="true" className="size-3.5" />
                      {subscriptionCopy("retryPayment", locale)}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <p className="py-2 text-ui-sm text-muted-foreground">{statusLabel}</p>
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>

      <MossAutoRenewAgreementDialog onOpenChange={setAgreementOpen} open={agreementOpen} />
    </>
  );
}
