import { useCallback, useEffect, useRef, useState } from "react";
import type { SpaceId } from "@moss/contracts";
import { useTheme } from "~/hooks/useTheme";
import { useAppSettings } from "~/appSettings";
import { getAppTypographyScale } from "~/lib/appTypography";
import { resolveWsHttpUrl } from "~/lib/wsHttpUrl";
import {
  PageRichEditorChannel,
  type PageEditorHeaderEvent,
  type PageRichEditorHeader,
  type PageRichEditorHostChrome,
  type PageRichEditorValue,
} from "~/lib/pageRichEditorChannel";
import type {
  SpaceCanvasDockController,
  SpaceCanvasHostInsets,
} from "./space/spaceCanvasDockContract";
import {
  localDeviceLabel,
  localPresenceColor,
  parsePagePresence,
  setPagePresence,
} from "~/lib/pageRealtime/pagePresenceStore";
import { PageRealtimeRelay, type PageRealtimeLink } from "~/lib/pageRealtime/pageRealtimeRelay";
import { ensureNativeApi } from "~/nativeApi";
import { takeFreshSpaceItem } from "./space/spaceFreshItem";
import { Button } from "./ui/button";
import { PageAiRunWatchers } from "./pages/ai/PageAiRunWatcher";
import { usePageAiBridge, type PageAiHostOptions } from "./pages/ai/usePageAiBridge";
import { usePageMediaBridge } from "./pages/media/usePageMediaBridge";
import {
  PageDocBridge,
  pageDocStyleOf,
  type DocCommentAsk,
} from "./pages/comments/pageDocComments";
import { useGT, T, msg } from "gt-react";

import { m, WINDOW_LOCALE } from "~/i18n/catalog";

/** A Page with a live room: edits sync through the room instead of the parent's autosave. */
export interface MossPageRealtimeTarget {
  pageId: string;
  scopeSpaceId: SpaceId | null;
}

interface LiveState {
  relay: PageRealtimeRelay | null;
  /** The room document the editor loaded, once it holds a live replica. */
  loaded: { generation: string | null; mode: "edit" | "view" } | null;
  loadedWaiters: Array<() => void>;
  link: PageRealtimeLink;
  pending: boolean;
  pendingWaiters: Array<() => void>;
}

export function MossPageRichEditor(props: {
  documentKey: string;
  content: string;
  richContent: string | null;
  valueVersion: number;
  readOnly: boolean;
  onChange: (value: PageRichEditorValue) => void;
  onFlushChange: (flush: (() => Promise<boolean>) | null) => void;
  onUnavailableChange: (unavailable: boolean) => void;
  realtime?: MossPageRealtimeTarget | null;
  /** The room published a revision (compaction, a merged agent write, a title change). */
  onRealtimeRevision?: (revision: number) => void;
  /** Edits recovered from an outdated replica on this device, to be saved as a new Page. */
  onRecoveredCopy?: (richContent: string) => void;
  /** Page AI (drafts, slash AI items, composer runs); omitted where a page has no agents. */
  ai?: PageAiHostOptions | null;
  /** The page header (title, crumbs, links) the editor draws above the body when it can. */
  header?:
    | (PageRichEditorHeader & {
        onTitleChange: (title: string) => void;
        onAppearanceChange: (
          change: Pick<PageEditorHeaderEvent & { event: "header-change" }, "icon" | "cover">,
        ) => void;
        onAction: (id: string) => void;
      })
    | null;
  /** A comment thread on words was opened in the page (the 评论 panel follows it). */
  onOpenCommentThread?: (threadId: string) => void;
  /** 建议模式 went on or off inside the page. */
  onSuggestingChange?: (on: boolean) => void;
  /** Whether the loaded editor draws the header, so the page does not draw a second one. */
  onHeaderSupportChange?: (supported: boolean) => void;
  /** Host-shell coordination for hiding duplicate bars and clearing floating docks. */
  hostChrome?: PageRichEditorHostChrome;
  /** Overlay insets from Space Dock when hostChrome omits explicit numbers. */
  hostInsets?: SpaceCanvasHostInsets;
  /** Unified Space Dock controller (optional fallback when onAskDock is omitted). */
  dock?: SpaceCanvasDockController | null;
  /** Routes inline / floating toolbar "问 Moss" requests into Space Dock. */
  onAskDock?: (request: {
    prompt?: string;
    anchorBlockId?: string | null;
    quote?: string | null;
  }) => void;
  /** Scrolls the iframe editor to a heading chosen in PageNavigationPanel. */
  scrollToHeadingRequest?: {
    line?: number;
    level?: number;
    text: string;
    index?: number;
    seq: number;
  } | null;
}) {
  const gt = useGT();

  const { resolvedTheme } = useTheme();
  const { settings } = useAppSettings();
  const fontSize = getAppTypographyScale(settings.chatFontSizePx).chatPx;
  const presentation = useRef({ theme: resolvedTheme, fontSize });
  presentation.current = { theme: resolvedTheme, fontSize };
  const frame = useRef<HTMLIFrameElement | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const [nonce] = useState(() => crypto.randomUUID());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [headerSupported, setHeaderSupported] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [drawsHeader, setDrawsHeader] = useState(false);
  const [src] = useState(() => {
    const url = new URL(resolveWsHttpUrl("/canvas/page-editor.html"), window.location.origin);
    url.searchParams.delete("token");
    url.searchParams.set("moss_page_editor", "1");
    url.searchParams.set("moss_locale", WINDOW_LOCALE);
    url.searchParams.set("sessionNonce", nonce);
    url.searchParams.set("moss_parent_origin", window.location.origin);
    return url.toString();
  });
  const origin = new URL(src).origin;
  const live = useRef<LiveState>({
    relay: null,
    loaded: null,
    loadedWaiters: [],
    link: "connecting",
    pending: false,
    pendingWaiters: [],
  });
  const realtimeOn = () => live.current.relay !== null && live.current.loaded !== null;
  const [channel] = useState(
    () =>
      new PageRichEditorChannel(
        nonce,
        (message) => frame.current?.contentWindow?.postMessage(message, origin),
        (value) => {
          // The room persists a live body; the parent's autosave would race it.
          if (!realtimeOn()) latest.current.onChange(value);
        },
        (isReady) => {
          setReady(isReady);
          if (isReady) {
            setError(null);
            for (const resolve of live.current.loadedWaiters.splice(0)) resolve();
          }
        },
        setError,
        (isUnavailable) => {
          setUnavailable(isUnavailable);
          latest.current.onUnavailableChange(isUnavailable);
        },
        {
          frame: (data) => live.current.relay?.send(data),
          presence: (value) => {
            const parsed = parsePagePresence(value);
            const pageId = latest.current.realtime?.pageId;
            if (!parsed || !pageId) return;
            live.current.pending = parsed.pending;
            if (!parsed.pending)
              for (const resolve of live.current.pendingWaiters.splice(0)) resolve();
            setPagePresence(pageId, parsed);
          },
          reset: () => live.current.relay?.restart(),
          retry: () => live.current.relay?.restart(),
          copy: (richContent) => latest.current.onRecoveredCopy?.(richContent),
        },
      ),
  );
  // 图像 / 视频 cards run their jobs through Moss's media API, with or without page agents.
  usePageMediaBridge(channel, ready);
  const pageAi = usePageAiBridge(channel, props.ai ?? null, () => {
    frame.current?.focus();
    frame.current?.contentWindow?.focus();
  });
  const askFromComment = useCallback<DocCommentAsk>(
    ({ body, blockId, quote }) =>
      pageAi.startRun({
        mode: "comment",
        prompt: body,
        anchorBlockId: blockId || null,
        quote,
      }),
    [pageAi.startRun],
  );
  useEffect(() => {
    channel.onHeaderSupportChange = setHeaderSupported;
    channel.onHeaderEvent = (event) => {
      const header = latest.current.header;
      if (!header) return;
      if (event.event === "header-action") header.onAction(event.id);
      else {
        if (event.title !== undefined) header.onTitleChange(event.title);
        if (event.icon !== undefined || event.cover !== undefined)
          header.onAppearanceChange({
            ...(event.icon === undefined ? {} : { icon: event.icon }),
            ...(event.cover === undefined ? {} : { cover: event.cover }),
          });
      }
    };
    return () => {
      channel.onHeaderSupportChange = () => {};
      channel.onHeaderEvent = () => {};
    };
  }, [channel]);
  // The header moves into the editor once it has loaded this page, and comes back to the page
  // whenever the editor cannot show it (another page loading, the editor unavailable).
  useEffect(() => setDrawsHeader(false), [props.documentKey]);
  useEffect(() => {
    if (unavailable || !headerSupported) setDrawsHeader(false);
    else if (ready) setDrawsHeader(true);
  }, [ready, headerSupported, unavailable]);
  useEffect(() => latest.current.onHeaderSupportChange?.(drawsHeader), [drawsHeader]);
  const headerKey = props.header
    ? JSON.stringify([
        props.header.title,
        props.header.placeholder,
        props.header.editable,
        props.header.crumbs,
        props.header.links,
        props.header.icon,
        props.header.cover,
        props.header.subpages ?? [],
      ])
    : null;
  useEffect(() => {
    const header = latest.current.header;
    if (!header) return;
    channel.setHeader({
      title: header.title,
      placeholder: header.placeholder,
      editable: header.editable,
      crumbs: header.crumbs,
      links: header.links,
      icon: header.icon,
      cover: header.cover,
      ...(header.subpages ? { subpages: header.subpages } : {}),
    });
  }, [channel, headerKey]);
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
      const packet = event.data as Record<string, unknown> | null;
      if (
        packet &&
        typeof packet === "object" &&
        packet.type === "moss-page-editor" &&
        packet.version === 1 &&
        packet.sessionNonce === nonce &&
        packet.event === "ask-dock"
      ) {
        const current = latest.current;
        const dockController =
          current.dock ??
          (current.ai as { dock?: SpaceCanvasDockController | null } | null)?.dock ??
          null;
        const prompt = typeof packet.prompt === "string" ? packet.prompt : undefined;
        const anchorBlockId =
          typeof packet.anchorBlockId === "string" ? packet.anchorBlockId : null;
        const quote = typeof packet.quote === "string" ? packet.quote : null;
        if (current.onAskDock) {
          current.onAskDock({
            ...(prompt !== undefined ? { prompt } : {}),
            ...(packet.anchorBlockId !== undefined ? { anchorBlockId } : {}),
            ...(packet.quote !== undefined ? { quote } : {}),
          });
          return;
        }
        if (dockController) {
          void dockController.ask({
            ...(prompt ? { prompt } : {}),
            origin: "selection-bar",
            selection: {
              kind: "page",
              itemId: current.documentKey,
              title: current.header?.title || gt("Document"),
              anchorBlockId,
              quote,
            },
          });
          return;
        }
      }
      channel.receive(event.data);
    };
    window.addEventListener("message", handler);
    return () => {
      window.removeEventListener("message", handler);
      channel.reset();
    };
  }, [channel, origin, nonce, gt]);
  const effectiveHostChrome = useCallback((): PageRichEditorHostChrome | undefined => {
    const current = latest.current;
    if (!current.hostChrome && !current.hostInsets) return undefined;
    return {
      ...(current.hostChrome ?? {}),
      ...(current.hostChrome?.bottomInsetPx === undefined &&
      current.hostInsets?.bottomInsetPx !== undefined
        ? { bottomInsetPx: current.hostInsets.bottomInsetPx }
        : {}),
      ...(current.hostChrome?.rightInsetPx === undefined &&
      current.hostInsets?.rightInsetPx !== undefined
        ? { rightInsetPx: current.hostInsets.rightInsetPx }
        : {}),
    };
  }, []);
  const loadDocument = (collab?: { generation: string | null; mode: "edit" | "view" }) => {
    const current = latest.current;
    const target = current.realtime;
    const hostChrome = effectiveHostChrome();
    channel.load({
      documentKey: current.documentKey,
      content: current.content,
      richContent: current.richContent,
      readOnly: current.readOnly || collab?.mode === "view",
      ...presentation.current,
      ...(hostChrome ? { hostChrome } : {}),
      ...(collab && target
        ? {
            collab: {
              pageId: target.pageId,
              generation: collab.generation,
              mode: collab.mode,
              user: { id: nonce, name: localDeviceLabel(), color: localPresenceColor() },
            },
          }
        : {}),
    });
  };
  useEffect(() => {
    // A live document belongs to its room; saved revisions coming back from it must not reload it.
    if (live.current.loaded) return;
    loadDocument();
  }, [channel, props.documentKey, props.valueVersion]);
  const hideTopBar = props.hostChrome?.hideTopBar;
  const bottomInsetPx = props.hostChrome?.bottomInsetPx ?? props.hostInsets?.bottomInsetPx;
  const rightInsetPx = props.hostChrome?.rightInsetPx ?? props.hostInsets?.rightInsetPx;
  useEffect(() => {
    if (hideTopBar === undefined && bottomInsetPx === undefined && rightInsetPx === undefined) {
      return;
    }
    channel.setHostChrome({
      ...(hideTopBar !== undefined ? { hideTopBar } : {}),
      ...(bottomInsetPx !== undefined ? { bottomInsetPx } : {}),
      ...(rightInsetPx !== undefined ? { rightInsetPx } : {}),
    });
  }, [channel, hideTopBar, bottomInsetPx, rightInsetPx]);
  const scrollSeq = props.scrollToHeadingRequest?.seq ?? 0;
  useEffect(() => {
    const req = latest.current.scrollToHeadingRequest;
    if (!req || !ready) return;
    channel.scrollToHeading({
      text: req.text,
      ...(req.level !== undefined ? { level: req.level } : {}),
      ...(req.index !== undefined ? { index: req.index } : {}),
    });
  }, [channel, ready, scrollSeq]);
  const pageId = props.realtime?.pageId ?? null;
  const scopeSpaceId = props.realtime?.scopeSpaceId ?? null;
  // A document 创建 just made takes the keyboard as soon as its editor is ready.
  useEffect(() => {
    if (!ready || props.readOnly || !pageId || !takeFreshSpaceItem(pageId)) return;
    frame.current?.focus();
    frame.current?.contentWindow?.focus();
  }, [ready, pageId, props.readOnly]);
  useEffect(() => {
    if (!pageId) return;
    const state = live.current;
    const relay: PageRealtimeRelay = new PageRealtimeRelay({
      target: { pageId: pageId as never, scopeSpaceId },
      requestToken: (input) => ensureNativeApi().pages.realtimeToken(input),
      onTicket: async (ticket) => {
        const loaded = state.loaded;
        if (loaded && loaded.generation === ticket.generation && loaded.mode === ticket.mode)
          return;
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error(m(msg("The page editor hasn't loaded yet.")))),
            15_000,
          );
          state.loadedWaiters.push(() => {
            clearTimeout(timer);
            resolve();
          });
          state.loaded = { generation: ticket.generation, mode: ticket.mode };
          loadDocument(state.loaded);
        });
        if (!channel.supportsRealtime) {
          // An older Canvas bundle keeps the parent-saved editor.
          state.loaded = null;
          relay.stop();
          loadDocument();
          throw new Error(m(msg("The page editor doesn't support live collaboration.")));
        }
      },
      onFrame: (data) => {
        if (typeof data === "string" && data.startsWith('{"type":"revision"')) {
          try {
            const revision = (JSON.parse(data) as { revision?: unknown }).revision;
            if (typeof revision === "number") latest.current.onRealtimeRevision?.(revision);
          } catch {
            /* Forwarded to the editor regardless. */
          }
        }
        channel.collabFrame(data);
      },
      onLink: (link, reason) => {
        state.link = link;
        if (link !== "online") for (const resolve of state.pendingWaiters.splice(0)) resolve();
        channel.collabStatus(link, reason);
      },
    });
    state.relay = relay;
    relay.start();
    return () => {
      relay.stop();
      if (state.relay === relay) state.relay = null;
      state.loaded = null;
      setPagePresence(pageId, null);
    };
  }, [channel, pageId, scopeSpaceId]);
  useEffect(
    () => channel.setPresentation({ theme: resolvedTheme, fontSize }),
    [channel, resolvedTheme, fontSize],
  );
  useEffect(() => channel.setReadOnly(props.readOnly), [channel, props.readOnly]);
  useEffect(() => {
    // With a live room a flush completes once the server confirms it stored this window's
    // edits. Offline, they are already safe in this device's replica and sync on reconnect.
    const flush = async () => {
      if (!(await channel.flush())) return false;
      const state = live.current;
      if (!realtimeOn() || !state.pending || state.link !== "online") return true;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 5_000);
        state.pendingWaiters.push(() => {
          clearTimeout(timer);
          resolve(true);
        });
      });
    };
    props.onFlushChange(flush);
    return () => props.onFlushChange(null);
  }, [channel, props.onFlushChange]);
  useEffect(() => {
    if (ready || error) return;
    const timer = setTimeout(channel.connectionTimedOut, 15_000);
    return () => clearTimeout(timer);
  }, [channel, ready, error, reload]);

  return (
    <div
      className="relative flex min-h-80 min-w-0 flex-1 flex-col"
      data-page-rich-editor
      // What the editor draws above the body, readable from this page (the editor is another origin).
      data-page-header-title={drawsHeader ? props.header?.title : undefined}
      data-page-header-links={
        drawsHeader ? props.header?.links.map((link) => link.label).join("\n") : undefined
      }
    >
      {error ? (
        <div role="alert" className="flex items-center gap-3 border-b border-border p-3 text-ui-sm">
          <span className="flex-1">{error}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (!ready) {
                channel.reset();
                setError(null);
                setReload((value) => value + 1);
              } else void channel.flush();
            }}
          >
            <T>Retry editor</T>
          </Button>
        </div>
      ) : null}
      <iframe
        key={reload}
        ref={frame}
        src={src}
        title={gt("Page rich text editor")}
        className="min-h-80 w-full flex-1 border-0 bg-background"
        onLoad={() => {
          channel.reset();
          live.current.loaded = null;
          channel.hello();
          live.current.relay?.restart();
        }}
      />
      {props.ai ? (
        <PageDocBridge
          channel={channel}
          pageId={props.ai.document.page.id}
          scopeSpaceId={props.ai.scopeSpaceId}
          docStyle={pageDocStyleOf(props.ai.document.page)}
          ready={ready}
          ask={pageAi.agentReady && !props.readOnly ? askFromComment : null}
          onOpenThread={props.onOpenCommentThread}
          onSuggestingChange={props.onSuggestingChange}
        />
      ) : null}
      {props.ai ? (
        <PageAiRunWatchers
          pageKey={pageAi.key}
          runs={pageAi.runs}
          scopeSpaceId={props.ai.scopeSpaceId}
          pageId={props.ai.document.page.id}
          onDrafted={() => void pageAi.refreshDrafts()}
        />
      ) : null}
      {!ready && !error ? (
        <div
          role="status"
          className="absolute inset-0 flex items-center justify-center bg-background text-ui-sm text-muted-foreground"
        >
          <T>Loading page editor…</T>
        </div>
      ) : null}
    </div>
  );
}
