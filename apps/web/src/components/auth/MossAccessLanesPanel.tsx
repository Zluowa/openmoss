import { MOSS_ACCESS_LANES, type MossAccessLane } from "@moss/shared/mossRealmCatalog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import {
  SettingsCard,
  SettingsListRow,
  SettingsSectionShell,
} from "~/components/settings/SettingsPanelPrimitives";
import { Alert, AlertDescription } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import {
  isMossAccessLaneSignedIn,
  MOSS_ACCESS_LANE_METHOD,
  mossAccessLaneSwitchTarget,
  resolveActiveMossAccessLane,
} from "./mossAccessLanes.logic";
import { mossEnterpriseKeyErrorMessage } from "./mossEnterpriseKey.logic";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossEnterpriseKeyActivateMutationOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossSelectRealmMutationOptions,
} from "./mossServerReactQuery";
import { T, useGT, useMessages } from "gt-react";

const SIGN_IN_ROUTE: Readonly<
  Record<MossAccessLane, "/login" | "/login/email" | "/login/api-key">
> = {
  cn: "/login",
  global: "/login/email",
  enterprise: "/login/api-key",
};

/**
 * Every sign-in lane with its reach and status. Exactly one lane powers the
 * managed Moss models at a time; switching keeps the other lanes signed in.
 */
export function MossAccessLanesPanel({
  onNavigateToAuth,
  onManageGoogle,
}: {
  readonly onNavigateToAuth?: () => void;
  readonly onManageGoogle?: () => void;
} = {}) {
  const gt = useGT();
  const m = useMessages();

  const queryClient = useQueryClient();
  const phone = useQuery(serverMossAccountSessionQueryOptions());
  const cloud = useQuery(serverMossCloudAccountStateQueryOptions());
  const enterprise = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  const selectRealm = useMutation(serverMossSelectRealmMutationOptions({ queryClient }));
  const activateKey = useMutation(serverMossEnterpriseKeyActivateMutationOptions({ queryClient }));
  const states = { phone: phone.data, cloud: cloud.data, enterprise: enterprise.data };
  const active = resolveActiveMossAccessLane(states);
  const switching = selectRealm.isPending || activateKey.isPending;
  const switchError = selectRealm.error
    ? gt("Couldn’t switch the sign-in method. Try again.")
    : activateKey.error
      ? mossEnterpriseKeyErrorMessage(activateKey.error)
      : null;

  const switchTo = (lane: MossAccessLane) => {
    const target = mossAccessLaneSwitchTarget(lane);
    if (target.kind === "key") activateKey.mutate();
    else selectRealm.mutate({ realm: target.realm });
  };

  return (
    <SettingsSectionShell title={gt("Sign-in method")}>
      <SettingsCard>
        {MOSS_ACCESS_LANES.map((lane) => {
          const signedIn = isMossAccessLaneSignedIn(lane, states);
          const isActive = active === lane;
          return (
            <SettingsListRow
              key={lane}
              title={
                <span className="flex items-center gap-2">
                  {m(MOSS_ACCESS_LANE_METHOD[lane])}
                  {isActive ? (
                    <Badge>
                      <T>In use</T>
                    </Badge>
                  ) : null}
                </span>
              }
              actions={
                <>
                  {signedIn && !isActive ? (
                    <Button
                      disabled={switching}
                      onClick={() => switchTo(lane)}
                      size="xs"
                      variant="outline"
                    >
                      <T>Switch to this method</T>
                    </Button>
                  ) : null}
                  {lane === "enterprise" && signedIn ? (
                    <Button
                      render={<Link onClick={onNavigateToAuth} to="/login/api-key" />}
                      size="xs"
                      variant="outline"
                    >
                      <T>Manage</T>
                    </Button>
                  ) : null}
                  {lane === "global" && signedIn ? (
                    onManageGoogle ? (
                      <Button onClick={onManageGoogle} size="xs" variant="outline">
                        <T>Manage</T>
                      </Button>
                    ) : (
                      <Button
                        render={
                          <Link
                            onClick={onNavigateToAuth}
                            search={{ accountView: "google" }}
                            to="/account"
                          />
                        }
                        size="xs"
                        variant="outline"
                      >
                        <T>Manage</T>
                      </Button>
                    )
                  ) : null}
                  {!signedIn ? (
                    <Button
                      render={
                        lane === "cn" ? (
                          <Link
                            onClick={onNavigateToAuth}
                            search={{ add: "phone" }}
                            to={SIGN_IN_ROUTE[lane]}
                          />
                        ) : (
                          <Link onClick={onNavigateToAuth} to={SIGN_IN_ROUTE[lane]} />
                        )
                      }
                      size="xs"
                      variant="outline"
                    >
                      <T>Sign in</T>
                    </Button>
                  ) : null}
                </>
              }
            />
          );
        })}
      </SettingsCard>
      {switchError ? (
        <Alert role="alert" variant="error">
          <AlertDescription>{switchError}</AlertDescription>
        </Alert>
      ) : null}
    </SettingsSectionShell>
  );
}
