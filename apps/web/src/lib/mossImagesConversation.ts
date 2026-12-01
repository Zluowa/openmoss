import type { ComposerImageAttachment } from "../composerDraftStore";
import type { ModelSelection, ProviderSkillDescriptor } from "@moss/contracts";
import {
  MOSS_IMAGE_MODEL_IDS,
  MOSS_IMAGEGEN_PLUGIN_NAME,
  mossMediaPluginsForModel,
} from "@moss/shared/mossMediaPlugins";
import { msg } from "gt-react";
import { m } from "~/i18n/catalog";
import { MossImagesNotice } from "./mossImagesClient";

export interface MossImagesConversationInput {
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  /** Only explicit legacy media intents select a model-specific Skill. */
  readonly modelId?: string;
  readonly references: readonly File[];
  readonly isCurrent: () => boolean;
}

// The vendor Skill for each image model; the general image Skill covers all of them.
const IMAGE_SKILLS: Readonly<Record<string, string>> = {
  "gpt-image-2-official": "moss-gpt-image",
  ...Object.fromEntries(
    MOSS_IMAGE_MODEL_IDS.map((model) => [
      model,
      mossMediaPluginsForModel(model).find((name) => name !== MOSS_IMAGEGEN_PLUGIN_NAME) ??
        MOSS_IMAGEGEN_PLUGIN_NAME,
    ]),
  ),
};

export function mossImagesSkillName(modelId: string): string {
  const name = IMAGE_SKILLS[modelId];
  if (!name)
    throw new MossImagesNotice(
      m(msg("This image model''s Skill isn''t ready yet. Choose another model.")),
    );
  return name;
}

export async function resolveMossImagesConversationSkill(
  modelId: string | undefined,
  listSkills: () => Promise<readonly ProviderSkillDescriptor[]>,
): Promise<ProviderSkillDescriptor | undefined> {
  if (modelId === undefined) return undefined;
  const skills = await listSkills();
  // The model's vendor Skill first, then the general image Skill installed by default.
  for (const skillName of [mossImagesSkillName(modelId), MOSS_IMAGEGEN_PLUGIN_NAME]) {
    const selected = skills.find(
      (skill) =>
        skill.enabled && (skill.name === skillName || skill.name === `${skillName}:${skillName}`),
    );
    if (selected) return selected;
  }
  throw new MossImagesNotice(
    m(
      msg(
        "The image Skill for the selected CLI isn''t connected. Turn it on in Plugins, then send.",
      ),
    ),
  );
}

/** The normal composer owns uploads, promotion and the single turn dispatch. */
export function mossImagesConversationPrompt(input: MossImagesConversationInput, skill?: string) {
  return `${skill ? `$${skill}\n` : ""}${input.prompt.trim()}\n\n请使用当前 CLI 已连接且实际可用的图像生成工具或 Skill 生成图像，并保存在此会话的工作文件夹。完成时提供实际文件路径；工具不可用或调用失败时，明确说明原因并保留需求，不将占位图或代码绘图冒充模型生成结果。`;
}

/** A template's explicit ratio is part of the request sent to every CLI. */
export function mossImagesTemplatePrompt(prompt: string, aspectRatio: string): string {
  return aspectRatio === "auto"
    ? prompt.trim()
    : `${prompt.trim()}\n\n图像宽高比：${aspectRatio}。`;
}

export function mossImagesComposerAttachments(files: readonly File[]): ComposerImageAttachment[] {
  return files.map((file) => ({
    type: "image",
    id: crypto.randomUUID(),
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    previewUrl: URL.createObjectURL(file),
    file,
  }));
}
