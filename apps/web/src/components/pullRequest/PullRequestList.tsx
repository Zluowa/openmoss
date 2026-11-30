// FILE: PullRequestList.tsx
// Purpose: The GitHub inbox list body — Pinned, then All (or the involvement sections), built
//          from the sidebar's own list sections. A section above All shows its first page of
//          rows with "Show more" / "Show less"; All, which the list ends with, grows as its end
//          scrolls into view: first by the rows already held, then by GitHub's next page.
//          Pinned and All stay open; involvement sections fold behind their
//          label. All shows its label only under Pinned, so an unpinned list reads like GitHub's. Rows use repository + number identity because the
//          list has one row per remote item; selection still retains project context for the
//          detail.
// Layer: Pull request presentation
// Exports: PullRequestList, PullRequestListMore

import type { GitHubInboxItem, GitHubInboxSort, ProjectId } from "@moss/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { resolveSidebarThreadListPaging } from "~/components/Sidebar.logic";
import {
  SidebarCollapsibleSection,
  SidebarSectionLabel,
  SidebarShowMoreRow,
} from "~/components/SidebarListSection";
import { LoadMore } from "~/components/ui/load-more";
import { Skeleton } from "~/components/ui/skeleton";
import {
  pullRequestListEntryKey,
  type PullRequestListGroup,
  type PullRequestListGroupKey,
} from "./pullRequestList.logic";
import { PullRequestRow } from "./PullRequestRow";
import { useTranslation, type TranslationKey } from "~/localization";

const GROUP_LABEL_KEYS: Record<PullRequestListGroupKey, TranslationKey> = {
  pinned: "codeReview.group.pinned",
  authored: "codeReview.group.authored",
  reviewRequested: "codeReview.group.reviewRequested",
  involved: "codeReview.group.involved",
  others: "codeReview.group.others",
  all: "codeReview.group.all",
};

/** Rows a section shows first, and how many each "Show more" adds. */
const SECTION_PAGE_SIZE = 10;
/** Pages of rows already held that reaching the list's end shows at once. */
const SCROLL_PAGES = 5;

/** GitHub's next page of the list: how to read it, and how the last try went. */
export interface PullRequestListNextPage {
  readonly onLoadMore: () => void;
  readonly loading: boolean;
  readonly failed: boolean;
}

/** The list's end while it has more, shown as the rows about to arrive. */
export function PullRequestListMore({
  rows,
  onLoadMore,
  loading,
  failed,
}: PullRequestListNextPage & { rows: number }) {
  const { t } = useTranslation();
  return (
    <LoadMore
      rows={rows}
      onLoadMore={onLoadMore}
      loading={loading}
      failed={failed}
      label={t("codeReview.list.loading")}
      className="flex min-h-px flex-col gap-0.5"
    >
      {failed ? null : (
        <>
          <Skeleton className="h-[4.75rem] w-full rounded-card" />
          <Skeleton className="h-[4.75rem] w-full rounded-card" />
        </>
      )}
    </LoadMore>
  );
}

// The list bleeds past the column padding by the rows' own inner padding, so a row's hover
// surface keeps a halo while its title sits on the filter bar's vertical, and nothing (the
// disclosure region clips its content) cuts the halo or a focus ring off. Section labels and the
// paging row pad by the same amount to stay on that vertical.
const LIST_BLEED_CLASS_NAME = "-mx-3";
const LIST_INSET_CLASS_NAME = "px-3";

export const PullRequestList = function PullRequestList({
  groups,
  sort,
  isSelected,
  isSectionOpen,
  onToggleSection,
  showProjectTitle: showProjectTitleProp,
  projectIconFor,
  nextPage,
  onSelect,
  onTogglePinned,
}: {
  groups: ReadonlyArray<PullRequestListGroup>;
  /** GitHub has more of the list than `groups` holds. */
  nextPage: PullRequestListNextPage | null;
  sort: GitHubInboxSort;
  isSelected: (entry: GitHubInboxItem) => boolean;
  /** Whether a collapsible section is expanded. Pinned and All are always open. */
  isSectionOpen: (key: PullRequestListGroupKey) => boolean;
  onToggleSection: (key: PullRequestListGroupKey) => void;
  showProjectTitle?: boolean;
  projectIconFor?: (projectId: ProjectId) => ReactNode;
  onSelect: (entry: GitHubInboxItem) => void;
  onTogglePinned: (entry: GitHubInboxItem) => void;
}) {
  const showProjectTitle = showProjectTitleProp ?? false;
  // Extra pages each section has revealed. Not persisted: a fresh visit starts at the first page.
  const { t } = useTranslation();
  const [extraPages, setExtraPages] = useState<Partial<Record<PullRequestListGroupKey, number>>>(
    {},
  );
  // A pin moves the row into (or out of) another section, which remounts it and drops focus.
  // Hand focus to the same row's pin control once the move has rendered.
  const pinFocusKey = useRef<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = pinFocusKey.current;
    if (key === null) return;
    pinFocusKey.current = null;
    const pin = Array.from(
      containerRef.current?.querySelectorAll<HTMLElement>("[data-pull-request-row]") ?? [],
    )
      .find((row) => `${row.dataset.repository}#${row.dataset.pullRequestNumber}` === key)
      ?.parentElement?.querySelector<HTMLElement>("button[aria-pressed]");
    pin?.focus();
  });
  const renderEntry = (entry: GitHubInboxItem) => (
    <PullRequestRow
      key={pullRequestListEntryKey(entry)}
      entry={entry}
      sort={sort}
      showProjectTitle={showProjectTitle}
      {...(showProjectTitle && projectIconFor
        ? { projectIcon: projectIconFor(entry.projectId) }
        : {})}
      selected={isSelected(entry)}
      onClick={onSelect}
      onTogglePinned={(current) => {
        pinFocusKey.current = `${current.repository}#${current.number}`;
        onTogglePinned(current);
      }}
    />
  );
  const pagingOf = (group: PullRequestListGroup) =>
    resolveSidebarThreadListPaging({
      totalCount: group.entries.length,
      baseLimit: SECTION_PAGE_SIZE,
      pageSize: SECTION_PAGE_SIZE,
      requestedExtraPages: extraPages[group.key] ?? 0,
    });
  const setPages = (key: PullRequestListGroupKey, pages: number) =>
    setExtraPages((current) => ({ ...current, [key]: Math.max(0, pages) }));
  // The section the list ends with has no "Show more": reaching its end shows its next rows.
  const lastGroup = groups.at(-1);
  const lastPaging = lastGroup ? pagingOf(lastGroup) : null;
  return (
    <div ref={containerRef} className={`flex flex-col gap-3 ${LIST_BLEED_CLASS_NAME}`}>
      {groups.map((group) => {
        const paging = pagingOf(group);
        const rows = (
          <>
            {group.entries.slice(0, paging.previewLimit).map(renderEntry)}
            {group === lastGroup ? null : (
              <SidebarShowMoreRow
                canShowMore={paging.canShowMore}
                canShowLess={paging.canShowLess}
                onShowMore={() => setPages(group.key, paging.effectiveExtraPages + 1)}
                onShowLess={() => setPages(group.key, paging.effectiveExtraPages - 1)}
                className={LIST_INSET_CLASS_NAME}
              />
            )}
          </>
        );
        return (
          <section
            key={group.key}
            aria-label={t(GROUP_LABEL_KEYS[group.key])}
            data-inbox-section={group.key}
          >
            {group.key === "pinned" || group.key === "all" ? (
              <>
                {group.key === "pinned" || groups.length > 1 ? (
                  <SidebarSectionLabel
                    as="h2"
                    label={t(GROUP_LABEL_KEYS[group.key])}
                    className={LIST_INSET_CLASS_NAME}
                  />
                ) : null}
                <div className="flex flex-col gap-0.5">{rows}</div>
              </>
            ) : (
              <SidebarCollapsibleSection
                label={t(GROUP_LABEL_KEYS[group.key])}
                open={isSectionOpen(group.key)}
                onToggle={() => onToggleSection(group.key)}
                headerClassName={LIST_INSET_CLASS_NAME}
                headingLevel={2}
              >
                {rows}
              </SidebarCollapsibleSection>
            )}
          </section>
        );
      })}
      {lastGroup && lastPaging?.canShowMore ? (
        <div className="-mt-2.5">
          <PullRequestListMore
            rows={lastPaging.previewLimit}
            onLoadMore={() =>
              setPages(lastGroup.key, lastPaging.effectiveExtraPages + SCROLL_PAGES)
            }
            loading={false}
            failed={false}
          />
        </div>
      ) : nextPage ? (
        <div className="-mt-2.5">
          <PullRequestListMore rows={lastPaging?.previewLimit ?? 0} {...nextPage} />
        </div>
      ) : null}
    </div>
  );
};
