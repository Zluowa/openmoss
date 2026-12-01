// Account-bound media jobs. The desktop server owns credentials, billing and persistence.
import { resolveWsHttpUrl } from "./wsHttpUrl";
import { LocalizedError } from "./localizedError";
import { isMediaNanoAmount } from "./mossMediaMoney";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";

export interface MossImageModel {
  readonly id: string;
  readonly label: string;
  readonly kind: "image" | "video";
  readonly installed: boolean;
  readonly available: boolean;
  readonly supportsReferences?: boolean;
  readonly supportsMaskEdits?: boolean;
  readonly supportsTransparentBackground?: boolean;
  readonly unavailableReason?: string;
  readonly priceLabel?: string;
}

export interface MossImageAsset {
  readonly assetId: string;
  readonly index: number;
  readonly kind: "image" | "video";
  readonly contentType: string;
  readonly byteLength: number;
  readonly downloadPath: string;
}

export interface MossImageJob {
  readonly jobId: string;
  readonly revision?: number;
  readonly conversationId?: string;
  readonly parentJobId?: string | null;
  readonly status:
    | "queued"
    | "running"
    | "succeeded"
    | "failed_terminal"
    | "reconciliation_required";
  readonly prompt: string;
  readonly createdAt: string;
  readonly modelId: string;
  readonly imageUrls: readonly string[];
  readonly operation?: "text_to_image" | "image_to_image" | "image_edit" | "video";
  readonly videoUrls?: readonly string[];
  readonly billingStatus: "pending" | "captured" | "released" | "exempt" | "unknown";
  readonly persistenceStatus?: "pending" | "ready" | "failed";
  readonly assets?: readonly MossImageAsset[];
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly billing?: {
    readonly walletKind?: "package_cost_v1" | "media_cost_v1" | "legacy_credit_v2";
    readonly reservedNanoCny?: string;
    readonly chargedNanoCny?: string;
    readonly fxVersion?: string;
    readonly creditsReserved?: number;
    readonly creditsCharged?: number;
    readonly priceVersion?: string;
    readonly actualCostNano?: number;
    readonly currency?: "USD" | "CNY";
    readonly nanoPerCredit?: number;
    readonly roundingNano?: number;
  };
}

export interface MossImagesCatalog {
  readonly mediaWallet?: {
    readonly walletKind: "media_cost_v1";
    readonly currency: "CNY";
    readonly pointsPerCny: 100;
    readonly availableNanoCny: string;
    readonly heldNanoCny: string;
    readonly reviewRequired?: boolean;
  };
  readonly account: {
    readonly id: string;
    readonly realm: string;
    readonly creditBalance?: number;
  } | null;
  readonly models: readonly MossImageModel[];
  readonly jobs: readonly MossImageJob[];
  /** Present on servers with durable, paginated image history. */
  readonly nextCursor?: string | null;
  readonly errorCode?: string;
}

export interface MossImagesGenerateRequest {
  readonly prompt: string;
  readonly modelId: string;
  readonly referenceImages?: readonly string[];
  readonly maskImage?: string;
  readonly background?: "auto" | "opaque" | "transparent";
  readonly outputFormat?: "png" | "jpeg" | "webp";
  readonly aspectRatio?: string;
  readonly idempotencyKey: string;
  readonly conversationId?: string;
  readonly parentJobId?: string;
  readonly expectedAccount?: { readonly id: string; readonly realm: string };
  readonly workspace?: MossImagesWorkspaceBinding;
}

export interface MossImagesWorkspaceBinding {
  readonly threadId: string;
  readonly fingerprint: string;
}

/** Only the account-scoped server binding identifies a historical image's Canvas. */
export async function loadMossImagesCanvasOrigin(
  jobId: string,
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<{ account: { id: string; realm: string }; threadId: string | null }> {
  if (!/^moss_[A-Za-z0-9_-]{1,128}$/u.test(jobId))
    throw new MossImagesError(
      m(msg("This image record is invalid. Reopen it.")),
      "invalid_canvas_origin_request",
    );
  const value = await readJson(
    `/api/moss/media/jobs/${encodeURIComponent(jobId)}/canvas-origin`,
    { method: "GET", ...(signal ? { signal } : {}) },
    fetchImpl,
  );
  signal?.throwIfAborted();
  if (
    !isRecord(value) ||
    !isRecord(value.account) ||
    typeof value.account.id !== "string" ||
    !value.account.id ||
    value.account.id.length > 256 ||
    typeof value.account.realm !== "string" ||
    !value.account.realm ||
    value.account.realm.length > 128 ||
    !(
      value.threadId === null ||
      (typeof value.threadId === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(value.threadId))
    )
  )
    throw new MossImagesError(
      m(msg("Couldn't confirm the image's original chat. Refresh and try again.")),
      "invalid_canvas_origin_response",
    );
  return {
    account: { id: value.account.id, realm: value.account.realm },
    threadId: value.threadId,
  };
}

/** Resolve the selected conversation folder at the trusted server; never accept a renderer path. */
export async function loadMossImagesWorkspaceBinding(
  threadId: string,
  expectedAccount: { readonly id: string; readonly realm: string },
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImagesWorkspaceBinding> {
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(threadId))
    throw new MossImagesError(
      m(msg("The chat's working folder isn't ready yet.")),
      "invalid_canvas_thread",
    );
  const body = await readJson(
    `/api/moss/media/canvas/account?canvasThread=${encodeURIComponent(threadId)}`,
    { method: "GET", ...(signal ? { signal } : {}) },
    fetchImpl,
  );
  if (
    !isRecord(body) ||
    body.authenticated !== true ||
    !isRecord(body.user) ||
    body.user.id !== expectedAccount.id ||
    body.realm !== expectedAccount.realm
  )
    throw new MossImagesError(
      m(msg("The account changed. Refresh the Images page.")),
      "media_account_changed",
    );
  const workspace = body.workspace;
  if (
    !isRecord(workspace) ||
    workspace.threadId !== threadId ||
    typeof workspace.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/u.test(workspace.fingerprint)
  )
    throw new MossImagesError(
      m(msg("The chat's working folder isn't ready yet.")),
      "canvas_workspace_unavailable",
    );
  return { threadId, fingerprint: workspace.fingerprint };
}

/** A failure whose message is already written for the person, in the language on screen. */
export class MossImagesNotice extends Error {
  override name = "MossImagesNotice";
}

export class MossImagesError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "MossImagesError";
  }
}

type ImagesFetch = (input: string, init: RequestInit) => Promise<Response>;
const JOBS_PATH = "/api/moss/media/jobs";
const MAX_WAIT_MS = 35 * 60_000;
export const MAX_IMAGE_REFERENCE_BYTES = 4 * 1024 * 1024;
export const MAX_IMAGE_REFERENCES = 4;
export const MAX_TOTAL_REFERENCE_BYTES = 5 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isMossImageOutputUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isMossImageAsset(value: unknown, jobId: string): value is MossImageAsset {
  if (!isRecord(value)) return false;
  return (
    typeof value.assetId === "string" &&
    /^[a-f0-9]{64}$/u.test(value.assetId) &&
    typeof value.index === "number" &&
    Number.isInteger(value.index) &&
    value.index >= 0 &&
    value.index < 32 &&
    (value.kind === "image" || value.kind === "video") &&
    typeof value.contentType === "string" &&
    ["image/png", "image/jpeg", "image/webp", "image/avif", "video/mp4", "video/webm"].includes(
      value.contentType,
    ) &&
    value.contentType.startsWith(`${value.kind}/`) &&
    typeof value.byteLength === "number" &&
    Number.isSafeInteger(value.byteLength) &&
    value.byteLength > 0 &&
    value.byteLength <= (value.kind === "image" ? 32 : 128) * 1024 * 1024 &&
    value.downloadPath === `/api/moss/media/assets/${jobId}/${value.index}`
  );
}

export function mossImagePreviewSource(job: MossImageJob, index: number): string {
  const asset = job.assets?.find((item) => item.kind === "image" && item.index === index);
  return asset ? resolveWsHttpUrl(asset.downloadPath) : (job.imageUrls[index] ?? "");
}

export function isMossImageJob(value: unknown): value is MossImageJob {
  if (!isRecord(value)) return false;
  return (
    typeof value.jobId === "string" &&
    /^moss_[A-Za-z0-9_-]+$/.test(value.jobId) &&
    (value.revision === undefined ||
      (typeof value.revision === "number" &&
        Number.isSafeInteger(value.revision) &&
        value.revision >= 0)) &&
    (value.conversationId === undefined || isConversationId(value.conversationId)) &&
    (value.parentJobId === undefined ||
      value.parentJobId === null ||
      (typeof value.parentJobId === "string" &&
        /^moss_[A-Za-z0-9_-]{1,160}$/.test(value.parentJobId) &&
        value.parentJobId !== value.jobId)) &&
    (value.parentJobId === undefined || value.conversationId !== undefined) &&
    ["queued", "running", "succeeded", "failed_terminal", "reconciliation_required"].includes(
      String(value.status),
    ) &&
    typeof value.prompt === "string" &&
    typeof value.modelId === "string" &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt)) &&
    ["pending", "captured", "released", "exempt", "unknown"].includes(
      String(value.billingStatus),
    ) &&
    Array.isArray(value.imageUrls) &&
    value.imageUrls.every(isMossImageOutputUrl) &&
    (value.assets === undefined ||
      (Array.isArray(value.assets) &&
        value.assets.every((asset) => isMossImageAsset(asset, value.jobId as string)))) &&
    (value.persistenceStatus === undefined ||
      ["pending", "ready", "failed"].includes(String(value.persistenceStatus))) &&
    (value.videoUrls === undefined ||
      (Array.isArray(value.videoUrls) && value.videoUrls.every(isMossImageOutputUrl))) &&
    (value.operation === undefined ||
      ["text_to_image", "image_to_image", "image_edit", "video"].includes(
        String(value.operation),
      )) &&
    (value.status !== "succeeded" ||
      (value.operation === "video"
        ? Array.isArray(value.videoUrls) && value.videoUrls.length > 0
        : value.imageUrls.length > 0)) &&
    (value.billing === undefined ||
      (isRecord(value.billing) &&
        [
          "creditsReserved",
          "creditsCharged",
          "actualCostNano",
          "nanoPerCredit",
          "roundingNano",
        ].every(
          (key) =>
            value.billing &&
            isRecord(value.billing) &&
            (value.billing[key] === undefined ||
              (typeof value.billing[key] === "number" &&
                Number.isFinite(value.billing[key]) &&
                value.billing[key] >= 0)),
        ) &&
        (value.billing.walletKind === undefined ||
          value.billing.walletKind === "package_cost_v1" ||
          value.billing.walletKind === "media_cost_v1" ||
          value.billing.walletKind === "legacy_credit_v2") &&
        ["reservedNanoCny", "chargedNanoCny"].every(
          (key) =>
            value.billing &&
            isRecord(value.billing) &&
            (value.billing[key] === undefined || isMediaNanoAmount(value.billing[key])),
        ) &&
        (value.billing.fxVersion === undefined || typeof value.billing.fxVersion === "string") &&
        (value.billing.currency === undefined ||
          value.billing.currency === "USD" ||
          value.billing.currency === "CNY"))) &&
    (value.errorCode === undefined || typeof value.errorCode === "string") &&
    (value.errorMessage === undefined || typeof value.errorMessage === "string")
  );
}

function parseJob(value: unknown): MossImageJob {
  if (!isMossImageJob(value)) {
    throw new MossImagesError(
      m(msg("The service returned an invalid image task. Refresh and try again.")),
      "invalid_job_response",
    );
  }
  return value;
}

function isConversationId(value: unknown): value is string {
  return typeof value === "string" && /^mossconv_[a-f0-9]{32}$/.test(value);
}

function isHistoryCursor(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0 && value.length <= 4096);
}

export interface MossImagesHistoryPage {
  readonly account: { readonly id: string; readonly realm: string };
  readonly jobs: readonly MossImageJob[];
  readonly nextCursor: string | null;
  readonly conversationId?: string;
}

function parseMossImagesHistory(
  value: unknown,
  input: {
    readonly expectedAccount?: { readonly id: string; readonly realm: string };
    readonly conversationId?: string;
    readonly cursor?: string;
  },
): MossImagesHistoryPage {
  if (
    !isRecord(value) ||
    !isRecord(value.account) ||
    typeof value.account.id !== "string" ||
    !value.account.id ||
    value.account.id.length > 256 ||
    typeof value.account.realm !== "string" ||
    !value.account.realm ||
    value.account.realm.length > 128 ||
    (input.expectedAccount &&
      (value.account.id !== input.expectedAccount.id ||
        value.account.realm !== input.expectedAccount.realm))
  ) {
    throw new MossImagesError(
      m(msg("The account was switched. Refresh the generation history.")),
      input.expectedAccount ? "media_account_changed" : "invalid_history_response",
    );
  }
  if (
    !Array.isArray(value.jobs) ||
    value.jobs.length > (input.conversationId ? 50 : 24) ||
    !value.jobs.every(
      (job) =>
        isMossImageJob(job) &&
        job.operation !== "video" &&
        isConversationId(job.conversationId) &&
        job.parentJobId !== undefined &&
        (!input.conversationId || job.conversationId === input.conversationId),
    ) ||
    new Set(value.jobs.map((job) => job.jobId)).size !== value.jobs.length ||
    !isHistoryCursor(value.nextCursor) ||
    (input.cursor !== undefined && value.nextCursor === input.cursor) ||
    (input.conversationId !== undefined &&
      (value.conversationId !== input.conversationId || value.kind !== "image"))
  ) {
    throw new MossImagesError(
      m(msg("Couldn't read the full generation history. Try again.")),
      "invalid_history_response",
    );
  }
  return value as unknown as MossImagesHistoryPage;
}

/**
 * The request never got an HTTP answer: the connection dropped, or the local
 * server was too busy to answer within the time limit.
 */
export function isMossImagesTransportError(error: unknown): boolean {
  return (
    !(error instanceof MossImagesError) &&
    (error instanceof TypeError || (error instanceof Error && error.name === "TimeoutError"))
  );
}

const READ_RETRY_DELAYS_MS = [1_000, 3_000] as const;

function waitBeforeRetry(ms: number, signal: AbortSignal | undefined): Promise<void> {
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

/**
 * Reads only: a GET that never reached an answer is safe to ask again, and a
 * page that merely opens should not fail on one dropped or slow request.
 * Submissions never come through here; they are never retried automatically.
 */
async function readMossImagesGet(
  path: string,
  signal: AbortSignal | undefined,
  fetchImpl: ImagesFetch,
): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await readJson(path, { method: "GET", ...(signal ? { signal } : {}) }, fetchImpl);
    } catch (error) {
      const delay = READ_RETRY_DELAYS_MS[attempt];
      if (signal?.aborted || delay === undefined || !isMossImagesTransportError(error)) throw error;
      await waitBeforeRetry(delay, signal);
    }
  }
}

/** The CLI entry needs local image history, never the supplier model catalog. */
export async function loadMossImagesHome(
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImagesCatalog> {
  try {
    const value = await readMossImagesGet(
      "/api/moss/media/history?limit=24&kind=image",
      signal,
      fetchImpl,
    );
    signal?.throwIfAborted();
    const page = parseMossImagesHistory(value, {});
    return { account: page.account, models: [], jobs: page.jobs, nextCursor: page.nextCursor };
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error instanceof MossImagesError &&
      (error.status === 401 || error.code === "authentication_required")
    )
      return { account: null, models: [], jobs: [], nextCursor: null };
    throw error;
  }
}

/** Reading history never reconciles, retries or creates a supplier task. */
export async function loadMossImagesHistory(
  input: {
    readonly expectedAccount: { readonly id: string; readonly realm: string };
    readonly conversationId?: string;
    readonly cursor?: string;
  },
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImagesHistoryPage> {
  if (
    !input.expectedAccount?.id ||
    !input.expectedAccount.realm ||
    (input.conversationId !== undefined && !isConversationId(input.conversationId)) ||
    (input.cursor !== undefined &&
      (typeof input.cursor !== "string" || !isHistoryCursor(input.cursor)))
  ) {
    throw new MossImagesError(
      m(msg("The generation history address is invalid. Reopen it.")),
      "invalid_history_request",
    );
  }
  const query = new URLSearchParams({ limit: input.conversationId ? "50" : "24" });
  if (!input.conversationId) query.set("kind", "image");
  if (input.cursor !== undefined) query.set("cursor", input.cursor);
  const endpoint = input.conversationId
    ? `/api/moss/media/conversations/${encodeURIComponent(input.conversationId)}`
    : "/api/moss/media/history";
  const value = await readMossImagesGet(`${endpoint}?${query}`, signal, fetchImpl);
  signal?.throwIfAborted();
  return parseMossImagesHistory(value, input);
}

function isImageModel(value: unknown): value is MossImageModel {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    (value.kind === "image" || value.kind === "video") &&
    typeof value.installed === "boolean" &&
    typeof value.available === "boolean" &&
    (value.supportsReferences === undefined || typeof value.supportsReferences === "boolean") &&
    (value.supportsMaskEdits === undefined || typeof value.supportsMaskEdits === "boolean") &&
    (value.supportsTransparentBackground === undefined ||
      typeof value.supportsTransparentBackground === "boolean") &&
    (value.unavailableReason === undefined || typeof value.unavailableReason === "string") &&
    (value.priceLabel === undefined || typeof value.priceLabel === "string")
  );
}

/**
 * For loading images that already exist. Nothing was submitted, so the person
 * is not warned about duplicate tasks, and a dropped or slow connection reads
 * as what it is rather than as a broken image service.
 */
export function describeMossImagesReadError(error: unknown): string {
  if (isMossImagesTransportError(error))
    return m(msg("Image records haven’t loaded yet. Try opening this page again later."));
  return describeMossImagesError(error);
}

export function describeMossImagesError(error: unknown): string {
  if (error instanceof MossImagesError) {
    if (
      error.code === "canvas_origin_unavailable" ||
      error.code === "canvas_workspace_binding_invalid"
    )
      return m(
        msg(
          "The original chat or working folder for this image is no longer available. Restore it and reopen.",
        ),
      );
    if (error.status === 401 || error.code === "authentication_required")
      return m(msg("Sign in to your Moss account before generating images."));
    if (error.code === "media_account_changed")
      return m(
        msg(
          "The account has changed and the image workspace was refreshed. Confirm the account and submit again.",
        ),
      );
    if (error.code === "media_skill_not_installed")
      return m(
        msg(
          "Install and enable the official Skill for the selected model in the plugin marketplace.",
        ),
      );
    if (["MEDIA_ADMISSION_MAINTENANCE", "PROXY_CAPACITY_EXCEEDED"].includes(error.code))
      return m(
        msg(
          "Image generation is temporarily unavailable. Nothing was submitted and no charge was made.",
        ),
      );
    if (error.code === "reference_images_not_supported")
      return m(
        msg("The selected model doesn’t support reference images. Choose a different model."),
      );
    if (
      error.code === "mask_edits_not_supported" ||
      error.code === "transparent_background_not_supported"
    )
      return m(msg("The selected model doesn’t support this edit. Choose a model that does."));
    if (error.code === "invalid_mask_image")
      return m(
        msg(
          "The erase mask must be a PNG with an alpha channel, the same size as the original image, and under 4 MB.",
        ),
      );
    if (error.code === "provider_reference_upload_failed")
      return m(
        msg(
          "Reference image upload didn’t finish and no generation task was submitted. Check the image and try again.",
        ),
      );
    if (error.code === "request_too_large")
      return m(msg("The reference image file is too large. Reduce the image size and try again."));
    if (error.code === "invalid_history_cursor")
      return m(msg("The generation history page has expired. Refresh and reopen it."));
    if (error.code === "conversation_not_found")
      return m(msg("No image chat was found for this account. Refresh the generation history."));
    if (error.code === "media_history_unavailable")
      return m(msg("Generation history on this device can’t be read right now. Try again later."));
    if (error.code === "invalid_conversation")
      return m(
        msg(
          "The original image doesn’t match the current chat. Reopen the original image to edit it.",
        ),
      );
    if (
      [
        "insufficient_credits",
        "insufficient_media_balance",
        "service_cost_budget_exhausted",
      ].includes(error.code)
    )
      return m(msg("Your plan quota is used up."));
    if (error.code === "entitlement_required") return m(msg("Subscribe to a Moss plan first."));
    if (
      ["cost_budget_not_configured", "package_fx_unavailable", "media_fx_unavailable"].includes(
        error.code,
      )
    )
      return m(msg("Plan usage can’t be verified right now. Try again later."));
    if (error.code === "media_generation_not_configured" || error.code === "paid_media_unavailable")
      return m(msg("Image billing isn’t enabled for this account yet."));
    return error.message;
  }
  if (error instanceof Error && error.name === "AbortError")
    return m(
      msg("Stopped waiting. The background task may still be running. Refresh to see the result."),
    );
  // Only a request that never got an answer is a connection problem. Starting
  // an Images conversation fails earlier for local reasons (the CLI's image
  // Skill, an account change, a slow agent reply); reporting those as an
  // unreachable image service sent people looking in the wrong place.
  if (isMossImagesTransportError(error))
    return m(
      msg(
        "Can’t connect to the image service right now. Refresh task status, and don’t resubmit tasks that haven’t been confirmed.",
      ),
    );
  if (error instanceof LocalizedError) return error.message;
  if (error instanceof MossImagesNotice) return error.message;
  return m(msg("This couldn’t be sent. Try again later."));
}

export async function readMossImagesJson(
  path: string,
  init: RequestInit,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<unknown> {
  const response = await fetchImpl(resolveWsHttpUrl(path), {
    ...init,
    credentials: "include",
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)])
      : AbortSignal.timeout(30_000),
    headers: { "content-type": "application/json", ...init.headers },
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new MossImagesError(
      m(msg("The image service is temporarily unavailable. Refresh later.")),
      "invalid_response",
      response.status,
    );
  }
  if (!response.ok) {
    const record = isRecord(body) ? body : {};
    const nested = isRecord(record.error) ? record.error : record;
    const serverCode = String(nested.code ?? nested.errorCode ?? `http_${response.status}`);
    const code = serverCode === "account_changed" ? "media_account_changed" : serverCode;
    // Only a server-authored bounded string is surfaced; never render response HTML.
    const message = typeof nested.message === "string" ? nested.message : nested.errorMessage;
    throw new MossImagesError(
      typeof message === "string"
        ? message.slice(0, 500)
        : m(msg("The image request didn't finish. Refresh the task status.")),
      code,
      response.status,
    );
  }
  return body;
}

const readJson = readMossImagesJson;

export async function loadMossImagesCatalog(
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImagesCatalog> {
  const body = await readMossImagesGet(JOBS_PATH, signal, fetchImpl);
  if (
    !isRecord(body) ||
    !Array.isArray(body.models) ||
    !body.models.every(isImageModel) ||
    !Array.isArray(body.jobs) ||
    !body.jobs.every(isMossImageJob) ||
    (body.nextCursor !== undefined && !isHistoryCursor(body.nextCursor)) ||
    !(
      body.mediaWallet === undefined ||
      (isRecord(body.mediaWallet) &&
        body.mediaWallet.walletKind === "media_cost_v1" &&
        body.mediaWallet.currency === "CNY" &&
        body.mediaWallet.pointsPerCny === 100 &&
        isMediaNanoAmount(body.mediaWallet.availableNanoCny) &&
        isMediaNanoAmount(body.mediaWallet.heldNanoCny) &&
        (body.mediaWallet.reviewRequired === undefined ||
          typeof body.mediaWallet.reviewRequired === "boolean"))
    ) ||
    !(
      body.account === null ||
      (isRecord(body.account) &&
        typeof body.account.id === "string" &&
        typeof body.account.realm === "string")
    )
  ) {
    throw new MossImagesError(
      m(msg("Couldn't read this account's image workspace. Refresh.")),
      "invalid_catalog_response",
    );
  }
  const catalog = body as unknown as MossImagesCatalog;
  return { ...catalog, jobs: catalog.jobs.filter((job) => job.operation !== "video") };
}

export async function requestMossImagesGenerate(
  input: MossImagesGenerateRequest,
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImageJob> {
  const prompt = input.prompt.trim();
  if (!prompt || prompt.length > 8_000 || !input.modelId || !input.idempotencyKey) {
    throw new MossImagesError(
      m(msg("Enter an image description of up to 8,000 characters and choose a model.")),
      "invalid_request",
    );
  }
  if (
    (input.conversationId === undefined) !== (input.parentJobId === undefined) ||
    (input.conversationId !== undefined && !isConversationId(input.conversationId)) ||
    (input.parentJobId !== undefined && !/^moss_[A-Za-z0-9_-]{1,160}$/.test(input.parentJobId))
  ) {
    throw new MossImagesError(
      m(msg("The image chat changed. Reopen the original image.")),
      "invalid_conversation_request",
    );
  }
  // Deliberately no automatic POST retry: an interrupted submission may already be billed.
  const { workspace, ...payload } = input;
  if (
    workspace &&
    (!/^[A-Za-z0-9_-]{1,128}$/u.test(workspace.threadId) ||
      !/^[a-f0-9]{64}$/u.test(workspace.fingerprint))
  )
    throw new MossImagesError(
      m(msg("The chat's working folder changed. Reopen it.")),
      "canvas_workspace_changed",
    );
  return parseJob(
    await readJson(
      workspace ? `${JOBS_PATH}?canvasThread=${encodeURIComponent(workspace.threadId)}` : JOBS_PATH,
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          prompt,
          ...(workspace
            ? { projectId: `thread:${workspace.threadId}`, expectedWorkspace: workspace }
            : {}),
        }),
        ...(signal ? { signal } : {}),
      },
      fetchImpl,
    ),
  );
}

/**
 * Posts a media job exactly as a Canvas card built it (a page's image or video card): the same
 * request the hosted Canvas sends. The server validates every field and the model. Never retried
 * automatically: an interrupted submission may already be billed.
 */
export async function requestMossMediaJob(
  body: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImageJob> {
  if (
    typeof body.idempotencyKey !== "string" ||
    !/^[A-Za-z0-9-]{8,128}$/u.test(body.idempotencyKey) ||
    typeof body.modelId !== "string" ||
    !body.modelId ||
    typeof body.prompt !== "string" ||
    !body.prompt.trim() ||
    body.prompt.length > 8_000 ||
    // A page card is not a conversation's Canvas: it never binds a conversation folder.
    (typeof body.projectId === "string" && body.projectId.startsWith("thread:")) ||
    body.expectedWorkspace !== undefined
  ) {
    throw new MossImagesError(
      m(msg("Enter a description of up to 8,000 characters and choose a model.")),
      "invalid_request",
    );
  }
  return parseJob(
    await readJson(
      JOBS_PATH,
      { method: "POST", body: JSON.stringify(body), ...(signal ? { signal } : {}) },
      fetchImpl,
    ),
  );
}

/** Reconcile the original operation without ever re-submitting a paid generation. */
export async function loadMossImageJob(
  jobId: string,
  signal: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<MossImageJob> {
  signal.throwIfAborted();
  const job = parseJob(
    await readJson(
      `${JOBS_PATH}/${encodeURIComponent(jobId)}`,
      { method: "GET", signal },
      fetchImpl,
    ),
  );
  signal.throwIfAborted();
  if (job.jobId !== jobId)
    throw new MossImagesError(
      m(msg("The image task's identity changed. Refresh.")),
      "job_identity_mismatch",
    );
  return job;
}

function waitForPoll(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function waitForMossImageJob(input: {
  readonly job: MossImageJob;
  readonly signal: AbortSignal;
  readonly onUpdate: (job: MossImageJob) => void;
  readonly fetchImpl?: ImagesFetch;
  readonly pollMs?: number;
  readonly timeoutMs?: number;
}): Promise<MossImageJob> {
  let job = input.job;
  const startedAt = Date.now();
  while (job.status === "queued" || job.status === "running") {
    input.signal.throwIfAborted();
    if (Date.now() - startedAt >= (input.timeoutMs ?? MAX_WAIT_MS)) {
      throw new MossImagesError(
        m(
          msg(
            "This is taking a while. The task may still be running in the background. Refresh to check, and don't generate it again.",
          ),
        ),
        "observation_timeout",
      );
    }
    await waitForPoll(input.pollMs ?? 5_000, input.signal);
    try {
      const next = await loadMossImageJob(
        job.jobId,
        input.signal,
        input.fetchImpl ?? globalThis.fetch,
      );
      job = next;
      input.onUpdate(job);
    } catch (error) {
      if (error instanceof MossImagesError && (error.status === 429 || error.status >= 500))
        continue;
      throw error;
    }
  }
  return job;
}

export async function readMossImageReference(file: File): Promise<string> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new MossImagesError(
      m(msg("Reference images must be PNG, JPEG or WebP.")),
      "invalid_reference_type",
    );
  }
  if (!file.size || file.size > MAX_IMAGE_REFERENCE_BYTES) {
    throw new MossImagesError(
      m(msg("Each reference image must be 4 MB or smaller.")),
      "reference_too_large",
    );
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener(
      "load",
      () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else
          reject(
            new MossImagesError(m(msg("Couldn't read the reference image.")), "invalid_reference"),
          );
      },
      { once: true },
    );
    reader.addEventListener(
      "error",
      () =>
        reject(
          new MossImagesError(m(msg("Couldn't read the reference image.")), "invalid_reference"),
        ),
      { once: true },
    );
    reader.readAsDataURL(file);
  });
}

/** Edit from the durable account-scoped copy, never a possibly expired supplier URL. */
export async function readMossImageAssetReference(
  asset: MossImageAsset,
  signal: AbortSignal,
  fetchImpl: ImagesFetch = globalThis.fetch,
): Promise<string> {
  if (
    !/^\/api\/moss\/media\/assets\/moss_[A-Za-z0-9_-]+\/[0-9]{1,2}$/u.test(asset.downloadPath) ||
    asset.kind !== "image" ||
    !["image/png", "image/jpeg", "image/webp"].includes(asset.contentType)
  ) {
    throw new MossImagesError(
      m(msg("This image format can't be edited further. Upload a PNG, JPEG or WebP.")),
      "invalid_reference_type",
    );
  }
  if (asset.byteLength > MAX_IMAGE_REFERENCE_BYTES) {
    throw new MossImagesError(
      m(
        msg(
          "The original image is larger than 4 MB. Make it smaller and upload it as a reference image.",
        ),
      ),
      "reference_too_large",
    );
  }
  const response = await fetchImpl(resolveWsHttpUrl(asset.downloadPath), {
    method: "GET",
    credentials: "include",
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok)
    throw new MossImagesError(
      m(msg("Couldn't read the saved original image. Refresh and try again.")),
      "asset_unavailable",
      response.status,
    );
  const contentType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const length = Number(response.headers.get("content-length") ?? "0");
  if (contentType !== asset.contentType || length > MAX_IMAGE_REFERENCE_BYTES) {
    throw new MossImagesError(
      m(msg("The saved image's format or size doesn't meet the reference image requirements.")),
      "invalid_reference",
    );
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  return readMossImageReference(new File([blob], "reference-image", { type: asset.contentType }));
}
