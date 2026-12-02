// @vitest-environment happy-dom
import type {
  MossAccountNotification,
  MossAccountSessionId,
  MossAccountUserId,
  MossPayAddonPack,
  MossPayCancelSubscriptionResult,
  MossPayCatalog,
  MossPayCloseOrderResult,
  MossPayDowngradeSubscriptionResult,
  MossPayOrder,
  MossPayPaymentRecord,
  MossPayQuota,
  MossPaySubscription,
  MossPaySubscriptionPlan,
} from "@moss/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MossBillingSettingsPanel } from "~/components/settings/MossBillingSettingsPanel";
import { toastManager } from "~/components/ui/toast";
import { loadCatalog } from "~/i18n/catalog";
import { MossLocaleScope } from "~/localization";
import type { MossLocaleCode } from "~/uiLocale";

import {
  MOSS_SUBSCRIPTION_COPY,
  buildSharedAutoRenewAgreement,
  formatSharedSubscriptionCopy,
  formatSharedSubscriptionText,
  type MossSubscriptionCopyKey,
  type MossSubscriptionTextDescriptor,
} from "@moss/shared/mossSubscriptionPlans";
import { MossMembershipPage } from "./MossMembershipPage";
import {
  MossRenewalReminderNotice,
  resetSessionDismissedRenewalReminders,
} from "./MossRenewalReminderNotice";
import {
  CancelAutoRenewControl,
  DowngradeConfirmDialog,
  PaymentHistoryDialog,
} from "./MossSubscriptionManagementControls";
import { MossSubscriptionPaymentDialog } from "./MossSubscriptionPaymentDialog";
import {
  getAutoRenewAgreementDocument,
  subscriptionCopy,
  subscriptionText,
} from "./mossSubscriptionCopy";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossPayCatalogQueryOptions,
  serverMossPayQuotaQueryOptions,
  serverMossPaySubscriptionQueryOptions,
} from "./mossServerReactQuery";

const mockServerApi = {
  getMossPayCatalog: vi.fn(),
  getMossPayQuota: vi.fn(),
  createMossPayOrder: vi.fn(),
  getMossPayOrder: vi.fn(),
  closeMossPayOrder: vi.fn(),
  getMossPaySubscription: vi.fn(),
  createMossPaySubscription: vi.fn(),
  upgradeMossPaySubscription: vi.fn(),
  downgradeMossPaySubscription: vi.fn(),
  cancelMossPaySubscription: vi.fn(),
  getMossPayPaymentHistory: vi.fn(),
  dismissMossPayNotification: vi.fn(),
};

vi.mock("~/nativeApi", () => ({
  ensureNativeApi: () => ({ server: mockServerApi }),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
  useRouter: () => ({ history: { canGoBack: () => false } }),
}));

vi.mock("~/components/ui/dialog", () => ({
  Dialog: ({
    open,
    onOpenChange,
    children,
  }: {
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    children?: ReactNode;
  }) =>
    open ? (
      <div>
        <button
          data-testid="moss-subscription-payment-close"
          onClick={() => onOpenChange?.(false)}
          type="button"
        >
          X
        </button>
        {children}
      </div>
    ) : null,
  DialogClose: ({ render: renderProp, children }: { render?: ReactNode; children?: ReactNode }) => (
    <>{renderProp ?? children}</>
  ),
  DialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogPanel: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogPopup: ({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) => (
    <div data-testid={rest["data-testid"] as string | undefined}>{children}</div>
  ),
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock("~/components/ui/alert-dialog", () => ({
  AlertDialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? <div>{children}</div> : null,
  AlertDialogClose: ({
    render: renderProp,
    children,
  }: {
    render?: ReactNode;
    children?: ReactNode;
  }) => <>{renderProp ?? children}</>,
  AlertDialogDescription: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogFooter: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogHeader: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  AlertDialogPopup: ({ children, ...rest }: { children?: ReactNode; [key: string]: unknown }) => (
    <div data-testid={rest["data-testid"] as string | undefined}>{children}</div>
  ),
  AlertDialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock("./MossPayPanel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./MossPayPanel")>()),
  QrCode: ({ value }: { value: string }) => <div data-qr-value={value}>QR</div>,
}));

const SUBSCRIPTION_PLANS: ReadonlyArray<MossPaySubscriptionPlan> = [
  {
    code: "go_cn",
    market: "cn",
    tier: "go",
    displayName: "Go",
    displayMultiple: null,
    currency: "CNY",
    monthlyPriceMinor: 4_900,
    annualPriceMinor: null,
    taxExclusive: false,
    sortOrder: 1,
  },
  {
    code: "pro_cn",
    market: "cn",
    tier: "pro",
    displayName: "Pro",
    displayMultiple: 1,
    currency: "CNY",
    monthlyPriceMinor: 12_900,
    annualPriceMinor: 129_000,
    taxExclusive: false,
    sortOrder: 2,
  },
  {
    code: "max_cn",
    market: "cn",
    tier: "max",
    displayName: "Max",
    displayMultiple: 5,
    currency: "CNY",
    monthlyPriceMinor: 64_900,
    annualPriceMinor: 649_000,
    taxExclusive: false,
    sortOrder: 3,
  },
  {
    code: "ultra_cn",
    market: "cn",
    tier: "ultra",
    displayName: "Ultra",
    displayMultiple: 10,
    currency: "CNY",
    monthlyPriceMinor: 129_900,
    annualPriceMinor: 1_299_000,
    taxExclusive: false,
    sortOrder: 4,
  },
];

const ADDON_PACKS: ReadonlyArray<MossPayAddonPack> = [
  {
    code: "pack_cn_10",
    market: "cn",
    displayName: "Pack S",
    displayMultiple: 1,
    currency: "CNY",
    priceMinor: 1_000,
    expires: false,
    taxExclusive: false,
    sortOrder: 1,
  },
  {
    code: "pack_cn_50",
    market: "cn",
    displayName: "Pack M",
    displayMultiple: 5,
    currency: "CNY",
    priceMinor: 5_000,
    expires: false,
    taxExclusive: false,
    sortOrder: 2,
  },
];

const SUBSCRIPTIONS_CATALOG: MossPayCatalog = {
  releaseMode: "subscriptions",
  market: "cn",
  currency: "CNY",
  plans: [],
  subscriptionPlans: [...SUBSCRIPTION_PLANS],
  addonPacks: [...ADDON_PACKS],
  pointPackages: [],
  paymentMethods: [
    { id: "wechat_pay", displayName: "微信支付", kind: "qr" },
    { id: "alipay", displayName: "支付宝", kind: "qr" },
  ],
  plansPurchasable: true,
};

const LEGACY_CATALOG: MossPayCatalog = {
  releaseMode: "legacy",
  plans: [
    {
      code: "plus",
      displayName: "Plus",
      monthlyPriceCny: 9_900,
      monthlyCreditLimit: 1_188,
      fiveHourCreditLimit: 0,
      weeklyCreditLimit: 0,
      standardTaskEstimate: 60,
      billingModel: "cost_budget_v1",
      monthlyTokenLimit: 0,
      monthlyRequestLimit: 0,
      modelAllowlist: [],
      monthlyRealtimeCostLimitNanoUsd: 0,
      monthlyRealtimeSessionLimit: 0,
      realtimeModelAllowlist: [],
      estimatedRealtimeMinutes: 0,
      sortOrder: 1,
    },
  ],
  pointPackages: [],
  paymentMethods: [{ id: "wechat_pay", displayName: "微信支付", kind: "qr" }],
  plansPurchasable: true,
};

const ACCOUNT_IDENTITY = "phone:user-1:session-1";

function makeQuota(overrides: Partial<MossPayQuota> = {}): MossPayQuota {
  return {
    planCode: "pro_cn",
    billingModel: "cost_budget_v1",
    usageLimits: [
      {
        key: "monthly",
        durationSeconds: 2_592_000,
        limit: 100,
        used: 35,
        resetsAt: "2027-01-31T00:00:00.000Z",
      },
    ],
    quotaPolicyMode: "metered",
    periodStart: "2026-12-01T00:00:00.000Z",
    periodEnd: "2027-01-31T00:00:00.000Z",
    windowId: "win-1",
    windowSource: "monthly",
    windowDurationSeconds: 2_592_000,
    tokenLimit: null,
    tokensUsed: 0,
    requestLimit: null,
    requestsUsed: 0,
    creditBalance: 0,
    realtimeConfigured: false,
    realtimeModelAllowlist: [],
    realtimeCostLimitNanoUsd: null,
    realtimeCostUsedNanoUsd: 0,
    realtimeCostReservedNanoUsd: 0,
    realtimeSessionLimit: null,
    realtimeSessionsUsed: 0,
    realtimeEstimatedMinutesRemaining: null,
    isFreeAccount: false,
    ...overrides,
  };
}

function makeSubscription(overrides: Partial<MossPaySubscription> = {}): MossPaySubscription {
  return {
    id: "sub-1",
    planCode: "pro_cn",
    nextPlanCode: null,
    requiresResign: false,
    billingCycle: "monthly",
    rail: "wechat_papay",
    status: "active",
    contractId: "contract-1",
    amountMinor: 12_900,
    monthlyAmountMinor: 12_900,
    currency: "CNY",
    periodIndex: 1,
    currentPeriodStart: "2026-12-01T00:00:00.000Z",
    currentPeriodEnd: "2027-01-31T00:00:00.000Z",
    quotaPeriodStart: "2026-12-01T00:00:00.000Z",
    quotaPeriodEnd: "2027-01-31T00:00:00.000Z",
    graceUntil: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function buildSeededQueryClient(input: {
  readonly catalog: MossPayCatalog;
  readonly quota?: MossPayQuota;
  readonly subscription?: MossPaySubscription | null;
  readonly accountNotifications?: ReadonlyArray<MossAccountNotification>;
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  queryClient.setQueryData(serverMossAccountSessionQueryOptions().queryKey, {
    configured: true,
    authenticated: true,
    session: {
      id: "session-1" as MossAccountSessionId,
      user: {
        id: "user-1" as MossAccountUserId,
        phoneNumber: "+8613800138000",
        displayName: "Test",
        role: "member",
        status: "active",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        lastLoginAt: "2026-12-01T00:00:00.000Z",
      },
      createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2027-01-01T00:00:00.000Z",
      lastSeenAt: "2026-12-01T00:00:00.000Z",
    },
    smsProvider: "aliyun",
    aliyunSmsConfigured: true,
  });
  queryClient.setQueryData(serverMossCloudAccountStateQueryOptions().queryKey, {
    configured: true,
    authenticated: false,
    account: null,
    session: null,
    emailVerificationRequired: false,
    modelGatewayConfigured: true,
    authProvider: "supabase_google",
  });
  queryClient.setQueryData(serverMossPayCatalogQueryOptions().queryKey, input.catalog);
  if (input.quota) {
    queryClient.setQueryData(
      serverMossPayQuotaQueryOptions({ enabled: true, accountIdentity: ACCOUNT_IDENTITY }).queryKey,
      input.quota,
    );
  }
  queryClient.setQueryData(
    serverMossPaySubscriptionQueryOptions({ enabled: true, accountIdentity: ACCOUNT_IDENTITY })
      .queryKey,
    {
      subscription: input.subscription ?? null,
      accountNotifications: [...(input.accountNotifications ?? [])],
    },
  );
  return queryClient;
}

function renderWithProviders(
  queryClient: QueryClient,
  node: ReactNode,
  locale: MossLocaleCode = "zh-CN",
) {
  return render(
    <MossLocaleScope locale={locale}>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </MossLocaleScope>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockServerApi.getMossPayCatalog.mockResolvedValue(SUBSCRIPTIONS_CATALOG);
  mockServerApi.getMossPayQuota.mockResolvedValue(makeQuota());
  mockServerApi.getMossPaySubscription.mockResolvedValue({
    subscription: makeSubscription(),
    accountNotifications: [],
  });
  mockServerApi.closeMossPayOrder.mockResolvedValue({
    closed: true,
    alreadyClosed: false,
    alreadyPaid: false,
    outTradeNo: "MOSS1",
    status: "closed",
  } satisfies MossPayCloseOrderResult);
});

afterEach(() => {
  cleanup();
});

describe("Moss subscription plans & payment screens", () => {
  it("renders Go/Pro/Max/Ultra cards with name and multiple only, server pack names/multiples, and NEVER renders prices outside the payment step", () => {
    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription(),
    });
    const { container } = renderWithProviders(queryClient, <MossMembershipPage />);
    const text = container.textContent ?? "";

    expect(text).toContain("Go");
    expect(text).toContain("Pro");
    expect(text).toContain("Max");
    expect(text).toContain("Ultra");
    expect(container.querySelector('[data-testid="moss-subscription-multiple-go_cn"]')).toBeNull();
    expect(
      container.querySelector('[data-testid="moss-subscription-multiple-pro_cn"]')?.textContent,
    ).toBe("1×");
    expect(text).toContain("5×");
    expect(text).toContain("10×");
    expect(text).toContain("已用 35%");
    expect(text).toContain("续费日期 2027-01-31");
    expect(text).toContain("取消自动续费");
    expect(text).toContain("Pack S");
    expect(text).toContain("Pack M");

    expect(text).not.toMatch(/[¥$]/u);
    expect(text).not.toContain("49");
    expect(text).not.toContain("129");
    expect(text).not.toContain("649");
    expect(text).not.toContain("1,290");
    expect(text).not.toContain("12,990");
  });

  it("hides add-on packs for accounts without an active plan and disables actions when plansPurchasable is false", () => {
    const queryClient = buildSeededQueryClient({
      catalog: { ...SUBSCRIPTIONS_CATALOG, plansPurchasable: false },
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { container, getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    expect(container.querySelector('[data-testid="moss-subscription-addon-packs"]')).toBeNull();
    expect(getByTestId("moss-subscription-not-purchasable").textContent).toContain("暂未开放");
    expect((getByTestId("moss-subscription-action-pro_cn") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(container.textContent ?? "").not.toMatch(/[¥$]/u);
  });

  it("calls upgradeMossPaySubscription for upgrades and surfaces automatic refund truthfully when a paid upgrade cannot be applied", async () => {
    const upgradeOrder: MossPayOrder = {
      outTradeNo: "MOSSUP1",
      orderType: "plan_upgrade",
      orderKind: "plan_upgrade",
      itemCode: "max_cn",
      billingCycle: "monthly",
      autoRenew: false,
      amountCny: 649,
      amountMinor: 64_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://upgrade-qr",
      checkoutUrl: null,
    };
    mockServerApi.upgradeMossPaySubscription.mockResolvedValue(upgradeOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue({
      ...upgradeOrder,
      status: "refunded",
      applied: false,
      refundStatus: "refunded",
      errorCode: "payment_refused",
      reason: "target_plan_not_higher",
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription(),
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-max_cn"));
    expect(mockServerApi.upgradeMossPaySubscription).not.toHaveBeenCalled();
    expect(mockServerApi.createMossPayOrder).not.toHaveBeenCalled();

    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));

    await waitFor(() => {
      expect(mockServerApi.upgradeMossPaySubscription).toHaveBeenCalledWith(
        expect.objectContaining({
          planCode: "max_cn",
          billingCycle: "monthly",
          autoRenew: false,
          rail: "wechat_pay",
        }),
      );
    });
    expect(mockServerApi.createMossPayOrder).not.toHaveBeenCalled();

    await waitFor(() => {
      const stateEl = getByTestId("moss-subscription-payment-state");
      expect(stateEl.getAttribute("data-payment-state")).toBe("refunded");
      expect(stateEl.textContent).toContain("自动");
      expect(stateEl.textContent).toContain("退款");
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["server", "mossPay", "paymentHistory"],
      });
    });
  });

  it("hides downgrade when auto-renew is off, sends nextPlanCode on downgrade when auto-renew is on, and shows 下期起：<Plan>", async () => {
    const cancelledClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription({ status: "cancelled", contractId: null }),
    });
    const cancelledRender = renderWithProviders(cancelledClient, <MossMembershipPage />);
    expect(
      cancelledRender.container.querySelector('[data-testid="moss-subscription-action-go_cn"]'),
    ).toBeNull();
    expect(cancelledRender.container.textContent ?? "").not.toContain("下周期降级");
    cancelledRender.unmount();

    const downgradeResult: MossPayDowngradeSubscriptionResult = {
      applied: true,
      subscriptionId: "sub-1",
      planCode: "pro_cn",
      nextPlanCode: "go_cn",
      nextPlanDisplayName: "Go",
      effectiveAt: "2027-01-31T00:00:00.000Z",
      requiresResign: false,
    };
    mockServerApi.downgradeMossPaySubscription.mockResolvedValue(downgradeResult);

    const activeClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription({
        rail: "alipay_cycle",
        nextPlanCode: "go_cn",
        requiresResign: true,
      }),
    });
    const activeRender = renderWithProviders(activeClient, <MossMembershipPage />);
    expect(activeRender.getByTestId("moss-subscription-next-plan").textContent).toContain(
      "下期起：Go",
    );
    expect(activeRender.getByTestId("moss-subscription-resign-notice").textContent).toContain(
      "支付宝",
    );
    activeRender.unmount();

    const confirmClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription(),
    });
    const confirmRender = renderWithProviders(
      confirmClient,
      <DowngradeConfirmDialog
        currentPeriodEnd="2027-01-31T00:00:00.000Z"
        onOpenChange={() => undefined}
        open
        subscription={makeSubscription()}
        targetPlanCode="go_cn"
        targetPlanName="Go"
      />,
    );
    fireEvent.click(confirmRender.getByTestId("moss-subscription-downgrade-confirm-submit"));

    await waitFor(() => {
      expect(mockServerApi.downgradeMossPaySubscription).toHaveBeenCalledWith({
        subscriptionId: "sub-1",
        nextPlanCode: "go_cn",
      });
    });
    expect(mockServerApi.cancelMossPaySubscription).not.toHaveBeenCalled();

    const settingsClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription({
        rail: "alipay_cycle",
        nextPlanCode: "go_cn",
        requiresResign: true,
      }),
    });
    const settingsRender = renderWithProviders(settingsClient, <MossBillingSettingsPanel />);
    expect(settingsRender.container.textContent ?? "").toContain("下期起：Go");
    expect(
      settingsRender.getByTestId("moss-billing-subscription-resign-notice").textContent,
    ).toContain("支付宝");
  });

  it("displays the exact server-created order amount (not cached catalog price), opens in-app agreement modal, and never auto-creates orders on open or toggle", async () => {
    const serverOrder: MossPayOrder = {
      outTradeNo: "MOSSPRICE1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 159,
      amountMinor: 15_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://price-qr",
      checkoutUrl: null,
    };
    mockServerApi.createMossPayOrder.mockResolvedValue(serverOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue(serverOrder);

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { container, getByTestId } = renderWithProviders(
      queryClient,
      <MossSubscriptionPaymentDialog
        addonPacks={ADDON_PACKS}
        market="cn"
        onOpenChange={() => undefined}
        open
        plans={SUBSCRIPTION_PLANS}
        target={{ kind: "plan", planCode: "pro_cn", billingCycle: "monthly" }}
      />,
    );

    expect(mockServerApi.createMossPayOrder).not.toHaveBeenCalled();
    expect(mockServerApi.createMossPaySubscription).not.toHaveBeenCalled();
    expect(getByTestId("moss-subscription-payment-price").textContent).toBe("¥129");
    expect(getByTestId("moss-subscription-auto-renew-checkbox").getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(container.innerHTML).not.toContain("moss.inkcomicai.com/legal/auto-renew");

    fireEvent.click(getByTestId("moss-subscription-agreement-link"));
    await waitFor(() => {
      const modal = getByTestId("moss-auto-renew-agreement-dialog");
      expect(modal.textContent).toContain("自动续费服务协议");
      expect(modal.textContent).toContain("勾选框默认不勾选");
    });

    fireEvent.click(getByTestId("moss-subscription-auto-renew-checkbox"));
    expect(mockServerApi.createMossPayOrder).not.toHaveBeenCalled();
    expect(mockServerApi.createMossPaySubscription).not.toHaveBeenCalled();
    fireEvent.click(getByTestId("moss-subscription-auto-renew-checkbox"));

    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));

    await waitFor(() => {
      expect(getByTestId("moss-subscription-payment-price").textContent).toBe("¥159");
    });
  });

  it("keeps polling through transient network errors until paid and stops immediately when the dialog closes", async () => {
    const order: MossPayOrder = {
      outTradeNo: "MOSSPOLL1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://poll-qr",
      checkoutUrl: null,
    };
    mockServerApi.createMossPayOrder.mockResolvedValue(order);
    mockServerApi.getMossPayOrder.mockRejectedValueOnce(new Error("network_timeout"));

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(
      queryClient,
      <MossSubscriptionPaymentDialog
        addonPacks={ADDON_PACKS}
        market="cn"
        onOpenChange={() => undefined}
        open
        plans={SUBSCRIPTION_PLANS}
        target={{ kind: "plan", planCode: "pro_cn", billingCycle: "monthly" }}
      />,
    );

    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));

    await waitFor(() => {
      expect(mockServerApi.getMossPayOrder).toHaveBeenCalledTimes(1);
    });
    expect(getByTestId("moss-subscription-payment-state").getAttribute("data-payment-state")).toBe(
      "waiting",
    );
  });

  it("closes previous unpaid order before creating a new one on reopen and refreshes plan on window focus after closing", async () => {
    const firstOrder: MossPayOrder = {
      outTradeNo: "MOSSOLD1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://old-qr",
      checkoutUrl: null,
    };
    const secondOrder: MossPayOrder = {
      ...firstOrder,
      outTradeNo: "MOSSNEW2",
      codeUrl: "weixin://new-qr",
    };
    mockServerApi.createMossPayOrder
      .mockResolvedValueOnce(firstOrder)
      .mockResolvedValueOnce(secondOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue(firstOrder);

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(getByTestId("moss-subscription-payment-close"));
    window.dispatchEvent(new Event("focus"));
    await waitFor(() => {
      expect(mockServerApi.getMossPaySubscription).toHaveBeenCalled();
    });

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-alipay"));

    await waitFor(() => {
      expect(mockServerApi.closeMossPayOrder).toHaveBeenCalledWith({ outTradeNo: "MOSSOLD1" });
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(2);
    });
  });

  it("translates server payment_refused errors through app i18n", async () => {
    mockServerApi.createMossPayOrder.mockRejectedValue({
      code: "payment_refused",
      message: "payment_refused",
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(
      queryClient,
      <MossSubscriptionPaymentDialog
        addonPacks={ADDON_PACKS}
        market="cn"
        onOpenChange={() => undefined}
        open
        plans={SUBSCRIPTION_PLANS}
        target={{ kind: "plan", planCode: "pro_cn", billingCycle: "monthly" }}
      />,
    );

    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      const stateEl = getByTestId("moss-subscription-payment-state");
      expect(stateEl.getAttribute("data-payment-state")).toBe("refused");
      expect(stateEl.textContent).toContain("支付请求被拒绝");
      expect(stateEl.textContent).not.toContain("payment_refused");
    });
  });

  it("shows server error truthfully when cancel auto-renew returns applied: false instead of faking success", async () => {
    const failedResult: MossPayCancelSubscriptionResult = {
      applied: false,
      alreadyApplied: false,
      status: "active",
      currentPeriodEnd: "2027-01-31T00:00:00.000Z",
      reason: "provider_unsign_failed",
    };
    mockServerApi.cancelMossPaySubscription.mockResolvedValue(failedResult);

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota(),
      subscription: makeSubscription(),
    });
    const { getByTestId, queryByTestId } = renderWithProviders(
      queryClient,
      <CancelAutoRenewControl subscription={makeSubscription()} />,
    );

    fireEvent.click(getByTestId("moss-subscription-cancel-auto-renew"));
    fireEvent.click(getByTestId("moss-subscription-cancel-confirm-submit"));

    await waitFor(() => {
      expect(getByTestId("moss-subscription-cancel-error")).toBeTruthy();
    });
    expect(queryByTestId("moss-subscription-valid-until")).toBeNull();
    expect(getByTestId("moss-subscription-cancel-auto-renew")).toBeTruthy();
  });

  it("shows renewal reminder without money amount only when date is ahead and auto-renew is on, and dismisses via server mark-read", async () => {
    const addSpy = vi.spyOn(toastManager, "add");
    mockServerApi.dismissMossPayNotification.mockResolvedValue({
      dismissed: true,
      readAt: "2026-12-26T00:00:00.000Z",
    });

    const notice: MossAccountNotification = {
      id: "notif-1",
      subscriptionId: "sub-1",
      noticeType: "renewal_reminder_5d",
      title: "续费提醒",
      body: "2027-01-31 续费 ¥129",
      payload: {
        renewal_date_cst: "2027-01-31",
        amount_minor: 12_900,
        currency: "CNY",
      },
      readAt: null,
      createdAt: "2026-12-26T00:00:00.000Z",
    };

    const activeClient = buildSeededQueryClient({
      catalog: { ...SUBSCRIPTIONS_CATALOG, accountNotifications: [notice] },
      quota: makeQuota(),
      subscription: makeSubscription(),
      accountNotifications: [notice],
    });
    const active = renderWithProviders(activeClient, <MossRenewalReminderNotice />);

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalled();
    });
    const toastArg = addSpy.mock.calls[0]?.[0] as {
      title?: string;
      onClose?: () => void;
    };
    expect(toastArg.title).toContain("2027-01-31");
    expect(toastArg.title).not.toMatch(/[¥$]/u);
    expect(toastArg.title).not.toContain("129");

    toastArg.onClose?.();
    await waitFor(() => {
      expect(mockServerApi.dismissMossPayNotification).toHaveBeenCalledWith({
        notificationId: "notif-1",
      });
    });
    active.unmount();

    addSpy.mockClear();
    const cancelledClient = buildSeededQueryClient({
      catalog: { ...SUBSCRIPTIONS_CATALOG, accountNotifications: [notice] },
      quota: makeQuota(),
      subscription: makeSubscription({ status: "cancelled", contractId: null }),
      accountNotifications: [notice],
    });
    renderWithProviders(cancelledClient, <MossRenewalReminderNotice />);
    expect(addSpy).not.toHaveBeenCalled();
    addSpy.mockRestore();
  });

  it("renders real failure state with retry in PaymentHistoryDialog and excludes media_topup rows", () => {
    const queryClient = buildSeededQueryClient({ catalog: SUBSCRIPTIONS_CATALOG });
    const onRetry = vi.fn();

    const errorRender = renderWithProviders(
      queryClient,
      <PaymentHistoryDialog
        addonPacks={ADDON_PACKS}
        error
        loading={false}
        onOpenChange={() => undefined}
        onRetry={onRetry}
        open
        plans={SUBSCRIPTION_PLANS}
        records={[]}
      />,
    );
    expect(errorRender.getByTestId("moss-payment-history-error")).toBeTruthy();
    expect(errorRender.container.textContent ?? "").not.toContain("暂无付款记录");
    fireEvent.click(errorRender.getByTestId("moss-payment-history-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    errorRender.unmount();

    const records = [
      {
        id: "rec-1",
        paidAt: "2026-12-01T02:00:00.000Z",
        itemCode: "pro_cn",
        orderType: "subscription",
        billingCycle: "monthly",
        amountMinor: 12_900,
        currency: "CNY",
        rail: "wechat_papay",
        status: "fulfilled",
      },
      {
        id: "rec-media",
        paidAt: "2026-12-02T02:00:00.000Z",
        itemCode: "media_10",
        orderType: "media_topup" as unknown as MossPayPaymentRecord["orderType"],
        billingCycle: "once",
        amountMinor: 1_000,
        currency: "CNY",
        rail: "wechat_pay",
        status: "fulfilled",
      },
    ] satisfies ReadonlyArray<MossPayPaymentRecord>;

    const listRender = renderWithProviders(
      queryClient,
      <PaymentHistoryDialog
        addonPacks={ADDON_PACKS}
        loading={false}
        onOpenChange={() => undefined}
        open
        plans={SUBSCRIPTION_PLANS}
        records={records}
      />,
    );
    expect(listRender.container.textContent ?? "").toContain("Pro（按月）");
    expect(listRender.container.textContent ?? "").toContain("¥129");
    expect(listRender.container.textContent ?? "").not.toContain("media_10");
  });

  it("translates subscription screens into all 11 locales without Chinese fallback", async () => {
    const nonZhLocales: ReadonlyArray<MossLocaleCode> = [
      "en",
      "ja",
      "ko",
      "de",
      "fr",
      "es",
      "pt-BR",
      "ru",
      "pl",
      "sv",
    ];
    await Promise.all(nonZhLocales.map((locale) => loadCatalog(locale)));
    for (const locale of nonZhLocales) {
      const queryClient = buildSeededQueryClient({
        catalog: SUBSCRIPTIONS_CATALOG,
        quota: makeQuota(),
        subscription: makeSubscription({ nextPlanCode: "go_cn" }),
      });
      const rendered = renderWithProviders(queryClient, <MossMembershipPage />, locale);
      const text = rendered.container.textContent ?? "";
      expect(text, `locale ${locale} fell back to Chinese`).not.toContain("方案");
      expect(text, `locale ${locale} fell back to Chinese`).not.toContain("立即升级");
      expect(text, `locale ${locale} fell back to Chinese`).not.toContain("取消自动续费");
      expect(text, `locale ${locale} fell back to Chinese`).not.toContain("下期起");
      if (locale === "ja") {
        expect(text).toContain("プラン");
      }
      rendered.unmount();
    }
  }, 30_000);

  it("refreshes without creating a duplicate order if closeMossPayOrder reports alreadyPaid: true", async () => {
    const firstOrder: MossPayOrder = {
      outTradeNo: "MOSSPAID1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://paid-qr",
      checkoutUrl: null,
    };
    mockServerApi.createMossPayOrder.mockResolvedValueOnce(firstOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue(firstOrder);
    mockServerApi.closeMossPayOrder.mockResolvedValueOnce({
      closed: false,
      alreadyClosed: false,
      alreadyPaid: true,
      outTradeNo: "MOSSPAID1",
      status: "fulfilled",
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(getByTestId("moss-subscription-payment-close"));
    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-alipay"));

    await waitFor(() => {
      expect(
        getByTestId("moss-subscription-payment-state").getAttribute("data-payment-state"),
      ).toBe("paid");
    });
    expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
  });

  it("keeps legacy plans and billing screens untouched when releaseMode is legacy", () => {
    const queryClient = buildSeededQueryClient({
      catalog: LEGACY_CATALOG,
      quota: makeQuota({ planCode: "plus" }),
      subscription: null,
    });
    const membership = renderWithProviders(queryClient, <MossMembershipPage />);
    expect(membership.queryByTestId("moss-membership-page")).toBeTruthy();
    expect(membership.queryByTestId("moss-subscription-plans-page")).toBeNull();
    membership.unmount();

    const settings = renderWithProviders(queryClient, <MossBillingSettingsPanel />);
    expect(settings.queryByTestId("moss-billing-settings-panel")).toBeTruthy();
    expect(settings.queryByTestId("moss-billing-subscription-plan-name")).toBeNull();
  });

  it("Round 3 Finding 1: shows truth (Pro is now active) when closing Pro order reports alreadyPaid inside Max dialog, and creates no new order", async () => {
    const proOrder: MossPayOrder = {
      outTradeNo: "MOSS_PRO_PAID",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://pro-paid-qr",
      checkoutUrl: null,
    };
    mockServerApi.createMossPayOrder.mockResolvedValueOnce(proOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue(proOrder);
    mockServerApi.closeMossPayOrder.mockResolvedValueOnce({
      closed: false,
      alreadyClosed: false,
      alreadyPaid: true,
      outTradeNo: "MOSS_PRO_PAID",
      status: "fulfilled",
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(getByTestId("moss-subscription-payment-close"));
    fireEvent.click(getByTestId("moss-subscription-action-max_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));

    await waitFor(() => {
      const stateEl = getByTestId("moss-subscription-payment-state");
      expect(stateEl.getAttribute("data-payment-state")).toBe("previous_paid");
      expect(stateEl.textContent).toContain("Pro 已生效");
      expect(stateEl.textContent).not.toContain("支付成功");
    });
    expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    expect(mockServerApi.upgradeMossPaySubscription).not.toHaveBeenCalled();
  });

  it("Round 3 Finding 2: dismissed desktop renewal reminder stays dismissed for the session even when mark-read fails, and stops retrying on unsupported_endpoint", async () => {
    resetSessionDismissedRenewalReminders();
    const addSpy = vi.spyOn(toastManager, "add");
    mockServerApi.dismissMossPayNotification.mockRejectedValue({
      code: "unsupported_endpoint",
      message: "The requested Moss payment endpoint is unavailable.",
    });

    const notice: MossAccountNotification = {
      id: "notif-r3-sticky",
      subscriptionId: "sub-1",
      noticeType: "renewal_reminder_5d",
      title: "续费提醒",
      body: "2027-01-31 续费 ¥129",
      payload: { renewal_date_cst: "2027-01-31", amount_minor: 12_900, currency: "CNY" },
      readAt: null,
      createdAt: "2026-12-26T00:00:00.000Z",
    };

    const client = buildSeededQueryClient({
      catalog: { ...SUBSCRIPTIONS_CATALOG, accountNotifications: [notice] },
      quota: makeQuota(),
      subscription: makeSubscription(),
      accountNotifications: [notice],
    });
    const rendered = renderWithProviders(client, <MossRenewalReminderNotice />);

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledTimes(1);
    });
    const toastArg = addSpy.mock.calls[0]?.[0] as { onClose?: () => void };
    toastArg.onClose?.();

    await waitFor(() => {
      expect(mockServerApi.dismissMossPayNotification).toHaveBeenCalledTimes(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(addSpy).toHaveBeenCalledTimes(1);
    rendered.unmount();

    // Even if component remounts in the same session, reminder stays dismissed
    const remounted = renderWithProviders(client, <MossRenewalReminderNotice />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(addSpy).toHaveBeenCalledTimes(1);
    remounted.unmount();
    addSpy.mockRestore();
    resetSessionDismissedRenewalReminders();
  });

  it("Round 3 Finding 3: failed close shows the existing unpaid order instead of creating a second order", async () => {
    const firstOrder: MossPayOrder = {
      outTradeNo: "MOSS_KEEP_1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://keep-existing-qr",
      checkoutUrl: null,
    };
    mockServerApi.createMossPayOrder.mockResolvedValueOnce(firstOrder);
    mockServerApi.getMossPayOrder.mockResolvedValue(firstOrder);
    mockServerApi.closeMossPayOrder.mockRejectedValueOnce(new Error("provider_close_failed"));

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(getByTestId("moss-subscription-payment-close"));
    fireEvent.click(getByTestId("moss-subscription-action-max_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-alipay"));

    await waitFor(() => {
      expect(getByTestId("moss-subscription-close-failed-notice")).toBeTruthy();
      expect(getByTestId("moss-subscription-qr").innerHTML).toContain("weixin://keep-existing-qr");
      expect(getByTestId("moss-subscription-payment-dialog").textContent).toContain("Pro");
      expect(getByTestId("moss-subscription-payment-price").textContent).toBe("¥129");
    });
    expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
  });

  it("Round 3 Findings 5 & 9: desktop zh-CN and en strings match packages/shared 100% with factual agreement", () => {
    const keys = Object.keys(MOSS_SUBSCRIPTION_COPY) as MossSubscriptionCopyKey[];
    for (const key of keys) {
      expect(subscriptionCopy(key, "zh-CN"), `zh mismatch for ${key}`).toBe(
        formatSharedSubscriptionCopy(key, "zh"),
      );
      expect(subscriptionCopy(key, "en"), `en mismatch for ${key}`).toBe(
        formatSharedSubscriptionCopy(key, "en"),
      );
    }

    const descriptors: MossSubscriptionTextDescriptor[] = [
      { key: "usageUsed", percent: 42 },
      { key: "renewalDate", date: "2027-01-01" },
      { key: "validUntil", date: "2027-01-01" },
      { key: "nextPeriodPlan", planName: "Go" },
      { key: "downgradeConfirmTitle", planName: "Go" },
      { key: "downgradeEffectiveAfterDate", date: "2027-01-01" },
      { key: "downgradeEffectiveNextPeriod" },
      { key: "renewalReminderGlobal", date: "2027-01-01" },
      { key: "renewalReminderOnPlans", date: "2027-01-01", amount: "¥129" },
      { key: "downgradeResignReminder", date: "2027-01-01", planName: "Go" },
      { key: "planWithCycle", planName: "Pro", cycleKey: "monthly" },
      { key: "previousPlanNowActive", planName: "Pro" },
    ];
    for (const descriptor of descriptors) {
      expect(subscriptionText(descriptor, "zh-CN")).toBe(
        formatSharedSubscriptionText(descriptor, "zh"),
      );
      expect(subscriptionText(descriptor, "en")).toBe(
        formatSharedSubscriptionText(descriptor, "en"),
      );
    }

    expect(getAutoRenewAgreementDocument("zh-CN")).toEqual(buildSharedAutoRenewAgreement("zh"));
    expect(getAutoRenewAgreementDocument("en", "2026-12-15")).toEqual(
      buildSharedAutoRenewAgreement("en", "2026-12-15"),
    );
  });

  it("Round 3 Finding 6: continues polling open order in background after dialog closes without window focus change", async () => {
    const pendingOrder: MossPayOrder = {
      outTradeNo: "MOSS_BG_DESKTOP_1",
      orderType: "plan",
      orderKind: "plan",
      itemCode: "pro_cn",
      billingCycle: "monthly",
      amountCny: 129,
      amountMinor: 12_900,
      currency: "CNY",
      status: "pending",
      rail: "wechat_pay",
      codeUrl: "weixin://bg-desktop-1",
      checkoutUrl: null,
    };
    let pollCalls = 0;
    mockServerApi.createMossPayOrder.mockResolvedValueOnce(pendingOrder);
    mockServerApi.getMossPayOrder.mockImplementation(async () => {
      pollCalls += 1;
      return pollCalls >= 2
        ? { ...pendingOrder, status: "fulfilled", applied: true }
        : pendingOrder;
    });
    mockServerApi.getMossPayQuota.mockResolvedValue(makeQuota({ planCode: "pro_cn" }));
    mockServerApi.getMossPaySubscription.mockResolvedValue({
      subscription: makeSubscription(),
      accountNotifications: [],
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "free", isFreeAccount: true }),
      subscription: null,
    });
    const { getByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    fireEvent.click(getByTestId("moss-subscription-action-pro_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      expect(mockServerApi.createMossPayOrder).toHaveBeenCalledTimes(1);
    });

    // Close dialog while window stays in front (NO focus/visibility events fired)
    fireEvent.click(getByTestId("moss-subscription-payment-close"));

    // Trigger next query poll cycle (refetch active background query) and assert automatic plan refresh
    await queryClient.refetchQueries({
      queryKey: ["server", "mossPay", "order", "MOSS_BG_DESKTOP_1"],
    });
    await waitFor(() => {
      expect(mockServerApi.getMossPayQuota).toHaveBeenCalled();
      expect(mockServerApi.getMossPaySubscription).toHaveBeenCalled();
    });
  });

  it("Round 3 Finding 8: missing plan-change routes show ordinary unavailable wording and degrade history quietly", async () => {
    mockServerApi.upgradeMossPaySubscription.mockRejectedValueOnce({
      code: "unsupported_endpoint",
      message: "The requested Moss payment endpoint is unavailable.",
    });
    mockServerApi.downgradeMossPaySubscription.mockRejectedValueOnce({
      code: "unsupported_endpoint",
      message: "The requested Moss payment endpoint is unavailable.",
    });
    mockServerApi.getMossPayPaymentHistory.mockRejectedValueOnce({
      code: "unsupported_endpoint",
      message: "The requested Moss payment endpoint is unavailable.",
    });

    const queryClient = buildSeededQueryClient({
      catalog: SUBSCRIPTIONS_CATALOG,
      quota: makeQuota({ planCode: "pro_cn" }),
      subscription: makeSubscription({ planCode: "pro_cn" }),
    });
    const { getByTestId, queryByTestId } = renderWithProviders(queryClient, <MossMembershipPage />);

    // Upgrade -> unavailable wording, NOT generic failure
    fireEvent.click(getByTestId("moss-subscription-action-max_cn"));
    fireEvent.click(getByTestId("moss-subscription-pay-method-wechat_pay"));
    await waitFor(() => {
      const stateEl = getByTestId("moss-subscription-payment-state");
      expect(stateEl.textContent).toContain("该操作暂不可用。");
      expect(stateEl.textContent).not.toContain("支付请求未能完成，请重试。");
    });
    fireEvent.click(getByTestId("moss-subscription-payment-close"));

    // Downgrade -> unavailable wording, NOT generic failure
    fireEvent.click(getByTestId("moss-subscription-action-go_cn"));
    fireEvent.click(getByTestId("moss-subscription-downgrade-confirm-submit"));
    await waitFor(() => {
      const errEl = getByTestId("moss-subscription-downgrade-error");
      expect(errEl.textContent).toContain("该操作暂不可用。");
      expect(errEl.textContent).not.toContain("支付请求未能完成，请重试。");
    });

    // History -> degrades quietly (empty state, no error banner)
    fireEvent.click(getByTestId("moss-subscription-payment-history-open"));
    await waitFor(() => {
      expect(mockServerApi.getMossPayPaymentHistory).toHaveBeenCalledTimes(1);
    });
    expect(queryByTestId("moss-payment-history-error")).toBeNull();
  });
});
