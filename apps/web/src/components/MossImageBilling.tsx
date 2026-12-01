import type { MossImageJob } from "~/lib/mossImagesClient";

/** How a generation counts against the account's usage. Usage reads as a share, never as money. */
export function MossImageBilling({ job }: { readonly job: MossImageJob }) {
  switch (job.billingStatus) {
    case "captured":
      return <span>已计入用量</span>;
    case "exempt":
      return <span>本次不计用量</span>;
    case "released":
      return <span>已退回用量</span>;
    case "pending":
    case "unknown":
      return <span>用量待结算</span>;
    default:
      return null;
  }
}
