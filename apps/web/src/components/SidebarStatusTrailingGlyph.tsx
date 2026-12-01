// FILE: SidebarStatusTrailingGlyph.tsx
// Purpose: Keep thread status and draft glyphs identical across classic and Activity sidebar rows.
// Layer: Sidebar UI primitive

import { StatusDot } from "~/components/ui/status-chip";
import { ClockIcon, PencilIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { threadStatusLabelText, type ThreadStatusPill } from "./Sidebar.logic";
import { ThreadBackgroundWorkSpinner, ThreadRunningSpinner } from "./ThreadRunningSpinner";
import { useGT } from "gt-react";

export function SidebarUnreadCompletionGlyph({ className }: { className?: string }) {
  const gt = useGT();

  return (
    <span
      role="img"
      aria-label={gt("Unread completion")}
      className={cn("size-[7px] shrink-0 rounded-full bg-[var(--color-text-accent)]", className)}
    />
  );
}

/** Quiet marker for a chat whose composer holds a message the user has not sent yet. */
export function SidebarDraftGlyph({ className }: { className?: string }) {
  const gt = useGT();

  return (
    <span
      role="img"
      aria-label={gt("Unsent draft")}
      title={gt("Unsent draft")}
      className={cn("inline-flex shrink-0 text-orange-500/85 dark:text-orange-300/85", className)}
    >
      <PencilIcon className="size-3" aria-hidden />
    </span>
  );
}

export function SidebarStatusTrailingGlyph({ status }: { status: ThreadStatusPill }) {
  const gt = useGT();

  if (status.label === "Completed") {
    return <SidebarUnreadCompletionGlyph />;
  }
  if (status.label === "Reminder") {
    return (
      <span
        role="img"
        aria-label={gt("Snooze reminder")}
        className="inline-flex shrink-0 text-info"
      >
        <ClockIcon className="size-3" aria-hidden />
      </span>
    );
  }
  if (status.label === "In Background") {
    const count = status.backgroundTaskCount ?? 0;
    const title =
      count > 0
        ? gt("In background · {count, plural, one {# task} other {# tasks}}", { count })
        : gt("In background");
    return (
      <span role="img" aria-label={title} title={title} className="inline-flex shrink-0">
        <ThreadBackgroundWorkSpinner />
      </span>
    );
  }
  // A loading task row paints the gray spinner, including while the
  // awaiting-approval chip is up.
  // The solid green dot is the host-connection mark, not this slot.
  if (status.label === "Pending Approval" || status.pulse) {
    // Compact: 20px slot, 14px glyph, muted ink.
    return (
      <span
        role="img"
        aria-label={threadStatusLabelText(status.label)}
        className="relative inline-flex size-5 shrink-0 items-center justify-center text-foreground/70"
      >
        <ThreadRunningSpinner />
      </span>
    );
  }
  return (
    <StatusDot
      role="img"
      aria-label={threadStatusLabelText(status.label)}
      className={status.dotClass}
    />
  );
}
