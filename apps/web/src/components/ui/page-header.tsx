// FILE: page-header.tsx
// Purpose: The top of a page: its one title (22/28, `PAGE_TITLE_CLASS_NAME`) on the left, an
//          optional back button before it, and the page's actions on the right.
// Layer: UI primitive
// Exports: PageHeader

import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { PAGE_TITLE_CLASS_NAME } from "~/surfaceStyles";

export function PageHeader({
  title,
  leading,
  actions,
  className,
}: {
  readonly title: ReactNode;
  /** A back button before the title, on a page opened from another. */
  readonly leading?: ReactNode;
  readonly actions?: ReactNode;
  /** Lines the header up with the page's content (its width and side padding). */
  readonly className?: string | undefined;
}) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-ui-gap-sm gap-y-ui-gap-xs pt-ui-pad-xs pb-ui-pad-lg",
        className,
      )}
      data-slot="page-header"
    >
      <div className="flex min-w-0 flex-1 items-center gap-ui-gap-xs">
        {leading}
        <h1 className={cn("min-w-0 truncate", PAGE_TITLE_CLASS_NAME)}>{title}</h1>
      </div>
      {actions != null ? (
        <div className="flex shrink-0 items-center gap-ui-gap-xs" data-slot="page-header-actions">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
