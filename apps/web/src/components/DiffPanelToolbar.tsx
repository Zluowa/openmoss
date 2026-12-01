// FILE: DiffPanelToolbar.tsx
// Purpose: Unified review toolbar for the diff panel — scope picker, stats, file jump,
//          view options, git actions, and turn selection. Picker chrome matches the
//          Environment panel (EnvironmentRow triggers + ComposerPickerMenuPopup menus).
// Layer: Diff panel UI

import type { FileDiffMetadata } from "@pierre/diffs/react";
import type { ThreadId, TurnId } from "@moss/contracts";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import GitActionsControl from "~/components/GitActionsControl";
import {
  ChangesIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  Columns2Icon,
  CopyIcon,
  DiffIcon,
  EllipsisIcon,
  FolderIcon,
  FoldersIcon,
  GitBranchIcon,
  GitCommitIcon,
  ListChecksIcon,
  PlusMinusIcon,
  RefreshCwIcon,
  Rows3Icon,
  XIcon,
} from "~/lib/icons";
import { cn } from "~/lib/utils";
import { ELEVATED_HOVER_SURFACE_RAISED_TEXT_CLASS_NAME } from "~/surfaceStyles";
import type { TimestampFormat } from "~/appSettings";
import type { TurnDiffSummary } from "~/types";
import type { RepoDiffScope } from "~/repoDiffScopeStore";
import { REPO_DIFF_SCOPE_LABELS } from "~/repoDiffScopeStore";
import { formatShortTimestamp } from "~/timestampFormat";
import {
  DIFF_PANEL_PICKER_SCOPE_OPTIONS,
  isDiffPanelRepoScopeOption,
  resolveDiffPanelPickerLabel,
  resolveDiffPanelScopePickerValue,
  type DiffPanelRepoScopeOption,
  type DiffPanelTurnScopeIntent,
  type DiffPanelViewSource,
} from "./DiffPanel.logic";
import {
  DiffPanelChangeNavigationButtons,
  type DiffPanelChangeNavigation,
} from "./DiffPanelChangeNavigation";
import { DiffPanelCompareRefMenuSection } from "./DiffPanelCompareRefMenuSection";
import { DiffPanelFileJumpMenu } from "./DiffPanelFileJumpMenu";
import { ComposerPickerMenuPopup } from "./chat/ComposerPickerMenuPopup";
import { EnvironmentRowBody, EnvironmentRowChevron } from "./chat/environment/EnvironmentRow";
import type { DiffRenderMode } from "./chat/chatHeaderControls";
import { DiffStat } from "./chat/DiffStatLabel";
import {
  BUTTON_GROUP_ACTIVE_CLASS_NAME,
  BUTTON_GROUP_SURFACE_CLASS_NAME,
  ButtonGroup,
  TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME,
} from "./ui/button-group";
import { IconButton } from "./ui/icon-button";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "./ui/menu";
import { useGT, T, Var, msg } from "gt-react";
import { m } from "~/i18n/catalog";
const DIFF_PANEL_PICKER_ICON_CLASS_NAME = "size-4 shrink-0 text-[var(--color-text-foreground)]";

/** Tighter than EnvironmentRow — dock header has no 16px icon gutter column. */
const DIFF_PANEL_PICKER_TRIGGER_CLASS_NAME = cn(
  "flex h-8 min-w-0 max-w-[min(38%,11rem)] cursor-interaction items-center gap-1.5 py-1 pl-2.5 pr-2.5 text-left",
  "text-ui font-normal text-[var(--color-text-foreground)]",
  "outline-none transition-colors",
  BUTTON_GROUP_SURFACE_CLASS_NAME,
  "hover:bg-[var(--color-background-button-secondary-hover)] focus-visible:bg-[var(--color-background-button-secondary-hover)]",
);

const DIFF_PANEL_MENU_ICON_CLASS_NAME = "size-4 shrink-0 text-muted-foreground";
const INITIAL_VISIBLE_TURN_COUNT = 5;
// Below this toolbar width (a split pane's panel, a narrow dock) the full row of tools no
// longer fits beside the source picker: change navigation, the file tree, and the turn
// picker move into the ··· menu, and the file jump and git actions (also reachable from
// the file tree and the chat's own header) step aside, so nothing overlaps.
export const DIFF_TOOLBAR_COMPACT_WIDTH_PX = 30 * 16;
const TURN_SHOW_MORE_INCREMENT = 20;

/** The panel's close action, as its own capsule; shared by the toolbar and the bare file view. */
export function DiffPanelCloseButton({ onClose }: { onClose: () => void }) {
  const gt = useGT();

  return (
    <ButtonGroup label={gt("Panel")}>
      <IconButton
        variant="ghost"
        size="icon-xs"
        shape="capsule"
        className={TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME}
        label={gt("Close file view")}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        <XIcon className="size-4" />
      </IconButton>
    </ButtonGroup>
  );
}

interface DiffPanelToolbarProps {
  activeCwd: string | null;
  activeThreadId: ThreadId | null;
  viewSource: DiffPanelViewSource;
  turnScopeIntent: DiffPanelTurnScopeIntent;
  scopeFileCounts: Partial<Record<RepoDiffScope, number>>;
  activeStats: { additions: number; deletions: number } | null;
  orderedTurnDiffSummaries: ReadonlyArray<TurnDiffSummary>;
  inferredCheckpointTurnCountByTurnId: Record<string, number>;
  selectedTurnId: TurnId | null;
  timestampFormat: TimestampFormat;
  renderableFiles: ReadonlyArray<FileDiffMetadata>;
  selectedFilePath: string | null;
  fileTreeOpen: boolean;
  resolvedTheme: "light" | "dark";
  diffRenderMode: DiffRenderMode;
  diffWordWrap: boolean;
  diffIgnoreWhitespace: boolean;
  diffCopyText: string | null;
  isDiffCopied: boolean;
  diffCopyLabel: string;
  reloading: boolean;
  allFilesCollapsed: boolean;
  changeMarkersEnabled: boolean;
  changeNavigation: DiffPanelChangeNavigation;
  onChangeMarkersEnabledChange: (enabled: boolean) => void;
  compareRef: string | null;
  onSelectRepoScope: (scope: DiffPanelRepoScopeOption) => void;
  onSelectCompareRef: (ref: string) => void;
  onSelectAllTurns: () => void;
  onSelectLastTurn: () => void;
  onSelectTurn: (turnId: TurnId | null) => void;
  onSelectFile: (filePath: string) => void;
  onToggleFileTree: () => void;
  onDiffRenderModeChange: (mode: DiffRenderMode) => void;
  onDiffWordWrapChange: (enabled: boolean) => void;
  onDiffIgnoreWhitespaceChange: (enabled: boolean) => void;
  onCopyDiff: () => void;
  onReload: () => void;
  onToggleCollapseAll: () => void;
  scopePickerOpen?: boolean;
  onScopePickerOpenChange?: (open: boolean) => void;
  onClosePanel?: () => void;
}

function ScopeCountBadge(props: { count: number | undefined }) {
  if (typeof props.count !== "number" || props.count <= 0) {
    return null;
  }
  return (
    <span className="rounded-full bg-muted px-1.5 text-ui-xs font-medium text-muted-foreground tabular-nums">
      {props.count}
    </span>
  );
}

function resolveScopeMenuIcon(scope: DiffPanelRepoScopeOption | "lastTurn") {
  switch (scope) {
    case "unstaged":
      return <ChangesIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />;
    case "staged":
      return <ListChecksIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />;
    case "branch":
      return <GitBranchIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />;
    case "lastTurn":
      return (
        <span className="inline-flex size-4 shrink-0 items-center justify-center text-muted-foreground">
          <PlusMinusIcon className="size-4" />
        </span>
      );
    default:
      return <DiffIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />;
  }
}

function resolveTurnNumber(
  summary: TurnDiffSummary,
  inferredCheckpointTurnCountByTurnId: Record<string, number>,
): string {
  return String(
    summary.checkpointTurnCount ?? inferredCheckpointTurnCountByTurnId[summary.turnId] ?? "?",
  );
}

export const DiffPanelToolbar = function DiffPanelToolbar(props: DiffPanelToolbarProps) {
  const gt = useGT();

  const [visibleTurnCount, setVisibleTurnCount] = useState(INITIAL_VISIBLE_TURN_COUNT);
  const rootRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // Measured before paint, so a narrow panel never shows its crowded full row first.
  useLayoutEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const measure = () => {
      const width = element.getBoundingClientRect().width;
      // Zero while hidden (a kept-alive pane): keep the last layout until it has a size.
      if (width > 0) setCompact(width < DIFF_TOOLBAR_COMPACT_WIDTH_PX);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scopePickerLabel = resolveDiffPanelPickerLabel(
    props.viewSource,
    props.turnScopeIntent,
    props.compareRef,
  );

  let scopePickerIcon: ReactNode;
  if (props.viewSource.kind === "turn") {
    scopePickerIcon = <PlusMinusIcon className="size-4 text-[var(--color-text-foreground)]" />;
  } else {
    scopePickerIcon = <ChangesIcon className={DIFF_PANEL_PICKER_ICON_CLASS_NAME} />;
  }

  const scopePickerCount =
    props.viewSource.kind === "repo" ? props.scopeFileCounts[props.viewSource.scope] : undefined;

  const scopePickerDescription = [
    scopePickerLabel,
    scopePickerCount ? `${scopePickerCount} files` : null,
    props.activeStats ? `+${props.activeStats.additions} -${props.activeStats.deletions}` : null,
  ]
    .filter(Boolean)
    .join(", ");

  const selectedTurnSummary = props.selectedTurnId
    ? props.orderedTurnDiffSummaries.find((summary) => summary.turnId === props.selectedTurnId)
    : undefined;
  const turnsMenuLabel =
    props.viewSource.kind === "turn" && props.selectedTurnId === null
      ? m(msg("All turns"))
      : props.viewSource.kind === "turn" && props.selectedTurnId
        ? `Turn ${
            selectedTurnSummary
              ? resolveTurnNumber(selectedTurnSummary, props.inferredCheckpointTurnCountByTurnId)
              : (props.inferredCheckpointTurnCountByTurnId[props.selectedTurnId] ?? "?")
          }`
        : m(msg("Turns"));

  const latestTurnId = props.orderedTurnDiffSummaries[0]?.turnId ?? null;
  const scopePickerValue = resolveDiffPanelScopePickerValue({
    viewSource: props.viewSource,
    latestTurnId,
    turnScopeIntent: props.turnScopeIntent,
    compareRef: props.compareRef,
  });
  const selectedTurnIndex = props.selectedTurnId
    ? props.orderedTurnDiffSummaries.findIndex((summary) => summary.turnId === props.selectedTurnId)
    : -1;
  const effectiveVisibleTurnCount = Math.max(
    visibleTurnCount,
    selectedTurnIndex >= 0 ? selectedTurnIndex + 1 : 0,
  );
  const visibleTurnSummaries = props.orderedTurnDiffSummaries.slice(0, effectiveVisibleTurnCount);
  const hiddenTurnCount = Math.max(
    0,
    props.orderedTurnDiffSummaries.length - visibleTurnSummaries.length,
  );
  const nextVisibleTurnCount = Math.min(
    props.orderedTurnDiffSummaries.length,
    effectiveVisibleTurnCount + TURN_SHOW_MORE_INCREMENT,
  );

  const turnsMenuContent = (
    <MenuGroup>
      <MenuGroupLabel>
        <T>Turns</T>
      </MenuGroupLabel>
      <MenuRadioGroup
        value={props.selectedTurnId ?? "all-turns"}
        onValueChange={(value) => {
          if (value === "all-turns") {
            props.onSelectTurn(null);
            return;
          }
          props.onSelectTurn(value as TurnId);
        }}
      >
        <MenuRadioItem value="all-turns">
          <GitCommitIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
          <span className="min-w-0 flex-1 truncate">
            <T>All turns</T>
          </span>
        </MenuRadioItem>
        {visibleTurnSummaries.map((summary) => (
          <MenuRadioItem key={summary.turnId} value={summary.turnId}>
            <PlusMinusIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              <T>Turn</T> {resolveTurnNumber(summary, props.inferredCheckpointTurnCountByTurnId)}
            </span>
            <span className="shrink-0 text-ui-xs text-muted-foreground tabular-nums">
              {formatShortTimestamp(summary.completedAt, props.timestampFormat)}
            </span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
      {hiddenTurnCount > 0 ? (
        <button
          type="button"
          className={cn(
            "mx-1 mt-1 flex h-8 w-[calc(100%-0.5rem)] cursor-interaction items-center justify-center rounded-control px-2 text-ui-sm",
            "text-muted-foreground",
            ELEVATED_HOVER_SURFACE_RAISED_TEXT_CLASS_NAME,
          )}
          onClick={() => setVisibleTurnCount(nextVisibleTurnCount)}
        >
          <T>
            Show <Var>{Math.min(TURN_SHOW_MORE_INCREMENT, hiddenTurnCount)}</Var> more
          </T>
        </button>
      ) : null}
    </MenuGroup>
  );

  return (
    <div
      ref={rootRef}
      data-diff-toolbar={compact ? "compact" : "full"}
      className="flex h-full w-full min-w-0 items-center gap-2 [-webkit-app-region:no-drag]"
    >
      <Menu
        {...(props.scopePickerOpen !== undefined ? { open: props.scopePickerOpen } : {})}
        onOpenChange={props.onScopePickerOpenChange}
      >
        <MenuTrigger
          render={
            <button
              type="button"
              className={cn(
                DIFF_PANEL_PICKER_TRIGGER_CLASS_NAME,
                "max-w-[min(70%,18rem)] overflow-hidden",
              )}
              aria-label={gt("Choose diff source")}
              aria-description={scopePickerDescription}
              title={scopePickerDescription}
            />
          }
        >
          <EnvironmentRowBody
            compact
            icon={scopePickerIcon}
            label={<span className="truncate">{scopePickerLabel}</span>}
            trailing={
              <>
                <ScopeCountBadge count={scopePickerCount} />
                {props.activeStats ? (
                  <DiffStat
                    additions={props.activeStats.additions}
                    deletions={props.activeStats.deletions}
                    className="shrink-0 text-ui-sm font-medium"
                  />
                ) : null}
                <EnvironmentRowChevron />
              </>
            }
          />
        </MenuTrigger>
        <ComposerPickerMenuPopup
          align="start"
          side="bottom"
          sideOffset={6}
          className="w-56 min-w-56"
        >
          <MenuGroup>
            <MenuGroupLabel>
              <T>Diff source</T>
            </MenuGroupLabel>
            <MenuRadioGroup
              value={scopePickerValue ?? ""}
              onValueChange={(value) => {
                if (value === "allTurns") {
                  props.onSelectAllTurns();
                  return;
                }
                if (value === "lastTurn") {
                  props.onSelectLastTurn();
                  return;
                }
                if (isDiffPanelRepoScopeOption(value)) {
                  props.onSelectRepoScope(value);
                }
              }}
            >
              {DIFF_PANEL_PICKER_SCOPE_OPTIONS.map((scope) => (
                <MenuRadioItem key={scope} value={scope}>
                  {resolveScopeMenuIcon(scope)}
                  <span className="min-w-0 flex-1 truncate">{REPO_DIFF_SCOPE_LABELS[scope]}</span>
                  <ScopeCountBadge count={props.scopeFileCounts[scope]} />
                </MenuRadioItem>
              ))}
              <MenuRadioItem value="allTurns">
                <GitCommitIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                <span className="min-w-0 flex-1 truncate">
                  <T>All turns</T>
                </span>
              </MenuRadioItem>
              <MenuRadioItem value="lastTurn">
                {resolveScopeMenuIcon("lastTurn")}
                <span className="min-w-0 flex-1 truncate">
                  <T>Last turn</T>
                </span>
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuGroup>
          <DiffPanelCompareRefMenuSection
            cwd={props.activeCwd}
            open={props.scopePickerOpen ?? false}
            compareRef={props.compareRef}
            scopeIsRef={props.viewSource.kind === "repo" && props.viewSource.scope === "ref"}
            iconClassName={DIFF_PANEL_MENU_ICON_CLASS_NAME}
            onSelectCompareRef={props.onSelectCompareRef}
          />
        </ComposerPickerMenuPopup>
      </Menu>

      {/* Keep actions visible and leave an icon-sized source picker when the dock is narrow. */}
      <div className="ml-auto flex min-w-0 max-w-[calc(100%-2.5rem)] shrink-0 items-center gap-1.5">
        <ButtonGroup label={gt("Diff tools")}>
          <IconButton
            variant="ghost"
            size="icon-xs"
            className={TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME}
            label={gt("Reload diff")}
            title={gt("Reload diff")}
            onClick={props.onReload}
          >
            <RefreshCwIcon className={cn("size-4", props.reloading && "animate-spin")} />
          </IconButton>

          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  className={TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME}
                  label={gt("Diff view options")}
                  title={gt("Diff view options")}
                >
                  <EllipsisIcon className="size-4" />
                </IconButton>
              }
            />
            <ComposerPickerMenuPopup
              align="end"
              side="bottom"
              sideOffset={6}
              className="w-60 min-w-60"
            >
              {compact ? (
                <>
                  <MenuGroup>
                    <MenuItem
                      disabled={!props.changeNavigation.canGoToPrevious}
                      onClick={props.changeNavigation.onGoToPrevious}
                    >
                      <ChevronUpIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                      <span>
                        <T>Previous change</T>
                      </span>
                    </MenuItem>
                    <MenuItem
                      disabled={!props.changeNavigation.canGoToNext}
                      onClick={props.changeNavigation.onGoToNext}
                    >
                      <ChevronDownIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                      <span>
                        <T>Next change</T>
                      </span>
                    </MenuItem>
                    <MenuCheckboxItem
                      checked={props.fileTreeOpen}
                      variant="switch"
                      onCheckedChange={() => {
                        props.onToggleFileTree();
                      }}
                    >
                      <T>Show file tree</T>
                    </MenuCheckboxItem>
                    <MenuSub>
                      <MenuSubTrigger>
                        <PlusMinusIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                        <span className="min-w-0 flex-1 truncate">{turnsMenuLabel}</span>
                      </MenuSubTrigger>
                      <MenuSubPopup surface="composer" className="w-60 min-w-60">
                        {turnsMenuContent}
                      </MenuSubPopup>
                    </MenuSub>
                  </MenuGroup>
                  <MenuSeparator />
                </>
              ) : null}
              <MenuGroup>
                <MenuGroupLabel>
                  <T>View</T>
                </MenuGroupLabel>
                <MenuRadioGroup
                  value={props.diffRenderMode}
                  onValueChange={(value) => {
                    if (value === "stacked" || value === "split") {
                      props.onDiffRenderModeChange(value);
                    }
                  }}
                >
                  <MenuRadioItem value="stacked">
                    <Rows3Icon className={DIFF_PANEL_PICKER_ICON_CLASS_NAME} />
                    <span>
                      <T>Stacked</T>
                    </span>
                  </MenuRadioItem>
                  <MenuRadioItem value="split">
                    <Columns2Icon className={DIFF_PANEL_PICKER_ICON_CLASS_NAME} />
                    <span>
                      <T>Split</T>
                    </span>
                  </MenuRadioItem>
                </MenuRadioGroup>
                <MenuCheckboxItem
                  checked={props.diffIgnoreWhitespace}
                  variant="switch"
                  onCheckedChange={(checked) => {
                    props.onDiffIgnoreWhitespaceChange(checked === true);
                  }}
                >
                  <T>Ignore whitespace-only changes</T>
                </MenuCheckboxItem>
                <MenuCheckboxItem
                  checked={props.diffWordWrap}
                  variant="switch"
                  onCheckedChange={(checked) => {
                    props.onDiffWordWrapChange(checked === true);
                  }}
                >
                  <T>Wrap long lines</T>
                </MenuCheckboxItem>
                <MenuCheckboxItem
                  checked={props.changeMarkersEnabled}
                  variant="switch"
                  onCheckedChange={(checked) => {
                    props.onChangeMarkersEnabledChange(checked === true);
                  }}
                >
                  <T>Change markers</T>
                </MenuCheckboxItem>
                {props.diffCopyText ? (
                  <MenuItem
                    onClick={() => {
                      props.onCopyDiff();
                    }}
                  >
                    <CopyIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                    <span>{props.diffCopyLabel}</span>
                  </MenuItem>
                ) : null}
                {props.renderableFiles.length > 0 ? (
                  <MenuItem
                    onClick={() => {
                      props.onToggleCollapseAll();
                    }}
                  >
                    <FolderIcon className={DIFF_PANEL_MENU_ICON_CLASS_NAME} />
                    <span>
                      {props.allFilesCollapsed ? gt("Expand all files") : gt("Collapse all files")}
                    </span>
                  </MenuItem>
                ) : null}
              </MenuGroup>
            </ComposerPickerMenuPopup>
          </Menu>

          {compact ? null : (
            <>
              <DiffPanelChangeNavigationButtons
                navigation={props.changeNavigation}
                className={TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME}
              />

              <DiffPanelFileJumpMenu
                renderableFiles={props.renderableFiles}
                selectedFilePath={props.selectedFilePath}
                resolvedTheme={props.resolvedTheme}
                onSelectFile={props.onSelectFile}
              />
            </>
          )}

          {compact ? null : (
            <IconButton
              variant="ghost"
              size="icon-xs"
              className={cn(
                TOOLBAR_ICON_BUTTON_TONE_CLASS_NAME,
                props.fileTreeOpen && BUTTON_GROUP_ACTIVE_CLASS_NAME,
              )}
              aria-pressed={props.fileTreeOpen}
              label={props.fileTreeOpen ? gt("Hide file tree") : gt("Show file tree")}
              title={props.fileTreeOpen ? gt("Hide file tree") : gt("Show file tree")}
              onClick={props.onToggleFileTree}
            >
              <FoldersIcon className="size-4" />
            </IconButton>
          )}
        </ButtonGroup>

        {props.activeCwd && !compact ? (
          <GitActionsControl
            gitCwd={props.activeCwd}
            activeThreadId={props.activeThreadId}
            hideQuickActionLabel
          />
        ) : null}

        {compact ? null : (
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  className={cn(DIFF_PANEL_PICKER_TRIGGER_CLASS_NAME, "max-w-[min(32%,9.5rem)]")}
                  aria-label={gt("Choose turn diff")}
                  aria-description={turnsMenuLabel}
                  title={turnsMenuLabel}
                />
              }
            >
              <EnvironmentRowBody
                compact
                icon={<PlusMinusIcon className="size-4 text-[var(--color-text-foreground)]" />}
                label={<span className="truncate">{turnsMenuLabel}</span>}
                trailing={<EnvironmentRowChevron />}
              />
            </MenuTrigger>
            <ComposerPickerMenuPopup
              align="end"
              side="bottom"
              sideOffset={6}
              className="w-60 min-w-60"
            >
              {turnsMenuContent}
            </ComposerPickerMenuPopup>
          </Menu>
        )}

        {props.onClosePanel ? <DiffPanelCloseButton onClose={props.onClosePanel} /> : null}
      </div>
    </div>
  );
};
