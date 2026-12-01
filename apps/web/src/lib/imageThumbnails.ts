// FILE: imageThumbnails.ts
// Purpose: Card-sized copies of pictures, made by one shared worker two at a time and kept for
//          the session, so grids paint small images instead of decoding full-size ones.
// Layer: Web lib

import { useEffect, useState } from "react";

/** Wide enough for the largest card at 2× pixel density. */
export const THUMBNAIL_WIDTH = 640;
const PARALLEL = 2;

type Job = { readonly key: string; readonly src: string };
type Reply = { readonly id: number; readonly ok: boolean; readonly blob?: Blob };

const ready = new Map<string, string>();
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
  while (running < PARALLEL && queue.length > 0) {
    const job = queue.shift()!;
    const id = (nextId += 1);
    inFlight.set(id, job.key);
    running += 1;
    active.postMessage({ id, src: job.src, width: THUMBNAIL_WIDTH });
  }
}

function request(key: string, src: string, done: (url: string | null) => void): () => void {
  const list = waiting.get(key);
  if (list) list.push(done);
  else {
    waiting.set(key, [done]);
    queue.push({ key, src });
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
 * The card-sized copy of a picture: `null` while it is made, the full `src` if it cannot be.
 * `key` names the picture and its version (the source URL may change while it stays the same).
 */
export function useImageThumbnail(key: string | null, src: string | null): string | null {
  const [url, setUrl] = useState<string | null>(() =>
    key && src ? (ready.get(key) ?? (failed.has(key) ? src : null)) : src,
  );
  useEffect(() => {
    if (!key || !src) {
      setUrl(src);
      return;
    }
    const known = ready.get(key);
    if (known) {
      setUrl(known);
      return;
    }
    if (failed.has(key)) {
      setUrl(src);
      return;
    }
    setUrl(null);
    return request(key, src, (made) => setUrl(made ?? src));
  }, [key, src]);
  return url;
}
