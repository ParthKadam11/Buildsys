# Vendored BreakScale canvas + simulation stack

Copied from https://github.com/workersio/breakscale (MIT License - see
`LICENSE` in this directory) at the maintainer’s request to found Archflow’s
canvas on their established implementation, then tweak from there.

## What was copied

The import closure of `src/components/Canvas.tsx`, `src/sim/engine.ts`, and
`src/sim/presets.ts` (62 files): the hand-rolled SVG canvas (pan/zoom/
selection/marquee/connect/drag/drop/keyboard), `TrafficDots` + `dotFlow`
(their traffic-dot layer), edge routing/fillets, minimap, empty canvas,
edge cues, node visuals, pointer input, clipboard, preferences, and their
full discrete-event simulation engine (`src/sim/*`).

Structure is preserved (`components/`, `sim/`, `content/`, root helpers) so
internal relative imports resolve unchanged.

## Local modifications (minimal)

- `components/Canvas.tsx` line ~1787: type annotations on the icon-map
  callback for our stricter `noImplicitAny` tsconfig. No logic changes.
- Everything else is verbatim upstream at copy time.

## Our seam

`src/features/canvas/BreakscaleAdapter.tsx` is the only first-party file
that knows both worlds: it maps Archflow registry documents to their
`Topology`, drives their `Engine` (hot-swapped via `setTopology`), and
translates canvas gestures back into Archflow document actions.

## Excluded from our ESLint

`eslint.config.mjs` ignores `src/vendor/**`: vendored code keeps upstream
style; our lint rules apply to first-party code.

## Updating

Re-copy upstream files over these paths when syncing, then re-apply the
one annotation above and re-run `pnpm typecheck`.
