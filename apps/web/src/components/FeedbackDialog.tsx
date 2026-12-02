// FILE: FeedbackDialog.tsx
// Purpose: Collects categorized Moss feedback, with optional screenshots, and privacy-safe
//          diagnostics.
// Layer: Shared UI component
// Depends on: Feedback delivery logic and the shared dialog primitives.

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { useTranslation } from "../localization";
import {
  acceptFeedbackImages,
  buildFeedbackSubmission,
  FEEDBACK_CATEGORIES,
  FEEDBACK_IMAGE_LIMITS,
  isFeedbackDeliveryConfigured,
  prepareFeedbackAttachments,
  type FeedbackCategory,
  type FeedbackImageRejection,
  type FeedbackThreadContext,
} from "../feedback";
import { cn } from "../lib/utils";
import { ImageIcon, XIcon } from "../lib/icons";
import { DEVS_CONSENT_REQUIRED_MESSAGE } from "@moss/shared/devsReport";
import { readNativeApi } from "../nativeApi";
import { buildFeedbackDeveloperRequest, deliverFeedback } from "../feedbackDeveloperDelivery";
import { requestDevsReportConfirmation } from "./chat/devsReportConfirmStore";
import type { DevsReportSubmitInput } from "@moss/contracts";
import { Button } from "./ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "./ui/dialog";
import { Spinner } from "./ui/spinner";
import { Tabs } from "./ui/tabs";
import { Textarea } from "./ui/textarea";
import { toastManager } from "./ui/toast";
import { msg, useGT, T } from "gt-react";
import { m } from "~/i18n/catalog";

export interface FeedbackDialogProps {
  open: boolean;
  context: FeedbackThreadContext;
  onOpenChange: (open: boolean) => void;
}

export function FeedbackDialog({ open, context, onOpenChange }: FeedbackDialogProps) {
  const [isSending, setIsSending] = useState(false);
  const { t } = useTranslation();
  const request = useRef<{ key: string; input: DevsReportSubmitInput } | null>(null);

  const handleSubmit = async (
    category: FeedbackCategory | null,
    details: string,
    images: readonly File[],
  ) => {
    setIsSending(true);
    try {
      const attachments = await prepareFeedbackAttachments(images);
      const submission = buildFeedbackSubmission({ category, details, context, attachments });
      const delivery = await deliverFeedback({
        submission,
        // The same text retried keeps its report ID, so the outbox never sends it twice.
        developerRequest: () => {
          const key = JSON.stringify({ category, details, context });
          if (request.current?.key !== key)
            request.current = {
              key,
              input: buildFeedbackDeveloperRequest(submission, crypto.randomUUID()),
            };
          return request.current.input;
        },
        confirm: requestDevsReportConfirmation,
      });
      if (delivery === "cancelled") {
        setIsSending(false);
        return;
      }
      request.current = null;
      setIsSending(false);
      onOpenChange(false);
      toastManager.add({
        type: "success",
        title: delivery === "queued" ? t("feedback.queuedTitle") : t("feedback.sentTitle"),
        description: delivery === "queued" ? t("feedback.queuedDetail") : t("feedback.sentDetail"),
      });
    } catch (error) {
      setIsSending(false);
      toastManager.add({
        type: "error",
        title: t("feedback.failedTitle"),
        description:
          error instanceof Error && error.message.includes(DEVS_CONSENT_REQUIRED_MESSAGE)
            ? t("devs.consentRequired")
            : t("devs.sendFailedDetail"),
      });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!isSending) onOpenChange(nextOpen);
      }}
    >
      <DialogPopup className="max-w-xl" showCloseButton={!isSending}>
        <DialogHeader className="gap-0 px-5 pt-5 pb-3">
          <DialogTitle className="text-xl tracking-[-0.01em]">{t("feedback.title")}</DialogTitle>
        </DialogHeader>
        {/* The form state lives below DialogPopup, which unmounts its children
            once the close transition ends — every open starts from a blank
            form without a reset effect, and closing never flashes empty. */}
        <FeedbackDialogForm isSending={isSending} onSubmit={handleSubmit} />
      </DialogPopup>
    </Dialog>
  );
}

interface FeedbackImage {
  id: string;
  file: File;
  previewUrl: string;
}

const REJECTION_MESSAGES: Record<FeedbackImageRejection, string> = {
  type: msg("Only PNG, JPG and WebP images can be added."),
  size: msg("Each image must be 5 MB or smaller."),
  count: msg("You can add up to 5 images."),
};

const IMAGE_ACCEPT = FEEDBACK_IMAGE_LIMITS.mimeTypes.join(",");

function hasDraggedFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

function FeedbackDialogForm({
  isSending,
  onSubmit,
}: {
  isSending: boolean;
  onSubmit: (
    category: FeedbackCategory | null,
    details: string,
    images: readonly File[],
  ) => Promise<void>;
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const [category, setCategory] = useState<FeedbackCategory | null>(null);
  const [details, setDetails] = useState("");
  const [images, setImages] = useState<FeedbackImage[]>([]);
  const [rejection, setRejection] = useState<FeedbackImageRejection | null>(null);
  const [dragging, setDragging] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const developerService = readNativeApi()?.server;
  const deliveryConfigured =
    isFeedbackDeliveryConfigured() ||
    Boolean(developerService?.prepareDevsReport && developerService.submitDevsReport);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => textareaRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Previews are object URLs; release them when the form goes away.
  useEffect(
    () => () => {
      for (const image of imagesRef.current) URL.revokeObjectURL(image.previewUrl);
    },
    [],
  );

  const addImages = (files: readonly File[]) => {
    if (files.length === 0 || isSending) return;
    const { accepted, rejected } = acceptFeedbackImages(files, imagesRef.current.length);
    setRejection(rejected[0] ?? null);
    if (accepted.length === 0) return;
    const added = accepted.map((file) => ({
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    const next = [...imagesRef.current, ...added];
    imagesRef.current = next;
    setImages(next);
  };

  const removeImage = (id: string) => {
    const removed = imagesRef.current.find((image) => image.id === id);
    if (removed) URL.revokeObjectURL(removed.previewUrl);
    const next = imagesRef.current.filter((image) => image.id !== id);
    imagesRef.current = next;
    setImages(next);
    setRejection(null);
  };

  const handlePaste = (event: ClipboardEvent) => {
    const files = Array.from(event.clipboardData.files);
    if (files.length === 0) return;
    // Pasted text still goes into the field; only pasted files become attachments.
    event.preventDefault();
    addImages(files);
  };

  const handleDrop = (event: DragEvent) => {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    setDragging(false);
    addImages(Array.from(event.dataTransfer.files));
  };

  const canSubmit = details.trim().length > 0 && !isSending && deliveryConfigured;
  const canAddImages = !isSending && images.length < FEEDBACK_IMAGE_LIMITS.maxCount;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    await onSubmit(
      category,
      details,
      images.map((image) => image.file),
    );
  };

  return (
    <form
      className={cn(
        "relative flex min-h-0 flex-col gap-3 px-5 pb-5",
        dragging && "[&_[data-slot=textarea]]:border-dashed",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
      onPaste={handlePaste}
      onDragOver={(event) => {
        if (!hasDraggedFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = isSending ? "none" : "copy";
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Picking a category keeps the caret (and the field's focus ring) in the details
          textarea, so it never interrupts typing; picking it again clears it. */}
      <div className="flex" onMouseDown={(event) => event.preventDefault()}>
        <Tabs
          variant="segmented"
          semantics="radio"
          ariaLabel={t("feedback.category.aria")}
          disabled={isSending}
          selected={category}
          onSelect={(value) => setCategory(category === value ? null : value)}
          tabs={FEEDBACK_CATEGORIES.map((option) => ({
            id: option.value,
            label: t(`feedback.category.${option.value}`),
          }))}
        />
      </div>

      <Textarea
        ref={textareaRef}
        value={details}
        maxLength={4_800}
        placeholder={t("feedback.details.placeholder")}
        aria-label={t("feedback.details.ariaLabel")}
        disabled={isSending}
        className="[&_[data-slot=textarea]]:min-h-32 [&_[data-slot=textarea]]:resize-y"
        onChange={(event) => setDetails(event.target.value)}
      />

      <div className="flex flex-col gap-2">
        {images.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label={gt("Attached images")}>
            {images.map((image) => (
              <li
                key={image.id}
                className="group relative size-14 overflow-hidden rounded-card border border-border bg-muted/40"
              >
                <img
                  src={image.previewUrl}
                  alt={image.file.name}
                  className="size-full object-cover"
                  draggable={false}
                />
                <button
                  type="button"
                  aria-label={gt("Remove image: {name}", { name: image.file.name })}
                  disabled={isSending}
                  className="absolute top-0.5 right-0.5 flex size-5 items-center justify-center rounded-full bg-background/90 text-foreground opacity-0 shadow-xs transition-opacity group-hover:opacity-100 focus-visible:opacity-100 disabled:hidden"
                  onClick={() => removeImage(image.id)}
                >
                  <XIcon className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="-ml-1.5 font-normal text-muted-foreground"
            disabled={!canAddImages}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageIcon />
            <T>Add images</T>
          </Button>
          <span className="text-ui-sm text-muted-foreground">
            {dragging
              ? gt("Drop images to attach them")
              : gt("Paste, drop or choose up to 5 images (PNG, JPG, WebP, 5 MB each)")}
          </span>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          hidden
          aria-label={gt("Choose images")}
          onChange={(event) => {
            addImages(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        {rejection ? (
          <p role="status" className="text-ui-sm text-destructive">
            {m(REJECTION_MESSAGES[rejection])}
          </p>
        ) : null}
      </div>

      <p className="text-ui leading-relaxed text-muted-foreground">
        {isFeedbackDeliveryConfigured()
          ? t("feedback.endpointPrivacy")
          : t("feedback.developerPrivacy")}
      </p>

      {!deliveryConfigured ? (
        <p className="text-ui-sm leading-relaxed text-destructive">{t("feedback.unavailable")}</p>
      ) : null}

      <Button type="submit" className="w-full" disabled={!canSubmit}>
        {isSending ? (
          <>
            <Spinner />
            {t("feedback.sending")}
          </>
        ) : (
          t("feedback.submit")
        )}
      </Button>
    </form>
  );
}
