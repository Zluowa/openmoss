import { readEventLoopStatus } from "./eventLoopMonitor";
import { boardAssistEffectRouteLayer } from "./boardAssistRoute";
import { mossDeveloperGatewayEffectRouteLayer } from "./mossDeveloperGatewayRoute";
import { mossMediaJobsEffectRouteLayer } from "./mossMediaJobsRoute";
import { pageAssistantEffectRouteLayer } from "./pages/pageAssistantHttp";
import * as fs from "node:fs/promises";
import { createHash } from "node:crypto";
import nodePath from "node:path";
import { THREAD_OUTPUT_ROUTE, threadOutputHref } from "@moss/shared/threadWorkspace";
import { resolveThreadExecutionWorkspace } from "./threadExecutionWorkspace";
import { readThreadOutput } from "./threadOutputFile";
import { normalizeLocalReference } from "./guestShare/guestSharedResources";

import Mime from "@effect/platform-node/Mime";
import {
  AuthBootstrapInput,
  AuthCreatePairingCredentialInput,
  AuthRevokeClientSessionInput,
  AuthRevokePairingLinkInput,
  ProjectId,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ProviderInstanceId,
  ProviderKind,
  LIBRARY_IMPORT_FILE_MAX_BYTES,
  LibraryImportInput,
  SERVER_VOICE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  ThreadId,
} from "@moss/contracts";
import {
  ATTACHMENT_CANCEL_ROUTE_PATH,
  ATTACHMENT_UPLOAD_ROUTE_PATH,
  LIBRARY_IMPORT_ROUTE_PATH,
  LIBRARY_UPLOAD_ROUTE_PATH,
  VOICE_TRANSCRIPTION_UPLOAD_ROUTE_PATH,
} from "@moss/shared/binaryTransfer";
import {
  THEME_IMAGE_CONTENT_TYPES,
  THEME_IMAGE_KEEP_MAX_IDS,
  THEME_IMAGE_KEEP_ROUTE_PATH,
  THEME_IMAGE_MAX_BYTES,
  THEME_IMAGE_ROUTE_PREFIX,
  THEME_IMAGE_UPLOAD_ROUTE_PATH,
  isThemeImageId,
  type ThemeImageExtension,
} from "@moss/shared/themeCss";
import { EDITOR_ICON_ROUTE_PATH } from "@moss/shared/editorIcons";
import {
  HTML_RENDER_FRAME_EXPIRES_PARAM,
  HTML_RENDER_FRAME_SIGNATURE_PARAM,
  verifyHtmlRenderFrameAccess,
} from "@moss/shared/htmlRenderFrameAccess";
import {
  INLINE_VISUALIZATION_FRAME_ACCESS_TTL_MS,
  INLINE_VISUALIZATION_FRAME_EXPIRES_PARAM,
  INLINE_VISUALIZATION_FRAME_SIGNATURE_PARAM,
  signInlineVisualizationFrameAccess,
  verifyInlineVisualizationFrameAccess,
} from "@moss/shared/inlineVisualizationFrameAccess";
import { threadExportBlockedReason } from "@moss/shared/threadExport";
import { INLINE_VISUALS_BETA_FEATURE } from "@moss/shared/betaFeatures";
import { buildInlineVisualDocument } from "@moss/shared/inlineVisual";
import { Cause, DateTime, Effect, FileSystem, Layer, Option, Path, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/unstable/http";

import {
  ATTACHMENTS_ROUTE_PREFIX,
  normalizeAttachmentRelativePath,
  resolveAttachmentRelativePath,
} from "./attachmentPaths";
import {
  INLINE_VISUALIZATION_DOCUMENT_SECURITY_HEADERS,
  INLINE_VISUALIZATION_FRAME_ROUTE_PATH,
  INLINE_VISUALIZATION_LIBRARIES_ROUTE_PREFIX,
  INLINE_VISUALIZATION_RESOLVE_ROUTE_PATH,
  inlineVisualizationDocument,
  type ValidatedInlineVisualization,
} from "./inlineVisualization";
import { resolveAttachmentPathById } from "./attachmentStore.ts";
import { authErrorResponse, makeEffectAuthRequest } from "./auth/effectHttp";
import {
  ThemeImageError,
  keepThemeImages,
  resolveThemeImagePath,
  storeThemeImageBytes,
  themeImagesDir,
} from "./themeImages";
import { AuthError, ServerAuth } from "./auth/Services/ServerAuth";
import { SessionCredentialService } from "./auth/Services/SessionCredentialService";
import { deriveAuthClientMetadata } from "./auth/utils";
import { ACCOUNT_SIGN_IN_PATH_PREFIX, accountSignInResponse } from "./account/accountSignInRoute";
import {
  codexConfiguredHomePathsFromSettings,
  type CodexGeneratedImageHomeCandidate,
  enabledCodexProviderInstanceIdsFromSettings,
} from "./codexGeneratedImages.ts";
import { ServerConfig, type ServerConfigShape } from "./config";
import { writeFileStringAtomically } from "./atomicWrite";
import { GitCore } from "./git/Services/GitCore";
import { LibraryError } from "./projectAgent/Errors";
import { isGroupCoordinatorHostProject } from "./projectAgent/groupCoordinatorHost";
import { GROUPS_BETA_ONLY_MESSAGE, isServerGroupsEnabled } from "./projectAgent/groupsBetaGate";
import {
  commitLibraryChange,
  pushLibraryIfConfigured,
  withLibraryQueue,
  withLibraryRootLock,
} from "./projectAgent/libraryGit";
import {
  assertLibraryRootLocation,
  ensureLibraryRepo,
  normalizeLibraryRelativePath,
  resolveLibraryRoot,
  resolveLibraryWriteTarget,
} from "./projectAgent/libraryStore";
import { ProjectAgentRepository } from "./persistence/Services/ProjectAgentRepository";
import { resolveCachedEditorIcon } from "./editorAppIcons";
import { isSupportedLocalPreviewFilePath } from "@moss/shared/localPreviewFiles";
import { localDocumentPreviewEffectRouteLayer } from "./localDocumentPreview";
import { LOCAL_IMAGE_ROUTE_PATH, resolveAllowedLocalPreviewFile } from "./localImageFiles.ts";
import {
  localPreviewProxyEffectRouteLayer,
  proxyFallbackPreviewRequest,
} from "./localPreviewProxy";
import { streamedFileResponseWithRange } from "./localPreviewRange";
import { libraryImageEffectRouteLayer } from "./library/libraryImageRoute.ts";
import { LibraryService } from "./library/Services/LibraryService.ts";
import { mcpAppsRouteLayer } from "./mcpApps/routes";
import {
  LOCAL_HTML_PREVIEW_PREFIX,
  localHtmlPreviewHeaders,
  resolveLocalHtmlPreviewAsset,
} from "./localHtmlPreview";
import type { ProjectFaviconResolverShape } from "./project/Services/ProjectFaviconResolver";
import { resolveScratchWorkspacesRoot } from "./scratchWorkspaces.ts";
import { ProjectFaviconResolver } from "./project/Services/ProjectFaviconResolver";
import { OrchestrationEngineService } from "./orchestration/Services/OrchestrationEngine";
import { ProjectionSnapshotQuery } from "./orchestration/Services/ProjectionSnapshotQuery";
import { ProviderAdapterRegistry } from "./provider/Services/ProviderAdapterRegistry";
import { getEnabledProviderAdapter } from "./provider/enabledProviderAdapter";
import { transcribeVoiceRequest } from "./voiceTranscriptionRouting";
import { ServerRuntimeStartup } from "./serverRuntimeStartup";
import { MossPhoneAccountService } from "./account/Services/MossPhoneAccountService";
import { MossCloudAccountService } from "./account/Services/MossCloudAccountService";
import { MossEnterpriseKeyAccount } from "./account/Services/MossEnterpriseKeyAccount";
import { MossAccountServiceError } from "./account/mossAccountErrors";
import { MossCloudAccountServiceError } from "./account/mossCloudAccountErrors";
import { threadArchiveChunks, threadArchiveFileName } from "./orchestration/exportThreadArchive";
import type { ServerReadiness } from "./server/readiness";
import { ServerSettingsService } from "./serverSettings";
import { isServerBetaFeatureEnabled } from "./betaFeatureGate";
import { readInlineVisual } from "./inlineVisualStore";
import {
  readInlineVisualizationLibrary,
  readInlineVisualizationRequest,
} from "./inlineVisualizationAccess";
import { isLocalOnlyAccess, isLoopbackStartupBearer, requestPeer } from "./startupAccess";
import {
  attachmentPrincipalForSession,
  GUEST_SHARE_ATTACHMENT_OWNER_KIND,
  LOCAL_LOOPBACK_ATTACHMENT_PRINCIPAL,
} from "./managedAttachmentPrincipal";
import {
  persistReservedManagedAttachment,
  reserveManagedAttachmentUpload,
} from "./managedAttachmentStore";
import { ManagedAttachmentRepository } from "./persistence/Services/ManagedAttachments";
import { ComputerService } from "./computer/Services/ComputerService";
import { DESKTOP_AGENT_RUNTIMES_ROUTE_PATH } from "@moss/shared/codexRuntime";
import {
  applyDesktopAgentRuntimesNotice,
  parseDesktopAgentRuntimesNotice,
} from "./desktopAgentRuntimes";
import { ProviderHealth } from "./provider/Services/ProviderHealth";
import {
  authorizeDesktopShutdown,
  DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH,
  DESKTOP_SHUTDOWN_ROUTE_PATH,
  type ServerShutdownController,
} from "./serverShutdown";
import { resolveFavicon, tryParseHost } from "./siteFaviconCache";
import { recordMossCanvasLiveSelection } from "./mossCanvasLiveSelection";
import {
  ifNoneMatchSatisfies,
  isSidecarRequestPath,
  negotiateStaticEncodingPreference,
  staticCacheControl,
  staticEtag,
} from "./staticAssets";
import {
  isTrustedAppOrigin,
  normalizeCorsOrigin,
  shouldRejectAuthMutationOrigin,
} from "./trustedOrigins";
import {
  VOICE_UPLOAD_CAPACITY_ERROR_MESSAGE,
  voiceUploadAdmissionGate,
} from "./voiceUploadAdmission";
import { AccountRecoveryRuntime } from "./pages/realtime/cloud/control/accountRecoveryRuntime";
import { accountRecoveryEffectRouteLayer } from "./pages/realtime/cloud/control/accountRecoveryHttp";

const PROJECT_FAVICON_CACHE_CONTROL = "public, max-age=3600";
const SITE_FAVICON_CACHE_CONTROL_SUCCESS = "public, max-age=86400"; // 24 h
const SITE_FAVICON_CACHE_CONTROL_FALLBACK = "public, max-age=3600"; // 1 h (negative result)
const EDITOR_ICON_CACHE_CONTROL_SUCCESS = "public, max-age=86400"; // 24 h
const SVG_DOCUMENT_SECURITY_HEADERS = {
  "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  "X-Content-Type-Options": "nosniff",
} as const;
// HTML attachments are agent output, not the app. The sandbox gives the
// document an opaque origin, so scripts run without the app's cookies,
// storage, or APIs. Keep this byte-for-byte aligned with T3 Code's visual
// replies policy: pages may use their own remote resources and forms/popups.
const HTML_DOCUMENT_SECURITY_HEADERS = {
  "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups",
} as const;
const isHtmlDocumentPath = (relativePath: string) => /\.html?$/iu.test(relativePath);
export const AUTH_JSON_BODY_MAX_BYTES = 16 * 1024;
const decodeBootstrapInput = Schema.decodeUnknownEffect(AuthBootstrapInput);
const decodeLibraryImportInput = Schema.decodeUnknownEffect(LibraryImportInput);
const decodeCreatePairingCredentialInput = Schema.decodeUnknownEffect(
  AuthCreatePairingCredentialInput,
);
const decodeRevokePairingLinkInput = Schema.decodeUnknownEffect(AuthRevokePairingLinkInput);
const decodeRevokeClientSessionInput = Schema.decodeUnknownEffect(AuthRevokeClientSessionInput);

function resolveEditorIconCacheDir(config: ServerConfigShape): string {
  return nodePath.join(config.stateDir, "app-icons");
}

function resolveEditorIconEnv(config: ServerConfigShape): NodeJS.ProcessEnv {
  return { ...process.env, HOME: config.homeDir };
}

interface HttpPayload {
  readonly statusCode: number;
  readonly contentType: string;
  readonly headers?: Record<string, string>;
  readonly body: string | Uint8Array;
}

// Shared by the Effect route and the legacy request listener so editor-icon
// behavior cannot drift between the two HTTP stacks.
const resolveEditorIconHttpPayload = Effect.fn(function* (input: {
  readonly url: URL;
  readonly serverConfig: ServerConfigShape;
  readonly fileSystem: FileSystem.FileSystem;
}) {
  const editorId = input.url.searchParams.get("id");
  if (!editorId) {
    return {
      statusCode: 400,
      contentType: "text/plain",
      body: "Missing id parameter",
    } satisfies HttpPayload;
  }

  const icon = yield* Effect.promise(() =>
    resolveCachedEditorIcon({
      editorId,
      cacheDir: resolveEditorIconCacheDir(input.serverConfig),
      env: resolveEditorIconEnv(input.serverConfig),
    }),
  );
  if (!icon) {
    return {
      statusCode: 404,
      contentType: "text/plain",
      body: "Not Found",
    } satisfies HttpPayload;
  }

  const data = yield* input.fileSystem
    .readFile(icon.path)
    .pipe(Effect.catch(() => Effect.succeed(null)));
  if (!data) {
    return {
      statusCode: 404,
      contentType: "text/plain",
      body: "Not Found",
    } satisfies HttpPayload;
  }

  return {
    statusCode: 200,
    contentType: icon.contentType,
    headers: { "Cache-Control": EDITOR_ICON_CACHE_CONTROL_SUCCESS },
    body: data,
  } satisfies HttpPayload;
});

function toEffectHttpResponse(payload: HttpPayload) {
  if (typeof payload.body === "string") {
    return HttpServerResponse.text(payload.body, {
      status: payload.statusCode,
      contentType: payload.contentType,
      ...(payload.headers ? { headers: payload.headers } : {}),
    });
  }

  return HttpServerResponse.uint8Array(payload.body, {
    status: payload.statusCode,
    contentType: payload.contentType,
    ...(payload.headers ? { headers: payload.headers } : {}),
  });
}

function localPreviewCorsHeaders(input: {
  readonly config: ServerConfigShape;
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly url: URL;
}): Record<string, string> {
  const origin = normalizeCorsOrigin(input.request.headers.origin);
  if (
    !origin ||
    !isTrustedAppOrigin({ origin, requestOrigin: input.url.origin, config: input.config })
  ) {
    // These responses are cacheable (`private, max-age=…`). An <img> loads
    // them without an Origin header, so that copy carries no CORS grant.
    // Without `Vary: Origin` the browser reuses it for the desktop app's
    // later cross-origin fetch() of the same URL, which then fails as
    // "Failed to fetch" (side-panel image context, Canvas image import).
    return { Vary: "Origin" };
  }
  return {
    "Access-Control-Allow-Origin": origin,
    // The desktop renderer and Vite development surface both resolve this
    // local-only route across origins with `credentials: "include"`.
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

export function makeEffectHttpRouteLayer(
  readiness: ServerReadiness,
  shutdownController: ServerShutdownController,
) {
  return Layer.mergeAll(
    makeHealthEffectRouteLayer(readiness),
    accountRecoveryEffectRouteLayer,
    makeDesktopShutdownEffectRouteLayer(shutdownController),
    makeDesktopComputerEmergencyStopRouteLayer(),
    makeDesktopAgentRuntimesRouteLayer(),
    authEffectRouteLayer,
    mossDeveloperGatewayEffectRouteLayer,
    mossMediaJobsEffectRouteLayer,
    boardAssistEffectRouteLayer,
    pageAssistantEffectRouteLayer,
    projectFaviconEffectRouteLayer,
    threadExportEffectRouteLayer,
    threadOutputEffectRouteLayer,
    siteFaviconEffectRouteLayer,
    editorIconEffectRouteLayer,
    localImageEffectRouteLayer,
    localDocumentPreviewEffectRouteLayer,
    localPreviewProxyEffectRouteLayer,
    themeImageEffectRouteLayer,
    libraryImageEffectRouteLayer,
    localHtmlPreviewEffectRouteLayer,
    inlineVisualizationEffectRouteLayer,
    // Interactive connectors (MCP Apps): resource read, tool result, widget RPC, model context,
    // downloads. Lost once in a 2026-10-02 upstream merge; guarded by
    // mcpAppResourceRoute.mount.test.ts.
    mcpAppsRouteLayer,
    binaryUploadEffectRouteLayer,
    attachmentsEffectRouteLayer,
    canvasStaticEffectRouteLayer,
    staticAndDevEffectRouteLayer,
  );
}

/** Resolves the web app's request for an inline visual's frame (`/api/inline-visual`). */
export const INLINE_VISUAL_RESOLVE_ROUTE_PATH = "/api/inline-visual";
/** Serves an inline visual's HTML document to a browser frame. */
export const INLINE_VISUAL_FRAME_ROUTE_PATH = "/api/inline-visual/frame";
/**
 * Opaque origin, scripts and form handlers only: no popups, modals, downloads or top
 * navigation, as the desktop frame's `sandbox` attribute. The document's own policy blocks every
 * fetch.
 */
const INLINE_VISUAL_DOCUMENT_SECURITY_HEADERS = {
  "Content-Security-Policy": "sandbox allow-scripts allow-forms",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
} as const;

interface InlineVisualFrameRequest {
  readonly threadId: string;
  readonly visualId: string;
  readonly appearance: "light" | "dark";
  readonly html: string;
  readonly sha256: string;
}

/** What the frame signature locks: this visual, in this appearance. */
function inlineVisualSignedPath(visual: InlineVisualFrameRequest): string {
  return `inline-visual:${visual.visualId}:${visual.appearance}`;
}

/** The stored HTML visual a frame request names, or null. */
const readInlineVisualFrameRequest = (config: ServerConfigShape, url: URL) =>
  Effect.promise(async (): Promise<InlineVisualFrameRequest | null> => {
    if (!isServerBetaFeatureEnabled(INLINE_VISUALS_BETA_FEATURE)) return null;
    const threadId = url.searchParams.get("threadId")?.trim() ?? "";
    const visualId = url.searchParams.get("visualId")?.trim() ?? "";
    if (!/^[A-Za-z0-9:_-]{1,256}$/u.test(threadId) || !/^vis_[0-9a-f]{32}$/u.test(visualId)) {
      return null;
    }
    const html = await readInlineVisual({
      attachmentsDir: config.attachmentsDir,
      threadId,
      visualId,
    }).catch(() => null);
    if (html === null) return null;
    return {
      threadId,
      visualId,
      appearance: url.searchParams.get("appearance") === "light" ? "light" : "dark",
      html,
      sha256: createHash("sha256").update(html).digest("hex"),
    };
  });

function inlineVisualizationFrameUrl(input: {
  readonly requestUrl: URL;
  readonly threadId: string;
  readonly visualization: ValidatedInlineVisualization;
  readonly token: string | undefined;
}) {
  const url = new URL(INLINE_VISUALIZATION_FRAME_ROUTE_PATH, input.requestUrl.origin);
  url.searchParams.set("threadId", input.threadId);
  url.searchParams.set("path", input.visualization.path);
  url.searchParams.set("sha256", input.visualization.sha256);
  if (!input.token) return Effect.succeed(url.toString());
  const expiresAtMs = Date.now() + INLINE_VISUALIZATION_FRAME_ACCESS_TTL_MS;
  return Effect.promise(async () => {
    url.searchParams.set(INLINE_VISUALIZATION_FRAME_EXPIRES_PARAM, String(expiresAtMs));
    url.searchParams.set(
      INLINE_VISUALIZATION_FRAME_SIGNATURE_PARAM,
      await signInlineVisualizationFrameAccess({
        token: input.token!,
        threadId: input.threadId,
        path: input.visualization.path,
        sha256: input.visualization.sha256,
        expiresAtMs,
      }),
    );
    return url.toString();
  });
}

/** Resolves a user-visible marker into a short-lived, content-locked frame URL. */
export const inlineVisualizationEffectRouteLayer = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    `${INLINE_VISUALIZATION_LIBRARIES_ROUTE_PREFIX}:assetName`,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = HttpServerRequest.toURL(request);
      if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
      let assetName: string;
      try {
        assetName = decodeURIComponent(
          url.pathname.slice(INLINE_VISUALIZATION_LIBRARIES_ROUTE_PREFIX.length),
        );
      } catch {
        return HttpServerResponse.text("Not Found", { status: 404 });
      }
      const config = yield* ServerConfig;
      // Production assets live beside the built web app. Source checkout assets
      // are a development fallback so an iframe loaded from the real server
      // never follows the dev-server redirect (which CSP correctly rejects).
      const library = yield* Effect.promise(() =>
        readInlineVisualizationLibrary(assetName, config.staticDir),
      );
      if (library) {
        return HttpServerResponse.uint8Array(library.contents, {
          contentType: library.contentType,
          headers: {
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
      return HttpServerResponse.text("Not Found", { status: 404 });
    }),
  ),
  HttpRouter.add(
    "GET",
    INLINE_VISUALIZATION_RESOLVE_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = HttpServerRequest.toURL(request);
      if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
      const config = yield* ServerConfig;
      if (!isLegacyTokenAuthorized({ config, url, request })) yield* requireAuthenticatedRequest;
      const resolved = yield* readInlineVisualizationRequest({
        threadId: url.searchParams.get("threadId"),
        requestedPath: url.searchParams.get("path"),
      });
      const corsHeaders = localPreviewCorsHeaders({ config, request, url });
      if (!resolved) {
        return HttpServerResponse.jsonUnsafe(
          { error: "Visualization unavailable on this device." },
          { status: 404, headers: corsHeaders },
        );
      }
      const frameUrl = yield* inlineVisualizationFrameUrl({
        requestUrl: url,
        threadId: resolved.threadId,
        visualization: resolved.visualization,
        token: config.authToken,
      });
      return HttpServerResponse.jsonUnsafe(
        { url: frameUrl },
        { status: 200, headers: corsHeaders },
      );
    }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
  ),
  HttpRouter.add(
    "GET",
    INLINE_VISUALIZATION_FRAME_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = HttpServerRequest.toURL(request);
      if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
      const config = yield* ServerConfig;
      if (url.searchParams.has("token"))
        return HttpServerResponse.text("Forbidden", { status: 403 });
      const resolved = yield* readInlineVisualizationRequest({
        threadId: url.searchParams.get("threadId"),
        requestedPath: url.searchParams.get("path"),
      });
      if (!resolved || url.searchParams.get("sha256") !== resolved.visualization.sha256) {
        return HttpServerResponse.text("Visualization unavailable on this device.", {
          status: 404,
        });
      }
      const signature = url.searchParams.get(INLINE_VISUALIZATION_FRAME_SIGNATURE_PARAM);
      if (signature !== null) {
        const authToken = config.authToken;
        if (!authToken) {
          return HttpServerResponse.text("Forbidden", { status: 403 });
        }
        const valid = yield* Effect.promise(() =>
          verifyInlineVisualizationFrameAccess({
            token: authToken,
            threadId: resolved.threadId,
            path: resolved.visualization.path,
            sha256: resolved.visualization.sha256,
            expires: url.searchParams.get(INLINE_VISUALIZATION_FRAME_EXPIRES_PARAM),
            signature,
            nowMs: Date.now(),
          }),
        );
        if (!valid) return HttpServerResponse.text("Forbidden", { status: 403 });
      } else if (!isLegacyTokenAuthorized({ config, url, request })) {
        yield* requireAuthenticatedRequest;
      }
      const document = inlineVisualizationDocument(resolved.visualization.source);
      return HttpServerResponse.text(document, {
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: {
          "Cache-Control": "private, max-age=3600",
          ...INLINE_VISUALIZATION_DOCUMENT_SECURITY_HEADERS,
        },
      });
    }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
  ),
  // An inline visual's HTML document for a browser (the web app; desktop builds a `srcdoc`
  // frame behind its native navigation guard). The web app's own `frame-src` refuses any
  // navigation of the frame to another site before the request, and the document's policy
  // blocks every fetch, so the visual stays offline as on desktop.
  HttpRouter.add(
    "GET",
    INLINE_VISUAL_RESOLVE_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = HttpServerRequest.toURL(request);
      if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
      const config = yield* ServerConfig;
      if (!isLegacyTokenAuthorized({ config, url, request })) yield* requireAuthenticatedRequest;
      const corsHeaders = localPreviewCorsHeaders({ config, request, url });
      const visual = yield* readInlineVisualFrameRequest(config, url);
      if (!visual) {
        return HttpServerResponse.jsonUnsafe(
          { error: "This visual is no longer available." },
          { status: 404, headers: corsHeaders },
        );
      }
      const frameUrl = new URL(INLINE_VISUAL_FRAME_ROUTE_PATH, url.origin);
      frameUrl.searchParams.set("threadId", visual.threadId);
      frameUrl.searchParams.set("visualId", visual.visualId);
      frameUrl.searchParams.set("appearance", visual.appearance);
      if (config.authToken) {
        const expiresAtMs = Date.now() + INLINE_VISUALIZATION_FRAME_ACCESS_TTL_MS;
        frameUrl.searchParams.set(INLINE_VISUALIZATION_FRAME_EXPIRES_PARAM, String(expiresAtMs));
        frameUrl.searchParams.set(
          INLINE_VISUALIZATION_FRAME_SIGNATURE_PARAM,
          yield* Effect.promise(() =>
            signInlineVisualizationFrameAccess({
              token: config.authToken!,
              threadId: visual.threadId,
              path: inlineVisualSignedPath(visual),
              sha256: visual.sha256,
              expiresAtMs,
            }),
          ),
        );
      }
      return HttpServerResponse.jsonUnsafe(
        { url: frameUrl.toString() },
        { status: 200, headers: corsHeaders },
      );
    }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
  ),
  HttpRouter.add(
    "GET",
    INLINE_VISUAL_FRAME_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const url = HttpServerRequest.toURL(request);
      if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
      const config = yield* ServerConfig;
      if (url.searchParams.has("token")) {
        return HttpServerResponse.text("Forbidden", { status: 403 });
      }
      const visual = yield* readInlineVisualFrameRequest(config, url);
      if (!visual) {
        return HttpServerResponse.text("This visual is no longer available.", { status: 404 });
      }
      const signature = url.searchParams.get(INLINE_VISUALIZATION_FRAME_SIGNATURE_PARAM);
      if (signature !== null) {
        const authToken = config.authToken;
        if (!authToken) return HttpServerResponse.text("Forbidden", { status: 403 });
        const valid = yield* Effect.promise(() =>
          verifyInlineVisualizationFrameAccess({
            token: authToken,
            threadId: visual.threadId,
            path: inlineVisualSignedPath(visual),
            sha256: visual.sha256,
            expires: url.searchParams.get(INLINE_VISUALIZATION_FRAME_EXPIRES_PARAM),
            signature,
            nowMs: Date.now(),
          }),
        );
        if (!valid) return HttpServerResponse.text("Forbidden", { status: 403 });
      } else if (!isLegacyTokenAuthorized({ config, url, request })) {
        yield* requireAuthenticatedRequest;
      }
      const document = buildInlineVisualDocument(visual.html, {
        appearance: visual.appearance,
        variables: {},
      });
      return HttpServerResponse.text(document, {
        status: 200,
        contentType: "text/html; charset=utf-8",
        headers: {
          "Cache-Control": "private, no-store",
          ...INLINE_VISUAL_DOCUMENT_SECURITY_HEADERS,
        },
      });
    }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
  ),
);

export function makeDesktopShutdownEffectRouteLayer(shutdownController: ServerShutdownController) {
  return HttpRouter.add(
    "POST",
    DESKTOP_SHUTDOWN_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const authorization = authorizeDesktopShutdown({
        config,
        remoteAddress: request.remoteAddress,
        headers: request.headers,
        authorization: request.headers.authorization,
      });

      if (!authorization.authorized) {
        return HttpServerResponse.jsonUnsafe(
          { error: authorization.reason === "unavailable" ? "Not Found" : "Unauthorized" },
          {
            status: authorization.status,
            ...(authorization.status === 401
              ? { headers: { "WWW-Authenticate": 'Bearer realm="moss-desktop-shutdown"' } }
              : {}),
          },
        );
      }

      yield* shutdownController.requestStop;
      return HttpServerResponse.jsonUnsafe({ accepted: true }, { status: 202 });
    }),
  );
}

/**
 * The desktop reports an agent runtime it finished fetching after install (a `download` build).
 * The server points its own environment at it, so the next launch of that agent uses it, and
 * refreshes provider health so the window stops showing it as being prepared.
 */
export function makeDesktopAgentRuntimesRouteLayer() {
  return HttpRouter.add(
    "POST",
    DESKTOP_AGENT_RUNTIMES_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const authorization = authorizeDesktopShutdown({
        config,
        remoteAddress: request.remoteAddress,
        headers: request.headers,
        authorization: request.headers.authorization,
      });
      if (!authorization.authorized) {
        return HttpServerResponse.jsonUnsafe(
          { error: authorization.reason === "unavailable" ? "Not Found" : "Unauthorized" },
          {
            status: authorization.status,
            ...(authorization.status === 401
              ? { headers: { "WWW-Authenticate": 'Bearer realm="moss-desktop-agent-runtimes"' } }
              : {}),
          },
        );
      }
      const body = yield* request.json.pipe(
        Effect.provideService(HttpServerRequest.MaxBodySize, FileSystem.Size(16 * 1024)),
        Effect.catch(() => Effect.succeed(null)),
      );
      const ready = parseDesktopAgentRuntimesNotice(body);
      if (!ready) return HttpServerResponse.jsonUnsafe({ error: "Bad Request" }, { status: 400 });
      const applied = yield* Effect.promise(() =>
        applyDesktopAgentRuntimesNotice({ env: process.env, ready }),
      );
      const providerHealth = Option.getOrUndefined(yield* Effect.serviceOption(ProviderHealth));
      if (providerHealth && applied.length > 0) {
        yield* Effect.forkDetach(
          providerHealth.refresh.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(
                "provider refresh after agent runtime install failed",
                Cause.pretty(cause),
              ),
            ),
          ),
        );
      }
      return HttpServerResponse.jsonUnsafe({ applied }, { status: 202 });
    }),
  );
}

/**
 * The desktop relays physical Escape presses here after its local host latch
 * has already engaged. The manager-side latch is what keeps queued work from
 * dispatching once the desktop side is dead or restarting; both sides fail
 * closed independently rather than trusting a single transport.
 */
export function makeDesktopComputerEmergencyStopRouteLayer() {
  return HttpRouter.add(
    "POST",
    DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH,
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const authorization = authorizeDesktopShutdown({
        config,
        remoteAddress: request.remoteAddress,
        headers: request.headers,
        authorization: request.headers.authorization,
      });

      if (!authorization.authorized) {
        return HttpServerResponse.jsonUnsafe(
          { error: authorization.reason === "unavailable" ? "Not Found" : "Unauthorized" },
          {
            status: authorization.status,
            ...(authorization.status === 401
              ? { headers: { "WWW-Authenticate": 'Bearer realm="moss-desktop-emergency-stop"' } }
              : {}),
          },
        );
      }

      const computerService = Option.getOrUndefined(yield* Effect.serviceOption(ComputerService));
      if (!computerService) {
        return HttpServerResponse.jsonUnsafe({ accepted: false }, { status: 404 });
      }

      yield* Effect.promise(() => computerService.manager.emergencyStopInput()).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("desktop computer emergency stop failed", Cause.pretty(cause)),
        ),
      );
      return HttpServerResponse.jsonUnsafe({ accepted: true }, { status: 202 });
    }),
  );
}

export function makeHealthEffectRouteLayer(readiness: ServerReadiness) {
  return HttpRouter.add(
    "GET",
    "/health",
    Effect.gen(function* () {
      const snapshot = yield* readiness.getSnapshot;
      const orchestrationEngine = yield* OrchestrationEngineService;
      const projection = yield* orchestrationEngine.getProjectionCatchUpStatus;
      const accountRecovery = Option.getOrUndefined(
        yield* Effect.serviceOption(AccountRecoveryRuntime),
      );
      return HttpServerResponse.jsonUnsafe(
        {
          status: "ok",
          eventLoop: yield* readEventLoopStatus,
          startupReady: snapshot.startupReady,
          accountStartupState: snapshot.accountStartupState,
          accountStartupCode: snapshot.accountStartupCode,
          accountRecoveryRequired: snapshot.accountRecoveryRequired,
          accountRecovery: accountRecovery?.health ?? {
            state: "disabled",
            reason: "origin-not-configured",
            role: "client",
            origin: null,
          },
          pushBusReady: snapshot.pushBusReady,
          keybindingsReady: snapshot.keybindingsReady,
          terminalSubscriptionsReady: snapshot.terminalSubscriptionsReady,
          orchestrationSubscriptionsReady: snapshot.orchestrationSubscriptionsReady,
          // /health is unauthenticated, so only shape-level diagnostics may
          // leave the process. lastFailure carries pretty-printed causes whose
          // schema-decode issues can embed raw event payloads (user prompts);
          // it stays server-side — the log line that recorded the failure is
          // where operators read the detail.
          projection: {
            state: projection.state,
            inFlight: projection.inFlight,
            retryAttempts: projection.retryAttempts,
            hasFailure: projection.lastFailure !== null,
            highWaterSequence: projection.highWaterSequence,
            lagByProjector: projection.lagByProjector,
            missingProjectors: projection.missingProjectors,
          },
        },
        { status: 200 },
      );
    }),
  );
}

const requireAuthenticatedRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* ServerConfig;
  if (
    isLoopbackStartupBearer({
      ...config,
      authorization: request.headers.authorization,
      peer: requestPeer(request),
    })
  ) {
    return;
  }
  const serverAuth = yield* ServerAuth;
  yield* serverAuth.authenticateHttpRequest(makeEffectAuthRequest(request));
});

const requireAuthenticatedMutationRequest = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  if (!url) return yield* Effect.fail({ message: "Bad Request", status: 400 as const });
  const config = yield* ServerConfig;
  const serverAuth = yield* ServerAuth;
  const session = yield* serverAuth.authenticateHttpRequest(makeEffectAuthRequest(request));
  if (
    shouldRejectAuthMutationOrigin({
      rawOrigin: request.headers.origin,
      requestOrigin: url.origin,
      config,
      credentialSource: session.credentialSource,
    })
  ) {
    return yield* Effect.fail({
      message: "Trusted request origin required.",
      status: 403 as const,
    });
  }
  return session;
});

function trustedMutationCorsHeaders(input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly url: URL;
  readonly config: ServerConfigShape;
}): Record<string, string> | null {
  const origin = normalizeCorsOrigin(input.request.headers.origin);
  if (!origin) return {};
  if (!isTrustedAppOrigin({ origin, requestOrigin: input.url.origin, config: input.config })) {
    return null;
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export function isLegacyTokenAuthorized(input: {
  readonly config: ServerConfigShape;
  readonly url: URL;
  /** Omitted, only a loopback-only server accepts the startup token. */
  readonly request?: Parameters<typeof requestPeer>[0] | undefined;
}): boolean {
  if (!isLocalOnlyAccess(input.config, input.request && requestPeer(input.request))) {
    return false;
  }
  const legacyToken = input.url.searchParams.get("token");
  return !input.config.authToken || legacyToken === input.config.authToken;
}

/**
 * A framed HTML attachment can read its own URL, so it never accepts the
 * startup token. Frames carry a signature of the token scoped to one page
 * instead; other clients authenticate with their session.
 */
const authorizeHtmlDocumentRequest = (input: {
  readonly config: ServerConfigShape;
  readonly url: URL;
  readonly relativePath: string;
}) =>
  Effect.gen(function* () {
    if (input.url.searchParams.has("token")) return false;
    const signature = input.url.searchParams.get(HTML_RENDER_FRAME_SIGNATURE_PARAM);
    if (signature !== null) {
      const token = input.config.authToken;
      if (!token) return false;
      return yield* Effect.promise(() =>
        verifyHtmlRenderFrameAccess({
          token,
          relativePath: input.relativePath,
          expires: input.url.searchParams.get(HTML_RENDER_FRAME_EXPIRES_PARAM),
          signature,
          nowMs: Date.now(),
        }),
      );
    }
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (!isLegacyTokenAuthorized({ config: input.config, url: input.url, request })) {
      yield* requireAuthenticatedRequest;
    }
    return true;
  });

function encodeCookie(input: {
  readonly name: string;
  readonly value: string;
  readonly expiresAt: DateTime.DateTime;
  readonly secure: boolean;
}) {
  return `${encodeURIComponent(input.name)}=${encodeURIComponent(input.value)}; Expires=${DateTime.toDate(input.expiresAt).toUTCString()}; HttpOnly; Path=/; SameSite=Lax${input.secure ? "; Secure" : ""}`;
}

function encodeExpiredCookie(input: { readonly name: string; readonly secure: boolean }) {
  return `${encodeURIComponent(input.name)}=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; HttpOnly; Path=/; SameSite=Lax${input.secure ? "; Secure" : ""}`;
}

function isBodyCapacityError(cause: unknown): boolean {
  if (Cause.isExceededCapacityError(cause)) return true;
  if (cause instanceof Error && cause.message === "maxBytes exceeded") return true;
  if (!cause || typeof cause !== "object") return false;
  const record = cause as { readonly reason?: unknown; readonly cause?: unknown };
  return (
    (record.cause !== undefined && record.cause !== cause && isBodyCapacityError(record.cause)) ||
    (record.reason !== undefined && isBodyCapacityError(record.reason))
  );
}

function mapPayloadError(message: string, cause: unknown) {
  if (
    cause &&
    typeof cause === "object" &&
    "status" in cause &&
    (cause as { readonly status?: unknown }).status === 413
  ) {
    return cause as { readonly message: string; readonly status: 413; readonly cause?: unknown };
  }
  return { message, status: 400 as const, cause };
}

const readEffectJson = (
  request: HttpServerRequest.HttpServerRequest,
  message: string,
): Effect.Effect<
  unknown,
  Error | { readonly message: string; readonly status: 413; readonly cause?: unknown }
> => {
  const declaredLength = Number(request.headers["content-length"] ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > AUTH_JSON_BODY_MAX_BYTES) {
    return Effect.fail({
      message: "Request body too large.",
      status: 413 as const,
    });
  }
  return request.json.pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, FileSystem.Size(AUTH_JSON_BODY_MAX_BYTES)),
    Effect.mapError((cause) =>
      isBodyCapacityError(cause)
        ? { message: "Request body too large.", status: 413 as const, cause }
        : new (class extends Error {
            override readonly cause = cause;
          })(message),
    ),
  );
};

const readEffectBinary = (
  request: HttpServerRequest.HttpServerRequest,
  maxBytes: number,
): Effect.Effect<
  Uint8Array,
  { readonly message: string; readonly status: number; readonly cause?: unknown }
> => {
  const declaredLength = Number(request.headers["content-length"] ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return Effect.fail({ message: "Request body too large.", status: 413 as const });
  }
  return request.arrayBuffer.pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, FileSystem.Size(maxBytes)),
    Effect.map((buffer) => new Uint8Array(buffer)),
    Effect.mapError((cause) => ({
      message: isBodyCapacityError(cause)
        ? "Request body too large."
        : "Could not read request body.",
      status: isBodyCapacityError(cause) ? 413 : 400,
      cause,
    })),
  );
};

export const authEffectRouteLayer = HttpRouter.add(
  "*",
  "/api/auth/*",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* ServerConfig;
    const serverAuth = yield* ServerAuth;
    const sessions = yield* SessionCredentialService;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
    const authRequest = makeEffectAuthRequest(request);

    if (request.method === "GET" && url.pathname === "/api/auth/session") {
      return HttpServerResponse.jsonUnsafe(yield* serverAuth.getSessionState(authRequest));
    }

    if (request.method === "POST" && url.pathname === "/api/auth/bootstrap") {
      const payload = yield* readEffectJson(request, "Invalid bootstrap payload.").pipe(
        Effect.flatMap(decodeBootstrapInput),
        Effect.mapError((cause) => mapPayloadError("Invalid bootstrap payload.", cause)),
      );
      const result = yield* serverAuth.exchangeBootstrapCredential(payload.credential, {
        ...deriveAuthClientMetadata({
          headers: request.headers,
          remoteAddress: request.remoteAddress ?? null,
        }),
      });
      return HttpServerResponse.jsonUnsafe(result.response, {
        headers: {
          "Set-Cookie": encodeCookie({
            name: sessions.cookieName,
            value: result.sessionToken,
            expiresAt: result.response.expiresAt,
            secure: config.publicUrl !== undefined,
          }),
        },
      });
    }

    if (request.method === "POST" && url.pathname === "/api/auth/bootstrap/bearer") {
      const payload = yield* readEffectJson(request, "Invalid bootstrap payload.").pipe(
        Effect.flatMap(decodeBootstrapInput),
        Effect.mapError((cause) => mapPayloadError("Invalid bootstrap payload.", cause)),
      );
      return HttpServerResponse.jsonUnsafe(
        yield* serverAuth.exchangeBootstrapCredentialForBearerSession(payload.credential, {
          ...deriveAuthClientMetadata({
            headers: request.headers,
            remoteAddress: request.remoteAddress ?? null,
          }),
        }),
      );
    }

    // Account sign-in from the owner's phone: no credential, refused unless phone access is
    // on, and nothing granted until a person at this computer allows it.
    if (
      url.pathname === ACCOUNT_SIGN_IN_PATH_PREFIX ||
      url.pathname.startsWith(`${ACCOUNT_SIGN_IN_PATH_PREFIX}/`)
    ) {
      return yield* accountSignInResponse({
        request,
        url,
        readJson: (body) => readEffectJson(body, "Invalid account sign-in payload."),
      });
    }

    const authenticatedMutationSession = requireAuthenticatedMutationRequest;

    if (request.method === "POST" && url.pathname === "/api/auth/ws-token") {
      const session = yield* authenticatedMutationSession;
      return HttpServerResponse.jsonUnsafe(yield* serverAuth.issueWebSocketToken(session));
    }

    if (request.method === "POST" && url.pathname === "/api/auth/pairing-token") {
      const session = yield* authenticatedMutationSession;
      if (session.role !== "owner")
        return HttpServerResponse.jsonUnsafe(
          { error: "Only owner sessions can create pairing credentials." },
          { status: 403 },
        );
      const payload =
        Number(request.headers["content-length"] ?? "0") > 0
          ? yield* readEffectJson(request, "Invalid pairing credential payload.").pipe(
              Effect.flatMap(decodeCreatePairingCredentialInput),
              Effect.mapError((cause) =>
                mapPayloadError("Invalid pairing credential payload.", cause),
              ),
            )
          : {};
      return HttpServerResponse.jsonUnsafe(yield* serverAuth.issuePairingCredential(payload));
    }

    if (request.method === "POST" && url.pathname === "/api/auth/logout") {
      const session = yield* authenticatedMutationSession;
      return HttpServerResponse.jsonUnsafe(
        { revoked: yield* serverAuth.logoutSession(session.sessionId) },
        {
          headers: {
            "Set-Cookie": encodeExpiredCookie({
              name: sessions.cookieName,
              secure: config.publicUrl !== undefined,
            }),
          },
        },
      );
    }

    const ownerSession = Effect.gen(function* () {
      const session = yield* serverAuth.authenticateHttpRequest(authRequest);
      if (session.role !== "owner") {
        return yield* Effect.fail({
          message: "Only owner sessions can manage network access.",
          status: 403 as const,
        });
      }
      return session;
    });

    const ownerMutationSession = Effect.gen(function* () {
      const session = yield* authenticatedMutationSession;
      if (session.role !== "owner") {
        return yield* Effect.fail({
          message: "Only owner sessions can manage network access.",
          status: 403 as const,
        });
      }
      return session;
    });

    if (request.method === "GET" && url.pathname === "/api/auth/pairing-links") {
      yield* ownerSession;
      return HttpServerResponse.jsonUnsafe(yield* serverAuth.listPairingLinks());
    }

    if (request.method === "POST" && url.pathname === "/api/auth/pairing-links/revoke") {
      yield* ownerMutationSession;
      const payload = yield* readEffectJson(request, "Invalid revoke pairing link payload.").pipe(
        Effect.flatMap(decodeRevokePairingLinkInput),
        Effect.mapError((cause) => mapPayloadError("Invalid revoke pairing link payload.", cause)),
      );
      return HttpServerResponse.jsonUnsafe({
        revoked: yield* serverAuth.revokePairingLink(payload.id),
      });
    }

    if (request.method === "GET" && url.pathname === "/api/auth/clients") {
      const session = yield* ownerSession;
      return HttpServerResponse.jsonUnsafe(yield* serverAuth.listClientSessions(session.sessionId));
    }

    if (request.method === "POST" && url.pathname === "/api/auth/clients/revoke") {
      const session = yield* ownerMutationSession;
      const payload = yield* readEffectJson(request, "Invalid revoke client payload.").pipe(
        Effect.flatMap(decodeRevokeClientSessionInput),
        Effect.mapError((cause) => mapPayloadError("Invalid revoke client payload.", cause)),
      );
      return HttpServerResponse.jsonUnsafe({
        revoked: yield* serverAuth.revokeClientSession(session.sessionId, payload.sessionId),
      });
    }

    if (request.method === "POST" && url.pathname === "/api/auth/clients/revoke-others") {
      const session = yield* ownerMutationSession;
      return HttpServerResponse.jsonUnsafe({
        revokedCount: yield* serverAuth.revokeOtherClientSessions(session.sessionId),
      });
    }

    return HttpServerResponse.text("Not Found", { status: 404 });
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe(
          {
            error:
              error instanceof Error
                ? error.message
                : String((error as { message?: unknown }).message ?? error),
          },
          {
            status:
              typeof (error as { status?: unknown }).status === "number"
                ? (error as { status: number }).status
                : 500,
          },
        ),
      ),
    ),
  ),
);

export const projectFaviconEffectRouteLayer = HttpRouter.add(
  "GET",
  "/api/project-favicon",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    // Loaded through Image(), which cannot attach an Authorization header.
    // Match the other binary GET routes: unauthenticated loopback instances
    // need no token, while token-protected local instances accept the startup
    // token that resolveWsHttpUrl forwards from the WebSocket URL.
    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) {
      yield* requireAuthenticatedRequest;
    }

    const projectCwd = url.searchParams.get("cwd");
    if (!projectCwd) return HttpServerResponse.text("Missing cwd parameter", { status: 400 });
    const resolver = yield* ProjectFaviconResolver;
    const faviconPath = yield* resolver.resolvePath(projectCwd);
    if (!faviconPath) {
      // Cached like a found logo, so each new glyph does not rescan the folder.
      if (url.searchParams.get("fallback") === "none")
        return HttpServerResponse.empty({
          status: 204,
          headers: { "Cache-Control": PROJECT_FAVICON_CACHE_CONTROL },
        });
      return HttpServerResponse.text(FALLBACK_FAVICON_SVG, {
        status: 200,
        contentType: "image/svg+xml",
        headers: {
          "Cache-Control": PROJECT_FAVICON_CACHE_CONTROL,
          ...SVG_DOCUMENT_SECURITY_HEADERS,
        },
      });
    }
    const fileSystem = yield* FileSystem.FileSystem;
    const fileInfo = yield* fileSystem
      .stat(faviconPath)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (!fileInfo || fileInfo.type !== "File") {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }
    // Reuse local-image/attachment streaming: the desktop route stack does not
    // supply the extra HttpPlatform service used by HttpServerResponse.file.
    return streamedFileResponse({
      fileSystem,
      path: faviconPath,
      sizeBytes: Number(fileInfo.size),
      headers: {
        "Cache-Control": PROJECT_FAVICON_CACHE_CONTROL,
        // Repository-controlled bytes must stay inert even on direct navigation
        // or when the file contents do not match their image extension.
        ...SVG_DOCUMENT_SECURITY_HEADERS,
      },
    });
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

// Resolves a real website favicon by domain (cached server-side, deduped by host)
// so the UI can replace generic globe icons. Mirrors project-favicon's auth +
// SVG-fallback shape; the actual fetch/cache logic lives in siteFaviconCache.ts.
const siteFaviconEffectRouteLayer = HttpRouter.add(
  "GET",
  "/api/site-favicon",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    // Loaded via <img> tags, which cannot attach Authorization headers — accept the
    // same startup-token rule the local-image/attachments routes use so favicons
    // load in local dev without a session cookie.
    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) {
      yield* requireAuthenticatedRequest;
    }

    const domainParam = url.searchParams.get("domain") ?? url.searchParams.get("url");
    if (!domainParam) return HttpServerResponse.text("Missing domain parameter", { status: 400 });
    const host = tryParseHost(domainParam);
    if (!host) return HttpServerResponse.text("Invalid domain", { status: 400 });

    const favicon = yield* Effect.promise(() => resolveFavicon(host));
    if (!favicon.bytes) {
      return HttpServerResponse.text(FALLBACK_SITE_FAVICON_SVG, {
        status: 200,
        contentType: "image/svg+xml",
        headers: {
          "Cache-Control": SITE_FAVICON_CACHE_CONTROL_FALLBACK,
          ...SVG_DOCUMENT_SECURITY_HEADERS,
        },
      });
    }
    return HttpServerResponse.uint8Array(favicon.bytes, {
      status: 200,
      contentType: favicon.contentType ?? "image/x-icon",
      headers: {
        "Cache-Control": SITE_FAVICON_CACHE_CONTROL_SUCCESS,
        ...(favicon.contentType?.toLowerCase().startsWith("image/svg+xml")
          ? SVG_DOCUMENT_SECURITY_HEADERS
          : {}),
      },
    });
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

export const threadOutputEffectRouteLayer = HttpRouter.add(
  "GET",
  THREAD_OUTPUT_ROUTE,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) yield* requireAuthenticatedRequest;
    const cors = localPreviewCorsHeaders({ config, request, url });
    const deny = () => HttpServerResponse.text("File unavailable", { status: 404, headers: cors });
    const id = url.searchParams.get("threadId");
    const file = url.searchParams.get("file");
    const hash = url.searchParams.get("sha256") ?? undefined;
    if (!id || !file || file.length > 4096 || (hash && !/^[a-f0-9]{64}$/u.test(hash)))
      return deny();
    const query = yield* ProjectionSnapshotQuery;
    const thread = Option.getOrUndefined(
      yield* query.getThreadDetailForExportById(ThreadId.makeUnsafe(id)),
    );
    if (!thread) return deny();
    const href = threadOutputHref(id, file, hash);
    // Native shell artifacts can also be linked from an answer by their ordinary file path.
    const mentioned = thread.messages.some(
      (message) =>
        message.role === "assistant" &&
        (message.text.includes(href) ||
          (!hash && normalizeLocalReference(message.text).includes(normalizeLocalReference(file)))),
    );
    if (!mentioned) return deny();
    const project = Option.getOrUndefined(yield* query.getProjectShellById(thread.projectId));
    if (!project) return deny();
    const cwd = yield* resolveThreadExecutionWorkspace({ thread, project, config, query });
    if (!cwd) return deny();
    const output = yield* Effect.promise(() => readThreadOutput(cwd, file, hash).catch(() => null));
    if (!output) return deny();
    return HttpServerResponse.uint8Array(output.bytes, {
      contentType: "application/octet-stream",
      headers: {
        ...cors,
        "Content-Disposition": attachmentContentDisposition(output.name),
        "Access-Control-Expose-Headers": "Content-Disposition",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

// Builds and downloads a single thread's transcript ZIP without loading other threads.
const threadExportEffectRouteLayer = HttpRouter.add(
  "GET",
  "/api/thread-export",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) {
      yield* requireAuthenticatedRequest;
    }

    // Error responses need the trusted-origin CORS headers too: the desktop
    // app fetches cross-origin (moss://app), and without them the browser masks
    // a 400/404/409 body as an opaque network failure.
    const corsHeaders = localPreviewCorsHeaders({ config, request, url });

    const threadIdParam = url.searchParams.get("threadId")?.trim();
    if (!threadIdParam)
      return HttpServerResponse.text("Missing threadId parameter", {
        status: 400,
        headers: corsHeaders,
      });

    const snapshotQuery = yield* ProjectionSnapshotQuery;
    const threadOption = yield* snapshotQuery.getThreadDetailForExportById(
      ThreadId.makeUnsafe(threadIdParam),
    );
    if (Option.isNone(threadOption))
      return HttpServerResponse.text("Not Found", { status: 404, headers: corsHeaders });
    const thread = threadOption.value;

    const blockedReason = threadExportBlockedReason(thread);
    if (blockedReason !== null) {
      return HttpServerResponse.text(blockedReason, { status: 409, headers: corsHeaders });
    }

    const fileName = threadArchiveFileName({ title: thread.title, isoTimestamp: thread.updatedAt });
    return HttpServerResponse.stream(
      Stream.fromAsyncIterable(threadArchiveChunks(thread), (cause) => cause),
      {
        status: 200,
        contentType: "application/zip",
        headers: {
          "Content-Disposition": attachmentContentDisposition(fileName),
          "Cache-Control": "no-store",
          ...corsHeaders,
          "Access-Control-Expose-Headers": "Content-Disposition",
        },
      },
    );
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

export const editorIconEffectRouteLayer = HttpRouter.add(
  "GET",
  EDITOR_ICON_ROUTE_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) {
      yield* requireAuthenticatedRequest;
    }

    const fileSystem = yield* FileSystem.FileSystem;
    const payload = yield* resolveEditorIconHttpPayload({
      url,
      serverConfig: config,
      fileSystem,
    });
    return toEffectHttpResponse(payload);
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

// Node rejects header values outside Latin-1 (ERR_INVALID_CHAR) inside the
// platform's writeHead, which leaves the response hanging. Printable ASCII names
// keep the quoted form. Anything else goes only in the RFC 5987 `filename*` form,
// because browserDownload.ts reads only `filename=` and would prefer a lossy
// ASCII fallback over the full name the web client already has.
function attachmentContentDisposition(fileName: string): string {
  const safeFileName = fileName.replaceAll('"', "");
  if (/^[\x20-\x7e]*$/.test(safeFileName)) {
    return `attachment; filename="${safeFileName}"`;
  }
  // encodeURIComponent throws on lone surrogates and leaves `'()*` bare, which
  // RFC 5987 does not allow unencoded.
  const encoded = encodeURIComponent(safeFileName.replace(/\p{Cs}/gu, "\uFFFD")).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

// Streams a disk file as the response body instead of buffering it in memory:
// preview files can be large (PDFs especially), and a full-file buffer per
// request is an easy way to balloon server memory under concurrent loads.
// Callers must have stat'ed the file already — an unreadable file after that
// point aborts the connection mid-stream, which clients surface as a failed
// load (the same outcome the buffered 404 produced, minus the status code).
function streamedFileResponse(input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: string;
  readonly sizeBytes: number;
  readonly contentType?: string | undefined;
  readonly headers: Record<string, string>;
}): HttpServerResponse.HttpServerResponse {
  return HttpServerResponse.stream(input.fileSystem.stream(input.path), {
    status: 200,
    contentType: input.contentType ?? Mime.getType(input.path) ?? "application/octet-stream",
    contentLength: input.sizeBytes,
    headers: input.headers,
  });
}

function safeManagedAttachmentContentType(value: unknown): string {
  if (typeof value !== "string") {
    return "application/octet-stream";
  }
  const normalized = value.trim();
  return normalized.length <= 200 &&
    /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+*-]*$/iu.test(normalized)
    ? normalized
    : "application/octet-stream";
}

export const localHtmlPreviewEffectRouteLayer = HttpRouter.add(
  "GET",
  `${LOCAL_HTML_PREVIEW_PREFIX}*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
    const asset = yield* Effect.promise(() => resolveLocalHtmlPreviewAsset(url.pathname));
    if (!asset) return HttpServerResponse.text("Not Found", { status: 404 });
    return streamedFileResponseWithRange({
      request,
      fileSystem: yield* FileSystem.FileSystem,
      path: asset.path,
      sizeBytes: asset.sizeBytes,
      headers: localHtmlPreviewHeaders(url.origin, asset.token, asset.path),
    });
  }),
);

export const localImageEffectRouteLayer = HttpRouter.add(
  "GET",
  LOCAL_IMAGE_ROUTE_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    const config = yield* ServerConfig;
    if (!isLegacyTokenAuthorized({ config, url, request })) {
      yield* requireAuthenticatedRequest;
    }

    const previewGrant = url.searchParams.get("grant");
    const isDownload = url.searchParams.get("download") === "1";
    const requestedPath = url.searchParams.get("path");
    const cwd = url.searchParams.get("cwd");
    const threadId = url.searchParams.get("threadId");
    const scratchWorkspacesRoot = resolveScratchWorkspacesRoot();

    // Fast path: when a valid preview grant is presented, resolve directly without
    // loading settings and Codex home directories on every thumbnail request.
    let previewFile = previewGrant
      ? yield* Effect.promise(() =>
          resolveAllowedLocalPreviewFile({
            requestedPath,
            cwd,
            codexHomePaths: [],
            scratchWorkspacesRoot,
            allowAbsoluteLocalPreviewFile: true,
            previewGrant,
            allowAnyExtension: isDownload,
            threadId,
          }).catch(() => null),
        )
      : null;

    if (!previewFile) {
      // Dedicated per-account Codex homes anchor their own generated-image roots;
      // resolve them from settings when the service can be read so those images
      // stay servable. When settings are unavailable, configured roots cannot be
      // trusted, but auth-fresh live session homes remain eligible.
      const settingsService = yield* Effect.serviceOption(ServerSettingsService);
      const codexSettingsScope = Option.isSome(settingsService)
        ? yield* settingsService.value.getSettings.pipe(
            Effect.map((settings) => ({
              configuredHomePaths: codexConfiguredHomePathsFromSettings(settings),
              enabledProviderInstanceIds: enabledCodexProviderInstanceIdsFromSettings(settings),
            })),
            Effect.catch(() => Effect.succeed(null)),
          )
        : null;
      const adapterRegistry = yield* Effect.serviceOption(ProviderAdapterRegistry);
      const liveCodexHomePaths = Option.isSome(adapterRegistry)
        ? yield* adapterRegistry.value.getByProvider("codex").pipe(
            Effect.flatMap((adapter) =>
              adapter.listGeneratedImageHomePaths
                ? adapter.listGeneratedImageHomePaths(
                    codexSettingsScope
                      ? {
                          enabledProviderInstanceIds: codexSettingsScope.enabledProviderInstanceIds,
                        }
                      : undefined,
                  )
                : Effect.succeed<readonly CodexGeneratedImageHomeCandidate[]>([]),
            ),
            Effect.catch(() => Effect.succeed<readonly CodexGeneratedImageHomeCandidate[]>([])),
          )
        : [];
      const codexHomePaths: readonly CodexGeneratedImageHomeCandidate[] = [
        ...(codexSettingsScope?.configuredHomePaths ?? []),
        ...liveCodexHomePaths,
      ];

      previewFile = yield* Effect.promise(() =>
        resolveAllowedLocalPreviewFile({
          requestedPath,
          cwd,
          codexHomePaths,
          scratchWorkspacesRoot,
          allowAbsoluteLocalPreviewFile: true,
          previewGrant,
          allowAnyExtension: isDownload,
          threadId,
        }).catch(() => null),
      );
    }
    if (!previewFile) {
      return HttpServerResponse.text("Not Found", {
        status: 404,
        headers: localPreviewCorsHeaders({ config, request, url }),
      });
    }

    // Stream (don't use HttpServerResponse.file, which depends on
    // Etag.Generator/Path services and was failing with a 500 here).
    const fileSystem = yield* FileSystem.FileSystem;
    const ext = nodePath.extname(previewFile.path).toLowerCase();
    const isSvg = ext === ".svg";
    // Avoid `video/mp2t` collision from the `mime` database when downloading TypeScript sources.
    const contentType =
      !isSupportedLocalPreviewFilePath(previewFile.path) &&
      (ext === ".ts" || ext === ".mts" || ext === ".cts")
        ? "text/plain; charset=utf-8"
        : undefined;
    return streamedFileResponseWithRange({
      request,
      fileSystem,
      path: previewFile.path,
      sizeBytes: previewFile.sizeBytes,
      contentType,
      headers: {
        "Cache-Control": "private, max-age=60",
        // The PDF viewer fetches bytes from either the desktop app origin or
        // the configured Vite dev origin. Reflect only those trusted origins:
        // auth-token-less local servers must not expose workspace files to any
        // random web page that can guess path/cwd query params.
        ...localPreviewCorsHeaders({ config, request, url }),
        // PDFs render in an unsandboxed same-origin iframe; never let the
        // browser second-guess the declared content type.
        "X-Content-Type-Options": "nosniff",
        ...(isSvg ? SVG_DOCUMENT_SECURITY_HEADERS : {}),
        ...(isDownload
          ? { "Content-Disposition": attachmentContentDisposition(previewFile.fileName) }
          : {}),
      },
    });
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

/**
 * Pictures themes use (`themeImages.ts`). GET serves one stored picture by its content-hash id,
 * with the same authentication as `/api/local-image`; a CSS background cannot attach headers,
 * so the desktop app sends the startup token as `?token=`. POST stores raw bytes (Settings >
 * Appearance > Add picture), owner only, from a trusted app origin.
 */
const themeImageGetEffectHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
  const config = yield* ServerConfig;
  if (!isLegacyTokenAuthorized({ config, url, request })) {
    yield* requireAuthenticatedRequest;
  }
  const id = url.pathname.slice(THEME_IMAGE_ROUTE_PREFIX.length);
  const stored = isThemeImageId(id)
    ? yield* Effect.promise(() =>
        resolveThemeImagePath(themeImagesDir(config.stateDir), id).catch(() => null),
      )
    : null;
  if (!stored) return HttpServerResponse.text("Not Found", { status: 404 });
  const extension = id.slice(id.lastIndexOf(".") + 1) as ThemeImageExtension;
  return streamedFileResponse({
    fileSystem: yield* FileSystem.FileSystem,
    path: stored.path,
    sizeBytes: stored.sizeBytes,
    contentType: THEME_IMAGE_CONTENT_TYPES[extension],
    headers: {
      // The id is the content hash, so the bytes behind it never change.
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Resource-Policy": "cross-origin",
      ...localPreviewCorsHeaders({ config, request, url }),
    },
  });
}).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error))));

/**
 * The theme picture POST routes, upload and in-use report. Every answer, errors included, carries
 * the CORS grant: the desktop page runs on its own scheme, and without the grant the browser
 * hides the status and the person reads "Failed to fetch" instead of the reason.
 */
const themeImagePostEffectHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
  const config = yield* ServerConfig;
  const corsHeaders = trustedMutationCorsHeaders({ request, url, config });
  if (corsHeaders === null) {
    return HttpServerResponse.jsonUnsafe(
      { error: "Trusted request origin required." },
      { status: 403 },
    );
  }
  const answer = (body: unknown, status: number) =>
    HttpServerResponse.jsonUnsafe(body, { status, headers: corsHeaders });
  if (request.method === "OPTIONS") {
    return HttpServerResponse.empty({ status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return HttpServerResponse.text("Method Not Allowed", { status: 405, headers: corsHeaders });
  }
  return yield* Effect.gen(function* () {
    const session = isLegacyTokenAuthorized({ config, url, request })
      ? null
      : yield* requireAuthenticatedMutationRequest;
    const directory = themeImagesDir(config.stateDir);
    if (url.pathname === THEME_IMAGE_KEEP_ROUTE_PATH) {
      const payload = yield* readEffectJson(request, "Invalid theme picture list.");
      const ids =
        payload && typeof payload === "object" && Array.isArray((payload as { ids?: unknown }).ids)
          ? ((payload as { ids: unknown[] }).ids.filter((id) => typeof id === "string") as string[])
          : null;
      if (ids === null || ids.length > THEME_IMAGE_KEEP_MAX_IDS) {
        return answer({ error: "Theme picture list is invalid." }, 400);
      }
      const kept = yield* Effect.promise(() =>
        keepThemeImages(directory, ids).catch(() => [] as string[]),
      );
      return answer({ kept }, 200);
    }
    if (session !== null && session.role !== "owner") {
      return answer({ error: "Owner authorization is required for this operation." }, 403);
    }
    const bytes = yield* readEffectBinary(request, THEME_IMAGE_MAX_BYTES);
    const stored = yield* Effect.tryPromise({
      try: () => storeThemeImageBytes(directory, bytes, "The picture"),
      catch: (cause) =>
        cause instanceof ThemeImageError
          ? { message: cause.message, status: 400 }
          : { message: "The picture could not be stored.", status: 500 },
    });
    return answer(
      {
        id: stored.id,
        reference: stored.reference,
        width: stored.width,
        height: stored.height,
        bytes: stored.bytes,
      },
      201,
    );
  }).pipe(
    Effect.catch((error) => {
      if (error instanceof AuthError) return Effect.succeed(authErrorResponse(error, corsHeaders));
      return Effect.succeed(
        answer(
          {
            error:
              typeof (error as { readonly message?: unknown }).message === "string"
                ? (error as { readonly message: string }).message
                : "The picture could not be stored.",
          },
          typeof (error as { readonly status?: unknown }).status === "number"
            ? (error as { readonly status: number }).status
            : // Only an unreadable JSON body fails without a status.
              error instanceof Error
              ? 400
              : 500,
        ),
      );
    }),
  );
});

export const themeImageEffectRouteLayer = Layer.mergeAll(
  HttpRouter.add("GET", `${THEME_IMAGE_ROUTE_PREFIX}*`, themeImageGetEffectHandler),
  HttpRouter.add("*", THEME_IMAGE_UPLOAD_ROUTE_PATH, themeImagePostEffectHandler),
  HttpRouter.add("*", THEME_IMAGE_KEEP_ROUTE_PATH, themeImagePostEffectHandler),
);

const binaryUploadEffectHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
  const config = yield* ServerConfig;
  const corsHeaders = trustedMutationCorsHeaders({ request, url, config });
  if (corsHeaders === null) {
    return HttpServerResponse.jsonUnsafe(
      { error: "Trusted request origin required." },
      { status: 403 },
    );
  }
  if (request.method === "OPTIONS") {
    return HttpServerResponse.empty({ status: 204, headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return HttpServerResponse.text("Method Not Allowed", { status: 405, headers: corsHeaders });
  }
  const mutationSession = isLegacyTokenAuthorized({ config, url, request })
    ? null
    : yield* requireAuthenticatedMutationRequest;
  const attachmentPrincipal =
    mutationSession === null
      ? LOCAL_LOOPBACK_ATTACHMENT_PRINCIPAL
      : attachmentPrincipalForSession(mutationSession.sessionId);

  if (url.pathname === ATTACHMENT_UPLOAD_ROUTE_PATH) {
    const type = url.searchParams.get("type");
    const threadId = url.searchParams.get("threadId")?.trim() ?? "";
    const name = url.searchParams.get("name") ?? "";
    const mimeType = url.searchParams.get("mimeType") ?? "";
    if ((type !== "image" && type !== "file") || !threadId || !name || !mimeType) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Attachment upload metadata is invalid." },
        { status: 400, headers: corsHeaders },
      );
    }
    const maxBytes =
      type === "image" ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : PROVIDER_SEND_TURN_MAX_FILE_BYTES;
    const declaredLength = Number(request.headers["content-length"] ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Request body too large." },
        { status: 413, headers: corsHeaders },
      );
    }
    const reservedBytes =
      Number.isSafeInteger(declaredLength) && declaredLength > 0 && declaredLength <= maxBytes
        ? declaredLength
        : maxBytes;
    const repository = yield* ManagedAttachmentRepository;
    const now = new Date().toISOString();
    const reservation = yield* reserveManagedAttachmentUpload({
      type,
      threadId,
      name,
      mimeType,
      reservedBytes,
      now,
      principal: attachmentPrincipal,
      repository,
    });
    const bytes = yield* readEffectBinary(request, maxBytes).pipe(
      Effect.tapError(() =>
        repository
          .cancelStaged({
            attachmentId: reservation.attachmentId,
            ownerKind: attachmentPrincipal.ownerKind,
            ownerId: attachmentPrincipal.ownerId,
            reason: "upload-body-failed",
            requestedAt: new Date().toISOString(),
          })
          .pipe(Effect.ignore),
      ),
    );
    const attachment = yield* persistReservedManagedAttachment({
      reservation,
      bytes,
      attachmentsDir: config.attachmentsDir,
      now: new Date().toISOString(),
      principal: attachmentPrincipal,
      repository,
    });
    return HttpServerResponse.jsonUnsafe(attachment, { status: 201, headers: corsHeaders });
  }

  if (url.pathname === ATTACHMENT_CANCEL_ROUTE_PATH) {
    const payload = yield* readEffectJson(request, "Invalid attachment cancellation payload.");
    const attachmentId =
      payload && typeof payload === "object" && "attachmentId" in payload
        ? String((payload as { readonly attachmentId?: unknown }).attachmentId ?? "").trim()
        : "";
    if (!attachmentId || attachmentId.length > 128 || !/^[a-z0-9_-]+$/iu.test(attachmentId)) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Attachment cancellation payload is invalid." },
        { status: 400, headers: corsHeaders },
      );
    }
    const repository = yield* ManagedAttachmentRepository;
    const result = yield* repository.cancelStaged({
      attachmentId,
      ownerKind: attachmentPrincipal.ownerKind,
      ownerId: attachmentPrincipal.ownerId,
      reason: "client-cancelled",
      requestedAt: new Date().toISOString(),
    });
    if (result.status === "not-found") {
      return HttpServerResponse.jsonUnsafe(
        { error: "Attachment not found." },
        { status: 404, headers: corsHeaders },
      );
    }
    if (result.status === "already-claimed") {
      return HttpServerResponse.jsonUnsafe(
        { error: "Attachment is already committed." },
        { status: 409, headers: corsHeaders },
      );
    }
    return HttpServerResponse.jsonUnsafe(
      { cancelled: true },
      { status: 200, headers: corsHeaders },
    );
  }

  // One file into the owner's 资料库, sent as raw bytes: `library.import` goes over the
  // WebSocket, whose 2 MiB message cap stops base64 files of about 1.5 MB.
  if (url.pathname === LIBRARY_IMPORT_ROUTE_PATH) {
    if (mutationSession !== null && mutationSession.role !== "owner") {
      return HttpServerResponse.jsonUnsafe(
        { error: "Owner authorization is required for this operation." },
        { status: 403, headers: corsHeaders },
      );
    }
    const name = url.searchParams.get("name") ?? "";
    const mimeType = url.searchParams.get("mimeType") ?? "";
    return yield* Effect.gen(function* () {
      const bytes = yield* readEffectBinary(request, LIBRARY_IMPORT_FILE_MAX_BYTES);
      const input = yield* decodeLibraryImportInput({
        files: [
          {
            name,
            ...(mimeType ? { mimeType } : {}),
            dataBase64: Buffer.from(bytes).toString("base64"),
          },
        ],
      }).pipe(
        Effect.mapError(() => ({ message: "Library import metadata is invalid.", status: 400 })),
      );
      // Looked up here, not required by the handler: test servers mount these routes without it.
      const library = yield* Effect.serviceOption(LibraryService);
      if (Option.isNone(library))
        return yield* Effect.fail({ message: "The library is not available.", status: 503 });
      return yield* library.value.importFiles(input);
    }).pipe(
      Effect.map((result) =>
        HttpServerResponse.jsonUnsafe(result, { status: 201, headers: corsHeaders }),
      ),
      Effect.catch((cause) =>
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { error: cause.message || "Library import failed." },
            { status: "status" in cause ? cause.status : 500, headers: corsHeaders },
          ),
        ),
      ),
    );
  }

  if (url.pathname === LIBRARY_UPLOAD_ROUTE_PATH) {
    const projectIdParam = url.searchParams.get("projectId")?.trim() ?? "";
    const relativeDirectory = url.searchParams.get("relativePath")?.trim() ?? "";
    const name = url.searchParams.get("name") ?? "";
    if (!projectIdParam || !name) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Library upload metadata is invalid." },
        { status: 400, headers: corsHeaders },
      );
    }
    const declaredLength = Number(request.headers["content-length"] ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > PROVIDER_SEND_TURN_MAX_FILE_BYTES) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Request body too large." },
        { status: 413, headers: corsHeaders },
      );
    }
    return yield* Effect.gen(function* () {
      // Library writes are owner-only: a non-owner session gets read access
      // through the RPC surface but cannot mutate the library over HTTP.
      if (mutationSession !== null && mutationSession.role !== "owner") {
        return yield* new LibraryError({
          message: "Owner authorization is required for this operation.",
          code: "forbidden",
        });
      }
      if (!isServerGroupsEnabled()) {
        return yield* new LibraryError({ message: GROUPS_BETA_ONLY_MESSAGE, code: "forbidden" });
      }
      const projectId = ProjectId.makeUnsafe(projectIdParam);
      const projectionReadModelQuery = yield* ProjectionSnapshotQuery;
      const shell = yield* projectionReadModelQuery.getProjectShellById(projectId);
      const isGroupContainer =
        Option.isSome(shell) &&
        isGroupCoordinatorHostProject({
          kind: shell.value.kind,
          workspaceRoot: shell.value.workspaceRoot,
          groupsWorkspaceRoot: config.groupsWorkspaceRoot,
          studioWorkspaceRoot: config.studioWorkspaceRoot,
        });
      if (!isGroupContainer) {
        return yield* new LibraryError({
          message: "The hub library is only available on hub containers.",
          code: "forbidden",
        });
      }
      const normalizedName = yield* normalizeLibraryRelativePath(name);
      if (normalizedName !== name || normalizedName.includes("/")) {
        return yield* new LibraryError({
          message: "Library upload name must be a file name, not a path.",
          code: "invalid",
        });
      }
      const bytes = yield* readEffectBinary(request, PROVIDER_SEND_TURN_MAX_FILE_BYTES);
      const git = yield* GitCore;
      // The root resolves inside the project lock so a configure-time move
      // cannot have an upload land in the pre-move directory.
      return yield* withLibraryRootLock(
        projectId,
        Effect.gen(function* () {
          const agentConfig = Option.getOrNull(
            yield* (yield* ProjectAgentRepository).getConfig(projectId),
          );
          const root = yield* resolveLibraryRoot({
            stateDir: config.stateDir,
            projectId,
            libraryPath: agentConfig?.libraryPath,
          });
          yield* assertLibraryRootLocation({
            root,
            stateDir: config.stateDir,
            groupsWorkspaceRoot: config.groupsWorkspaceRoot,
            studioWorkspaceRoot: config.studioWorkspaceRoot,
            isCustomPath: agentConfig?.libraryPath !== undefined,
            projectId,
          });
          return yield* withLibraryQueue(
            root,
            Effect.gen(function* () {
              yield* ensureLibraryRepo(git, root, projectId, {
                isManaged: agentConfig?.libraryPath === undefined,
              });
              const relativePath = relativeDirectory
                ? `${yield* normalizeLibraryRelativePath(relativeDirectory)}/${normalizedName}`
                : normalizedName;
              const target = yield* resolveLibraryWriteTarget(root, relativePath);
              yield* writeFileStringAtomically({ filePath: target, contents: bytes });
              yield* commitLibraryChange(git, root, `Add ${relativePath}`);
              const stat = yield* Effect.tryPromise({
                try: () => fs.stat(target),
                catch: () => new LibraryError({ message: "Library upload did not persist." }),
              });
              yield* Effect.forkDetach(
                withLibraryQueue(
                  root,
                  pushLibraryIfConfigured({
                    git,
                    root,
                    libraryRemoteUrl: agentConfig?.libraryRemoteUrl,
                    libraryPushOnChange: agentConfig?.libraryPushOnChange,
                  }),
                ),
              );
              return {
                name: normalizedName,
                relativePath,
                kind: "file" as const,
                sizeBytes: bytes.length,
                modifiedAt: stat.mtime.toISOString(),
              };
            }),
          );
        }),
      );
    }).pipe(
      Effect.map((entry) =>
        HttpServerResponse.jsonUnsafe(entry, { status: 201, headers: corsHeaders }),
      ),
      // Errors become responses here (not in the outer catch) so they keep
      // the CORS headers every other branch of this handler returns.
      Effect.catch((cause) =>
        Effect.succeed(
          HttpServerResponse.jsonUnsafe(
            { error: cause instanceof Error ? cause.message : "Library upload failed." },
            {
              status:
                cause instanceof LibraryError
                  ? cause.code === "forbidden"
                    ? 403
                    : cause.code === "not-found"
                      ? 404
                      : cause.code === "conflict"
                        ? 409
                        : 400
                  : cause &&
                      typeof cause === "object" &&
                      typeof (cause as { status?: unknown }).status === "number"
                    ? (cause as { status: number }).status
                    : 500,
              headers: corsHeaders,
            },
          ),
        ),
      ),
    );
  }

  if (url.pathname === VOICE_TRANSCRIPTION_UPLOAD_ROUTE_PATH) {
    const provider = url.searchParams.get("provider")?.trim() ?? "";
    const providerInstanceId = url.searchParams.get("providerInstanceId")?.trim() || undefined;
    const cwd = url.searchParams.get("cwd")?.trim() ?? "";
    const threadId = url.searchParams.get("threadId")?.trim() || undefined;
    const mimeType = url.searchParams.get("mimeType")?.trim() ?? "";
    const sampleRateHz = Number(url.searchParams.get("sampleRateHz"));
    const durationMs = Number(url.searchParams.get("durationMs"));
    if (
      !Schema.is(ProviderKind)(provider) ||
      (providerInstanceId !== undefined && !Schema.is(ProviderInstanceId)(providerInstanceId)) ||
      !cwd ||
      !mimeType ||
      !Number.isSafeInteger(sampleRateHz) ||
      !Number.isSafeInteger(durationMs)
    ) {
      return HttpServerResponse.jsonUnsafe(
        { error: "Voice transcription metadata is invalid." },
        { status: 400, headers: corsHeaders },
      );
    }
    const releaseUpload = voiceUploadAdmissionGate.tryAcquire();
    if (!releaseUpload) {
      return HttpServerResponse.jsonUnsafe(
        { error: VOICE_UPLOAD_CAPACITY_ERROR_MESSAGE },
        { status: 429, headers: corsHeaders },
      );
    }
    return yield* Effect.gen(function* () {
      const bytes = yield* readEffectBinary(request, SERVER_VOICE_TRANSCRIPTION_MAX_AUDIO_BYTES);
      const registry = yield* ProviderAdapterRegistry;
      const serverSettings = yield* ServerSettingsService;
      // Account services are optional here so embedded/test servers without Moss accounts
      // still route personal providers; production always provides them.
      const runtimeStartup = Option.getOrUndefined(
        yield* Effect.serviceOption(ServerRuntimeStartup),
      );
      const phoneAccount = Option.getOrUndefined(
        yield* Effect.serviceOption(MossPhoneAccountService),
      );
      const cloudAccount = Option.getOrUndefined(
        yield* Effect.serviceOption(MossCloudAccountService),
      );
      const enterpriseKey = Option.getOrUndefined(
        yield* Effect.serviceOption(MossEnterpriseKeyAccount),
      );
      const signedOut = () =>
        Effect.fail(
          new MossAccountServiceError({
            code: "authentication_required",
            message: "No Moss account service is available.",
          }),
        );
      const result = yield* transcribeVoiceRequest({
        request: {
          provider,
          ...(providerInstanceId ? { providerInstanceId } : {}),
          cwd,
          ...(threadId ? { threadId: ThreadId.makeUnsafe(threadId) } : {}),
          mimeType,
          sampleRateHz,
          durationMs,
          audioBase64: Buffer.from(bytes).toString("base64"),
        },
        account: {
          awaitAccountStartup: runtimeStartup
            ? runtimeStartup.enqueueRead(Effect.void)
            : Effect.void,
          getPhoneAuthorityCredential: phoneAccount
            ? () => phoneAccount.getAuthorityCredential()
            : signedOut,
          getCloudAuthorityCredential: cloudAccount
            ? () => cloudAccount.getAuthorityCredential()
            : () =>
                Effect.fail(
                  new MossCloudAccountServiceError({
                    code: "authentication_required",
                    message: "No Moss account service is available.",
                  }),
                ),
          ...(enterpriseKey ? { enterpriseKey } : {}),
        },
        getSettings: () => serverSettings.getSettings,
        getAdapter: (adapterProvider) =>
          getEnabledProviderAdapter(adapterProvider, serverSettings, registry),
      }).pipe(Effect.result);
      if (result._tag === "Failure") {
        const failure = result.failure;
        return HttpServerResponse.jsonUnsafe(
          { error: failure.message, code: failure.code, retryable: failure.retryable },
          { status: failure.status, headers: corsHeaders },
        );
      }
      return HttpServerResponse.jsonUnsafe(result.success, { status: 200, headers: corsHeaders });
    }).pipe(Effect.ensuring(Effect.sync(releaseUpload)));
  }

  return HttpServerResponse.text("Not Found", { status: 404, headers: corsHeaders });
}).pipe(
  Effect.catch((error) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      const url = HttpServerRequest.toURL(request);
      const headers = url ? trustedMutationCorsHeaders({ request, url, config }) : null;
      const response =
        error instanceof AuthError
          ? authErrorResponse(error)
          : HttpServerResponse.jsonUnsafe(
              {
                error:
                  error instanceof Error
                    ? error.message
                    : String((error as { readonly message?: unknown }).message ?? error),
              },
              {
                status:
                  typeof (error as { readonly status?: unknown }).status === "number"
                    ? (error as { readonly status: number }).status
                    : 500,
              },
            );
      // Browser clients need the original error body, including authentication
      // and provider failures. Never reflect an untrusted origin here.
      return HttpServerResponse.setHeaders(response, headers ?? {});
    }),
  ),
);

export const MOSS_CANVAS_SELECTION_ROUTE_PATH = "/api/moss/canvas/selection";

/**
 * The window reports what the person selected on a conversation's Canvas, so
 * the agent can read it with moss_canvas_read. Memory only; an empty report
 * clears it.
 */
const canvasSelectionEffectHandler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = HttpServerRequest.toURL(request);
  if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
  const config = yield* ServerConfig;
  const corsHeaders = trustedMutationCorsHeaders({ request, url, config });
  if (corsHeaders === null)
    return HttpServerResponse.jsonUnsafe(
      { error: "Trusted request origin required." },
      { status: 403 },
    );
  if (request.method === "OPTIONS")
    return HttpServerResponse.empty({ status: 204, headers: corsHeaders });
  if (request.method !== "POST")
    return HttpServerResponse.text("Method Not Allowed", { status: 405, headers: corsHeaders });
  if (!isLegacyTokenAuthorized({ config, url, request }))
    yield* requireAuthenticatedMutationRequest;
  const threadId = url.searchParams.get("threadId") ?? "";
  const body = yield* request.json.pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, FileSystem.Size(64 * 1024)),
    Effect.catch(() => Effect.succeed(null)),
  );
  const accepted = recordMossCanvasLiveSelection(threadId, body);
  return HttpServerResponse.jsonUnsafe(
    { accepted },
    { status: accepted ? 200 : 400, headers: corsHeaders },
  );
}).pipe(
  Effect.catch((error) =>
    Effect.succeed(
      error instanceof AuthError
        ? authErrorResponse(error)
        : HttpServerResponse.jsonUnsafe(
            { error: "Canvas selection was not accepted." },
            {
              status:
                typeof (error as { readonly status?: unknown }).status === "number"
                  ? (error as { readonly status: number }).status
                  : 500,
            },
          ),
    ),
  ),
);

export const binaryUploadEffectRouteLayer = Layer.mergeAll(
  HttpRouter.add("*", MOSS_CANVAS_SELECTION_ROUTE_PATH, canvasSelectionEffectHandler),
  HttpRouter.add("*", ATTACHMENT_UPLOAD_ROUTE_PATH, binaryUploadEffectHandler),
  HttpRouter.add("*", ATTACHMENT_CANCEL_ROUTE_PATH, binaryUploadEffectHandler),
  HttpRouter.add("*", VOICE_TRANSCRIPTION_UPLOAD_ROUTE_PATH, binaryUploadEffectHandler),
  HttpRouter.add("*", LIBRARY_UPLOAD_ROUTE_PATH, binaryUploadEffectHandler),
  HttpRouter.add("*", LIBRARY_IMPORT_ROUTE_PATH, binaryUploadEffectHandler),
);

/**
 * A managed blob the owner may view: one claimed by a turn, or a guest's file still waiting for
 * the owner to send or dismiss it (staged under its share until then).
 */
const findOwnerVisibleManagedAttachment = (attachmentId: string) =>
  Effect.gen(function* () {
    const repository = yield* ManagedAttachmentRepository;
    const claimed = yield* repository.findClaimedById({ attachmentId });
    if (Option.isSome(claimed)) return claimed;
    return yield* repository.findStagedByOwnerKind({
      attachmentId,
      ownerKind: GUEST_SHARE_ATTACHMENT_OWNER_KIND,
      now: new Date().toISOString(),
    });
  });

export const attachmentsEffectRouteLayer = HttpRouter.add(
  "GET",
  `${ATTACHMENTS_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });

    const config = yield* ServerConfig;
    const rawRelativePath = url.pathname.slice(ATTACHMENTS_ROUTE_PREFIX.length);
    const normalizedRelativePath = normalizeAttachmentRelativePath(rawRelativePath);
    const isHtmlDocument =
      normalizedRelativePath !== null && isHtmlDocumentPath(normalizedRelativePath);
    if (isHtmlDocument) {
      if (
        !(yield* authorizeHtmlDocumentRequest({
          config,
          url,
          relativePath: normalizedRelativePath,
        }))
      ) {
        return HttpServerResponse.text("Forbidden", { status: 403 });
      }
    } else if (!isLegacyTokenAuthorized({ config, url, request })) {
      // Desktop image tags cannot attach Authorization headers; preserve the same
      // startup token rule that the WebSocket route already accepts.
      yield* requireAuthenticatedRequest;
    }

    if (!normalizedRelativePath) {
      return HttpServerResponse.text("Invalid attachment path", { status: 400 });
    }
    if (
      normalizedRelativePath.startsWith("objects/") ||
      normalizedRelativePath.startsWith(".staging/")
    ) {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }

    const isIdLookup =
      !normalizedRelativePath.includes("/") && !normalizedRelativePath.includes(".");
    const managedBlob =
      isIdLookup && normalizedRelativePath.startsWith("att_v2_")
        ? yield* findOwnerVisibleManagedAttachment(normalizedRelativePath)
        : Option.none();
    const filePath = Option.isSome(managedBlob)
      ? resolveAttachmentRelativePath({
          attachmentsDir: config.attachmentsDir,
          relativePath: managedBlob.value.relativePath,
        })
      : isIdLookup && !normalizedRelativePath.startsWith("att_v2_")
        ? resolveAttachmentPathById({
            attachmentsDir: config.attachmentsDir,
            attachmentId: normalizedRelativePath,
          })
        : !isIdLookup
          ? resolveAttachmentRelativePath({
              attachmentsDir: config.attachmentsDir,
              relativePath: normalizedRelativePath,
            })
          : null;
    if (!filePath) {
      return HttpServerResponse.text(isIdLookup ? "Not Found" : "Invalid attachment path", {
        status: isIdLookup ? 404 : 400,
      });
    }

    const fileSystem = yield* FileSystem.FileSystem;
    const fileInfo = yield* fileSystem
      .stat(filePath)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (!fileInfo || fileInfo.type !== "File") {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }
    if (
      Option.isSome(managedBlob) &&
      managedBlob.value.sizeBytes !== null &&
      Number(fileInfo.size) !== managedBlob.value.sizeBytes
    ) {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }

    // Managed MCP media carries its authoritative MIME in the claimed row. Keep
    // that value when the filename extension is ambiguous (notably audio/webm),
    // while rejecting legacy/corrupt values that could reflect control bytes.
    const managedContentType = Option.isSome(managedBlob)
      ? safeManagedAttachmentContentType(managedBlob.value.mimeType)
      : undefined;
    const servesHtml =
      isHtmlDocument || managedContentType?.split(";", 1)[0]?.toLowerCase() === "text/html";

    // Mirror local-image serving instead of using HttpServerResponse.file; the Effect
    // route stack used by the desktop server can miss that helper's file services.
    return streamedFileResponseWithRange({
      request,
      fileSystem,
      path: filePath,
      sizeBytes: Number(fileInfo.size),
      ...(servesHtml
        ? { contentType: "text/html; charset=utf-8" }
        : managedContentType
          ? { contentType: managedContentType }
          : {}),
      // Match T3's short private asset cache. HTML URLs are scoped and expire,
      // while ordinary app authentication still gates unsigned requests.
      headers: {
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        ...(servesHtml ? HTML_DOCUMENT_SECURITY_HEADERS : {}),
      },
    });
  }).pipe(Effect.catchTag("AuthError", (error) => Effect.succeed(authErrorResponse(error)))),
);

const CANVAS_STATIC_ROUTE_PREFIX = "/canvas";

// The hosted canvas web app is served from the same origin as the Moss API so
// its account/quota/generation calls stay first-party. Staging locations, in
// order: explicit env, server dist copy, the packaged desktop resource.
const resolveCanvasStaticRoot = Effect.fn("resolveCanvasStaticRoot")(function* () {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const envDir = process.env.MOSS_CANVAS_STATIC_DIR?.trim();
  const candidates = [
    ...(envDir ? [envDir] : []),
    path.resolve(import.meta.dirname, "canvas"),
    path.resolve(import.meta.dirname, "../../desktop/canvas-bundle/apps/codex-canvas/dist"),
    ...(typeof process.resourcesPath === "string" && process.resourcesPath.length > 0
      ? [path.join(process.resourcesPath, "moss-canvas", "apps", "codex-canvas", "dist")]
      : []),
  ];
  for (const candidate of candidates) {
    // Environment paths may use forward slashes on Windows or be relative.
    // Keep the root in the same native absolute form as the served file paths.
    const root = path.resolve(candidate);
    const hasIndex = yield* fileSystem
      .exists(path.join(root, "index.html"))
      .pipe(Effect.orElseSucceed(() => false));
    if (hasIndex) return root;
  }
  return null;
});

interface CachedImmutableStaticAsset {
  readonly data: Uint8Array;
  readonly etag: string;
  readonly contentType: string;
  readonly encoding: string | undefined;
  readonly byteLength: number;
}

// The Canvas editor's main chunk (~16 MB) is served from this cache on every
// open; keep the total budget and single-entry limit large enough to hold it
// alongside the Moss web bundle instead of re-reading it from disk each time.
const IMMUTABLE_STATIC_CACHE_MAX_BYTES = 48 * 1024 * 1024;
const IMMUTABLE_STATIC_CACHE_MAX_ENTRY_BYTES = 24 * 1024 * 1024;
const immutableStaticAssetCache = new Map<string, CachedImmutableStaticAsset>();
let immutableStaticAssetCacheBytes = 0;

function getCachedImmutableStaticAsset(key: string): CachedImmutableStaticAsset | undefined {
  const hit = immutableStaticAssetCache.get(key);
  if (!hit) return undefined;
  immutableStaticAssetCache.delete(key);
  immutableStaticAssetCache.set(key, hit);
  return hit;
}

function setCachedImmutableStaticAsset(key: string, entry: CachedImmutableStaticAsset): void {
  if (entry.byteLength > IMMUTABLE_STATIC_CACHE_MAX_ENTRY_BYTES) return;
  const previous = immutableStaticAssetCache.get(key);
  if (previous) {
    immutableStaticAssetCacheBytes -= previous.byteLength;
    immutableStaticAssetCache.delete(key);
  }
  while (
    immutableStaticAssetCacheBytes + entry.byteLength > IMMUTABLE_STATIC_CACHE_MAX_BYTES &&
    immutableStaticAssetCache.size > 0
  ) {
    const oldestKey = immutableStaticAssetCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = immutableStaticAssetCache.get(oldestKey);
    immutableStaticAssetCache.delete(oldestKey);
    if (oldest) immutableStaticAssetCacheBytes -= oldest.byteLength;
  }
  immutableStaticAssetCache.set(key, entry);
  immutableStaticAssetCacheBytes += entry.byteLength;
}

function cachedImmutableStaticResponse(
  cached: CachedImmutableStaticAsset,
  cacheHeaders: Readonly<Record<string, string>>,
  ifNoneMatch: string | undefined,
) {
  const encodingHeaders = cached.encoding ? { "Content-Encoding": cached.encoding } : {};
  const headers = { ...cacheHeaders, ...encodingHeaders, ETag: cached.etag };
  if (ifNoneMatchSatisfies(ifNoneMatch, cached.etag)) {
    return HttpServerResponse.empty({ status: 304, headers });
  }
  return HttpServerResponse.uint8Array(cached.data, {
    status: 200,
    contentType: cached.contentType,
    headers,
  });
}

/**
 * Serves one file from a static root: the Moss app and the Canvas bundle share it, so every
 * embedded surface the side panel loads gets the same caching. Content-hashed `assets/` are
 * cached for good and everything else revalidates by ETag (a 304 instead of a re-transfer).
 * Build-time .br/.gz sidecars are preferred when the client accepts them; Content-Type reflects
 * the underlying file, and Vary is set even on identity responses so a shared cache never hands a
 * compressed body to a client that cannot decode it (merged with any Vary the caller adds, such
 * as CORS's Origin). Symlinks are canonicalized against the canonical root before anything is
 * opened. Returns null when the file is missing.
 */
const serveStaticFileFrom = Effect.fn("serveStaticFileFrom")(function* (input: {
  readonly root: string;
  readonly resolvedPath: string;
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { root, resolvedPath, request } = input;
  const withSep = (dir: string) => (dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`);
  const isWithinRoot = (candidate: string) =>
    candidate === root || candidate.startsWith(withSep(root));
  if (!isWithinRoot(resolvedPath)) return null;
  // Resolve the root and the file for each request. A symlinked build can be
  // replaced while the server is still running, including when assets are cached.
  const canonicalRoot = yield* fileSystem.realPath(root).pipe(Effect.orElseSucceed(() => root));
  const canonicalPrefix = withSep(canonicalRoot);
  const resolveStaticFile = Effect.fn(function* (candidate: string) {
    const real = yield* fileSystem.realPath(candidate).pipe(Effect.orElseSucceed(() => null));
    // A path that cannot be canonicalized does not exist; refusing keeps 404 semantics.
    return real !== null && real.startsWith(canonicalPrefix) ? real : null;
  });
  const relativeResolved = path.relative(root, resolvedPath).replaceAll("\\", "/");
  const cacheControl = staticCacheControl(relativeResolved);
  const isImmutableAsset = relativeResolved.startsWith("assets/");
  const { Vary: extraVary, ...extraHeaders } = input.extraHeaders ?? {};
  const cacheHeaders: Readonly<Record<string, string>> = {
    "Cache-Control": cacheControl,
    Vary: extraVary ? `Accept-Encoding, ${extraVary}` : "Accept-Encoding",
    ...extraHeaders,
  };
  const ifNoneMatch = request.headers["if-none-match"];
  const baseContentType = Mime.getType(resolvedPath) ?? "application/octet-stream";
  const contentType =
    baseContentType === "text/html" ? "text/html; charset=utf-8" : baseContentType;
  const respond = Effect.fn(function* (servedPath: string, encoding?: string) {
    const real = yield* resolveStaticFile(servedPath);
    if (real === null) return null;
    // Include the representation URL so aliases with different MIME types
    // never share cached headers even when they resolve to the same file.
    const cacheKey = isImmutableAsset ? `${canonicalRoot}\0${servedPath}\0${real}` : null;
    if (cacheKey !== null) {
      const cached = getCachedImmutableStaticAsset(cacheKey);
      if (cached) return cachedImmutableStaticResponse(cached, cacheHeaders, ifNoneMatch);
    }
    const info = yield* fileSystem.stat(real).pipe(Effect.orElseSucceed(() => null));
    if (!info || info.type !== "File") return null;
    // Validators differ per served encoding (the sidecar's when a sidecar is served).
    const etag = staticEtag(Number(info.size), info.mtime?.getTime() ?? 0, encoding);
    const encodingHeaders = encoding ? { "Content-Encoding": encoding } : {};
    const headers = { ...cacheHeaders, ...encodingHeaders, ETag: etag };
    if (ifNoneMatchSatisfies(ifNoneMatch, etag)) {
      return HttpServerResponse.empty({ status: 304, headers });
    }
    const data = yield* fileSystem.readFile(real).pipe(Effect.catch(() => Effect.succeed(null)));
    if (!data) return null;
    if (cacheKey !== null) {
      setCachedImmutableStaticAsset(cacheKey, {
        data,
        etag,
        contentType,
        encoding,
        byteLength: data.byteLength,
      });
    }
    return HttpServerResponse.uint8Array(data, { status: 200, contentType, headers });
  });
  const preference = negotiateStaticEncodingPreference(request.headers["accept-encoding"]);
  // Candidates are ranked by client weight with identity (null) in its own ranked position, so a
  // client preferring identity over a coding is not handed a sidecar it ranked lower.
  for (const candidate of preference.candidates) {
    if (candidate === null) {
      const identityResponse = yield* respond(resolvedPath);
      if (identityResponse) return identityResponse;
      continue;
    }
    const sidecarPath = `${resolvedPath}${candidate.sidecarExtension}`;
    // Sidecars share the traversal guard with their source file.
    if (!isWithinRoot(sidecarPath)) continue;
    const sidecarResponse = yield* respond(sidecarPath, candidate.encoding);
    if (sidecarResponse) return sidecarResponse;
  }
  // Nothing acceptable was servable. With identity excluded that is a 406 per RFC 9110 §12.5.3;
  // otherwise the file itself is missing.
  if (!preference.identityAcceptable) {
    return HttpServerResponse.text("Not Acceptable", {
      status: 406,
      headers: { Vary: cacheHeaders.Vary },
    });
  }
  return null;
});

export const canvasStaticEffectRouteLayer = HttpRouter.add(
  "GET",
  `${CANVAS_STATIC_ROUTE_PREFIX}/*`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
    const config = yield* ServerConfig;
    // The iframe itself is first-party, but the desktop moss://app parent
    // checks this URL with fetch before mounting it. Preserve that trusted
    // cross-origin readiness check without admitting arbitrary web origins.
    const corsHeaders = localPreviewCorsHeaders({ config, request, url });
    const root = yield* resolveCanvasStaticRoot();
    if (!root) {
      return HttpServerResponse.text("Canvas bundle is not staged on this server.", {
        status: 404,
        headers: corsHeaders,
      });
    }
    const path = yield* Path.Path;
    const fileSystem = yield* FileSystem.FileSystem;
    const rawRelative = url.pathname
      .slice(CANVAS_STATIC_ROUTE_PREFIX.length)
      .replace(/^[/\\]+/, "");
    const relativePath = path.normalize(rawRelative.length > 0 ? rawRelative : "index.html");
    if (
      relativePath.startsWith("..") ||
      relativePath.includes("\0") ||
      path.isAbsolute(relativePath)
    ) {
      return HttpServerResponse.text("Invalid static file path", {
        status: 400,
        headers: corsHeaders,
      });
    }
    if (isSidecarRequestPath(relativePath)) {
      return HttpServerResponse.text("Not Found", { status: 404, headers: corsHeaders });
    }
    // The same static serving as the Moss app (serveStaticFileFrom): Canvas assets are
    // content-hashed by its build, so they are cached for good; everything else revalidates by
    // ETag. Opening Canvas used to re-download and re-compile about 25 MB every time.
    const serve = (resolvedPath: string) =>
      serveStaticFileFrom({
        root,
        resolvedPath,
        request,
        extraHeaders: { "X-Content-Type-Options": "nosniff", ...corsHeaders },
      });
    const direct = yield* serve(path.resolve(root, relativePath));
    if (direct) return direct;
    // A missing hashed asset is a real miss: never answer it with the app
    // shell, which the browser would then cache as that script for a year.
    if (relativePath.replaceAll("\\", "/").startsWith("assets/"))
      return HttpServerResponse.text("Not Found", { status: 404, headers: corsHeaders });
    // SPA fallback: client-side canvas routes get the app shell.
    const fallback = yield* serve(path.resolve(root, "index.html"));
    return fallback ?? HttpServerResponse.text("Not Found", { status: 404, headers: corsHeaders });
  }),
);

const DEV_CENTRAL_ICON_PATH =
  /^\/(central-icons-reversed|central-icons-fill)\/([a-z0-9][a-z0-9-]*\.svg)$/u;
/** The web app's public folder in a source checkout; only read when a dev URL is set. */
const DEV_WEB_PUBLIC_DIR = nodePath.resolve(import.meta.dirname, "../../web/public");

/** In dev, the web app's own copy of a Central icon the page editor asked this origin for. */
export function devCentralIconFile(
  pathname: string,
  publicDir: string = DEV_WEB_PUBLIC_DIR,
): string | null {
  const match = DEV_CENTRAL_ICON_PATH.exec(pathname);
  return match ? nodePath.join(publicDir, match[1]!, match[2]!) : null;
}

/** Where a GET this server does not route is sent in dev: the same path and query on Vite. */
export function devServerRedirectUrl(devUrl: URL, requestUrl: URL): string {
  // Set the parts, never resolve the path: `//host/x` must not become another origin.
  const target = new URL(devUrl.href);
  target.pathname = requestUrl.pathname;
  target.search = requestUrl.search;
  return target.toString();
}

export const staticAndDevEffectRouteLayer = HttpRouter.add(
  "GET",
  "*",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (!url) return HttpServerResponse.text("Bad Request", { status: 400 });
    const config = yield* ServerConfig;
    const fallbackProxy = yield* proxyFallbackPreviewRequest({ request, url, config });
    if (fallbackProxy) return fallbackProxy;
    if (config.devUrl) {
      // The page editor (served from this origin) draws its glyphs as CSS masks from
      // /central-icons-*/. A mask is a CORS fetch, and after a cross-origin redirect the
      // browser sends `Origin: null`, which Vite refuses, so in dev these come from here.
      const icon = devCentralIconFile(url.pathname);
      if (icon) {
        const bytes = yield* Effect.tryPromise(() => fs.readFile(icon)).pipe(
          Effect.orElseSucceed(() => null),
        );
        if (bytes) {
          return HttpServerResponse.uint8Array(bytes, {
            contentType: "image/svg+xml",
            headers: { "cache-control": "no-cache" },
          });
        }
      }
      // Everything else: the same path on the dev server, never its bare root.
      return HttpServerResponse.redirect(devServerRedirectUrl(config.devUrl, url), {
        status: 302,
      });
    }

    if (!config.staticDir) {
      return HttpServerResponse.text("No static directory configured and no dev URL set.", {
        status: 503,
      });
    }

    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const staticRoot = path.resolve(config.staticDir);
    const requestPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const rawRelativePath = requestPath.replace(/^[/\\]+/, "");
    const relativePath = path.normalize(rawRelativePath).replace(/^[/\\]+/, "");
    if (
      relativePath.length === 0 ||
      rawRelativePath.startsWith("..") ||
      relativePath.startsWith("..") ||
      relativePath.includes("\0")
    ) {
      return HttpServerResponse.text("Invalid static file path", { status: 400 });
    }
    if (isSidecarRequestPath(relativePath)) {
      return HttpServerResponse.text("Not Found", { status: 404 });
    }

    const isWithinStaticRoot = (candidate: string) =>
      candidate === staticRoot ||
      candidate.startsWith(staticRoot.endsWith(path.sep) ? staticRoot : `${staticRoot}${path.sep}`);

    let filePath = path.resolve(staticRoot, relativePath);
    if (!isWithinStaticRoot(filePath)) {
      return HttpServerResponse.text("Invalid static file path", { status: 400 });
    }
    if (!path.extname(filePath)) {
      filePath = path.resolve(filePath, "index.html");
      if (!isWithinStaticRoot(filePath)) {
        return HttpServerResponse.text("Invalid static file path", { status: 400 });
      }
    }

    const serveStaticFile = (resolvedPath: string) =>
      serveStaticFileFrom({ root: staticRoot, resolvedPath, request });

    const fileInfo = yield* fileSystem
      .stat(filePath)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (!fileInfo || fileInfo.type !== "File") {
      const fallback = yield* serveStaticFile(path.resolve(staticRoot, "index.html"));
      return fallback ?? HttpServerResponse.text("Not Found", { status: 404 });
    }

    const response = yield* serveStaticFile(filePath);
    return response ?? HttpServerResponse.text("Internal Server Error", { status: 500 });
  }),
);

const FALLBACK_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#6b728080" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" data-fallback="project-favicon"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2Z"/></svg>`;

const FALLBACK_SITE_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="#6b728080" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" data-fallback="site-favicon"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20M12 2a14.5 14.5 0 0 1 0 20M2 12h20"/></svg>`;
