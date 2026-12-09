# Simulation backend

Archflow's simulation runs server-side so the same engine can later power
live metrics, challenges, and AI-assisted experiments without duplicating
model code in the browser. The design was inspired by BreakScale
(workersio/breakscale): measured percentiles instead of formulas, finite
capacity with real queues, and deterministic seeded runs. The implementation
here is original to Archflow and written against our own registry/component
model; no BreakScale code was copied.

## Engine (`src/lib/sim/engine.ts`)

A pure TypeScript discrete-event simulator with no React/DOM/I/O:

- Requests are tokens travelling the architecture graph from entry
  components (clients, or indegree-0 nodes).
- Every component has finite service slots (`slotsPerReplica × replicas`),
  a FIFO waiting queue with a per-type limit, and shed-on-full behavior.
- Service times are gamma-distributed (mean × coefficient of variation per
  component type, overridden by a node's Latency field). A seeded
  mulberry32 RNG plus gamma sampling makes runs reproducible.
- Percentiles (p50/p95/p99) are measured from completed tokens, never
  derived from the mean.
- Per-component behavior:
  - Load Balancer round-robins across healthy downstream targets.
  - Cache/CDN short-circuit on a hit (hit rate by eviction policy; 90% CDN).
  - Message Queue / Stream Broker accept work asynchronously and hand jobs
    to downstream Workers, which process them with their own slots.
  - Rate Limiter enforces a token bucket (`rateLimitRps`, `burst`).
  - Circuit Breaker opens after consecutive failures on paths through it,
    fast-fails during cooldown, then allows traffic again.
  - Server/Gateway call all downstream targets sequentially; Database,
    Read Replica, Object Storage, Serverless are finite-slot services.
- Options: traffic rate (Poisson arrivals), duration, seed, per-request
  timeout with retries (timed-out work keeps burning downstream capacity
  in the background, which is how retry amplification shows up), and
  faults (crash / slow ×5 / stall ×20 on a node during a time window).
- Output: offered/completed/failed/inflight, success rate, measured
  latency percentiles, failure-reason breakdown, per-node utilization,
  queue depths, processed/failed counts, a per-second completion series,
  and plain-language bottleneck explanations.
- Safety caps: at most 500k offered requests per run; the API rejects
  larger runs with an explanatory error.

## API

- `GET /api/health` → `{ ok: true, service: "archflow-simulation" }`
- `POST /api/simulate` — JSON in, simulation result out:

```json
{
  "document": { "version": 1, "nodes": [], "edges": [] },
  "trafficRps": 100,
  "durationSec": 30,
  "seed": 42,
  "timeoutMs": 0,
  "maxRetries": 0,
  "faults": [{ "nodeId": "db-1", "type": "crash", "fromSec": 5, "toSec": 15 }]
}
```

`document` is validated with the same Zod schema used for persistence.
Invalid documents, unknown fault targets, and oversized runs return HTTP
400 with an explanatory `error` (and `details` for schema issues).

## UI

The bottom panel's **Simulation** tab (or the **Run simulation** header
button) posts the current canvas to the API and renders the measured
summary, per-second completion chart, explanations, and a per-component
table. Selecting a component also shows its last-run stats in the
inspector's "Last simulation" section.

### Live mode

The same engine also runs steppable in the browser (`SimEngine.advanceTo`):

- Play / Pause / Reset with 1×–8× speed control.
- Tokens visibly flow along edges on the canvas (blue requests, green
  async jobs), queue at busy components, and dim when abandoned after a
  timeout. Positions interpolate between engine snapshots via
  requestAnimationFrame without per-frame React renders.
- A Traffic slider retargets arrivals mid-run (`setTrafficRps`), so you
  can drag load up until queues form and watch it break.
- Fault injection while running: select a component, then Crash (node
  down) or Slow (5× service) it for 10 simulated seconds, or Heal all
  active faults.
- Live counters (completed/failed/in-flight/success/p95), per-component
  busy/queue readouts, and a finish summary. Live runs add a 180ms
  per-hop transit model so movement is visible; batch API runs use 0ms
  transit for exact latency measurement.

Both modes share one engine core, so live behavior and batch numbers are
the same model.

## Not yet

Traffic-shape presets (ramp/spike/cycle), pinned comparison runs,
saving/replaying a specific live run as a shareable link, and guided
challenges are future phases (see ROADMAP).
