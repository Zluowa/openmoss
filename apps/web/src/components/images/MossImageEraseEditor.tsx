import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

type Point = { x: number; y: number };
type Stroke = { width: number; points: readonly Point[] };
type Selection = readonly Stroke[];
const EMPTY_SELECTION: Selection = [];

export interface MossImageEraseSelection {
  readonly source: File;
  readonly mask: File;
}

function drawSelection(context: CanvasRenderingContext2D, strokes: Selection) {
  context.lineCap = "round";
  context.lineJoin = "round";
  for (const stroke of strokes) {
    const first = stroke.points[0];
    if (!first) continue;
    context.lineWidth = stroke.width;
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y);
    if (stroke.points.length === 1) context.lineTo(first.x + 0.01, first.y);
    context.stroke();
  }
}

function png(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (!blob || blob.size >= 4 * 1024 * 1024) {
        reject(
          new Error(
            m(
              msg(
                "The original or selection PNG is larger than 4 MiB and can't be edited at full size. Choose a smaller original image.",
              ),
            ),
          ),
        );
      } else resolve(new File([blob], name, { type: "image/png" }));
    }, "image/png"),
  );
}

/** The tinted selection is a preview. Only the provider produces the edited image. */
export function MossImageEraseEditor({
  file,
  onCancel,
  onApply,
}: {
  file: File;
  onCancel: () => void;
  onApply: (selection: MossImageEraseSelection) => Promise<void>;
}) {
  const gt = useGT();

  const [source, setSource] = useState<ImageBitmap | null>(null);
  const [history, setHistory] = useState<readonly Selection[]>([EMPTY_SELECTION]);
  const [cursor, setCursor] = useState(0);
  const [width, setWidth] = useState(40);
  const [draft, setDraft] = useState<Selection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mounted = useRef(false);
  const drawing = useRef<{ pointerId: number; before: Selection; stroke: Stroke } | null>(null);
  const strokes = history[cursor]!;
  const visible = draft ?? strokes;
  const surface = source
    ? {
        width: (source.width * 1024) / Math.max(source.width, source.height),
        height: (source.height * 1024) / Math.max(source.width, source.height),
      }
    : null;

  useEffect(() => {
    mounted.current = true;
    let live = true;
    let bitmap: ImageBitmap | undefined;
    void createImageBitmap(file)
      .then((image) => {
        bitmap = image;
        if (!live) return image.close();
        if (
          !image.width ||
          !image.height ||
          image.width > 8192 ||
          image.height > 8192 ||
          image.width * image.height > 20_000_000
        ) {
          image.close();
          setError(
            gt(
              "This image exceeds the editing size limit, so it can't be edited at its original size.",
            ),
          );
          return;
        }
        setSource(image);
      })
      .catch(() => {
        if (live) setError(gt("Couldn't read this image. Try again."));
      });
    return () => {
      live = false;
      mounted.current = false;
      bitmap?.close();
    };
  }, [file, gt]);

  useEffect(() => {
    if (!source || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const scale = 1024 / Math.max(source.width, source.height);
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const context = canvas.getContext("2d")!;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    context.strokeStyle = "rgba(168, 85, 247, 0.6)";
    drawSelection(context, visible);
  }, [source, visible]);

  const commit = (next: Selection) => {
    const updated = [...history.slice(0, cursor + 1), next].slice(-50);
    setHistory(updated);
    setCursor(updated.length - 1);
    setError(null);
  };
  const apply = async () => {
    if (!source || applying || drawing.current || !strokes.length) return;
    setApplying(true);
    setError(null);
    try {
      const original = document.createElement("canvas");
      original.width = source.width;
      original.height = source.height;
      original.getContext("2d")!.drawImage(source, 0, 0);
      const mask = document.createElement("canvas");
      mask.width = source.width;
      mask.height = source.height;
      const context = mask.getContext("2d")!;
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, mask.width, mask.height);
      context.scale(
        Math.max(source.width, source.height) / 1024,
        Math.max(source.width, source.height) / 1024,
      );
      context.globalCompositeOperation = "destination-out";
      drawSelection(context, strokes);
      const [sourceFile, maskFile] = await Promise.all([
        png(original, "image-edit-source.png"),
        png(mask, "image-edit-mask.png"),
      ]);
      original.width = original.height = mask.width = mask.height = 1;
      if (!mounted.current) return;
      if (sourceFile.size + maskFile.size > 5 * 1024 * 1024)
        throw new Error(
          gt(
            "The original and selection together are larger than 5 MiB and can't be edited at full size.",
          ),
        );
      await onApply({ source: sourceFile, mask: maskFile });
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : gt("Couldn't submit the erase request. Try again."),
        );
    } finally {
      if (mounted.current) setApplying(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !applying) onCancel();
      }}
    >
      <DialogPopup className="w-[min(96vw,1100px)] max-w-none" showCloseButton={false}>
        <DialogTitle className="px-4 pt-4">
          <T>Erase image content</T>
        </DialogTitle>
        <DialogDescription className="px-4 pb-3">
          <T>Paint over the areas to remove, then submit to generate the edited image.</T>
        </DialogDescription>
        <div
          role="toolbar"
          aria-label={gt("Erase selection tool")}
          className="flex items-center justify-center gap-2 border-y border-border p-3"
        >
          <label className="flex items-center gap-2 text-ui-sm">
            <T>Brush size</T>
            <input
              aria-label={gt("Erase brush size")}
              type="range"
              min="8"
              max="160"
              value={width}
              disabled={applying}
              onChange={(event) => setWidth(Number(event.target.value))}
            />
          </label>
          <Button
            variant="ghost"
            size="sm"
            disabled={applying || Boolean(draft) || cursor === 0}
            onClick={() => setCursor(cursor - 1)}
          >
            <T>Undo</T>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={applying || Boolean(draft) || cursor === history.length - 1}
            onClick={() => setCursor(cursor + 1)}
          >
            <T>Redo</T>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={applying || Boolean(draft) || !strokes.length}
            onClick={() => commit(EMPTY_SELECTION)}
          >
            <T>Clear selection</T>
          </Button>
        </div>
        <div className="flex min-h-0 items-center justify-center overflow-auto bg-surface-secondary p-4">
          {source ? (
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={gt("Erase selection canvas")}
              className="block max-h-[55vh] max-w-full object-contain"
              style={{ touchAction: "none", cursor: "crosshair" }}
              onPointerDown={(event) => {
                if (applying || drawing.current || event.button !== 0 || !surface) return;
                if (strokes.length >= 200) {
                  setError(
                    gt(
                      "The selection stroke limit has been reached. Clear selections you don't need.",
                    ),
                  );
                  return;
                }
                const rect = event.currentTarget.getBoundingClientRect();
                const point = {
                  x: ((event.clientX - rect.left) / rect.width) * surface.width,
                  y: ((event.clientY - rect.top) / rect.height) * surface.height,
                };
                drawing.current = {
                  pointerId: event.pointerId,
                  before: strokes,
                  stroke: { width, points: [point] },
                };
                setDraft([...strokes, drawing.current.stroke]);
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={(event) => {
                const active = drawing.current;
                if (!active || active.pointerId !== event.pointerId || !surface) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const point = {
                  x: Math.max(
                    0,
                    Math.min(
                      surface.width,
                      ((event.clientX - rect.left) / rect.width) * surface.width,
                    ),
                  ),
                  y: Math.max(
                    0,
                    Math.min(
                      surface.height,
                      ((event.clientY - rect.top) / rect.height) * surface.height,
                    ),
                  ),
                };
                active.stroke = {
                  ...active.stroke,
                  points: [...active.stroke.points.slice(0, 1999), point],
                };
                setDraft([...active.before, active.stroke]);
              }}
              onPointerUp={(event) => {
                const active = drawing.current;
                if (!active || active.pointerId !== event.pointerId) return;
                commit([...active.before, active.stroke]);
                drawing.current = null;
                setDraft(null);
                event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onLostPointerCapture={() => {
                drawing.current = null;
                setDraft(null);
              }}
            />
          ) : (
            <p role="status" className="text-ui-sm">
              {error ? gt("Can't open image") : gt("Reading image…")}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="px-4 pt-3 text-ui-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2 p-4">
          <span className="flex-1 text-ui-xs text-muted-foreground">
            <T>
              The selection preview doesn't change the original image. After you submit, it's
              generated with the chosen model.
            </T>
          </span>
          <Button variant="ghost" disabled={applying} onClick={onCancel}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={!source || applying || Boolean(draft) || !strokes.length}
            onClick={() => void apply()}
          >
            {applying ? gt("Committing...") : gt("Remove selection")}
          </Button>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
