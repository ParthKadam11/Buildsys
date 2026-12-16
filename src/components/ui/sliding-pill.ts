"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * transitions.dev tabs-sliding: track the active button's measured box and
 * write it onto the pill. First paint and resizes snap without a transition;
 * selection changes let CSS tween between the measured positions.
 */
export function useSlidingPill(activeIndex: number, itemCount: number) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const itemsRef = useRef<Array<HTMLButtonElement | null>>([]);
  const activeRef = useRef(activeIndex);
  const placedRef = useRef(false);

  const setItemRef = useCallback(
    (index: number) => (node: HTMLButtonElement | null) => {
      itemsRef.current[index] = node;
    },
    [],
  );

  const place = useCallback((animate: boolean) => {
    const bar = barRef.current;
    const pill = pillRef.current;
    const active = itemsRef.current[activeRef.current];
    if (!bar || !pill || !active) return;

    const transform = `translateX(${active.offsetLeft}px)`;
    const width = `${active.offsetWidth}px`;

    if (!animate) {
      const previous = pill.style.transition;
      pill.style.transition = "none";
      pill.style.transform = transform;
      pill.style.width = width;
      void pill.offsetWidth;
      pill.style.transition = previous;
    } else {
      pill.style.transform = transform;
      pill.style.width = width;
    }
  }, []);

  useIsomorphicLayoutEffect(() => {
    activeRef.current = activeIndex;
    place(placedRef.current);
    placedRef.current = true;
  }, [activeIndex, itemCount, place]);

  useIsomorphicLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => place(false));
    observer.observe(bar);
    const onResize = () => place(false);
    window.addEventListener("resize", onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [place]);

  return { barRef, pillRef, setItemRef };
}
