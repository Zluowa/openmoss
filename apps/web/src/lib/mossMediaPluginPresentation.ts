// FILE: mossMediaPluginPresentation.ts
// Purpose: Shows Moss's own image, video and Canvas plugins and their skills in the
//          person's UI language. Their manifests are English; plugin rows and skill
//          lists render descriptions as third-party text the page never translates,
//          so the copy is swapped where plugin and skill listings enter the renderer.
// Layer: Web presentation helper (pure).

import type {
  ProviderListPluginsResult,
  ProviderListSkillsResult,
  ProviderPluginDescriptor,
  ProviderReadPluginResult,
  ProviderSkillDescriptor,
} from "@moss/contracts";
import {
  MOSS_DEVELOPER_PLUGIN_COPY,
  MOSS_DEVELOPER_PLUGIN_NAME,
  MOSS_DEVELOPER_SKILLS,
} from "@moss/shared/mossDeveloperPlugin";
import { MOSS_GUIDE_PLUGIN_NAME, MOSS_GUIDE_SKILLS } from "@moss/shared/mossGuidePlugin";
import {
  MOSS_CANVAS_SKILL_DESCRIPTION,
  mossMediaPlugin,
  mossMediaSkillDescription,
} from "@moss/shared/mossMediaPlugins";

import { msg } from "gt-react";

import { m, SOURCE_LOCALE } from "~/i18n/catalog";
import { sharedCopy } from "~/lib/sharedCopy";
import type { MossLocaleCode } from "~/uiLocale";

const MOSS_BUNDLED_MARKETPLACE = "moss-bundled";
const MOSS_PLUGIN_CREATOR_NAME = "moss-plugin-creator";
const MOSS_WEB_BUILDER_NAME = "moss-web-builder";

const BUNDLED_UTILITY_PLUGINS = {
  [MOSS_PLUGIN_CREATOR_NAME]: {
    displayName: msg("Plugin Creator"),
    shortDescription: msg("Create and validate plugins and skills"),
    longDescription: msg("Create and validate native plugins and skills in your workspace."),
    defaultPrompt: [msg("Help me create a plugin.")],
    skillName: "plugin-creator",
  },
  [MOSS_WEB_BUILDER_NAME]: {
    displayName: msg("Moss Web App Builder"),
    shortDescription: msg("Build and verify production-quality web interfaces"),
    longDescription: msg(
      "A Moss-owned workflow for inspecting an existing web stack, implementing focused UI changes, and verifying the real interaction path in a browser.",
    ),
    capabilities: [msg("Build web interfaces"), msg("Run browser QA"), msg("Verify interactions")],
    defaultPrompt: [
      msg(
        "Build or improve this web experience, preserve the existing stack, and verify the real interaction path in a browser.",
      ),
    ],
    skillName: "web-app-builder",
  },
} as const;

const OFFICIAL_SKILLS = [...MOSS_GUIDE_SKILLS, ...MOSS_DEVELOPER_SKILLS];

function isMossBundledPlugin(plugin: ProviderPluginDescriptor): boolean {
  return plugin.id === `${plugin.name}@${MOSS_BUNDLED_MARKETPLACE}`;
}

export function localizeMossMediaPlugin(
  plugin: ProviderPluginDescriptor,
  locale: MossLocaleCode,
): ProviderPluginDescriptor {
  if (locale === SOURCE_LOCALE || !plugin.interface || !isMossBundledPlugin(plugin)) return plugin;
  if (plugin.name === MOSS_DEVELOPER_PLUGIN_NAME) {
    const { en, zhCN } = MOSS_DEVELOPER_PLUGIN_COPY;
    return {
      ...plugin,
      interface: {
        ...plugin.interface,
        displayName: sharedCopy(en.displayName, zhCN.displayName, locale),
        shortDescription: sharedCopy(en.shortDescription, zhCN.shortDescription, locale),
        longDescription: sharedCopy(en.longDescription, zhCN.longDescription, locale),
        capabilities: en.capabilities.map((text, index) =>
          sharedCopy(text, zhCN.capabilities[index] ?? text, locale),
        ),
        defaultPrompt: en.defaultPrompt.map((text, index) =>
          sharedCopy(text, zhCN.defaultPrompt[index] ?? text, locale),
        ),
      },
    };
  }
  if (plugin.name === MOSS_PLUGIN_CREATOR_NAME) {
    const copy = BUNDLED_UTILITY_PLUGINS[MOSS_PLUGIN_CREATOR_NAME];
    return {
      ...plugin,
      interface: {
        ...plugin.interface,
        displayName: m(copy.displayName, { $locale: locale }),
        shortDescription: m(copy.shortDescription, { $locale: locale }),
        longDescription: m(copy.longDescription, { $locale: locale }),
        defaultPrompt: copy.defaultPrompt.map((text) => m(text, { $locale: locale })),
      },
    };
  }
  if (plugin.name === MOSS_WEB_BUILDER_NAME) {
    const copy = BUNDLED_UTILITY_PLUGINS[MOSS_WEB_BUILDER_NAME];
    return {
      ...plugin,
      interface: {
        ...plugin.interface,
        displayName: m(copy.displayName, { $locale: locale }),
        shortDescription: m(copy.shortDescription, { $locale: locale }),
        longDescription: m(copy.longDescription, { $locale: locale }),
        capabilities: copy.capabilities.map((text) => m(text, { $locale: locale })),
        defaultPrompt: copy.defaultPrompt.map((text) => m(text, { $locale: locale })),
      },
    };
  }
  const spec = mossMediaPlugin(plugin.name);
  if (!spec) return plugin;
  return {
    ...plugin,
    interface: {
      ...plugin.interface,
      displayName: sharedCopy(spec.en.displayName, spec.zhCN.displayName, locale),
      shortDescription: sharedCopy(spec.en.shortDescription, spec.zhCN.shortDescription, locale),
      longDescription: sharedCopy(spec.en.longDescription, spec.zhCN.longDescription, locale),
      defaultPrompt: [sharedCopy(spec.en.defaultPrompt, spec.zhCN.defaultPrompt, locale)],
    },
  };
}

// Moss's own guide and developer skills, wherever an agent lists the copy Moss wrote: from its
// plugin, from ~/.moss/skills, or any folder holding Moss's own text (English, or the Chinese
// line it was shown in). A user's skill of the same name is their own text.
function mossOfficialSkillCopy(skill: ProviderSkillDescriptor) {
  const [pluginName = "", skillName = pluginName] = skill.name.split(":");
  const officialSkill = OFFICIAL_SKILLS.find((candidate) => candidate.name === skillName);
  if (!officialSkill) return null;
  const normalizedPath = skill.path.replaceAll("\\", "/");
  const description = skill.description?.trim();
  return normalizedPath.includes(MOSS_BUNDLED_MARKETPLACE) ||
    `${normalizedPath}/`.includes(`/.moss/skills/${officialSkill.name}/`) ||
    description === officialSkill.description.trim() ||
    description === officialSkill.shortDescription.zhCN
    ? officialSkill
    : null;
}

/** The Moss plugin a skill is Moss's own copy of (its mark is that plugin's), else null. */
export function mossOwnSkillPluginName(skill: ProviderSkillDescriptor): string | null {
  const officialSkill = mossOfficialSkillCopy(skill);
  if (officialSkill) {
    return MOSS_GUIDE_SKILLS.includes(officialSkill)
      ? MOSS_GUIDE_PLUGIN_NAME
      : MOSS_DEVELOPER_PLUGIN_NAME;
  }
  const [pluginName = "", skillName = pluginName] = skill.name.split(":");
  const spec = pluginName === skillName ? mossMediaPlugin(pluginName) : undefined;
  return spec && skill.path.replaceAll("\\", "/").includes(MOSS_BUNDLED_MARKETPLACE)
    ? pluginName
    : null;
}

/** A Moss media/official bundled skill as Codex lists it: `moss-imagegen` or `moss-imagegen:moss-imagegen`. */
export function localizeMossMediaSkill(
  skill: ProviderSkillDescriptor,
  locale: MossLocaleCode,
): ProviderSkillDescriptor {
  if (locale === SOURCE_LOCALE) return skill;
  const [pluginName = "", skillName = pluginName] = skill.name.split(":");
  const normalizedPath = skill.path.replaceAll("\\", "/");
  const officialSkill = mossOfficialSkillCopy(skill);
  if (officialSkill) {
    const { displayName, shortDescription } = officialSkill;
    const summary = sharedCopy(shortDescription.en, shortDescription.zhCN, locale);
    return {
      ...skill,
      description: summary,
      interface: {
        ...skill.interface,
        displayName: sharedCopy(displayName.en, displayName.zhCN, locale),
        shortDescription: summary,
      },
    };
  }
  const utilityEntry = Object.values(BUNDLED_UTILITY_PLUGINS).find(
    (candidate) => candidate.skillName === skillName,
  );
  if (
    utilityEntry &&
    (normalizedPath.includes(MOSS_BUNDLED_MARKETPLACE) ||
      `${normalizedPath}/`.includes(`/.moss/skills/${utilityEntry.skillName}/`))
  ) {
    const summary = m(utilityEntry.shortDescription, { $locale: locale });
    return {
      ...skill,
      description: summary,
      interface: {
        ...skill.interface,
        displayName: m(utilityEntry.displayName, { $locale: locale }),
        shortDescription: summary,
      },
    };
  }
  const spec = pluginName === skillName ? mossMediaPlugin(pluginName) : undefined;
  // Only the copy Moss wrote from its own marketplace, never a same-named user skill.
  if (!spec || !normalizedPath.includes(MOSS_BUNDLED_MARKETPLACE)) return skill;
  return {
    ...skill,
    description:
      spec.kind === "canvas"
        ? sharedCopy(MOSS_CANVAS_SKILL_DESCRIPTION.en, MOSS_CANVAS_SKILL_DESCRIPTION.zhCN, locale)
        : sharedCopy(
            mossMediaSkillDescription(spec, "en"),
            mossMediaSkillDescription(spec, "zhCN"),
            locale,
          ),
    interface: {
      ...skill.interface,
      displayName: sharedCopy(spec.en.displayName, spec.zhCN.displayName, locale),
      shortDescription: sharedCopy(spec.en.shortDescription, spec.zhCN.shortDescription, locale),
    },
  };
}

export function localizeMossMediaPluginsResult(
  result: ProviderListPluginsResult,
  locale: MossLocaleCode,
): ProviderListPluginsResult {
  if (locale === SOURCE_LOCALE) return result;
  return {
    ...result,
    marketplaces: result.marketplaces.map((marketplace) =>
      marketplace.name === MOSS_BUNDLED_MARKETPLACE
        ? {
            ...marketplace,
            plugins: marketplace.plugins.map((plugin) => localizeMossMediaPlugin(plugin, locale)),
          }
        : marketplace,
    ),
  };
}

export function localizeMossMediaPluginDetail(
  result: ProviderReadPluginResult,
  locale: MossLocaleCode,
): ProviderReadPluginResult {
  if (locale === SOURCE_LOCALE || result.plugin.marketplaceName !== MOSS_BUNDLED_MARKETPLACE)
    return result;
  const summary = localizeMossMediaPlugin(result.plugin.summary, locale);
  return {
    ...result,
    plugin: {
      ...result.plugin,
      summary,
      description: summary.interface?.longDescription ?? result.plugin.description,
      skills: result.plugin.skills.map((skill) => localizeMossMediaSkill(skill, locale)),
    },
  };
}

export function localizeMossMediaSkillsResult(
  result: ProviderListSkillsResult,
  locale: MossLocaleCode,
): ProviderListSkillsResult {
  if (locale === SOURCE_LOCALE) return result;
  return { ...result, skills: result.skills.map((skill) => localizeMossMediaSkill(skill, locale)) };
}
