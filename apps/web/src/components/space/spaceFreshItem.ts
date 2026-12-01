// FILE: spaceFreshItem.ts
// Purpose: Which item was just made from 创建. Its editor takes the mark once when it is ready
//          and takes the keyboard; until then nothing else keeps it, so keys typed right away
//          do not land on the 创建 button and reopen its menu.
// Layer: Space UI

const fresh = new Set<string>();

/** Called by 创建 right before it opens what it made. `id` is the page or page-app id. */
export function markFreshSpaceItem(id: string): void {
  fresh.add(id);
  if (typeof document === "undefined") return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.closest("[data-space-create-trigger], [data-space-create-tile]")
  ) {
    active.blur();
  }
}

/** True once, for the editor of an item 创建 just made. */
export function takeFreshSpaceItem(id: string): boolean {
  return fresh.delete(id);
}
