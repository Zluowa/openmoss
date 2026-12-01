// FILE: SubagentRunningChip.tsx
// Purpose: Small floating "N running ↑" chip above the composer, shown while the
// transcript card of the subagents still at work is scrolled out of view; a
// click scrolls back to that card.
// Layer: Chat transcript UI
// Exports: SubagentRunningChip

import { pluralize } from "@moss/shared/text";

import { ArrowDownIcon, ArrowUpIcon } from "~/lib/icons";
import { subagentStatusTextToneClassName } from "~/lib/subagentPresentation";
import { cn } from "~/lib/utils";
import { LiveStatusSpinner } from "../ui/spinner";
import { useGT } from "gt-react";

export function SubagentRunningChip({
  runningCount,
  direction,
  visible,
  onClick,
}: {
  runningCount: number;
  /** Where the card is relative to the viewport. */
  direction: "above" | "below";
  visible: boolean;
  onClick: () => void;
}) {
  const gt = useGT();

  const Arrow = direction === "below" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <button
      type="button"
      data-testid="subagent-running-chip"
      data-scroll-anchor-ignore
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      aria-label={gt(
        "{runningCount} {value, plural, one {subagent} other {subagents}} running, show {value2, plural, one {it} other {them}}",
        {
          runningCount,
          value: runningCount,
          value2: runningCount,
        },
      )}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-full border border-[color:var(--color-border)] bg-[var(--color-background-elevated-primary-opaque)] py-1 pr-2 pl-2.5 text-ui-sm text-foreground/85 backdrop-blur-md hover:cursor-interaction",
        "hover:bg-[image:linear-gradient(var(--color-background-elevated-secondary),var(--color-background-elevated-secondary))]",
        visible ? "pointer-events-auto" : "pointer-events-none",
      )}
    >
      <LiveStatusSpinner
        className={cn("size-3 shrink-0", subagentStatusTextToneClassName("running"))}
      />
      <span className="tabular-nums">{runningCount} running</span>
      <span aria-hidden="true" className="h-3 w-px bg-[var(--color-border)]" />
      <Arrow aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
    </button>
  );
}
