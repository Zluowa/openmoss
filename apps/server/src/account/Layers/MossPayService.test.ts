import { Effect, Layer } from "effect";
import { describe, expect, it, vi } from "vitest";

import {
  MossCloudAccountService,
  type MossCloudAccountServiceShape,
} from "../Services/MossCloudAccountService";
import {
  MossEnterpriseKeyAccount,
  type MossEnterpriseKeyAccountShape,
} from "../Services/MossEnterpriseKeyAccount";
import {
  MossPhoneAccountService,
  type MossPhoneAccountServiceShape,
} from "../Services/MossPhoneAccountService";
import { MossPayService } from "../Services/MossPayService";
import { MossAccountServiceError } from "../mossAccountErrors";
import { MossPayError } from "../mossPayGateway";
import {
  catalogPaymentMethods,
  makeMossPayServiceLive,
  MossPayServiceLive,
  normalizeMossPayPaymentHistory,
  normalizeMossPayQuota,
  normalizeMossPayCatalogPayload,
  parseMossPayOrder,
  paymentMethodsForRealm,
  resolveMossPayAuthorityCredential,
  boundRealtimeRelayOrigin,
} from "./MossPayService";
import { ServerSettingsService } from "../../serverSettings";
import { makeMossPayRpcHandlers } from "../../wsRpc";

describe("independent media wallet payment contracts", () => {
  it("preserves optional membership refund review and rejects nonboolean flags", () => {
    const fallback = { orderType: "plan" as const, itemCode: "basic" };
    const rawOrder = {
      out_trade_no: "MOSSplan1",
      order_type: "plan",
      item_code: "basic",
      status: "fulfilled",
      amount_minor: 4900,
      currency: "CNY",
    };
    expect(
      parseMossPayOrder(rawOrder, fallback, "memfire-phone").refundReviewRequired,
    ).toBeUndefined();
    expect(
      parseMossPayOrder({ ...rawOrder, refund_review_required: true }, fallback, "memfire-phone")
        .refundReviewRequired,
    ).toBe(true);
    for (const value of ["true", 1, null])
      expect(() =>
        parseMossPayOrder(
          { ...rawOrder, refund_review_required: value },
          fallback,
          "memfire-phone",
        ),
      ).toThrow();
  });
  const raw = {
    plans: [],
    point_packages: [{ code: "legacy-must-remain-disabled" }],
    media_topup_packages: [
      {
        code: "global-usd-5",
        display_name: "Media USD 5",
        currency: "USD",
        amount_minor: 500,
        rail: "stripe_checkout",
        available: true,
        credit_nano_cny: "35000000000",
        fx_version: "test-fx-v1",
      },
    ],
    media_wallet: {
      walletKind: "media_cost_v1",
      currency: "CNY",
      pointsPerCny: 100,
      availableNanoCny: "9007199254740993",
      heldNanoCny: "1",
    },
  };
  it("preserves exact balances and region denominations without resurrecting legacy packs", () => {
    const result = normalizeMossPayCatalogPayload(raw, paymentMethodsForRealm("supabase-google"));
    expect(result.pointPackages).toEqual([]);
    expect(result.mediaWallet?.availableNanoCny).toBe("9007199254740993");
    expect(result.mediaTopupPackages?.[0]).toMatchObject({
      amountMinor: 500,
      currency: "USD",
      creditNanoCny: "35000000000",
    });
    expect(() =>
      normalizeMossPayCatalogPayload(raw, paymentMethodsForRealm("memfire-phone")),
    ).toThrow();
    expect(() =>
      normalizeMossPayCatalogPayload(
        {
          ...raw,
          media_wallet: { ...raw.media_wallet, availableNanoCny: Number.MAX_SAFE_INTEGER + 1 },
        },
        paymentMethodsForRealm("supabase-google"),
      ),
    ).toThrow();
  });
  it("preserves media order type when polling and rejects a cross-realm response", () => {
    const order = {
      order_type: "media_topup",
      out_trade_no: "MOSSMD12345678",
      item_code: "global-usd-5",
      amount_minor: 500,
      amount_cny: 0,
      currency: "USD",
      rail: "stripe_checkout",
      status: "pending",
      identity_realm: "supabase-google",
      credit_nano_cny: "35000000000",
      fx_version: "test-fx-v1",
      checkout_url: "https://checkout.stripe.com/c/pay/test",
      code_url: null,
    };
    const fallback = { orderType: "points" as const, itemCode: "" };
    expect(parseMossPayOrder(order, fallback, "supabase-google")).toMatchObject({
      orderType: "media_topup",
      amountMinor: 500,
      currency: "USD",
      amountCny: 0,
      mediaCreditNanoCny: "35000000000",
      identityRealm: "supabase-google",
    });
    expect(() => parseMossPayOrder(order, fallback, "memfire-phone")).toThrow();
  });
});

describe("normalizeMossPayQuota", () => {
  it("derives an exact provider window duration from valid period bounds", () => {
    const quota = normalizeMossPayQuota(
      {
        plan_code: "starter",
        period_start: "2026-08-10T08:00:00+08:00",
        period_end: "2026-08-17T08:00:00+08:00",
        window_id: "provider-window-2026-08-10",
        window_source: "provider-weekly",
        token_limit: 100_000,
        tokens_used: 12_345,
        request_limit: 500,
        requests_used: 42,
        credit_balance: 8,
      },
      null,
    );

    expect(quota).toMatchObject({
      periodStart: "2026-08-10T00:00:00.000Z",
      periodEnd: "2026-08-17T00:00:00.000Z",
      windowId: "provider-window-2026-08-10",
      windowSource: "provider-weekly",
      windowDurationSeconds: 604_800,
      tokenLimit: 100_000,
      tokensUsed: 12_345,
      requestLimit: 500,
      requestsUsed: 42,
    });
  });

  it("prefers provider duration metadata and accepts a nested provider window", () => {
    const quota = normalizeMossPayQuota(
      {
        quota_window: {
          period_start: "2026-08-01T00:00:00.000Z",
          period_end: "2026-09-01T00:00:00.000Z",
          source_window_id: "provider-window-2026-08",
          source_role: "monthly",
          duration_seconds: 2_678_400,
        },
      },
      null,
    );

    expect(quota).toMatchObject({
      windowSource: "monthly",
      windowId: "provider-window-2026-08",
      windowDurationSeconds: 2_678_400,
      periodStart: "2026-08-01T00:00:00.000Z",
      periodEnd: "2026-09-01T00:00:00.000Z",
    });
  });

  it("fails closed on malformed dates, counters, sources, and realtime values", () => {
    const quota = normalizeMossPayQuota(
      {
        period_start: "not-a-date",
        period_end: "also-not-a-date",
        window_source: { raw: "must not escape" },
        window_duration_seconds: -1,
        token_limit: "NaN",
        tokens_used: -100,
        request_limit: Number.POSITIVE_INFINITY,
        requests_used: "oops",
        credit_balance: -4,
      },
      {
        configured: true,
        planLimitNanoUsd: "not-a-number",
        planUsedNanoUsd: -1,
        sessionsUsed: Number.POSITIVE_INFINITY,
      },
    );

    expect(quota).toMatchObject({
      periodStart: null,
      periodEnd: null,
      windowId: null,
      windowSource: null,
      windowDurationSeconds: null,
      tokenLimit: null,
      tokensUsed: 0,
      requestLimit: null,
      requestsUsed: 0,
      creditBalance: 0,
      realtimeConfigured: true,
      realtimeCostLimitNanoUsd: null,
      realtimeCostUsedNanoUsd: 0,
      realtimeSessionsUsed: 0,
    });
  });

  it("accepts an explicit unlimited policy only with null metered bounds", () => {
    expect(
      normalizeMossPayQuota(
        {
          quota_policy_mode: "unlimited",
          request_limit: null,
          token_limit: null,
        },
        null,
      ),
    ).toMatchObject({ quotaPolicyMode: "unlimited", requestLimit: null, tokenLimit: null });
    expect(
      normalizeMossPayQuota(
        {
          quota_policy_mode: "unlimited",
          request_limit: 50,
          token_limit: null,
        },
        null,
      ).quotaPolicyMode,
    ).toBe("unavailable");
  });

  it("preserves a lifetime cost balance with no duration or reset", () => {
    const quota = normalizeMossPayQuota(
      {
        plan_code: "basic",
        quota_policy_mode: "metered",
        request_limit: null,
        token_limit: null,
        credit_usage_snapshot: {
          billing_model: "cost_budget_v1",
          usage_limits: [
            {
              key: "lifetime",
              duration_seconds: null,
              limit: 420,
              used: 84,
              resets_at: null,
            },
          ],
        },
      },
      null,
    );

    expect(quota).toMatchObject({
      billingModel: "cost_budget_v1",
      quotaPolicyMode: "metered",
      requestLimit: null,
      tokenLimit: null,
      usageLimits: [
        { key: "lifetime", durationSeconds: null, resetsAt: null, limit: 420, used: 84 },
      ],
    });
  });

  it("does not downgrade an explicit unlimited realtime allowance to unconfigured", () => {
    const quota = normalizeMossPayQuota(
      {
        plan_code: "starter-trial",
        quota_policy_mode: "unlimited",
        request_limit: null,
        token_limit: null,
      },
      {
        configured: false,
        model_allowlist: ["gpt-realtime-2.1"],
        plan_limit_nano_usd: null,
        session_limit: null,
      },
    );

    expect(quota).toMatchObject({
      quotaPolicyMode: "unlimited",
      realtimeConfigured: true,
      realtimeModelAllowlist: ["gpt-realtime-2.1"],
      realtimeCostLimitNanoUsd: null,
      realtimeSessionLimit: null,
    });
  });

  it("does not retain upstream error detail in normalized account-service failures", async () => {
    const { sanitizeMossPayError } = await import("./MossPayService");
    const normalized = sanitizeMossPayError(
      new MossPayError({
        code: "gateway_error",
        message: "postgres relation secret_schema.internal_quota does not exist",
        cause: new Error("raw database diagnostic"),
      }),
    );

    expect(normalized.message).toBe("The Moss payment request failed.");
    expect(normalized).not.toHaveProperty("cause");
  });
});

const phoneCredential = {
  realm: "memfire-phone" as const,
  issuer: "https://moss-test.memfiredb.com/auth/v1",
  accessToken: "phone-token",
  gatewayBaseUrl: "https://cn-gateway.example.test/functions/v1/moss-model-gateway/v1",
  realtimeRelayUrl: "https://cn-realtime.example.test",
};

const cloudCredential = {
  realm: "supabase-google" as const,
  issuer: "https://moss-test.supabase.co/auth/v1",
  accessToken: "cloud-token",
  gatewayBaseUrl: "https://global-gateway.example.test/functions/v1/moss-model-gateway/v1",
  realtimeRelayUrl: "https://global-realtime.example.test",
};

type TestFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

describe("resolveMossPayAuthorityCredential", () => {
  it("uses the authenticated phone identity without consulting a different cloud account", async () => {
    const cloudAuthority = vi.fn(() => Effect.succeed(cloudCredential));
    const credential = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getAuthorityCredential: () => Effect.succeed(phoneCredential),
      },
      cloudAccount: { getAuthorityCredential: cloudAuthority },
    }).pipe(Effect.runPromise);

    expect(credential).toEqual(phoneCredential);
    expect(credential.gatewayBaseUrl).not.toBe(cloudCredential.gatewayBaseUrl);
    expect(cloudAuthority).not.toHaveBeenCalled();
  });

  it("falls back to cloud only when there is definitively no authenticated phone session", async () => {
    const credential = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getAuthorityCredential: () =>
          Effect.fail(
            new MossAccountServiceError({
              code: "authentication_required",
              message: "signed out",
            }),
          ),
      },
      cloudAccount: { getAuthorityCredential: () => Effect.succeed(cloudCredential) },
    }).pipe(Effect.runPromise);

    expect(credential).toEqual(cloudCredential);
    expect(credential.gatewayBaseUrl).not.toBe(phoneCredential.gatewayBaseUrl);
  });

  it.each([
    "authentication_service_unavailable",
    "session_expired",
    "persistence_failed",
    "invalid_authentication_response",
  ] as const)("never substitutes cloud credentials after a phone %s failure", async (code) => {
    const privateFailure = new MossAccountServiceError({
      code,
      message: "private auth endpoint detail",
    });
    const cloudAuthority = vi.fn(() => Effect.succeed(cloudCredential));
    const failure = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getAuthorityCredential: () => Effect.fail(privateFailure),
      },
      cloudAccount: { getAuthorityCredential: cloudAuthority },
    }).pipe(Effect.flip, Effect.runPromise);

    expect(failure).toBe(privateFailure);
    expect(cloudAuthority).not.toHaveBeenCalled();
  });

  it("fails closed when the phone service returns a credential for the wrong realm", async () => {
    const cloudAuthority = vi.fn(() => Effect.succeed(cloudCredential));
    const failure = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getAuthorityCredential: () =>
          Effect.succeed(cloudCredential as unknown as typeof phoneCredential),
      },
      cloudAccount: { getAuthorityCredential: cloudAuthority },
    }).pipe(Effect.flip, Effect.runPromise);

    expect(failure).toMatchObject({ code: "invalid_authentication_response" });
    expect(cloudAuthority).not.toHaveBeenCalled();
  });

  it("fails closed when the Google service returns a credential for the wrong realm", async () => {
    const cloudAuthority = vi.fn(() =>
      Effect.succeed(phoneCredential as unknown as typeof cloudCredential),
    );
    const failure = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getAuthorityCredential: () =>
          Effect.fail(
            new MossAccountServiceError({
              code: "authentication_required",
              message: "signed out",
            }),
          ),
      },
      cloudAccount: { getAuthorityCredential: cloudAuthority },
    }).pipe(Effect.flip, Effect.runPromise);

    expect(failure).toMatchObject({ code: "provider_error" });
    expect(cloudAuthority).toHaveBeenCalledOnce();
  });

  it("uses the Google authority when both lanes are signed in and activeRealm is global", async () => {
    const phoneAuthority = vi.fn(() => Effect.succeed(phoneCredential));
    const credential = await resolveMossPayAuthorityCredential({
      phoneAccount: {
        getSession: () =>
          Effect.succeed({
            configured: true,
            authenticated: true,
            activeRealm: "global",
            session: { id: "phone-session", user: { id: "phone-user" } },
          } as never),
        getAuthorityCredential: phoneAuthority,
      },
      cloudAccount: {
        getState: () =>
          Effect.succeed({
            configured: true,
            authenticated: true,
            activeRealm: "global",
            account: { id: "cloud-user" },
            session: { accountId: "cloud-user", refreshedAt: "2026-08-13T00:00:00.000Z" },
          } as never),
        getAuthorityCredential: () => Effect.succeed(cloudCredential),
      },
    }).pipe(Effect.runPromise);

    expect(credential).toEqual(cloudCredential);
    expect(phoneAuthority).not.toHaveBeenCalled();
  });
});

function makeMossPayLayer(input: {
  readonly phoneAuthority: MossPhoneAccountServiceShape["getAuthorityCredential"];
  readonly cloudAuthority: MossCloudAccountServiceShape["getAuthorityCredential"];
  readonly enterpriseActive?: boolean;
}) {
  const dependencies = Layer.mergeAll(
    Layer.succeed(MossPhoneAccountService, {
      getAuthorityCredential: input.phoneAuthority,
    } as MossPhoneAccountServiceShape),
    Layer.succeed(MossCloudAccountService, {
      getAuthorityCredential: input.cloudAuthority,
    } as MossCloudAccountServiceShape),
    ...(input.enterpriseActive !== undefined
      ? [
          Layer.succeed(MossEnterpriseKeyAccount, {
            getState: () =>
              Effect.succeed({
                configured: true,
                authenticated: input.enterpriseActive === true,
                keyPrefix: input.enterpriseActive ? "moss_sk_test" : null,
                verifiedAt: null,
                modelCount: 0,
                active: input.enterpriseActive === true,
              }),
          } as unknown as MossEnterpriseKeyAccountShape),
        ]
      : []),
  );
  return MossPayServiceLive.pipe(Layer.provide(dependencies));
}

function quotaRestResponse(
  href: string,
  input: {
    readonly walletBalance?: unknown;
    readonly entitlementHeaders?: Readonly<Record<string, string>>;
  } = {},
): Response {
  if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_get_credit_usage_snapshot") {
    return new Response(JSON.stringify({ code: "PGRST202", message: "function not found" }), {
      status: 404,
    });
  }
  if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_entitlements?")) {
    return new Response(
      JSON.stringify([
        {
          id: "entitlement-1",
          plan_code: "starter",
          realtime_model_allowlist: ["gpt-realtime"],
        },
      ]),
      {
        status: 200,
        ...(input.entitlementHeaders === undefined ? {} : { headers: input.entitlementHeaders }),
      },
    );
  }
  if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
    return new Response(
      JSON.stringify([
        {
          id: "quota-1",
          entitlement_id: "entitlement-1",
          period_start: "2026-08-10T00:00:00.000Z",
          period_end: "2026-08-17T00:00:00.000Z",
          request_limit: 500,
          requests_used: 42,
          token_limit: 100_000,
          input_tokens_used: 10_000,
          output_tokens_used: 2_345,
          realtime_cost_limit_nano_usd: 500_000_000,
          realtime_cost_used_nano_usd: 100_000_000,
          realtime_cost_reserved_nano_usd: 20_000_000,
          realtime_session_limit: 20,
          realtime_sessions_used: 3,
        },
      ]),
      { status: 200 },
    );
  }
  if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/credit_wallets?")) {
    return new Response(JSON.stringify([{ balance: input.walletBalance ?? 8 }]), { status: 200 });
  }
  return new Response(null, { status: 404 });
}

describe("paymentMethodsForRealm", () => {
  it("pins mainland phone accounts to 提市微信支付 and Google accounts to Stripe", () => {
    expect(paymentMethodsForRealm("memfire-phone")).toEqual([
      { id: "wechat_pay", displayName: "提市微信支付", kind: "qr" },
    ]);
    expect(paymentMethodsForRealm("supabase-google")).toEqual([
      { id: "stripe_checkout", displayName: "Stripe", kind: "hosted" },
    ]);
  });
});

describe("what the authority says can be bought", () => {
  it("follows the authority's rail, and implies it for a deployment that sends no list", () => {
    expect(catalogPaymentMethods({ payment_methods: [] }, "supabase-google")).toEqual([]);
    expect(
      catalogPaymentMethods({ payment_methods: [{ id: "stripe_checkout" }] }, "supabase-google"),
    ).toEqual(paymentMethodsForRealm("supabase-google"));
    // A rail from another region is never offered.
    expect(
      catalogPaymentMethods({ payment_methods: [{ id: "wechat_pay" }] }, "supabase-google"),
    ).toEqual([]);
    expect(catalogPaymentMethods({}, "memfire-phone")).toEqual(
      paymentMethodsForRealm("memfire-phone"),
    );
  });

  it("carries the purchase answer and keeps closed media packages readable", () => {
    const closed = normalizeMossPayCatalogPayload(
      {
        plans: [],
        plans_purchasable: false,
        media_topup_packages: [
          {
            code: "global-usd-5",
            display_name: "Media USD 5",
            currency: "USD",
            amount_minor: 500,
            rail: "stripe_checkout",
            available: false,
            credit_nano_cny: null,
            fx_version: null,
          },
        ],
        media_wallet: null,
      },
      [],
      paymentMethodsForRealm("supabase-google")[0]?.id,
    );
    expect(closed.plansPurchasable).toBe(false);
    expect(closed.paymentMethods).toEqual([]);
    expect(closed.mediaTopupPackages?.[0]?.available).toBe(false);
    // Older deployments send nothing, which is "unknown", not "closed".
    expect(normalizeMossPayCatalogPayload({ plans: [] }, []).plansPurchasable).toBeUndefined();
  });

  it("never invents an allowance when the authority has no number for it", () => {
    const row = {
      code: "plus",
      display_name: "Plus",
      monthly_price_cny: 9900,
      billing_model: "cost_budget_v1",
    };
    const [unset] = normalizeMossPayCatalogPayload(
      {
        plans: [
          {
            ...row,
            monthly_service_cost_limit_nano_usd: null,
            five_hour_service_cost_limit_nano_usd: null,
            weekly_service_cost_limit_nano_usd: null,
          },
        ],
      },
      [],
    ).plans;
    expect(unset).toMatchObject({
      monthlyCreditLimit: 0,
      fiveHourCreditLimit: 0,
      weeklyCreditLimit: 0,
    });
    const [priced] = normalizeMossPayCatalogPayload(
      { plans: [{ ...row, monthly_service_cost_limit_nano_usd: 11_880_000_000 }] },
      [],
    ).plans;
    expect(priced?.monthlyCreditLimit).toBe(1188);
  });
});

describe("MossPayServiceLive authority routing", () => {
  it.each(["catalog", "create", "get"] as const)(
    "reports an unconfigured domestic payment endpoint before %s can send a token or fall back to public pricing",
    async (operation) => {
      const fetchMock = vi.fn<TestFetch>();
      const cloudAuthority = vi.fn(() => Effect.succeed(cloudCredential));
      vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
      vi.stubEnv("MOSS_MEMFIRE_PHONE_PAY_BASE_URL", "");
      vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
      vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "fixture-public-key");
      vi.stubGlobal("fetch", fetchMock);
      try {
        const failure = await Effect.gen(function* () {
          const service = yield* MossPayService;
          if (operation === "catalog") return yield* service.getCatalog();
          if (operation === "create")
            return yield* service.createOrder({
              orderType: "media_topup",
              itemCode: "cn-cny-10",
              idempotencyKey: "intent-key-123",
            });
          return yield* service.getOrder({ outTradeNo: "MOSSMD12345678" });
        }).pipe(
          Effect.provide(
            makeMossPayLayer({
              phoneAuthority: () => Effect.succeed(phoneCredential),
              cloudAuthority,
            }),
          ),
          Effect.flip,
          Effect.runPromise,
        );
        expect(failure).toMatchObject({
          code: "not_configured",
          realm: "memfire-phone",
          message: "微信支付暂不可用，请稍后重试。",
        });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(cloudAuthority).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it("polls the existing domestic order through the independent payment origin", async () => {
    const fetchMock = vi.fn<TestFetch>(async () =>
      Response.json({
        out_trade_no: "MOSSMD12345678",
        order_type: "media_topup",
        item_code: "cn-cny-10",
        identity_realm: "memfire-phone",
        rail: "wechat_pay",
        amount_minor: 1000,
        amount_cny: 1000,
        currency: "CNY",
        status: "fulfilled",
        credit_nano_cny: "10000000000",
        fx_version: "CNY-1-v1",
        code_url: null,
        checkout_url: null,
      }),
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const order = await Effect.gen(function* () {
        return yield* (yield* MossPayService).getOrder({ outTradeNo: "MOSSMD12345678" });
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(order).toMatchObject({
        status: "fulfilled",
        orderType: "media_topup",
        mediaCreditNanoCny: "10000000000",
      });
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "https://wechat.example.test/functions/v1/moss-pay/orders/MOSSMD12345678",
        expect.objectContaining({
          method: "GET",
          headers: expect.objectContaining({ Authorization: "Bearer phone-token" }),
          redirect: "error",
        }),
      );
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("keeps a validated Google account on its own Stripe route when domestic payment is configured", async () => {
    const fetchMock = vi.fn<TestFetch>(async () =>
      Response.json({ plans: [], point_packages: [] }),
    );
    vi.stubEnv("MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL", cloudCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const catalog = await Effect.gen(function* () {
        return yield* (yield* MossPayService).getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () =>
              Effect.fail(
                new MossAccountServiceError({
                  code: "authentication_required",
                  message: "signed out",
                }),
              ),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(catalog.paymentMethods).toEqual([
        { id: "stripe_checkout", displayName: "Stripe", kind: "hosted" },
      ]);
      expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
        "https://global-gateway.example.test/functions/v1/moss-pay/catalog",
        expect.objectContaining({
          headers: expect.objectContaining({ Authorization: "Bearer cloud-token" }),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("reads the authenticated media wallet even when public plan pricing is configured", async () => {
    const mediaWallet = {
      walletKind: "media_cost_v1",
      currency: "CNY",
      pointsPerCny: 100,
      availableNanoCny: "9007199254740993",
      heldNanoCny: "500000000",
    };
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      expect(String(url)).toBe("https://wechat.example.test/functions/v1/moss-pay/catalog");
      return Response.json({
        plans: [],
        point_packages: [],
        media_topup_packages: [],
        media_wallet: mediaWallet,
      });
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "fixture-public-key");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const catalog = await Effect.gen(function* () {
        return yield* (yield* MossPayService).getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(catalog.mediaWallet).toEqual(mediaWallet);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        headers: expect.objectContaining({ Authorization: "Bearer phone-token" }),
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("forwards the stable media checkout retry key and preserves the returned quote", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url, init) => {
      expect(String(url)).toBe("https://wechat.example.test/functions/v1/moss-pay/orders");
      expect(JSON.parse(String(init?.body))).toEqual({
        order_type: "media_topup",
        item_code: "cn-cny-10",
        idempotency_key: "retry-key-123",
      });
      return Response.json({
        out_trade_no: "MOSSMD12345678",
        order_type: "media_topup",
        item_code: "cn-cny-10",
        identity_realm: "memfire-phone",
        rail: "wechat_pay",
        amount_minor: 1000,
        amount_cny: 1000,
        currency: "CNY",
        credit_nano_cny: "10000000000",
        fx_version: "CNY-1-v1",
        status: "pending",
        code_url: "weixin://wxpay/test",
        checkout_url: null,
      });
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const order = await Effect.gen(function* () {
        return yield* (yield* MossPayService).createOrder({
          orderType: "media_topup",
          itemCode: "cn-cny-10",
          idempotencyKey: "retry-key-123",
        });
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(order).toMatchObject({
        orderType: "media_topup",
        mediaCreditNanoCny: "10000000000",
        fxVersion: "CNY-1-v1",
        amountMinor: 1000,
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    phoneCredential.gatewayBaseUrl,
    "https://relocated-cn-models.example.test/functions/v1/moss-model-gateway/v1",
  ])(
    "sends a phone token only to its separate payment endpoint when its model route is %s",
    async (gatewayBaseUrl) => {
      const cloudAuthority = vi.fn(() => Effect.succeed(cloudCredential));
      const fetchMock = vi.fn<TestFetch>(
        async () =>
          new Response(JSON.stringify({ plans: [], point_packages: [] }), { status: 200 }),
      );
      vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", gatewayBaseUrl);
      vi.stubEnv(
        "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
        "https://wechat.example.test/functions/v1/moss-pay",
      );
      vi.stubEnv("MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL", cloudCredential.gatewayBaseUrl);
      vi.stubGlobal("fetch", fetchMock);

      try {
        const catalog = await Effect.gen(function* () {
          const service = yield* MossPayService;
          return yield* service.getCatalog();
        }).pipe(
          Effect.provide(
            makeMossPayLayer({
              phoneAuthority: () => Effect.succeed({ ...phoneCredential, gatewayBaseUrl }),
              cloudAuthority,
            }),
          ),
          Effect.runPromise,
        );

        expect(catalog).toEqual({
          plans: [],
          pointPackages: [],
          paymentMethods: [{ id: "wechat_pay", displayName: "提市微信支付", kind: "qr" }],
        });
        expect(cloudAuthority).not.toHaveBeenCalled();
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[0]?.[0]).toBe(
          "https://wechat.example.test/functions/v1/moss-pay/catalog",
        );
        expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
          headers: expect.objectContaining({ Authorization: "Bearer phone-token" }),
        });
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it("drops free plans and every legacy point SKU until top-ups are cost-backed", async () => {
    const fetchMock = vi.fn<TestFetch>(
      async () =>
        new Response(
          JSON.stringify({
            plans: [
              { code: "free", display_name: "免费试用", monthly_price_cny: 0 },
              { code: "plus", display_name: "Plus", monthly_price_cny: 9900 },
            ],
            point_packages: [
              { code: "p0", display_name: "zero", price_cny: 0, points: 0 },
              { code: "p10", display_name: "加油包 ¥10", price_cny: 1000, points: 100 },
            ],
          }),
          { status: 200 },
        ),
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubEnv("MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL", cloudCredential.gatewayBaseUrl);
    vi.stubGlobal("fetch", fetchMock);

    try {
      const catalog = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );

      expect(catalog.plans.map((plan) => plan.code)).toEqual(["plus"]);
      expect(catalog.pointPackages).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("keeps authoritative plan pricing visible when account restore or checkout is unavailable", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/moss_plans?")) {
        return new Response(
          JSON.stringify([
            {
              code: "basic",
              display_name: "Basic",
              monthly_price_cny: 4900,
              monthly_token_limit: 5_000_000,
              monthly_request_limit: 2_000,
              model_allowlist: ["gpt-5.6-terra"],
              realtime_model_allowlist: [],
              monthly_realtime_cost_limit_nano_usd: 0,
              monthly_realtime_session_limit: 2_000,
              billing_model: "weighted_credits_v1",
              monthly_credit_limit_micros: 87_000_000,
              five_hour_credit_limit_micros: 12_000_000,
              weekly_credit_limit_micros: 24_000_000,
              standard_task_estimate: 30,
              sort_order: 1,
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/moss_point_packages?")) {
        return new Response("[]", { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubEnv("MOSS_SUPABASE_GOOGLE_URL", "");
    vi.stubEnv("MOSS_SUPABASE_GOOGLE_PUBLISHABLE_KEY", "");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const catalog = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () =>
              Effect.fail(
                new MossAccountServiceError({
                  code: "authentication_service_unavailable",
                  message: "restore timed out",
                }),
              ),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );

      expect(catalog.paymentMethods).toEqual([]);
      expect(catalog.plans).toEqual([
        expect.objectContaining({
          code: "basic",
          monthlyPriceCny: 4_900,
          monthlyCreditLimit: 87,
          fiveHourCreditLimit: 12,
          weeklyCreditLimit: 24,
          standardTaskEstimate: 30,
        }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("ignores the retired single gateway and fails before forwarding a token", async () => {
    const fetchMock = vi.fn<TestFetch>();
    vi.stubEnv("MOSS_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", "");
    vi.stubEnv("MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL", "");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );

      expect(failure).toMatchObject({ code: "not_configured" });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("reads realtime quota from the credential-bound realm instead of legacy global routing", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href === "https://cn-realtime.example.test/v1/realtime/quota") {
        return new Response(JSON.stringify({ cloudRegion: "cn", configured: true }), {
          status: 200,
        });
      }
      if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_get_credit_usage_snapshot") {
        return new Response(JSON.stringify({ code: "PGRST202", message: "function not found" }), {
          status: 404,
        });
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_entitlements?")) {
        return new Response(
          JSON.stringify([
            {
              id: "entitlement-1",
              plan_code: "starter",
              realtime_model_allowlist: ["gpt-realtime"],
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
        return new Response(
          JSON.stringify([
            {
              id: "quota-1",
              entitlement_id: "entitlement-1",
              period_start: "2026-08-10T00:00:00.000Z",
              period_end: "2026-08-17T00:00:00.000Z",
              request_limit: 500,
              requests_used: 42,
              token_limit: 100_000,
              input_tokens_used: 10_000,
              output_tokens_used: 2_345,
              realtime_cost_limit_nano_usd: 500_000_000,
              realtime_cost_used_nano_usd: 100_000_000,
              realtime_cost_reserved_nano_usd: 20_000_000,
              realtime_session_limit: 20,
              realtime_sessions_used: 3,
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/credit_wallets?")) {
        return new Response(JSON.stringify([{ balance: 8 }]), { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_REALTIME_RELAY_URL", phoneCredential.realtimeRelayUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubEnv("MOSS_REALTIME_RELAY_URL", "https://legacy-realtime.example.test");
    vi.stubEnv("MOSS_CLOUD_REGION", "global");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const quota = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );

      expect(quota).toMatchObject({
        planCode: "starter",
        tokenLimit: 100_000,
        tokensUsed: 12_345,
        requestLimit: 500,
        requestsUsed: 42,
        creditBalance: 8,
        realtimeConfigured: true,
        accountLane: "cn",
      });
      const realtimeCall = fetchMock.mock.calls.find(
        ([url]) => String(url) === "https://cn-realtime.example.test/v1/realtime/quota",
      );
      expect(realtimeCall?.[1]).toMatchObject({
        headers: expect.objectContaining({
          authorization: "Bearer phone-token",
          "x-moss-cloud-region": "cn",
        }),
      });
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("legacy-realtime"))).toBe(
        false,
      );
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("moss-pay/quota"))).toBe(
        false,
      );
      for (const [url, init] of fetchMock.mock.calls.filter(([url]) =>
        String(url).includes("/rest/v1/"),
      )) {
        expect(String(url)).toContain("https://moss-test.memfiredb.com/rest/v1/");
        expect(init?.headers).toMatchObject({
          apikey: "test-publishable-key",
          authorization: "Bearer phone-token",
        });
      }
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("rejects an authority URL mismatch before sending the account token", async () => {
    const fetchMock = vi.fn<TestFetch>();
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://different.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );

      expect(failure).toMatchObject({ code: "not_configured" });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("rejects malformed authority quota counters instead of displaying a false zero", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) =>
      quotaRestResponse(String(url), { walletBalance: "not-a-counter" }),
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );

      expect(failure).toMatchObject({ code: "invalid_response" });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("falls back to the released quota shape only for an exact missing-column response", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (
        href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?") &&
        href.includes("quota_policy_mode")
      ) {
        return new Response(
          JSON.stringify({
            code: "42703",
            message: "column account_quotas.quota_policy_mode does not exist",
          }),
          { status: 400 },
        );
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const quota = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(quota.quotaPolicyMode).toBe("metered");
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?"),
        ),
      ).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { label: "401", status: 401, expectedCode: "unauthorized" },
    { label: "5xx", status: 503, expectedCode: "gateway_error" },
    { label: "transport unavailable", status: null, expectedCode: "gateway_unavailable" },
  ] as const)(
    "preserves the fallback $label failure classification",
    async ({ status, expectedCode }) => {
      let quotaRequestCount = 0;
      const fetchMock = vi.fn<TestFetch>(async (url) => {
        const href = String(url);
        if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
          quotaRequestCount += 1;
          if (quotaRequestCount === 1) {
            return new Response(
              JSON.stringify({
                code: "42703",
                message: "column account_quotas.quota_policy_mode does not exist",
              }),
              { status: 400 },
            );
          }
          if (status === null) throw new TypeError("network unavailable");
          return new Response(JSON.stringify({ code: "fallback_failure" }), { status });
        }
        return quotaRestResponse(href);
      });
      vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
      vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
      vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
      vi.stubGlobal("fetch", fetchMock);

      try {
        const failure = await Effect.gen(function* () {
          const service = yield* MossPayService;
          return yield* service.getQuota();
        }).pipe(
          Effect.provide(
            makeMossPayLayer({
              phoneAuthority: () => Effect.succeed(phoneCredential),
              cloudAuthority: () => Effect.succeed(cloudCredential),
            }),
          ),
          Effect.flip,
          Effect.runPromise,
        );
        expect(failure).toMatchObject({ code: expectedCode });
        expect(quotaRequestCount).toBe(2);
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );

  it("does not treat unrelated quota failures as an old-schema signal", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
        return new Response(JSON.stringify({ code: "PGRST000", message: "gateway unavailable" }), {
          status: 503,
        });
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );
      expect(failure).toMatchObject({ code: "gateway_error" });
      expect(
        fetchMock.mock.calls.filter(([url]) =>
          String(url).startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?"),
        ),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("rejects an oversized authority response before buffering it", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) =>
      quotaRestResponse(String(url), {
        entitlementHeaders: { "content-length": String(65 * 1_024) },
      }),
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );

      expect(failure).toMatchObject({ code: "invalid_response" });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("loads a free starter-trial account with infinite period_end, BIGINT MAX limits, and wallet_credits_v1 snapshot", async () => {
    const runFreeQuota = async (input: {
      readonly balance: number;
      readonly prepaidMicros?: number;
      readonly omitPrepaidColumn?: boolean;
      readonly quotaPolicyMode?: "metered" | "unlimited";
      readonly requestLimit?: number | null;
    }) => {
      const fetchMock = vi.fn<TestFetch>(async (url) => {
        const href = String(url);
        if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_get_credit_usage_snapshot") {
          return new Response(
            JSON.stringify({
              billing_model: "wallet_credits_v1",
              usage_limits: [
                {
                  key: "lifetime",
                  duration_seconds: null,
                  limit: 5,
                  used: Math.max(5 - input.balance, 0),
                  resets_at: null,
                },
              ],
              wallet_balance: input.balance,
            }),
            { status: 200 },
          );
        }
        if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_entitlements?")) {
          return new Response(
            JSON.stringify([
              {
                id: "entitlement-free",
                plan_code: "starter-trial",
                realtime_model_allowlist: ["gpt-realtime-2.1", "gpt-live-1"],
              },
            ]),
            { status: 200 },
          );
        }
        if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
          return new Response(
            JSON.stringify([
              {
                id: "quota-free",
                entitlement_id: "entitlement-free",
                period_start: "2026-09-13T16:42:31.000Z",
                period_end: "infinity",
                request_limit: input.requestLimit === undefined ? 2 ** 63 : input.requestLimit,
                requests_used: 3,
                token_limit: null,
                quota_policy_mode: input.quotaPolicyMode ?? "metered",
                input_tokens_used: 1200,
                output_tokens_used: 400,
                realtime_cost_limit_nano_usd: 0,
                realtime_cost_used_nano_usd: 0,
                realtime_cost_reserved_nano_usd: 0,
                realtime_session_limit: 2 ** 63,
                realtime_sessions_used: 0,
              },
            ]),
            { status: 200 },
          );
        }
        if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/credit_wallets?")) {
          if (input.omitPrepaidColumn && href.includes("text_credit_prepaid_micros")) {
            return new Response(
              JSON.stringify({
                code: "42703",
                message: "column credit_wallets.text_credit_prepaid_micros does not exist",
              }),
              { status: 400 },
            );
          }
          return new Response(
            JSON.stringify([
              {
                balance: input.balance,
                ...(input.prepaidMicros === undefined
                  ? {}
                  : { text_credit_prepaid_micros: input.prepaidMicros }),
              },
            ]),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      });
      vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
      vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
      vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
      vi.stubGlobal("fetch", fetchMock);
      try {
        return await Effect.gen(function* () {
          const service = yield* MossPayService;
          return yield* service.getQuota();
        }).pipe(
          Effect.provide(
            makeMossPayLayer({
              phoneAuthority: () => Effect.succeed(phoneCredential),
              cloudAuthority: () => Effect.succeed(cloudCredential),
            }),
          ),
          Effect.runPromise,
        );
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    };

    // Brand-new free account: 100% remaining, no reset date.
    const fresh = await runFreeQuota({ balance: 5, prepaidMicros: 0 });
    expect(fresh).toMatchObject({
      planCode: "starter-trial",
      billingModel: "wallet_credits_v1",
      quotaPolicyMode: "metered",
      periodEnd: null,
      requestLimit: null,
      tokenLimit: null,
      realtimeSessionLimit: null,
      usageLimits: [{ key: "lifetime", durationSeconds: null, limit: 5, used: 0, resetsAt: null }],
    });

    // Small first chat deducts 1 point into prepaid micros: remaining stays 99%, not 80%.
    const lightlyUsed = await runFreeQuota({ balance: 4, prepaidMicros: 950_000 });
    expect(lightlyUsed.usageLimits[0]?.limit).toBe(5);
    expect(lightlyUsed.usageLimits[0]?.used).toBeCloseTo(0.05, 6);

    // Balance 0 with 500k prepaid micros still has 10% remaining, not 0%.
    const subUnitLeft = await runFreeQuota({ balance: 0, prepaidMicros: 500_000 });
    expect(subUnitLeft.usageLimits[0]?.used).toBeCloseTo(4.5, 6);

    // Exhausted free wallet reaches 100% used (0% remaining).
    const exhausted = await runFreeQuota({ balance: 0, prepaidMicros: 0 });
    expect(exhausted.usageLimits[0]).toMatchObject({ key: "lifetime", limit: 5, used: 5 });

    // Older schema lacking text_credit_prepaid_micros falls back to balance-only read.
    const fallbackSchema = await runFreeQuota({ balance: 3, omitPrepaidColumn: true });
    expect(fallbackSchema.usageLimits[0]).toMatchObject({ key: "lifetime", limit: 5, used: 2 });

    // Unlimited tester on starter-trial remains unlimited.
    const tester = await runFreeQuota({
      balance: 5,
      quotaPolicyMode: "unlimited",
      requestLimit: null,
    });
    expect(tester.quotaPolicyMode).toBe("unlimited");
  });

  it("loads a free starter-trial wallet_credits_v1 account even when account_quotas has no active row and realtime_model_allowlist is null", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_get_credit_usage_snapshot") {
        return new Response(
          JSON.stringify({
            billing_model: "wallet_credits_v1",
            usage_limits: [
              {
                key: "lifetime",
                duration_seconds: null,
                limit: 5,
                used: 1,
                resets_at: null,
              },
            ],
            wallet_balance: 4,
          }),
          { status: 200 },
        );
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_entitlements?")) {
        return new Response(
          JSON.stringify([
            {
              id: "entitlement-free",
              plan_code: "starter-trial",
              realtime_model_allowlist: null,
            },
          ]),
          { status: 200 },
        );
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/credit_wallets?")) {
        return new Response(JSON.stringify([{ balance: 4, text_credit_prepaid_micros: 0 }]), {
          status: 200,
        });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const quota = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(quota).toMatchObject({
        planCode: "starter-trial",
        billingModel: "wallet_credits_v1",
        quotaPolicyMode: "metered",
        creditBalance: 4,
        realtimeConfigured: false,
        usageLimits: [
          { key: "lifetime", durationSeconds: null, limit: 5, used: 1, resetsAt: null },
        ],
      });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("filters account_quotas by the resolved entitlement_id so overlapping older quota rows cannot cause invalid_response", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
        const parsed = new URL(href);
        const filteredByEntitlement =
          parsed.searchParams.get("entitlement_id") === "eq.entitlement-1";
        return new Response(
          JSON.stringify([
            {
              id: filteredByEntitlement ? "quota-1" : "quota-stale-other",
              entitlement_id: filteredByEntitlement ? "entitlement-1" : "entitlement-old",
              period_start: "2026-08-10T00:00:00.000Z",
              period_end: "2026-08-17T00:00:00.000Z",
              request_limit: 500,
              requests_used: 42,
              token_limit: 100_000,
              input_tokens_used: 10_000,
              output_tokens_used: 2_345,
              realtime_cost_limit_nano_usd: 500_000_000,
              realtime_cost_used_nano_usd: 100_000_000,
              realtime_cost_reserved_nano_usd: 20_000_000,
              realtime_session_limit: 20,
              realtime_sessions_used: 3,
            },
          ]),
          { status: 200 },
        );
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const quota = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(quota.planCode).toBe("starter");
      expect(quota.windowId).toBe("quota-1");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("still rejects non-sentinel unsafe request_limit integers as invalid_response", async () => {
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href.startsWith("https://moss-test.memfiredb.com/rest/v1/account_quotas?")) {
        return new Response(
          JSON.stringify([
            {
              id: "quota-1",
              entitlement_id: "entitlement-1",
              period_start: "2026-08-10T00:00:00.000Z",
              period_end: "2026-08-17T00:00:00.000Z",
              request_limit: Number.MAX_SAFE_INTEGER + 1,
              requests_used: 0,
              token_limit: null,
              input_tokens_used: 0,
              output_tokens_used: 0,
              realtime_cost_limit_nano_usd: 0,
              realtime_cost_used_nano_usd: 0,
              realtime_cost_reserved_nano_usd: 0,
              realtime_session_limit: 0,
              realtime_sessions_used: 0,
            },
          ]),
          { status: 200 },
        );
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const failure = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getQuota();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.flip,
        Effect.runPromise,
      );
      expect(failure).toMatchObject({ code: "invalid_response" });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("never queries moss_account_notifications directly in getQuota regardless of MOSS_SUBSCRIPTIONS", async () => {
    const savedSwitch = process.env.MOSS_SUBSCRIPTIONS;
    try {
      for (const switchValue of [undefined, "", "sandbox"] as const) {
        const requestedUrls: Array<string> = [];
        const fetchMock = vi.fn<TestFetch>(async (url) => {
          const href = String(url);
          requestedUrls.push(href);
          return quotaRestResponse(href);
        });
        if (switchValue === undefined) {
          delete process.env.MOSS_SUBSCRIPTIONS;
        } else {
          process.env.MOSS_SUBSCRIPTIONS = switchValue;
        }
        vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
        vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
        vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
        vi.stubGlobal("fetch", fetchMock);
        const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
        try {
          const quota = await Effect.gen(function* () {
            const service = yield* MossPayService;
            return yield* service.getQuota();
          }).pipe(
            Effect.provide(
              makeMossPayLayer({
                phoneAuthority: () => Effect.succeed(phoneCredential),
                cloudAuthority: () => Effect.succeed(cloudCredential),
              }),
            ),
            Effect.runPromise,
          );
          expect(
            requestedUrls.some((href) => href.includes("/rest/v1/moss_account_notifications")),
          ).toBe(false);
          expect(requestedUrls.map((href) => new URL(href).pathname)).toEqual([
            "/rest/v1/account_entitlements",
            "/rest/v1/credit_wallets",
            "/rest/v1/rpc/moss_get_credit_usage_snapshot",
            "/rest/v1/rpc/moss_resolve_account_tier",
            "/rest/v1/account_quotas",
          ]);
          expect(timeoutSpy.mock.calls.filter(([ms]) => ms === 8_000)).toHaveLength(5);
          expect("accountNotifications" in quota).toBe(false);
        } finally {
          timeoutSpy.mockRestore();
          vi.unstubAllGlobals();
          vi.unstubAllEnvs();
        }
      }
    } finally {
      if (savedSwitch === undefined) {
        delete process.env.MOSS_SUBSCRIPTIONS;
      } else {
        process.env.MOSS_SUBSCRIPTIONS = savedSwitch;
      }
    }
  });

  it("passes accountNotifications through from moss-pay /catalog whenever moss-pay returns them without any local env var", async () => {
    const savedSwitch = process.env.MOSS_SUBSCRIPTIONS;
    delete process.env.MOSS_SUBSCRIPTIONS;
    const fetchMock = vi.fn<TestFetch>(async (url) => {
      const href = String(url);
      if (href.endsWith("/catalog")) {
        return new Response(
          JSON.stringify({
            plans: [],
            point_packages: [],
            payment_methods: [{ id: "wechat_pay", display_name: "WeChat Pay", kind: "qr" }],
            account_notifications: [
              {
                id: "notif-5d-1",
                subscription_id: "sub-123",
                notice_type: "renewal_reminder_5d",
                title: "自动续费提醒",
                body: "您的 Moss 订阅将于 2027-01-01 自动续费 ¥129.00",
                payload: { subscription_id: "sub-123", period_index: 2, amount_minor: 12900 },
                read_at: null,
                created_at: "2026-12-27T02:00:00+00:00",
              },
              {
                id: "ignored-invalid",
                subscription_id: null,
                notice_type: "unknown_type",
                title: "bad",
                body: "bad",
                payload: {},
                read_at: null,
                created_at: "2026-12-27T02:00:00Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://wechat.example.test/functions/v1/moss-pay",
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);
    try {
      const catalog = await Effect.gen(function* () {
        const service = yield* MossPayService;
        return yield* service.getCatalog();
      }).pipe(
        Effect.provide(
          makeMossPayLayer({
            phoneAuthority: () => Effect.succeed(phoneCredential),
            cloudAuthority: () => Effect.succeed(cloudCredential),
          }),
        ),
        Effect.runPromise,
      );
      expect(catalog.accountNotifications).toEqual([
        {
          id: "notif-5d-1",
          subscriptionId: "sub-123",
          noticeType: "renewal_reminder_5d",
          title: "自动续费提醒",
          body: "您的 Moss 订阅将于 2027-01-01 自动续费 ¥129.00",
          payload: { subscription_id: "sub-123", period_index: 2, amount_minor: 12900 },
          readAt: null,
          createdAt: "2026-12-27T02:00:00.000Z",
        },
      ]);
      expect(
        normalizeMossPayCatalogPayload({ plans: [], point_packages: [] }, []).accountNotifications,
      ).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      if (savedSwitch === undefined) {
        delete process.env.MOSS_SUBSCRIPTIONS;
      } else {
        process.env.MOSS_SUBSCRIPTIONS = savedSwitch;
      }
    }
  });
});

describe("the realtime relay a pay credential is bound to", () => {
  const env = {
    MOSS_MEMFIRE_PHONE_REALTIME_RELAY_URL: "https://rt.mossbotai.com",
    MOSS_MEMFIRE_PHONE_REALTIME_RELAY_FALLBACK_URLS: "https://moss-cn-realtime-edge.inkcomicai.com",
    MOSS_SUPABASE_GOOGLE_REALTIME_RELAY_URL: "https://rt-global.mossbotai.com",
    MOSS_SUPABASE_GOOGLE_REALTIME_RELAY_FALLBACK_URLS:
      "https://moss-global-realtime.inkcomicai.com",
  };

  it("accepts any entry of the credential's own realm", () => {
    for (const relay of [
      "https://rt.mossbotai.com",
      "https://moss-cn-realtime-edge.inkcomicai.com",
    ]) {
      expect(
        boundRealtimeRelayOrigin({ realm: "memfire-phone", realtimeRelayUrl: relay }, env),
      ).toBe(relay);
    }
    expect(
      boundRealtimeRelayOrigin(
        {
          realm: "supabase-google",
          realtimeRelayUrl: "https://moss-global-realtime.inkcomicai.com/",
        },
        env,
      ),
    ).toBe("https://moss-global-realtime.inkcomicai.com");
  });

  it("refuses the other realm's entries and anything unlisted", () => {
    for (const relay of [
      "https://rt-global.mossbotai.com",
      "https://moss-global-realtime.inkcomicai.com",
      "https://rt.mossbotai.com.evil.example",
      "http://rt.mossbotai.com",
      "",
    ]) {
      expect(
        boundRealtimeRelayOrigin({ realm: "memfire-phone", realtimeRelayUrl: relay }, env),
      ).toBeNull();
    }
    expect(
      boundRealtimeRelayOrigin(
        { realm: "supabase-google", realtimeRelayUrl: "https://rt.mossbotai.com" },
        env,
      ),
    ).toBeNull();
  });

  it("forwards server-returned isFreeAccount from moss_resolve_account_tier and overrides to false when enterprise key is active", async () => {
    let rpcAnswer = { tier: "free", is_free_account: true };
    const fetchMock = vi.fn<TestFetch>(async (input) => {
      const href = String(input);
      if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_resolve_account_tier") {
        return new Response(JSON.stringify(rpcAnswer), { status: 200 });
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const runQuota = (enterpriseActive?: boolean) =>
        Effect.gen(function* () {
          const service = yield* MossPayService;
          return yield* service.getQuota();
        }).pipe(
          Effect.provide(
            makeMossPayLayer({
              phoneAuthority: () => Effect.succeed(phoneCredential),
              cloudAuthority: () => Effect.succeed(cloudCredential),
              ...(enterpriseActive !== undefined ? { enterpriseActive } : {}),
            }),
          ),
          Effect.runPromise,
        );

      const freeQuota = await runQuota(false);
      expect(freeQuota.isFreeAccount).toBe(true);
      expect(freeQuota.accountLane).toBe("cn");

      const enterpriseQuota = await runQuota(true);
      expect(enterpriseQuota.isFreeAccount).toBe(false);
      expect(enterpriseQuota.accountLane).toBe("enterprise");

      rpcAnswer = { tier: "paid", is_free_account: false };
      const paidQuota = await runQuota(false);
      expect(paidQuota.isFreeAccount).toBe(false);
      expect(paidQuota.accountLane).toBe("cn");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("caches getAccountTier briefly, picks up upgrade and lapse after TTL, and syncs saved isFreeAccount in server settings", async () => {
    let nowMs = 1_000_000;
    let rpcAnswer = { tier: "free", is_free_account: true };
    let tierRpcCalls = 0;
    const fetchMock = vi.fn<TestFetch>(async (input) => {
      const href = String(input);
      if (href === "https://moss-test.memfiredb.com/rest/v1/rpc/moss_resolve_account_tier") {
        tierRpcCalls += 1;
        return new Response(JSON.stringify(rpcAnswer), { status: 200 });
      }
      return quotaRestResponse(href);
    });
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-publishable-key");
    vi.stubGlobal("fetch", fetchMock);

    try {
      const settingsLayer = ServerSettingsService.layerTest({
        providerInstances: {
          codex_moss: {
            driver: "codex",
            displayName: "Moss",
            enabled: true,
            config: {
              managed: true,
              realm: "cn",
              isFreeAccount: true,
            },
          },
          codex: {
            driver: "codex",
            displayName: "Local Codex",
            enabled: true,
            config: {},
          },
        },
      });
      const payLayer = makeMossPayServiceLive({
        now: () => nowMs,
        tierCacheTtlMs: 30_000,
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(MossPhoneAccountService, {
              getAuthorityCredential: () => Effect.succeed(phoneCredential),
            } as unknown as MossPhoneAccountServiceShape),
            Layer.succeed(MossCloudAccountService, {
              getAuthorityCredential: () => Effect.succeed(cloudCredential),
            } as unknown as MossCloudAccountServiceShape),
            settingsLayer,
          ),
        ),
      );
      const testLayer = Layer.mergeAll(payLayer, settingsLayer);

      await Effect.gen(function* () {
        const pay = yield* MossPayService;
        const settings = yield* ServerSettingsService;

        // First call hits RPC and caches for TTL.
        const first = yield* pay.getAccountTier!();
        expect(first).toEqual({ isFreeAccount: true, accountLane: "cn" });
        expect(tierRpcCalls).toBe(1);

        // Within TTL, second call uses cache without hitting RPC again.
        nowMs += 10_000;
        rpcAnswer = { tier: "paid", is_free_account: false };
        const cached = yield* pay.getAccountTier!();
        expect(cached).toEqual({ isFreeAccount: true, accountLane: "cn" });
        expect(tierRpcCalls).toBe(1);

        // After TTL expires, upgrade is picked up and saved flag is refreshed (local instance untouched).
        nowMs += 25_000;
        const upgraded = yield* pay.getAccountTier!();
        expect(upgraded).toEqual({ isFreeAccount: false, accountLane: "cn" });
        expect(tierRpcCalls).toBe(2);
        const afterUpgrade = yield* settings.getSettings;
        expect(
          (afterUpgrade.providerInstances?.codex_moss?.config as Record<string, unknown>)
            ?.isFreeAccount,
        ).toBe(false);
        expect(
          (afterUpgrade.providerInstances?.codex?.config as Record<string, unknown>)?.isFreeAccount,
        ).toBeUndefined();

        // Calling getQuota() after a lapse updates both the brief cache and saved settings immediately.
        rpcAnswer = { tier: "free", is_free_account: true };
        const lapsedQuota = yield* pay.getQuota();
        expect(lapsedQuota.isFreeAccount).toBe(true);
        const cachedAfterQuota = yield* pay.getAccountTier!();
        expect(cachedAfterQuota).toEqual({ isFreeAccount: true, accountLane: "cn" });
        expect(tierRpcCalls).toBe(3); // 2 from getAccountTier + 1 from getQuota (no extra call after)
        const afterLapse = yield* settings.getSettings;
        expect(
          (afterLapse.providerInstances?.codex_moss?.config as Record<string, unknown>)
            ?.isFreeAccount,
        ).toBe(true);
      }).pipe(Effect.provide(testLayer), Effect.runPromise);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe("subscriptions release catalog, checkout, cancel, payment history, and notification dismissal", () => {
  it("normalizes subscriptions_v1 catalog with WeChat + Alipay rails while preserving legacy catalogs untouched", () => {
    const subCatalog = normalizeMossPayCatalogPayload(
      {
        catalog_version: "subscriptions_v1",
        market: "cn",
        currency: "CNY",
        plans: [
          {
            code: "go_cn",
            market: "cn",
            tier: "go",
            display_name: "Go",
            display_multiple: null,
            currency: "CNY",
            monthly_price_minor: 4900,
            annual_price_minor: null,
            tax_exclusive: false,
            sort_order: 10,
          },
          {
            code: "pro_cn",
            market: "cn",
            tier: "pro",
            display_name: "Pro",
            display_multiple: 1,
            currency: "CNY",
            monthly_price_minor: 12900,
            annual_price_minor: 129000,
            tax_exclusive: false,
            sort_order: 20,
          },
        ],
        addon_packs: [
          {
            code: "pack_cn_10",
            market: "cn",
            display_name: "Pack S",
            display_multiple: 1,
            currency: "CNY",
            price_minor: 1000,
            expires: false,
            tax_exclusive: false,
            sort_order: 10,
          },
        ],
        plans_purchasable: true,
      },
      paymentMethodsForRealm("memfire-phone"),
    );
    expect(subCatalog.releaseMode).toBe("subscriptions");
    expect(subCatalog.plans).toEqual([]);
    expect(subCatalog.subscriptionPlans).toHaveLength(2);
    expect(subCatalog.addonPacks).toHaveLength(1);
    expect(subCatalog.addonPacks?.[0]).toMatchObject({
      displayName: "Pack S",
      displayMultiple: 1,
    });
    expect(subCatalog.paymentMethods.map((m) => m.id)).toEqual(["wechat_pay", "alipay"]);

    const legacyCatalog = normalizeMossPayCatalogPayload(
      {
        plans: [{ code: "basic", display_name: "Basic", monthly_price_cny: 4900, sort_order: 1 }],
        plans_purchasable: true,
      },
      paymentMethodsForRealm("memfire-phone"),
    );
    expect(legacyCatalog.releaseMode).toBeUndefined();
    expect(legacyCatalog.plans).toHaveLength(1);
    expect(legacyCatalog.subscriptionPlans).toBeUndefined();
  });

  it("preserves Alipay codeUrl and billingCycle on parseMossPayOrder", () => {
    const order = parseMossPayOrder(
      {
        out_trade_no: "MOSS12345678",
        order_type: "plan",
        item_code: "pro_cn",
        billing_cycle: "yearly",
        amount_cny: 129000,
        amount_minor: 129000,
        currency: "CNY",
        status: "pending",
        rail: "alipay",
        code_url: "https://qr.alipay.com/bax123",
      },
      { orderType: "plan", itemCode: "pro_cn" },
      "memfire-phone",
    );
    expect(order.rail).toBe("alipay");
    expect(order.codeUrl).toBe("https://qr.alipay.com/bax123");
    expect(order.billingCycle).toBe("yearly");
  });

  it("deduplicates one-off orders against subscription charges in payment history", () => {
    const history = normalizeMossPayPaymentHistory({
      orders: [
        {
          out_trade_no: "MOSS_ONEOFF_1",
          order_type: "plan",
          item_code: "pro_cn",
          billing_cycle: "yearly",
          amount_fen: 129000,
          currency: "CNY",
          status: "fulfilled",
          rail: "alipay",
          paid_at: "2026-12-01T00:00:00.000Z",
        },
        {
          out_trade_no: "MOSS_PACK_1",
          order_type: "points",
          item_code: "pack_cn_50",
          billing_cycle: "monthly",
          amount_fen: 5000,
          currency: "CNY",
          status: "fulfilled",
          rail: "wechat_pay",
          paid_at: "2026-12-02T00:00:00.000Z",
        },
      ],
      charges: [
        {
          id: "chg-dup",
          subscription_id: "sub-1",
          amount_minor: 129000,
          paid_amount_minor: 129000,
          currency: "CNY",
          status: "paid",
          paid_out_trade_no: "MOSS_ONEOFF_1",
          paid_at: "2026-12-01T00:00:00.000Z",
        },
        {
          id: "chg-renew",
          subscription_id: "sub-2",
          amount_minor: 12900,
          paid_amount_minor: 12900,
          currency: "CNY",
          status: "paid",
          paid_out_trade_no: "MOSSUB_RENEW_2",
          paid_at: "2026-12-03T00:00:00.000Z",
        },
      ],
      subscriptions: [
        { id: "sub-1", plan_code: "pro_cn", billing_cycle: "yearly", rail: "alipay_cycle" },
        { id: "sub-2", plan_code: "pro_cn", billing_cycle: "monthly", rail: "wechat_papay" },
      ],
    });
    expect(history.records.map((r) => [r.id, r.orderType, r.amountMinor, r.rail])).toEqual([
      ["MOSSUB_RENEW_2", "subscription", 12900, "wechat_papay"],
      ["MOSS_PACK_1", "pack", 5000, "wechat_pay"],
      ["MOSS_ONEOFF_1", "plan", 129000, "alipay"],
    ]);
  });

  it("wires getSubscription, createSubscription, cancelSubscription, and dismissNotification", async () => {
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://pay-cn.example.test/functions/v1/moss-pay",
    );
    vi.stubEnv("MOSS_MEMFIRE_PHONE_URL", "https://moss-test.memfiredb.com");
    vi.stubEnv("MOSS_MEMFIRE_PHONE_PUBLISHABLE_KEY", "test-pub-key");

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/subscriptions") && init?.method === "POST") {
        return Response.json({
          subscription_id: "sub-uuid-1",
          out_trade_no: "MOSSUB12345678",
          plan_code: "pro_cn",
          billing_cycle: "monthly",
          rail: "wechat_papay",
          amount_minor: 12900,
          monthly_amount_minor: 12900,
          currency: "CNY",
          status: "signing",
          code_url: "weixin://wxpay/papay-test",
        });
      }
      if (url.endsWith("/subscriptions/sub-uuid-1/cancel") && init?.method === "POST") {
        return Response.json({ applied: true, already_applied: false, status: "cancelled" });
      }
      if (url.endsWith("/subscriptions/current")) {
        return Response.json({
          subscription: {
            id: "sub-uuid-1",
            plan_code: "pro_cn",
            billing_cycle: "monthly",
            rail: "wechat_papay",
            status: "cancelled",
            contract_id: null,
            amount_minor: 12900,
            monthly_amount_minor: 12900,
            currency: "CNY",
            period_index: 1,
            current_period_start: "2026-12-01T00:00:00.000Z",
            current_period_end: "2027-01-01T00:00:00.000Z",
            quota_period_start: "2026-12-01T00:00:00.000Z",
            quota_period_end: "2027-01-01T00:00:00.000Z",
            grace_until: null,
            created_at: "2026-12-01T00:00:00.000Z",
          },
          account_notifications: [
            {
              id: "notif-1",
              subscription_id: "sub-uuid-1",
              notice_type: "renewal_reminder_5d",
              title: "自动续费提醒",
              body: "您的 Moss 订阅将于 2027-01-01 自动续费 ¥129.00",
              payload: { renewal_date_cst: "2027-01-01", amount_minor: 12900, currency: "CNY" },
              read_at: null,
              created_at: "2026-12-27T02:00:00.000Z",
            },
          ],
        });
      }
      if (url.endsWith("/notifications/notif-1/read") && init?.method === "POST") {
        return Response.json({
          updated: true,
          id: "notif-1",
          read_at: "2026-12-28T00:00:00.000Z",
        });
      }
      if (url.endsWith("/subscriptions/upgrade") && init?.method === "POST") {
        return Response.json({
          out_trade_no: "MOSSUP_1",
          order_type: "plan_upgrade",
          order_kind: "plan_upgrade",
          item_code: "max_cn",
          plan_code: "max_cn",
          billing_cycle: "monthly",
          auto_renew: false,
          amount_cny: 64900,
          amount_minor: 64900,
          currency: "CNY",
          status: "pending",
          rail: "alipay",
          code_url: "https://qr.alipay.com/upgrade-1",
          checkout_url: null,
        });
      }
      if (url.endsWith("/subscriptions/sub-uuid-1/downgrade") && init?.method === "POST") {
        return Response.json({
          applied: true,
          subscription_id: "sub-uuid-1",
          plan_code: "max_cn",
          next_plan_code: "pro_cn",
          next_plan_display_name: "Pro",
          effective_at: "2027-01-01T00:00:00.000Z",
          requires_resign: true,
        });
      }
      if (url.endsWith("/orders/MOSS_OLD_1/close") && init?.method === "POST") {
        return Response.json({
          closed: true,
          already_closed: false,
          out_trade_no: "MOSS_OLD_1",
          status: "closed",
        });
      }
      if (url.endsWith("/orders/MOSS_PAID_1/close") && init?.method === "POST") {
        return Response.json(
          {
            closed: false,
            already_paid: true,
            out_trade_no: "MOSS_PAID_1",
            status: "fulfilled",
            error: "order_already_paid",
          },
          { status: 409 },
        );
      }
      if (url.includes("/orders?limit=50") && (!init?.method || init.method === "GET")) {
        return Response.json({
          orders: [
            {
              out_trade_no: "MOSSMD_1",
              order_type: "media_topup",
              order_kind: "media_topup",
              item_code: "cn-cny-10",
              display_name: "Media Top-up",
              billing_cycle: "once",
              amount_minor: 1000,
              currency: "CNY",
              rail: "wechat_pay",
              status: "fulfilled",
              paid_at: "2026-12-03T00:00:00.000Z",
            },
            {
              out_trade_no: "MOSSUP_1",
              order_type: "plan_upgrade",
              order_kind: "plan_upgrade",
              item_code: "max_cn",
              plan_code: "max_cn",
              display_name: "Max",
              billing_cycle: "monthly",
              amount_minor: 64900,
              currency: "CNY",
              rail: "alipay",
              status: "refunded",
              paid_at: "2026-12-02T00:00:00.000Z",
            },
          ],
        });
      }
      return Response.json({ error: "unexpected" }, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const layer = makeMossPayServiceLive().pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(MossPhoneAccountService, {
              getAuthorityCredential: () => Effect.succeed(phoneCredential),
            } as unknown as MossPhoneAccountServiceShape),
            Layer.succeed(MossCloudAccountService, {
              getAuthorityCredential: () =>
                Effect.fail(
                  new MossAccountServiceError({ code: "authentication_required", message: "none" }),
                ),
            } as unknown as MossCloudAccountServiceShape),
          ),
        ),
      );

      await Effect.gen(function* () {
        const pay = yield* MossPayService;
        const checkout = yield* pay.createSubscription!({
          planCode: "pro_cn",
          billingCycle: "monthly",
          rail: "wechat_papay",
        });
        expect(checkout.subscriptionId).toBe("sub-uuid-1");
        expect(checkout.codeUrl).toBe("weixin://wxpay/papay-test");

        const upgrade = yield* pay.upgradeSubscription!({
          planCode: "max_cn",
          billingCycle: "monthly",
          autoRenew: false,
          rail: "alipay",
          closeOutTradeNo: "MOSS_OLD_1",
        });
        expect(upgrade.outTradeNo).toBe("MOSSUP_1");
        expect(upgrade.orderType).toBe("plan_upgrade");
        expect(upgrade.orderKind).toBe("plan_upgrade");

        const downgrade = yield* pay.downgradeSubscription!({
          subscriptionId: "sub-uuid-1",
          nextPlanCode: "pro_cn",
        });
        expect(downgrade.applied).toBe(true);
        expect(downgrade.nextPlanCode).toBe("pro_cn");
        expect(downgrade.requiresResign).toBe(true);

        const closed = yield* pay.closeOrder!({ outTradeNo: "MOSS_OLD_1" });
        expect(closed).toEqual({
          closed: true,
          alreadyClosed: false,
          alreadyPaid: false,
          outTradeNo: "MOSS_OLD_1",
          status: "closed",
        });

        const alreadyPaid = yield* pay.closeOrder!({ outTradeNo: "MOSS_PAID_1" });
        expect(alreadyPaid).toEqual({
          closed: false,
          alreadyClosed: false,
          alreadyPaid: true,
          outTradeNo: "MOSS_PAID_1",
          status: "fulfilled",
        });

        const history = yield* pay.getPaymentHistory!();
        expect(history.records.map((r) => [r.id, r.orderType, r.status, r.displayName])).toEqual([
          ["MOSSUP_1", "plan_upgrade", "refunded", "Max"],
        ]);

        const cancelled = yield* pay.cancelSubscription!({ subscriptionId: "sub-uuid-1" });
        expect(cancelled.applied).toBe(true);
        expect(cancelled.status).toBe("cancelled");
        expect(cancelled.currentPeriodEnd).toBe("2027-01-01T00:00:00.000Z");

        const dismissed = yield* pay.dismissNotification!({ notificationId: "notif-1" });
        expect(dismissed).toEqual({ dismissed: true, readAt: "2026-12-28T00:00:00.000Z" });
      }).pipe(Effect.provide(layer), Effect.runPromise);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("propagates payment history failures instead of hiding them as empty records and excludes media_topup", async () => {
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://pay-cn.example.test/functions/v1/moss-pay",
    );
    const fetchMock = vi.fn(async () => Response.json({ error: "db_down" }, { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const layer = makeMossPayServiceLive().pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(MossPhoneAccountService, {
              getAuthorityCredential: () => Effect.succeed(phoneCredential),
            } as unknown as MossPhoneAccountServiceShape),
            Layer.succeed(MossCloudAccountService, {
              getAuthorityCredential: () =>
                Effect.fail(
                  new MossAccountServiceError({ code: "authentication_required", message: "none" }),
                ),
            } as unknown as MossCloudAccountServiceShape),
          ),
        ),
      );
      const failure = await Effect.gen(function* () {
        const pay = yield* MossPayService;
        return yield* pay.getPaymentHistory!();
      }).pipe(Effect.provide(layer), Effect.flip, Effect.runPromise);
      expect(failure.code).toBe("gateway_error");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }

    const legacyHistory = normalizeMossPayPaymentHistory({
      orders: [
        {
          out_trade_no: "MOSSMD_9",
          order_type: "media_topup",
          item_code: "cn-cny-10",
          amount_fen: 1000,
          currency: "CNY",
          status: "fulfilled",
          rail: "wechat_pay",
          paid_at: "2026-12-03T00:00:00.000Z",
        },
      ],
      charges: [],
      subscriptions: [],
    });
    expect(legacyHistory.records).toEqual([]);
  });

  it("preserves machine-readable payment_refused reason and retryable flag on WsRpcError", async () => {
    const handlers = makeMossPayRpcHandlers({
      getCatalog: () => Effect.die("unused"),
      getQuota: () => Effect.die("unused"),
      createOrder: () => Effect.die("unused"),
      getOrder: () =>
        Effect.fail(
          new MossPayError({
            code: "gateway_unavailable",
            message: "The Moss payment service is unreachable right now.",
          }),
        ),
      upgradeSubscription: () =>
        Effect.fail(
          new MossPayError({
            code: "payment_refused",
            reason: "target_plan_not_higher",
            message: "Payment request refused.",
          }),
        ),
    });

    const refused = await Effect.runPromise(
      Effect.flip(
        handlers["server.mossPay.upgradeSubscription"]({
          planCode: "go_cn",
          billingCycle: "monthly",
          autoRenew: false,
          rail: "wechat_pay",
        }),
      ),
    );
    expect(refused.code).toBe("payment_refused:target_plan_not_higher");
    expect(refused.retryable).toBe(false);

    const transient = await Effect.runPromise(
      Effect.flip(handlers["server.mossPay.getOrder"]({ outTradeNo: "MOSS1" })),
    );
    expect(transient.code).toBe("gateway_unavailable");
    expect(transient.retryable).toBe(true);
  });

  it("degrades payment history quietly to empty records when server returns 404 unsupported_endpoint", async () => {
    vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", phoneCredential.gatewayBaseUrl);
    vi.stubEnv(
      "MOSS_MEMFIRE_PHONE_PAY_BASE_URL",
      "https://pay-cn.example.test/functions/v1/moss-pay",
    );
    const fetchMock = vi.fn(async () =>
      Response.json({ error: "unsupported_endpoint" }, { status: 404 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const layer = makeMossPayServiceLive().pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(MossPhoneAccountService, {
              getAuthorityCredential: () => Effect.succeed(phoneCredential),
            } as unknown as MossPhoneAccountServiceShape),
            Layer.succeed(MossCloudAccountService, {
              getAuthorityCredential: () =>
                Effect.fail(
                  new MossAccountServiceError({ code: "authentication_required", message: "none" }),
                ),
            } as unknown as MossCloudAccountServiceShape),
          ),
        ),
      );
      const history = await Effect.gen(function* () {
        const pay = yield* MossPayService;
        return yield* pay.getPaymentHistory!();
      }).pipe(Effect.provide(layer), Effect.runPromise);
      expect(history).toEqual({ records: [] });
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
