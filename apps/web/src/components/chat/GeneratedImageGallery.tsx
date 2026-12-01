// FILE: GeneratedImageGallery.tsx
// Purpose: Renders the Codex generated-image gallery inline after an assistant answer.
// Layer: Web chat presentation component
// Notes: Image clicks open the shared lightbox; Canvas requests retain a safe group snapshot.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent,
  type KeyboardEvent,
  type SyntheticEvent,
} from "react";

import {
  buildLocalImageUrl,
  isMossConversationImageSource,
  localImageFileName,
} from "~/lib/localImageUrls";
import { setGeneratedImageDragData } from "~/lib/generatedImageDrag";
import { scheduleMossCanvasPrewarm } from "~/lib/mossCanvasPrewarm";
import { loadMossImageJob } from "~/lib/mossImagesClient";
import { MOSS_MEDIA_MODEL_NAMES } from "@moss/shared/mossMediaPlugins";
import { sharedCopy } from "~/lib/sharedCopy";
import type { MossLocaleCode } from "~/uiLocale";
import { useIsSharedViewer } from "~/lib/sharedViewer";
import { ImageIcon } from "~/lib/icons";
import { spaceKindMeta } from "../space/spaceKinds";
import { cn } from "~/lib/utils";
import { useTranslation } from "../../localization";
import { Button } from "../ui/button";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { GeneratedImagePreviewIcon } from "./GeneratedImagePreviewIcon";
import {
  generatedImageDisplayName,
  type GeneratedImageGallery as GeneratedImageGalleryModel,
  type GeneratedImageGalleryImage,
} from "./generatedImageGallery.logic";

/** The one 画布's icon, as the 资料空间 画布 type draws it. */
const CanvasIcon = spaceKindMeta("board").icon;
const GALLERY_GAP_PX = 8;
const GALLERY_MAX_IMAGES_PER_PAGE = 4;

// Generated-image loading-field constants. The gallery only needs the
// thumbnail/default presentation; the editor/playground variants stay out of A.
export const GENERATED_IMAGE_PENDING_DOT_SPACING_PX = 12;
export const GENERATED_IMAGE_PENDING_DOT_OPACITY_AMPLITUDE = 0.16;
export const GENERATED_IMAGE_PENDING_DOT_RADIUS = 0.55;
const GENERATED_IMAGE_PENDING_DOT_THRESHOLD = 0.03;
const GENERATED_IMAGE_PENDING_DURATION_SCALE = 1.2;
const GENERATED_IMAGE_PENDING_FIELD_SIZE_SCALE = 0.78;
const GENERATED_IMAGE_PENDING_FIRST_FIELD_WEIGHT = 1.2;
const GENERATED_IMAGE_PENDING_SECOND_FIELD_WEIGHT = 0.82;
const GENERATED_IMAGE_PENDING_DISTANCE_EXPONENT = 1.18;
const GENERATED_IMAGE_PENDING_DOT_FIELD_CSS = `
@keyframes moss-generated-image-dot-field-opacity {
  50% { opacity: .56; }
}
.moss-generated-image-pending-dots {
  opacity: .38;
  animation: 1.75s ease-in-out infinite moss-generated-image-dot-field-opacity;
  position: absolute;
  inset: 0;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to top left, transparent 0%, #000 30% 70%, transparent 100%);
  mask-image: linear-gradient(to top left, transparent 0%, #000 30% 70%, transparent 100%);
  -webkit-mask-size: 100% 100%;
  mask-size: 100% 100%;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
}
.moss-generated-image-pending-placeholder {
  background-color: var(--color-background-primary-soft-active, color-mix(in srgb, currentColor 8%, transparent));
}
.dark .moss-generated-image-pending-placeholder {
  background-color: var(--color-background-primary-ghost-hover, color-mix(in srgb, currentColor 14%, transparent));
}
.moss-generated-image-pending-dots[data-reduced-motion="true"] {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  .moss-generated-image-pending-dots { animation: none; }
}
`;

export interface GeneratedImageGalleryLayout {
  heightPx: number;
  aspectRatio: "natural" | "square";
  maxStartIndex: number;
  overflowCount: number;
  visibleCount: number;
  itemWidthsPx: number[];
}

/**
 * Gallery geometry: use natural aspect-ratio tiles while
 * they fit, otherwise expose at most four square carousel slots.
 */
export function deriveGeneratedImageGalleryLayout(input: {
  containerWidthPx: number | null;
  imageAspectRatios: ReadonlyArray<number>;
  minimumSlotCount?: number;
}): GeneratedImageGalleryLayout {
  const ratios = input.imageAspectRatios.map((ratio) =>
    Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
  );
  const itemCount = ratios.length;
  const minimumSlotCount = Math.max(0, input.minimumSlotCount ?? 0);
  const width =
    input.containerWidthPx === null ? 0 : Math.max(0, Math.floor(input.containerWidthPx));
  const slotCount = Math.max(itemCount, minimumSlotCount);
  const naturalHeight =
    width === 0
      ? 0
      : slotCount === 1
        ? width / (ratios[0] ?? 1)
        : Math.max((width - GALLERY_GAP_PX * (GALLERY_MAX_IMAGES_PER_PAGE - 1)) / 4, 0);
  const naturalWidths = ratios.map((ratio) => ratio * naturalHeight);
  const naturalTotalWidth =
    naturalWidths.reduce((total, itemWidth) => total + itemWidth, 0) +
    Math.max(itemCount - 1, 0) * GALLERY_GAP_PX;

  if (input.containerWidthPx === null || naturalTotalWidth <= width) {
    return {
      heightPx: naturalHeight,
      aspectRatio: "natural",
      maxStartIndex: 0,
      overflowCount: 0,
      visibleCount: itemCount,
      itemWidthsPx: naturalWidths,
    };
  }

  const visibleCount = Math.min(itemCount, GALLERY_MAX_IMAGES_PER_PAGE);
  const overflowCount = Math.max(itemCount - visibleCount, 0);
  const squareWidth = Math.max((width - GALLERY_GAP_PX * 3) / 4, 0);
  return {
    heightPx: squareWidth,
    aspectRatio: "square",
    maxStartIndex: overflowCount,
    overflowCount,
    visibleCount,
    itemWidthsPx: ratios.map(() => squareWidth),
  };
}

export interface GeneratedImageGalleryProps {
  gallery: GeneratedImageGalleryModel;
  cwd: string | undefined;
  onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  /** Asks the agent to make a failed image or video again (a new turn; never automatic). */
  onRetry?: ((media: "image" | "video") => void) | undefined;
  className?: string | undefined;
}

export function resolveGeneratedImageGalleryGroup(
  input: Pick<GeneratedImageGalleryModel, "turnId" | "createdAt" | "images">,
): {
  groupId: string;
  createdAt: string | null;
} {
  return {
    groupId: input.turnId
      ? String(input.turnId)
      : `generated-image-gallery:${input.images[0]?.id ?? "unknown"}`,
    createdAt: input.createdAt,
  };
}

const accountRestoreRetryDelays = [500, 1_500, 4_000, 12_000, 30_000];

function GalleryImage({
  imagePath,
  cwd,
  reloadKey,
  onLoad,
  onError,
  onGiveUp,
  ...props
}: Omit<ComponentProps<"img">, "src"> & {
  readonly imagePath: string;
  readonly cwd: string | undefined;
  /** A person's reload: a new key asks for the file again, bypassing the cache. */
  readonly reloadKey?: number | undefined;
  /** Called when loading failed and no automatic retry follows. */
  readonly onGiveUp?: (() => void) | undefined;
}) {
  const base = buildLocalImageUrl({ src: imagePath, cwd });
  const [retry, setRetry] = useState({ base, count: 0 });
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const count = retry.base === base ? retry.count : 0;
  const url =
    count === 0 && !reloadKey
      ? base
      : buildLocalImageUrl({
          src: imagePath,
          cwd,
          cacheKey: reloadKey ? `${reloadKey}.${count}` : count,
        });
  const autoRetries = isMossConversationImageSource(imagePath);
  useEffect(() => {
    // A restored chat can paint before its desktop account has been authenticated.
    const delay = accountRestoreRetryDelays[count];
    if (!autoRetries || failedUrl !== url || delay === undefined) return;
    const timer = window.setTimeout(() => setRetry({ base, count: count + 1 }), delay);
    return () => window.clearTimeout(timer);
  }, [autoRetries, base, count, failedUrl, url]);
  return (
    <img
      {...props}
      src={url}
      onError={(event) => {
        setFailedUrl(url);
        onError?.(event);
        if (!autoRetries || accountRestoreRetryDelays[count] === undefined) onGiveUp?.();
      }}
      onLoad={(event) => {
        setFailedUrl(null);
        onLoad?.(event);
      }}
    />
  );
}

export function GeneratedImageGallery({
  gallery,
  cwd,
  onImageExpand,
  onRetry,
  className,
}: GeneratedImageGalleryProps) {
  const { t, format, locale } = useTranslation();
  // The canvas edits the owner's own files; a shared conversation's guest zooms the image
  // instead (the click on the image itself opens it the same way for both).
  const sharedViewer = useIsSharedViewer();
  const hasFinishedImage = gallery.images.length > 0;
  // A finished image is when Canvas is likely to be opened next: warm it while idle.
  useEffect(() => {
    if (hasFinishedImage && !sharedViewer) scheduleMossCanvasPrewarm();
  }, [hasFinishedImage, sharedViewer]);
  const containerRef = useRef<HTMLDivElement>(null);
  const thumbnailsRef = useRef<HTMLDivElement>(null);
  const [containerWidthPx, setContainerWidthPx] = useState<number | null>(null);
  const [imageAspectRatios, setImageAspectRatios] = useState<Record<string, number>>({});
  const { groupId, createdAt } = resolveGeneratedImageGalleryGroup(gallery);
  const [selection, setSelection] = useState<{ groupId: string; imageId: string } | null>(null);
  // Stable identities preserve the reader's choice while streamed results arrive
  // or are reordered. A different turn must not inherit the previous selection.
  const selectedImage =
    (selection?.groupId === groupId
      ? gallery.images.find((image) => image.id === selection.imageId)
      : undefined) ?? gallery.images[0];
  const selectedImageIndex = gallery.images.findIndex((image) => image.id === selectedImage?.id);
  const showThumbnails = gallery.images.length + gallery.pendingImageCount > 1;
  // A lone pending image takes the shape and size the finished image will
  // have, so the result replaces the placeholder in place without a jump.
  const videoRatio = 16 / 9;
  const selectedAspectRatio = selectedImage
    ? (imageAspectRatios[selectedImage.id] ?? (selectedImage.media === "video" ? videoRatio : 1))
    : (gallery.pendingAspectRatio ??
      (gallery.pendingMedia === "video" || gallery.failed?.media === "video" ? videoRatio : 1));
  usePendingMossJobsResume(sharedViewer ? undefined : gallery.pendingJobIds);
  const imageWidthClassName =
    selectedAspectRatio >= 2
      ? "max-w-full"
      : selectedAspectRatio >= 1
        ? "max-w-[480px]"
        : "max-w-[400px]";
  const layout = deriveGeneratedImageGalleryLayout({
    containerWidthPx,
    imageAspectRatios: [selectedAspectRatio],
  });
  const selectImage = useCallback(
    (imageId: string) => setSelection({ groupId, imageId }),
    [groupId],
  );
  useEffect(() => {
    const imageId = selectedImage?.id;
    setSelection((current) =>
      imageId
        ? current?.groupId === groupId && current.imageId === imageId
          ? current
          : { groupId, imageId }
        : null,
    );
  }, [groupId, selectedImage?.id]);

  const measure = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    const nextWidth = Math.floor(node.getBoundingClientRect().width);
    setContainerWidthPx((current) => (current === nextWidth ? current : nextWidth));
  }, []);

  useEffect(() => {
    measure();
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    let pendingFrame: number | null = null;
    const scheduleMeasure = () => {
      if (pendingFrame !== null) return;
      pendingFrame = window.requestAnimationFrame(() => {
        pendingFrame = null;
        measure();
      });
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (pendingFrame !== null) {
        window.cancelAnimationFrame(pendingFrame);
        pendingFrame = null;
      }
    };
  }, [measure]);

  useLayoutEffect(() => {
    const rail = thumbnailsRef.current;
    const selected = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rail || !selected) return;
    const top = selected.offsetTop;
    if (top < rail.scrollTop || top + selected.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top - (rail.clientHeight - selected.offsetHeight) / 2;
    }
  }, [gallery.images.length, gallery.pendingImageCount, layout.heightPx, selectedImage?.id]);

  const handleThumbnailKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const lastIndex = gallery.images.length - 1;
    const nextIndex =
      event.key === "ArrowUp"
        ? Math.max(0, index - 1)
        : event.key === "ArrowDown"
          ? Math.min(lastIndex, index + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? lastIndex
              : null;
    if (nextIndex === null) return;
    event.preventDefault();
    const next = gallery.images[nextIndex];
    if (!next) return;
    selectImage(next.id);
    thumbnailsRef.current
      ?.querySelectorAll<HTMLButtonElement>("button")
      [nextIndex]?.focus({ preventScroll: true });
  };

  const onAspectRatioChange = useCallback((id: string, ratio: number) => {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    setImageAspectRatios((current) =>
      current[id] === ratio ? current : { ...current, [id]: ratio },
    );
  }, []);

  const openImage = useCallback(
    (image: GeneratedImageGalleryImage, initialView?: "playground") => {
      const imageIndex = gallery.images.findIndex((candidate) => candidate.id === image.id);
      if (imageIndex < 0 || !onImageExpand) return;
      onImageExpand({
        images: gallery.images.map((candidate) => ({
          src: buildLocalImageUrl({ src: candidate.path, cwd }),
          name: localImageFileName(candidate.path) || t("chat.markdown.generatedImage.defaultAlt"),
        })),
        index: imageIndex,
        generated: {
          kind: "generated-image",
          groupId,
          createdAt,
          images: gallery.images.map((candidate, candidateIndex) => ({
            id: candidate.id,
            path: candidate.path,
            name: generatedImageDisplayName({
              path: candidate.path,
              createdAt,
              index: candidateIndex,
              count: gallery.images.length,
              locale,
              format: (time) => format("chat.markdown.generatedImage.timedName", { time }),
              fallback: t("chat.markdown.generatedImage.defaultAlt"),
            }),
          })),
          activeImageId: image.id,
          index: imageIndex,
          cwd,
          ...(initialView ? { initialView } : {}),
        },
      });
    },
    [createdAt, cwd, format, gallery.images, groupId, locale, onImageExpand, t],
  );

  return (
    <div
      className={cn("flex w-full min-w-0 items-start gap-2", className)}
      data-testid="generated-image-gallery"
      data-gallery-layout={showThumbnails ? "thumbnails" : "natural"}
      data-selected-image-id={selectedImage?.id}
    >
      {gallery.pendingImageCount > 0 || gallery.failed ? (
        <style>{GENERATED_IMAGE_PENDING_DOT_FIELD_CSS}</style>
      ) : null}
      <div
        ref={containerRef}
        className={cn(
          "group/generated-image-gallery-controls relative min-w-0 flex-1",
          imageWidthClassName,
        )}
        style={{ height: layout.heightPx }}
      >
        {selectedImage?.media === "video" ? (
          <GeneratedVideoTile
            key={selectedImage.id}
            video={selectedImage}
            alt={format("chat.generatedVideo.alt", { videoNumber: selectedImageIndex + 1 })}
            cwd={cwd}
            widthPx={layout.itemWidthsPx[0] ?? 0}
            heightPx={layout.heightPx}
            onAspectRatioChange={onAspectRatioChange}
          />
        ) : selectedImage ? (
          <GeneratedImageGalleryTile
            key={selectedImage.id}
            image={selectedImage}
            alt={format("chat.generatedImage.alt", { imageNumber: selectedImageIndex + 1 })}
            imageNumber={selectedImageIndex + 1}
            cwd={cwd}
            widthPx={layout.itemWidthsPx[0] ?? 0}
            heightPx={layout.heightPx}
            onAspectRatioChange={onAspectRatioChange}
            onOpen={() => openImage(selectedImage)}
            onOpenCanvas={
              onImageExpand && !sharedViewer
                ? () => openImage(selectedImage, "playground")
                : undefined
            }
          />
        ) : gallery.pendingImageCount > 0 ? (
          <div
            data-testid="generated-image-pending"
            data-pending-media={gallery.pendingMedia ?? "image"}
          >
            <GeneratedImagePendingPlaceholder
              label={t(
                gallery.pendingMedia === "video"
                  ? "chat.generatedVideo.loadingLabel"
                  : "chat.generatedImage.loadingLabel",
              )}
              widthPx={layout.itemWidthsPx[0] ?? layout.heightPx}
              heightPx={layout.heightPx}
              startedAt={gallery.createdAt}
              media={gallery.pendingMedia}
              stage={gallery.pendingStage}
              modelLabel={mossMediaModelLabel(gallery.pendingModelId, locale)}
            />
          </div>
        ) : gallery.failed ? (
          <GeneratedMediaFailedCard
            media={gallery.failed.media ?? "image"}
            widthPx={layout.itemWidthsPx[0] ?? layout.heightPx}
            heightPx={layout.heightPx}
            onRetry={onRetry && !sharedViewer ? onRetry : undefined}
          />
        ) : null}
      </div>
      {showThumbnails ? (
        <div
          ref={thumbnailsRef}
          role="group"
          aria-label={t("chat.generatedImage.preview.rail")}
          data-testid="generated-image-thumbnails"
          className="relative flex shrink-0 flex-col gap-2 overflow-y-auto overscroll-contain p-1"
          style={{ maxHeight: layout.heightPx }}
        >
          {gallery.images.map((image, index) => (
            <button
              key={image.id}
              type="button"
              className={cn(
                "flex size-14 shrink-0 cursor-interaction overflow-hidden rounded-card border border-border bg-surface outline-none focus-visible:ring-2 focus-visible:ring-ring",
                image.id === selectedImage?.id &&
                  "ring-2 ring-[color:var(--color-accent-blue,#339cff)] focus-visible:ring-[color:var(--color-accent-blue,#339cff)]",
              )}
              aria-label={format("chat.generatedImage.showImage", { imageNumber: index + 1 })}
              aria-pressed={image.id === selectedImage?.id}
              data-testid="generated-image-thumbnail"
              data-image-id={image.id}
              onClick={() => selectImage(image.id)}
              onKeyDown={(event) => handleThumbnailKeyDown(event, index)}
            >
              <GalleryImage
                imagePath={image.path}
                cwd={cwd}
                alt=""
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </button>
          ))}
          {Array.from({ length: gallery.pendingImageCount }, (_, index) => (
            <div
              key={`pending-${index}`}
              data-testid="generated-image-pending"
              aria-hidden={gallery.images.length === 0 || index > 0 ? true : undefined}
              className="size-14 shrink-0 overflow-hidden rounded-card"
            >
              <GeneratedImagePendingPlaceholder
                label={t("chat.generatedImage.loadingLabel")}
                widthPx={56}
                heightPx={56}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function GeneratedImageGalleryTile(props: {
  image: GeneratedImageGalleryImage;
  alt: string;
  imageNumber: number;
  cwd: string | undefined;
  widthPx: number;
  heightPx: number;
  onAspectRatioChange: (id: string, ratio: number) => void;
  onOpen: () => void;
  onOpenCanvas?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const {
    image,
    alt,
    imageNumber,
    cwd,
    widthPx,
    heightPx,
    onAspectRatioChange,
    onOpen,
    onOpenCanvas,
  } = props;
  const previewUrl = buildLocalImageUrl({ src: image.path, cwd });
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const imageLoaded = loadedUrl === previewUrl;
  // An image that cannot be fetched says so, with its file name and a reload,
  // instead of leaving an empty box.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const loadFailed = failedUrl === previewUrl && !imageLoaded;
  const [reloadKey, setReloadKey] = useState(0);
  const fileName = localImageFileName(image.path) || alt;
  const handleLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const target = event.currentTarget;
    if (target.naturalWidth > 0 && target.naturalHeight > 0) {
      setLoadedUrl(previewUrl);
      setFailedUrl(null);
      onAspectRatioChange(image.id, target.naturalWidth / target.naturalHeight);
    }
  };
  const handleDragStart = (event: DragEvent<HTMLImageElement>) => {
    const dataTransfer = event.dataTransfer;
    if (!dataTransfer) return;
    if (!setGeneratedImageDragData(dataTransfer, { src: previewUrl, imageNumber })) {
      event.preventDefault();
    }
  };

  return (
    <div
      className="group/generated-image-preview relative shrink-0"
      data-image-transparency-backdrop-scope=""
      style={{ height: heightPx, width: widthPx }}
    >
      <button
        type="button"
        className="h-full w-full shrink-0 cursor-interaction overflow-hidden rounded-card bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="generated-image-preview"
        data-image-id={image.id}
        data-generated-image-context-source={imageLoaded ? image.path : undefined}
        data-generated-image-context-name={
          imageLoaded ? localImageFileName(image.path) || alt : undefined
        }
        aria-label={alt}
        onClick={onOpen}
      >
        <GalleryImage
          imagePath={image.path}
          cwd={cwd}
          reloadKey={reloadKey}
          alt={alt}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable
          className={cn(
            "block h-full w-full object-contain image-transparency-backdrop",
            loadFailed && "invisible",
          )}
          onLoad={handleLoad}
          onError={() => setLoadedUrl(null)}
          onGiveUp={() => setFailedUrl(previewUrl)}
          onDragStart={handleDragStart}
        />
      </button>
      {loadFailed ? (
        <div
          data-testid="generated-image-load-failed"
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-card border border-border bg-surface px-4 text-center text-ui-sm text-muted-foreground"
        >
          <ImageIcon aria-hidden className="size-5 text-muted-foreground/70" />
          <span className="text-foreground">{t("chat.generatedImage.loadFailed")}</span>
          <span
            className="max-w-full truncate font-chat-code text-ui-xs"
            data-testid="generated-image-load-failed-name"
            data-translation-skip="true"
            title={image.path}
          >
            {fileName}
          </span>
          <Button
            variant="outline"
            size="xs"
            className="mt-1"
            data-testid="generated-image-reload"
            onClick={() => {
              setFailedUrl(null);
              setReloadKey((key) => key + 1);
            }}
          >
            {t("chat.generatedImage.reload")}
          </Button>
        </div>
      ) : null}
      {imageLoaded && onOpenCanvas ? (
        <div className="pointer-events-none absolute end-2 bottom-2 z-10 opacity-0 group-focus-within/generated-image-gallery-controls:pointer-events-auto group-focus-within/generated-image-gallery-controls:opacity-100 group-hover/generated-image-gallery-controls:pointer-events-auto group-hover/generated-image-gallery-controls:opacity-100 print:hidden">
          <Button
            variant="ghost"
            size="xs"
            shape="capsule"
            className="bg-black/60 text-white hover:bg-black/75 hover:text-white"
            data-testid="generated-image-open-canvas"
            onClick={onOpenCanvas}
          >
            <CanvasIcon className="size-4" />
            {t("chat.generatedImage.canvas")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// A quiet caption that moves on as the wait grows, so a slow image still reads
// as progress. Stages start at these elapsed times; each change fades over 500 ms.
const GENERATED_IMAGE_STAGE_STARTS_MS = [0, 10_000, 20_000, 30_000, 45_000] as const;
const GENERATED_IMAGE_STAGE_KEYS = [
  "chat.generatedImage.stage.0",
  "chat.generatedImage.stage.1",
  "chat.generatedImage.stage.2",
  "chat.generatedImage.stage.3",
  "chat.generatedImage.stage.4",
] as const;
const GENERATED_IMAGE_STAGE_FADE_MS = 500;

export function generatedImagePendingStage(startedAt: string, nowMs: number): number {
  const start = Date.parse(startedAt);
  const elapsed = Number.isFinite(start) ? Math.max(0, nowMs - start) : 0;
  return Math.max(0, GENERATED_IMAGE_STAGE_STARTS_MS.filter((at) => elapsed >= at).length - 1);
}

function GeneratedImagePendingCaption(props: { startedAt: string }) {
  const { t } = useTranslation();
  const [stage, setStage] = useState(() => generatedImagePendingStage(props.startedAt, Date.now()));
  const [shownStage, setShownStage] = useState(stage);
  useEffect(() => {
    const update = () => setStage(generatedImagePendingStage(props.startedAt, Date.now()));
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [props.startedAt]);
  useEffect(() => {
    if (shownStage === stage) return;
    // Swap the words once the old ones have faded out (also without motion).
    const timer = window.setTimeout(() => setShownStage(stage), GENERATED_IMAGE_STAGE_FADE_MS);
    return () => window.clearTimeout(timer);
  }, [shownStage, stage]);
  return (
    <span
      aria-hidden="true"
      data-testid="generated-image-pending-caption"
      className="pointer-events-none absolute top-3 left-4 z-10 select-none text-ui-sm text-muted-foreground"
    >
      <span
        className="inline-block opacity-100 transition-opacity duration-500 ease-linear data-[changing=true]:opacity-0 motion-reduce:transition-none"
        data-changing={shownStage !== stage ? "true" : undefined}
      >
        {t(GENERATED_IMAGE_STAGE_KEYS[shownStage] ?? GENERATED_IMAGE_STAGE_KEYS[0])}
      </span>
    </span>
  );
}

/** Whole minutes and seconds since a wait began, never negative. */
export function generatedVideoWaited(startedAt: string, nowMs: number) {
  const start = Date.parse(startedAt);
  const seconds = Number.isFinite(start) ? Math.max(0, Math.floor((nowMs - start) / 1000)) : 0;
  return { minutes: Math.floor(seconds / 60), seconds: seconds % 60 };
}

// A video takes minutes. The caption says a video is being made, how long that usually
// takes, and how long this one has been going, so a long wait never looks stuck or done.
/** The Moss model's name in the reader's language, or undefined for an unknown id. */
export function mossMediaModelLabel(
  modelId: string | undefined,
  locale: MossLocaleCode,
): string | undefined {
  const names = modelId ? MOSS_MEDIA_MODEL_NAMES[modelId] : undefined;
  return names ? sharedCopy(names.en, names.zhCN, locale) : undefined;
}

function GeneratedVideoPendingCaption(props: {
  startedAt: string;
  stage?: "queued" | "running" | undefined;
  modelLabel?: string | undefined;
}) {
  const { t, format } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span
      data-testid="generated-video-pending-caption"
      data-stage={props.stage ?? "running"}
      className="pointer-events-none absolute top-3 left-4 z-10 flex select-none flex-col gap-0.5 text-ui-sm text-muted-foreground"
    >
      <span>
        {t("chat.generatedVideo.making")}
        {props.modelLabel ? ` · ${props.modelLabel}` : ""}
      </span>
      <span className="tabular-nums" data-testid="generated-video-waited">
        {t(props.stage === "queued" ? "chat.generatedVideo.queued" : "chat.generatedVideo.usually")}
        {" · "}
        {format("chat.generatedVideo.waited", generatedVideoWaited(props.startedAt, now))}
      </span>
    </span>
  );
}

/** A Moss job that made nothing: the card says so in place and offers to try again. */
function GeneratedMediaFailedCard(props: {
  media: "image" | "video";
  widthPx: number;
  heightPx: number;
  onRetry?: ((media: "image" | "video") => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <div
      data-testid="generated-media-failed"
      data-media={props.media}
      role="status"
      className="moss-generated-image-pending-placeholder flex flex-col items-center justify-center gap-2 rounded-card text-ui-sm text-muted-foreground"
      style={{ height: props.heightPx, width: props.widthPx }}
    >
      <span>
        {t(
          props.media === "video"
            ? "chat.generatedMedia.failedVideo"
            : "chat.generatedMedia.failedImage",
        )}
      </span>
      {props.onRetry ? (
        <Button
          variant="outline"
          size="xs"
          data-testid="generated-media-retry"
          onClick={() => props.onRetry?.(props.media)}
        >
          {t("chat.generatedMedia.retry")}
        </Button>
      ) : null}
    </div>
  );
}

/** How often a reopened chat asks Moss about a job it still shows as pending. */
export const PENDING_MOSS_JOB_RESUME_MS = 20_000;

/**
 * A pending Moss image or video asks Moss about its job: once when the chat opens, then now
 * and then. Asking resumes a job that a restart left unobserved (Moss follows it and the
 * finished result replaces the placeholder). It reads the saved job; it never submits one.
 */
function usePendingMossJobsResume(jobIds: readonly string[] | undefined) {
  const key = jobIds?.join(",") ?? "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const ask = () => {
      for (const jobId of key.split(","))
        void loadMossImageJob(jobId, controller.signal).catch(() => undefined);
    };
    ask();
    const timer = window.setInterval(ask, PENDING_MOSS_JOB_RESUME_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [key]);
}

function GeneratedVideoTile(props: {
  video: GeneratedImageGalleryImage;
  alt: string;
  cwd: string | undefined;
  widthPx: number;
  heightPx: number;
  onAspectRatioChange: (id: string, ratio: number) => void;
}) {
  const { video, onAspectRatioChange } = props;
  return (
    <div className="relative shrink-0" style={{ height: props.heightPx, width: props.widthPx }}>
      <video
        src={buildLocalImageUrl({ src: video.path, cwd: props.cwd })}
        controls
        playsInline
        preload="metadata"
        aria-label={props.alt}
        data-testid="generated-video"
        data-video-id={video.id}
        className="block h-full w-full rounded-card bg-black object-contain"
        onLoadedMetadata={(event) => {
          const target = event.currentTarget;
          if (target.videoWidth > 0 && target.videoHeight > 0)
            onAspectRatioChange(video.id, target.videoWidth / target.videoHeight);
        }}
      />
    </div>
  );
}

function GeneratedImagePendingPlaceholder(props: {
  label: string;
  widthPx: number;
  heightPx: number;
  /** When set, the placeholder shows the staged caption for a wait that began then. */
  startedAt?: string;
  /** A video says so, and how long it usually takes, instead of the image stages. */
  media?: "video" | undefined;
  stage?: "queued" | "running" | undefined;
  modelLabel?: string | undefined;
}) {
  const fieldRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true,
  );

  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const handleChange = () => setReducedMotion(media.matches);
    media.addEventListener?.("change", handleChange);
    return () => media.removeEventListener?.("change", handleChange);
  }, []);

  useEffect(() => {
    const field = fieldRef.current;
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!field || !canvas || !context) return;
    const isAnimating = !reducedMotion;
    const durations = {
      offsetX1: generatedImagePendingDuration(4_500),
      offsetY1: generatedImagePendingDuration(6_330),
      offsetX2: generatedImagePendingDuration(5_600),
      offsetY2: generatedImagePendingDuration(5_750),
      fieldSize1: generatedImagePendingDuration(3_600),
      fieldSize2: generatedImagePendingDuration(2_400),
    };
    const phases = {
      offsetX1: Math.random(),
      offsetY1: Math.random(),
      offsetX2: Math.random(),
      offsetY2: Math.random(),
      fieldSize1: Math.random(),
      fieldSize2: Math.random(),
    };
    const bounds = {
      x1Start: generatedImagePendingRandomRange(0.1, 0.32),
      x1End: generatedImagePendingRandomRange(0.68, 0.9),
      y1Start: generatedImagePendingRandomRange(0.1, 0.32),
      y1End: generatedImagePendingRandomRange(0.68, 0.9),
      x2Start: generatedImagePendingRandomRange(0.68, 0.9),
      x2End: generatedImagePendingRandomRange(0.1, 0.32),
      y2Start: generatedImagePendingRandomRange(0.68, 0.9),
      y2End: generatedImagePendingRandomRange(0.1, 0.32),
    };
    const fieldSizeRange = {
      firstStart: generatedImagePendingRandomRange(0.42, 0.52),
      firstEnd: generatedImagePendingRandomRange(0.62, 0.75),
      secondStart: generatedImagePendingRandomRange(0.5, 0.62),
      secondEnd: generatedImagePendingRandomRange(0.74, 0.9),
    };
    let frame: number | null = null;
    let lastFrameMs = 0;
    let firstFrameMs: number | null = null;
    let geometry: {
      width: number;
      height: number;
      dpr: number;
      spacing: number;
      xPositions: Float32Array;
      yPositions: Float32Array;
      xNormals: Float32Array;
      yNormals: Float32Array;
    } | null = null;

    const measure = () => {
      const rect = field.getBoundingClientRect();
      const width = Math.max(0, Math.floor(rect.width || props.widthPx));
      const height = Math.max(0, Math.floor(rect.height || props.heightPx));
      if (width === 0 || height === 0) {
        geometry = null;
        return;
      }
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      const spacing = Math.max(1, GENERATED_IMAGE_PENDING_DOT_SPACING_PX / dpr);
      const columns = Math.max(1, Math.floor(width / spacing));
      const rows = Math.max(1, Math.floor(height / spacing));
      const xOffset = (width - (columns - 1) * spacing) * 0.5;
      const yOffset = (height - (rows - 1) * spacing) * 0.5;
      const xPositions = new Float32Array(columns);
      const yPositions = new Float32Array(rows);
      const xNormals = new Float32Array(columns);
      const yNormals = new Float32Array(rows);
      for (let index = 0; index < columns; index += 1) {
        xPositions[index] = xOffset + index * spacing;
        xNormals[index] = columns === 1 ? 0.5 : index / (columns - 1);
      }
      for (let index = 0; index < rows; index += 1) {
        yPositions[index] = yOffset + index * spacing;
        yNormals[index] = rows === 1 ? 0.5 : index / (rows - 1);
      }
      geometry = {
        width,
        height,
        dpr,
        spacing,
        xPositions,
        yPositions,
        xNormals,
        yNormals,
      };
    };

    const draw = (timeMs: number) => {
      if (geometry === null) measure();
      if (geometry === null) return;
      if (isAnimating && lastFrameMs !== 0 && timeMs - lastFrameMs < 33.333333333333336) {
        frame = window.requestAnimationFrame(draw);
        return;
      }
      lastFrameMs = timeMs;
      firstFrameMs ??= timeMs;
      const elapsedMs = isAnimating ? timeMs - firstFrameMs : 0;
      const phase = (duration: number, offset: number) =>
        generatedImagePendingTriangleWave(elapsedMs / duration + offset);
      const fieldOneX = generatedImagePendingLerp(
        bounds.x1Start,
        bounds.x1End,
        generatedImagePendingCubicEase(phase(durations.offsetX1, phases.offsetX1)),
      );
      const fieldOneY = generatedImagePendingLerp(
        bounds.y1Start,
        bounds.y1End,
        generatedImagePendingSmoothstep(phase(durations.offsetY1, phases.offsetY1)),
      );
      const fieldTwoX = generatedImagePendingLerp(
        bounds.x2Start,
        bounds.x2End,
        generatedImagePendingCubicEase(phase(durations.offsetX2, phases.offsetX2)),
      );
      const fieldTwoY = generatedImagePendingLerp(
        bounds.y2Start,
        bounds.y2End,
        generatedImagePendingSmoothstep(phase(durations.offsetY2, phases.offsetY2)),
      );
      const firstSize =
        GENERATED_IMAGE_PENDING_FIELD_SIZE_SCALE *
        generatedImagePendingLerp(
          fieldSizeRange.firstStart,
          fieldSizeRange.firstEnd,
          generatedImagePendingSmoothstep(phase(durations.fieldSize1, phases.fieldSize1)),
        );
      const secondSize =
        GENERATED_IMAGE_PENDING_FIELD_SIZE_SCALE *
        generatedImagePendingLerp(
          fieldSizeRange.secondStart,
          fieldSizeRange.secondEnd,
          generatedImagePendingSmoothstep(phase(durations.fieldSize2, phases.fieldSize2)),
        );
      const tau = Math.PI * 2;
      const radius = Math.max(
        GENERATED_IMAGE_PENDING_DOT_RADIUS,
        geometry.spacing * 0.5 * GENERATED_IMAGE_PENDING_DOT_OPACITY_AMPLITUDE,
      );
      context.save();
      context.setTransform(geometry.dpr, 0, 0, geometry.dpr, 0, 0);
      context.clearRect(0, 0, geometry.width, geometry.height);
      context.fillStyle =
        getComputedStyle(field).color ||
        (document.documentElement.classList.contains("dark") ? "white" : "black");
      for (let yIndex = 0; yIndex < geometry.yPositions.length; yIndex += 1) {
        const y = geometry.yPositions[yIndex] ?? 0;
        const yNormal = geometry.yNormals[yIndex] ?? 0.5;
        for (let xIndex = 0; xIndex < geometry.xPositions.length; xIndex += 1) {
          const x = geometry.xPositions[xIndex] ?? 0;
          const xNormal = geometry.xNormals[xIndex] ?? 0.5;
          const firstDistance = Math.hypot(xNormal - fieldOneX, yNormal - fieldOneY);
          const secondDistance = Math.hypot(xNormal - fieldTwoX, yNormal - fieldTwoY);
          const opacity =
            generatedImagePendingClamp(
              (1 - generatedImagePendingSmoothstep(0, firstSize, firstDistance)) *
                GENERATED_IMAGE_PENDING_FIRST_FIELD_WEIGHT +
                (1 - generatedImagePendingSmoothstep(0, secondSize, secondDistance)) *
                  GENERATED_IMAGE_PENDING_SECOND_FIELD_WEIGHT,
            ) ** GENERATED_IMAGE_PENDING_DISTANCE_EXPONENT;
          if (opacity <= GENERATED_IMAGE_PENDING_DOT_THRESHOLD) continue;
          context.globalAlpha = Math.min(1, opacity);
          context.beginPath();
          context.moveTo(x + radius, y);
          context.arc(x, y, radius, 0, tau);
          context.fill();
        }
      }
      context.restore();
      if (isAnimating) {
        frame = window.requestAnimationFrame(draw);
      }
    };

    const scheduleDraw = () => {
      if (frame === null) {
        frame = window.requestAnimationFrame((time) => {
          frame = null;
          draw(time);
        });
      }
    };
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            geometry = null;
            scheduleDraw();
          });
    observer?.observe(field);
    measure();
    // Ndc schedules the first field paint through rAF as well; reduced motion
    // only suppresses subsequent frames, not the initial visible field.
    scheduleDraw();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [props.heightPx, props.widthPx, reducedMotion]);

  return (
    <div
      className="moss-generated-image-pending-placeholder relative aspect-square w-full overflow-clip rounded-card bg-primary-soft-active text-codex-secondary dark:bg-primary-ghost-hover dark:text-white/70"
      style={{ height: props.heightPx, width: props.widthPx }}
      aria-busy="true"
      aria-label={props.label}
    >
      <div
        ref={fieldRef}
        className="moss-generated-image-pending-dots"
        data-reduced-motion={reducedMotion ? "true" : "false"}
      >
        <canvas ref={canvasRef} aria-hidden="true" className="block h-full w-full" />
      </div>
      {props.startedAt === undefined ? null : props.media === "video" ? (
        <GeneratedVideoPendingCaption
          startedAt={props.startedAt}
          stage={props.stage}
          modelLabel={props.modelLabel}
        />
      ) : (
        <GeneratedImagePendingCaption startedAt={props.startedAt} />
      )}
    </div>
  );
}

function generatedImagePendingClamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function generatedImagePendingSmoothstep(value: number): number;
function generatedImagePendingSmoothstep(edge0: number, edge1: number, value: number): number;
function generatedImagePendingSmoothstep(
  edgeOrValue: number,
  edge1?: number,
  value?: number,
): number {
  if (value === undefined || edge1 === undefined) {
    const normalized = generatedImagePendingClamp(edgeOrValue);
    return normalized * normalized * (3 - 2 * normalized);
  }
  const normalized = generatedImagePendingClamp((value - edgeOrValue) / (edge1 - edgeOrValue));
  return normalized * normalized * (3 - 2 * normalized);
}

function generatedImagePendingTriangleWave(value: number): number {
  const normalized = value % 1;
  return normalized <= 0.5 ? normalized * 2 : 2 - normalized * 2;
}

function generatedImagePendingCubicEase(value: number): number {
  const normalized = generatedImagePendingClamp(value);
  return normalized < 0.5
    ? 4 * normalized * normalized * normalized
    : 1 - (-2 * normalized + 2) ** 3 / 2;
}

function generatedImagePendingLerp(start: number, end: number, amount: number): number {
  return start + (end - start) * amount;
}

function generatedImagePendingRandomRange(start: number, end: number): number {
  return start + Math.random() * (end - start);
}

function generatedImagePendingDuration(baseMs: number): number {
  return (
    baseMs * GENERATED_IMAGE_PENDING_DURATION_SCALE * generatedImagePendingRandomRange(1, 1.35)
  );
}
