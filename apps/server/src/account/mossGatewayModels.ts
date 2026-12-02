// FILE: mossGatewayModels.ts
// Purpose: Ask the regional Moss model gateway which models this account may
// use right now. The gateway answers `/v1/models` from the account's database
// entitlement intersected with the realm catalog, so this is the single
// database-backed source for the model lineup a managed engine presents.
// Layer: account (server). The caller must distinguish an authenticated,
// entitled catalog from an unavailable gateway. In particular, an HTTP error
// must never be collapsed into an empty/null catalog and then presented as a
// usable static realm lineup.

import { Effect } from "effect";
import type { MossAccountTier } from "@moss/shared/mossRealmCatalog";

import { isMossConnectionLevelFailure, type MossServiceEntryRouter } from "./mossServiceEntries";

export interface FetchMossGatewayModelIdsInput {
  readonly gatewayBaseUrl: string;
  readonly accessToken: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

export type MossGatewayModelCatalogStatus =
  | "ready"
  | "auth-denied"
  | "no-entitlement"
  | "transport-degraded";

export type MossGatewayModelCatalog = {
  readonly status: MossGatewayModelCatalogStatus;
  readonly models: ReadonlyArray<string>;
  readonly accountTier?: MossAccountTier;
  readonly isFreeAccount?: boolean;
  /**
   * Set with "transport-degraded" when no HTTP response arrived at all (a reset, refused or
   * timed-out connection, a TLS or DNS failure), so the caller may try another entry. An HTTP
   * answer, even a 5xx, never sets it.
   */
  readonly connectionFailed?: true;
};

/**
 * The array/null union is retained for injected test doubles and older
 * extensions. The live implementation always returns a tagged catalog.
 */
export type FetchMossGatewayModelIds = (
  input: FetchMossGatewayModelIdsInput,
) => Effect.Effect<MossGatewayModelCatalog | ReadonlyArray<string> | null>;

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_MODEL_IDS = 512;

function safeGatewayHost(gatewayBaseUrl: string): string {
  try {
    return new URL(gatewayBaseUrl).host || "unknown";
  } catch {
    return "invalid-url";
  }
}

function readErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const directCode = (error as { code?: unknown }).code;
  if (typeof directCode === "string" && directCode.length > 0) return directCode;
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const causeCode = (cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && causeCode.length > 0) return causeCode;
  }
  return undefined;
}

export function mossGatewayModelsUrl(gatewayBaseUrl: string): string {
  const url = new URL(gatewayBaseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "").replace(/(?:\/v1)+$/, "")}/v1/models`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function parseMossGatewayAccountTier(payload: unknown): MossAccountTier | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const tier = (payload as { account_tier?: unknown }).account_tier;
  return tier === "free" || tier === "paid" || tier === "enterprise" ? tier : undefined;
}

export function parseMossGatewayIsFreeAccount(payload: unknown): boolean | undefined {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return undefined;
  const isFree = (payload as { is_free_account?: unknown }).is_free_account;
  return typeof isFree === "boolean" ? isFree : undefined;
}

export function parseMossGatewayModelIds(payload: unknown): ReadonlyArray<string> | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) return null;
  const ids: string[] = [];
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const record = entry as { id?: unknown; enabled?: unknown };
    if (record.enabled === false) continue;
    const id = record.id;
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (trimmed.length === 0 || trimmed.length > 200 || ids.includes(trimmed)) continue;
    ids.push(trimmed);
    if (ids.length >= MAX_MODEL_IDS) break;
  }
  return ids;
}

interface GatewayDegradedDiagnostic {
  readonly reason: "http_error" | "malformed_payload" | "fetch_error";
  readonly httpStatus?: number | undefined;
  readonly errorName?: string | undefined;
  readonly errorCode?: string | undefined;
}

interface FetchCatalogOutcome {
  readonly catalog: MossGatewayModelCatalog;
  readonly degraded: GatewayDegradedDiagnostic | null;
}

/** Default implementation against the live gateway. */
export const fetchMossGatewayModelIds: FetchMossGatewayModelIds = (input) =>
  Effect.gen(function* () {
    const outcome: FetchCatalogOutcome = yield* Effect.tryPromise(
      async (): Promise<FetchCatalogOutcome> => {
        const fetchImplementation = input.fetch ?? globalThis.fetch;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), input.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        try {
          const response = await fetchImplementation(mossGatewayModelsUrl(input.gatewayBaseUrl), {
            method: "GET",
            headers: {
              authorization: `Bearer ${input.accessToken}`,
              accept: "application/json",
              // Cloudflare's CN edge rejects requests with an empty/unknown
              // fingerprint. Keep the production server identity explicit so
              // model discovery works through the real tunnel as it does in the
              // desktop renderer.
              "user-agent": "Moss",
            },
            redirect: "error",
            signal: controller.signal,
          });
          if (!response.ok) {
            const status =
              response.status === 401 || response.status === 403
                ? "auth-denied"
                : response.status === 404 || response.status === 402
                  ? "no-entitlement"
                  : "transport-degraded";
            await response.body?.cancel().catch(() => undefined);
            return {
              catalog: { status, models: [] },
              degraded:
                status === "transport-degraded"
                  ? { reason: "http_error", httpStatus: response.status }
                  : null,
            };
          }
          const payload = await response.json();
          const models = parseMossGatewayModelIds(payload);
          if (models === null) {
            return {
              catalog: { status: "transport-degraded", models: [] },
              degraded: { reason: "malformed_payload", httpStatus: response.status },
            };
          }
          if (models.length === 0) {
            return {
              catalog: { status: "no-entitlement", models: [] },
              degraded: null,
            };
          }
          const accountTier = parseMossGatewayAccountTier(payload);
          const isFreeAccount = parseMossGatewayIsFreeAccount(payload);
          return {
            catalog: {
              status: "ready",
              models,
              ...(accountTier ? { accountTier } : {}),
              ...(isFreeAccount !== undefined ? { isFreeAccount } : {}),
            },
            degraded: null,
          };
        } finally {
          clearTimeout(timer);
        }
      },
    ).pipe(
      Effect.catch((error): Effect.Effect<FetchCatalogOutcome> => {
        const errorName = error instanceof Error ? error.name : undefined;
        const errorCode = readErrorCode(error);
        const catalog: MossGatewayModelCatalog = isMossConnectionLevelFailure(error)
          ? { status: "transport-degraded", models: [], connectionFailed: true }
          : { status: "transport-degraded", models: [] };
        return Effect.succeed({
          catalog,
          degraded: {
            reason: "fetch_error",
            ...(errorName ? { errorName } : {}),
            ...(errorCode ? { errorCode } : {}),
          },
        });
      }),
    );

    if (outcome.degraded) {
      const degraded = outcome.degraded;
      yield* Effect.logWarning("Moss model gateway /v1/models check degraded", {
        gatewayHost: safeGatewayHost(input.gatewayBaseUrl),
        reason: degraded.reason,
        ...(degraded.httpStatus !== undefined ? { httpStatus: degraded.httpStatus } : {}),
        ...(degraded.errorName ? { errorName: degraded.errorName } : {}),
        ...(degraded.errorCode ? { errorCode: degraded.errorCode } : {}),
      });
    }

    return outcome.catalog;
  });

/** Whether a catalog answer says the request never reached the gateway. */
export function isMossGatewayCatalogConnectionFailure(
  result: MossGatewayModelCatalog | ReadonlyArray<string> | null,
): boolean {
  return result !== null && "status" in result && result.connectionFailed === true;
}

/**
 * The catalog from the entry in use, tried once more on the next usable entry when the request
 * failed below HTTP. `/v1/models` is a read, so asking a second entry is safe; the failure is
 * reported, so the entry becomes suspect and the next request goes to the entry that answered.
 * Returns the normalized catalog and the entry that answered (or, when none did, the entry in
 * use now): lanes are provisioned with that entry.
 */
export const fetchMossGatewayCatalogViaEntries = (input: {
  readonly fetchGatewayModels: FetchMossGatewayModelIds;
  readonly entries: MossServiceEntryRouter | null;
  readonly gatewayBaseUrl: string;
  readonly accessToken: string;
  readonly timeoutMs?: number | undefined;
}): Effect.Effect<{
  readonly catalog: MossGatewayModelCatalog;
  readonly gatewayBaseUrl: string;
}> =>
  Effect.gen(function* () {
    const { entries, accessToken, timeoutMs } = input;
    const ask = (gatewayBaseUrl: string) =>
      input.fetchGatewayModels({
        gatewayBaseUrl,
        accessToken,
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      });
    const first = yield* ask(input.gatewayBaseUrl);
    if (!entries || !isMossGatewayCatalogConnectionFailure(first)) {
      return {
        catalog: normalizeMossGatewayModelCatalog(first),
        gatewayBaseUrl: input.gatewayBaseUrl,
      };
    }
    const next = yield* Effect.promise(() => entries.reportConnectionFailure(input.gatewayBaseUrl));
    if (next === input.gatewayBaseUrl) {
      return { catalog: normalizeMossGatewayModelCatalog(first), gatewayBaseUrl: next };
    }
    const second = yield* ask(next);
    if (!isMossGatewayCatalogConnectionFailure(second)) {
      return { catalog: normalizeMossGatewayModelCatalog(second), gatewayBaseUrl: next };
    }
    const after = yield* Effect.promise(() => entries.reportConnectionFailure(next));
    return { catalog: normalizeMossGatewayModelCatalog(second), gatewayBaseUrl: after };
  });

/**
 * Whether a catalog answer lets Moss set up (or keep) its managed lanes. `/v1/models` is an
 * entitlement hint, and lanes are always provisioned with the product lineup. "auth-denied"
 * and "no-entitlement" are answers about the account and stop provisioning. An unreachable
 * gateway ("transport-degraded": timeout, network, a Cloudflare 5xx) is not: skipping there
 * left a signed-in account with every Moss lane torn down after a token refresh, which looks
 * exactly like being signed out. With lanes in place, a chat reports the outage instead.
 */
export function mossGatewayCatalogAllowsProvisioning(catalog: MossGatewayModelCatalog): boolean {
  return catalog.status === "ready" || catalog.status === "transport-degraded";
}

/** Normalize legacy test doubles without making them look production-ready. */
export function normalizeMossGatewayModelCatalog(
  result: MossGatewayModelCatalog | ReadonlyArray<string> | null,
): MossGatewayModelCatalog {
  if (result === null) {
    return { status: "transport-degraded", models: [] };
  }
  if (!("status" in result)) {
    return result.length > 0
      ? { status: "ready", models: result as ReadonlyArray<string> }
      : { status: "no-entitlement", models: [] };
  }
  return result;
}
