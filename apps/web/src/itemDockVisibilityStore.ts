import type { ThreadId } from "@moss/contracts";
import { create } from "zustand";

/** The conversation a 资料空间 item's 问 Moss panel is showing, while that panel is open. */
export const useItemDockVisibilityStore = create<{ threadId: ThreadId | null }>(() => ({
  threadId: null,
}));
