import type { ResolvedThreadWorkspaceState } from "@moss/shared/threadEnvironment";
import type { ProviderInteractionMode } from "@moss/contracts";
import type { DraftThreadEnvMode } from "../../composerDraftStore";
import {
  type ContextWindowSnapshot,
  formatContextWindowTokens,
  formatCostUsd,
} from "../../lib/contextWindow";
import type { RateLimitStatus } from "./RateLimitBanner";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ContextWindowMeter } from "./ContextWindowMeter";
import { useGT, T, msg } from "gt-react";
import { m } from "~/i18n/catalog";

function formatRateLimitMessage(rateLimitStatus: RateLimitStatus): string {
  const resetSuffix = rateLimitStatus.resetsAt
    ? ` Resets at ${new Date(rateLimitStatus.resetsAt).toLocaleTimeString()}.`
    : "";
  if (rateLimitStatus.status === "rejected") {
    return m(msg("Rate limit reached.{resetSuffix}", { resetSuffix }));
  }
  const utilizationSuffix =
    typeof rateLimitStatus.utilization === "number"
      ? ` (${Math.round(rateLimitStatus.utilization * 100)}% used)`
      : "";
  return m(
    msg("Approaching rate limit{utilizationSuffix}.{resetSuffix}", {
      utilizationSuffix,
      resetSuffix,
    }),
  );
}

function formatEnvironmentLabel(
  envMode: DraftThreadEnvMode,
  envState: ResolvedThreadWorkspaceState,
): string {
  if (envMode === "local") {
    return m(msg("Local"));
  }
  return envState === "worktree-pending" ? m(msg("New worktree (pending)")) : m(msg("Worktree"));
}

export function ComposerSlashStatusDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedModel: string | null | undefined;
  fastModeEnabled: boolean;
  selectedPromptEffort: string | null;
  interactionMode: ProviderInteractionMode;
  envMode: DraftThreadEnvMode;
  envState: ResolvedThreadWorkspaceState;
  branch: string | null;
  contextWindow: ContextWindowSnapshot | null;
  cumulativeCostUsd: number | null;
  rateLimitStatus: RateLimitStatus | null;
  activeContextWindowLabel?: string | null;
  pendingContextWindowLabel?: string | null;
}) {
  const gt = useGT();

  const {
    open,
    onOpenChange,
    selectedModel,
    fastModeEnabled,
    selectedPromptEffort,
    interactionMode,
    envMode,
    envState,
    branch,
    contextWindow,
    cumulativeCostUsd,
    rateLimitStatus,
    activeContextWindowLabel,
    pendingContextWindowLabel,
  } = props;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Session Status</T>
          </DialogTitle>
          <DialogDescription>
            <T>Runtime controls and local thread state for the active composer.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <div className="grid gap-3 rounded-card border border-border/60 bg-muted/20 p-4 text-ui-lg leading-snug sm:grid-cols-2">
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Model</T>
              </p>
              <p className="font-medium text-foreground">{selectedModel}</p>
            </div>
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Fast Mode</T>
              </p>
              <p className="font-medium text-foreground">
                {fastModeEnabled ? gt("On") : gt("Off")}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Reasoning</T>
              </p>
              <p className="font-medium text-foreground">{selectedPromptEffort ?? gt("Default")}</p>
            </div>
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Mode</T>
              </p>
              <p className="font-medium text-foreground">
                {interactionMode === "plan"
                  ? gt("Plan")
                  : interactionMode === "debug"
                    ? gt("Debug")
                    : gt("Default")}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Environment</T>
              </p>
              <p className="font-medium text-foreground">
                {formatEnvironmentLabel(envMode, envState)}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-ui leading-snug text-muted-foreground">
                <T>Branch</T>
              </p>
              <p className="font-medium text-foreground">{branch ?? gt("Unknown")}</p>
            </div>
          </div>

          <div className="space-y-3 rounded-card border border-border/60 bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-ui leading-snug text-muted-foreground">
                  <T>Context Window</T>
                </p>
                <p className="text-ui leading-snug text-muted-foreground">
                  <T>Latest usage reported by the active thread.</T>
                </p>
                {pendingContextWindowLabel ? (
                  <p className="text-ui leading-snug text-muted-foreground">
                    <T>Current session:</T> {activeContextWindowLabel ?? gt("Unknown")}
                    <T>. Next turn:</T> {pendingContextWindowLabel}.
                  </p>
                ) : null}
              </div>
              {contextWindow ? (
                <ContextWindowMeter
                  usage={contextWindow}
                  cumulativeCostUsd={cumulativeCostUsd}
                  activeWindowLabel={activeContextWindowLabel}
                  pendingWindowLabel={pendingContextWindowLabel}
                />
              ) : null}
            </div>
            <div className="grid gap-3 text-ui-lg leading-snug sm:grid-cols-2">
              {contextWindow ? (
                <>
                  <div>
                    <p className="text-muted-foreground">
                      <T>Used</T>
                    </p>
                    <p className="font-medium text-foreground">
                      {formatContextWindowTokens(contextWindow.usedTokens)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">
                      <T>Remaining</T>
                    </p>
                    <p className="font-medium text-foreground">
                      {formatContextWindowTokens(contextWindow.remainingTokens)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">
                      <T>Window</T>
                    </p>
                    <p className="font-medium text-foreground">
                      {formatContextWindowTokens(contextWindow.maxTokens)}
                    </p>
                  </div>
                </>
              ) : (
                <div>
                  <p className="text-muted-foreground">
                    <T>Context usage</T>
                  </p>
                  <p className="font-medium text-foreground">
                    <T>Not reported yet</T>
                  </p>
                </div>
              )}
              <div>
                <p className="text-muted-foreground">
                  <T>Cost</T>
                </p>
                <p className="font-medium text-foreground">
                  {cumulativeCostUsd !== null
                    ? formatCostUsd(cumulativeCostUsd)
                    : gt("Not available")}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-2 rounded-card border border-border/60 bg-card p-4">
            <p className="text-ui leading-snug text-muted-foreground">
              <T>Rate Limits</T>
            </p>
            {rateLimitStatus ? (
              <p className="text-ui leading-snug text-foreground">
                {formatRateLimitMessage(rateLimitStatus)}
              </p>
            ) : (
              <p className="text-ui leading-snug text-muted-foreground">
                <T>No active rate-limit warning for this thread.</T>
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button type="button" size="sm" onClick={() => onOpenChange(false)}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
