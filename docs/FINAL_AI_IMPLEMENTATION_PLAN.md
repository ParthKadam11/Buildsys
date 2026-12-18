# Final plan - applied AI components (canonical)

The single executable plan for building every applied-AI component in
[`COMPONENTS.md`](./COMPONENTS.md) §16. It **supersedes**
[`APPLIED_AI_EXECUTION_PLAN.md`](./APPLIED_AI_EXECUTION_PLAN.md) (kept as
archive): same components, leaner grouping (one task per host kind,
knobs bundled into their host), with every number recomputed and every
behaviour ambiguity from the drafts resolved below. If this plan and
§16 disagree, stop and report - §16 is the deep spec, this is the
verified distillation; a disagreement is a bug in one of them.

How to run it (Cursor or any agent): paste the bootstrap prompt (§3),
then one task prompt at a time, in order. One task = one commit with the
given subject. Verify with the task's commands before committing.

## 1. Verified numbers (recomputed Dec 2026 - encode exactly these)

| Quantity | Formula | Value | Label |
|---|---|---|---|
| KV bytes/token 8B (32L/8KV/128) | 2·L·KVH·HD·2B | 131,072 B = 0.125 MiB | derived, exact |
| KV bytes/token 70B (80L/8KV/128) | ″ | 327,680 B = 0.3125 MiB | derived, exact |
| KV bytes/token 7B MHA (32L/32KV/128) | ″ | 524,288 B = 0.5 MiB | derived, exact |
| Weight bytes | params × B/param (fp16/fp8/int4 = 2/1/0.5) | 8B = 16/8/4 GB; 70B = 140/70/35 GB | exact |
| Decode roofline batch-1 | BW ÷ weight bytes | 8B fp16: 127 tok/s A100, 209 H100; 70B fp8 H100: 48 tok/s (TPOT 20.9 ms) | derived |
| Measured anchor | 70B fp8 1×H200 TRT-LLM | 51.14 tok/s batch-1; +1B draft 181.74 (3.55×), +3B 3.16×, +8B 2.63× | measured (NVIDIA) |
| Prefill time | 2·N·S / (MFU·peakFLOPS) | 8B/4k/H100 fp16 @MFU0.4 = 0.166 s; 70B/4k = 1.45 s | derived (MFU stated) |
| Step time | max(weight/BW, 2·N·tok_step/(MFU·FLOPS)) + kvRead/BW | 8B fp16 H100: bandwidth-bound until batch ≈118, then compute-bound | derived |
| KV concurrency @60 GiB, 8B | floor(pool/(BPT·ctx)) | 4k→120, 32k→15, 128k→3 sequences; 70B@4k→48 | derived, exact |
| Paging waste | - | 60–80% → <4%; 2–4× vs tuned baselines (not "24×") | measured (vLLM) |
| Retrieval ladder (Anthropic acct) | failure % | 5.7 → 3.7 contextual → 2.9 +BM25 → 1.9 +rerank(150→20) | measured setup |
| Ladder factors | ratios | 0.649, 0.784, 0.655 | derived from above |
| Vector memory | dims×4B×N | 1536d f32 ×10M = 61.4 GB; SQ 4×, binary 32× compression | arithmetic / vendor |
| Vectordb query cost (existing) | serviceMs·log2(2+K)/(1−recall) | preset ≈49.8 ms @1M/0.9 → ~321 rps @16 slots; recall .99 = 10× .9 | existing model |
| Rerank cost | cand·tok·$0.05/1M | $0.00375/query @150×500 tok; $0.0025 @100 | measured price + arithmetic |
| Embedding price | list | $0.02–0.13/1M tok (OpenAI 3-small…large) | measured list |
| Judge economics | traces×sample%×$/eval | 100k×1%×$0.05 = $50/day; 5 conc×3 s ≈ 6,000/hr; MoE ±9.8pt@n100, ±3.1@n1000 | derived on vendor-stated inputs |
| Spend-cap overshoot | rps×flush(s)×$/req | $60 @100rps×60s×$0.01 | derived |
| Canary sample | (1.96+0.84)²·Σpq/Δ² | ≈14,700/arm @Δ1pt,p.10 → 1%-arm @10rps ≈1.7 days (bottleneck arm) | derived |
| Agent compounding | p^steps | 0.95¹⁰≈0.60, 0.95²⁰≈0.36 | derived/illustrative |
| Disagg transfer @100GB/s (assumption) | kvBytes/BW | 8B/4k: 0.5 GiB ≈ 5.4 ms; hit worth ≈166 ms (8B) / ≈1,449 ms (70B) prefill saved | derived |
| Vision tokens (Anthropic) | ceil(w/28)·ceil(h/28) | 1000×1000 → 1,296 tok (caps 1,568/4,784) | measured formula |
| Fine-tune run cost | tok×epochs×$/1M | 10M×3ep @ $3–25/1M = $90–750; ft inference 1.5× base | measured band |
| Dataset delta (pure data) | N·size·versions·churn | 100k×2KB×30@1% ≈ 0.06 GB vs 6.1 GB snapshots | derived |
| Prompt cache (Anthropic list) | multipliers | read 0.1×, 5-min write 1.25×, 1-h write 2×, TTL 5 min | measured list mechanics |
| Batch pricing | ×0.5, 24 h expiry | OpenAI + Anthropic docs | measured |
| GPU $/1M tok | $/hr×1e6/(3600×tok/s) | e.g. $2/hr @2000 tok/s = $0.28/1M | derived |

## 2. Corrections baked into this plan (earlier drafts were wrong)

1. **TPOT is the step duration - never divided by batch.** Batch enters
   through the compute term of `t_step`; dividing by batch wrongly predicts
   latency *falls* as batch grows.
2. **Reranker at defaults costs $0.00375/query** (150×500 tok), not $0.0025
   (that figure is for 100 candidates).
3. **Spend cap deducts once per request** - success, or final attempt
   (`attempt ≥ retries`); never per attempt. The apigateway patch must also
   set `observesOutcome: true` (mechanics in F12).
4. **Canary:** ≈14,700/arm with stated z-values; time is set by the
   bottleneck (canary) arm ≈1.7 days, not total samples ÷ total rate.
5. **Dataset delta:** 0.06 GB pure data (indexes excluded), not 0.26 GB.
6. **Review-queue service time** is a deterministic `addServiceDelay` at
   job start (F14), not a gamma `serviceMs` draw - no ambiguity allowed.
7. **Embedding `dims`** is informational (must match Vector DB in a
   scenario); it has zero engine effect. **Retriever** has exactly one
   dense-latency knob (`denseQueryMs`); it does not re-run the vectordb
   corpus formula. *Amended 2026-12-18 (human-confirmed):* Retriever and
   Reranker forward downstream like any serving kind, so a RAG chain runs
   end to end; wiring Retriever → Vector DB double-models the dense query
   unless `denseQueryMs` is set to 0.
8. **Speculative decoding:** divide decode time by the measured batch-1
   factor as-is, hint-labelled "overstates at large batch" - no invented
   decay curve.

## 3. Global rules

Bootstrap prompt (paste once per session):

```text
Read docs/FINAL_AI_IMPLEMENTATION_PLAN.md §1-3 and .cursor/rules/applied-ai.mdc.
I will give tasks F0..F21 one at a time. Implement exactly that task per the
cited COMPONENTS.md §16 spec, run its Verify commands, commit with the given
subject. Do not start the next task. If spec and code disagree, stop and
show file:line evidence.
```

Rules (mirrored in `.cursor/rules/applied-ai.mdc`): numbers only from
snapshot/tally; no invented constants (measured/derived/assumption/
unmeasured labels in hints); deterministic unconditional rolls; config read
live; new behaviour only in `src/vendor/sim/sim/behaviour-ai.ts`
registered in `behaviour.ts`; every vendor change commented
`Buildsys patch` + inventoried in `docs/SIMULATION.md` same commit;
`engine.ts` untouched except F20-gated patches. New-kind touchpoints =
`COMPONENTS.md` §16.1 steps 1–9 (incl. `nodeVisuals.ts` + `readoutFor`).
UI: neutral cards, 216×104 + drawer, glance-safe primary readout, existing
primitives, provenance in field hints. Commits: lowercase conventional, no
period, one task per commit. Verify per task + `pnpm lint && pnpm build`
at ◆ tasks. Tests: `src/lib/sim/behaviour.test.ts` scenarios with the
numeric assertions below; `ai-math.test.ts` only in F0.

Order rationale: substrate first; cheapest patterns (serve+surcharge,
passthru gate) prove the touchpoints before Inference; retrieval after
Vector DB knobs; fan-out primitive before presets that need it; the risky
Phase B scheduler isolated at F13; blocked items last and explicit.

## 4. Tasks

### F0 - `ai-math` substrate · depends: - · spec §16.3
Files: new `src/vendor/sim/sim/ai-math.ts`; tests `src/lib/sim/ai-math.test.ts`.
Content: MODEL_CARDS (8B 32/8/128, 70B 80/8/128, 7B 32/32/128), PRECISION_BYTES
{2,1,0.5}, GPU_TIERS (A100 2039GB/s fp16 312TF; H100 3350 fp16 989.5TF fp8 1979TF
dense), `kvBytesPerToken`, `weightBytes`, `prefillSeconds`, `decodeStepSeconds`
(step formula §1, `kvReadBytes` param explicit), `maxSequences`, `costUsd`,
`gpuCostPer1M`. Pure functions; source comments; units in names.
Tests: kv 131072/327680/524288; seqs 120/15/3 @60GiB; prefill 8B4k = 0.166s ±5%;
step batch1 8Bfp16H100 = 4.78ms ±10%; gpuCost $2@2000tok/s = $0.278 ±1%.
Verify: `pnpm exec vitest run src/lib/sim/ai-math.test.ts && pnpm typecheck`.
Commit: `feat: add ai-math substrate with kv and roofline formulas`

### F1 - `stage` field + ADVANCED badge · depends: - · spec §16.19
Files: `src/lib/domain.ts`, `src/features/workspace/Workspace.tsx`.
Add `stage?: "core"|"later"|"advanced"` to ComponentDefinition; library renders
11px uppercase `ADVANCED` SurfaceLabel beside name for advanced (text only, no
lock, no color). No registry entries changed.
Verify: `pnpm typecheck && pnpm test`.
Commit: `feat: add component stage badge for advanced palette entries`

### F2 - Observability kind · depends: - · spec §16.14
New kind `observability` in `behaviour-ai.ts` (create file; register
`AI_BEHAVIOURS` in `behaviour.ts`). Engine `serve`, preset cap 4096/queue 1024/
serviceMs 0. `onAdmit`: one unconditional roll; sampled (`roll < sampleRatePct`)
→ `addServiceDelay(overheadMs)` + `traces` counter. `decorateStats`:
traceRate, overheadMeanMs. Registry: Observability, icon `Activity` (reuse).
Topology map; ConfigFields (sampleRatePct 100, overheadMs 0 hint unmeasured);
readout (traces/s · overhead ms · sampled %; spark traces); nodeVisuals entries.
Tests: overhead0+sample100 downstream throughput ±2% of no-node baseline;
sample50 traceRate ≈ 0.5×offered ±5%.
Verify: `pnpm exec vitest run src/lib/sim/behaviour.test.ts -t observability && pnpm typecheck && pnpm test`.
Commit: `feat: add observability tap component`

### F3 - Evals kind (inline) · depends: F2 pattern · spec §16.13
Kind `evals`, same serve+surcharge shape. Fields: sampleRatePct 10,
tokensPerEval 1000 (assumption hint), judgeMsPerEval 0 (unmeasured hint),
judgePricePer1M 8 (hint: Pinecone $8/$15 list). Preset 256/256.
Counters: scored. Stats: scoredRate, costRateUsd = scoredRate×tokens×price/1e6.
Readout: scored/s · sampled % · $/s; spark scored.
Tests: sample10 @1000rps → scored 100/s ±5%; sample0 → zero added mean delay (±2%).
Verify: `-t evals` + typecheck + test.
Commit: `feat: add evals sampling component`

### F4 - Guardrails kind · depends: F2 pattern · spec §16.12
Kind `guardrail`: passthru gate (`servesRequests:false, pump:'none'`).
Fields: attackSharePct 1 (assumption), detectionPct 95 (assumption),
falsePositivePct 4.0 (hint: Llama Guard 3 EN-response FPR measured; 0.174
search / 0.125 code surfaces), screenMs via preset serviceMs 0 (hint unmeasured).
`onAdmit`: two unconditional rolls always; malicious iff roll1<share; blocked
iff malicious∧roll2<detection → reject `'rejected'`; FP iff benign∧
roll2<fpr → reject, counted separately. Counters admitted/blocked/
falsePositive/benignPassed. Stats: fprMeasured = FP/(FP+benignPassed),
reviewQueueRate = FP rate. Readout: blocked/s · FPR% · passed/s; spark blocked.
Tests: share100+detect100 → all blocked, downstream arrivals 0; share0+fpr100
→ all benign blocked as FP; measured FPR = knob ±2pp @10k.
Verify: `-t guardrail` + typecheck + test.
Commit: `feat: add guardrails screening gate`

### F5 - PII Redaction kind · depends: F4 · spec §16.18.1
Kind `redactor`: engine serve 64/512, serviceMs 0. Fields: entitiesPerRequest 2,
detectionRecallPct 90, overRedactPct 5 (all hinted assumptions - no published
Presidio recall), tokensApprox 500, msPerToken 0.01 (unmeasured hint),
vaultEnabled on|off (learning text). `onAdmit`: two unconditional rolls;
leak iff entityRoll < clamp01(entities/10)×(1−recall) (labelled sim modelling
choice); overRedact iff fpRoll < overRedactPct. Never rejects.
Surcharge tokensApprox×msPerToken. Stats: leakRate, redactedRate, overRedactRate.
Icon `Fingerprint` - STOP and report if the lucide export is missing; do not
substitute silently. Readout: leak% · redacted/s · over-redact%; spark leak.
Tests: recall0 → entity-bearing leak; recall100+fpr0 → leak 0; leakRate ±2pp @10k.
Verify: `-t redactor` + typecheck + test.
Commit: `feat: add pii redaction transform component`

### F6 - Inference Service Phase A ◆ · depends: F0 · spec §16.4
Kind `inference` in `behaviour-ai.ts`. Self-managed ext pool (db/lambda pattern:
`pump:'none'`, own FIFO, drains via `serveWithin`), `instanceModel:'custom'`,
no crash-instance. Config (inspector→vendor): mode hosted|selfHosted,
modelCard, precision, gpuTier, promptTokens 1000, outputTokens 500, kvPoolGiB 60,
maxBatchSeqs 0, mfuPct 40, speculativeDraft off|1b|3b|8b (factors 1/3.55/3.16/2.63),
hostedLatencyMs 800 (hint placeholder/unmeasured), inputPricePer1M/
outputPricePer1M 0 (unpriced), gpuHourUsd 0.
Admission (self-hosted): reserve `kvNeed=(prompt+output)×kvBytesPerToken(card)`
and 1 batch slot; admit iff `activeKv+kvNeed ≤ kvPoolBytes×instances` and
`activeSeqs < maxBatchSeqs` (if >0) else FIFO queue (shed at preset queueLimit 256).
At start (batch frozen - stated limit): `dur = prefillMs + outputTokens×tpotMs`
with `tpotMs = decodeStepSeconds(tokens_step=activeSeqs incl. self,
kvRead=activeSeqs×promptTokens×kvBytesPerToken)` - **no division by batch** -
then `/speculativeFactor`; book via `addServiceDelay` over preset serviceMs 0.
Hosted: same pool, no KV/batch limits, gamma duration on hostedLatencyMs.
Drain: release KV/slot; counters ttftMs (=prefillMs; hosted: hostedLatencyMs draw),
inTokens, outTokens. Stats: ttftMeanMs, tpotMeanMs, in/outTokRate, costRateUsd;
`load()` = KV occupancy. Readout: TPOT ms/token · TTFT ms · agg tok/s; spark TPOT;
meter = KV occupancy. Icon `BrainCircuit` (verify export; stop if missing).
Tests: §1 values - TPOT 8Bfp16H100 batch1 4.78ms ±15%; 70Bfp8 20.9ms ±15%;
KV cliff 120 admits @4k then queue, 3 @128k; prefill 0.166s ±10% excl. queue;
int4 TPOT ≈ fp8/2 ±10% batch1; speculative 1b ≈3.55× ±10% batch1; hosted ignores KV.
Verify: `-t inference` + `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
Commit: `feat: add inference service with kv pool admission`

### F7 - Inference knobs: pins, streaming, batch, schema, cache · depends: F6 · spec §16.18.2, §16.11
One task, fields only on `inference`: promptVersion + promptCacheTtlSec 60 +
promptFetchMs 39 (hint measured Langfuse mean; staleServes counter);
modelVersionPin `@champion`; streamOutput (readout primary swaps to TTFT;
publish totalMeanMs); pricingMode batch (cost ×0.5, deadlineHours 24);
enforceSchema (zero duration delta, hint unmeasured; citations-conflict note);
prefixCacheHitPct/cacheTtlSec/cacheReadMultiplier 0.1/cacheWriteMultiplier 1.25/
minCacheableTokens 0 (prefill term ×(1−hit) in duration+cost; provider-named hints).
Tests: miss surcharge only on miss roll; batch cost = 0.5× interactive same tokens;
stream on → readout primary = ttftMeanMs; hit100 → prefill term 0.
Verify: `-t inference` + typecheck + test.
Commit: `feat: add inference pins modes and prompt cache fields`

### F8 - Embedding Model kind · depends: - · spec §16.5
Kind `embedding`: engine serve 32/256; `onAdmit addServiceDelay(
tokensPerRequest×msPerToken)` (500 × 0.01, hinted assumption/unmeasured);
serviceCv preset 0.5; dims select informational only (§2.7); pricePer1M 0.02
(hint OpenAI 3-small measured list). `onServiceComplete` books tokens counter.
Stats: tokenRate, costRateUsd. Excluded from LATENCY_KINDS (Resources latency
must not override). Readout: embedded/s · tok/s · $/s.
Tests: tokens ×2 → mean service ×2 ±10%; costRate @1Mtok/s = $0.02/s ±5%.
Verify: `-t embedding` + typecheck + test.
Commit: `feat: add embedding model component`

### F9 - Vector DB knobs + learning · depends: - · spec §16.6
No behaviour change. ConfigFields vectordb: indexSizeK 1000 (1–100000),
recallTargetPct 90 (50–99 → vendor clamped ≤0.99), vectorDims 1536,
quantizationTier float32|scalar8|binary (display-only 1×/4×/32×).
topology.ts vectordb mapping block. Memory stat in `src/lib/sim/engine.ts`
tally from config (`K×1000×dims×4B×tierFactor`) - no vendor patch. Learning:
<200k-token in-prompt gate; pgvector small-scale note (§16.6 verbatim intent).
Tests: recall .99/.90 queryCost ratio 10 ±5%; K 1000→100000 ratio 1.67 ±5%.
Verify: `-t vector` + typecheck + test.
Commit: `feat: add vector db index knobs and memory stat`

### F10 - Hybrid Retriever kind · depends: F9 · spec §16.7
Kind `retriever`: engine serve 64/512 serviceMs 0; forwards downstream
(amended 2026-12-18 - was `route:'none'`, which left every stage after it,
including the model, with zero calls). `onAdmit` surcharge =
denseQueryMs 50 (hint derived from vectordb preset) + hybrid?bm25QueryMs 5 +
fusionMs 1 (assumptions hinted); contextualEmbeddings toggle; baseFailurePct 5.7.
`decorateStats modelledFailurePct = base × (ctx? 3.7/5.7 : 1) × (hybrid? 2.9/3.7 : 1)`
(constants named, Anthropic source comment). Readout: fail-est% · served/s · waiting.
Tests: flag ladder exactly 5.7/3.7/2.9; hybrid mean = dense+bm25+fusion ±10%;
retriever → reranker → model chain calls every stage and latencies add.
Verify: `-t retriever` + typecheck + test.
Commit: `feat: add hybrid retriever component`

### F11 - Reranker kind ◆ · depends: F10 · spec §16.8
Kind `reranker`: engine serve 16/128; surcharge `candidates×tokensPerPair×
msPerToken` (150×500×0.002; msPerToken hinted unmeasured). keepTopK 20
display-only. pricePer1M 0.05 (Voyage measured). inputFailurePct 2.9,
rerankFactor 0.655 (measured ratio, exposed knob). Stats: meanMs (served-ms
counter), costRateUsd, modelledFailurePct = input×factor. Forwards
downstream (amended 2026-12-18; was `route:'none'`).
Readout: ms/query · candidates · scored/s.
Tests: candidates ×2 → mean ×2 ±10%; failure 2.9×0.655 = 1.90 ±0.02;
cost/query @defaults = $0.00375 ±5% (costRate/throughput).
Verify: `-t rerank` + lint + typecheck + test + build.
Commit: `feat: add reranker component`

### F12 - AI Gateway alias + spend cap/abuse + agent aliases · depends: F6 (scenario) · spec §16.10, §16.18.2, §16.15
(a) Registry `ai-gateway` → `apigateway`, AI Infrastructure, icon `Route`
(verify export), learning: edge-weight tier split, LiteLLM knee (47ms@100 →
651ms@200 RPS/pod measured mock). (a2) Same-pattern alias entries needed by
F16 presets: `orchestrator` → `service` and `tool-executor` → `worker`
(learning text only per §16.15: workflows-before-autonomy, p^steps worked
numbers, 32-hop ceiling named; icons `Workflow`/`Cog` reuse). (b) Patch `apigateway` behaviour
(`Buildsys patch` comment + SIMULATION.md inventory same commit): set
`observesOutcome: true`; spend-cap ext bucket (budgetUsdPerWindow 0=off,
budgetWindowSec 3600, flushIntervalSec 60): pre-check estimated cost (inert
when prices 0 - hint), **post-deduct once per request** in
`onDownstreamResult` - success deducts actual; failure deducts only when
`attempt ≥ retries`; reject `'rejected'` + budgetRejectRate. Abuse bands:
unconditional score roll; allow/challenge(+challengeMs surcharge, unmeasured)/
block at pct thresholds (hint reCAPTCHA defaults vendor-stated).
Tests: weights 80/20 split ±10% low load; cap exceeded → rejects, downstream
arrivals 0; retrying failure deducts exactly once (bucket balance check);
block band rejects before downstream.
Verify: `-t gateway` + typecheck + test.
Commit: `feat: add ai gateway spend cap abuse bands and agent aliases`

### F13 - Inference Phase B step scheduler ◆ · depends: F6 · spec §16.4 Phase B
Replace/augment Phase A duration with ext scheduler: jobs in ext pool;
`wakeAfter(t_step)` loop - each step advances prefill chunks
(chunkedPrefillTokens cap, 0=whole prompt) then one decode token per active
sequence; TTFT booked at first token; KV reserved as tokens-so-far grows,
released at finish; queue admission on free slot/KV. Config
`stepScheduler` formula|steps (default steps after tests pass; formula kept
for test A/B). `t_step` per §1 (tokens_this_step = chunk + decode tokens).
Tests: F6 acceptance numbers hold ±10% in steps mode; chunked prefill:
TPOT p50 with 1×32k prefill + decoders ≤ un-chunked TPOT; KV cliff identical.
Verify: `-t inference` + lint + typecheck + test + build.
Commit: `feat: add step scheduler to inference service`

### F14 - Human Review Queue kind ◆ · depends: F2 · spec §16.18.1
Kind `reviewqueue`: Worker-clone pull discipline in `behaviour-ai.ts`
(pullsFromQueues, blocks). Service time: **deterministic**
`addServiceDelay(reviewSec×1000)` at job start over preset serviceMs 0
(reviewSec default 120 hinted unmeasured; NO gamma draw). reviewers =
capacity×instances (preset 5). escalateAfterSec 0=never (indefinite default);
on expiry wake-timer rejects `'acquire-timeout'`. accuracyPct display-only.
Stats from source-queue backlog (worker pattern). Readout: backlog · reviewed/s
· busy%; spark backlog. Registry Messaging, icon `UserCheck` (verify).
Tests: 1 reviewer×60s @0.05/s flags → backlog grows ≥10 in 200s sim;
escalation fires at deadline ±5%; crash loses nothing queued (source queue survives).
Verify: `-t review` + lint + typecheck + test + build.
Commit: `feat: add human review queue component`

### F15 - Fan-out primitive + retrieval presets · depends: F11, F14 · spec §16.18, §16.18.3
(a) `fanoutDetached` helper in `behaviour-ai.ts` (transcoder pattern):
detached emits per configured count/edge; parent resolves independently.
(b) Example architectures + learning text (no other code): query-rewrite/HyDE
preset (Inference→fan-out→Retriever; HyDE 44.5→61.3 nDCG@10 DL19 measured,
generator-size knob note; RAG-Fusion 1.77× labelled single-case n=10);
parent-child preset (2048/512/128 LlamaIndex example defaults; preference
0.525 honestly-even text). Tests: examples build; fan-out M multiplies
retriever arrivals ≈M× ±10%; parent succeeds when one fan-out child fails.
Verify: `-t fan-out|rewrite` + typecheck + test.
Commit: `feat: add fan-out detached helper and retrieval presets`

### F16 - Agent/ops presets pack · depends: F3, F4, F14, F15 · spec §16.18.3
Examples + learning only (plus two small host knobs):
- Corrective RAG preset (evaluator service loop; CRAG measured numbers);
  Self-RAG **mode on Inference** (threshold 0.2/topK 5 config labels; branch
  surcharge only, labelled); citation-checker preset (per-claim fan-out via
  F15; ALCE ~50% motivation).
- Sandbox preset (Tool Executor on serverless; Anthropic 5GiB/1CPU/90s caps
  as example config; OpenAI container pricing hint) and Web search/fetch
  presets ($10/1k calls snapshot hint; fetch ≈2,500 tok/10kB derived).
- Session memory preset (thread-namespaced cache/db; MemGPT 32.1→92.5
  measured; Mem0 labelled vendor-authored) and long-term memory preset
  (vectordb+db+worker write-back).
- Feedback pipeline preset (pubsub→queue→worker→db) and labelling preset
  (queue→F14 review queue, redundancyK example config; κ display-only).
- Evals deferred/drift mode (F3 config `mode`: deferred = sampler pass-through;
  drift defaults labelled library defaults; judge $/day + MoE learning text).
Tests: each example builds + batch tally runs; Self-RAG on adds evaluator
surcharge; deferred evals scoredRate 0 inline.
Verify: `-t preset|drift|corrective` + typecheck + test.
Commit: `docs: add agent memory and operations preset architectures`
(split into two commits if the diff grows unwieldy: `feat: add self-rag mode to inference service` for the knob, then the docs commit.)

### F17 - Phase flag + tensor-parallel fit · depends: F13 · spec §16.18.2
Inference config: `phase` colocated|prefill|decode; `gpusPerReplica` 1|2|4|8;
`interconnectGBs` 100 (hint assumption). Substrate: gpuMemGiB 80/tier (in F0 if
not present). Decode admission adds transfer surcharge
`kvBytes(promptTokens, card)/interconnectGBs` (decode node config must mirror
prefill card/promptTokens - scenario discipline in learning text).
`decorateStats fitsOnGpus`: `weightBytes ≤ gpuMem×gpus` (health danger when
false per §16.19). Tests: 70Bfp16 fits=false @1GPU, true @2; transfer ≈5.4ms
±10% @8B/4k/100GB/s; colocated unchanged.
Verify: `-t tensor|phase|disagg` + typecheck + test.
Commit: `feat: add tensor parallel fit and prefill decode phases`

### F18 - Vision/STT/TTS sizing modes · depends: F6 · spec §16.18.2
Inference fields: imageCount/imageWidthPx/imageHeightPx (visual tokens via
Anthropic formula caps 1568/4784 added to promptTokens at admission);
audioSecPerReq, charsPerReq (duration/char-scaled surcharge knobs; price hints
measured list - STT $0.003–0.006/min batch, $0.017 live; TTS $15/$30 per 1M chars;
rates unmeasured sliders). No new kinds.
Tests: 1000×1000 → +1,296 prompt tokens ±2% (cost counter); media cost uses
char/minute prices when set.
Verify: `-t vision|speech` + typecheck + test.
Commit: `feat: add vision and speech sizing modes to inference`

### F19 - Fine-tuning kind (advanced) ◆ · depends: F1, F0 · spec §16.18.1
Kind `finetune`: transcoder-pattern pull worker (pullsFromQueues, blocks).
Fields: trainingTokens 10M, epochs 3, tokPerSecPerGpu 20000 (assumption hint),
pricePer1M 0 (hint $3–25 measured historical), checkpointEveryFrac 0.25.
Parallelism divisor = effectiveCapacity (capacity×instances) - spec it so.
At start: `jobMs = trainingTokens×epochs/(tokPerSecPerGpu×effectiveCapacity)×1000`
via addServiceDelay over serviceMs 0; checkpoint detached emits via F15 helper
pattern; drain books costUsd counter. Stats: costPerRunUsd, inferencePremiumPct
50 (hint 1.5× measured). Registry AI Infrastructure, icon `GraduationCap`,
`stage:'advanced'`. Readout: jobs in flight · $/run · jobs/hr; spark in-flight.
Tests: epochs×2 → jobMs×2 ±10%; cost = formula ±1%; checkpoints/job = 1/frac.
Verify: `-t finetune` + lint + typecheck + test + build.
Commit: `feat: add fine-tuning pipeline component`

### F20 - Registry-only aliases · depends: F12 · spec §16.16, §16.18.3, §16.15
Entries only (learning text is the work): `kv-router`→`lb` (advanced stage;
hit-worth 166ms/1449ms derived text; scorer explicitly blocked, §5) and
`semantic-cache`→`cache` (advanced; probabilistic/keyed substrate, marketing
warning). (`ai-gateway`, `orchestrator`, `tool-executor` aliases were created
in F12.) Tests: each resolves to host kind; advanced stage set on both.
Verify: typecheck + test.
Commit: `feat: add kv router semantic cache and agent palette entries`

### F21 - BLOCKED gates (no code without sign-off) · spec §16.18.4
Checklist only - stop and report per item:
1. **Shadow traffic**: needs F15 fan-out (done?) + discarded-response design
   that cannot fail the real call.
2. **KV-router scorer**: needs inventoried engine patch (BehaviourCtx scored
   pick + residency map) approved in `docs/DECISIONS.md` first.
3. **GraphRAG-global kind**: needs F15 + Evals + written index-cost model.
If an item's prerequisites are newly met AND the human approves: draft it as
F21a/F21b with its own numeric tests; inventory any vendor patch in
`docs/SIMULATION.md`. Otherwise: no changes, no commit.

### F22 - Final sweep ◆ · depends: all
- `docs/SIMULATION.md`: patch inventory complete (behaviour-ai.ts, apigateway
  patch, any F21 patch); new stats fields listed.
- `docs/DECISIONS.md`: behaviour-ai.ts, apigateway patch, stage field entries.
- `docs/ROADMAP.md` + README: shipped vs limitations (unmeasured list §16.17).
- `COMPONENTS.md` §16: one implemented-line per subsection (dated); fix any
  text the shipped code contradicts (code wins).
Verify: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`; canvas at
fit + 100%+ zoom, both themes, desktop + narrow (report anything not run).
Commit: `docs: record applied ai inventory and shipped limitations`

## 5. Phase gates (human checkpoints)

After F6, F11, F13, F14, F19, F22: full suite + build, canvas at fit and
100%+ in both themes, confirm new cards' primary readouts/meters/glance
tiers before continuing. These are the points where a wrong pattern
compounds into every later task.

## 6. Explicitly unmeasured (ship labelled; never encode constants)

Hosted $/1M ranges + provider TTFT tables (re-source from Artificial
Analysis/provider pages), MLPerf numbers, chunked-prefill quantified gains,
embedding p95 & tok/s, reranker ms/token-pair, ANN p95 @10M–100M, guardrail
screen latency, Presidio latency/recall, human review times + accuracy,
STT real-time factor / TTS speaking rate, semantic-cache production hit
rates, GPU-hour prices beyond §1 snapshots. Every such control ships with
the hint text specified in its task above.
