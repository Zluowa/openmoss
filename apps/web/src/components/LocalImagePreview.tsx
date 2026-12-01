// FILE: LocalImagePreview.tsx
// Purpose: Shared local-image loading state and error card, plus the panel
//          preview surface used by editor file and diff views.
// Layer: Web UI primitive
// Exports: useLocalImagePreview, LocalImageErrorCard, LocalImagePreview
// Notes: Pure UI; image URL building lives in `~/lib/localImageUrls`. The chat
//        markdown variant (`GeneratedMarkdownImage`) composes the same hook and
//        error card with its own inline frame/overlay rendering.

import { type ImgHTMLAttributes, type MouseEvent, useLayoutEffect, useRef, useState } from "react";

import { downloadUrlAsBlob } from "~/lib/browserDownload";
import { DownloadIcon, TriangleAlertIcon } from "~/lib/icons";
import { Spinner } from "~/components/ui/spinner";
import { buildLocalImageUrl, localImageFileName } from "~/lib/localImageUrls";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { toastManager } from "./ui/toast";
import { useGT, T } from "gt-react";

export type LocalImagePreviewStatus = "loading" | "ready" | "error";

type LocalImagePreviewImgProps = Pick<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "loading" | "decoding" | "draggable" | "onLoad" | "onError"
>;

export interface LocalImagePreviewState {
  previewUrl: string;
  downloadUrl: string;
  fileName: string;
  /** Value for `<a download>`: it needs a string, and an empty string still
      hints the browser to download instead of navigating. */
  downloadName: string;
  status: LocalImagePreviewStatus;
  imgProps: LocalImagePreviewImgProps;
}

export function useLocalImagePreview(input: {
  src: string;
  cwd: string | null | undefined;
  previewGrant?: string | null | undefined;
  cacheKey?: string | number | undefined;
  onPreviewReady?: (() => void) | undefined;
  onPreviewError?: (() => void) | undefined;
}): LocalImagePreviewState {
  const { src, cwd, previewGrant } = input;
  const previewUrl = buildLocalImageUrl({
    src,
    cwd: cwd ?? undefined,
    grant: previewGrant,
    cacheKey: input.cacheKey,
  });
  const downloadUrl = buildLocalImageUrl({
    src,
    cwd: cwd ?? undefined,
    download: true,
    grant: previewGrant,
  });
  const fileName = localImageFileName(src);
  // A generation distinguishes separate visits to the same URL. This keeps an
  // A -> B -> A transition from reviving A's old error branch (which contains
  // no <img> and therefore cannot retry), and rejects stale image events.
  const [storedLoad, setStoredLoad] = useState<{
    url: string;
    generation: number;
    status: LocalImagePreviewStatus;
  }>(() => ({ url: previewUrl, generation: 0, status: "loading" }));
  const load =
    storedLoad.url === previewUrl
      ? storedLoad
      : { url: previewUrl, generation: storedLoad.generation + 1, status: "loading" as const };
  if (load !== storedLoad) {
    setStoredLoad(load);
  }
  const activeLoad = useRef(load);
  useLayoutEffect(() => {
    activeLoad.current = load;
  }, [load]);

  const settleLoad = (status: Exclude<LocalImagePreviewStatus, "loading">) => {
    const current = activeLoad.current;
    if (
      current.url !== previewUrl ||
      current.generation !== load.generation ||
      current.status !== "loading"
    )
      return;
    activeLoad.current = { ...current, status };
    setStoredLoad(activeLoad.current);
    if (status === "ready") input.onPreviewReady?.();
    else input.onPreviewError?.();
  };

  const imgProps: LocalImagePreviewImgProps = {
    src: previewUrl,
    loading: "lazy",
    decoding: "async",
    draggable: false,
    onLoad: () => {
      settleLoad("ready");
    },
    onError: () => {
      settleLoad("error");
    },
  };

  return {
    previewUrl,
    downloadUrl,
    fileName,
    downloadName: fileName || "",
    status: load.status,
    imgProps,
  };
}

// Handles local-image downloads imperatively so failed API responses surface as
// toasts instead of replacing the whole desktop window with a 404 page.
export function useLocalImageDownloadClick(input: {
  downloadUrl: string;
  downloadName: string;
  errorTitle?: string | undefined;
  resolveDownloadUrl?: (() => Promise<string>) | undefined;
}) {
  const gt = useGT();

  return (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    void Promise.resolve()
      .then(async () => {
        const url = input.resolveDownloadUrl ? await input.resolveDownloadUrl() : input.downloadUrl;
        await downloadUrlAsBlob({ url, filename: input.downloadName });
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: input.errorTitle ?? gt("Could not download image"),
          description:
            error instanceof Error
              ? error.message
              : gt("The file may have moved or be unavailable."),
        });
      });
  };
}

// Span-only markup so the card stays valid inside markdown paragraphs.
export function LocalImageErrorCard(props: {
  downloadUrl: string;
  /** `downloadName` from useLocalImagePreview. */
  downloadName: string;
  className?: string | undefined;
  downloadAriaLabel?: string;
  onDownloadClick?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <span className={cn("local-image-error", props.className)}>
      <span className="local-image-error__icon" aria-hidden="true">
        <TriangleAlertIcon className="size-4" />
      </span>
      <span className="local-image-error__body">
        <span className="local-image-error__title">{t("chat.localImage.unavailableTitle")}</span>
        <span className="local-image-error__subtitle">
          {t("chat.localImage.unavailableDetail")}
        </span>
      </span>
      <a
        href={props.downloadUrl}
        download={props.downloadName}
        onClick={props.onDownloadClick}
        className="local-image-error__action"
        aria-label={props.downloadAriaLabel ?? t("chat.localImage.downloadLabel")}
      >
        <DownloadIcon className="size-4" aria-hidden="true" />
        <span>{t("chat.localImage.download")}</span>
      </a>
    </span>
  );
}

export function LocalImagePreview(props: {
  src: string;
  cwd: string | null | undefined;
  previewGrant?: string | null | undefined;
  cacheKey?: string | number | undefined;
  alt: string;
  className?: string;
  imageClassName?: string;
  onPreviewReady?: (() => void) | undefined;
  onPreviewError?: (() => void) | undefined;
}) {
  const gt = useGT();

  const { status, imgProps } = useLocalImagePreview({
    src: props.src,
    cwd: props.cwd,
    previewGrant: props.previewGrant,
    cacheKey: props.cacheKey,
    onPreviewReady: props.onPreviewReady,
    onPreviewError: props.onPreviewError,
  });
  const isSvg =
    /^data:image\/svg\+xml(?:[;,]|$)/i.test(props.src) || /\.svg(?:[?#]|$)/i.test(props.src);

  return (
    <div
      className={cn(
        "relative flex h-full min-h-0 min-w-0 items-center justify-center",
        props.className,
      )}
      data-local-image-preview="true"
      data-status={status}
    >
      {status === "loading" ? (
        <span
          className="absolute inset-0 flex items-center justify-center"
          role="status"
          aria-label={gt("Loading image")}
        >
          <Spinner decorative className="size-4 opacity-60" />
        </span>
      ) : null}
      {status === "error" ? (
        <span className="text-ui-lg text-muted-foreground">
          <T>No image</T>
        </span>
      ) : (
        <img
          {...imgProps}
          key={imgProps.src}
          alt={props.alt}
          data-translation-skip="true"
          className={cn(
            "local-image-preview__img max-h-full max-w-full rounded-inline object-contain shadow-sm",
            isSvg && "h-full w-full bg-white p-3",
            status === "loading" && "opacity-0",
            props.imageClassName,
          )}
        />
      )}
    </div>
  );
}
