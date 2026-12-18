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
- The transport names its load after the workload (`src/lib/sim/workload.ts`):
  walking downstream from each client, the first component with its own work
  unit sets it (agent/env → steps, chunker → docs, retriever/reranker/
  decomposer/intent → queries, replay/reward shaper → transitions, RL trainer
  → minibatches, reward model → responses, curriculum → episodes, self-play →
  matches, fine-tune → jobs; LLM serving keeps requests). Clients feeding
  different units fall back to requests. The metric set and slider range
  follow the workload too, every figure read from the same snapshot (system
  figures, or node stats summed / throughput-weighted across the kind):
  web p95·goodput·failing·lost; LLM serving TTFT·TPOT·output tok/s·goodput·
  failing (the vLLM benchmark set); RAG queries p95·QPS·tokens·failing·lost;
  ingestion indexed·chunks·embed tok/s; RL SPS·episodes·return·episode
  length (vectorized: sub-env steps); replay stored·buffered·sampled;
  trainer trained·in step·$/batch; reward model scored·score; curriculum
  scheduled·difficulty; self-play played·Elo·win rate; fine-tune running·
  done/h·$/run. Slider ceilings: 5k/s (the engine's live ceiling) for light
  units, 1k/s for LLM requests, documents, responses, episodes and matches,
  100/s for minibatches and training jobs; each covers its lessons' loads.
  The engine is unchanged: the client still emits one item per unit of load.
  The load is always the total across clients. A lesson client's carried rate
  is its share of that total, so moving the load scales every client and keeps
  the lesson's mix; until the learner moves it (or a lesson step sets a client
  rate), the lesson runs at exactly its own rates, fractional ones included.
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
- `src/vendor/sim/learn/interview/LearnPicker.tsx` & `questions.ts`: Buildsys patch — surface `AI_COMPONENT_QUESTIONS` under the **Component lessons** chapter. The picker is redesigned (`lsn-*` in `LearningPath.css`): two chapters with their own counts, each lesson one full-row button with a mono index, a segment per step and its standing. The **Foundations** chapter credits BreakScale (linked to its repository), whose ten lessons it carries unchanged.
- `src/vendor/sim/sim/engine.ts` (`LatencyRing.percentiles`): Buildsys patch — walk every sample inside `LATENCY_WINDOW_MS` (bounded by `LATENCY_RING = 4096`) without striding. Striding from `head - 1` shifted the sampled subset on every arrival, causing `p95`/`p99` to jump as tail outliers popped in and out.
- `src/vendor/sim/learn/interview/LearnCard.tsx`, `QuestionScreen.tsx` & `LearnCard.css` (`lc-*`): Buildsys patch — the lesson panel's own look: a head with the lesson's name and Leave, a segmented step bar with the step count and first-try score, a labelled "Your guess" block with A/B/C-keyed choices, a verdict rule coloured by the result, and chevron Back/Next. The card, focused only for screen readers, draws no focus ring. Lesson flow and logic are unchanged.
- `src/vendor/sim/sim/behaviour-ai.ts` (`env`/`menv.decorateStats`): Buildsys patch — `activeEpisodes` counts only running episodes; `menv.agentsActive` reports the configured `nAgents` (it was the size of the per-key episode map, which grew with traffic).
- `src/vendor/sim/sim/behaviour-ai.ts` + `types.ts` (`NodeStats`): Buildsys patch — publish per-second rates for kinds that serve no slots: `shapedPerS`, `docsPerS`, `chunksPerS`, `queriesPerS`, `subQueriesPerS`, `checkedPerS` (citation, recency filter, context guard).
- `src/vendor/sim/sim/behaviour-ai.ts` (`chunker`, `decomposer`, `replay`): Buildsys patch — admission serves the request at the node (`serveWithin`, no slots held) and `onServiceComplete` emits the detached chunks / sub-queries / minibatch and returns `'complete'`, as the transcoder does. They returned `'handled'` without resolving the caller, so every document, query and transition failed (measured 100% errors, 0 goodput at 20 rps). `creditsJoinCompletion` is false for all three so detached copies are not booked twice; replay no longer adds `serviceMs` twice.
- `src/vendor/sim/sim/behaviour-ai.ts` (`compress`, `env`, `rewardmodel`, `venv`, `selfplay`, `citation`): Buildsys patch — return `'serve'` instead of `'passthru'`. A `'passthru'` admission (`engine.ts` `beginZeroService`) never consumes `addServiceDelay`, and the next hop is a fresh child request, so the delay was lost outright: compress time, step time, score time, match time and verify time had no effect on any latency (measured: p50 unchanged at 0 ms and 500 ms). An earlier note here claimed end-to-end latency still included it; it did not.
- `src/vendor/sim/sim/behaviour-ai.ts` (`intent`, `ragtrace`): Buildsys patch — served at the node with `serveWithin` and no slot (as the chunker does), so classify time and per-stage trace overhead apply without their capacity-1 preset queueing traffic.
- `src/vendor/sim/sim/behaviour-ai.ts` (`batch`): Buildsys patch — a released batch is served at the node with `serveWithin` (it used `resumeAdmission`, a zero-service hop that dropped `formMs`), and every member pays `formMs`, not only the first. Buffered members hold a pool slot (`holdPool`) so one whose call resolves leaves the buffer through `onPoolRelease`; the flush timer belongs to one live member, moves to the next with the same deadline, and a wake from a batch that already left at `maxBatchSize` is ignored. Before, that stale wake flushed the next batch early whenever the previous batch was still in flight downstream (measured mean batch 2.6 instead of 4).
- `src/vendor/sim/sim/behaviour-ai.ts` (`inference`): Buildsys patch — each running request's KV reservation is recorded and released exactly on drain (`reservedKv`); re-reading `kvNeed()` at drain drifted the pool when prompt/output tokens, images, GPUs or the mode were edited mid-run (lowering them stranded capacity permanently). Prompt fetch, Self-RAG, decode-phase KV transfer (now including visual tokens) and STT count as work before the first token, TTS as work after the last, in TTFT and total for all three modes; they were charged to the request but missing from every readout. The steps scheduler's total now runs from queue entry like the formula and hosted modes. `minCacheableTokens` is honoured: a prompt below it never hits the prefix cache, in latency or cost.
- `src/vendor/sim/sim/behaviour-ai.ts` (`intent`): Buildsys patch — retrieval/general/calc shares are weights normalised to their sum, so `calcSharePct` is honoured (calc was the remainder and its knob did nothing).
- `src/vendor/sim/sim/behaviour-ai.ts` (`kvcache`): Buildsys patch — the block pool is recomputed on every admit and free blocks move by the delta, so live edits to pool size, block size or max blocks take effect (the pool froze at the first request).
- `src/lib/sim/topology.ts` + inspector: chunker document size, decomposer query size and context guard prompt/retrieved-context sizes map `promptTokens`/`outputTokens` into the engine. Their behaviours already read these; without an input they ran on fixed defaults, so `maxSubQueries` above 1 never applied.
- Known limit, not changed: other `'passthru'` kinds (guardrail, curriculum, reward shaper, recency filter, context guard) add no service delay, so `beginZeroService` dropping `addServiceDelay` does not affect them.
- `src/vendor/sim/components/Canvas.tsx` (`readoutFor`): Buildsys patch — chip labels no longer repeat the `/s` their `formatRate` value carries; fine-tune and RL trainer show jobs per hour with their own `/h` unit (they printed `/s` beside a "jobs/hr" label); KV-cache health follows block fill; speedups carry `×`; every bare `-` cell now shows a measured rate or the mode (`format.ts` forbids a lone hyphen); context guard labels overflow "refused" unless truncation is on.
