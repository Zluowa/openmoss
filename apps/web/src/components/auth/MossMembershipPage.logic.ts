// FILE: MossMembershipPage.logic.ts
// Purpose: Pure membership-catalog presentation rules kept outside the React refresh boundary.

import type { MossPayCatalog, MossPayPlan } from "@moss/contracts";

import type { MossLocaleCode } from "~/uiLocale";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

/** A catalog that says plans can't be sold wins over the rail implied by the signed-in account. */
export function mossPlansPurchasable(
  catalog: Pick<MossPayCatalog, "plansPurchasable"> | null | undefined,
): boolean {
  return catalog?.plansPurchasable !== false;
}

export function isBuiltInFreeMossPlanCode(planCode: string | null | undefined): boolean {
  const normalized = planCode?.trim().toLocaleLowerCase("en-US") ?? "";
  return normalized === "starter-trial" || normalized === "free";
}

export function isCurrentMossPlan(
  currentPlanCode: string | null | undefined,
  candidatePlanCode: string,
): boolean {
  const current = currentPlanCode?.trim() ?? "";
  return current.length > 0 && current === candidatePlanCode;
}

export function visibleMossMembershipPlans(plans: readonly MossPayPlan[]): readonly MossPayPlan[] {
  return plans
    .filter((plan) => plan.monthlyPriceCny > 0)
    .toSorted((left, right) => left.sortOrder - right.sortOrder);
}

/** The smallest paid plan's monthly price: every plan's usage is a multiple of it. */
export function mossMembershipBasePriceCny(
  plans: readonly Pick<MossPayPlan, "monthlyPriceCny">[],
): number {
  const prices = plans
    .map((plan) => plan.monthlyPriceCny)
    .filter((price) => Number.isFinite(price) && price > 0);
  return prices.length > 0 ? Math.min(...prices) : 0;
}

/**
 * Plans are named by how much usage they give, as a multiple of the smallest plan ("Moss 4×"),
 * never by price. A plan's usage budget is proportional to its price (`moss_plans`
 * `usage_cost_budget_bps`), so the price ratio is the usage ratio.
 */
export function mossMembershipPlanName(
  plan: Pick<MossPayPlan, "code" | "displayName" | "monthlyPriceCny">,
  plans: readonly Pick<MossPayPlan, "monthlyPriceCny">[],
): string {
  const basePriceCny = mossMembershipBasePriceCny(plans);
  if (plan.monthlyPriceCny <= 0 || basePriceCny <= 0) return plan.displayName;
  return `Moss ${mossMembershipAgentUsageMultiplier(plan, basePriceCny)}×`;
}

/** A top-up pack is named by its size as a multiple of the smallest pack, never by price. */
export function mossPointPackageMultiple(
  pack: { readonly points: number },
  packs: readonly { readonly points: number }[],
): number {
  const sizes = packs.map((item) => item.points).filter((points) => points > 0);
  const smallest = sizes.length > 0 ? Math.min(...sizes) : 0;
  if (smallest <= 0 || pack.points <= 0) return 1;
  return Math.round((pack.points / smallest) * 10) / 10;
}

export function mossMembershipAgentUsageMultiplier(
  plan: Pick<MossPayPlan, "monthlyPriceCny">,
  basicMonthlyPriceCny: number,
): number {
  if (
    !Number.isFinite(plan.monthlyPriceCny) ||
    plan.monthlyPriceCny <= 0 ||
    !Number.isFinite(basicMonthlyPriceCny) ||
    basicMonthlyPriceCny <= 0
  ) {
    return 1;
  }
  return Math.max(1, Math.floor(plan.monthlyPriceCny / basicMonthlyPriceCny));
}

export function safeMossPayOrderErrorMessage(_error: unknown, locale: MossLocaleCode): string {
  return m(
    msg("The payment service is temporarily unavailable. Try again shortly.", { $locale: locale }),
  );
}
