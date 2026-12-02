import type {
  MossPayAddonPack,
  MossPayCancelSubscriptionResult,
  MossPayDowngradeSubscriptionResult,
  MossPayPaymentRecord,
  MossPaySubscription,
  MossPaySubscriptionPlan,
} from "@moss/contracts";
import {
  buildDowngradeConfirmation,
  canCancelAutoRenew,
  formatPaymentHistoryRows,
  formatZhDate,
  interpretCancelSubscriptionResult,
  mapPaymentErrorToCopyKey,
} from "@moss/shared/mossSubscriptionPlans";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Alert, AlertDescription } from "~/components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Empty } from "~/components/ui/empty";
import { Skeleton } from "~/components/ui/skeleton";
import { CircleAlertIcon } from "~/lib/icons";
import { useTranslation } from "~/localization";

import {
  serverMossPayCancelSubscriptionMutationOptions,
  serverMossPayDowngradeSubscriptionMutationOptions,
} from "./mossServerReactQuery";
import { subscriptionCopy, subscriptionText } from "./mossSubscriptionCopy";

function resolveReasonCopyKey(
  fallbackKey: Parameters<typeof subscriptionCopy>[0],
  reason: string | null | undefined,
) {
  if (!reason) return fallbackKey;
  const mapped = mapPaymentErrorToCopyKey(reason);
  return mapped === "errorGeneric" ? fallbackKey : mapped;
}

export function CancelAutoRenewControl({
  subscription,
  cancelledEndIso,
  showValidUntil = true,
  onCancelled,
}: {
  readonly subscription: MossPaySubscription | null | undefined;
  readonly cancelledEndIso?: string | null | undefined;
  readonly showValidUntil?: boolean | undefined;
  readonly onCancelled?: (result: MossPayCancelSubscriptionResult) => void;
}) {
  const { locale } = useTranslation();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [localCancelledEndIso, setLocalCancelledEndIso] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancelMutation = useMutation(
    serverMossPayCancelSubscriptionMutationOptions({ queryClient }),
  );

  const effectiveCancelledEndIso = cancelledEndIso ?? localCancelledEndIso;
  const cancellable = canCancelAutoRenew(subscription) && effectiveCancelledEndIso === null;
  const validUntilDate = formatZhDate(
    effectiveCancelledEndIso ??
      (subscription?.status === "cancelled" ? subscription.currentPeriodEnd : null),
  );
  const validUntil = validUntilDate
    ? subscriptionText({ key: "validUntil", date: validUntilDate }, locale)
    : null;

  if (!cancellable) {
    if (!showValidUntil || !validUntil) return null;
    return (
      <span
        className="text-ui-sm text-muted-foreground tabular-nums"
        data-testid="moss-subscription-valid-until"
      >
        {validUntil}
      </span>
    );
  }

  const confirmValidUntilDate = formatZhDate(subscription?.currentPeriodEnd);
  const confirmValidUntil = confirmValidUntilDate
    ? subscriptionText({ key: "validUntil", date: confirmValidUntilDate }, locale)
    : null;

  return (
    <>
      <Button
        data-testid="moss-subscription-cancel-auto-renew"
        onClick={() => {
          setCancelError(null);
          setConfirmOpen(true);
        }}
        size="sm"
        type="button"
        variant="outline"
      >
        {subscriptionCopy("cancelAutoRenew", locale)}
      </Button>
      <AlertDialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setCancelError(null);
          setConfirmOpen(nextOpen);
        }}
        open={confirmOpen}
      >
        <AlertDialogPopup
          bottomStickOnMobile={false}
          data-testid="moss-subscription-cancel-confirm"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {subscriptionCopy("cancelAutoRenewConfirmTitle", locale)}
            </AlertDialogTitle>
            {confirmValidUntil ? (
              <AlertDialogDescription>{confirmValidUntil}</AlertDialogDescription>
            ) : null}
          </AlertDialogHeader>
          {cancelError ? (
            <Alert
              className="mx-6 mb-2"
              data-testid="moss-subscription-cancel-error"
              variant="error"
            >
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{cancelError}</AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogClose
              render={
                <Button
                  disabled={cancelMutation.isPending}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {subscriptionCopy("keepAutoRenewAction", locale)}
                </Button>
              }
            />
            <Button
              data-testid="moss-subscription-cancel-confirm-submit"
              disabled={cancelMutation.isPending || !subscription}
              onClick={() => {
                if (!subscription) return;
                setCancelError(null);
                cancelMutation.mutate(
                  { subscriptionId: subscription.id },
                  {
                    onSuccess: (result) => {
                      const outcome = interpretCancelSubscriptionResult(result, null);
                      if (outcome.ok) {
                        const endIso = result.currentPeriodEnd ?? subscription.currentPeriodEnd;
                        setLocalCancelledEndIso(endIso);
                        setCancelError(null);
                        setConfirmOpen(false);
                        onCancelled?.(result);
                        return;
                      }
                      const key = resolveReasonCopyKey(outcome.errorKey, outcome.serverReason);
                      setCancelError(subscriptionCopy(key, locale));
                    },
                    onError: (error) => {
                      const outcome = interpretCancelSubscriptionResult(null, error);
                      setCancelError(
                        subscriptionCopy(
                          outcome.ok ? "cancelAutoRenewNotApplied" : outcome.errorKey,
                          locale,
                        ),
                      );
                    },
                  },
                );
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              {subscriptionCopy("cancelAutoRenewConfirmAction", locale)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

export function DowngradeConfirmDialog({
  open,
  targetPlanCode,
  targetPlanName,
  subscription,
  currentPeriodEnd,
  onOpenChange,
  onConfirmed,
}: {
  readonly open: boolean;
  readonly targetPlanCode: string | null;
  readonly targetPlanName: string | null;
  readonly subscription: MossPaySubscription | null | undefined;
  readonly currentPeriodEnd: string | null | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirmed?: (result: MossPayDowngradeSubscriptionResult) => void;
}) {
  const { locale } = useTranslation();
  const queryClient = useQueryClient();
  const [downgradeError, setDowngradeError] = useState<string | null>(null);
  const downgradeMutation = useMutation(
    serverMossPayDowngradeSubscriptionMutationOptions({ queryClient }),
  );

  if (!open || !targetPlanName || !targetPlanCode) return null;

  const copy = buildDowngradeConfirmation({
    targetPlanName,
    currentPeriodEnd,
    rail: subscription?.rail ?? null,
  });

  const handleConfirm = () => {
    if (!subscription || !canCancelAutoRenew(subscription)) {
      setDowngradeError(subscriptionCopy("errorDowngradeRequiresAutoRenew", locale));
      return;
    }
    setDowngradeError(null);
    downgradeMutation.mutate(
      { subscriptionId: subscription.id, nextPlanCode: targetPlanCode },
      {
        onSuccess: (result) => {
          if (result.applied) {
            setDowngradeError(null);
            onConfirmed?.(result);
            onOpenChange(false);
            return;
          }
          const key = resolveReasonCopyKey("errorPaymentRefused", result.reason);
          setDowngradeError(subscriptionCopy(key, locale));
        },
        onError: (error) => {
          setDowngradeError(subscriptionCopy(mapPaymentErrorToCopyKey(error), locale));
        },
      },
    );
  };

  return (
    <AlertDialog
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setDowngradeError(null);
        onOpenChange(nextOpen);
      }}
      open={open}
    >
      <AlertDialogPopup
        bottomStickOnMobile={false}
        data-testid="moss-subscription-downgrade-confirm"
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{subscriptionText(copy.titleText, locale)}</AlertDialogTitle>
          <AlertDialogDescription>
            {subscriptionText(copy.effectiveText, locale)}
          </AlertDialogDescription>
          {copy.alipayResignNoticeKey ? (
            <AlertDialogDescription>
              {subscriptionCopy(copy.alipayResignNoticeKey, locale)}
            </AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        {downgradeError ? (
          <Alert
            className="mx-6 mb-2"
            data-testid="moss-subscription-downgrade-error"
            variant="error"
          >
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{downgradeError}</AlertDescription>
          </Alert>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogClose
            render={
              <Button
                disabled={downgradeMutation.isPending}
                size="sm"
                type="button"
                variant="outline"
              >
                {subscriptionCopy(copy.cancelKey, locale)}
              </Button>
            }
          />
          <Button
            data-testid="moss-subscription-downgrade-confirm-submit"
            disabled={downgradeMutation.isPending || !subscription}
            onClick={handleConfirm}
            size="sm"
            type="button"
          >
            {subscriptionCopy(copy.confirmKey, locale)}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function PaymentHistoryDialog({
  open,
  onOpenChange,
  records,
  plans,
  addonPacks,
  loading,
  error = false,
  retrying = false,
  onRetry,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly records: ReadonlyArray<MossPayPaymentRecord>;
  readonly plans: ReadonlyArray<MossPaySubscriptionPlan>;
  readonly addonPacks: ReadonlyArray<MossPayAddonPack>;
  readonly loading: boolean;
  readonly error?: boolean | undefined;
  readonly retrying?: boolean | undefined;
  readonly onRetry?: (() => void) | undefined;
}) {
  const { locale } = useTranslation();
  const rows = formatPaymentHistoryRows({
    records,
    plans,
    addonPacks,
  });

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogPopup
        bottomStickOnMobile={false}
        className="max-w-[560px]"
        data-testid="moss-subscription-payment-history-dialog"
      >
        <DialogHeader>
          <DialogTitle>{subscriptionCopy("paymentHistoryTitle", locale)}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {loading ? (
            <div className="space-y-3 py-2">
              <Skeleton className="h-10 w-full rounded-control" />
              <Skeleton className="h-10 w-full rounded-control" />
            </div>
          ) : error ? (
            <div
              className="flex flex-wrap items-center justify-between gap-3 py-6"
              data-testid="moss-payment-history-error"
              role="alert"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />
                <p className="text-ui-sm text-foreground">
                  {subscriptionCopy("paymentHistoryError", locale)}
                </p>
              </div>
              {onRetry ? (
                <Button
                  data-testid="moss-payment-history-retry"
                  disabled={retrying}
                  onClick={onRetry}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {subscriptionCopy("retry", locale)}
                </Button>
              ) : null}
            </div>
          ) : rows.length === 0 ? (
            <Empty className="py-10" role="status">
              {subscriptionCopy("paymentHistoryEmpty", locale)}
            </Empty>
          ) : (
            <div
              className="divide-y divide-border/70"
              data-testid="moss-subscription-payment-history-list"
            >
              {rows.map((row) => {
                const itemLabel = row.billingCycleKey
                  ? subscriptionText(
                      {
                        key: "planWithCycle",
                        planName: row.itemName,
                        cycleKey: row.billingCycleKey,
                      },
                      locale,
                    )
                  : row.itemName;
                const methodLabel = row.methodKey ? subscriptionCopy(row.methodKey, locale) : "-";
                return (
                  <div
                    className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto_auto] items-center gap-3 py-2.5 text-ui-sm"
                    data-testid={`moss-payment-history-row-${row.id}`}
                    key={row.id}
                  >
                    <span className="text-muted-foreground tabular-nums">{row.dateLabel}</span>
                    <span className="truncate font-medium text-foreground">{itemLabel}</span>
                    <span className="text-right font-medium text-foreground tabular-nums">
                      {row.amountLabel}
                    </span>
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="text-muted-foreground">{methodLabel}</span>
                      {row.status === "refunded" || row.status === "refunding" ? (
                        <Badge variant="outline">{subscriptionCopy(row.statusKey, locale)}</Badge>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
