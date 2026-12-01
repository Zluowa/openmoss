import { readGeneratedImageContextFile } from "./generatedImageContextMenu";
import { MossImagesError, readMossImagesJson } from "./mossImagesClient";
import {
  formatMossCanvasSelectionContext,
  MOSS_CANVAS_IMAGE_ASSET,
  type MossCanvasSelection,
  type MossCanvasSelectionContent,
  type MossCanvasSelectionItem,
} from "./mossCanvasSelection";
import { createPastedTextDraft } from "./composerPastedText";
import type { ThreadId } from "@moss/contracts";
import { useComposerDraftStore } from "~/composerDraftStore";
import { resolveWsHttpUrl } from "./wsHttpUrl";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface MossCanvasBinding {
  readonly expectedAccount: { readonly id: string; readonly realm: string };
  readonly expectedWorkspace: { readonly threadId: string; readonly fingerprint: string };
}
export interface MossCanvasLocalImage {
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly assetId?: string;
}
export interface MossCanvasImportedImage {
  readonly sourceId: string;
  readonly id: string;
  readonly title: string;
  readonly assetId: string;
}
/** Memory-only cache. The key includes the owner and trusted workspace fingerprint. */
export type MossCanvasImageImportCache = Map<string, MossCanvasImportedImage | null>;

export const MOSS_CANVAS_SIGN_IN_MESSAGE = m(msg("Sign in to your Moss account to use Canvas."));

/** The Canvas stores each document under the signed-in Moss account. */
export class MossCanvasSignInRequiredError extends Error {
  constructor() {
    super(MOSS_CANVAS_SIGN_IN_MESSAGE);
    this.name = "MossCanvasSignInRequiredError";
  }
}

/**
 * Whether this conversation's Canvas can open for the account on this device.
 * Asked before the editor loads, so a signed-out Canvas never sits on an empty
 * editor whose storage can't answer. Only a definite "signed out" says no; any
 * other failure is reported by the editor's own binding check.
 */
export async function isMossCanvasSignedOut(
  threadId: string,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    await loadMossCanvasBinding(threadId, signal);
    return false;
  } catch (cause) {
    return cause instanceof MossCanvasSignInRequiredError;
  }
}

const ACCOUNT_TRANSITION_RETRY_DELAYS_MS = [250, 500, 1_000] as const;

function waitForRetryDelay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function readCanvasAccountJson(path: string, signal?: AbortSignal): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readMossImagesJson(path, {
        method: "GET",
        ...(signal ? { signal } : {}),
      });
    } catch (cause) {
      const delay = ACCOUNT_TRANSITION_RETRY_DELAYS_MS[attempt];
      const isTransitioning =
        cause instanceof MossImagesError && cause.code === "account_transition_in_progress";
      if (!isTransitioning || signal?.aborted || delay === undefined) throw cause;
      await waitForRetryDelay(delay, signal);
    }
  }
}

/** True when 画布 cannot open because no Moss account is signed in (the editor's storage needs one). */
export async function isMossCanvasAccountSignedOut(signal?: AbortSignal): Promise<boolean> {
  try {
    const body = (await readCanvasAccountJson("/api/moss/media/canvas/account", signal)) as {
      authenticated?: unknown;
    } | null;
    return body?.authenticated === false;
  } catch (cause) {
    return cause instanceof MossCanvasSignInRequiredError;
  }
}

export async function loadMossCanvasBinding(
  threadId: string,
  signal?: AbortSignal,
): Promise<MossCanvasBinding> {
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(threadId))
    throw new Error(m(msg("This chat's working folder isn't ready yet.")));
  const value = await readCanvasAccountJson(
    `/api/moss/media/canvas/account?canvasThread=${encodeURIComponent(threadId)}`,
    signal,
  );
  const body = value as {
    authenticated?: boolean;
    user?: { id?: unknown };
    realm?: unknown;
    workspace?: { threadId?: unknown; fingerprint?: unknown };
  } | null;
  // Signed out is not "something changed": say what to do.
  if (body?.authenticated === false) throw new MossCanvasSignInRequiredError();
  if (
    !body ||
    body.authenticated !== true ||
    typeof body.user?.id !== "string" ||
    body.user.id.length < 1 ||
    body.user.id.length > 256 ||
    typeof body.realm !== "string" ||
    body.realm.length < 1 ||
    body.realm.length > 128 ||
    body.workspace?.threadId !== threadId ||
    typeof body.workspace.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/u.test(body.workspace.fingerprint)
  )
    throw new Error(m(msg("The Canvas chat or account has changed. Open it again.")));
  return {
    expectedAccount: { id: body.user.id, realm: body.realm },
    expectedWorkspace: { threadId, fingerprint: body.workspace.fingerprint },
  };
}

export function mossCanvasAssetUrl(assetId: string, binding: MossCanvasBinding): string {
  const match = MOSS_CANVAS_IMAGE_ASSET.exec(assetId);
  if (!match) throw new Error(m(msg("Invalid Canvas image reference.")));
  const query = new URLSearchParams({
    canvasThread: binding.expectedWorkspace.threadId,
    canvasWorkspace: binding.expectedWorkspace.fingerprint,
    canvasAccount: binding.expectedAccount.id,
    canvasRealm: binding.expectedAccount.realm,
  });
  return resolveWsHttpUrl(`/api/moss/media/canvas/assets/${match[1]}?${query}`);
}

export function readMossCanvasSelectionFile(
  item: MossCanvasSelectionItem,
  binding: MossCanvasBinding,
): Promise<File> {
  return readGeneratedImageContextFile({
    image: { src: item.assetId, name: item.title || "canvas-image" },
    resolveImageUrl: () => mossCanvasAssetUrl(item.assetId, binding),
    fetchCredentials: "include",
  });
}

/** Import local chat outputs through the existing authenticated image reader and storage API. */
export async function importMossCanvasLocalImages(input: {
  readonly images: readonly MossCanvasLocalImage[];
  readonly cwd?: string;
  readonly binding: MossCanvasBinding;
  readonly isCurrent: () => boolean;
  readonly activeImageId?: string;
  readonly cache?: MossCanvasImageImportCache;
  readonly signal?: AbortSignal;
}) {
  const items: MossCanvasImportedImage[] = [];
  const unavailable: string[] = [];
  const cache = input.cache ?? new Map<string, MossCanvasImportedImage | null>();
  const assertCurrent = () => {
    if (!input.isCurrent() || input.signal?.aborted)
      throw new DOMException(m(msg("Canvas has switched.")), "AbortError");
  };
  if (input.activeImageId && !input.images.some((image) => image.id === input.activeImageId)) {
    throw new Error(m(msg("The selected image is no longer available. Select it again.")));
  }
  for (const image of input.images) {
    assertCurrent();
    if (image.assetId !== undefined && !MOSS_CANVAS_IMAGE_ASSET.test(image.assetId)) {
      throw new Error(m(msg("Invalid Canvas image reference.")));
    }
    const key = JSON.stringify([
      input.binding.expectedAccount,
      input.binding.expectedWorkspace,
      image.id,
      image.path,
      input.cwd ?? null,
      image.assetId ?? null,
    ]);
    const cached = cache.get(key);
    if (cached) {
      items.push({ ...cached, title: image.name.slice(0, 200) });
      continue;
    }
    if (cached === null && image.id !== input.activeImageId) {
      unavailable.push(image.id);
      continue;
    }
    let file: File;
    let bytes: Uint8Array | null;
    try {
      file = image.assetId
        ? await readMossCanvasSelectionFile(
            { shapeId: "shape:selection", assetId: image.assetId, title: image.name },
            input.binding,
          )
        : await readGeneratedImageContextFile({
            image: { src: image.path, cwd: input.cwd, name: image.name },
          });
      assertCurrent();
      bytes = image.assetId ? null : new Uint8Array(await file.arrayBuffer());
      assertCurrent();
    } catch (cause) {
      assertCurrent();
      // Missing historical files do not invalidate a still-available selected
      // image. Storage/account failures below remain fatal rather than hidden.
      if (!input.activeImageId || image.id === input.activeImageId) {
        throw new Error(
          m(msg("Can't read the selected image. Go back to the chat and select it again.")),
          {
            cause,
          },
        );
      }
      cache.set(key, null);
      unavailable.push(image.id);
      continue;
    }
    let assetId = image.assetId;
    if (!assetId && bytes) {
      const chunks: string[] = [];
      for (let offset = 0; offset < bytes.length; offset += 8192)
        chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
      assertCurrent();
      const value = (await readMossImagesJson(
        `/api/moss/media/canvas/storage?canvasThread=${encodeURIComponent(input.binding.expectedWorkspace.threadId)}`,
        {
          method: "POST",
          body: JSON.stringify({
            ...input.binding,
            method: "workspace.importAssetBytes",
            input: { bytesBase64: btoa(chunks.join("")), mimeType: file.type, fileName: file.name },
          }),
          ...(input.signal ? { signal: input.signal } : {}),
        },
      )) as { result?: { url?: unknown } };
      assertCurrent();
      if (typeof value.result?.url !== "string" || !MOSS_CANVAS_IMAGE_ASSET.test(value.result.url))
        throw new Error(m(msg("Couldn't save the image to Canvas.")));
      assetId = value.result.url;
    }
    if (!assetId) throw new Error(m(msg("Couldn't save the image to Canvas.")));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(image.id));
    assertCurrent();
    const id = `image:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const item = { sourceId: image.id, id, title: image.name.slice(0, 200), assetId };
    cache.set(key, item);
    items.push(item);
  }
  return { items, unavailable };
}

/**
 * Tell the backend what is selected on this conversation's Canvas now, so the
 * agent reads it with moss_canvas_read. Best effort: a missed report only
 * means the agent sees the previous selection until the next change.
 */
export function reportMossCanvasLiveSelection(
  threadId: string,
  selection: Pick<MossCanvasSelection, "documentEpoch" | "sequence" | "items" | "content">,
): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(threadId)) return;
  void fetch(
    resolveWsHttpUrl(`/api/moss/canvas/selection?threadId=${encodeURIComponent(threadId)}`),
    {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        documentEpoch: selection.documentEpoch,
        sequence: selection.sequence,
        images: selection.items.map(({ shapeId, assetId, title }) => ({ shapeId, assetId, title })),
        content: selection.content,
      }),
    },
  ).catch(() => undefined);
}

/**
 * Keep one composer chip with the selected text and shapes, replaced on every
 * selection change and removed when they are deselected.
 */
export function syncMossCanvasSelectionChip(
  threadId: ThreadId,
  chipId: string,
  content: readonly MossCanvasSelectionContent[],
): void {
  const store = useComposerDraftStore.getState();
  const text = formatMossCanvasSelectionContext(content);
  const existing = store.draftsByThreadId[threadId]?.pastedTexts.find(
    (entry) => entry.id === chipId,
  );
  if (existing && text && existing.text === text) return;
  store.removePastedText(threadId, chipId);
  if (text)
    store.addPastedTexts(threadId, [
      createPastedTextDraft({ id: chipId, createdAt: new Date().toISOString(), text }),
    ]);
}
