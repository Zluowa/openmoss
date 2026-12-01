// FILE: InlineChip.tsx
// Purpose: Shared inner structure for every inline token chip (skill, mention,
//          agent, link). Centralizes the `{icon}{label}` shape and the label
//          class so all chips render identically; each chip component owns only
//          its icon, label text, host element, and class/variant.
// Layer: Shared UI component
// Exports: InlineChipContent, InlineLinkChipContent

import type { ReactNode } from "react";
import { COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME } from "./composerInlineChip";

/** How much of a link's label travels with its icon, so a wrapped link never strands it (C-42). */
const GLUED_LABEL_CHARACTERS = 2;

/** A link chip's content: its label can be a long URL that wraps, so the icon is glued to the
 *  label's first characters and never ends a line alone (C-42). */
export function InlineLinkChipContent(props: { icon: ReactNode; label: string }) {
  const head = Array.from(props.label).slice(0, GLUED_LABEL_CHARACTERS).join("");
  return (
    <span className={COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME}>
      <span className="whitespace-nowrap">
        {props.icon}
        {head}
      </span>
      {props.label.slice(head.length)}
    </span>
  );
}

export function InlineChipContent(props: { icon: ReactNode; label: ReactNode }) {
  return (
    <>
      {props.icon}
      <span className={COMPOSER_INLINE_CHIP_LABEL_CLASS_NAME}>{props.label}</span>
    </>
  );
}
