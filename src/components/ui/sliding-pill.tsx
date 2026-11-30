"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Rect = { left: number; width: number };

/**
 * Measures items in a horizontal row so one absolutely positioned pill can slide
 * between them (main nav, theme switch, Omni mode tabs). Text width changes with
 * fonts and layout, so it re-measures on font load, resize and container scroll.
 * `ready` re-measures when the row mounts later than the hook (e.g. after data loads).
 */
export function useSlidingPill<T extends HTMLElement = HTMLDivElement>(
  activeIndex: number,
  hoverIndex: number,
  ready = true
) {
  const containerRef = useRef<T | null>(null);
  const items = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState<Rect | null>(null);
  const [hover, setHover] = useState<Rect | null>(null);

  const rectAt = useCallback((index: number): Rect | null => {
    const container = containerRef.current;
    const el = index >= 0 ? items.current[index] : null;
    if (!container || !el) return null;
    const elRect = el.getBoundingClientRect();
    const box = container.getBoundingClientRect();
    return {
      left: elRect.left - box.left + container.scrollLeft,
      width: elRect.width,
    };
  }, []);

  const measure = useCallback(() => {
    setActive(rectAt(activeIndex));
    setHover(hoverIndex >= 0 && hoverIndex !== activeIndex ? rectAt(hoverIndex) : null);
  }, [activeIndex, hoverIndex, rectAt]);

  useLayoutEffect(() => {
    measure();
  }, [measure, ready]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const remeasure = () => measure();
    container.addEventListener("scroll", remeasure, { passive: true });
    window.addEventListener("resize", remeasure);
    // Web fonts land after first paint and change every label's width.
    document.fonts?.ready.then(remeasure).catch(() => {});
    // Container resizes that the window doesn't see (grid columns, sidebar).
    const observer = new ResizeObserver(remeasure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      container.removeEventListener("scroll", remeasure);
      window.removeEventListener("resize", remeasure);
    };
  }, [measure, ready]);

  const itemRef = (index: number) => (el: HTMLElement | null) => {
    items.current[index] = el;
  };

  return { containerRef, itemRef, active, hover };
}

/**
 * Inline style for a pill. Unmeasured pills aren't rendered at all — nothing
 * transitions out of display:none, so the first placement on page load is
 * instant instead of sliding in from the row's left edge. Opacity stays with
 * the stylesheet: an inline 1 would turn the faint hover plate solid and hide
 * the label under it.
 */
export function pillStyle(rect: Rect | null): React.CSSProperties {
  if (!rect) return { display: "none" };
  return { transform: `translateX(${rect.left}px)`, width: rect.width };
}
