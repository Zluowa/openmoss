// FILE: GroupPausedBanner.tsx
// Purpose: Slim notice shown above the coordinator composer while its group is
//          paused; offers a one-click Resume that replays queued wakes server-side.
// Layer: Web component
// Exports: GroupPausedBanner

import type { ProjectId } from "@moss/contracts";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { PauseIcon } from "~/lib/icons";
import { Button } from "~/components/ui/button";
import { useGT, T } from "gt-react";

export function GroupPausedBanner(props: {
  readonly projectId: ProjectId;
  readonly onResume: () => Promise<void>;
}) {
  const gt = useGT();

  const [busy, setBusy] = useState(false);
  return (
    <div
      role="status"
      className={cn(
        "flex items-center gap-2 rounded-control border border-[color:var(--color-border-light)]",
        "bg-[var(--sidebar-accent)]/40 px-3 py-2 text-ui text-muted-foreground",
      )}
    >
      <PauseIcon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">
        <T>This hub is paused.</T>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        className="h-6 shrink-0 px-2 text-ui"
        aria-label={gt("Resume hub {projectId}", { projectId: props.projectId })}
        onClick={() => {
          setBusy(true);
          void props.onResume().finally(() => setBusy(false));
        }}
      >
        <T>Resume</T>
      </Button>
    </div>
  );
}
