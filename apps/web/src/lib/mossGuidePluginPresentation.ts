// FILE: mossGuidePluginPresentation.ts
// Purpose: Marketplace & detail presentation for the plug-and-play official
//          Moss Guide (`moss-guide@moss-official`) and fallback entries
//          for bundled official plugins (`moss-developer`, `moss-imagegen`,
//          `moss-videogen`, `moss-canvas`) without requiring Codex or an external CLI.
// Layer: Web model (pure)
// Exports: isMossOfficialPlugin, isMossDeveloperPlugin, isMossOfficialManagedPlugin,
//          mossOfficialSkillPreview, mossGuidePluginDescriptor, mossGuidePluginDetail,
//          mossGuidePluginDirectoryEntry, mossDeveloperPluginDescriptor,
//          mossDeveloperPluginDetail, mossDeveloperPluginDirectoryEntry,
//          nextOfficialPluginsUninstalled

import type { ProviderPluginDescriptor, ProviderPluginDetail } from "@moss/contracts";
import {
  MOSS_DEVELOPER_MARKETPLACE_NAME,
  MOSS_DEVELOPER_PLUGIN_COPY,
  MOSS_DEVELOPER_PLUGIN_ID,
  MOSS_DEVELOPER_PLUGIN_NAME,
  MOSS_DEVELOPER_SKILLS,
  mossDeveloperSkillMarkdown,
} from "@moss/shared/mossDeveloperPlugin";
import {
  MOSS_GUIDE_PLUGIN_COPY,
  MOSS_GUIDE_PLUGIN_ID,
  MOSS_GUIDE_PLUGIN_NAME,
  MOSS_GUIDE_SKILLS,
  MOSS_OFFICIAL_MARKETPLACE_NAME,
  mossGuideSkillMarkdown,
  type MossGuidePluginCopy,
} from "@moss/shared/mossGuidePlugin";
import { MOSS_MEDIA_PLUGINS } from "@moss/shared/mossMediaPlugins";

import { msg } from "gt-react";

import type { MossLocaleCode } from "../appSettings";
import { m } from "~/i18n/catalog";
import type { ProviderPluginDirectoryEntry } from "./pluginLibraryModel";

export const MOSS_OFFICIAL_SKILL_URI_PREFIX = `moss-official-plugin://${MOSS_GUIDE_PLUGIN_NAME}/`;
export const MOSS_OFFICIAL_DEVELOPER_SKILL_URI_PREFIX = `moss-official-plugin://${MOSS_DEVELOPER_PLUGIN_NAME}/`;
const MOSS_OFFICIAL_BUILTIN_SOURCE_PREFIX = "moss-official-builtin://";
const MOSS_BUNDLED_MARKETPLACE_NAME = MOSS_DEVELOPER_MARKETPLACE_NAME;

export function isMossOfficialPlugin(plugin: Pick<ProviderPluginDescriptor, "id">): boolean {
  return plugin.id === MOSS_GUIDE_PLUGIN_ID;
}

export function isMossDeveloperPlugin(plugin: Pick<ProviderPluginDescriptor, "id">): boolean {
  return plugin.id === MOSS_DEVELOPER_PLUGIN_ID;
}

export function isMossOfficialFallbackBuiltinPlugin(
  plugin: Pick<ProviderPluginDescriptor, "source">,
): boolean {
  return (
    plugin.source.type === "local" &&
    plugin.source.path.startsWith(MOSS_OFFICIAL_BUILTIN_SOURCE_PREFIX)
  );
}

/** Official plugins whose install/uninstall can be persisted through `serverSettings.officialPlugins`. */
export function isMossOfficialManagedPlugin(
  plugin: Pick<ProviderPluginDescriptor, "id" | "source">,
): boolean {
  return (
    isMossOfficialPlugin(plugin) ||
    (isMossDeveloperPlugin(plugin) && isMossOfficialFallbackBuiltinPlugin(plugin))
  );
}

/** The official plugins' English copy from `@moss/shared`, listed so the catalogs carry it. */
const OFFICIAL_PLUGIN_TEXT: ReadonlySet<string> = new Set([
  msg("Moss Guide"),
  msg("Helps every agent use Moss well and suggest the right plugins"),
  msg(
    "A non-intrusive, uninstallable official guide plugin. It helps any AI CLI inside Moss understand Moss's full capabilities and boundaries, prefer clear visuals and delightful interactive results over walls of text, and proactively search and recommend installable plugins with one-click OAuth/key setup.",
  ),
  msg("Moss capability & boundary map"),
  msg("Visual-first & delight guidance"),
  msg("Proactive plugin discovery & 1-click install cards"),
  msg("Show me what you can do inside Moss with a few practical examples"),
  msg("Find plugins I can connect for email and calendar workflows"),
  msg("Create a visual summary of my priorities for this week"),
  msg("Moss Developer"),
  msg("Build Moss page apps and small tools from one sentence"),
  msg(
    "An official uninstallable Moss app-builder plugin combining product-grade UI craft, zero-friction one-sentence creation, and Moss's built-in runtime. Empower anyone—even with zero coding background—to ship runnable Page Apps and AI tools with zero external API keys by composing Moss UI Kit primitives & widgets (moss-ui-kit) and native capabilities (db, ai, media, voice, chat, mossbot, desktop, files, downloads), plus Personal Moss Developer API Keys when deploying outside the sandbox.",
  ),
  msg("One-sentence full-stack Moss Page Apps & AI mini-apps"),
  msg(
    "Zero-key native capabilities (db, ai, media, voice, chat, mossbot, desktop, files, downloads)",
  ),
  msg(
    "Default-composed Moss UI Kit primitives & widgets (moss-ui-kit) + Developer API Key handbook",
  ),
  msg(
    "Build a pure immersive reader Page App with chapter navigation, voice read-aloud, and zero external keys (keeping AI Q&A inside Moss's universal floating bubble & selection comment card)",
  ),
  msg(
    "Build a smart meeting room Page App with live agenda notes, native voice transcription, and a Mossbot meeting bar",
  ),
  msg(
    "Build a zero-key AI creative studio Page App using moss-ui-kit, Moss db, ai, media, and downloads",
  ),
  msg("Moss Capability Guide"),
  msg("What Moss can do and how to use it well"),
  msg("Proactive Plugin Discovery"),
  msg("Suggests a plugin when a task needs another app"),
  msg("Image Generation"),
  msg("Create and edit images with every Moss image model"),
  msg(
    "Create and edit images on your Moss account. Uses GPT Image 2.5 unless you name another model; covers every image model in Moss Canvas, with each model's cost in Moss credits.",
  ),
  msg("Generate an illustration of a quiet seaside town at sunset"),
  msg("Video Generation"),
  msg("Create videos with every Moss video model"),
  msg(
    "Create videos on your Moss account. Uses Seedance 2.0 Fast unless you name another model; covers every video model in Moss Canvas, with each model's cost in Moss credits.",
  ),
  msg("Generate a short video of waves rolling onto a beach at dawn"),
  msg("Moss Canvas"),
  msg("Lay out and edit this conversation's images on a canvas"),
  msg(
    "Open Moss Canvas, the board where this conversation's generated images and videos are placed, to lay out, compare and edit them.",
  ),
  msg("Open Moss Canvas"),
  msg(
    "Create and edit images with GPT Image models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create and edit images with Seedream models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create and edit images with Nano Banana models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create and edit images with Grok Imagine models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create and edit images with Wan Image models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create videos with Seedance models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create videos with Wan models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create videos with HappyHorse models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create videos with Kling models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
  msg(
    "Create videos with MiniMax models on your Moss account. Each model's cost in Moss credits is listed in the skill.",
  ),
]);

/** Official copy in `locale`; text the list does not know yet stays in English. */
function localizedText(text: string, locale: MossLocaleCode): string {
  return OFFICIAL_PLUGIN_TEXT.has(text) ? m(text, { $locale: locale }) : text;
}

function localizedPluginCopy(copy: MossGuidePluginCopy, locale: MossLocaleCode) {
  return {
    ...copy,
    displayName: localizedText(copy.displayName, locale),
    shortDescription: localizedText(copy.shortDescription, locale),
    longDescription: localizedText(copy.longDescription, locale),
    capabilities: copy.capabilities.map((text) => localizedText(text, locale)),
    defaultPrompt: copy.defaultPrompt.map((text) => localizedText(text, locale)),
  };
}

function localizedCopy(locale: MossLocaleCode) {
  return localizedPluginCopy(MOSS_GUIDE_PLUGIN_COPY.en, locale);
}

function localizedDeveloperCopy(locale: MossLocaleCode) {
  return localizedPluginCopy(MOSS_DEVELOPER_PLUGIN_COPY.en, locale);
}

export function mossGuideOfficialSkillPath(skillName: string): string {
  return `${MOSS_OFFICIAL_SKILL_URI_PREFIX}${skillName}/SKILL.md`;
}

export function mossDeveloperOfficialSkillPath(skillName: string): string {
  return `${MOSS_OFFICIAL_DEVELOPER_SKILL_URI_PREFIX}${skillName}/SKILL.md`;
}

/** Synthesizes SKILL.md preview content for `moss-guide` & `moss-developer` bundled skills even when uninstalled. */
export function mossOfficialSkillPreview(path: string): { contents: string } | null {
  if (path.startsWith(MOSS_OFFICIAL_SKILL_URI_PREFIX)) {
    const rest = path.slice(MOSS_OFFICIAL_SKILL_URI_PREFIX.length);
    const slashIndex = rest.indexOf("/");
    const skillName = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const spec = MOSS_GUIDE_SKILLS.find((candidate) => candidate.name === skillName);
    if (!spec) return null;
    return { contents: mossGuideSkillMarkdown(spec) };
  }
  if (path.startsWith(MOSS_OFFICIAL_DEVELOPER_SKILL_URI_PREFIX)) {
    const rest = path.slice(MOSS_OFFICIAL_DEVELOPER_SKILL_URI_PREFIX.length);
    const slashIndex = rest.indexOf("/");
    const skillName = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
    const spec = MOSS_DEVELOPER_SKILLS.find((candidate) => candidate.name === skillName);
    if (!spec) return null;
    return { contents: mossDeveloperSkillMarkdown(spec) };
  }
  return null;
}

export function mossGuidePluginDescriptor(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDescriptor {
  const copy = localizedCopy(locale);
  return {
    id: MOSS_GUIDE_PLUGIN_ID,
    remotePluginId: null,
    name: MOSS_GUIDE_PLUGIN_NAME,
    version: "1.0.0",
    localVersion: installed ? "1.0.0" : null,
    shareContext: null,
    availability: "AVAILABLE",
    keywords: ["moss", "guide", "manual", "skills", "plugins", "visual", "使用手册", "插件推荐"],
    source: { type: "remote" },
    installed,
    enabled: installed,
    installPolicy: "AVAILABLE",
    installPolicySource: null,
    authPolicy: "ON_INSTALL",
    interface: {
      displayName: copy.displayName,
      shortDescription: copy.shortDescription,
      longDescription: copy.longDescription,
      developerName: copy.developerName,
      category: copy.category,
      capabilities: [...copy.capabilities],
      websiteUrl: null,
      privacyPolicyUrl: null,
      termsOfServiceUrl: null,
      defaultPrompt: [...copy.defaultPrompt],
      brandColor: null,
      composerIcon: null,
      composerIconUrl: null,
      logo: null,
      logoDark: null,
      logoUrl: null,
      logoUrlDark: null,
      screenshots: [],
      screenshotUrls: [],
    },
  };
}

export function mossGuidePluginDetail(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDetail {
  const summary = mossGuidePluginDescriptor(installed, locale);
  const copy = localizedCopy(locale);
  return {
    marketplaceName: MOSS_OFFICIAL_MARKETPLACE_NAME,
    marketplacePath: null,
    summary,
    shareUrl: null,
    description: copy.longDescription,
    skills: MOSS_GUIDE_SKILLS.map((spec) => ({
      name: spec.name,
      path: mossGuideOfficialSkillPath(spec.name),
      description: localizedText(spec.shortDescription.en, locale),
      enabled: installed,
      scope: "moss",
      interface: {
        displayName: localizedText(spec.displayName.en, locale),
        shortDescription: localizedText(spec.shortDescription.en, locale),
        defaultPrompt: copy.defaultPrompt[0],
      },
    })),
    hooks: [],
    apps: [],
    appTemplates: [],
    mcpServers: [],
  };
}

export function mossGuidePluginDirectoryEntry(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDirectoryEntry {
  return {
    plugin: mossGuidePluginDescriptor(installed, locale),
    marketplaceName: MOSS_OFFICIAL_MARKETPLACE_NAME,
    marketplaceDisplayName: "Moss",
    marketplacePath: null,
    remoteMarketplaceName: MOSS_OFFICIAL_MARKETPLACE_NAME,
    bucket: "moss",
    provenance: "local-or-vertical",
    isFeatured: true,
    createdByYou: false,
    sharedWithYou: false,
  };
}

export function mossDeveloperPluginDescriptor(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDescriptor {
  const copy = localizedDeveloperCopy(locale);
  return {
    id: MOSS_DEVELOPER_PLUGIN_ID,
    remotePluginId: null,
    name: MOSS_DEVELOPER_PLUGIN_NAME,
    version: "1.0.0",
    localVersion: installed ? "1.0.0" : null,
    shareContext: null,
    availability: "AVAILABLE",
    keywords: [
      "moss",
      "developer",
      "app-builder",
      "page-app",
      "ai",
      "moss-ui-kit",
      "voice",
      "Moss 开发者",
      "应用构建",
    ],
    source: {
      type: "local",
      path: `${MOSS_OFFICIAL_BUILTIN_SOURCE_PREFIX}${MOSS_DEVELOPER_PLUGIN_NAME}`,
    },
    installed,
    enabled: installed,
    installPolicy: "AVAILABLE",
    installPolicySource: null,
    authPolicy: "ON_USE",
    interface: {
      displayName: copy.displayName,
      shortDescription: copy.shortDescription,
      longDescription: copy.longDescription,
      developerName: copy.developerName,
      category: copy.category,
      capabilities: [...copy.capabilities],
      websiteUrl: null,
      privacyPolicyUrl: null,
      termsOfServiceUrl: null,
      defaultPrompt: [...copy.defaultPrompt],
      brandColor: null,
      composerIcon: null,
      composerIconUrl: null,
      logo: null,
      logoDark: null,
      logoUrl: null,
      logoUrlDark: null,
      screenshots: [],
      screenshotUrls: [],
    },
  };
}

export function mossDeveloperPluginDetail(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDetail {
  const summary = mossDeveloperPluginDescriptor(installed, locale);
  const copy = localizedDeveloperCopy(locale);
  return {
    marketplaceName: MOSS_BUNDLED_MARKETPLACE_NAME,
    marketplacePath: null,
    summary,
    shareUrl: null,
    description: copy.longDescription,
    skills: MOSS_DEVELOPER_SKILLS.map((spec) => ({
      name: spec.name,
      path: mossDeveloperOfficialSkillPath(spec.name),
      description: localizedText(spec.shortDescription.en, locale),
      enabled: installed,
      scope: "moss",
      interface: {
        displayName: localizedText(spec.displayName.en, locale),
        shortDescription: localizedText(spec.shortDescription.en, locale),
        defaultPrompt: copy.defaultPrompt[0],
      },
    })),
    hooks: [],
    apps: [],
    appTemplates: [],
    mcpServers: [],
  };
}

export function mossDeveloperPluginDirectoryEntry(
  installed: boolean,
  locale: MossLocaleCode,
): ProviderPluginDirectoryEntry {
  return {
    plugin: mossDeveloperPluginDescriptor(installed, locale),
    marketplaceName: MOSS_BUNDLED_MARKETPLACE_NAME,
    marketplaceDisplayName: "Moss",
    marketplacePath: null,
    remoteMarketplaceName: null,
    bucket: "moss",
    provenance: "local-or-vertical",
    isFeatured: true,
    createdByYou: false,
    sharedWithYou: false,
  };
}

export function mossOfficialDefaultPluginFallbackEntries(
  locale: MossLocaleCode,
  existingIds: ReadonlySet<string>,
  options?: { readonly mossDeveloperInstalled?: boolean },
): ProviderPluginDirectoryEntry[] {
  const entries: ProviderPluginDirectoryEntry[] = [];

  if (!existingIds.has(MOSS_DEVELOPER_PLUGIN_ID)) {
    entries.push(
      mossDeveloperPluginDirectoryEntry(options?.mossDeveloperInstalled ?? true, locale),
    );
  }

  for (const media of MOSS_MEDIA_PLUGINS) {
    if (!media.defaultInstalled) continue;
    const id = `${media.name}@${MOSS_BUNDLED_MARKETPLACE_NAME}`;
    if (existingIds.has(id)) continue;
    const copy = {
      displayName: localizedText(media.en.displayName, locale),
      shortDescription: localizedText(media.en.shortDescription, locale),
      longDescription: localizedText(media.en.longDescription, locale),
      defaultPrompt: localizedText(media.en.defaultPrompt, locale),
    };
    entries.push({
      marketplaceName: MOSS_BUNDLED_MARKETPLACE_NAME,
      marketplaceDisplayName: "Moss",
      marketplacePath: null,
      remoteMarketplaceName: null,
      bucket: "moss",
      provenance: "local-or-vertical",
      isFeatured: false,
      createdByYou: false,
      sharedWithYou: false,
      plugin: {
        id,
        remotePluginId: null,
        name: media.name,
        version: "1.0.0",
        localVersion: "1.0.0",
        shareContext: null,
        availability: "AVAILABLE",
        keywords: ["moss", media.kind, media.name],
        source: { type: "local", path: `${MOSS_OFFICIAL_BUILTIN_SOURCE_PREFIX}${media.name}` },
        installed: true,
        enabled: true,
        installPolicy: "INSTALLED_BY_DEFAULT",
        installPolicySource: null,
        authPolicy: "ON_USE",
        interface: {
          displayName: copy.displayName,
          shortDescription: copy.shortDescription,
          longDescription: copy.longDescription,
          developerName: "Moss",
          category: "Creativity",
          capabilities: [copy.shortDescription],
          websiteUrl: null,
          privacyPolicyUrl: null,
          termsOfServiceUrl: null,
          defaultPrompt: [copy.defaultPrompt],
          brandColor: null,
          composerIcon: null,
          composerIconUrl: null,
          logo: null,
          logoDark: null,
          logoUrl: null,
          logoUrlDark: null,
          screenshots: [],
          screenshotUrls: [],
        },
      },
    });
  }

  return entries;
}

export function mossOfficialFallbackPluginDetail(
  plugin: ProviderPluginDescriptor,
  locale: MossLocaleCode,
): ProviderPluginDetail | null {
  if (!isMossOfficialFallbackBuiltinPlugin(plugin)) return null;
  if (plugin.id === MOSS_DEVELOPER_PLUGIN_ID) {
    return mossDeveloperPluginDetail(plugin.installed, locale);
  }
  const media = MOSS_MEDIA_PLUGINS.find((candidate) => candidate.name === plugin.name);
  return {
    marketplaceName: MOSS_BUNDLED_MARKETPLACE_NAME,
    marketplacePath: null,
    summary: plugin,
    shareUrl: null,
    description: media
      ? localizedText(media.en.longDescription, locale)
      : (plugin.interface?.longDescription ?? null),
    skills: [],
    hooks: [],
    apps: [],
    appTemplates: [],
    mcpServers: [],
  };
}

export function nextOfficialPluginsUninstalled(
  current: ReadonlyArray<string> | undefined,
  pluginId: string,
  installed: boolean,
): string[] {
  const shortName = pluginId.split("@")[0] ?? pluginId;
  const normalized = (current ?? []).filter((entry) => entry.trim().length > 0);
  if (installed) {
    return normalized.filter((entry) => entry !== pluginId && entry !== shortName);
  }
  return normalized.includes(pluginId) ? [...normalized] : [...normalized, pluginId];
}
