# Archflow design system — what the current system is

This document describes the design system **as it currently exists in code**, so a
person or agent picking the project up can understand the language the interface
already speaks. It is intentionally descriptive rather than prescriptive: it records
what is built, where it lives, and why it ended up that way — it does not impose a
mapping or a set of rules to follow. (Binding constraints that still stand — commit
format, verification commands, token/typography locks — live in
[`AGENTS.md`](../AGENTS.md); product and architecture context lives in
[`PRODUCT.md`](./PRODUCT.md), [`ARCHITECTURE.md`](./ARCHITECTURE.md) and
[`DECISIONS.md`](./DECISIONS.md). If this document and the code disagree, the code
is right and this document should be updated.)

All file paths below are relative to the repository root and can be checked directly.

## The product in one screen

Archflow is a canvas-first system-design learning tool. The architecture canvas is
the whole page; everything else is floating chrome over it:

```text
┌────────────────────────────────────────────────────────────────────────┐
│ [logo Archflow]   [Load 100 req/s ───○──  p95 · goodput · …  ▶ ⏮]  [Snap ⋯ ⌨] │
│ ┌────────────┐                                  ┌──────────────────┐ │
│ │ LIBRARY    │        canvas                    │ INSPECTOR        │ │
│ │ search     │     component cards + wires      │ Learning first,  │ │
│ │ components │                                  │ then config      │ │
│ ┌────────────┘                                  └──────────────────┘ │
│ │          Activity | Components | Connections | Simulation         │ │
│ └────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────┘
```

The top line is three pills (brand, live-transport, actions). The library floats
left, the inspector right, the activity dock sits bottom-center between them, and
the zoom cluster floats inside the canvas at bottom-right. Panels resize from their
own edges and collapse; the canvas always keeps a usable minimum.

## The design language, in one paragraph

Archflow looks like a professional instrument panel, not a marketing site: dark
primary theme with a neutral zinc palette, hairline borders instead of shadows for
structure, one blue accent reserved for interaction state, and dense but tabular
numbers everywhere. Components on the canvas are **neutral** — a component is
identified by its icon and its written kind label, never by a color. Every number
on screen is measured by the simulation engine and displayed verbatim; the UI
layer does not estimate, scale, or embellish values. Motion is small and fast
(120–180ms fades/rises), sound is quiet and synthesized, and both exist to confirm
actions rather than decorate. The light theme is the same system with inverted
token values, not a second design.

## Colour tokens

Semantic tokens live in `src/app/globals.css` (`:root` = dark, the default;
`:root[data-theme="light"]` = light). Components reference the semantic names
(`--color-bg-panel`, `--color-text-secondary`, …), never raw hex — the Tailwind
theme mapping (`@theme inline`) re-exports the same variables as `--color-ui-*`.

| Role | Dark (default) | Light |
|---|---|---|
| Page background | `#09090b` | `#ffffff` |
| Surface (inputs, cards) | `#101012` | `#fafafa` |
| Panel (floating chrome) | `#131316` | `#f4f4f5` |
| Raised (hover, menus) | `#1c1c1f` | `#e4e4e7` |
| Border (hairlines) | `#27272a` | `#d4d4d8` |
| Control boundary (inputs/buttons) | `#a1a1aa` | `#71717a` |
| Text primary | `#fafafa` | `#09090b` |
| Text secondary | `#a1a1aa` | `#52525b` |
| Primary fill / on-primary | `#fafafa` / `#09090b` | `#09090b` / `#fafafa` |
| Accent (selection, focus, active) | `#60a5fa` | `#2563eb` |
| Accent hover | `#3b82f6` | `#1d4ed8` |
| Success / warning / danger | `#4ade80` / `#fbbf24` / `#f87171` | `#15803d` / `#b45309` / `#b91c1c` |

Measured pairs behind those choices (computed with the WCAG formula, recorded in
the CSS comment): primary text on page ≈ 19.9:1, secondary on panel ≈ 7.0:1,
accent on page ≈ 5.2:1, on-primary on accent ≈ 5.0:1, status colors ≥ 4.5:1 as
text on surface, control boundaries ≥ 3:1. Hairline `--color-border` is
decorative only (~1.5:1) — anything that must read as a boundary uses
`--color-control-boundary`.

The vendored canvas has its own token sheet (`src/vendor/breakscale/tokens.css`,
upstream’s warm-paper light theme with a dark override block). Two scoping details
matter: the dark block only applies when the theme is not light
(`:root:not([data-theme="light"])`), and canvas components map onto generic
`--k-*` locals (`--k-fill`, `--k-line`, `--k-stroke`, `--k-ink`) which Archflow
currently resolves to neutral surface/border/text tokens — so canvas chrome
follows the same light/dark switch with no per-kind color anywhere. (Per-kind
Archflow category tints were tried and removed; see DECISIONS/README history in git.)

## Typography

Self-hosted Geist Sans for UI/display and Geist Mono for numbers/code
(`src/app/fonts/`, loaded in `src/app/layout.tsx` with `display: swap` and an
Arial fallback tuned by `adjustFontFallback`). Only real 400/500/600 faces are
loaded and font synthesis is disabled globally; there is no italic in UI chrome —
emphasis is weight or color.

The scale is tokenized (`--text-panel-label`, `--text-ui`, `--text-heading-sm`,
`--text-heading-md`): panel labels 11px/600 uppercase tracked +0.05em, UI copy
13px/1.45, headings 15–18px/600 tightly tracked. Nothing renders below 11px in
shell UI; the canvas uses the vendor type scale (11px captions, 14px names,
16px primary figures, all tabular mono for values via `.code-value` /
`font-variant-numeric: tabular-nums`). Numbers that change live (counters,
metrics, zoom %) are always tabular so digits never reflow layout — see
“Number stability” below.

## Space, radius, shadow, layering

- Spacing scale: `--space-1..6` = 4/8/12/16/24px steps used across shell CSS.
- Radii: controls 6px, panels 8px, popovers 10px, floating cards/pills 12–16px.
  The canvas card (below) uses 9px chips inside a 6px-radius… (vendor body radius)
  — nested radii follow `outer = inner + padding` where they nest evenly.
- Shadows: one floating level (`--shadow-floating`) for transport/dialogs/toasts;
  panels separate by hairline border + a soft drop shadow, nothing more.
- Z-order scale (tokens `--z-*`): canvas 0 < panels 10 < popovers 20 < menus 30 <
  dialogs 40 < toasts 50. Menus/popovers render through Base UI portals and carry
  the menu/popover token on their positioner (this was load-bearing: without it
  the workspace menu painted underneath the dock).
- Motion tokens (`--duration-*`, `--ease-smooth-out`, distance/scale tokens) live
  in the same `:root` block. Popovers scale from their trigger
  (`transform-origin` from Base UI), exits are shorter than enters, and everything
  collapses under `prefers-reduced-motion` via the global media query.

## Shell anatomy

**Top line** (`src/features/workspace/Workspace.tsx`, `.canvas-topbar`):
three groups on a 42px line, 8px from the top, 12px side insets.

- *Brand:* bare — workflow mark + “Archflow” wordmark, no pill/border/shadow
  (save errors still appear here with a Retry action when persistence fails).
- *Live transport:* offered-load readout (clickable to type a value), a short
  200px **logarithmic** slider (1 → 5k req/s, ticks at 1/10/100/1k/5k — log so
  the low end where most designs live keeps usable precision), an inset metrics
  strip (p95 latency · goodput · failing % · lost/s, each with a plain-language
  `title`), and play/pause + reset. The pill shrink-wraps its content
  (`flex: 0 1 auto`) so there is no dead space inside its right edge; its width is
  stable because the load value and metric values sit in fixed-width tabular
  fields (5ch/6ch) — digit-count changes never reflow the bar.
- *Actions:* Snap toggle chip (Magnet icon + “Snap”, pressed = accent fill),
  the ⋯ workspace menu, and a shortcuts button. Panel show/hide, theme, and
  sound toggles live inside that ⋯ menu.

**Floating panels:** library (left, 264px default), inspector (right, 300px),
bottom dock (256px default, spans only the between-panels zone). All three are
resizable by dragging their own inner edge (embedded separator inside the panel,
keyboard-adjustable with arrow keys, double-click resets, sizes persist to
`localStorage["archflow.panel-sizes.v1"]`), collapsible, and hidden to a small
“show” pill when collapsed. Side panels start at 64px (under the 42px top line)
and end 12px above the viewport bottom; on narrow screens they default to
collapsed and the transport wraps to a second line.

**Bottom dock:** pill tabs (Activity / Components (n) / Connections (n) /
Simulation) in a head row with the counts/p95 meta at the trailing edge
(fixed 24ch tabular field, right-aligned, truncates rather than overlapping),
a hide button, and a scrollable panel body (`overflow-y: auto`, thin scrollbar).
Activity rows are kind-chip + wrapping message + tabular time. The Simulation
tab contains the live-run controls (status pill, play/pause/reset, speed
segmented control, fault injection) and the batch-run form + measured results.

## Canvas components (node cards)

Cards are rendered by the vendored canvas (`src/vendor/breakscale/components/Canvas.tsx`),
with text laid out as a real HTML component inside a `<foreignObject>` so spacing
comes from CSS flex/grid instead of hand-tuned SVG baselines. Card size is a fixed
216×144 world units at every zoom — content never resizes the card.

Full-detail anatomy (top to bottom):

- **Header:** 36px icon chip (surface-2 tile, hairline border, kind glyph in
  text color) · name (14px, 550 weight, ellipsis) with kind label beneath
  (11px uppercase, tracked, dim) · instance-count badge and health mark
  (hollow ring = warn, filled disc = danger, square = faulted) at the right.
  Hairline under the header tinted with the outline token at 28% opacity.
- **Primary readout:** the vendor’s per-kind headline figure (16px mono,
  22px when selected except strip kinds), value + caption, width-guarded so it
  never reaches the sparkline slot; long values shrink instead of truncating.
- **Sparkline slot (64px, right of primary):** throughput/utilisation trace
  with area fill and an endpoint dot — area + endpoint make the current value
  findable without reading the line. Strip kinds (replica set, broker) show a
  per-partition strip instead; queues show a depth vessel in the same slot.
- **Secondary row:** the vendor readout’s two supporting figures, anchored to
  opposite edges with hard width budgets.
- **Meter:** full-width load bar with a threshold tick at the warn line; fill
  is neutral at rest and takes warn/danger marks only when breaching;
  width steps at snapshot cadence (no transition — a transitioning width made
  every meter lag permanently under load).
- **Stats footer:** four fixed grid cells — utilisation %, queue depth, p95 ms,
  throughput done/s — the first three with micro-bars (utilisation vs slots,
  queue vs its limit, p95 on a log scale to 1s). Utilisation’s bar takes the
  warn/danger mark color when the node health does.

**Zoom tiers** (the same card at three levels of detail):

| Zoom | Rendering |
|---|---|
| ≥ 70% (k ≥ `DETAIL_ZOOM`) | Full HTML card as above |
| 55–70% | Counter-scaled glance: icon chip + name + kind at constant screen sizes |
| < 55% | Name + primary value only, counter-scaled, distributed name → value → meter across the card height |

Glance text is always fitted at its actual rendered size (name truncation and
primary width-guard both measure with the counter-scaled styles), which is why
nothing bleeds outside the card at fit zoom — verified by measuring every text
element’s bounding box against the card bounds at multiple zooms (0px overflow).
Components are **neutral** at every tier: identity is icon + kind label, color
appears only for state (selection ring, fault dash, health meter/marks,
link-target affirmation).

**Instance stacks** (scaled services) draw offset cards behind the body
(4px step, up to 4 layers, pending instances dashed) with a precise `Nx` badge —
the stack is approximate, the badge is exact.

## Wires, ports, and traffic dots

- **Ports** sit mid-left/mid-right on every card: ring + centre dot, faintly
  visible at rest (55%), full opacity on hover/focus/selection/linking, accent
  fill while aiming, green when the release would connect. The 15px invisible
  hit disc is three times the visual radius and always hit-testable.
- **Wires** are neutral grey, width by log-scaled flow (0.9–3.0), 75% opacity,
  with small solid arrowheads. Flow pulses (dash pattern) ride over the solid
  base so the wire never looks broken; the midpoint rate label sits in a halo
  of background color for legibility over grid lines. Selected wires take the
  accent; wires feeding a losing node carry the danger color upstream to the
  cause. Control edges (supervisory, not traffic) are dashed with hollow heads.
- **Traffic dots** (vendor `TrafficDots`) are small (2.2px) outcome-colored
  packets — neutral for in-flight/ok, amber refused, red failed, grey lost —
  with a ring for retries. Their color encodes the request’s ending, which is
  functional state, not component identity.

## Interaction language

- Canvas pan/zoom/connect/drag are direct 1:1 manipulations with no smoothing
  and no React state per pointer move (positions commit on release). Node
  dragging snaps to the 8px grid when Snap is on (Ctrl/Cmd bypasses);
  snap state lives in the document and is mirrored into the canvas preference
  store by the adapter.
- Every pointer affordance has a keyboard path: separators are focusable
  sliders, library items are buttons (Enter adds at view center), nodes are
  focusable buttons with arrow-key nudging, Escape closes menus/dialogs,
  Ctrl+/ opens shortcuts, F fits, Ctrl+Z/Y/D/S work as expected.
- Focus is a 2px accent outline (`:focus-visible`) everywhere; overlays return
  focus to their trigger. Icon-only controls all carry action names.
- Gestures are interruptible: closing a menu or grabbing a moving node never
  waits for an animation to finish.

## Toasts and sound

Toasts (`src/components/ui/toasts.tsx`, Sonner unstyled with our card) are
deliberately quiet: 20rem wide, 2 visible at most, 8px rise + 150ms fade in,
faster/shorter out, no swipe travel. Auto-dismiss is 4s; error/action toasts
persist until dismissed/acted on.

Interface sound (`src/lib/sound.ts`) is synthesized WebAudio blips — no audio
assets. A single delegated click listener gives every button/menu/tab/node a
soft click; specific actions override via `data-sound` (add, delete, connect,
history/undo, play/pause, toggle, success/error for batch runs). The context is
created lazily inside a user gesture, gains are low (≤0.045), and
`archflow.sound.v1` in localStorage records on/off (default on, toggled from
the ⋯ menu). The layering is causality-first: sound fires on the same frame as
the action it confirms.

## Themes

The theme is a `data-theme` attribute on `<html>`, set before first paint by a
`beforeInteractive` script in `src/app/layout.tsx` (reads
`archflow.theme.v1`, falls back to the OS `prefers-color-scheme`, then dark).
Archflow tokens switch in `src/app/globals.css`; the vendored canvas tokens
(`tokens.css`) carry their own dark block scoped to
`:root:not([data-theme="light"])`, so one attribute flips both token sets —
this scoping is an Archflow patch to the vendored file (see “Vendor seam”).
`src/lib/theme.ts` is the typed accessor used by the toggle and toasts
(`useSyncExternalStore` over the attribute).

## Simulation: where every number comes from

There is one simulation engine: the vendored BreakScale engine
(`src/vendor/breakscale/sim/`), byte-identical to upstream except the
load-balancer health-check patch listed below. Both live and batch runs drive
it through one shared document→topology builder
 (`src/lib/sim/topology.ts`), so the same canvas produces the same numbers in
both modes.

Data flow:

```text
WorkspaceDocument ──buildTopology──▶ vendor Topology ──▶ vendor Engine
   (registry kind map, vendor preset defaults,               │
    inspector knobs → NodeConfig, faults → FaultEvent[])      │
                                                              ▼
                    live: snapshot()/routes() ──▶ transport metrics, node readouts, spark history
                    batch: startTally() … advance … stopTally()/readTally() ──▶ summary, series, per-node table
```

- **Live:** the adapter (`src/features/canvas/BreakscaleAdapter.tsx`) advances
  the engine with upstream’s `advanceAtSpeed` (copied verbatim in
  `src/vendor/breakscale/speed.ts`): repeated frame-size steps at speeds
  0.5/1/2/4×, 8ms frame budget, measured-speed shortfall reporting. Config-only
  edits go through `updateNodeConfig` (runtime state preserved); structural
  edits hot-swap via `setTopology`. Snapshots render at 10Hz. Per-node
  sparklines are 1Hz×60 ring buffers sampled on the engine clock from
  `readoutFor(...).spark`, exactly as upstream’s App builds them.
- **Batch:** `src/lib/sim/engine.ts` runs the same engine headlessly to the
  requested duration and reads the tally — arrived/completed/failed counts,
  per-reason failure counts, and every successful request’s end-to-end latency
  for percentiles/mean. Per-node rows report the final snapshot verbatim
  (utilisation, queue, p50, hit rate); nothing is sampled or estimated on the
  Archflow side. The one piece of arithmetic is summing vendor counters for
  `acceptedAsync` (queue tally + broker completions) and `jobsCompleted`
  (worker completions).
- **Determinism:** same document + seed + options ⇒ identical numbers, live
  and batch alike (a test compares batch output against a direct vendor run).
  The seed rides on the topology (`topology.seed`), as in upstream saved designs.
- **Faults:** Archflow’s crash/slow/stall map to vendor `crash` (×5 slow
  factor for slow, `pause` with the window as `pauseMs` for stall) via the
  topology fault schedule; live injection uses the same imperative calls.

## Vendor seam and Archflow patches

Everything under `src/vendor/breakscale/` is upstream code (MIT, see its
`LICENSE`). Archflow changes to it are kept small, commented `Archflow patch`,
and listed here so upgrades can re-apply them deliberately:

| Area | Patch |
|---|---|
| `tokens.css` | Dark theme block scoped to `:root:not([data-theme="light"])` so the vendor light theme can serve light mode |
| `sim/engine.ts` | Load-balancer edge selection excludes crashed/restarting backends when a live alternative exists (health-check routing; falls back to the dead target when all are down) |
| `components/Canvas.tsx` | `zoomLeadingActions` slot (Undo/Redo live in the zoom cluster); idle hint line removed; HTML card replacing SVG text; taller/wider card geometry; glance tiers with chip |
| `components/Canvas.css` | Neutral `[data-kind]` mapping (no per-kind color); card-component styles; sparkline area/endpoint; port centre dots |
| `components/glance.ts` | Distributed two-line layout with meter anchor |
| `components/Minimap.css`, `TrafficDots.tsx`, `nodeVisuals.ts` | Neutral minimap marks; smaller traffic dots; larger instance-stack step |

`src/features/canvas/BreakscaleAdapter.tsx` is the only seam between Archflow
and the vendor canvas: it builds the topology, owns the engine instance and
its driving loop, mirrors the snap preference, and translates gestures back
into document actions. `src/features/canvas/ArchflowCanvas.tsx` and
`src/features/canvas/TrafficDots.tsx` are the earlier XYFlow prototype and are
**not wired into the app** (kept for reference; the live canvas is the adapter).

## Primitives inventory

`src/components/ui/primitives.tsx` wraps Base UI (`@base-ui/react`) with
Archflow tokens: Button, IconButton, ToolbarButton, Badge, TextField,
NumberField, SelectField, SliderField, SegmentedControl, Switch, Menu/Dialog/
Popover/Tooltip/Tabs wrappers, AccordionSection, TreeRow, plus the pointer-press
feedback hook. Sidebar/inspector/dialog/toast surfaces compose these; nothing
in features should ship a raw browser/Base UI/XYFlow surface. Toasts are Sonner
(`src/components/ui/toasts.tsx`) with a custom unstyled card.

## File map

| Path | What it is |
|---|---|
| `src/app/globals.css` | Archflow tokens (dark + light), shell CSS, motion tokens |
| `src/app/layout.tsx` | Root layout, Geist fonts, pre-paint theme script, toaster |
| `src/features/workspace/Workspace.tsx` | The shell: topbar, library, inspector, dock, dialogs, canvas wiring |
| `src/features/canvas/BreakscaleAdapter.tsx` | Vendor seam: topology → engine → gestures/metrics |
| `src/lib/sim/topology.ts` | Shared document→Topology builder + kind map |
| `src/lib/sim/engine.ts` | Batch simulation (vendor engine + tally) and result types |
| `src/lib/domain.ts` | Document/node/edge schemas, categories, config schema keys |
| `src/lib/registry.ts` | Component definitions: identity, defaults, learning content |
| `src/lib/workspace-actions.ts` | Pure graph operations (create/duplicate/connect rules) |
| `src/lib/storage.ts` | Persistence adapter (localStorage today) |
| `src/store/workspace.ts` | Zustand document + undo/redo + activity + save status |
| `src/lib/theme.ts`, `src/lib/sound.ts` | Theme store, interface-sound store |
| `src/vendor/breakscale/` | Vendored upstream canvas + engine (MIT) |
| `docs/SIMULATION.md` | Simulation model/API reference |
| `docs/DECISIONS.md` | Decision records |

## Working in this repo

Verification (from the repo root): `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm build`. Tests live beside the code (`src/lib/sim/*.test.ts` is the
simulation contract suite — component behaviors, whole-system designs,
capacity math, traffic patterns, and invariants, all seeded/deterministic).
For visual claims, run `pnpm dev` and check the canvas at fit zoom and at
100%+, in both themes; measure with the DOM (bounding boxes, computed styles)
rather than eyeballing screenshots.

Skill notes for agents: the skills directories are installed globally
(`~/.agents/skills` on the dev machine) — list that directory for the current
set rather than trusting any document’s list, including this one. The ones
that shaped this system’s current form are the `better-*` interface family,
`emil-design-eng`/`animate`/`transitions-*` for motion, `apple-design` for
gesture/LOD thinking, and `system-design` for the simulation behaviour suite.
