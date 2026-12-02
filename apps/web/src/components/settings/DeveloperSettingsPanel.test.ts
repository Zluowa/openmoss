import { describe, expect, it } from "vitest";

import { classifyDeveloperKeysLoadError } from "./DeveloperSettingsPanel";

describe("classifyDeveloperKeysLoadError", () => {
  it("recognizes undeployed or unconfigured developer key endpoints", () => {
    expect(
      classifyDeveloperKeysLoadError(new Error("Payment service error: unsupported_endpoint")),
    ).toBe("unsupported");
    expect(classifyDeveloperKeysLoadError(new Error("Payment service returned 404."))).toBe(
      "unsupported",
    );
    expect(classifyDeveloperKeysLoadError(new Error("开发者服务暂未配置，请稍后重试。"))).toBe(
      "unsupported",
    );
  });

  it("recognizes account-unavailable and connection failures separately from generic errors", () => {
    expect(
      classifyDeveloperKeysLoadError(
        new Error("Payment service error: MOSS_DEVELOPER_ACCOUNT_UNAVAILABLE"),
      ),
    ).toBe("account_unavailable");
    expect(
      classifyDeveloperKeysLoadError(
        new Error("The Moss payment service is unreachable right now."),
      ),
    ).toBe("connection");
    expect(classifyDeveloperKeysLoadError(new Error("unexpected"))).toBe("unknown");
  });
});
