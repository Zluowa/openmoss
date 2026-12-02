import { ThreadId } from "@moss/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  handleMossFlagshipPlanError,
  resetHandledMossFlagshipPlanErrors,
  syncHandledMossFlagshipPlanError,
} from "./mossFlagshipPlanRedirect";

describe("mossFlagshipPlanRedirect", () => {
  beforeEach(resetHandledMossFlagshipPlanErrors);

  it("opens the plans page when receiving flagship_model_requires_paid_plan", () => {
    const openPlans = vi.fn();
    const threadId = ThreadId.makeUnsafe("thread-1");

    expect(
      handleMossFlagshipPlanError({
        threadId,
        error:
          '403 {"error":{"code":"flagship_model_requires_paid_plan","message":"Upgrade required"}}',
        openPlans,
      }),
    ).toBe(true);
    expect(openPlans).toHaveBeenCalledTimes(1);
  });

  it("ignores unrelated errors", () => {
    const openPlans = vi.fn();
    const threadId = ThreadId.makeUnsafe("thread-1");

    expect(
      handleMossFlagshipPlanError({
        threadId,
        error: "The model service timed out.",
        openPlans,
      }),
    ).toBe(false);
    expect(openPlans).not.toHaveBeenCalled();
  });

  it("never opens plans from a stored flagship error, and opens once only when a live turn fails", () => {
    const openPlans = vi.fn();
    const threadId = ThreadId.makeUnsafe("thread-1");
    const error = "flagship_model_requires_paid_plan";

    // Opening an old conversation with a stored flagship error does not redirect.
    expect(
      syncHandledMossFlagshipPlanError({ threadId, error, isLiveTurn: false, openPlans }),
    ).toBe(false);
    expect(openPlans).not.toHaveBeenCalled();

    // Hydrating from null -> stored error without an active turn does not redirect.
    const thread2 = ThreadId.makeUnsafe("thread-2");
    expect(
      syncHandledMossFlagshipPlanError({
        threadId: thread2,
        error: null,
        isLiveTurn: false,
        openPlans,
      }),
    ).toBe(false);
    expect(
      syncHandledMossFlagshipPlanError({
        threadId: thread2,
        error,
        isLiveTurn: false,
        openPlans,
      }),
    ).toBe(false);
    expect(openPlans).not.toHaveBeenCalled();

    // A live turn that transitions to a flagship refusal opens plans once.
    expect(
      syncHandledMossFlagshipPlanError({
        threadId,
        error: null,
        isLiveTurn: true,
        openPlans,
      }),
    ).toBe(false);
    expect(
      syncHandledMossFlagshipPlanError({
        threadId,
        error,
        isLiveTurn: false,
        openPlans,
      }),
    ).toBe(true);
    expect(openPlans).toHaveBeenCalledTimes(1);

    // Returning to the stored error later never opens plans again.
    expect(
      syncHandledMossFlagshipPlanError({
        threadId,
        error,
        isLiveTurn: false,
        openPlans,
      }),
    ).toBe(false);
    expect(openPlans).toHaveBeenCalledTimes(1);
  });
});
