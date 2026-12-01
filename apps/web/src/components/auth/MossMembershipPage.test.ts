import type { MossPayPlan } from "@moss/contracts";
import { describe, expect, it } from "vitest";

import {
  isCurrentMossPlan,
  mossMembershipAgentUsageMultiplier,
  mossMembershipPlanName,
  mossPointPackageMultiple,
  mossPlansPurchasable,
  visibleMossMembershipPlans,
} from "./MossMembershipPage.logic";

function plan(code: string, sortOrder: number, monthlyPriceCny = 4_900): MossPayPlan {
  return {
    code,
    displayName: code,
    monthlyPriceCny,
    monthlyCreditLimit: 87,
    fiveHourCreditLimit: 12,
    weeklyCreditLimit: 24,
    standardTaskEstimate: 30,
    billingModel: "weighted_credits_v1",
    monthlyTokenLimit: 5_000_000,
    monthlyRequestLimit: 2_000,
    modelAllowlist: [],
    monthlyRealtimeCostLimitNanoUsd: 0,
    monthlyRealtimeSessionLimit: 0,
    realtimeModelAllowlist: [],
    estimatedRealtimeMinutes: 0,
    sortOrder,
  };
}

describe("Moss membership catalog rules", () => {
  it("closes plans only when the catalog says so", () => {
    expect(mossPlansPurchasable({ plansPurchasable: false })).toBe(false);
    expect(mossPlansPurchasable({ plansPurchasable: true })).toBe(true);
    // A public listing or a deployment that hasn't said is not a closed shop.
    expect(mossPlansPurchasable({})).toBe(true);
    expect(mossPlansPurchasable(undefined)).toBe(true);
  });

  it("marks a plan current only for an exact authoritative plan code", () => {
    expect(isCurrentMossPlan("basic", "basic")).toBe(true);
    expect(isCurrentMossPlan("starter-trial", "basic")).toBe(false);
    expect(isCurrentMossPlan(null, "basic")).toBe(false);
  });

  it("names plans by their usage multiple, never by price", () => {
    const plans = [
      { monthlyPriceCny: 4_900 },
      { monthlyPriceCny: 9_900 },
      { monthlyPriceCny: 69_900 },
    ];
    expect(
      mossMembershipPlanName(
        { code: "basic", displayName: "Basic", monthlyPriceCny: 4_900 },
        plans,
      ),
    ).toBe("Moss 1×");
    expect(
      mossMembershipPlanName({ code: "max", displayName: "最大", monthlyPriceCny: 69_900 }, plans),
    ).toBe("Moss 14×");
    expect(
      mossMembershipPlanName({ code: "free", displayName: "Free", monthlyPriceCny: 0 }, plans),
    ).toBe("Free");
  });

  it("names top-up packs by size against the smallest pack", () => {
    const packs = [{ points: 100 }, { points: 550 }, { points: 1_200 }];
    expect(packs.map((pack) => mossPointPackageMultiple(pack, packs))).toEqual([1, 5.5, 12]);
  });

  it("expresses Agent usage as a price-backed multiple of Basic", () => {
    expect(mossMembershipAgentUsageMultiplier({ monthlyPriceCny: 4_900 }, 4_900)).toBe(1);
    expect(mossMembershipAgentUsageMultiplier({ monthlyPriceCny: 9_900 }, 4_900)).toBe(2);
    expect(mossMembershipAgentUsageMultiplier({ monthlyPriceCny: 19_900 }, 4_900)).toBe(4);
    expect(mossMembershipAgentUsageMultiplier({ monthlyPriceCny: 69_900 }, 4_900)).toBe(14);
    expect(mossMembershipAgentUsageMultiplier({ monthlyPriceCny: Number.NaN }, 4_900)).toBe(1);
  });

  it("keeps only priced personal SKUs and preserves server ordering", () => {
    expect(
      visibleMossMembershipPlans([
        plan("max", 40),
        plan("trial", 0, 0),
        plan("basic", 10),
        plan("plus", 20),
      ]).map((entry) => entry.code),
    ).toEqual(["basic", "plus", "max"]);
  });
});
