// FILE: SpaceMasonryGrid.tsx
// Purpose: Balanced masonry grid for 资料空间 items: shortest-column flow across container
//          resizes and Ctrl+wheel card scaling. A large grid draws only the cards near the
//          screen, so a library of hundreds of pictures scrolls without stalling.
// Layer: Space UI

import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";

import {
  computeMasonryMetrics,
  DEFAULT_MASONRY_TARGET_WIDTH,
  layoutMasonryItems,
} from "./spaceMasonryLayout";

/** Above this many cards only those near the screen are drawn. */
const VIRTUALIZE_FROM = 150;
/** How far past the screen, in screens, cards stay drawn. */
const OVERSCAN_SCREENS = 1.5;
/** Card heights by column width, kept across mounts so coming back lays out the same. */
const knownHeights = new Map<string, number>();
const heightKey = (columnWidth: number, key: string) => `${Math.round(columnWidth)}:${key}`;

function scrollParentOf(node: HTMLElement): HTMLElement | null {
  // The 资料空间 view marks its scroller, so no styles are read while the page is mounting.
  const marked = node.closest<HTMLElement>("[data-space-scroll]");
  if (marked) return marked;
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function SpaceMasonryGrid(props: {
  className?: string;
  targetColumnWidth?: number | undefined;
  children: ReadonlyArray<{ readonly key: string; readonly node: ReactNode }>;
  "data-space-grid"?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cellRefs = useRef(new Map<string, HTMLDivElement>());
  const keyByElement = useRef(new WeakMap<Element, string>());
  const heightsRef = useRef(new Map<string, number>());
  const observerRef = useRef<ResizeObserver | null>(null);
  const rafRef = useRef<number | null>(null);

  const [containerWidth, setContainerWidth] = useState(960);
  const [measureVersion, setMeasureVersion] = useState(0);
  const [viewport, setViewport] = useState<{ top: number; height: number } | null>(null);

  const scheduleReflow = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setMeasureVersion((v) => v + 1);
    });
  }, []);
  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // Track container width across sidebar toggles & window resizes.
  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const syncWidth = () => {
      const next = Math.round(node.getBoundingClientRect().width);
      if (next > 0) setContainerWidth((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncWidth);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  // One shared observer for every drawn cell; sizes come from the entry, not a layout read.
  useLayoutEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = keyByElement.current.get(entry.target);
        if (!key) continue;
        const box = entry.borderBoxSize?.[0];
        const height = Math.round(box ? box.blockSize : entry.contentRect.height);
        if (height > 0 && heightsRef.current.get(key) !== height) {
          heightsRef.current.set(key, height);
          knownHeights.set(heightKey(columnWidthRef.current, key), height);
          changed = true;
        }
      }
      if (changed) scheduleReflow();
    });
    observerRef.current = ro;
    for (const [key, cell] of cellRefs.current.entries()) {
      keyByElement.current.set(cell, key);
      ro.observe(cell);
    }
    return () => {
      ro.disconnect();
      observerRef.current = null;
    };
  }, [scheduleReflow]);

  const virtual = props.children.length > VIRTUALIZE_FROM;

  // Where the screen is, relative to the grid, while it scrolls (large grids only).
  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!virtual || !node) {
      setViewport(null);
      return;
    }
    const scroller = scrollParentOf(node);
    let frame: number | null = null;
    const read = () => {
      frame = null;
      const gridTop = node.getBoundingClientRect().top;
      const screenTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const height = scroller ? scroller.clientHeight : window.innerHeight;
      const top = screenTop - gridTop;
      setViewport((prev) =>
        prev && Math.abs(prev.top - top) < 40 && prev.height === height ? prev : { top, height },
      );
    };
    const onScroll = () => {
      if (frame === null) frame = requestAnimationFrame(read);
    };
    read();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [virtual]);

  const targetWidth = props.targetColumnWidth ?? DEFAULT_MASONRY_TARGET_WIDTH;
  const metrics = useMemo(
    () => computeMasonryMetrics(containerWidth, targetWidth),
    [containerWidth, targetWidth],
  );
  const columnWidthRef = useRef(metrics.columnWidth);
  columnWidthRef.current = metrics.columnWidth;

  // Cards glide to their new places only when the columns change (zoom, resize), never while
  // pictures load or the grid grows.
  const [moving, setMoving] = useState(false);
  const lastColumnWidth = useRef(metrics.columnWidth);
  useEffect(() => {
    if (lastColumnWidth.current === metrics.columnWidth) return;
    lastColumnWidth.current = metrics.columnWidth;
    setMoving(true);
    const timer = window.setTimeout(() => setMoving(false), 320);
    return () => window.clearTimeout(timer);
  }, [metrics.columnWidth]);

  const keys = useMemo(() => props.children.map((child) => child.key), [props.children]);

  // Cards drawn for the first time are measured before paint; known ones are left to the observer.
  // A new column width changes every card's height, so all are measured again.
  const measuredWidth = useRef<number | null>(null);
  useLayoutEffect(() => {
    const activeKeys = new Set(keys);
    let changed = false;
    if (measuredWidth.current !== metrics.columnWidth) {
      measuredWidth.current = metrics.columnWidth;
      heightsRef.current.clear();
    }
    for (const key of keys) {
      if (heightsRef.current.has(key)) continue;
      const known = knownHeights.get(heightKey(metrics.columnWidth, key));
      if (known !== undefined) {
        heightsRef.current.set(key, known);
        changed = true;
      }
    }
    for (const key of heightsRef.current.keys()) {
      if (!activeKeys.has(key)) {
        heightsRef.current.delete(key);
        changed = true;
      }
    }
    for (const [key, cell] of cellRefs.current.entries()) {
      if (!activeKeys.has(key) || heightsRef.current.has(key)) continue;
      const height = Math.round(cell.offsetHeight);
      if (height > 0) {
        heightsRef.current.set(key, height);
        knownHeights.set(heightKey(metrics.columnWidth, key), height);
        changed = true;
      }
    }
    if (changed) setMeasureVersion((v) => v + 1);
  }, [keys, metrics.columnWidth, viewport]);

  const fallbackHeight = useMemo(() => {
    void measureVersion;
    const heights = [...heightsRef.current.values()];
    if (heights.length === 0) return Math.round(metrics.columnWidth * 0.8);
    return Math.round(heights.reduce((a, b) => a + b, 0) / heights.length);
  }, [measureVersion, metrics.columnWidth]);

  const layout = useMemo(() => {
    void measureVersion;
    return layoutMasonryItems(keys, heightsRef.current, metrics, fallbackHeight);
  }, [keys, metrics, measureVersion, fallbackHeight]);

  const setCellRef = useCallback((key: string, node: HTMLDivElement | null) => {
    const prev = cellRefs.current.get(key);
    if (prev && prev !== node) {
      observerRef.current?.unobserve(prev);
      cellRefs.current.delete(key);
    }
    if (node) {
      cellRefs.current.set(key, node);
      keyByElement.current.set(node, key);
      observerRef.current?.observe(node);
    }
  }, []);

  const margin = viewport ? viewport.height * OVERSCAN_SCREENS : 0;
  const drawn = (key: string): boolean => {
    if (!viewport) return true;
    const pos = layout.positions.get(key);
    if (!pos) return true;
    const height = heightsRef.current.get(key) ?? fallbackHeight;
    return (
      pos.y + height >= viewport.top - margin && pos.y <= viewport.top + viewport.height + margin
    );
  };

  return (
    <div
      ref={containerRef}
      data-space-grid={props["data-space-grid"] ? "" : undefined}
      data-masonry-columns={metrics.columnCount}
      data-masonry-col-width={Math.round(metrics.columnWidth)}
      className={cn("relative w-full", props.className)}
      style={{ height: layout.totalHeight }}
    >
      {props.children.map((child, index) => {
        if (!drawn(child.key)) return null;
        const pos = layout.positions.get(child.key) ?? {
          x: (index % metrics.columnCount) * (metrics.columnWidth + metrics.gap),
          y: 0,
          width: metrics.columnWidth,
          column: index % metrics.columnCount,
        };
        return (
          <div
            key={child.key}
            ref={(node) => setCellRef(child.key, node)}
            data-space-masonry-item={child.key}
            className="min-w-0 motion-reduce:transition-none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: pos.width,
              transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
              transition: moving
                ? "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), width 280ms cubic-bezier(0.22, 1, 0.36, 1)"
                : undefined,
            }}
          >
            {child.node}
          </div>
        );
      })}
    </div>
  );
}
