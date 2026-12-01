// Official media tools share the Images workspace service and account authority.
// No provider secret or account bearer is ever passed to a CLI process or tool result.
import { Effect } from "effect";
import {
  canvasVideoInputError,
  canvasVideoReferenceImageLimit,
  normalizeCanvasVideoInput,
} from "../../../../supabase/functions/moss-model-gateway/canvasVideoInput.ts";
import { hoolaCanvasModelKind, type HoolaCanvasJobSnapshot } from "../hoolaCanvasBridge";
import {
  MOSS_DEFAULT_IMAGE_MODEL_ID,
  MOSS_DEFAULT_VIDEO_MODEL_ID,
} from "@moss/shared/mossMediaPlugins";
import type { MossCanvasSummary } from "../mossCanvasSummary";
import {
  MOSS_CANVAS_MUTATE_LIMITS,
  MOSS_CANVAS_TEXT_SIZES,
  parseMossCanvasMutateOps,
  type MossCanvasMutateOp,
  type MossCanvasMutateResult,
} from "../mossCanvasMutate";
import { BOARD_COLORS, BOARD_GEOS } from "@moss/shared/spaceItems/boardCanvas";
import { readMossCanvasLiveSelection } from "../mossCanvasLiveSelection";
import { readWorkspaceMediaEditFiles, readWorkspaceMediaReferences } from "./mediaReferenceFiles";
import { mediaImageEditInputError } from "../mediaImageEditInput";
import {
  mediaAccountScope,
  MossMediaJobsError,
  type MossMediaCredential,
  type MossMediaJobsService,
} from "../mossMediaJobsService";
import type { CanvasOpenOutcome } from "./canvasEditorOps";
import { mcpToolResultJson, type McpToolCallResult } from "./protocol";
import { GatewayToolError, type ToolContext, type ToolEntry } from "./toolRuntime";

export const MOSS_MEDIA_TOOL_NAMES = [
  "moss_canvas_open",
  "moss_canvas_read",
  "moss_canvas_mutate",
  "moss_media_list",
  "moss_media_generate",
  "moss_media_get",
] as const;
const MAX_REFERENCE_CHARS = 7 * 1024 * 1024;
/**
 * An image call waits for its job like Codex's image tool: the turn stays open
 * while the chat shows the placeholder, and the finished image lands in place
 * before the agent answers. One call never waits past 50 seconds, which every
 * agent's MCP client survives (several default to 60 s). A slower job carries
 * on through moss_media_get, which waits the same way.
 */
export const MOSS_IMAGE_WAIT_SLICE_MS = 50_000;
const MOSS_IMAGE_WAIT_POLL_MS = 1_000;
/** After this long the agent stops waiting; the image still arrives in place. */
export const MOSS_IMAGE_WAIT_TOTAL_MS = 5 * 60_000;
/**
 * A video waits the same way, for longer: the turn stays open while the chat shows the video's
 * placeholder, and the player lands in place before the agent answers.
 */
export const MOSS_VIDEO_WAIT_TOTAL_MS = 25 * 60_000;
/**
 * Codex and Claude get Moss's own 65-minute client timeout for Moss tools (mcpInjection), so
 * one call may wait longer. It stays under Codex's 15-minute turn watchdog, which counts a
 * tool that is waiting as silence.
 */
export const MOSS_MEDIA_LONG_WAIT_SLICE_MS = 8 * 60_000;
const MOSS_MEDIA_LONG_WAIT_PROVIDERS: ReadonlySet<string> = new Set(["codex", "claudeAgent"]);
const GENERATE_KEYS = new Set([
  "modelId",
  "prompt",
  "idempotencyKey",
  "referenceImages",
  "referencePaths",
  "startFrameUrl",
  "endFrameUrl",
  "generationMode",
  "referenceVideos",
  "referenceVideoDurations",
  "referenceAudios",
  "referenceAudioDurations",
  "sourceVideoUrl",
  "sourceVideoDuration",
  "maskPath",
  "background",
  "outputFormat",
  "aspectRatio",
  "resolution",
  "duration",
  "generateAudio",
  "promptExtend",
]);

function invalid(): never {
  throw new MossMediaJobsError("invalid_request");
}

function threadProjectId(context: ToolContext): string {
  // The gateway binds this principal to the provider session. Keep the stable
  // thread id across turns/restarts, never a model-supplied project or session id.
  return `thread:${context.principal.threadId}`;
}
function readGenerateInput(
  args: Record<string, unknown>,
): Record<string, unknown> & { modelId: string; prompt: string; idempotencyKey: string } {
  if (Object.keys(args).some((key) => !GENERATE_KEYS.has(key))) invalid();
  const { modelId, prompt, idempotencyKey } = args;
  if (
    typeof modelId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{1,127}$/u.test(modelId) ||
    typeof prompt !== "string" ||
    !prompt.trim() ||
    prompt.trim().length > 8_000 ||
    typeof idempotencyKey !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(idempotencyKey)
  )
    invalid();
  const isVideo = hoolaCanvasModelKind(modelId) === "video";
  const maximumReferences = isVideo ? canvasVideoReferenceImageLimit(modelId) : 4;
  if (isVideo) {
    const error = canvasVideoInputError(args, {
      modelId,
      allowLocalReferencePaths: true,
    });
    if (error) throw new MossMediaJobsError(error);
  }
  if (args.referenceImages !== undefined) {
    if (!Array.isArray(args.referenceImages) || args.referenceImages.length > maximumReferences)
      invalid();
    let total = 0;
    for (const reference of args.referenceImages) {
      if (typeof reference !== "string") invalid();
      total += reference.length;
      if (total > MAX_REFERENCE_CHARS) invalid();
      if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/u.test(reference)) continue;
      try {
        const url = new URL(reference);
        if (url.protocol !== "https:" || url.username || url.password) invalid();
      } catch {
        invalid();
      }
    }
  }
  if (
    args.referencePaths !== undefined &&
    (!Array.isArray(args.referencePaths) ||
      args.referencePaths.length > maximumReferences ||
      args.referencePaths.some(
        (value) =>
          typeof value !== "string" || !value.trim() || value.length > 4096 || value.includes("\0"),
      ))
  )
    invalid();
  if (
    (Array.isArray(args.referencePaths) ? args.referencePaths.length : 0) +
      (Array.isArray(args.referenceImages) ? args.referenceImages.length : 0) >
    maximumReferences
  )
    invalid();
  if (
    args.maskPath !== undefined &&
    (typeof args.maskPath !== "string" ||
      !args.maskPath.trim() ||
      args.maskPath.length > 4096 ||
      args.maskPath.includes("\0"))
  )
    invalid();
  if (
    (args.background !== undefined &&
      (typeof args.background !== "string" ||
        !["auto", "opaque", "transparent"].includes(args.background))) ||
    (args.outputFormat !== undefined &&
      (typeof args.outputFormat !== "string" ||
        !["png", "jpeg", "webp"].includes(args.outputFormat))) ||
    (args.background === "transparent" && args.outputFormat === "jpeg")
  )
    invalid();
  for (const key of ["aspectRatio", "resolution"] as const) {
    const value = args[key];
    if (
      value !== undefined &&
      (typeof value !== "string" ||
        !value.trim() ||
        value.length > (key === "resolution" ? 16 : 32))
    )
      invalid();
  }
  if (
    args.duration !== undefined &&
    (!Number.isInteger(args.duration) || Number(args.duration) < 1 || Number(args.duration) > 30)
  )
    invalid();
  for (const key of ["generateAudio", "promptExtend"] as const) {
    if (args[key] !== undefined && typeof args[key] !== "boolean") invalid();
  }
  return {
    ...args,
    ...(isVideo ? normalizeCanvasVideoInput(args, modelId, true) : {}),
    modelId,
    prompt: prompt.trim(),
    idempotencyKey,
  };
}

function isImageJob(job: HoolaCanvasJobSnapshot): boolean {
  return job.operation !== "video";
}

function isImageJobSettled(job: HoolaCanvasJobSnapshot): boolean {
  return (
    job.status === "failed_terminal" ||
    job.status === "reconciliation_required" ||
    (job.status === "succeeded" && job.persistenceStatus !== "pending")
  );
}

function waitedTooLong(job: HoolaCanvasJobSnapshot, now: number): boolean {
  const startedAt = Date.parse(job.createdAt);
  const ceiling = isImageJob(job) ? MOSS_IMAGE_WAIT_TOTAL_MS : MOSS_VIDEO_WAIT_TOTAL_MS;
  return Number.isFinite(startedAt) && now - startedAt >= ceiling;
}

/**
 * What the agent should tell the person about an image job. A finished image is
 * already in the chat, so the agent must not narrate submission or a later
 * delivery, and must not paste the image again.
 */
function imageChatGuidance(job: HoolaCanvasJobSnapshot, now: number) {
  if (!isImageJob(job)) return videoChatGuidance(job, now);
  if (job.status === "succeeded" && job.persistenceStatus === "ready")
    return {
      image: "shown",
      note: "The finished image is already shown to the person in this chat, where the placeholder was. Do not say it was submitted, queued or will appear later, and do not paste, link or download it. Reply with at most one short sentence.",
    };
  if (job.status === "succeeded" && job.persistenceStatus === "failed")
    return {
      image: "failed",
      note: "The image was made but could not be saved, so the person sees 「图片没有生成出来」 with a retry button where the placeholder was. Say truthfully in one short sentence that the image did not come through and they can press retry; do not say it is done.",
    };
  if (job.status !== "queued" && job.status !== "running") return undefined;
  return waitedTooLong(job, now)
    ? {
        image: "generating",
        note: "Still generating after several minutes. Say in one short sentence that it is taking longer and will appear in this chat when ready, then finish. Do not call moss_media_get again.",
      }
    : {
        image: "generating",
        note: "Still generating; the person sees a placeholder in this chat. Call moss_media_get with this jobId now to keep waiting. Do not tell the person it was submitted.",
      };
}

/** What the agent should tell the person about a video job; it waits like an image does. */
function videoChatGuidance(job: HoolaCanvasJobSnapshot, now: number) {
  if (job.status === "succeeded" && job.persistenceStatus === "ready")
    return {
      video: "shown",
      note: "The finished video is already shown to the person in this chat as a player, where the placeholder was. Do not say it was submitted, queued or will appear later, and do not paste, link, download or describe its file. Reply with at most one short sentence.",
    };
  if (job.status === "succeeded" && job.persistenceStatus === "failed")
    return {
      video: "failed",
      note: "The video was made but could not be saved, so the person sees that it did not come through, with a retry button, where the placeholder was. Say truthfully in one short sentence that the video did not come through and they can press retry; do not say it is done.",
    };
  if (job.status !== "queued" && job.status !== "running") return undefined;
  return waitedTooLong(job, now)
    ? {
        video: "generating",
        note: "Still generating after a long time. The person still sees the video's placeholder with how long it has been going, and the player will replace it by itself. Say truthfully in one short sentence that the video is still being made and will appear here when it is ready, then finish. Do not call moss_media_get again, and do not say it is done.",
      }
    : {
        video: "generating",
        note: "Still generating; the person sees the video's placeholder in this chat, with how long it has been going. Call moss_media_get with this jobId now to keep waiting. Do not tell the person it was submitted, and do not finish the turn yet.",
      };
}

function failure(error: unknown): McpToolCallResult {
  // Service errors have safe codes. Do not return exception strings which can contain
  // request URLs, credentials, provider payloads or filesystem paths.
  const code =
    error instanceof MossMediaJobsError || error instanceof GatewayToolError
      ? error.code
      : "media_request_failed";
  return {
    ...mcpToolResultJson({
      error: {
        code,
        message:
          code === "media_account_changed"
            ? "The active Moss account changed during this turn. Start a new user turn before generating media."
            : code === "authentication_required"
              ? "Sign in to a Moss account to use official media skills."
              : code === "media_skill_not_installed"
                ? "Install and enable this official model skill in the Moss plugin marketplace."
                : code === "canvas_not_open" || code === "canvas_open_required"
                  ? "The 画布 has to be open for this edit. Call moss_canvas_open, then call moss_canvas_mutate again with the same ops."
                  : code === "canvas_busy"
                    ? "The 画布 kept changing while Moss saved this edit. Call moss_canvas_read, then call moss_canvas_mutate again."
                    : code === "canvas_ops_invalid"
                      ? "One of the ops is invalid (an unknown key, id or shape). Nothing was changed. Check the ops with moss_canvas_read and call again."
                      : "The media request did not complete. Check moss_media_list and the job state before retrying. Reuse the same idempotencyKey for the same request.",
      },
    }),
    isError: true,
  };
}

export interface AgentGatewayMediaToolsInput {
  readonly service: Pick<MossMediaJobsService, "list" | "create" | "check"> &
    Partial<Pick<MossMediaJobsService, "readOwnedJob">>;
  /** The billed account plus the models its installed skills allow. */
  readonly resolveCredential: Effect.Effect<MossMediaCredential, unknown>;
  /**
   * The same account without the installed-skill read. Opening or reading
   * Canvas bills nothing, so it must not wait on plugin discovery.
   */
  readonly resolveCanvasCredential?: Effect.Effect<MossMediaCredential, unknown>;
  readonly readCanvas?: (
    request: { threadId: string },
    credential: MossMediaCredential,
    context: ToolContext,
  ) => Effect.Effect<MossCanvasSummary, unknown>;
  readonly mutateCanvas?: (
    request: {
      threadId: string;
      ops: readonly MossCanvasMutateOp[];
      title?: string;
      open: boolean;
    },
    credential: MossMediaCredential,
    context: ToolContext,
  ) => Effect.Effect<MossCanvasMutateResult, unknown>;
  /**
   * Offers moss_canvas_mutate to agents. Off until the tool applies its changes through the
   * open Canvas editor: today it writes the saved board from the server, which can drop what
   * a person drew since the last autosave, or be overwritten by it (WO-3, 2026-11-24).
   */
  readonly enableCanvasMutate?: boolean;
  readonly resolveWorkspaceRoot?: (context: ToolContext) => Effect.Effect<string | null>;
  readonly focusCanvasJob?: (
    jobId: string,
    threadId: string,
    credential: MossMediaCredential,
    authorize: () => Promise<void>,
  ) => Effect.Effect<void, unknown>;
  readonly openCanvas?: (
    request: { threadId: string; jobId?: string; imageIndex?: number },
    context: ToolContext,
  ) => Effect.Effect<CanvasOpenOutcome, unknown>;
  /** Test seam for the image wait; production uses the constants above. */
  readonly imageWait?: {
    readonly sliceMs: number;
    readonly pollMs: number;
    /** One call's wait for Codex and Claude, which allow Moss tools 65 minutes. */
    readonly longSliceMs?: number;
  };
}

export function makeAgentGatewayMediaTools(
  input: AgentGatewayMediaToolsInput,
): readonly ToolEntry[] {
  // An authenticated provider session may advance to another user turn, but a
  // tool call never silently changes its billing account within the same turn.
  const leases = new Map<string, { readonly turnId: string; readonly scope: string }>();
  const credentialFor = (
    context: ToolContext,
    resolve: Effect.Effect<MossMediaCredential, unknown> = input.resolveCredential,
  ) =>
    Effect.gen(function* () {
      yield* context.assertCallerTurnActive();
      if (!context.callerTurnId)
        return yield* Effect.fail(
          new GatewayToolError("active_turn_required", "An active user turn is required."),
        );
      const credential = yield* resolve;
      yield* context.assertCallerTurnActive();
      const scope = yield* Effect.try({
        try: () => mediaAccountScope(credential),
        catch: (error) => error,
      });
      const previous = leases.get(context.callerSessionKey);
      if (previous?.turnId === context.callerTurnId && previous.scope !== scope) {
        return yield* Effect.fail(new MossMediaJobsError("media_account_changed", 409));
      }
      // Never evict a live session's binding and accidentally allow it to rebind.
      if (!previous && leases.size >= 4096)
        return yield* Effect.fail(new MossMediaJobsError("media_session_capacity", 503));
      leases.set(context.callerSessionKey, { turnId: context.callerTurnId, scope });
      return credential;
    });
  const canvasCredentialFor = (context: ToolContext) =>
    credentialFor(context, input.resolveCanvasCredential ?? input.resolveCredential);
  const guarded = (effect: Effect.Effect<McpToolCallResult, unknown>) =>
    effect.pipe(
      Effect.catch((error) => Effect.succeed(failure(error))),
      Effect.catchDefect((error) => Effect.succeed(failure(error))),
    );
  const waitSliceMs = input.imageWait?.sliceMs ?? MOSS_IMAGE_WAIT_SLICE_MS;
  const waitPollMs = input.imageWait?.pollMs ?? MOSS_IMAGE_WAIT_POLL_MS;
  // Observe the caller's own image job from local state only. The broker run
  // that create() started does the supplier work, so waiting never submits,
  // reconciles or bills anything. A stopped turn ends the wait at once.
  const longWaitSliceMs = input.imageWait?.longSliceMs ?? MOSS_MEDIA_LONG_WAIT_SLICE_MS;
  const waitForImage = (job: HoolaCanvasJobSnapshot, context: ToolContext) =>
    Effect.gen(function* () {
      const { service } = input;
      if (!service.readOwnedJob || isImageJobSettled(job) || waitedTooLong(job, Date.now()))
        return job;
      // Never past the job's own ceiling, so the agent hears "still generating" in time.
      const ceiling =
        Date.parse(job.createdAt) +
        (isImageJob(job) ? MOSS_IMAGE_WAIT_TOTAL_MS : MOSS_VIDEO_WAIT_TOTAL_MS);
      const slice = MOSS_MEDIA_LONG_WAIT_PROVIDERS.has(String(context.callerProvider))
        ? longWaitSliceMs
        : waitSliceMs;
      const deadline = Math.min(Date.now() + slice, Number.isFinite(ceiling) ? ceiling : Infinity);
      let current = job;
      while (!isImageJobSettled(current) && Date.now() < deadline) {
        yield* Effect.sleep(Math.max(0, Math.min(waitPollMs, deadline - Date.now())));
        const credential = yield* credentialFor(context);
        const next = yield* Effect.tryPromise({
          // Called on the service itself: the real one keeps private state.
          try: () => service.readOwnedJob!(job.jobId, credential),
          catch: (error) => error,
        });
        if (next.projectId !== threadProjectId(context)) break;
        current = next;
      }
      return current;
    });
  const imageResult = (job: HoolaCanvasJobSnapshot) => {
    const chat = imageChatGuidance(job, Date.now());
    return mcpToolResultJson(chat ? { ...job, chat } : job);
  };
  const tools: ToolEntry[] = [
    {
      definition: {
        name: "moss_canvas_open",
        description:
          "Open Moss Canvas (画布) for this conversation in the side panel of the person's Moss window. It returns once the 画布 is on screen (opened: true); opened: false means it is not. This tool is the only way to open it: never use a browser, the shell or computer use to open Moss or its Canvas. It is not a document space: never use moss_pages_* for Canvas. Use moss_canvas_read to inspect shapes or the person's selection. Call this whenever the person asks to open, show or use Canvas/画布/白板, or to lay out or edit an image there; do not open it on your own after an ordinary generation. Optional jobId (an image job from this conversation, from moss_media_list or moss_media_generate) focuses that image; imageIndex picks one of its outputs. Opening generates nothing and costs nothing.",
        inputSchema: {
          type: "object",
          properties: {
            jobId: {
              type: "string",
              description:
                "Existing image job returned by moss_media_list or moss_media_generate in this caller thread.",
            },
            imageIndex: { type: "integer", minimum: 0, maximum: 31 },
          },
          additionalProperties: false,
        },
      },
      requiredCapability: "thread:write",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            if (
              Object.keys(args).some((key) => !["jobId", "imageIndex"].includes(key)) ||
              (args.jobId !== undefined &&
                (typeof args.jobId !== "string" ||
                  !/^moss_[A-Za-z0-9_-]{1,128}$/u.test(args.jobId))) ||
              (args.imageIndex !== undefined &&
                (args.jobId === undefined ||
                  typeof args.imageIndex !== "number" ||
                  !Number.isInteger(args.imageIndex) ||
                  args.imageIndex < 0 ||
                  args.imageIndex > 31))
            )
              return yield* Effect.fail(new MossMediaJobsError("invalid_request"));
            const credential = yield* canvasCredentialFor(context);
            if (!input.openCanvas)
              return yield* Effect.fail(new MossMediaJobsError("canvas_host_unavailable", 503));
            if (args.jobId !== undefined) {
              if (!input.service.readOwnedJob)
                return yield* Effect.fail(new MossMediaJobsError("canvas_host_unavailable", 503));
              const job = yield* Effect.tryPromise({
                try: () => input.service.readOwnedJob!(args.jobId as string, credential),
                catch: (error) => error,
              });
              if (
                job.projectId !== threadProjectId(context) ||
                job.operation === "video" ||
                !job.imageUrls[Number(args.imageIndex ?? 0)]
              )
                return yield* Effect.fail(new MossMediaJobsError("job_not_found", 404));
              if (input.focusCanvasJob) {
                const jobId = args.jobId as string;
                yield* input.focusCanvasJob(jobId, context.callerThreadId, credential, () =>
                  Effect.runPromise(canvasCredentialFor(context).pipe(Effect.asVoid)),
                );
              }
            }
            yield* canvasCredentialFor(context);
            const outcome = yield* input.openCanvas(
              {
                threadId: context.callerThreadId,
                ...(args.jobId !== undefined
                  ? { jobId: args.jobId as string, imageIndex: Number(args.imageIndex ?? 0) }
                  : {}),
              },
              context,
            );
            return mcpToolResultJson({
              opened: outcome === "mounted",
              threadId: context.callerThreadId,
              supplierRequests: 0,
              ...(outcome === "deferred"
                ? {
                    note: "The person is looking at another conversation; the 画布 shows beside this chat when they come back to it. Say that, not that it is open now.",
                  }
                : outcome === "not-open"
                  ? {
                      note: "The 画布 did not appear in the person's window. Do not say it is open; say in one short sentence that it did not open.",
                    }
                  : {}),
            });
          }),
        ),
    },
    {
      definition: {
        name: "moss_canvas_read",
        description:
          'Read what is on this conversation\'s Moss Canvas (画布): its shapes (type, text, position and size), the images and videos generated in this conversation that it shows (jobId, prompt, model, status), and selection: what the person has selected on the Canvas right now (selected images, and selected text, notes and shapes with their text; null when nothing is selected). When the person says "this", "these" or "the selected" about the Canvas, read selection. Read-only: it never changes the Canvas, generates nothing and costs nothing. exists=false means the Canvas has not been opened or used yet.',
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      requiredCapability: "thread:read",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            if (Object.keys(args).length)
              return yield* Effect.fail(new MossMediaJobsError("invalid_request"));
            const credential = yield* canvasCredentialFor(context);
            if (!input.readCanvas)
              return yield* Effect.fail(new MossMediaJobsError("canvas_host_unavailable", 503));
            const summary = yield* input.readCanvas(
              { threadId: context.callerThreadId },
              credential,
              context,
            );
            yield* canvasCredentialFor(context);
            // What the person has selected right now, like the browser panel's
            // selected element: null when nothing is selected.
            const selection = readMossCanvasLiveSelection(context.callerThreadId);
            return mcpToolResultJson({ threadId: context.callerThreadId, ...summary, selection });
          }),
        ),
    },
    {
      definition: {
        name: "moss_canvas_mutate",
        description:
          "Draw, organize, update, connect, or clear items directly on this conversation's Moss Canvas (画布) and optionally open/refresh it in the right panel. Supports addFrame, addNote, addText, addShape, connect (assign key strings to shapes in the same ops batch to connect or place notes inside a frame), update, delete (by shape id from moss_canvas_read), and clear. Never use moss_pages_* for conversation Whiteboard/Canvas.",
        inputSchema: {
          type: "object",
          properties: {
            ops: {
              type: "array",
              minItems: 1,
              maxItems: MOSS_CANVAS_MUTATE_LIMITS.maxOpsPerCall,
              description: "Ordered list of board operations to apply atomically.",
              items: {
                type: "object",
                properties: {
                  op: {
                    type: "string",
                    enum: [
                      "addFrame",
                      "addNote",
                      "addText",
                      "addShape",
                      "connect",
                      "update",
                      "delete",
                      "clear",
                    ],
                  },
                  key: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" },
                  id: { type: "string" },
                  ids: { type: "array", items: { type: "string" } },
                  name: { type: "string", maxLength: MOSS_CANVAS_MUTATE_LIMITS.maxFrameNameLength },
                  text: { type: "string", maxLength: MOSS_CANVAS_MUTATE_LIMITS.maxTextLength },
                  color: { type: "string", enum: [...BOARD_COLORS] },
                  geo: { type: "string", enum: [...BOARD_GEOS] },
                  size: { type: "string", enum: [...MOSS_CANVAS_TEXT_SIZES] },
                  frame: { type: "string" },
                  from: { type: "string" },
                  to: { type: "string" },
                  x: { type: "number" },
                  y: { type: "number" },
                  w: { type: "number" },
                  h: { type: "number" },
                },
                required: ["op"],
              },
            },
            title: { type: "string", minLength: 1, maxLength: 120 },
            open: {
              type: "boolean",
              description: "Whether to open/focus the 画布 panel beside the chat (default true).",
            },
          },
          required: ["ops"],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      requiredCapability: "thread:write",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            if (
              Object.keys(args).some((key) => !["ops", "title", "open"].includes(key)) ||
              (args.title !== undefined &&
                (typeof args.title !== "string" ||
                  !args.title.trim() ||
                  args.title.length > 120)) ||
              (args.open !== undefined && typeof args.open !== "boolean")
            ) {
              return yield* Effect.fail(new MossMediaJobsError("invalid_request"));
            }
            const ops = parseMossCanvasMutateOps(args.ops);
            const open = args.open !== false;
            const credential = yield* canvasCredentialFor(context);
            if (!input.mutateCanvas) {
              return yield* Effect.fail(new MossMediaJobsError("canvas_host_unavailable", 503));
            }
            const result = yield* input.mutateCanvas(
              {
                threadId: context.callerThreadId,
                ops,
                ...(typeof args.title === "string" && args.title.trim()
                  ? { title: args.title.trim() }
                  : {}),
                open,
              },
              credential,
              context,
            );
            yield* canvasCredentialFor(context);
            return mcpToolResultJson({
              updated: true,
              threadId: context.callerThreadId,
              opened: open,
              ...result,
            });
          }),
        ),
    },
    {
      definition: {
        name: "moss_media_list",
        description: `List the person's image/video models (installed, available, price) and the media jobs created in this conversation. Use this when the person's Moss media request needs model discovery or status. For a Moss request, use the named model or the default: ${MOSS_DEFAULT_IMAGE_MODEL_ID} for images, ${MOSS_DEFAULT_VIDEO_MODEL_ID} for videos. Account details, wallet balance, other conversations' jobs and provider credentials are not exposed.`,
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      requiredCapability: "thread:read",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            if (Object.keys(args).length)
              return yield* Effect.fail(new MossMediaJobsError("invalid_request"));
            const credential = yield* credentialFor(context);
            const result = yield* Effect.tryPromise({
              try: () => input.service.list(credential),
              catch: (error) => error,
            });
            // Recheck account/turn before exposing a response after a network wait.
            yield* credentialFor(context);
            return mcpToolResultJson({
              models: result.models,
              jobs: result.jobs.filter((job) => job.projectId === threadProjectId(context)),
              ...(result.errorCode ? { errorCode: result.errorCode } : {}),
            });
          }),
        ),
    },
    {
      definition: {
        name: "moss_media_generate",
        description:
          "Generate or edit an image/video with an installed official model using the current Moss account's shared package allowance at actual supplier cost. Generate through Moss for a request routed to the person's Moss account. In a personal Codex session, use this for images only if the person explicitly chose Moss; prefer an available native Codex image tool for an ordinary request. If a Moss model is not known, moss_media_list can show the available models. Supply a unique idempotencyKey for each intended generation. Unknown outcomes must be observed through the existing job and records; never automatically submit another generation. For an image, this call waits while Moss generates it: the person sees a placeholder in this chat that turns into the finished image in place. If the result says the image is still generating, call moss_media_get with its jobId to keep waiting. Once the result says the image is shown, it is already in the chat: never say it was submitted, queued or will appear later, and reply with at most one short sentence. Do not sleep or run shell commands to wait. A video waits the same way, for longer (usually a few minutes): the person sees the video's placeholder with how long it has been going, and the player replaces it in place; if the result says it is still generating, call moss_media_get again. Only if the person asks to see or edit it on Canvas, call moss_canvas_open with the jobId. Completed images appear automatically in the conversation; do not emit duplicate Markdown images or download/copy the outputs again. Charged to the person's Moss credits. Reply to the person in their own language. For edits pass the selected original HTTPS output URL in referenceImages, or local image files inside the caller workspace in referencePaths (no base64 needed). Never request, print, or pass an API key. Account changes during a turn require a new user turn.",
        inputSchema: {
          type: "object",
          properties: {
            modelId: { type: "string", minLength: 2, maxLength: 128 },
            prompt: { type: "string", minLength: 1, maxLength: 8_000 },
            idempotencyKey: {
              type: "string",
              minLength: 1,
              maxLength: 128,
              description:
                "Stable unique key for this intended generation. Reuse on retries; change only for a new generation.",
            },
            referenceImages: {
              type: "array",
              maxItems: 30,
              items: { type: "string" },
              description:
                "HTTPS output/reference URLs or PNG/JPEG/WebP base64 data URLs; total encoded content <= 7 MiB.",
            },
            referencePaths: {
              type: "array",
              maxItems: 30,
              items: { type: "string", maxLength: 4096 },
              description:
                "Explicit PNG/JPEG/WebP files inside the caller thread workspace; model-specific limit (Seedance 2.5:30, Wan3:10, H3/HappyHorse:9, HappyHorse edit:5, image models:4) and combined local bytes <= 5 MiB. Paths outside that workspace and symbolic-link files are rejected.",
            },
            startFrameUrl: {
              type: "string",
              maxLength: 8 * 1024 * 1024,
              description:
                "First frame for Wan 3, Seedance 2.5, MiniMax H3/H3 Max, or HappyHorse. HTTPS or bounded PNG/JPEG/WebP data URL. First/last frames cannot mix with reference images/video/audio.",
            },
            endFrameUrl: {
              type: "string",
              maxLength: 8 * 1024 * 1024,
              description:
                "Last frame for Wan 3, Seedance 2.5, or MiniMax H3/H3 Max. MiniMax also supports a last frame alone.",
            },
            generationMode: {
              type: "string",
              enum: ["normal", "first-frame", "last-frame", "start-end", "reference", "video-edit"],
              description:
                "Optional explicit video mode; must match supplied media. HappyHorse editing uses modelId happyhorse-video-edit and sourceVideoUrl.",
            },
            referenceVideos: {
              type: "array",
              maxItems: 10,
              items: { type: "string", maxLength: 4096 },
              description:
                "Public HTTPS video references. Supply matching referenceVideoDurations. Model-specific count and duration limits are enforced.",
            },
            referenceVideoDurations: {
              type: "array",
              maxItems: 10,
              items: { type: "number", minimum: 1, maximum: 30 },
            },
            referenceAudios: {
              type: "array",
              maxItems: 10,
              items: { type: "string", maxLength: 4096 },
              description:
                "Public HTTPS audio references. Supply matching referenceAudioDurations.",
            },
            referenceAudioDurations: {
              type: "array",
              maxItems: 10,
              items: { type: "number", minimum: 1, maximum: 30 },
            },
            sourceVideoUrl: {
              type: "string",
              maxLength: 4096,
              description:
                "Public HTTPS MP4/MOV to edit, only with happyhorse-video-edit. Supply sourceVideoDuration and omit duration; only the first 15 output seconds are used.",
            },
            sourceVideoDuration: { type: "number", minimum: 3, maximum: 60 },
            maskPath: {
              type: "string",
              maxLength: 4096,
              description:
                "Optional local PNG mask inside the caller workspace, only when moss_media_list reports supportsMaskEdits. Transparent pixels select the edit area. The first reference must be a PNG file/data image of the same dimensions; a remote URL is insufficient. Mask must contain an alpha channel and be smaller than 4 MiB. All local references plus mask share a 5 MiB byte limit, and all encoded references plus mask share 7 MiB. Supply the path, never generate base64 in model output.",
            },
            background: {
              type: "string",
              enum: ["auto", "opaque", "transparent"],
              description:
                "Transparent requires supportsTransparentBackground in moss_media_list and PNG or WebP output.",
            },
            outputFormat: { type: "string", enum: ["png", "jpeg", "webp"] },
            aspectRatio: { type: "string", maxLength: 32 },
            resolution: { type: "string", maxLength: 16 },
            duration: { type: "integer", minimum: 1, maximum: 30 },
            generateAudio: { type: "boolean" },
            promptExtend: { type: "boolean" },
          },
          required: ["modelId", "prompt", "idempotencyKey"],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      requiredCapability: "thread:write",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            const parsed = yield* Effect.try({
              try: () => readGenerateInput(args),
              catch: (error) => error,
            });
            const credential = yield* credentialFor(context);
            const referencePaths = Array.isArray(parsed.referencePaths)
              ? (parsed.referencePaths as string[])
              : [];
            const needsWorkspace =
              referencePaths.length > 0 ||
              parsed.maskPath !== undefined ||
              hoolaCanvasModelKind(parsed.modelId) === "video";
            const selectedWorkspace =
              needsWorkspace && input.resolveWorkspaceRoot
                ? yield* input.resolveWorkspaceRoot(context)
                : null;
            const references = Array.isArray(parsed.referenceImages)
              ? [...(parsed.referenceImages as string[])]
              : [];
            let maskImage: string | undefined;
            if (referencePaths.length || parsed.maskPath !== undefined) {
              const root = selectedWorkspace;
              if (!root) return yield* Effect.fail(new MossMediaJobsError("workspace_required"));
              if (typeof parsed.maskPath === "string") {
                const files = yield* Effect.tryPromise({
                  try: () =>
                    readWorkspaceMediaEditFiles(root, referencePaths, parsed.maskPath as string),
                  catch: (error) => error,
                });
                references.push(...files.references);
                maskImage = files.maskImage;
              } else {
                references.push(
                  ...(yield* Effect.tryPromise({
                    try: () =>
                      readWorkspaceMediaReferences(
                        root,
                        referencePaths,
                        hoolaCanvasModelKind(parsed.modelId) === "video"
                          ? canvasVideoReferenceImageLimit(parsed.modelId)
                          : 4,
                      ),
                    catch: (error) => error,
                  })),
                );
              }
            }
            if (
              references.reduce((sum, value) => sum + value.length, 0) + (maskImage?.length ?? 0) >
              MAX_REFERENCE_CHARS
            )
              return yield* Effect.fail(new MossMediaJobsError("request_too_large", 413));
            const editError = mediaImageEditInputError({
              ...parsed,
              referenceImages: references,
              maskImage,
            });
            if (editError) return yield* Effect.fail(new MossMediaJobsError(editError));
            const { referencePaths: _paths, maskPath: _maskPath, ...request } = parsed;
            const job = yield* Effect.tryPromise({
              try: () =>
                input.service.create(
                  {
                    ...request,
                    ...(references.length ? { referenceImages: references } : {}),
                    ...(maskImage ? { maskImage } : {}),
                    projectId: threadProjectId(context),
                    metadata: {
                      sourceSurface: "moss-agent-media",
                      threadId: context.callerThreadId,
                    },
                  },
                  credential,
                  () =>
                    Effect.runPromise(
                      Effect.result(
                        Effect.gen(function* () {
                          const fresh = yield* credentialFor(context);
                          if (!fresh.installedModelIds?.includes(parsed.modelId))
                            return yield* Effect.fail(
                              new MossMediaJobsError("media_skill_not_installed", 403),
                            );
                        }),
                      ),
                    ).then((result) => {
                      if (result._tag === "Failure") throw result.failure;
                    }),
                  selectedWorkspace ?? undefined,
                  {
                    threadId: context.callerThreadId,
                    turnId: context.callerTurnId!,
                  },
                ),
              catch: (error) => error,
            });
            yield* credentialFor(context);
            if (job.projectId !== threadProjectId(context))
              return yield* Effect.fail(new MossMediaJobsError("job_not_found", 404));
            const settled = yield* waitForImage(job, context);
            yield* credentialFor(context);
            return imageResult(settled);
          }),
        ),
    },
    {
      definition: {
        name: "moss_media_get",
        description:
          "Read/resume a persisted media job created in this caller thread. For an image or video that is still generating it waits for the result (up to several minutes) while the person sees its placeholder; call it again if it is still generating. Use it with a previously returned jobId; jobs from other threads are not accessible. Do not submit another generation just because a task is slow. Reconciliation means the provider outcome or billing is still unknown, not that credits were refunded.",
        inputSchema: {
          type: "object",
          properties: {
            jobId: { type: "string", pattern: "^moss_[A-Za-z0-9_-]+$", maxLength: 133 },
          },
          required: ["jobId"],
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      requiredCapability: "thread:read",
      requiresActiveTurn: true,
      handler: (args, context) =>
        guarded(
          Effect.gen(function* () {
            if (
              Object.keys(args).some((key) => key !== "jobId") ||
              typeof args.jobId !== "string" ||
              !/^moss_[A-Za-z0-9_-]{1,128}$/u.test(args.jobId)
            )
              return yield* Effect.fail(new MossMediaJobsError("invalid_request"));
            const credential = yield* credentialFor(context);
            const projectId = threadProjectId(context);
            const job = yield* Effect.tryPromise({
              try: () => input.service.check(args.jobId as string, credential, projectId),
              catch: (error) => error,
            });
            yield* credentialFor(context);
            if (job.projectId !== projectId)
              return yield* Effect.fail(new MossMediaJobsError("job_not_found", 404));
            const settled = yield* waitForImage(job, context);
            yield* credentialFor(context);
            return imageResult(settled);
          }),
        ),
    },
  ];
  return input.enableCanvasMutate
    ? tools
    : tools.filter((tool) => tool.definition.name !== "moss_canvas_mutate");
}
