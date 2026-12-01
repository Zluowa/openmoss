// FILE: MossSitesView.tsx
// Purpose: The 站点 destination: every page or 应用页 published from this Moss, with owner,
//          visibility, last update and 30-day visits; pin, copy, open, change visibility and
//          unpublish from each row.
// Layer: Space sharing (owned by sharing); mounted by the 资料空间 sidebar's 站点 entry

import type { PageId, PageSite, PageSiteMutateInput, SpaceId } from "@moss/contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { AppsIcon, EllipsisIcon, GlobeIcon, PageTextIcon, PinFilledIcon } from "~/lib/icons";
import { openExternalLink } from "~/lib/linkChips";
import { cn } from "~/lib/utils";
import { ensurePageSharingApi } from "~/nativeApi";
import { PAGE_TITLE_CLASS_NAME } from "~/surfaceStyles";
import { ComposerPickerMenuPopup } from "../../chat/ComposerPickerMenuPopup";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { SearchInput } from "../../ui/search-input";
import { toastManager } from "../../ui/toast";
import {
  RELAY_STATUS_LABELS,
  SITE_VISIBILITY_OPTIONS,
  describePageSharingError,
  formatRelativeTime,
  pageSharingQueryKeys,
  siteVisibilityLabel,
} from "../sharing/pageSharing.logic";
import { useGT, T } from "gt-react";

type SitesTab = "all" | "pinned";

export function MossSitesView(props: {
  readonly account: string;
  readonly scopeSpaceId: SpaceId | null;
  /** Opens the site's page in the 资料空间 (also how private sites are viewed). */
  readonly onOpenPage: (pageId: PageId) => void;
}) {
  const gt = useGT();

  const { account, scopeSpaceId } = props;
  const client = useQueryClient();
  const queryKey = pageSharingQueryKeys.sites(account, scopeSpaceId);
  const query = useQuery({
    queryKey,
    queryFn: () => ensurePageSharingApi().sitesList({ scopeSpaceId }),
    refetchInterval: 30_000,
  });
  const [tab, setTab] = useState<SitesTab>("all");
  const [search, setSearch] = useState("");
  const sites = useMemo(() => {
    const all = query.data?.sites ?? [];
    const needle = search.trim().toLowerCase();
    return all.filter(
      (site) =>
        (tab === "all" || site.pinned) &&
        (needle === "" || site.title.toLowerCase().includes(needle)),
    );
  }, [query.data, tab, search]);

  const mutate = async (input: PageSiteMutateInput, success?: string) => {
    try {
      const { site } = await ensurePageSharingApi().siteMutate(input);
      client.setQueryData(queryKey, (current: typeof query.data) =>
        current
          ? { ...current, sites: current.sites.map((item) => (item.id === site.id ? site : item)) }
          : current,
      );
      if (success) toastManager.add({ type: "success", title: success });
    } catch (cause) {
      toastManager.add({ type: "error", title: describePageSharingError(cause).message });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col p-6 md:p-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={PAGE_TITLE_CLASS_NAME}>
            <T>Sites</T>
          </h1>
        </div>
        <SearchInput
          aria-label={gt("Search sites")}
          placeholder={gt("Search sites")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-56"
        />
      </header>
      <div role="tablist" aria-label={gt("Sites view")} className="mb-3 flex gap-1">
        {(
          [
            ["all", gt("All")],
            ["pinned", gt("Pinned")],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={cn(
              "h-7 rounded-control px-2.5 text-ui-sm",
              tab === id
                ? "bg-accent text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {query.isPending ? (
        <p role="status" className="text-ui-sm text-muted-foreground">
          <T>Loading sites…</T>
        </p>
      ) : query.isError ? (
        <div role="alert" className="flex items-center gap-3 text-ui-sm text-destructive">
          <span>
            <T>Couldn’t load sites.</T>
            {describePageSharingError(query.error).message}
          </span>
          <Button size="xs" variant="outline" onClick={() => void query.refetch()}>
            <T>Retry</T>
          </Button>
        </div>
      ) : sites.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
          <GlobeIcon className="size-6 opacity-60" aria-hidden />
          <p className="text-ui text-foreground">
            {tab === "pinned"
              ? gt("No pinned sites yet")
              : search
                ? gt("No matching sites")
                : gt("No sites yet")}
          </p>
        </div>
      ) : (
        <div role="table" aria-label={gt("Sites")} className="min-h-0 overflow-auto">
          <div
            role="row"
            className="grid grid-cols-[minmax(0,1fr)_6rem_7rem_7rem_8rem_2rem] items-center gap-3 border-b border-border px-2 pb-2 text-ui-xs text-muted-foreground"
          >
            <span role="columnheader">
              <T>Sites</T>
            </span>
            <span role="columnheader">
              <T>Owner</T>
            </span>
            <span role="columnheader">
              <T>Shared with</T>
            </span>
            <span role="columnheader">
              <T>Updated</T>
            </span>
            <span role="columnheader" className="text-right">
              <T>Visits (last 30 days)</T>
            </span>
            <span role="columnheader" className="sr-only">
              <T>Operation</T>
            </span>
          </div>
          {sites.map((site) => (
            <SiteRow
              key={site.id}
              site={site}
              onOpenPage={() => props.onOpenPage(site.pageId)}
              onMutate={(input, success) => void mutate(input, success)}
              scopeSpaceId={scopeSpaceId}
            />
          ))}
        </div>
      )}
      {query.data && query.data.relayStatus !== "online" && query.data.sites.length > 0 ? (
        <p className="mt-3 text-ui-xs text-muted-foreground">
          {RELAY_STATUS_LABELS[query.data.relayStatus]}
        </p>
      ) : null}
    </div>
  );
}

function SiteRow(props: {
  site: PageSite;
  scopeSpaceId: SpaceId | null;
  onOpenPage: () => void;
  onMutate: (input: PageSiteMutateInput, success?: string) => void;
}) {
  const gt = useGT();

  const { site, scopeSpaceId } = props;
  const { copyToClipboard } = useCopyToClipboard({
    onCopy: () => toastManager.add({ type: "success", title: gt("Site link copied") }),
    onError: () => toastManager.add({ type: "error", title: gt("Couldn’t copy the link") }),
  });
  const Icon = site.kind === "app" ? AppsIcon : PageTextIcon;
  const audience = site.published ? siteVisibilityLabel(site.visibility) : gt("Not published");
  return (
    <div
      role="row"
      className="grid grid-cols-[minmax(0,1fr)_6rem_7rem_7rem_8rem_2rem] items-center gap-3 rounded-control px-2 py-2 text-ui-sm hover:bg-accent/60"
    >
      <button
        role="cell"
        type="button"
        className="flex min-w-0 items-center gap-2 text-left"
        onClick={() => (site.url ? openExternalLink(site.url) : props.onOpenPage())}
        title={site.url ? gt("Open in browser") : gt("Open in Space")}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate text-foreground">{site.title}</span>
        {site.pinned ? (
          <PinFilledIcon
            aria-label={gt("Pinned")}
            className="size-3 shrink-0 text-muted-foreground"
          />
        ) : null}
        {site.hasUnpublishedChanges ? (
          <span className="shrink-0 rounded-inline bg-muted px-1 text-ui-xs text-muted-foreground">
            <T>Has new changes</T>
          </span>
        ) : null}
      </button>
      <span role="cell" className="truncate text-muted-foreground">
        <T>You</T>
      </span>
      <span
        role="cell"
        className={cn("truncate", site.published ? "text-foreground" : "text-muted-foreground")}
      >
        {audience}
      </span>
      <span role="cell" className="truncate text-muted-foreground">
        {formatRelativeTime(site.updatedAt)}
      </span>
      <span role="cell" className="text-right tabular-nums text-foreground">
        {site.views30d}
      </span>
      <span role="cell">
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("More actions for {title}", { title: site.title })}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
          <ComposerPickerMenuPopup align="end">
            {site.url ? (
              <>
                <MenuItem onClick={() => openExternalLink(site.url!)}>
                  <T>Open in browser</T>
                </MenuItem>
                <MenuItem onClick={() => copyToClipboard(site.url!)}>
                  <T>Copy link</T>
                </MenuItem>
              </>
            ) : null}
            <MenuItem onClick={props.onOpenPage}>
              <T>Open in Space</T>
            </MenuItem>
            <MenuItem
              onClick={() =>
                props.onMutate({ op: "pin", scopeSpaceId, siteId: site.id, pinned: !site.pinned })
              }
            >
              {site.pinned ? gt("Unpin") : gt("Pin")}
            </MenuItem>
            <MenuSeparator />
            {SITE_VISIBILITY_OPTIONS.filter((option) => option.value !== site.visibility).map(
              (option) => (
                <MenuItem
                  key={option.value}
                  onClick={() =>
                    props.onMutate(
                      {
                        op: "set-visibility",
                        scopeSpaceId,
                        siteId: site.id,
                        visibility: option.value,
                      },
                      gt("Changed to {visibility}", { visibility: option.label }),
                    )
                  }
                >
                  <T>Change to</T>
                  {option.label}
                </MenuItem>
              ),
            )}
            {site.published ? null : (
              <MenuItem
                onClick={() =>
                  props.onMutate(
                    {
                      op: "publish",
                      scopeSpaceId,
                      pageId: site.pageId,
                      visibility: site.visibility,
                    },
                    gt("Site published"),
                  )
                }
              >
                <T>Republish</T>
              </MenuItem>
            )}
            {site.published ? (
              <>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() =>
                    props.onMutate(
                      { op: "unpublish", scopeSpaceId, siteId: site.id },
                      gt("Unpublished. The link no longer works."),
                    )
                  }
                >
                  <T>Unpublish</T>
                </MenuItem>
              </>
            ) : null}
          </ComposerPickerMenuPopup>
        </Menu>
      </span>
    </div>
  );
}
