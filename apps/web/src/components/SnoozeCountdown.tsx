// FILE: SnoozeCountdown.tsx
// Purpose: Live "Returns <time> · 28 min left" label for a snoozed chat.
// Layer: Shared UI component
// Exports: SnoozeCountdown

import { useNowMs } from "../hooks/useNowMs";
import { formatSnoozeRemainingTime } from "../lib/relativeTime";
import { formatSnoozeDeadline } from "../lib/threadSnooze";
import { useGT } from "gt-react";

/** Ticks on its own so the surrounding row or notice does not re-render every interval. */
export function SnoozeCountdown({ snoozedUntil }: { snoozedUntil: string }) {
  const gt = useGT();

  const nowMs = useNowMs(true, 15_000);
  return gt("Returns {snoozeDeadline} · {snoozeRemainingTime}", {
    snoozeDeadline: formatSnoozeDeadline(snoozedUntil),
    snoozeRemainingTime: formatSnoozeRemainingTime(snoozedUntil, nowMs),
  });
}
