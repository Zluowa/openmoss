import {
  MOSS_IMAGE_MODEL_IDS,
  MOSS_VIDEO_MODEL_IDS,
  mossMediaPluginsForModel,
} from "@moss/shared/mossMediaPlugins";
import { codexAccountInstanceId } from "@moss/shared/providerInstances";
import { Deferred, Effect, Exit, Option } from "effect";
import {
  awaitMossLocalAuthorityTransition,
  isMossLocalAuthorityTransitionPending,
} from "./account/mossAccountLifecycleLock";
import { MossCloudAccountService } from "./account/Services/MossCloudAccountService";
import { MossEnterpriseKeyAccount } from "./account/Services/MossEnterpriseKeyAccount";
import { MossPhoneAccountService } from "./account/Services/MossPhoneAccountService";
import { ServerSecretStore } from "./auth/Services/ServerSecretStore";
import {
  MossMediaJobsError,
  MossMediaJobsService,
  type MossMediaCredential,
} from "./mossMediaJobsService";
import { ProviderDiscoveryService } from "./provider/Services/ProviderDiscoveryService";
import {
  isTrustedMossManagedGatewayUrlForAuthority,
  mossManagedGatewayEntriesForAuthority,
} from "./provider/mossManagedGatewayTrust";
import type { MossLocalAccountAuthority } from "./account/mossLocalAccountAuthority";

const services = new Map<string, MossMediaJobsService>();
// Each model is usable through its vendor skill or the general image/video
// skill. The legacy GPT alias resolves to GPT Image 2.5 at the gateway.
const MODEL_PLUGINS: Readonly<Record<string, readonly string[]>> = Object.fromEntries([
  ...[...MOSS_IMAGE_MODEL_IDS, ...MOSS_VIDEO_MODEL_IDS].map(
    (model) => [model, mossMediaPluginsForModel(model)] as const,
  ),
  ["gpt-image-2-official", mossMediaPluginsForModel("gpt-image-2.5-flare")] as const,
]);

export function mossMediaJobsServiceFor(stateDirectory: string): MossMediaJobsService {
  let service = services.get(stateDirectory);
  if (!service) {
    service = new MossMediaJobsService({ stateDirectory });
    services.set(stateDirectory, service);
  }
  return service;
}

/**
 * The enterprise key's media identity while it owns the managed surface. Its
 * usage is reserved against the key's enterprise account at the gateway.
 */
const resolveActiveEnterpriseMediaCredential = Effect.gen(function* () {
  const enterprise = yield* MossEnterpriseKeyAccount;
  const result = yield* Effect.result(enterprise.getActiveAuthorityCredential());
  if (result._tag === "Failure")
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  const credential = result.success;
  if (!credential) return null;
  if (
    /[\r\n]/u.test(credential.accessToken) ||
    !isTrustedMossManagedGatewayUrlForAuthority(
      credential.gatewayBaseUrl,
      credential.realm,
      process.env,
    )
  )
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  return {
    realm: credential.realm,
    accessToken: credential.accessToken,
    gatewayBaseUrl: credential.gatewayBaseUrl,
    account: { id: credential.accountId, realm: credential.realm },
  } satisfies MossMediaCredential;
});

const MOSS_LOCAL_TRANSITION_WAIT_MS = 2_000;
const MOSS_CANVAS_IDENTITY_RECOVERY_TIMEOUT_MS = 1_500;

function isValidLocalMediaIdentity(
  identity: MossLocalAccountAuthority | null | undefined,
): identity is MossLocalAccountAuthority {
  return Boolean(
    identity &&
    identity.account.id &&
    identity.account.realm === identity.realm &&
    isTrustedMossManagedGatewayUrlForAuthority(
      identity.gatewayBaseUrl,
      identity.realm,
      process.env,
    ),
  );
}

/** Local owner documents need a verified identity, never a refreshable cloud bearer. */
export const resolveMossMediaIdentity = Effect.gen(function* () {
  const enterprise = yield* resolveActiveEnterpriseMediaCredential;
  if (enterprise) {
    return {
      realm: enterprise.realm,
      gatewayBaseUrl: enterprise.gatewayBaseUrl,
      account: enterprise.account,
    } satisfies MossLocalAccountAuthority;
  }
  const phone = yield* MossPhoneAccountService;
  const cloud = yield* MossCloudAccountService;
  const [phoneResult, cloudResult] = yield* Effect.all(
    [Effect.result(phone.getLocalAuthority()), Effect.result(cloud.getLocalAuthority())],
    { concurrency: "unbounded" },
  );
  // A failed local read is not permission to choose the other saved account.
  if (phoneResult._tag === "Failure" || cloudResult._tag === "Failure")
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  const phoneState = phoneResult.success;
  const cloudState = cloudResult.success;
  const global = phoneState.activeRealm === "global" || cloudState.activeRealm === "global";
  const cn = phoneState.activeRealm === "cn" || cloudState.activeRealm === "cn";
  if (global && cn)
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  const identity: MossLocalAccountAuthority | null = global
    ? cloudState.identity
    : cn
      ? phoneState.identity
      : phoneState.identity && !cloudState.identity
        ? phoneState.identity
        : cloudState.identity && !phoneState.identity
          ? cloudState.identity
          : null;
  if (!identity) return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
  if (!isValidLocalMediaIdentity(identity))
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  return identity;
});

function buildRecoveredCloudIdentity(
  cloudLocalIdentity: MossLocalAccountAuthority | null,
  cloudState: {
    readonly authenticated: boolean;
    readonly account: { readonly id: string; readonly displayName?: string | null } | null;
  } | null,
): MossLocalAccountAuthority | null {
  if (!cloudState?.authenticated || !cloudState.account) return null;
  if (cloudLocalIdentity && cloudLocalIdentity.account.id === cloudState.account.id) {
    return cloudLocalIdentity;
  }
  const gatewayBaseUrl = mossManagedGatewayEntriesForAuthority("supabase-google", process.env)[0];
  if (!gatewayBaseUrl) return null;
  const candidate: MossLocalAccountAuthority = {
    realm: "supabase-google",
    gatewayBaseUrl,
    account: { id: cloudState.account.id, realm: "supabase-google" },
    ...(cloudState.account.displayName ? { displayName: cloudState.account.displayName } : {}),
  };
  return isValidLocalMediaIdentity(candidate) ? candidate : null;
}

function buildRecoveredPhoneIdentity(
  phoneLocalIdentity: MossLocalAccountAuthority | null,
  phoneSession: {
    readonly authenticated: boolean;
    readonly session: {
      readonly user: {
        readonly id: string;
        readonly displayName?: string | null;
        readonly phoneNumber?: string | null;
      };
    } | null;
  } | null,
): MossLocalAccountAuthority | null {
  if (!phoneSession?.authenticated || !phoneSession.session) return null;
  if (phoneLocalIdentity && phoneLocalIdentity.account.id === phoneSession.session.user.id) {
    return phoneLocalIdentity;
  }
  const gatewayBaseUrl = mossManagedGatewayEntriesForAuthority("memfire-phone", process.env)[0];
  if (!gatewayBaseUrl) return null;
  const candidate: MossLocalAccountAuthority = {
    realm: "memfire-phone",
    gatewayBaseUrl,
    account: { id: phoneSession.session.user.id, realm: "memfire-phone" },
    ...(phoneSession.session.user.displayName
      ? { displayName: phoneSession.session.user.displayName }
      : {}),
    ...(phoneSession.session.user.phoneNumber
      ? { phoneNumber: phoneSession.session.user.phoneNumber }
      : {}),
  };
  return isValidLocalMediaIdentity(candidate) ? candidate : null;
}

/**
 * Local identity for Canvas routes: uses the zero-network local fast path first,
 * waits briefly if an explicit sign-in/switch transition is currently committing
 * instead of falsely reporting signed-out, and recovers a verified Google or
 * phone account ONLY when bounded session verification unambiguously identifies
 * a single active account without crossing realm or account boundaries.
 */
export const resolveMossCanvasIdentity = Effect.gen(function* () {
  const secretStore = yield* Effect.serviceOption(ServerSecretStore);
  if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
    const settled = yield* Effect.promise(() =>
      awaitMossLocalAuthorityTransition(secretStore.value, MOSS_LOCAL_TRANSITION_WAIT_MS),
    );
    if (!settled) {
      return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
    }
  }

  // Enterprise authority MUST always fail closed if unreadable, degraded, or untrusted.
  const enterprise = yield* resolveActiveEnterpriseMediaCredential;
  if (enterprise) {
    return {
      realm: enterprise.realm,
      gatewayBaseUrl: enterprise.gatewayBaseUrl,
      account: enterprise.account,
    } satisfies MossLocalAccountAuthority;
  }

  const phone = yield* MossPhoneAccountService;
  const cloud = yield* MossCloudAccountService;
  const [phoneResult, cloudResult] = yield* Effect.all(
    [Effect.result(phone.getLocalAuthority()), Effect.result(cloud.getLocalAuthority())],
    { concurrency: "unbounded" },
  );

  // Validate any present local identity BEFORE selection; never coerce an
  // untrusted or malformed gateway identity to null and pivot to a sibling.
  if (
    (phoneResult._tag === "Success" &&
      phoneResult.success.identity !== null &&
      !isValidLocalMediaIdentity(phoneResult.success.identity)) ||
    (cloudResult._tag === "Success" &&
      cloudResult.success.identity !== null &&
      !isValidLocalMediaIdentity(cloudResult.success.identity))
  ) {
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  }

  // Fast path: pure-local, zero network, strictly fail-closed on explicit activeRealm.
  if (phoneResult._tag === "Success" && cloudResult._tag === "Success") {
    const phoneState = phoneResult.success;
    const cloudState = cloudResult.success;
    const global = phoneState.activeRealm === "global" || cloudState.activeRealm === "global";
    const cn = phoneState.activeRealm === "cn" || cloudState.activeRealm === "cn";
    if (global && cn) {
      return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
    }
    if (global) {
      if (cloudState.identity) return cloudState.identity;
      if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
        return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
      }
      return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
    }
    if (cn) {
      if (phoneState.identity) return phoneState.identity;
      if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
        return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
      }
      return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
    }
    if (phoneState.identity && !cloudState.identity) return phoneState.identity;
    if (cloudState.identity && !phoneState.identity) return cloudState.identity;
    if (!phoneState.identity && !cloudState.identity) {
      if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
        return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
      }
      return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
    }
    // Both identities exist locally without a durable activeRealm:
    // fall through to bounded active-session disambiguation below.
  }

  // Explicit durable activeRealm with a missing identity MUST NEVER pivot to the
  // sibling realm even if the sibling lane's local read failed.
  // Note: MossPhoneAccountService only emits activeRealm === "cn" with identity === null
  // when durable managed-binding reconciliation succeeded with authority === "memfire-phone".
  if (
    (cloudResult._tag === "Success" &&
      cloudResult.success.activeRealm === "global" &&
      cloudResult.success.identity === null) ||
    (phoneResult._tag === "Success" &&
      phoneResult.success.activeRealm === "cn" &&
      phoneResult.success.identity === null)
  ) {
    if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
      return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
    }
    return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
  }

  // Recovery path: entered ONLY when both local identities exist with no durable
  // activeRealm, or when at least one local read failed (e.g., pending/corrupt
  // managed binding). Probe every lane that could possibly be active together
  // under a short timeout, and fail closed unless one active account is proven.
  const phoneLocalIdentity = phoneResult._tag === "Success" ? phoneResult.success.identity : null;
  const cloudLocalIdentity = cloudResult._tag === "Success" ? cloudResult.success.identity : null;
  const cloudLocalExplicitGlobal =
    cloudResult._tag === "Success" && cloudResult.success.activeRealm === "global";

  const phoneDefinitelyAbsent =
    phoneResult._tag === "Success" &&
    phoneResult.success.identity === null &&
    phoneResult.success.activeRealm !== "cn";
  const cloudDefinitelyAbsent =
    cloudResult._tag === "Success" &&
    cloudResult.success.identity === null &&
    cloudResult.success.activeRealm !== "global";

  const [phoneSessionResult, cloudStateResult] = yield* Effect.all(
    [
      phoneDefinitelyAbsent
        ? Effect.succeed(null)
        : Effect.result(
            phone.getSession().pipe(Effect.timeoutOption(MOSS_CANVAS_IDENTITY_RECOVERY_TIMEOUT_MS)),
          ),
      cloudDefinitelyAbsent
        ? Effect.succeed(null)
        : Effect.result(
            cloud.getState().pipe(Effect.timeoutOption(MOSS_CANVAS_IDENTITY_RECOVERY_TIMEOUT_MS)),
          ),
    ],
    { concurrency: "unbounded" },
  );

  const phoneProbeOk =
    phoneDefinitelyAbsent ||
    (phoneSessionResult !== null &&
      phoneSessionResult._tag === "Success" &&
      Option.isSome(phoneSessionResult.success));
  const cloudProbeOk =
    cloudDefinitelyAbsent ||
    (cloudStateResult !== null &&
      cloudStateResult._tag === "Success" &&
      Option.isSome(cloudStateResult.success));
  const phoneSession =
    phoneSessionResult !== null &&
    phoneSessionResult._tag === "Success" &&
    Option.isSome(phoneSessionResult.success)
      ? phoneSessionResult.success.value
      : null;
  const cloudState =
    cloudStateResult !== null &&
    cloudStateResult._tag === "Success" &&
    Option.isSome(cloudStateResult.success)
      ? cloudStateResult.success.value
      : null;

  const phoneReady = phoneSession?.authenticated === true && phoneSession.session !== null;
  const cloudReady = cloudState?.authenticated === true && cloudState.account !== null;
  const recoveredPhone = buildRecoveredPhoneIdentity(phoneLocalIdentity, phoneSession);
  const recoveredCloud = buildRecoveredCloudIdentity(cloudLocalIdentity, cloudState);
  const activeGlobal =
    cloudState?.activeRealm === "global" || phoneSession?.activeRealm === "global";
  const activeCn = phoneSession?.activeRealm === "cn" || cloudState?.activeRealm === "cn";

  if (activeGlobal && activeCn) {
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  }

  if (phoneProbeOk && cloudProbeOk) {
    const phoneLocalFailed = phoneResult._tag === "Failure";
    const cloudLocalFailed = cloudResult._tag === "Failure";

    if (activeGlobal) {
      if (recoveredCloud) return recoveredCloud;
      return yield* Effect.fail(
        new MossMediaJobsError(
          phoneLocalFailed || cloudLocalFailed || cloudReady
            ? "account_recovery_required"
            : "authentication_required",
          401,
        ),
      );
    }
    if (activeCn) {
      if (recoveredPhone) return recoveredPhone;
      return yield* Effect.fail(
        new MossMediaJobsError(
          phoneLocalFailed || cloudLocalFailed || phoneReady
            ? "account_recovery_required"
            : "authentication_required",
          401,
        ),
      );
    }
    // Without an explicit activeRealm, NEVER fall back to a historical sibling
    // when either lane's local authority read failed.
    if (!phoneLocalFailed && !cloudLocalFailed) {
      if (recoveredCloud && !recoveredPhone) return recoveredCloud;
      if (recoveredPhone && !recoveredCloud) return recoveredPhone;
      if (!recoveredCloud && !recoveredPhone && !cloudReady && !phoneReady) {
        if (
          Option.isSome(secretStore) &&
          isMossLocalAuthorityTransitionPending(secretStore.value)
        ) {
          return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
        }
        return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
      }
    }
    return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
  }

  // If a sibling probe failed or timed out, ONLY allow a lane with positive,
  // verified durable activeRealm AND confirmed runtime active authority.
  if (
    !phoneProbeOk &&
    cloudProbeOk &&
    cloudLocalExplicitGlobal &&
    cloudState?.activeRealm === "global" &&
    recoveredCloud
  ) {
    return recoveredCloud;
  }

  if (Option.isSome(secretStore) && isMossLocalAuthorityTransitionPending(secretStore.value)) {
    return yield* Effect.fail(new MossMediaJobsError("account_transition_in_progress", 503));
  }
  return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
});

const validateResolvedCredential = (
  credential: {
    readonly realm: MossLocalAccountAuthority["realm"];
    readonly accessToken: string;
    readonly gatewayBaseUrl: string;
  },
  accountId: string,
) =>
  Effect.gen(function* () {
    if (
      !credential.accessToken.trim() ||
      /[\r\n]/u.test(credential.accessToken) ||
      !isTrustedMossManagedGatewayUrlForAuthority(
        credential.gatewayBaseUrl,
        credential.realm,
        process.env,
      )
    ) {
      return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
    }
    // The credential was resolved and validated by the account service. Checking
    // its subject closes a state/credential race when an account switches.
    const matchesSubject = yield* Effect.try({
      try: () =>
        JSON.parse(
          Buffer.from(credential.accessToken.split(".")[1] ?? "", "base64url").toString("utf8"),
        ).sub === accountId,
      catch: () => new MossMediaJobsError("account_recovery_required", 401),
    });
    if (!matchesSubject)
      return yield* Effect.fail(new MossMediaJobsError("account_recovery_required", 401));
    return {
      ...credential,
      account: { id: accountId, realm: credential.realm },
    } satisfies MossMediaCredential;
  });

const resolveMossMediaCredentialFresh = (local: MossLocalAccountAuthority) =>
  Effect.gen(function* () {
    const enterprise = yield* resolveActiveEnterpriseMediaCredential;
    if (enterprise) return enterprise;
    if (local.realm === "moss-enterprise-key") {
      return yield* Effect.fail(new MossMediaJobsError("authentication_required", 401));
    }
    const phone = yield* MossPhoneAccountService;
    const cloud = yield* MossCloudAccountService;

    // Fast path: local identity already unambiguously identifies the active
    // account, so ask only that lane for its credential instead of sequentially
    // running both phone.getSession() and cloud.getState() before fetching the token.
    if (local.realm === "supabase-google") {
      const credential = yield* cloud.getAuthorityCredential();
      return yield* validateResolvedCredential(credential, local.account.id);
    }
    const credential = yield* phone.getAuthorityCredential();
    return yield* validateResolvedCredential(credential, local.account.id);
  });

// One Canvas open asks for the cloud credential from several routes at once
// (models, jobs, providers), and every fresh answer validates the sign-in over
// the network inside the account's one-at-a-time lock: about 3 s each through a
// proxy, 14-15 s for an open. A credential validated a moment ago is reused
// while the account on this device is still the same (a local read that sees a
// logout or a switch at once) and its bearer has time left. The gateway checks
// the bearer on every call either way.
export const MOSS_MEDIA_CREDENTIAL_REUSE_MS = 60_000;
const MOSS_MEDIA_CREDENTIAL_EXPIRY_MARGIN_MS = 120_000;
let recentMediaCredential: {
  readonly credential: MossMediaCredential;
  readonly checkedAt: number;
  readonly expiresAt: number;
} | null = null;
let pendingMediaCredential: Deferred.Deferred<MossMediaCredential, unknown> | null = null;

/** Tests only: forget the reused credential. */
export function resetMossMediaCredentialReuse(): void {
  recentMediaCredential = null;
  pendingMediaCredential = null;
}

function bearerExpiresAt(accessToken: string): number | null {
  try {
    const exp = JSON.parse(
      Buffer.from(accessToken.split(".")[1] ?? "", "base64url").toString("utf8"),
    ).exp;
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

const sameMediaAccount = (
  credential: MossMediaCredential,
  local: Pick<MossLocalAccountAuthority, "account" | "realm" | "gatewayBaseUrl">,
) =>
  credential.account.id === local.account.id &&
  credential.realm === local.realm &&
  credential.gatewayBaseUrl === local.gatewayBaseUrl;

export const resolveMossMediaCredential = Effect.gen(function* () {
  const local = yield* Effect.result(resolveMossCanvasIdentity);
  const recent = recentMediaCredential;
  const now = Date.now();
  if (
    local._tag === "Success" &&
    recent &&
    now - recent.checkedAt >= 0 &&
    now - recent.checkedAt < MOSS_MEDIA_CREDENTIAL_REUSE_MS &&
    recent.expiresAt - now > MOSS_MEDIA_CREDENTIAL_EXPIRY_MARGIN_MS &&
    sameMediaAccount(recent.credential, local.success)
  )
    return recent.credential;
  recentMediaCredential = null;
  if (local._tag === "Failure") {
    return yield* Effect.fail(local.failure);
  }
  // Requests that arrive while a validation runs share it.
  const pending = pendingMediaCredential;
  if (pending) {
    const shared = yield* Effect.result(Deferred.await(pending));
    if (shared._tag === "Success" && sameMediaAccount(shared.success, local.success))
      return shared.success;
    // A failed or foreign answer is not reused: this request asks on its own.
  }
  const deferred = yield* Deferred.make<MossMediaCredential, unknown>();
  pendingMediaCredential = deferred;
  const checkedAt = Date.now();
  return yield* resolveMossMediaCredentialFresh(local.success).pipe(
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        if (pendingMediaCredential === deferred) pendingMediaCredential = null;
        if (Exit.isSuccess(exit)) {
          const expiresAt = bearerExpiresAt(exit.value.accessToken);
          recentMediaCredential =
            expiresAt !== null ? { credential: exit.value, checkedAt, expiresAt } : null;
        }
        yield* Deferred.done(deferred, exit);
      }),
    ),
  );
});

const pendingInstalledModels = new WeakMap<
  object,
  Deferred.Deferred<string[], MossMediaJobsError>
>();

export const installedMossMediaModels = Effect.gen(function* () {
  const discovery = yield* Effect.serviceOption(ProviderDiscoveryService);
  if (Option.isNone(discovery))
    return yield* Effect.fail(new MossMediaJobsError("media_plugin_discovery_unavailable", 503));
  const service = discovery.value;
  // Coalesce concurrent plugin scans (e.g., Canvas opening /jobs and host.providers
  // at the same time) without caching stale install state across sequential calls.
  const inFlight = pendingInstalledModels.get(service);
  if (inFlight) {
    return yield* Deferred.await(inFlight);
  }
  const deferred = yield* Deferred.make<string[], MossMediaJobsError>();
  pendingInstalledModels.set(service, deferred);
  return yield* Effect.gen(function* () {
    const result = yield* service
      .listPlugins({
        provider: "codex",
        instanceId: codexAccountInstanceId("moss"),
      })
      .pipe(
        Effect.mapError(() => new MossMediaJobsError("media_plugin_discovery_unavailable", 503)),
      );
    if (
      !result.marketplaces.some((marketplace) => marketplace.name === "moss-bundled") &&
      result.marketplaceLoadErrors.length > 0
    ) {
      return yield* Effect.fail(new MossMediaJobsError("media_plugin_discovery_unavailable", 503));
    }
    const installed = new Set(
      result.marketplaces
        .filter((marketplace) => marketplace.name === "moss-bundled")
        .flatMap((marketplace) => marketplace.plugins)
        .filter(
          (plugin) => plugin.installed && plugin.enabled && plugin.availability === "AVAILABLE",
        )
        .map((plugin) => plugin.id),
    );
    return Object.entries(MODEL_PLUGINS)
      .filter(([, plugins]) => plugins.some((plugin) => installed.has(`${plugin}@moss-bundled`)))
      .map(([model]) => model);
  }).pipe(
    Effect.onExit((exit) =>
      Effect.gen(function* () {
        if (pendingInstalledModels.get(service) === deferred) {
          pendingInstalledModels.delete(service);
        }
        yield* Deferred.done(deferred, exit);
      }),
    ),
  );
});
