// FILE: imageThumbnail.worker.ts
// Purpose: Fetch a picture, decode it and scale it down to card size, encoding a small WebP,
//          all off the UI thread, so a wall of large pictures scrolls without the window stalling.
// Layer: Web worker

interface ThumbnailRequest {
  readonly id: number;
  readonly src: string;
  readonly width: number;
}

const scope = self as unknown as {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<ThumbnailRequest>) => void,
  ) => void;
  postMessage: (message: unknown) => void;
};

scope.addEventListener("message", (event) => {
  const { id, src, width } = event.data;
  void (async () => {
    try {
      const response = await fetch(src);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const source = await response.blob();
      const bitmap = await createImageBitmap(source);
      // Never enlarge: a picture no wider than the card is used as it is.
      if (bitmap.width <= width) {
        bitmap.close();
        scope.postMessage({ id, ok: true, blob: source });
        return;
      }
      const height = Math.max(1, Math.round((bitmap.height * width) / bitmap.width));
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
      scope.postMessage({ id, ok: true, blob });
    } catch (cause) {
      scope.postMessage({ id, ok: false, message: String(cause) });
    }
  })();
});
