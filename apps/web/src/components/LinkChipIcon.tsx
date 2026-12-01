// FILE: LinkChipIcon.tsx
// Purpose: Single source of truth for a link's leading icon — the GitHub mark for
//          GitHub URLs, Moss's own link glyph otherwise (showing a link never makes a
//          network request) — using the same describeLinkChip
//          decision the composer link chip uses. Shared by the read-only
//          user-message link chip and markdown links so every link surface parses
//          and renders its icon identically.
// Layer: Shared UI component

import { GitHubIcon, GlobeIcon } from "~/lib/icons";
import { describeLinkChip } from "~/lib/linkChips";

export interface LinkChipIconProps {
  /** The link URL the icon represents. */
  readonly url: string;
  /** Square px size for both the GitHub mark and the favicon. Omit to size via `className`. */
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

export function LinkChipIcon({ url, size, className }: LinkChipIconProps) {
  const { isGitHub } = describeLinkChip(url);
  const style = size === undefined ? undefined : { width: `${size}px`, height: `${size}px` };
  const Icon = isGitHub ? GitHubIcon : GlobeIcon;
  return <Icon aria-hidden="true" className={className} style={style} />;
}
