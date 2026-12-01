// FILE: mossAccessLanes.logic.ts
// Purpose: One description of the three Moss sign-in lanes for every account
// surface (login, account page, settings). The lane itself — gateway realm and
// model scope — is defined in @moss/shared/mossRealmCatalog.
import type {
  MossAccountSessionState,
  MossCloudAccountState,
  MossEnterpriseKeyState,
} from "@moss/contracts";
import { MOSS_ACCESS_LANE_SPECS, type MossAccessLane } from "@moss/shared/mossRealmCatalog";
import { msg } from "gt-react";

/** How the user signs in, per lane: `msg()` strings, resolved with `m()` where shown. */
export const MOSS_ACCESS_LANE_METHOD: Readonly<Record<MossAccessLane, string>> = {
  cn: msg("Phone number"),
  global: msg("Google account"),
  enterprise: msg("Enterprise key"),
};

export interface MossAccessLaneStates {
  readonly phone: Pick<MossAccountSessionState, "authenticated" | "activeRealm"> | null | undefined;
  readonly cloud: Pick<MossCloudAccountState, "authenticated" | "activeRealm"> | null | undefined;
  readonly enterprise: Pick<MossEnterpriseKeyState, "authenticated" | "active"> | null | undefined;
}

export function isMossAccessLaneSignedIn(lane: MossAccessLane, states: MossAccessLaneStates) {
  switch (lane) {
    case "cn":
      return states.phone?.authenticated === true;
    case "global":
      return states.cloud?.authenticated === true;
    case "enterprise":
      return states.enterprise?.authenticated === true;
  }
}

/**
 * The lane that owns the managed Moss models right now. Only one lane is
 * active at a time; the most recent explicit sign-in or switch wins.
 */
export function resolveActiveMossAccessLane(states: MossAccessLaneStates): MossAccessLane | null {
  if (states.enterprise?.authenticated && states.enterprise.active) return "enterprise";
  if (states.cloud?.authenticated && states.cloud.activeRealm === "global") return "global";
  if (states.phone?.authenticated && states.phone.activeRealm === "cn") return "cn";
  return null;
}

/** Account sessions switch by realm; the enterprise key switches by activation. */
export function mossAccessLaneSwitchTarget(
  lane: MossAccessLane,
): { readonly kind: "realm"; readonly realm: "cn" | "global" } | { readonly kind: "key" } {
  return lane === "enterprise"
    ? { kind: "key" }
    : { kind: "realm", realm: MOSS_ACCESS_LANE_SPECS[lane].realm };
}
