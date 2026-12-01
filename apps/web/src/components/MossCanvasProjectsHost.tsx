// FILE: MossCanvasProjectsHost.tsx
// Purpose: Images rail host for real Moss Canvas — primary path launches Moss Canvas.app
// (projects + tldraw). Bare vite embed only when probe.projectsEmbedReady (never no-cors opaque).
// Layer: Web shell destination host

import { Button } from "~/components/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";

import { DeviceShutterIcon, PlusIcon, XIcon } from "~/lib/icons";
import {
  describeMossCanvasIntegration,
  launchMossCanvasDesktop,
  MOSS_CANVAS_DEV_WEB_URL,
  MOSS_CANVAS_SOURCE_HOME,
  probeMossCanvasDevEmbed,
  type MossCanvasEmbedProbe,
  type MossCanvasLaunchResult,
} from "~/lib/mossCanvasLaunch";
import { useGT, T } from "gt-react";

export interface MossCanvasProjectsHostProps {
  readonly onClose: () => void;
}

/**
 * Interim Images surface while full in-process embed of moss-canvas React is deferred.
 * Opening uses the real Moss Canvas desktop product (HoolaDesktopProjectsPage → HoolaTldrawApp).
 * Do not mount a blank iframe just because local vite answered an opaque no-cors fetch.
 */
export function MossCanvasProjectsHost({ onClose }: MossCanvasProjectsHostProps) {
  const gt = useGT();

  const [launchState, setLaunchState] = useState<"idle" | "pending" | "done">("idle");
  const [lastResult, setLastResult] = useState<MossCanvasLaunchResult | null>(null);
  const [probe, setProbe] = useState<MossCanvasEmbedProbe | null>(null);
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  const [embedChecking, setEmbedChecking] = useState(true);
  const [embedLoadFailed, setEmbedLoadFailed] = useState(false);
  const autoDesktopRequested = useRef(false);

  const refreshEmbed = useCallback(async () => {
    setEmbedChecking(true);
    setEmbedLoadFailed(false);
    const result = await probeMossCanvasDevEmbed(MOSS_CANVAS_DEV_WEB_URL);
    setProbe(result);
    // Only iframe when projects home is actually embeddable — never shell-only vite.
    setEmbedUrl(result.projectsEmbedReady ? MOSS_CANVAS_DEV_WEB_URL : null);
    setEmbedChecking(false);
    return result;
  }, []);

  const openCanvas = useCallback(async () => {
    setLaunchState("pending");
    const result = await launchMossCanvasDesktop("images");
    setLastResult(result);
    setLaunchState("done");
    void refreshEmbed();
    return result;
  }, [refreshEmbed]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const result = await refreshEmbed();
      if (cancelled) return;
      // One primary path: working projects embed OR clear desktop launch — never blank iframe + silent external.
      if (result.projectsEmbedReady) return;
      if (autoDesktopRequested.current) return;
      autoDesktopRequested.current = true;
      await openCanvas();
    })();
    return () => {
      cancelled = true;
    };
    // Mount-once boot: probe then desktop if embed is not projects-ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional single boot
  }, []);

  const statusLabel = (() => {
    if (embedChecking) return gt("Checking Moss Canvas embedding…");
    if (launchState === "pending") return gt("Opening Moss Canvas desktop…");
    if (embedUrl) return gt("Moss Canvas projects home embedded");
    if (lastResult?.ok)
      return gt("Opened Moss Canvas desktop via {via} (projects home)", { via: lastResult.via });
    if (lastResult && !lastResult.ok) return lastResult.reason;
    if (probe && !probe.projectsEmbedReady && probe.shellReachable) {
      return gt(
        "The local vite shell is reachable, but the projects home needs Moss Canvas.app. Open the desktop app.",
      );
    }
    if (probe && !probe.shellReachable) {
      return gt("Local vite unavailable: {detail}", { detail: probe.detail });
    }
    return gt("Waiting for Moss Canvas desktop / bridge");
  })();

  const showEmbed = Boolean(embedUrl) && !embedLoadFailed;

  return (
    <section
      aria-label={gt("Moss Canvas")}
      data-moss-canvas-host
      data-canvas-surface="images"
      data-moss-canvas-integration="desktop-launch"
      data-moss-canvas-source={MOSS_CANVAS_SOURCE_HOME}
      data-moss-canvas-embed={showEmbed ? "ready" : "unavailable"}
      data-moss-canvas-shell={probe?.shellReachable ? "reachable" : "unavailable"}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--app-shell-background)] text-foreground"
    >
      <header className="flex h-[46px] shrink-0 items-center justify-between border-b border-[var(--app-surface-divider)] px-5">
        <div className="flex items-center gap-2.5">
          <span
            className="flex size-7 items-center justify-center rounded-control bg-foreground text-background"
            aria-hidden="true"
          >
            <DeviceShutterIcon className="size-4" />
          </span>
          <div className="flex items-baseline gap-2">
            <h1 className="text-ui-lg font-semibold tracking-tight">
              <T>Moss Canvas</T>
            </h1>
            <span className="text-ui-sm text-muted-foreground">
              <T>Projects · tldraw</T>
            </span>
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          type="button"
          aria-label={gt("Close Moss Canvas")}
          title={gt("Close Moss Canvas")}
          onClick={onClose}
          className="transition-colors"
        >
          <XIcon className="size-4" aria-hidden="true" />
        </Button>
      </header>

      {showEmbed ? (
        <div className="relative min-h-0 flex-1" data-moss-canvas-embed-shell>
          <iframe
            title={gt("Moss Canvas")}
            src={embedUrl!}
            data-moss-canvas-embed
            className="min-h-0 h-full w-full border-0 bg-background"
            onError={() => {
              setEmbedLoadFailed(true);
              setEmbedUrl(null);
            }}
          />
          <div className="pointer-events-none absolute bottom-3 right-3 rounded-control bg-background/90 px-3 py-1.5 text-ui-xs text-muted-foreground shadow-sm ring-1 ring-border/60">
            <T>Embed Moss Canvas ·</T> {MOSS_CANVAS_DEV_WEB_URL}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto" data-moss-canvas-fallback>
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-10 lg:px-12 lg:py-14">
            <div className="max-w-2xl">
              <p className="mb-2 text-ui-sm font-medium uppercase tracking-[0.16em] text-muted-foreground">
                <T>Moss Canvas</T>
              </p>
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                <T>Opening Moss Canvas</T>
              </h2>
              <p className="mt-3 text-ui-lg leading-6 text-muted-foreground">
                <T>
                  Images uses only our own Moss Canvas: projects home (HoolaDesktopProjectsPage) →
                  open a project to enter tldraw (HoolaTldrawApp). The placeholder shell is removed;
                  a blank vite page will no longer be embedded.
                </T>
              </p>
              <p
                className="mt-2 text-ui-sm leading-5 text-muted-foreground"
                data-moss-canvas-approach
              >
                {describeMossCanvasIntegration()}
              </p>
            </div>

            <div
              className="rounded-card border border-border/80 bg-card p-5 shadow-sm"
              data-moss-canvas-opening-card
              aria-live="polite"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span
                  className={`inline-flex size-2.5 rounded-full ${
                    launchState === "pending" || embedChecking
                      ? "animate-pulse bg-amber-400"
                      : lastResult?.ok
                        ? "bg-emerald-500"
                        : "bg-muted-foreground/50"
                  }`}
                  aria-hidden="true"
                />
                <p className="text-ui-lg font-medium" data-moss-canvas-launch-status>
                  {statusLabel}
                </p>
              </div>
              {probe ? (
                <p
                  className="mt-2 text-ui-sm leading-5 text-muted-foreground"
                  data-moss-canvas-probe-detail
                >
                  <T>Probe:</T>
                  {probe.detail}
                </p>
              ) : null}
              <p className="mt-2 text-ui-sm leading-5 text-muted-foreground">
                <T>
                  Main path: open Moss Canvas.app (release 94a451916201 preferred). Local vite (
                </T>
                {MOSS_CANVAS_DEV_WEB_URL}
                <T>
                  ) is only embedded in an iframe when projects can be embedded; otherwise this
                  retry card is shown to avoid a blank page.
                </T>
              </p>
              <div
                className="mt-4 flex flex-wrap items-center gap-3"
                data-moss-canvas-projects-actions
              >
                <Button
                  variant="default"
                  size="lg"
                  type="button"
                  data-moss-canvas-open-desktop
                  onClick={() => void openCanvas()}
                  disabled={launchState === "pending"}
                  className="transition-opacity disabled:cursor-not-allowed"
                >
                  <PlusIcon className="size-4" aria-hidden="true" />
                  {launchState === "pending"
                    ? gt("Opening Moss Canvas…")
                    : gt("Retry opening Moss Canvas")}
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  type="button"
                  data-moss-canvas-retry-embed
                  onClick={() => void refreshEmbed()}
                  disabled={embedChecking}
                  className="transition-colors disabled:cursor-not-allowed"
                >
                  {embedChecking ? gt("Checking embedding…") : gt("Probe embedding again")}
                </Button>
              </div>
            </div>

            <section
              aria-labelledby="moss-canvas-projects-heading"
              data-moss-canvas-projects-home
              className="rounded-card border border-border/80 bg-card p-6 shadow-sm"
            >
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h3 id="moss-canvas-projects-heading" className="text-ui-lg font-semibold">
                    <T>Projects</T>
                  </h3>
                  <p className="mt-1 text-ui-sm text-muted-foreground">
                    <T>The real project grid and tldraw live in Moss Canvas.app (</T>
                    <code className="text-ui-xs">{MOSS_CANVAS_SOURCE_HOME}</code>
                    <T>). For development, use</T>{" "}
                    <code className="text-ui-xs">npm run desktop:dev</code>。
                  </p>
                </div>
              </div>
              <div
                className="flex min-h-40 flex-col items-center justify-center rounded-card border border-dashed border-border/70 bg-muted/20 px-6 py-10 text-center"
                data-moss-canvas-projects-empty
              >
                <p className="text-ui-lg font-medium">
                  <T>Open projects home in Moss Canvas</T>
                </p>
                <p className="mt-2 max-w-md text-ui-sm leading-5 text-muted-foreground">
                  <T>
                    The full project grid, folders, new project and tldraw canvas are provided by
                    the moss-canvas Electron host. If embedding isn't ready, retry above instead of
                    staying on a blank page.
                  </T>
                </p>
              </div>
            </section>
          </div>
        </div>
      )}
    </section>
  );
}
