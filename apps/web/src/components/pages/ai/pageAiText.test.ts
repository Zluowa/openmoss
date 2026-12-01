import { afterEach, describe, expect, it } from "vitest";

import { MOSS_MANAGED_SESSION_RENEWED_MESSAGE } from "@moss/shared/mossManagedSession";

import { setActiveLocale } from "~/i18n/catalog";

import { pageAiErrorText, pageAiText } from "./pageAiText";

afterEach(() => setActiveLocale("en"));

describe("pageAiErrorText", () => {
  it("turns a provider's technical error into a plain next step", () => {
    const raw =
      "Error: Provider adapter validation failed (codex) in thread.turn.start: Provider instance 'Moss' is disabled in Settings > Providers.";
    const en = pageAiText();
    expect(pageAiErrorText(raw, en)).toBe(en.failedAgentOff);
    expect(pageAiErrorText(undefined, en)).toBe(en.failedOther);
    setActiveLocale("zh-CN");
    const zh = pageAiText();
    expect(pageAiErrorText(raw, zh)).toBe(zh.failedAgentOff);
    expect(pageAiErrorText("provider session start exceeded its deadline", zh)).toBe(zh.failedSlow);
    expect(pageAiErrorText("Error: something broke", zh)).toBe(zh.failedOther);
  });

  it("keeps Moss's own messages", () => {
    const en = pageAiText();
    expect(pageAiErrorText(en.saveFirst, en)).toBe(en.saveFirst);
    setActiveLocale("zh-CN");
    const zh = pageAiText();
    expect(pageAiErrorText(zh.saveFirst, zh)).toBe(zh.saveFirst);
  });

  it("tells a signed-in person to try again after a Moss lane 401, and only a signed-out one to sign in", () => {
    const raw =
      "Failed to authenticate. API Error: 401 The Moss account session is invalid or expired.";
    const en = pageAiText();
    expect(pageAiErrorText(raw, en)).toBe(en.failedMossSession);
    expect(pageAiErrorText(raw, en, { signedOut: false })).toBe(en.failedMossSession);
    expect(pageAiErrorText(raw, en, { signedOut: true })).toBe(en.failedSignIn);
    expect(pageAiErrorText(MOSS_MANAGED_SESSION_RENEWED_MESSAGE, en)).toBe(en.failedMossSession);
  });
});
