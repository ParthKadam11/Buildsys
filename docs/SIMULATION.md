# Simulation

Buildsys's simulation is the **vendored simulation engine**
(`src/vendor/sim/sim/`, MIT - workersio/sim), driven through one
shared seam for both the live canvas and the server batch API. The vendored
`sim/` files are identical to upstream except inventoried Buildsys patches: load-balancer health-check routing in
`sim/engine.ts`, the API-gateway spend-cap and abuse-band patch in
`sim/behaviour-messaging.ts` (`observesOutcome`, dollar bucket, uniform abuse
score), and the Buildsys-added `sim/behaviour-ai.ts` module
(registered in `behaviour.ts`) for applied-AI kinds: observability, evals,
guardrail, redactor, inference (step scheduler, fan-out, Self-RAG, tensor fit,
vision/speech), embedding, retriever, reranker, reviewqueue, finetune, plus
Wave 3 inference/RL kinds (batch, kvcache, specdecode, compress, modelrouter,
env, agent, rewardmodel, replay, rltrainer, menv, venv, curriculum, selfplay,
rewardshaper) and Wave 4 RAG pipeline kinds (chunker, decomposer, citation,
intent, decay, guard, ragtrace).
Snapshot stats added there include `ttftMeanMs`, `tpotMeanMs`, `kvOccupancy`,
`fitsOnGpus`, `budgetRejectRate`, `abuseBlockRate`, `spentUsd`, `leakRate`,
`scoredRate`, `costPerRunUsd`, and `driftScore`. Honest-readout patches in
`sim/behaviour-ai.ts` (and `components/Canvas.tsx`): `modelrouter` `weight` mode
books only `routed` counts with no name-guessing or latency surcharge (easy/hard
split is `difficultyRoll`-only); `replay` samples random minibatches every
`sampleBatchSize` transitions and emits detached batches downstream via
`fanoutDetached`; `venv` computes `throughputVsSingle` from engine counters as
`steps / reqs`. No F21 engine patch shipped. There is no second, home-grown engine:
an earlier Buildsys implementation was deleted when batch moved onto the vendor
engine so live and batch numbers cannot drift apart.

## Topology building (`src/lib/sim/topology.ts`)

`buildTopology(document, options)` is the only document→Topology mapping, used
by both modes:

- Registry kinds map to vendor kinds (`server → service`, `database → db`,
  `serverless → lambda`, …); unmapped kinds fall back to `service`.
- Every node starts from the vendor preset defaults (`defaultConfig(kind)` from
  `sim/presets.ts` - the exact knobs a freshly dropped upstream node carries),
  then inspector config fields override them one-to-one (capacity, queue limit,
  error rate, service variation, timeout/retries, cache keyed model, breaker
  threshold/window/open/probes, token-bucket rate/burst, gateway auth, lambda
  cold-start/concurrency, broker partitions, object-store prefix rate, client
  traffic pattern/period/burst/herd/key-skew, …).
- Resources: `latencyMs` becomes `serviceMs` for work-performing kinds
  (queue/broker ack costs are vendor-owned and excluded); replicas become
  `instances` (or `replicaCount` for read replicas).
- Offered traffic is split evenly across client nodes (`trafficRps / clients`).
  Generation pacing is Buildsys-patched in the engine: the `steady` pattern
  (the slider default) spaces arrivals evenly at the mean gap, so the rate
  the transport slider dials is the rate clients actually offer, second by
  second - shaped patterns (spike, bursty, herd, ramp, diurnal) keep their
  stochastic draws. The gateway preset's abuse bands default off (100 =
  never) so a freshly placed gateway passes traffic until configured.
- Edges referencing missing nodes are dropped. Faults become a timed
  `FaultEvent[]` schedule on the topology (crash → `crash`, slow → `slow` ×5,
  stall → `pause` with the window as `pauseMs`).
- The seed rides on the topology (`topology.seed`), as in upstream saved designs.

## Live mode (`src/features/canvas/SimAdapter.tsx`)

The adapter owns one engine instance and drives it exactly like upstream’s App:

- `advanceAtSpeed` (upstream `speed.ts`, copied verbatim): repeated
  frame-size advances at 0.5/1/2/4× with an 8ms frame budget; a `SpeedMeter`
  reports the achieved speed when the machine cannot sustain the chosen one.
- Snapshots render at 10Hz; transport metrics are the snapshot’s system
  figures (windowed rates/percentiles - upstream’s own definitions).
- Config-only edits (load slider, inspector knobs) go through
  `engine.updateNodeConfig(...)`; structural edits hot-swap via
  `engine.setTopology(...)`. Both preserve runtime state.
- Per-node sparklines are 1Hz×60 ring buffers sampled on the engine clock from
  `readoutFor(...).spark`, mirroring upstream’s App.
- Fault injection is imperative (`injectFailure`), with heal-all clearing the
  tracked set. Play/pause/reset recreate the engine from the current topology
  and seed; live runs are continuous (no duration finish).

## Batch mode (`src/lib/sim/engine.ts`, `POST /api/simulate`)

`simulateArchitecture(document, options)` builds the same topology, runs the
engine headlessly in 100ms steps to `durationSec`, and reads the engine tally
(`startTally`/`stopTally`/`readTally`):

- `offered/completed/failed` and per-reason failure counts are tally-exact.
- Latency percentiles and mean are computed from every successful request’s
  measured end-to-end latency in the tally - never estimated.
- Per-node rows report the final snapshot verbatim (utilisation, queue depth,
  p50, hit rate, lifetime completed/failed).
- `acceptedAsync` = tally jobs queued + broker completions;
  `jobsCompleted` = worker completions. Retry *attempts* are not counted by
  upstream’s tally, so `summary.retries` is always 0 (retries still happen in
  the engine when configured; they just aren’t reported).
- Safety cap: runs estimating over 1,000,000 offered requests are rejected.

## API

- `GET /api/health` → `{ ok: true, service: "buildsys-simulation" }`
- `POST /api/simulate` - JSON in, simulation result out:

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
Invalid documents, documents without a client entry component, unknown fault
targets, and oversized runs return HTTP 400 with an explanatory `error`
(and `details` for schema issues).

## Determinism

Same document + seed + options ⇒ identical numbers, live and batch. A test in
`src/lib/sim/engine.test.ts` compares batch output against a direct vendor
`Engine` run (including with edge outcomes enabled, as live uses) and asserts
exact equality of offered/completed/failed and p95.

## Vendor patches inventory

- `src/vendor/sim/sim/behaviour-ai.ts` (`menv.onAdmit`): Buildsys patch — return `'serve'` instead of `'passthru'` so `addServiceDelay(costMs)` (including `roundRobin` `stepMs * nAgents`) is honoured by the engine.
- `src/vendor/sim/learn/exampleTask.ts` (`StatField`): Buildsys patch — expose wave-3 inference, wave-3 RL, and wave-4 RAG stat fields for per-component lesson probes.
- `src/vendor/sim/learn/interview/LearnPicker.tsx` & `questions.ts`: Buildsys patch — surface `AI_COMPONENT_QUESTIONS` under the **Component lessons** chapter.
