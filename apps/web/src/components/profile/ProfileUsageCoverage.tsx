// FILE: ProfileUsageCoverage.tsx
// Purpose: Disclose missing provider telemetry beside profile rankings and exports.
// Layer: web profile feature.

import type { ProviderKind } from "@moss/contracts";
import { formatProviderLabel } from "./profileFormatting";
import { T } from "gt-react";

export function ProfileUsageCoverage({
  unavailableProviders,
  className = "text-ui leading-snug text-muted-foreground",
}: {
  readonly unavailableProviders: ReadonlyArray<ProviderKind>;
  readonly className?: string;
}) {
  if (unavailableProviders.length === 0) {
    return null;
  }
  return (
    <p className={className}>
      <T>Token usage is unavailable or zero for</T>{" "}
      {unavailableProviders.map(formatProviderLabel).join(", ")}
      <T>
        . Percentages reflect tracked tokens only. Their turns still count toward activity totals.
      </T>
    </p>
  );
}
