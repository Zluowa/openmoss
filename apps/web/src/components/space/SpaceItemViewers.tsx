// FILE: SpaceItemViewers.tsx
// Purpose: What opens when a 资料空间 item that is not a plain page is opened: a file an agent
//          wrote in a chat, an 应用页, or a kind whose editor ships with another stream of this
//          build (幻灯片, 电子表格, 站点, 画布, 模板, 插件).
// Layer: Space UI
// Ownership: each stream replaces its own stub here with one line (types: slides / sheet /
//            board / template; sharing: site; apps-runtime: AppPageFrame for `app`).

import type { ReactNode } from "react";
import { PROJECT_PREVIEW_READ_FILE_MAX_BYTES, type PageAppId } from "@moss/contracts";

import { ensureNativeApi } from "~/nativeApi";
import {
  ChatBubbleIcon,
  SlideDeckIcon,
  SpreadsheetIcon,
  TrashCanIcon,
  WindowAppIcon,
} from "~/lib/icons";
import { PAGE_TITLE_CLASS_NAME } from "~/surfaceStyles";
import { resolveWsHttpUrl } from "~/lib/wsHttpUrl";

import { AppPageFrame } from "../pageApps/AppPageFrame";
import { pageAppsClient } from "../pageApps/pageAppsClient";
import { SpaceTitleMenu, SpaceUnifiedTopChrome } from "../spaceTypes/shared/SpaceEditorChrome";
import { PageChromeButton } from "../pages/chrome/PageChromeButton";
import { Button } from "../ui/button";
import { WorkspaceFilePreview } from "../WorkspaceFilePreview";
import { FILE_CONVERSION_LABELS, fileConversionFor } from "../spaceTypes/spaceFileConversion";
import { spaceMossMediaPath, type SpaceItem } from "./spaceItems";
import { isHtmlOutput, spaceItemMeta, spaceKindMeta } from "./spaceKinds";
import type { SpaceCanvasDockController } from "./spaceCanvasDockContract";
import { msg, useGT } from "gt-react";
import { m } from "~/i18n/catalog";

/** Reads a chat output's text (HTML for 保存为应用页). */
export async function readOutputText(item: SpaceItem): Promise<string> {
  if (item.source.type !== "output") throw new Error("Not a chat output");
  const { output } = item.source;
  const result = await ensureNativeApi().projects.readFile({
    cwd: output.workspaceRoot,
    relativePath: output.path,
    maxBytes: PROJECT_PREVIEW_READ_FILE_MAX_BYTES,
  });
  if (result.truncated) throw new Error(m(msg("The file is too large to save as an app page.")));
  return result.contents;
}

function ViewerHeader(props: { item: SpaceItem; children?: ReactNode }) {
  const meta = spaceItemMeta(props.item);
  const Icon = meta.icon;
  return (
    <header
      className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-3"
      data-space-viewer-header
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5 px-2 text-ui">
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{props.item.title}</span>
        <span className="shrink-0 text-ui-sm text-muted-foreground">{meta.label}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">{props.children}</span>
    </header>
  );
}

/** A file: one an agent wrote in a chat, or one the 资料库 keeps. */
export function SpaceOutputViewer(props: {
  item: SpaceItem;
  onContinueInChat: (item: SpaceItem) => void;
  onSaveAsApp: (item: SpaceItem) => void;
  onTrash: (item: SpaceItem) => void;
  /** "转换为可编辑的幻灯片 / 电子表格" for .pptx, .xlsx and .csv files (types stream). */
  onConvert?: (file: { root: string | null; path: string }) => void;
}) {
  const gt = useGT();

  const file =
    props.item.source.type === "output"
      ? {
          key: props.item.source.output.id,
          root: props.item.source.output.workspaceRoot,
          path: props.item.source.output.path,
          origin: gt("From chat “{chat}” · {path}", {
            chat: props.item.source.output.threadTitle || gt("Untitled chat"),
            path: props.item.source.output.path,
          }),
        }
      : props.item.source.type === "library" && props.item.source.item.path
        ? {
            key: props.item.source.item.id,
            root: null,
            path: props.item.source.item.path,
            origin: gt("Library · {path}", { path: props.item.source.item.path }),
          }
        : null;
  const mediaPath =
    props.item.source.type === "library" && !props.item.source.item.path
      ? spaceMossMediaPath(props.item.source.item)
      : null;
  if (!file && mediaPath && props.item.source.type === "library") {
    // An image or video made in a chat: shown from Moss's media cache.
    const url = resolveWsHttpUrl(mediaPath);
    const video = props.item.source.item.kind === "video";
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-space-media-viewer>
        <ViewerHeader item={props.item}>
          {props.item.sourceThreadId ? (
            <PageChromeButton
              icon={ChatBubbleIcon}
              label={gt("Continue in chat")}
              onClick={() => props.onContinueInChat(props.item)}
            />
          ) : null}
          {props.item.trashedAt ? null : (
            <PageChromeButton
              icon={TrashCanIcon}
              label={gt("Move to trash")}
              iconOnly
              onClick={() => props.onTrash(props.item)}
            />
          )}
        </ViewerHeader>
        <div className="flex min-h-0 flex-1 items-center justify-center bg-muted/40 p-6">
          {video ? (
            <video
              src={url}
              controls
              playsInline
              preload="metadata"
              aria-label={props.item.title}
              data-space-media-video
              className="max-h-full max-w-full rounded-card bg-black"
            />
          ) : (
            <img
              src={url}
              alt={props.item.title}
              className="max-h-full max-w-full rounded-card object-contain"
            />
          )}
        </div>
      </div>
    );
  }
  if (!file) return null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-space-output-viewer>
      <ViewerHeader item={props.item}>
        {props.item.sourceThreadId ? (
          <PageChromeButton
            icon={ChatBubbleIcon}
            label={gt("Continue in chat")}
            onClick={() => props.onContinueInChat(props.item)}
          />
        ) : null}
        {isHtmlOutput(props.item) ? (
          <PageChromeButton
            icon={WindowAppIcon}
            label={gt("Save as app page")}
            onClick={() => props.onSaveAsApp(props.item)}
          />
        ) : null}
        {props.onConvert && fileConversionFor(file.path) ? (
          <PageChromeButton
            icon={fileConversionFor(file.path) === "slides" ? SlideDeckIcon : SpreadsheetIcon}
            label={FILE_CONVERSION_LABELS[fileConversionFor(file.path)!]}
            onClick={() => props.onConvert?.({ root: file.root, path: file.path })}
          />
        ) : null}
        {props.item.trashedAt ? null : (
          <PageChromeButton
            icon={TrashCanIcon}
            label={gt("Move to trash")}
            iconOnly
            onClick={() => props.onTrash(props.item)}
          />
        )}
      </ViewerHeader>
      <p className="truncate border-b border-border px-5 py-1.5 text-ui-sm text-muted-foreground">
        {file.origin}
      </p>
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkspaceFilePreview
          key={file.key}
          workspaceRoot={file.root}
          filePath={file.path}
          markdownPreviewDefault
          liveRevalidationEnabled
        />
      </div>
    </div>
  );
}

/**
 * An 应用页. The runnable frame (`AppPageFrame`, apps-runtime) replaces the body here; until it
 * is integrated this shows the same props as a card, as the shared spec asks.
 */
export function SpaceAppViewer(props: {
  item: SpaceItem;
  dock?: SpaceCanvasDockController | null | undefined;
  onBack?: (() => void) | undefined;
  onTrash?: (() => void) | undefined;
  onContinueInChat: (item: SpaceItem) => void;
}) {
  const gt = useGT();

  if (props.item.source.type !== "app") return null;
  const { app } = props.item.source;
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      data-space-app-viewer
      data-app-page-id={app.id}
    >
      <AppPageFrame
        key={app.id}
        appPageId={app.id}
        mode="full"
        dock={props.dock}
        className="min-h-0 flex-1"
        renderHostBar={({ actions, menuItems }) => (
          <SpaceUnifiedTopChrome
            onBack={props.onBack}
            title={{
              value: props.item.title,
              untitled: gt("Untitled"),
              icon: spaceItemMeta(props.item).icon,
              readOnly: false,
              onRename: (next) => {
                const title = next.trim();
                if (!title || title === app.title) return;
                void pageAppsClient.mutate({
                  op: "rename",
                  requestId: crypto.randomUUID(),
                  appId: app.id as PageAppId,
                  expectedRevision: app.revision,
                  title,
                });
              },
            }}
            hostActions={
              <>
                {app.sourceThreadId ? (
                  <PageChromeButton
                    icon={ChatBubbleIcon}
                    label={gt("Continue in chat")}
                    onClick={() => props.onContinueInChat(props.item)}
                  />
                ) : null}
                {actions}
              </>
            }
            dock={props.dock ?? null}
            menu={<SpaceTitleMenu readOnly={false} moreMenu={menuItems} onTrash={props.onTrash} />}
          />
        )}
      />
    </div>
  );
}

const STUB_COPY: Record<string, { title: string; body: string }> = {
  slides: {
    title: m(msg("Slides")),
    body: m(msg("Open the slides workspace from the Create menu or the New card on the All page.")),
  },
  sheet: {
    title: m(msg("Sheet")),
    body: m(msg("Create a spreadsheet from the Create menu or the New card on the All page.")),
  },
  site: {
    title: m(msg("Sites")),
    body: m(
      msg(
        "Pages you publish as a site from Share, at the top right of any page, are gathered here.",
      ),
    ),
  },
  board: {
    title: m(msg("Canvas")),
    body: m(msg("Open a canvas from the Create menu or the New card on the All page.")),
  },
  app: {
    title: m(msg("App page")),
    body: m(
      msg(
        "Generate a runnable app page from a page, or save a web page made in a chat as an app page.",
      ),
    ),
  },
  image: {
    title: m(msg("Images")),
    body: m(msg("Images you generate or upload in the image workspace are added to the Space.")),
  },
  template: {
    title: m(msg("Start from template")),
    body: m(
      msg(
        "Pick a template from Quick start on the home page, or from Start from template in the Create menu.",
      ),
    ),
  },
  plugin: {
    title: m(msg("Connect plugin")),
    body: m(
      msg("Plugins for connecting third-party knowledge bases and synced folders are on the way."),
    ),
  },
};

/** Informational empty/guidance view when an entry redirects rather than instantiating directly. */
export function SpaceComingSoon(props: {
  kind: string;
  /** The stored item, when one was opened (e.g. a 幻灯片 row created elsewhere). */
  item?: SpaceItem | null;
  action?: { label: string; onClick: () => void } | undefined;
}) {
  const copy = STUB_COPY[props.kind] ?? {
    title: spaceKindMeta(props.kind).label,
    body: m(msg("Go back to the Space home and start from the Create menu or a template.")),
  };
  const Icon = spaceKindMeta(props.kind).icon;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-space-coming-soon={props.kind}>
      {props.item ? <ViewerHeader item={props.item} /> : null}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
        <Icon aria-hidden className="size-5 text-muted-foreground" />
        <h1 className={PAGE_TITLE_CLASS_NAME}>{props.item?.title ?? copy.title}</h1>
        <p className="max-w-sm text-ui text-muted-foreground">{copy.body}</p>
        {props.action ? (
          <Button size="sm" variant="outline" onClick={props.action.onClick}>
            {props.action.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
