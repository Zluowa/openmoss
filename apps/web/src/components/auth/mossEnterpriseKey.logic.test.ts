import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  mossEnterpriseKeyErrorMessage,
  mossEnterpriseKeyStatusNotice,
  validateMossEnterpriseKeyInput,
} from "./mossEnterpriseKey.logic";
import { setActiveLocale } from "~/i18n/catalog";

// These cases read the Chinese copy.
beforeEach(() => setActiveLocale("zh-CN"));
afterEach(() => setActiveLocale("en"));

const KEY = `moss_sk_${"a".repeat(43)}`;

describe("enterprise key input", () => {
  it("accepts a pasted key with surrounding whitespace", () => {
    expect(validateMossEnterpriseKeyInput(`  ${KEY} `)).toBeNull();
  });

  it("rejects provider keys and partial keys", () => {
    expect(validateMossEnterpriseKeyInput("")).toBe("请输入企业密钥。");
    expect(validateMossEnterpriseKeyInput("sk-or-v1-abc")).toBe("密钥格式不对。");
    expect(validateMossEnterpriseKeyInput(KEY.slice(0, 20))).toBe("密钥格式不对。");
    expect(validateMossEnterpriseKeyInput(`${KEY}\n`)).toBe("密钥只能是一行。");
  });

  it("maps server error codes without echoing server text", () => {
    expect(mossEnterpriseKeyErrorMessage({ code: "key_rejected", message: "raw" })).toContain(
      "已停用",
    );
    expect(mossEnterpriseKeyErrorMessage(new Error("Failed to sign in"))).toBe(
      "暂时无法用企业密钥登录，请重试。",
    );
  });

  it("warns about a saved key the gateway no longer accepts, not about a network blip", () => {
    expect(mossEnterpriseKeyStatusNotice("auth-denied")).toContain("停用");
    expect(mossEnterpriseKeyStatusNotice("no-entitlement")).toContain("额度");
    expect(mossEnterpriseKeyStatusNotice("transport-degraded")).toBeNull();
    expect(mossEnterpriseKeyStatusNotice("ready")).toBeNull();
    expect(mossEnterpriseKeyStatusNotice(undefined)).toBeNull();
  });
});
