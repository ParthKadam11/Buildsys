# Applied AI — agent execution plan (Cursor)

> **Superseded** by [`FINAL_AI_IMPLEMENTATION_PLAN.md`](./FINAL_AI_IMPLEMENTATION_PLAN.md)
> (canonical task order F0–F22, numbers recomputed, behaviour ambiguities
> resolved). Kept as archive; do not execute tasks from this file.

Sequential, dependency-ordered build plan for every applied-AI component
in [`COMPONENTS.md`](./COMPONENTS.md) §16. Written for Cursor Agent:
one task at a time, top to bottom, commit after each. A human does not
need to explain anything per task — each task block is self-contained
and points at the exact spec section to read first.

## How to use

1. Open the repo in Cursor. Agent mode, this plan + `.cursor/rules/applied-ai.mdc`
   (auto-loaded) are the only context you must add.
2. Paste the **bootstrap prompt** (§2) once, then paste one **task prompt**
   (§4) at a time. Do not run tasks in parallel and do not skip ahead:
   later tasks reuse earlier tasks' patterns (`behaviour-ai.ts`, stats,
   inspector branches).
3. After each task: run its Verify commands, fix until green, commit with
   the exact commit subject given (lowercase conventional, no period —
   project rule in `AGENTS.md`). One task = one commit.
4. If a task's spec contradicts the code, stop and report the discrepancy
   with file:line evidence instead of improvising. Code wins; update the
   spec in the same commit only when the human confirms.
5. Tasks marked **BLOCKED** are gates, not work items: run their exit
   checklist and stop. Do not implement them early.

## 1. Global rules (also in `.cursor/rules/applied-ai.mdc`)

- Read the cited `COMPONENTS.md` §16.x subsection before writing code.
  It is the spec; this plan is only the order.
- Numbers only from engine snapshot/tally (`decorateStats`, counters).
  No Archflow-side adjustments after the fact. No invented constants:
  every default is measured / derived (formula shown) / assumption
  (labelled) / unmeasured (slider ships at 0 or labelled placeholder).
- Determinism: unconditional RNG rolls at admission; config read live,
  never snapshotted; same topology + seed ⇒ identical numbers.
- New vendor behaviour goes in `src/vendor/breakscale/sim/behaviour-ai.ts`
  (created in T2), registered in `behaviour.ts`. `engine.ts` is not edited
  except by the two explicitly-flagged patch tasks (T13, and T32 when unblocked).
  Every vendor-side change is commented `Archflow patch` and inventoried
  in `docs/SIMULATION.md` in the same commit.
- Touchpoint checklist for any new kind: `COMPONENTS.md` §16.1 steps 1–9.
  Do not skip `nodeVisuals.ts` or the `readoutFor` case — TypeScript enforces
  the latter, silence hides the former.
- UI: neutral cards only (glyph + kind label, never per-kind color);
  216×104 card + drawer; primary readout must survive glance tiers;
  inspector uses existing `primitives.tsx` fields; unmeasured/source/date
  labels go in field hints.
- Verify per task: `pnpm exec vitest run <file> -t "<pattern>"` for the new
  tests, then `pnpm typecheck && pnpm test`. Run `pnpm lint && pnpm build`
  at every task marked ◆. Report browser/device checks that could not run.
- Tests live in `src/lib/sim/behaviour.test.ts` (seeded scenarios with the
  numeric assertions from the spec) plus `src/lib/sim/ai-math.test.ts` (T0 only).

## 2. Bootstrap prompt (paste once per Cursor session)

```text
Read docs/APPLIED_AI_EXECUTION_PLAN.md §1 and .cursor/rules/applied-ai.mdc.
I will give you tasks T0..T33 one at a time. For each: implement exactly
that task, following the cited COMPONENTS.md §16.x spec, run its Verify
commands, and commit with the given subject. Do not start the next task.
If spec and code disagree, stop and show me file:line evidence.
```

## 3. Task order at a glance

| Task | Component / work | Depends | Spec | Size | Commit subject |
|---|---|---|---|---|---|
| T0 | `ai-math.ts` substrate + model/GPU tables | — | §16.3 | M | `feat: add ai-math substrate with kv and roofline formulas` |
| T1 | `stage` field + ADVANCED library badge | — | §16.19 | S | `feat: add component stage badge for advanced palette entries` |
| T2 | Observability kind | T0-free* | §16.14 | S | `feat: add observability tap component` |
| T3 | Evals kind (inline sampling) | T2 pattern | §16.13 | S | `feat: add evals sampling component` |
| T4 | Guardrails kind | T2 pattern | §16.12 | M | `feat: add guardrails screening gate` |
| T5 | PII Redaction kind | T4 counters | §16.18.1 | M | `feat: add pii redaction transform component` |
| T6 | Inference Service Phase A ◆ | T0 | §16.4 | L | `feat: add inference service with kv pool admission` |
| T7 | Inference pins + modes (prompt/model pin, streaming, batch, schema) | T6 | §16.18.2 | M | `feat: add inference pins streaming batch and schema modes` |
| T8 | Embedding Model kind | T6-free | §16.5 | S | `feat: add embedding model component` |
| T9 | Vector DB knobs + learning gate | — | §16.6 | S | `feat: add vector db index knobs and memory stat` |
| T10 | Hybrid Retriever kind | T9 | §16.7 | S | `feat: add hybrid retriever component` |
| T11 | Reranker kind ◆ | T10 | §16.8 | S | `feat: add reranker component` |
| T12 | AI Gateway alias entry | — | §16.10 | S | `feat: add ai gateway palette entry` |
| T13 | AI Gateway spend cap + abuse bands | T12 | §16.18.2 | M | `feat: add ai gateway spend cap and abuse bands` |
| T14 | Prompt/KV cache fields + context-stuffing scenario | T6 | §16.11 | S | `feat: add prompt cache toggle to inference service` |
| T15 | Ingestion composed scenario | T6, T8, T9 | §16.9 | S | `docs: add ingestion pipeline example architecture` |
| T16 | Session memory preset | T6 | §16.18.3 | S | `docs: add session memory preset architecture` |
| T17 | Human Review Queue kind ◆ | T2 pattern | §16.18.1 | M | `feat: add human review queue component` |
| T18 | Fan-out detached primitive | T6-free | §16.18 | M | `feat: add fan-out detached emit helper for ai behaviours` |
| T19 | Orchestrator + Tool Executor aliases | — | §16.15 | S | `feat: add orchestrator and tool executor palette entries` |
| T20 | Query-rewrite/HyDE + parent-child presets | T18, T11 | §16.18.3 | S | `docs: add query rewrite and parent child presets` |
| T21 | Corrective RAG + Self-RAG mode + citation preset | T3, T4, T18, T19 | §16.18.3 | M | `feat: add self-rag mode to inference service` |
| T22 | Sandbox + web-search Tool presets | T19 | §16.18.3 | S | `docs: add sandbox and web tool presets` |
| T23 | Long-term memory preset | T9, T17 | §16.18.3 | S | `docs: add long-term memory preset architecture` |
| T24 | Feedback pipeline + labelling presets | T3, T17 | §16.18.3 | S | `docs: add feedback and labelling pipeline presets` |
| T25 | Evals deferred (drift) mode | T3, T17 | §16.18.2 | M | `feat: add deferred drift mode to evals` |
| T26 | Inference Phase B step scheduler ◆ | T6 | §16.4 | L | `feat: add step scheduler to inference service` |
| T27 | Tensor-parallel fit + disaggregation phase flag | T26 | §16.18.2 | M | `feat: add tensor parallel fit and prefill decode phases` |
| T28 | Vision/STT/TTS inference sizing modes | T6 | §16.18.2 | M | `feat: add vision and speech sizing modes to inference` |
| T29 | KV Router alias entry (scorer blocked) | T6 | §16.18.4 | S | `feat: add kv router palette entry` |
| T30 | Semantic Cache alias | — | §16.16 | S | `feat: add semantic cache palette entry` |
| T31 | Fine-tuning kind (advanced) ◆ | T1, T0 | §16.18.1 | M | `feat: add fine-tuning pipeline component` |
| T32 | **BLOCKED gates**: shadow, KV scorer, GraphRAG-global | T18 + engine patch review | §16.18.4 | — | (no commit unless unblocked) |
| T33 | Docs + inventory sweep, full verification ◆ | all | §16.17 | S | `docs: record applied ai inventory and shipped limitations` |

\* "T0-free" = no code dependency on T0; order still matters for habit, not correctness.

Order rationale: substrate (T0) and the cheap serve/passthru patterns
(T2–T5) prove the whole touchpoint checklist before the one hard kind
(T6). Retrieval (T8–T11) builds on shipped `vectordb`. The fan-out
primitive (T18) precedes every preset that needs it. Phase B scheduler
(T26) is isolated late so Phase A teaching numbers stay stable while
presets land. Blocked items are last and explicit.

## 4. Task prompts

Paste exactly one block per session turn. Replace nothing.

### T0 — ai-math substrate

```text
Task T0 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: COMPONENTS.md §16.3.
Create src/vendor/breakscale/sim/ai-math.ts: MODEL_CARDS (llama31-8b 32L/8KV/128,
llama31-70b 80L/8KV/128, llama2-7b 32L/32KV/128), PRECISION_BYTES, GPU_TIERS
(A100 2039 GB/s fp16 312TF; H100 3350 GB/s fp16 989.5TF fp8 1979TF dense),
kvBytesPerToken, weightBytes, prefillSeconds, decodeStepSeconds, maxSequences,
costUsd, gpuCostPer1M. Pure functions, sources in comments, units in names.
Tests in src/lib/sim/ai-math.test.ts: 8B kv=131072 B/tok, 70B=327680, 7B=524288;
60GiB pool @8B => 120 seqs @4k, 15 @32k, 3 @128k; 8B prefill 4k tok H100 mfu0.4
≈0.17s ±20%; batch-1 decode 8B fp16 H100 ≈209 tok/s ±15%.
Verify: pnpm exec vitest run src/lib/sim/ai-math.test.ts && pnpm typecheck.
Commit: feat: add ai-math substrate with kv and roofline formulas
```

### T1 — stage field + library badge

```text
Task T1 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: COMPONENTS.md §16.19 (Advanced gating).
Add optional stage?: "core"|"later"|"advanced" to ComponentDefinition in
src/lib/domain.ts; no registry entries changed yet. In Workspace.tsx library
items render an 11px uppercase ADVANCED SurfaceLabel beside the name when
stage==="advanced" (text only, no color, no lock). Touch nothing else.
Verify: pnpm typecheck && pnpm test. Commit: feat: add component stage badge for advanced palette entries
```

### T2 — Observability kind

```text
Task T2 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: COMPONENTS.md §16.14 + §16.1 checklist.
New vendor kind observability in src/vendor/breakscale/sim/behaviour-ai.ts
(create file, register in behaviour.ts): engine serve, wide preset capacity
4096 queue 1024 serviceMs 0; onAdmit draws one unconditional roll; sampled
iff roll<sampleRatePct => addServiceDelay(overheadMs) + traces counter.
decorateStats: traceRate, overheadMeanMs. Registry entry (Observability,
icon Activity reuse), topology mapping, ConfigFields branch (sampleRatePct,
overheadMs hinted unmeasured), readoutFor case, nodeVisuals entries.
Tests (behaviour.test.ts): overhead 0 sample100 downstream throughput
unchanged ±2%; sample50 traceRate ≈ half offered ±5%.
Verify: pnpm exec vitest run src/lib/sim/behaviour.test.ts -t "observability" && pnpm typecheck && pnpm test.
Commit: feat: add observability tap component
```

### T3 — Evals kind (inline)

```text
Task T3 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.13. Follow T2's
pattern in behaviour-ai.ts. Fields: sampleRatePct(10), tokensPerEval(1000),
judgeMsPerEval(0, hint unmeasured), judgePricePer1M(8, hint Pinecone list).
serve preset 256/256; sampled => addServiceDelay(judgeMsPerEval)+scored counter.
decorateStats scoredRate, costRateUsd. Readout per spec.
Tests: sample10 @1000rps scored≈100/s ±5%; 0% => zero added mean delay.
Verify: vitest -t "evals" + typecheck + test. Commit: feat: add evals sampling component
```

### T4 — Guardrails kind

```text
Task T4 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.12. Passthru gate
like ratelimiter/breaker in behaviour-ai.ts: two unconditional rolls always;
malicious iff attackRoll<attackSharePct/100; blocked iff malicious &&
outcomeRoll<detectionPct/100; FP iff benign && outcomeRoll<falsePositivePct/100;
reject reason 'rejected' (no FailureReason change); counters admitted/blocked/
falsePositive/benignPassed. decorateStats fprMeasured, reviewQueueRate.
Preset serviceMs 0 hint unmeasured. Tests: attack100+detect100 all blocked,
downstream untouched; attack0+fpr100 all benign blocked as FP; measured FPR
≈knob ±2pp @10k. Verify: vitest -t "guardrail" + typecheck + test.
Commit: feat: add guardrails screening gate
```

### T5 — PII Redaction kind

```text
Task T5 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.1 PII. New kind
redactor in behaviour-ai.ts: engine serve 64/512 serviceMs 0; onAdmit two
unconditional rolls per spec formula (labelled sim modelling choice in hint);
never rejects; surcharge msPerToken×tokensApprox; counters leaked/redacted/
overRedacted; decorateStats leakRate/redactedRate/overRedactRate.
Registry AI Infrastructure icon Fingerprint (add lucide import+ICONS; if the
export does not exist in installed lucide-react, stop and report — do not
substitute silently). Tests: recall0 => entity requests leak; recall100+fpr0
=> leak0; leakRate tracks knob ±2pp @10k. Verify: vitest -t "redactor" + typecheck + test.
Commit: feat: add pii redaction transform component
```

### T6 — Inference Service Phase A ◆

```text
Task T6 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.4 Phase A + §16.3.
New kind inference in behaviour-ai.ts: self-managed ext pool (db/lambda
pattern, pump none, custom instance model, no crash-instance). Config per
§16.4 table mapped in topology.ts (mode/modelCard/precision/gpuTier/
promptTokens/outputTokens/kvPoolGiB/maxBatchSeqs/mfuPct/speculativeDraft/
prices/hostedLatencyMs). Self-hosted: reserve (prompt+output)xkvBytesPerToken
at admit, FIFO when pool/batch full (shed at queueLimit preset 256); at start
compute prefillMs + outputTokens*tpotMs from ai-math (batch frozen at start —
state in inspector hint), speculative factor {1,3.55,3.16,2.63} applied to
decode; book via addServiceDelay over preset serviceMs 0. Hosted: no limits,
gamma on hostedLatencyMs. Drain releases KV, books ttftMs/inTokens/outTokens
counters. decorateStats: ttftMeanMs, tpotMeanMs, outTokRate, inTokRate,
costRateUsd; load()=KV occupancy. Readout per spec. Registry AI Infrastructure
icon BrainCircuit (verify export; stop if missing).
Tests (all §16.4 acceptance): TPOT 8B fp16/H100 batch1 ≈4.8ms ±15%; 70B fp8
18-24ms; KV cliff 120 admits @4k then waits, 3 admits @128k; prefill ≈0.17s
±20% excl queue; int4 TPOT ≈ fp8/2 batch1; hosted ignores KV limits.
Verify: vitest -t "inference" + pnpm lint + typecheck + test + build.
Commit: feat: add inference service with kv pool admission
```

### T7 — Inference pins + modes

```text
Task T7 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.2 (prompt pin,
model pin, streaming, batch pricing, structured output) on the T6 kind.
Config: promptVersion+promptCacheTtlSec(60)+promptFetchMs(39 hint),
modelVersionPin, streamOutput (readout primary swaps to TTFT when on;
publish totalMeanMs too), pricingMode batch (cost x0.5, deadlineHours 24
stat), enforceSchema (no duration delta, hint). Counters staleServes.
Tests: cache-miss surcharge present only on miss roll; batch cost = 0.5x
interactive at same tokens; stream on => readout primary is ttftMeanMs.
Verify: vitest -t "inference" + typecheck + test.
Commit: feat: add inference pins streaming batch and schema modes
```

### T8 — Embedding Model kind

```text
Task T8 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.5. New kind
embedding: engine serve 32/256; onAdmit addServiceDelay(tokensPerRequest x
msPerToken) (msPerToken default 0.01 hinted assumption/unmeasured);
onServiceComplete books tokens counter; decorateStats tokenRate/costRateUsd
(pricePer1M default 0.02 hinted OpenAI 3-small measured list). Excluded from
LATENCY_KINDS. Tests: doubling tokensPerRequest doubles mean service ±10%;
costRate at 1M tok/s x $0.02 = $0.02/s. Verify: vitest -t "embedding" + typecheck + test.
Commit: feat: add embedding model component
```

### T9 — Vector DB knobs

```text
Task T9 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.6. No behaviour
change. ConfigFields vectordb branch: indexSizeK(1000), recallTargetPct(90),
vectorDims(1536), quantizationTier float32|scalar8|binary display-only.
topology.ts vectordb mapping block (recallTarget clamp 0..0.99). Memory stat
computed in src/lib/sim/engine.ts tally from config (dims x 4B x tierFactor
1/0.25/0.03125) — no vendor patch. Registry learning upgrade incl. the
<200k tokens gate text. Tests: recall .99 vs .90 queryCost ~10x ±5%;
indexSizeK 1000->100000 cost ratio ≈1.67 ±5%. Verify: vitest -t "vector" + typecheck + test.
Commit: feat: add vector db index knobs and memory stat
```

### T10 — Hybrid Retriever kind

```text
Task T10 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.7. New kind
retriever: engine serve 64/512 serviceMs 0; onAdmit addServiceDelay(dense +
hybrid?bm25:0 + fusion); route 'none' (downstream wires are annotation).
decorateStats modelledFailurePct = base x contextual(3.7/5.7) x hybrid(2.9/3.7)
named constants with Anthropic source comment. Tests: ladder exactly
5.7/3.7/2.9; hybrid mean service = dense+bm25+fusion ±10%; downstream node
receives zero calls when wired. Verify: vitest -t "retriever" + typecheck + test.
Commit: feat: add hybrid retriever component
```

### T11 — Reranker kind ◆

```text
Task T11 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.8. New kind
reranker: engine serve 16/128; onAdmit surcharge candidates x tokensPerPair
x msPerToken (msPerToken hinted unmeasured); decorateStats meanMs (served-ms
counter), costRateUsd (pricePer1M default 0.05 Voyage hint), modelledFailurePct
= inputFailurePct x rerankFactor(0.655). route 'none'. Tests: doubling
candidates doubles mean ±10%; failure 2.9x0.655≈1.9; cost/query at defaults
≈$0.0025 ±20% via costRate/throughput. Verify: vitest -t "rerank" + lint + typecheck + test + build.
Commit: feat: add reranker component
```

### T12 — AI Gateway alias

```text
Task T12 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.10 Phase 1.
Registry entry ai-gateway -> apigateway in OUR_TO_THEIRS, category AI
Infrastructure, icon Route (verify export), learning text: model routing by
edge weights, knee numbers (LiteLLM p99 47ms@100 -> 651ms@200 per pod,
measured mock — teach knee not absolute). No topology/inspector changes
(apigateway branch applies). Test: weights 80/20 two downstream inferences
split throughput ≈80/20 ±10% low load (behaviour.test.ts).
Verify: vitest -t "ai gateway" + typecheck + test.
Commit: feat: add ai gateway palette entry
```

### T13 — AI Gateway spend cap + abuse bands

```text
Task T13 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.2. Patch
apigateway behaviour in behaviour-messaging.ts (comment Archflow patch,
inventory in docs/SIMULATION.md same commit): ext dollar bucket
(budgetUsdPerWindow 0=off, budgetWindowSec, flushIntervalSec 60); pre-check
estimated cost (price knobs; inert when 0 — hint says so), post-deduct in
onDownstreamResult; reject 'rejected' + budgetRejectRate counter. Abuse
bands: unconditional score roll; block/challenge(surcharge)/allow thresholds
hinted vendor-stated defaults. Tests: cap exceeded => rejects, downstream
untouched; overshoot bounded by flush window formula; abuse block band
rejects before downstream. Verify: vitest -t "gateway" + typecheck + test.
Commit: feat: add ai gateway spend cap and abuse bands
```

### T14 — Prompt/KV cache toggle

```text
Task T14 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.11. Inference
fields prefixCacheHitPct/cacheTtlSec/cacheReadMultiplier(0.1)/
cacheWriteMultiplier(1.25)/minCacheableTokens with provider-named hints.
Effect: prefill term x(1-hit) in duration and cost. Learning text: paging
waste 60-80%-><4% + named-baseline warning; context-stuffing U-shape note.
Test: hit 100% => prefillMs contribution 0, cost uses read multiplier.
Verify: vitest -t "inference" + typecheck + test.
Commit: feat: add prompt cache toggle to inference service
```

### T15 — Ingestion scenario

```text
Task T15 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.9. No engine code.
Add example architecture (lib/example.ts pattern): Cron->Queue->Worker->
(Inference contextualize optional edge)->Embedding->Vector DB. Learning text
on Worker/Embedding hosts: chunk context 50-100 tok, contextualization
≈$1.02/1M doc tokens (measured setup, assumptions stated), freshness gap
stated. Test: example builds topology, runs batch tally without error.
Verify: vitest -t "ingestion" + typecheck + test.
Commit: docs: add ingestion pipeline example architecture
```

### T16 — Session memory preset

```text
Task T16 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 session
memory. Example architecture Client->AI Gateway->Inference + thread-namespaced
Cache preset; learning text: MemGPT DMR 32.1->92.5 measured; Mem0 numbers
labelled vendor-authored. No code. Test: example topology builds (preset test).
Verify: typecheck + test. Commit: docs: add session memory preset architecture
```

### T17 — Human Review Queue kind ◆

```text
Task T17 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.1 HITL.
New kind reviewqueue in behaviour-ai.ts: worker-clone (pullsFromQueues,
blocks); reviewers via capacity x instances (preset 5); reviewSec surcharge
(hinted unmeasured); escalateAfterSec wake-timer rejection reusing
'acquire-timeout' (0=never default); decorateStats from source queue backlog.
Registry Messaging icon UserCheck (verify export); readout backlog primary.
Tests: 1 reviewer x 60s @0.05/s flags backlog grows; escalation fires at
deadline; crash loses nothing queued. Verify: vitest -t "review" + lint + typecheck + test + build.
Commit: feat: add human review queue component
```

### T18 — Fan-out detached primitive

```text
Task T18 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18 prerequisite.
Add fanoutDetached helper in behaviour-ai.ts (pubsub/transcoder pattern):
emit N detached copies (per-edge with own count knob shape), parent resolves
on own result; used-nowhere-yet is fine — T20/T21 consume it. One behaviour-
level unit scenario: fanout 3 to a worker-backed queue triples worker jobs
while parent latency ≈ own service. No engine edit.
Verify: vitest -t "fan-out" + typecheck + test.
Commit: feat: add fan-out detached emit helper for ai behaviours
```

### T19 — Orchestrator + Tool Executor aliases

```text
Task T19 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.15.
Registry entries orchestrator->service, tool-executor->worker
(OUR_TO_THEIRS), AI Infrastructure, icons Workflow/Cog reuse, learning text
only (workflows-before-autonomy, p^steps derived worked numbers, 32-hop
depth ceiling named). Registry test: both resolve, kinds correct.
Verify: typecheck + test. Commit: feat: add orchestrator and tool executor palette entries
```

### T20 — Query-rewrite + parent-child presets

```text
Task T20 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 first two
bullets. Example architectures using T18 fan-out (rewrite Inference -> M
queries -> Retriever) + parent-child (Ingestion config text 2048/512/128,
parents in Database). Learning text carries HyDE measured numbers
(44.5->61.3 nDCG@10 DL19), RAG-Fusion 1.77x labelled single-case n=10,
parent-child preference 0.525 honestly-even. Tests: examples build; fan-out
count knob multiplies retriever arrivals ≈M x. Verify: vitest -t "rewrite" + typecheck + test.
Commit: docs: add query rewrite and parent child presets
```

### T21 — Corrective RAG, Self-RAG mode, citation preset

```text
Task T21 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 bullets 3-4.
Inference config: selfRagMode select off|corrective with threshold/topK knobs
(measured config values hinted as config not results) — effect: modelled
branch surcharge only, labelled. Preset examples: evaluator service loop,
per-claim citation fan-out (T18) after Inference. Learning: CRAG measured
numbers + ALCE ~50% citation-support gap. Tests: selfRag on adds evaluator
surcharge; citation preset fan-out count = claims knob. Verify: vitest -t "corrective|citation" + typecheck + test.
Commit: feat: add self-rag mode to inference service
```

### T22 — Sandbox + web Tool presets

```text
Task T22 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 sandbox/web.
Presets on Tool Executor (serverless/worker): example architectures +
learning text with measured vendor caps/pricing (Anthropic 5GiB/1CPU/90s,
$0.05/cont-hr; web search $10/1k calls Dec-2026 snapshot). Preset config
values as example-node config only. Tests: examples build. Verify: typecheck + test.
Commit: docs: add sandbox and web tool presets
```

### T23 — Long-term memory preset

```text
Task T23 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 long-term.
Example: Inference + Embedding + Vector DB (namespace=user) + Database,
background Worker write-back wiring; learning text tiered-memory numbers
with authorship labels (Mem0 vendor-authored). No code. Test: example builds.
Verify: typecheck + test. Commit: docs: add long-term memory preset architecture
```

### T24 — Feedback + labelling presets

```text
Task T24 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.3 feedback/
labelling. Examples: pubsub->queue->worker->database feedback preset;
queue->Human Review Queue labelling preset (redundancyK in example config,
kappa display-only learning text). Tests: examples build; labelling backlog
visible on reviewqueue card stat. Verify: vitest -t "labelling|feedback" + typecheck + test.
Commit: docs: add feedback and labelling pipeline presets
```

### T25 — Evals deferred drift mode

```text
Task T25 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.2 drift.
Evals config mode inline|deferred; deferred = pass-through sampler (no
surcharge) intended for Queue->judge Worker wiring in example; driftScore
display stat from Evidently library-default constants labelled as such.
Test: deferred mode scoredRate==0 inline, sampler passes all; inline mode
unchanged from T3. Verify: vitest -t "drift" + typecheck + test.
Commit: feat: add deferred drift mode to evals
```

### T26 — Inference Phase B step scheduler ◆

```text
Task T26 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.4 Phase B.
Replace T6 single-duration with ext step scheduler: wakeAfter(t_step) loop,
chunked prefill cap (chunkedPrefillTokens, 0=whole), decode token/step/seq,
TTFT booked at first token, KV reserve grows tokens-so-far (release at
finish), admit from FIFO on free slot/KV. Keep T6 config/stats/readout API;
Phase A path removed (config stepScheduler select formula|steps, default
steps after tests pass — keep formula mode selectable for A/B in tests).
Tests: T6 acceptance numbers still hold ±10% in steps mode; chunked prefill
lowers decode-step interference (TPOT p50 with 1x32k prefill + decoders <=
un-chunked TPOT); KV cliff identical. Verify: vitest -t "inference" + lint + typecheck + test + build.
Commit: feat: add step scheduler to inference service
```

### T27 — TP fit + disaggregation phase

```text
Task T27 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.2 TP + phase.
Inference config gpusPerReplica (1|2|4|8; substrate gpuMemGiB 80/tier),
phase colocated|prefill|decode; decorateStats fitsOnGpus bool (health danger
when false per §16.19); decode admission adds transfer surcharge
kvBytes/interconnectGBs (hint assumption 100). Scenario example two nodes.
Tests: 70B fp16 weights 140GB fitsOnGpus false @1, true @2; phase transfer
surcharge ≈ kvBytes/GBs ±10%. Verify: vitest -t "tensor|phase" + typecheck + test.
Commit: feat: add tensor parallel fit and prefill decode phases
```

### T28 — Vision/STT/TTS sizing

```text
Task T28 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.2 vision/media.
Inference fields imageCount/Width/Height (visual tokens via Anthropic
ceil(w/28)*ceil(h/28) caps 1568/4784 hinted, added to promptTokens at admit),
audioSecPerReq + charsPerReq sizing modes with measured price hints in
inspector (STT $0.003-0.006/min batch $0.017 live; TTS $15/$30 per 1M chars;
rates unmeasured sliders). Tests: 1000x1000 => +1296 prompt tokens ±2%;
cost counters use media prices. Verify: vitest -t "vision|speech" + typecheck + test.
Commit: feat: add vision and speech sizing modes to inference
```

### T29 — KV Router alias

```text
Task T29 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.4 KV router.
Registry entry kv-router -> lb, AI Infrastructure, icon Waypoints reuse,
learning text only (hit worth ≈166ms 8B/4k, ≈1449ms 70B/4k derived; SGLang
6.4x measured baseline-dependent). Explicitly NO scorer code (blocked T32).
Test: registry resolves to lb. Verify: typecheck + test.
Commit: feat: add kv router palette entry
```

### T30 — Semantic Cache alias

```text
Task T30 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.16.
Registry entry semantic-cache -> cache, Caching, stage advanced (T1 field),
icon Gauge reuse, configSchema cache, learning warnings (near-duplicate !=
identical; GPTCache banner marketing). No behaviour change. Test: resolves
to cache, stage advanced. Verify: typecheck + test.
Commit: feat: add semantic cache palette entry
```

### T31 — Fine-tuning kind ◆

```text
Task T31 from docs/APPLIED_AI_EXECUTION_PLAN.md. Spec: §16.18.1 fine-tuning.
New kind finetune in behaviour-ai.ts: transcoder-pattern pull worker,
gpuSlots capacity, jobMs from tokens x epochs / tokPerSecPerGpu via
addServiceDelay, checkpoint detached emits (checkpointEveryFrac), costUsd
counter (pricePer1M default 0 hint OpenAI $3-25 measured historical),
inferencePremiumPct stat 50 hint 1.5x measured. Registry AI Infrastructure
GraduationCap stage advanced. Readout per spec. Tests: epochs x2 => jobMs x2
±10%; cost matches formula; checkpoints/job = 1/frac. Verify: vitest -t "finetune" + lint + typecheck + test + build.
Commit: feat: add fine-tuning pipeline component
```

### T32 — BLOCKED gates (do not implement without human sign-off)

```text
Task T32 is a GATE, not a build task. Check exit criteria and stop:
1) Shadow traffic: requires fan-out primitive (T18 done?) AND a design for
   discarded-response detached copy that cannot fail the real call.
2) KV-router scorer: requires inventoried engine patch proposal (BehaviourCtx
   scored-pick + residency map) approved in docs/DECISIONS.md.
3) GraphRAG-global: requires T18 + Evals (T3) + a written index-cost model.
If none are newly satisfied, make NO changes and report gate status per item.
If one is satisfied, implement only that one under a new task T32a/T32b/T32c
you draft from COMPONENTS.md §16.18.4, with its own tests, and inventory any
vendor patch in docs/SIMULATION.md. Commit only if code changed.
```

### T33 — Docs + inventory sweep ◆

```text
Task T33 from docs/APPLIED_AI_EXECUTION_PLAN.md. Final sweep:
- docs/SIMULATION.md: vendor-patch inventory complete (behaviour-ai.ts,
  apigateway patch T13, any T32 patch); stats fields per new kind listed.
- docs/DECISIONS.md: entries for behaviour-ai.ts, apigateway patch, stage field.
- docs/ROADMAP.md + README: shipped applied-AI components vs limitations
  (unmeasured list from COMPONENTS.md §16.17 verbatim).
- COMPONENTS.md §16: mark each subsection implemented (one line each, dated).
- Remove any spec text the shipped code contradicts (code wins).
Verify: pnpm lint && pnpm typecheck && pnpm test && pnpm build; dev server
canvas check desktop + narrow, both themes (report what could not be run).
Commit: docs: record applied ai inventory and shipped limitations
```

## 5. Phase gates (human checkpoints)

After T6, T11, T17, T26, T31 and T33: run the full suite + build, open the
canvas at fit and 100%+ zoom in both themes, and confirm the new cards'
primary readouts, meters, and glance tiers before continuing. These are
the six points where a wrong pattern compounds into every later task.
