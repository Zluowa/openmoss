import { ServerEventLoopMonitor, unavailableEventLoopStatus } from "./eventLoopMonitor";
import type { ServerRuntimeStatus } from "@moss/contracts";
import http from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Effect, Exit, Layer, Option, Scope } from "effect";
import { HttpRouter } from "effect/unstable/http";
import { createHash } from "node:crypto";
import { threadOutputHref } from "@moss/shared/threadWorkspace";
import {
  DESKTOP_AGENT_RUNTIMES_ROUTE_PATH,
  MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY,
  MOSS_BUNDLED_CODEX_PATH_ENV_KEY,
} from "@moss/shared/codexRuntime";
import {
  ProjectionSnapshotQuery,
  type ProjectionSnapshotQueryShape,
} from "./orchestration/Services/ProjectionSnapshotQuery";
import { fakeProjectionSnapshotQuery } from "./orchestration/testing/fakeProjectionSnapshotQuery";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthError, ServerAuth, type ServerAuthShape } from "./auth/Services/ServerAuth";
import {
  resolveDefaultChatWorkspaceRoot,
  resolveDefaultGroupsWorkspaceRoot,
  resolveDefaultStudioWorkspaceRoot,
  ServerConfig,
  type ServerConfigShape,
} from "./config";
import {
  canvasStaticEffectRouteLayer,
  editorIconEffectRouteLayer,
  isLegacyTokenAuthorized,
  localHtmlPreviewEffectRouteLayer,
  threadOutputEffectRouteLayer,
  makeDesktopAgentRuntimesRouteLayer,
  makeDesktopComputerEmergencyStopRouteLayer,
  makeDesktopShutdownEffectRouteLayer,
  makeHealthEffectRouteLayer,
  projectFaviconEffectRouteLayer,
  staticAndDevEffectRouteLayer,
} from "./http";
import {
  ProjectFaviconResolver,
  type ProjectFaviconResolverShape,
} from "./project/Services/ProjectFaviconResolver";
import { makeProjectFaviconResolver } from "./project/Layers/ProjectFaviconResolver";
import { makeBoundedNodeHttpServer } from "./nodeHttpServer";
import { createLocalPreviewGrant } from "./localImageFiles";
import {
  OrchestrationEngineService,
  type OrchestrationEngineShape,
} from "./orchestration/Services/OrchestrationEngine";
import { ComputerService, type ComputerServiceShape } from "./computer/Services/ComputerService";
import type { ServerReadiness } from "./server/readiness";
import {
  DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH,
  DESKTOP_SHUTDOWN_ROUTE_PATH,
  makeServerShutdownController,
  type ServerShutdownController,
} from "./serverShutdown";

const tempDirs: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeConfig(overrides: Partial<ServerConfigShape> = {}): ServerConfigShape {
  const baseDir = makeTempDir("moss-effect-http-");
  return {
    mode: "web",
    port: 0,
    host: "127.0.0.1",
    cwd: baseDir,
    homeDir: os.homedir(),
    chatWorkspaceRoot: resolveDefaultChatWorkspaceRoot({ homeDir: os.homedir() }),
    studioWorkspaceRoot: resolveDefaultStudioWorkspaceRoot({ homeDir: os.homedir() }),
    groupsWorkspaceRoot: resolveDefaultGroupsWorkspaceRoot({ homeDir: os.homedir() }),
    baseDir,
    keybindingsConfigPath: path.join(baseDir, "keybindings.json"),
    serverRuntimeStatePath: path.join(baseDir, "runtime.json"),
    serverSettingsPath: path.join(baseDir, "settings.json"),
    attachmentsDir: path.join(baseDir, "attachments"),
    sqlitePath: path.join(baseDir, "state.sqlite"),
    staticDir: undefined,
    devUrl: undefined,
    publicUrl: undefined,
    allowInsecureRemote: false,
    noBrowser: true,
    authToken: undefined,
    autoBootstrapProjectFromCwd: false,
    logProviderEvents: false,
    logWebSocketEvents: false,
    ...overrides,
  } as ServerConfigShape;
}

const readiness: ServerReadiness = {
  awaitServerReady: Effect.void,
  markHttpListening: Effect.void,
  markPushBusReady: Effect.void,
  markKeybindingsReady: Effect.void,
  markTerminalSubscriptionsReady: Effect.void,
  markOrchestrationSubscriptionsReady: Effect.void,
  markAccountStartupReady: Effect.void,
  markAccountStartupDegraded: () => Effect.void,
  getSnapshot: Effect.succeed({
    httpListening: true,
    pushBusReady: true,
    keybindingsReady: true,
    terminalSubscriptionsReady: false,
    orchestrationSubscriptionsReady: false,
    accountStartupState: "degraded",
    accountStartupCode: "phone_restore_timeout",
    accountRecoveryRequired: true,
    startupReady: false,
  }),
};

const serverAuth = {
  authenticateHttpRequest: () =>
    Effect.succeed({
      sessionId: "11111111-1111-4111-8111-111111111111" as never,
      subject: "test-owner",
      method: "browser-session-cookie" as const,
      role: "owner" as const,
      credentialSource: "cookie" as const,
    }),
} as unknown as ServerAuthShape;

const rejectingServerAuth = {
  authenticateHttpRequest: () =>
    Effect.fail(new AuthError({ message: "Authentication required.", status: 401 })),
} as unknown as ServerAuthShape;

const unauthenticatedServerAuth = {
  authenticateHttpRequest: () =>
    Effect.fail(new AuthError({ message: "Unauthorized", status: 401 })),
} as unknown as ServerAuthShape;

const projectFaviconResolver: ProjectFaviconResolverShape = {
  resolvePath: () => Effect.succeed(null),
};

const healthyOrchestrationEngine = {
  getProjectionCatchUpStatus: Effect.succeed({
    state: "healthy" as const,
    inFlight: false,
    retryAttempts: 0,
    lastFailure: null,
    highWaterSequence: 0,
    lagByProjector: {},
    missingProjectors: [],
  }),
} as unknown as OrchestrationEngineShape;

type TestedRoute =
  | {
      readonly kind: "health";
      readonly readiness: typeof readiness;
      readonly eventLoop?: ServerRuntimeStatus;
    }
  | { readonly kind: "shutdown"; readonly controller: ServerShutdownController }
  | {
      readonly kind: "emergency-stop";
      readonly computerService?: ComputerServiceShape;
    }
  | { readonly kind: "agent-runtimes" }
  | { readonly kind: "static" }
  | { readonly kind: "canvas" }
  | { readonly kind: "local-html" }
  | {
      readonly kind: "favicon";
      readonly auth?: ServerAuthShape;
      readonly resolver?: ProjectFaviconResolverShape;
    }
  | { readonly kind: "editor-icon" }
  | { readonly kind: "thread-output"; readonly query: ProjectionSnapshotQueryShape };

async function withEffectServer(
  config: ServerConfigShape,
  route: TestedRoute,
  run: (origin: string) => Promise<void>,
  auth: ServerAuthShape = serverAuth,
): Promise<void> {
  const scope = await Effect.runPromise(Scope.make("sequential"));
  let nodeServer: http.Server | null = null;
  try {
    await Effect.runPromise(
      Scope.provide(
        Effect.gen(function* () {
          const makeServer =
            route.kind === "favicon" ? makeBoundedNodeHttpServer : NodeHttpServer.make;
          const httpServer = yield* makeServer(
            () => {
              nodeServer = http.createServer();
              return nodeServer;
            },
            { port: 0, host: "127.0.0.1" },
          );
          if (route.kind === "static") {
            yield* httpServer.serve(yield* HttpRouter.toHttpEffect(staticAndDevEffectRouteLayer));
          } else if (route.kind === "canvas") {
            yield* httpServer.serve(yield* HttpRouter.toHttpEffect(canvasStaticEffectRouteLayer));
          } else if (route.kind === "local-html") {
            yield* httpServer.serve(
              yield* HttpRouter.toHttpEffect(localHtmlPreviewEffectRouteLayer),
            );
          } else if (route.kind === "shutdown") {
            yield* httpServer.serve(
              yield* HttpRouter.toHttpEffect(makeDesktopShutdownEffectRouteLayer(route.controller)),
            );
          } else if (route.kind === "emergency-stop") {
            yield* httpServer.serve(
              yield* HttpRouter.toHttpEffect(makeDesktopComputerEmergencyStopRouteLayer()),
            );
          } else if (route.kind === "agent-runtimes") {
            yield* httpServer.serve(
              yield* HttpRouter.toHttpEffect(makeDesktopAgentRuntimesRouteLayer()),
            );
          } else if (route.kind === "favicon") {
            yield* httpServer.serve(yield* HttpRouter.toHttpEffect(projectFaviconEffectRouteLayer));
          } else if (route.kind === "thread-output") {
            yield* httpServer
              .serve(yield* HttpRouter.toHttpEffect(threadOutputEffectRouteLayer))
              .pipe(Effect.provideService(ProjectionSnapshotQuery, route.query));
          } else if (route.kind === "editor-icon") {
            yield* httpServer.serve(yield* HttpRouter.toHttpEffect(editorIconEffectRouteLayer));
          } else {
            yield* httpServer.serve(
              yield* HttpRouter.toHttpEffect(makeHealthEffectRouteLayer(route.readiness)),
            );
          }
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(ServerConfig, config),
              Layer.succeed(ServerAuth, route.kind === "favicon" ? (route.auth ?? auth) : auth),
              Layer.succeed(
                ProjectFaviconResolver,
                route.kind === "favicon"
                  ? (route.resolver ?? projectFaviconResolver)
                  : projectFaviconResolver,
              ),
              Layer.succeed(OrchestrationEngineService, healthyOrchestrationEngine),
              ...(route.kind === "emergency-stop" && route.computerService
                ? [Layer.succeed(ComputerService, route.computerService)]
                : []),
              ...(route.kind === "health" && route.eventLoop
                ? [Layer.succeed(ServerEventLoopMonitor, { getSnapshot: () => route.eventLoop! })]
                : []),
              // Match the live desktop route stack: it supplies filesystem services,
              // but not the extra HttpPlatform required by HttpServerResponse.file.
              route.kind === "favicon" ? NodeServices.layer : NodeHttpServer.layerHttpServices,
            ),
          ),
        ),
        scope,
      ),
    );
    const address = (nodeServer as http.Server | null)?.address();
    if (!address || typeof address !== "object") throw new Error("Expected server address");
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
  }
}

describe("production Effect HTTP routes", () => {
  it("downloads only the bytes linked in the authenticated chat's own workspace", async () => {
    const homeDir = makeTempDir("moss-chat-download-");
    const chatWorkspaceRoot = path.join(homeDir, "Documents", "Moss");
    const workspaceRoot = path.join(chatWorkspaceRoot, "2026-11-06", "slides");
    mkdirSync(workspaceRoot, { recursive: true });
    const bytes = Buffer.from("PK\x03\x04sample");
    const name = "会议.pptx";
    const file = path.join(workspaceRoot, name);
    writeFileSync(file, bytes);
    const digest = createHash("sha256").update(bytes).digest("hex");
    const href = threadOutputHref("chat-1", name, digest);
    const thread = {
      id: "chat-1",
      projectId: "project-1",
      workingDirectory: null,
      worktreePath: null,
      envMode: "local",
      messages: [{ role: "assistant", text: `[Presentation](${href})` }],
    };
    const query = fakeProjectionSnapshotQuery({
      getThreadDetailForExportById: (id) =>
        Effect.succeed(id === thread.id ? Option.some(thread as never) : Option.none()),
      getProjectShellById: () =>
        Effect.succeed(Option.some({ id: "project-1", kind: "chat", workspaceRoot } as never)),
      getOriginalThreadIdByProjectId: () => Effect.succeed(Option.some("chat-1" as never)),
    });
    const config = makeConfig({ homeDir, chatWorkspaceRoot, authToken: "output-test-private" });
    await withEffectServer(config, { kind: "thread-output", query }, async (origin) => {
      const response = await fetch(origin + href);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Disposition")).toContain(encodeURIComponent(name));
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
      expect((await fetch(origin + threadOutputHref("chat-2", name, digest))).status).toBe(404);
      expect(
        (await fetch(origin + threadOutputHref("chat-1", "../private.pptx", digest))).status,
      ).toBe(404);
      writeFileSync(file, "later bytes");
      expect((await fetch(origin + href)).status).toBe(404);
    });
    await withEffectServer(
      config,
      { kind: "thread-output", query },
      async (origin) => {
        expect((await fetch(origin + href)).status).toBe(401);
      },
      rejectingServerAuth,
    );
  });
  it("serves isolated local HTML and relative web assets using only a scoped grant", async () => {
    const directory = makeTempDir("moss-local-html-");
    mkdirSync(path.join(directory, "assets"));
    const html =
      '<h1>山野咖啡</h1><img src="assets/咖啡.svg"><link rel="stylesheet" href="assets/style.css"><script src="assets/main.js"></script>';
    writeFileSync(path.join(directory, "index.html"), html);
    writeFileSync(
      path.join(directory, "assets", "咖啡.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    );
    writeFileSync(path.join(directory, "assets", "style.css"), "body { color: coral }");
    writeFileSync(path.join(directory, "assets", "main.js"), "document.title = 'Coffee';");
    writeFileSync(path.join(directory, "private.txt"), "private");
    writeFileSync(path.join(directory, ".secret.json"), "{}");
    writeFileSync(path.join(directory, "data.json"), "{}");
    const { grant } = await createLocalPreviewGrant({
      requestedPath: path.join(directory, "index.html"),
    });
    await withEffectServer(
      makeConfig({ authToken: "app-secret-not-for-html" }),
      { kind: "local-html" },
      async (origin) => {
        const base = `${origin}/api/local-html/${grant}/`;
        const response = await fetch(`${base}index.html`);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(html);
        expect(response.headers.get("content-type")).toContain("text/html");
        const csp = response.headers.get("content-security-policy")!;
        const directives = new Map(
          csp.split(";").map((part) => {
            const [name = "", ...values] = part.trim().split(/\s+/u);
            return [name, values] as const;
          }),
        );
        // Opaque origin: scripts may run, but never with Moss's origin.
        expect(directives.get("sandbox")).toEqual(["allow-scripts"]);
        expect(directives.get("default-src")).toEqual(["'none'"]);
        // No network at all: no fetch/XHR/WebSocket/beacon, frames, workers or forms,
        // and every loadable resource is inline/data or inside the grant's own folder.
        for (const name of ["connect-src", "frame-src", "child-src", "worker-src", "form-action"]) {
          expect(directives.get(name)).toEqual(["'none'"]);
        }
        for (const [name, values] of directives) {
          if (name === "sandbox") continue;
          for (const value of values) {
            expect(
              value === base ||
                ["'none'", "'unsafe-inline'", "'unsafe-eval'", "data:", "blob:"].includes(value),
              `${name} ${value}`,
            ).toBe(true);
          }
        }
        expect(csp).not.toContain("https:");
        expect(csp).not.toContain("app-secret-not-for-html");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
        expect(response.headers.get("x-dns-prefetch-control")).toBe("off");
        expect(response.headers.get("access-control-allow-credentials")).toBeNull();
        // Nothing the page receives names where it lives on disk.
        for (const header of response.headers.values()) {
          for (const form of [directory, directory.replaceAll("\\", "/")]) {
            expect(header).not.toContain(form);
          }
        }
        // Scripts and styles need CORS to load into an opaque origin; images, media
        // and pages do not get it, so a script cannot read their contents.
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
        for (const [asset, cors] of [
          ["assets/咖啡.svg", null],
          ["assets/style.css", "*"],
          ["assets/main.js", "*"],
        ] as const) {
          const result = await fetch(new URL(asset, `${base}index.html`));
          expect(result.status).toBe(200);
          expect(result.headers.get("access-control-allow-origin"), asset).toBe(cors);
          expect(result.headers.get("content-security-policy")).toBe(csp);
        }
        for (const denied of [
          "private.txt",
          ".secret.json",
          "data.json",
          "%2e%2e%2fprivate.txt",
          "assets%5cmain.js",
          "index.html%3Asecret",
          "C%3A%5CWindows%5Cwin.ini",
          "C:/Windows/win.ini",
          "%5C%5Cserver%5Cshare%5Cphoto.png",
          "/server/share/photo.png",
          "missing.png",
        ]) {
          const result = await fetch(`${base}${denied}`);
          expect(result.status, denied).toBe(404);
          expect(await result.text()).toBe("Not Found");
        }
        expect((await fetch(`${origin}/api/local-html/unknown/index.html`)).status).toBe(404);
      },
      rejectingServerAuth,
    );
  });

  it("serves Canvas when the configured directory uses forward slashes on Windows", async () => {
    const canvasDir = makeTempDir("moss-effect-canvas-slashes-");
    mkdirSync(path.join(canvasDir, "assets"));
    writeFileSync(path.join(canvasDir, "index.html"), "<main>Canvas path fixture</main>");
    writeFileSync(path.join(canvasDir, "assets", "canvas.js"), "globalThis.canvasPath = true;");
    vi.stubEnv("MOSS_CANVAS_STATIC_DIR", canvasDir.replaceAll("\\", "/"));

    await withEffectServer(makeConfig(), { kind: "canvas" }, async (origin) => {
      for (const route of ["/canvas/", "/canvas/project/demo", "/canvas/assets/canvas.js"]) {
        const response = await fetch(`${origin}${route}`);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain(
          route.endsWith(".js") ? "globalThis.canvasPath" : "Canvas path fixture",
        );
      }
    });
  });

  it("caches Canvas's hashed assets for good and revalidates its pages", async () => {
    const canvasDir = makeTempDir("moss-effect-canvas-cache-");
    mkdirSync(path.join(canvasDir, "assets"));
    writeFileSync(path.join(canvasDir, "index.html"), "<main>Canvas cache fixture</main>");
    writeFileSync(
      path.join(canvasDir, "assets", "editor-Ab12Cd34.js"),
      "globalThis.editor = true;",
    );
    writeFileSync(
      path.join(canvasDir, "assets", "editor-Ab12Cd34.js.gz"),
      zlib.gzipSync("globalThis.editor = true;"),
    );
    vi.stubEnv("MOSS_CANVAS_STATIC_DIR", canvasDir);

    await withEffectServer(makeConfig(), { kind: "canvas" }, async (origin) => {
      const asset = await fetch(`${origin}/canvas/assets/editor-Ab12Cd34.js`);
      expect(asset.status).toBe(200);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      const assetTag = asset.headers.get("etag");
      expect(assetTag).toMatch(/^W\//u);
      // The app's static serving: a precompressed copy when accepted, and the CORS Vary kept
      // beside the encoding Vary.
      expect(asset.headers.get("content-encoding")).toBe("gzip");
      expect(asset.headers.get("vary")).toBe("Accept-Encoding, Origin");
      expect(asset.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await asset.text()).toBe("globalThis.editor = true;");
      // A sidecar is never served by its own name.
      expect((await fetch(`${origin}/canvas/assets/editor-Ab12Cd34.js.gz`)).status).toBe(404);

      const page = await fetch(`${origin}/canvas/`);
      expect(page.headers.get("cache-control")).toBe("no-cache");
      const pageTag = page.headers.get("etag")!;
      await page.text();
      const revalidated = await fetch(`${origin}/canvas/`, {
        headers: { "If-None-Match": pageTag },
      });
      expect(revalidated.status).toBe(304);
      expect(await revalidated.text()).toBe("");

      // A missing hashed asset is a 404, never the app shell cached as a script.
      const missing = await fetch(`${origin}/canvas/assets/gone-Zz99.js`);
      expect(missing.status).toBe(404);
      expect(await missing.text()).not.toContain("Canvas cache fixture");
      // Client-side Canvas routes still get the shell.
      expect(await (await fetch(`${origin}/canvas/project/demo`)).text()).toContain(
        "Canvas cache fixture",
      );
    });
  });

  it("serves the real Page editor entry separately from the Canvas app shell", async () => {
    const canvasDir = makeTempDir("moss-effect-page-editor-");
    mkdirSync(path.join(canvasDir, "assets"));
    writeFileSync(path.join(canvasDir, "index.html"), "<main>Canvas app shell</main>");
    writeFileSync(
      path.join(canvasDir, "page-editor.html"),
      '<div id="page-editor"></div><script type="module" src="./assets/page-editor.js"></script>',
    );
    writeFileSync(
      path.join(canvasDir, "assets", "page-editor.js"),
      "globalThis.pageEditor = true;",
    );
    vi.stubEnv("MOSS_CANVAS_STATIC_DIR", canvasDir);
    await withEffectServer(makeConfig({ mode: "desktop" }), { kind: "canvas" }, async (origin) => {
      const editor = await fetch(
        `${origin}/canvas/page-editor.html?sessionNonce=parent-owned&moss_parent_origin=moss%3A%2F%2Fapp`,
        { headers: { Origin: "moss://app" } },
      );
      expect(editor.status).toBe(200);
      expect(editor.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(editor.headers.get("access-control-allow-origin")).toBe("moss://app");
      const html = await editor.text();
      expect(html).toContain('id="page-editor"');
      expect(html).not.toContain("Canvas app shell");
      const script = await fetch(
        new URL("./assets/page-editor.js", `${origin}/canvas/page-editor.html`),
      );
      expect(script.status).toBe(200);
      expect(await script.text()).toBe("globalThis.pageEditor = true;");
    });
  });

  it("allows the packaged desktop parent to check Canvas readiness without granting other origins", async () => {
    const canvasDir = makeTempDir("moss-effect-canvas-");
    mkdirSync(path.join(canvasDir, "assets"));
    writeFileSync(path.join(canvasDir, "index.html"), "<main>Complete Canvas</main>");
    writeFileSync(path.join(canvasDir, "assets", "canvas.js"), "globalThis.canvas = true;");
    vi.stubEnv("MOSS_CANVAS_STATIC_DIR", canvasDir);
    await withEffectServer(makeConfig({ mode: "desktop" }), { kind: "canvas" }, async (origin) => {
      for (const route of [
        "/canvas/?moss_host=1",
        "/canvas/project/fixture",
        "/canvas/assets/canvas.js",
      ]) {
        const response = await fetch(`${origin}${route}`, { headers: { Origin: "moss://app" } });
        expect(response.status).toBe(200);
        expect(response.headers.get("access-control-allow-origin")).toBe("moss://app");
        expect(response.headers.get("vary")).toBe("Accept-Encoding, Origin");
        expect(await response.text()).toContain(
          route.endsWith(".js") ? "globalThis.canvas" : "Complete Canvas",
        );
      }
      const untrusted = await fetch(`${origin}/canvas/`, {
        headers: { Origin: "https://untrusted.example" },
      });
      expect(untrusted.headers.get("access-control-allow-origin")).toBeNull();
      const absent = await fetch(`${origin}/canvas/`);
      expect(absent.headers.get("access-control-allow-origin")).toBeNull();
    });
  });

  it("preserves the loopback-only startup-token policy", () => {
    const loopback = makeConfig({ authToken: "desktop-secret" });
    expect(
      isLegacyTokenAuthorized({
        config: loopback,
        url: new URL("http://127.0.0.1/attachments/id?token=desktop-secret"),
      }),
    ).toBe(true);
    expect(
      isLegacyTokenAuthorized({
        config: { ...loopback, host: "0.0.0.0", allowInsecureRemote: true },
        url: new URL("http://192.168.1.50/attachments/id?token=desktop-secret"),
      }),
    ).toBe(false);
    expect(
      isLegacyTokenAuthorized({
        config: { ...loopback, publicUrl: new URL("https://moss.example.test/") },
        url: new URL("http://127.0.0.1/attachments/id?token=desktop-secret"),
      }),
    ).toBe(false);
  });

  it("serves readiness through the deployed health route", async () => {
    await withEffectServer(makeConfig(), { kind: "health", readiness }, async (origin) => {
      const response = await fetch(`${origin}/health`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        readonly projection: Record<string, unknown>;
      };
      expect(body).toMatchObject({
        status: "ok",
        startupReady: false,
        accountStartupState: "degraded",
        accountStartupCode: "phone_restore_timeout",
        accountRecoveryRequired: true,
        pushBusReady: true,
        projection: { state: "healthy", hasFailure: false },
        eventLoop: { available: false, sampleCount: 0, lastStall: null },
      });
      // /health is unauthenticated: failure detail (which can embed raw event
      // payloads via pretty-printed decode causes) must never cross this route.
      expect(body.projection).not.toHaveProperty("lastFailure");
    });
  });

  it("accepts and idempotently replays the dedicated desktop shutdown request", async () => {
    const shutdownToken = "a".repeat(64);
    const controller = await Effect.runPromise(makeServerShutdownController());
    await withEffectServer(
      makeConfig({
        mode: "desktop",
        desktopShutdownToken: shutdownToken,
        authToken: "browser-token",
      }),
      { kind: "shutdown", controller },
      async (origin) => {
        for (let requestIndex = 0; requestIndex < 2; requestIndex += 1) {
          const response = await fetch(`${origin}${DESKTOP_SHUTDOWN_ROUTE_PATH}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${shutdownToken}` },
          });
          expect(response.status).toBe(202);
          await expect(response.json()).resolves.toEqual({ accepted: true });
        }
      },
    );

    await Effect.runPromise(controller.stopSignal);
    await expect(Effect.runPromise(controller.requestStop)).resolves.toBe(false);
  });

  it("rejects browser authority, query, cookie, missing, malformed, and wrong tokens", async () => {
    const shutdownToken = "a".repeat(64);
    const controller = await Effect.runPromise(makeServerShutdownController());
    await withEffectServer(
      makeConfig({
        mode: "desktop",
        desktopShutdownToken: shutdownToken,
        authToken: "browser-token",
      }),
      { kind: "shutdown", controller },
      async (origin) => {
        const requests: ReadonlyArray<RequestInit | undefined> = [
          undefined,
          { method: "POST", headers: { Authorization: `Bearer ${"b".repeat(64)}` } },
          { method: "POST", headers: { Authorization: "Basic browser-token" } },
          { method: "POST", headers: { Authorization: "Bearer browser-token" } },
          { method: "POST", headers: { Cookie: "moss_session=browser-session" } },
        ];

        for (const request of requests) {
          const requestOptions = request ? { method: "POST", ...request } : { method: "POST" };
          const response = await fetch(
            `${origin}${DESKTOP_SHUTDOWN_ROUTE_PATH}?token=${shutdownToken}`,
            requestOptions,
          );
          expect(response.status).toBe(401);
          expect(response.headers.get("www-authenticate")).toContain("Bearer");
        }
      },
    );

    await expect(Effect.runPromise(controller.requestStop)).resolves.toBe(true);
  });

  it("keeps the route unavailable outside a private desktop loopback deployment", async () => {
    const shutdownToken = "a".repeat(64);
    const unsafeConfigs: ReadonlyArray<Partial<ServerConfigShape>> = [
      { mode: "web" },
      { mode: "desktop", host: "0.0.0.0", allowInsecureRemote: true },
      { mode: "desktop", host: "192.168.1.50", allowInsecureRemote: true },
      { mode: "desktop", publicUrl: new URL("https://moss.example.test/") },
      { mode: "desktop", desktopShutdownToken: undefined },
    ];

    for (const overrides of unsafeConfigs) {
      const controller = await Effect.runPromise(makeServerShutdownController());
      await withEffectServer(
        makeConfig({ desktopShutdownToken: shutdownToken, ...overrides }),
        { kind: "shutdown", controller },
        async (origin) => {
          const response = await fetch(`${origin}${DESKTOP_SHUTDOWN_ROUTE_PATH}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${shutdownToken}` },
          });
          expect(response.status).toBe(404);
        },
      );
      await expect(Effect.runPromise(controller.requestStop)).resolves.toBe(true);
    }
  });

  it("does not register GET or OPTIONS shutdown handlers", async () => {
    const shutdownToken = "a".repeat(64);
    const controller = await Effect.runPromise(makeServerShutdownController());
    await withEffectServer(
      makeConfig({ mode: "desktop", desktopShutdownToken: shutdownToken }),
      { kind: "shutdown", controller },
      async (origin) => {
        for (const method of ["GET", "OPTIONS"]) {
          const response = await fetch(`${origin}${DESKTOP_SHUTDOWN_ROUTE_PATH}`, { method });
          expect(response.status).toBe(404);
        }
      },
    );
  });

  it("relays an authenticated desktop emergency stop into the computer manager", async () => {
    const shutdownToken = "a".repeat(64);
    let stopCalls = 0;
    const computerService = {
      supported: true,
      availability: { kind: "available" as const },
      manager: {
        emergencyStopInput: async () => {
          stopCalls += 1;
        },
      },
    } as unknown as ComputerServiceShape;
    await withEffectServer(
      makeConfig({
        mode: "desktop",
        desktopShutdownToken: shutdownToken,
        authToken: "browser-token",
      }),
      { kind: "emergency-stop", computerService },
      async (origin) => {
        // Repeated presses stay idempotent: each relay re-confirms the stop.
        for (let requestIndex = 0; requestIndex < 2; requestIndex += 1) {
          const response = await fetch(`${origin}${DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${shutdownToken}` },
          });
          expect(response.status).toBe(202);
          await expect(response.json()).resolves.toEqual({ accepted: true });
        }
        expect(stopCalls).toBe(2);
      },
    );
  });

  it("lets the desktop point the server at an agent runtime it finished downloading", async () => {
    const shutdownToken = "c".repeat(64);
    const folder = mkdtempSync(path.join(os.tmpdir(), "moss agent runtime 运行-"));
    const codex = path.join(folder, "codex.exe");
    writeFileSync(codex, "MZ");
    vi.stubEnv(MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY, "codex,claude");
    vi.stubEnv(MOSS_BUNDLED_CODEX_PATH_ENV_KEY, "");
    try {
      await withEffectServer(
        makeConfig({
          mode: "desktop",
          desktopShutdownToken: shutdownToken,
          authToken: "browser-token",
        }),
        { kind: "agent-runtimes" },
        async (origin) => {
          for (const authorization of [
            undefined,
            "Bearer browser-token",
            `Bearer ${"d".repeat(64)}`,
          ]) {
            const refused = await fetch(`${origin}${DESKTOP_AGENT_RUNTIMES_ROUTE_PATH}`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(authorization ? { Authorization: authorization } : {}),
              },
              body: JSON.stringify({ ready: [{ name: "codex", executablePath: codex }] }),
            });
            expect(refused.status).toBe(401);
          }
          expect(process.env[MOSS_BUNDLED_CODEX_PATH_ENV_KEY]).toBe("");

          const bad = await fetch(`${origin}${DESKTOP_AGENT_RUNTIMES_ROUTE_PATH}`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${shutdownToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ ready: [{ name: "opencode", executablePath: codex }] }),
          });
          expect(bad.status).toBe(400);

          const response = await fetch(`${origin}${DESKTOP_AGENT_RUNTIMES_ROUTE_PATH}`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${shutdownToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ ready: [{ name: "codex", executablePath: codex }] }),
          });
          expect(response.status).toBe(202);
          await expect(response.json()).resolves.toEqual({ applied: ["codex"] });
          expect(process.env[MOSS_BUNDLED_CODEX_PATH_ENV_KEY]).toBe(codex);
          expect(process.env[MOSS_AGENT_RUNTIMES_PENDING_ENV_KEY]).toBe("claude");
        },
      );
    } finally {
      vi.unstubAllEnvs();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("refuses the emergency-stop route to browser authority and wrong tokens", async () => {
    const shutdownToken = "a".repeat(64);
    let stopCalls = 0;
    const computerService = {
      supported: true,
      availability: { kind: "available" as const },
      manager: {
        emergencyStopInput: async () => {
          stopCalls += 1;
        },
      },
    } as unknown as ComputerServiceShape;
    await withEffectServer(
      makeConfig({
        mode: "desktop",
        desktopShutdownToken: shutdownToken,
        authToken: "browser-token",
      }),
      { kind: "emergency-stop", computerService },
      async (origin) => {
        for (const request of [
          { method: "POST" },
          { method: "POST", headers: { Authorization: `Bearer ${"b".repeat(64)}` } },
          { method: "POST", headers: { Authorization: "Bearer browser-token" } },
        ]) {
          const response = await fetch(
            `${origin}${DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH}?token=${shutdownToken}`,
            request,
          );
          expect(response.status).toBe(401);
        }
        expect(stopCalls).toBe(0);
      },
    );
  });

  it("keeps the emergency-stop route unavailable outside a private desktop deployment", async () => {
    const shutdownToken = "a".repeat(64);
    const computerService = {
      supported: true,
      availability: { kind: "available" as const },
      manager: { emergencyStopInput: async () => undefined },
    } as unknown as ComputerServiceShape;
    for (const overrides of [
      { mode: "web" as const },
      { mode: "desktop" as const, host: "0.0.0.0", allowInsecureRemote: true },
      { mode: "desktop" as const, publicUrl: new URL("https://moss.example.test/") },
      { mode: "desktop" as const, desktopShutdownToken: undefined },
    ]) {
      await withEffectServer(
        makeConfig({ desktopShutdownToken: shutdownToken, ...overrides }),
        { kind: "emergency-stop", computerService },
        async (origin) => {
          const response = await fetch(`${origin}${DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${shutdownToken}` },
          });
          expect(response.status).toBe(404);
        },
      );
    }
  });

  it("answers 404 when no computer service exists to stop", async () => {
    const shutdownToken = "a".repeat(64);
    await withEffectServer(
      makeConfig({ mode: "desktop", desktopShutdownToken: shutdownToken }),
      { kind: "emergency-stop" },
      async (origin) => {
        const response = await fetch(`${origin}${DESKTOP_COMPUTER_EMERGENCY_STOP_ROUTE_PATH}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${shutdownToken}` },
        });
        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toEqual({ accepted: false });
      },
    );
  });

  it("preserves dev redirect, static file, and SPA fallback behavior", async () => {
    await withEffectServer(
      makeConfig({ devUrl: new URL("http://localhost:5173/") }),
      { kind: "static" },
      async (origin) => {
        // The same path on the dev server, never its bare root.
        const response = await fetch(`${origin}/chat`, { redirect: "manual" });
        expect(response.status).toBe(302);
        expect(response.headers.get("location")).toBe("http://localhost:5173/chat");

        const withQuery = await fetch(`${origin}/settings?section=plugins&tab=apps`, {
          redirect: "manual",
        });
        expect(withQuery.status).toBe(302);
        expect(withQuery.headers.get("location")).toBe(
          "http://localhost:5173/settings?section=plugins&tab=apps",
        );

        const offOrigin = await fetch(`${origin}//evil.example/x`, { redirect: "manual" });
        expect(offOrigin.status).toBe(302);
        expect(new URL(offOrigin.headers.get("location")!).origin).toBe("http://localhost:5173");

        // The page editor's icon masks are served from this origin in dev.
        const icon = await fetch(`${origin}/central-icons-fill/3d-box-top.svg`, {
          redirect: "manual",
        });
        expect(icon.status).toBe(200);
        expect(icon.headers.get("content-type")).toContain("image/svg+xml");
        await expect(icon.text()).resolves.toContain("<svg");

        const missingIcon = await fetch(`${origin}/central-icons-fill/no-such-icon.svg`, {
          redirect: "manual",
        });
        expect(missingIcon.status).toBe(302);
        expect(missingIcon.headers.get("location")).toBe(
          "http://localhost:5173/central-icons-fill/no-such-icon.svg",
        );
      },
    );

    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
    writeFileSync(path.join(staticDir, "assets", "app.js"), "globalThis.moss = true;");
    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      const asset = await fetch(`${origin}/assets/app.js`);
      expect(asset.status).toBe(200);
      await expect(asset.text()).resolves.toContain("globalThis.moss");

      const fallback = await fetch(`${origin}/chat/thread-id`);
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get("content-type")).toContain("text/html");
      await expect(fallback.text()).resolves.toContain("Moss shell");
    });
  });

  it("serves precompressed sidecars by Accept-Encoding with identity fallback", async () => {
    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    const source = "globalThis.moss = true;".repeat(64);
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js"), source);
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js.gz"), zlib.gzipSync(source));
    writeFileSync(
      path.join(staticDir, "assets", "app-abc123.js.br"),
      zlib.brotliCompressSync(source),
    );
    writeFileSync(path.join(staticDir, "assets", "plain-def456.js"), source);

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      const brotli = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "gzip, br" },
      });
      expect(brotli.status).toBe(200);
      expect(brotli.headers.get("content-encoding")).toBe("br");
      expect(brotli.headers.get("content-type")).toContain("javascript");
      expect(brotli.headers.get("vary")).toBe("Accept-Encoding");
      await expect(brotli.text()).resolves.toBe(source);

      const gzipOnly = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "gzip, br;q=0" },
      });
      expect(gzipOnly.headers.get("content-encoding")).toBe("gzip");
      await expect(gzipOnly.text()).resolves.toBe(source);

      const identity = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "identity" },
      });
      expect(identity.headers.get("content-encoding")).toBeNull();
      expect(identity.headers.get("vary")).toBe("Accept-Encoding");
      await expect(identity.text()).resolves.toBe(source);

      // No sidecar on disk: fall back to identity even when compression is accepted.
      const noSidecar = await fetch(`${origin}/assets/plain-def456.js`, {
        headers: { "accept-encoding": "gzip, br" },
      });
      expect(noSidecar.status).toBe(200);
      expect(noSidecar.headers.get("content-encoding")).toBeNull();
      await expect(noSidecar.text()).resolves.toBe(source);

      // A specific q=0 exclusion outranks the wildcard.
      const excludedBrotli = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "br;q=0, *" },
      });
      expect(excludedBrotli.headers.get("content-encoding")).toBe("gzip");
      await expect(excludedBrotli.text()).resolves.toBe(source);

      // Sidecars are a negotiation detail, not addressable resources.
      for (const direct of ["/assets/app-abc123.js.br", "/assets/app-abc123.js.gz"]) {
        const response = await fetch(`${origin}${direct}`);
        expect(response.status, direct).toBe(404);
      }
    });
  });

  it.runIf(process.platform !== "win32")(
    "refuses symlinks that escape the static root",
    async () => {
      const parentDir = makeTempDir("moss-effect-static-");
      const staticDir = path.join(parentDir, "static");
      mkdirSync(path.join(staticDir, "assets"), { recursive: true });
      writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
      const secretPath = path.join(parentDir, "secret.js");
      writeFileSync(secretPath, "outside root");
      writeFileSync(`${secretPath}.gz`, zlib.gzipSync("outside root"));
      // Lexically inside the root, physically outside it — the guard must
      // canonicalize before opening rather than trusting the prefix.
      symlinkSync(secretPath, path.join(staticDir, "assets", "leak.js"));
      symlinkSync(`${secretPath}.gz`, path.join(staticDir, "assets", "leak-sidecar.js.gz"));
      writeFileSync(path.join(staticDir, "assets", "leak-sidecar.js"), "inside root");

      await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
        // The escaping source is refused outright — the containment check runs
        // before any read, so the link target's bytes never reach the response.
        const escaped = await fetch(`${origin}/assets/leak.js`);
        const escapedBody = await escaped.text();
        expect(escaped.status).toBe(500);
        expect(escapedBody).not.toContain("outside root");

        // A sidecar that escapes is skipped; the in-root source is still served.
        const sidecarEscape = await fetch(`${origin}/assets/leak-sidecar.js`, {
          headers: { "accept-encoding": "gzip" },
        });
        expect(sidecarEscape.headers.get("content-encoding")).toBeNull();
        await expect(sidecarEscape.text()).resolves.toBe("inside root");
      });
    },
  );

  it.runIf(process.platform === "win32")(
    "refuses readable junction descendants outside the static root and a junction in a sidecar slot",
    async () => {
      const parentDir = makeTempDir("moss-effect-static-junction-");
      const staticDir = path.join(parentDir, "static");
      const assetsDir = path.join(staticDir, "assets");
      const outsideDir = path.join(parentDir, "outside");
      mkdirSync(assetsDir, { recursive: true });
      mkdirSync(outsideDir);
      writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
      writeFileSync(path.join(outsideDir, "secret.js"), "outside root");
      const compressed = zlib.gzipSync("outside root");
      writeFileSync(path.join(outsideDir, "secret.js.gz"), compressed);
      symlinkSync(outsideDir, path.join(assetsDir, "leaked"), "junction");
      symlinkSync(outsideDir, path.join(assetsDir, "leak-sidecar.js.gz"), "junction");
      writeFileSync(path.join(assetsDir, "leak-sidecar.js"), "inside root");

      // These are readable actual target files through native directory aliases.
      expect(readFileSync(path.join(assetsDir, "leaked", "secret.js"), "utf8")).toBe(
        "outside root",
      );
      expect(readFileSync(path.join(assetsDir, "leak-sidecar.js.gz", "secret.js.gz"))).toEqual(
        compressed,
      );
      await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
        const escaped = await fetch(`${origin}/assets/leaked/secret.js`);
        expect(escaped.status).toBe(500);
        expect(await escaped.text()).not.toContain("outside root");
        const sidecar = await fetch(`${origin}/assets/leak-sidecar.js`, {
          headers: { "accept-encoding": "gzip" },
        });
        expect(sidecar.status).toBe(200);
        expect(sidecar.headers.get("content-encoding")).toBeNull();
        expect(await sidecar.text()).toBe("inside root");
      });
    },
  );

  it("keeps serving a preferred sidecar after a lower-ranked body was cached", async () => {
    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    const source = "globalThis.moss = true;".repeat(64);
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js"), source);
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js.gz"), zlib.gzipSync(source));
    writeFileSync(
      path.join(staticDir, "assets", "app-abc123.js.br"),
      zlib.brotliCompressSync(source),
    );
    writeFileSync(path.join(staticDir, "assets", "plain-def456.js"), source);

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      // A client without compression caches the identity body first.
      const identity = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "identity" },
      });
      expect(identity.headers.get("content-encoding")).toBeNull();
      await identity.arrayBuffer();

      // Later clients still get their best encoding, cold and from the cache.
      for (const attempt of ["cold", "cached"]) {
        const brotli = await fetch(`${origin}/assets/app-abc123.js`, {
          headers: { "accept-encoding": "gzip, br" },
        });
        expect(brotli.headers.get("content-encoding"), attempt).toBe("br");
        await expect(brotli.text()).resolves.toBe(source);
      }
      const gzipOnly = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "gzip" },
      });
      expect(gzipOnly.headers.get("content-encoding")).toBe("gzip");
      await gzipOnly.arrayBuffer();

      // Sidecars known to be absent do not block the cached identity body.
      for (const attempt of ["cold", "cached"]) {
        const noSidecar = await fetch(`${origin}/assets/plain-def456.js`, {
          headers: { "accept-encoding": "gzip, br" },
        });
        expect(noSidecar.status, attempt).toBe(200);
        expect(noSidecar.headers.get("content-encoding"), attempt).toBeNull();
        await expect(noSidecar.text()).resolves.toBe(source);
      }
    });
  });

  it("serves the current build when a symlinked static root appears or changes", async () => {
    const parentDir = makeTempDir("moss-effect-static-");
    const realDir = path.join(parentDir, "build");
    const staticDir = path.join(parentDir, "current");
    const linkType = process.platform === "win32" ? "junction" : "dir";
    // Dangling until the build lands: the root cannot be canonicalized yet.
    symlinkSync(realDir, staticDir, linkType);

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      const early = await fetch(`${origin}/assets/app-abc123.js`);
      expect(early.status).toBe(404);
      await early.arrayBuffer();

      mkdirSync(path.join(realDir, "assets"), { recursive: true });
      writeFileSync(path.join(realDir, "index.html"), "<main>Moss shell</main>");
      writeFileSync(path.join(realDir, "assets", "app-abc123.js"), "globalThis.moss = true;");

      const asset = await fetch(`${origin}/assets/app-abc123.js`);
      expect(asset.status).toBe(200);
      await expect(asset.text()).resolves.toContain("globalThis.moss");
      const shell = await fetch(`${origin}/`);
      expect(shell.status).toBe(200);
      await expect(shell.text()).resolves.toContain("Moss shell");

      const nextBuild = path.join(parentDir, "next-build");
      mkdirSync(path.join(nextBuild, "assets"), { recursive: true });
      writeFileSync(path.join(nextBuild, "assets", "app-abc123.js"), "globalThis.newBuild = true;");
      rmSync(staticDir, { recursive: true, force: true });
      symlinkSync(nextBuild, staticDir, linkType);

      const updatedAsset = await fetch(`${origin}/assets/app-abc123.js`);
      expect(updatedAsset.status).toBe(200);
      await expect(updatedAsset.text()).resolves.toBe("globalThis.newBuild = true;");
    });
  });

  it("returns 406 when no acceptable encoding exists and identity is excluded", async () => {
    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    const source = "globalThis.moss = true;".repeat(64);
    writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
    writeFileSync(path.join(staticDir, "assets", "plain-def456.js"), source);

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      // No sidecars on disk and identity refused: nothing is servable.
      const refused = await fetch(`${origin}/assets/plain-def456.js`, {
        headers: { "accept-encoding": "identity;q=0" },
      });
      expect(refused.status).toBe(406);
      expect(refused.headers.get("vary")).toBe("Accept-Encoding");

      // Same exclusion, but a sidecar the client accepts exists → 200.
      writeFileSync(path.join(staticDir, "assets", "plain-def456.js.gz"), zlib.gzipSync(source));
      const served = await fetch(`${origin}/assets/plain-def456.js`, {
        headers: { "accept-encoding": "gzip, identity;q=0" },
      });
      expect(served.status).toBe(200);
      expect(served.headers.get("content-encoding")).toBe("gzip");
    });
  });

  it("revalidates with ETags and answers matching conditionals with 304", async () => {
    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    const source = "globalThis.moss = true;".repeat(64);
    writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js"), source);
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js.gz"), zlib.gzipSync(source));

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      const first = await fetch(`${origin}/`);
      const etag = first.headers.get("etag");
      expect(etag).toMatch(/^W\//);

      const revalidated = await fetch(`${origin}/`, {
        headers: { "if-none-match": etag! },
      });
      expect(revalidated.status).toBe(304);
      await expect(revalidated.text()).resolves.toBe("");

      // Validators must differ per served encoding: the gzip variant's ETag
      // cannot satisfy an identity conditional and vice versa.
      const gzipResponse = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "gzip" },
      });
      const gzipEtag = gzipResponse.headers.get("etag");
      const identityResponse = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "identity" },
      });
      expect(gzipEtag).not.toBeNull();
      expect(identityResponse.headers.get("etag")).not.toBe(gzipEtag);

      const gzipRevalidated = await fetch(`${origin}/assets/app-abc123.js`, {
        headers: { "accept-encoding": "gzip", "if-none-match": gzipEtag! },
      });
      expect(gzipRevalidated.status).toBe(304);
    });
  });

  it("marks hashed assets immutable and keeps index.html revalidating", async () => {
    const staticDir = makeTempDir("moss-effect-static-");
    mkdirSync(path.join(staticDir, "assets"), { recursive: true });
    writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
    writeFileSync(path.join(staticDir, "assets", "app-abc123.js"), "globalThis.moss = true;");

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      const asset = await fetch(`${origin}/assets/app-abc123.js`);
      expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

      const index = await fetch(`${origin}/`);
      expect(index.headers.get("cache-control")).toBe("no-cache");
      expect(index.headers.get("content-type")).toContain("text/html");

      const spaFallback = await fetch(`${origin}/chat/thread-id`);
      expect(spaFallback.headers.get("cache-control")).toBe("no-cache");
    });
  });

  it("rejects traversal attempts including sidecar-shaped paths", async () => {
    const parentDir = makeTempDir("moss-effect-static-");
    const staticDir = path.join(parentDir, "static");
    mkdirSync(staticDir, { recursive: true });
    writeFileSync(path.join(staticDir, "index.html"), "<main>Moss shell</main>");
    writeFileSync(path.join(parentDir, "secret.js"), "outside root");
    writeFileSync(path.join(parentDir, "secret.js.gz"), zlib.gzipSync("outside root"));
    writeFileSync(path.join(parentDir, "secret.js.br"), zlib.brotliCompressSync("outside root"));

    // fetch() normalizes dot segments away client-side; send the raw request
    // path so the server's own guard is what gets exercised.
    const rawRequest = (origin: string, rawPath: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const { hostname, port } = new URL(origin);
        const request = http.request(
          { hostname, port, path: rawPath, headers: { "accept-encoding": "gzip, br" } },
          (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.on("end", () =>
              resolve({
                status: response.statusCode ?? 0,
                body: Buffer.concat(chunks).toString("latin1"),
              }),
            );
          },
        );
        request.on("error", reject);
        request.end();
      });

    await withEffectServer(makeConfig({ staticDir }), { kind: "static" }, async (origin) => {
      // Dot segments are stripped by URL parsing before the path guard runs,
      // and percent-encoded separators stay literal filename characters — both
      // must resolve inside the root (shell fallback) or be rejected outright,
      // never reach the sibling secret or its sidecars.
      // Sidecar-shaped request paths 404 outright (they are never addressable),
      // which also removes them as a traversal target.
      for (const traversal of [
        "/../secret.js",
        "/../secret.js.gz",
        "/../secret.js.br",
        "/assets/../../secret.js.gz",
        "/..%2Fsecret.js.gz",
        "/assets/..%2f..%2fsecret.js.br",
        "/%2e%2e/secret.js.br",
      ]) {
        const response = await rawRequest(origin, traversal);
        expect([200, 400, 404], traversal).toContain(response.status);
        expect(response.body, traversal).not.toContain("outside root");
        if (response.status === 200) {
          expect(response.body, traversal).toContain("Moss shell");
        }
      }
    });
  });

  it("uses the deployed favicon and editor-icon routes before static fallback", async () => {
    await withEffectServer(makeConfig(), { kind: "favicon" }, async (origin) => {
      const fallback = await fetch(`${origin}/api/project-favicon?cwd=/missing`);
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get("content-type")).toContain("image/svg+xml");

      const noFallback = await fetch(`${origin}/api/project-favicon?cwd=/missing&fallback=none`);
      expect(noFallback.status).toBe(204);
    });

    await withEffectServer(makeConfig(), { kind: "editor-icon" }, async (origin) => {
      const response = await fetch(`${origin}/api/editor-icon`);
      expect(response.status).toBe(400);
      await expect(response.text()).resolves.toBe("Missing id parameter");
    });
  });

  it("uses the loopback startup-token policy for project favicon image requests", async () => {
    await withEffectServer(
      makeConfig(),
      { kind: "favicon" },
      async (origin) => {
        const response = await fetch(`${origin}/api/project-favicon?cwd=/missing&fallback=none`);
        expect(response.status).toBe(204);
      },
      rejectingServerAuth,
    );

    await withEffectServer(
      makeConfig({ authToken: "desktop-secret" }),
      { kind: "favicon" },
      async (origin) => {
        const unauthorized = await fetch(
          `${origin}/api/project-favicon?cwd=/missing&fallback=none`,
        );
        expect(unauthorized.status).toBe(401);

        const authorized = await fetch(
          `${origin}/api/project-favicon?cwd=/missing&fallback=none&token=desktop-secret`,
        );
        expect(authorized.status).toBe(204);
      },
      rejectingServerAuth,
    );
  });

  it("serves a project logo with the desktop startup token without a browser session", async () => {
    const projectCwd = makeTempDir("moss-effect-favicon-");
    const faviconPath = path.join(projectCwd, "apps", "web", "public", "favicon.svg");
    mkdirSync(path.dirname(faviconPath), { recursive: true });
    const logo =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0H16V16H0Z"/></svg>';
    writeFileSync(faviconPath, logo);
    const resolver = await Effect.runPromise(
      makeProjectFaviconResolver.pipe(Effect.provide(NodeServices.layer)),
    );

    await withEffectServer(
      makeConfig({ mode: "desktop", authToken: "desktop-secret" }),
      { kind: "favicon", auth: unauthenticatedServerAuth, resolver },
      async (origin) => {
        const response = await fetch(
          `${origin}/api/project-favicon?cwd=${encodeURIComponent(projectCwd)}&fallback=none&token=desktop-secret`,
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain("image/svg+xml");
        await expect(response.text()).resolves.toBe(logo);

        for (const token of ["", "wrong-secret"]) {
          const rejected = await fetch(
            `${origin}/api/project-favicon?cwd=/project&fallback=none&token=${token}`,
          );
          expect(rejected.status).toBe(401);
        }
      },
    );
  });

  // Not on Windows: symlinks need rights a normal Windows user lacks.
  it
    .skipIf(process.platform === "win32")
    .each(["html declaration", "icon symlink", "declaration symlink", "app symlink"])(
    "does not serve unsafe project logo content: %s",
    async (scenario) => {
      const projectCwd = makeTempDir("moss-effect-favicon-boundary-");
      const outsideCwd = makeTempDir("moss-effect-favicon-outside-");
      const marker = "outside project marker";
      if (scenario === "html declaration") {
        writeFileSync(
          path.join(projectCwd, "index.html"),
          '<link rel="icon" href="/payload.html">',
        );
        writeFileSync(path.join(projectCwd, "payload.html"), "<!doctype html><p>inert html</p>");
      } else if (scenario === "icon symlink") {
        const outsideIcon = path.join(outsideCwd, "favicon.svg");
        writeFileSync(outsideIcon, marker);
        symlinkSync(outsideIcon, path.join(projectCwd, "favicon.svg"));
      } else if (scenario === "declaration symlink") {
        const outsideSource = path.join(outsideCwd, "index.html");
        writeFileSync(outsideSource, '<link rel="icon" href="/logo.svg">');
        writeFileSync(path.join(projectCwd, "logo.svg"), "<svg>inert logo</svg>");
        symlinkSync(outsideSource, path.join(projectCwd, "index.html"));
      } else {
        mkdirSync(path.join(outsideCwd, "public"));
        writeFileSync(path.join(outsideCwd, "public", "favicon.svg"), marker);
        symlinkSync(outsideCwd, path.join(projectCwd, "dashboard"), "dir");
      }
      const resolver = await Effect.runPromise(
        makeProjectFaviconResolver.pipe(Effect.provide(NodeServices.layer)),
      );
      await withEffectServer(makeConfig(), { kind: "favicon", resolver }, async (origin) => {
        const response = await fetch(
          `${origin}/api/project-favicon?cwd=${encodeURIComponent(projectCwd)}&fallback=none`,
        );
        expect(response.status).toBe(204);
        await expect(response.text()).resolves.toBe("");
      });
    },
  );

  it.skipIf(process.platform === "win32").each(["svg", "png", "ico"])(
    "serves only sandboxed image responses through an in-project link: %s",
    async (extension) => {
      const projectCwd = makeTempDir("moss-effect-favicon-image-");
      const projectLink = path.join(makeTempDir("moss-effect-favicon-alias-"), "project");
      symlinkSync(projectCwd, projectLink, "dir");
      const iconPath = path.join(projectCwd, `brand.${extension}`);
      const logo =
        extension === "svg" ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : "image bytes";
      writeFileSync(iconPath, logo);
      symlinkSync(iconPath, path.join(projectCwd, `favicon.${extension}`));
      const resolver = await Effect.runPromise(
        makeProjectFaviconResolver.pipe(Effect.provide(NodeServices.layer)),
      );
      await withEffectServer(makeConfig(), { kind: "favicon", resolver }, async (origin) => {
        const response = await fetch(
          `${origin}/api/project-favicon?cwd=${encodeURIComponent(projectLink)}&fallback=none`,
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toMatch(/^image\//);
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        const policy = response.headers.get("content-security-policy");
        expect(policy).toContain("sandbox");
        expect(policy).toContain("default-src 'none'");
        expect(policy).not.toContain("allow-scripts");
        expect(policy).not.toContain("allow-same-origin");
        await expect(response.text()).resolves.toBe(logo);
      });
    },
  );

  it.each([
    { host: "0.0.0.0", allowInsecureRemote: true },
    { publicUrl: new URL("https://moss.example.test/") },
  ])("requires a browser session for project logos on an exposed server: %j", async (overrides) => {
    await withEffectServer(
      makeConfig({ authToken: "desktop-secret", ...overrides }),
      { kind: "favicon", auth: unauthenticatedServerAuth },
      async (origin) => {
        const response = await fetch(
          `${origin}/api/project-favicon?cwd=/project&token=desktop-secret`,
        );
        expect(response.status).toBe(401);
      },
    );
  });
});

it("exposes only aggregate stall metrics in unauthenticated health", async () => {
  await withEffectServer(
    makeConfig(),
    {
      kind: "health",
      readiness,
      eventLoop: {
        ...unavailableEventLoopStatus,
        available: true,
        stallWindowCount: 2,
        maxStallMs: 5200,
        discardedIdleGapCount: 1,
        discardedIdleGapMs: 60_000,
        lastStall: { durationMs: 5200, ageMs: 1000 },
      },
    },
    async (origin) => {
      const response = await fetch(`${origin}/health`);
      const body = (await response.json()) as { eventLoop: ServerRuntimeStatus };
      expect(body.eventLoop).toMatchObject({
        available: true,
        stallWindowCount: 2,
        discardedIdleGapCount: 1,
        discardedIdleGapMs: 60_000,
        lastStall: { durationMs: 5200, ageMs: 1000 },
      });
      expect(Object.keys(body.eventLoop).sort()).toEqual([
        "available",
        "delayMaxMs",
        "delayP50Ms",
        "delayP99Ms",
        "discardedIdleGapCount",
        "discardedIdleGapMs",
        "lastStall",
        "maxStallMs",
        "sampleCount",
        "sampleWindowMs",
        "stallWindowCount",
        "utilization",
      ]);
    },
  );
});
