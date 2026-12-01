import type {
  ProviderKind,
  UnifiedModelProviderConfig,
  UnifiedModelProviderProtocol,
} from "@moss/contracts";
import { msg } from "gt-react";

export type ProviderWorkbenchSelection =
  | { readonly kind: "home" }
  | { readonly kind: "unified"; readonly id: string }
  | { readonly kind: "cli"; readonly provider: ProviderKind }
  | { readonly kind: "preferences" };

export type UnifiedProviderCliSource = string;

/** `label` is a `msg()` string, resolved with `m()` where shown. */
export const UNIFIED_PROTOCOL_LABEL: Record<
  UnifiedModelProviderProtocol,
  { readonly label: string; readonly badge: string }
> = {
  "openai-compatible": {
    label: msg("{api} Compatible", { api: "OpenAI" }),
    badge: "OpenAI",
  },
  "anthropic-compatible": {
    label: msg("{api} Compatible", { api: "Anthropic" }),
    badge: "Anthropic",
  },
  "gemini-compatible": {
    label: msg("{api} Compatible", { api: "Gemini" }),
    badge: "Gemini",
  },
};

export function cliBrandIconId(provider: ProviderKind): string {
  switch (provider) {
    case "codex":
      return "openai";
    case "claudeAgent":
      return "claude";
    case "antigravity":
      return "gemini";
    case "grok":
      return "xai";
    default:
      return provider;
  }
}

export function resolveEffectiveCliSourceUi(input: {
  readonly defaultUnifiedProviderId: string | null | undefined;
  readonly unifiedProviderByCli: Readonly<Record<string, string>> | undefined;
  readonly provider: ProviderKind;
}): UnifiedProviderCliSource {
  const override = input.unifiedProviderByCli?.[input.provider]?.trim();
  if (override) {
    return override.startsWith("unified:") ? override.slice("unified:".length) : override;
  }
  const fallback = input.defaultUnifiedProviderId?.trim();
  if (fallback) {
    return fallback.startsWith("unified:") ? fallback.slice("unified:".length) : fallback;
  }
  return "moss";
}

export function findUnifiedProviderById(
  providers: ReadonlyArray<UnifiedModelProviderConfig> | undefined,
  id: string,
): UnifiedModelProviderConfig | undefined {
  return (providers ?? []).find((provider) => provider.id === id);
}

export function createUnifiedProviderId(
  presetId: string,
  existingIds: ReadonlySet<string>,
): string {
  const base =
    presetId
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "provider";
  if (!existingIds.has(base)) return base;
  let index = 2;
  while (existingIds.has(`${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
}
