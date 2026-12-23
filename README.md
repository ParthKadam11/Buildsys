# Buildsys

Learn system design by building systems, not just reading about them.

Buildsys is a canvas-first learning workspace for system design: drag
components from the library onto an infinite canvas, wire them together,
tune typed configuration in the inspector, and watch a real simulation
engine answer with measured numbers - latency percentiles, queues,
throughput, failures - instead of opinions. Every component carries
short learning notes, and 20 guided lessons (10 classic system-design
product builds and 10 whole-product applied-AI builds) teach by making
you predict,
break, and measure.

## Run

```bash
pnpm install
pnpm dev
```

Open http://localhost:3000. The site root is the landing page; the
workspace itself is served at http://localhost:3000/workspace.

## Design with an MCP client

Buildsys ships a local MCP server (`pnpm mcp`) so MCP hosts such as
Claude Desktop, Claude Code, Cursor or OpenCode can list components,
compose a canvas design, validate it and simulate it with the same
engine as the web app. See [`docs/MCP.md`](./docs/MCP.md) for host
configuration and the tool list. To host the app itself on a server
(Docker Compose or systemd, with measured resource usage), see
[`docs/DEPLOY.md`](./docs/DEPLOY.md).

## Verify

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

## What you can do

- **Build on the canvas.** 48 registry components in a searchable
  library: drag-and-drop or click-to-add, connect with compatibility
  checks, multi-select, duplicate, undo/redo, snap-to-grid, keyboard
  nudging, right-click menus, and fit/zoom controls. Cards are
  resizable per component (corner grip, persisted) and show live
  figures - each kind leads with the numbers that define it, not a
  generic template.
- **Learn from the inspector.** Every component opens with Learning
  notes (what it is, why it exists, how it behaves, trade-offs,
  failure modes, real examples), then typed Configuration fields and
  Resources (latency, replicas) that feed the simulation directly.
- **Run it live.** Play/pause/reset at 0.5x-4x, a logarithmic traffic
  slider (1-5k req/s) you can drag mid-run until the system breaks,
  traffic dots flowing along connections (green got through, yellow
  refused/retried, red failed), one-click crash/slow/stall fault
  injection, and live transport metrics (p95, goodput, failing %,
  lost/s, elapsed time). **Find the problem** (topbar) reads the live
  snapshot and names the part holding the system back (ringing it on
  the canvas); the bottom dock's **What happened** tab narrates the run
  as dated lines - faults, queues filling, failures starting - and
  surfaces itself when something loud happens.
- **Run it exactly.** The Simulation tab runs the same engine headlessly
  through `POST /api/simulate` with tally-exact totals and a named
  bottleneck - the numbers the live view approximates, measured.
- **Follow the lessons.** The Lessons button opens one ordered path:
  Foundations chapter (classic product builds), then Applied AI
  chapter (ten whole-product builds covering every component kind:
  doc Q&A, coding assistant, moderation, search indexing, support
  agent, photo sharing, realtime chat, public API, job platform and
  the data platform capstone). Nothing is locked; jump anywhere.
- **Make it yours.** Dark/light themes, synthesized interface sound
  (mutable), resizable/collapsible panels with persisted layout, and a
  versioned workspace document saved to localStorage with a real save
  status. An example architecture loads on first run.

## Components

Classic: Client, API Gateway, Load Balancer, Server, Worker, Serverless
Function, Database, Read Replica, Cache, Message Queue, Stream Broker,
Object Storage, CDN, Rate Limiter, Circuit Breaker, Autoscaler, Region
Router, Sharded Database, Search Index, Time-Series Database, Graph
Database, Cold Storage, Pub/Sub, WebSocket Gateway, Sidecar Proxy, Cron
Scheduler, Bulkhead, Retry Queue, Transcoder, Edge Compute, Write-Behind
Cache, Load Shedder.

Applied AI: Inference Service (hosted or self-hosted with KV-cache
arithmetic, continuous batching, speculative decoding), Embedding
Model, Vector Database, Hybrid Retriever, Reranker, AI Gateway (model
routing, spend caps, abuse bands), Guardrails, PII Redaction, Evals,
Observability, Human Review Queue, Fine-tuning, KV Router, Semantic
Cache, Orchestrator, Tool Executor.

Not every classic kind has dedicated inspector fields yet; those run on
vendored defaults. Several applied-AI rates with no published source
(hosted prices, embedding/reranker/guardrail latencies, human review
times) ship unpriced or unmeasured and are labelled as such in the
inspector - the simulator never invents a constant.

## How the simulation works

One deterministic engine drives both live and batch runs through a
single shared topology builder, so a design means the same thing in
both. Finite slots and queues, per-kind behaviours (blocking servers,
token buckets, circuit breakers, cache hit models, queue/worker
pull semantics, lambda cold starts, per-prefix throttling, write
locks, replication lag, and the applied-AI kernels: prefill/decode
rooflines, KV pool admission, recall-priced vector search, sampled
evals), timeouts/retries, and crash/slow/stall/partition faults.
Same document + seed + steps always yields identical numbers.

## Code layout

- `src/lib/domain.ts` - categories, config schemas, document types.
- `src/lib/registry.ts` - component definitions and learning content
  (adding a component starts here).
- `src/lib/sim/topology.ts` - the one document-to-topology mapping
  shared by live and batch simulation.
- `src/lib/sim/engine.ts` - headless batch driver and tally types.
- `src/lib/storage.ts` - persistence adapter (localStorage today).
- `src/lib/example.ts`, `src/lib/workspace-actions.ts` - sample
  architecture and pure graph actions.
- `src/store/workspace.ts` - Zustand state, undo/redo, activity log.
- `src/features/canvas/SimAdapter.tsx` - the seam between the canvas
  document and the vendored engine/canvas (`src/vendor/sim/`, MIT -
  see its `LICENSE`). Buildsys patches to the vendored copy are
  inventoried in `docs/DESIGN_SYSTEM.md`. `BuildsysCanvas.tsx` beside
  it is an earlier prototype and is not wired into the app.
- `src/features/workspace/Workspace.tsx` - shell: topbar, library,
  inspector, dock, dialogs, shortcuts.
- `src/features/learn/` - lesson hosting (picker, lesson panel wiring).
- `src/components/ui/` - design-system primitives and toasts.
- `docs/` - product, architecture, simulation, design system,
  component behaviour reference, applied-AI plan and learning path,
  roadmap, and decision records. Start with `docs/DESIGN_SYSTEM.md`
  for how the UI is put together; `AGENTS.md` holds the mandatory
  skills, token, typography, and commit rules for contributors/agents.

## Limitations

No accounts, cloud sync, or multi-user editing yet - workspaces live
in your browser. Simulation fidelity is deliberately bounded: latencies
come from gamma service-time models and documented formulas, not from
profiling real infrastructure, and unmeasured rates stay labelled
rather than fabricated. See `docs/ROADMAP.md` for what is planned.

## License

MIT - see `LICENSE`. The vendored simulation engine in `src/vendor/sim/`
is MIT licensed by its own contributors (`src/vendor/sim/LICENSE`). The
bundled Geist and Plus Jakarta Sans fonts are under the SIL Open Font
License (`src/app/fonts/`).
