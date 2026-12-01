// FILE: GalleryCards.tsx
// Purpose: Card parts the 资料空间 shares between its grid, canvas and search: the card button
//          itself, a folder card (what is inside peeks out of a pocket), a note's text as
//          blocks, and a picture at its own proportions.
// Layer: Space UI (gallery)

import {
  type ComponentProps,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { createClientPointMenuAnchor } from "~/lib/clientPointMenuAnchor";
import { CheckIcon, EllipsisIcon } from "~/lib/icons";
import { thumbnailWidthFor, useImageThumbnail } from "~/lib/imageThumbnails";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { cn } from "~/lib/utils";

import { ComposerPickerMenuPopup } from "../../chat/ComposerPickerMenuPopup";
import { SidebarIconButton } from "../../SidebarIconButton";
import { Button } from "../../ui/button";
import { Menu, MenuItem, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { hasSpaceItemDrag, readDraggedSpaceKeys } from "../spaceDragState";
import { spaceItemDisplayTitle, type SpaceItem } from "../spaceItems";
import { spaceItemMeta } from "../spaceKinds";
import { galleryNoteImageSrc, useGalleryAspects, useGalleryImageSource } from "./GalleryContext";
import { folderSummary, galleryClassOf, type GalleryFolder, type NoteBlock } from "./galleryModel";
import { T, useGT } from "gt-react";

const CARD_CLASS_NAME =
  "group/gallery-card relative flex h-auto min-h-0 w-full flex-col items-stretch justify-start gap-0 overflow-hidden whitespace-normal rounded-card border border-border/80 bg-card p-0 text-left font-normal text-foreground shadow-none outline-none transition-[box-shadow,border-color,transform] hover:border-border hover:bg-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-info data-pressed:bg-card [&_svg,&_[data-slot=central-icon]]:mx-0";

/** A card is one Button: the shared focus and press treatment, drawn as a card. */
export function SpaceCardButton(props: Omit<ComponentProps<typeof Button>, "variant" | "size">) {
  return <Button {...props} variant="ghost" className={cn(CARD_CLASS_NAME, props.className)} />;
}

/** The card a person just came back from or selected keeps a crisp blue outline. */
export const CARD_MARKED_CLASS_NAME = "ring-2 ring-info";

// ---------------------------------------------------------------------------------------------
// Folder

/**
 * A crafted folder card: unified smooth tab-and-body SVG silhouette (zero jagged seams),
 * gently fanned peek sheets, frosted front pocket, single-click selection, double-click open,
 * and drop-target highlighting for filing files directly into the folder.
 */
export function SpaceFolderCard(props: {
  folder: GalleryFolder;
  marked: boolean;
  selected?: boolean | undefined;
  onSelect?: ((folder: GalleryFolder, event: MouseEvent<HTMLButtonElement>) => void) | undefined;
  onOpen: (folder: GalleryFolder) => void;
  onDropKeys?: ((folder: GalleryFolder, keys: readonly string[]) => void) | undefined;
  /** 重命名 and 移到回收站 for a folder backed by a 资料空间 (not a bare 资料库 folder). */
  onRename?: ((folder: GalleryFolder) => void) | undefined;
  onTrash?: ((folder: GalleryFolder) => void) | undefined;
}) {
  const gt = useGT();

  const { folder } = props;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [dropCount, setDropCount] = useState(0);
  const dragDepthRef = useRef(0);

  // Pictures show a folder best; then a note, then whatever else it holds.
  const peeks = [
    ...folder.items.filter((item) => galleryClassOf(item) === "image").slice(0, 2),
    ...folder.items.filter((item) => galleryClassOf(item) === "note"),
    ...folder.items.filter((item) => galleryClassOf(item) === "image").slice(2),
    ...folder.items.filter((item) => galleryClassOf(item) === "other"),
  ].slice(0, 3);

  const highlighted = Boolean(props.selected || props.marked || dropActive);

  const handleDragEnter = (event: DragEvent<HTMLButtonElement>) => {
    if (!props.onDropKeys || !hasSpaceItemDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDropActive(true);
    setDropCount(readDraggedSpaceKeys(event.dataTransfer).length);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
    if (!props.onDropKeys || !hasSpaceItemDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (!dropActive) setDropActive(true);
  };

  const handleDragLeave = () => {
    if (!props.onDropKeys) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setDropActive(false);
      setDropCount(0);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    dragDepthRef.current = 0;
    setDropActive(false);
    setDropCount(0);
    if (!props.onDropKeys) return;
    const keys = readDraggedSpaceKeys(event.dataTransfer);
    if (keys.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    props.onDropKeys(folder, keys);
  };

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (props.onSelect && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      event.stopPropagation();
      props.onSelect(folder, event);
      return;
    }
    props.onOpen(folder);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (isImeComposingKeyEvent(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      props.onOpen(folder);
    }
  };

  return (
    <div
      className="group/folder-card relative"
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuAt({ x: event.clientX, y: event.clientY });
      }}
    >
      <SpaceCardButton
        className={cn(
          "relative overflow-visible rounded-card border-0 bg-transparent p-0 transition-transform duration-200 hover:border-transparent hover:bg-transparent focus-visible:ring-0 data-pressed:bg-transparent",
          dropActive && "-translate-y-0.5 scale-[1.01]",
        )}
        data-gallery-card="folder"
        data-gallery-key={folder.key}
        data-selected={props.selected ? "" : undefined}
        data-drop-active={dropActive ? "" : undefined}
        aria-label={gt("Folder {title}, {value}", {
          title: folder.title,
          value: folderSummary(folder),
        })}
        aria-selected={props.selected || undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <span
          className={cn(
            "relative flex h-[196px] w-full flex-col justify-end overflow-hidden rounded-b-card pt-6 transition-[filter] duration-200",
            highlighted
              ? "drop-shadow-md"
              : "drop-shadow-xs group-hover/gallery-card:drop-shadow-sm",
          )}
        >
          {/* Unified tab + folder shell path so border, tab shoulder, and corners stay razor smooth.
            Uses `size-full mx-0 opacity-100` so Button's `[&_svg:not([class*='size-'])]` icon
            defaults never shrink or fade the folder silhouette. */}
          <svg
            viewBox="0 0 320 196"
            preserveAspectRatio="none"
            aria-hidden
            data-folder-shell-svg
            className="pointer-events-none absolute inset-0 mx-0 size-full opacity-100"
          >
            <path
              d="M 14 1 L 106 1 C 116 1 122 6 128 14 C 133 20 138 23 147 23 L 306 23 A 13 13 0 0 1 319 36 L 319 182 A 13 13 0 0 1 306 195 L 14 195 A 13 13 0 0 1 1 182 L 1 14 A 13 13 0 0 1 14 1 Z"
              fill="var(--color-background-elevated-secondary)"
              stroke={highlighted ? "var(--color-info)" : "var(--border)"}
              strokeWidth={highlighted ? 2 : 1}
              vectorEffect="non-scaling-stroke"
              className={cn(
                "transition-[stroke,stroke-width] duration-150 group-focus-visible/gallery-card:stroke-info",
                !highlighted && "group-hover/gallery-card:stroke-foreground/25",
              )}
            />
          </svg>

          {dropActive ? (
            <span
              aria-hidden
              className="pointer-events-none absolute top-7 right-3 z-20 rounded-full bg-info px-2.5 py-0.5 text-ui-xs font-medium text-white shadow-sm"
            >
              {dropCount > 1
                ? gt("Release to move {dropCount} items", { dropCount })
                : gt("Release to move")}
            </span>
          ) : null}

          {/* Items fanning softly out of the folder pocket. */}
          <span aria-hidden className="relative z-0 mx-3.5 block flex-1 overflow-hidden">
            {peeks.length === 0 ? null : (
              <span
                className={cn(
                  "flex items-start justify-center gap-2 pt-2 transition-transform duration-300 ease-out group-hover/gallery-card:-translate-y-1.5",
                  dropActive && "-translate-y-2.5 scale-[1.02]",
                )}
              >
                {peeks.map((item, index) => (
                  <FolderPeek key={item.key} item={item} index={index} total={peeks.length} />
                ))}
              </span>
            )}
          </span>

          {/* Frosted front pocket mask cleanly clipped inside the outer stroke corners. */}
          <span
            className={cn(
              "relative z-10 mx-[1.5px] mb-[1.5px] -mt-12 flex flex-col gap-0.5 rounded-b-card border-t border-border/55 bg-card/88 px-3.5 pt-3 pb-3 shadow-xs backdrop-blur-md transition-transform duration-200",
              dropActive && "translate-y-0.5 bg-card/95",
            )}
          >
            <span className="truncate text-ui font-medium text-foreground">{folder.title}</span>
            <span className="truncate text-ui-xs text-muted-foreground">
              {folderSummary(folder)}
            </span>
          </span>
        </span>
      </SpaceCardButton>
      <span className="absolute top-8 right-2 z-20 rounded-control bg-card/90 opacity-0 backdrop-blur-sm group-hover/folder-card:opacity-100 group-focus-within/folder-card:opacity-100 has-[[data-popup-open]]:opacity-100">
        <FolderMenu {...props} at={menuAt} onCloseAt={() => setMenuAt(null)} />
      </span>
    </div>
  );
}

/** A folder card's "…" menu, also opened by a right click at the pointer. */
function FolderMenu(props: {
  folder: GalleryFolder;
  onOpen: (folder: GalleryFolder) => void;
  onRename?: ((folder: GalleryFolder) => void) | undefined;
  onTrash?: ((folder: GalleryFolder) => void) | undefined;
  at: { x: number; y: number } | null;
  onCloseAt: () => void;
}) {
  const gt = useGT();
  const { folder, at } = props;
  const anchor = useMemo(() => (at ? createClientPointMenuAnchor(at) : undefined), [at]);
  const owned = folder.spaceId !== null;
  const items = (
    <>
      <MenuItem onClick={() => props.onOpen(folder)}>
        <T>Open</T>
      </MenuItem>
      {owned && props.onRename ? (
        <MenuItem onClick={() => props.onRename?.(folder)}>
          <T>Rename</T>
        </MenuItem>
      ) : null}
      {owned && props.onTrash ? (
        <>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={() => props.onTrash?.(folder)}>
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
          label={gt("Actions for {title}", { title: folder.title })}
          tooltip={gt("More actions")}
          size="lg"
        />
        <ComposerPickerMenuPopup align="end" className="w-44 min-w-44">
          {items}
        </ComposerPickerMenuPopup>
      </Menu>
      {anchor ? (
        <Menu
          open
          onOpenChange={(open) => {
            if (!open) props.onCloseAt();
          }}
        >
          <ComposerPickerMenuPopup
            anchor={anchor}
            side="bottom"
            align="start"
            className="w-44 min-w-44"
          >
            {items}
          </ComposerPickerMenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

/** One thing peeking out of a folder: a picture, or a note as a small sheet with its title. */
function FolderPeek(props: { item: SpaceItem; index: number; total: number }) {
  const { item } = props;
  const tilt = props.total === 1 ? 0 : (props.index - (props.total - 1) / 2) * 3;
  const style: CSSProperties = {
    transform: `rotate(${tilt}deg) translateY(${Math.abs(tilt)}px)`,
  };
  const isImage = galleryClassOf(item) === "image";
  const source = useGalleryImageSource(item, { enabled: isImage });
  const fullSrc = isImage ? source.src : null;
  // A peek is about a third of a folder card, a few hundred pixels at most.
  const thumbnail = useImageThumbnail(
    fullSrc ? `${item.key}:${item.updatedAt}` : null,
    fullSrc,
    thumbnailWidthFor(160),
  );
  const src = thumbnail;
  const [brokenSrc, setBrokenSrc] = useState<string | null>(null);
  const retriedSrc = useRef<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  if (isImage) {
    // A picture stays a picture: while its address renews, the frame waits empty.
    const showImage = src !== null && brokenSrc !== src;
    return (
      <span
        style={style}
        className="block h-28 min-w-0 flex-1 overflow-hidden rounded-inline border border-border/60 bg-muted/60 shadow-xs"
      >
        {showImage ? (
          <img
            key={attempt}
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
            draggable={false}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (isDegenerateMicroImage(image.naturalWidth, image.naturalHeight)) {
                setBrokenSrc(src);
              }
            }}
            onError={() => {
              if (source.refreshGrant && retriedSrc.current !== src) {
                retriedSrc.current = src;
                void source.refreshGrant().then(() => setAttempt((count) => count + 1));
                return;
              }
              setBrokenSrc(src);
            }}
          />
        ) : null}
      </span>
    );
  }
  const Icon = spaceItemMeta(item).icon;
  return (
    <span
      style={style}
      className="flex h-28 min-w-0 flex-1 flex-col gap-1 overflow-hidden rounded-inline border border-border/60 bg-card px-2 py-1.5 shadow-xs"
    >
      <span className="flex min-w-0 items-center gap-1">
        {galleryClassOf(item) === "note" ? null : (
          <Icon className="size-3 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate text-ui-xs font-medium">{spaceItemDisplayTitle(item)}</span>
      </span>
      <span className="flex flex-col gap-1 pt-0.5">
        <span className="h-1 w-full rounded-full bg-foreground/8" />
        <span className="h-1 w-4/5 rounded-full bg-foreground/8" />
        <span className="h-1 w-3/5 rounded-full bg-foreground/8" />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Note text

export function NoteBlocks(props: { blocks: readonly NoteBlock[]; size?: "card" | "canvas" }) {
  if (isVerse(props.blocks)) return <Verse blocks={props.blocks} />;
  return (
    <span className={cn("flex flex-col", props.size === "canvas" ? "gap-1" : "gap-1.5")}>
      {props.blocks.map((block, index) => (
        <NoteBlockView key={index} block={block} />
      ))}
    </span>
  );
}

/** A poem: only short lines, the last one saying who wrote it (「—— 唐 · 王维」). */
function isVerse(blocks: readonly NoteBlock[]): boolean {
  const lines = blocks.filter((block) => block.type === "paragraph");
  return (
    lines.length >= 2 &&
    lines.length === blocks.length &&
    lines.every((block) => block.text.length <= 20) &&
    lines.at(-1)!.text.startsWith("——")
  );
}

/** Verse reads in the body colour at a step up, one line each, with air between couplets. */
function Verse(props: { blocks: readonly NoteBlock[] }) {
  const lines = props.blocks.map((block) => (block.type === "paragraph" ? block.text : ""));
  const by = lines.at(-1)!;
  return (
    <span className="flex flex-col gap-2 py-1" data-note-verse>
      {lines.slice(0, -1).map((line, index) => (
        <span key={index} className="text-ui-sm tracking-wide text-foreground">
          {line}
        </span>
      ))}
      <span className="pt-1 text-ui-xs text-muted-foreground">{by}</span>
    </span>
  );
}

function NoteBlockView(props: { block: NoteBlock }): ReactNode {
  const { block } = props;
  const body = "text-ui-xs";
  switch (block.type) {
    case "heading":
      return (
        <span className={cn(body, "font-medium text-foreground", block.level === 1 && "pt-0.5")}>
          {block.text}
        </span>
      );
    case "task":
      return (
        <span className={cn(body, "flex items-start gap-1.5 text-muted-foreground")}>
          <span
            aria-hidden
            className={cn(
              "mt-0.5 flex size-3 shrink-0 items-center justify-center rounded-full border",
              block.done ? "border-info bg-info text-white" : "border-foreground/25",
            )}
          >
            {block.done ? <CheckIcon className="size-2" /> : null}
          </span>
          <span className={cn("min-w-0", block.done && "text-muted-foreground/70")}>
            {block.text}
          </span>
        </span>
      );
    case "quote":
      return (
        <span className={cn(body, "border-s-2 border-border ps-2 text-muted-foreground italic")}>
          {block.text}
        </span>
      );
    case "bullet":
      return (
        <span className={cn(body, "flex gap-1.5 text-muted-foreground")}>
          <span aria-hidden>•</span>
          <span className="min-w-0">{block.text}</span>
        </span>
      );
    case "image": {
      const src = galleryNoteImageSrc(block.src);
      return src ? (
        <img
          src={src}
          alt={block.alt}
          className="block max-h-48 w-full rounded-inline object-cover"
          draggable={false}
        />
      ) : null;
    }
    default:
      return <span className={cn(body, "text-muted-foreground")}>{block.text}</span>;
  }
}

const NEAR_VIEWPORT_MARGIN_PX = 320;

/** Observes an element and latches true once it enters (or approaches) the viewport. */
export function useNearViewport(ref: RefObject<Element | null>, active: boolean): boolean {
  const [visible, setVisible] = useState(
    () => !active || typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const element = ref.current;
    if (!element) {
      // Initial mount before the ref attaches or non-observed wrappers: show promptly.
      setVisible(true);
      return;
    }
    // The observer answers on the next frame without forcing a layout per card.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: `${NEAR_VIEWPORT_MARGIN_PX}px` },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [active, ref]);
  return visible;
}

// ---------------------------------------------------------------------------------------------
// Picture

/** Micro images (e.g. 1x1 test pixels) cannot render a discernible cover photo when scaled up. */
export function isDegenerateMicroImage(naturalWidth: number, naturalHeight: number): boolean {
  return naturalWidth > 0 && naturalHeight > 0 && naturalWidth <= 8 && naturalHeight <= 8;
}

type PictureLoadStatus = "loading" | "loaded" | "failed" | "micro";

/** A picture at its own proportions; records them so the grid and canvas keep the shape. */
export function GalleryPicture(props: {
  item: SpaceItem;
  src: string | null;
  className?: string;
  fill?: boolean;
  /** True while a local preview grant is still being fetched. */
  loading?: boolean;
  /** True when the preview grant or image source failed to resolve. */
  error?: boolean;
  onRetrySrc?: (() => boolean | Promise<boolean> | void) | undefined;
  onFallbackChange?: ((fallback: boolean) => void) | undefined;
}) {
  const aspect = useGalleryAspects((state) => state.aspects[props.item.key]);
  const setAspect = useGalleryAspects((state) => state.setAspect);
  const [loadState, setLoadState] = useState<{
    readonly src: string | null;
    readonly status: PictureLoadStatus;
  }>({ src: props.src, status: "loading" });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const retriedSrcRef = useRef<string | null>(null);
  const status: PictureLoadStatus = loadState.src === props.src ? loadState.status : "loading";
  const showFallback = Boolean(
    props.error || status === "failed" || status === "micro" || (!props.src && !props.loading),
  );
  const { onFallbackChange, onRetrySrc, src } = props;
  const itemKey = props.item.key;
  useEffect(() => {
    onFallbackChange?.(showFallback);
  }, [onFallbackChange, showFallback]);

  const handleLoadFailure = useCallback(
    (failedSrc: string | null) => {
      if (onRetrySrc && failedSrc && retriedSrcRef.current !== failedSrc) {
        retriedSrcRef.current = failedSrc;
        void Promise.resolve(onRetrySrc())
          .then((retried) => {
            if (retried === false) setLoadState({ src: failedSrc, status: "failed" });
          })
          .catch(() => setLoadState({ src: failedSrc, status: "failed" }));
        return;
      }
      setLoadState({ src: failedSrc, status: "failed" });
    },
    [onRetrySrc],
  );

  // Synchronously reconcile already-decoded cached images so `opacity-0` can never stick.
  useLayoutEffect(() => {
    if (!src) return;
    const image = imgRef.current;
    if (!image || !image.complete) return;
    if (image.naturalWidth > 0 && image.naturalHeight > 0) {
      if (isDegenerateMicroImage(image.naturalWidth, image.naturalHeight)) {
        setLoadState({ src, status: "micro" });
        return;
      }
      setLoadState({ src, status: "loaded" });
      setAspect(itemKey, image.naturalWidth / image.naturalHeight);
      return;
    }
    handleLoadFailure(src);
  }, [handleLoadFailure, itemKey, setAspect, src]);

  const title = spaceItemDisplayTitle(props.item);
  const Icon = spaceItemMeta(props.item).icon;

  if (showFallback) {
    return (
      <span
        data-gallery-picture-fallback=""
        className={cn(
          "flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 bg-[var(--color-background-elevated-secondary)] px-3 py-4 text-center text-muted-foreground",
          props.fill && "aspect-auto h-full",
          props.className,
        )}
      >
        <Icon aria-hidden className="size-6 opacity-70" />
        <span className="max-w-full truncate text-ui-xs font-medium text-foreground/80">
          {title}
        </span>
      </span>
    );
  }

  if (!props.src) {
    return (
      <span
        data-gallery-picture-loading=""
        className={cn(
          "flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 bg-[var(--color-background-elevated-secondary)] px-3 py-4 text-center text-muted-foreground",
          props.fill && "aspect-auto h-full",
          props.className,
        )}
      >
        <Icon aria-hidden className="size-6 opacity-50" />
        <span className="max-w-full truncate text-ui-xs text-muted-foreground/80">{title}</span>
      </span>
    );
  }

  const loaded = status === "loaded";
  return (
    <span
      className={cn(
        "relative block overflow-hidden",
        props.fill ? "h-full w-full" : "w-full",
        props.className,
      )}
      style={props.fill ? undefined : { aspectRatio: String(aspect ?? 4 / 3) }}
    >
      {!loaded ? (
        <span
          aria-hidden
          data-gallery-picture-loading=""
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[var(--color-background-elevated-secondary)] px-3 text-center text-muted-foreground"
        >
          <Icon className="size-6 opacity-50" />
          <span className="max-w-full truncate text-ui-xs text-muted-foreground/80">{title}</span>
        </span>
      ) : null}
      <img
        ref={imgRef}
        src={props.src}
        alt={title}
        decoding="async"
        draggable={false}
        className={cn(
          "block h-full w-full object-cover transition-opacity duration-200",
          loaded ? "opacity-100" : "opacity-0",
        )}
        onLoad={(event) => {
          const image = event.currentTarget;
          if (isDegenerateMicroImage(image.naturalWidth, image.naturalHeight)) {
            setLoadState({ src: props.src, status: "micro" });
            return;
          }
          setLoadState({ src: props.src, status: "loaded" });
          if (image.naturalHeight > 0) {
            setAspect(props.item.key, image.naturalWidth / image.naturalHeight);
          }
        }}
        onError={() => handleLoadFailure(src)}
      />
    </span>
  );
}
