import { describe, expect, it } from "vitest";

import {
  clampUsagePercent,
  filterNonMonetaryUsageLines,
  formatUsedPercent,
  hasCurrencyAmount,
  usageToneFromUsed,
  usedFraction,
  usedPercentFromRatio,
  usedPercentFromRemaining,
} from "./mossUsage";

describe("mossUsage percent-used helpers", () => {
  it("clamps percentages and converts remaining or ratio into percent used", () => {
    expect(clampUsagePercent(-12)).toBe(0);
    expect(clampUsagePercent(17.4)).toBe(17);
    expect(clampUsagePercent(17.6)).toBe(18);
    expect(clampUsagePercent(145)).toBe(100);
    expect(clampUsagePercent(Number.NaN)).toBe(0);

    expect(usedPercentFromRemaining(83)).toBe(17);
    expect(usedPercentFromRemaining(100)).toBe(0);
    expect(usedPercentFromRemaining(0)).toBe(100);
    expect(usedPercentFromRemaining(-5)).toBe(100);
    expect(usedPercentFromRemaining(120)).toBe(0);

    expect(usedPercentFromRatio(166_700, 1_000_000)).toBe(17);
    expect(usedPercentFromRatio(0, 0)).toBe(0);
    expect(usedFraction(63)).toBe(0.63);
    expect(usedFraction(140)).toBe(1);
  });

  it("maps used percent to tone and bilingual labels without currency symbols", () => {
    expect(usageToneFromUsed(74)).toBe("healthy");
    expect(usageToneFromUsed(75)).toBe("warning");
    expect(usageToneFromUsed(89)).toBe("warning");
    expect(usageToneFromUsed(90)).toBe("danger");

    const zh = formatUsedPercent(17, "zh");
    const en = formatUsedPercent(17, "en");
    expect(zh).toBe("已使用 17%");
    expect(en).toBe("17% used");
    expect(hasCurrencyAmount(zh)).toBe(false);
    expect(hasCurrencyAmount(en)).toBe(false);
  });

  it("filters monetary usage lines containing currency symbols or codes", () => {
    const lines = [
      { label: "Extra usage", value: "$12.40 / $50.00" },
      { label: "Balance", value: "¥28.00" },
      { label: "Spend", value: "100 CNY" },
      { label: "Credit", value: "15 USD" },
      { label: "消费", value: "20 元" },
      { label: "Plan", value: "Pro" },
      { label: "Context", value: "166.7k/1M tokens" },
    ];
    expect(filterNonMonetaryUsageLines(lines)).toEqual([
      { label: "Plan", value: "Pro" },
      { label: "Context", value: "166.7k/1M tokens" },
    ]);
  });
});
