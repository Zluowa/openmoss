// FILE: DesignEditor.tsx
// Purpose: Unified 设计 host: mounts the ONE unified `MossCanvasWebSurface` canvas with the
//          Design kit enabled by default (`moss_default_kits=design`), migrating existing
//          `DesignCanvas` items losslessly & idempotently while preserving pre-migration backup
//          revisions, `DesignPlayer` Play overlay, Export (HTML/PNG/SVG/PDF), and live
//          `moss_design_*` room/revision sync — with ZERO duplicate bottom toolbars or comments.
// Layer: 资料空间 设计 (web). SpaceTypedItemView renders this for `kind: "design"` items.

import type { PagesReadResult, PageTypedItem, SpaceId } from "@moss/contracts";
import {
  applyDesignOpsLeniently,
  boardsInReadingOrder,
  designCanvasProjectKey,
  diffDesignCanvas,
  type DesignCanvas,
  type DesignPaper,
} from "@moss/shared/spaceItems/designCanvas";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { downloadBlob } from "~/lib/browserDownload";
import { isImeComposingKeyEvent } from "~/lib/imeKeyEvent";
import { DownloadIcon, SparklesIcon, Undo2Icon } from "~/lib/icons";
import { uploadLibraryFiles } from "~/lib/libraryUpload";
import { resolveWsHttpUrl } from "~/lib/wsHttpUrl";
import { ComposerPickerMenuPopup } from "../../chat/ComposerPickerMenuPopup";
import { MossCanvasWebSurface } from "../../MossCanvasWebSurface";
import { useCurrentAccountIdentity } from "../../SidebarAccountMenu";
import type {
  SpaceCanvasDockController,
  SpaceCanvasHostInsets,
  SpaceCanvasSelectionContext,
} from "../../space/spaceCanvasDockContract";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { type SpaceTitleMenuHostCapabilities } from "../shared/SpaceEditorChrome";
import {
  ensureDesignCanvasMigrationMeta,
  mergeUnifiedDesignSnapshot,
  toUnifiedDesignSyncPayload,
  type UnifiedDesignSnapshot,
} from "./designCanvasMigration";
import { designChangePrompt, designGeneratePrompt, takeDesignGeneration } from "./designAiPrompt";
import {
  boardSvg,
  copyBoardPng,
  copyHtml,
  copySvg,
  exportBoardPng,
  exportBoardSvg,
  exportBoardsHtmlZip,
  exportBoardsPdf,
  exportBoardsPngZip,
  type DesignExportScale,
} from "./designExport";
import { DesignPlayer } from "./DesignPlayer";
import {
  DesignRoomClient,
  designRoomUrl,
  peerColor,
  type DesignPeer,
  type DesignRoomStatus,
} from "./designRoom";
import { useGT, T } from "gt-react";

const DEFAULT_DESIGN_KITS = ["design"] as const;
const RUN_TIMEOUT_MS = 10 * 60_000;

export interface DesignEditorHostChrome {
  readonly hideTopBar?: boolean;
  readonly hideAsk?: boolean;
  readonly bottomInsetPx?: number;
  readonly rightInsetPx?: number;
}

export function DesignEditor(props: {
  account: string;
  scopeSpaceId: SpaceId | null;
  item: PageTypedItem;
  canvas: DesignCanvas;
  title: string;
  readOnly: boolean;
  epoch: number;
  onChange: (canvas: DesignCanvas) => void;
  flush: () => Promise<boolean>;
  revision: () => number;
  reloadIfChanged?: () => Promise<boolean>;
  dock?: SpaceCanvasDockController | null;
  hostInsets?: SpaceCanvasHostInsets;
  hostChrome?: DesignEditorHostChrome;
  onHostActionsChange?: (actions: ReactNode | null) => void;
  onTitleMenuChange?: (caps: SpaceTitleMenuHostCapabilities | null) => void;
}) {
  const gt = useGT();

  const page = props.item.page;
  const dock = props.dock ?? null;
  const dockRef = useRef(dock);
  dockRef.current = dock;
  const latest = useRef(props);
  latest.current = props;
  const threads = useHandleNewThread();
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const startAccount = useRef(props.account);

  const [canvas, setCanvas] = useState<DesignCanvas>(props.canvas);
  const canvasRef = useRef<DesignCanvas>(canvas);
  canvasRef.current = canvas;
  const loadedRef = useRef<DesignCanvas>(props.canvas);

  // Bumped only on external/upstream changes (initial load, epoch reload, room op) so the
  // unified canvas hydrates/syncs without echoing local user edits back as a full sync loop.
  const [syncVersion, setSyncVersion] = useState(1);

  const room = useRef<DesignRoomClient | null>(null);
  const [roomStatus, setRoomStatus] = useState<DesignRoomStatus | "none">("none");
  const [peers, setPeers] = useState<readonly DesignPeer[]>([]);
  const live = roomStatus === "live";
  const liveRef = useRef(false);
  liveRef.current = live;

  const [playingBoardId, setPlayingBoardId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [runs, setRuns] = useState<
    Array<{ readonly requestId: string; readonly startedAt: number }>
  >([]);
  const [undoAiSnapshot, setUndoAiSnapshot] = useState<DesignCanvas | null>(null);
  const preAiCanvasRef = useRef<{ pageId: string; revision: number; canvas: DesignCanvas } | null>(
    null,
  );
  const [dockInsets, setDockInsets] = useState<SpaceCanvasHostInsets | null>(null);
  const [surfaceOpen, setSurfaceOpen] = useState(true);

  const identity = useCurrentAccountIdentity();
  const meRef = useRef({ name: gt("Me") });
  meRef.current = { name: identity.label || gt("Me") };

  const commitCanvas = useCallback((next: DesignCanvas) => {
    const previous = canvasRef.current;
    canvasRef.current = next;
    setCanvas(next);
    const client = room.current;
    if (client?.status === "live" && client.edit(previous, next)) return;
    latest.current.onChange(next);
  }, []);

  const receiveRemoteCanvas = useCallback((next: DesignCanvas) => {
    canvasRef.current = next;
    setCanvas(next);
    setSyncVersion((value) => value + 1);
  }, []);

  // Re-seed from outside when SpaceTypedItemView reloads a newer revision (`epoch` bump).
  const lastEpochRef = useRef(props.epoch);
  useEffect(() => {
    if (lastEpochRef.current === props.epoch) return;
    lastEpochRef.current = props.epoch;
    loadedRef.current = props.canvas;
    const expectedKey = designCanvasProjectKey(page.id);
    const nextCanvas =
      !props.readOnly &&
      props.canvas.canvasMigration?.canvasProjectKey !== expectedKey &&
      canvasRef.current.canvasMigration?.canvasProjectKey === expectedKey
        ? { ...props.canvas, canvasMigration: canvasRef.current.canvasMigration }
        : props.canvas;
    receiveRemoteCanvas(nextCanvas);
  }, [page.id, props.canvas, props.epoch, props.readOnly, receiveRemoteCanvas]);

  // Idempotent, lossless migration: record `canvasMigration` with `backupRevision` once on first
  // open so the original pre-migration DesignCanvas revision stays permanently in history.
  // Intentionally keeps `loadedRef.current` pointing at the pre-migration loaded snapshot until
  // room `"welcome"` reconciles, so an immediate `"welcome"` preserves `canvasMigration`.
  // With a live room the "welcome" handler below writes the migration; saving it here as well
  // raced that write and showed a false "changed elsewhere" notice on every new design.
  const migratedPageRef = useRef<string | null>(null);
  useEffect(() => {
    if (props.readOnly || migratedPageRef.current === page.id) return;
    if (typeof WebSocket !== "undefined" && roomStatus !== "offline") return;
    migratedPageRef.current = page.id;
    const { canvas: migrated, migratedNow } = ensureDesignCanvasMigrationMeta(
      canvasRef.current,
      page.id,
      latest.current.revision(),
    );
    if (!migratedNow) return;
    commitCanvas(migrated);
  }, [commitCanvas, page.id, props.readOnly, roomStatus]);

  // Dock insets subscription so unified canvas stays clear of the floating Space Dock.
  const dockRegisterInsets = dock?.registerHostInsets;
  useEffect(() => {
    if (!dockRegisterInsets) {
      setDockInsets(null);
      return;
    }
    return dockRegisterInsets((next) => setDockInsets(next));
  }, [dockRegisterInsets]);

  // Launch into Play mode when the design explicitly requested focused view.
  const launchedRef = useRef(false);
  useEffect(() => {
    if (launchedRef.current) return;
    launchedRef.current = true;
    const launch = props.canvas.launch;
    if (launch?.view === "focused") {
      const target =
        launch.boardId ??
        boardsInReadingOrder(
          props.canvas,
          launch.pageId ?? props.canvas.pages[0]?.id ?? "page-1",
        )[0]?.id;
      if (target) setPlayingBoardId(target);
    }
  }, [props.canvas]);

  const savedRevision = useCallback(() => {
    const liveRev = liveRef.current ? room.current?.revision : undefined;
    return liveRev ?? latest.current.revision();
  }, []);

  const flushAll = useCallback(async () => {
    if (liveRef.current && room.current) return (await room.current.flush()) !== null;
    return latest.current.flush();
  }, []);

  // Live room sync (multi-window collaboration & server-side `moss_design_*` live pushes).
  useEffect(() => {
    if (props.readOnly || typeof WebSocket === "undefined") return;
    const client: DesignRoomClient = new DesignRoomClient(
      (peer) => designRoomUrl(page.id, props.scopeSpaceId, peer),
      () => ({ name: meRef.current.name, color: peerColor(client.peer) }),
      {
        onCanvas: (next, reason) => {
          const expectedKey = designCanvasProjectKey(page.id);
          if (reason === "welcome") {
            const rawMine = diffDesignCanvas(loadedRef.current, canvasRef.current);
            // Keep an already-valid server migration backupRevision instead of overwriting it.
            const mine =
              next.canvasMigration?.canvasProjectKey === expectedKey
                ? rawMine.filter((op) => op.op !== "setCanvasMigration")
                : rawMine;
            let merged = mine.length ? applyDesignOpsLeniently(next, mine).canvas : next;
            if (
              !latest.current.readOnly &&
              merged.canvasMigration?.canvasProjectKey !== expectedKey
            ) {
              const localMigration = canvasRef.current.canvasMigration;
              merged =
                localMigration?.canvasProjectKey === expectedKey
                  ? { ...merged, canvasMigration: localMigration }
                  : ensureDesignCanvasMigrationMeta(
                      merged,
                      page.id,
                      client.revision ?? latest.current.revision(),
                    ).canvas;
            }
            loadedRef.current = merged;
            receiveRemoteCanvas(merged);
            if (JSON.stringify(merged) !== JSON.stringify(next)) {
              client.edit(next, merged);
            }
            return;
          }
          const resolved =
            !latest.current.readOnly &&
            next.canvasMigration?.canvasProjectKey !== expectedKey &&
            canvasRef.current.canvasMigration?.canvasProjectKey === expectedKey
              ? { ...next, canvasMigration: canvasRef.current.canvasMigration }
              : next;
          receiveRemoteCanvas(resolved);
        },
        onPeers: setPeers,
        onStatus: (status) => {
          setRoomStatus(status);
          if (status === "offline") void latest.current.reloadIfChanged?.().catch(() => false);
        },
        onSaved: () => undefined,
        onRejected: (message) =>
          toastManager.add({
            type: "error",
            title: gt("This change didn’t take effect"),
            description: message,
          }),
      },
    );
    room.current = client;
    setRoomStatus("connecting");
    return () => {
      client.close();
      room.current = null;
      setRoomStatus("none");
      setPeers([]);
    };
  }, [page.id, props.readOnly, props.scopeSpaceId, receiveRemoteCanvas, gt]);

  // Live SSE reload when server-side `moss_design_*` tools write while room WS is offline.
  useEffect(() => {
    if (typeof EventSource !== "function" || typeof window === "undefined") return;
    const hasRealtimeOrigin =
      Boolean(window.desktopBridge?.getWsUrl?.()) || Boolean(import.meta.env.VITE_WS_URL);
    if (!hasRealtimeOrigin) return;
    const params = new URLSearchParams({ pageId: page.id });
    if (props.scopeSpaceId) params.set("scopeSpaceId", props.scopeSpaceId);
    let source: EventSource | null = null;
    try {
      source = new EventSource(resolveWsHttpUrl(`/api/moss/pages/events?${params.toString()}`), {
        withCredentials: true,
      });
      source.addEventListener("page-updated", (event) => {
        if (liveRef.current) return;
        try {
          const payload = JSON.parse((event as MessageEvent<string>).data) as { pageId?: string };
          if (!payload.pageId || payload.pageId === page.id) {
            void latest.current.reloadIfChanged?.().catch(() => false);
          }
        } catch {
          void latest.current.reloadIfChanged?.().catch(() => false);
        }
      });
    } catch {
      return undefined;
    }
    return () => source?.close();
  }, [page.id, props.scopeSpaceId]);

  // The dock shows the run's own status; the header line is only for hosts without one.
  const hasDock = dock !== null;
  const dockBusy = Boolean(dock?.busy);
  const running = runs.length > 0 || dockBusy;

  const prevDockBusyRef = useRef(dockBusy);
  useEffect(() => {
    const wasBusy = prevDockBusyRef.current;
    prevDockBusyRef.current = dockBusy;
    if (!wasBusy && dockBusy) {
      preAiCanvasRef.current = {
        pageId: page.id,
        revision: page.revision,
        canvas: canvasRef.current,
      };
      return;
    }
    if (wasBusy && !dockBusy && !liveRef.current) {
      void latest.current.reloadIfChanged?.().catch(() => false);
    }
  }, [dockBusy, page.id, page.revision]);

  useEffect(() => {
    const baseline = preAiCanvasRef.current;
    if (baseline && baseline.pageId === page.id && page.revision > baseline.revision) {
      setUndoAiSnapshot(baseline.canvas);
      if (!running) preAiCanvasRef.current = null;
    }
  }, [page.id, page.revision, props.epoch, running]);

  useEffect(() => {
    setUndoAiSnapshot(null);
    preAiCanvasRef.current = null;
  }, [page.id]);

  useEffect(() => {
    if (!runs.length) return;
    let changedAt = Date.now();
    const timer = setInterval(async () => {
      if (liveRef.current) {
        changedAt = Date.now();
        return;
      }
      const changed = await latest.current.reloadIfChanged?.().catch(() => false);
      if (changed) changedAt = Date.now();
      else if (Date.now() - changedAt > 45_000) {
        setRuns((current) =>
          current.filter(
            (run) => Date.now() - run.startedAt < RUN_TIMEOUT_MS && Date.now() - changedAt < 45_000,
          ),
        );
      }
    }, 2_500);
    return () => clearInterval(timer);
  }, [runs.length]);

  useEffect(() => {
    const onFocus = () => {
      if (!liveRef.current) void latest.current.reloadIfChanged?.().catch(() => false);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const currentDockSelection = useCallback((): SpaceCanvasSelectionContext => {
    const active = canvasRef.current;
    const firstPage = active.pages[0]?.id ?? "page-1";
    const ordered = boardsInReadingOrder(active, firstPage);
    return {
      kind: "design",
      itemId: page.id,
      title: latest.current.title || active.pages[0]?.name || gt("Design"),
      boardIds: ordered.slice(0, 4).map((board) => board.id),
      summary: active.pages[0]?.name || gt("Page 1"),
    };
  }, [page.id, gt]);

  const dockSetSelection = dock?.setSelection;
  useEffect(() => {
    if (!dockSetSelection) return;
    dockSetSelection(currentDockSelection());
  }, [canvas.boards.length, canvas.pages, currentDockSelection, dockSetSelection]);

  const startAgentTurn = useCallback(
    async (
      build: () => ReturnType<typeof designChangePrompt>,
      origin: "bottom-pill" | "inline-card" | "comment-mention" = "inline-card",
    ) => {
      const requestId = crypto.randomUUID();
      preAiCanvasRef.current = {
        pageId: page.id,
        revision: page.revision,
        canvas: canvasRef.current,
      };
      setUndoAiSnapshot(null);
      const currentDock = dockRef.current;
      if (currentDock) {
        try {
          if (!(await flushAll()))
            throw new Error(gt("Save the design before handing it to Moss."));
          const built = build();
          const selectionContext = currentDockSelection();
          currentDock.setSelection(selectionContext);
          await currentDock.ask({
            prompt: built.request,
            context: built.context,
            autoRun: true,
            preferredState: currentDock.state === "collapsed" ? "pip" : currentDock.state,
            selection: selectionContext,
            keepItemOpen: true,
            origin,
          });
          return;
        } catch (cause) {
          toastManager.add({
            type: "error",
            title: gt("Not sent to Moss"),
            description: cause instanceof Error ? cause.message : undefined,
          });
          return;
        }
      }
      setRuns((current) => [...current, { requestId, startedAt: Date.now() }]);
      try {
        if (!(await flushAll())) throw new Error(gt("Save the design before handing it to Moss."));
        const saved: PagesReadResult = {
          page: { ...latest.current.item.page, revision: savedRevision() },
          content: "",
        };
        await threadsRef.current.startPageAiTurn(
          saved,
          build(),
          () => latest.current.account === startAccount.current,
        );
      } catch (cause) {
        setRuns((current) => current.filter((run) => run.requestId !== requestId));
        toastManager.add({
          type: "error",
          title: gt("Not sent to Moss"),
          description: cause instanceof Error ? cause.message : undefined,
        });
      }
    },
    [currentDockSelection, flushAll, page.id, page.revision, savedRevision, gt],
  );

  const generate = useCallback(
    (prompt: string) => {
      if (!prompt.trim()) return;
      void startAgentTurn(() => {
        const active = canvasRef.current;
        const activePageId = active.pages[0]?.id ?? "page-1";
        return designGeneratePrompt({
          page: { ...latest.current.item.page, revision: savedRevision() },
          prompt,
          canvas: active,
          view: {
            pageId: activePageId,
            visibleBoardIds: [],
            selectedBoardIds: [],
            selectedElements: [],
            dirty: false,
          },
        });
      });
    },
    [savedRevision, startAgentTurn],
  );

  const [generateText, setGenerateText] = useState("");

  // Honour initial "让 Moss 来做" prompt passed from template/create flow.
  useEffect(() => {
    const prompt = takeDesignGeneration(page.id);
    if (!prompt) return;
    void startAgentTurn(() => {
      const active = canvasRef.current;
      const activePageId = active.pages[0]?.id ?? "page-1";
      const orderedBoardIds = boardsInReadingOrder(active, activePageId).map((board) => board.id);
      return designGeneratePrompt({
        page: { ...latest.current.item.page, revision: savedRevision() },
        prompt,
        canvas: active,
        view: {
          pageId: activePageId,
          visibleBoardIds: orderedBoardIds,
          selectedBoardIds: [],
          selectedElements: [],
          dirty: false,
        },
      });
    });
    // Once per opened design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  const handleUndoAi = useCallback(() => {
    if (!undoAiSnapshot || latest.current.readOnly) return;
    const expectedKey = designCanvasProjectKey(page.id);
    const restored =
      undoAiSnapshot.canvasMigration?.canvasProjectKey !== expectedKey &&
      canvasRef.current.canvasMigration?.canvasProjectKey === expectedKey
        ? { ...undoAiSnapshot, canvasMigration: canvasRef.current.canvasMigration }
        : undoAiSnapshot;
    commitCanvas(restored);
    setSyncVersion((value) => value + 1);
    setUndoAiSnapshot(null);
    toastManager.add({ type: "success", title: gt("Undid Moss’s changes") });
  }, [commitCanvas, page.id, undoAiSnapshot, gt]);

  // ─── Exports (HTML / PNG / SVG / PDF / Copy / Library / Chat) ──────────────────────────

  const exportTargets = useCallback(() => {
    const active = canvasRef.current;
    const visible = active.boards.filter((board) => !board.hidden);
    return visible.length ? visible : [...active.boards];
  }, []);

  const runExport = useCallback(
    async (label: string, run: () => Promise<{ blob: Blob; filename: string } | void>) => {
      setBusy(label);
      try {
        const result = await run();
        if (result) downloadBlob(result.blob, result.filename);
      } catch (cause) {
        toastManager.add({
          type: "error",
          title: gt("Failed to export {label}", { label }),
          description: cause instanceof Error ? cause.message : undefined,
        });
      } finally {
        setBusy(null);
      }
    },
    [gt],
  );

  const exportPng = useCallback(
    (scale: DesignExportScale) => {
      const boards = exportTargets();
      if (!boards.length)
        return void toastManager.add({
          type: "info",
          title: gt("This design has no artboards to export yet"),
        });
      void runExport("PNG", () =>
        boards.length === 1
          ? exportBoardPng(boards[0]!, canvasRef.current, scale)
          : exportBoardsPngZip(boards, canvasRef.current, scale, latest.current.title),
      );
    },
    [exportTargets, runExport, gt],
  );

  const exportSvg = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to export yet"),
      });
    void runExport("SVG", async () => exportBoardSvg(boards[0]!, canvasRef.current));
  }, [exportTargets, runExport, gt]);

  const exportPdf = useCallback(
    (paper?: DesignPaper) => {
      const boards = exportTargets();
      if (!boards.length)
        return void toastManager.add({
          type: "info",
          title: gt("This design has no artboards to export yet"),
        });
      void runExport("PDF", () =>
        exportBoardsPdf(boards, canvasRef.current, latest.current.title, paper),
      );
    },
    [exportTargets, runExport, gt],
  );

  const exportHtml = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to export yet"),
      });
    void runExport("HTML", () =>
      exportBoardsHtmlZip(boards, canvasRef.current, latest.current.title),
    );
  }, [exportTargets, runExport, gt]);

  const copyAsPng = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to copy yet"),
      });
    void runExport("PNG", async () => {
      await copyBoardPng(boards[0]!, canvasRef.current);
      toastManager.add({ type: "success", title: gt("Copied as image") });
    });
  }, [exportTargets, runExport, gt]);

  const copyAsSvg = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to copy yet"),
      });
    void runExport("SVG", async () => {
      await copySvg(await boardSvg(boards[0]!, canvasRef.current));
      toastManager.add({ type: "success", title: gt("Copied as SVG") });
    });
  }, [exportTargets, runExport, gt]);

  const copyAsHtml = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to copy yet"),
      });
    void copyHtml(boards[0]!.html).then(
      () => toastManager.add({ type: "success", title: gt("Copied HTML") }),
      () =>
        toastManager.add({ type: "error", title: gt("The browser doesn’t allow copying here") }),
    );
  }, [exportTargets, gt]);

  const sendToChat = useCallback(() => {
    void (async () => {
      try {
        if (!(await flushAll()))
          throw new Error(gt("Save the design before sending it to the chat."));
        const currentDock = dockRef.current;
        if (currentDock) {
          const selectionContext = currentDockSelection();
          currentDock.setSelection(selectionContext);
          await currentDock.ask({
            prefillOnly: true,
            preferredState: "docked",
            selection: selectionContext,
            keepItemOpen: true,
            origin: "top-chrome",
          });
          return;
        }
        await threadsRef.current.startPageConversation(
          {
            page: { ...latest.current.item.page, revision: savedRevision() },
            content: "",
          } as PagesReadResult,
          () => undefined,
          () => latest.current.account === startAccount.current,
        );
      } catch (cause) {
        toastManager.add({
          type: "error",
          title: gt("Not sent to the chat"),
          description: cause instanceof Error ? cause.message : undefined,
        });
      }
    })();
  }, [currentDockSelection, flushAll, savedRevision, gt]);

  const saveToLibrary = useCallback(() => {
    const boards = exportTargets();
    if (!boards.length)
      return void toastManager.add({
        type: "info",
        title: gt("This design has no artboards to save yet"),
      });
    void runExport("PNG", async () => {
      const files = [];
      for (const board of boards) {
        const { blob, filename } = await exportBoardPng(board, canvasRef.current, 2);
        files.push({ name: filename, mimeType: "image/png", data: blob });
      }
      const result = await uploadLibraryFiles(files);
      toastManager.add({
        type: "success",
        title: gt("Saved to Library: {imported} images", { imported: result.imported }),
      });
    });
  }, [exportTargets, runExport, gt]);

  // ─── Unified Canvas Bridge Props ───────────────────────────────────────────────────────

  const canvasProjectKey = designCanvasProjectKey(page.id);
  const boardScope = useMemo(
    () => ({
      pageId: page.id,
      canvasProjectKey,
      scopeSpaceId: props.scopeSpaceId,
    }),
    [canvasProjectKey, page.id, props.scopeSpaceId],
  );

  const designSync = useMemo(
    () => ({
      syncId: `${page.id}:${syncVersion}`,
      canvas: toUnifiedDesignSyncPayload(canvas),
    }),
    // Only send upstream sync payloads when `syncVersion` bumps or page identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [page.id, syncVersion],
  );

  const handleUnifiedDesignChange = useCallback(
    (rawSnapshot: unknown) => {
      if (latest.current.readOnly || !rawSnapshot || typeof rawSnapshot !== "object") return;
      const incoming = rawSnapshot as Partial<UnifiedDesignSnapshot>;
      if (
        !Array.isArray(incoming.pages) ||
        !Array.isArray(incoming.boards) ||
        !Array.isArray(incoming.notes)
      )
        return;
      try {
        const merged = mergeUnifiedDesignSnapshot(canvasRef.current, {
          pages: incoming.pages,
          boards: incoming.boards,
          notes: incoming.notes,
        });
        commitCanvas(merged);
      } catch {
        // Ignore malformed snapshot frame from iframe.
      }
    },
    [commitCanvas],
  );

  const playTarget = useMemo(() => {
    const playable = canvas.boards.find((b) => b.interactive && !b.hidden);
    const firstPageId = canvas.pages[0]?.id ?? "page-1";
    return playable?.id ?? boardsInReadingOrder(canvas, firstPageId)[0]?.id ?? canvas.boards[0]?.id;
  }, [canvas]);

  const handleUnifiedDesignPlay = useCallback(
    (request: { readonly shapeId?: string; readonly boardId?: string }) => {
      const target =
        (request.boardId && canvasRef.current.boards.some((b) => b.id === request.boardId)
          ? request.boardId
          : null) ?? playTarget;
      if (target) setPlayingBoardId(target);
      else
        toastManager.add({ type: "info", title: gt("This design has no artboards to play yet") });
    },
    [playTarget, gt],
  );

  const handleAskDock = useMemo(() => {
    if (!dock) return undefined;
    return (request: {
      prompt?: string;
      selectedShapeIds?: string[];
      selectionText?: string;
      origin?: "toolbar" | "selection" | "comment";
    }) => {
      void dock.ask({
        ...(request.prompt ? { prompt: request.prompt } : {}),
        origin:
          request.origin === "selection"
            ? "selection-bar"
            : request.origin === "comment"
              ? "comment-mention"
              : "bottom-pill",
        selection: {
          ...currentDockSelection(),
          ...(request.selectedShapeIds?.length ? { boardIds: request.selectedShapeIds } : {}),
          ...(request.selectionText ? { summary: request.selectionText } : {}),
        },
      });
    };
  }, [currentDockSelection, dock]);

  const effectiveHostChrome = useMemo(() => {
    const bottomInsetPx =
      props.hostChrome?.bottomInsetPx ??
      props.hostInsets?.bottomInsetPx ??
      dockInsets?.bottomInsetPx ??
      0;
    const rightInsetPx =
      props.hostChrome?.rightInsetPx ??
      props.hostInsets?.rightInsetPx ??
      dockInsets?.rightInsetPx ??
      0;
    return {
      hideTopBar: props.hostChrome?.hideTopBar ?? true,
      hideExport: true,
      ...(props.hostChrome?.hideAsk !== undefined ? { hideAsk: props.hostChrome.hideAsk } : {}),
      bottomInsetPx,
      rightInsetPx,
    };
  }, [dockInsets, props.hostChrome, props.hostInsets]);

  // ─── Host Header Actions & Title Menu Capabilities ─────────────────────────────────────

  const chromeRef = useRef({
    exportPng,
    exportSvg,
    exportPdf,
    exportHtml,
    copyAsPng,
    copyAsSvg,
    copyAsHtml,
    sendToChat,
    saveToLibrary,
    play: (boardId: string) => setPlayingBoardId(boardId),
  });
  chromeRef.current = {
    exportPng,
    exportSvg,
    exportPdf,
    exportHtml,
    copyAsPng,
    copyAsSvg,
    copyAsHtml,
    sendToChat,
    saveToLibrary,
    play: (boardId: string) => setPlayingBoardId(boardId),
  };

  const others = useMemo(() => peers.filter((peer) => peer.id !== room.current?.peer), [peers]);

  const exportMenu = useMemo(
    () => (
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost"
              className="gap-1 px-2 font-normal"
              disabled={busy !== null}
              data-design-export=""
            >
              <DownloadIcon className="size-4" />
              {busy ? gt("Exporting {busy}…", { busy }) : gt("Export")}
            </Button>
          }
        />
        <ComposerPickerMenuPopup align="end" className="w-60 min-w-60">
          <MenuGroup>
            <MenuGroupLabel>
              <T>Export all artboards</T>
            </MenuGroupLabel>
            <MenuItem onClick={() => chromeRef.current.exportPng(1)}>
              <T>PNG 1×</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportPng(2)}>
              <T>PNG 2×</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportPng(3)}>
              <T>PNG 3×</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportSvg()}>SVG</MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportPdf()}>
              <T>PDF (one page per artboard)</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportPdf("a4")}>
              <T>PDF (paginated as A4)</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportPdf("letter")}>
              <T>PDF (paginated as Letter)</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.exportHtml()}>
              <T>HTML web page (.zip)</T>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuGroup>
            <MenuItem onClick={() => chromeRef.current.copyAsPng()}>
              <T>Copy as image</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.copyAsSvg()}>
              <T>Copy as SVG</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.copyAsHtml()}>
              <T>Copy HTML</T>
            </MenuItem>
          </MenuGroup>
          <MenuSeparator />
          <MenuGroup>
            <MenuGroupLabel>
              <T>Send to</T>
            </MenuGroupLabel>
            <MenuItem onClick={() => chromeRef.current.sendToChat()} disabled={props.readOnly}>
              <T>Chat (let Moss keep working)</T>
            </MenuItem>
            <MenuItem onClick={() => chromeRef.current.saveToLibrary()}>
              <T>Library (PNG images)</T>
            </MenuItem>
          </MenuGroup>
        </ComposerPickerMenuPopup>
      </Menu>
    ),
    [busy, props.readOnly, gt],
  );

  const hostChromeActions = useMemo(
    () => (
      <>
        {others.length ? (
          <span className="flex items-center -space-x-1" data-design-peers={others.length}>
            {others.slice(0, 4).map((peer) => (
              <Tooltip key={peer.id}>
                <TooltipTrigger
                  render={
                    <span
                      aria-label={peer.name}
                      className="flex size-6 items-center justify-center rounded-full border-2 border-background text-ui-xs text-white"
                      style={{ background: peer.color }}
                    >
                      {peer.name.slice(0, 1)}
                    </span>
                  }
                />
                <TooltipPopup>{peer.name}</TooltipPopup>
              </Tooltip>
            ))}
          </span>
        ) : null}
        {roomStatus === "offline" ? (
          <span role="status" className="text-ui-xs text-muted-foreground">
            <T>Live connection lost. Changes are saved locally for now.</T>
          </span>
        ) : null}
        {running && !hasDock ? (
          <span
            role="status"
            data-design-moss-presence="true"
            className="flex items-center gap-1.5 text-ui-sm text-[var(--primary)]"
          >
            <SparklesIcon className="size-3.5" aria-hidden />
            <span>
              <T>Moss · Thinking...</T>
            </span>
          </span>
        ) : null}
        {undoAiSnapshot && !props.readOnly ? (
          <Button
            size="xs"
            variant="ghost"
            className="gap-1 text-ui-xs text-[var(--primary)]"
            data-testid="design-undo-moss"
            onClick={handleUndoAi}
          >
            <Undo2Icon className="size-3.5" aria-hidden />
            <span>
              <T>Undo Moss’s changes</T>
            </span>
          </Button>
        ) : null}
        {exportMenu}
      </>
    ),
    [
      exportMenu,
      handleUndoAi,
      others,
      props.readOnly,
      roomStatus,
      running,
      hasDock,
      undoAiSnapshot,
    ],
  );

  const onHostActionsChange = props.onHostActionsChange;
  useEffect(() => {
    if (!onHostActionsChange) return;
    onHostActionsChange(hostChromeActions);
  }, [hostChromeActions, onHostActionsChange]);
  useEffect(() => {
    if (!onHostActionsChange) return;
    return () => onHostActionsChange(null);
  }, [onHostActionsChange]);

  const onTitleMenuChange = props.onTitleMenuChange;
  const designTitleMenuCaps = useMemo<SpaceTitleMenuHostCapabilities | null>(() => {
    if (!onTitleMenuChange) return null;
    return {
      exportItems: [
        { id: "png-1", label: gt("PNG 1×"), onSelect: () => chromeRef.current.exportPng(1) },
        { id: "png-2", label: gt("PNG 2×"), onSelect: () => chromeRef.current.exportPng(2) },
        { id: "png-3", label: gt("PNG 3×"), onSelect: () => chromeRef.current.exportPng(3) },
        { id: "svg", label: "SVG", onSelect: () => chromeRef.current.exportSvg() },
        {
          id: "pdf",
          label: gt("PDF (one page per artboard)"),
          onSelect: () => chromeRef.current.exportPdf(),
        },
        {
          id: "pdf-a4",
          label: gt("PDF (paginated as A4)"),
          onSelect: () => chromeRef.current.exportPdf("a4"),
        },
        {
          id: "pdf-letter",
          label: gt("PDF (paginated as Letter)"),
          onSelect: () => chromeRef.current.exportPdf("letter"),
        },
        {
          id: "html",
          label: gt("HTML web page (.zip)"),
          onSelect: () => chromeRef.current.exportHtml(),
        },
      ],
    };
  }, [onTitleMenuChange, gt]);
  useEffect(() => {
    if (!onTitleMenuChange) return;
    onTitleMenuChange(designTitleMenuCaps);
  }, [designTitleMenuCaps, onTitleMenuChange]);
  useEffect(() => {
    if (!onTitleMenuChange) return;
    return () => onTitleMenuChange(null);
  }, [onTitleMenuChange]);

  const handleCloseSurface = useCallback(() => setSurfaceOpen(false), []);

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      data-design-editor=""
      data-design-unified-canvas={canvasProjectKey}
    >
      {!props.hostChrome?.hideTopBar && !onHostActionsChange ? (
        <div
          className="flex h-9 shrink-0 items-center justify-end gap-1 border-b border-border/80 px-2"
          data-design-topbar=""
        >
          {hostChromeActions}
        </div>
      ) : null}

      {surfaceOpen ? (
        <div className="relative flex min-h-0 flex-1 flex-col">
          <MossCanvasWebSurface
            embedded
            canvasProjectKey={canvasProjectKey}
            boardScope={boardScope}
            defaultKits={DEFAULT_DESIGN_KITS}
            designSync={designSync}
            onDesignChange={handleUnifiedDesignChange}
            onDesignPlay={handleUnifiedDesignPlay}
            hostChrome={effectiveHostChrome}
            {...(handleAskDock ? { onAskDock: handleAskDock } : {})}
            onClose={handleCloseSurface}
          />
          {canvas.boards.length === 0 &&
          canvas.notes.length === 0 &&
          !running &&
          !props.readOnly ? (
            <div
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
              data-design-empty=""
            >
              <div className="pointer-events-auto flex w-[420px] max-w-[calc(100%-32px)] flex-col gap-3 rounded-card border border-border bg-background p-4 shadow-sm">
                <Textarea
                  size="sm"
                  aria-label={gt("Describe the design you want")}
                  autoFocus
                  rows={3}
                  value={generateText}
                  placeholder={gt(
                    "For example: a mobile ordering app for a coffee shop, three screens, warm colors",
                  )}
                  onChange={(event) => setGenerateText(event.target.value)}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !isImeComposingKeyEvent(event)
                    ) {
                      event.preventDefault();
                      generate(generateText);
                    }
                  }}
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={!generateText.trim()}
                    onClick={() => generate(generateText)}
                  >
                    <SparklesIcon className="size-4" /> <T>Let Moss do it</T>
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
          <p className="text-ui-sm">
            <T>The design canvas has been closed.</T>
          </p>
          <Button size="sm" variant="outline" onClick={() => setSurfaceOpen(true)}>
            <T>Reopen canvas</T>
          </Button>
        </div>
      )}

      {playingBoardId ? (
        <DesignPlayer
          canvas={canvas}
          boardId={playingBoardId}
          onBoard={setPlayingBoardId}
          onClose={() => setPlayingBoardId(null)}
          {...(!props.readOnly
            ? {
                onFix: (boardId, message) => {
                  setPlayingBoardId(null);
                  const board = canvasRef.current.boards.find((entry) => entry.id === boardId);
                  void startAgentTurn(() =>
                    designChangePrompt({
                      page: { ...latest.current.item.page, revision: savedRevision() },
                      canvas: canvasRef.current,
                      instruction: gt(
                        "Fix the script error in artboard “{name}” during playback: {message}",
                        {
                          name: board?.name ?? boardId,
                          message,
                        },
                      ),
                      view: {
                        pageId: board?.page ?? canvasRef.current.pages[0]?.id ?? "page-1",
                        visibleBoardIds: [boardId],
                        selectedBoardIds: [boardId],
                        selectedElements: [],
                        dirty: false,
                      },
                      mode: "change",
                    }),
                  );
                },
              }
            : {})}
        />
      ) : null}
    </div>
  );
}
