// FILE: spaceFreshItem.ts
// Purpose: Which item was just made from 创建. Its editor takes the mark once on mount and puts
//          the cursor where the person types, and shows its own starting offers (templates,
//          a prompt, sizes) inside the item.
// Layer: Space UI

const fresh = new Set<string>();

/** Called by 创建 right before it opens what it made. `id` is the page or page-app id. */
export function markFreshSpaceItem(id: string): void {
  fresh.add(id);
}

/** True once, for the editor of an item 创建 just made. */
export function takeFreshSpaceItem(id: string): boolean {
  return fresh.delete(id);
}
