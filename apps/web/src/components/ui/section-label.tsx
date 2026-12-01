// FILE: section-label.tsx
// Purpose: The one section label: the quiet line over a group (a settings card, a list, a
//          column of rows). 13 px regular in soft muted ink, the sidebar's "Chats" tone, inset
//          8 px so it sits on the text edge of the rows under it. An optional action (Refresh, a
//          count, a link) sits at the end of the line and an optional detail line under it.
// Layer: UI primitive
// Exports: SectionLabel, SECTION_LABEL_CLASS_NAME

import type { ComponentProps, ReactNode } from "react";

import { cn } from "~/lib/utils";

export const SECTION_LABEL_CLASS_NAME = "px-2 py-1 text-ui-sm font-normal text-muted-foreground/58";

export function SectionLabel({
  as: Tag = "h2",
  action,
  detail,
  className,
  children,
  ...props
}: ComponentProps<"h2"> & {
  /** The heading level that fits the page outline; `p` or `div` where it is no heading. */
  readonly as?: "h2" | "h3" | "h4" | "p" | "div";
  readonly action?: ReactNode;
  readonly detail?: ReactNode;
}) {
  const label = (
    <Tag className={cn(SECTION_LABEL_CLASS_NAME, className)} data-slot="section-label" {...props}>
      {children}
    </Tag>
  );
  if (action == null && detail == null) return label;
  return (
    <div className="flex items-center justify-between gap-ui-gap-xs">
      <div className="min-w-0">
        {label}
        {detail != null ? <p className="px-2 text-ui-sm text-muted-foreground">{detail}</p> : null}
      </div>
      {action}
    </div>
  );
}
