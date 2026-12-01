// FILE: SettingsPanelPrimitives.tsx
// Purpose: Shared settings section card and row primitives (Codex-style bordered groups).
// Layer: Settings UI components
// Exports: SettingsCard, SettingsSectionShell, SettingsSection, SettingsEmptyState,
//          SettingsListRow, SettingsRow, SettingsSelectPopup

import { type ComponentProps, type ReactNode } from "react";
import { cn } from "~/lib/utils";
import { settingRowAnchorId } from "~/settingsNavigation";
import {
  SETTINGS_CARD_CLASS_NAME,
  SETTINGS_CARD_ROW_CLASS_NAME,
  SETTINGS_CARD_ROW_DESCRIPTION_CLASS_NAME,
  SETTINGS_CARD_ROW_TITLE_CLASS_NAME,
  SETTINGS_PANEL_SECTION_CLASS_NAME,
  SETTINGS_STACKED_ROWS_DIVIDER_CLASS_NAME,
} from "~/settingsPanelStyles";
import { Empty } from "~/components/ui/empty";
import { ListRow } from "~/components/ui/list-row";
import { SectionLabel } from "~/components/ui/section-label";
import { SelectPopup } from "~/components/ui/select";
import { composerPickerMenuShellClassName } from "~/components/chat/composerPickerSize";

/**
 * Grouped settings card. Children stack as rows separated by hairlines; pass
 * `divided={false}` for a card that draws its own internal structure (the theme editor's
 * header/body split) and `className` for one that adds layout to the card itself.
 */
export function SettingsCard({
  divided: dividedProp,
  className,
  children,
}: {
  divided?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const divided = dividedProp ?? true;
  return (
    <div
      className={cn(
        SETTINGS_CARD_CLASS_NAME,
        divided && SETTINGS_STACKED_ROWS_DIVIDER_CLASS_NAME,
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Labelled settings group without the card — the `<section>`, its heading, and an
 * optional trailing header action (Refresh, …). Use it when a group holds something
 * other than a single card (a card plus editors, a loading/empty swap); use
 * {@link SettingsSection} for the common card-only case.
 *
 * `id` exposes the section itself as a search/deep-link target for the case where
 * the header owns the setting (a toggle in the action slot) and no row carries it.
 */
export function SettingsSectionShell({
  title,
  action,
  id,
  children,
}: {
  title: string;
  action?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={cn(SETTINGS_PANEL_SECTION_CLASS_NAME, id && "scroll-mt-24")}>
      <SectionLabel action={action}>{title}</SectionLabel>
      {children}
    </section>
  );
}

export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SettingsSectionShell title={title}>
      <SettingsCard>{children}</SettingsCard>
    </SettingsSectionShell>
  );
}

/**
 * The settings empty state is the shared {@link Empty}: one quiet line saying what will appear
 * here (an action, if any, goes in `EmptyContent`). Failures are not empty states; they use
 * `Alert`. `layout` is still accepted from older call sites and no longer changes the shape.
 */
export function SettingsEmptyState({
  className,
  children,
}: {
  layout?: "block" | "status";
  className?: string;
  children: ReactNode;
}) {
  return <Empty className={className}>{children}</Empty>;
}

/** Frosted select dropdown panel with settings `rounded-control` chrome. */
export function SettingsSelectPopup({
  align: alignProp,
  alignItemWithTrigger: alignItemWithTriggerProp,
  shellClassName,
  ...props
}: Omit<ComponentProps<typeof SelectPopup>, "surface">) {
  const align = alignProp ?? "end";
  const alignItemWithTrigger = alignItemWithTriggerProp ?? false;
  return (
    <SelectPopup
      align={align}
      alignItemWithTrigger={alignItemWithTrigger}
      surface="settings"
      shellClassName={cn(composerPickerMenuShellClassName(), shellClassName)}
      {...props}
    />
  );
}

/**
 * A list item row inside a settings card: the shared {@link ListRow} with the settings card's
 * row padding, so it lines up with {@link SettingsRow}. For dynamic collections (archived
 * threads, managed worktrees, …); titles are data, so it carries no search anchor unless given
 * an `id`. Separators come from the parent card's `divide-y`.
 */
export function SettingsListRow({
  id,
  title,
  description,
  leading,
  actions,
  align,
  onContextMenu,
}: {
  /** Deep-link anchor (`?target=…`). */
  id?: string;
  title: ReactNode;
  description?: ReactNode;
  /** A picture before the text (an avatar, an app tile). */
  leading?: ReactNode;
  actions?: ReactNode;
  align?: "center" | "start";
  onContextMenu?: ComponentProps<"div">["onContextMenu"];
}) {
  return (
    <ListRow
      id={id}
      className={cn(SETTINGS_CARD_ROW_CLASS_NAME, id && "scroll-mt-24")}
      title={title}
      description={description}
      leading={leading}
      actions={actions}
      align={align ?? "center"}
      onContextMenu={onContextMenu}
    />
  );
}

export function SettingsRow({
  title,
  description,
  leading,
  status,
  resetAction,
  control,
  children,
  onClick,
}: {
  title: ReactNode;
  /** One short line. Settings rows never explain themselves in paragraphs. */
  description?: string | undefined;
  /** An app tile or picture before the text (Codex's computer-use and plugin rows). */
  leading?: ReactNode;
  status?: ReactNode;
  resetAction?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
  onClick?: () => void;
}) {
  // String-titled rows expose a stable anchor so the sidebar search can deep-link to them
  // via `?target=…`; scroll-margin keeps the row clear of the sticky settings header.
  const anchorId = typeof title === "string" ? settingRowAnchorId(title) : undefined;
  return (
    <div
      id={anchorId}
      className={cn(SETTINGS_CARD_ROW_CLASS_NAME, anchorId && "scroll-mt-24")}
      data-slot="settings-row"
    >
      <div
        className={cn(
          "flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between",
          onClick && "cursor-interaction",
        )}
        onClick={onClick}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {leading != null ? <div className="shrink-0">{leading}</div> : null}
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex min-h-5 items-center gap-1.5">
              <h3 className={SETTINGS_CARD_ROW_TITLE_CLASS_NAME}>{title}</h3>
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                {resetAction}
              </span>
            </div>
            {description ? (
              <p className={SETTINGS_CARD_ROW_DESCRIPTION_CLASS_NAME}>{description}</p>
            ) : null}
            {status ? <div className="pt-1 text-ui-sm text-muted-foreground">{status}</div> : null}
          </div>
        </div>
        {control ? (
          <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto sm:justify-end">
            {control}
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
