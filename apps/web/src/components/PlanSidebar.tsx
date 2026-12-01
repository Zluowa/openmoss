import { useState } from "react";
import { type TimestampFormat } from "../appSettings";
import { Empty } from "./ui/empty";
import { DisclosureChevron } from "./ui/DisclosureChevron";
import { DisclosureRegion } from "./ui/DisclosureRegion";
import { ScrollArea } from "./ui/scroll-area";
import ChatMarkdown from "./ChatMarkdown";
import { CheckIcon, ListTodoIcon } from "~/lib/icons";
import { LiveStatusSpinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import type { ActiveTaskListState } from "../session-logic";
import type { LatestProposedPlanState } from "../session-logic";
import { formatTimestamp } from "../timestampFormat";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "../proposedPlan";
import { ProposedPlanActions } from "./chat/ProposedPlanActions";
import { DockPaneHeader } from "./chat/DockPaneHeader";
import { useGT, T } from "gt-react";

function stepStatusIcon(status: string): React.ReactNode {
  if (status === "completed") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--success)_15%,transparent)] text-[var(--success)]">
        <CheckIcon className="size-3" />
      </span>
    );
  }
  if (status === "inProgress") {
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--color-accent-blue)_15%,transparent)] text-[var(--color-accent-blue)]">
        <LiveStatusSpinner className="size-3" />
      </span>
    );
  }
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border/60 bg-muted/30">
      <span className="size-1.5 rounded-full bg-muted-foreground/30" />
    </span>
  );
}

interface PlanSidebarProps {
  activeTaskList: ActiveTaskListState | null;
  activeProposedPlan: LatestProposedPlanState | null;
  markdownCwd: string | undefined;
  workspaceRoot: string | undefined;
  timestampFormat: TimestampFormat;
  onClose: () => void;
}

const PlanSidebar = function PlanSidebar({
  activeTaskList,
  activeProposedPlan,
  markdownCwd,
  workspaceRoot,
  timestampFormat,
  onClose,
}: PlanSidebarProps) {
  const gt = useGT();

  const [proposedPlanExpanded, setProposedPlanExpanded] = useState(false);
  const planMarkdown = activeProposedPlan?.planMarkdown ?? null;
  const displayedPlanMarkdown = planMarkdown ? stripDisplayedPlanMarkdown(planMarkdown) : null;
  const planTitle = planMarkdown ? proposedPlanTitle(planMarkdown) : null;

  return (
    <div className="flex h-full w-[340px] shrink-0 flex-col border-l border-border/70 bg-card/50">
      {/* Header */}
      <DockPaneHeader
        title={
          <span className="flex min-w-0 items-center gap-2">
            <span>
              <T>Plan</T>
            </span>
            {activeTaskList ? (
              <span className="truncate text-ui-sm font-normal text-muted-foreground/60">
                {formatTimestamp(activeTaskList.createdAt, timestampFormat)}
              </span>
            ) : null}
          </span>
        }
        leadingIcon={<ListTodoIcon className="size-4" />}
        actions={
          planMarkdown ? (
            <ProposedPlanActions
              planMarkdown={planMarkdown}
              workspaceRoot={workspaceRoot}
              variant="ghost"
              buttonClassName="text-muted-foreground/50 hover:text-foreground/70"
            />
          ) : null
        }
        onClose={onClose}
        closeLabel={gt("Close plan sidebar")}
      />

      {/* Content */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-3 space-y-4">
          {/* Explanation */}
          {activeTaskList?.explanation ? (
            <p className="text-ui-lg leading-relaxed text-muted-foreground/80">
              {activeTaskList.explanation}
            </p>
          ) : null}

          {/* Tasks */}
          {activeTaskList && activeTaskList.tasks.length > 0 ? (
            <div className="space-y-1">
              <p className="mb-2 text-ui-xs font-medium text-muted-foreground/40">
                <T>Steps</T>
              </p>
              {activeTaskList.tasks.map((task) => (
                <div
                  key={`${task.status}:${task.task}`}
                  className={cn(
                    "flex items-start gap-2.5 rounded-control px-2.5 py-2 transition-colors duration-200",
                    task.status === "inProgress" &&
                      "bg-[color-mix(in_srgb,var(--color-accent-blue)_5%,transparent)]",
                    task.status === "completed" &&
                      "bg-[color-mix(in_srgb,var(--success)_5%,transparent)]",
                  )}
                >
                  <div className="mt-0.5">{stepStatusIcon(task.status)}</div>
                  <p
                    className={cn(
                      "text-ui-lg leading-snug",
                      task.status === "completed"
                        ? "text-muted-foreground/50 line-through decoration-muted-foreground/20"
                        : task.status === "inProgress"
                          ? "text-foreground/90"
                          : "text-muted-foreground/70",
                    )}
                  >
                    {task.task}
                  </p>
                </div>
              ))}
            </div>
          ) : null}

          {/* Proposed Plan Markdown */}
          {planMarkdown ? (
            <div className="space-y-2">
              <button
                type="button"
                className="group flex w-full items-center gap-1.5 text-left"
                aria-expanded={proposedPlanExpanded}
                onClick={() => setProposedPlanExpanded((v) => !v)}
              >
                <DisclosureChevron
                  open={proposedPlanExpanded}
                  className="size-3 text-muted-foreground/40"
                />
                <span className="text-ui-xs font-medium text-muted-foreground/40 group-hover:text-muted-foreground/60">
                  {planTitle ?? gt("Full Plan")}
                </span>
              </button>
              <DisclosureRegion open={proposedPlanExpanded}>
                <div className="rounded-card border border-border/50 bg-background/50 p-3">
                  <ChatMarkdown
                    text={displayedPlanMarkdown ?? ""}
                    cwd={markdownCwd}
                    isStreaming={false}
                    className="text-ui leading-relaxed"
                  />
                </div>
              </DisclosureRegion>
            </div>
          ) : null}

          {/* Empty state */}
          {!activeTaskList && !planMarkdown ? (
            <Empty>
              <T>Plans will appear here when generated.</T>
            </Empty>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  );
};

export default PlanSidebar;
export type { PlanSidebarProps };
