# Architecture

## Runtime boundaries

- **App Router shell** (`src/app`) owns document metadata, fonts, the pre-paint
  theme script, global tokens (`globals.css`), and the two API routes
  (`api/health`, `api/simulate`).
- **Workspace feature** (`src/features/workspace/Workspace.tsx`) composes the
  whole shell — topbar, library, canvas, inspector, bottom dock, dialogs — and
  is the only module that knows the overall panel layout.
- **Component registry** (`src/lib/registry.ts`, schemas in `src/lib/domain.ts`)
  is the source of truth for component identity, category, icon, defaults,
  configuration fields, connection rules, and learning content. Canvas and
  simulation code must not branch on registry types beyond the kind map in
  `src/lib/sim/topology.ts`.
- **Canvas seam** (`src/features/canvas/BreakscaleAdapter.tsx`) maps the typed
  document to a vendor Topology, owns the engine instance and its driving loop,
  and translates vendor gestures (selection, moves, connects, drops, renames,
  deletes) back into document actions. Everything visual on the canvas belongs
  to the vendored renderer (`src/vendor/breakscale/`); the adapter is the only
  file that should need to change when that boundary moves.
  `src/features/canvas/ArchflowCanvas.tsx` and `src/features/canvas/TrafficDots.tsx`
  beside it are the earlier XYFlow prototype and are **not wired into the app**.
- **Simulation** (`src/lib/sim/`) contains the shared topology builder
  (`topology.ts`), the batch driver (`engine.ts`, vendor engine + tally), and
  the behaviour/contract test suites. The engine itself is vendored upstream
  code — see `docs/SIMULATION.md`.
- **Workspace state** (`src/store/workspace.ts`) is Zustand: document, undo/
  redo stacks, activity log, and save status. Ephemeral UI state (selection,
  panels, theme, sound, dialogs) lives in `Workspace.tsx` or its own small
  stores (`src/lib/theme.ts`, `src/lib/sound.ts`).
- **Persistence** (`src/lib/storage.ts`, schemas in `src/lib/domain.ts`) is a
  versioned Zod-validated document behind a replaceable adapter; the shipped
  adapter is browser localStorage (`archflow.workspace.v1`). Panel sizes persist
  separately under `archflow.panel-sizes.v1`.
- **UI primitives** (`src/components/ui/`) wrap Base UI controls and own their
  states; tokens live in global CSS, not feature components. Toasts are Sonner
  with a custom unstyled card (`toasts.tsx`).

## Data flow

```text
registry ──▶ library / inspector / canvas        (definition flow, read-only)
user edit ─▶ workspace actions ─▶ Zustand document ─▶ Zod-validate ─▶ storage adapter
document ──▶ buildTopology ──▶ vendor Engine ──▶ live snapshot (canvas + transport)
                                              └─▶ batch tally (POST /api/simulate)
```

Canvas node data is a registry type key, an editable label, free-form config,
and resource estimates (latency/replicas). Simulation results are never stored
on the canvas; the inspector's "Last simulation" section reads the most recent
batch result held in memory.

## Guided lessons

`src/features/learn/LessonLayer.tsx` hosts the vendored lesson engine
(`src/vendor/breakscale/learn/interview`). It reads the live topology and
snapshot from `src/features/canvas/liveFeed.ts`, which the adapter publishes
each tick without re-rendering the workspace. Lessons act through a three-call
host: `install` converts a vendor topology with `documentFromTopology` and
restarts the engine through the adapter's `runKey`, `config` patches a node's
`bsConfig` (exact vendor settings, applied last in `buildTopology`), and
`inject` forwards faults to the adapter. Shared Breakscale primitives come
from `learn/shared.css`, scoped to the lesson surfaces.

## Extension seams

- **New component type:** one registry entry (identity, defaults, learning,
  config fields) plus a kind mapping in `topology.ts` if a vendor kind differs.
  Canvas, inspector, and simulation pick it up generically.
- **New inspector knob:** a registry config field plus its mapping in
  `topology.ts` onto the vendor `NodeConfig` field it names. Knobs that map to
  nothing upstream were removed rather than kept as decoration.
- **Persistence:** swap the storage adapter; document, canvas, and inspector
  code do not change.
- **Vendor upgrades:** copy upstream files over `src/vendor/breakscale/`, then
  re-apply the inventoried Archflow patches listed in `docs/DESIGN_SYSTEM.md`
  (“Vendor seam and Archflow patches”) and re-run the simulation suites.

## Workspace sizing

Library, inspector, and bottom dock are floating panels over a full-bleed
canvas. Each resizes from its own embedded edge (drag, keyboard arrows,
double-click reset) within min/max limits, collapses independently, and
persists sizes locally. The canvas safe area (used for fit/zoom-to-fit and
palette placement) tracks panel sizes so nodes never hide under chrome.
Narrow screens (≤900px) default the side panels to collapsed; at ≤760px the
transport wraps to a second top line.

## State ownership

Persistent (document): name, nodes, edges, per-node config/resources, grid
snap preference, onboarding dismissal. Persistent (browser): panel sizes,
theme (`archflow.theme.v1`), sound (`archflow.sound.v1`).
Ephemeral: selection, dialogs, save indicator, activity log, live-run state.
