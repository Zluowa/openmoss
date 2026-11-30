// FILE: useNarrowWindowSidebarCollapse.ts
// Purpose: Narrow windows follow Claude desktop: with the right dock open, the left sidebar
//          gives way before the conversation drops below a readable width. Below that the dock
//          itself becomes an overlay (the dock's own small-screen sheet).
// Layer: App shell hook

import { useEffect, useState } from "react";

import { RIGHT_DOCK_MIN_WIDTH } from "~/components/chat/rightDockSizing.logic";

/** The narrowest conversation column the shell keeps beside the sidebar and the dock. */
export const CHAT_COLUMN_MIN_WIDTH_PX = 480;
const FALLBACK_SIDEBAR_WIDTH_PX = 280;
const FALLBACK_RAIL_WIDTH_PX = 51;

function readPx(element: Element | null, property: string, fallback: number): number {
  if (!element) return fallback;
  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  probe.style.width = `var(${property})`;
  element.append(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width > 0 ? width : fallback;
}

function sidebarMustGiveWay(): boolean {
  const wrapper = document.querySelector("[data-slot='sidebar-wrapper'][data-sidebar-side='left']");
  const sidebarWidth = readPx(wrapper, "--sidebar-width", FALLBACK_SIDEBAR_WIDTH_PX);
  const railWidth = readPx(wrapper, "--app-rail-width", FALLBACK_RAIL_WIDTH_PX);
  return (
    window.innerWidth < railWidth + sidebarWidth + CHAT_COLUMN_MIN_WIDTH_PX + RIGHT_DOCK_MIN_WIDTH
  );
}

/** True while the dock is open and the window is too narrow to keep the sidebar beside it. */
export function useNarrowWindowSidebarCollapse(dockOpen: boolean): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!dockOpen) {
      setNarrow(false);
      return;
    }
    const update = () => setNarrow(sidebarMustGiveWay());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [dockOpen]);
  return narrow;
}
