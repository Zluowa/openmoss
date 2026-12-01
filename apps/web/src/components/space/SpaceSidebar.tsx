// FILE: SpaceSidebar.tsx
// Purpose: The 资料空间 panel: 创建, the item families (全部 / 页面 / 幻灯片 / 站点 / 图像 /
//          应用), 最近, the user's 资料空间 with their page trees, and 回收站.
// Layer: Space UI
// Geometry: the shared sidebar tokens (32px rows 2px apart, 16px glyphs, section labels at
//           footnote size), so this panel reads like every other rail destination's.

import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  SPACE_ICON_NAMES,
  type Page,
  type PageId,
  type PageSpace,
  type SpaceId,
} from "@moss/contracts";

import {
  AddPlusIcon,
  ChatBubbleIcon,
  ChevronRightIcon,
  DataDashboardIcon,
  EllipsisIcon,
  FolderIcon,
  FoldersIcon,
  GlobeIcon,
  ImagesIcon,
  LayersIcon,
  LayoutGridIcon,
  PageTextIcon,
  PaletteIcon,
  SearchIcon,
  SlidesIcon,
  TableIcon,
  TagIcon,
  TrashCanIcon,
  WindowAppIcon,
  XIcon,
  type LucideIcon,
} from "~/lib/icons";
import { useActiveCompanionDock } from "~/lib/pageAi/activeCompanionDock";
import { artifactAssistantThreadKey, pageAssistantThreads } from "~/lib/pageAi/pageAssistantThread";
import { usePageAssistantThreadIds } from "~/hooks/usePageAssistantThreadIds";
import { useStore } from "~/store";
import { cn, isMacNavigatorPlatform } from "~/lib/utils";
import {
  SIDEBAR_HEADER_ROW_CLASS_NAME,
  SIDEBAR_NESTED_LIST_GAP_CLASS_NAME,
  SIDEBAR_ROW_ACTIVE_CLASS_NAME,
  SIDEBAR_ROW_HOVER_CLASS_NAME,
  SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME,
  SIDEBAR_SECTION_LABEL_CLASS_NAME,
} from "~/sidebarRowStyles";

import { ComposerPickerMenuPopup } from "../chat/ComposerPickerMenuPopup";
import { SidebarGlyph } from "../sidebarGlyphs";
import { SidebarIconButton } from "../SidebarIconButton";
import { SidebarLeadingIcon } from "../SidebarLeadingIcon";
import { SidebarPrimaryAction } from "../SidebarPrimaryAction";
import { SidebarPanelTitle } from "../SidebarPanelTitle";
import { SidebarUnreadCompletionGlyph } from "../SidebarStatusTrailingGlyph";
import { ThreadRunningSpinner } from "../ThreadRunningSpinner";
import { SpaceIcon, SPACE_ICON_OPTIONS } from "../SpaceIcon";
import { DisclosureRegion } from "../ui/DisclosureRegion";
import { SidebarMenu, SidebarMenuItem } from "../ui/sidebar";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { SpaceArtifactKind } from "./spaceCanvasDockContract";
import { SpaceCreateMenu, type SpaceCreateAction } from "./SpaceCreateMenu";
import { hasSpaceItemDrag, readDraggedSpaceKeys } from "./spaceDragState";
import { useSpaceItemMeta } from "../spaceTypes/dashboard/useDashboardItemMeta";
import { spaceItemMeta, spaceKindMeta } from "./spaceKinds";
import { SpaceSyncMenuItem } from "./SpaceSyncMenuItem";
import { useOptionalGallery } from "./gallery/GalleryContext";
import { type GalleryCollection, type GalleryFolder, type TagCount } from "./gallery/galleryModel";
import {
  formatRelativeTime,
  getSpaceSort,
  getSyncedSpaceHomeKind,
  setSyncedSpaceHomeKind,
  spaceItemDisplayTitle,
  sortSpaceFolders,
  subscribeSpaceSort,
  subscribeSyncedSpaceHomeKind,
  type SpaceItem,
  type SpaceKindFilter,
  type SpaceKindSection,
  type SpaceSection,
} from "./spaceItems";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

type SidebarKindRow =
  | {
      readonly target: "section";
      readonly kind: SpaceKindSection;
      readonly label: string;
      readonly icon: LucideIcon;
    }
  | {
      readonly target: "filter";
      readonly kind: SpaceKindFilter;
      readonly label: string;
      readonly icon: LucideIcon;
    };

const KIND_ROWS: ReadonlyArray<SidebarKindRow> = [
  { target: "section", kind: "page", label: m(msg("Document")), icon: PageTextIcon },
  { target: "section", kind: "slides", label: m(msg("Slides")), icon: SlidesIcon },
  { target: "filter", kind: "sheet", label: m(msg("Sheet")), icon: TableIcon },
  { target: "filter", kind: "design", label: m(msg("Design")), icon: PaletteIcon },
  { target: "filter", kind: "dashboard", label: m(msg("Dashboard")), icon: DataDashboardIcon },
  { target: "filter", kind: "board", label: m(msg("Canvas")), icon: spaceKindMeta("board").icon },
  { target: "section", kind: "app", label: m(msg("App page")), icon: WindowAppIcon },
  { target: "section", kind: "image", label: m(msg("Images")), icon: ImagesIcon },
  { target: "section", kind: "site", label: m(msg("Sites")), icon: GlobeIcon },
];

/** Space icons are stored as a Central glyph name from the curated Space set. */
export function isKnownSpaceIcon(
  icon: string | null | undefined,
): icon is (typeof SPACE_ICON_NAMES)[number] {
  return typeof icon === "string" && (SPACE_ICON_NAMES as readonly string[]).includes(icon);
}

export function SpaceSidebar(props: {
  scopeSpaceId: SpaceId | null;
  section: SpaceSection;
  /** Key of the open item, when one is open. */
  openKey: string | null;
  recent: readonly SpaceItem[];
  spaces: readonly PageSpace[];
  pages: readonly Page[];
  onSection: (section: SpaceSection) => void;
  onOpen: (item: SpaceItem) => void;
  onOpenPage: (pageId: PageId) => void;
  onCreate: (action: SpaceCreateAction) => void;
  onCreateSubpage: (parent: Page) => void;
  onRenameSpace: (space: PageSpace) => void;
  onSpaceIcon: (space: PageSpace, icon: string | null) => void;
  onTrashSpace: (space: PageSpace) => void;
  onClose: () => void;
  /** ⌘K: search titles, note text and tags. */
  onSearch?: () => void;
  /** Offers loading the 「苔」 welcome samples when no non-trashed 「苔」 space exists. */
  onLoadWelcome?: (() => void) | undefined;
  /** Every live item, for the pictures filed into each 资料空间. */
  items?: readonly SpaceItem[];
  /** 资料库 folders with no 资料空间 of the same name. */
  folders?: readonly GalleryFolder[];
  collections?: readonly GalleryCollection[];
  tags?: readonly TagCount[];
  onCreateTag?: (() => void) | undefined;
  onRenameTag?: ((tag: string) => void) | undefined;
  onDeleteTag?: ((tag: string) => void) | undefined;
  onDropToSpace?: ((spaceId: PageSpace["id"], keys: readonly string[]) => void) | undefined;
  onDropToLibraryFolder?: ((folderId: string, keys: readonly string[]) => void) | undefined;
  onDropToTag?: ((tag: string, keys: readonly string[]) => void) | undefined;
  onDropToLoose?: ((keys: readonly string[]) => void) | undefined;
}) {
  const gt = useGT();

  // Folders, tags and 合集 come from the 资料空间's shared data unless given (tests, stories).
  const gallery = useOptionalGallery();
  const allItems = props.items ?? gallery?.items;
  const libraryOnlyFolders =
    props.folders ?? gallery?.tree.folders.filter((folder) => folder.spaceId === null);
  const collections = props.collections ?? gallery?.collections;
  const tags = useMemo(() => props.tags ?? gallery?.allTags ?? [], [props.tags, gallery]);
  const [showAllTags, setShowAllTags] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  // Opening a space from anywhere (a folder card, search) unfolds it here too.
  const openSpaceId = props.section.type === "space" ? props.section.spaceId : null;
  useEffect(() => {
    if (openSpaceId) setExpanded((previous) => new Set(previous).add(openSpaceId));
  }, [openSpaceId]);
  const syncedKind = useSyncExternalStore(subscribeSyncedSpaceHomeKind, getSyncedSpaceHomeKind);
  // Folders follow the same remembered order as the home.
  const sidebarSort = useSyncExternalStore(subscribeSpaceSort, getSpaceSort);
  const toggle = (id: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const isSection = (section: SpaceSection) =>
    props.openKey === null && sameSection(props.section, section);
  const livePages = props.pages.filter((page) => page.trashedAt === null);
  const itemByKey = useMemo(
    () => new Map((allItems ?? []).map((item) => [item.key, item] as const)),
    [allItems],
  );
  const recent = props.recent.slice(0, RECENT_LIMIT);
  // Kinds and tags fold away; each opens on its own when what it holds is the current view.
  const kindActive =
    (props.section.type === "kind" || (props.section.type === "all" && syncedKind !== "any")) &&
    props.openKey === null;
  const tagActive = props.section.type === "tag" && props.openKey === null;
  const [kindsOpen, setKindsOpen] = useState(kindActive);
  const [tagsOpen, setTagsOpen] = useState(tagActive);
  useEffect(() => {
    if (kindActive) setKindsOpen(true);
  }, [kindActive]);
  useEffect(() => {
    if (tagActive) setTagsOpen(true);
  }, [tagActive]);

  const renderPage = (page: Page, depth: number, seen: ReadonlySet<PageId>): ReactNode => {
    if (seen.has(page.id) || depth > 32) return null;
    const children = livePages.filter((entry) => entry.parentPageId === page.id);
    const nextSeen = new Set([...seen, page.id]);
    const open = expanded.has(page.id);
    const key = `page:${page.id}`;
    const item = itemByKey.get(key);
    const pageTitle = item
      ? spaceItemDisplayTitle(item)
      : spaceItemDisplayTitle({ title: page.title, kind: page.kind ?? "page" });
    return (
      <div key={page.id} className={cn("flex flex-col", SIDEBAR_NESTED_LIST_GAP_CLASS_NAME)}>
        <ItemTreeRow
          item={item}
          depth={depth}
          icon={spaceKindMeta(page.kind ?? "page").icon}
          label={pageTitle}
          active={props.openKey === key}
          expanded={children.length ? open : undefined}
          onToggle={() => toggle(page.id)}
          onClick={() => (item ? props.onOpen(item) : props.onOpenPage(page.id))}
          action={
            (page.kind ?? "page") === "page" ? (
              <SidebarIconButton
                icon={AddPlusIcon}
                label={gt("New subpage under {pageTitle}", { pageTitle })}
                tooltip={gt("New subpage")}
                onClick={() => props.onCreateSubpage(page)}
              />
            ) : null
          }
        />
        {children.length ? (
          <DisclosureRegion open={open}>
            <div className={cn("flex flex-col", SIDEBAR_NESTED_LIST_GAP_CLASS_NAME)}>
              {children.map((child) => renderPage(child, depth + 1, nextSeen))}
            </div>
          </DisclosureRegion>
        ) : null}
      </div>
    );
  };

  return (
    <aside
      className="flex w-70 shrink-0 flex-col border-r border-[color:var(--app-rail-inset-border,var(--border))] bg-[var(--app-rail-panel-background,var(--sidebar))] select-none max-md:w-56"
      aria-label={gt("Space navigation")}
      data-space-sidebar
    >
      <SidebarPanelTitle title={gt("Space")}>
        <SidebarIconButton
          icon={XIcon}
          label={gt("Close Space")}
          tooltip={gt("Close Space")}
          size="header"
          onClick={props.onClose}
        />
      </SidebarPanelTitle>
      {/* Same insets, rows and glyphs as the main sidebar's panels (SidebarPrimaryAction). */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pt-1 pb-1.5">
        <nav aria-label={gt("Items")}>
          <SidebarMenu className="gap-0.5">
            <SidebarMenuItem>
              <SpaceCreateMenu
                onCreate={props.onCreate}
                onLoadWelcome={props.onLoadWelcome}
                place={
                  props.section.type === "space"
                    ? props.spaces.find((space) => space.id === openSpaceId)?.title
                    : undefined
                }
                trigger={
                  <button
                    type="button"
                    className={cn(
                      SIDEBAR_HEADER_ROW_CLASS_NAME,
                      SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME,
                      SIDEBAR_ROW_HOVER_CLASS_NAME,
                    )}
                    data-space-create-trigger
                  >
                    <SidebarLeadingIcon size="sm" tone="text-inherit">
                      <SidebarGlyph icon={AddPlusIcon} variant="leading" />
                    </SidebarLeadingIcon>
                    <span className="truncate">
                      <T>Create</T>
                    </span>
                  </button>
                }
              />
            </SidebarMenuItem>
            {props.onSearch ? (
              <NavRow
                icon={SearchIcon}
                label={gt("Search")}
                detail={isMacNavigatorPlatform() ? "⌘K" : "Ctrl+K"}
                active={false}
                onClick={props.onSearch}
              />
            ) : null}
            <div
              className={cn(
                "rounded-control transition-colors",
                dropTarget === "home" && "bg-info/12 ring-2 ring-info",
              )}
              onDragOver={(event) => {
                if (!props.onDropToLoose || !hasSpaceItemDrag(event.dataTransfer)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dropTarget !== "home") setDropTarget("home");
              }}
              onDragLeave={() => {
                if (dropTarget === "home") setDropTarget(null);
              }}
              onDrop={(event) => {
                if (dropTarget === "home") setDropTarget(null);
                if (!props.onDropToLoose) return;
                const keys = readDraggedSpaceKeys(event.dataTransfer);
                if (keys.length === 0) return;
                event.preventDefault();
                props.onDropToLoose(keys);
              }}
            >
              <NavRow
                icon={LayoutGridIcon}
                label={gt("All")}
                active={isSection({ type: "all" }) && syncedKind === "any"}
                onClick={() => {
                  setSyncedSpaceHomeKind("any");
                  props.onSection({ type: "all" });
                }}
              />
            </div>
          </SidebarMenu>
          <Fold label={gt("Type")} open={kindsOpen} onToggle={() => setKindsOpen((open) => !open)}>
            {KIND_ROWS.map((row) => (
              <NavRow
                key={row.kind}
                icon={row.icon}
                label={row.label}
                active={
                  row.target === "section"
                    ? isSection({ type: "kind", kind: row.kind })
                    : isSection({ type: "all" }) && syncedKind === row.kind
                }
                onClick={() => {
                  if (row.target === "section") {
                    setSyncedSpaceHomeKind("any");
                    props.onSection({ type: "kind", kind: row.kind });
                    return;
                  }
                  setSyncedSpaceHomeKind(row.kind);
                  props.onSection({ type: "all" });
                }}
              />
            ))}
          </Fold>
        </nav>

        <section className="mt-4" aria-label={gt("Folders")}>
          <div className="flex h-7 items-center justify-between pr-0.5 pl-2.5">
            <h3 className={SIDEBAR_SECTION_LABEL_CLASS_NAME}>
              <T>Folders</T>
            </h3>
            <SidebarIconButton
              icon={AddPlusIcon}
              label={gt("New folder")}
              tooltip={gt("New folder")}
              onClick={() => props.onCreate("space")}
            />
          </div>
          <div className={cn("flex flex-col", SIDEBAR_NESTED_LIST_GAP_CLASS_NAME)}>
            {sortSpaceFolders(
              props.spaces.filter((space) => space.trashedAt === null),
              sidebarSort,
            ).map((space) => {
              // Newest first, as the space's own view lists them.
              const children = livePages
                .filter((page) => page.parentPageId === space.rootPageId)
                .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
              const pictures = (allItems ?? []).filter(
                (item) =>
                  item.spaceId === space.id && item.kind === "image" && item.trashedAt === null,
              );
              const open = expanded.has(space.id);
              const active = isSection({ type: "space", spaceId: space.id });
              return (
                <div
                  key={space.id}
                  className={cn("flex flex-col", SIDEBAR_NESTED_LIST_GAP_CLASS_NAME)}
                >
                  <div
                    className={cn(
                      "group/space-row",
                      SIDEBAR_HEADER_ROW_CLASS_NAME,
                      "p-0 pe-1 ps-2",
                      dropTarget === `space:${space.id}`
                        ? "bg-info/12 ring-2 ring-info text-foreground"
                        : active
                          ? SIDEBAR_ROW_ACTIVE_CLASS_NAME
                          : cn(SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME, SIDEBAR_ROW_HOVER_CLASS_NAME),
                    )}
                    onDragOver={(event) => {
                      if (!props.onDropToSpace || !hasSpaceItemDrag(event.dataTransfer)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      if (dropTarget !== `space:${space.id}`) setDropTarget(`space:${space.id}`);
                    }}
                    onDragLeave={() => {
                      if (dropTarget === `space:${space.id}`) setDropTarget(null);
                    }}
                    onDrop={(event) => {
                      if (dropTarget === `space:${space.id}`) setDropTarget(null);
                      if (!props.onDropToSpace) return;
                      const keys = readDraggedSpaceKeys(event.dataTransfer);
                      if (keys.length === 0) return;
                      event.preventDefault();
                      props.onDropToSpace(space.id, keys);
                    }}
                  >
                    <button
                      type="button"
                      className="group/space-icon relative flex size-5 shrink-0 items-center justify-center"
                      aria-label={
                        open
                          ? gt("Collapse {name}", { name: space.title })
                          : gt("Expand {name}", { name: space.title })
                      }
                      aria-expanded={open}
                      onClick={() => toggle(space.id)}
                    >
                      <span className="group-hover/space-row:opacity-0">
                        {isKnownSpaceIcon(space.icon) ? (
                          <SpaceIcon icon={space.icon} />
                        ) : (
                          <FoldersIcon aria-hidden className="size-4" />
                        )}
                      </span>
                      <ChevronRightIcon
                        aria-hidden
                        className={cn(
                          "absolute size-3 opacity-0 transition-transform group-hover/space-row:opacity-100",
                          open && "rotate-90",
                        )}
                      />
                    </button>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate py-1.5 text-left"
                      aria-current={active ? "page" : undefined}
                      onClick={() => {
                        setSyncedSpaceHomeKind("any");
                        // One click opens the space and unfolds what is in it.
                        setExpanded((previous) => new Set(previous).add(space.id));
                        props.onSection({ type: "space", spaceId: space.id });
                      }}
                    >
                      {space.title}
                    </button>
                    <span className="flex items-center opacity-0 group-hover/space-row:opacity-100 group-focus-within/space-row:opacity-100 has-[[data-popup-open]]:opacity-100">
                      <SpaceRowMenu
                        space={space}
                        scopeSpaceId={props.scopeSpaceId}
                        onRename={() => props.onRenameSpace(space)}
                        onIcon={(icon) => props.onSpaceIcon(space, icon)}
                        onTrash={() => props.onTrashSpace(space)}
                      />
                    </span>
                  </div>
                  <DisclosureRegion open={open}>
                    <div className={cn("flex flex-col", SIDEBAR_NESTED_LIST_GAP_CLASS_NAME)}>
                      {children.length || pictures.length ? (
                        <>
                          {children
                            .slice(0, TREE_CHILD_LIMIT)
                            .map((page) => renderPage(page, 1, new Set()))}
                          {pictures
                            .slice(0, Math.max(0, TREE_CHILD_LIMIT - children.length))
                            .map((item) => (
                              <ItemTreeRow
                                key={item.key}
                                item={item}
                                depth={1}
                                icon={spaceItemMeta(item).icon}
                                label={spaceItemDisplayTitle(item)}
                                active={props.openKey === item.key}
                                onClick={() => props.onOpen(item)}
                              />
                            ))}
                          {children.length + pictures.length > TREE_CHILD_LIMIT ? (
                            <button
                              type="button"
                              className={cn(
                                SIDEBAR_HEADER_ROW_CLASS_NAME,
                                "p-0 ps-[50px] text-ui-sm text-muted-foreground hover:text-foreground",
                              )}
                              onClick={() => {
                                setSyncedSpaceHomeKind("any");
                                props.onSection({ type: "space", spaceId: space.id });
                              }}
                            >
                              {gt("All {count, plural, one {# item} other {# items}}", {
                                count: children.length + pictures.length,
                              })}
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <p className="py-1.5 ps-9 text-ui-sm text-muted-foreground">
                          <T>Empty folder</T>
                        </p>
                      )}
                    </div>
                  </DisclosureRegion>
                </div>
              );
            })}
            {libraryOnlyFolders?.length ? (
              <SidebarMenu className="gap-0.5">
                {libraryOnlyFolders.map((folder) => {
                  const folderId = folder.libraryFolderIds[0] ?? "";
                  const dropKey = `folder:${folderId}`;
                  return (
                    <div
                      key={folder.key}
                      className={cn(
                        "rounded-control transition-colors",
                        dropTarget === dropKey && "bg-info/12 ring-2 ring-info",
                      )}
                      onDragOver={(event) => {
                        if (
                          !props.onDropToLibraryFolder ||
                          !folderId ||
                          !hasSpaceItemDrag(event.dataTransfer)
                        ) {
                          return;
                        }
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        if (dropTarget !== dropKey) setDropTarget(dropKey);
                      }}
                      onDragLeave={() => {
                        if (dropTarget === dropKey) setDropTarget(null);
                      }}
                      onDrop={(event) => {
                        if (dropTarget === dropKey) setDropTarget(null);
                        if (!props.onDropToLibraryFolder || !folderId) return;
                        const keys = readDraggedSpaceKeys(event.dataTransfer);
                        if (keys.length === 0) return;
                        event.preventDefault();
                        props.onDropToLibraryFolder(folderId, keys);
                      }}
                    >
                      <NavRow
                        icon={FolderIcon}
                        label={folder.title}
                        detail={folder.items.length ? String(folder.items.length) : undefined}
                        active={isSection({ type: "folder", folderId })}
                        onClick={() => {
                          setSyncedSpaceHomeKind("any");
                          props.onSection({ type: "folder", folderId });
                        }}
                      />
                    </div>
                  );
                })}
              </SidebarMenu>
            ) : null}
          </div>
        </section>

        {collections?.length ? (
          <section className="mt-4" aria-label={gt("Collection")}>
            <h3 className={cn("flex h-7 items-center px-2.5", SIDEBAR_SECTION_LABEL_CLASS_NAME)}>
              <T>Collection</T>
            </h3>
            <SidebarMenu className="gap-0.5">
              {collections.map((collection) => (
                <NavRow
                  key={collection.id}
                  icon={LayersIcon}
                  label={collection.title}
                  active={isSection({
                    type: "collection",
                    id: collection.id,
                    tags: collection.tags,
                  })}
                  onClick={() =>
                    props.onSection({
                      type: "collection",
                      id: collection.id,
                      tags: collection.tags,
                    })
                  }
                />
              ))}
            </SidebarMenu>
          </section>
        ) : null}

        {tags.length > 0 || props.onCreateTag ? (
          <Fold
            label={gt("Labels")}
            open={tagsOpen}
            onToggle={() => setTagsOpen((open) => !open)}
            action={
              props.onCreateTag ? (
                <SidebarIconButton
                  icon={AddPlusIcon}
                  label={gt("New tag")}
                  tooltip={gt("New tag")}
                  onClick={() => {
                    setTagsOpen(true);
                    props.onCreateTag?.();
                  }}
                />
              ) : undefined
            }
          >
            {tags.length === 0 && props.onCreateTag ? (
              <SidebarMenuItem>
                <Button
                  size="sm"
                  variant="ghost"
                  className={cn(
                    "w-full justify-start font-normal",
                    SIDEBAR_HEADER_ROW_CLASS_NAME,
                    SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME,
                    SIDEBAR_ROW_HOVER_CLASS_NAME,
                  )}
                  onClick={props.onCreateTag}
                >
                  <SidebarLeadingIcon size="sm" tone="text-inherit">
                    <SidebarGlyph icon={AddPlusIcon} variant="leading" />
                  </SidebarLeadingIcon>
                  <span className="truncate">
                    <T>New tag</T>
                  </span>
                </Button>
              </SidebarMenuItem>
            ) : (
              <>
                {(showAllTags ? tags : tags.slice(0, SIDEBAR_TAG_LIMIT)).map((entry) => {
                  const dropKey = `tag:${entry.tag}`;
                  const active = isSection({ type: "tag", tag: entry.tag });
                  const hasActions = Boolean(props.onRenameTag || props.onDeleteTag);
                  return (
                    <SidebarMenuItem key={entry.tag} data-space-sidebar-tag={entry.tag}>
                      <div
                        className={cn(
                          "group/tag-row relative flex items-center rounded-control transition-colors [&:has([data-popup-open])_[data-tag-count]]:opacity-0",
                          dropTarget === dropKey && "bg-info/12 ring-2 ring-info",
                        )}
                        onDragOver={(event) => {
                          if (!props.onDropToTag || !hasSpaceItemDrag(event.dataTransfer)) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          if (dropTarget !== dropKey) setDropTarget(dropKey);
                        }}
                        onDragLeave={() => {
                          if (dropTarget === dropKey) setDropTarget(null);
                        }}
                        onDrop={(event) => {
                          if (dropTarget === dropKey) setDropTarget(null);
                          if (!props.onDropToTag) return;
                          const keys = readDraggedSpaceKeys(event.dataTransfer);
                          if (keys.length === 0) return;
                          event.preventDefault();
                          props.onDropToTag(entry.tag, keys);
                        }}
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-current={active ? "page" : undefined}
                          className={cn(
                            "min-w-0 flex-1 justify-start font-normal",
                            SIDEBAR_HEADER_ROW_CLASS_NAME,
                            active
                              ? SIDEBAR_ROW_ACTIVE_CLASS_NAME
                              : cn(SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME, SIDEBAR_ROW_HOVER_CLASS_NAME),
                          )}
                          onClick={() => props.onSection({ type: "tag", tag: entry.tag })}
                        >
                          <SidebarLeadingIcon size="sm" tone="text-inherit">
                            <SidebarGlyph icon={TagIcon} variant="leading" />
                          </SidebarLeadingIcon>
                          <span className="min-w-0 flex-1 truncate text-left">{entry.tag}</span>
                          <span
                            data-tag-count
                            className={cn(
                              "ml-auto shrink-0 text-ui-sm tabular-nums text-muted-foreground transition-opacity",
                              hasActions &&
                                "group-hover/tag-row:opacity-0 group-focus-within/tag-row:opacity-0",
                            )}
                          >
                            {entry.count}
                          </span>
                        </Button>
                        {hasActions ? (
                          <span className="pointer-events-none absolute right-1 flex items-center opacity-0 transition-opacity group-hover/tag-row:pointer-events-auto group-hover/tag-row:opacity-100 group-focus-within/tag-row:pointer-events-auto group-focus-within/tag-row:opacity-100 has-[[data-popup-open]]:pointer-events-auto has-[[data-popup-open]]:opacity-100">
                            <TagRowMenu
                              tag={entry.tag}
                              onRename={
                                props.onRenameTag ? () => props.onRenameTag?.(entry.tag) : undefined
                              }
                              onDelete={
                                props.onDeleteTag ? () => props.onDeleteTag?.(entry.tag) : undefined
                              }
                            />
                          </span>
                        ) : null}
                      </div>
                    </SidebarMenuItem>
                  );
                })}
                {tags.length > SIDEBAR_TAG_LIMIT ? (
                  <SidebarMenuItem>
                    <Button
                      size="xs"
                      variant="ghost"
                      className="h-7 w-full justify-start px-2.5 text-ui-xs font-normal text-muted-foreground hover:text-foreground"
                      onClick={() => setShowAllTags((current) => !current)}
                    >
                      {showAllTags
                        ? gt("Collapse tags")
                        : gt("Show all {tagsCount} tags", { tagsCount: tags.length })}
                    </Button>
                  </SidebarMenuItem>
                ) : null}
              </>
            )}
          </Fold>
        ) : null}
        {recent.length ? (
          <section className="mt-4" aria-label={gt("Recent")}>
            <h3 className={cn("flex h-7 items-center px-2.5", SIDEBAR_SECTION_LABEL_CLASS_NAME)}>
              <T>Recent</T>
            </h3>
            <SidebarMenu className="gap-0.5">
              {recent.map((item) => {
                const untitled = item.title.trim() === "";
                return (
                  <RecentRow
                    key={item.key}
                    item={item}
                    label={spaceItemDisplayTitle(item)}
                    // An untitled row also says when it was made, so two of them differ.
                    detail={untitled ? formatRelativeTime(item.updatedAt, Date.now()) : undefined}
                    active={props.openKey === item.key}
                    onClick={() => props.onOpen(item)}
                  />
                );
              })}
            </SidebarMenu>
          </section>
        ) : null}
      </div>
      <div className="border-t border-[color:var(--app-rail-inset-border,var(--border))] px-1.5 py-1.5">
        <SidebarMenu>
          <NavRow
            icon={TrashCanIcon}
            label={gt("Trash")}
            active={isSection({ type: "trash" })}
            onClick={() => {
              setSyncedSpaceHomeKind("any");
              props.onSection({ type: "trash" });
            }}
          />
        </SidebarMenu>
      </div>
    </aside>
  );
}

/** One 资料空间 nav row: the main sidebar's primary action row, so both panels match. */
/** A recent item's row: its icon follows what the item is (a 数据看板 reads as one). */
function resolveSpaceItemIdFromKey(key: string): string {
  const sep = key.indexOf(":");
  return sep === -1 ? key : key.slice(sep + 1);
}

function RecentRow(props: Omit<Parameters<typeof NavRow>[0], "icon"> & { item: SpaceItem }) {
  const gt = useGT();

  const { item, ...rest } = props;
  const activeDock = useActiveCompanionDock();
  const threadSummaries = useStore((store) => store.sidebarThreadSummaryById);
  usePageAssistantThreadIds();

  const itemId = resolveSpaceItemIdFromKey(item.key);
  const artifactKind: SpaceArtifactKind =
    item.kind === "app"
      ? "app"
      : item.kind === "slides"
        ? "slides"
        : item.kind === "sheet"
          ? "sheet"
          : item.kind === "design"
            ? "design"
            : item.kind === "dashboard"
              ? "dashboard"
              : item.kind === "board"
                ? "board"
                : "page";
  const dockMatches =
    activeDock !== null && activeDock.itemId === itemId && activeDock.artifactKind === artifactKind;
  const boundThreadId =
    (dockMatches ? activeDock.threadId : null) ??
    pageAssistantThreads.get(artifactAssistantThreadKey("default", null, artifactKind, itemId));
  const summary = boundThreadId ? threadSummaries[boundThreadId] : undefined;
  const summaryRunning = Boolean(
    summary &&
    !summary.archivedAt &&
    (summary.session?.status === "running" ||
      summary.session?.activeTurnId != null ||
      summary.latestTurn?.state === "running"),
  );

  const companionStatus: "running" | "unread" | "active" | null =
    (dockMatches && activeDock.busy) || summaryRunning
      ? "running"
      : dockMatches && activeDock.hasUnread
        ? "unread"
        : dockMatches && (activeDock.threadId !== null || activeDock.dockState !== "collapsed")
          ? "active"
          : null;

  const statusMeta =
    companionStatus === "running"
      ? {
          label: gt("Moss is chatting"),
          node: (
            <span
              data-space-item-chat-status="running"
              aria-label={gt("Moss is chatting")}
              className="inline-flex size-4 items-center justify-center text-foreground/70"
            >
              <ThreadRunningSpinner />
            </span>
          ),
        }
      : companionStatus === "unread"
        ? {
            label: gt("Moss has a new reply"),
            node: (
              <span data-space-item-chat-status="unread" aria-label={gt("Moss has a new reply")}>
                <SidebarUnreadCompletionGlyph />
              </span>
            ),
          }
        : companionStatus === "active"
          ? {
              label: gt("Moss chat linked"),
              node: (
                <span
                  data-space-item-chat-status="active"
                  aria-label={gt("Moss chat linked")}
                  className="inline-flex items-center text-muted-foreground/70"
                >
                  <ChatBubbleIcon className="size-3.5" aria-hidden />
                </span>
              ),
            }
          : null;

  const trailingIndicator = statusMeta ? (
    <Tooltip>
      <TooltipTrigger render={statusMeta.node} />
      <TooltipPopup side="top">{statusMeta.label}</TooltipPopup>
    </Tooltip>
  ) : undefined;

  return (
    <NavRow {...rest} icon={useSpaceItemMeta(item).icon} trailingIndicator={trailingIndicator} />
  );
}

/** A tree row for an item: its icon is the one its card shows. */
function ItemTreeRow(
  props: Parameters<typeof TreeRow>[0] & { readonly item: SpaceItem | undefined },
) {
  const { item, ...row } = props;
  return item ? <ItemTreeRowWithMeta {...row} item={item} /> : <TreeRow {...row} />;
}

function ItemTreeRowWithMeta(props: Parameters<typeof TreeRow>[0] & { readonly item: SpaceItem }) {
  const { item, ...row } = props;
  return <TreeRow {...row} icon={useSpaceItemMeta(item).icon} />;
}

/** A row of the folder tree: its type's glyph (a chevron on hover when it holds more), its name. */
function TreeRow(props: {
  depth: number;
  icon: LucideIcon;
  label: string;
  active: boolean;
  /** Set when the row holds children: whether they show. */
  expanded?: boolean | undefined;
  onToggle?: (() => void) | undefined;
  onClick: () => void;
  action?: ReactNode;
}) {
  const gt = useGT();
  const Icon = props.icon;
  const foldable = props.expanded !== undefined;
  return (
    <div
      className={cn(
        "group/space-row flex items-center",
        SIDEBAR_HEADER_ROW_CLASS_NAME,
        "p-0 pe-1",
        props.active
          ? SIDEBAR_ROW_ACTIVE_CLASS_NAME
          : cn(SIDEBAR_ROW_IDLE_TEXT_CLASS_NAME, SIDEBAR_ROW_HOVER_CLASS_NAME),
      )}
      style={{ paddingInlineStart: `${8 + props.depth * 14}px` }}
    >
      {foldable ? (
        <button
          type="button"
          className="relative flex size-5 shrink-0 items-center justify-center"
          aria-label={
            props.expanded
              ? gt("Collapse {name}", { name: props.label })
              : gt("Expand {name}", { name: props.label })
          }
          aria-expanded={props.expanded}
          onClick={props.onToggle}
        >
          <Icon aria-hidden className="size-4 group-hover/space-row:opacity-0" />
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "absolute size-3 opacity-0 transition-transform group-hover/space-row:opacity-100",
              props.expanded && "rotate-90",
            )}
          />
        </button>
      ) : (
        <span className="flex size-5 shrink-0 items-center justify-center">
          <Icon aria-hidden className="size-4" />
        </span>
      )}
      <button
        type="button"
        className="min-w-0 flex-1 truncate py-1.5 text-left"
        aria-current={props.active ? "page" : undefined}
        onClick={props.onClick}
      >
        {props.label}
      </button>
      {props.action ? (
        <span className="opacity-0 group-hover/space-row:opacity-100 group-focus-within/space-row:opacity-100">
          {props.action}
        </span>
      ) : null}
    </div>
  );
}

function NavRow(props: {
  icon: LucideIcon;
  label: string;
  /** Quiet text at the row's end (an untitled item's time). */
  detail?: string | undefined;
  trailingIndicator?: ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <SidebarPrimaryAction
      icon={props.icon}
      label={props.label}
      detail={props.detail}
      trailingIndicator={props.trailingIndicator}
      active={props.active}
      onClick={props.onClick}
    />
  );
}

function SpaceRowMenu(props: {
  space: PageSpace;
  scopeSpaceId: SpaceId | null;
  onRename: () => void;
  onIcon: (icon: string | null) => void;
  onTrash: () => void;
}) {
  const gt = useGT();

  const [open, setOpen] = useState(false);
  return (
    <Menu onOpenChange={setOpen}>
      <SidebarIconButton
        render={<MenuTrigger />}
        icon={EllipsisIcon}
        label={gt("Actions for {title}", { title: props.space.title })}
        tooltip={gt("More actions")}
      />
      <ComposerPickerMenuPopup align="start" className="w-56 min-w-56">
        <MenuItem onClick={props.onRename}>
          <T>Rename</T>
        </MenuItem>
        <div className="px-1 pt-1 pb-0.5 text-ui-sm text-muted-foreground">
          <T>Icon</T>
        </div>
        <div
          className="grid grid-cols-7 gap-0.5 px-1 pb-1"
          role="group"
          aria-label={gt("Folder icon")}
        >
          {SPACE_ICON_OPTIONS.map((option) => (
            <MenuItem
              key={option.name}
              aria-label={option.label}
              aria-checked={props.space.icon === option.name}
              className={cn(
                "flex size-7 justify-center p-0",
                props.space.icon === option.name && "bg-accent",
              )}
              onClick={() => props.onIcon(option.name)}
            >
              <SpaceIcon icon={option.name} />
            </MenuItem>
          ))}
        </div>
        {props.space.icon ? (
          <MenuItem onClick={() => props.onIcon(null)}>
            <T>Restore default icon</T>
          </MenuItem>
        ) : null}
        <MenuSeparator />
        {open && <SpaceSyncMenuItem scopeSpaceId={props.scopeSpaceId} spaceId={props.space.id} />}
        <MenuItem variant="destructive" onClick={props.onTrash}>
          <T>Move to trash</T>
        </MenuItem>
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

function sameSection(a: SpaceSection, b: SpaceSection): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "kind" && b.type === "kind") return a.kind === b.kind;
  if (a.type === "space" && b.type === "space") return a.spaceId === b.spaceId;
  if (a.type === "folder" && b.type === "folder") return a.folderId === b.folderId;
  if (a.type === "tag" && b.type === "tag") return a.tag === b.tag;
  if (a.type === "collection" && b.type === "collection") return a.id === b.id;
  return true;
}

/** Rows a folder shows in the tree; the folder itself lists the rest. */
const TREE_CHILD_LIMIT = 8;
/** Tags listed in the sidebar; the rest are a ⌘K away. */
const SIDEBAR_TAG_LIMIT = 12;
/** Recent items in the sidebar; the 全部 view lists the rest, newest first. */
const RECENT_LIMIT = 5;

function TagRowMenu(props: {
  readonly tag: string;
  readonly onRename?: (() => void) | undefined;
  readonly onDelete?: (() => void) | undefined;
}) {
  const gt = useGT();

  return (
    <Menu>
      <SidebarIconButton
        render={<MenuTrigger />}
        icon={EllipsisIcon}
        label={gt("Actions for tag {tag}", { tag: props.tag })}
        tooltip={gt("More actions")}
      />
      <ComposerPickerMenuPopup align="start" className="w-40 min-w-40">
        {props.onRename ? (
          <MenuItem onClick={props.onRename}>
            <T>Rename</T>
          </MenuItem>
        ) : null}
        {props.onDelete ? (
          <MenuItem variant="destructive" onClick={props.onDelete}>
            <T>Delete tag</T>
          </MenuItem>
        ) : null}
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

/** A sidebar group that folds away until it is wanted: its label is the toggle. */
function Fold(props: {
  label: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-4" aria-label={props.label}>
      <div className="flex h-7 items-center justify-between pr-0.5">
        <Button
          size="xs"
          variant="ghost"
          aria-expanded={props.open}
          className={cn(
            "h-7 flex-1 justify-start gap-1 px-2.5 hover:bg-transparent",
            SIDEBAR_SECTION_LABEL_CLASS_NAME,
          )}
          onClick={props.onToggle}
        >
          {props.label}
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3 transition-transform", props.open && "rotate-90")}
          />
        </Button>
        {props.action}
      </div>
      <DisclosureRegion open={props.open}>
        <SidebarMenu className="gap-0.5">{props.children}</SidebarMenu>
      </DisclosureRegion>
    </section>
  );
}
