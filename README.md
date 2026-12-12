# Archflow

Learn system design by building systems, not just reading about them.

Archflow is a canvas-first workspace for visually building architectures: add components from a searchable library, connect them, edit typed configuration in the inspector, and read short learning notes for each component.

## Run

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000.

## Verify

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## What's implemented

- Canvas-first workspace (Next.js App Router, React, strict TypeScript, Tailwind tokens, Zustand, Zod), with the canvas and simulation engine vendored from BreakScale (`src/vendor/breakscale/`, MIT).
- Registry-driven components: Client, API Gateway, Load Balancer, Server, Worker, Serverless Function, Database, Read Replica, Cache, Message Queue, Stream Broker, Object Storage, CDN, Rate Limiter, Circuit Breaker, Autoscaler, Region Router, Sharded Database, Search Index, Time-Series Database, Graph Database, Cold Storage, Vector Database, Pub/Sub, WebSocket Gateway, Sidecar Proxy, Cron Scheduler, Bulkhead, Retry Queue, Transcoder, Edge Compute, Write-Behind Cache, Load Shedder. Each maps to a Breakscale simulator kind; the newer ones use Breakscale's default tuning and have no Archflow-specific inspector fields yet.
- Guided interview lessons (top-bar "Lessons"): Breakscale's 10 system-design questions. Each step installs a design, asks you to guess what breaks, runs the live simulation, and grades the guess against measured numbers.
- Searchable library: drag components onto the canvas (HTML5 drag with drop highlight) or use the Add button / keyboard.
- Canvas: BreakScale's canvas with neutral component cards (icon + kind label + live figures), dotted grid, minimap, zoom/fit controls, pan/zoom, connect with compatibility checks, select/multi-select (Shift+drag), move, delete (Del key, toolbar, context menu, inspector), duplicate, undo/redo, snap-to-grid toggle (in the "More workspace actions" menu), right-click context menus, keyboard shortcuts dialog (Ctrl+/), and a loadable example architecture.
- Inspector: Identity, Description, typed Configuration (per registry schema), Resources (capacity/latency/replicas), and Learning (what/why/behavior/use cases/trade-offs/performance/failure modes/examples).
- Resizable and collapsible library, inspector, and bottom activity/components/connections panels (persisted layout, keyboard-adjustable separators, double-click reset; panels collapse on narrow screens).
- Persistence: versioned Zod-validated workspace document in localStorage via a replaceable storage adapter, with a real save status in the header and retry on failure. Panel layout persists separately.
- Activity log tab records real actions (add, connect, delete, save, load, errors).
- Simulation: one vendored BreakScale engine drives both live and batch runs through a shared topology builder — measured percentiles, finite slots/queues, per-kind behaviours (cache, queues/workers, token buckets, breakers, lambda cold starts, per-prefix throttling), timeouts/retries, and crash/slow/stall faults. `POST /api/simulate` runs it headlessly on the server with tally-exact totals; the Simulation tab shows measured results with bottleneck explanations. See `docs/SIMULATION.md`. Applied-AI cards use the same engine. Hosted prices, human review time, and several media rates default to unpriced or unmeasured and are labelled in the inspector.
- Live simulation: the same engine runs in the browser — play/pause/reset at 0.5×–4× (upstream speed model, with measured-speed shortfall reporting), traffic dots flowing along connections, a logarithmic traffic slider (1–5k req/s) you can drag mid-run until the system breaks, live transport metrics and per-component readouts/sparklines, and one-click crash/slow fault injection on the selected component.
- Canvas: BreakScale's canvas + engine are vendored under `src/vendor/breakscale/` (MIT, see its `LICENSE` there) and driven through `src/features/canvas/BreakscaleAdapter.tsx`, which maps Archflow's registry document to their Topology and translates gestures back into document actions. Archflow-specific patches to the vendored copy are inventoried in `docs/DESIGN_SYSTEM.md`.

## Not implemented yet

No auth/cloud sync, AI components or assistant, or guided challenges yet. Resource fields (capacity/latency/replicas) feed the simulation engine as service-time and instance inputs. See `docs/ROADMAP.md` and `docs/DESIGN_SYSTEM.md`.

## Layout of the code

- `src/lib/domain.ts` — categories, config schemas, workspace document types, learning content types.
- `src/lib/registry.ts` — component definitions (adding a component is one entry here).
- `src/lib/storage.ts` — storage adapter interface + localStorage implementation.
- `src/lib/example.ts`, `src/lib/workspace-actions.ts` — sample architecture and pure graph actions.
- `src/store/workspace.ts` — Zustand workspace state with undo/redo and activity.
- `src/features/canvas/BreakscaleAdapter.tsx` — live canvas seam (topology → vendored engine → gestures/metrics). `ArchflowCanvas.tsx` beside it is the earlier XYFlow prototype and is not wired into the app.
- `src/features/workspace/Workspace.tsx` — shell, library, inspector, panels, dialogs, shortcuts.
- `src/components/ui/` — design-system primitives (Base UI) and Sonner toasts.
- `docs/` — product, architecture, simulation, design-system (`DESIGN_SYSTEM.md` — start there for how the UI is put together), roadmap, and decision records. `AGENTS.md` holds the mandatory skills/token rules for future sessions.
