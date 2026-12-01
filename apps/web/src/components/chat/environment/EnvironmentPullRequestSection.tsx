// FILE: EnvironmentPullRequestSection.tsx
// Purpose: "Pull request" section of the Environment panel — the thread's current PR (its
//          linked PR, else the checkout branch's PR) as one row (state glyph, title,
//          live check status) that opens the PR action menu: view / code changes, the
//          checks and review-comment lists, Repair (hands comments, failing checks, or
//          conflicts to the composer as context cards), Auto-fix CI, Merge, Status
//          (draft / ready / close / reopen), Add to chat, and Link / Unlink. Copy link and
//          Open in GitHub ride on the View PR row. The thread's other linked PRs follow as
//          compact rows; a thread without any PR offers a single "Link pull request" row.
// Layer: Environment panel section
// Depends on: git status/PR-snapshot React Query helpers, the pull request action mutation,
//             and the shared Environment row skin.

import type {
  GitPullRequestCheck,
  GitPullRequestComment,
  OrchestrationThreadPullRequest,
  OrchestrationThreadPullRequestLink,
  ProjectId,
  PullRequestAction,
  PullRequestDetailInput,
  PullRequestMergeMethod,
  PullRequestAutoFixState,
  ThreadId,
} from "@moss/contracts";
import { githubAvatarUrlForLogin } from "@moss/shared/githubAvatar";
import { parseGitHubRepositoryNameWithOwnerFromPullRequestUrl } from "@moss/shared/githubRepository";
import {
  compareLinkedPullRequests,
  isPullRequestDismissed,
  pullRequestLinkKey,
  resolveCurrentPullRequestLink,
  visiblePullRequestLinks,
} from "@moss/shared/threadPullRequestLinks";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ComposerPickerMenuPopup, ComposerPickerMenuSubPopup } from "../ComposerPickerMenuPopup";
import { MENU_ICON_CLASS_NAME } from "../composerPickerStyles";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubTrigger,
  MenuTrigger,
} from "../../ui/menu";
import { Checkbox } from "../../ui/checkbox";
import { toastManager } from "../../ui/toast";
import { DEFAULT_TOAST_TIMEOUT_MS } from "../../ui/toast.logic";
import { PullRequestAvatar } from "../../pullRequest/PullRequestAvatar";
import {
  copyPullRequestLink,
  PullRequestConfirmActionDialog,
  type PullRequestConfirmAction,
} from "../../pullRequest/PullRequestConfirmActionDialog";
import { PullRequestCheckStatusIcon } from "../../pullRequest/PullRequestCheckStatusIcon";
import { PullRequestDiffStat } from "../../pullRequest/PullRequestDiffStat";
import {
  PR_STATE_PRESENTATION_ICONS,
  resolvePrStatePresentation,
} from "../../pullRequest/pullRequestStatePresentation";
import { PR_QUIET_INK_CLASS_NAME } from "../../pullRequest/pullRequestText";
import {
  assessPullRequestStack,
  pullRequestMergeBlocker,
} from "../../pullRequest/pullRequestStack.logic";
import { PULL_REQUEST_AUTO_FIX_ON } from "~/betaFeatures";
import { addChatPullRequestContext } from "~/lib/chatReferences";
import { gitPullRequestSnapshotQueryOptions, gitStatusQueryOptions } from "~/lib/gitReactQuery";
import {
  ChatBubbleIcon,
  ChatBubblePlusIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  DiffIcon,
  GitHubMarkIcon,
  GitMergeConflictIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  HammerIcon,
  LinkIcon,
  Loader2Icon,
  PageTextIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "~/lib/icons";
import { useAppSettings } from "~/appSettings";
import {
  pullRequestActionMutationOptions,
  pullRequestAutoFixQueryOptions,
  pullRequestDetailQueryOptions,
  pullRequestSetAutoFixMutationOptions,
} from "~/lib/pullRequestReactQuery";
import { type PullRequestContextScope } from "~/lib/pullRequestContext";
import { formatRelativeTime } from "~/lib/relativeTime";
import { formatTimeAgo } from "~/lib/timeFormat";
import { useTranslation } from "~/localization";
import { cn, newCommandId } from "~/lib/utils";
import { useStore } from "~/store";
import { toThreadPullRequest } from "~/hooks/useThreadPullRequests";
import { PullRequestThreadDialog } from "../../PullRequestThreadDialog";
import { ensureNativeApi } from "~/nativeApi";
import { useRightDockStore } from "~/rightDockStore";
import {
  ENVIRONMENT_ROW_CLASS_NAME,
  ENVIRONMENT_ROW_ICON_CLASS_NAME,
  EnvironmentLabeledSection,
  EnvironmentRow,
  EnvironmentRowBody,
  EnvironmentRowChevron,
} from "./EnvironmentRow";
import { Button } from "../../ui/button";
import {
  buildPullRequestContextCard,
  describePullRequestAutoFix,
  describePullRequestComment,
  findPullRequestAutoFixState,
  PULL_REQUEST_CHECK_STATUS_LABELS,
  PULL_REQUEST_CHECKS_TONE_TEXT_CLASS,
  summarizePullRequestChecks,
  summarizePullRequestComments,
  summarizePullRequestDiffStat,
  summarizePullRequestRepairs,
  withStableCheckKeys,
  type PullRequestChecksTone,
} from "./environmentPullRequest.logic";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

const EMPTY_PULL_REQUEST_LINKS: ReadonlyArray<OrchestrationThreadPullRequestLink> = [];

/** Shares the menu/stack action and loads its settings only when the control is shown. */
function PullRequestAutoFixToggle(props: {
  threadId: ThreadId;
  url: string;
  state: PullRequestAutoFixState | null;
  disabled: boolean;
  number?: number;
}) {
  const gt = useGT();

  const queryClient = useQueryClient();
  const { updateSettings } = useAppSettings();
  const autoFixMutation = useMutation(pullRequestSetAutoFixMutationOptions(queryClient));
  const setAutoFix = (threadId: ThreadId, enabled: boolean, pullRequestUrl: string) =>
    autoFixMutation.mutate(
      { threadId, enabled, pullRequestUrl },
      {
        // Once someone finds the checkbox, the composer hint has done its job.
        onSuccess: () => {
          if (enabled) updateSettings({ dismissedPullRequestAutoFixHint: true });
        },
        onError: (error) => {
          toastManager.add({
            type: "error",
            timeout: DEFAULT_TOAST_TIMEOUT_MS,
            title: gt("Couldn't update Auto-fix CI"),
            description: error instanceof Error ? error.message : undefined,
          });
        },
      },
    );

  const display = describePullRequestAutoFix(props.state);
  const onCheckedChange = (checked: boolean) =>
    setAutoFix(props.threadId, checked, props.state?.pullRequestUrl ?? props.url);
  const disabled = props.disabled || autoFixMutation.isPending;
  return props.number === undefined ? (
    <MenuCheckboxItem
      variant="checkbox"
      checked={display.checked}
      disabled={disabled}
      closeOnClick={false}
      title={display.title}
      data-testid="pr-auto-fix-ci"
      onCheckedChange={onCheckedChange}
    >
      <MenuRowLabel icon={null} label={gt("Auto-fix CI")} trailing={display.trailing} />
    </MenuCheckboxItem>
  ) : (
    <span className="flex shrink-0 items-center gap-2">
      {display.trailing ? (
        <span className="text-ui-sm text-muted-foreground">{display.trailing}</span>
      ) : null}
      <Checkbox
        aria-label={gt("Auto-fix CI for #{number}", { number: props.number })}
        title={display.title}
        checked={display.checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </span>
  );
}

/** Icon-only action sharing the "View PR" row (copy link, open in GitHub). */
const MENU_INLINE_ACTION_CLASS_NAME = "shrink-0 px-1.5";
/** Right-aligned secondary value on a menu row (diff stat, count, current status).
 *  The label grows instead of this span using `ml-auto`: sub-trigger chevrons already carry
 *  `margin-inline-start: auto`, and two auto margins would split the free space and float
 *  the value mid-row instead of flush against the chevron. */
const MENU_TRAILING_CLASS_NAME = "shrink-0 pl-3 text-muted-foreground tabular-nums";
/** The root menu opens to the left of the docked panel, so submenus keep cascading that way
 *  instead of folding back over the panel. Base UI flips them when there is no room. */
const SUBMENU_SIDE = "inline-start";

const MERGE_METHOD_LABELS: Record<PullRequestMergeMethod, string> = {
  merge: "Merge commit",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
};

const ACTION_SUCCESS_TITLES: Record<PullRequestAction, string> = {
  merge: "Pull request merged",
  ready: "Marked ready for review",
  draft: "Converted to draft",
  close: "Pull request closed",
  reopen: "Pull request reopened",
};

const ACTION_PENDING_TITLES: Record<Exclude<PullRequestAction, "merge">, string> = {
  ready: "Marking ready for review...",
  draft: "Converting to draft...",
  close: "Closing pull request...",
  reopen: "Reopening pull request...",
};

const MERGE_PENDING_TITLES: Record<PullRequestMergeMethod, string> = {
  merge: "Merging pull request...",
  squash: "Squashing and merging...",
  rebase: "Rebasing and merging...",
};

function checksToneIcon(tone: PullRequestChecksTone) {
  const colorClass = PULL_REQUEST_CHECKS_TONE_TEXT_CLASS[tone];
  switch (tone) {
    case "failure":
      return <CircleAlertIcon className={cn("size-4 shrink-0", colorClass)} aria-hidden />;
    case "pending":
      return <Loader2Icon className={cn("size-4 shrink-0 animate-spin", colorClass)} aria-hidden />;
    case "success":
      return <CircleCheckIcon className={cn("size-4 shrink-0", colorClass)} aria-hidden />;
    default:
      return <CircleCheckIcon className="size-4 shrink-0 opacity-50" aria-hidden />;
  }
}

// Popup row that is clickable only when it has a URL: plain div without one, MenuItem with one.
function MenuRow({
  url,
  onOpenUrl,
  className,
  children,
}: {
  url: string | null;
  onOpenUrl: (url: string) => void;
  className: string;
  children: ReactNode;
}) {
  if (!url) {
    return (
      <div className={cn("w-full cursor-default rounded-control text-left", className)}>
        {children}
      </div>
    );
  }

  return (
    <MenuItem
      onClick={() => onOpenUrl(url)}
      className={cn(
        "w-full cursor-interaction rounded-control text-left data-highlighted:bg-[var(--color-background-elevated-secondary)]",
        className,
      )}
    >
      {children}
    </MenuItem>
  );
}

function ChecksMenuRow({
  check,
  onOpenUrl,
}: {
  check: GitPullRequestCheck;
  onOpenUrl: (url: string) => void;
}) {
  return (
    <MenuRow
      url={check.url}
      onOpenUrl={onOpenUrl}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-2 py-1 text-ui"
    >
      <PullRequestCheckStatusIcon status={check.status} />
      <span className="min-w-0 truncate text-[var(--color-text-foreground)]">{check.name}</span>
      <span className="shrink-0 text-ui-xs text-muted-foreground">
        {PULL_REQUEST_CHECK_STATUS_LABELS[check.status]}
      </span>
    </MenuRow>
  );
}

function CommentsMenuRow({
  comment,
  onOpenUrl,
}: {
  comment: GitPullRequestComment;
  onOpenUrl: (url: string) => void;
}) {
  const { locale } = useTranslation();
  const display = describePullRequestComment(comment);
  return (
    // items-stretch overrides the menu-option default items-center for this column layout.
    <MenuRow
      url={comment.url}
      onOpenUrl={onOpenUrl}
      className="flex flex-col items-stretch gap-0.5 px-2 py-1.5"
    >
      <span className="line-clamp-2 text-ui text-[var(--color-text-foreground)]">
        {display.title}
      </span>
      {display.snippet ? (
        <span className="line-clamp-2 text-ui-xs text-muted-foreground">{display.snippet}</span>
      ) : null}
      <span
        className={cn(
          PR_QUIET_INK_CLASS_NAME,
          "flex items-center justify-between gap-2 text-ui-xs",
        )}
      >
        {comment.author ? (
          <span className="shrink-0" title={comment.author}>
            <PullRequestAvatar
              actor={{
                login: comment.author,
                name: null,
                // Review-thread authors are users or bots, never team slugs, so the
                // login-derived avatar is safe here (same as pullRequestOperations).
                avatarUrl: githubAvatarUrlForLogin(comment.author),
                url: null,
              }}
            />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{comment.path ?? comment.author ?? ""}</span>
        {comment.createdAt ? (
          <span className="shrink-0 tabular-nums">
            {formatTimeAgo(comment.createdAt, { locale })}
          </span>
        ) : null}
      </span>
    </MenuRow>
  );
}

function MenuPlaceholder({ text }: { text: string }) {
  return <div className="px-3 py-3 text-center text-ui text-muted-foreground">{text}</div>;
}

/** Menu row label + optional trailing value, laid out like the reference PR menu. */
function MenuRowLabel({
  icon,
  label,
  trailing,
}: {
  icon: ReactNode;
  label: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <>
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing ? <span className={MENU_TRAILING_CLASS_NAME}>{trailing}</span> : null}
    </>
  );
}

export function EnvironmentPullRequestSection({
  gitCwd,
  enabled,
  activeThreadId,
  projectId,
  configuredRepositories,
  showDiffColors: showDiffColorsProp,
  onOpenUrl,
  onClose,
}: {
  gitCwd: string | null;
  /** Gate polling on the panel being open (mirrors the Local Servers section). */
  enabled: boolean;
  activeThreadId: ThreadId | null;
  projectId: ProjectId | null;
  configuredRepositories: ReadonlyArray<{ readonly nameWithOwner: string }>;
  showDiffColors?: boolean;
  /** Open non-PR URLs in the in-app browser panel. */
  onOpenUrl: (url: string) => void;
  onClose: () => void;
}) {
  const gt = useGT();

  const showDiffColors = showDiffColorsProp ?? true;
  const openPane = useRightDockStore((store) => store.openPane);
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PullRequestConfirmAction | null>(null);
  // Share the git block's cache, but revalidate stale status when this always-mounted
  // panel opens so an earlier missing PR does not linger until the next polling tick.
  const { data: gitStatus } = useQuery(gitStatusQueryOptions(gitCwd, enabled));
  // `null` while the chat is still a local draft: links need a server thread.
  const threadPullRequestLinks = useStore((state) =>
    activeThreadId
      ? (state.threadShellById?.[activeThreadId]?.pullRequests ??
        (state.threadShellById?.[activeThreadId] ? EMPTY_PULL_REQUEST_LINKS : null))
      : null,
  );
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const linkedPullRequests = visiblePullRequestLinks(threadPullRequestLinks);
  const currentLink = resolveCurrentPullRequestLink(threadPullRequestLinks);
  const reportedBranchPr = gitStatus?.pr ?? null;
  // Git status can still report a PR after its thread link was dismissed.
  const branchPr =
    reportedBranchPr && !isPullRequestDismissed(threadPullRequestLinks, reportedBranchPr.url)
      ? reportedBranchPr
      : null;
  // The thread's own PR wins over whatever the checkout's branch has: a shared checkout can sit
  // on another thread's branch, and a linked PR stays the thread's PR after the branch moves.
  // When both are the same PR, the branch status is the fresher copy.
  const pr = currentLink
    ? branchPr &&
      pullRequestLinkKey(branchPr.url) === pullRequestLinkKey(currentLink.pullRequest.url)
      ? branchPr
      : toThreadPullRequest(currentLink.pullRequest)
    : branchPr;

  const snapshotQuery = useQuery(
    gitPullRequestSnapshotQueryOptions({
      cwd: gitCwd,
      reference: pr?.url ?? null,
      enabled: enabled && pr !== null && pr.state === "open",
    }),
  );

  // The snapshot can report a merge/close before git status catches up. Once git status
  // also settles, prefer it over a cached open snapshot whose polling is now disabled.
  const livePr = snapshotQuery.data?.pullRequest ?? null;
  const displayPr = pr?.state === "open" ? (livePr ?? pr) : pr;

  const pullRequestRepository = displayPr
    ? parseGitHubRepositoryNameWithOwnerFromPullRequestUrl(displayPr.url)
    : null;
  const repositoryBelongsToProject = configuredRepositories.some(
    (repository) => repository.nameWithOwner.toLowerCase() === pullRequestRepository?.toLowerCase(),
  );
  // Merge / Status go through the GitHub-backed PR actions, which are keyed by project +
  // repository. A PR from a repository the project does not own only gets link actions.
  const actionInput: PullRequestDetailInput | null =
    displayPr && projectId && pullRequestRepository && repositoryBelongsToProject
      ? { projectId, repository: pullRequestRepository, number: displayPr.number }
      : null;
  const autoFixAvailable =
    PULL_REQUEST_AUTO_FIX_ON && activeThreadId !== null && displayPr?.state === "open";
  // Merge capabilities (allowed methods, stack state) and the merged/closed timestamps only
  // live on the detail query. Fetch it lazily while the menu is open so the row itself stays
  // as cheap as before. With Auto-fix CI it also loads once while the panel is open,
  // because the stack rows and their checkboxes come from its stack entries.
  const detailQuery = useQuery({
    ...pullRequestDetailQueryOptions(actionInput, { pollingEnabled: false }),
    enabled: actionInput !== null && (menuOpen || (enabled && autoFixAvailable)),
  });
  const actionMutation = useMutation(pullRequestActionMutationOptions(queryClient));

  const autoFixQuery = useQuery(
    pullRequestAutoFixQueryOptions(activeThreadId, enabled && autoFixAvailable),
  );

  const linkPullRequest = async (pullRequest: OrchestrationThreadPullRequest) => {
    if (!activeThreadId) return;
    await ensureNativeApi().orchestration.dispatchCommand({
      type: "thread.pull-request.link",
      commandId: newCommandId(),
      threadId: activeThreadId,
      pullRequest,
      source: "user",
    });
  };

  const unlinkPullRequest = (url: string) => {
    if (!activeThreadId) return;
    void ensureNativeApi()
      .orchestration.dispatchCommand({
        type: "thread.pull-request.unlink",
        commandId: newCommandId(),
        threadId: activeThreadId,
        url,
      })
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          timeout: DEFAULT_TOAST_TIMEOUT_MS,
          title: gt("Couldn't unlink the pull request"),
          description: error instanceof Error ? error.message : undefined,
        });
      });
  };

  const renderUnlinkButton = (url: string, className?: string) => (
    <Button
      variant="ghost"
      size="icon-xs"
      className={cn("shrink-0 opacity-60 hover:opacity-100 focus-visible:opacity-100", className)}
      aria-label={gt("Unlink from this chat")}
      title={gt("Unlink from this chat")}
      onClick={() => unlinkPullRequest(url)}
    >
      <XIcon className="size-3.5" aria-hidden />
    </Button>
  );

  const linkDialog =
    threadPullRequestLinks !== null ? (
      <PullRequestThreadDialog
        mode="link"
        open={linkDialogOpen}
        cwd={gitCwd}
        initialReference={null}
        onOpenChange={setLinkDialogOpen}
        onLink={linkPullRequest}
      />
    ) : null;

  if (!displayPr) {
    // Linking needs a server thread; drafts keep the section hidden as before.
    if (threadPullRequestLinks === null) return null;
    return (
      <EnvironmentLabeledSection label={gt("Pull request")}>
        <EnvironmentRow
          onClick={() => setLinkDialogOpen(true)}
          data-testid="pr-link-row"
          icon={<PlusIcon className={ENVIRONMENT_ROW_ICON_CLASS_NAME} aria-hidden />}
          label={
            <span className="text-muted-foreground">
              <T>Link pull request…</T>
            </span>
          }
        />
        {linkDialog}
      </EnvironmentLabeledSection>
    );
  }

  const settledState = displayPr.state !== "open" ? displayPr.state : null;
  const autoFixStates = autoFixQuery.data?.states ?? [];
  const autoFixState = findPullRequestAutoFixState(autoFixStates, displayPr.url);
  // The other PRs of this PR's stack, each with its own Auto-fix CI checkbox.
  const stackRows =
    autoFixAvailable && detailQuery.data?.stack
      ? detailQuery.data.stack.entries.filter((entry) => entry.number !== displayPr.number)
      : [];
  const displayPrKey = pullRequestLinkKey(displayPr.url);
  const linkedPullRequestKeys = new Set(
    linkedPullRequests.map((link) => pullRequestLinkKey(link.pullRequest.url)),
  );
  const displayPrIsLinked = linkedPullRequestKeys.has(displayPrKey);
  // The thread's other linked PRs; stack siblings already have their own rows above.
  const stackRowKeys = new Set(stackRows.map((entry) => pullRequestLinkKey(entry.url)));
  const otherLinkedPullRequests = linkedPullRequests
    .filter((link) => {
      const key = pullRequestLinkKey(link.pullRequest.url);
      return key !== displayPrKey && !stackRowKeys.has(key);
    })
    .toSorted(compareLinkedPullRequests);
  const diffStat = summarizePullRequestDiffStat(displayPr);
  const checks = snapshotQuery.data?.checks ?? [];
  const comments = snapshotQuery.data?.comments ?? [];
  const commentsTruncated = snapshotQuery.data?.commentsTruncated ?? false;
  const commentsError = snapshotQuery.data?.commentsError ?? null;
  const checksSummary = summarizePullRequestChecks(checks);
  const repairs = summarizePullRequestRepairs({
    checks,
    comments,
    mergeability: displayPr.mergeability,
  });
  const loading = snapshotQuery.isLoading;
  // Any failed refetch should be visible; otherwise stale rows look current.
  const failed = snapshotQuery.isError;
  const statePresentation = resolvePrStatePresentation(displayPr);
  const StateIcon = PR_STATE_PRESENTATION_ICONS[statePresentation.iconKind];

  const openPullRequest = (initialTab: "summary" | "code" = "summary") => {
    if (activeThreadId && actionInput) {
      openPane(activeThreadId, {
        kind: "pullRequest",
        pullRequestProjectId: actionInput.projectId,
        pullRequestRepository: actionInput.repository,
        pullRequestNumber: displayPr.number,
        pullRequestInitialTab: initialTab,
      });
    } else {
      onOpenUrl(initialTab === "code" ? `${displayPr.url}/files` : displayPr.url);
    }
    onClose();
  };

  // Linked PRs from the project's repositories open in the PR pane; others open on GitHub.
  const openLinkedPullRequest = (target: { url: string; number: number }) => {
    const repository = parseGitHubRepositoryNameWithOwnerFromPullRequestUrl(target.url);
    const ownedRepository = configuredRepositories.find(
      (candidate) => candidate.nameWithOwner.toLowerCase() === repository?.toLowerCase(),
    );
    if (activeThreadId && projectId && ownedRepository) {
      openPane(activeThreadId, {
        kind: "pullRequest",
        pullRequestProjectId: projectId,
        pullRequestRepository: ownedRepository.nameWithOwner,
        pullRequestNumber: target.number,
        pullRequestInitialTab: "summary",
      });
    } else {
      onOpenUrl(target.url);
    }
    onClose();
  };

  const openInGitHub = () => {
    void ensureNativeApi()
      .shell.openExternal(displayPr.url)
      .catch((error: unknown) => {
        toastManager.add({
          type: "error",
          title: gt("Could not open GitHub"),
          description: error instanceof Error ? error.message : gt("The link could not be opened."),
        });
      });
    onClose();
  };

  // Repair / Add to chat attach a context card to the composer; the panel closes so the
  // new bubble is visible above the editor right away.
  const attachContextCard = (scope: PullRequestContextScope) => {
    if (!activeThreadId) {
      return;
    }
    const card = buildPullRequestContextCard({
      scope,
      pr: displayPr,
      checks,
      comments,
      commentsTruncated,
    });
    if (!card) {
      return;
    }
    if (addChatPullRequestContext(activeThreadId, card)) {
      onClose();
    }
  };

  const runAction = (action: PullRequestAction, method?: PullRequestMergeMethod) => {
    if (!actionInput || actionMutation.isPending) {
      return;
    }
    const toastId = toastManager.add({
      type: "loading",
      title:
        action === "merge"
          ? MERGE_PENDING_TITLES[method ?? "merge"]
          : ACTION_PENDING_TITLES[action],
      timeout: 0,
    });
    void actionMutation
      .mutateAsync({
        ...actionInput,
        action,
        ...(method ? { mergeMethod: method } : {}),
        ...(action === "reopen" && activeThreadId && displayPrIsLinked
          ? { threadId: activeThreadId }
          : {}),
      })
      .then((result) => {
        toastManager.update(toastId, {
          type: "success",
          timeout: DEFAULT_TOAST_TIMEOUT_MS,
          title:
            action === "merge" && result.mergeOutcome === "enqueued"
              ? gt("Pull request added to merge queue")
              : ACTION_SUCCESS_TITLES[action],
        });
      })
      .catch((error: unknown) => {
        toastManager.update(toastId, {
          type: "error",
          timeout: DEFAULT_TOAST_TIMEOUT_MS,
          title: gt("Pull request action failed"),
          description: error instanceof Error ? error.message : gt("GitHub CLI action failed."),
        });
      });
  };

  const actionPending = actionMutation.isPending;
  const detail = detailQuery.data ?? null;
  const stackAssessment = detail?.stack ? assessPullRequestStack(detail.stack) : null;
  // Merge is gated on the detail query: the git snapshot knows nothing about allowed merge
  // methods, stack state, or review blockers, so offering Merge before detail resolves could
  // send an action GitHub rejects. Until then the entry stays disabled with a status hint.
  const allowedMergeMethods: PullRequestMergeMethod[] = detail
    ? (["merge", "squash", "rebase"] as const).filter((method) => detail.mergeCapabilities[method])
    : [];
  // Local snapshot facts first (draft, conflicts) so the reason shows before detail loads.
  const mergeBlocker = displayPr.isDraft
    ? m(msg("Mark the pull request ready for review before merging"))
    : displayPr.mergeability === "conflicting"
      ? m(msg("Resolve merge conflicts before merging"))
      : detail
        ? (pullRequestMergeBlocker(detail, stackAssessment) ??
          (allowedMergeMethods.length === 0
            ? m(msg("No merge method is allowed for this repository"))
            : null))
        : null;
  const mergeDetailStatus: "ready" | "loading" | "error" =
    mergeBlocker !== null || detail ? "ready" : detailQuery.isError ? "error" : "loading";
  const mergeDisabled = actionPending || mergeBlocker !== null || mergeDetailStatus !== "ready";
  const mergeTrailing =
    mergeBlocker !== null
      ? m(msg("Blocked"))
      : mergeDetailStatus === "loading"
        ? m(msg("Loading…"))
        : mergeDetailStatus === "error"
          ? m(msg("Unavailable"))
          : null;
  const canRunActions = actionInput !== null && settledState === null;
  const canReopen = actionInput !== null && settledState === "closed";
  const repairDisabled = loading || failed || !activeThreadId || repairs.total === 0;
  const stateLabel = settledState
    ? settledState === "merged"
      ? m(msg("Merged"))
      : "Closed"
    : displayPr.isDraft
      ? m(msg("Draft"))
      : m(msg("Ready for review"));
  // The git snapshot has no merged/closed timestamp; the lazily fetched detail does.
  const settledAt = settledState === "merged" ? detail?.mergedAt : detail?.closedAt;
  // formatRelativeTime is the compact list form ("12h"); a sentence needs "12h ago".
  const settledAgo = settledAt ? formatRelativeTime(settledAt) : null;
  const statusTrailing =
    settledState && settledAgo
      ? `${stateLabel} ${settledAgo === "now" ? m(msg("just now")) : `${settledAgo} ago`}`
      : stateLabel;

  const rowTrailing = settledState ? (
    <span className={cn("text-muted-foreground", PR_QUIET_INK_CLASS_NAME)}>{stateLabel}</span>
  ) : loading ? (
    <RefreshCwIcon className="size-4 shrink-0 animate-spin opacity-60" aria-hidden />
  ) : failed ? (
    <CircleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
  ) : (
    checksToneIcon(checksSummary.tone)
  );
  const rowTitle = settledState
    ? `${stateLabel} on GitHub`
    : loading
      ? "Loading checks and comments…"
      : failed
        ? m(msg("Couldn't load PR data"))
        : checksSummary.label;

  return (
    <EnvironmentLabeledSection
      label={
        stackRows.length > 0 || otherLinkedPullRequests.length > 0
          ? gt("Pull requests")
          : gt("Pull request")
      }
    >
      <Menu open={menuOpen} onOpenChange={setMenuOpen} keepOpenOnSubmenuInteraction>
        <MenuTrigger
          render={<button type="button" className={ENVIRONMENT_ROW_CLASS_NAME} title={rowTitle} />}
        >
          <EnvironmentRowBody
            icon={
              <StateIcon
                className={cn(ENVIRONMENT_ROW_ICON_CLASS_NAME, statePresentation.colorClass)}
                aria-hidden
              />
            }
            label={
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{`#${displayPr.number} ${displayPr.title}`}</span>
              </span>
            }
            trailing={
              <>
                {rowTrailing}
                <EnvironmentRowChevron />
              </>
            }
          />
        </MenuTrigger>
        {/* Opens beside the row (the panel docks on the right, so screen-left) like a hover
            card, rather than dropping down over the rest of the panel. Base UI flips it to
            the other side when there is no room, and falls back below the row when neither
            side fits (narrow windows). */}
        <ComposerPickerMenuPopup
          align="start"
          side="left"
          sideOffset={8}
          collisionAvoidance={{ fallbackAxisSide: "end" }}
          className="w-72 min-w-72"
        >
          {/* One visual row, three menu items: the link actions ride along with "View PR"
              instead of taking rows of their own. */}
          <div className="flex items-center gap-0.5">
            <MenuItem className="min-w-0 flex-1" onClick={() => openPullRequest()}>
              <MenuRowLabel
                icon={<PageTextIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                label={gt("View PR")}
              />
            </MenuItem>
            <MenuItem
              aria-label={gt("Copy link")}
              title={gt("Copy link")}
              className={MENU_INLINE_ACTION_CLASS_NAME}
              onClick={() => copyPullRequestLink(displayPr.url)}
            >
              <LinkIcon className={MENU_ICON_CLASS_NAME} aria-hidden />
            </MenuItem>
            <MenuItem
              aria-label={gt("Open in GitHub")}
              title={gt("Open in GitHub")}
              className={MENU_INLINE_ACTION_CLASS_NAME}
              onClick={openInGitHub}
            >
              <GitHubMarkIcon className={MENU_ICON_CLASS_NAME} aria-hidden />
            </MenuItem>
          </div>
          <MenuItem onClick={() => openPullRequest("code")}>
            <MenuRowLabel
              icon={<DiffIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
              label={gt("Code changes")}
              trailing={
                diffStat ? (
                  <PullRequestDiffStat
                    additions={diffStat.additions}
                    deletions={diffStat.deletions}
                    tone={showDiffColors ? "diff" : "muted"}
                  />
                ) : null
              }
            />
          </MenuItem>

          {settledState === null ? (
            <>
              <MenuSub keepOpenOnFocusOut>
                <MenuSubTrigger disabled={loading}>
                  <MenuRowLabel
                    icon={checksToneIcon(checksSummary.tone)}
                    label={gt("Checks")}
                    trailing={
                      loading
                        ? m(msg("Loading…"))
                        : failed
                          ? m(msg("Unavailable"))
                          : checksSummary.label
                    }
                  />
                </MenuSubTrigger>
                <ComposerPickerMenuSubPopup side={SUBMENU_SIDE} className="w-72 min-w-72">
                  {failed ? (
                    <MenuItem onClick={() => void snapshotQuery.refetch()}>
                      <MenuRowLabel
                        icon={<RefreshCwIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                        label={gt("Retry loading checks")}
                      />
                    </MenuItem>
                  ) : checks.length === 0 ? (
                    <MenuPlaceholder text={gt("No checks reported for this PR.")} />
                  ) : (
                    <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto [&>*]:shrink-0">
                      {withStableCheckKeys(checks).map(({ key, check }) => (
                        <ChecksMenuRow
                          key={key}
                          check={check}
                          onOpenUrl={(url) => {
                            onOpenUrl(url);
                            onClose();
                          }}
                        />
                      ))}
                    </div>
                  )}
                </ComposerPickerMenuSubPopup>
              </MenuSub>
              <MenuSub keepOpenOnFocusOut>
                <MenuSubTrigger disabled={loading}>
                  <MenuRowLabel
                    icon={<ChatBubbleIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                    label={gt("Comments")}
                    trailing={
                      loading
                        ? m(msg("Loading…"))
                        : failed || commentsError
                          ? m(msg("Unavailable"))
                          : summarizePullRequestComments(comments.length, commentsTruncated)
                    }
                  />
                </MenuSubTrigger>
                <ComposerPickerMenuSubPopup side={SUBMENU_SIDE} className="w-80 min-w-80">
                  {failed ? (
                    <MenuItem onClick={() => void snapshotQuery.refetch()}>
                      <MenuRowLabel
                        icon={<RefreshCwIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                        label={gt("Retry loading comments")}
                      />
                    </MenuItem>
                  ) : commentsError ? (
                    <MenuPlaceholder
                      text={gt("Couldn't load review comments: {commentsError}", { commentsError })}
                    />
                  ) : comments.length === 0 ? (
                    <MenuPlaceholder
                      text={
                        commentsTruncated
                          ? gt(
                              "Review comments may be hidden by the bounded preview. Open the PR on GitHub.",
                            )
                          : gt("No unresolved review comments.")
                      }
                    />
                  ) : (
                    // shrink-0 children: when the list overflows max-h-64, flex would otherwise
                    // shrink the rows (their line-clamp overflow-hidden spans have no automatic
                    // minimum size) and clip the text instead of scrolling.
                    <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto [&>*]:shrink-0">
                      {comments.map((comment) => (
                        <CommentsMenuRow
                          key={comment.id}
                          comment={comment}
                          onOpenUrl={(url) => {
                            onOpenUrl(url);
                            onClose();
                          }}
                        />
                      ))}
                      {commentsTruncated ? (
                        <MenuPlaceholder
                          text={gt("More review comments may be available on GitHub.")}
                        />
                      ) : null}
                    </div>
                  )}
                </ComposerPickerMenuSubPopup>
              </MenuSub>

              {/* Repair hands work to the composer as a context card (never pasted text). */}
              <MenuSub keepOpenOnFocusOut>
                <MenuSubTrigger disabled={repairDisabled} data-testid="pr-repair-trigger">
                  <MenuRowLabel
                    icon={<HammerIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                    label={gt("Repair")}
                    trailing={
                      repairs.total > 0 ? (
                        <span className={cn(!repairDisabled && "text-destructive")}>
                          {repairs.total}
                        </span>
                      ) : null
                    }
                  />
                </MenuSubTrigger>
                <ComposerPickerMenuSubPopup side={SUBMENU_SIDE} className="w-60 min-w-60">
                  <MenuItem
                    disabled={repairs.comments === 0}
                    onClick={() => attachContextCard("comments")}
                  >
                    <MenuRowLabel
                      icon={<ChatBubbleIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={gt("Comments")}
                      trailing={repairs.comments > 0 ? repairs.comments : null}
                    />
                  </MenuItem>
                  <MenuItem
                    disabled={repairs.failingChecks === 0}
                    onClick={() => attachContextCard("checks")}
                  >
                    <MenuRowLabel
                      icon={<CircleAlertIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={gt("Failing checks")}
                      trailing={repairs.failingChecks > 0 ? repairs.failingChecks : null}
                    />
                  </MenuItem>
                  <MenuItem
                    disabled={!repairs.conflicts}
                    onClick={() => attachContextCard("conflicts")}
                  >
                    <MenuRowLabel
                      icon={<GitMergeConflictIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={gt("Merge conflicts")}
                    />
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem onClick={() => attachContextCard("everything")}>
                    <MenuRowLabel
                      icon={<HammerIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={gt("Everything")}
                    />
                  </MenuItem>
                </ComposerPickerMenuSubPopup>
              </MenuSub>

              {/* Opt-in: the server watches this PR's checks and starts a fix turn in this
                  chat when they fail. Stays open on toggle so the new state is visible. */}
              {autoFixAvailable && activeThreadId ? (
                <PullRequestAutoFixToggle
                  threadId={activeThreadId}
                  url={displayPr.url}
                  state={autoFixState}
                  disabled={autoFixQuery.isPending}
                />
              ) : null}

              {canRunActions ? (
                <MenuSub keepOpenOnFocusOut>
                  <MenuSubTrigger
                    disabled={mergeDisabled}
                    title={
                      mergeBlocker ??
                      (detailQuery.error instanceof Error ? detailQuery.error.message : undefined)
                    }
                  >
                    <MenuRowLabel
                      icon={<GitMergeIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={
                        actionPending && actionMutation.variables?.action === "merge"
                          ? gt("Merging…")
                          : gt("Merge")
                      }
                      trailing={mergeTrailing}
                    />
                  </MenuSubTrigger>
                  <ComposerPickerMenuSubPopup side={SUBMENU_SIDE} className="w-56 min-w-56">
                    {allowedMergeMethods.map((method) => (
                      <MenuItem
                        key={method}
                        onClick={() => setConfirmAction({ kind: "merge", method })}
                      >
                        <MenuRowLabel
                          icon={<GitMergeIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                          label={MERGE_METHOD_LABELS[method]}
                        />
                      </MenuItem>
                    ))}
                  </ComposerPickerMenuSubPopup>
                </MenuSub>
              ) : null}
            </>
          ) : null}

          {settledState === null ? <MenuSeparator /> : null}

          {canRunActions || canReopen ? (
            <MenuSub keepOpenOnFocusOut>
              <MenuSubTrigger disabled={actionPending}>
                <MenuRowLabel
                  icon={<GitPullRequestIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                  label={gt("Status")}
                  trailing={statusTrailing}
                />
              </MenuSubTrigger>
              <ComposerPickerMenuSubPopup side={SUBMENU_SIDE} className="w-56 min-w-56">
                {canReopen ? (
                  <MenuItem disabled={actionPending} onClick={() => runAction("reopen")}>
                    <MenuRowLabel
                      icon={<GitPullRequestIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                      label={gt("Reopen")}
                    />
                  </MenuItem>
                ) : (
                  <MenuRadioGroup
                    value={displayPr.isDraft ? "draft" : "ready"}
                    onValueChange={(value) => {
                      if (value === "draft" && !displayPr.isDraft) runAction("draft");
                      if (value === "ready" && displayPr.isDraft) runAction("ready");
                      // Closing is one more status option, but it still confirms first.
                      if (value === "closed") setConfirmAction({ kind: "close" });
                    }}
                  >
                    <MenuRadioItem value="draft" disabled={actionPending}>
                      <GitPullRequestDraftIcon className={MENU_ICON_CLASS_NAME} aria-hidden />
                      <span>
                        <T>Draft</T>
                      </span>
                    </MenuRadioItem>
                    <MenuRadioItem value="ready" disabled={actionPending}>
                      <GitPullRequestIcon className={MENU_ICON_CLASS_NAME} aria-hidden />
                      <span>
                        <T>Ready for review</T>
                      </span>
                    </MenuRadioItem>
                    <MenuRadioItem value="closed" disabled={actionPending}>
                      <GitPullRequestClosedIcon className={MENU_ICON_CLASS_NAME} aria-hidden />
                      <span>
                        <T>Closed</T>
                      </span>
                    </MenuRadioItem>
                  </MenuRadioGroup>
                )}
              </ComposerPickerMenuSubPopup>
            </MenuSub>
          ) : (
            <MenuItem disabled>
              <MenuRowLabel
                icon={<GitPullRequestIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                label={gt("Status")}
                trailing={statusTrailing}
              />
            </MenuItem>
          )}
          {activeThreadId ? (
            <MenuItem onClick={() => attachContextCard("reference")}>
              <MenuRowLabel
                icon={<ChatBubblePlusIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                label={gt("Add to chat")}
              />
            </MenuItem>
          ) : null}
          {threadPullRequestLinks !== null ? (
            <>
              <MenuSeparator />
              {displayPrIsLinked ? (
                <MenuItem
                  onClick={() => {
                    unlinkPullRequest(displayPr.url);
                    setMenuOpen(false);
                  }}
                >
                  <MenuRowLabel
                    icon={<XIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                    label={gt("Unlink from this chat")}
                  />
                </MenuItem>
              ) : null}
              <MenuItem
                onClick={() => {
                  setMenuOpen(false);
                  setLinkDialogOpen(true);
                }}
              >
                <MenuRowLabel
                  icon={<PlusIcon className={MENU_ICON_CLASS_NAME} aria-hidden />}
                  label={gt("Link pull request…")}
                />
              </MenuItem>
            </>
          ) : null}
        </ComposerPickerMenuPopup>
      </Menu>

      {/* The rest of the stack, like Claude Code's PR list: each open PR gets its own
          Auto-fix CI checkbox. Fixes still run in this chat, one at a time. */}
      {stackRows.map((entry) => {
        const presentation = resolvePrStatePresentation(entry);
        const EntryIcon = PR_STATE_PRESENTATION_ICONS[presentation.iconKind];
        const entryAutoFix = findPullRequestAutoFixState(autoFixStates, entry.url);
        const label = `#${entry.number} ${entry.title}`;
        return (
          <div
            key={entry.url}
            className={cn(ENVIRONMENT_ROW_CLASS_NAME, "cursor-default")}
            title={label}
            data-testid="pr-stack-row"
          >
            <EnvironmentRowBody
              icon={
                <EntryIcon
                  className={cn(ENVIRONMENT_ROW_ICON_CLASS_NAME, presentation.colorClass)}
                  aria-hidden
                />
              }
              label={<span className="truncate">{label}</span>}
              trailing={
                entry.state === "open" && activeThreadId ? (
                  <PullRequestAutoFixToggle
                    threadId={activeThreadId}
                    url={entry.url}
                    state={entryAutoFix}
                    disabled={autoFixQuery.isPending}
                    number={entry.number}
                  />
                ) : null
              }
            />
            {linkedPullRequestKeys.has(pullRequestLinkKey(entry.url))
              ? renderUnlinkButton(entry.url)
              : null}
          </div>
        );
      })}

      {otherLinkedPullRequests.map((link) => {
        const linkedPr = link.pullRequest;
        const presentation = resolvePrStatePresentation(linkedPr);
        const LinkedIcon = PR_STATE_PRESENTATION_ICONS[presentation.iconKind];
        const label = `#${linkedPr.number} ${linkedPr.title}`;
        return (
          // The row opens the PR; the unlink button sits over its right end (not inside it).
          <div key={linkedPr.url} className="relative" data-testid="pr-linked-row">
            <EnvironmentRow
              className="pr-9"
              title={label}
              onClick={() => openLinkedPullRequest(linkedPr)}
              icon={
                <LinkedIcon
                  className={cn(ENVIRONMENT_ROW_ICON_CLASS_NAME, presentation.colorClass)}
                  aria-hidden
                />
              }
              label={<span className="truncate">{label}</span>}
            />
            {renderUnlinkButton(linkedPr.url, "absolute top-1/2 right-1.5 -translate-y-1/2")}
          </div>
        );
      })}

      {linkDialog}

      <PullRequestConfirmActionDialog
        action={confirmAction}
        number={displayPr.number}
        baseBranch={displayPr.baseBranch}
        stack={detail?.stack ?? null}
        stackMergeTargetCount={stackAssessment?.mergeTargetCount ?? 0}
        pending={actionPending}
        onDismiss={() => setConfirmAction(null)}
        onConfirm={(action) => {
          if (action.kind === "close") {
            runAction("close");
            // Re-check against the loaded capabilities: the dialog may outlive a refetch.
          } else if (detail && allowedMergeMethods.includes(action.method)) {
            runAction("merge", action.method);
          }
        }}
      />
    </EnvironmentLabeledSection>
  );
}
