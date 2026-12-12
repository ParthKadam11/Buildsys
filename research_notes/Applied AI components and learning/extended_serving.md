# Extended serving / infrastructure-adjacent candidates — beyond the core applied-AI list

Research territory: serving/infrastructure-adjacent components **beyond** the already-specified
core (Inference Service, Embedding Model, Vector DB, hybrid Retriever, Reranker, Ingestion
Pipeline, AI Gateway, Guardrails, Evals, Observability, Orchestrator, Tool Executor,
Prompt/KV Cache toggle, Semantic Cache — spec in `docs/COMPONENTS.md` §16).

Candidates investigated: (1) batch/offline inference service, (2) token-streaming layer,
(3) KV-cache-aware router/load balancer, (4) disaggregated prefill/decode pools,
(5) speculative draft-model service, (6) GPU autoscaler / capacity scaler,
(7) multi-GPU / tensor-parallel placement, (8) model replica fleet behind a balancer.

Method note: `websearch` returned HTTP 402 this pass (same outage as `llm_inference.md`), so
sources were fetched directly (`webfetch`) from canonical primary URLs. Fetches that 404'd and
were **discarded** (not cited): MDN "Using SSE" page (both URL forms tried), Kubernetes HPA
docs (two guessed paths, both 404), `docs.vllm.ai/en/latest/llms.txt` (404). Every number below
is labelled **measured** (primary source named), **derived** (formula shown from cited inputs),
or **unmeasured** (explicitly no number shipped). Hardware/model/batch conditions are stated
where the source states them, per the house rule in `llm_inference.md`.

Engine fit is judged against the vendored BreakScale engine as documented in
`docs/COMPONENTS.md` §0–§15 (slots = instances × capacity, FIFO queue, shed at `queueLimit`;
blocking vs non-blocking kinds; `route:'one'` single-pick vs fan-out; token buckets; ext
self-managed pools; `pickEdge` precedent in the region behaviour,
`src/vendor/breakscale/sim/behaviour-control.ts`) and the §16 applied-AI spec (Inference is a
new `inference` kind with a formula-duration Phase A and a step-scheduler Phase B).

---

## 1. Batch (offline) inference service

### Verdict
**Composition / scenario — no new component.** Teach it as wiring that already exists or is
already spec'd: `Cron Scheduler` (registry `cron-scheduler` → vendor `cron`) or `Client`
submitting a job → `Message Queue` → `Worker` → `Inference Service` → `Object Storage`
(results file). For hosted Batch APIs the queue is provider-side; the canvas pattern is the
same shape. No new vendor kind, no alias needed.

### Behaviour mechanics (within the existing engine)
- Submission is an enqueue, not a call: the queue acks in ~1ms and buffers (§8 mechanics);
  the producer's request completes immediately. This is the entire semantic difference from
  interactive inference — **the ack/completion is decoupled from generation**.
- The worker pulls jobs oldest-first and runs inference per job; the job's deadline is a
  **queue-residence deadline**: if `now > admittedAt + deadlineMs` the job expires unsent
  (provider behaviour, see numbers). In engine terms this is a new field on the queue/worker
  path only if the scenario wants expiry counted — otherwise teach it as learning text on the
  scenario ("unfinished requests at the deadline are cancelled; you are charged only for
  completed ones").
- Priority inversion is the failure mode to stage: a batch backlog filling the inference
  KV pool destroys interactive TTFT (prefill interference, `llm_inference.md` §3/§7).
  Engine-faithful way to show it: wire both interactive traffic and the batch worker into the
  **same** Inference node and watch interactive requests queue behind batch jobs; then wire a
  second, batch-only Inference node and watch TTFT recover. No new mechanics required.
- Crash semantics come free and are worth naming: a crashed queue **loses buffered jobs**
  silently (§8) — for batch this is "the job file is gone, resubmit", distinct from an
  interactive request failing loudly at the caller.
- Results return **out of order** and are matched by `custom_id` (both providers state this);
  in canvas terms: results land in Object Storage keyed by job id, order is not a contract.

### Numbers
- **Measured (provider list mechanics, OpenAI Batch API docs)**: 50% cost discount vs the
  synchronous API; completion window 24h (only value offered); ≤50,000 requests per batch;
  ≤200 MB input file; ≤2,000 batch creations/hour; output/error files expire after 30 days
  by default (selectable 1 hour–30 days); cancel waits for in-flight requests to finish
  (up to ~10 minutes); expired batches cancel unfinished requests and charge only for
  completed ones. Source: https://platform.openai.com/docs/guides/batch
- **Measured (Anthropic Message Batches docs)**: all usage charged at 50% of standard prices;
  ≤100,000 requests or 256 MB per batch; "most batches finishing in less than 1 hour", hard
  expiry at 24 hours; results retained 29 days; prompt-cache hits inside batches are
  best-effort, typically 30–98% depending on traffic (so the 50% batch discount and cache
  discounts stack). `stream:true` is rejected in batch requests. Source:
  https://platform.claude.com/docs/en/build-with-claude/batch-processing
- **Derived**: batch $/request = 0.5 × synchronous $/request at identical token counts
  (arithmetic on the two list discounts above — teach as "the discount is a *list* fact,
  not a physics fact; self-hosted batching buys the same effect via higher sustained
  batch utilisation", cf. `llm_inference.md` §3 knee).
- **Unmeasured here**: self-hosted offline-vs-interactive throughput uplift at equal
  hardware (no primary table retrieved this pass; vLLM's own docs describe offline
  `llm.generate()` as adding prompts to the engine waiting queue for "high throughput"
  with no number — https://docs.vllm.ai/en/latest/getting_started/quickstart.html).

### Learning value / stage
High and **early-mid** (after Inference + Queue/Worker, alongside Evals/Ingestion scenarios):
"some LLM work has a deadline of hours and costs half — route it differently" is a
money-saving decision a newcomer meets in week one of real usage (evals, dataset labelling,
bulk summarisation). Ship as a **scenario**, not a block.

---

## 2. Token-streaming layer (SSE / chunked first-token streaming)

### Verdict
**Toggle on Inference Service + optional composition with the existing WebSocket Gateway —
no new component.** Streaming is a transport/readout property of the inference call, not a
stage requests pass through. The placeable-block version of the idea (holding a connection
open while tokens arrive) is already served by the existing `websocket-gateway` registry
block → vendor `websocket` kind, whose whole model is connection-slot holding.

### Behaviour mechanics
- Inference Phase A (§16.4) already books TTFT and TPOT separately. Streaming changes only
  **when the caller sees output**: first visible token at `queue + prefill` (TTFT) instead
  of at `TTFT + outputTokens × TPOT`. Slot holding does **not** change: a blocking caller
  (service/worker) already holds its slot for the whole response; a streamed response holds
  the connection for the same wall-clock duration. Model as an inspector toggle
  `streaming: on|off` that switches the card's primary readout between TTFT-visible and
  total-latency, and flags partial-result semantics (below).
- Connection-holding cost, if the student wires the WebSocket Gateway variant: concurrent
  connections = arrivalRate × streamDuration (Little's law, **derived** — the vendor
  `websocket` kind implements exactly this: slots held for `connectionMs`, §behaviour-messaging
  preset 400 conn/instance, 30s holds ≈ 13 conn/s/instance saturation). For LLM streams the
  hold time is not a constant: `holdMs ≈ TTFT + outputTokens × TPOT` per request — a
  long-generation user pins a connection ~40× longer than a short-answer user at equal
  request rate. That coupling (connection count ∝ output length) is the teachable mechanic.
- Failure modes unique to streaming: (a) **mid-stream failure leaves partial output** —
  Anthropic's docs devote a section to resuming an interrupted stream by re-sending the
  partial text as a continuation prompt (which re-pays prefill for the partial text and can
  diverge); (b) **output moderation cannot run on partial text** — OpenAI's streaming guide
  states moderation scores arrive only after the full output, and partial completions are
  harder to evaluate (both providers' docs, **measured doc claims**); (c) client disconnect
  does not cancel downstream work in this engine (§0 timeouts-don't-cancel) — abandoned
  generation keeps its inference slot, the streaming analogue of retry amplification.

### Numbers
- **Derived perceived-latency split**: at TTFT 300ms and TPOT 10ms/token, a 500-token reply
  is fully generated at 300 + 500×10 = 5,300ms; streamed, the user reads the first token at
  300ms. Streaming buys **zero** generation speed; it moves first visibility from
  total-latency to TTFT. Teach exactly this sentence.
- **Measured (provider docs, mechanism not magnitude)**: OpenAI — by default the entire
  output is generated before a single HTTP response; `stream=true` switches to SSE with
  typed delta events (`response.output_text.delta` …) (https://platform.openai.com/docs/guides/streaming-responses).
  Anthropic — SSE event flow `message_start → content_block_delta… → message_stop` with
  interleaved `ping` events and in-stream `overloaded_error` events; the SDK itself uses
  streaming internally for large `max_tokens` (128k example) to avoid HTTP timeouts
  (https://platform.claude.com/docs/en/build-with-claude/streaming).
- **Unmeasured**: any "streaming overhead ms" constant. Ship the toggle with the overhead
  modelled as 0 by default and labelled unmeasured; do not invent a per-chunk cost.

### Learning value / stage
**Core early** — as a toggle, not a block. Every chat product streams; the TTFT-vs-total
distinction is the same lesson §16.4 already insists on ("never collapse TTFT/TPOT into one
latency"). The WebSocket-Gateway wiring variant belongs one step later (connection-slot
accounting), as a scenario.

---

## 3. KV-cache-aware inference router / load balancer

### Verdict
**Deserves a registry entry, implemented as a new picker mode on the LB kind — not a
standalone new vendor kind.** Registry type e.g. `kv-router` → vendor `lb` with a
`kvAware` config flag; the behaviour change is a `pickEdge` scorer (precedent: the region
kind's `pickEdge`/`edgeStateFor` in `behaviour-control.ts`). A separate block that merely
duplicates LB-with-a-mode would teach students there are two different boxes; there is one
router, two scoring policies.

### Behaviour mechanics
The production cost model (NVIDIA Dynamo router docs, fetched this pass) is, verbatim in
structure:

```
adjusted_prefill_blocks  = max(0, active_prefill_blocks + incoming_prompt_blocks − overlap_credit_blocks)
potential_decode_blocks  = active_decode_blocks + incoming_active_blocks
cost = prefill_load_scale × adjusted_prefill_blocks + potential_decode_blocks
       + decode_active_request_weight × active_requests
```
→ pick the lowest-cost **eligible** worker (eligibility filters: allow-lists, DP-rank
bounds, busy-threshold overload). Overlap credit comes from device/host/disk/shared-cache
prefix hits; a decay term (`overlap_score_credit_decay`) shrinks the credit of a cache-rich
but busy worker — the anti-herd mechanism. Optional `router_temperature` turns the pick
into softmax sampling over costs. Source: https://docs.nvidia.com/dynamo/latest/knowledge-base/modular-components/router/routing-concepts.md

Engine translation (stays inside slot/queue mechanics):
- Each Inference target already tracks KV occupancy (§16.4). Add per-target **prefix
  residency**: the target remembers which traffic keys' prefixes it has computed — the
  engine's existing keyed-cache model (LRU over the 64 traffic keys, §4 Cache) is the
  substrate; a request "hits" on target T if key ∈ T's resident set.
- Router score per target: `score = loadTerm − hitCredit`, where
  `loadTerm = (busy + waiting)/effectiveCapacity` (existing least-loaded metric) and
  `hitCredit = w × (cachedPromptTokens/promptTokens)`; pick min score, tie-break by index
  (deterministic, §0). `w` is an inspector knob labelled as a policy weight, not a
  measured constant.
- Admission side-effect: a routed request that misses **populates** the target's resident
  set (keyed-cache fill-on-miss, §4) — so routing decisions change future hit rates.
  This feedback is the lesson: greedy cache-chasing herds onto one hot worker; the decay
  term (credit × (1 − load)) is what real routers add, and students can break it by
  setting the load weight to 0.
- Shed behaviour unchanged: full target queues shed at the target, not the router
  (router is non-blocking, §2 LB mechanics).
- Stale-index failure mode (Dynamo documents KV-event replay/gap recovery as a first-class
  problem): model optionally as `indexLagMs` — the router scores against the resident set
  as of `now − indexLagMs`. Labelled assumption knob; no sourced lag constant.

### Numbers
- **Derived prefill saving per hit** (formula from `llm_inference.md` §5/§16.3:
  `2·N·cachedTokens/(MFU·peakFLOPS)`): an 8B model reusing a 4k-token shared prefix on
  H100 fp16 (989.5 TF dense, MFU 0.4) saves ≈ **166ms of TTFT per hit**; 70B same prefix
  ≈ **1,449ms**; 8B with a 32k shared prefix ≈ **1,294ms**. These are roofline arithmetic,
  not benchmarks — they exist to price the router's credit term.
- **Measured**: SGLang's RadixAttention (cache-aware scheduling + KV reuse) reports up to
  **6.4× throughput** vs state-of-the-art inference systems across agent/multi-turn/RAG
  tasks (arXiv:2312.07104 abstract). Teach with the house caveat: baseline- and
  workload-dependent, largest where prefixes actually repeat.
- **Measured (mechanism)**: vLLM automatic prefix caching reuses only the longest run of
  **full blocks** at the prompt start; each block's hash covers all preceding tokens, so
  one differing token invalidates that block onward; APC saves prefill only, never decode
  time (https://docs.vllm.ai/en/latest/features/automatic_prefix_caching.html).
- **Unmeasured**: Dynamo's `prefill_load_scale`, `overlap_score_credit_decay`, and
  `router_temperature` recommended values (docs describe tuning qualitatively; no default
  constants retrieved). Ship as labelled policy knobs.

### Learning value / stage
**Later / advanced** (after Prefix Cache toggle, Phase 3): the idea "the load balancer can
see the KV cache" only lands once students know what a warmed prefix is worth (166ms–1.4s
TTFT above). High value as a capstone balancing lesson: *least-loaded and cache-aware are
different objectives that fight each other*.

---

## 4. Disaggregated prefill and decode pools (separate nodes)

### Verdict
**Composition of two Inference nodes in a Phase-B mode — no new kind.** Already anticipated
by the §16.17 build order ("disaggregation toggle (transfer delay = kvBytes ÷
interconnectBW)"). The canvas shape is: Router/LB → Prefill Inference pool → Decode
Inference pool, with independently sized replica counts per pool. New behaviour needed is
only what §16.4 Phase B (step scheduler) already requires, plus a phase flag per node
(`phase: aggregated|prefill|decode`).

### Behaviour mechanics
- Prefill node: admission reserves KV as usual; service = prefill only
  (`prefillSeconds(...)`, §16.3); it does **not** decode. Decode node: service starts with
  KV already resident; its prefill term is replaced by a **transfer surcharge**
  `transferMs = promptTokens × kvBytesPerToken ÷ transferBandwidth` booked at admission
  (the edge handoff), then decode steps at TPOT.
- Slot semantics fit the engine as-is: Inference is non-blocking (§16.4), so the prefill
  slot frees before decode dispatch — the chain models "prefill GPU idle while decode runs
  elsewhere" with no engine change. Fan-out must be avoided in the scenario wiring
  (one outbound edge per phase node; default fan-out to multiple decode nodes would
  duplicate work — use the LB/router single-pick in front of each pool).
- The sizing lesson is the replica **ratio**: prefill throughput (prompt-tokens/s) and
  decode throughput (concurrent sequences × TPOT) scale differently, so the two pools
  need different replica counts; a mismatched ratio shows up as an idle pool beside a
  saturating one. Independent `instances` on the two nodes expresses this directly.
- Failure mode (documented in Dynamo's router docs, **measured behaviour**): once a request
  is dispatched to prefill, a prefill/handoff failure is returned to the caller — there is
  **no fallback to an aggregated path**; and during router activation requests get HTTP 503
  rather than being sent to decode-only workers. In engine terms: mid-chain failure at the
  decode pool fails the whole request after prefill work was already spent — the
  "wasted prefill" cost is visible in the tally as shed/failed with full prefill time
  behind it. Source: https://docs.nvidia.com/dynamo/latest/knowledge-base/modular-components/router/disaggregated-serving.md

### Numbers
- **Measured**: DistServe (OSDI 2024) serves **7.4× more requests or 12.6× tighter SLO**
  than state-of-the-art colocated systems at >90% SLO attainment, by assigning phases to
  different GPUs and co-optimising placement/parallelism per phase (arXiv:2401.09670 abstract).
- **Measured**: Splitwise achieves **1.4× throughput at 20% lower cost**, or **2.35×
  throughput at equal cost/power**, vs current designs, by splitting phases onto
  differently-suited machines with state transfer over the cluster backplane
  (arXiv:2311.18677 abstract).
- **Derived KV-transfer cost** (`kvBytes = promptTokens × kvBytesPerToken`, §16.3 cards):
  - 8B GQA (131,072 B/token), 4k prompt → 0.500 GiB → **5.4ms at a hypothetical
    100 GB/s link, 0.6ms at a hypothetical 900 GB/s link** (both links labelled
    assumptions here — see gaps).
  - 8B GQA, 32k prompt → 3.91 GiB → 41.9ms / 4.7ms at the same two hypotheticals.
  - 70B GQA (327,680 B/token), 4k prompt → 1.25 GiB → 13.4ms / 1.5ms.
  Teaching point from the arithmetic: transfer is cheap next to prefill (166ms for the
  same 4k/8B prefill) on a fast intra-node fabric, and becomes a first-order term only
  when the link is slow relative to prompt size — which is why both papers optimise
  placement. Ship `transferGBs` as a labelled slider, default marked assumption.
- **Unmeasured here**: a sourced effective NVLink/NVSwitch vs Ethernet-fabric bandwidth
  pair for this formula (the H100 spec page was not re-fetched this pass; prior-pass spec
  citations live in `llm_inference.md` §1 — re-verify before encoding a default).

### Learning value / stage
**Advanced** (Phase 4 per §16.17; after chunked-prefill/Phase-B scheduler). The concept
"prefill and decode are different workloads that fight inside one batch" is the payoff of
the whole inference unit; disaggregation is its resolution. Capstone scenario material.

---

## 5. Speculative draft-model service

### Verdict
**Knob on Inference Service — explicitly not a canvas block.** Already spec'd in §16.4
(`speculativeDraft` select off|1b|3b|8b). A separate "Draft Model" block wired into the
request path would teach the wrong topology: the draft model runs **inside** the target's
step loop, generating candidate tokens serially while the target verifies them in one
parallel forward pass. Wired as fan-out it would either double-count latency or imply the
draft's output is user-visible. Keep it a field.

### Behaviour mechanics
- Phase A (§16.4): divide TPOT by the speculative factor (measured factors below).
- Phase B (step scheduler): per step, draft generates γ tokens (cost γ × draftStep),
  target verifies γ+1 positions in one pass (≈1 decode step while bandwidth-bound);
  accepted count ~ Geometric(α) capped at γ, plus one bonus token. Expected tokens per
  round **derived**: `E = (1 − α^(γ+1)) / (1 − α)` for per-token acceptance α.
  Worked (γ=4): α=0.5 → E=1.94; α=0.7 → E=2.77; α=0.8 → E=3.36; α=0.9 → E=4.10.
  γ=10: α=0.8 → E=4.57; α=0.9 → E=6.86. (Arithmetic shown; α itself is a domain property —
  ship as an assumption knob, never a constant.)
- Failure/anti-win mode to stage: α→0 (draft disagrees constantly, e.g. structured/code
  output with a weak draft) → E→1 token per round but each round costs γ draft steps +
  verification: **slower than no speculation**. Also the high-batch regime: once the
  system is compute-saturated, verifying γ+1 tokens costs real FLOPs instead of riding
  free on spare bandwidth, and gains collapse toward 1× (inference from the roofline
  regimes in `llm_inference.md` §3; no primary high-batch table retrieved — label as such).
- KV interplay: draft needs its own (small) KV residency; in Phase A this is invisible,
  in Phase B it is a second, smaller pool reservation — note as a Phase-B accounting item,
  not a canvas element.

### Numbers
- **Measured**: Leviathan et al. (ICML 2023) — speculative decoding accelerates T5-XXL
  **2–3×** with identical outputs (exact sampling preserved) (arXiv:2211.17192 abstract).
- **Measured**: Chen et al. — **2–2.5×** decoding speedup on Chinchilla 70B in a
  distributed setup, quality preserved (arXiv:2302.01318 abstract).
- **Measured**: NVIDIA TensorRT-LLM, Llama 3.3 70B FP8 on 1×H200, batch=1, tok/s inclusive
  of TTFT: no draft 51.14; +1B draft **181.74 (3.55×)**; +3B draft 161.53 (3.16×); +8B
  draft 134.38 (2.63×). Smaller/faster draft wins at batch 1; the worked config used
  `max_draft_len=10`. (Dec 2024 internal measurements — https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/)
- **Derived sanity check**: with α=0.8, γ=4, E=3.36 tokens/round and draft cost ≈ γ×(1B/70B)
  of a target step in the bandwidth-bound regime, speedup ≈ 3.36/(1+4/70) ≈ **3.2×** —
  the right neighbourhood of NVIDIA's measured 3.55×, which is how you know the formula
  is the right shape. Teach the check, not just the factor.

### Learning value / stage
**Mid-to-late** (after TTFT/TPOT + batching knee; the "what breaks it" caveat needs the
knee). As a toggle it costs one inspector field and one memorable trap (low acceptance ⇒
slower). Not a beginner-first-day concept; not obscure enough to defer to Phase 5.

---

## 6. GPU autoscaler / capacity scaler for inference

### Verdict
**Alias/composition of the existing Autoscaler — no AI-specific kind.** The vendor
`autoscaler` kind already exists in the catalog (`autoscaler` registry block; behaviour in
`behaviour-control.ts`): it watches a wired target's utilisation over a control edge and
steps its **instances**, with cooldown, warmup lag, scale-down-immediate asymmetry, and a
dead-band. Wire it beside an Inference node exactly as beside any Service. The LLM-specific
work is (a) the *signal* and (b) the *timings*, handled as config/learning, plus at most one
small behaviour extension (signal choice) if telemetry later justifies it.

### Behaviour mechanics
- Existing controller: decide every `cooldownMs`; scale-up books instances that land after
  `warmupMs`; a pending scale-up blocks further decisions (no double-ordering); scale-down
  is immediate; crashed targets are not acted on. All §0-consistent, deterministic
  (absolute-sim-time comparisons, no RNG).
- LLM adaptations worth encoding as knobs/defaults on the scenario, not new code:
  1. **Warmup = model load.** A new GPU replica is not usable until weights are loaded
     and the engine is warm — minutes at real scale (§Numbers). In sim-time, set
     `warmupMs` ≫ `cooldownMs` and the documented oscillation regime appears on its own:
     the controller wants a second step while the first is still booting, hunts around
     the setpoint. The presets file already documents this regime for the generic kind.
  2. **Step size in GPUs, not boxes.** Scaling a TP4 inference replica adds 4 GPUs per
     instance step (candidate 7); `min/maxCapacity` should be read by students as
     replica counts with a GPU multiplier attached.
  3. **Signal.** Production LLM autoscalers key on prefill-queue tokens and decode
     KV-utilisation, not CPU/utilisation (Dynamo Planner's `load` target, below).
     Engine-faithful approximation available today: utilisation of the Inference node
     (whose `load()` is KV occupancy per §16.4 — a genuinely LLM-shaped signal already).
     A `signal: util|kvUtil|queueTokens` extension is a small, later change; do not build
     it speculatively.
- Scale-down failure mode (real and engine-faithful): Dynamo's Planner docs state that a
  scaled-down worker is **terminated without draining in-flight requests** — mid-prefill
  requests fail. The vendored autoscaler's immediate scale-down produces the same class
  of loss; name it in the learning text.

### Numbers
- **Measured (Dynamo Planner docs)**: spinning up a GPU worker "takes minutes, not
  seconds"; load-based scaling decision interval default **5s**; throughput-based
  (predictive) interval default **180s**; example SLA config targets TTFT **500ms** /
  ITL **50ms** (these two are config defaults in the docs, not performance claims);
  scale-down terminates in-flight work (above). Predictors offered: ARIMA/Prophet/Kalman/
  constant. Source: https://docs.nvidia.com/dynamo/latest/knowledge-base/modular-components/planner/overview.md
- **Measured (repo preset, sim-scale — labelled as such)**: vendor autoscaler preset
  targetUtil 0.7, min 1 / max 12 instances, cooldown 3000ms, warmup 4000ms, step 50% —
  deliberately compressed so the lag is legible in seconds (`presets.ts` comment). Never
  present these as production timings; present the *ratio* warmup:cooldown as the lesson.
- **Unmeasured here**: Kubernetes HPA policy constants for LLM services (HPA docs fetch
  404'd twice this pass — discarded, re-fetch before citing); per-model cold-load times
  (weights ÷ load bandwidth is **derived**: e.g. 70GB FP8 weights at a hypothetical
  10 GB/s effective load rate ≈ 7s — parameter-dependent, ship the formula as an inspector
  hint if at all, with the rate labelled assumption).

### Learning value / stage
**Mid.** The generic autoscaler lesson (lag, oscillation, cooldown-vs-warmup) is already
in the catalog for web services; the LLM chapter adds "the signal is queue/KV, the warmup
is minutes, and scale-down kills in-flight generations". Stage it right after the replica
fleet (candidate 8): first scale by hand, then automate it badly, then fix the knobs.

---

## 7. Multi-GPU / tensor-parallel placement

### Verdict
**Placement knob on Inference Service (`gpusPerReplica`, TP×PP) — not a canvas block.**
A "tensor-parallel group" drawn as its own node would collapse into the node it
configures; the canvas already expresses the other half of placement (replicas =
instances). What Inference needs is the §16.3 substrate extended by one divisor: weights
and KV pool **per GPU** ÷ TP, plus a communication term in the step formula.

### Behaviour mechanics
- Memory: `weightBytesPerGPU = weightBytes / TP`; KV pool per replica scales ~TP×
  (each GPU holds its shard of every token's KV), so `maxSequences` (§16.3) multiplies
  by TP until per-GPU memory binds. One inspector field `tensorParallel` (1|2|4|8) +
  derived readouts; no new node.
- Step time (**derived**): `t_step(TP) ≈ max(weightShard/BW, computeShard/(MFU·peak)) +
  commMs`, with `commMs = layers × 2 × ringTrafficPerAllReduce ÷ linkBW` and ring
  traffic per GPU per all-reduce ≈ `2(TP−1)/TP × tokensThisStep × hidden × dtypeBytes`
  (two all-reduces per layer: attention out-proj, MLP down-proj — the Megatron pattern).
- Gang-scheduling failure mode: a TP replica is **atomic** — all TP GPUs must be free
  together or the replica does not start. In canvas terms: replicas are placed/scaled as
  units; a student who sizes a fleet in loose GPUs will over-subscribe. (No engine change;
  learning text + the DP doc's sizing example below.)
- Placement failure mode: TP spanning slow links. The derived table below shows decode
  all-reduce payloads are tiny next to weight streaming, but a 4k-token prefill step at
  TP8 moves ≈3.8 GB/GPU/step — at a slow fabric that rivals the prefill compute itself.
  "TP inside the node, DP across nodes" is the rule this arithmetic teaches.

### Numbers
- **Measured (vLLM docs, worked sizing example)**: `--data-parallel-size=4
  --tensor-parallel-size=2` requires **8 GPUs**; `--max-num-seqs` applies **per DP rank**
  while `--max-num-queued-reqs` applies **server-wide** — their example: DP=4,
  max-num-seqs=256 (1,024 joint capacity) yet the server rejects once 256 requests are
  in-flight in total unless the queued cap is raised to ≈ DP × max-num-seqs + queue.
  DP coordinator startup: frontend waits up to **120s**; a remote rank waits at most
  **5 minutes** for rank 0. Each DP rank has an **independent KV cache** (prefix locality
  does not cross ranks — links candidate 3). Source: https://docs.vllm.ai/en/latest/serving/data_parallel_deployment.html
- **Measured (estimator output, Dynamo AIConfigurator example)**: Qwen3-32B FP8, 8×H200
  budget, ISL 4000 / OSL 500, targets TTFT 600ms / TPOT 16.67ms → rank-1 layout
  **tp4pp1 × 2 replicas** (322.69 tok/s/GPU, TTFT est. 546.92ms) beats **tp2pp1 × 4
  replicas** (293.94 tok/s/GPU, TTFT est. 593.10ms). Label honestly: analytical-model
  estimates from NVIDIA's sizing tool, not measurements — but exactly the trade-off a
  student must learn to ask about. Source: https://docs.nvidia.com/dynamo/latest/kubernetes/disaggregated-serving/size-with-ai-configurator.md
- **Measured (training-era mechanism, do-not-transfer warning)**: Megatron-LM's intra-layer
  model parallelism needs only "a few communication operations" and sustained 76% scaling
  efficiency at 512 GPUs **for training** (arXiv:1909.08053 abstract). Cite for the
  all-reduce pattern only; training efficiency ≠ inference TPOT gain.
- **Derived comm table** (Llama-3.1-8B shape: 32 layers, hidden 4096, fp16 activations;
  ring formula above; link bandwidths are labelled hypotheticals):
  - Decode step (32 tokens): TP2/4/8 all-reduce traffic ≈ 0.02/0.03/0.03 GB per GPU per
    step → 0.02–0.03ms at 900 GB/s, 0.3–0.6ms at 50 GB/s. Against a ~5–10ms decode step
    this is noise on a fast fabric, visible on a slow one.
  - Prefill step (4,096 tokens): TP2/4/8 ≈ 2.15/3.22/3.76 GB per GPU per step →
    2.4/3.6/4.2ms at 900 GB/s, 43/64/75ms at 50 GB/s. Against the ~166ms derived prefill
    compute (candidate 3), a slow fabric eats 26–45% — placement is a prefill problem
    first. (All values arithmetic from the stated formula; the two link rates are
    assumptions to be replaced by sourced specs before encoding defaults.)

### Learning value / stage
**Advanced** (after KV-pool cliff + batching knee + replica fleet). The beginner version
is one sentence — "if the model doesn't fit on one GPU, shard it, and keep the shards on
the fast fabric" — which belongs in Inference learning text early; the quantitative
placement trade-off (TP4×2 vs TP2×4) is capstone material.

---

## 8. Model replica fleet behind a balancer

### Verdict
**Composition only — already possible with spec'd blocks.** `Load Balancer` (or AI Gateway
alias) → `Inference Service` with `replicas` (instances), or N separate Inference nodes
when students need per-replica identity. No new kind, no new behaviour. This candidate's
value is pedagogical (what changes when replicas are separate nodes vs instances on one
node), not implementational.

### Behaviour mechanics
- One Inference node with `instances = R`: slots and KV pool scale ×R internally
  (§16.4 reserves against `kvPoolBytes × instances`); the LB's least-loaded picker sees
  one target. N Inference nodes: separable KV pools, separable faults (crash one replica,
  fleet loses 1/N), and the LB genuinely chooses per request.
- Crash behaviour differs instructively: with the LB in front, killing one replica node is
  absorbed (Archflow's health-check patch excludes crashed targets when a live alternative
  exists, §0/§2) — the fleet lesson "replicas turn a host failure into a capacity dip".
  Note §16.4's Inference has `instanceModel: 'custom'`, so crash-instance is not offered
  on it; whole-node crash per replica node is the fault to teach with.
- Heterogeneity: a `slow` fault on one replica shifts least-loaded traffic away
  automatically (§2 verified behaviour) — the fleet absorbs a sick replica as a
  utilisation problem, not an error problem, until all replicas are slow.
- The one genuinely new teaching distinction vs a generic service fleet: **prefix locality
  is per-replica** (vLLM DP doc, candidate 7). Round-robin/least-loaded across replicas
  destroys prefix reuse that a single warmed replica would have kept; candidate 3's
  router is the fix. Stage the three policies (1 node warmed vs fleet round-robin vs
  fleet KV-aware) against the same shared-prefix traffic pattern.

### Numbers
- **Derived fleet ceiling (Little's law)**: `ceiling_rps ≈ replicas × maxBatchSeqs /
  meanRequestLatency`. Worked with §16.4-class numbers (maxSeqs 64/replica, mean latency
  6.3s at 500 output tokens × ~12ms TPOT): 1 replica ≈ **10 rps**, 4 replicas ≈ **41 rps**
  — linear in replicas **only while** per-replica batch/KV limits are the binding
  constraint; the batching knee (§candidate 5/§16.3) decides whether added replicas or
  added batch per replica is cheaper. Label derived; the inputs are the spec's own knobs.
- **Measured (mechanism)**: Dynamo basic routing modes are round-robin (default),
  random, direct, and least-loaded (`--router-mode least-loaded`); KV mode replaces the
  scorer (candidate 3). vLLM internal DP balancing routes on running+waiting queues per
  engine, with KV-aware logic called out as the optimisation direction; at large DP the
  API server process itself becomes the bottleneck (`--api-server-count` scales it out).
  Sources: Dynamo routing-concepts (candidate 3 URL); vLLM DP deployment page (candidate 7 URL).
- **Unmeasured**: any fleet-level tok/s constant. Fleet throughput is an emergent output
  of replica count × per-replica step model — which is precisely why it must not be encoded.

### Learning value / stage
**Core early** — "duplicate the inference box behind the balancer" is the first scaling
move every self-hoster makes, and it needs no new component. The advanced nuance
(locality loss across replicas) arrives later via candidate 3.

---

## Summary table

| Candidate | Verdict | New canvas block? | Stage |
|---|---|---|---|
| 1. Batch/offline inference | Composition: Cron/Queue → Worker → Inference → Object Storage (scenario) | No | Early-mid (scenario) |
| 2. Token streaming | Toggle on Inference (+ existing WebSocket Gateway wiring variant) | No | Core early (toggle) |
| 3. KV-cache-aware router | Registry entry as `lb` alias with new `pickEdge` scorer | Entry yes, kind no | Advanced (post prefix-cache) |
| 4. Disaggregated prefill/decode | Two Inference nodes, `phase` flag (Phase 4 build order) | No | Advanced |
| 5. Speculative draft model | Knob on Inference (already in §16.4) | No | Mid-late |
| 6. GPU autoscaler | Existing `autoscaler` beside Inference; signal/warmup as config | No | Mid |
| 7. Tensor-parallel placement | `gpusPerReplica`/TP knob on Inference + derived memory/step terms | No | Advanced |
| 8. Replica fleet behind LB | Composition: LB → Inference × replicas (already possible) | No | Core early |

Net: **zero new canvas blocks**; one new behaviour (candidate 3's picker), two Inference
knobs (5 already spec'd, 7 new), one phase flag (4), and three scenarios (1, 2-variant, 8).

## Load-bearing numbers (with labels)

- Batch: 50% list discount both providers (**measured**); 24h hard expiry (**measured**);
  OpenAI ≤50k req/200MB, Anthropic ≤100k req/256MB, Anthropic "most < 1h", in-batch cache
  hits 30–98% (**measured**, provider docs).
- Streaming: first-visible = TTFT vs total = TTFT + out×TPOT (**derived**; e.g. 300ms vs
  5,300ms at TPOT 10ms × 500 tok). No overhead constant shipped (**unmeasured**).
- KV-router: Dynamo cost = prefill-scale×max(0, active+incoming−overlap) + decode blocks
  + active-request term (**measured doc**); prefix hit worth ≈166ms TTFT (8B/4k/H100) to
  ≈1,449ms (70B/4k/H100) (**derived** roofline); SGLang RadixAttention up to 6.4× (**measured**,
  baseline-dependent).
- Disaggregation: DistServe 7.4× requests / 12.6× tighter SLO (**measured**); Splitwise
  1.4× @ −20% cost or 2.35× @ equal cost (**measured**); KV transfer 8B/4k = 0.5 GiB ≈
  5.4ms @100 GB/s hypothetical (**derived**, link labelled assumption).
- Speculative: NVIDIA batch-1 70B FP8 1×H200: 51.14 → 181.74 tok/s with 1B draft (**measured**,
  3.55×; 3B: 3.16×, 8B: 2.63×); Leviathan 2–3×, Chen 2–2.5× (**measured**);
  E = (1−α^(γ+1))/(1−α) (**derived**).
- Autoscaler: Dynamo GPU spin-up "minutes, not seconds", intervals 5s/180s, TTFT/ITL
  example defaults 500/50ms, scale-down kills in-flight (**measured doc**); repo preset
  0.7 util / 3s cooldown / 4s warmup is sim-scale pedagogy (**labelled**, not production).
- Tensor parallel: DP4×TP2 = 8 GPUs worked example; 120s coordinator / 5min remote-rank
  waits; per-rank KV independence (**measured doc**); AIConfigurator tp4pp1×2 beats
  tp2pp1×4 on tok/s/GPU for Qwen3-32B FP8 (**estimator output**, not measurement);
  prefill all-reduce at TP8 ≈ 3.76 GB/GPU/step (**derived**).
- Replica fleet: ceiling_rps ≈ replicas × maxSeqs / meanLatency (**derived**, Little);
  per-replica KV locality loss is the qualitative fact that motivates candidate 3
  (**measured mechanism**, vLLM/Dynamo docs).
