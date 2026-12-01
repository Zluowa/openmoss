import { T } from "gt-react";
import type { MossImageJob } from "~/lib/mossImagesClient";

/** How a generation counts against the account's usage. Usage reads as a share, never as money. */
export function MossImageBilling({ job }: { readonly job: MossImageJob }) {
  switch (job.billingStatus) {
    case "captured":
      return (
        <span>
          <T>Counted toward usage</T>
        </span>
      );
    case "exempt":
      return (
        <span>
          <T>Not counted toward usage</T>
        </span>
      );
    case "released":
      return (
        <span>
          <T>Usage returned</T>
        </span>
      );
    case "pending":
    case "unknown":
      return (
        <span>
          <T>Usage pending</T>
        </span>
      );
    default:
      return null;
  }
}
