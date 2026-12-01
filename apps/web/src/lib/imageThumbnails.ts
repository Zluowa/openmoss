// FILE: imageThumbnails.ts
// Purpose: Card-sized copies of pictures, made by one shared worker a few at a time and kept for
//          the session, so grids paint small images instead of decoding full-size ones.
// Layer: Web lib

import { useEffect, useState } from "react";

/** Copies come in steps of this many pixels, so a resized card reuses one when it can. */
const WIDTH_STEP = 320;
const MAX_WIDTH = 2048;

/** The copy width for a card this many CSS pixels wide on this screen. */
export function thumbnailWidthFor(cssWidth: number): number {
  const ratio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const pixels = Math.max(WIDTH_STEP, cssWidth * ratio);
  return Math.min(MAX_WIDTH, Math.ceil(pixels / WIDTH_STEP) * WIDTH_STEP);
}
const PARALLEL = 3;

type Job = { readonly key: string; readonly src: string; readonly width: number };
type Reply = { readonly id: number; readonly ok: boolean; readonly blob?: Blob };

const ready = new Map<string, string>();
/** The largest copy made so far of each picture, shown while a larger one is made. */
const largest = new Map<string, { readonly width: number; readonly url: string }>();
const failed = new Set<string>();
const waiting = new Map<string, Array<(url: string | null) => void>>();
const queue: Job[] = [];
let worker: Worker | null = null;
let running = 0;
let nextId = 0;
const inFlight = new Map<number, string>();

function settle(key: string, url: string | null): void {
  if (url) ready.set(key, url);
  else failed.add(key);
  for (const done of waiting.get(key) ?? []) done(url);
  waiting.delete(key);
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return null;
  try {
    worker = new Worker(new URL("./imageThumbnail.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  worker.addEventListener("message", (event: MessageEvent<Reply>) => {
    const key = inFlight.get(event.data.id);
    inFlight.delete(event.data.id);
    running -= 1;
    if (key !== undefined) {
      settle(key, event.data.ok && event.data.blob ? URL.createObjectURL(event.data.blob) : null);
    }
    pump();
  });
  return worker;
}

function pump(): void {
  const active = ensureWorker();
  if (!active) {
    for (const job of queue.splice(0)) settle(job.key, null);
    return;
  }
  // Newest first: what just came on screen is what the person is looking at.
  while (running < PARALLEL && queue.length > 0) {
    const job = queue.pop()!;
    const id = (nextId += 1);
    inFlight.set(id, job.key);
    running += 1;
    active.postMessage({ id, src: job.src, width: job.width });
  }
}

function request(
  key: string,
  src: string,
  width: number,
  done: (url: string | null) => void,
): () => void {
  const list = waiting.get(key);
  if (list) list.push(done);
  else {
    waiting.set(key, [done]);
    queue.push({ key, src, width });
    pump();
  }
  return () => {
    const current = waiting.get(key);
    if (!current) return;
    const index = current.indexOf(done);
    if (index !== -1) current.splice(index, 1);
    // Nobody waits any more and it has not started: drop it so the queue follows the screen.
    if (current.length === 0) {
      const queued = queue.findIndex((job) => job.key === key);
      if (queued !== -1) {
        queue.splice(queued, 1);
        waiting.delete(key);
      }
    }
  };
}

/**
 * A copy of a picture `width` pixels wide: `null` while the first one is made, the full `src`
 * if it cannot be. `key` names the picture and its version (its URL may change meanwhile).
 */
export function useImageThumbnail(
  key: string | null,
  src: string | null,
  width: number,
): string | null {
  const sized = key ? `${key}@${width}` : null;
  const [url, setUrl] = useState<string | null>(() =>
    key && sized && src
      ? (ready.get(sized) ?? (failed.has(sized) ? src : (largest.get(key)?.url ?? null)))
      : src,
  );
  useEffect(() => {
    if (!key || !sized || !src) {
      setUrl(src);
      return;
    }
    const known = ready.get(sized);
    if (known) {
      setUrl(known);
      return;
    }
    if (failed.has(sized)) {
      setUrl(src);
      return;
    }
    const smaller = largest.get(key);
    setUrl(smaller?.url ?? null);
    return request(sized, src, width, (made) => {
      if (made && (largest.get(key)?.width ?? 0) < width) largest.set(key, { width, url: made });
      setUrl(made ?? smaller?.url ?? src);
    });
  }, [key, sized, src, width]);
  return url;
}
