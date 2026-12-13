"use client";

import { TextMorph } from "torph/react";

/** Animated text (torph) for live values that change on their own
    (e.g. transport metrics). Plain text at rest; instant swap under
    prefers-reduced-motion. Use sparingly - morphing text is busy. */
export function MorphText({
  children,
  className,
  duration = 300,
}: {
  children: string | number;
  className?: string;
  duration?: number;
}) {
  return (
    <TextMorph duration={duration} ease="cubic-bezier(0.22, 1, 0.36, 1)" className={className}>
      {children}
    </TextMorph>
  );
}
