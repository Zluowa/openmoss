import type { MossAccountSessionId, MossAccountUserId, MossPayQuota } from "@moss/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossPayQuotaQueryOptions,
} from "./mossServerReactQuery";
import { useIsMossFreeAccount, useMossAccountLane } from "./useMossPayQuotaQuery";

function buildQuota(overrides: Partial<MossPayQuota> = {}): MossPayQuota {
  return {
    planCode: "free",
    billingModel: "weighted_credits_v1",
    usageLimits: [],
    quotaPolicyMode: "metered",
    periodStart: "2026-12-01T00:00:00.000Z",
    periodEnd: "2026-12-08T00:00:00.000Z",
    windowId: "window-1",
    windowSource: "provider-defined",
    windowDurationSeconds: 604_800,
    tokenLimit: 100_000,
    tokensUsed: 0,
    requestLimit: 500,
    requestsUsed: 0,
    creditBalance: 0,
    realtimeConfigured: false,
    realtimeModelAllowlist: [],
    realtimeCostLimitNanoUsd: 0,
    realtimeCostUsedNanoUsd: 0,
    realtimeCostReservedNanoUsd: 0,
    realtimeSessionLimit: 0,
    realtimeSessionsUsed: 0,
    realtimeEstimatedMinutesRemaining: 0,
    ...overrides,
  };
}

function renderHooks(input: {
  readonly quota?: MossPayQuota;
  readonly activeRealm?: "cn" | "global";
  readonly enterpriseActive?: boolean;
}): { readonly isFree: boolean; readonly lane: string | null } {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } },
  });
  const sessionId = "session-1" as MossAccountSessionId;
  const userId = "user-1" as MossAccountUserId;
  queryClient.setQueryData(serverMossAccountSessionQueryOptions().queryKey, {
    configured: true,
    aliyunSmsConfigured: true,
    smsProvider: "aliyun",
    authenticated: true,
    activeRealm: input.activeRealm ?? "cn",
    session: {
      id: sessionId,
      user: {
        id: userId,
        phoneNumber: "+8613800000000",
        displayName: "Moss",
        role: "member",
        status: "active",
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
        lastLoginAt: "2026-12-01T00:00:00.000Z",
      },
      createdAt: "2026-12-01T00:00:00.000Z",
      expiresAt: "2026-12-08T00:00:00.000Z",
      lastSeenAt: "2026-12-01T00:00:00.000Z",
    },
  });
  queryClient.setQueryData(serverMossCloudAccountStateQueryOptions().queryKey, {
    configured: true,
    authenticated: false,
    activeRealm: input.activeRealm ?? "cn",
    account: null,
    session: null,
    emailVerificationRequired: false,
    modelGatewayConfigured: true,
    authProvider: "supabase_google",
  });
  queryClient.setQueryData(serverMossEnterpriseKeyStateQueryOptions().queryKey, {
    configured: input.enterpriseActive === true,
    authenticated: input.enterpriseActive === true,
    active: input.enterpriseActive === true,
    keyPrefix: input.enterpriseActive ? "moss_ent_" : null,
    modelCount: input.enterpriseActive ? 14 : 0,
    verifiedAt: input.enterpriseActive ? "2026-12-01T00:00:00.000Z" : null,
  });
  if (input.quota) {
    const accountIdentity = `phone:${userId}:${sessionId}`;
    queryClient.setQueryData(
      serverMossPayQuotaQueryOptions({ enabled: true, accountIdentity }).queryKey,
      input.quota,
    );
  }

  let captured = { isFree: false, lane: null as string | null };
  function Probe() {
    captured = {
      isFree: useIsMossFreeAccount(),
      lane: useMossAccountLane(),
    };
    return null;
  }

  renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <Probe />
    </QueryClientProvider>,
  );
  return captured;
}

describe("useIsMossFreeAccount", () => {
  it("reads the server-returned isFreeAccount field and ignores local planCode/billingModel heuristics", () => {
    expect(
      renderHooks({
        quota: buildQuota({
          planCode: "pro",
          billingModel: "cost_budget_v1",
          quotaPolicyMode: "unlimited",
          isFreeAccount: true,
        }),
      }).isFree,
    ).toBe(true);

    expect(
      renderHooks({
        quota: buildQuota({
          planCode: "free",
          billingModel: "wallet_credits_v1",
          quotaPolicyMode: "metered",
          isFreeAccount: false,
        }),
      }).isFree,
    ).toBe(false);

    expect(
      renderHooks({
        quota: buildQuota({
          planCode: "starter",
          billingModel: "wallet_credits_v1",
          isFreeAccount: false,
        }),
      }).isFree,
    ).toBe(false);
  });

  it("returns false when quota is absent or does not set isFreeAccount", () => {
    expect(renderHooks({}).isFree).toBe(false);
    expect(renderHooks({ quota: buildQuota({ planCode: "free" }) }).isFree).toBe(false);
  });

  it("resolves lane from quota.accountLane first, then enterprise/realm", () => {
    expect(
      renderHooks({
        quota: buildQuota({ accountLane: "global", isFreeAccount: true }),
        activeRealm: "cn",
      }).lane,
    ).toBe("global");
    expect(
      renderHooks({
        quota: buildQuota({ isFreeAccount: false }),
        enterpriseActive: true,
        activeRealm: "cn",
      }).lane,
    ).toBe("enterprise");
    expect(renderHooks({ activeRealm: "cn" }).lane).toBe("cn");
  });
});
