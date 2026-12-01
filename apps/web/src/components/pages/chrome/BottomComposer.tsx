// FILE: BottomComposer.tsx
// Purpose: Claude-1:1 centered bottom floating pill toolbar for Docs pages (`Fonts`, quick insert
//          actions, `More ...` with page-width toggle, `评论`, and `问 Moss` bound in place to the
//          SpaceCanvasChatDock). Respects `--foot-bar-room` (60px) clearance and avoids raw HTML
//          buttons/shadows so `design:check` stays green.
// Layer: Space page chrome slot `bottomComposer`

import {
  ChevronDownIcon,
  CodeIcon,
  ListChecksIcon,
  ListTodoIcon,
  MinusIcon,
  MoreHorizontalIcon,
  PageCommentIcon,
  PageImageIcon,
  SparklesIcon,
  TableIcon,
  TextSizeIcon,
} from "~/lib/icons";
import { CentralIcon } from "~/lib/central-icons";
import { pageAiKey, usePageAiSession } from "~/lib/pageAi/pageAiSession";
import { type PageEditorDocStyle, type PageEditorDocStylePatch } from "~/lib/pageRichEditorChannel";

import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../../chat/ComposerPickerMenuPopup";
import { Button } from "../../ui/button";
import { IconButton } from "../../ui/icon-button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuShortcut,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import { pageAiText } from "../ai/pageAiText";
import { pageDocStyleOf } from "../comments/pageDocComments";
import { PageDictationButton } from "./PageDictationButton";
import type { PageChromeSlotProps } from "./pageChromeContext";
import { useGT, T } from "gt-react";

export interface PageBottomComposerProps extends PageChromeSlotProps {
  readonly docStyle?: PageEditorDocStyle | undefined;
  readonly onDocStyle?: ((patch: PageEditorDocStylePatch) => void) | undefined;
}

export function BottomComposer({
  context,
  docStyle: docStyleProp,
  onDocStyle,
}: PageBottomComposerProps) {
  const gt = useGT();

  const session = usePageAiSession(
    pageAiKey(context.account, context.scopeSpaceId, context.page.id),
  );
  if (context.readOnly) return null;

  const editor = session.editor;
  const dock = context.dock ?? null;
  const docStyle = docStyleProp ?? pageDocStyleOf(context.page);
  const isWide = docStyle.width === "wide";
  const commentsOpen = context.activePanel === "comments";
  const text = pageAiText();
  const directInsertValues = new Set([
    "page_subpage",
    "h1",
    "h2",
    "h3",
    "table",
    "page_ai_image",
    "todo",
    "disc",
    "decimal",
    "blockquote",
    "code_block",
    "hr",
    "callout",
  ]);
  const extraInsertSections = text.insertMenu
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !directInsertValues.has(item.value)),
    }))
    .filter((section) => section.items.length > 0);
  const runExtraInsertItem = (value: string) => {
    if (value === "page_ai_generate") editor?.openAiInput("generate");
    else if (value === "page_ai_visualize") editor?.openAiInput("visualize");
    else editor?.runInsertItem(value);
  };

  const handleAskMoss = () => {
    if (dock) {
      void dock.ask();
      return;
    }
    editor?.openAiInput("generate");
  };

  return (
    <div
      className="pointer-events-none sticky bottom-0 z-10 flex min-h-[60px] items-end justify-center px-4 pb-3 pt-1"
      data-page-composer
    >
      <div
        role="toolbar"
        aria-label={gt("Document bottom toolbar")}
        className="pointer-events-auto inline-flex h-10 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-full border border-border bg-popover/95 px-2 shadow-xl backdrop-blur-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* Fonts & headings */}
        <Menu modal={false}>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant="ghost"
                aria-label={gt("Fonts and headings")}
                className="h-7 shrink-0 gap-1 rounded-full px-2.5 text-ui-sm text-foreground"
              />
            }
          >
            <TextSizeIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              <T>Font</T>
            </span>
            <ChevronDownIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          </MenuTrigger>
          <ComposerPickerMenuPopup align="start" side="top" className="w-52 min-w-52">
            <MenuGroup>
              <MenuGroupLabel>
                <T>Paragraph level</T>
              </MenuGroupLabel>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("h1")}>
                <span>
                  <T>Heading 1</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("h2")}>
                <span>
                  <T>Heading 2</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("h3")}>
                <span>
                  <T>Heading 3</T>
                </span>
              </MenuItem>
            </MenuGroup>
            {onDocStyle ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Heading font</T>
                  </MenuGroupLabel>
                  <MenuRadioGroup
                    value={docStyle.headingFont}
                    onValueChange={(value) =>
                      onDocStyle({ headingFont: value as PageEditorDocStyle["headingFont"] })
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
                    <T>Body font</T>
                  </MenuGroupLabel>
                  <MenuRadioGroup
                    value={docStyle.textFont}
                    onValueChange={(value) =>
                      onDocStyle({ textFont: value as PageEditorDocStyle["textFont"] })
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
              </>
            ) : null}
          </ComposerPickerMenuPopup>
        </Menu>

        {/* Quick insert shortcuts */}
        <IconButton
          size="icon-xs"
          variant="ghost"
          label={gt("Insert table")}
          tooltip={gt("Insert table")}
          tooltipSide="top"
          disabled={!editor}
          className="h-7 w-7 shrink-0 rounded-full"
          onClick={() => editor?.runInsertItem("table")}
        >
          <TableIcon className="size-3.5" />
        </IconButton>
        <IconButton
          size="icon-xs"
          variant="ghost"
          label={gt("Insert image")}
          tooltip={gt("Insert image")}
          tooltipSide="top"
          disabled={!editor}
          className="h-7 w-7 shrink-0 rounded-full"
          onClick={() => editor?.runInsertItem("page_ai_image")}
        >
          <PageImageIcon className="size-3.5" />
        </IconButton>
        <IconButton
          size="icon-xs"
          variant="ghost"
          label={gt("Insert to-do list")}
          tooltip={gt("To-do list")}
          tooltipSide="top"
          disabled={!editor}
          className="h-7 w-7 shrink-0 rounded-full"
          onClick={() => editor?.runInsertItem("todo")}
        >
          <ListChecksIcon className="size-3.5" />
        </IconButton>
        <IconButton
          size="icon-xs"
          variant="ghost"
          label={gt("Insert list")}
          tooltip={gt("Bulleted list")}
          tooltipSide="top"
          disabled={!editor}
          className="h-7 w-7 shrink-0 rounded-full"
          onClick={() => editor?.runInsertItem("disc")}
        >
          <ListTodoIcon className="size-3.5" />
        </IconButton>
        <PageDictationButton
          pageKey={pageAiKey(context.account, context.scopeSpaceId, context.page.id)}
          disabled={!editor?.insertText}
          onText={(spoken) => editor?.insertText?.(spoken)}
        />

        {/* More ... */}
        <Menu modal={false}>
          <MenuTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("More actions")}
                className="h-7 w-7 shrink-0 rounded-full"
              />
            }
          >
            <MoreHorizontalIcon className="size-3.5" aria-hidden />
          </MenuTrigger>
          <ComposerPickerMenuPopup align="center" side="top" className="w-52 min-w-52">
            <MenuGroup>
              <MenuGroupLabel>
                <T>Common blocks</T>
              </MenuGroupLabel>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("decimal")}>
                <span>
                  <T>Numbered list</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("blockquote")}>
                <span>
                  <T>Quote</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("code_block")}>
                <CodeIcon className="size-3.5 shrink-0" aria-hidden />
                <span>
                  <T>Code block</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("hr")}>
                <MinusIcon className="size-3.5 shrink-0" aria-hidden />
                <span>
                  <T>Divider</T>
                </span>
              </MenuItem>
              <MenuItem disabled={!editor} onClick={() => editor?.runInsertItem("callout")}>
                <span>
                  <T>Callout</T>
                </span>
              </MenuItem>
              <MenuItem onClick={() => context.createChildPage()}>
                <span>
                  <T>New subpage</T>
                </span>
              </MenuItem>
            </MenuGroup>
            {extraInsertSections.length ? (
              <>
                <MenuSeparator />
                <MenuSub>
                  <MenuSubTrigger>
                    <T>More inserts</T>
                  </MenuSubTrigger>
                  <ComposerPickerMenuSubPopup className="max-h-[min(360px,60vh)] w-72 min-w-72 overflow-y-auto">
                    {extraInsertSections.map((section) => (
                      <MenuGroup key={section.title}>
                        <MenuGroupLabel>{section.title}</MenuGroupLabel>
                        {section.items.map((item) => (
                          <MenuItem
                            key={item.value}
                            disabled={!editor}
                            onClick={() => runExtraInsertItem(item.value)}
                          >
                            <CentralIcon
                              name={item.icon}
                              className="size-4 shrink-0 text-foreground/75"
                            />
                            <span className="flex min-w-0 flex-1 items-center gap-2">
                              <span
                                className={
                                  item.description
                                    ? "max-w-[60%] flex-none truncate"
                                    : "min-w-0 flex-1 truncate"
                                }
                              >
                                {item.label}
                              </span>
                              {item.description ? (
                                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                                  {item.description}
                                </span>
                              ) : null}
                            </span>
                            {item.shortcut ? <MenuShortcut>{item.shortcut}</MenuShortcut> : null}
                          </MenuItem>
                        ))}
                      </MenuGroup>
                    ))}
                  </ComposerPickerMenuSubPopup>
                </MenuSub>
              </>
            ) : null}
            {onDocStyle ? (
              <>
                <MenuSeparator />
                <MenuItem onClick={() => onDocStyle({ width: isWide ? "default" : "wide" })}>
                  <span>{isWide ? gt("Restore default width") : gt("Widen page")}</span>
                </MenuItem>
              </>
            ) : null}
          </ComposerPickerMenuPopup>
        </Menu>

        <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />

        {/* Comment panel toggle */}
        <Button
          size="xs"
          variant={commentsOpen ? "secondary" : "ghost"}
          aria-pressed={commentsOpen}
          className="h-7 shrink-0 gap-1.5 rounded-full px-2.5 text-ui-sm"
          onClick={() => context.openPanel(commentsOpen ? null : "comments")}
        >
          <PageCommentIcon className="size-3.5 shrink-0" aria-hidden />
          <span>
            <T>Comments</T>
          </span>
        </Button>

        {/* 问 Moss lives once per screen, in the top bar (with a dock); without one it stays here. */}
        {dock ? null : (
          <Button
            size="xs"
            variant="ghost"
            data-page-ask-moss
            className="h-7 shrink-0 gap-1.5 rounded-full px-2.5 text-ui-sm"
            onClick={handleAskMoss}
          >
            <SparklesIcon className="size-3.5 shrink-0" aria-hidden />
            <span>
              <T>Ask Moss</T>
            </span>
          </Button>
        )}
      </div>
    </div>
  );
}
