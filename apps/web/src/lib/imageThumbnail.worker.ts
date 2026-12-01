// FILE: imageThumbnail.worker.ts
// Purpose: Fetch a picture, decode it scaled to card size and encode a small WebP, all off the
//          UI thread, so a wall of large pictures scrolls without the window stalling.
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
      // Only the width is given, so the height keeps the picture's shape.
      const bitmap = await createImageBitmap(await response.blob(), {
        resizeWidth: width,
        resizeQuality: "medium",
      });
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("no 2d context");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 });
      scope.postMessage({ id, ok: true, blob });
    } catch (cause) {
      scope.postMessage({ id, ok: false, message: String(cause) });
    }
  })();
});
