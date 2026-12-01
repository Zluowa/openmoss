// FILE: PageTitleMenu.tsx
// Purpose: The document's "…" menu, built on SpaceTitleMenu so 文档 shares the 资料空间 item
//          menu while keeping every document action in 更多操作.
// Layer: Space page chrome (owned by space-ui)

import type { PageExportFormat } from "~/lib/pageExport";
import {
  PAGE_DOC_LANGUAGES,
  type PageEditorDocStyle,
  type PageEditorDocStylePatch,
} from "~/lib/pageRichEditorChannel";

import { ComposerPickerMenuSubPopup } from "../../chat/ComposerPickerMenuPopup";
import { SpaceTitleMenu } from "../../spaceTypes/shared/SpaceEditorChrome";
import {
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubTrigger,
} from "../../ui/menu";
import { useGT, T } from "gt-react";

export interface PageTitleMenuActions {
  onNavigation: () => void;
  onTogglePin: () => void;
  onDuplicate: () => void;
  onDownload: (format: PageExportFormat) => void;
  /** 查找 / 查找和替换 in the page editor; absent where the editor is not the rich one. */
  onFind?: ((replace: boolean) => void) | undefined;
  /** 页面宽度 and 字体 for this page on this device. */
  docStyle?: PageEditorDocStyle | undefined;
  onDocStyle?: ((patch: PageEditorDocStylePatch) => void) | undefined;
  onShortcuts?: (() => void) | undefined;
  /** 建议模式: edits become proposals; absent where the editor cannot. */
  suggesting?: { on: boolean; toggle: () => void } | undefined;
  /** 朗读: the page read by the system voice; absent where speech is not available. */
  readAloud?: { state: "idle" | "playing" | "paused"; toggle: () => void } | undefined;
  onOpenInNewWindow: () => void;
  onActivity: () => void;
  onFiles: () => void;
  onMove?: (() => void) | undefined;
  onSchedule?: (() => void) | undefined;
  onContinueInChat: () => void;
  onEditSource?: (() => void) | undefined;
  onBackupDrafts: () => void;
  onTrash: () => void;
}

export const PAGE_NAVIGATION_SHORTCUT_LABEL = "Ctrl+Shift+E";
export const PAGE_FIND_SHORTCUT_LABEL = "Ctrl+H";

export function PageTitleMenu(
  props: PageTitleMenuActions & {
    pinned: boolean;
    trashed: boolean;
    sourceEditing: boolean;
  },
) {
  const gt = useGT();

  const languageMenu =
    props.docStyle && props.onDocStyle ? (
      <MenuSub>
        <MenuSubTrigger>
          <T>Document language</T>
        </MenuSubTrigger>
        <ComposerPickerMenuSubPopup className="w-44 min-w-44">
          <MenuGroupLabel>
            <T>Used for screen readers and spell check</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={props.docStyle.lang ?? "auto"}
            onValueChange={(lang) =>
              props.onDocStyle?.(
                lang === "auto"
                  ? { lang: undefined }
                  : { lang: lang as NonNullable<PageEditorDocStyle["lang"]> },
              )
            }
          >
            <MenuRadioItem closeOnClick value="auto">
              <T>Follow Moss</T>
            </MenuRadioItem>
            {PAGE_DOC_LANGUAGES.map((language) => (
              <MenuRadioItem
                closeOnClick
                key={language.tag}
                value={language.tag}
                lang={language.tag}
              >
                {language.name}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </ComposerPickerMenuSubPopup>
      </MenuSub>
    ) : undefined;

  const moreMenu = (
    <MenuSub>
      <MenuSubTrigger>
        <T>More actions</T>
      </MenuSubTrigger>
      <ComposerPickerMenuSubPopup className="w-60 min-w-60">
        <MenuItem onClick={props.onNavigation}>
          <span className="flex-1">
            <T>Page navigation</T>
          </span>
          <MenuShortcut>{PAGE_NAVIGATION_SHORTCUT_LABEL}</MenuShortcut>
        </MenuItem>
        {props.trashed ? null : (
          <>
            <MenuItem onClick={props.onTogglePin}>
              {props.pinned ? gt("Unpin") : gt("Pin")}
            </MenuItem>
          </>
        )}
        {props.onFind ? (
          <MenuItem onClick={() => props.onFind?.(true)}>
            <span className="flex-1">{props.trashed ? gt("Find") : gt("Find and replace")}</span>
            <MenuShortcut>{props.trashed ? "Ctrl+F" : PAGE_FIND_SHORTCUT_LABEL}</MenuShortcut>
          </MenuItem>
        ) : null}
        {props.docStyle && props.onDocStyle ? (
          <>
            <MenuSub>
              <MenuSubTrigger>
                <T>Page width</T>
              </MenuSubTrigger>
              <ComposerPickerMenuSubPopup className="w-40 min-w-40">
                <MenuRadioGroup
                  value={props.docStyle.width}
                  onValueChange={(width) =>
                    props.onDocStyle?.({ width: width as PageEditorDocStyle["width"] })
                  }
                >
                  <MenuRadioItem closeOnClick value="default">
                    <T>Default width</T>
                  </MenuRadioItem>
                  <MenuRadioItem closeOnClick value="wide">
                    <T>Wide page</T>
                  </MenuRadioItem>
                </MenuRadioGroup>
              </ComposerPickerMenuSubPopup>
            </MenuSub>
            <MenuSub>
              <MenuSubTrigger>
                <T>Font</T>
              </MenuSubTrigger>
              <ComposerPickerMenuSubPopup className="w-40 min-w-40">
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Title</T>
                  </MenuGroupLabel>
                  <MenuRadioGroup
                    value={props.docStyle.headingFont}
                    onValueChange={(font) =>
                      props.onDocStyle?.({
                        headingFont: font as PageEditorDocStyle["headingFont"],
                      })
                    }
                  >
                    <MenuRadioItem closeOnClick value="sans">
                      <T>Sans serif</T>
                    </MenuRadioItem>
                    <MenuRadioItem closeOnClick value="serif" className="font-serif">
                      <T>Serif</T>
                    </MenuRadioItem>
                  </MenuRadioGroup>
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Body</T>
                  </MenuGroupLabel>
                  <MenuRadioGroup
                    value={props.docStyle.textFont}
                    onValueChange={(font) =>
                      props.onDocStyle?.({ textFont: font as PageEditorDocStyle["textFont"] })
                    }
                  >
                    <MenuRadioItem closeOnClick value="sans">
                      <T>Sans serif</T>
                    </MenuRadioItem>
                    <MenuRadioItem closeOnClick value="serif" className="font-serif">
                      <T>Serif</T>
                    </MenuRadioItem>
                  </MenuRadioGroup>
                </MenuGroup>
              </ComposerPickerMenuSubPopup>
            </MenuSub>
          </>
        ) : null}
        {props.suggesting && !props.trashed ? (
          <MenuItem onClick={props.suggesting.toggle}>
            {props.suggesting.on ? gt("Exit suggesting mode") : gt("Suggesting mode")}
          </MenuItem>
        ) : null}
        {props.readAloud ? (
          <MenuItem onClick={props.readAloud.toggle}>
            {props.readAloud.state === "playing"
              ? gt("Pause reading aloud")
              : props.readAloud.state === "paused"
                ? gt("Resume reading aloud")
                : gt("Read page aloud")}
          </MenuItem>
        ) : null}
        <MenuItem onClick={props.onOpenInNewWindow}>
          <T>Open in new window</T>
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={props.onActivity}>
          <T>Page activity</T>
        </MenuItem>
        <MenuItem onClick={props.onFiles}>
          <T>File list</T>
        </MenuItem>
        {props.trashed ? null : (
          <>
            <MenuItem onClick={props.onContinueInChat}>
              <T>Continue in chat</T>
            </MenuItem>
            {props.onMove ? (
              <MenuItem onClick={props.onMove}>
                <T>Move to…</T>
              </MenuItem>
            ) : null}
            {props.onSchedule ? (
              <MenuItem onClick={props.onSchedule}>
                <T>Scheduled update…</T>
              </MenuItem>
            ) : null}
            {props.onEditSource ? (
              <MenuItem onClick={props.onEditSource}>
                {props.sourceEditing ? gt("Back to document editing") : gt("Edit Markdown source")}
              </MenuItem>
            ) : null}
          </>
        )}
        <MenuItem onClick={props.onBackupDrafts}>
          <T>Back up unsaved draft</T>
        </MenuItem>
        {props.onShortcuts ? (
          <MenuItem onClick={props.onShortcuts}>
            <T>Keyboard shortcuts</T>
          </MenuItem>
        ) : null}
      </ComposerPickerMenuSubPopup>
    </MenuSub>
  );

  return (
    <SpaceTitleMenu
      readOnly={props.trashed}
      menuLabel={gt("Page menu")}
      onDuplicate={props.trashed ? undefined : props.onDuplicate}
      exportItems={[
        {
          id: "markdown",
          label: gt("Markdown (.md)"),
          onSelect: () => props.onDownload("markdown"),
        },
        { id: "html", label: gt("Web page (.html)"), onSelect: () => props.onDownload("html") },
        { id: "docx", label: gt("Word (.docx)"), onSelect: () => props.onDownload("docx") },
        { id: "pdf", label: gt("PDF (print)"), onSelect: () => props.onDownload("pdf") },
      ]}
      languageMenu={languageMenu}
      moreMenu={moreMenu}
      onTrash={props.trashed ? undefined : props.onTrash}
    />
  );
}
