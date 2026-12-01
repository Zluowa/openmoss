// FILE: SidebarListSection.tsx
// Purpose: The pieces a sidebar-style list is built from, shared by the sidebar's Activity view
//          and the code review list: a plain section label, a collapsible section (label +
//          inline disclosure chevron over the shared disclosure motion), and the "Show more" /
//          "Show less" paging row. Section-to-section spacing is owned by the parent list.
// Layer: Sidebar UI primitive
// Exports: SidebarSectionLabel, SidebarSectionHeader, SidebarCollapsibleSection, SidebarShowMoreRow

import { Children, type MouseEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { SIDEBAR_ROW_FOCUS_CLASS_NAME, SIDEBAR_SECTION_LABEL_CLASS_NAME } from "~/sidebarRowStyles";
import type { SidebarRowContextMenuPosition } from "./sidebarThreadRowGestures";
import { SidebarSectionToolbar } from "./SidebarSectionToolbar";
import { DisclosureChevron } from "./ui/DisclosureChevron";
import { DisclosureRegion } from "./ui/DisclosureRegion";
import { T } from "gt-react";

/** A section's title where the section cannot fold (Pinned, date buckets, project blocks). */
export function SidebarSectionLabel({
  label,
  as: Tag = "div",
  className,
  onContextMenu,
}: {
  label: string;
  /** "h2" where the label heads a landmark section (the code review list). */
  as?: "div" | "h2";
  className?: string;
  /** Project blocks carry the same right-click menu as a classic project row. */
  onContextMenu?: (position: SidebarRowContextMenuPosition) => void;
}) {
  return (
    <Tag
      data-slot="activity-section-label"
      className={cn("m-0 mb-1.5 px-2 font-normal", className)}
      {...(onContextMenu
        ? {
            onContextMenu: (event: MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              onContextMenu({ x: event.clientX, y: event.clientY });
            },
          }
        : {})}
    >
      <span className={SIDEBAR_SECTION_LABEL_CLASS_NAME}>{label}</span>
    </Tag>
  );
}

const SECTION_HEADER_ROW_CLASS_NAME =
  "flex h-7 w-full min-w-0 items-center gap-1 rounded-row px-2 py-0.5";

/**
 * The heading of every sidebar section: the label, then a chevron right after it when the
 * section folds, and an optional toolbar revealed on hover at the right edge.
 */
export function SidebarSectionHeader({
  label,
  open,
  onToggle,
  toolbar,
  className,
  headerClassName,
  headingLevel,
}: {
  label: string;
  open?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  toolbar?: ReactNode;
  className?: string | undefined;
  headerClassName?: string | undefined;
  headingLevel?: 2 | undefined;
}) {
  const labelNode = (
    <span className={cn("min-w-0 truncate", SIDEBAR_SECTION_LABEL_CLASS_NAME)}>{label}</span>
  );
  const rowClassName = cn(
    SECTION_HEADER_ROW_CLASS_NAME,
    toolbar ? "pr-[4.75rem]" : null,
    headerClassName,
  );
  const row =
    onToggle && open !== undefined ? (
      <button
        type="button"
        className={cn(rowClassName, "cursor-interaction text-left", SIDEBAR_ROW_FOCUS_CLASS_NAME)}
        aria-expanded={open}
        onClick={onToggle}
      >
        {labelNode}
        <DisclosureChevron open={open} className="text-muted-foreground/58" />
      </button>
    ) : (
      <div className={rowClassName}>{labelNode}</div>
    );
  return (
    <div className={cn("group/project-header relative", className)}>
      {headingLevel === 2 ? <h2 className="m-0 font-normal">{row}</h2> : row}
      {toolbar ? (
        <SidebarSectionToolbar placement="overlay" revealOnHover>
          {toolbar}
        </SidebarSectionToolbar>
      ) : null}
    </div>
  );
}

/**
 * A section that folds behind its label (Pinned, Earlier, Done in Activity; the involvement
 * sections of the code review list). The rows stay mounted while folded so a reopen animates and
 * focus is not lost.
 */
export function SidebarCollapsibleSection({
  label,
  open,
  onToggle,
  toolbar,
  children,
  revealedChildren,
  className,
  headerClassName,
  headingLevel,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  toolbar?: ReactNode;
  children: ReactNode;
  /** Rows kept visible under the header while the section is collapsed (the open thread). */
  revealedChildren?: ReactNode;
  className?: string;
  /** Aligns the label with rows that pad differently from the sidebar's own. */
  headerClassName?: string;
  /** Wraps the toggle in a heading where the section is a landmark (the code review list). */
  headingLevel?: 2;
}) {
  return (
    <div className={className}>
      <SidebarSectionHeader
        label={label}
        open={open}
        onToggle={onToggle}
        toolbar={toolbar}
        headerClassName={headerClassName}
        headingLevel={headingLevel}
      />
      <DisclosureRegion open={open}>
        <div className="flex flex-col gap-0.5 pt-0.5">{children}</div>
      </DisclosureRegion>
      {Children.count(revealedChildren) > 0 ? (
        <div className="flex flex-col gap-0.5 pt-0.5">{revealedChildren}</div>
      ) : null}
    </div>
  );
}

/** Pages a section's rows: "Show more" adds a page, "Show less" takes one back. */
export function SidebarShowMoreRow({
  canShowMore,
  canShowLess,
  onShowMore,
  onShowLess,
  className,
}: {
  canShowMore: boolean;
  canShowLess: boolean;
  onShowMore: () => void;
  onShowLess: () => void;
  /** Padding of the buttons, where the rows above pad differently from the sidebar's own. */
  className?: string;
}) {
  if (!canShowMore && !canShowLess) return null;
  const buttonClassName = cn(
    "h-7 cursor-interaction rounded-control px-2.5 text-left text-ui text-muted-foreground/79 hover:text-foreground",
    SIDEBAR_ROW_FOCUS_CLASS_NAME,
    className,
  );
  return (
    <div className="flex w-full items-center gap-1">
      {canShowMore ? (
        <button type="button" className={cn(buttonClassName, "flex-1")} onClick={onShowMore}>
          <T>Show more</T>
        </button>
      ) : null}
      {canShowLess ? (
        <button
          type="button"
          className={cn(buttonClassName, canShowMore ? "flex-none" : "flex-1")}
          onClick={onShowLess}
        >
          <T>Show less</T>
        </button>
      ) : null}
    </div>
  );
}
