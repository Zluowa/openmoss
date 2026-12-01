// FILE: AppIconPicker.tsx
// Purpose: Render the visual desktop app-icon choices used by Appearance settings.
// Layer: Settings UI component

import { useState } from "react";

import type { DesktopAppIcon } from "@moss/contracts";
import { desktopFlavorFromProtocol } from "@moss/shared/betaFeatures";
import type { MossDesktopFlavor } from "@moss/shared/desktopIdentity";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn, isMacPlatform } from "~/lib/utils";
import { useGT, msg } from "gt-react";
import { m } from "~/i18n/catalog";

interface AppIconOption {
  readonly label: string;
  readonly src: string;
}

const APP_ICON_OPTIONS = {
  default: { label: m(msg("Default icon")), src: "/app-icons/default.png" },
  icon: { label: m(msg("Icon")), src: "/app-icons/icon-group-600-macos.png" },
  dark: { label: m(msg("Dark icon")), src: "/app-icons/dark.png" },
  beta: { label: m(msg("Beta icon")), src: "/app-icons/beta.png" },
} as const satisfies Record<DesktopAppIcon, AppIconOption>;

const MAC_DESKTOP_APP_ICONS = ["default", "icon", "dark"] as const;
const MAC_BETA_DESKTOP_APP_ICONS = ["default", "icon", "dark", "beta"] as const;
const OTHER_DESKTOP_APP_ICONS = ["default", "icon"] as const;
const OTHER_BETA_DESKTOP_APP_ICONS = ["default", "icon", "beta"] as const;

export function desktopAppIconsForPlatform(
  platform: string,
  flavor: MossDesktopFlavor | "unknown" = "unknown",
): ReadonlyArray<DesktopAppIcon> {
  if (flavor === "beta") {
    return isMacPlatform(platform) ? MAC_BETA_DESKTOP_APP_ICONS : OTHER_BETA_DESKTOP_APP_ICONS;
  }
  return isMacPlatform(platform) ? MAC_DESKTOP_APP_ICONS : OTHER_DESKTOP_APP_ICONS;
}

export function AppIconPicker({
  platform,
  value,
  onValueChange,
}: {
  readonly platform: string;
  readonly value: DesktopAppIcon;
  readonly onValueChange: (value: DesktopAppIcon) => void | Promise<void>;
}) {
  const gt = useGT();

  const [pendingIcon, setPendingIcon] = useState<DesktopAppIcon | null>(null);
  const busy = pendingIcon !== null;

  return (
    <div
      className="flex items-center gap-1"
      role="group"
      aria-label={gt("App icon")}
      aria-busy={busy}
    >
      {desktopAppIconsForPlatform(
        platform,
        desktopFlavorFromProtocol(
          typeof window === "undefined" ? undefined : window.location?.protocol,
          import.meta.env.DEV,
        ),
      ).map((icon) => {
        const option = APP_ICON_OPTIONS[icon];
        const selected = value === icon;
        const applying = pendingIcon === icon;
        return (
          <Tooltip key={icon}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={option.label}
                  aria-pressed={selected}
                  disabled={busy}
                  className={cn(
                    // Same selection language as ThemeModePicker: the artwork is the whole
                    // control, so no filled tile — just a stroke that appears when selected.
                    "relative grid place-items-center rounded-[14px] border-2 p-[3px] transition-colors motion-reduce:transition-none",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    "disabled:pointer-events-none",
                    selected || applying
                      ? "border-foreground"
                      : "border-transparent hover:border-foreground/25",
                  )}
                  onClick={() => {
                    if (busy) return;
                    setPendingIcon(icon);
                    void (async () => {
                      try {
                        await onValueChange(icon);
                      } catch {
                        // Native preference synchronization owns rollback. The picker
                        // only owns its transient loading state.
                      } finally {
                        setPendingIcon((current) => (current === icon ? null : current));
                      }
                    })();
                  }}
                />
              }
            >
              <img
                src={option.src}
                alt=""
                draggable={false}
                className={cn("size-10 object-contain", applying && "opacity-40")}
              />
              {applying ? (
                <Spinner
                  aria-label={gt("Updating app icon")}
                  className="absolute size-4 text-foreground motion-reduce:animate-none"
                />
              ) : null}
            </TooltipTrigger>
            <TooltipPopup side="top">{option.label}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
