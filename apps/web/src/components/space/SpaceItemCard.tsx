// FILE: SpaceItemCard.tsx
// Purpose: One 资料空间 item as a masonry card (grid view) or a row (list view). A note card
//          is its title and text, a picture card is the picture (its name on hover), other
//          cards a preview, title and kind. Where it lives and when it changed are in the list
//          view. The actions menu appears on hover.
// Layer: Space UI

import { parseBoardItem } from "@moss/shared/spaceItems/itemData";
import { parseSheetWorkbook, readSheetRange } from "@moss/shared/spaceItems/sheetWorkbook";
import { useQuery } from "@tanstack/react-query";
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { CheckIcon, DataDashboardIcon, EllipsisIcon, PinFilledIcon } from "~/lib/icons";
import { createClientPointMenuAnchor } from "~/lib/clientPointMenuAnchor";
import { thumbnailWidthFor, useImageThumbnail } from "~/lib/imageThumbnails";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { cn } from "~/lib/utils";
import { resolveWsHttpUrl } from "~/lib/wsHttpUrl";
import { ensureNativeApi } from "~/nativeApi";

import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../chat/ComposerPickerMenuPopup";
import { LocalImagePreview } from "../LocalImagePreview";
import { PageAppThumbnail } from "../pageApps/PageAppThumbnail";
import { SidebarIconButton } from "../SidebarIconButton";
import { DashboardThumbnail } from "../spaceTypes/dashboard/DashboardPanels";
import { useSpaceItemMeta } from "../spaceTypes/dashboard/useDashboardItemMeta";
import { DesignCardPreview } from "../spaceTypes/design/DesignThumbnail";
import { SlidesCardPreview } from "../spaceTypes/slides/SlidesCardPreview";
import {
  CARD_MARKED_CLASS_NAME,
  GalleryPicture,
  NoteBlocks,
  SpaceCardButton,
  useNearViewport,
} from "./gallery/GalleryCards";
import { useGalleryImageSource, useOptionalGallery } from "./gallery/GalleryContext";
import { galleryClassOf, noteBlocks, type GalleryFolder } from "./gallery/galleryModel";
import {
  Menu,
  MenuGroup,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Button } from "../ui/button";
import {
  formatRelativeTime,
  markSpaceDashboardItem,
  spaceItemDisplayTitle,
  spaceMossMediaPath,
  type SpaceItem,
} from "./spaceItems";
import { SpaceInlineRename } from "./SpaceInlineRename";
import { isHtmlOutput, type SpaceKindMeta } from "./spaceKinds";
import { useGT, T } from "gt-react";

export interface SpaceItemActions {
  onOpen: (item: SpaceItem) => void;
  onContinueInChat?: ((item: SpaceItem) => void) | undefined;
  onSaveAsApp?: ((item: SpaceItem) => void) | undefined;
  onTogglePin?: ((item: SpaceItem) => void) | undefined;
  /** 重命名: the card's title turns into a field in place; called with the new name. */
  onRename?: ((item: SpaceItem, title: string) => void) | undefined;
  /** 管理标签: opens the tag editor for one or more items of any kind. */
  onEditTags?: ((items: readonly SpaceItem[]) => void) | undefined;
  /** Current tag when browsing a tag section, so cards offer one-click removal from it. */
  activeTag?: string | undefined;
  onRemoveActiveTag?: ((item: SpaceItem, tag: string) => void) | undefined;
  onTrash?: ((item: SpaceItem) => void) | undefined;
  folders?: readonly GalleryFolder[] | undefined;
  onMoveToFolder?:
    | ((items: readonly SpaceItem[], target: GalleryFolder | null) => void)
    | undefined;
}

const EMPTY_CARD_TAGS: readonly string[] = [];

/** Items whose name can be changed here: pages of every kind and uploaded files. */
export function canRenameSpaceItem(item: SpaceItem): boolean {
  return item.source.type === "page" || item.source.type === "library";
}

export function SpaceItemCard(
  props: SpaceItemActions & {
    item: SpaceItem;
    view: "grid" | "list";
    /** Where the item lives ("个人", a space name, or its chat). */
    place: string;
    now: number;
    /** Outlined: the item the person just came back from. */
    marked?: boolean | undefined;
    selected?: boolean | undefined;
    selectionActive?: boolean | undefined;
    onSelect?: ((item: SpaceItem, event: MouseEvent<HTMLElement>) => void) | undefined;
    onToggleSelect?: ((item: SpaceItem) => void) | undefined;
    onDragStartItem?: ((item: SpaceItem, event: DragEvent<HTMLElement>) => void) | undefined;
    onDragEndItem?: (() => void) | undefined;
    isDragging?: boolean | undefined;
  },
) {
  const gt = useGT();

  const { item } = props;
  const meta = useSpaceItemMeta(item);
  const Icon = meta.icon;
  const isDashboard = item.kind === "dashboard" || meta.icon === DataDashboardIcon;
  const time = formatRelativeTime(item.updatedAt, props.now);
  const [renaming, setRenaming] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const actions = (
    <SpaceItemMenu
      {...props}
      onStartRename={() => setRenaming(true)}
      at={menuAt}
      onCloseAt={() => setMenuAt(null)}
    />
  );
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (renaming) return;
    event.preventDefault();
    event.stopPropagation();
    setMenuAt({ x: event.clientX, y: event.clientY });
  };
  const highlighted = Boolean(props.marked || props.selected);
  const renameField = renaming ? (
    <SpaceInlineRename
      value={spaceItemDisplayTitle(item)}
      label={gt("Name")}
      onCommit={(title) => props.onRename?.(item, title)}
      onDone={() => setRenaming(false)}
      className="flex-1"
    />
  ) : null;

  useEffect(() => {
    if (item.kind === "app") {
      markSpaceDashboardItem(item.key, isDashboard);
    }
  }, [item.key, item.kind, isDashboard]);

  const imageCardRef = useRef<HTMLDivElement | null>(null);
  const gallery = useOptionalGallery();
  const itemTags = gallery ? gallery.tagsOf(item) : EMPTY_CARD_TAGS;
  const galleryKind = galleryClassOf(item);
  const wantsGridImage = props.view === "grid" && galleryKind === "image";
  const nearViewport = useNearViewport(imageCardRef, wantsGridImage);
  const imageSource = useGalleryImageSource(item, { enabled: wantsGridImage && nearViewport });
  // Grid cards paint a card-sized copy made off the UI thread, never the full picture.
  const gridImageSrc = wantsGridImage ? imageSource.src : null;
  const [cardWidth, setCardWidth] = useState(0);
  useEffect(() => {
    const node = imageCardRef.current;
    if (!wantsGridImage || !node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0]?.contentRect.width ?? 0);
      if (width > 0) setCardWidth(width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [wantsGridImage]);
  const thumbnailSrc = useImageThumbnail(
    gridImageSrc ? `${item.key}:${item.updatedAt}` : null,
    gridImageSrc,
    thumbnailWidthFor(cardWidth || 260),
  );
  const [imageFallback, setImageFallback] = useState(false);

  // One click opens, as in Claude. Ctrl/⌘/Shift click selects; once something is selected, a
  // click adds to or removes from the selection.
  const handlePrimaryClick = (event: MouseEvent<HTMLElement>) => {
    const selecting =
      event.ctrlKey || event.metaKey || event.shiftKey || props.selectionActive === true;
    if (props.onSelect && selecting) {
      event.stopPropagation();
      props.onSelect(item, event);
      return;
    }
    props.onOpen(item);
  };

  const handlePrimaryKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (isImeComposingKeyEvent(event)) return;
    if (event.key === "Enter" && !renaming) {
      event.preventDefault();
      props.onOpen(item);
    }
  };

  const dragProps =
    !renaming && props.onDragStartItem
      ? {
          draggable: true,
          onDragStart: (event: DragEvent<HTMLElement>) => props.onDragStartItem?.(item, event),
          onDragEnd: () => props.onDragEndItem?.(),
        }
      : {};

  // Positioned via CSS `top-2 left-2` and placed AFTER the card button in DOM order so
  // `[data-space-item] button` first match always refers to the card button itself.
  const selectionToggle = props.onToggleSelect ? (
    <Button
      type="button"
      size="icon-xs"
      variant="ghost"
      data-space-select-toggle
      aria-label={gt("Select {value}", { value: spaceItemDisplayTitle(item) })}
      aria-pressed={props.selected ?? false}
      className={cn(
        "absolute top-2 left-2 z-20 flex size-5 rounded-full border p-0 transition-all duration-150",
        props.selected
          ? "border-info bg-info text-white opacity-100 shadow-xs hover:bg-info hover:text-white"
          : props.selectionActive
            ? "border-foreground/30 bg-card/90 text-transparent opacity-90 shadow-xs backdrop-blur-sm hover:border-info hover:bg-card/95"
            : "border-foreground/25 bg-card/85 text-transparent opacity-0 shadow-xs backdrop-blur-sm group-hover/space-item:opacity-100 group-focus-within/space-item:opacity-100 hover:border-info hover:bg-card/95",
      )}
      onClick={(event) => {
        event.stopPropagation();
        props.onToggleSelect?.(item);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <CheckIcon aria-hidden className="size-3" />
    </Button>
  ) : null;

  if (props.view === "list") {
    return (
      <div
        role="row"
        className={cn(
          "group/space-item flex h-10 items-center gap-3 rounded-row px-2 transition-colors hover:bg-accent",
          props.selected && "bg-info/10 ring-1 ring-inset ring-info/45 hover:bg-info/12",
          props.isDragging && "opacity-50",
        )}
        data-space-item={item.key}
        data-selected={props.selected ? "" : undefined}
        onContextMenu={onContextMenu}
        {...dragProps}
      >
        {renameField ? (
          <span role="gridcell" className="flex min-w-0 flex-1 items-center gap-2.5">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {renameField}
          </span>
        ) : (
          <button
            type="button"
            role="gridcell"
            aria-selected={props.selected || undefined}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={handlePrimaryClick}
            onKeyDown={handlePrimaryKeyDown}
          >
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-ui">{spaceItemDisplayTitle(item)}</span>
            {item.pinned ? (
              <PinFilledIcon
                aria-label={gt("Favorited")}
                className="size-3 shrink-0 text-muted-foreground"
              />
            ) : null}
          </button>
        )}
        {props.onToggleSelect ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-space-select-toggle
            aria-label={gt("Select {value}", { value: spaceItemDisplayTitle(item) })}
            aria-pressed={props.selected ?? false}
            className={cn(
              "flex size-4 shrink-0 rounded-full border p-0 transition-all",
              props.selected
                ? "border-info bg-info text-white opacity-100 hover:bg-info hover:text-white"
                : props.selectionActive
                  ? "border-foreground/30 text-transparent opacity-85 hover:border-info"
                  : "border-foreground/25 text-transparent opacity-0 group-hover/space-item:opacity-100 group-focus-within/space-item:opacity-100 hover:border-info",
            )}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleSelect?.(item);
            }}
          >
            <CheckIcon aria-hidden className="size-2.5" />
          </Button>
        ) : null}
        {itemTags.length > 0 ? (
          <span role="gridcell" className="max-w-44 shrink-0 overflow-hidden max-lg:hidden">
            <CardTagPills tags={itemTags} limit={2} />
          </span>
        ) : null}
        <span
          role="gridcell"
          className="w-24 shrink-0 truncate text-ui-sm text-muted-foreground max-sm:hidden"
        >
          {meta.label}
        </span>
        <span
          role="gridcell"
          className="w-36 shrink-0 truncate text-ui-sm text-muted-foreground max-md:hidden"
        >
          {props.place}
        </span>
        <span role="gridcell" className="w-20 shrink-0 text-end text-ui-sm text-muted-foreground">
          {time}
        </span>
        <span role="gridcell" className="w-6 shrink-0">
          {actions}
        </span>
      </div>
    );
  }

  if (galleryKind === "note" || galleryKind === "image") {
    // Notes show their own text and pictures their own shape: they are what they hold.
    return (
      <div
        ref={galleryKind === "image" ? imageCardRef : undefined}
        className={cn(
          "group/space-item relative transition-[opacity,transform] duration-150",
          props.isDragging && "scale-[0.98] opacity-50",
        )}
        data-space-item={item.key}
        data-selected={props.selected ? "" : undefined}
        onContextMenu={onContextMenu}
        {...dragProps}
      >
        {galleryKind === "note" ? (
          <NoteCard
            item={item}
            tags={itemTags}
            marked={highlighted}
            selected={props.selected === true}
            selectionActive={props.selectionActive === true}
            onClick={handlePrimaryClick}
            onKeyDown={handlePrimaryKeyDown}
          />
        ) : (
          <SpaceCardButton
            className={cn(
              "border-transparent bg-muted/40",
              highlighted
                ? CARD_MARKED_CLASS_NAME
                : "ring-1 ring-inset ring-foreground/[0.06] hover:ring-foreground/15",
            )}
            aria-label={gt("Image {value}", { value: spaceItemDisplayTitle(item) })}
            aria-selected={props.selected || undefined}
            onClick={handlePrimaryClick}
            onKeyDown={handlePrimaryKeyDown}
          >
            <span data-space-card-preview="image" className="block w-full">
              <GalleryPicture
                item={item}
                src={thumbnailSrc}
                loading={imageSource.loading || (gridImageSrc !== null && thumbnailSrc === null)}
                error={imageSource.error}
                className="w-full"
                onRetrySrc={imageSource.refreshGrant}
                onFallbackChange={setImageFallback}
              />
            </span>
            {imageFallback ? (
              itemTags.length > 0 ? (
                <span className="border-t border-border/50 bg-card/80 px-2.5 py-1.5">
                  <CardTagPills tags={itemTags} limit={2} />
                </span>
              ) : null
            ) : (
              <span className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-black/60 px-3 py-2 text-white opacity-0 transition-opacity group-hover/space-item:opacity-100 group-focus-within/space-item:opacity-100">
                <span className="truncate text-ui-sm font-medium">
                  {spaceItemDisplayTitle(item)}
                </span>
                {itemTags.length > 0 ? (
                  <CardTagPills tags={itemTags} limit={3} tone="inverse" />
                ) : null}
              </span>
            )}
          </SpaceCardButton>
        )}
        {selectionToggle}
        <span className="absolute top-2 right-2 z-20 rounded-control bg-card/90 backdrop-blur-sm opacity-0 group-hover/space-item:opacity-100 group-focus-within/space-item:opacity-100 has-[[data-popup-open]]:opacity-100">
          {actions}
        </span>
        {renameField ? (
          <span className="absolute inset-x-2 top-2 z-30 flex rounded-control bg-card shadow-sm">
            {renameField}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group/space-item relative flex flex-col overflow-hidden rounded-panel border border-border/80 bg-card shadow-xs transition-[box-shadow,border-color,opacity,transform] hover:border-border hover:shadow-md",
        highlighted && CARD_MARKED_CLASS_NAME,
        props.isDragging && "scale-[0.98] opacity-50",
      )}
      data-space-item={item.key}
      data-selected={props.selected ? "" : undefined}
      onContextMenu={onContextMenu}
      {...dragProps}
    >
      {renameField ? (
        <div className="flex w-full flex-col overflow-hidden rounded-panel">
          <SpaceItemPreview item={item} meta={meta} isDashboard={isDashboard} />
          <span className="flex min-h-15 min-w-0 items-center gap-1.5 px-3 py-2.5">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            {renameField}
          </span>
        </div>
      ) : (
        <button
          type="button"
          aria-selected={props.selected || undefined}
          className="flex w-full flex-col overflow-hidden rounded-panel bg-card text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={handlePrimaryClick}
          onKeyDown={handlePrimaryKeyDown}
        >
          <SpaceItemPreview item={item} meta={meta} isDashboard={isDashboard} />
          <span className="flex min-h-15 min-w-0 flex-col justify-center gap-1 px-3 py-2.5">
            <span className="flex min-w-0 items-center gap-1.5 pr-6">
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-ui font-medium">
                {spaceItemDisplayTitle(item)}
              </span>
              {item.pinned ? (
                <PinFilledIcon
                  aria-label={gt("Favorited")}
                  className="size-3 shrink-0 text-muted-foreground"
                />
              ) : null}
            </span>
            <span className="truncate text-ui-sm text-muted-foreground">
              {meta.label} · {time}
            </span>
            {itemTags.length > 0 ? <CardTagPills tags={itemTags} limit={2} /> : null}
          </span>
        </button>
      )}
      {selectionToggle}
      <span className="absolute top-2 right-2 z-20 rounded-control bg-card/90 backdrop-blur-sm opacity-0 group-hover/space-item:opacity-100 group-focus-within/space-item:opacity-100 has-[[data-popup-open]]:opacity-100">
        {actions}
      </span>
    </div>
  );
}

/** Compact non-interactive #tag pills on cards and list rows. */
function CardTagPills(props: {
  readonly tags: readonly string[];
  readonly limit: number;
  readonly tone?: "default" | "inverse";
}) {
  const shown = props.tags.slice(0, props.limit);
  const rest = props.tags.length - shown.length;
  const pillClass =
    props.tone === "inverse"
      ? "max-w-24 truncate rounded-full bg-white/18 px-1.5 py-0.5 text-ui-xs text-white/95"
      : "max-w-24 truncate rounded-full bg-[var(--color-background-elevated-secondary)] px-1.5 py-0.5 text-ui-xs text-muted-foreground";
  return (
    <span className="flex flex-wrap items-center gap-1" data-space-card-tags>
      {shown.map((tag) => (
        <span key={tag} className={pillClass} data-space-card-tag={tag}>
          #{tag}
        </span>
      ))}
      {rest > 0 ? <span className={cn(pillClass, "tabular-nums")}>+{rest}</span> : null}
    </span>
  );
}

/** A note as a card: its title, then its own text (headings, tasks, lists, pictures). */
function NoteCard(props: {
  item: SpaceItem;
  tags: readonly string[];
  marked: boolean;
  selected?: boolean | undefined;
  /** While anything is selected every card shows its check where the icon sits. */
  selectionActive?: boolean | undefined;
  onClick: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const gt = useGT();

  const markdown = useNoteMarkdown(props.item);
  const Icon = useSpaceItemMeta(props.item).icon;
  const blocks = markdown === null ? null : noteBlocks(markdown, 12);
  return (
    <SpaceCardButton
      className={cn("max-h-96 gap-2 px-3.5 pt-3 pb-3", props.marked && CARD_MARKED_CLASS_NAME)}
      aria-selected={props.selected || undefined}
      onClick={props.onClick}
      onKeyDown={props.onKeyDown}
    >
      <span className="flex min-w-0 items-center gap-1.5 pe-7">
        {/* The type icon holds the slot the hover check takes over, so the title lines up. */}
        <Icon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-opacity group-hover/space-item:opacity-0 group-focus-within/space-item:opacity-0",
            (props.selected || props.selectionActive) && "opacity-0",
          )}
        />
        <span className="min-w-0 flex-1 truncate text-ui font-medium">
          {spaceItemDisplayTitle(props.item)}
        </span>
        {props.item.pinned ? (
          <PinFilledIcon
            aria-label={gt("Favorited")}
            className="size-3 shrink-0 text-muted-foreground"
          />
        ) : null}
      </span>
      <span data-space-card-preview="page" className="relative block min-h-0 overflow-hidden">
        {blocks === null ? (
          <span className="flex flex-col gap-1.5" aria-hidden>
            <span className="h-2 w-full rounded-full bg-foreground/6" />
            <span className="h-2 w-4/5 rounded-full bg-foreground/6" />
          </span>
        ) : (
          <NoteBlocks blocks={blocks} />
        )}
      </span>
      {props.tags.length > 0 ? (
        <span className="pt-0.5">
          <CardTagPills tags={props.tags} limit={3} />
        </span>
      ) : null}
    </SpaceCardButton>
  );
}

/** A note's text: from the 资料空间's shared reads when there are any, else read here. */
function useNoteMarkdown(item: SpaceItem): string | null {
  const gallery = useOptionalGallery();
  const shared = gallery?.noteMarkdown(item) ?? null;
  const page = item.source.type === "page" ? item.source.page : null;
  const api = ensureNativeApi();
  const query = useQuery({
    queryKey: ["space-card-page", page?.scopeSpaceId ?? "local", page?.id, page?.revision],
    queryFn: async () =>
      page
        ? ((await api.pages.read({ scopeSpaceId: page.scopeSpaceId, pageId: page.id })).content ??
          "")
        : "",
    enabled: shared === null && page !== null && typeof api.pages?.read === "function",
    staleTime: Infinity,
    retry: false,
  });
  return shared ?? query.data ?? null;
}

/**
 * Content that keeps its own light colours (a slide, a page app, a canvas picture) sits inset in
 * a quiet frame in dark mode, slightly dimmed, instead of glaring as a white block.
 */
const DARK_CONTENT_FRAME =
  "dark:bg-[var(--color-background-elevated-secondary)] dark:p-2 dark:[&>*]:overflow-hidden dark:[&>*]:rounded-control dark:[&>*]:brightness-[0.86]";

const DOT_SURFACE_STYLE: CSSProperties = {
  backgroundImage:
    "radial-gradient(circle, color-mix(in srgb, var(--foreground) 14%, transparent) 1px, transparent 1px)",
  backgroundSize: "10px 10px",
};

function PreviewFrame(props: {
  kind: string;
  className?: string;
  style?: CSSProperties | undefined;
  children: ReactNode;
}) {
  return (
    <span
      style={props.style}
      data-space-card-preview={props.kind}
      className={cn(
        "relative flex aspect-[2/1] w-full items-center justify-center overflow-hidden rounded-t-panel border-b border-border/60 bg-[var(--color-background-elevated-secondary)]",
        props.className,
      )}
    >
      {props.children}
    </span>
  );
}

/** Miniature 2:1 visual preview for cards in the 资料空间 gallery grid. */
function SpaceItemPreview({
  item,
  meta,
  isDashboard,
}: {
  item: SpaceItem;
  meta: SpaceKindMeta;
  isDashboard: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!failed && item.source.type === "output" && item.kind === "image") {
    const { output } = item.source;
    return (
      <PreviewFrame kind="image" className="block bg-muted/40">
        <LocalImagePreview
          src={output.path}
          cwd={output.workspaceRoot}
          alt={spaceItemDisplayTitle(item)}
          className="h-full w-full"
          imageClassName="h-full w-full object-cover"
          onPreviewError={() => setFailed(true)}
        />
      </PreviewFrame>
    );
  }
  const mediaPath =
    !failed && item.source.type === "library" && !item.source.item.path
      ? spaceMossMediaPath(item.source.item)
      : null;
  if (mediaPath && item.source.type === "library") {
    // An image or video made in a chat, read from Moss's media cache.
    const url = resolveWsHttpUrl(mediaPath);
    return (
      <PreviewFrame kind="image" className="block bg-muted/40">
        {item.source.item.kind === "video" ? (
          <video
            src={url}
            muted
            playsInline
            preload="metadata"
            aria-hidden
            data-space-card-video
            className="h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        ) : (
          <img
            src={url}
            alt={spaceItemDisplayTitle(item)}
            className="h-full w-full object-cover"
            onError={() => setFailed(true)}
          />
        )}
      </PreviewFrame>
    );
  }
  if (!failed && item.source.type === "library" && item.kind === "image" && item.source.item.path) {
    const { item: entry } = item.source;
    return (
      <PreviewFrame kind="image" className="block bg-muted/40">
        <LocalImagePreview
          src={entry.previewPath ?? entry.path!}
          cwd={null}
          alt={spaceItemDisplayTitle(item)}
          className="h-full w-full"
          imageClassName="h-full w-full object-cover"
          onPreviewError={() => setFailed(true)}
        />
      </PreviewFrame>
    );
  }
  if (item.source.type === "page" && item.source.page.kind === "slides") {
    return (
      <PreviewFrame
        kind="slides"
        className={cn(
          "block [&>*]:h-full [&>*]:w-full [&>*]:rounded-none [&>*]:border-0",
          DARK_CONTENT_FRAME,
        )}
      >
        <SlidesCardPreview page={item.source.page} />
      </PreviewFrame>
    );
  }
  if (item.source.type === "page" && item.source.page.kind === "design") {
    // On the design's own surface, so a design with no artboards yet looks like itself.
    return (
      <PreviewFrame
        kind="design"
        className="block [&>*]:h-full [&>*]:w-full [&>*]:rounded-none [&>*]:border-0 [&>*]:bg-transparent"
        style={DOT_SURFACE_STYLE}
      >
        <DesignCardPreview page={item.source.page} />
      </PreviewFrame>
    );
  }
  if (isDashboard) {
    return (
      <PreviewFrame kind="dashboard" className="p-2">
        <DashboardThumbnail />
      </PreviewFrame>
    );
  }
  if (item.source.type === "app") {
    return (
      <span className={cn("block", DARK_CONTENT_FRAME)}>
        <PageAppThumbnail app={item.source.app} />
      </span>
    );
  }
  if (item.source.type === "page" && item.kind === "page") {
    return <PageCardPreview page={item.source.page} />;
  }
  if (item.source.type === "page" && item.kind === "sheet") {
    return <SheetCardPreview page={item.source.page} />;
  }
  if (item.kind === "board" && item.source.type === "page") {
    return <BoardCardPreview page={item.source.page} />;
  }
  const Icon = meta.icon;
  return (
    <PreviewFrame kind={item.kind}>
      <Icon aria-hidden className="size-6 text-muted-foreground/75" />
    </PreviewFrame>
  );
}

function PageCardPreview({
  page,
}: {
  page: Extract<SpaceItem["source"], { type: "page" }>["page"];
}) {
  const api = ensureNativeApi();
  const canRead = typeof api.pages?.read === "function";
  const query = useQuery({
    queryKey: ["space-card-page", page.scopeSpaceId ?? "local", page.id, page.revision],
    queryFn: async () => {
      const result = await api.pages.read({
        scopeSpaceId: page.scopeSpaceId,
        pageId: page.id,
      });
      return result.content ?? "";
    },
    enabled: canRead,
    staleTime: Infinity,
    retry: false,
  });

  const body = (query.data ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("---"));
  // The preview reads like the page: its title on top, then its first lines.
  const lines = (
    page.title && body[0]?.replace(/^#+\s*/u, "") !== page.title
      ? [`# ${page.title}`, ...body]
      : body
  ).slice(0, 4);

  return (
    <PreviewFrame kind="page" className="items-end px-4 pt-2.5 pb-0">
      <span className="flex h-full w-full flex-col gap-1 overflow-hidden rounded-t-control border border-b-0 border-border/70 bg-background px-3 py-2 text-left shadow-xs">
        {lines.length ? (
          lines.map((line, index) => {
            const clean = line
              .replace(/^#+\s*/u, "")
              .replace(/^[-*+]\s+/u, "• ")
              .replaceAll("**", "")
              .replaceAll("`", "");
            return (
              <span
                key={index}
                className={cn(
                  "block truncate text-ui-xs leading-snug",
                  index === 0 || line.startsWith("#")
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                )}
              >
                {clean}
              </span>
            );
          })
        ) : (
          <>
            <span className="block h-2.5 w-3/5 rounded-control-xs bg-foreground/15" />
            <span className="mt-1 block h-2 w-full rounded-control-xs bg-muted-foreground/15" />
            <span className="block h-2 w-5/6 rounded-control-xs bg-muted-foreground/15" />
            <span className="block h-2 w-2/3 rounded-control-xs bg-muted-foreground/15" />
          </>
        )}
      </span>
    </PreviewFrame>
  );
}

function SheetCardPreview({
  page,
}: {
  page: Extract<SpaceItem["source"], { type: "page" }>["page"];
}) {
  const api = ensureNativeApi();
  const canRead = typeof api.pageTypes?.read === "function";
  const query = useQuery({
    queryKey: ["space-card-sheet", page.scopeSpaceId ?? "local", page.id, page.revision],
    queryFn: () =>
      api.pageTypes.read({
        scopeSpaceId: page.scopeSpaceId,
        pageId: page.id,
      }),
    enabled: canRead,
    staleTime: Infinity,
    retry: false,
  });

  let rows: string[][] = [];
  if (query.data?.data) {
    try {
      const read = readSheetRange(parseSheetWorkbook(query.data.data), undefined, "A1:D5");
      rows = read.values
        .map((row, r) =>
          row.map((value, c) =>
            value === null ? (read.formulas[r]?.[c] ? "ƒx" : "") : String(value),
          ),
        )
        .filter((row) => row.some((cell) => cell !== ""));
    } catch {
      rows = [];
    }
  }

  return (
    <PreviewFrame kind="sheet" className="p-2.5">
      <span className="block h-full w-full overflow-hidden rounded-control-xs border border-border/70 bg-background">
        {rows.length ? (
          <table className="h-full w-full table-fixed border-collapse text-left text-ui-xs">
            <tbody>
              {rows.slice(0, 4).map((row, r) => (
                <tr key={r}>
                  {row.slice(0, 4).map((cell, c) => (
                    <td
                      key={c}
                      className={cn(
                        "truncate border-r border-b border-border/60 px-1.5 py-0.5 tabular-nums last:border-r-0",
                        r === 0 && "bg-[var(--color-background-elevated-secondary)] font-medium",
                      )}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <span className="grid h-full w-full grid-cols-4 grid-rows-4">
            {Array.from({ length: 16 }, (_, idx) => (
              <span
                key={idx}
                className={cn(
                  "border-r border-b border-border/60",
                  idx < 4 && "bg-[var(--color-background-elevated-secondary)]",
                )}
              />
            ))}
          </span>
        )}
      </span>
    </PreviewFrame>
  );
}

/** A 画布 card shows the picture the canvas saved of itself; a board never drawn yet, its surface. */
function BoardCardPreview(props: { page: Extract<SpaceItem["source"], { type: "page" }>["page"] }) {
  const { page } = props;
  const query = useQuery({
    queryKey: ["board-card", page.scopeSpaceId, page.id, page.revision],
    queryFn: async () => {
      const item = await ensureNativeApi().pageTypes.read({
        scopeSpaceId: page.scopeSpaceId,
        pageId: page.id,
      });
      try {
        return item.data ? (parseBoardItem(item.data).cover ?? null) : null;
      } catch {
        return null;
      }
    },
    staleTime: Infinity,
    retry: false,
  });
  const cover = query.data ?? null;
  return (
    <PreviewFrame
      kind="board"
      className={cn("block", cover && DARK_CONTENT_FRAME)}
      style={cover ? undefined : DOT_SURFACE_STYLE}
    >
      {cover ? <img src={cover} alt="" className="h-full w-full object-cover" /> : null}
    </PreviewFrame>
  );
}

function SpaceItemMenu(
  props: SpaceItemActions & {
    item: SpaceItem;
    onStartRename: () => void;
    /** Where a right click asked for the menu; it then opens there instead of under "…". */
    at?: { x: number; y: number } | null;
    onCloseAt?: () => void;
  },
) {
  const gt = useGT();

  const { item } = props;
  const canPin =
    props.onTogglePin && (item.source.type === "page" || item.source.type === "library");
  const currentFolderKey =
    props.folders?.find((folder) => folder.items.some((entry) => entry.key === item.key))?.key ??
    null;
  const canMove =
    Boolean(props.onMoveToFolder) &&
    ((props.folders?.length ?? 0) > 0 || currentFolderKey !== null);
  const at = props.at ?? null;
  const anchor = useMemo(() => (at ? createClientPointMenuAnchor(at) : undefined), [at]);
  const items = (
    <>
      <MenuItem onClick={() => props.onOpen(item)}>
        <T>Open</T>
      </MenuItem>
      {item.sourceThreadId && props.onContinueInChat ? (
        <MenuItem onClick={() => props.onContinueInChat?.(item)}>
          <T>Continue in chat</T>
        </MenuItem>
      ) : null}
      {isHtmlOutput(item) && props.onSaveAsApp ? (
        <MenuItem onClick={() => props.onSaveAsApp?.(item)}>
          <T>Save as app page</T>
        </MenuItem>
      ) : null}
      {props.onRename && canRenameSpaceItem(item) ? (
        <MenuItem onClick={props.onStartRename}>
          <T>Rename</T>
        </MenuItem>
      ) : null}
      {canPin ? (
        <MenuItem onClick={() => props.onTogglePin?.(item)}>
          {item.pinned ? gt("Remove from favorites") : gt("Favorites")}
        </MenuItem>
      ) : null}
      {props.onEditTags ? (
        <MenuItem onClick={() => props.onEditTags?.([item])}>
          <T>Manage tags</T>
        </MenuItem>
      ) : null}
      {props.activeTag && props.onRemoveActiveTag ? (
        <MenuItem onClick={() => props.onRemoveActiveTag?.(item, props.activeTag!)}>
          <T>Remove from #</T>
          {props.activeTag}
        </MenuItem>
      ) : null}
      {canMove ? (
        <MenuSub>
          <MenuSubTrigger>
            <T>Move to folder</T>
          </MenuSubTrigger>
          <ComposerPickerMenuSubPopup className="max-h-[min(24rem,calc(100dvh-5rem))] w-52 overflow-y-auto">
            <MenuGroup>
              {props.folders?.map((folder) => {
                const inside = folder.key === currentFolderKey;
                return (
                  <MenuItem
                    key={folder.key}
                    disabled={inside}
                    onClick={() => props.onMoveToFolder?.([item], folder)}
                  >
                    <span className="flex-1 truncate">{folder.title}</span>
                    {inside ? <CheckIcon aria-hidden className="size-3.5" /> : null}
                  </MenuItem>
                );
              })}
              {currentFolderKey !== null ? (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => props.onMoveToFolder?.([item], null)}>
                    <T>Remove from folder</T>
                  </MenuItem>
                </>
              ) : null}
            </MenuGroup>
          </ComposerPickerMenuSubPopup>
        </MenuSub>
      ) : null}
      {props.onTrash ? (
        <>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={() => props.onTrash?.(item)}>
            <T>Move to trash</T>
          </MenuItem>
        </>
      ) : null}
    </>
  );
  return (
    <>
      <Menu>
        <SidebarIconButton
          render={<MenuTrigger />}
          icon={EllipsisIcon}
          label={gt("Actions for {value}", { value: spaceItemDisplayTitle(item) })}
          tooltip={gt("More actions")}
          size="lg"
        />
        <ComposerPickerMenuPopup align="end" className="w-52 min-w-52">
          {items}
        </ComposerPickerMenuPopup>
      </Menu>
      {anchor ? (
        <Menu
          open
          onOpenChange={(open) => {
            if (!open) props.onCloseAt?.();
          }}
        >
          <ComposerPickerMenuPopup
            anchor={anchor}
            side="bottom"
            align="start"
            className="w-52 min-w-52"
          >
            {items}
          </ComposerPickerMenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

/** Column headers of the list view, aligned with `SpaceItemCard`'s list row. */
export function SpaceListHeader() {
  return (
    <div
      role="row"
      className={cn(
        "flex h-8 items-center gap-3 border-b border-border px-2 text-ui-sm text-muted-foreground",
      )}
    >
      <span role="columnheader" className="min-w-0 flex-1 ps-6.5">
        <T>Name</T>
      </span>
      <span role="columnheader" className="w-24 shrink-0 max-sm:hidden">
        <T>Type</T>
      </span>
      <span role="columnheader" className="w-36 shrink-0 max-md:hidden">
        <T>location</T>
      </span>
      <span role="columnheader" className="w-20 shrink-0 text-end">
        <T>Update</T>
      </span>
      <span className="w-6 shrink-0" />
    </div>
  );
}
