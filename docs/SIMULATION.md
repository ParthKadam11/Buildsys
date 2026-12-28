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
- Snapshots render at 20Hz; transport metrics are the same snapshot’s system
  figures (windowed rates/percentiles - upstream’s own definitions). The
  workspace shell does not re-render on each snapshot: live figures subscribe
  to the canvas feed, so the numbers stay on the same beat as the cards.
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
- Per-node rows are run-wide: utilisation and queue depth are the mean and
  peak of one snapshot sample per simulated second (plus the end), mean
  latency is the engine's lifetime mean of the node's completions
  (`meanLatencyOf`: own work plus downstream waits, not its own queue), and
  `avgQueueWaitMs` is Little's law over the sampled depth. `p50LatencyMs`,
  hit rate and `queueBuffered` stay end-of-run snapshot values.
- The bottleneck is whatever refused traffic, worst first: a gate refusing
  with its own reason (rate limit, connection table, breaker, bulkhead), or
  a queue that filled while requests were shed, traced down the request path
  (and through a queue's consumers) to a *contended* dependency: its queue
  filled, it queued requests, or it ran ≥85% busy. A dependency with
  headroom that is merely slow is not blamed; the caller whose slots it
  holds is, with the dependency's share of each call. Advice follows the
  kind: databases whose writes wait on the write lock are told replicas add
  no write throughput, sharded stores scale by shard (or, with one hot
  shard, not at all), inference by replicas and KV pool, consumers by
  replicas or slots. Other refusing components are listed as "also limits
  the run". With no refusals, the busiest node at ≥50% mean utilisation is
  named with its headroom (1 ÷ utilisation) unless it is ≥85% busy or
  queueing, when it gets a fix.
- Runs over 200,000 offered requests (or `background: true`) run as an
  in-memory background job (`src/lib/sim/jobs.ts`): `POST` answers 202 with
  a `jobId`, `GET /api/simulate?job=` polls it, and the MCP `get_simulation`
  tool does the same. The run yields to the event loop every 50ms of wall
  time; results equal the inline run.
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
- `src/vendor/sim/sim/behaviour-ai.ts` (`inference`, `instancesOf` in `stepMs` and formula TPOT): Buildsys patch — instances share the batch. KV capacity already scaled with the instance count, but the decode step charged the whole batch to one GPU, so a fleet admitted batches it could never step and completed nothing (measured: 4 instances at 40 req/s with `thr=0` before, 40 req/s goodput after). Each instance now takes its share of tokens and KV reads; weight streaming is still per instance.
- `src/vendor/sim/sim/behaviour-ai.ts` (`decomposer`, `subQueryCount`): Buildsys patch — the fallback query size is 300 tokens, not 100. At 100 tokens `ceil(size ÷ 100)` is 1, so `maxSubQueries` never applied to a node without an explicit size. The inspector and registry default match (300 tokens is an assumption: three hops).
- `src/vendor/sim/sim/behaviour-ai.ts` (`kvcache`): Buildsys patch — the block pool is recomputed on every admit, so live edits to pool size, block size, max blocks or model take effect (the pool froze at the first request). A request holds its blocks (`holdPool`) until it resolves, then they stay resident as prefix cache; eviction reclaims only cached blocks and a request is shed only when in-flight blocks leave no room. Blocks used to be taken forever and "evicted" from nowhere. Bytes per token follow `modelCard` (hardcoded to the 8B card before); prompt/output tokens and the model are now mapped and editable.
- `src/vendor/sim/sim/engine.ts`, `engine-types.ts`: Buildsys patch — requests carry `promptTokens`, `difficultyPct`, `stepReward` and `stepProgress` (inherited by child calls, duplicate twins and queue messages; reset on recycle) and `episodeEnded` (propagated from a child to its caller like `isWrite`), set through `setPromptTokens`, `setDifficulty` and `setStepResult`. A pulling kind may implement `onPull(ctx, state, req, waitedMs)` (`behaviour.ts`), called before a pulled message's service time is drawn.
- `src/vendor/sim/sim/behaviour-ai.ts` (`compress`, `inference`): Buildsys patch — the compressor writes the compressed size onto the request and inference (KV reservation, prefill, token counters) uses it; it was counted as saved but inference kept its configured prompt. A prompt already below `minPromptTokens` is no longer grown to the floor.
- `src/vendor/sim/sim/behaviour-ai.ts` (`inference.decorateStats`): Buildsys patch — cache-hit repricing applies in hosted mode too (it was self-hosted only, though the multipliers are hosted-API list mechanics), and eligibility uses the measured mean prompt.
- `src/vendor/sim/sim/behaviour-ai.ts` (`specdecode`): Buildsys patch — tokens per step `(1 − α^(k+1))/(1 − α)` and step time `k × draft + target + rollback` (Leviathan et al. 2023). It was `k·α + 1` tokens in `max(draft, target)`, which overstated speedup (3.64× vs 1.39× at the defaults) and could never show drafting as a slowdown.
- `src/vendor/sim/sim/behaviour-ai.ts` (`modelrouter`): Buildsys patch — difficultyRoll sends easy requests to the first wired edge and hard ones to the last; it used to add the easy/hard latency knobs at the router and still route by weight. `meanRouteMs` is measured admit-to-resolve. The two latency knobs are removed from the inspector, registry default and topology map (the vendor preset and wire keep them, ignored).
- `src/vendor/sim/sim/behaviour-ai.ts` (`replay`): Buildsys patch — sampling no longer removes transitions; depth fills to capacity and then the oldest is overwritten. A minibatch is drawn per `sampleBatchSize` new transitions. Before, depth hovered below one batch.
- `src/vendor/sim/sim/behaviour-ai.ts` (`redactor`): Buildsys patch — leak probability `1 − recall^entities` (was `entities/10 × (1 − recall)`).
- `src/vendor/sim/sim/behaviour-ai.ts` (`reviewqueue`) + `topology.ts`: Buildsys patch — review time is added per item in `onPull` once its queue wait is known; an item that would overrun its deadline holds its reviewer only until the deadline and escalates. It was all-or-nothing from config (`reviewSec > escalateAfterSec`) and ignored queue wait. Known limit: an item still queued at its deadline escalates when pulled, not at the deadline.
- `src/vendor/sim/sim/behaviour-ai.ts` (`curriculum`, `env`, `rewardshaper`): Buildsys patch — the curriculum counts episodes the environment reports finished (it counted every request, i.e. every step) and stamps the difficulty on the request; the environment fixes each episode's horizon at `ceil(maxEpisodeSteps × difficulty)` (assumption: horizon curriculum) and records each step's reward and progress; the reward shaper shapes that reward with Φ = progress (it shaped the constant `sparseReward` with an invented `0.1`), and countBased adds `scale / √visits`. Lessons `ai-c-curriculum` and `ai-c-rewardshaper` now wire a real environment; `ai-c-specdecode`, `ai-c-modelrouter` and `ai-11` predictions follow the corrected maths.
- `src/lib/sim/topology.ts` + inspector: chunker document size, decomposer query size and context guard prompt/retrieved-context sizes map `promptTokens`/`outputTokens` into the engine. Their behaviours already read these; without an input they ran on fixed defaults, so `maxSubQueries` above 1 never applied.
- Known limit, not changed: other `'passthru'` kinds (guardrail, curriculum, reward shaper, recency filter, context guard) add no service delay, so `beginZeroService` dropping `addServiceDelay` does not affect them.
- `src/vendor/sim/components/Canvas.tsx` (`readoutFor`): Buildsys patch — chip labels no longer repeat the `/s` their `formatRate` value carries; fine-tune and RL trainer show jobs per hour with their own `/h` unit (they printed `/s` beside a "jobs/hr" label); KV-cache health follows block fill; speedups carry `×`; every bare `-` cell now shows a measured rate or the mode (`format.ts` forbids a lone hyphen); context guard labels overflow "refused" unless truncation is on.
- `src/vendor/sim/components/Canvas.tsx` (`readoutFor`) + `types.ts` (`cachedBlocks`): Buildsys patch � no false alarms after the 2026-12-18 AI corrections: KV-cache health follows active blocks (reclaimable cached blocks count as free; shedding warns); the redactor is judged on its per-entity miss rate (default 90% recall reads ok, warn above 12% missed, danger above 25%) and `diagnose.ts` uses the same rule; spec decode shows `drafts kept` and warns below 1� speedup.
- `src/vendor/sim/sim/presets.ts` (`reviewqueue`): Buildsys patch � `serviceMs` 0; the behaviour charges `reviewSec` itself, so the old 120000 paid every review twice (main-app topology already zeroed it; vendor lessons did not).
- `src/vendor/sim/learn/interview/session.ts` (`write`): Buildsys patch � `count` facts under 10 keep two decimals (0.49 reward, 0.7� speedup), so a sentence never rounds to a number that contradicts its own prediction.
- `src/vendor/sim/learn/interview/appliedAi.ts`, `aiLessonsInference.ts`, `aiLessonsRag.ts`, `aiLessonsRl.ts`: Buildsys patch � lesson watches no longer tick on fresh-engine transients (empty KV pool, unfinished slow calls, 0ms TTFT, curriculum and Elo start values) or windowed noise (redaction, citation, agent chain bands tightened, traffic raised); self-hosted step runs at 5 calls/s (50/s saturated one GPU after the tick); the human-review steps feed the queue the 12/s flagged stream their ?�W arithmetic assumes; KV lesson copy says the pool fills with cached blocks.
- `src/vendor/sim/sim/behaviour-ai.ts` (`retriever`, `reranker`): Buildsys patch � forward downstream (default route) instead of `route: 'none'`, so a RAG chain reaches the model; spec F10/F11 and COMPONENTS.md amended 2026-12-18 with human confirmation.
- `src/vendor/sim/sim/engine.ts` (`serveWithin`): Buildsys patch � `ownMs` includes the time a self-scheduling kind held the request before handing it back (inference prefill and decode), so the node's p50 and every caller's subtree latency include generation time. End-to-end latency and RNG draws are unchanged.
- `src/vendor/sim/sim/engine.ts` (`ackCaller`, `bookAck`, `EV_ACK`): Buildsys patch - the ack of `ackAndBuffer` (queue) and `ackAndRelay` (retry queue, write-behind cache) reaches the caller after the drawn ack time instead of at once. The ack time was booked as the node's latency and summed into every caller's, but no simulated time passed, so a caller's card read above what its client measured end to end (measured: a 20ms server behind a 50ms queue ack read 70ms while clients saw 20ms). A blocking caller now holds its slot through the ack, as a thread waiting on a broker's confirm does. The message is buffered before the ack, so consumers may start on it first. A crash during the ack fails the call as `crashed`; a pause holds the ack; a removed node answers `no-route`. RNG draws are unchanged.
- `src/vendor/sim/sim/engine.ts` (`pickWeightedOrLeastLoaded`, `tieCursor`): Buildsys patch - equally loaded targets take turns: the least-loaded scan starts one past the edge picked last time for that fan-out set, as nginx `least_conn` and HAProxy `leastconn` rotate ties. Ties went to the lowest index, so at light load three identical idle backends split 45/28/27% and the first one's card read hotter (measured at 150/s, 20ms, 4 slots each). Deterministic, no RNG draw. Weighted-random routing is unchanged.
- `src/lib/sim/groundTruth.test.ts`: upstream kinds checked against hand-worked answers with deterministic service times - utilisation `lambda*S/c`, Little's law, overload cap `c/S` with shed rate and queue wait, configured error and cache hit rates, rate-limiter admission, chained latency, queue/worker drain, an even load-balancer split, and ack time charged to the caller.
- `src/vendor/sim/sim/engine.ts` (`RateCounter`, `createNodeState`, `countCustom`): Buildsys patch — per-node counters and behaviour counters average over a 3s trailing window (`CUSTOM_RATE_BUCKETS`) instead of 1s. At lesson rates a node saw 20–45 events per window, so throughput, shares, token and cost rates jittered about ±15% from sampling alone; 3s cuts that by about √3. Client nodes, system offered/goodput, edge flows and route counters keep 1s, so lesson spikes stay sharp and offered vs goodput stay on one span. Rates are display-only; no decision reads them, so RNG draws and outcomes are unchanged.
- `src/vendor/sim/sim/presets.ts` (`apigateway`): Buildsys patch � `authFailRate` default 0 (was 0.01); bad-auth share is a scenario knob.
- `src/vendor/sim/components/edgeRoute.ts` (`routeEdge`) + `Canvas.tsx` (`edgeRouteById`, `nodeWOf`): Buildsys patch — cards are hitboxes. Every wire is routed once per topology change against every card (an open metrics drawer included, its own endpoints too): the simple route when it already clears them, otherwise an orthogonal A* between short stubs that keeps 14px clearance, stepping down to 8/4/1px only where cards are packed tighter, and entering from another side when a neighbour sits flush against the entry side. Only cards dragged on top of each other can still be crossed. Cards widen to fit their name (up to 340px) instead of truncating at the kind's fixed width. Display only; the engine never reads routes.
- `src/vendor/sim/components/edgeMorph.ts` + `Canvas.tsx` (`useRouteMorph`) + `edgeRoute.ts` (`pickDir` hysteresis): Buildsys patch — a wire that changes shape (another side, another bend count, a bend jumping corridors) glides into its new route over 200ms (`--dur-slow`, `--ease-out`), written straight to the path elements per frame with both ends pinned to the live endpoints, so a dragged card never trails its wires; a new shape mid-glide retargets from what is on screen, and reduced motion swaps instantly. A route arriving from above or below holds that side until the side corridor is 32px wider than the minimum, so dragging across the threshold no longer flickers it.
- `src/vendor/sim/components/edgeRoute.ts` (`facing`, `TURN_COST`): Buildsys patch — a wire bends only when the cards do not face each other. When the two cards' spans along the exit side overlap (by more than 20px from either corner), both ends attach at one shared coordinate inside the overlap, so the wire is one straight run instead of a jog between the two centres. Detours charge 120px per turn, so the search takes a somewhat longer path to save a bend. Paired with `src/lib/spread-cards.ts` (outside the vendor tree), which stretches imported, loaded and MCP-placed layouts apart when cards would overlap once their name width and open drawer (252px) are counted.
- `src/vendor/sim/components/edgeNudge.ts` (`nudgeRoutes`) + `Canvas.tsx` (`edgeRouteById`): Buildsys patch — orthogonal nudging over all routes after each is routed alone. Legs (end legs included) running within 16px of each other over a shared span form a corridor cluster, which also takes in any leg alongside within the room the spread needs. Every wire keeps its own track 16px apart (wires into or out of the same card no longer merge into one trunk; ends spread along the card side), ordered by the side each wire comes from so spread wires do not cross; where cards leave no room for 16px, at least 8px. Measured on the 60 random fan-in layouts in `edgeNudge.test.ts`: no merged or sub-8px pairs, one pair between 8 and 16px. End legs slide only along their card's side (20px clear of the corners) and the arrowhead follows. A move that would enter a card, fold a corner or leave a leg under 6px is not taken. Deterministic; display only.
- `src/vendor/sim/components/edgeRoute.ts` (`simpleShape`) + `Canvas.tsx` (`edgeRouteById`): Buildsys patch — predictable wires. A blocked wire tries fixed shapes before any search: a straight run at any height both cards share; one Z with its cross leg at the gap's centre, then at last frame's line if that is still clear, then beside the nearest obstacle, with the ends free to slide along their card sides; then one channel around the obstacles (channels within 24px of either end are rejected as wiggles). Only then the A* fallback. Routes always count a card's open-drawer area (unless the user collapsed it), so zooming across the drawer tier or pressing Play no longer reroutes anything. Measured on 300 random layouts against the previous router: bends per wire 1.89 → 1.83 (no 6-bend routes), reroutes while a bystander card is dragged across 258 → 172 of 4,800 steps.
- `src/vendor/sim/components/edgeRoute.ts` (`pickDir`, `elbowShape`): Buildsys patch — Excalidraw-style elbows (after `packages/element/src/elbowArrow.ts`, read 2026-12-20). Like an Excalidraw arrow bound where it was grabbed, a wire keeps to the visible ports: a straight run, then the port-to-port Z for side-by-side cards; for steep pairs ONE corner comes before a Z because it still lands on the in-port. Diagonal cards (no shared span on either axis) join with an L when both legs are at least 40px (Excalidraw's `BASE_PADDING`) and it clears every card: first leaving the source's top or bottom and arriving on the target's side, else leaving the source's side and arriving on the target's top or bottom. Like Excalidraw's bindings, the two attach points may slide along their card sides (centres first, then last frame's lines, then the nearest lines clear of a neighbour, 20px off the corners). Measured on 1,083 wires across 300 random packed layouts (open drawers, rows 280 apart) against the previous router: bends per wire 2.08 → 1.89 (144 wires now one corner; two-bend 379 → 268; four-bend 368 → 335); Z routes with a stub under 30px 129 → 76; routing cost 0.047 → 0.067ms per wire. A wire that was not an L needs 16px more leg before it becomes one, and an L keeps last frame's variant first. When both axes have a corridor, the axis is the sector the other card falls in relative to the cards' size (Excalidraw picks a heading the same way), leaning horizontal by 1.25× (assumption: requests read left to right) with 1.15× hysteresis. Unlike Excalidraw, wires still route around every card, not only their two endpoints. Two-way pairs (lanes ±1) keep the Z so the two wires stay parallel. A horizontal side gap under 80px (two 40px stubs) that is narrower than the vertical gap goes vertical, so a tall Z of slivers becomes an L out of the bottom.
- `src/vendor/sim/components/edgeRoute.ts` (`attachToDrawn`) + `Canvas.tsx` (`hitById`, `drawnRouteById`, link preview): Buildsys patch — routing keeps using each card's reserved box (open drawer, 252px) so zoom and Play never reroute, but a wire's bottom exit or bottom arrival is stretched to the edge actually drawn (a drawer without chips is 224px; zoomed out or before a run there is none), so a wire never floats below its card. The snapped connect preview routes with the same hitboxes, neighbours, lane and drawn ends as the real wire, so releasing does not change its shape.
- `src/vendor/sim/sim/presets.ts` defaults via `src/lib/registry.ts` + `topology.ts` (`UNLIMITED_UNTIL_SET`): Buildsys patch — the AI gateway and load shedder start unlimited (`rateLimitRps`/`burst` 0, AI gateway abuse bands 100/100) even for saved nodes without the fields; the vendor preset's 300 req/s bucket silently throttled every run above 300 req/s (at 1,000 req/s, 70% of requests `throttled`). An explicit limit still throttles, and the bottleneck advice names `rateLimitRps`/`burst`. The plain API gateway keeps the vendor 300 req/s preset.
- `src/vendor/sim/sim/behaviour-messaging.ts` (`websocket`) + `types.ts`, `share/wire.ts` (`messagesPerConnection`, appended to `FIELDS`): Buildsys patch — with `messagesPerConnection` M > 1, one connection opened per M messages holds a slot for `connectionMs`; the other M − 1 ride the open connection and are served with `serveWithin` (no slot, no handshake hold). Deterministic counter, no RNG draw. M = 1 (the default) is the upstream model, where every message holds a slot for `connectionMs`; open connections settle at rps ÷ M × `connectionMs` (measured ~60 at 100 req/s, M 50, 30s).
- `src/vendor/sim/sim/engine.ts`, `engine-types.ts` (`Req.specSpeedup`, `setSpecSpeedup`) + `behaviour-ai.ts` (`specdecode`, `specFactor`): Buildsys patch — a speculative decoder wired in front of a model stamps its measured speedup (tokens per step × target ÷ step time) on the request and passes through without a slot or delay; inference divides per-token decode time by it (`specFactor`, falling back to `speculativeDraft`). Before, the decoder queued every request through 16 slots, added its own ~44ms step, and the model downstream decoded at full cost. A standalone decoder still serves its step time. Measured on the 27-node pipeline at 100 req/s: model mean 2,386 → 1,693ms (small) and 7,460 → 4,911ms (large) with decoders wired.
- `src/vendor/sim/sim/behaviour-ai.ts` (`kvcache`) + `topology.ts` (`inheritKvFleet`) + `types.ts` (`kvOverflowPerS`): Buildsys patch — the block pool scales with replicas (`scaleField: 'instances'`); a manager left at one replica takes the replica count of the inference fleet beside it. Attached on a side branch (no downstream), a full pool counts `overflow` and passes through instead of failing the fan-out; wired inline it still sheds at the cliff.
- `src/vendor/sim/sim/behaviour-edge.ts` (`breaker`, `POLICY_REFUSALS`): Buildsys patch — throttled, deprioritized, rejected, unauthorized and bulkhead-full answers from downstream are policy refusals, not dependency failures: counted as `policyRefusals`, they never trip the breaker, and a half-open probe that meets one is returned. Errors, timeouts and crashes still open it.
- `src/vendor/sim/sim/engine.ts` (`LatencyRing.sumMs`, `lifetimeMean`, `meanLatencyOf`): Buildsys patch — each node keeps a lifetime latency sum so batch runs report a whole-run mean per node instead of the trailing-window snapshot. Display only; RNG draws unchanged.
- `src/vendor/sim/components/format.ts` (`capAtWarn`) + `Canvas.tsx` (client readout): Buildsys patch — a client's latency alone can turn it amber, never red; red needs errors. LLM runs measure seconds end to end by design, and a 1s p99 band painted healthy runs red.
- `src/vendor/sim/sim/types.ts`, `engine.ts`, `engine-types.ts`, `behaviour.ts`, `behaviour-edge.ts`, `components/Canvas.tsx`, `share/wire.ts`: Buildsys patch — edge `mode` is `request` (default), `tap`, `parallel`, or `fallback`. Taps and fallbacks are kept off `out`. A tap is a detached copy: the producer never waits and a full tap target cannot shed it. A `parallel` edge is always called even when the source routes to one. An open breaker with a fallback edge passes through and routes to the fallback instead of rejecting. A cache with `lookupMode: 'context'` counts the hit and still forwards. `kv-router` sets `prefixAware`, which prefers the replica that last served the key while that replica is within 0.15 utilization of the least-loaded one (assumption) and inside `prefixResidencyTtlSec`. Wire fields `lookupMode` and `prefixAware` are appended; edge mode uses a new flag bit. Canvas draws tap and fallback wires dashed. Document `groups` become canvas sections and add no hop. A group frame is sized to each member's rendered card, including the open metrics drawer, and the box itself can be resized; the frame never shrinks inside a member.
- `src/lib/sim/topology.ts`: Buildsys patch — `speculativeDraft: "on"` maps to `"1b"` instead of being ignored.
- `src/vendor/sim/sim/annotations.ts` + `Canvas.tsx` + `pointerInput.ts`: Buildsys patch — a document group carries its member ids, and the canvas grows that section to each member's live card size plus the open metrics drawer, so resizing or extending a component keeps it fully inside the group box. Dragging the group moves its members by the frame's real displacement; snapping the padded origin first shifted the cards and the box grew to re-contain them.
- `src/vendor/sim/sim/behaviour-messaging.ts`, `engine.ts`, `engine-types.ts`: Buildsys patch — stream broker consumers other than workers can receive concurrent messages up to their configured capacity (derived: `capacity × instances`), bounded by a non-blocking consumer's direct downstream capacity. Workers retain one delivery per partition. Retention drops still turn the broker red.
- `src/vendor/sim/sim/types.ts`, `engine.ts`, `engine-types.ts`, `behaviour-ai.ts`, `presets.ts`, `share/wire.ts`, `components/Canvas.tsx`, `components/Canvas.css`, `components/nodeVisuals.ts`: Buildsys patch — edge modes `weight-sync` and `batch` stay off the request graph. A trainer (or checkpoint store) publishes `policyVersion` on a sync boundary; blocking sync pauses rollout admission for `syncPauseMs` (assumption, default 500 ms) and async sync tracks staleness. A batch edge emits one detached job per `batchSize` arrivals, or per prompt group, and can drop zero-variance groups. Inference `rolloutsPerPrompt` fans out G completions; `outputTokenTail: heavy` draws a log-normal length (sigma 1.15, assumption, clip 8192). `rl-trainer` step time uses the documented token formula times labelled algorithm/KL factors. New kind `sandbox` models container queues, cold start, timeout and OOM; expected test fails are verdicts. Wire `FIELDS` and edge modes are appended.
- `src/vendor/sim/sim/behaviour-ai.ts` (`sandbox`) + `src/lib/sim/topology.ts`: Buildsys patch — a sandbox starts the next waiting check when a container frees up, and each configured container provides one slot. Previously waiting checks stayed queued, and the container count was applied both as capacity and as instances.
- `src/vendor/sim/README.md`: Buildsys patch — points to this document for the patch inventory.
- `src/lib/sim/engine.ts` (batch mode, outside the vendor tree): per-node utilisation, queue, lock wait and hottest-shard load are run means and peaks of per-second samples; bottleneck attribution follows refusals to their contended root (see Batch mode). Verified on a 27-node LLM chat pipeline (`create_design` + `simulateArchitecture`, seed 42): 100 req/s × 60s with 4 + 4 model replicas, 100% success, router 61/39, no throttling, no bottleneck named. 1,000 req/s × 1,000s (238s wall, so hosted runs go through a background job) with 32 + 48 model replicas, 64 log workers and a 16-shard history store: 0 failures, p99 6.5s, router 60.1/39.9, decoders and KV managers never queue or shed. Getting there, each run's advice named the real limit in turn: the connection table at 50 messages per connection, the log queue's consumers, the history database's write lock (replicas made it worse), then one hot shard.
