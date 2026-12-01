import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, type ReactNode } from "react";

import type { TimestampFormat } from "~/appSettings";
import { gitBlameLineQueryOptions } from "~/lib/gitReactQuery";
import { CopyIcon, MessageCircleIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { ELEVATED_HOVER_SURFACE_RAISED_TEXT_CLASS_NAME } from "~/surfaceStyles";
import { formatShortDateTimestamp } from "~/timestampFormat";
import { Popover, PopoverPopup } from "./ui/popover";
import { resolveTranscriptSelectionActionLayout } from "./chat/chatSelectionActions";
import type { DiffLineClickProps } from "./chat/FileDiffView";
import type { DiffEditBaseRev } from "~/lib/diffEditBaseRev";
import { useGT, T } from "gt-react";

const BLAME_POPOVER_WIDTH_PX = 288;
const BLAME_POPOVER_HEIGHT_PX = 116;

export interface DiffLineBlameTarget {
  filePath: string;
  line: number;
  /** Deleted lines live in the diff's base tree; everything else is the working tree. */
  side: "base" | "workingTree";
  left: number;
  top: number;
}

function resolveBlameBaseInput(base: DiffEditBaseRev): { rev: string } | { base: "branch" } | {} {
  if ("rev" in base) {
    return { rev: base.rev };
  }
  // Blame cannot read the index; index-backed scopes never enable it.
  return base.base === "branch" ? { base: "branch" } : {};
}

function hasActiveTextSelection(): boolean {
  const selection = window.getSelection();
  return selection !== null && selection.rangeCount > 0 && !selection.isCollapsed;
}

export function resolveDiffLineBlameTarget(
  filePath: string,
  line: DiffLineClickProps,
): DiffLineBlameTarget | null {
  if (!Number.isFinite(line.lineNumber) || line.lineNumber < 1) {
    return null;
  }
  if (hasActiveTextSelection()) {
    return null;
  }
  const lineRect = line.lineElement.getBoundingClientRect();
  const layout = resolveTranscriptSelectionActionLayout({
    selectionRect: new DOMRect(line.event.clientX, lineRect.top, 0, lineRect.height),
    pointer: { x: line.event.clientX, y: line.event.clientY },
    size: { width: BLAME_POPOVER_WIDTH_PX, height: BLAME_POPOVER_HEIGHT_PX },
  });
  return {
    filePath,
    line: line.lineNumber,
    side: line.lineType === "change-deletion" ? "base" : "workingTree",
    left: layout.left,
    top: layout.top,
  };
}

function BlameActionButton(props: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-control-xs px-1.5 text-ui-sm text-muted-foreground",
        ELEVATED_HOVER_SURFACE_RAISED_TEXT_CLASS_NAME,
      )}
      onClick={props.onClick}
    >
      {props.icon}
      <span>{props.label}</span>
    </button>
  );
}

export function DiffLineBlamePopover(props: {
  target: DiffLineBlameTarget;
  cwd: string | null;
  /** The diff's base revision, used to blame deleted lines where they still exist. */
  base: DiffEditBaseRev;
  timestampFormat: TimestampFormat;
  onReferenceInChat: ((target: DiffLineBlameTarget) => void) | undefined;
  onClose: () => void;
}) {
  const gt = useGT();

  const { onClose } = props;
  const { left, top } = props.target;
  // The layout already placed the card beside the clicked point; the popover starts there.
  const anchor = useMemo(
    () => ({ getBoundingClientRect: () => new DOMRect(left, top, 0, 0) }),
    [left, top],
  );
  const blameQuery = useQuery(
    gitBlameLineQueryOptions({
      cwd: props.cwd,
      filePath: props.target.filePath,
      line: props.target.line,
      ...(props.target.side === "base" ? resolveBlameBaseInput(props.base) : {}),
    }),
  );

  // The card stands at a point, not on an element: moving the page leaves it behind, so close.
  useEffect(() => {
    window.addEventListener("resize", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("resize", onClose);
      window.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  const blame = props.cwd === null ? undefined : blameQuery.data;
  const isLoadingBlame = props.cwd !== null && blameQuery.isPending;
  const referenceInChat = props.onReferenceInChat;
  const handleReferenceInChat = referenceInChat
    ? () => {
        referenceInChat(props.target);
        onClose();
      }
    : undefined;

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PopoverPopup
        anchor={anchor}
        side="bottom"
        align="start"
        sideOffset={0}
        initialFocus="none"
        data-diff-line-blame="true"
        aria-label={gt("Blame for line {line}", { line: props.target.line })}
        // BLAME_POPOVER_WIDTH_PX wide.
        className="w-72 [&_[data-slot=popover-viewport]]:p-2"
      >
        <div className="flex flex-col gap-1.5">
          {isLoadingBlame ? (
            <p className="text-ui-sm text-muted-foreground">
              <T>Loading blame...</T>
            </p>
          ) : !blame ? (
            <p className="text-ui-sm text-muted-foreground">
              <T>Blame unavailable</T>
            </p>
          ) : blame.uncommitted ? (
            <p className="text-ui text-foreground">
              <T>Not committed yet</T>
            </p>
          ) : (
            <>
              <p className="line-clamp-2 text-ui leading-snug text-foreground">{blame.summary}</p>
              <p className="flex items-center gap-1.5 text-ui-sm text-muted-foreground">
                <span className="truncate">{blame.author}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{blame.shortSha}</span>
              </p>
              {blame.authorTime.length > 0 ? (
                <p className="text-ui-sm text-muted-foreground/75">
                  {formatShortDateTimestamp(blame.authorTime, props.timestampFormat)}
                </p>
              ) : null}
            </>
          )}
          {handleReferenceInChat || (blame && !blame.uncommitted) ? (
            <div className="flex items-center gap-1 border-t border-border/60 pt-1.5">
              {blame && !blame.uncommitted ? (
                <BlameActionButton
                  label={gt("Copy sha")}
                  icon={<CopyIcon className="size-4 shrink-0" />}
                  onClick={() => {
                    void navigator.clipboard?.writeText(blame.sha);
                    onClose();
                  }}
                />
              ) : null}
              {handleReferenceInChat ? (
                <BlameActionButton
                  label={gt("Reference line in chat")}
                  icon={<MessageCircleIcon className="size-4 shrink-0" />}
                  onClick={handleReferenceInChat}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
