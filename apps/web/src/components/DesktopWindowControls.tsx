import { useEffect, useState, type ReactNode } from "react";

import type { DesktopWindowState } from "@moss/contracts";

import { useDesktopCustomTitleBarActive } from "~/hooks/useDesktopCustomTitleBar";
import { isElectron } from "~/env";
import { Maximize2, Minimize2, MinusIcon, XIcon } from "~/lib/icons";
import { cn, getNavigatorPlatform, isWindowsPlatform } from "~/lib/utils";

import { CHAT_SURFACE_HEADER_HEIGHT_CLASS } from "./chat/chatHeaderControls";
import { toastManager } from "./ui/toast";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const DEFAULT_WINDOW_STATE: DesktopWindowState = {
  isMaximized: false,
  isFullscreen: false,
};

// Native Windows caption glyphs. These code points resolve in "Segoe Fluent Icons"
// (Windows 11) and fall back to "Segoe MDL2 Assets" (Windows 10): minimize, maximize,
// restore (overlapping squares), and close.
const GLYPH_MINIMIZE = "\uE921";
const GLYPH_MAXIMIZE = "\uE922";
const GLYPH_RESTORE = "\uE923";
const GLYPH_CLOSE = "\uE8BB";

// Match the native Windows caption-button footprint: 46px wide, full top-bar
// height (CHAT_SURFACE_HEADER_HEIGHT_CLASS), flat (no radius/border), glyph centered. These are deliberately plain
// <button>s rather than the app's Button/Tooltip primitives — those inject a
// rounded "chrome" variant, conflicting size overrides, and a base-ui trigger that
// intercepts the click — so the chrome stays pixel-native and onClick routes
// straight to the window-control IPC. Over a dark full-window overlay (the image viewer)
// they take light ink, or they vanish into it (walk 2026-11-24, D-10).
const CAPTION_BUTTON_ON_DARK_OVERLAY_CLASS =
  "[body:has([data-dark-window-overlay])_&]:text-[var(--color-white)]";
const CAPTION_BUTTON_CLASS = `flex h-full w-[46px] shrink-0 items-center justify-center text-foreground/90 outline-none transition-colors duration-75 select-none hover:bg-foreground/[0.09] active:bg-foreground/[0.05] [-webkit-app-region:no-drag] ${CAPTION_BUTTON_ON_DARK_OVERLAY_CLASS}`;

// Windows close-button accent: red fill on hover with a white glyph.
const CLOSE_BUTTON_CLASS = "hover:bg-[#c42b1c] hover:text-white active:bg-[#b9281b]";

function reportWindowControlError(title: string, error: unknown): void {
  toastManager.add({
    type: "error",
    title,
    description: error instanceof Error ? error.message : m(msg("Please try again.")),
  });
}

function CaptionGlyph({ glyph }: { glyph: string }) {
  return (
    <span
      aria-hidden="true"
      className="text-ui-2xs leading-none"
      style={{ fontFamily: '"Segoe Fluent Icons", "Segoe MDL2 Assets"' }}
    >
      {glyph}
    </span>
  );
}

function CaptionSvg({ children }: { children: ReactNode }) {
  return (
    <span aria-hidden="true" className="flex size-4 items-center justify-center">
      {children}
    </span>
  );
}

export function DesktopWindowControls({ className }: { className?: string }) {
  const gt = useGT();

  const [windowState, setWindowState] = useState<DesktopWindowState>(DEFAULT_WINDOW_STATE);
  const customTitleBarActive = useDesktopCustomTitleBarActive();
  const platform = getNavigatorPlatform();
  const useWindowsGlyphs = isWindowsPlatform(platform);
  const controls = typeof window === "undefined" ? undefined : window.desktopBridge?.windowControls;

  useEffect(() => {
    if (!controls) return;
    let cancelled = false;

    void controls
      .getState()
      .then((state) => {
        if (!cancelled) setWindowState(state);
      })
      .catch((error: unknown) => {
        if (!cancelled) reportWindowControlError(gt("Could not read window state"), error);
      });
    const unsubscribe = controls.onState(setWindowState);

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [controls, gt]);

  if (!isElectron || !customTitleBarActive || !controls) {
    return null;
  }

  const { isMaximized } = windowState;

  return (
    <div
      // Read by the self-report tool `layout_report`: the band no other control may sit under.
      data-desktop-window-controls
      className={cn(
        "flex items-stretch [-webkit-app-region:no-drag]",
        CHAT_SURFACE_HEADER_HEIGHT_CLASS,
        className,
      )}
    >
      <button
        type="button"
        aria-label={gt("Minimize")}
        title={gt("Minimize")}
        className={CAPTION_BUTTON_CLASS}
        onClick={() => {
          void controls.minimize().catch((error: unknown) => {
            reportWindowControlError(gt("Could not minimize window"), error);
          });
        }}
      >
        {useWindowsGlyphs ? (
          <CaptionGlyph glyph={GLYPH_MINIMIZE} />
        ) : (
          <CaptionSvg>
            <MinusIcon className="size-4" />
          </CaptionSvg>
        )}
      </button>
      <button
        type="button"
        aria-label={isMaximized ? gt("Restore") : gt("Maximize")}
        title={isMaximized ? gt("Restore") : gt("Maximize")}
        className={CAPTION_BUTTON_CLASS}
        onClick={() => {
          void controls
            .toggleMaximize()
            .then(setWindowState)
            .catch((error: unknown) => {
              reportWindowControlError(gt("Could not resize window"), error);
            });
        }}
      >
        {useWindowsGlyphs ? (
          <CaptionGlyph glyph={isMaximized ? GLYPH_RESTORE : GLYPH_MAXIMIZE} />
        ) : (
          <CaptionSvg>
            {isMaximized ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </CaptionSvg>
        )}
      </button>
      <button
        type="button"
        aria-label={gt("Close")}
        title={gt("Close")}
        className={cn(CAPTION_BUTTON_CLASS, CLOSE_BUTTON_CLASS)}
        onClick={() => {
          void controls.close().catch((error: unknown) => {
            reportWindowControlError(gt("Could not close window"), error);
          });
        }}
      >
        {useWindowsGlyphs ? (
          <CaptionGlyph glyph={GLYPH_CLOSE} />
        ) : (
          <CaptionSvg>
            <XIcon className="size-4" />
          </CaptionSvg>
        )}
      </button>
    </div>
  );
}
