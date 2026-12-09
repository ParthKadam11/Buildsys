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

- Canvas-first workspace (Next.js App Router, React, strict TypeScript, Tailwind tokens, `@xyflow/react`, Zustand, Zod).
- Registry-driven components: Client, API Gateway, Load Balancer, Server, Worker, Serverless Function, Database, Read Replica, Cache, Message Queue, Stream Broker, Object Storage, CDN, Rate Limiter, Circuit Breaker. Observability and AI Infrastructure categories exist and are honestly shown as planned/empty.
- Searchable library: drag components onto the canvas (HTML5 drag with drop highlight) or use the Add button / keyboard.
- Canvas: custom neutral nodes/edges with arrowheads, dotted grid, minimap, custom zoom/fit controls, pan/zoom, connect with compatibility checks, select/multi-select (Shift+drag), move, delete (Del key, toolbar, context menu, inspector), duplicate, undo/redo, snap-to-grid toggle, right-click context menus, keyboard shortcuts dialog (Ctrl+/), and a loadable example architecture.
- Inspector: Identity, Description, typed Configuration (per registry schema), Resources (capacity/latency/replicas), and Learning (what/why/behavior/use cases/trade-offs/performance/failure modes/examples).
- Resizable and collapsible library, inspector, and bottom activity/components/connections panels (persisted layout, keyboard-adjustable separators, double-click reset; panels collapse on narrow screens).
- Persistence: versioned Zod-validated workspace document in localStorage via a replaceable storage adapter, with a real save status in the header and retry on failure. Panel layout persists separately.
- Activity log tab records real actions (add, connect, delete, save, load, errors).
- Simulation backend: `POST /api/simulate` runs a seeded discrete-event simulation of the canvas on the server (finite slots, FIFO queues, gamma service times, measured p50/p95/p99, cache hits, async worker jobs, rate limiting, circuit breaking, timeouts/retries, and crash/slow/stall faults). The Simulation tab in the bottom panel drives it and shows measured results with bottleneck explanations. See `docs/SIMULATION.md`. Inspired by BreakScale (workersio/breakscale); the engine is an original Archflow implementation.
- Live simulation: the same engine runs steppable in the browser — play/pause/reset at 1×–8×, tokens visibly flowing along connections on the canvas, a traffic slider you can drag mid-run until the system breaks, live counters and per-component queue/busy readouts, and one-click crash/slow fault injection on the selected component.
- Canvas: BreakScale’s canvas + engine are vendored under `src/vendor/breakscale/` (MIT, see its `README.md`/`LICENSE` there) and driven through `src/features/canvas/BreakscaleAdapter.tsx`, which maps Archflow’s registry document to their Topology and translates gestures back into document actions. Their traffic dots (bounded pool, measured outcome colours) ride their wires exactly as drawn.

## Not implemented yet

No live animated traffic/metrics streaming, auth/cloud sync, AI components or assistant, or guided challenges yet. Resource fields (capacity/latency/replicas) feed the simulation engine as service-time and instance inputs. See `docs/ROADMAP.md`.

## Layout of the code

- `src/lib/domain.ts` — categories, config schemas, workspace document types, learning content types.
- `src/lib/registry.ts` — component definitions (adding a component is one entry here).
- `src/lib/storage.ts` — storage adapter interface + localStorage implementation.
- `src/lib/example.ts`, `src/lib/workspace-actions.ts` — sample architecture and pure graph actions.
- `src/store/workspace.ts` — Zustand workspace state with undo/redo and activity.
- `src/features/canvas/ArchflowCanvas.tsx` — XYFlow canvas, custom node/edge rendering, gestures.
- `src/features/workspace/Workspace.tsx` — shell, library, inspector, panels, dialogs, shortcuts.
- `src/components/ui/` — design-system primitives (Base UI) and Sonner toasts.
- `docs/` — product, architecture, roadmap, and decision records. `AGENTS.md` holds the mandatory skills/token rules for future sessions.
