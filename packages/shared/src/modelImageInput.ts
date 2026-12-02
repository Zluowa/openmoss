// FILE: modelImageInput.ts
// Purpose: Whether the model a chat runs on can look at images. One answer for
//          the composer's warning, the model picker and a provider handoff.
// Layer: Shared runtime policy (no I/O).
// Exports: modelImageInputSupport, ModelImageInputSupport

import {
  getMossManagedModelDefinition,
  isMossManagedInstanceId,
  resolveMossModelReplacement,
} from "./mossRealmCatalog";

export type ModelImageInputSupport = "supported" | "unsupported" | "unknown";

function mossCatalogModelId(model: string): string {
  const trimmed = model.trim();
  return trimmed.startsWith("moss/") ? trimmed.slice("moss/".length) : trimmed;
}

export function modelImageInputSupport(input: {
  readonly instanceId: string | null | undefined;
  readonly model: string | null | undefined;
}): ModelImageInputSupport {
  if (!isMossManagedInstanceId(input.instanceId) || !input.model) {
    return "unknown";
  }
  const definition = getMossManagedModelDefinition(
    resolveMossModelReplacement(mossCatalogModelId(input.model)),
  );
  if (!definition) return "unknown";
  return definition.supportsImageInput ? "supported" : "unsupported";
}
