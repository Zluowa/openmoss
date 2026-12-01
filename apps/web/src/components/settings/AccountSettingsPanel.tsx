// FILE: AccountSettingsPanel.tsx
// Purpose: Settings → Account panel. Houses all functionality moved from the removed
//          full-page `/account` screen: phone/Google/enterprise account status,
//          sign-in methods (`MossAccessLanesPanel`), saved Google accounts,
//          membership and usage (`MossPayPanel`), the usage and plan shortcut, and sign-out.
// Layer: Settings UI components

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { MossAccessLanesPanel } from "~/components/auth/MossAccessLanesPanel";
import type { MossAccountView } from "~/components/auth/mossAccountRoutes.logic";
import { MossAuthLoading } from "~/components/auth/MossAuthShell";
import { mossCloudAuthErrorMessage } from "~/components/auth/mossCloudAuth.logic";
import { mossEnterpriseKeyStatusNotice } from "~/components/auth/mossEnterpriseKey.logic";
import { MossPayPanel } from "~/components/auth/MossPayPanel";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossCloudAccountsQueryOptions,
  serverMossCloudLogoutMutationOptions,
  serverMossCloudRemoveAccountMutationOptions,
  serverMossCloudSelectAccountMutationOptions,
  serverMossEnterpriseKeySignOutMutationOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossLogoutMutationOptions,
} from "~/components/auth/mossServerReactQuery";
import { getProfileCopy } from "~/components/profile/profileCopy";
import { ProfileAvatar } from "~/components/profile/ProfileAvatar";
import { ENTERPRISE_KEY_ACCOUNT_NAME, useAccountAvatar } from "~/components/SidebarAccountMenu";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Button, buttonVariants } from "~/components/ui/button";
import { ArrowLeftIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { closeSettings, type SettingsOpenRequest } from "~/settingsDialogStore";
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsListRow,
  SettingsSectionShell,
} from "./SettingsPanelPrimitives";
import { useGT, msg, T } from "gt-react";
import { m } from "~/i18n/catalog";

function formatSessionDate(value: string, locale: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return m(msg("Unknown", { $locale: locale }));
  }
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function AccountSettingsPanel({
  accountView,
  onNavigate,
}: {
  readonly accountView?: MossAccountView | undefined;
  readonly onNavigate?: (request: SettingsOpenRequest) => void;
}) {
  const { locale } = useTranslation();
  const copy = getProfileCopy(locale);
  const navigate = useNavigate();
  const [subView, setSubView] = useState<MossAccountView | null>(accountView ?? null);

  useEffect(() => {
    setSubView(accountView ?? null);
  }, [accountView]);

  const phoneQuery = useQuery(serverMossAccountSessionQueryOptions());
  const cloudQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const enterpriseQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());

  const openUsage = () => {
    if (onNavigate) {
      onNavigate({ section: "usage" });
    }
  };

  const openProfile = () => {
    closeSettings();
    void navigate({ to: "/profile" });
  };

  const openLogin = (addAccount = false) => {
    closeSettings();
    if (addAccount) {
      void navigate({ to: "/login", search: { add: true } });
      return;
    }
    void navigate({ to: "/login" });
  };

  if (subView === "google") {
    return (
      <MossCloudAccountSettingsBody
        canReturnToPhone={Boolean(phoneQuery.data?.authenticated)}
        onBackToPhone={() => setSubView(null)}
        onOpenLogin={openLogin}
        onOpenProfile={openProfile}
        onOpenUsage={openUsage}
      />
    );
  }

  if (phoneQuery.isPending || enterpriseQuery.isPending) {
    return <MossAuthLoading label={copy.accountSettings.loading} />;
  }

  if (phoneQuery.data?.authenticated) {
    return (
      <MossPhoneAccountSettingsBody
        onManageGoogle={() => setSubView("google")}
        onOpenLogin={() => openLogin(false)}
        onOpenProfile={openProfile}
        onOpenUsage={openUsage}
      />
    );
  }

  if (enterpriseQuery.data?.authenticated && !cloudQuery.data?.authenticated) {
    return (
      <MossEnterpriseAccountSettingsBody
        onManageGoogle={() => setSubView("google")}
        onOpenLogin={() => openLogin(false)}
        onOpenProfile={openProfile}
      />
    );
  }

  return (
    <MossCloudAccountSettingsBody
      canReturnToPhone={false}
      onOpenLogin={openLogin}
      onOpenProfile={openProfile}
      onOpenUsage={openUsage}
    />
  );
}

function AccountIdentityBanner({
  eyebrow,
  title,
  subtitle,
  monoTitle = false,
  onOpenProfile,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly subtitle?: string | undefined;
  readonly monoTitle?: boolean;
  readonly onOpenProfile: () => void;
}) {
  const { locale } = useTranslation();
  const copy = getProfileCopy(locale);
  // The same avatar as the rail, the account menu and the profile.
  const avatar = useAccountAvatar();

  return (
    <div data-testid="settings-account-summary">
      <SettingsSectionShell title={eyebrow}>
        <SettingsCard>
          <SettingsListRow
            leading={
              <ProfileAvatar
                initials={avatar.initials}
                color={avatar.color}
                image={avatar.image}
                className="size-8 shrink-0 border border-border/60"
                textClassName="text-ui-sm"
              />
            }
            title={<span className={cn(monoTitle && "font-mono")}>{title}</span>}
            description={subtitle ? <span className="block truncate">{subtitle}</span> : undefined}
            actions={
              <Button type="button" variant="outline" size="xs" onClick={onOpenProfile}>
                {copy.accountSettings.openProfile}
              </Button>
            }
          />
        </SettingsCard>
      </SettingsSectionShell>
    </div>
  );
}

function MossPhoneAccountSettingsBody({
  onManageGoogle,
  onOpenLogin,
  onOpenProfile,
  onOpenUsage,
}: {
  readonly onManageGoogle: () => void;
  readonly onOpenLogin: () => void;
  readonly onOpenProfile: () => void;
  readonly onOpenUsage: () => void;
}) {
  const gt = useGT();

  const { locale } = useTranslation();
  const copy = getProfileCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accountQuery = useQuery(serverMossAccountSessionQueryOptions());
  const logoutMutation = useMutation(serverMossLogoutMutationOptions({ queryClient }));
  const session = accountQuery.data?.session;

  if (accountQuery.isPending) {
    return <MossAuthLoading label={copy.accountSettings.loading} />;
  }
  if (accountQuery.isError) {
    return (
      <Alert variant="error">
        <AlertDescription>
          <T>Couldn’t load the phone number account. Try again.</T>
        </AlertDescription>
      </Alert>
    );
  }
  if (!session) {
    return (
      <SettingsCard>
        <SettingsListRow
          title={copy.accountSettings.signedOutTitle}
          actions={
            <Button type="button" size="xs" variant="outline" onClick={onOpenLogin}>
              {copy.signIn}
            </Button>
          }
        />
      </SettingsCard>
    );
  }

  return (
    <div className="flex min-w-0 flex-col *:not-first:mt-4" data-testid="settings-account-phone">
      <AccountIdentityBanner
        eyebrow={gt("Moss account")}
        title={session.user.displayName ?? session.user.phoneNumber}
        subtitle={gt("{phoneNumber} · Phone number verified", {
          phoneNumber: session.user.phoneNumber,
        })}
        onOpenProfile={onOpenProfile}
      />

      <MossAccessLanesPanel onNavigateToAuth={closeSettings} onManageGoogle={onManageGoogle} />

      <MossPayPanel />

      <SettingsCard>
        <SettingsListRow
          title={copy.accountSettings.usageAndCreditsTitle}
          actions={
            <Button type="button" onClick={onOpenUsage} size="xs" variant="outline">
              {copy.accountSettings.openUsage}
            </Button>
          }
        />
      </SettingsCard>

      <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-t border-border/70 pt-5">
        <p aria-live="polite" className="text-ui-sm text-muted-foreground" role="status">
          {logoutMutation.isPending ? copy.accountSettings.signingOut : null}
        </p>
        <Button
          type="button"
          disabled={logoutMutation.isPending}
          onClick={() =>
            logoutMutation.mutate(undefined, {
              onSuccess: () => {
                closeSettings();
                void navigate({ to: "/login", replace: true });
              },
            })
          }
          variant="outline"
        >
          {copy.accountSettings.signOut}
        </Button>
      </section>
    </div>
  );
}

function MossCloudAccountSettingsBody({
  canReturnToPhone,
  onBackToPhone,
  onOpenLogin,
  onOpenProfile,
  onOpenUsage,
}: {
  readonly canReturnToPhone: boolean;
  readonly onBackToPhone?: () => void;
  readonly onOpenLogin: (addAccount?: boolean) => void;
  readonly onOpenProfile: () => void;
  readonly onOpenUsage: () => void;
}) {
  const gt = useGT();

  const { locale } = useTranslation();
  const copy = getProfileCopy(locale);
  const queryClient = useQueryClient();
  const accountQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const accountsQuery = useQuery(serverMossCloudAccountsQueryOptions());
  const selectMutation = useMutation(serverMossCloudSelectAccountMutationOptions({ queryClient }));
  const removeMutation = useMutation(serverMossCloudRemoveAccountMutationOptions({ queryClient }));
  const logoutMutation = useMutation(serverMossCloudLogoutMutationOptions({ queryClient }));

  const state = accountQuery.data;
  const account = state?.account;
  const accounts = accountsQuery.data?.accounts ?? [];
  const operationError = selectMutation.error ?? removeMutation.error ?? logoutMutation.error;

  if (accountQuery.isPending || accountsQuery.isPending) {
    return <MossAuthLoading label={copy.accountSettings.loading} />;
  }

  if (accountQuery.isError || accountsQuery.isError) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="error">
          <AlertTitle>{copy.accountSettings.loadFailedTitle}</AlertTitle>
        </Alert>
        <div>
          <Button
            type="button"
            onClick={() => {
              void accountQuery.refetch();
              void accountsQuery.refetch();
            }}
            variant="outline"
            size="sm"
          >
            {copy.accountSettings.retry}
          </Button>
        </div>
      </div>
    );
  }

  if (!state?.configured) {
    return (
      <div className="flex flex-col gap-4">
        {canReturnToPhone && onBackToPhone ? (
          <div>
            <Button type="button" variant="ghost" size="sm" onClick={onBackToPhone}>
              <ArrowLeftIcon className="size-4" />
              {copy.accountSettings.backToPhoneAccount}
            </Button>
          </div>
        ) : null}
        <SettingsEmptyState>{copy.accountSettings.signInUnavailable}</SettingsEmptyState>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col *:not-first:mt-4" data-testid="settings-account-cloud">
      {canReturnToPhone && onBackToPhone ? (
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={onBackToPhone}>
            <ArrowLeftIcon className="size-4" />
            {copy.accountSettings.backToPhoneAccount}
          </Button>
        </div>
      ) : null}

      {account ? (
        <AccountIdentityBanner
          eyebrow="Moss"
          title={account.displayName ?? account.email}
          subtitle={
            account.emailVerified
              ? copy.accountSettings.verified
              : copy.accountSettings.verificationNeeded
          }
          onOpenProfile={onOpenProfile}
        />
      ) : (
        <SettingsCard>
          <SettingsListRow
            title={copy.accountSettings.signedOutTitle}
            actions={
              <Button type="button" variant="outline" size="xs" onClick={() => onOpenLogin(false)}>
                {copy.signIn}
              </Button>
            }
          />
        </SettingsCard>
      )}

      {operationError ? (
        <Alert variant="error">
          <AlertTitle>{copy.accountSettings.actionFailed}</AlertTitle>
          <AlertDescription>
            {mossCloudAuthErrorMessage(operationError, "account")}
          </AlertDescription>
        </Alert>
      ) : null}

      {account ? <MossAccessLanesPanel onNavigateToAuth={closeSettings} /> : null}

      <SettingsSectionShell
        title={copy.accountSettings.googleAccountsTitle}
        action={
          <Link
            className={cn(buttonVariants({ size: "xs", variant: "outline" }), "shrink-0")}
            onClick={closeSettings}
            search={{ add: true }}
            to="/login"
          >
            {copy.accountSettings.addAccount}
          </Link>
        }
      >
        {accounts.length === 0 ? (
          <SettingsEmptyState>{copy.accountSettings.noSavedAccounts}</SettingsEmptyState>
        ) : (
          <SettingsCard>
            {accounts.map((saved) => {
              const busy =
                (selectMutation.isPending && selectMutation.variables?.accountId === saved.id) ||
                (removeMutation.isPending && removeMutation.variables?.accountId === saved.id);
              return (
                <SettingsListRow
                  key={saved.id}
                  leading={
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-ui-sm font-medium"
                    >
                      {saved.email.slice(0, 1).toUpperCase()}
                    </span>
                  }
                  title={saved.displayName ?? saved.email}
                  description={
                    <span className="block truncate">
                      {saved.email} ·{" "}
                      {saved.selected
                        ? copy.accountSettings.current
                        : saved.sessionAvailable
                          ? copy.accountSettings.ready
                          : copy.accountSettings.signInAgain}
                    </span>
                  }
                  actions={
                    <>
                      {saved.selected ? (
                        <Button
                          type="button"
                          aria-label={gt("Use {email}", { email: saved.email })}
                          disabled
                          size="xs"
                          variant="outline"
                        >
                          {copy.accountSettings.current}
                        </Button>
                      ) : saved.sessionAvailable ? (
                        <Button
                          type="button"
                          aria-label={gt("Use {email}", { email: saved.email })}
                          disabled={busy || selectMutation.isPending || removeMutation.isPending}
                          onClick={() => selectMutation.mutate({ accountId: saved.id })}
                          size="xs"
                          variant="outline"
                        >
                          {selectMutation.isPending &&
                          selectMutation.variables?.accountId === saved.id
                            ? copy.accountSettings.switching
                            : copy.accountSettings.use}
                        </Button>
                      ) : (
                        <Link
                          aria-label={gt("Use {email}", { email: saved.email })}
                          className={buttonVariants({ size: "xs", variant: "outline" })}
                          onClick={closeSettings}
                          search={{ add: true }}
                          to="/login"
                        >
                          {copy.signIn}
                        </Link>
                      )}
                      <Button
                        type="button"
                        aria-label={gt("Remove {email}", { email: saved.email })}
                        disabled={busy || selectMutation.isPending || removeMutation.isPending}
                        onClick={() => removeMutation.mutate({ accountId: saved.id })}
                        size="xs"
                        variant="outline"
                      >
                        {removeMutation.isPending &&
                        removeMutation.variables?.accountId === saved.id
                          ? copy.accountSettings.removing
                          : copy.accountSettings.remove}
                      </Button>
                    </>
                  }
                />
              );
            })}
          </SettingsCard>
        )}
      </SettingsSectionShell>

      {account && state.session ? <MossPayPanel /> : null}
      {account && state.session ? (
        <SettingsCard>
          <SettingsListRow
            title={copy.accountSettings.usageAndCreditsTitle}
            actions={
              <Button type="button" onClick={onOpenUsage} size="xs" variant="outline">
                {copy.accountSettings.openUsage}
              </Button>
            }
          />
        </SettingsCard>
      ) : null}

      {account && state.session ? (
        <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-t border-border/70 pt-5">
          <p aria-live="polite" className="text-ui-sm text-muted-foreground" role="status">
            {logoutMutation.isPending
              ? copy.accountSettings.signingOut
              : copy.accountSettings.sessionExpires(
                  formatSessionDate(state.session.expiresAt, locale),
                )}
          </p>
          <Button
            type="button"
            disabled={
              logoutMutation.isPending || selectMutation.isPending || removeMutation.isPending
            }
            onClick={() => logoutMutation.mutate()}
            variant="outline"
          >
            {copy.accountSettings.signOut}
          </Button>
        </section>
      ) : null}
    </div>
  );
}

function MossEnterpriseAccountSettingsBody({
  onManageGoogle,
  onOpenLogin,
  onOpenProfile,
}: {
  readonly onManageGoogle: () => void;
  readonly onOpenLogin: () => void;
  readonly onOpenProfile: () => void;
}) {
  const gt = useGT();
  const { format, locale } = useTranslation();
  const copy = getProfileCopy(locale);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const stateQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  const signOut = useMutation(serverMossEnterpriseKeySignOutMutationOptions({ queryClient }));
  const state = stateQuery.data;
  const statusNotice = mossEnterpriseKeyStatusNotice(state?.modelGatewayStatus);

  if (stateQuery.isPending) {
    return <MossAuthLoading label={copy.accountSettings.loading} />;
  }
  if (!state?.authenticated) {
    return (
      <SettingsCard>
        <SettingsListRow
          title={copy.accountSettings.signedOutTitle}
          actions={
            <Button type="button" size="xs" variant="outline" onClick={onOpenLogin}>
              {copy.signIn}
            </Button>
          }
        />
      </SettingsCard>
    );
  }

  return (
    <div
      className="flex min-w-0 flex-col *:not-first:mt-4"
      data-testid="settings-account-enterprise"
    >
      <AccountIdentityBanner
        eyebrow={gt("Moss enterprise account")}
        title={ENTERPRISE_KEY_ACCOUNT_NAME}
        subtitle={
          state.modelCount > 0
            ? format("settings.account.enterpriseModelCount", { count: state.modelCount })
            : undefined
        }
        onOpenProfile={onOpenProfile}
      />

      {statusNotice ? (
        <Alert role="alert" variant="error">
          <AlertDescription>{statusNotice}</AlertDescription>
        </Alert>
      ) : null}

      <MossAccessLanesPanel onNavigateToAuth={closeSettings} onManageGoogle={onManageGoogle} />

      <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 border-t border-border/70 pt-5">
        <p className="text-ui-sm text-muted-foreground" role="status">
          {signOut.isPending ? copy.accountSettings.signingOut : null}
        </p>
        <Button
          type="button"
          disabled={signOut.isPending}
          onClick={() =>
            signOut.mutate(undefined, {
              onSuccess: () => {
                closeSettings();
                void navigate({ to: "/login", replace: true });
              },
            })
          }
          variant="outline"
        >
          {copy.accountSettings.signOut}
        </Button>
      </section>
    </div>
  );
}
