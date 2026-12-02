import type {
  MossPayAddonPack,
  MossPayCatalog,
  MossPayMarket,
  MossPaySubscriptionPlan,
} from "@moss/contracts";
import {
  areSubscriptionPlansPurchasable,
  buildAddonPackCards,
  buildPlanCards,
  buildSubscriptionSummary,
  canPurchaseAddonPacks,
  closePaymentFlow,
  createInitialPaymentFlowState,
  formatZhDate,
  hasAnyAnnualPlan,
  openPaymentFlow,
  shouldRefreshOnAppResume,
  type PaymentFlowState,
  type PlanCardViewModel,
  type SubscriptionBillingCycle,
} from "@moss/shared/mossSubscriptionPlans";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Empty } from "~/components/ui/empty";
import { Tabs } from "~/components/ui/tabs";
import { isElectron } from "~/env";
import { DESKTOP_TOP_BAR_TRAFFIC_LIGHT_GUTTER_CLASS } from "~/hooks/useDesktopTopBarGutter";
import { ArrowLeftIcon } from "~/lib/icons";
import { cn, isMacNavigatorPlatform } from "~/lib/utils";
import { useTranslation } from "~/localization";

import { MossBackToAppButton } from "./MossAuthShell";
import {
  CancelAutoRenewControl,
  DowngradeConfirmDialog,
  PaymentHistoryDialog,
} from "./MossSubscriptionManagementControls";
import { MossSubscriptionPaymentDialog } from "./MossSubscriptionPaymentDialog";
import {
  serverMossPayPaymentHistoryQueryOptions,
  serverMossPaySubscriptionQueryOptions,
} from "./mossServerReactQuery";
import { subscriptionCopy, subscriptionText } from "./mossSubscriptionCopy";
import { useMossPayQuotaQuery } from "./useMossPayQuotaQuery";

function SubscriptionPlanCard({
  card,
  onSelect,
}: {
  readonly card: PlanCardViewModel;
  readonly onSelect: () => void;
}) {
  const { locale } = useTranslation();

  return (
    <article
      className={cn(
        "flex min-w-0 flex-col rounded-card border bg-background px-6 py-7",
        card.isCurrent ? "border-foreground/45" : "border-border/70",
      )}
      data-plan-code={card.code}
      data-testid={`moss-subscription-plan-${card.code}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          className="truncate text-[28px] leading-8 font-semibold tracking-[-0.03em]"
          data-translation-skip="true"
        >
          {card.name}
        </h2>
        {card.isCurrent ? (
          <Badge data-testid={`moss-subscription-current-${card.code}`} variant="default">
            {subscriptionCopy("currentPlan", locale)}
          </Badge>
        ) : card.isScheduledNext ? (
          <Badge data-testid={`moss-subscription-scheduled-${card.code}`} variant="outline">
            {subscriptionCopy("scheduledNext", locale)}
          </Badge>
        ) : card.monthlyOnlyBadge ? (
          <Badge variant="outline">{subscriptionCopy("monthly", locale)}</Badge>
        ) : null}
      </div>

      <div className="mt-3 min-h-7">
        {card.multipleLabel ? (
          <p
            className="text-lg font-medium text-muted-foreground tabular-nums"
            data-testid={`moss-subscription-multiple-${card.code}`}
          >
            {card.multipleLabel}
          </p>
        ) : null}
      </div>

      {card.actionKey ? (
        <Button
          className="mt-8 h-11 w-full"
          data-testid={`moss-subscription-action-${card.code}`}
          disabled={!card.canSelect}
          onClick={onSelect}
          shape="capsule"
          size="xl"
          type="button"
          variant={card.canSelect ? "default" : "secondary"}
        >
          {subscriptionCopy(card.actionKey, locale)}
        </Button>
      ) : (
        <div className="mt-8 h-11" />
      )}
    </article>
  );
}

const EMPTY_PLANS: ReadonlyArray<MossPaySubscriptionPlan> = [];
const EMPTY_PACKS: ReadonlyArray<MossPayAddonPack> = [];

export function MossSubscriptionPlansView({
  catalog,
  initialFocus = "plans",
  onBack,
}: {
  readonly catalog: MossPayCatalog;
  readonly initialFocus?: "plans" | "credits" | undefined;
  readonly onBack?: (() => void) | undefined;
}) {
  const { locale, t } = useTranslation();
  const queryClient = useQueryClient();
  const creditsRef = useRef<HTMLElement | null>(null);

  const [billingCycle, setBillingCycle] = useState<SubscriptionBillingCycle>("monthly");
  const [paymentFlow, setPaymentFlow] = useState<PaymentFlowState>(createInitialPaymentFlowState);
  const [downgradeTarget, setDowngradeTarget] = useState<PlanCardViewModel | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [cancelledEndIso, setCancelledEndIso] = useState<string | null>(null);

  const { accountIdentity, quota, quotaQuery } = useMossPayQuotaQuery();
  const subscriptionQuery = useQuery(
    serverMossPaySubscriptionQueryOptions({
      enabled: accountIdentity !== null,
      accountIdentity,
    }),
  );
  const historyQuery = useQuery(
    serverMossPayPaymentHistoryQueryOptions({
      enabled: accountIdentity !== null && historyOpen,
      accountIdentity,
    }),
  );

  const plans = catalog.subscriptionPlans ?? EMPTY_PLANS;
  const addonPacks = catalog.addonPacks ?? EMPTY_PACKS;
  const market: MossPayMarket = catalog.market ?? "cn";
  const subscription = subscriptionQuery.data?.subscription ?? null;
  const purchasable = areSubscriptionPlansPurchasable(catalog);
  const showCycleToggle = hasAnyAnnualPlan(plans);

  const summary = useMemo(
    () =>
      buildSubscriptionSummary({
        subscription,
        quota,
        plans,
      }),
    [plans, quota, subscription],
  );

  const cards = useMemo(
    () =>
      buildPlanCards({
        plans,
        currentPlanCode: summary.currentPlanCode,
        subscription,
        selectedCycle: billingCycle,
        purchasable,
      }),
    [billingCycle, plans, purchasable, subscription, summary.currentPlanCode],
  );

  const showAddonPacks = addonPacks.length > 0 && canPurchaseAddonPacks({ subscription, quota });
  const packCards = useMemo(
    () => (showAddonPacks ? buildAddonPackCards(addonPacks) : []),
    [addonPacks, showAddonPacks],
  );

  useEffect(() => {
    if (initialFocus !== "credits" || !showAddonPacks || !creditsRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      creditsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialFocus, showAddonPacks]);

  const shouldRefreshOnResume = shouldRefreshOnAppResume(paymentFlow);
  useEffect(() => {
    if (!shouldRefreshOnResume || accountIdentity === null) return;
    const refreshAccount = () => {
      void quotaQuery.refetch();
      void subscriptionQuery.refetch();
      void queryClient.invalidateQueries({ queryKey: ["server", "mossPay", "paymentHistory"] });
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshAccount();
      }
    };
    window.addEventListener("focus", refreshAccount);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("focus", refreshAccount);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [accountIdentity, queryClient, quotaQuery, shouldRefreshOnResume, subscriptionQuery]);

  const cancelledDate = formatZhDate(cancelledEndIso);
  const effectiveDateText = cancelledDate
    ? { key: "validUntil" as const, date: cancelledDate }
    : (summary.validUntilText ?? summary.renewalDateText);

  const handlePlanSelect = (card: PlanCardViewModel) => {
    if (!card.canSelect) return;
    if (card.action === "downgrade_next_period") {
      setDowngradeTarget(card);
      return;
    }
    setPaymentFlow((prev) =>
      openPaymentFlow(prev, {
        kind: "plan",
        planCode: card.code,
        billingCycle: card.effectiveBillingCycle,
      }),
    );
  };

  return (
    <main
      className="flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-background text-foreground"
      data-testid="moss-subscription-plans-page"
    >
      <header
        className={cn(
          "drag-region relative z-10 flex h-11 shrink-0 items-center justify-between border-b border-border/55 bg-background pr-36 pl-2",
          isElectron && isMacNavigatorPlatform() && DESKTOP_TOP_BAR_TRAFFIC_LIGHT_GUTTER_CLASS,
        )}
      >
        {onBack ? (
          <Button
            data-testid="moss-membership-back"
            onClick={onBack}
            size="default"
            type="button"
            variant="ghost"
          >
            <ArrowLeftIcon aria-hidden="true" className="size-4" />
            {t("mossPay.membership.back")}
          </Button>
        ) : (
          <MossBackToAppButton data-testid="moss-membership-back">
            {t("mossPay.membership.back")}
          </MossBackToAppButton>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto" data-testid="moss-membership-scroll">
        <div className="mx-auto w-full max-w-[1280px] px-4 pt-10 pb-20 sm:px-8">
          <div className="flex flex-col items-center gap-4">
            <h1 className="text-center text-[28px] leading-9 font-semibold tracking-[-0.035em]">
              {subscriptionCopy("plansTitle", locale)}
            </h1>

            {showCycleToggle ? (
              <Tabs
                ariaLabel={subscriptionCopy("plansTitle", locale)}
                onSelect={setBillingCycle}
                selected={billingCycle}
                semantics="radio"
                tabs={[
                  {
                    id: "monthly",
                    label: subscriptionCopy("monthly", locale),
                    dataAttributes: { "data-testid": "moss-subscription-cycle-monthly" },
                  },
                  {
                    id: "yearly",
                    label: subscriptionCopy("yearly", locale),
                    dataAttributes: { "data-testid": "moss-subscription-cycle-yearly" },
                  },
                ]}
                testId="moss-subscription-cycle-tabs"
                variant="segmented"
              />
            ) : null}

            {!purchasable ? (
              <p
                className="text-center text-ui-sm text-muted-foreground"
                data-testid="moss-subscription-not-purchasable"
                role="status"
              >
                {subscriptionCopy("plansNotPurchasable", locale)}
              </p>
            ) : null}
          </div>

          {summary.hasActivePlan || accountIdentity !== null ? (
            <section
              className="mt-7 flex flex-wrap items-center justify-between gap-4 rounded-card border border-border/70 bg-background px-5 py-4"
              data-testid="moss-subscription-summary"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
                {summary.currentPlanName ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold text-foreground">
                      {summary.currentPlanName}
                    </span>
                    {summary.billingCycleKey ? (
                      <Badge variant="outline">
                        {subscriptionCopy(summary.billingCycleKey, locale)}
                      </Badge>
                    ) : null}
                    {summary.nextPlanText ? (
                      <Badge data-testid="moss-subscription-next-plan" variant="outline">
                        {subscriptionText(summary.nextPlanText, locale)}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}

                {summary.usagePercentText ? (
                  <div className="flex items-center gap-2.5" data-testid="moss-subscription-usage">
                    <div
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={summary.usagePercent ?? 0}
                      className="h-1.5 w-24 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                    >
                      <div
                        className="h-full rounded-full bg-foreground"
                        style={{ width: `${summary.usagePercent ?? 0}%` }}
                      />
                    </div>
                    <span className="text-ui-sm text-muted-foreground tabular-nums">
                      {subscriptionText(summary.usagePercentText, locale)}
                    </span>
                  </div>
                ) : null}

                {effectiveDateText ? (
                  <span
                    className="text-ui-sm text-muted-foreground tabular-nums"
                    data-testid="moss-subscription-renewal-date"
                  >
                    {subscriptionText(effectiveDateText, locale)}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <CancelAutoRenewControl
                  cancelledEndIso={cancelledEndIso}
                  onCancelled={(result) => {
                    setCancelledEndIso(
                      result.currentPeriodEnd ?? subscription?.currentPeriodEnd ?? null,
                    );
                  }}
                  showValidUntil={false}
                  subscription={subscription}
                />
                {accountIdentity !== null ? (
                  <Button
                    data-testid="moss-subscription-payment-history-open"
                    onClick={() => setHistoryOpen(true)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {subscriptionCopy("paymentHistoryTitle", locale)}
                  </Button>
                ) : null}
              </div>

              {summary.requiresResign ? (
                <p
                  className="w-full text-ui-xs text-muted-foreground"
                  data-testid="moss-subscription-resign-notice"
                >
                  {subscriptionCopy("downgradeAlipayResignNotice", locale)}
                </p>
              ) : null}
            </section>
          ) : null}

          <section className="mt-7" data-testid="moss-subscription-plans-grid">
            {cards.length > 0 ? (
              <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 xl:gap-5">
                {cards.map((card) => (
                  <SubscriptionPlanCard
                    card={card}
                    key={card.code}
                    onSelect={() => handlePlanSelect(card)}
                  />
                ))}
              </div>
            ) : (
              <Empty role="status">{t("mossPay.membership.noPlans")}</Empty>
            )}
          </section>

          {showAddonPacks ? (
            <section
              className="mt-12 scroll-mt-8 border-t border-border/60 pt-8"
              data-testid="moss-subscription-addon-packs"
              id="moss-credit-packs"
              ref={creditsRef}
            >
              <h2 className="text-lg font-semibold tracking-tight">
                {subscriptionCopy("addonPacksTitle", locale)}
              </h2>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {packCards.map((pack) => (
                  <article
                    className="flex flex-col rounded-card border border-border/70 bg-background p-5"
                    data-testid={`moss-subscription-pack-${pack.code}`}
                    key={pack.code}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-baseline gap-2">
                        <h3 className="truncate text-base font-semibold">{pack.name}</h3>
                        {pack.multipleLabel ? (
                          <span className="text-ui-sm font-medium text-muted-foreground tabular-nums">
                            {pack.multipleLabel}
                          </span>
                        ) : null}
                      </div>
                      <Badge variant="outline">
                        {subscriptionCopy(pack.neverExpiresKey, locale)}
                      </Badge>
                    </div>
                    <Button
                      className="mt-5 w-full"
                      data-testid={`moss-subscription-buy-pack-${pack.code}`}
                      disabled={!purchasable}
                      onClick={() =>
                        setPaymentFlow((prev) =>
                          openPaymentFlow(prev, { kind: "pack", packCode: pack.code }),
                        )
                      }
                      shape="capsule"
                      size="default"
                      type="button"
                      variant="outline"
                    >
                      {t("mossPay.catalog.buy")}
                    </Button>
                  </article>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <MossSubscriptionPaymentDialog
        accountIdentity={accountIdentity}
        addonPacks={addonPacks}
        currentPlanCode={summary.currentPlanCode}
        flowState={paymentFlow}
        market={market}
        onFlowStateChange={setPaymentFlow}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setPaymentFlow((prev) => closePaymentFlow(prev));
          }
        }}
        onPaid={() => {
          setCancelledEndIso(null);
          void quotaQuery.refetch();
          void subscriptionQuery.refetch();
        }}
        open={paymentFlow.open}
        plans={plans}
        subscription={subscription}
        target={paymentFlow.target}
      />

      <DowngradeConfirmDialog
        currentPeriodEnd={subscription?.currentPeriodEnd ?? quota?.periodEnd}
        onConfirmed={() => {
          void subscriptionQuery.refetch();
        }}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDowngradeTarget(null);
        }}
        open={downgradeTarget !== null}
        subscription={subscription}
        targetPlanCode={downgradeTarget?.code ?? null}
        targetPlanName={downgradeTarget?.name ?? null}
      />

      <PaymentHistoryDialog
        addonPacks={addonPacks}
        error={historyQuery.isError}
        loading={historyQuery.isPending && !historyQuery.data}
        onOpenChange={setHistoryOpen}
        onRetry={() => void historyQuery.refetch()}
        open={historyOpen}
        plans={plans}
        records={historyQuery.data?.records ?? []}
        retrying={historyQuery.isFetching}
      />
    </main>
  );
}
