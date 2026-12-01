import { describe, expect, it } from "vitest";

import { parseBoardItem } from "./itemData";

describe("parseBoardItem cover", () => {
  const base = { version: 1, canvasProjectKey: "space-board-abc" };

  it("keeps a JPEG data URL cover", () => {
    const cover = "data:image/jpeg;base64,AAAA";
    expect(parseBoardItem({ ...base, cover }).cover).toBe(cover);
  });

  it("drops a cover that is not a JPEG data URL or is too large", () => {
    expect(parseBoardItem({ ...base, cover: "https://example.com/a.jpg" }).cover).toBeUndefined();
    expect(
      parseBoardItem({ ...base, cover: `data:image/jpeg;base64,${"A".repeat(600_001)}` }).cover,
    ).toBeUndefined();
  });
});
