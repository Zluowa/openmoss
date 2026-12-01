// FILE: ThreadHoverCardContent.tsx
// Purpose: Rich hover-card body shown when hovering a sidebar thread/chat row —
//          the title with a relative time on the header line, then project,
//          source folder, git branch, worktree identity, pull request, and the chat's current
//          model rows when available, plus an excerpt of any unsent draft.
// Layer: Sidebar UI component
// Exports: ThreadHoverCardContent
// Why: Shared by both the pinned and the nested thread-row tooltips so the two
//      surfaces cannot drift apart.

import type { ModelSelection, OrchestrationThreadPullRequest, ThreadId } from "@moss/contracts";
import { useQuery } from "@tanstack/react-query";
import type { MouseEvent, ReactNode } from "react";

import { useThreadDraftPreviewText } from "~/composerDraftStore";
import { useThreadFastModeNotice } from "~/hooks/useThreadFastModeNotice";
import { GitBranchIcon, WorktreeIcon, FolderIcon } from "~/lib/icons";
import type { ProjectAppearance } from "~/lib/projectAppearance";
import { useTranslation } from "~/localization";
import type { providerModelsQueryOptions } from "~/lib/providerDiscoveryReactQuery";
import { resolveThreadModelSummary } from "~/lib/threadModelSummary";
import { cn } from "~/lib/utils";
import { resolveComposerEffortLabel } from "./chat/composerEffortLabel";
import { ProjectSidebarIcon } from "./ProjectSidebarIcon";
import { ProviderIcon } from "./ProviderIcon";
import { resolveRuntimeModelDescriptor } from "./chat/runtimeModelCapabilities";
import {
  PR_STATE_PRESENTATION_ICONS,
  prStateLabelText,
  resolvePrStatePresentation,
} from "./pullRequest/pullRequestStatePresentation";
import { FastModeBadgeIcon } from "./chat/FastModeBadgeIcon";
import { threadStatusLabelText, type ThreadStatusPill } from "./Sidebar.logic";
import { SidebarDraftGlyph, SidebarStatusTrailingGlyph } from "./SidebarStatusTrailingGlyph";
import {
  SIDEBAR_HOVER_CARD_CONTAINER_PADDING_CLASS_NAME,
  SIDEBAR_HOVER_CARD_ROW_CLASS_NAME,
} from "./sidebarHoverCardStyles";
import { useGT, T } from "gt-react";

export type ThreadHoverCardContentProps = {
  threadId: ThreadId;
  title: string;
  /** Pre-formatted relative time (e.g. "2h"); omitted when unavailable. */
  timeLabel: string | null;
  projectName: string | null;
  /** Project cwd, used to render the matching folder/favicon glyph. */
  projectCwd: string | null;
  projectAppearance: ProjectAppearance | null;
  /** Underlying project folder/repo name, shown for worktree-backed chats. */
  sourceProjectName: string | null;
  branch: string | null;
  /** Last path segment of the associated worktree path. */
  worktreeName: string | null;
  /** The same resolved PR shown on the thread row. */
  pullRequest?: OrchestrationThreadPullRequest | null | undefined;
  onOpenPullRequest?: ((event: MouseEvent<HTMLElement>, prUrl: string) => void) | undefined;
  /** Provider/model/effort currently selected for this chat. */
  model: ModelSelection | null;
  /** Observe the composer's account/workspace catalog without starting discovery on hover. */
  modelCatalogQueryOptions: ReturnType<typeof providerModelsQueryOptions>;
  /** Current live/actionable state, shown as text so compact row glyphs stay discoverable. */
  status: ThreadStatusPill | null;
};

// A chat title can hold a whole multi-paragraph prompt (a provider may name the
// thread after its first message). The card shows at most two lines of it, close to
// T3 Code's one-line title, so it stays a compact summary at the shared card width.
const TITLE_CLASS_NAME =
  "line-clamp-2 min-w-0 flex-1 whitespace-normal [overflow-wrap:anywhere] font-medium leading-tight text-foreground";
const META_ROW_CLASS_NAME = `${SIDEBAR_HOVER_CARD_ROW_CLASS_NAME} text-foreground/80`;
const META_ICON_CLASS_NAME = "size-4 shrink-0 text-muted-foreground/75";

function MetaRow({ icon, children }: { icon: ReactNode; children: string }) {
  return (
    <span className={META_ROW_CLASS_NAME}>
      {icon}
      <span className="min-w-0 truncate" data-translation-skip="true">
        {children}
      </span>
    </span>
  );
}

// Model row: provider glyph, model name, then the reasoning/effort label so the
// line reads like the composer's model trigger.
function ModelRow({
  threadId,
  modelSelection,
  catalogQueryOptions,
}: {
  threadId: ThreadId;
  modelSelection: ModelSelection;
  catalogQueryOptions: ThreadHoverCardContentProps["modelCatalogQueryOptions"];
}) {
  const gt = useGT();

  const { t } = useTranslation();
  const catalog = useQuery({
    ...catalogQueryOptions,
    enabled: false,
    // A hover must not carry another account/workspace's catalog across a key change.
    placeholderData: () => undefined,
  });
  const model = resolveThreadModelSummary(
    modelSelection,
    resolveRuntimeModelDescriptor({
      provider: modelSelection.provider,
      model: modelSelection.model,
      runtimeModels: catalog.data?.models,
    }),
  );
  const fastModeNotice = useThreadFastModeNotice(
    modelSelection.provider === "claudeAgent" ? threadId : null,
  );
  if (!model) return null;
  // Localized effort/thinking labels (Moss i18n) override the catalog's default label.
  const statusLabel = (() => {
    const status = model.traitStatus;
    if (status === null) {
      return null;
    }
    if (status.kind === "ultrathink") {
      return gt("Ultrathink");
    }
    if (status.kind === "thinking") {
      return t(status.enabled ? "chat.effort.thinkingOn" : "chat.effort.thinkingOff");
    }
    return resolveComposerEffortLabel({
      provider: model.provider,
      effort: status.effort,
      effortLevels: status.effortLevels,
      localized: {
        none: t("chat.effort.none"),
        minimal: t("chat.effort.minimal"),
        low: t("chat.effort.low"),
        medium: t("chat.effort.medium"),
        high: t("chat.effort.high"),
        extraHigh: t("chat.effort.extraHigh"),
        thinking: t("chat.effort.thinking"),
        ultra: t("chat.effort.ultra"),
      },
    });
  })();
  return (
    <span className={META_ROW_CLASS_NAME}>
      <ProviderIcon provider={model.provider} className={META_ICON_CLASS_NAME} />
      <span className="min-w-0 truncate">{model.modelLabel}</span>
      {model.fastMode ? (
        <FastModeBadgeIcon
          notice={fastModeNotice}
          className="size-4 shrink-0 text-muted-foreground/75"
        />
      ) : null}
      {statusLabel ? (
        <span className="shrink-0 text-muted-foreground/70">{statusLabel}</span>
      ) : null}
    </span>
  );
}

export function ThreadHoverCardContent({
  threadId,
  title,
  timeLabel,
  projectName,
  projectCwd,
  projectAppearance,
  sourceProjectName,
  branch,
  worktreeName,
  pullRequest,
  onOpenPullRequest,
  model,
  modelCatalogQueryOptions,
  status,
}: ThreadHoverCardContentProps) {
  const hasMeta =
    Boolean(projectName) ||
    Boolean(sourceProjectName) ||
    Boolean(branch) ||
    Boolean(worktreeName) ||
    Boolean(pullRequest) ||
    Boolean(model) ||
    Boolean(status);

  return (
    <div
      className={`flex w-full flex-col gap-0 ${SIDEBAR_HOVER_CARD_CONTAINER_PADDING_CLASS_NAME}`}
    >
      <div className={cn(SIDEBAR_HOVER_CARD_ROW_CLASS_NAME, "items-baseline")}>
        <span className={TITLE_CLASS_NAME} data-translation-skip="true">
          {title}
        </span>
        {timeLabel ? (
          <span className="shrink-0 text-ui-xs tabular-nums text-muted-foreground/55">
            {timeLabel}
          </span>
        ) : null}
      </div>
      {hasMeta ? (
        <div className="flex flex-col gap-0">
          {status ? (
            <MetaRow
              icon={
                <span aria-hidden="true" className="inline-flex size-4 items-center justify-center">
                  <SidebarStatusTrailingGlyph status={status} />
                </span>
              }
            >
              {threadStatusLabelText(status.label)}
            </MetaRow>
          ) : null}
          {projectName ? (
            <MetaRow
              icon={
                projectCwd ? (
                  <span className="relative inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground/75">
                    <ProjectSidebarIcon
                      cwd={projectCwd}
                      expanded={false}
                      appearance={projectAppearance}
                      glyphClassName="size-4"
                    />
                  </span>
                ) : (
                  <FolderIcon className={META_ICON_CLASS_NAME} aria-hidden />
                )
              }
            >
              {projectName}
            </MetaRow>
          ) : null}
          {sourceProjectName ? (
            <MetaRow icon={<FolderIcon className={META_ICON_CLASS_NAME} aria-hidden />}>
              {sourceProjectName}
            </MetaRow>
          ) : null}
          {branch ? (
            <MetaRow icon={<GitBranchIcon className={META_ICON_CLASS_NAME} aria-hidden />}>
              {branch}
            </MetaRow>
          ) : null}
          {worktreeName ? (
            <MetaRow icon={<WorktreeIcon className={META_ICON_CLASS_NAME} aria-hidden />}>
              {worktreeName}
            </MetaRow>
          ) : null}
          {pullRequest && onOpenPullRequest ? (
            <PullRequestRow pr={pullRequest} onOpen={onOpenPullRequest} />
          ) : null}
          {model ? (
            <ModelRow
              threadId={threadId}
              modelSelection={model}
              catalogQueryOptions={modelCatalogQueryOptions}
            />
          ) : null}
        </div>
      ) : null}
      <DraftPreviewRow threadId={threadId} />
    </div>
  );
}

// Unsent composer text, clamped so a long draft cannot stretch the card.
function DraftPreviewRow({ threadId }: { threadId: ThreadId }) {
  const previewText = useThreadDraftPreviewText(threadId);
  if (!previewText) return null;
  return (
    <div className={cn(SIDEBAR_HOVER_CARD_ROW_CLASS_NAME, "items-start text-muted-foreground")}>
      <span aria-hidden="true" className="inline-flex size-4 shrink-0 items-center justify-center">
        <SidebarDraftGlyph />
      </span>
      <span className="sr-only">
        <T>Unsent draft:</T>
      </span>
      <span className="line-clamp-3 min-w-0 whitespace-normal break-words leading-snug">
        {previewText}
      </span>
    </div>
  );
}

function PullRequestRow({
  pr,
  onOpen,
}: {
  pr: OrchestrationThreadPullRequest;
  onOpen: (event: MouseEvent<HTMLElement>, prUrl: string) => void;
}) {
  const presentation = resolvePrStatePresentation(pr);
  const PrIcon = PR_STATE_PRESENTATION_ICONS[presentation.iconKind];

  return (
    <a
      href={pr.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`#${pr.number} ${prStateLabelText(presentation.label)}: ${pr.title}`}
      className={`${META_ROW_CLASS_NAME} cursor-pointer outline-hidden hover:bg-[var(--color-background-button-secondary-hover)] focus-visible:ring-1 focus-visible:ring-ring`}
      onClick={(event) => onOpen(event, pr.url)}
      onAuxClick={(event) => {
        if (event.button === 1) onOpen(event, pr.url);
      }}
    >
      <PrIcon aria-hidden className={`size-4 shrink-0 ${presentation.colorClass}`} />
      <span className="min-w-0 truncate">
        <span className={presentation.colorClass}>#{pr.number}</span> {pr.title}
      </span>
    </a>
  );
}
