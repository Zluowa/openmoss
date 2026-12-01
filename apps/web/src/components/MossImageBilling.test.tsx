import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MossImageBilling } from "./MossImageBilling";
import type { MossImageJob } from "~/lib/mossImagesClient";
import { MossLocaleScope } from "~/localization";

const zh = (node: ReactNode) =>
  renderToStaticMarkup(<MossLocaleScope locale="zh-CN">{node}</MossLocaleScope>);

describe("exact media billing display", () => {
  const job: MossImageJob = {
    jobId: "job",
    status: "succeeded",
    prompt: "image",
    createdAt: "2026-10-10T00:00:00Z",
    modelId: "gpt-image",
    imageUrls: [],
    billingStatus: "pending",
    billing: {
      walletKind: "media_cost_v1",
      chargedNanoCny: "0",
      reservedNanoCny: "1",
      creditsCharged: 0,
    },
  };
  it("shows how a job counts against usage, never an amount of money", () => {
    const statuses = ["pending", "captured", "released", "exempt", "unknown"] as const;
    const lines = statuses.map((billingStatus) =>
      zh(
        <MossImageBilling
          job={{ ...job, billingStatus, billing: { ...job.billing, chargedNanoCny: "123000000" } }}
        />,
      ),
    );
    expect(lines).toEqual([
      "<span>用量待结算</span>",
      "<span>已计入用量</span>",
      "<span>已退回用量</span>",
      "<span>本次不计用量</span>",
      "<span>用量待结算</span>",
    ]);
    for (const line of lines) expect(line).not.toMatch(/¥|积分|费用/);
  });
});
