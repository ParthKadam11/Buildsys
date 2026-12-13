/**
 * Buildsys brand mark: one source fanning out to two destinations —
 * the shape of every design on the canvas (a client, a load balancer,
 * two servers). Strokes follow text colour; the top destination takes
 * the accent, the same blue the canvas reserves for selection.
 */
export function BrandMark({
  size = 24,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M8 16h7M15 16l9-6.5M15 16l9 6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="8" cy="16" r="3" fill="currentColor" />
      <circle cx="15" cy="16" r="2.2" fill="currentColor" />
      <circle cx="24" cy="9.5" r="3" style={{ fill: "var(--color-accent)" }} />
      <circle cx="24" cy="22.5" r="3" fill="currentColor" />
    </svg>
  );
}
