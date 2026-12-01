// FILE: mossGoogleLoopback.ts
// Purpose: A one-use HTTP listener on 127.0.0.1 that receives the Google sign-in callback when
//          the browser does not hand moss:// back (RFC 8252 §7.3 loopback redirect).
// Layer: Desktop main-process utility
// Exports: the request check (pure, tested) and the listener

import { timingSafeEqual } from "node:crypto";
import * as Http from "node:http";

import { resolveMossAuthCallbackRoute } from "./mossAuthDeepLink";

/** Exactly the IPv4 loopback literal; never `localhost`, `::` or all interfaces. */
export const MOSS_GOOGLE_LOOPBACK_HOST = "127.0.0.1";
export const MOSS_GOOGLE_LOOPBACK_PATH = "/auth/callback";
/** No flow waits longer than this, whatever expiry the server gave. */
export const MOSS_GOOGLE_LOOPBACK_MAX_LIFETIME_MS = 10 * 60 * 1000;
/** Invalid requests tolerated before the listener closes for good. */
export const MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS = 20;

/** The parameter set the moss:// deep link already accepts. */
const CALLBACK_PARAMETERS = new Set([
  "code",
  "flow_id",
  "error",
  "error_code",
  "error_description",
]);
const REQUEST_TARGET_MAX_LENGTH = 16_384;
const FLOW_ID_PATTERN = /^[A-Za-z0-9._~-]{32,512}$/u;

export type MossGoogleLoopbackRequestResult =
  | { readonly kind: "accepted"; readonly route: string; readonly oauthError: boolean }
  /** `counted` is false for a wrong Host or an unbound listener, which never use up the cap. */
  | { readonly kind: "invalid"; readonly counted: boolean }
  | { readonly kind: "not_found" };

function flowIdsMatch(received: string, expected: string): boolean {
  const left = Buffer.from(received, "utf8");
  const right = Buffer.from(expected, "utf8");
  // Equal lengths are required by timingSafeEqual; compare against itself so the
  // mismatched-length path does comparable work.
  if (left.length !== right.length) {
    timingSafeEqual(right, right);
    return false;
  }
  return timingSafeEqual(left, right);
}

/**
 * Checks one request to the listener. The query is rebuilt as the equivalent
 * moss://auth/callback URL and goes through the same validator as the deep link;
 * the flow id must also be the one this listener was opened for.
 */
export function resolveMossGoogleLoopbackRequest(input: {
  readonly method: string | undefined;
  readonly target: string | undefined;
  readonly host: string | undefined;
  readonly port: number;
  readonly expectedFlowId: string | null;
}): MossGoogleLoopbackRequestResult {
  const target = input.target ?? "";
  if (!target.startsWith("/") || target.length > REQUEST_TARGET_MAX_LENGTH) {
    return { kind: "not_found" };
  }
  let url: URL;
  try {
    url = new URL(target, `http://${MOSS_GOOGLE_LOOPBACK_HOST}:${input.port}`);
  } catch {
    return { kind: "not_found" };
  }
  if (input.method !== "GET" || url.pathname !== MOSS_GOOGLE_LOOPBACK_PATH) {
    return { kind: "not_found" };
  }
  // A page elsewhere could reach this port through a rebound host name; only the
  // literal address this listener was given counts.
  if (
    input.host !== `${MOSS_GOOGLE_LOOPBACK_HOST}:${input.port}` ||
    input.expectedFlowId === null
  ) {
    // Not counted, so a port scanner or a rebinding page cannot close the listener.
    return { kind: "invalid", counted: false };
  }

  const entries = [...url.searchParams.entries()];
  if (entries.some(([name]) => !CALLBACK_PARAMETERS.has(name))) {
    return { kind: "invalid", counted: true };
  }
  const flowIds = url.searchParams.getAll("flow_id");
  if (flowIds.length !== 1 || !flowIdsMatch(flowIds[0] ?? "", input.expectedFlowId)) {
    return { kind: "invalid", counted: true };
  }
  const mossUrl = new URL("moss://auth/callback");
  for (const [name, value] of entries) mossUrl.searchParams.append(name, value);
  const route = resolveMossAuthCallbackRoute(mossUrl.toString());
  if (route === null) {
    return { kind: "invalid", counted: true };
  }
  return { kind: "accepted", route, oauthError: url.searchParams.has("error") };
}

const SIGNED_IN_TEXT = "已登录 Moss，可以回到 Moss 了。";
const FAILED_TEXT = "登录没有完成，请回到 Moss 再试一次。";

/** Fixed page; nothing from the request is ever written into it. */
export function mossGoogleLoopbackPage(oauthError: boolean): string {
  const text = oauthError ? FAILED_TEXT : SIGNED_IN_TEXT;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Moss</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px/1.5 system-ui,sans-serif;color:#1f1f1f;background:#faf9f5}@media (prefers-color-scheme:dark){body{color:#ececec;background:#1f1f1e}}</style></head><body><p>${text}</p></body></html>`;
}

export interface MossGoogleLoopbackListener {
  readonly port: number;
  /** Binds the listener to one flow and its expiry. False when it already closed. */
  readonly expect: (flowId: string, expiresAt: string) => boolean;
  readonly close: () => void;
}

/** Starts a listener on 127.0.0.1 with an OS-chosen port; resolves null when it can't. */
export function startMossGoogleLoopbackListener(options: {
  readonly onCallback: (route: string) => void;
  readonly now?: () => number;
}): Promise<MossGoogleLoopbackListener | null> {
  const now = options.now ?? Date.now;
  return new Promise((resolve) => {
    const server = Http.createServer();
    let port = 0;
    let expectedFlowId: string | null = null;
    let invalidRequests = 0;
    let closed = false;
    let expiryTimer: NodeJS.Timeout | null = null;

    const setExpiry = (delayMs: number) => {
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(close, Math.max(0, delayMs));
      expiryTimer.unref();
    };
    function close() {
      if (closed) return;
      closed = true;
      expectedFlowId = null;
      if (expiryTimer) clearTimeout(expiryTimer);
      expiryTimer = null;
      server.close();
      server.closeAllConnections();
    }

    server.requestTimeout = 10_000;
    server.headersTimeout = 10_000;
    server.on("request", (request, response) => {
      const respond = (status: number, contentType: string, body: string, then?: () => void) => {
        response.writeHead(status, {
          "Content-Type": contentType,
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          Connection: "close",
        });
        response.end(body, then);
      };
      if (closed) {
        respond(404, "text/plain; charset=utf-8", "Not found");
        return;
      }
      const result = resolveMossGoogleLoopbackRequest({
        method: request.method,
        target: request.url,
        host: request.headers.host,
        port,
        expectedFlowId,
      });
      if (result.kind === "not_found") {
        respond(404, "text/plain; charset=utf-8", "Not found");
        return;
      }
      if (result.kind === "invalid") {
        if (result.counted) invalidRequests += 1;
        respond(400, "text/plain; charset=utf-8", "Bad request", () => {
          if (invalidRequests >= MOSS_GOOGLE_LOOPBACK_MAX_INVALID_REQUESTS) close();
        });
        return;
      }
      expectedFlowId = null;
      respond(200, "text/html; charset=utf-8", mossGoogleLoopbackPage(result.oauthError), close);
      options.onCallback(result.route);
    });
    server.on("error", () => {
      // Never log the request: its query carries the authorization code.
      if (port === 0) resolve(null);
      close();
    });
    server.listen({ host: MOSS_GOOGLE_LOOPBACK_HOST, port: 0, exclusive: true }, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        close();
        resolve(null);
        return;
      }
      port = address.port;
      // A listener nobody binds to a flow still goes away.
      setExpiry(MOSS_GOOGLE_LOOPBACK_MAX_LIFETIME_MS);
      resolve({
        port,
        expect: (flowId, expiresAt) => {
          const expiresAtMs = Date.parse(expiresAt);
          if (
            closed ||
            expectedFlowId !== null ||
            !FLOW_ID_PATTERN.test(flowId) ||
            !Number.isFinite(expiresAtMs)
          ) {
            return false;
          }
          const remainingMs = Math.min(expiresAtMs - now(), MOSS_GOOGLE_LOOPBACK_MAX_LIFETIME_MS);
          if (remainingMs <= 0) {
            close();
            return false;
          }
          expectedFlowId = flowId;
          setExpiry(remainingMs);
          return true;
        },
        close,
      });
    });
  });
}

export interface MossGoogleLoopbackManager {
  /** Opens a new listener after closing any earlier one; null when off or unavailable. */
  readonly start: () => Promise<{ readonly port: number } | null>;
  /** Binds the active listener to a flow, only when it is the listener on `port`. */
  readonly expect: (port: unknown, flowId: unknown, expiresAt: unknown) => boolean;
  readonly close: () => void;
  readonly activePort: () => number | null;
}

/**
 * Owns the single listener of the sign-in in progress. Starts run one after another,
 * so two quick starts never leave an unbound listener behind, and a close that lands
 * while a start is opening its port closes that new listener too.
 */
export function createMossGoogleLoopbackManager(options: {
  /** The same switch the server reads; the desktop refuses to listen when it is off. */
  readonly enabled: () => boolean;
  readonly onCallback: (route: string) => void;
  readonly startListener?: typeof startMossGoogleLoopbackListener;
}): MossGoogleLoopbackManager {
  const startListener = options.startListener ?? startMossGoogleLoopbackListener;
  let active: MossGoogleLoopbackListener | null = null;
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const close = () => {
    generation += 1;
    active?.close();
    active = null;
  };

  const start = () => {
    const run = queue.then(async () => {
      close();
      if (!options.enabled()) return null;
      const startedGeneration = generation;
      const listener = await startListener({
        onCallback: (route) => {
          if (active === listener) active = null;
          options.onCallback(route);
        },
      });
      if (!listener) return null;
      if (generation !== startedGeneration) {
        listener.close();
        return null;
      }
      active = listener;
      return { port: listener.port };
    });
    queue = run.catch(() => undefined);
    return run;
  };

  return {
    start,
    expect: (port, flowId, expiresAt) =>
      active !== null &&
      typeof port === "number" &&
      active.port === port &&
      typeof flowId === "string" &&
      typeof expiresAt === "string" &&
      active.expect(flowId, expiresAt),
    close,
    activePort: () => active?.port ?? null,
  };
}
