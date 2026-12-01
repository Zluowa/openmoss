import { isMacPlatform, isWindowsPlatform } from "./utils";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

function isWindowsAbsolutePath(value: string): boolean {
  return /^[a-z]:[\\/]/i.test(value) || value.startsWith("\\\\");
}

export function getLocalFoldersGroupLabel(homeDir: string | null, platform: string): string {
  if (homeDir && isWindowsAbsolutePath(homeDir)) {
    return m(msg("Folders on this PC"));
  }
  if (/^\/Users(?:\/|$)/.test(homeDir ?? "")) {
    return m(msg("Folders on this Mac"));
  }
  if (homeDir?.startsWith("/")) {
    return m(msg("Folders on this System"));
  }
  if (isWindowsPlatform(platform)) {
    return m(msg("Folders on this PC"));
  }
  if (isMacPlatform(platform)) {
    return m(msg("Folders on this Mac"));
  }
  return m(msg("Folders on this System"));
}
