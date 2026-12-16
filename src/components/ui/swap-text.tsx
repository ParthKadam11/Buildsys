"use client";

import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { prefersReducedMotion, readMotionMs } from "./motion";

/**
 * transitions.dev text-states-swap: the old label exits up with blur, the
 * new label enters from below. Timing follows the shared motion token.
 */
export function SwapText({ text, className }: { text: string; className?: string }) {
  const [initial] = useState(text);
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(text);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (text === shown.current) {
      el.classList.remove("is-exit", "is-enter-start");
      return;
    }
    if (prefersReducedMotion()) {
      el.textContent = text;
      shown.current = text;
      el.classList.remove("is-exit", "is-enter-start");
      return;
    }

    el.classList.remove("is-enter-start");
    el.classList.add("is-exit");
    const timer = window.setTimeout(() => {
      const node = ref.current;
      if (!node) return;
      node.textContent = text;
      shown.current = text;
      node.classList.remove("is-exit");
      node.classList.add("is-enter-start");
      void node.offsetHeight;
      node.classList.remove("is-enter-start");
    }, readMotionMs("--duration-quick", 150, el));

    return () => window.clearTimeout(timer);
  }, [text]);

  return (
    <span ref={ref} className={clsx("t-text-swap", className)}>
      {initial}
    </span>
  );
}
