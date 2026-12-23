# Decisions

Records of what the current system chose and why. When a decision changes, the
entry is rewritten to describe the new state (superseded reasoning lives in git
history), so this file always describes the system as it is.

## 1. Canvas-first App Router application

Next.js App Router, React, strict TypeScript, Tailwind tokens, Zustand, Zod.
The defining interaction is building an architecture graph; the rest of the
interface is workspace chrome around the canvas.

## 2. Registry as the extension boundary

Component metadata - defaults, config fields, connection policy, learning
content - lives in one registry (`src/lib/registry.ts`). Library, inspector,
and canvas render from it. Adding a component is a registry entry plus (when
its vendor kind has a different name) one line in the kind map in
`src/lib/sim/topology.ts`; canvas rendering and simulation stay generic.

## 3. Typed document + Zustand + Zod validation

Editing state is a Zustand store over a versioned document, validated with Zod
at serialization and hydration boundaries. Untrusted saved data can never
become application state; invalid saves produce a recoverable error state.

## 4. Replaceable local persistence

An async storage adapter with a localStorage implementation today
(`buildsys.workspace.v1`; panel sizes under `buildsys.panel-sizes.v1`).
A backend can replace it without touching canvas or inspector features.

## 5. Existing accessible primitives over custom overlays

Base UI for menus/popovers/dialogs/tooltips/tabs, Sonner for toasts, all
restyled through Buildsys tokens in `src/components/ui/primitives.tsx`.
Focus management, keyboard mechanics, and dismissal semantics are hard to get
right alone and are not reimplemented.

## 6. One simulation engine: the vendored simulation engine

Live and batch simulation both run the vendored upstream engine
(`src/vendor/sim/sim/`) through the single shared topology builder.
Numbers can therefore never drift between modes: live metrics are the
snapshot’s own windowed figures, batch totals are the engine tally’s exact
counts and latencies. (An earlier home-grown Buildsys engine was deleted for
exactly this drift.) The seed rides on the topology, as in upstream designs.

## 7a. Applied-AI behaviours live in `behaviour-ai.ts`

New applied-AI kinds are behaviour objects in the Buildsys-added vendor file
`src/vendor/sim/sim/behaviour-ai.ts`, registered in `behaviour.ts`.
The event loop stays kind-agnostic. Every vendor-side change is commented
`Buildsys patch` and listed in `docs/SIMULATION.md`.

The API gateway spend cap and abuse bands are an inventoried patch on the
existing `apigateway` behaviour in `behaviour-messaging.ts`. Palette `stage`
(`core` | `later` | `advanced`) marks advanced aliases and fine-tuning.
Shadow traffic, the KV-router scorer, and a GraphRAG-global kind stay blocked.

## 7. Vendor seam with inventoried patches

`src/features/canvas/SimAdapter.tsx` is the only seam between Buildsys
and the vendored canvas/engine. Changes inside `src/vendor/` are kept small,
commented `Buildsys patch`, and inventoried in `docs/DESIGN_SYSTEM.md` so an
upstream upgrade can re-apply them deliberately instead of discovering them
by breakage.

## 8. Geist is self-hosted

Geist Sans (UI/display) and Geist Mono (numbers/code) are bundled woff2 files
with real 400/500/600 faces and synthesis disabled - no runtime font fetch, no
synthesized weights, system fallback stack for resilience.

## 9. Theme via a `data-theme` attribute on `<html>`

A pre-paint script in the root layout reads `buildsys.theme.v1` (falling back
to OS preference, then dark) and sets `data-theme`. Buildsys light values live
in `:root[data-theme="light"]` in `globals.css`; the vendor dark token block
is scoped to `:root:not([data-theme="light"])`. One attribute flips both
token sets with no flash. Dark remains the default theme.

## 10. Neutral canvas chrome

Canvas components carry no per-kind color anywhere (cards, minimap, legend):
identity is icon + written kind label. Color on the canvas means state only -
selection, health, faults, link validity, traffic outcomes. Differentiation
by tint was tried twice (vendor pastel palette, Buildsys category palette)
and removed both times: it added noise without adding information.

## 11. Numbers are displayed verbatim, in fixed-width fields

UI layers never estimate, sample, or rescale engine numbers. Batch results
report snapshot/tally values as-is; where upstream exposes no lifetime count
(cache hits), the UI shows the vendor’s windowed rate instead of an invented
count. User-facing numbers sit in fixed-width tabular fields so digit-count
changes never resize layout.

## 12. Simulation driving mirrors upstream

Playback uses upstream’s `speed.ts` verbatim (0.5/1/2/4×, repeated
frame-size steps, frame budget, measured-speed shortfall). Config-only edits
patch the running engine via `updateNodeConfig`; structural edits hot-swap
via `setTopology`. Snapshots render at 10Hz, sparklines are 1Hz×60 ring
buffers sampled on the engine clock.

## 13. Interface sound is synthesized, quiet, and optional

No audio assets: short WebAudio blips from `src/lib/sound.ts`, delegated from
a single click listener with per-action overrides, gated on user gesture,
gain-capped, persisted on/off (`buildsys.sound.v1`, default on).

## 14. Lessons drive the workspace through a host, not a second canvas

The vendored lesson engine expects to own the vendored engine's app state. Instead of
forking it, Buildsys gives it a three-call host (install, config, inject) and
a live feed of topology and snapshot. Lesson designs become ordinary workspace
documents, carrying exact vendor settings in `bsConfig`, so they stay editable
and persist like any design. The lesson state lives above the adapter, so
restarting the engine for a new step does not reset the lesson.

## 15. A landing page at `/`, the workspace at `/workspace`

The site root is a marketing landing page (`src/features/landing/`); the
canvas workspace moved to `/workspace`. The landing is built from the same
tokens and Base UI primitives as the app, so it reads as the same product, and
its hero is a static product shot built from the real registry vocabulary -
not a second, interactive simulation. It renders a fixed, believable run
(no fake controls, no duplicated engine), with the whole shot described for
screen readers and cropped rather than shrunk on narrow screens.

## 16. Usage analytics are anonymous counts on self-hosted Umami

Designs stay in the browser. The only thing sent is anonymous usage counts to
a self-hosted Umami (`analytics.buildsys.xyz`, Postgres on the same VPS):
page views plus product events from `track()` in `src/lib/analytics.ts`
(`component-added`, `connection-added`, `live-simulation-started`,
`simulation-run`, `fault-injected`, `lesson-started`, `design-imported`,
`design-exported`, `shared-link-opened`). Umami sets no cookies. Event data
carries only registry types, lesson ids, and component counts - never design
content, names, or file names. Only `buildsys.xyz` reports (`data-domains`);
beta and localhost send nothing. Visitors with blockers are not counted, so
the numbers are a floor.
