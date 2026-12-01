// FILE: WorkspaceFilePreviewHeader.tsx
// Purpose: Editor-style header for the shared workspace file preview — a path
//          breadcrumb (project › …dirs › file) on the left; on the right, the
//          upstream file panel's quiet row: an icon-only "Open in editor" split
//          button, the source/preview switch and one overflow menu. Shared by the
//          right-dock file/explorer panes and the editor center pane so every
//          surface reads identically. Under width pressure the breadcrumb
//          collapses whole middle directories behind a single "…" crumb
//          (never letter-shards like "S… › O…"), keeping the nearest parent
//          folders and the filename readable; only once every directory is
//          hidden does the filename itself truncate.
// Layer: Chat/editor file-preview UI
// Exports: WorkspaceFilePreviewHeader

import { Button } from "~/components/ui/button";
import { isWorkspaceRelativePathSafe, joinWorkspaceRelativePath } from "@moss/shared/path";
import { Fragment, useLayoutEffect, useRef, useState } from "react";

import { basenameOfPath } from "~/file-icons";
import { useCopyFileContentsToClipboard, useCopyPathToClipboard } from "~/hooks/useCopyToClipboard";
import type { ChatFileReference } from "~/lib/chatReferences";
import {
  ChevronRightIcon,
  CircleQuestionIcon,
  CodeIcon,
  CopyIcon,
  EllipsisIcon,
  EyeOpenIcon,
  GlobeIcon,
  MessageCircleIcon,
  PageTextIcon,
  PencilIcon,
  RefreshCwIcon,
} from "~/lib/icons";
import { StatusDot } from "~/components/ui/status-chip";
import { cn } from "~/lib/utils";
import { useTranslation } from "~/localization";
import { Menu, MenuItem, MenuTrigger } from "../ui/menu";
import { CHAT_SURFACE_HEADER_DIVIDER_CLASS_NAME, ChatHeaderIconButton } from "./chatHeaderControls";
import { ComposerPickerMenuPopup } from "./ComposerPickerMenuPopup";
import { OpenInPicker } from "./OpenInPicker";
import {
  calculateBreadcrumbLayout,
  type CollapsedBreadcrumbLayout,
} from "./workspaceFilePreviewBreadcrumb";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

interface WorkspaceFilePreviewHeaderProps {
  workspaceRoot: string | null;
  filePath: string;
  /** Markdown files get an inline Source/Preview segmented switcher. */
  isMarkdown: boolean;
  /** HTML uses the same Source/Preview control with its own view state. */
  isHtml?: boolean;
  /** True while the rendered preview is shown; false for the source view. */
  markdownPreviewEnabled: boolean;
  onMarkdownPreviewChange: (rendered: boolean) => void;
  /** Whole-file chat actions, surfaced in the overflow menu when wired. */
  onReferenceInChat?: ((reference: ChatFileReference) => void) | undefined;
  onAskWhyInChat?: ((reference: ChatFileReference) => void) | undefined;
  /**
   * Text contents of the previewed file, enabling the overflow menu's
   * "Copy contents" action. Null when no text is loaded (binary previews,
   * pending/failed reads).
   */
  contentsForCopy?: string | null;
  /** Shown when the preview only holds a partial read of a large file. */
  truncated?: boolean;
  onEditFile?: (() => void) | undefined;
  /** Marks the currently open source buffer as different from its saved version. */
  dirty?: boolean;
  saveState?: string | undefined;
  onSave?: (() => void) | undefined;
  /** Short reason the current source cannot be edited safely. */
  readOnlyReason?: string | null;
  /** Re-fetches the current file without discarding a dirty edit buffer. */
  onReload?: (() => void) | undefined;
  reloading?: boolean;
  /**
   * Shows the page rendered in the browser panel. Where it is set, a page's rendered view
   * lives there, so the header offers this in place of the source/preview switch.
   */
  onOpenInBrowser?: (() => void) | undefined;
}

// Source (raw file, where selecting text yields a precise line/column chat
// reference) vs. Preview (rendered markdown, read-only — browse + task lists).
// Ordered Source-first so the interactive mode reads as the primary surface.
// Icon-only by design: the title tooltip + sr-only text carry the labels.
const MARKDOWN_VIEW_SEGMENTS = [
  {
    rendered: false,
    label: m(msg("Source")),
    title: m(msg("Source view — select text to reference exact lines in chat")),
    htmlLabel: m(msg("HTML source")),
    htmlTitle: m(msg("View HTML source")),
    Icon: CodeIcon,
  },
  {
    rendered: true,
    label: m(msg("Preview")),
    title: m(msg("Rendered preview — browse and toggle task lists")),
    htmlLabel: m(msg("HTML preview")),
    htmlTitle: m(msg("Render HTML document")),
    Icon: EyeOpenIcon,
  },
] as const;

const MENU_ICON_CLASS_NAME = "size-4 shrink-0 text-muted-foreground";

interface BreadcrumbSegment {
  name: string;
  key: string;
}

// Reserved room for the unsaved-changes dot after the filename (size-1.5 dot
// + ml-1.5 gap), plus a small epsilon absorbing fractional-width rounding.
const DIRTY_DOT_RESERVE_PX = 12;
const MEASURE_EPSILON_PX = 1;

/**
 * Breadcrumb that collapses whole middle directories behind a single "…"
 * crumb when the row runs out of room, instead of letting every crumb
 * truncate into unreadable letter-shards. A hidden mirror of the full path
 * is measured (ResizeObserver keeps it honest across pane resizes and late
 * font loads) to decide how many trailing directories still fit next to the
 * filename; the filename itself only truncates once no directory fits.
 */
function CollapsingPathBreadcrumb(props: {
  prefixSegments: BreadcrumbSegment[];
  fileSegment: string;
  filePath: string;
  dirty: boolean;
}) {
  const gt = useGT();

  const { prefixSegments, fileSegment, filePath, dirty } = props;
  const navRef = useRef<HTMLElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLSpanElement>(null);
  const [collapsedLayout, setCollapsedLayout] = useState<CollapsedBreadcrumbLayout | null>(null);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const measure = measureRef.current;
    const file = fileRef.current;
    if (!nav || !measure || !file) {
      return;
    }

    const compute = () => {
      const crumbWidths = Array.from(
        measure.querySelectorAll<HTMLElement>('[data-measure="crumb"]'),
        (crumb) => crumb.getBoundingClientRect().width,
      );
      const ellipsisWidth =
        measure.querySelector<HTMLElement>('[data-measure="ellipsis"]')?.getBoundingClientRect()
          .width ?? 0;
      const nextLayout = calculateBreadcrumbLayout({
        containerWidth: nav.clientWidth,
        renderedFileWidth: file.getBoundingClientRect().width,
        prefixWidths: crumbWidths,
        ellipsisWidth,
        trailingReserveWidth: (dirty ? DIRTY_DOT_RESERVE_PX : 0) + MEASURE_EPSILON_PX,
      });
      // Keep the previous state object when nothing changed so resize frames
      // that land on the same layout skip the re-render entirely.
      setCollapsedLayout((current) => {
        if (current === nextLayout) return current;
        if (current === null || nextLayout === null) return nextLayout;
        return current.visibleTail === nextLayout.visibleTail &&
          current.showEllipsis === nextLayout.showEllipsis
          ? current
          : nextLayout;
      });
    };

    compute();
    // Observing the hidden mirror too re-measures when its natural width
    // changes without a pane resize (late-loading fonts, new file path).
    const observer = new ResizeObserver(compute);
    observer.observe(nav);
    observer.observe(measure);
    observer.observe(file);
    return () => observer.disconnect();
  }, [filePath, prefixSegments.length, dirty]);

  const visiblePrefix =
    collapsedLayout === null
      ? prefixSegments
      : prefixSegments.slice(prefixSegments.length - collapsedLayout.visibleTail);
  const showEllipsisCrumb =
    collapsedLayout !== null &&
    collapsedLayout.showEllipsis &&
    visiblePrefix.length < prefixSegments.length;

  const crumbChevron = (
    <ChevronRightIcon
      aria-hidden="true"
      className="mx-0.5 size-3 shrink-0 text-muted-foreground/40"
    />
  );

  return (
    <nav
      ref={navRef}
      aria-label={gt("File path")}
      className="relative flex min-w-0 flex-1 items-center overflow-hidden text-ui leading-none"
    >
      {/* Hidden mirror of the full breadcrumb at natural width, measured to
          decide how many directories fit. Absolutely positioned so it never
          affects layout; invisible so it never paints. */}
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none invisible absolute top-0 left-0 flex items-center whitespace-nowrap"
      >
        <span data-measure="ellipsis" className="flex items-center">
          <span>…</span>
          {crumbChevron}
        </span>
        {prefixSegments.map((segment) => (
          <span key={segment.key} data-measure="crumb" className="flex items-center">
            <span>{segment.name}</span>
            {crumbChevron}
          </span>
        ))}
      </div>

      {showEllipsisCrumb ? (
        <span className="flex shrink-0 items-center" title={filePath}>
          <span className="text-muted-foreground/80">…</span>
          {crumbChevron}
        </span>
      ) : null}
      {visiblePrefix.map((segment) => (
        <Fragment key={segment.key}>
          <span className="shrink-0 whitespace-nowrap text-muted-foreground/80">
            {segment.name}
          </span>
          {crumbChevron}
        </Fragment>
      ))}
      <span
        ref={fileRef}
        className="min-w-0 shrink truncate font-medium text-foreground"
        title={filePath}
      >
        {fileSegment}
      </span>
      {dirty ? (
        <StatusDot
          className="ml-1.5 bg-foreground/75"
          role="status"
          aria-label={gt("Unsaved changes")}
          title={gt("Unsaved changes")}
        />
      ) : null}
    </nav>
  );
}

export const WorkspaceFilePreviewHeader = function WorkspaceFilePreviewHeader(
  props: WorkspaceFilePreviewHeaderProps,
) {
  const gt = useGT();

  const { filePath, workspaceRoot } = props;
  const { t } = useTranslation();

  // Out-of-workspace previews (e.g. a session's scratch directory under the
  // OS temp dir) arrive as absolute paths; everything in-workspace is relative.
  const fileIsOutsideWorkspace = !isWorkspaceRelativePathSafe(filePath);

  // Breadcrumb segments: project folder name, then each path part. Splitting
  // here (vs. rendering the raw string) lets middle directories collapse
  // behind a "…" crumb under width pressure while the filename stays pinned.
  // Absolute paths drop the project prefix — they live outside the workspace.
  const projectName =
    fileIsOutsideWorkspace || !workspaceRoot ? null : basenameOfPath(workspaceRoot);
  const relativeSegments = filePath
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment.length > 0);
  const segments = projectName ? [projectName, ...relativeSegments] : relativeSegments;
  // Key each crumb by its cumulative path so repeated folder names (e.g. two
  // `src` dirs at different depths) still get stable, unique React keys.
  const prefixSegments = segments.slice(0, -1).map((name, index) => ({
    name,
    key: segments.slice(0, index + 1).join("/"),
  }));
  const fileSegment = segments.at(-1) ?? filePath;

  const { onReferenceInChat, onAskWhyInChat, contentsForCopy } = props;
  const referenceWholeFile = () => {
    onReferenceInChat?.({ path: filePath });
  };
  const askWhyWholeFile = () => {
    onAskWhyInChat?.({ path: filePath });
  };
  const copyFileContents = useCopyFileContentsToClipboard();
  const copyPathToClipboard = useCopyPathToClipboard();

  const canCopyContents = contentsForCopy != null;
  const openInTarget =
    fileIsOutsideWorkspace || !workspaceRoot
      ? filePath
      : joinWorkspaceRelativePath(workspaceRoot, filePath);

  return (
    <div
      className={cn(
        "@container/header-actions flex h-10 w-full shrink-0 items-center gap-2 px-3",
        CHAT_SURFACE_HEADER_DIVIDER_CLASS_NAME,
      )}
    >
      <CollapsingPathBreadcrumb
        prefixSegments={prefixSegments}
        fileSegment={fileSegment}
        filePath={filePath}
        dirty={props.dirty ?? false}
      />

      {props.truncated ? (
        <span className="hidden shrink-0 text-ui-xs text-muted-foreground/70 @sm/header-actions:inline">
          <T>Shown partially</T>
        </span>
      ) : props.readOnlyReason ? (
        <span
          className="hidden max-w-32 shrink-0 truncate text-ui-xs text-muted-foreground/70 @sm/header-actions:inline"
          title={props.readOnlyReason}
        >
          <T>Read-only</T>
        </span>
      ) : null}

      {/* One save state at a time (WALK-1 R-6): "Saved" alone when saved; while there are unsaved
          changes the dot and the Save button say it. */}
      {props.saveState && props.saveState !== "Unsaved changes" ? (
        <span role="status" className="shrink-0 text-ui-sm text-muted-foreground">
          {props.saveState}
        </span>
      ) : null}
      {/* One quiet row, as in the upstream file panel: open in an editor, the
          source/preview switch, and everything else behind "More actions". */}
      <div className="flex shrink-0 items-center gap-1">
        {props.onSave && (props.dirty || props.saveState === "Save failed") ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onClick={props.onSave}
            disabled={!props.dirty || props.saveState === "Saving..."}
          >
            <T>Save</T>
          </Button>
        ) : null}
        <OpenInPicker openInTarget={openInTarget} labelMode="icon" />
        {props.onOpenInBrowser ? (
          <ChatHeaderIconButton
            label={t("browser.file.openInBrowser")}
            tone="plain"
            data-file-open-in-browser=""
            onClick={props.onOpenInBrowser}
          >
            <GlobeIcon aria-hidden="true" className="size-4" />
          </ChatHeaderIconButton>
        ) : null}
        {props.isMarkdown || (props.isHtml && !props.onOpenInBrowser) ? (
          <div
            role="radiogroup"
            aria-label={props.isHtml ? gt("HTML view") : gt("Markdown view")}
            className="flex h-7 shrink-0 items-center rounded-control bg-[var(--color-background-elevated-secondary)] p-0.5"
          >
            {MARKDOWN_VIEW_SEGMENTS.map((segment) => {
              const selected = segment.rendered === props.markdownPreviewEnabled;
              return (
                <button
                  key={segment.label}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={props.isHtml ? segment.htmlTitle : segment.title}
                  className={cn(
                    "flex h-6 w-7 cursor-interaction items-center justify-center rounded-control transition-colors",
                    selected
                      ? "bg-[var(--color-background-button-secondary)] text-[var(--color-text-foreground)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => props.onMarkdownPreviewChange(segment.rendered)}
                >
                  <segment.Icon className="size-4 shrink-0" />
                  <span className="sr-only">
                    {props.isHtml ? segment.htmlLabel : segment.label}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <Menu>
          <MenuTrigger
            render={
              <ChatHeaderIconButton
                label={gt("More actions")}
                tone="plain"
                className={props.reloading ? "[&_svg]:animate-pulse" : undefined}
              />
            }
          >
            <EllipsisIcon aria-hidden="true" className="size-4" />
          </MenuTrigger>
          <ComposerPickerMenuPopup align="end" side="bottom" className="w-52 min-w-52">
            {props.onEditFile ? (
              <MenuItem onClick={props.onEditFile}>
                <PencilIcon className={MENU_ICON_CLASS_NAME} />
                <span>
                  <T>Edit file</T>
                </span>
              </MenuItem>
            ) : null}
            {props.onReload ? (
              <MenuItem onClick={props.onReload}>
                <RefreshCwIcon className={MENU_ICON_CLASS_NAME} />
                <span>
                  <T>Reload file from disk</T>
                </span>
              </MenuItem>
            ) : null}
            <MenuItem onClick={() => copyPathToClipboard(openInTarget)}>
              <CopyIcon className={MENU_ICON_CLASS_NAME} />
              <span>
                <T>Copy path</T>
              </span>
            </MenuItem>
            {canCopyContents ? (
              <MenuItem
                onClick={() =>
                  copyFileContents(contentsForCopy ?? "", fileSegment, {
                    partial: props.truncated ?? false,
                  })
                }
              >
                <PageTextIcon className={MENU_ICON_CLASS_NAME} />
                <span>
                  <T>Copy contents</T>
                </span>
              </MenuItem>
            ) : null}
            {onReferenceInChat ? (
              <MenuItem onClick={referenceWholeFile}>
                <MessageCircleIcon className={MENU_ICON_CLASS_NAME} />
                <span>
                  <T>Reference in chat</T>
                </span>
              </MenuItem>
            ) : null}
            {onAskWhyInChat ? (
              <MenuItem onClick={askWhyWholeFile}>
                <CircleQuestionIcon className={MENU_ICON_CLASS_NAME} />
                <span>
                  <T>Ask why this changed</T>
                </span>
              </MenuItem>
            ) : null}
          </ComposerPickerMenuPopup>
        </Menu>
      </div>
    </div>
  );
};
