// FILE: InlineChip.tsx
// Purpose: Shared inner structure for every inline token chip (skill, mention,
//          agent, link). Centralizes the `{icon}{label}` shape and the label
//          class so all chips render identically; each chip component owns only
//          its icon, label text, host element, and class/variant.
// Layer: Shared UI component
// Exports: InlineChipContent

import type { ReactNode } from "react";
import { COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME } from "./composerInlineChip";

export function InlineChipContent(props: { icon: ReactNode; label: ReactNode }) {
  return (
    <>
      {props.icon}
      {/* A word joiner keeps the icon on the label's line: a wrapped chip never leaves its
          icon alone at a line end (C-42). */}
      <span aria-hidden="true">{"\u2060"}</span>
      <span className={COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME}>{props.label}</span>
    </>
  );
}
