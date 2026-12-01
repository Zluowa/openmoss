// FILE: DiffPanelFileList.tsx
// Purpose: Multi-file diff list for the review panel, including per-file actions and previews.
// Layer: Diff panel UI

import type { FileDiffMetadata } from "@pierre/diffs/react";
import { isSupportedLocalImagePath } from "@moss/shared/localPreviewFiles";
import { type MouseEvent as ReactMouseEvent } from "react";
import { useCopyPathToClipboard } from "~/hooks/useCopyToClipboard";
import { ChevronDownIcon, CopyIcon, EllipsisIcon, MessageCircleIcon } from "~/lib/icons";

import { buildFileDiffRenderKey, resolveFileDiffPath } from "~/lib/diffRendering";
import { FileDiffCard, FileDiffSurface } from "./chat/FileDiffView";
import { LocalImagePreview } from "./LocalImagePreview";
import { PanelStateMessage } from "./chat/PanelStateMessage";
import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { IconButton } from "./ui/icon-button";
import { TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME } from "./ui/button-group";
import { Menu, MenuItem, MenuTrigger } from "./ui/menu";
import { useGT, T } from "gt-react";

type DiffRenderMode = "stacked" | "split";

export interface DiffFileChatActions {
  onReferenceInChat: (filePath: string) => void;
  onAskWhyChanged: (filePath: string) => void;
}

const DIFF_FILE_ACTIONS_MENU_ICON_CLASS_NAME = "size-4 shrink-0 text-muted-foreground";

// Per-file actions menu rendered in the custom header's trailing slot, left of
// the collapse chevron. Marked with data-diff-header-menu so header clicks on
// it do not toggle the file collapse state.
function DiffFileHeaderActionsMenu(props: { filePath: string; chatActions: DiffFileChatActions }) {
  const gt = useGT();

  const copyPathToClipboard = useCopyPathToClipboard();

  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="icon-xs"
            shape="capsule"
            label={gt("File actions")}
            title={gt("File actions")}
            className={TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME}
          >
            <EllipsisIcon className="size-4" />
          </IconButton>
        }
      />
      <ComposerPickerMenuPopup align="end" side="bottom" sideOffset={6} className="w-60 min-w-60">
        <MenuItem
          onClick={() => {
            props.chatActions.onReferenceInChat(props.filePath);
          }}
        >
          <MessageCircleIcon className={DIFF_FILE_ACTIONS_MENU_ICON_CLASS_NAME} />
          <span>
            <T>Reference in chat</T>
          </span>
        </MenuItem>
        <MenuItem
          onClick={() => {
            props.chatActions.onAskWhyChanged(props.filePath);
          }}
        >
          <MessageCircleIcon className={DIFF_FILE_ACTIONS_MENU_ICON_CLASS_NAME} />
          <span>
            <T>Ask why this changed</T>
          </span>
        </MenuItem>
        <MenuItem onClick={() => copyPathToClipboard(props.filePath)}>
          <CopyIcon className={DIFF_FILE_ACTIONS_MENU_ICON_CLASS_NAME} />
          <span>
            <T>Copy path</T>
          </span>
        </MenuItem>
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

function DiffFileCollapseChevron(props: { collapsed: boolean }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "2px",
        color: "inherit",
      }}
    >
      <ChevronDownIcon
        style={{
          width: "14px",
          height: "14px",
          transition: "transform 150ms ease",
          transform: props.collapsed ? "rotate(-90deg)" : "rotate(0deg)",
          opacity: 0.5,
        }}
      />
    </span>
  );
}

const DiffPanelFileRow = function DiffPanelFileRow(props: {
  fileDiff: FileDiffMetadata;
  resolvedTheme: "light" | "dark";
  diffRenderMode: DiffRenderMode;
  diffWordWrap: boolean;
  workspaceRoot: string | null;
  isCollapsed: boolean;
  onToggleFileCollapsed: (fileKey: string) => void;
  chatActions?: DiffFileChatActions | undefined;
}) {
  const gt = useGT();

  const filePath = resolveFileDiffPath(props.fileDiff);
  const fileKey = buildFileDiffRenderKey(props.fileDiff);
  const { chatActions, isCollapsed } = props;
  const shouldPreviewImage =
    !isCollapsed && props.workspaceRoot !== null && isSupportedLocalImagePath(filePath);
  const renderHeaderTrailing = () => (
    <>
      {chatActions ? (
        <span data-diff-header-menu="true" className="inline-flex">
          <DiffFileHeaderActionsMenu filePath={filePath} chatActions={chatActions} />
        </span>
      ) : null}
      <DiffFileCollapseChevron collapsed={isCollapsed} />
    </>
  );
  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    const nativeEvent = event.nativeEvent;
    const composedPath = nativeEvent.composedPath?.() ?? [];
    // Clicks on the per-file actions menu must not toggle collapse.
    const clickedHeaderMenu = composedPath.some(
      (node: EventTarget) => node instanceof Element && node.hasAttribute("data-diff-header-menu"),
    );
    if (clickedHeaderMenu) return;
    const clickedHeader = composedPath.some((node: EventTarget) => {
      if (!(node instanceof Element)) return false;
      return (
        node.hasAttribute("data-diff-file-header") ||
        node.hasAttribute("data-diffs-header") ||
        node.hasAttribute("data-file-info")
      );
    });
    if (!clickedHeader) return;
    event.stopPropagation();
    props.onToggleFileCollapsed(fileKey);
  };

  return (
    <div
      data-diff-file-path={filePath}
      className="diff-render-file mb-2 rounded-control first:mt-2 last:mb-0"
      onClickCapture={handleClickCapture}
    >
      <FileDiffCard
        fileDiff={props.fileDiff}
        theme={props.resolvedTheme}
        diffStyle={props.diffRenderMode === "split" ? "split" : "unified"}
        overflow={props.diffWordWrap ? "wrap" : "scroll"}
        collapsed={props.isCollapsed}
        renderHeaderTrailing={renderHeaderTrailing}
      />
      {shouldPreviewImage ? (
        <LocalImagePreview
          src={filePath}
          cwd={props.workspaceRoot}
          alt={gt("Preview of {filePath}", { filePath })}
          className="diff-render-file__image-preview"
          imageClassName="max-h-[320px]"
        />
      ) : null}
    </div>
  );
};

export const DiffPanelFileList = function DiffPanelFileList(props: {
  renderableFiles: ReadonlyArray<FileDiffMetadata>;
  resolvedTheme: "light" | "dark";
  diffRenderMode: DiffRenderMode;
  diffWordWrap: boolean;
  workspaceRoot: string | null;
  collapsedFiles: ReadonlySet<string>;
  onToggleFileCollapsed: (fileKey: string) => void;
  chatActions?: DiffFileChatActions | undefined;
}) {
  if (props.renderableFiles.length === 0) {
    return (
      <FileDiffSurface className="h-full min-h-0 overflow-auto px-2 pb-2">
        <PanelStateMessage density="compact" fill="flex">
          <p>
            <T>No files in this diff.</T>
          </p>
        </PanelStateMessage>
      </FileDiffSurface>
    );
  }

  return (
    <FileDiffSurface className="h-full min-h-0 overflow-auto px-2 pb-2">
      {props.renderableFiles.map((fileDiff) => {
        const fileKey = buildFileDiffRenderKey(fileDiff);
        // Include render mode so @pierre/diffs remounts when stacked ↔ split changes
        // (diffStyle is effectively mount-time config on FileDiff).
        const themedFileKey = `${fileKey}:${props.resolvedTheme}:${props.diffRenderMode}`;
        return (
          <DiffPanelFileRow
            key={themedFileKey}
            fileDiff={fileDiff}
            resolvedTheme={props.resolvedTheme}
            diffRenderMode={props.diffRenderMode}
            diffWordWrap={props.diffWordWrap}
            workspaceRoot={props.workspaceRoot}
            isCollapsed={props.collapsedFiles.has(fileKey)}
            onToggleFileCollapsed={props.onToggleFileCollapsed}
            chatActions={props.chatActions}
          />
        );
      })}
    </FileDiffSurface>
  );
};
