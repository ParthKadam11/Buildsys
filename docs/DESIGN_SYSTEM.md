# Buildsys design system - what the current system is

This document describes the design system **as it currently exists in code**, so
a person or agent picking the project up can understand the language the
interface already speaks. It is descriptive, not prescriptive: it records what
is built, where it lives, and why it ended up that way. Binding constraints
(commit format, verification commands, token/typography locks) live in
[`AGENTS.md`](../AGENTS.md); product and architecture context in
[`PRODUCT.md`](./PRODUCT.md) and [`ARCHITECTURE.md`](./ARCHITECTURE.md). If this
document and the code disagree, the code is right.

All paths are relative to the repository root and can be checked directly.

## The product in one screen

Buildsys is a canvas-first system-design learning tool. The architecture canvas
is the whole page; everything else is floating chrome over it:

```text
┌────────────────────────────────────────────────────────────────────────┐
│ [logo Buildsys]   [Load 100 req/s ───○──  p95 · goodput · …  ▶ ⏮]  [Snap ⋯ ⌨] │
│ ┌────────────┐                                  ┌──────────────────┐ │
│ │ LIBRARY    │        canvas                    │ INSPECTOR        │ │
│ │ search     │     component cards + wires      │ Learning first,  │ │
│ │ components │                                  │ then config      │ │
│ ┌────────────┘                                  └──────────────────┘ │
│ │          Activity | Components | Connections | Simulation         │ │
│ └────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────┘
```

Top line: brand, live-transport pill, actions pill. Library floats left,
inspector right, activity dock bottom-center between them, zoom cluster inside
the canvas bottom-right. Panels resize from their own edges and collapse; the
canvas always keeps a usable minimum.

On the `workspace` branch the shell adopts the landing page's ProductShot
frame, flush with the viewport edge (no inset gap, no rounded corners, no
outer border): a
full-width header bar
(brand / centred transport / actions), and the same three panels docked flush
inside it (`.workspace-shell` overrides in `globals.css`) instead of floating
over a full-bleed canvas. Panel sizes still drive `--lib-w` / `--insp-w` /
`--dock-h`, and the canvas safe rect derives from them. The canvas host is
inset to the visible column between the panels, the transport is borderless
on the bar with plain tabular numbers. (No UI-scale zoom is applied: the
vendor canvas pointer math assumes layout zoom 1, and CSS zoom on the shell
made connects overshoot and drags miss.)
Inspector and lesson form one right column: shared surface, square corners
throughout, and one consistent downward shadow across the shell surfaces
(the inspector casts it over the lesson seam; the lesson casts none).

## The design language, in one paragraph

Buildsys looks like a professional instrument panel, not a marketing site: dark
primary theme with a neutral zinc palette, hairline borders instead of shadows
for structure, one blue accent reserved for interaction state, and dense but
tabular numbers everywhere. Canvas components are **neutral** - identified by
icon and written kind label, never by color. Every number on screen is measured
by the simulation engine and displayed verbatim; the UI layer does not estimate,
scale, or embellish values. Motion is small and fast, sound is quiet and
synthesized, existing to confirm actions rather than decorate. The light theme
is the same system with inverted token values, not a second design.

## Colour tokens

Semantic tokens live in `src/app/globals.css` (`:root` = dark default;
`:root[data-theme="light"]` = light). Components reference semantic names
(`--color-bg-panel`, `--color-text-secondary`, …), never raw hex values in
component code. Tailwind’s `@theme inline` re-exports the same variables as
`--color-ui-*`.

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

Measured pairs behind those choices (WCAG formula, recorded in the CSS):
primary text on page ≈ 19.9:1, secondary on panel ≈ 7.0:1, accent on page
≈ 5.2:1, on-primary on accent ≈ 5.0:1, status colors ≥ 4.5:1 as text on
surface, control boundaries ≥ 3:1. Hairline `--color-border` is decorative
only (~1.5:1) - anything that must read as a boundary uses
`--color-control-boundary`.

The vendored canvas has its own token sheet (`src/vendor/sim/tokens.css`):
upstream’s warm-paper light theme with a dark override block scoped to
`:root:not([data-theme="light"])` (an Buildsys patch - see “Vendor seam”).
Canvas components consume generic `--k-*` locals which Buildsys maps to neutral
surface/border/text tokens, so canvas chrome follows the same theme switch with
no per-kind color anywhere.

## Typography

Self-hosted Geist Sans for UI/display and Geist Mono for numbers/code
(`src/app/layout.tsx`, `display: swap`, Arial fallback via
`adjustFontFallback`). Only real 400/500/600 faces are loaded; synthesis is
disabled globally; there is no italic in UI chrome - emphasis is weight/color.

Scale tokens (`--text-panel-label` 11px, `--text-ui` 13px/1.45,
`--text-heading-sm` 15px, `--text-heading-md` 18px): panel labels are 11px/600
uppercase tracked +0.05em; headings 600 with tight tracking. Nothing renders
below 11px in shell UI. The canvas uses the vendor type scale (11px captions,
14px names, 16px figures) with tabular mono for values. Numbers that change
live sit in fixed-width tabular fields (see “Number stability”).

## Space, radius, shadow, layering, motion

- Spacing: `--space-1..6` = 4/8/12/16/24px steps across shell CSS.
- Radii: controls 6px, panels 8px, popovers 10px, floating pills/cards
  12–16px. Nested radii follow `outer = inner + padding` where they nest.
- Shadows: one floating level (`--shadow-floating`) for transport/dialogs/
  toasts; panels separate by hairline border + soft drop shadow.
- Z-order (`--z-*`): canvas 0 < panels 10 < popovers 20 < menus 30 <
  dialogs 40 < toasts 50. Menus/popovers render through Base UI portals and
  carry the menu/popover layer on their **positioner** - without it the
  workspace menu painted underneath the dock (fixed historically).
- Motion tokens (`--duration-*` 40–500ms, `--ease-smooth-out`, distance/scale
  tokens) live in the same `:root` block. Popovers scale from their trigger,
  exits are shorter than enters, and everything collapses under
  `prefers-reduced-motion`.

## Shell anatomy

**Top line** (`.canvas-topbar` in `Workspace.tsx`): three groups on a 42px
line, 8px from the top, 12px side insets, equal height.

- *Brand:* bare mark + wordmark, no pill/border/shadow. Save errors surface
  here with Retry when persistence fails.
- *Live transport:* shrink-to-fit pill in three hairline-separated clusters
  (space groups first, one divider between clusters, never a box inside the
  pill): the offered-load control (LOAD label + bordered value button,
  clickable to type a value clamped 1–5000, beside a 224px **logarithmic**
  slider with ticks at 1/10/100/1k/5k positioned by log so the low end keeps
  usable precision), five stacked label-over-value metrics (p95 latency ·
  goodput · failing % · lost/s · elapsed time, each with a plain-language
  `title`), and play/pause + reset. The pill hugs its content - no dead
  space at its right edge. At ≤1100px the goodput/lost metrics drop out;
  at ≤760px failing/lost drop too, leaving p95 + time beside the slider.
  The pill is color-free: play uses the primary fill, the slider fill is
  text-primary over hairline, and accent stays reserved for focus and
  selection (the failing metric's danger red is state, not decoration).
- *Actions:* Snap toggle chip (Magnet icon + “Snap”, accent fill when pressed -
  snaps dragged components to the 8px grid, Ctrl/Cmd bypasses), the ⋯
  workspace menu (panel show/hide, theme, sound, export/duplicate/delete,
  examples, batch run), and a shortcuts button.

**Floating panels:** library (left, 264px), inspector (right, 300px), bottom
dock (192px, between-panels span only). Each resizes from its own embedded
edge separator (drag; arrow keys with Shift for larger steps; double-click
resets; sizes in `localStorage["buildsys.panel-sizes.v1"]` within per-panel
min/max), collapses independently, and collapses to a pill when hidden. Side
panels start 64px from the top (under the 42px line plus gap) and end 12px
above the bottom. The library card is its own floating element - a
`height: 100%` mistake there once made it overflow the viewport bottom; the
inspector wraps its panel inside the floating card instead (see git history).

**Bottom dock:** head row = pill tabs (Activity / Components (n) /
Connections (n) / Simulation) + trailing meta (counts · p95 · % ok) in a fixed
24ch right-aligned tabular field that truncates instead of overlapping, +
hide button. Body scrolls (`overflow-y: auto`, thin scrollbar). Activity rows
are kind-chip + wrapping message + tabular time. Simulation tab = live-run
controls (status pill, play/pause/reset, speed segmented control, fault
injection row, live stat cards, per-node queue rows) and the batch form +
measured results. A collapsed dock leaves a pill with counts and a show button.

**Responsive:** ≤1250px hides dock meta (counts remain in tab labels); ≤1100px
drops secondary transport metrics; ≤900px side panels default collapsed (and
re-collapse when the viewport crosses below 900); ≤760px the transport wraps
to a full-width second line, dialogs go near-full width, and shortcut button
hides; ≤600px side panels open as near-full sheets with a tap-outside scrim,
dock is capped to ~42dvh, metrics/minimap/action labels hide, and vertical
panel resize handles hide; ≤420px tightens transport chrome further. Coarse
pointers get 44px-class hit targets and 16px inputs (no iOS zoom). Short
landscape (≤480px tall) keeps a single thin top band. Shell uses `100dvh`,
`viewport-fit=cover`, `interactive-widget=resizes-content`, and
`env(safe-area-inset-*)` on chrome only so the canvas paints edge-to-edge.

## Canvas components

Cards are rendered by the vendored canvas with text laid out as a real HTML
component inside a `<foreignObject>` (`NodeView` in
`src/vendor/sim/components/Canvas.tsx`, styles in `Canvas.css`), so
spacing comes from CSS flex/grid instead of hand-tuned SVG baselines. Card size
is 216×104 world units at every zoom; content never resizes the card.

**Expanded by default, collapsible per card.** The compact card shows the
header (chip, name, kind, instance badge, health mark), the primary readout
and one 4px load meter. While a run has data, every card also opens its drawer
by default. A chevron in the header’s top-right corner (an SVG
`role="button"` with `aria-expanded`, Enter/Space, and its own pointerdown so
it never starts a drag) collapses or reopens the 120px drawer holding the trend
(sparkline, unit strip or queue vessel at full inner width), the secondary
figures, and the per-kind footer stats (only the cells that apply to that
kind - see Stats footer below). The drawer hangs below the node’s
geometry: ports, hit-testing and layout still use the 104px card, and an
expanded node paints last so its drawer overlaps neighbours. The separate
waiting-line bar is no longer drawn on the card. Below 70% zoom the card is
one centred, screen-sized block (name with health mark, value, 3px meter)
that scales as a unit.

Health colour follows user impact, for every kind: saturation alone caps
at warn - the shared load classifier never returns danger, however full
the queue, pool or slot set is, and the meter still reports the real load.
Danger red is reserved for actual impact: an error share at or above 10%,
refusals/drops/failures at or above 10% of their flow (`impactHealth` in
the Canvas readouts), an active fault mark, or a hard down state (open
breaker, dark region, majority-refused gate, non-fitting Inference model).
Quality-gated kinds key health off their quality rate, not their activity
(Guardrail on false-positive rate, Redactor on leak rate), and the
Inference sparkline plots the displayed latency (TTFT when hosted or
streaming, TPOT otherwise - hosted TPOT is structurally zero).

The anatomy below predates the compact card; row sizes now live in
`Canvas.css` (`.cv-card`, `.cv-drawer`).

Full-detail anatomy, top to bottom (padding 12px top / 16px sides / 6px bottom):

- **Header** (36px chip row, no divider; card corner radius 10px): icon chip
  (36px, 8px radius, faint text-tinted tile and border, glyph in text color) · name (14px/550, ellipsis) with
  kind label under it (11px uppercase tracked, dim) · instance badge (`Nx`,
  `+n` while warming) and health mark (hollow ring = warn, filled disc =
  danger, square = faulted) at the right.
- **Primary readout:** the vendor’s per-kind headline figure (16px mono,
  22px when selected except strip kinds), value + caption, in a flex row whose
  right cell is reserved for the sparkline (or carries the strip companion
  figure). Long values shrink in font size rather than truncating mid-number.
- **Secondary row:** the readout’s two supporting figures anchored to opposite
  edges with width budgets. Strip kinds (replica set, broker, shard) drop this
  row; their per-unit strip draws in the reserved band instead.
- **Meter:** full-width load bar with a warn-threshold tick; fill steps at
  snapshot cadence (no width transition - it made every meter lag permanently),
  neutral at rest, warn/danger marks only when breaching. The waiting-line bar
  (queue depth vs limit) draws just above it where applicable.
- **Stats footer:** per-kind cells spread edge to edge - only the metrics
  that can actually move for that component (utilisation %, queue depth
  including feeder backlog for pull-based workers, p95 ms, throughput/s),
  each an uppercase label above a mono value, with no bars (the meter
  already shows load). Structurally-zero cells (a load balancer's
  utilisation, a cron's queue) and cells duplicating the header readout
  are omitted; kinds with no applicable cell (queue, autoscaler, rate
  limiter, cron, observability) show no footer. Utilisation’s value takes
  the warn/danger colour when health does.
- **Sparkline slot:** per-node 1Hz×60 history of the readout’s spark metric,
  area-filled with an endpoint dot at the current value; fractional series use
  a fixed 0–1 domain (relaxed below 10% so idle nodes still show variation).
- **Queue vessel** (queue kind) replaces the sparkline in the same slot.

**Zoom tiers** - the same card at three levels of detail, designed so text
sizes stay readable at each:

| Zoom | Rendering |
|---|---|
| ≥ 70% (`DETAIL_ZOOM`) | Full HTML card as above (detail 2); detail 1 shows header + primary + meter |
| 55–70% | Counter-scaled glance tier A: icon chip (28px screen) + name + kind label + primary + meter, all fitted at their actual rendered sizes |
| < 55% | Glance tier B: name + primary only, counter-scaled, distributed across the card height with the meter anchored near the bottom |

Text in glance tiers is measured/truncated at its counter-scaled size
(`truncateToWidth` with the glance size, `fitGlance` budget), which is what
guarantees nothing bleeds outside the card - verified by measuring every
text element’s bounding box against card bounds at fit/mid/full zooms (0px
overflow). **Instance stacks** (multi-instance kinds) draw offset cards
behind the body (4px step, ≤4 layers, pending dashed) with the exact count in
the badge.

**Neutral identity, by design:** every kind maps to the same surface fill,
hairline border, strong outline, and dim ink (`[data-kind]` → `--k-*` mapping
in `Canvas.css`). A component is identified by its glyph and its kind label.
Color on the canvas means *state* only: selection ring (accent), faulted
dashed outline (danger), link-target affirmation (green), health meter/marks,
and traffic-dot outcomes.

## Wires, ports, and traffic dots

- **Ports** (mid-left in, mid-right out): ring + centre dot, faintly visible
  at rest, full opacity on hover/focus/selection/linking, accent fill while
  aiming at one, green on the node a release would connect to. The 15px
  invisible hit disc is always testable - a port you must hover to aim at is
  one you cannot aim at on touch.
- **Wires:** neutral grey, width log-scaled by flow (0.9–3.0), 75% opacity,
  round joins/caps, small solid arrowheads. Flow pulses (dash pattern) ride
  over a continuous base line. The midpoint rate label sits in a halo of
  background color so it stays readable over grid/wires. Each wire has a soft
  glow underlayer, a continuous base stroke, and (when traffic is flowing)
  short packet dashes whose density and speed come from CSS custom properties
  set once per render - `stroke-dashoffset` animates on the compositor. Hover
  lightens (hover-capable pointers only), selection takes accent, wires
  feeding a losing node carry danger upstream. Link previews animate their
  dash while aiming and go solid when snapped. Traffic dots (when on) spawn
  from the engine's per-edge outcome tally: density and pace follow measured
  throughput, colour follows how each call ended - not a random draw.
  Control edges (supervisory, e.g. autoscaler→target) are dashed with hollow
  heads and a “scales” label, and never carry flow pulses.
- **Traffic dots** (vendor `TrafficDots`): 2.2px packets colored by their
  ending from the moment they leave - neutral ok, amber refused, red failed,
  grey lost, ringed for retries. Their color encodes request outcome, not
  component identity. A bounded pool (900) and the mini legend (“Key”) keep
  the stream legible at high rates.

## Interaction language

- Pan/zoom/connect/drag are direct 1:1 manipulations: no smoothing, no React
  state per pointer move (positions commit on release). Node dragging honours
  the Snap toggle (8px grid, Ctrl/Cmd bypass). Gestures are interruptible -
  grabbing a moving node never waits for an animation.
- Every pointer affordance has a keyboard path: library items are buttons,
  nodes are focusable with arrow-key nudging, panel separators are focusable
  sliders, Escape closes overlays, focus returns to triggers, Ctrl+/ opens
  shortcuts, F fits, Ctrl+Z/Y/D/S behave conventionally.
- Icon-only controls carry action names; focus is a 2px accent outline
  (`:focus-visible`) everywhere.

## Toasts and sound

Toasts (`src/components/ui/toasts.tsx`, Sonner unstyled with our card) are
deliberately quiet: 17rem wide, 1 visible at a time (a new toast replaces
the showing one), top-center under the header, 8px rise + 150ms fade in,
faster/shorter out, no swipe travel (swipe directions disabled).
Auto-dismiss 3s (4s when it carries an action); every toast is temporary. Motion collapses
under `prefers-reduced-motion` via the global rule.

Interface sound (`src/lib/sound.ts`) is synthesized WebAudio blips - no audio
assets. One delegated click listener gives every button/menu/tab/node a soft
click; specific actions override via `data-sound` (add, delete, connect,
history, play/pause, toggle, batch success/error). The context is created
lazily inside a user gesture, gains are low (≤0.045), and
`buildsys.sound.v1` records on/off (default on, toggled from the ⋯ menu).
Feedback fires on the same frame as the action it confirms - causality first,
decoration never.

## Themes

Theme is a `data-theme` attribute on `<html>`, set before first paint by a
`beforeInteractive` script in `src/app/layout.tsx` (reads
`buildsys.theme.v1`, falls back to OS `prefers-color-scheme`, then dark).
Buildsys tokens switch in `globals.css`; the vendored canvas tokens switch via
their own light/dark blocks, with the dark block scoped to
`:root:not([data-theme="light"])` (Buildsys patch). `src/lib/theme.ts` is the
typed accessor (a `useSyncExternalStore` over the attribute) shared by the
toggle and toasts. Dark remains the default theme; light is a first-class
peer, not an inversion afterthought (status colors darken to keep ≥4.5:1).

## Number stability

A recurring theme (pun intended): changing digits must never change layout.
The mechanisms, in order of preference:

1. Fixed-size containers (cards are 216×104 at every zoom, drawer excluded; grid cells, table
   columns with `table-layout: fixed`, head rows with fixed fields).
2. Tabular numerals (`font-variant-numeric: tabular-nums` via `.code-value`
   and mono faces) so digits keep one width.
3. Fixed minimum widths in `ch` for free-standing values that change length
   (transport load 5ch, metrics 6ch, dock meta 24ch right-aligned).
4. Ellipsis truncation inside flexible cells instead of pushing neighbours.

## Simulation: where every number comes from

One engine drives everything: the vendored simulation engine
(`src/vendor/sim/sim/`), byte-identical to upstream except the
load-balancer patch below. Both modes share one topology builder
(`src/lib/sim/topology.ts`); there is no second model to drift.

```text
WorkspaceDocument ──buildTopology──▶ vendor Topology ──▶ vendor Engine
   (kind map, vendor preset defaults, inspector knobs,      │
    fault schedule, seed on topology)                       │
                                                              ▼
        live: snapshot()/routes() ──▶ transport metrics, node readouts, spark history
        batch: startTally() … advance … readTally() ──▶ summary, series, per-node table
```

- **Live numbers** (transport p95/goodput/failing/lost, canvas readouts,
  inspector “Last simulation” is batch) are the snapshot’s own windowed
  figures - suite-wide 5s latency ring, ~1s smoothed rates - exactly as
  upstream computes them.
- **Batch numbers** are tally-exact: arrived/completed/failed counts,
  per-reason failures, and every successful request’s end-to-end latency
  (percentiles/mean derived from that array). Per-node rows are the final
  snapshot verbatim. The only arithmetic on Buildsys’s side is summing vendor
  counters (`acceptedAsync`, worker `jobsCompleted`) and bucketing tally
  counts into per-second series points.
- **Driving:** upstream’s `advanceAtSpeed` (copied verbatim in
  `src/vendor/sim/speed.ts`) - repeated frame-size steps at
  0.5/1/2/4×, 8ms frame budget, measured-speed shortfall reporting.
  Config-only edits patch via `updateNodeConfig`; structural edits hot-swap
  via `setTopology`. Snapshots render at 10Hz.
- **Determinism:** same document + seed + options ⇒ identical numbers. The
  seed rides on the topology, as in upstream saved designs.
- **Faults:** crash/slow/stall map to vendor `crash` / `slow` ×5 / `pause`
  (window as `pauseMs` - the schedule sanitizer drops pause injects without
  it) through the topology fault schedule; live injection uses the same
  imperative calls.
- **Safety cap:** batch runs estimating over 1,000,000 offered requests are
  rejected with an explanatory error.

Full model/API reference: [`SIMULATION.md`](./SIMULATION.md). Behaviour
contract (per-component and whole-system scenarios, all seeded):
`src/lib/sim/behaviour.test.ts`; readout health classification:
`src/lib/sim/readoutHealth.test.ts`.

## Vendor seam and Buildsys patches

Everything under `src/vendor/sim/` is upstream code (MIT, see its
`LICENSE`). Buildsys changes to it are kept small, commented `Buildsys patch`,
and inventoried here so upgrades can re-apply them deliberately:

| Area | Patch |
|---|---|
| `tokens.css` | Dark block scoped to `:root:not([data-theme="light"])` so the vendor light theme serves light mode; traffic-dot flow colors remapped to green/yellow/red mark tokens |
| `learn/interview/LearnPicker.tsx`, `learn/interview/questions.ts`, `learn/exampleTask.ts` | Applied AI product lessons merged into the single ordered path (chapter headings, no tabs; mechanics definitions retained in `appliedAi.ts` as the step library products compose from, not in the course); generic `stat` probe for AI readout fields |
| `sim/engine.ts` | Edge selection excludes crashed/restarting backends when a live alternative exists (health-check routing; falls back to the dead target when all are down, so failures still read `crashed`); steady traffic is paced evenly at the mean gap instead of drawn exponential, so the transport slider rate is the rate actually delivered (shaped patterns keep their draws) |
| `sim/presets.ts` (apigateway) | Abuse bands default off (block/challenge at 100 = never) instead of shedding ~10% of all traffic on a freshly placed gateway before it is configured |
| `components/Canvas.tsx` | `zoomLeadingActions` slot (Undo/Redo in the zoom cluster); idle hint line removed; HTML card (foreignObject) replacing SVG text; glance tiers with chip + kind; per-kind card widths (`cardWidthFor`) and per-component drawer stat chips (`Readout.chips`); danger red requires impact - saturation caps at warn via the shared load classifier, and refusal/drop/failure dangers are share-based (`impactHealth`, 10% of flow); drawer footer shows only per-kind applicable cells (`FOOTER_CELLS`); Guardrail/Redactor health keyed to FPR/leak quality rates and Inference spark follows the displayed latency (TTFT hosted/streaming) |
| `components/Canvas.css` | Neutral `[data-kind]` mapping (no per-kind color); card-component styles; sparkline area/endpoint; port centre dots |
| `components/format.ts` | `healthOfLoad` caps at warn: load/saturation never paints danger alone, so every load-driven meter/dot/strip cell follows the same impact rule |
| `components/glance.ts` | Distributed two-line layout with meter anchor |
| `components/Minimap.css`, `TrafficDots.tsx`, `nodeVisuals.ts` | Neutral minimap marks; smaller traffic dots; larger instance-stack step |
| `components/fit.ts` | `FIT_MAX` capped at 1.0 (Buildsys patch): fit never enlarges past natural size, so small diagrams don't billboard at 150% |
| `speed.ts` | Copied verbatim from upstream (not a patch - a previously missing file) |
| `learn/interview/session.ts` | Predict-only steps (no act button) auto-advance to watch once a guess is picked; without it the card strands in `do` forever |
| `sim/behaviour-ai.ts` (reranker) | `meanMs` is a cumulative mean over completed jobs, not a 1s-window rate ratio (which reads 0 between completion cohorts and starves lesson holds) |
| `learn/interview/appliedAi.test.ts` | Plays every lesson (AI + Foundations) through the real session functions on a fresh engine per step - the browser path, not a probe caricature |

Host duties outside the vendor tree that lessons depend on:
`SimAdapter` starts the engine op log per engine and registers the
double-charge / old-read readers; `SimAdapter` also forwards the
"Find the problem" finding as the canvas spotlight (`spotlightId` /
`spotlightKey`), and `src/features/learn/FindProblem.tsx` +
`WhatHappened.tsx` host the vendored bottleneck judge and Timeline
tracker on first-party UI (topbar button whose card drops from the top
bar clear of the inspector; a bottom-dock tab that surfaces itself on
loud lines; both stepping aside during lessons). The overflow menu also
swaps the inspector and lesson cards in place in the right column: the
inspector takes the lesson's slot (full height) while the lesson session
keeps running underneath, and swapping back lands on the current step.
Every danger-painted
card is tied to that narration and answer by the shared diagnosis in
`src/features/learn/diagnose.ts`: it names the defined problem from the
same signals the readout health uses (faults, error/impact shares, hard
down states, latency - judged only after enough settled flow) and the
fix in the UI (heal faults, or select the part to inspect it); lesson installs pin
the workspace seed
to 42 (restored on exit) so thresholds match the verified seeds; and
lesson documents carry the topology fault schedule (`document.faults` in
`src/lib/domain.ts`, re-emitted by `buildTopology`) so scheduled faults
(slow provider, restarts) fire exactly as upstream hosting would fire them.

`src/features/canvas/SimAdapter.tsx` is the only seam between Buildsys
and the vendor canvas: topology building inputs, engine ownership/driving,
snap-preference mirroring, spark-history feeding, and gesture→document
translation. When upstream moves, diff there first.

## Primitives inventory

`src/components/ui/primitives.tsx` wraps Base UI (`@base-ui/react`) in Buildsys
tokens: Button, IconButton, ToolbarButton, Badge, TextField, NumberField,
SelectField, SliderField, SegmentedControl, Switch, Menu/Dialog/Popover/
Tooltip/Tabs, AccordionSection, TreeRow, and the pointer-press feedback hook
(chained handlers - clipping a trigger’s handlers broke Base UI menus once).
Features compose these; no raw browser/Base UI surfaces ship unstyled.

## File map

| Path | What it is |
|---|---|
| `src/app/globals.css` | Buildsys tokens (dark + light), shell CSS, motion tokens |
| `src/app/layout.tsx` | Root layout, Geist fonts, pre-paint theme script, toaster |
| `src/app/api/simulate/route.ts` | Batch simulation API (Zod-validated) |
| `src/features/workspace/Workspace.tsx` | The shell: topbar, library, inspector, dock, dialogs |
| `src/features/canvas/SimAdapter.tsx` | Vendor seam: topology → engine → gestures/metrics |
| `mcp/server.ts`, `src/lib/mcp/tools.ts` | MCP stdio server and its transport-free tool handlers (list/get components, create/validate/simulate designs) - see [`MCP.md`](./MCP.md) |
| `src/features/learn/FindProblem.tsx`, `WhatHappened.tsx` | Canvas overlays hosting the vendored bottleneck judge + Timeline tracker on first-party UI |
| `src/lib/sim/topology.ts` | Shared document→Topology builder + kind map |
| `src/lib/sim/engine.ts` | Batch driver (vendor engine + tally) and result types |
| `src/lib/domain.ts` | Document/node/edge schemas, categories, config schema keys |
| `src/lib/registry.ts` | Component definitions: identity, defaults, learning content |
| `src/lib/workspace-actions.ts` | Pure graph operations (create/duplicate/connect rules) |
| `src/lib/storage.ts` | Persistence adapter (localStorage today) |
| `src/store/workspace.ts` | Zustand document + undo/redo + activity + save status |
| `src/lib/theme.ts`, `src/lib/sound.ts` | Theme store, interface-sound store |
| `src/vendor/sim/` | Vendored upstream canvas + engine (MIT) |
| `src/features/canvas/BuildsysCanvas.tsx` | Legacy XYFlow prototype - **not wired into the app** |

## Working in this repo

Verification (from the repo root): `pnpm lint`, `pnpm typecheck`, `pnpm test`,
`pnpm build`. Tests live beside the code; `src/lib/sim/behaviour.test.ts` is the
simulation contract suite (component behaviours, whole-system designs,
capacity math, traffic patterns, invariants - all seeded/deterministic).
For visual claims, run `pnpm dev` and check the canvas at fit zoom and at
100%+, in both themes; measure with the DOM (bounding boxes, computed styles)
rather than eyeballing screenshots.

Skills note for agents: skill directories are installed globally
(`~/.agents/skills` on the dev machine). List that directory for the current
set rather than trusting any document’s list, including this one. The families
that shaped the current system are the `better-*` interface skills,
`emil-design-eng` with `animate`/`transitions-*` for motion, `apple-design`
for gesture/LOD thinking, and `system-design` for the simulation suite.
