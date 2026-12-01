// FILE: list-row.tsx
// Purpose: The one list row. Title in 14 px medium ink, an optional description in muted ink
//          under it, an optional leading picture, quiet trailing text and separate actions.
//          Heights from the standard: `default` 32 (a compact row) and `lg` 48 (a row with a
//          thumbnail, taller with a description). Radius 8. A row given `onClick` is one
//          hit area across the whole row (`HitArea`): it takes keyboard focus, fills with 3.5% ink
//          on hover and draws the focus frame around the whole row; its actions stay separate
//          controls on top. Rows of one kind go in one hairline list (the list draws the lines).
// Layer: UI primitive
// Exports: ListRow

import type { ComponentProps, MouseEvent, ReactNode } from "react";

import { cn } from "~/lib/utils";
import { HitArea } from "./hit-area";
import {
  SETTINGS_CARD_ROW_DESCRIPTION_CLASS_NAME,
  SETTINGS_CARD_ROW_TITLE_CLASS_NAME,
} from "~/settingsPanelStyles";

export function ListRow({
  title,
  description,
  leading,
  trailing,
  actions,
  size = "default",
  align = "center",
  selected = false,
  className,
  onClick,
  hitAreaProps,
  ...props
}: Omit<ComponentProps<"div">, "title" | "onClick"> & {
  readonly title: ReactNode;
  /** Wraps; pass a `truncate` span for a row that keeps it to one line. */
  readonly description?: ReactNode | undefined;
  readonly leading?: ReactNode | undefined;
  /** Quiet content after the text (a time, a count, a mark). Part of the row's hit area. */
  readonly trailing?: ReactNode | undefined;
  /** Controls at the end of the row; they stay separate from the row's hit area. */
  readonly actions?: ReactNode | undefined;
  readonly size?: "default" | "lg";
  /** `start` for a row whose text can grow taller than its controls. */
  readonly align?: "center" | "start";
  /** The row the list's keyboard or search cursor is on: 5% ink. */
  readonly selected?: boolean;
  /** Makes the whole row one button. */
  readonly onClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  /** Name, data attributes or drag handlers for the row's hit area. */
  readonly hitAreaProps?:
    | (Omit<ComponentProps<typeof HitArea>, "onClick" | "className" | "children" | "type"> & {
        readonly [key: `data-${string}`]: string | undefined;
      })
    | undefined;
}) {
  const alignClassName = align === "start" ? "items-start" : "items-center";
  const body = (
    <>
      {leading != null ? (
        <div className="flex shrink-0 items-center" data-slot="list-row-leading">
          {leading}
        </div>
      ) : null}
      <div className="min-w-0 flex-1 space-y-0.5 text-start">
        <div className={cn(SETTINGS_CARD_ROW_TITLE_CLASS_NAME, "truncate")}>{title}</div>
        {description != null ? (
          <div className={SETTINGS_CARD_ROW_DESCRIPTION_CLASS_NAME}>{description}</div>
        ) : null}
      </div>
      {trailing != null ? (
        <div
          className="flex shrink-0 items-center gap-ui-gap-xs text-ui-sm text-muted-foreground"
          data-slot="list-row-trailing"
        >
          {trailing}
        </div>
      ) : null}
    </>
  );
  return (
    <div
      className={cn(
        "flex min-w-0 gap-ui-gap-sm rounded-row px-ui-pad-md",
        alignClassName,
        size === "lg" ? "min-h-12 py-ui-pad-sm" : "min-h-control py-ui-pad-xs",
        selected && "bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]",
        onClick &&
          "relative hover:bg-[color-mix(in_srgb,var(--foreground)_3.5%,transparent)] has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-ring",
        className,
      )}
      data-slot="list-row"
      data-size={size}
      data-selected={selected || undefined}
      {...props}
    >
      {onClick ? (
        // The shared hit area across the row; the row draws the focus frame around itself.
        <HitArea
          {...hitAreaProps}
          onClick={(event) => {
            onClick(event);
          }}
          className={cn(
            "flex min-w-0 flex-1 gap-ui-gap-sm after:absolute after:inset-0 after:rounded-row focus-visible:ring-0",
            alignClassName,
          )}
        >
          {body}
        </HitArea>
      ) : (
        body
      )}
      {actions != null ? (
        <div
          className="relative flex shrink-0 items-center gap-ui-gap-xs"
          data-slot="list-row-actions"
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
