// FILE: SpaceTypedItemView.tsx
// Purpose: Opens a typed 资料空间 item (幻灯片, 电子表格, 画布, 数据看板, 应用页, 设计): loads its payload,
//          shows the editor for its kind, and saves edits against the item's revision.
// Layer: 资料空间 types stream. space-ui's page view renders this for typed kinds.
// Why: Every typed editor is a plain value editor; saving, retry, conflicts, the title and
//      "存为模板" are decided here once.

import type { PageId, PageTypedItem, SpaceId } from "@moss/contracts";
import { parseDesignCanvas, type DesignCanvas } from "@moss/shared/spaceItems/designCanvas";
import {
  isDashboardPayload,
  parseDashboard,
  type DashboardItem,
} from "@moss/shared/spaceItems/dashboard";
import { parseSheetWorkbook, type SheetWorkbook } from "@moss/shared/spaceItems/sheetWorkbook";
import { parseSlidesDeck, type SlidesDeck } from "@moss/shared/spaceItems/slidesDeck";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { ensureNativeApi } from "~/nativeApi";
import type {
  SpaceCanvasDockController,
  SpaceCanvasHostInsets,
} from "../space/spaceCanvasDockContract";
import { spaceKindMeta } from "../space/spaceKinds";
import { Button } from "../ui/button";
import { AppItemView } from "./app/AppItemView";
import { BoardItemView } from "./board/BoardItemView";
import { DashboardItemView } from "./dashboard/DashboardItemView";
import {
  SpaceTitleMenu,
  type SpaceTitleMenuHostCapabilities,
  SpaceUnifiedTopChrome,
} from "./shared/SpaceEditorChrome";
import { DeckEditorHost } from "./slides/DeckEditorHost";
import { createSpaceItem, isTypedSpaceKind, pageTypesQueryKeys } from "./spaceItemTypes";
import { useGT, useMessages, T, msg } from "gt-react";

const DesignEditor = lazy(() =>
  import("./design/DesignEditor").then((module) => ({ default: module.DesignEditor })),
);
const SheetEditorHost = lazy(() =>
  import("./sheet/SheetEditorHost").then((module) => ({ default: module.SheetEditorHost })),
);

const SAVE_DELAY_MS = 700;
type SaveState = "saved" | "dirty" | "saving" | "failed" | "conflict";
const SAVE_LABELS: Record<SaveState, string> = {
  saved: msg("Saved"),
  dirty: msg("Unsaved"),
  saving: msg("Saving…"),
  failed: msg("Couldn’t save. Retrying"),
  conflict: msg("Changed elsewhere. Loaded the latest version"),
};

export function SpaceTypedItemView(props: {
  account: string;
  scopeSpaceId: SpaceId | null;
  pageId: PageId;
  readOnly?: boolean;
  /** Called after a save so lists and cards refresh. */
  onSaved?: (item: PageTypedItem) => void;
  /** Registered while edits are unsaved; resolves false if the user should stay. */
  onGuardChange?: (guard: (() => Promise<boolean>) | null) => void;
  /** Hide the built-in title row when the host page chrome shows the title. */
  hideHeader?: boolean;
  /** Unified 3-state Space canvas chat dock controller. */
  dock?: SpaceCanvasDockController | null | undefined;
  /** Optional back callback to Space Home when mounted as an opened artifact. */
  onBack?: (() => void) | undefined;
  /** Opens a duplicated copy created from the title menu. */
  onOpenCreated?: ((item: PageTypedItem) => void) | undefined;
  /** Moves the open item to 回收站 from the title menu. */
  onTrash?: ((item: PageTypedItem) => void) | undefined;
}) {
  const query = useQuery({
    queryKey: pageTypesQueryKeys.item(props.account, props.scopeSpaceId, props.pageId),
    queryFn: () =>
      ensureNativeApi().pageTypes.read({ scopeSpaceId: props.scopeSpaceId, pageId: props.pageId }),
    staleTime: Infinity,
  });
  if (query.error && !query.data) {
    return (
      <div role="alert" className="p-8">
        {query.error.message}
        <Button variant="ghost" onClick={() => void query.refetch()}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }
  if (!query.data) {
    return (
      <p role="status" className="p-8 text-muted-foreground">
        <T>Opening…</T>
      </p>
    );
  }
  return <TypedItemEditor key={`${query.data.page.id}`} {...props} item={query.data} />;
}

function TypedItemEditor(
  props: Parameters<typeof SpaceTypedItemView>[0] & { item: PageTypedItem },
) {
  const gt = useGT();
  const messages = useMessages();

  const client = useQueryClient();
  const queryKey = pageTypesQueryKeys.item(props.account, props.scopeSpaceId, props.pageId);
  const [item, setItem] = useState(props.item);
  const [draft, setDraft] = useState(props.item.data ?? "");
  const [title, setTitle] = useState(props.item.page.title);
  const [state, setState] = useState<SaveState>("saved");
  const [templateNote, setTemplateNote] = useState<string | null>(null);
  const [hostActions, setHostActions] = useState<ReactNode | null>(null);
  const [titleMenuCaps, setTitleMenuCaps] = useState<SpaceTitleMenuHostCapabilities | null>(null);
  const [hostInsets, setHostInsets] = useState<SpaceCanvasHostInsets>({
    bottomInsetPx: 0,
    rightInsetPx: 0,
  });
  const dockRegisterInsets = props.dock?.registerHostInsets;
  const prevItemIdentityRef = useRef(`${item.page.id}:${item.kind}`);
  useEffect(() => {
    const nextIdentity = `${item.page.id}:${item.kind}`;
    if (prevItemIdentityRef.current === nextIdentity) return;
    prevItemIdentityRef.current = nextIdentity;
    setHostActions(null);
    setTitleMenuCaps(null);
  }, [item.page.id, item.kind]);
  useEffect(() => {
    const updateInsets = (next: SpaceCanvasHostInsets) =>
      setHostInsets((prev) =>
        prev.bottomInsetPx === next.bottomInsetPx && prev.rightInsetPx === next.rightInsetPx
          ? prev
          : next,
      );
    if (!dockRegisterInsets) {
      updateInsets({ bottomInsetPx: 0, rightInsetPx: 0 });
      return;
    }
    return dockRegisterInsets(updateInsets);
  }, [dockRegisterInsets]);
  // Bumped when the payload is replaced from outside the editor (import, conflict reload).
  const [epoch, setEpoch] = useState(0);
  const latest = useRef({
    draft,
    title,
    revision: item.page.revision,
    savedDraft: draft,
    savedTitle: title,
  });
  const flight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readOnly = props.readOnly || item.page.trashedAt !== null;

  const save = useCallback((): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (flight.current) return flight.current.then(() => save());
    const snapshot = { ...latest.current };
    if (snapshot.draft === snapshot.savedDraft && snapshot.title === snapshot.savedTitle)
      return Promise.resolve(true);
    setState("saving");
    const run = ensureNativeApi()
      .pageTypes.save({
        requestId: `space-save:${crypto.randomUUID()}`,
        scopeSpaceId: props.scopeSpaceId,
        pageId: props.pageId,
        expectedRevision: snapshot.revision,
        data: snapshot.draft,
        ...(snapshot.title.trim() && snapshot.title !== snapshot.savedTitle
          ? { title: snapshot.title.trim().slice(0, 256) }
          : {}),
      })
      .then(
        (saved) => {
          latest.current = {
            ...latest.current,
            revision: saved.page.revision,
            savedDraft: snapshot.draft,
            savedTitle: snapshot.title,
          };
          setItem(saved);
          client.setQueryData(queryKey, saved);
          props.onSaved?.(saved);
          const clean =
            latest.current.draft === snapshot.draft && latest.current.title === snapshot.title;
          setState(clean ? "saved" : "dirty");
          return true;
        },
        async (error: unknown) => {
          const code = (error as { code?: string }).code;
          if (code === "conflict") {
            // Someone (often an agent) saved first: take theirs rather than overwrite it.
            const fresh = await ensureNativeApi().pageTypes.read({
              scopeSpaceId: props.scopeSpaceId,
              pageId: props.pageId,
            });
            latest.current = {
              draft: fresh.data ?? "",
              title: fresh.page.title,
              revision: fresh.page.revision,
              savedDraft: fresh.data ?? "",
              savedTitle: fresh.page.title,
            };
            setItem(fresh);
            setDraft(fresh.data ?? "");
            setTitle(fresh.page.title);
            setEpoch((value) => value + 1);
            client.setQueryData(queryKey, fresh);
            setState("conflict");
            return false;
          }
          setState(code === "invalid" ? "failed" : "failed");
          if (code !== "invalid") timer.current = setTimeout(() => void save(), 3_000);
          return false;
        },
      )
      .finally(() => {
        flight.current = null;
      });
    flight.current = run;
    return run;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId, props.scopeSpaceId]);

  const schedule = useCallback(() => {
    setState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), SAVE_DELAY_MS);
  }, [save]);

  const change = useCallback(
    (next: string) => {
      if (next === latest.current.draft) return;
      latest.current.draft = next;
      setDraft(next);
      schedule();
    },
    [schedule],
  );

  useEffect(() => {
    props.onGuardChange?.(() => save());
    return () => {
      props.onGuardChange?.(null);
      void save();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save]);

  /** Takes a newer revision someone else saved (an agent filling the deck), unless edits are pending. */
  const reloadIfChanged = useCallback(async (): Promise<boolean> => {
    const pending =
      latest.current.draft !== latest.current.savedDraft ||
      latest.current.title !== latest.current.savedTitle ||
      flight.current !== null;
    if (pending) return false;
    const fresh = await ensureNativeApi().pageTypes.read({
      scopeSpaceId: props.scopeSpaceId,
      pageId: props.pageId,
    });
    if (fresh.page.revision <= latest.current.revision) return false;
    latest.current = {
      draft: fresh.data ?? "",
      title: fresh.page.title,
      revision: fresh.page.revision,
      savedDraft: fresh.data ?? "",
      savedTitle: fresh.page.title,
    };
    setItem(fresh);
    setDraft(fresh.data ?? "");
    setTitle(fresh.page.title);
    setEpoch((value) => value + 1);
    client.setQueryData(queryKey, fresh);
    props.onSaved?.(fresh);
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId, props.scopeSpaceId]);

  const saveAsTemplate = async () => {
    setTemplateNote(null);
    if (!(await save())) return;
    try {
      const template = await ensureNativeApi().pageTypes.templates.save({
        requestId: `space-template:${crypto.randomUUID()}`,
        scopeSpaceId: props.scopeSpaceId,
        pageId: props.pageId,
        title: latest.current.title.trim() || gt("My templates"),
      });
      void client.invalidateQueries({
        queryKey: pageTypesQueryKeys.templates(props.account, props.scopeSpaceId),
      });
      setTemplateNote(gt("Saved as template “{title}”", { title: template.title }));
    } catch (error) {
      setTemplateNote(error instanceof Error ? error.message : gt("Couldn’t save as a template"));
    }
  };

  const duplicateItem = async () => {
    if (readOnly || !isTypedSpaceKind(item.kind) || item.kind === "board") return;
    setTemplateNote(null);
    if (!(await save())) return;
    try {
      const copyTitle = gt("{title} (copy)", {
        title: latest.current.title.trim() || gt("Untitled"),
      }).slice(0, 256);
      const copy = await createSpaceItem(ensureNativeApi(), {
        scopeSpaceId: props.scopeSpaceId,
        kind: item.kind,
        title: copyTitle,
        spaceId: item.page.spaceId,
        parentPageId: item.page.parentPageId,
        data: latest.current.draft,
      });
      props.onSaved?.(copy);
      props.onOpenCreated?.(copy);
    } catch (error) {
      setTemplateNote(
        error instanceof Error ? error.message : gt("Couldn’t duplicate. Try again."),
      );
    }
  };

  const deck = useMemo<SlidesDeck | null>(() => {
    if (item.kind !== "slides") return null;
    try {
      return parseSlidesDeck(draft);
    } catch {
      return null;
    }
  }, [draft, item.kind]);
  const workbook = useMemo<SheetWorkbook | null>(() => {
    if (item.kind !== "sheet") return null;
    try {
      return parseSheetWorkbook(draft);
    } catch {
      return null;
    }
    // The sheet engine owns live state; only a replaced payload re-seeds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, item.kind]);

  const design = useMemo<DesignCanvas | null>(() => {
    if (item.kind !== "design") return null;
    try {
      return parseDesignCanvas(draft);
    } catch {
      return null;
    }
    // The editor owns live state; only a replaced payload re-seeds it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch, item.kind]);
  const dashboard = useMemo<DashboardItem | null>(() => {
    if (item.kind !== "app" || !isDashboardPayload(draft)) return null;
    try {
      return parseDashboard(draft);
    } catch {
      return null;
    }
  }, [draft, item.kind]);

  const kindMeta = spaceKindMeta(dashboard ? "dashboard" : item.kind);
  const itemMenu = (
    <SpaceTitleMenu
      readOnly={readOnly}
      onDuplicate={
        !isTypedSpaceKind(item.kind) || item.kind === "board" || readOnly
          ? undefined
          : () => void duplicateItem()
      }
      exportItems={titleMenuCaps?.exportItems}
      importAction={titleMenuCaps?.importAction}
      languageAction={titleMenuCaps?.languageAction}
      onSaveAsTemplate={item.kind === "board" ? undefined : () => void saveAsTemplate()}
      onTrash={props.onTrash && !readOnly ? () => props.onTrash?.(item) : undefined}
    />
  );
  const saveStatus = (
    <span
      role="status"
      className="shrink-0 text-ui-sm text-muted-foreground"
      data-save-state={state}
    >
      {readOnly ? gt("Read only") : messages(SAVE_LABELS[state])}
    </span>
  );

  const hostChrome = useMemo(
    () => ({
      hideTopBar: true,
      hideAsk: !props.hideHeader && Boolean(props.dock),
      bottomInsetPx: hostInsets.bottomInsetPx,
      rightInsetPx: hostInsets.rightInsetPx,
    }),
    [hostInsets.bottomInsetPx, hostInsets.rightInsetPx, props.hideHeader, props.dock],
  );
  const editorHostBridgeProps = {
    dock: props.dock ?? null,
    hostInsets,
    hostChrome,
    onHostActionsChange: setHostActions,
    onTitleMenuChange: setTitleMenuCaps,
  };

  const unifiedTopChrome = props.hideHeader ? null : (
    <SpaceUnifiedTopChrome
      onBack={props.onBack}
      title={{
        value: title,
        untitled: gt("Untitled"),
        icon: kindMeta.icon,
        readOnly,
        onRename: (next) => {
          setTitle(next);
          latest.current.title = next;
          schedule();
        },
      }}
      history={
        titleMenuCaps?.onVersionHistory ? { onClick: titleMenuCaps.onVersionHistory } : undefined
      }
      comments={titleMenuCaps?.comments}
      share={titleMenuCaps?.onShare}
      menu={itemMenu}
      statusSlot={
        <>
          {templateNote ? (
            <span className="shrink-0 text-ui-xs text-muted-foreground">{templateNote}</span>
          ) : null}
          {saveStatus}
        </>
      }
      hostActions={hostActions}
      dock={props.dock ?? null}
    />
  );

  if (dashboard) {
    return (
      <div className="flex min-h-0 flex-1 flex-col" data-typed-item={item.kind}>
        {unifiedTopChrome}
        <DashboardItemView
          account={props.account}
          scopeSpaceId={props.scopeSpaceId}
          item={item}
          dashboard={dashboard}
          title={title}
          readOnly={readOnly}
          header={null}
          onChange={(next) => change(JSON.stringify(next))}
          flush={save}
          revision={() => latest.current.revision}
          reloadIfChanged={reloadIfChanged}
          {...editorHostBridgeProps}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-typed-item={item.kind}>
      {unifiedTopChrome}
      {item.kind === "slides" && deck ? (
        <DeckEditorHost
          account={props.account}
          scopeSpaceId={props.scopeSpaceId}
          item={item}
          deck={deck}
          title={title}
          readOnly={readOnly}
          epoch={epoch}
          onChange={(next) => change(JSON.stringify(next))}
          onReplace={(next) => {
            change(JSON.stringify(next));
            setEpoch((value) => value + 1);
          }}
          onTitle={(next) => {
            setTitle(next);
            latest.current.title = next;
            if (next.trim()) schedule();
          }}
          flush={save}
          revision={() => latest.current.revision}
          reloadIfChanged={reloadIfChanged}
          saveState={state}
          {...editorHostBridgeProps}
        />
      ) : item.kind === "sheet" && workbook ? (
        <Suspense
          fallback={
            <p className="p-8 text-muted-foreground">
              <T>Loading sheet…</T>
            </p>
          }
        >
          <SheetEditorHost
            account={props.account}
            item={item}
            workbook={workbook}
            title={title}
            readOnly={readOnly}
            epoch={epoch}
            onChange={(next) => change(JSON.stringify(next))}
            onReplace={(next) => {
              change(JSON.stringify(next));
              setEpoch((value) => value + 1);
            }}
            flush={save}
            revision={() => latest.current.revision}
            reloadIfChanged={reloadIfChanged}
            {...editorHostBridgeProps}
          />
        </Suspense>
      ) : item.kind === "design" && design ? (
        <Suspense
          fallback={
            <p className="p-8 text-muted-foreground">
              <T>Loading design…</T>
            </p>
          }
        >
          <DesignEditor
            account={props.account}
            scopeSpaceId={props.scopeSpaceId}
            item={item}
            canvas={design}
            title={title}
            readOnly={readOnly}
            epoch={epoch}
            onChange={(next) => change(JSON.stringify(next))}
            flush={save}
            revision={() => latest.current.revision}
            reloadIfChanged={reloadIfChanged}
            {...editorHostBridgeProps}
          />
        </Suspense>
      ) : item.kind === "board" && item.data ? (
        <BoardItemView
          data={item.data}
          pageId={item.page.id}
          scopeSpaceId={props.scopeSpaceId}
          {...(!readOnly ? { onChange: (next) => change(JSON.stringify(next)) } : {})}
          {...editorHostBridgeProps}
        />
      ) : item.kind === "app" && item.data ? (
        <AppItemView
          pageId={item.page.id}
          revision={item.page.revision}
          dataRevision={item.dataRevision}
          title={title}
          data={item.data}
          {...editorHostBridgeProps}
        />
      ) : (
        <p role="alert" className="p-8 text-destructive">
          <T>This item can’t be opened.</T>
        </p>
      )}
    </div>
  );
}
