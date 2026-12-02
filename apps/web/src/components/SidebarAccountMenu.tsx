// FILE: SidebarAccountMenu.tsx
// Purpose: Codex-style account controls in the bottom-left sidebar footer.
// Layer: Web UI
// Exports: SidebarAccountMenu, its testable view, and identity derivation helpers.

import type {
  MossAccountSessionState,
  MossCloudAccountState,
  MossCloudAccountSummary,
  MossEnterpriseKeyState,
  MossProfileState,
} from "@moss/contracts";
import { MOSS_GUIDE_PLUGIN_ID } from "@moss/shared/mossGuidePlugin";
import {
  serverMossAccountSessionQueryOptions,
  serverMossCloudAccountStateQueryOptions,
  serverMossCloudAccountsQueryOptions,
  serverMossCloudLogoutMutationOptions,
  serverMossEnterpriseKeySignOutMutationOptions,
  serverMossEnterpriseKeyStateQueryOptions,
  serverMossLogoutMutationOptions,
  serverMossPayCatalogQueryOptions,
  serverMossPayQuotaQueryOptions,
} from "~/components/auth/mossServerReactQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { CircleQuestionIcon, SettingsIcon, SparklesIcon, UserIcon } from "~/lib/icons";
import { GaugeIcon, LogInIcon, LogOutIcon } from "./auth/mossIcons";
import { resolveMossPayQuotaAccountIdentity } from "~/lib/mossPayQuotaIdentity";
import {
  type MossAccessLaneStates,
  resolveActiveMossAccessLane,
} from "./auth/mossAccessLanes.logic";

import { cn, isMacPlatform } from "~/lib/utils";
import { useTranslation } from "~/localization";

import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { ProfileAvatar } from "./profile/ProfileAvatar";
import { deriveProfileInitials } from "./profile/profileFormatting";
import { useResolvedMossProfileAvatar } from "./profile/useMossProfile";
import { useProfileAvatarColor } from "./profile/useProfileAvatarColor";
import { Menu, MenuGroup, MenuItem, MenuSeparator, MenuShortcut, MenuTrigger } from "./ui/menu";
import { SidebarMenuButton } from "./ui/sidebar";
import { toastManager } from "./ui/toast";
import { openSettings as openSettingsDialog } from "~/settingsDialogStore";
import { msg, useGT } from "gt-react";
import { m } from "~/i18n/catalog";

export type SidebarAccountIdentityKind =
  | "authenticated"
  | "saved"
  | "anonymous"
  | "loading"
  | "unavailable";

export interface SidebarAccountIdentity {
  readonly kind: SidebarAccountIdentityKind;
  readonly label: string;
  readonly initials: string;
  readonly title?: string;
  /** Optional unmasked label shown only inside the account menu. */
  readonly menuLabel?: string;
  /** Optional unmasked tooltip shown only inside the account menu. */
  readonly menuTitle?: string;
  /** False for an enterprise key: its plan is the enterprise's, nothing to buy here. */
  readonly canUpgrade?: boolean;
}

interface AccountIdentitySource {
  readonly displayName: string | null;
  readonly email: string;
}

function accountLabel(account: AccountIdentitySource): string {
  const displayName = account.displayName?.trim();
  return displayName || account.email;
}

function accountInitials(account: AccountIdentitySource): string {
  const displayName = account.displayName?.trim();
  const localPart = account.email.split("@", 1)[0]?.trim();
  const source = displayName || localPart || account.email;
  const words = source.split(/\s+/u).filter(Boolean);

  if (words.length > 1) {
    return words
      .slice(0, 2)
      .map((word) => Array.from(word)[0] ?? "")
      .join("")
      .toLocaleUpperCase();
  }

  return Array.from(source.replace(/\s+/gu, "")).slice(0, 2).join("").toLocaleUpperCase();
}

/**
 * A phone account's badge: its name's first letters, or nothing when it has no name. Digits of
 * the phone number ("17") mean nothing to the person, so an unnamed account shows a person glyph.
 */
function phoneAccountInitials(user: {
  readonly displayName: string | null;
  readonly phoneNumber: string;
}): string {
  const source = user.displayName?.trim();
  if (!source) return "";
  return Array.from(source.replace(/\s+/gu, "")).slice(0, 2).join("").toLocaleUpperCase();
}

/**
 * Keeps the account footer useful without exposing a phone number in the persistent sidebar.
 * Mainland China numbers retain their country prefix and the conventional first-three/last-four
 * display; other formats use the same first-three/last-four rule without guessing a country code.
 */
export function maskPhoneNumber(phoneNumber: string): string {
  const normalized = phoneNumber.trim().replace(/[^\d+]/gu, "");
  if (!normalized) return normalized;

  const hasMainlandChinaPrefix = normalized.startsWith("+86");
  const digits = normalized.replace(/\D/gu, "");
  const nationalDigits = hasMainlandChinaPrefix ? digits.slice(2) : digits;
  if (!nationalDigits) return normalized;

  const visiblePrefixLength = Math.min(3, Math.max(1, nationalDigits.length - 2));
  const visibleSuffixLength = Math.min(4, Math.max(1, nationalDigits.length - visiblePrefixLength));
  const prefix = nationalDigits.slice(0, visiblePrefixLength);
  const suffix = nationalDigits.slice(-visibleSuffixLength);
  const masked = `${prefix}****${suffix}`;

  if (hasMainlandChinaPrefix) return `+86 ${masked}`;
  return normalized.startsWith("+") ? `+${masked}` : masked;
}

/**
 * The lane the account footer speaks for: the one providing models right now,
 * or while none is, the first signed-in lane. Naming or signing out any other
 * lane would describe an account that isn't the one the chats are using.
 */
export function resolveSidebarAccountLane(states: MossAccessLaneStates) {
  return (
    resolveActiveMossAccessLane(states) ??
    (states.phone?.authenticated
      ? ("cn" as const)
      : states.cloud?.authenticated
        ? ("global" as const)
        : states.enterprise?.authenticated
          ? ("enterprise" as const)
          : null)
  );
}

const ENTERPRISE_KEY_ACCOUNT_NAME_MSG = msg("Enterprise key");

/** What an enterprise key is called wherever a person reads it; the key itself has no name. */
export function enterpriseKeyAccountName(): string {
  return m(ENTERPRISE_KEY_ACCOUNT_NAME_MSG);
}

export const ENTERPRISE_KEY_ACCOUNT_NAME = enterpriseKeyAccountName();

/** A name the person gave themselves on the profile page, or "" when they never did. */
export function customProfileName(profileState: MossProfileState | null | undefined): string {
  return profileState && profileState.profile.updatedAt !== null
    ? profileState.profile.displayName.trim()
    : "";
}

/**
 * The signed-in person as every avatar shows them: a name they chose wins over the account's
 * own name, and the initials follow the name on screen, so the rail, menu, account page and
 * profile draw the same badge.
 */
export function withCustomProfileName(
  identity: SidebarAccountIdentity,
  customName: string,
): SidebarAccountIdentity {
  if (!customName || identity.kind !== "authenticated") return identity;
  return {
    ...identity,
    label: customName,
    title: customName,
    initials: deriveProfileInitials(customName, identity.initials),
  };
}

export function resolveSidebarAccountIdentity(input: {
  readonly phoneState?: MossAccountSessionState | null | undefined;
  readonly enterpriseState?: MossEnterpriseKeyState | null | undefined;
  readonly state: MossCloudAccountState | null | undefined;
  readonly accounts: readonly MossCloudAccountSummary[] | null | undefined;
  readonly pending: boolean;
  readonly unavailable: boolean;
}): SidebarAccountIdentity {
  const phoneSession =
    input.phoneState?.authenticated && input.phoneState.session ? input.phoneState.session : null;
  const authenticatedAccount =
    input.state?.authenticated && input.state.account ? input.state.account : null;
  const savedAccount =
    input.accounts?.find((account) => account.selected) ?? input.accounts?.[0] ?? null;
  const account = authenticatedAccount ?? savedAccount;
  const lane = resolveSidebarAccountLane({
    phone: input.phoneState,
    cloud: input.state,
    enterprise: input.enterpriseState,
  });

  if (phoneSession && lane === "cn") {
    const phoneNumber = phoneSession.user.phoneNumber;
    const maskedPhoneNumber = maskPhoneNumber(phoneNumber);
    return {
      kind: "authenticated",
      label: phoneSession.user.displayName?.trim() || maskedPhoneNumber,
      initials: phoneAccountInitials(phoneSession.user),
      title: phoneSession.user.displayName?.trim() || maskedPhoneNumber,
      menuLabel: phoneNumber,
      menuTitle: phoneNumber,
    };
  }

  if (authenticatedAccount && lane === "global") {
    return {
      kind: "authenticated",
      label: accountLabel(authenticatedAccount),
      initials: accountInitials(authenticatedAccount),
      title: authenticatedAccount.email,
    };
  }

  if (input.enterpriseState?.authenticated && lane === "enterprise") {
    const accountName = enterpriseKeyAccountName();
    return {
      kind: "authenticated",
      label: accountName,
      initials: accountName.charAt(0).toLocaleUpperCase(),
      title: accountName,
      menuLabel: accountName,
      menuTitle: accountName,
      canUpgrade: false,
    };
  }

  if (input.pending) {
    return { kind: "loading", label: "Moss", initials: "M" };
  }

  if (input.unavailable) {
    return { kind: "unavailable", label: "Moss", initials: "M" };
  }

  if (account) {
    return {
      kind: "saved",
      label: accountLabel(account),
      initials: accountInitials(account),
      title: account.email,
    };
  }

  return { kind: "anonymous", label: "Moss", initials: "M" };
}

export interface SidebarAccountMenuLabels {
  readonly openMenu: string;
  readonly profile?: string | undefined;
  readonly remainingUsage: string;
  readonly upgrade: string;
  readonly settings: string;
  readonly signIn: string;
  readonly signOut: string;
  readonly signingOut: string;
  readonly chooseAccount: string;
  readonly loading: string;
  readonly unavailable: string;
  readonly help: string;
  readonly helpShort?: string | undefined;
}

export interface SidebarAccountMenuViewProps {
  readonly identity: SidebarAccountIdentity;
  readonly labels: SidebarAccountMenuLabels;
  readonly settingsShortcutLabel: string;
  readonly signingOut?: boolean | undefined;
  /** Plan tier shown under the account name in the menu header (Codex "Free" slot). */
  readonly planName?: string | null | undefined;
  /** Remaining Moss quota summary shown beside "Remaining usage" (e.g. "剩余 80%"). */
  readonly usageStatus?: string | null | undefined;
  /** Resolved profile avatar URL (preset SVG or uploaded photo) from `#759`. */
  readonly avatarSrc?: string | null | undefined;
  /** Optional full help menu control rendered at the trailing edge of the account row. */
  readonly helpControl?: ReactNode | undefined;
  readonly onOpenProfile?: (() => void) | undefined;
  readonly onOpenAccount: () => void;
  readonly onOpenUsage: () => void;
  readonly onOpenUpgrade: () => void;
  readonly onOpenSettings: () => void;
  /** Absent while signed out: the Moss guide opens only for a signed-in account. */
  readonly onOpenHelp?: (() => void) | undefined;
  readonly onSignOut: () => void;
}

/** The person's one avatar (picture, or initials on their colour), at any size. */
function AccountAvatar({
  identity,
  avatarSrc,
  className = "size-[18px] text-ui-timestamp",
}: {
  readonly identity: SidebarAccountIdentity;
  readonly avatarSrc?: string | null | undefined;
  readonly className?: string;
}) {
  const { color } = useProfileAvatarColor();
  return (
    <span aria-hidden="true" className="flex shrink-0">
      <ProfileAvatar
        initials={identity.initials}
        color={color}
        image={avatarSrc ?? null}
        className={cn("shrink-0 leading-none", className)}
      />
    </span>
  );
}

const ACCOUNT_MENU_ITEM_CLASS_NAME = "min-h-8 gap-2 rounded-row px-2 py-1 text-ui";

interface SidebarAccountMenuPopupSectionsProps {
  readonly identity: SidebarAccountIdentity;
  readonly labels: SidebarAccountMenuLabels;
  readonly planName?: string | null | undefined;
  readonly usageStatus?: string | null | undefined;
  readonly avatarSrc?: string | null | undefined;
  readonly settingsShortcutLabel: string;
  readonly signingOut: boolean;
  readonly onOpenProfile?: (() => void) | undefined;
  readonly onOpenAccount: () => void;
  readonly onOpenUsage: () => void;
  readonly onOpenUpgrade: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenHelp?: (() => void) | undefined;
  readonly onSignOut: () => void;
}

/** Codex/Moss bottom-left avatar account menu body: plan header, 个人资料 / 查看用量 / 升级 / 设置, then 帮助 / 退出登录 (or 登录 / 选择账号). */
function SidebarAccountMenuPopupSections({
  identity,
  labels,
  planName = null,
  usageStatus: _usageStatus = null,
  avatarSrc,
  settingsShortcutLabel,
  signingOut,
  onOpenProfile,
  onOpenAccount,
  onOpenUsage,
  onOpenUpgrade,
  onOpenSettings,
  onOpenHelp,
  onSignOut,
}: SidebarAccountMenuPopupSectionsProps) {
  const gt = useGT();

  const accountRowDisabled =
    identity.kind === "loading" || identity.kind === "unavailable" || identity.kind === "anonymous";
  const accountRowLabel =
    identity.kind === "loading"
      ? labels.loading
      : identity.kind === "unavailable"
        ? labels.unavailable
        : identity.label;
  const accountMenuLabel = identity.menuLabel ?? accountRowLabel;

  // Signed out there is no account to name: no greyed 「Moss」 row, 登录 sits at the end (walk R-8).
  const showAccountRow = identity.kind !== "anonymous";
  return (
    <div className="p-1">
      {showAccountRow ? (
        <>
          <MenuGroup>
            <MenuItem
              className={ACCOUNT_MENU_ITEM_CLASS_NAME}
              disabled={accountRowDisabled}
              onClick={onOpenAccount}
            >
              <AccountAvatar identity={identity} avatarSrc={avatarSrc} />
              <span
                className="flex min-w-0 flex-1 flex-col"
                title={identity.menuTitle ?? identity.title}
              >
                <span className="min-w-0 truncate">{accountMenuLabel}</span>
                {planName ? (
                  <span className="min-w-0 truncate text-ui-xs text-muted-foreground">
                    {planName}
                  </span>
                ) : null}
              </span>
            </MenuItem>
          </MenuGroup>

          <MenuSeparator className="mx-2 my-1" />
        </>
      ) : null}

      <MenuGroup>
        {/* Profile, usage and plan belong to a signed-in account; signed out there is nothing
            to show. */}
        {identity.kind === "authenticated" ? (
          <>
            <MenuItem
              className={ACCOUNT_MENU_ITEM_CLASS_NAME}
              onClick={onOpenProfile ?? onOpenAccount}
            >
              <UserIcon aria-hidden="true" className="size-4" />
              <span className="min-w-0 flex-1 truncate">{labels.profile ?? gt("Profile")}</span>
            </MenuItem>
            <MenuItem className={ACCOUNT_MENU_ITEM_CLASS_NAME} onClick={onOpenUsage}>
              <GaugeIcon aria-hidden="true" className="size-4" />
              <span className="min-w-0 flex-1 truncate">{labels.remainingUsage}</span>
            </MenuItem>
            {identity.canUpgrade === false ? null : (
              <MenuItem className={ACCOUNT_MENU_ITEM_CLASS_NAME} onClick={onOpenUpgrade}>
                <SparklesIcon aria-hidden="true" className="size-4" />
                <span className="min-w-0 flex-1 truncate">{labels.upgrade}</span>
              </MenuItem>
            )}
          </>
        ) : null}
        <MenuItem className={ACCOUNT_MENU_ITEM_CLASS_NAME} onClick={onOpenSettings}>
          <SettingsIcon aria-hidden="true" className="size-4" />
          <span className="min-w-0 flex-1 truncate">{labels.settings}</span>
          <MenuShortcut>{settingsShortcutLabel}</MenuShortcut>
        </MenuItem>
      </MenuGroup>

      <MenuSeparator className="mx-2 my-1" />

      <MenuGroup>
        {onOpenHelp ? (
          <MenuItem className={ACCOUNT_MENU_ITEM_CLASS_NAME} onClick={onOpenHelp}>
            <CircleQuestionIcon aria-hidden="true" className="size-4" />
            <span className="min-w-0 flex-1 truncate">{labels.helpShort ?? labels.help}</span>
          </MenuItem>
        ) : null}
        {identity.kind === "authenticated" ? (
          <MenuItem
            className={ACCOUNT_MENU_ITEM_CLASS_NAME}
            disabled={signingOut}
            onClick={onSignOut}
          >
            <LogOutIcon aria-hidden="true" className="size-4" />
            <span>{signingOut ? labels.signingOut : labels.signOut}</span>
          </MenuItem>
        ) : identity.kind === "saved" || identity.kind === "anonymous" ? (
          <MenuItem className={ACCOUNT_MENU_ITEM_CLASS_NAME} onClick={onOpenAccount}>
            <LogInIcon aria-hidden="true" className="size-4" />
            <span>{identity.kind === "saved" ? labels.chooseAccount : labels.signIn}</span>
          </MenuItem>
        ) : null}
      </MenuGroup>
    </div>
  );
}

// Plans the catalog doesn't list (free starter tier, enterprise keys) still need a readable name,
// not the raw code.
const KNOWN_MOSS_PLAN_NAMES: Readonly<Record<string, string>> = {
  free: msg("Free"),
  "starter-trial": msg("Free"),
  enterprise: msg("Enterprise"),
};

export function fallbackMossPlanName(planCode: string, freePlanLabel?: string): string {
  const normalized = planCode.trim().toLowerCase();
  if ((normalized === "free" || normalized === "starter-trial") && freePlanLabel) {
    return freePlanLabel;
  }
  const known = KNOWN_MOSS_PLAN_NAMES[normalized];
  return known ? m(known) : planCode;
}

export function SidebarAccountMenuView({
  identity,
  labels,
  settingsShortcutLabel,
  signingOut = false,
  planName = null,
  usageStatus = null,
  avatarSrc,
  helpControl,
  onOpenProfile,
  onOpenAccount,
  onOpenUsage,
  onOpenUpgrade,
  onOpenSettings,
  onOpenHelp,
  onSignOut,
}: SidebarAccountMenuViewProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="flex h-8 min-w-0 items-center gap-2" data-testid="sidebar-account-footer">
      <Menu open={menuOpen} onOpenChange={setMenuOpen}>
        <MenuTrigger
          render={
            <SidebarMenuButton
              aria-label={`${labels.openMenu}: ${identity.label}`}
              className="h-[30px] min-w-0 flex-1 gap-2 rounded-control px-1.5 text-ui-lg font-normal"
              data-testid="sidebar-account-menu-trigger"
              title={identity.title}
            />
          }
        >
          <AccountAvatar identity={identity} avatarSrc={avatarSrc} />
          <span className="min-w-0 flex-1 truncate">{identity.label}</span>
        </MenuTrigger>

        <ComposerPickerMenuPopup
          align="start"
          className="w-[calc(var(--anchor-width)+5rem)] min-w-56 max-w-[calc(100vw-1rem)] rounded-xl border-[0.5px] border-border bg-[color-mix(in_srgb,var(--color-background-elevated-primary-opaque)_94%,transparent)] shadow-lg backdrop-blur-xl before:hidden"
          side="top"
          sideOffset={6}
        >
          <SidebarAccountMenuPopupSections
            identity={identity}
            labels={labels}
            planName={planName}
            usageStatus={usageStatus}
            avatarSrc={avatarSrc}
            settingsShortcutLabel={settingsShortcutLabel}
            signingOut={signingOut}
            onOpenProfile={onOpenProfile}
            onOpenAccount={onOpenAccount}
            onOpenUsage={onOpenUsage}
            onOpenUpgrade={onOpenUpgrade}
            onOpenSettings={onOpenSettings}
            onOpenHelp={onOpenHelp}
            onSignOut={onSignOut}
          />
        </ComposerPickerMenuPopup>
      </Menu>

      {helpControl !== undefined ? (
        helpControl
      ) : onOpenHelp ? (
        <button
          aria-label={labels.help}
          className="flex size-8 shrink-0 items-center justify-center rounded-control text-muted-foreground outline-none transition-colors hover:bg-[var(--sidebar-accent)] hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring/60"
          data-testid="sidebar-help-trigger"
          onClick={onOpenHelp}
          title={labels.help}
          type="button"
        >
          <CircleQuestionIcon aria-hidden="true" className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

interface SidebarAccountMenuModel {
  readonly identity: SidebarAccountIdentity;
  readonly planName: string | null;
  readonly usageStatus: string | null;
  readonly avatarSrc: string | null;
  readonly openProfileLabel: string;
  readonly labels: SidebarAccountMenuLabels;
  readonly settingsShortcutLabel: string;
  readonly signingOut: boolean;
  readonly onOpenProfile: () => void;
  readonly onOpenAccount: () => void;
  readonly onOpenUsage: () => void;
  readonly onOpenUpgrade: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenHelp: (() => void) | undefined;
  readonly onSignOut: () => void;
}

export interface AccountAvatarModel {
  /** The name on screen: the person's own profile name, else the account's. */
  readonly name: string;
  readonly initials: string;
  readonly color: string;
  readonly image: string | null;
}

/** The signed-in person's one avatar, for the account page and profile beside the rail. */
export function useAccountAvatar(): AccountAvatarModel {
  const identity = useCurrentAccountIdentity();
  const { avatarSrc, profileState } = useResolvedMossProfileAvatar();
  const { color } = useProfileAvatarColor();
  const effective = withCustomProfileName(identity, customProfileName(profileState));
  return { name: effective.label, initials: effective.initials, color, image: avatarSrc };
}

/** The signed-in person as the sidebar shows them, for places that sign their work (comments). */
export function useCurrentAccountIdentity(): SidebarAccountIdentity {
  const phoneQuery = useQuery(serverMossAccountSessionQueryOptions());
  const accountQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const accountsQuery = useQuery(serverMossCloudAccountsQueryOptions());
  const enterpriseQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  return resolveSidebarAccountIdentity({
    phoneState: phoneQuery.data,
    enterpriseState: enterpriseQuery.data,
    state: accountQuery.data,
    accounts: accountsQuery.data?.accounts,
    pending: phoneQuery.isPending && accountQuery.isPending,
    unavailable: phoneQuery.isError && accountQuery.isError && accountsQuery.isError,
  });
}

function useSidebarAccountMenuModel(): SidebarAccountMenuModel {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const phoneQuery = useQuery(serverMossAccountSessionQueryOptions());
  const accountQuery = useQuery(serverMossCloudAccountStateQueryOptions());
  const accountsQuery = useQuery(serverMossCloudAccountsQueryOptions());
  const phoneLogoutMutation = useMutation(serverMossLogoutMutationOptions({ queryClient }));
  const cloudLogoutMutation = useMutation(serverMossCloudLogoutMutationOptions({ queryClient }));
  const enterpriseQuery = useQuery(serverMossEnterpriseKeyStateQueryOptions());
  const enterpriseSignOutMutation = useMutation(
    serverMossEnterpriseKeySignOutMutationOptions({ queryClient }),
  );
  const macPlatform = typeof navigator !== "undefined" && isMacPlatform(navigator.platform ?? "");
  const settingsShortcutLabel = macPlatform ? "⌘," : "Ctrl+,";
  const identity = resolveSidebarAccountIdentity({
    phoneState: phoneQuery.data,
    enterpriseState: enterpriseQuery.data,
    state: accountQuery.data,
    accounts: accountsQuery.data?.accounts,
    pending:
      phoneQuery.isPending ||
      (!accountQuery.data &&
        (accountQuery.isPending || (!accountsQuery.data && accountsQuery.isPending))),
    unavailable: phoneQuery.isError && accountQuery.isError && accountsQuery.isError,
  });

  // Codex header slot: avatar + name + current plan tier. Quota carries planCode,
  // the catalog resolves it to a display name; hide the subtitle when unknown.
  const payAccountIdentity = resolveMossPayQuotaAccountIdentity(phoneQuery.data, accountQuery.data);
  const payQuotaQuery = useQuery(
    serverMossPayQuotaQueryOptions({
      enabled: identity.kind === "authenticated" && payAccountIdentity !== null,
      accountIdentity: payAccountIdentity,
    }),
  );
  const payCatalogQuery = useQuery(
    serverMossPayCatalogQueryOptions({ enabled: identity.kind === "authenticated" }),
  );
  const { avatarSrc, profileState } = useResolvedMossProfileAvatar();
  const effectiveIdentity = withCustomProfileName(identity, customProfileName(profileState));
  const payPlanCode = payQuotaQuery.data?.planCode?.trim() ?? "";
  const planName = payPlanCode
    ? (payCatalogQuery.data?.plans.find((plan) => plan.code === payPlanCode)?.displayName.trim() ??
      fallbackMossPlanName(payPlanCode, t("mossPay.settings.freePlan")))
    : null;
  // Remaining quota % is shown once on the sidebar rail ring; keep the account menu entry clean without repeating it.
  const usageStatus = null;

  const openSettings = useCallback(() => openSettingsDialog(), []);

  useEffect(() => {
    const handleSettingsShortcut = (event: KeyboardEvent) => {
      const modifierPressed = macPlatform ? event.metaKey : event.ctrlKey;
      if (
        !modifierPressed ||
        event.altKey ||
        event.shiftKey ||
        event.key !== "," ||
        event.defaultPrevented
      ) {
        return;
      }

      event.preventDefault();
      openSettings();
    };

    window.addEventListener("keydown", handleSettingsShortcut);
    return () => window.removeEventListener("keydown", handleSettingsShortcut);
  }, [macPlatform, openSettings]);

  const handleSignOut = async () => {
    try {
      const lane = resolveSidebarAccountLane({
        phone: phoneQuery.data,
        cloud: accountQuery.data,
        enterprise: enterpriseQuery.data,
      });
      if (lane === "cn") {
        await phoneLogoutMutation.mutateAsync();
      } else if (lane === "enterprise") {
        await enterpriseSignOutMutation.mutateAsync();
      } else {
        await cloudLogoutMutation.mutateAsync();
      }
      await navigate({ to: "/login" });
    } catch {
      toastManager.add({ type: "error", title: t("sidebar.accountMenu.signOutFailed") });
    }
  };

  return {
    identity: effectiveIdentity,
    planName,
    usageStatus,
    avatarSrc,
    openProfileLabel: t("sidebar.accountMenu.openProfile"),
    labels: {
      openMenu: t("sidebar.accountMenu.open"),
      profile: t("sidebar.accountMenu.profile"),
      remainingUsage: t("sidebar.accountMenu.remainingUsage"),
      upgrade: t("sidebar.accountMenu.upgrade"),
      settings: t("sidebar.settings"),
      signIn: t("sidebar.accountMenu.signIn"),
      signOut: t("sidebar.accountMenu.signOut"),
      signingOut: t("sidebar.accountMenu.signingOut"),
      chooseAccount: t("sidebar.accountMenu.chooseAccount"),
      loading: t("sidebar.accountMenu.loading"),
      unavailable: t("sidebar.accountMenu.unavailable"),
      help: t("sidebar.accountMenu.help"),
      helpShort: t("sidebar.accountMenu.helpShort"),
    },
    settingsShortcutLabel,
    signingOut:
      phoneLogoutMutation.isPending ||
      cloudLogoutMutation.isPending ||
      enterpriseSignOutMutation.isPending,
    onOpenProfile: () => void navigate({ to: "/profile" }),
    onOpenAccount: () =>
      void navigate({ to: identity.kind === "anonymous" ? "/login" : "/profile" }),
    // Help is the Moss guide (what Moss can do and how), not the keyboard shortcuts. Its page
    // loads only for a signed-in account, so signed out there is no Help to offer.
    onOpenHelp:
      identity.kind !== "authenticated"
        ? undefined
        : () =>
            void navigate({
              to: "/skills/plugins/$pluginId",
              params: { pluginId: MOSS_GUIDE_PLUGIN_ID },
            }),
    onOpenSettings: openSettings,
    onOpenUsage: () => openSettingsDialog({ section: "usage" }),
    onOpenUpgrade: () => void navigate({ to: "/membership", search: { focus: "plans" } }),
    onSignOut: () => void handleSignOut(),
  };
}

export function SidebarAccountMenu(props?: { readonly helpControl?: ReactNode }) {
  const model = useSidebarAccountMenuModel();
  return <SidebarAccountMenuView {...model} helpControl={props?.helpControl} />;
}

/**
 * Bottom-left rail avatar button: clicking opens the account/settings menu beside the rail
 * (with Profile, View usage, Upgrade, Settings, Help, Sign in/out). Quota details live on the ring above it.
 */
export function RailAccountMenu() {
  const model = useSidebarAccountMenuModel();
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <Menu open={menuOpen} onOpenChange={setMenuOpen}>
      <MenuTrigger
        render={
          <button
            type="button"
            aria-label={`${model.labels.openMenu}: ${model.identity.label}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-sidebar-rail-item="profile"
            data-testid="rail-account-menu-trigger"
            title={model.identity.title ?? model.identity.label}
            className="group/rail-item flex size-8 shrink-0 cursor-interaction items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-[var(--sidebar-accent)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70"
          />
        }
      >
        <span data-testid="rail-account-avatar-disc" className="flex">
          <AccountAvatar
            identity={model.identity}
            avatarSrc={model.avatarSrc}
            className="size-7 text-ui-xs"
          />
        </span>
      </MenuTrigger>
      <ComposerPickerMenuPopup
        align="end"
        className="min-w-56 max-w-[calc(100vw-1rem)] rounded-xl border-[0.5px] border-border bg-[color-mix(in_srgb,var(--color-background-elevated-primary-opaque)_94%,transparent)] shadow-lg backdrop-blur-xl before:hidden"
        side="right"
        sideOffset={8}
      >
        <SidebarAccountMenuPopupSections
          identity={model.identity}
          labels={model.labels}
          planName={model.planName}
          usageStatus={model.usageStatus}
          avatarSrc={model.avatarSrc}
          settingsShortcutLabel={model.settingsShortcutLabel}
          signingOut={model.signingOut}
          onOpenProfile={model.onOpenProfile}
          onOpenAccount={model.onOpenAccount}
          onOpenUsage={model.onOpenUsage}
          onOpenUpgrade={model.onOpenUpgrade}
          onOpenSettings={model.onOpenSettings}
          onOpenHelp={model.onOpenHelp}
          onSignOut={model.onSignOut}
        />
      </ComposerPickerMenuPopup>
    </Menu>
  );
}
