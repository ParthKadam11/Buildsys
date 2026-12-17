# Applied AI learning path - draft for review

> **Status: REVISED and implemented (25 applied-AI lessons).** The
> 29-lesson draft below was first cut to 15 interactive mechanics
> lessons, then 10 whole-product exercises were added (doc Q&A
> copilot, coding assistant, moderation pipeline, search index,
> support agent, photo-sharing backend, realtime chat, rate-limited
> public API, job-processing platform, data platform) - the applied-AI
> counterparts of the ten Foundations product builds, collectively
> placing every component kind in the library. The 15 mechanics
> lessons (the `AI_QUESTIONS` export in `appliedAi.ts`) are now
> surfaced in the Learn picker ahead of the products, in the same
> guided format as Foundations; the earlier AI-00..AI-29 drafts
> remain only as the step library the products compose from.
> Course order is Foundations (10), then Applied AI mechanics (15),
> then Applied AI products (10).
> Lessons live in the single unified Learn list - no separate tab.
> This document remains the design record; `appliedAi.ts` is canonical.

## 1. Why not the vendored engine’s path

the vendored engine’s lessons (`src/vendor/sim/learn/`) teach classical
system design as a guided interview: a chat prompt walks you through
designing hotel reservations / chat apps step by step, with tour stops
for slots, waiting, refused, p99, failing. That format teaches *design
reasoning under questioning*. It does not teach applied AI, and its
sequence (resources → queues → caches) is not the order AI systems fail in.

Buildsys’s path is deliberately different in three ways:

1. **Experiment-first, not interview.** Every lesson is a canvas you can
   break. The loop is always: **Predict → Break → Measure → Explain**.
   You change one knob, the simulation answers with numbers, and the
   lesson makes you reconcile your prediction before moving on.
2. **Numbers are the curriculum.** Each lesson is anchored to a verified
   quantity from the final plan’s §1 table (KV arithmetic, rooflines,
   the 5.7% → 1.9% retrieval ladder, $/query costs…). If a claim in a
   lesson has no number behind it, the lesson doesn’t ship.
3. **Sequence follows failure order, not component catalogue.** You meet
   inference physics before gateways, retrieval quality before caching,
   measurement (evals/observability) before agents, and humans/cost
   governance near the end - because that is the order practitioners
   learn these the expensive way.

Entry assumption: the classic tour vocabulary (slots, queues, p95,
goodput, failing %) - taught by the existing tour - is prerequisite.
Lesson AI-00 is a 3-minute diagnostic that routes you to the tour first
if those concepts are missing, instead of assuming a course history.

## 2. Path map

| Stage | Theme | Lessons | Components unlocked | Deep-dive (optional) |
|---|---|---|---|---|
| 0 | Tokens, time, money | AI-00…02 | Inference (hosted), Client | HF LLM Course ch.1–2 |
| 1 | Inference physics | AI-03…06 | Inference (self-hosted, precision, speculative, scheduler) | PagedAttention paper |
| 2 | The front door | AI-07…09 | AI Gateway, spend cap, abuse bands | LiteLLM benchmarks |
| 3 | Safety & data hygiene | AI-10…11 | Guardrails, PII Redaction | Llama Guard 3 card |
| 4 | Retrieval ladder | AI-12…16 | Ingestion preset, Embedding, Vector DB, Retriever, Reranker | Anthropic Contextual Retrieval |
| 5 | Caching | AI-17…18 | Prompt/KV cache fields, Semantic Cache | Anthropic prompt-caching docs |
| 6 | Measure everything | AI-19…20 | Evals, Observability | Langfuse evals overview |
| 7 | Agents & tools | AI-21…23 | Orchestrator, Tool Executor, fan-out, Self-RAG mode | Anthropic Building Effective Agents |
| 8 | Humans & feedback | AI-24…25 | Human Review Queue, feedback/labelling presets | LangGraph interrupts/docs |
| 9 | Scale & operate | AI-26…28 | Batch mode, disaggregation, TP fit, KV Router, autoscaler recipe, canary | DistServe; Splitwise |
| 10 | Capstone | AI-29 | Everything (constrained build) | CS336 (systems accounting) |

Estimated total: ~5–7 hours at 10–20 min/lesson, capstone 45–60 min.
Stages 5 (Semantic Cache), 9–10 are marked **later/advanced** in the
palette sense - visible from the start, gated by path position, never locked.

## 3. Lesson anatomy (proposal - refine before building)

Every lesson follows the same six-beat structure, mapped onto the
existing lesson host operations (`LessonLayer` → `LearnHost`: install a
design, patch one node’s settings, inject a fault, judge on the live
snapshot), so implementation needs **no engine changes**:

1. **Setup** - *install:* a minimal, already-wired canvas (one scenario,
   not a blank page). The learner never starts from an empty canvas in
   a lesson; blank-canvas building is the capstone’s job.
2. **Predict** - one question with a numeric answer the learner commits
   to before running anything (“If context goes 4k → 128k, how many
   sequences fit?”). Wrong predictions are the lesson.
3. **Break** - *patch / inject:* the learner drags one slider or flips
   one knob past the knee (or crashes one dependency). The sim reacts
   immediately (10 Hz snapshots, instant config patches).
4. **Measure** - *judge:* read the number off the card/transport
   (TTFT, TPOT, KV occupancy, modelled failure %, $/s). The lesson
   checks the snapshot value against the predicted range.
5. **Explain** - two or three sentences of mechanism, always with the
   formula/derivation shown once (“TPOT ≈ weight bytes ÷ bandwidth
   because every decode step streams all weights once”).
6. **Lock-in** - one transfer task: same knob, new numbers (“Now with
   70B fp8: how many sequences @32k?”). Passing unlocks the next lesson.

Inspector learning text stays the reference layer (what/why/behaviour/
failure scenarios per component); lessons never duplicate it - they
point at the node to open. Resources in §2 are optional depth, never
required reading mid-lesson.

## 4. The lessons

### Stage 0 - Tokens, time, money

**AI-00 · Diagnostic (3 min).** Five prediction questions on slots,
queues, p95, goodput, shed vs timeout - measured on a tiny classic
canvas. Miss ≥2 → routed to the classic tour first; the AI path starts
at AI-01. *Unlocks: the path itself.*

**AI-01 · Tokens are money and time.** Setup: Client → Inference
(hosted). Predict: “Prompt 1,000 tok, answer 500 tok - what does one
call cost at $3/$15 per 1M?” Break: raise prompt/output tokens; watch
cost counters and duration move separately. Numbers: input billed
parallel-cheap, output serial-expensive; hosted latency is the
provider’s, tokens are yours. Misconception: “calls cost the same.”
Check: predicted cost within 10%. *Unlocks: self-hosted mode (Stage 1).*

**AI-02 · First token ≠ finished.** Setup: Inference with
`streamOutput` on/off. Predict: TTFT vs total for 500 output tokens.
Measure: stream on → primary readout becomes TTFT; total ≈ TTFT +
500×TPOT (e.g. 300ms vs 5,300ms at 10ms TPOT - derived). Misconception:
“latency” is one number. *Unlocks: TTFT/TPOT split used everywhere after.*

### Stage 1 - Inference physics

**AI-03 · Batch-1 roofline.** Setup: self-hosted 8B, batch forced to 1.
Predict TPOT on H100 fp16. Break: fp16 → fp8 → int4; TPOT halves each
step (4.78ms → 2.39ms → 1.19ms, bandwidth-derived) while prefill barely
moves (compute-bound, different term). Misconception: quantization is
a generic “faster” slider. *Unlocks: precision as a lesson in regimes.*

**AI-04 · The batching knee.** Setup: steps scheduler, raise load.
Predict-then-measure: aggregate tok/s climbs ~linearly while TPOT stays
flat (bandwidth-bound - extra sequences ride the same weight stream),
then TPOT climbs past batch ≈118 for 8B/H100 (compute knee, derived in
the plan audit). Misconception: “batching is free throughput” (it is -
until it isn’t, and the knee is computable).

**AI-05 · The KV cliff.** Setup: 60 GiB KV pool, 8B. Predict sequences
fitting at 4k/32k/128k context. Break: raise promptTokens; admissions
stop at 120 → 15 → 3 while the GPU “has plenty of compute left.”
Numbers are exact arithmetic (plan §1). Misconception: context length
is free if it fits in the window.

**AI-06 · Speculative decoding.** Setup: 70B fp8, batch-1, draft off.
Predict the gain from a 1B draft. Measure: TPOT ÷3.55 (measured anchor,
NVIDIA) - then raise batch and watch the lesson’s caveat bite: the gain
is a batch-1 phenomenon that shrinks when compute-saturated.
Misconception: “3.55× everywhere.”

### Stage 2 - The front door

**AI-07 · Tokens before auth.** Setup: AI Gateway with burst bucket +
1% bad auth. Predict effective admitted rate at 500 rps offered.
Measure: bucket throttles first; rejected credentials already burned
tokens (admission order is the lesson). Misconception: auth checks come
first. *Unlocks: reading admission order in every gate after this.*

**AI-08 · Spend caps overshoot.** Setup: gateway + dollar budget with
a 60s flush interval. Predict worst-case overspend at 100 rps.
Measure: ≈$60 past the cap before the flush lands (derived formula).
Misconception: “a $100 cap stops at $100.”

**AI-09 · Abuse bands.** Setup: abuse score bands on the gateway.
Measure: challenge-band traffic pays delay, block-band dies cheap -
before any inference slot is touched. Scores/thresholds labelled
vendor-stated; distributions unmeasured (slider honesty is the lesson).

### Stage 3 - Safety & data hygiene

**AI-10 · Guardrails size the human queue.** Setup: Guardrails →
Inference → Human Review Queue. Predict reviewed-queue growth from
FPR alone. Break: FPR 4% (Llama Guard 3 EN measured) at 1,000 rps →
~40 reviews/s - staffing, not latency, is the constraint.
Misconception: “guardrail latency is the cost.”

**AI-11 · Redaction is a tradeoff dial.** Setup: PII Redaction →
Inference. Move recall ↔ over-redact; watch leak% and over-redact%
trade against each other. Placements (ingestion / egress / logs) shown
as three wirings of one kind. Misconception: “redact more = safer.”

### Stage 4 - The retrieval ladder

**AI-12 · Quality is decided at ingestion.** Setup: Queue → Worker →
Embedding → Vector DB preset. Break: chunk/contextualize choices in
the scenario text; stale index (freshness) silently degrades answers.
Hook: “destroyed context at chunking is the failure every later trick
exists to repair” (Anthropic framing, paraphrased in lesson copy).

**AI-13 · Dimensions are a storage price.** Setup: Embedding +
Vector DB. Predict memory for 10M vectors at 1536d. Measure: 61.4 GB
float32; quantization tier 4×/32× (vendor claims, labelled). Dims on
the two nodes must match - the scenario breaks if they don’t.

**AI-14 · Do you even need a Vector DB?** Setup: knowledge that fits
in ~150k tokens. Build both: in-prompt context + prompt cache vs the
full retrieval stack. Measure: the simpler design wins on latency and
cost until the corpus outgrows the window. Misconception: “RAG is the
default architecture.” (Gate text already lives in Vector DB’s inspector.)

**AI-15 · Hybrid beats dense-only.** Setup: Retriever alone. Toggle
contextual embeddings, then BM25 fusion; modelled failure walks
5.7% → 3.7% → 2.9% (Anthropic measured setup, labelled). Break it back:
exact-match codes/IDs fail dense-only. Misconception: “embeddings
understand everything.”

**AI-16 · The reranker pays per candidate.** Setup: Retriever →
Reranker (150→20). Predict cost/query before measuring: $0.00375 at
defaults (arithmetic shown), failure 2.9% → 1.9%. Break: candidates
1500 → cost ×10, latency ×10, quality flat. Misconception: “rerank
more = better.”

### Stage 5 - Caching

**AI-17 · Prompt cache economics.** Setup: Inference with a repeated
1,000-token prefix. Sweep hit% 0→100: prefill term and input cost fall
by the multiplier math (read 0.1× / write 1.25×, Anthropic list
mechanics, provider-labelled). Break-even after one reuse - derived
live. Misconception: “caching is free” (writes cost 1.25×).

**AI-18 · Semantic cache trap (advanced).** Setup: Semantic Cache
alias in front of Inference. Sweep hit rate; lesson text carries the
warning the component ships with: near-duplicate ≠ identical, no
production hit/false-hit rates exist to copy - qualitative by design.
Misconception: “similar question = same answer.”

### Stage 6 - Measure everything

**AI-19 · Evals are a budgeted sample.** Setup: Evals inline at 1%.
Predict daily judge cost at 100k traces/day ($50 at $0.05/eval,
derived) and the margin of error (±9.8pt @n=100 → ±3.1 @n=1000).
Break: sample 100% → cost ×100, confidence past ±1pt buys nothing.
Misconception: “eval everything.”

**AI-20 · Observability is ~free; blindness isn’t.** Setup:
Observability tap at 100% sample, overhead 0. Measure: downstream
throughput unchanged (±2%) while every block gains attribution.
Break: remove the tap, then fault-inject - the lesson is how long
“which block spent the latency?” takes without traces.

### Stage 7 - Agents & tools

**AI-21 · Workflows before agents.** Setup: Orchestrator pattern
(chaining + evaluator–optimizer loop) built from service/worker nodes.
Predict end-to-end success at p=0.95/step for 10 steps (0.60) and 20
(0.36). Misconception: “more steps = smarter.” The autonomous loop is
named last, with the 32-hop ceiling as its safety bound.

**AI-22 · Tools are budgeted external calls.** Setup: Tool Executor
presets - sandbox (measured caps: 5 GiB/1 CPU/90s) and web search
($10/1k calls snapshot). Predict a 10-step agent’s tool bill before
running it. Misconception: “tool calls are free actions.”

**AI-23 · Corrective retrieval.** Setup: Self-RAG mode + evaluator
branch preset. Measure the surcharge for verification calls against
the CRAG-measured accuracy framing (evaluator 84.3% vs 58.0% on PopQA;
labelled setup). Misconception: “the model grades its own homework.”

### Stage 8 - Humans & feedback

**AI-24 · Staffing is Little’s law.** Setup: Guardrails FP stream →
Human Review Queue. Predict reviewers needed from flag rate × review
time (120s assumption labelled). Break: remove one reviewer and watch
the backlog diverge. Crash the queue in sim: queued items survive -
humans are the durable buffer.

**AI-25 · The feedback loop.** Setup: feedback pipeline preset
(pubsub→queue→worker→db) + labelling preset. Trace one thumbs-down
from user to labelled dataset to judge-calibration input.
Misconception: “production data collects itself.”

### Stage 9 - Scale & operate

**AI-26 · Batch inference economics.** Setup: Queue→Worker→Inference
(batch pricing). Predict deadline behaviour: 50% cost, completion
window 24h (measured doc terms); interactive TTFT SLOs are the wrong
metric here. Misconception: “everything must answer in 300ms.”

**AI-27 · Splitting prefill from decode.** Setup: two Inference nodes
with `phase` flags. Measure the transfer surcharge (5.4ms @8B/4k,
derived @100GB/s labelled assumption) against DistServe/Splitwise
paper claims (7.4×/12.6×, 1.4× @ −20% cost - cited, not encoded).
Misconception: “one pool fits all phases.”

**AI-28 · Canaries without illusions.** Setup: weighted gateway split
+ Evals gate. Compute the sample size live (≈14,700/arm for Δ1pt) →
1%-canary at 10 rps needs ≈1.7 days. Predict-then-measure: the
canary is inconclusive for days by arithmetic, not by caution.
Promotion/abort is a recipe on the Evals verdict.

### Stage 10 - Capstone

**AI-29 · Build: support copilot under constraints.** Blank canvas.
Brief: answer from a 2M-token knowledge base; p95 TTFT < 800ms at
200 rps; inference spend < $X/hr (learner-priced); zero PII egress;
every answer citation-checked; humans review the flagged 5%.
Rubric is sim-measured (batch run): TTFT/TPOT, goodput, failure %,
$/hr, FP queue depth. Any architecture passing the numbers passes -
there is no canonical wiring to guess.

## 5. Misconceptions index (the actual syllabus)

| Misconception | Broken in |
|---|---|
| “tokens/sec” is a model property | AI-01, AI-03, AI-04 |
| Latency is one number | AI-02 |
| Batching is free throughput | AI-04 |
| Context is free if it fits | AI-05, AI-14 |
| Draft-model gains apply everywhere | AI-06 |
| Auth runs before rate limits | AI-07 |
| A budget cap stops at the cap | AI-08 |
| Guardrail cost = its latency | AI-10 |
| More redaction = safer | AI-11 |
| Embeddings understand exact match | AI-15 |
| Reranking more is better | AI-16 |
| Caching is free | AI-17 |
| Similar question = same answer | AI-18 |
| Eval everything | AI-19 |
| More agent steps = smarter | AI-21 |
| Tool calls are free | AI-22 |
| The model grades its own homework | AI-23 |
| Everything must answer in 300ms | AI-26 |
| One pool fits both phases | AI-27 |
| A 1% canary decides quickly | AI-28 |

## 6. Implementation notes (for the next step, not now)

- Lessons plug into the existing host ops (`LessonLayer`): *install* =
  scenario preset (the F15/F16 example architectures become lesson
  setups), *patch* = knob moves, *inject* = fault steps, *judge* =
  snapshot assertions (the same numeric checks as `behaviour.test.ts`).
- No engine changes are required by any lesson above: every knob it
  touches already exists. Lesson 14’s gate and 18’s qualitative mode
  are copy, not code.
- Palette gating uses the implemented `stage` field: AI-18/27/28/29
  components already carry `advanced` where the plan marked them.
- Biggest open implementation question is the Predict gate: enforced
  numeric commitment before *Break*, or soft (show after)? See §7 Q2.

## 7. Open decisions for review

1. **Length:** is 29 lessons right, or should Stages 0–3 compress into
   one “foundations” sitting?
2. **Predict gate:** hard-commit numeric predictions (blocks Break
   until answered) or soft reveal? Hard is pedagogically stronger;
   soft is gentler for absolute beginners.
3. **Guided vs free:** lessons install the wiring (AI-01…28) and only
   the capstone is blank-canvas - or should every stage end with a
   small blank-canvas build?
4. **Scoring:** pass/fail per lesson on the snapshot assertion, or
   tolerance bands with partial credit (prediction closeness)?
5. **Resources:** clicking out to papers/docs mid-lesson (depth) vs
   keeping everything in-canvas (focus)? Current draft: optional,
   post-lesson.
6. **Capstone rubric:** fixed thresholds (TTFT/cost/FP targets) or
   learner-chosen budget with peer-style checklist?
7. **Naming/voice:** “AI-01…” ids and Break/Measure verbs - keep,
   rename, or align with the classic tour’s voice when the two paths
   sit side by side in the picker?

## Component lessons (25 dedicated per-component lessons)

Every AI component not already given its own focused lesson in `AI_QUESTIONS` now has a dedicated 2-step spoon-fed lesson in `AI_COMPONENT_QUESTIONS` (`src/vendor/sim/learn/interview/aiComponentLessons.ts`), surfaced under the **Component lessons** chapter in the Learn picker and verified end-to-end at seeds 11, 42, and 7:

- **AI Inference (8):** `ai-c-finetune` (Fine-Tuning), `ai-c-batch` (Continuous Batcher), `ai-c-kvcache` (KV Cache Manager), `ai-c-specdecode` (Speculative Decoder), `ai-c-compress` (Prompt Compressor), `ai-c-modelrouter` (Model Router), `ai-c-kvrouter` (KV Router), `ai-c-semcache` (Semantic Cache).
- **RAG Pipeline (7):** `ai-c-chunker` (Document Chunker), `ai-c-decomposer` (Query Decomposer), `ai-c-citation` (Citation Verifier), `ai-c-intent` (Intent Classifier), `ai-c-decay` (Recency Filter), `ai-c-guard` (Context Guard), `ai-c-ragtrace` (RAG Tracer).
- **AI Training & RL (10):** `ai-c-env` (RL Environment), `ai-c-agent` (Agent / Policy), `ai-c-rewardmodel` (Reward Model), `ai-c-replay` (Replay Buffer), `ai-c-rltrainer` (RL Trainer), `ai-c-menv` (Multi-Agent Environment), `ai-c-venv` (Vectorized Environment), `ai-c-curriculum` (Curriculum Scheduler), `ai-c-selfplay` (Self-Play Arena), `ai-c-rewardshaper` (Reward Shaper).

## References (verified in research passes)

Anthropic - Building Effective Agents; Contextual Retrieval; prompt
caching docs. PagedAttention (arXiv:2309.06180). Lost-in-the-middle
(arXiv:2307.03172). DistServe (arXiv:2401.09670). Splitwise
(arXiv:2311.18677). HyDE (arXiv:2212.10496). RAG-Fusion
(arXiv:2402.03367). CRAG (arXiv:2401.15884). ALCE (arXiv:2305.14627).
GraphRAG (arXiv:2404.16130). ReAct (arXiv:2210.03629). RAG
(arXiv:2005.11401). HNSW (arXiv:1603.09320). LOCOMO (arXiv:2402.17753).
vLLM blog (2023-06-20). HF LLM Course. LiteLLM benchmarks. Stanford
CS336. Full notes: `research_notes/Applied AI components and learning/`.
