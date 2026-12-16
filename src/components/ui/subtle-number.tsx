"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { clsx } from "clsx";

/**
 * transitions.dev number-subtle-change: only changed digits cross-fade and
 * shift with the direction of the value. Unchanged digits stay put.
 */
export function SubtleNumber({
  value,
  format = String,
  className,
}: {
  value: number;
  format?: (value: number) => string;
  className?: string;
}) {
  const [tracked, setTracked] = useState(value);
  const [snap, setSnap] = useState(() => ({
    previous: null as string | null,
    current: format(value),
    direction: 1,
    sequence: 0,
  }));
  const ref = useRef<HTMLSpanElement>(null);

  if (value !== tracked) {
    const previous = format(tracked);
    const current = format(value);
    setTracked(value);
    setSnap((state) => ({
      previous,
      current,
      direction: value > tracked ? 1 : -1,
      sequence: state.sequence + 1,
    }));
  }

  useEffect(() => {
    if (snap.sequence === 0) return;
    const el = ref.current;
    if (!el) return;
    el.classList.remove("is-animating");
    void el.offsetHeight;
    el.classList.add("is-animating");
  }, [snap.sequence]);

  const sameLength = snap.previous !== null && snap.previous.length === snap.current.length;

  return (
    <span
      ref={ref}
      className={clsx("t-subtle-number", className)}
      style={{ "--subtle-dir": snap.direction } as CSSProperties}
      aria-label={snap.current}
    >
      {[...snap.current].map((character, index) => {
        if (sameLength && snap.previous?.[index] === character) {
          return <span key={`${index}-${character}`}>{character}</span>;
        }
        return (
          <span key={`${index}-${snap.sequence}`} className="t-subtle-slot">
            {sameLength && snap.previous ? (
              <span className="t-subtle-old" aria-hidden="true">
                {snap.previous[index]}
              </span>
            ) : null}
            <span className="t-subtle-new">{character}</span>
          </span>
        );
      })}
    </span>
  );
}
