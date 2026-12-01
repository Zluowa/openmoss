// Hooks tested without a renderer have no GT provider: they get the resolver code outside React uses.
export async function gtReactWithoutProvider(importOriginal: () => Promise<unknown>) {
  const actual = (await importOriginal()) as typeof import("gt-react");
  const { m } = await import("~/i18n/catalog");
  return { ...actual, useGT: () => m, useMessages: () => m };
}
