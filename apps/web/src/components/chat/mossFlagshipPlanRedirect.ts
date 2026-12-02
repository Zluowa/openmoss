import type { ThreadId } from "@moss/contracts";
import { isMossFlagshipModelRequiredError } from "@moss/shared/mossRealmCatalog";

export const MOSS_PLANS_ROUTE = "/membership?focus=plans";

const armedLiveTurnThreads = new Set<ThreadId>();

export function handleMossFlagshipPlanError(input: {
  readonly threadId: ThreadId | null;
  readonly error: unknown;
  readonly openPlans: () => void;
}): boolean {
  if (!isMossFlagshipModelRequiredError(input.error)) {
    return false;
  }
  if (input.threadId) {
    armedLiveTurnThreads.delete(input.threadId);
  }
  input.openPlans();
  return true;
}

export function syncHandledMossFlagshipPlanError(input: {
  readonly threadId: ThreadId | null;
  readonly error: string | null | undefined;
  readonly isLiveTurn: boolean;
  readonly openPlans: () => void;
}): boolean {
  if (!input.threadId) return false;
  if (input.isLiveTurn) {
    armedLiveTurnThreads.add(input.threadId);
    return false;
  }
  if (!armedLiveTurnThreads.has(input.threadId)) {
    return false;
  }
  armedLiveTurnThreads.delete(input.threadId);
  const error = input.error ?? null;
  if (!error || !isMossFlagshipModelRequiredError(error)) {
    return false;
  }
  input.openPlans();
  return true;
}

export function disarmMossFlagshipPlanRedirect(threadId: ThreadId | null): void {
  if (threadId) {
    armedLiveTurnThreads.delete(threadId);
  }
}

export function resetHandledMossFlagshipPlanErrors(): void {
  armedLiveTurnThreads.clear();
}
