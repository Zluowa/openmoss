// FILE: BoardItemView.tsx
// Purpose: 画布 (kind `board`): opens Moss Canvas inside the 资料空间.
// Layer: 资料空间 types stream. Drawing, storage and the tldraw license stay inside Moss Canvas;
//        this file only hosts the existing Canvas surface.

import { parseBoardItem, type BoardItem } from "@moss/shared/spaceItems/itemData";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { spaceKindMeta } from "../../space/spaceKinds";
import type {
  SpaceCanvasDockController,
  SpaceCanvasHostInsets,
} from "../../space/spaceCanvasDockContract";
import { Button } from "../../ui/button";
import { MossCanvasWebSurface } from "../../MossCanvasWebSurface";
import type { SpaceTitleMenuHostCapabilities } from "../shared/SpaceEditorChrome";
import { useGT, T } from "gt-react";

const CanvasIcon = spaceKindMeta("board").icon;

export function BoardItemView(props: {
  data: string;
  pageId: string;
  scopeSpaceId: string | null;
  /** Saves the board item (the card's cover picture lives in it). */
  onChange?: (next: BoardItem) => void;
  onLeaveGuardChange?: (guard: (() => Promise<boolean>) | null) => void;
  dock?: SpaceCanvasDockController | null;
  hostInsets?: SpaceCanvasHostInsets;
  hostChrome?: {
    hideTopBar?: boolean;
    hideAsk?: boolean;
    bottomInsetPx?: number;
    rightInsetPx?: number;
  };
  onAskDock?: (request: {
    prompt?: string;
    selectedShapeIds?: string[];
    selectionText?: string;
    origin?: "toolbar" | "selection" | "comment";
  }) => void;
  onHostActionsChange?: (actions: ReactNode | null) => void;
  onTitleMenuChange?: (caps: SpaceTitleMenuHostCapabilities | null) => void;
}) {
  const gt = useGT();

  const board = useMemo(() => {
    try {
      return parseBoardItem(props.data);
    } catch {
      return null;
    }
  }, [props.data]);
  const [open, setOpen] = useState(true);
  const handleClose = useCallback(() => setOpen(false), []);
  const onChange = props.onChange;
  const handleCover = useCallback(
    (cover: string) => {
      if (board && cover !== board.cover) onChange?.({ ...board, cover });
    },
    [board, onChange],
  );
  useEffect(() => () => props.onHostActionsChange?.(null), [props.onHostActionsChange]);
  const boardScope = useMemo(
    () =>
      board
        ? {
            pageId: props.pageId,
            canvasProjectKey: board.canvasProjectKey,
            scopeSpaceId: props.scopeSpaceId,
          }
        : undefined,
    [board?.canvasProjectKey, props.pageId, props.scopeSpaceId],
  );
  const effectiveHostChrome = useMemo(
    () =>
      props.hostChrome || props.hostInsets
        ? {
            ...(props.hostChrome ?? {}),
            ...(props.hostChrome?.bottomInsetPx === undefined &&
            props.hostInsets?.bottomInsetPx !== undefined
              ? { bottomInsetPx: props.hostInsets.bottomInsetPx }
              : {}),
            ...(props.hostChrome?.rightInsetPx === undefined &&
            props.hostInsets?.rightInsetPx !== undefined
              ? { rightInsetPx: props.hostInsets.rightInsetPx }
              : {}),
          }
        : undefined,
    [props.hostChrome, props.hostInsets],
  );
  const handleAskDock = useMemo(() => {
    if (props.onAskDock) return props.onAskDock;
    if (!props.dock) return undefined;
    return (request: {
      prompt?: string;
      selectedShapeIds?: string[];
      selectionText?: string;
      origin?: "toolbar" | "selection" | "comment";
    }) => {
      void props.dock?.ask({
        ...(request.prompt ? { prompt: request.prompt } : {}),
        origin:
          request.origin === "selection"
            ? "selection-bar"
            : request.origin === "comment"
              ? "comment-mention"
              : "bottom-pill",
        selection: {
          kind: "board",
          itemId: props.pageId,
          title: gt("Canvas"),
          ...(request.selectedShapeIds?.length ? { boardIds: request.selectedShapeIds } : {}),
          ...(request.selectionText ? { summary: request.selectionText } : {}),
        },
      });
    };
  }, [props.dock, props.onAskDock, props.pageId, gt]);
  if (!board) {
    return (
      <p role="alert" className="p-8 text-destructive">
        <T>This canvas can’t be read.</T>
      </p>
    );
  }
  return open ? (
    <div className="flex min-h-0 flex-1 flex-col" data-board-item={board.canvasProjectKey}>
      <MossCanvasWebSurface
        embedded
        canvasProjectKey={board.canvasProjectKey}
        {...(boardScope ? { boardScope } : {})}
        {...(effectiveHostChrome ? { hostChrome: effectiveHostChrome } : {})}
        {...(handleAskDock ? { onAskDock: handleAskDock } : {})}
        {...(props.onChange ? { onCover: handleCover } : {})}
        onClose={handleClose}
        {...(props.onLeaveGuardChange ? { onLeaveGuardChange: props.onLeaveGuardChange } : {})}
      />
    </div>
  ) : (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
      <CanvasIcon className="size-8" aria-hidden />
      <p className="text-ui-sm">
        <T>Open in a Moss canvas.</T>
      </p>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <T>Open canvas</T>
      </Button>
    </div>
  );
}
