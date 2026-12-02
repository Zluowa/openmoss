import type { ProviderPluginDescriptor, ProviderSkillDescriptor } from "@moss/contracts";
import { msg } from "gt-react";
import { afterEach, describe, expect, it } from "vitest";

import { m, setActiveLocale } from "~/i18n/catalog";
import { formatMossTranslation, translateMoss } from "~/localization";
import { localizeMossMediaPlugin, localizeMossMediaSkill } from "~/lib/mossMediaPluginPresentation";
import { RUNNING_WORK_QUIT_LABELS } from "~/lib/runningChatsQuitConfirmation";
import { runtimeModePresentation } from "~/lib/runtimeMode";
import { FORK_THREAD_TARGET_LABELS } from "~/lib/threadFork";
import { REPO_DIFF_SCOPE_LABELS } from "~/repoDiffScopeStore";

const HAS_HAN = /[\u4e00-\u9fff]/u;

afterEach(() => {
  setActiveLocale("en");
});

describe("zh-CN menu localization regressions", () => {
  it("localizes every permission menu label and provider description in zh-CN", () => {
    setActiveLocale("zh-CN");
    for (const provider of ["codex", "claudeAgent", "cursor", undefined] as const) {
      for (const mode of ["approval-required", "auto", "full-access"] as const) {
        const presentation = runtimeModePresentation(mode, provider, "zh-CN");
        expect(presentation.label).toMatch(HAS_HAN);
        expect(presentation.description).toMatch(HAS_HAN);
        expect(presentation.description).not.toContain("Read-only sandbox");
        expect(presentation.description).not.toContain("No sandbox");
        expect(presentation.description).not.toContain("Auto mode:");
      }
    }
  });

  it("localizes Settings Account Realtime Voice and bundled Plugin Creator in zh-CN", () => {
    const realtimeTitle = translateMoss("zh-CN", "mossPay.realtime.title");
    expect(realtimeTitle).toMatch(HAS_HAN);
    expect(realtimeTitle).not.toContain("Realtime Voice");

    const realtimePlan = formatMossTranslation("zh-CN", "mossPay.catalog.realtimePlan", {
      minutes: 60,
      sessions: 10,
    });
    expect(realtimePlan).toMatch(HAS_HAN);
    expect(realtimePlan).not.toContain("Realtime Voice");

    const pluginCreator = {
      id: "moss-plugin-creator@moss-bundled",
      name: "moss-plugin-creator",
      interface: {
        displayName: "Plugin Creator",
        shortDescription: "Create and validate plugins and skills",
        longDescription: "Create and validate native plugins and skills in your workspace.",
        defaultPrompt: ["Help me create a plugin."],
      },
    } as unknown as ProviderPluginDescriptor;

    const localizedPlugin = localizeMossMediaPlugin(pluginCreator, "zh-CN");
    expect(localizedPlugin.interface?.displayName).toMatch(HAS_HAN);
    expect(localizedPlugin.interface?.shortDescription).toMatch(HAS_HAN);
    expect(localizedPlugin.interface?.displayName).not.toBe("Plugin Creator");

    const localizedSkill = localizeMossMediaSkill(
      {
        name: "moss-plugin-creator:plugin-creator",
        path: "C:/home/plugins/cache/moss-bundled/moss-plugin-creator/skills/plugin-creator/SKILL.md",
        enabled: true,
        description: "Create and validate plugins and skills",
      } as ProviderSkillDescriptor,
      "zh-CN",
    );
    expect(localizedSkill.interface?.displayName).toMatch(HAS_HAN);
    expect(localizedSkill.description).toMatch(HAS_HAN);
  });

  it("localizes shared menu label tables in zh-CN", () => {
    setActiveLocale("zh-CN");
    for (const label of [
      ...Object.values(FORK_THREAD_TARGET_LABELS),
      ...Object.values(RUNNING_WORK_QUIT_LABELS),
      ...Object.values(REPO_DIFF_SCOPE_LABELS),
    ]) {
      expect(label).toMatch(HAS_HAN);
    }
  });

  it("uses 定时任务 consistently for Automations in zh-CN", () => {
    expect(m(msg("Automations"), { $locale: "zh-CN" })).toBe("定时任务");
    expect(translateMoss("zh-CN", "sidebar.automations")).toBe("定时任务");
    expect(translateMoss("zh-CN", "automations.title")).toBe("定时任务");
    expect(translateMoss("zh-CN", "mossApps.automations.name")).toBe("定时任务");
    expect(translateMoss("zh-CN", "settings.usage.analytics.origin.automation")).toBe("定时任务");
  });
});
