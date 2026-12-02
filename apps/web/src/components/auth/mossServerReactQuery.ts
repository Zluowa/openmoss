// FILE: mossServerReactQuery.ts
// Purpose: React Query keys and options for Moss-owned server RPC surfaces
//          (Moss phone account, Moss Cloud account, enterprise key, Moss Pay). These
//          helpers lived in ~/lib/serverReactQuery before the upstream merge;
//          they are kept with the Moss auth feature so upstream's server query
//          module stays untouched.
// Layer: Web data access
// Exports: moss server query/mutation keys, query options, mutation options,
//          and managed-provider cache synchronization helpers.

import type {
  MossAccountActiveRealmState,
  MossAccountSelectRealmInput,
  MossAccountStartPhoneLoginInput,
  MossAccountVerifyPhoneLoginInput,
  MossEnterpriseKeySignInInput,
  MossCloudAccountState,
  MossCloudExchangeCodeInput,
  MossCloudExchangeGoogleOAuthCodeInput,
  MossCloudRemoveAccountInput,
  MossCloudRequestPasswordResetInput,
  MossCloudSelectAccountInput,
  MossCloudSignInInput,
  MossCloudSignUpInput,
  MossCloudStartGoogleOAuthInput,
  MossCloudUpdatePasswordInput,
  MossDeveloperCreateApiKeyInput,
  MossDeveloperRevokeApiKeyInput,
  MossPayCancelSubscriptionInput,
  MossPayCloseOrderInput,
  MossPayCreateOrderInput,
  MossPayCreateSubscriptionInput,
  MossPayDismissNotificationInput,
  MossPayDowngradeSubscriptionInput,
  MossPayUpgradeSubscriptionInput,
} from "@moss/contracts";
import { isMossPayOrderSettled } from "@moss/contracts";
import { isUnsupportedEndpointError } from "@moss/shared/mossSubscriptionPlans";
import { mutationOptions, queryOptions, type QueryClient } from "@tanstack/react-query";

import { providerDiscoveryQueryKeys } from "~/lib/providerDiscoveryReactQuery";
import { profileQueryKeys } from "~/components/profile/profileReactQuery";
import { serverQueryKeys } from "~/lib/serverReactQuery";
import { MOSS_APPS_QUERY_KEY, MOSS_APP_CONNECTIONS_QUERY_KEY } from "~/lib/mossAppsReactQuery";
import { ensureNativeApi } from "~/nativeApi";

export const mossServerQueryKeys = {
  mossAccountSession: () => ["server", "mossAccount", "session"] as const,
  mossCloudAccountState: () => ["server", "mossCloudAccount", "state"] as const,
  mossCloudAccounts: () => ["server", "mossCloudAccount", "accounts"] as const,
  mossEnterpriseKeyState: () => ["server", "mossEnterpriseKey", "state"] as const,
  mossPayCatalog: () => ["server", "mossPay", "catalog"] as const,
  mossPayQuota: (accountIdentity?: string | null) =>
    ["server", "mossPay", "quota", accountIdentity ?? null] as const,
  mossPayOrder: (outTradeNo: string | null) =>
    ["server", "mossPay", "order", outTradeNo ?? null] as const,
  mossPaySubscription: (accountIdentity?: string | null) =>
    ["server", "mossPay", "subscription", accountIdentity ?? null] as const,
  mossPayPaymentHistory: (accountIdentity?: string | null) =>
    ["server", "mossPay", "paymentHistory", accountIdentity ?? null] as const,
  mossDeveloperKeysState: (accountIdentity?: string | null) =>
    ["server", "mossDeveloper", "keys", accountIdentity ?? null] as const,
};

export const mossServerMutationKeys = {
  mossPhoneLogin: () => ["server", "mutation", "mossPhoneLogin"] as const,
  mossLogout: () => ["server", "mutation", "mossLogout"] as const,
  mossSelectRealm: () => ["server", "mutation", "mossSelectRealm"] as const,
  mossCloudSignUp: () => ["server", "mutation", "mossCloudAccount", "signUp"] as const,
  mossCloudSignIn: () => ["server", "mutation", "mossCloudAccount", "signIn"] as const,
  mossCloudSelect: () => ["server", "mutation", "mossCloudAccount", "select"] as const,
  mossCloudRemove: () => ["server", "mutation", "mossCloudAccount", "remove"] as const,
  mossCloudRefresh: () => ["server", "mutation", "mossCloudAccount", "refresh"] as const,
  mossCloudStartGoogleOAuth: () =>
    ["server", "mutation", "mossCloudAccount", "startGoogleOAuth"] as const,
  mossCloudExchangeGoogleOAuthCode: () =>
    ["server", "mutation", "mossCloudAccount", "exchangeGoogleOAuthCode"] as const,
  mossCloudPasswordReset: () =>
    ["server", "mutation", "mossCloudAccount", "passwordReset"] as const,
  mossCloudExchangeCode: () => ["server", "mutation", "mossCloudAccount", "exchangeCode"] as const,
  mossCloudUpdatePassword: () =>
    ["server", "mutation", "mossCloudAccount", "updatePassword"] as const,
  mossCloudLogout: () => ["server", "mutation", "mossCloudAccount", "logout"] as const,
  mossEnterpriseKeySignIn: () => ["server", "mutation", "mossEnterpriseKey", "signIn"] as const,
  mossEnterpriseKeyActivate: () => ["server", "mutation", "mossEnterpriseKey", "activate"] as const,
  mossEnterpriseKeySignOut: () => ["server", "mutation", "mossEnterpriseKey", "signOut"] as const,
  mossPayCreateOrder: () => ["server", "mutation", "mossPay", "createOrder"] as const,
  mossPayCloseOrder: () => ["server", "mutation", "mossPay", "closeOrder"] as const,
  mossPayCreateSubscription: () => ["server", "mutation", "mossPay", "createSubscription"] as const,
  mossPayUpgradeSubscription: () =>
    ["server", "mutation", "mossPay", "upgradeSubscription"] as const,
  mossPayDowngradeSubscription: () =>
    ["server", "mutation", "mossPay", "downgradeSubscription"] as const,
  mossPayCancelSubscription: () => ["server", "mutation", "mossPay", "cancelSubscription"] as const,
  mossPayDismissNotification: () =>
    ["server", "mutation", "mossPay", "dismissNotification"] as const,
  mossDeveloperKeyCreate: () => ["server", "mutation", "mossDeveloper", "createKey"] as const,
  mossDeveloperKeyRevoke: () => ["server", "mutation", "mossDeveloper", "revokeKey"] as const,
};

async function refreshMossManagedProviderCaches(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: serverQueryKeys.config() }),
    queryClient.invalidateQueries({ queryKey: serverQueryKeys.settings() }),
    queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all }),
    queryClient.invalidateQueries({ queryKey: profileQueryKeys.state() }),
  ]);
}

function clearMossManagedProviderAuthoritySnapshot(queryClient: QueryClient): void {
  queryClient.removeQueries({ queryKey: MOSS_APP_CONNECTIONS_QUERY_KEY });
  queryClient.removeQueries({ queryKey: [...MOSS_APPS_QUERY_KEY, "status"] });
  // Config and settings are account-authority snapshots. Invalidation preserves
  // their old data while refetching, which can briefly authorize a managed
  // instance from the previous account. Remove both synchronously at every auth
  // boundary; the current account then repopulates them through refresh/sync.
  queryClient.removeQueries({ queryKey: serverQueryKeys.config(), exact: true });
  queryClient.removeQueries({ queryKey: serverQueryKeys.settings(), exact: true });
}

export async function synchronizeMossManagedChatCaches(queryClient: QueryClient): Promise<void> {
  const api = ensureNativeApi();
  const [config, settings] = await Promise.all([api.server.getConfig(), api.server.getSettings()]);
  queryClient.setQueryData(serverQueryKeys.config(), config);
  queryClient.setQueryData(serverQueryKeys.settings(), settings);
}

/**
 * Waits until a newly provisioned managed provider is both projected into the
 * chat caches and has a fresh health result. Account restoration can create the
 * provider after the renderer's initial config read, so cache synchronization
 * alone is not enough to make the first composer immediately usable.
 */
export async function synchronizeMossManagedChatReadiness(queryClient: QueryClient): Promise<void> {
  const api = ensureNativeApi();
  await api.server.refreshProviders();
  await synchronizeMossManagedChatCaches(queryClient);
}

/**
 * Account session queries intentionally omit background `refetchInterval` polling
 * on `transport-degraded`: post-login readiness keeps signed-in lanes immediately
 * usable ("登录即可用") and refreshes gateway state on demand via user actions.
 */
export function serverMossAccountSessionQueryOptions(
  input: { enabled?: boolean; retry?: boolean | number } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossAccountSession(),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossAccountSession();
    },
    staleTime: 15_000,
    retry: input.retry ?? 3,
    retryDelay: (attemptIndex) => Math.min(250 * 2 ** attemptIndex, 1_000),
  });
}

export function serverMossCloudAccountStateQueryOptions(input: { enabled?: boolean } = {}) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossCloudAccountState(),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossCloudAccountState();
    },
    staleTime: 15_000,
    retry: false,
  });
}

export function serverMossSelectRealmMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossSelectRealm(),
    mutationFn: async (payload: MossAccountSelectRealmInput) => {
      const api = ensureNativeApi();
      return api.server.selectMossAccountRealm(payload);
    },
    onSuccess: async (result: MossAccountActiveRealmState) => {
      // The RPC has already committed the durable managed-provider switch.
      // Publish that fact before any best-effort cache/readiness work so a
      // transient config or health failure can never roll the UI back.
      const updateActiveRealm = (current: unknown) =>
        current && typeof current === "object"
          ? { ...(current as Record<string, unknown>), activeRealm: result.activeRealm }
          : current;
      input.queryClient.setQueryData(mossServerQueryKeys.mossAccountSession(), updateActiveRealm);
      input.queryClient.setQueryData(
        mossServerQueryKeys.mossCloudAccountState(),
        updateActiveRealm,
      );
      await Promise.allSettled([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossAccountSession(),
        }),
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccountState(),
        }),
        input.queryClient.invalidateQueries({
          queryKey: profileQueryKeys.state(),
        }),
      ]);
      await synchronizeMossManagedChatReadiness(input.queryClient).catch(() => {
        // Keep the committed realm visible; a later account/provider refetch
        // will retry the readiness projection without rejecting the mutation.
        void Promise.allSettled([
          input.queryClient.invalidateQueries({ queryKey: serverQueryKeys.config() }),
          input.queryClient.invalidateQueries({ queryKey: serverQueryKeys.settings() }),
          input.queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all }),
        ]);
      });
    },
  });
}

export function serverMossCloudAccountsQueryOptions(input: { enabled?: boolean } = {}) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossCloudAccounts(),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.listMossCloudAccounts();
    },
    staleTime: 15_000,
    retry: false,
  });
}

export function serverMossPayCatalogQueryOptions(input: { enabled?: boolean } = {}) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossPayCatalog(),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossPayCatalog();
    },
    staleTime: 60_000,
    retry: false,
  });
}

function shouldRetryMossPayQuotaFailure(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (
      code === "unauthorized" ||
      code === "authentication_required" ||
      code === "not_configured"
    ) {
      return false;
    }
  }
  return true;
}

export function serverMossPayQuotaQueryOptions(
  input: { enabled?: boolean; accountIdentity?: string | null; retry?: boolean | number } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossPayQuota(input.accountIdentity),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossPayQuota();
    },
    staleTime: 10_000,
    retry: input.retry ?? shouldRetryMossPayQuotaFailure,
    retryDelay: (attemptIndex) => Math.min(400 * 2 ** attemptIndex, 1_500),
  });
}

export function serverMossPayCreateOrderMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayCreateOrder(),
    mutationFn: async (payload: MossPayCreateOrderInput) => {
      const api = ensureNativeApi();
      return api.server.createMossPayOrder(payload);
    },
  });
}

export function serverMossPayOrderQueryOptions(
  outTradeNo: string | null,
  input: { enabled?: boolean | undefined } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossPayOrder(outTradeNo),
    enabled: (input.enabled ?? true) && outTradeNo !== null,
    refetchInterval: (query) => {
      const data = query.state.data;
      const status = data?.status;
      if (
        data?.refundReviewRequired ||
        data?.refundStatus === "refunded" ||
        data?.refundStatus === "pending" ||
        data?.refundStatus === "review_required" ||
        (status &&
          (isMossPayOrderSettled(status) ||
            (status === "paid" && data.applied === true) ||
            status === "expired" ||
            status === "failed" ||
            status === "refused" ||
            status === "closed" ||
            status === "refunding" ||
            status === "refunded"))
      ) {
        return false;
      }
      return 3_000;
    },
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossPayOrder({ outTradeNo: outTradeNo ?? "" });
    },
    retry: false,
  });
}

export function serverMossPayCloseOrderMutationOptions() {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayCloseOrder(),
    mutationFn: async (payload: MossPayCloseOrderInput) => {
      const api = ensureNativeApi();
      if (!api.server.closeMossPayOrder) {
        return {
          closed: false,
          alreadyClosed: false,
          alreadyPaid: false,
          outTradeNo: payload.outTradeNo,
          status: null,
        };
      }
      return api.server.closeMossPayOrder(payload);
    },
  });
}

export function serverMossPayUpgradeSubscriptionMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayUpgradeSubscription(),
    mutationFn: async (payload: MossPayUpgradeSubscriptionInput) => {
      const api = ensureNativeApi();
      if (!api.server.upgradeMossPaySubscription) {
        throw new Error("subscriptions_unavailable");
      }
      return api.server.upgradeMossPaySubscription(payload);
    },
    onSuccess: () => {
      void input.queryClient.invalidateQueries({
        queryKey: ["server", "mossPay", "subscription"],
      });
    },
  });
}

export function serverMossPayDowngradeSubscriptionMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayDowngradeSubscription(),
    mutationFn: async (payload: MossPayDowngradeSubscriptionInput) => {
      const api = ensureNativeApi();
      if (!api.server.downgradeMossPaySubscription) {
        throw new Error("subscriptions_unavailable");
      }
      return api.server.downgradeMossPaySubscription(payload);
    },
    onSuccess: async (result) => {
      if (!result.applied) return;
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: ["server", "mossPay", "subscription"],
        }),
        input.queryClient.invalidateQueries({
          queryKey: ["server", "mossPay", "quota"],
        }),
      ]);
    },
  });
}

export function serverMossPaySubscriptionQueryOptions(
  input: {
    enabled?: boolean | undefined;
    accountIdentity?: string | null | undefined;
    refetchInterval?: number | false | undefined;
  } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossPaySubscription(input.accountIdentity),
    enabled: input.enabled ?? true,
    refetchInterval: input.refetchInterval ?? false,
    refetchIntervalInBackground: Boolean(input.refetchInterval),
    queryFn: async () => {
      const api = ensureNativeApi();
      if (!api.server.getMossPaySubscription) {
        return { subscription: null, accountNotifications: [] };
      }
      return api.server.getMossPaySubscription();
    },
    staleTime: 10_000,
    retry: false,
  });
}

export function serverMossPayCreateSubscriptionMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayCreateSubscription(),
    mutationFn: async (payload: MossPayCreateSubscriptionInput) => {
      const api = ensureNativeApi();
      if (!api.server.createMossPaySubscription) {
        throw new Error("subscriptions_unavailable");
      }
      return api.server.createMossPaySubscription(payload);
    },
    onSuccess: () => {
      void input.queryClient.invalidateQueries({
        queryKey: ["server", "mossPay", "subscription"],
      });
    },
  });
}

export function serverMossPayCancelSubscriptionMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayCancelSubscription(),
    mutationFn: async (payload: MossPayCancelSubscriptionInput) => {
      const api = ensureNativeApi();
      if (!api.server.cancelMossPaySubscription) {
        throw new Error("subscriptions_unavailable");
      }
      return api.server.cancelMossPaySubscription(payload);
    },
    onSuccess: async () => {
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: ["server", "mossPay", "subscription"],
        }),
        input.queryClient.invalidateQueries({
          queryKey: ["server", "mossPay", "quota"],
        }),
      ]);
    },
  });
}

export function serverMossPayPaymentHistoryQueryOptions(
  input: { enabled?: boolean | undefined; accountIdentity?: string | null | undefined } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossPayPaymentHistory(input.accountIdentity),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      if (!api.server.getMossPayPaymentHistory) {
        return { records: [] };
      }
      try {
        return await api.server.getMossPayPaymentHistory();
      } catch (error) {
        if (isUnsupportedEndpointError(error)) {
          return { records: [] };
        }
        throw error;
      }
    },
    staleTime: 30_000,
    retry: false,
  });
}

export function serverMossPayDismissNotificationMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPayDismissNotification(),
    mutationFn: async (payload: MossPayDismissNotificationInput) => {
      const api = ensureNativeApi();
      if (!api.server.dismissMossPayNotification) {
        return { dismissed: false };
      }
      return api.server.dismissMossPayNotification(payload);
    },
    onSuccess: async () => {
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossPayCatalog(),
        }),
        input.queryClient.invalidateQueries({
          queryKey: ["server", "mossPay", "subscription"],
        }),
      ]);
    },
  });
}

export function serverMossCloudSignUpMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudSignUp(),
    mutationFn: async (payload: MossCloudSignUpInput) => {
      const api = ensureNativeApi();
      return api.server.signUpMossCloudAccount(payload);
    },
    onSuccess: async (result) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), result.state);
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccounts(),
        }),
        refreshMossManagedProviderCaches(input.queryClient),
      ]);
    },
  });
}

export function serverMossCloudSignInMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudSignIn(),
    mutationFn: async (payload: MossCloudSignInInput) => {
      const api = ensureNativeApi();
      return api.server.signInMossCloudAccount(payload);
    },
    onSuccess: async (state) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), state);
      const refreshAccounts = input.queryClient.invalidateQueries({
        queryKey: mossServerQueryKeys.mossCloudAccounts(),
      });
      if (!state.authenticated) {
        await Promise.all([refreshAccounts, refreshMossManagedProviderCaches(input.queryClient)]);
        return;
      }

      await Promise.all([
        refreshAccounts,
        synchronizeMossManagedChatReadiness(input.queryClient),
        input.queryClient.invalidateQueries({ queryKey: profileQueryKeys.state() }),
      ]);
      void input.queryClient
        .invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all })
        .catch(() => undefined);
    },
  });
}

export function serverMossCloudSelectAccountMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudSelect(),
    mutationFn: async (payload: MossCloudSelectAccountInput) => {
      const api = ensureNativeApi();
      return api.server.selectMossCloudAccount(payload);
    },
    onSuccess: async (state) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), state);
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccounts(),
        }),
        refreshMossManagedProviderCaches(input.queryClient),
      ]);
    },
  });
}

export function serverMossCloudRemoveAccountMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudRemove(),
    mutationFn: async (payload: MossCloudRemoveAccountInput) => {
      const api = ensureNativeApi();
      return api.server.removeMossCloudAccount(payload);
    },
    onSuccess: async (result) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), result.state);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccounts(), {
        accounts: result.accounts,
      });
      await refreshMossManagedProviderCaches(input.queryClient);
    },
  });
}

export function serverMossCloudRefreshMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudRefresh(),
    mutationFn: async () => {
      const api = ensureNativeApi();
      return api.server.refreshMossCloudAccount();
    },
    onSuccess: async (state) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), state);
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccounts(),
        }),
        refreshMossManagedProviderCaches(input.queryClient),
      ]);
    },
  });
}

export function serverMossCloudStartGoogleOAuthMutationOptions() {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudStartGoogleOAuth(),
    mutationFn: async (input: MossCloudStartGoogleOAuthInput = {}) => {
      const api = ensureNativeApi();
      return api.server.startMossCloudGoogleOAuth(input);
    },
  });
}

export function serverMossCloudExchangeGoogleOAuthCodeMutationOptions(input: {
  queryClient: QueryClient;
  onVerified?: (state: MossCloudAccountState) => void;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudExchangeGoogleOAuthCode(),
    mutationFn: async (payload: MossCloudExchangeGoogleOAuthCodeInput) => {
      const api = ensureNativeApi();
      return api.server.exchangeMossCloudGoogleOAuthCode(payload);
    },
    onSuccess: (state) => {
      if (state.authenticated && state.lastAuthFlow === "google") {
        input.onVerified?.(state);
      }
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), state);
      const refreshAccounts = input.queryClient.invalidateQueries({
        queryKey: mossServerQueryKeys.mossCloudAccounts(),
      });
      if (!state.authenticated) {
        return Promise.all([
          refreshAccounts,
          refreshMossManagedProviderCaches(input.queryClient),
        ]).then(() => undefined);
      }
      // A verified Google session is the navigation boundary. Account/provider
      // cache hydration continues in the background; the managed runtime starts
      // on the first real turn and must not delay entry into chat.
      void Promise.all([
        refreshAccounts,
        synchronizeMossManagedChatReadiness(input.queryClient),
        input.queryClient.invalidateQueries({ queryKey: profileQueryKeys.state() }),
      ])
        .then(() =>
          input.queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all }),
        )
        .catch(() => undefined);
      return undefined;
    },
  });
}

export function serverMossCloudRequestPasswordResetMutationOptions() {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudPasswordReset(),
    mutationFn: async (payload: MossCloudRequestPasswordResetInput) => {
      const api = ensureNativeApi();
      return api.server.requestMossCloudPasswordReset(payload);
    },
  });
}

export function serverMossCloudExchangeCodeMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudExchangeCode(),
    mutationFn: async (payload: MossCloudExchangeCodeInput) => {
      const api = ensureNativeApi();
      return api.server.exchangeMossCloudAuthCode(payload);
    },
    onSuccess: async (state) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossCloudAccountState(), state);
      await Promise.all([
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccounts(),
        }),
        refreshMossManagedProviderCaches(input.queryClient),
      ]);
    },
  });
}

export function serverMossCloudUpdatePasswordMutationOptions() {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudUpdatePassword(),
    mutationFn: async (payload: MossCloudUpdatePasswordInput) => {
      const api = ensureNativeApi();
      return api.server.updateMossCloudPassword(payload);
    },
  });
}

export function serverMossCloudLogoutMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossCloudLogout(),
    mutationFn: async () => {
      const api = ensureNativeApi();
      return api.server.logoutMossCloudAccount();
    },
    onSuccess: async () => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      const queryKey = mossServerQueryKeys.mossCloudAccountState();
      input.queryClient.setQueryData(queryKey, (current: unknown) => {
        if (!current || typeof current !== "object") return current;
        return {
          ...current,
          authenticated: false,
          account: null,
          session: null,
          emailVerificationRequired: false,
        };
      });
      await Promise.all([
        input.queryClient.invalidateQueries({ queryKey }),
        input.queryClient.invalidateQueries({
          queryKey: mossServerQueryKeys.mossCloudAccounts(),
        }),
        refreshMossManagedProviderCaches(input.queryClient),
      ]);
    },
  });
}

export function serverMossEnterpriseKeyStateQueryOptions(input: { enabled?: boolean } = {}) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossEnterpriseKeyState(),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.getMossEnterpriseKeyState();
    },
    staleTime: 15_000,
    // Packaged Windows can briefly expose the page before the local RPC
    // transport has completed its first connection; mutations stay user driven.
    retry: 2,
    retryDelay: (attemptIndex) => Math.min(500 * 2 ** attemptIndex, 2_000),
  });
}

/**
 * Sign-in and activation both hand the managed Moss surface to the key. Chat
 * navigation must not outrun that surface: `mutateAsync` resolves only after
 * the provider projection and its first health result are coherent.
 */
async function adoptMossEnterpriseKeySurface(queryClient: QueryClient): Promise<void> {
  clearMossManagedProviderAuthoritySnapshot(queryClient);
  await synchronizeMossManagedChatReadiness(queryClient);
  void queryClient
    .invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all })
    .catch(() => undefined);
}

function invalidateMossAccountLanes(queryClient: QueryClient): void {
  for (const queryKey of [
    mossServerQueryKeys.mossAccountSession(),
    mossServerQueryKeys.mossCloudAccountState(),
    mossServerQueryKeys.mossEnterpriseKeyState(),
    profileQueryKeys.state(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

export function serverMossEnterpriseKeySignInMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossEnterpriseKeySignIn(),
    mutationFn: async (payload: MossEnterpriseKeySignInInput) => {
      const api = ensureNativeApi();
      return api.server.signInMossEnterpriseKey(payload);
    },
    onSuccess: async (state) => {
      input.queryClient.setQueryData(mossServerQueryKeys.mossEnterpriseKeyState(), state);
      await adoptMossEnterpriseKeySurface(input.queryClient);
    },
    onSettled: () => invalidateMossAccountLanes(input.queryClient),
  });
}

export function serverMossEnterpriseKeyActivateMutationOptions(input: {
  queryClient: QueryClient;
}) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossEnterpriseKeyActivate(),
    mutationFn: async () => {
      const api = ensureNativeApi();
      return api.server.activateMossEnterpriseKey();
    },
    onSuccess: async (state) => {
      input.queryClient.setQueryData(mossServerQueryKeys.mossEnterpriseKeyState(), state);
      await adoptMossEnterpriseKeySurface(input.queryClient);
    },
    onSettled: () => invalidateMossAccountLanes(input.queryClient),
  });
}

export function serverMossEnterpriseKeySignOutMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossEnterpriseKeySignOut(),
    mutationFn: async () => {
      const api = ensureNativeApi();
      return api.server.signOutMossEnterpriseKey();
    },
    onSuccess: async (state) => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossEnterpriseKeyState(), state);
      await refreshMossManagedProviderCaches(input.queryClient);
    },
    onSettled: () => invalidateMossAccountLanes(input.queryClient),
  });
}

export function serverMossPhoneLoginMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossPhoneLogin(),
    mutationFn: async (
      payload: MossAccountStartPhoneLoginInput | MossAccountVerifyPhoneLoginInput,
    ) => {
      const api = ensureNativeApi();
      if ("code" in payload) {
        return api.server.verifyMossPhoneLogin(payload);
      }
      return api.server.startMossPhoneLogin(payload);
    },
    onSuccess: async (result) => {
      if (!("authenticated" in result) || !result.authenticated) return;
      // The durable account session is authoritative once OTP verification
      // succeeds. Provider health/cache refresh is recoverable background work
      // and must never turn that successful login into a rejected mutation.
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(mossServerQueryKeys.mossAccountSession(), result);
      void input.queryClient.invalidateQueries({ queryKey: profileQueryKeys.state() });
      void synchronizeMossManagedChatReadiness(input.queryClient)
        .then(() =>
          input.queryClient.invalidateQueries({ queryKey: providerDiscoveryQueryKeys.all }),
        )
        .catch(() => undefined);
    },
    onSettled: () => {
      void input.queryClient.invalidateQueries({
        queryKey: mossServerQueryKeys.mossAccountSession(),
      });
    },
  });
}

export function serverMossLogoutMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossLogout(),
    mutationFn: async () => {
      const api = ensureNativeApi();
      return api.server.logoutMossAccount();
    },
    onSuccess: async () => {
      clearMossManagedProviderAuthoritySnapshot(input.queryClient);
      input.queryClient.setQueryData(
        mossServerQueryKeys.mossAccountSession(),
        (current: unknown) => {
          if (!current || typeof current !== "object") return current;
          return { ...current, authenticated: false, session: null };
        },
      );
      await refreshMossManagedProviderCaches(input.queryClient);
    },
    onSettled: () => {
      void input.queryClient.invalidateQueries({
        queryKey: mossServerQueryKeys.mossAccountSession(),
      });
    },
  });
}

export function serverMossDeveloperKeysQueryOptions(
  input: { enabled?: boolean; accountIdentity?: string | null } = {},
) {
  return queryOptions({
    queryKey: mossServerQueryKeys.mossDeveloperKeysState(input.accountIdentity),
    enabled: input.enabled ?? true,
    queryFn: async () => {
      const api = ensureNativeApi();
      return api.server.listMossDeveloperApiKeys();
    },
    staleTime: 10_000,
    retry: false,
  });
}

export function serverMossDeveloperCreateKeyMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossDeveloperKeyCreate(),
    mutationFn: async (payload: MossDeveloperCreateApiKeyInput) => {
      const api = ensureNativeApi();
      return api.server.createMossDeveloperApiKey(payload);
    },
    onSuccess: async () => {
      await input.queryClient.invalidateQueries({
        queryKey: ["server", "mossDeveloper", "keys"],
      });
    },
  });
}

export function serverMossDeveloperRevokeKeyMutationOptions(input: { queryClient: QueryClient }) {
  return mutationOptions({
    mutationKey: mossServerMutationKeys.mossDeveloperKeyRevoke(),
    mutationFn: async (payload: MossDeveloperRevokeApiKeyInput) => {
      const api = ensureNativeApi();
      return api.server.revokeMossDeveloperApiKey(payload);
    },
    onSuccess: async () => {
      await input.queryClient.invalidateQueries({
        queryKey: ["server", "mossDeveloper", "keys"],
      });
    },
  });
}
