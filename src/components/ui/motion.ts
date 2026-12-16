export function readMotionMs(variable: string, fallback: number, element?: Element | null): number {
  if (typeof window === "undefined") return fallback;
  const raw = getComputedStyle(element ?? document.documentElement).getPropertyValue(variable).trim();
  if (!raw) return fallback;
  const value = parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return raw.endsWith("ms") ? value : value * 1000;
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
