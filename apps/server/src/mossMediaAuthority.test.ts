import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Deferred, Effect, Fiber, Layer, ServiceMap } from "effect";
import { withMossLocalAuthorityTransition } from "./account/mossAccountLifecycleLock";
import { MossCloudAccountService } from "./account/Services/MossCloudAccountService";
import { MossEnterpriseKeyAccount } from "./account/Services/MossEnterpriseKeyAccount";
import { MossPhoneAccountService } from "./account/Services/MossPhoneAccountService";
import { ServerSecretStore, type ServerSecretStoreShape } from "./auth/Services/ServerSecretStore";
import { ProviderDiscoveryService } from "./provider/Services/ProviderDiscoveryService";
import {
  installedMossMediaModels,
  MOSS_MEDIA_CREDENTIAL_REUSE_MS,
  resetMossMediaCredentialReuse,
  resolveMossCanvasIdentity,
  resolveMossMediaCredential,
} from "./mossMediaAuthority";

const gateway = "https://gateway.example/functions/v1/moss-model-gateway/v1";
const googleGateway = "https://global.supabase.co/functions/v1/moss-model-gateway/v1";

beforeEach(() => {
  vi.stubEnv("MOSS_MEMFIRE_PHONE_MODEL_GATEWAY_URL", gateway);
  vi.stubEnv("MOSS_SUPABASE_GOOGLE_MODEL_GATEWAY_URL", googleGateway);
});
afterEach(() => {
  resetMossMediaCredentialReuse();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function harness(options: { exp?: number | null; validate?: () => Promise<void> } = {}) {
  const state = { accountId: "account-a", validations: 0, fail: false };
  const token = () =>
    `header.${Buffer.from(
      JSON.stringify({
        sub: state.accountId,
        ...(options.exp === null ? {} : { exp: options.exp ?? Date.now() / 1000 + 3600 }),
      }),
    ).toString("base64url")}.signature`;
  const layer = Layer.mergeAll(
    Layer.succeed(MossPhoneAccountService, {
      // Local and cheap: it sees a logout or a switch at once.
      getLocalAuthority: () =>
        Effect.sync(() => ({
          activeRealm: "cn",
          identity: {
            realm: "memfire-phone",
            gatewayBaseUrl: gateway,
            account: { id: state.accountId, realm: "memfire-phone" },
          },
        })),
      getSession: () =>
        Effect.sync(() => ({
          authenticated: true,
          activeRealm: "cn",
          session: { user: { id: state.accountId } },
        })),
      // The network sign-in check the reuse saves.
      getAuthorityCredential: () =>
        Effect.promise(async () => {
          state.validations += 1;
          await options.validate?.();
          if (state.fail) throw new Error("offline");
          return {
            realm: "memfire-phone",
            gatewayBaseUrl: gateway,
            issuer: "https://auth.example",
            realtimeRelayUrl: "wss://relay.example",
            accessToken: token(),
          };
        }).pipe(Effect.orDie),
    } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
    Layer.succeed(MossEnterpriseKeyAccount, {
      getActiveAuthorityCredential: () => Effect.succeed(null),
    } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
    Layer.succeed(MossCloudAccountService, {
      getState: () => Effect.succeed({ authenticated: false, account: null }),
      getLocalAuthority: () => Effect.succeed({ identity: null }),
    } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
  );
  const resolve = () => Effect.runPromise(resolveMossMediaCredential.pipe(Effect.provide(layer)));
  return { state, resolve };
}

describe("resolveMossMediaCredential", () => {
  it("reuses a credential checked a moment ago for the same account", async () => {
    const app = harness();
    const first = await app.resolve();
    const second = await app.resolve();
    expect(second).toEqual(first);
    expect(second.account.id).toBe("account-a");
    expect(app.state.validations).toBe(1);
  });

  it("shares one sign-in check between requests that arrive together", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const app = harness({ validate: () => gate });
    const pending = Promise.all([app.resolve(), app.resolve(), app.resolve()]);
    await vi.waitFor(() => expect(app.state.validations).toBe(1));
    release();
    const results = await pending;
    expect(new Set(results.map((credential) => credential.accessToken)).size).toBe(1);
    expect(app.state.validations).toBe(1);
  });

  it("checks again as soon as the account on this device changes", async () => {
    const app = harness();
    await app.resolve();
    app.state.accountId = "account-b";
    const switched = await app.resolve();
    expect(switched.account.id).toBe("account-b");
    expect(app.state.validations).toBe(2);
  });

  it("checks again after the reuse window", async () => {
    const app = harness();
    const start = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(start);
    await app.resolve();
    now.mockReturnValue(start + MOSS_MEDIA_CREDENTIAL_REUSE_MS - 1);
    await app.resolve();
    expect(app.state.validations).toBe(1);
    now.mockReturnValue(start + MOSS_MEDIA_CREDENTIAL_REUSE_MS);
    await app.resolve();
    expect(app.state.validations).toBe(2);
  });

  it("never reuses a bearer close to expiry or without an expiry", async () => {
    const soon = harness({ exp: Date.now() / 1000 + 60 });
    await soon.resolve();
    await soon.resolve();
    expect(soon.state.validations).toBe(2);
    resetMossMediaCredentialReuse();
    const unknown = harness({ exp: null });
    await unknown.resolve();
    await unknown.resolve();
    expect(unknown.state.validations).toBe(2);
  });

  it("never reuses a failed check", async () => {
    const app = harness();
    app.state.fail = true;
    await expect(app.resolve()).rejects.toBeDefined();
    app.state.fail = false;
    await expect(app.resolve()).resolves.toMatchObject({ account: { id: "account-a" } });
    expect(app.state.validations).toBe(2);
  });

  it("uses local identity directly without calling phone.getSession() or cloud.getState()", async () => {
    const phoneGetSession = vi.fn(() => Effect.die("must not call phone.getSession"));
    const cloudGetState = vi.fn(() => Effect.die("must not call cloud.getState"));
    const phoneToken = `header.${Buffer.from(
      JSON.stringify({ sub: "phone-fast", exp: Date.now() / 1000 + 3600 }),
    ).toString("base64url")}.signature`;
    const layer = Layer.mergeAll(
      Layer.succeed(MossPhoneAccountService, {
        getLocalAuthority: () =>
          Effect.succeed({
            activeRealm: "cn",
            identity: {
              realm: "memfire-phone",
              gatewayBaseUrl: gateway,
              account: { id: "phone-fast", realm: "memfire-phone" },
            },
          }),
        getSession: phoneGetSession,
        getAuthorityCredential: () =>
          Effect.succeed({
            realm: "memfire-phone",
            gatewayBaseUrl: gateway,
            issuer: "https://auth.example",
            realtimeRelayUrl: "wss://relay.example",
            accessToken: phoneToken,
          }),
      } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
      Layer.succeed(MossEnterpriseKeyAccount, {
        getActiveAuthorityCredential: () => Effect.succeed(null),
      } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
      Layer.succeed(MossCloudAccountService, {
        getLocalAuthority: () => Effect.succeed({ identity: null }),
        getState: cloudGetState,
      } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
    );
    const credential = await Effect.runPromise(
      resolveMossMediaCredential.pipe(Effect.provide(layer)),
    );
    expect(credential.account).toEqual({ id: "phone-fast", realm: "memfire-phone" });
    expect(phoneGetSession).not.toHaveBeenCalled();
    expect(cloudGetState).not.toHaveBeenCalled();
  });

  it("resolves Google Cloud credentials directly even if a stale phone session probe would hang", async () => {
    const phoneGetSession = vi.fn(() => Effect.never);
    const googleToken = `header.${Buffer.from(
      JSON.stringify({ sub: "google-user-1", exp: Date.now() / 1000 + 3600 }),
    ).toString("base64url")}.signature`;
    const layer = Layer.mergeAll(
      Layer.succeed(MossPhoneAccountService, {
        getLocalAuthority: () =>
          Effect.succeed({
            identity: {
              realm: "memfire-phone",
              gatewayBaseUrl: gateway,
              account: { id: "stale-phone", realm: "memfire-phone" },
            },
          }),
        getSession: phoneGetSession,
        getAuthorityCredential: () => Effect.die("must not call phone credential"),
      } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
      Layer.succeed(MossEnterpriseKeyAccount, {
        getActiveAuthorityCredential: () => Effect.succeed(null),
      } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
      Layer.succeed(MossCloudAccountService, {
        getLocalAuthority: () =>
          Effect.succeed({
            activeRealm: "global",
            identity: {
              realm: "supabase-google",
              gatewayBaseUrl: googleGateway,
              account: { id: "google-user-1", realm: "supabase-google" },
              displayName: "Shengyang Xie",
            },
          }),
        getState: () => Effect.die("must not call cloud.getState on local fast path"),
        getAuthorityCredential: () =>
          Effect.succeed({
            realm: "supabase-google",
            gatewayBaseUrl: googleGateway,
            issuer: "https://global.supabase.co/auth/v1",
            realtimeRelayUrl: "https://rt-global.example",
            accessToken: googleToken,
          }),
      } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
    );
    const credential = await Effect.runPromise(
      resolveMossMediaCredential.pipe(Effect.provide(layer)),
    );
    expect(credential.account).toEqual({ id: "google-user-1", realm: "supabase-google" });
    expect(phoneGetSession).not.toHaveBeenCalled();
  });
});

describe("resolveMossCanvasIdentity Google recovery and transition handling", () => {
  const googleIdentity = {
    realm: "supabase-google" as const,
    gatewayBaseUrl: googleGateway,
    account: { id: "google-sx", realm: "supabase-google" as const },
    displayName: "Shengyang Xie",
  };
  const phoneIdentity = {
    realm: "memfire-phone" as const,
    gatewayBaseUrl: gateway,
    account: { id: "phone-old", realm: "memfire-phone" as const },
    displayName: "Old Phone",
  };

  it.each([
    {
      name: "phone local read failure while Google owns durable global binding and runtime state",
      phoneLocal: () => Effect.fail(new Error("phone persistence failed")),
      cloudLocal: () =>
        Effect.succeed({ activeRealm: "global" as const, identity: googleIdentity }),
      cloudState: () =>
        Effect.succeed({
          authenticated: true,
          activeRealm: "global" as const,
          account: { id: "google-sx", displayName: "Shengyang Xie" },
        }),
    },
    {
      name: "pending/corrupt managed binding causing cloud.getLocalAuthority failure while Google is signed in",
      phoneLocal: () => Effect.succeed({ identity: null }),
      cloudLocal: () => Effect.fail(new Error("LOCAL_MANAGED_BINDING_UNAVAILABLE")),
      cloudState: () =>
        Effect.succeed({
          authenticated: true,
          activeRealm: "global" as const,
          account: { id: "google-sx", displayName: "Shengyang Xie" },
        }),
    },
    {
      name: "historical CN phone record alongside Google when durable binding is missing and cloud is global",
      phoneLocal: () => Effect.succeed({ identity: phoneIdentity }),
      cloudLocal: () => Effect.succeed({ identity: googleIdentity }),
      cloudState: () =>
        Effect.succeed({
          authenticated: true,
          activeRealm: "global" as const,
          account: { id: "google-sx", displayName: "Shengyang Xie" },
        }),
    },
    {
      name: "pending binding where phone fell back to activeRealm cn while Google is the active global session",
      phoneLocal: () => Effect.succeed({ activeRealm: "cn" as const, identity: phoneIdentity }),
      cloudLocal: () => Effect.fail(new Error("LOCAL_MANAGED_BINDING_UNAVAILABLE")),
      cloudState: () =>
        Effect.succeed({
          authenticated: true,
          activeRealm: "global" as const,
          account: { id: "google-sx", displayName: "Shengyang Xie" },
        }),
    },
  ])("recovers the verified Google Canvas identity: $name", async (scenario) => {
    const layer = Layer.mergeAll(
      Layer.succeed(MossPhoneAccountService, {
        getLocalAuthority: scenario.phoneLocal,
        getSession: () => Effect.succeed({ authenticated: false, session: null }),
      } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
      Layer.succeed(MossEnterpriseKeyAccount, {
        getActiveAuthorityCredential: () => Effect.succeed(null),
      } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
      Layer.succeed(MossCloudAccountService, {
        getLocalAuthority: scenario.cloudLocal,
        getState: scenario.cloudState,
      } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
    );
    const resolved = await Effect.runPromise(resolveMossCanvasIdentity.pipe(Effect.provide(layer)));
    expect(resolved).toMatchObject({
      realm: "supabase-google",
      gatewayBaseUrl: googleGateway,
      account: { id: "google-sx", realm: "supabase-google" },
      displayName: "Shengyang Xie",
    });
  });

  describe("strict fail-closed account and realm isolation", () => {
    const phoneToken = `header.${Buffer.from(
      JSON.stringify({ sub: "phone-old", exp: Date.now() / 1000 + 3600 }),
    ).toString("base64url")}.signature`;
    const googleToken = `header.${Buffer.from(
      JSON.stringify({ sub: "google-sx", exp: Date.now() / 1000 + 3600 }),
    ).toString("base64url")}.signature`;

    it("fails closed when enterprise authority read fails, even with valid accounts and a warm credential cache", async () => {
      let enterpriseShouldFail = false;
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: () =>
            Effect.succeed({ activeRealm: "cn" as const, identity: phoneIdentity }),
          getSession: () =>
            Effect.succeed({
              authenticated: true,
              activeRealm: "cn" as const,
              session: { user: { id: "phone-old" } },
            }),
          getAuthorityCredential: () =>
            Effect.succeed({
              realm: "memfire-phone" as const,
              gatewayBaseUrl: gateway,
              issuer: "https://auth.example",
              realtimeRelayUrl: "wss://relay.example",
              accessToken: phoneToken,
            }),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () =>
            enterpriseShouldFail
              ? Effect.fail(new Error("enterprise binding unreadable"))
              : Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: () => Effect.succeed({ identity: googleIdentity }),
          getState: () =>
            Effect.succeed({
              authenticated: true,
              account: { id: "google-sx", displayName: "Shengyang Xie" },
            }),
          getAuthorityCredential: () =>
            Effect.succeed({
              realm: "supabase-google" as const,
              gatewayBaseUrl: googleGateway,
              issuer: "https://global.supabase.co/auth/v1",
              realtimeRelayUrl: "https://rt-global.example",
              accessToken: googleToken,
            }),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      // Warm recentMediaCredential cache with Phone credential.
      const warmed = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.provide(layer)),
      );
      expect(warmed.account).toEqual({ id: "phone-old", realm: "memfire-phone" });

      // Enterprise authority failure must immediately invalidate reuse and fail closed on BOTH paths.
      enterpriseShouldFail = true;
      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "account_recovery_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "account_recovery_required", status: 401 });
    });

    it("fails closed when phone local read fails instead of falling back to non-active historical Google", async () => {
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: () => Effect.fail(new Error("phone persistence failed")),
          getSession: () => Effect.succeed({ authenticated: false, session: null }),
          getAuthorityCredential: () => Effect.die("must not fetch phone credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () => Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: () => Effect.succeed({ identity: googleIdentity }),
          getState: () =>
            Effect.succeed({
              authenticated: true,
              account: { id: "google-sx", displayName: "Shengyang Xie" },
            }),
          getAuthorityCredential: () => Effect.die("must not leak historical Google credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "account_recovery_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "account_recovery_required", status: 401 });
    });

    it("fails closed when cloud local read fails and cloud.getState() times out instead of falling back to historical Phone", async () => {
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: () =>
            Effect.succeed({ activeRealm: "cn" as const, identity: phoneIdentity }),
          getSession: () =>
            Effect.succeed({
              authenticated: true,
              activeRealm: "cn" as const,
              session: { user: { id: "phone-old" } },
            }),
          getAuthorityCredential: () => Effect.die("must not leak historical Phone credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () => Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: () => Effect.fail(new Error("LOCAL_MANAGED_BINDING_UNAVAILABLE")),
          getState: () => Effect.never,
          getAuthorityCredential: () => Effect.die("must not fetch cloud credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "account_recovery_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "account_recovery_required", status: 401 });
    });

    it("fails closed when CN Phone has a pending binding and phone.getSession() times out alongside non-global historical Google", async () => {
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: () =>
            Effect.succeed({ activeRealm: "cn" as const, identity: phoneIdentity }),
          getSession: () => Effect.never,
          getAuthorityCredential: () => Effect.die("must not fetch phone credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () => Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: () => Effect.fail(new Error("LOCAL_MANAGED_BINDING_UNAVAILABLE")),
          getState: () =>
            Effect.succeed({
              authenticated: true,
              account: { id: "google-sx", displayName: "Shengyang Xie" },
            }),
          getAuthorityCredential: () => Effect.die("must not leak historical Google credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "account_recovery_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "account_recovery_required", status: 401 });
    });

    it.each([
      {
        name: "explicit CN activeRealm with missing phone identity never pivots to historical Google",
        phoneLocal: () => Effect.succeed({ activeRealm: "cn" as const, identity: null }),
        cloudLocal: () => Effect.succeed({ identity: googleIdentity }),
      },
      {
        name: "explicit CN activeRealm with missing phone identity and degraded cloud read never pivots to Google",
        phoneLocal: () => Effect.succeed({ activeRealm: "cn" as const, identity: null }),
        cloudLocal: () => Effect.fail(new Error("LOCAL_MANAGED_BINDING_UNAVAILABLE")),
      },
      {
        name: "explicit global activeRealm with missing cloud identity never pivots to historical Phone",
        phoneLocal: () => Effect.succeed({ identity: phoneIdentity }),
        cloudLocal: () => Effect.succeed({ activeRealm: "global" as const, identity: null }),
      },
      {
        name: "explicit global activeRealm with missing cloud identity and degraded phone read never pivots to Phone",
        phoneLocal: () => Effect.fail(new Error("phone persistence failed")),
        cloudLocal: () => Effect.succeed({ activeRealm: "global" as const, identity: null }),
      },
    ])("$name", async (scenario) => {
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: scenario.phoneLocal,
          getSession: () => Effect.die("must not probe sibling when explicit realm is missing"),
          getAuthorityCredential: () => Effect.die("must not leak phone credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () => Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: scenario.cloudLocal,
          getState: () => Effect.die("must not probe sibling when explicit realm is missing"),
          getAuthorityCredential: () => Effect.die("must not leak cloud credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "authentication_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "authentication_required", status: 401 });
    });

    it.each([
      {
        name: "untrusted gateway URL on active CN Phone fails closed instead of pivoting to Google",
        phoneLocal: () =>
          Effect.succeed({
            activeRealm: "cn" as const,
            identity: { ...phoneIdentity, gatewayBaseUrl: "https://untrusted.evil/v1" },
          }),
        cloudLocal: () => Effect.succeed({ identity: googleIdentity }),
      },
      {
        name: "untrusted gateway URL on active Google fails closed instead of pivoting to Phone",
        phoneLocal: () => Effect.succeed({ identity: phoneIdentity }),
        cloudLocal: () =>
          Effect.succeed({
            activeRealm: "global" as const,
            identity: { ...googleIdentity, gatewayBaseUrl: "https://untrusted.evil/v1" },
          }),
      },
    ])("$name", async (scenario) => {
      const layer = Layer.mergeAll(
        Layer.succeed(MossPhoneAccountService, {
          getLocalAuthority: scenario.phoneLocal,
          getSession: () => Effect.die("must fail closed before probing"),
          getAuthorityCredential: () => Effect.die("must not leak phone credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
        Layer.succeed(MossEnterpriseKeyAccount, {
          getActiveAuthorityCredential: () => Effect.succeed(null),
        } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
        Layer.succeed(MossCloudAccountService, {
          getLocalAuthority: scenario.cloudLocal,
          getState: () => Effect.die("must fail closed before probing"),
          getAuthorityCredential: () => Effect.die("must not leak cloud credential"),
        } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
      );

      const identityFailure = await Effect.runPromise(
        resolveMossCanvasIdentity.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(identityFailure).toMatchObject({ code: "account_recovery_required", status: 401 });

      const credentialFailure = await Effect.runPromise(
        resolveMossMediaCredential.pipe(Effect.flip, Effect.provide(layer)),
      );
      expect(credentialFailure).toMatchObject({ code: "account_recovery_required", status: 401 });
    });
  });

  it("waits briefly for an in-flight local authority transition instead of reporting signed-out", async () => {
    const secretStore: ServerSecretStoreShape = {
      get: () => Effect.succeed(null),
      set: () => Effect.void,
      getOrCreateRandom: (_name, bytes) => Effect.succeed(new Uint8Array(bytes)),
      remove: () => Effect.void,
    };
    let committed = false;
    const layer = Layer.mergeAll(
      Layer.succeed(ServerSecretStore, secretStore),
      Layer.succeed(MossPhoneAccountService, {
        getLocalAuthority: () => Effect.succeed({ identity: null }),
      } as unknown as ServiceMap.Service.Shape<typeof MossPhoneAccountService>),
      Layer.succeed(MossEnterpriseKeyAccount, {
        getActiveAuthorityCredential: () => Effect.succeed(null),
      } as unknown as ServiceMap.Service.Shape<typeof MossEnterpriseKeyAccount>),
      Layer.succeed(MossCloudAccountService, {
        getLocalAuthority: () =>
          Effect.sync(() =>
            committed
              ? { activeRealm: "global" as const, identity: googleIdentity }
              : { identity: null },
          ),
      } as unknown as ServiceMap.Service.Shape<typeof MossCloudAccountService>),
    );

    const resolved = await Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const transition = yield* withMossLocalAuthorityTransition(
        secretStore,
        Deferred.succeed(entered, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(
            Effect.sync(() => {
              committed = true;
            }),
          ),
        ),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      const reading = yield* resolveMossCanvasIdentity.pipe(Effect.forkChild);
      yield* Effect.sleep("25 millis");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(transition);
      return yield* Fiber.join(reading);
    }).pipe(Effect.provide(layer), Effect.scoped, Effect.runPromise);

    expect(resolved.account).toEqual({ id: "google-sx", realm: "supabase-google" });
  });
});

describe("installedMossMediaModels", () => {
  it("coalesces concurrent in-flight plugin scans into one listPlugins call", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const listPlugins = vi.fn(() =>
      Effect.promise(async () => {
        await gate;
        return {
          marketplaces: [
            {
              name: "moss-bundled",
              plugins: [
                {
                  id: "moss-imagegen@moss-bundled",
                  installed: true,
                  enabled: true,
                  availability: "AVAILABLE",
                },
              ],
            },
          ],
          marketplaceLoadErrors: [],
        };
      }),
    );
    const layer = Layer.succeed(ProviderDiscoveryService, {
      listPlugins,
    } as unknown as ServiceMap.Service.Shape<typeof ProviderDiscoveryService>);

    const pending = Promise.all([
      Effect.runPromise(installedMossMediaModels.pipe(Effect.provide(layer))),
      Effect.runPromise(installedMossMediaModels.pipe(Effect.provide(layer))),
      Effect.runPromise(installedMossMediaModels.pipe(Effect.provide(layer))),
    ]);
    await vi.waitFor(() => expect(listPlugins).toHaveBeenCalledTimes(1));
    release();
    const [a, b, c] = await pending;
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(listPlugins).toHaveBeenCalledTimes(1);
  });
});
