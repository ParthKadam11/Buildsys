# Extended retrieval / agent / memory-adjacent components — beyond the core list

Scope: candidates **beyond** the already-specified core (Inference Service, Embedding Model, Vector DB, hybrid Retriever, Reranker, Ingestion Pipeline, AI Gateway, Guardrails, Evals, Observability, Orchestrator, Tool Executor, Prompt/KV Cache toggle, Semantic Cache). Territory: retrieval, agent-loop, and memory neighbours.

Method: primary sources only (papers, official vendor docs/pricing fetched Dec 2026). `websearch` returned HTTP 402 in this environment (same outage as prior notes), so canonical URLs were fetched directly; two arXiv IDs guessed from memory (LOCOMO, RAG-Fusion) resolved to unrelated papers and were **discarded**, then re-derived via the arXiv API (LOCOMO = 2402.17753, RAG-Fusion = 2402.03367). Vendor pricing/model pages in this environment are dated Dec 2026 snapshots — treat prices as snapshot-dated, never constants.

Number labels used everywhere below:

- **MEASURED(source, context)** — a number a paper/vendor doc actually reports, with its setup attached. Vendor-reported ≠ independently reproduced.
- **DERIVED(formula)** — arithmetic from cited inputs. Safe to encode as a sim formula, wrong to present as a benchmark.
- **UNMEASURED** — no reliable public figure found in this pass. Never encode a constant for these; use a learner-set scenario slider labelled "assumption".

Existing-kinds reference (ArchFlow today): registry kinds map to engine kinds in `src/lib/sim/topology.ts:12-46` (`OUR_TO_THEIRS`): `server→service`, `worker→worker`, `serverless→lambda`, `message-queue→queue`, `cache→cache`, `database→db`, `search-index→searchindex`, `graph-database→graphdb`, `vector-database→vectordb`, `pub-sub→pubsub`, `transcoder→transcoder` (the one existing fan-out-multiplier kind: `renditions` outputs per job, `src/vendor/breakscale/sim/types.ts:598-608`). Engine knobs a preset can reuse without new code: vectordb `queryCostMs = serviceMs × log2(2+indexSizeK)/(1−recallTarget)` and graphdb `traversalCostMs = serviceMs × 3^(depth−1)` are **ArchFlow modelling choices** (types.ts:373-400), not external measurements. Edge `weight` in the current engine is a *share* of traffic taking an edge, **not** a fan-out multiplier — every fan-out candidate below depends on either `pubsub`/`transcoder`-style multiplication or a new fan-out edge semantic. That is the single most load-bearing implementation prerequisite in this note.

## Verdict summary

| # | Candidate | Verdict | Mapping / where it lives | Learning stage |
|---|---|---|---|---|
| 1 | Query rewriting / expansion incl. HyDE | **Alias/composition** (preset wiring) | Inference Service → fan-out M → Retriever (vectordb/searchindex), RRF/rerank fusion | Advanced retrieval, after hybrid Retriever + Reranker |
| 2 | Parent-child (hierarchical) chunk retrieval | **Alias/composition** (Ingestion + index config) | Leaf children in vectordb, parents in db/docstore; merge-on-retrieve | Ingestion stage, after flat chunking |
| 3 | GraphRAG / knowledge-graph retriever | **Split:** local KG retriever = alias; **GraphRAG global = own component, deferred** | Local: `graphdb`+`vectordb`. Global: new map-reduce fan-out kind, advanced module only | Late retrieval capstone, after parent-child + Evals |
| 4 | Corrective / Self-RAG verifier loop | **Alias/composition** (Orchestrator pattern) | Evaluator = small `service`; branches = Orchestrator routing; Self-RAG = Inference mode | Late agents, after workflows + Evals |
| 5 | Citation grounding checker | **Alias/composition** (Guardrails/Evals preset) | Per-claim fan-out to an NLI/evaluator `service` after Inference | With Guardrails/Evals, after first RAG app |
| 6 | Conversation/session memory store | **Alias/composition** (preset) | `database`/`cache` namespaced by thread_id, TTL + compaction knob | Early-mid, right after first chat app |
| 7 | Long-term user memory | **Alias/composition** (advanced preset) | `vectordb`+`database` namespace=user, write via background `worker` | Late agents, after session memory |
| 8 | Human-in-the-loop review queue | **Own canvas component (advanced)** | New kind: human pool, blocking checkpoint wait, resume edge | Late agents/production, after Guardrails + Tool Executor |
| 9 | Code-execution sandbox tool | **Alias/composition** (Tool Executor preset) | `serverless` (cold-start/container) or `worker`, hard CPU/mem/time caps | Tool-use stage |
| 10 | Web search / fetch tool | **Alias/composition** (Tool Executor presets) | External `service` slot: Search (per-call) and Fetch (per-token) | Tool-use stage; again inside CRAG (late) |
| 11 | Structured-output validator (JSON Schema) | **Toggle on Inference Service** (+ optional validate-retry preset); not own block | Constrained decoding inside Inference; post-hoc = `service` + retry loop | Early-mid, with first tool-calling app |
| 12 | Speech-to-text | **Alias** (Inference preset, deferred module) | `service` with duration-scaled service time; streaming → `websocket` shape | Late modality module |
| 13 | Text-to-speech | **Alias** (Inference preset, deferred module) | `service` with character-scaled service time | Late modality module |
| 14 | Vision / multimodal model | **Alias** (Inference toggle/preset, deferred module) | `service` with vendor visual-token sizing formula | Late modality module |

No candidate gets an outright reject. Two get explicit deferrals: GraphRAG-global (own kind, but only after fan-out edges + evals exist) and the three modality presets (implement as Inference modes in a late module, not day-one blocks). HITL is the only unconditional "own component" — its resource (humans, indefinite blocking waits) cannot be honestly modelled as a machine worker preset.

---

## 1. Query rewriting / query expansion (incl. HyDE)

### Verdict
**Alias/composition — a preset wiring, not a new block.** Rewriting is one extra Inference Service call (or M parallel calls) placed before the existing Retriever. A dedicated block would hide the load-bearing fact: it *spends Inference slots to buy retrieval quality*, and multiplies downstream vectordb/searchindex queries by the fan-out factor. Encode as: `Inference (rewrite/HyDE mode) → fan-out M → Retriever ×M → fusion (RRF) → Reranker`.

Three sub-variants share this wiring; do not build three blocks:
- **Rewrite:** 1 call, prompt asks for a search-ready query (e.g. keyword form for web search in CRAG, §4 below).
- **Multi-query expansion:** 1 call generates M queries; each retrieves; RRF fuses. (RAG-Fusion, Rackauckas 2024.)
- **HyDE:** 1 call generates a hypothetical *document* (a paragraph answering the query); the Embedding Model embeds the hypothetical doc (document–document similarity, bottleneck filters hallucinated detail) and that vector searches the corpus. Optional averaging over N sampled hypothetical docs (paper Eq. 6: mean of N embeddings; Eq. 8 optionally includes the query embedding). Gao et al., arXiv:2212.10496.

### Behaviour mechanics for simulation
- **Serial slot cost first:** a blocking Inference slot is held for rewrite generation (`prompt_tokens`, `output_tokens` = hypothetical-doc length for HyDE — a paragraph, not a sentence). TTFT of the whole turn grows by that call before retrieval even starts. This is the lesson a slider must show.
- **Fan-out:** 1 request → M retriever jobs. Vectordb/searchindex arrival rate multiplies by M (DERIVED: `λ_index = M × λ_requests`, plus 1 if the original query is also searched, HyDE Eq. 8 variant). Each is a normal slot job on the index kind; fusion (RRF) is negligible compute — model as a small fixed service time on the Retriever/Orchestrator, not a new queue.
- **Parallelism matters:** M queries and N HyDE samples are independent — model as parallel jobs contending for Inference/index slots, not M serial latencies. Amdahl-style: turn latency ≈ rewrite_latency + max(retrieval jobs) under low load, queue-dominated under load.
- **Failure mode to show:** generated queries drifting off-topic inject irrelevant candidates that fusion/rerank must then reject — quality knob `drift_rate` (UNMEASURED as a production constant; learner-set).

### Numbers
- **MEASURED (HyDE paper, Table 1; unsupervised Contriever encoder + InstructGPT text-davinci-003 generator, TREC DL19/20):** nDCG@10 Contriever 44.5 → HyDE **61.3** (DL19) and 42.1 → **57.9** (DL20); recall@1000 74.6 → **88.0** (DL19), 75.4 → **84.4** (DL20). DERIVED relative: +38% nDCG@10 DL19, +37% DL20. Comparable to fine-tuned ContrieverFT on DL19 (62.1), ~10% below it on DL20 — the paper's own framing. **Context warning:** 2022-era models; gains vs a modern fine-tuned embedder are UNMEASURED here.
- **MEASURED (HyDE paper, Table 4):** generator size matters — DL19 nDCG@10 with Flan-T5-11B 48.9, Cohere-52B 53.8, GPT-175B 61.3 (same Contriever encoder). Teaching knob: rewrite-model size trades cost/latency for retrieval gain.
- **MEASURED (CRAG ablation, PopQA, arXiv:2401.15884 Table 3):** removing search-query rewriting drops accuracy 54.9 → 51.7 (LLaMA2-hf-7b pipeline) and 59.8 → 56.2 (SelfRAG-LLaMA2-7b pipeline). Dataset-specific; encode the *shape* (rewrite off = worse web-correction), not the points.
- **MEASURED but single-case (RAG-Fusion paper, arXiv:2402.03367 Table 1):** one Infineon product-QA deployment, 10 back-to-back runs: mean wall time 34.62 s RAG-Fusion vs 19.52 s plain RAG = **1.77× longer**; manual eval found answers more accurate/comprehensive but some drifted off-topic when generated queries lacked relevance. Label in-product: "one deployment, n=10 runs" — do not teach 1.77× as a constant.
- **UNMEASURED:** production HyDE/rewrite p95 latency; optimal M per corpus; gain over 2026 fine-tuned embedders. No sourced ms figure — the sim must derive latency from the Inference Service model (tokens in/out), never hardcode.

### Learning value / placement
Advanced retrieval module, **after** hybrid Retriever + Reranker are solid. High value: it is the cheapest place to teach "the query side is a model behaviour, not a string" and slot multiplication by fan-out. Pair with the misconception correction: *more generated queries ≠ free recall* (cost per query is linear in M on every downstream index).

---

## 2. Parent-child (hierarchical) chunk retrieval

### Verdict
**Alias/composition — Ingestion Pipeline + Vector DB + docstore configuration, not a new block.** Small child chunks are embedded/indexed; large parent chunks are stored unembedded (db/object-storage); retrieval finds children, then merges children-with-same-parent above a threshold into the parent for the prompt. This is LlamaIndex `AutoMergingRetriever`/`HierarchicalNodeParser` and LangChain `ParentDocumentRetriever` mechanics. The canvas lesson lives in Ingestion knobs (child size, parent size, merge threshold) and one extra db fetch on the query path — no new slot economics.

### Behaviour mechanics
- **Ingestion fan-out (storage side):** 1 document → total nodes N_total, of which only leaves/children N_leaf are embedded. Vector storage scales with N_leaf; text storage scales with N_total. DERIVED amplification (example below): 1029/795 ≈ **1.29×** text nodes vs embedded leaves.
- **Query path:** vectordb job (child embedding, top-k) — same cost model as flat retrieval — **plus** parent fetch(es) from `database`: DERIVED count = number of distinct parents after merging, each an independent parallel db slot job. Prompt tokens then jump by parent size for merged groups: this is where context cost is bought back.
- **Merge rule:** if ≥ threshold fraction of a parent's children are retrieved, replace them with the parent (LlamaIndex rule). Model threshold as a config knob; below it, children pass through unchanged.
- **Failure mode:** threshold too low → prompt flooded with large parents (cost + lost-in-the-middle); too high → fragmented context. Both visible via prompt-token readout, no new component needed.

### Numbers
- **MEASURED (LlamaIndex AutoMergingRetriever docs, worked example on the Llama 2 paper):** default hierarchy 2048 / 512 / 128 tokens (coarse→fine); 1029 total nodes, **795 leaf nodes** indexed; `similarity_top_k=6` retrieval merged 4 children into their parent, returning **3** context nodes instead of 6. Vendor example, one document.
- **MEASURED (same docs, eval on 60 generated QA pairs from that paper, GPT-4 evaluators):** AutoMerging vs base retriever — correctness 4.267 vs 4.208, faithfulness 0.95 vs 0.95, relevancy 0.917 vs 0.917, semantic similarity 0.962 vs 0.961; pairwise preference for auto-merging **0.525** (roughly even). Honest framing: *not* a universal win in the vendor's own example — encode as "quality effect is corpus-dependent, measure it", not a fixed delta.
- **UNMEASURED:** production recall/latency delta vs flat chunking at scale; optimal child/parent sizes. The 2048/512/128 defaults are vendor defaults, labelled as such.

### Learning value / placement
Ingestion stage, immediately after flat chunking and before GraphRAG. Teaches the precision-vs-context tradeoff in its purest form (small chunks search precisely, large chunks answer completely) with storage arithmetic a learner can verify by hand.

---

## 3. GraphRAG / knowledge-graph retriever

### Verdict — split
- **Local KG retriever: alias.** Entity-seeded neighbourhood traversal is exactly the existing `graphdb` kind (traversal-depth cost knob already in the engine) plus a `vectordb` for entity linking. Microsoft's GraphRAG docs name this *Local Search* (and *DRIFT Search* = local + community context); *Basic Search* is plain vectordb. All three are compositions of existing kinds.
- **GraphRAG global search: own component, but deferred.** Global sensemaking is a different system: an offline LLM extraction pipeline builds a knowledge graph + hierarchical community summaries, and each online query **fans out to every community summary at the chosen hierarchy level** (map), then reduces. Neither the edge-weight share semantics nor `graphdb` traversal cost can express "1 query → C parallel Inference calls, C = 34…2142 depending on level". Precedent for a fan-out kind exists (`transcoder.renditions`). Build it only in the advanced module, after fan-out edges and Evals exist; until then teach it as a labelled composition diagram, not a placeable block.

### Behaviour mechanics
- **Offline (index-time) fan-out — the hidden cost:** per chunk, ≥1 LLM extraction call (entities/relationships/claims) over 600-token chunks; then 1 summarization call per community per hierarchy level. DERIVED lower bound on extraction calls = #chunks (1669 for the Podcast corpus below). This cost is amortized over all future queries — the sim must show indexing as a giant background job burst on Inference, not free.
- **Online global fan-out:** `map` step issues one partial-answer Inference call per context chunk of shuffled summaries (paper config: 8k-token context windows); each returns a helpfulness score 0–100, score-0 filtered; `reduce` sorts by score and fills one final context. DERIVED call count ≈ ceil(summary_tokens_at_level / 8192): Podcast C0 ≈ 4 calls, C3 ≈ 92 calls (from Table 2 token totals below; chunk-size parameterisation makes this approximate — label derived).
- **Level knob = cost/quality dial:** root level (C0) is ~28× cheaper in tokens than leaf level (C3) with a measured quality drop (below). This dial *is* the lesson.
- **Local search mechanics (alias path):** entity-link via vectordb → traverse graphdb to depth d → cost grows with depth (engine models ×3 per hop; external truth is workload-dependent — keep the engine's labelled modelling choice).

### Numbers
- **MEASURED (Edge et al., arXiv:2404.16130v2 §4–5; GPT-4 Turbo indexing, 8k context configs):** Podcast corpus ≈1M tokens = 1669×600-token chunks (100-token overlap) → graph of **8,564 nodes / 20,691 edges**; indexing elapsed **281 minutes** on the paper's VM against a 2M-TPM / 10k-RPM endpoint (elapsed time is config-bound, not inherent). News corpus ≈1.7M tokens → 15,754 nodes / 19,520 edges.
- **MEASURED (same paper, Table 2):** context tokens per global query by level — Podcast: C0 34 units / 26,657 tokens (**2.6%** of full-corpus text), C1 367 / 225,756 (22.2%), C2 969 / 565,720 (55.8%), C3 1310 / 746,100 (73.5%), raw-text map-reduce TS 100%. News: C0 55 / 39,770 (2.3%), C3 66.8%. DERIVED: C0 reads ~28× fewer tokens than C3 on Podcast (746100/26657 ≈ 28.0), and ~38× fewer than raw-text map-reduce (1,014,611/26,657 ≈ 38.1).
- **MEASURED (same paper §5.1, LLM-judge head-to-head, 125 questions/dataset ×5 replicates):** all global methods beat vector RAG on comprehensiveness (win rates 72–83% Podcast, 72–80% News, p<.001) and diversity (75–82% / 62–71%); C0 retained 72% comprehensiveness win rate at 2.6% of tokens. Claim-count validation (Exp. 2): 47,075 unique claims, ~31/answer.
- **UNMEASURED:** GraphRAG $/query at current prices (DERIVED only from token counts × a dated price snapshot — the paper publishes no dollar figure); latency p95 of a global query; quality on factoid (non-global) questions, where vector RAG is expected to win on directness (paper's own control criterion).

### Learning value / placement
Late retrieval capstone: after hybrid retrieval, reranking, parent-child, and Evals (learners need an eval lens before trusting LLM-judge win rates). Unique lessons no other block teaches: index-time vs query-time cost shifting, and "some questions are summarization, not retrieval". Defer the placeable block; teach the composition first.

---

## 4. Corrective / Self-RAG verifier loop

### Verdict
**Alias/composition — an Orchestrator pattern, not a block.** CRAG (Yan et al., arXiv:2401.15884) = lightweight retrieval evaluator `service` → 3-way branch (Correct / Incorrect / Ambiguous) → knowledge refinement and/or web search → Inference. Self-RAG (Asai et al., arXiv:2310.11511) folds the verifier *into* the generator via trained reflection tokens (Retrieve / IsRel / IsSup / IsUse) — in sim terms, an Inference Service mode with candidate-beam multiplier, still orchestrated. Canvas-wiring: Retriever → Evaluator(service) → Orchestrator branches → (refined context | Web Search tool | both) → Inference, with a loop counter capped by the Orchestrator.

### Behaviour mechanics
- **Evaluator slot cost scales with candidates:** CRAG scores each (query, document) pair individually (paper §4.2: generally 10 retrieved docs → 10 evaluator scorings, batchable into one service job of ~10× service time — DERIVED). Evaluator is a small model (T5-large, **0.77B** parameters, paper §4.2) vs a 7B critic in Self-RAG — size knob is the cost lesson.
- **Branch probabilities are the sim's core variables:** p_correct (≥1 doc above upper threshold), p_incorrect (all below lower threshold), p_ambiguous (rest) — CRAG's exact trigger rules (§4.3). Incorrect → discard + web search; Ambiguous → both sources. These probabilities are workload/config dependent: **UNMEASURED** as production constants; learner-set sliders with the evaluator-accuracy knob bounding them (false-accept sends bad context to the generator; false-reject wastes a web call).
- **Loop compounding:** each corrective iteration re-occupies evaluator + possibly Inference slots. With per-iteration continuation probability q and cap K, expected iterations = (1−q^K)/(1−q) (DERIVED geometric series). End-to-end success still compounds ~(p_step)^(steps) absent ground-truth checks — cross-reference the core-list compounding trap.
- **Self-RAG variant mechanics:** per segment, retrieve K passages, generator produces candidates per passage, segment-level beam search (paper default beam width **2**, retrieval threshold **0.2** for most tasks / 0 for ALCE, top-5 Contriever-MS MARCO docs) keeps top-B by critique-token weighted score. DERIVED processing fan-out = K candidate generations per segment, B kept. Model as Inference mode `self_reflective: beam=K×B` slot multiplier, not a separate verifier block. Requires a specially fine-tuned generator (7B/13B in the paper) — CRAG's plug-and-play contrast is itself a lesson (fine-tune vs bolt-on evaluator).

### Numbers
- **MEASURED (CRAG paper Table 4, PopQA):** retrieval-evaluator judgement accuracy **84.3%** (0.77B T5-based) vs ChatGPT 58.0%, ChatGPT-CoT 62.4%, few-shot 64.7%. Evaluator quality bounds the whole loop — encode `evaluator_accuracy` as a first-class knob.
- **MEASURED (CRAG Table 1, SelfRAG-LLaMA2-7b generator):** PopQA accuracy RAG 52.8 → CRAG **59.8**, Self-CRAG **61.8**; Biography FactScore 59.2 → 74.1 → **86.2**; PubHealth 39.0 → 75.6 (CRAG). Large but dataset-bound; LLaMA2-hf-7b generator shows the same direction with smaller deltas (PopQA 50.5 → 54.9). Self-RAG alone on the untuned LLaMA2-hf-7b collapses (PopQA 29.0) — the fine-tuning dependency made visible.
- **MEASURED with caveat (CRAG Table 6):** generation-phase-only overhead — predicted FLOPs/token RAG 26.5 vs CRAG 27.2 TFLOPs (DERIVED in-paper from Narayanan et al. formulas), average execution time per PopQA instance 0.363 s → 0.512 s (retrieval/data-processing **excluded**). Teach as "evaluator is cheap relative to generation *in this setup*", not a universal 1.4×.
- **MEASURED (Self-RAG paper):** reflection-token taxonomy (Table 1); inference config above (beam 2, threshold 0.2, top-5 docs); ablations show indiscriminate top-1 retrieval (conventional RAG) causes a large PopQA/ASQA drop vs adaptive retrieval — qualitative in text, table-bound in paper.
- **UNMEASURED:** production branch probabilities (p_correct/ambiguous/incorrect); evaluator latency on named hardware; loop-count distributions.

### Learning value / placement
Late agents module, after Orchestrator patterns + Evals. Core lesson: *verification is a purchasable commodity* — accuracy of the verifier caps the value of the loop, and every loop iteration spends slots. Also the cleanest place to teach "retrieve only when needed" (adaptive retrieval) against always-retrieve defaults.

---

## 5. Citation grounding checker (output verification)

### Verdict
**Alias/composition — a Guardrails/Evals preset with per-claim fan-out.** The checker is a post-Inference evaluator service that (a) splits output into claims/sentences, (b) checks each claim against its cited passages (NLI entailment in ALCE; statement-support scoring in RAGAS Faithfulness), and (c) gates: pass / block / regenerate / route-to-human. It reuses the core Guardrails + Evals slot economics; its only new mechanic is fan-out *per claim*, which belongs as a knob on the Guardrails preset (`claims_per_response`), not a new block.

### Behaviour mechanics
- **Fan-out inside one request:** S sentences/claims × C cited passages = up to S×C entailment jobs (DERIVED pair count; batching into one service job with service time ∝ pairs is the honest model). Checker latency therefore scales with answer length and citation density — a length knob learners can feel.
- **Gate outcomes multiply Inference load:** block→regenerate loop re-occupies the Inference slot (expected calls = 1/(1−p_block) DERIVED geometric, capped). Block-without-retry trades latency for abstention. Route-to-HITL connects to §8 with rate = p_fail × traffic (DERIVED staffing input).
- **Two checker flavours, different costs:** NLI model (ALCE uses TRUE, a T5-11B NLI model) = small-model slot; LLM-judge = full Inference slot per claim (expensive). Model flavour as template choice on the same preset.
- **Interaction trap (vendor-documented):** Anthropic citations and structured outputs are **incompatible** (API returns 400; citations interleave citation blocks with text, violating strict schema) — checker + structured-output toggles must conflict visibly in the UI (§11).

### Numbers
- **MEASURED (ALCE, Gao et al., arXiv:2305.14627):** on ELI5, even the best models (ChatGPT/GPT-4 baselines) lack complete citation support **~50%** of the time (abstract + intro). Citation recall = share of outputs fully supported by cited passages; citation precision = share of citations relevant; both via NLI (TRUE T5-11B) entailment over extracted sub-claims (§3.3). Post-hoc rerank-then-cite ("Rerank") consistently improved citation quality on ASQA/ELI5; closed-book + post-hoc citing kept correctness but citation quality was "much worse" — citations present ≠ citations supporting.
- **MEASURED vendor docs (Anthropic Citations, Dec 2026):** `cited_text` does **not** count toward output (or subsequent input) tokens; enabling citations slightly increases input tokens (system-prompt/chunking overhead, unquantified); documents chunked to sentences (plain text/PDF) or content blocks (custom). The checker in this flavour is partly *inside* the Inference Service (valid pointers guaranteed) — still not a support guarantee.
- **MEASURED definition (RAGAS Faithfulness docs):** score in [0,1] = fraction of response statements supported by retrieved context (statement-extraction + support judging). Offline-eval flavour of the same preset.
- **UNMEASURED:** checker p95 latency; production false-block rates; claim-splitter accuracy. ALCE's 50% is a 2023 GPT-4/ChatGPT-on-ELI5 result — encode the metric definitions, re-measure the rate per scenario.

### Learning value / placement
With Guardrails/Evals stage, immediately after a first RAG app works. High misconception value: "it has citations, therefore it's grounded" is directly falsified by ALCE. Also the natural feeder into HITL (§8) when p_fail > 0.

---

## 6. Conversation/session memory store (short-term)

### Verdict
**Alias/composition — a namespaced `database`/`cache` preset, not a new block.** Short-term memory is thread-scoped state: LangGraph manages it as agent state checkpointed per `thread_id`, read at the start of each step and updated on invoke/step completion. Anthropic's memory tool is the file-shaped version (client-side `/memories` directory, model requests view/create/str_replace/insert/delete/rename, app executes). Both map to existing kinds with a namespace key; the teachable knobs are TTL/eviction and compaction policy, not a new slot type.

### Behaviour mechanics
- **Read+write on the hot path:** every turn = 1 store read (before Inference, serial — adds store latency to TTFT) + 1 store append (after generation; can be async fire-and-forget via `worker`). Model as db/cache jobs bracketing the Inference slot.
- **Token growth is the economics:** DERIVED prompt tokens at turn t ≈ system + Σ_{i<t} message_tokens_i — O(t) growth, so per-turn Inference input cost and prefill time grow linearly until compaction/truncation. Knobs: `keep_recent_turns`, `summarize_older` (compaction converts history to a fixed-size summary: cost O(1) + periodic summarizer Inference job on a `worker`), `max_context_tokens` hard gate.
- **Isolation failure mode:** thread_id collision/ leak = cross-user context bleed. Sim knob: shared vs per-thread store capacity (hot thread evicts others in a sized cache — existing cache kind already models keyed eviction).
- **Checkpoint/resume cost:** restoring a thread = 1 read of full state; state size grows with turns (DERIVED), so resume latency grows too — visible in the O(t) readout.

### Numbers
- **MEASURED (MemGPT paper, arXiv:2310.08560 Table 1, collected Jan 2024):** with ~1k-token preprompt and ~50 tokens/message (paper's stated assumptions — the message counts are DERIVED in-source): 4k window ≈ 60 messages, 8k ≈ 140, 32k ≈ 600, 128k ≈ 2600, 200k ≈ 4000. Use as a "history fills windows fast" gauge, with the assumptions attached.
- **MEASURED (LOCOMO, arXiv:2402.17753):** benchmark conversations average **300 turns / ~9K tokens** (Table 1: 304.9 turns, 9,209.2 tokens avg, up to 35 sessions, 50 dialogues) — i.e. one long conversation already exceeds small-context windows, motivating the store.
- **MEASURED vendor limits (Anthropic Memory Tool docs, Dec 2026):** `view` truncates text files longer than **16,000 characters** (page through with ranges); files >999,999 lines error; path traversal outside `/memories` must be rejected by the handler (security mechanic worth one inspector line).
- **UNMEASURED:** store read/write latency at scale; compaction quality loss per token saved. No sourced ms — derive from the db/cache kind's serviceMs.

### Learning value / placement
Early-mid: right after the first chat/RAG app, before long-term memory. Teaches statefulness, why "stateless LLM + stateful store" is the production shape, and the O(t) context bill that compaction exists to cap.

---

## 7. Long-term user memory

### Verdict
**Alias/composition (advanced preset) — `vectordb` + `database` namespaced by user, written by a background `worker`.** Cross-session, user-scoped facts (semantic), past episodes (episodic), and self-instructions (procedural) per LangGraph's memory taxonomy (after CoALA); storage is JSON documents under (user_id, context) namespaces with semantic search. No new slot type: reads are vectordb jobs injected into the prompt; writes are async extraction jobs. Contrast with §6 is *scope + write path*, modelled as preset configuration (namespace, write_strategy hot-path vs background), which is exactly how LangGraph frames it.

### Behaviour mechanics
- **Write path (the interesting half):** turn completes → `worker` job: extract candidate facts (optionally 1 small Inference call) → embed → upsert/update/delete in vectordb+db. Hot-path writes add latency to the turn and couple memory quality to the reply; background writes remove turn latency but memories lag (LangGraph docs' explicit tradeoff). Sim knob: `write_strategy ∈ {hot, background}`, `extract_every_n_turns`.
- **Read path:** per turn, vectordb search over the user namespace (top-k) → prompt injection. Cost = 1 index job + k×memory_tokens prompt growth (DERIVED). Namespace partitioning = the shard lesson applied to memory (per-user indexes, hot-user skew).
- **Update semantics are failure-prone by design:** profile style (single JSON doc, rewritten each time — overwrite/contradiction risk grows with size) vs collection style (append small docs — higher recall, harder dedup/delete). Model `memory_style` knob; stale/contradictory memories = quality decay knob (UNMEASURED rate).
- **Privacy mechanics:** per-user deletion = namespace wipe (fast if namespaced, painful if global index) — a one-line inspector lesson, no new kind.

### Numbers
- **MEASURED (Mem0, arXiv:2504.19413 — vendor-authored, LOCOMO subset: 10 conversations, ~600 dialogues, ~26,000 tokens avg per conversation, §3.1):** Mem0 achieves **+26% relative** LLM-as-Judge score over OpenAI's memory baseline; graph variant **~+2%** over base Mem0; **91% lower p95 latency** and **>90% token-cost saving** vs full-context; absolute p95 ≈ **1.44 s** (Mem0) / 2.6 s (graph) vs ≈17 s full-context reading ~26k tokens per query (§4.3). Conflict-of-interest label required: Mem0 team evaluating Mem0; full-context still scored slightly higher on pure judge accuracy (~73%) — the tradeoff *is* the result.
- **MEASURED (MemGPT paper Table 2, Deep Memory Retrieval task — question about sessions 1–5 content):** accuracy GPT-3.5-Turbo 38.7% → MemGPT **66.9%**; GPT-4 32.1% → MemGPT **92.5%** (fixed-context baselines vs tiered-memory paging). 2023-era models/contexts — encode as directional evidence that retrieval-over-history beats truncation, not as current deltas.
- **MEASURED dataset scale (LOCOMO):** see §6 — 300-turn/9K-token conversations are the evaluation unit; Mem0's subset is longer (~26k tokens). Note the two papers use different LOCOMO slices; do not mix denominators.
- **UNMEASURED:** extraction precision/recall in production; contradiction/staleness rates; deletion-compliance latency. LangGraph docs give no latency numbers for stores — derive read cost from vectordb kind.

### Learning value / placement
Late agents module, after session memory (§6) + background workers + vectordb namespaces. Lessons: memory is a write-path design problem, forgetting is a feature (eviction/TTL), and personalization data is a privacy liability. Pairs naturally with HITL (§8) for memory-approval flows.

---

## 8. Human-in-the-loop review queue

### Verdict
**Own canvas component (advanced).** The resource is people: service times in seconds-to-hours, capacity = reviewer count that does not autoscale like instances, waits are *indefinite* (LangGraph interrupts: "waits indefinitely until you resume"), and the blocked request holds **no compute slot** — state is checkpointed and the node *re-runs from its start* on resume. Modelling humans as a `worker` preset would falsify all three properties and hide the staffing arithmetic, which is the main lesson. New kind: queue with human-pool capacity, priority by risk/age, timeout-escalate, and a resume edge back to the interrupted node.

### Behaviour mechanics
- **Blocking ≠ queueing-for-a-slot:** a request entering review releases its Inference/tool slots, persists checkpoint state, and waits. Sim state per item: `entered_at`, `priority`, `checkpoint_size`. On resume, the interrupted node's pre-interrupt work replays (LangGraph rule) — side effects before the interrupt must be idempotent or they duplicate; model a `replay_cost` knob and teach "put side effects after the interrupt".
- **Multiple parallel interrupts** (fan-out branches each pausing) resume by interrupt-ID mapping (LangGraph docs) — model item IDs, not a single FIFO gate.
- **Staffing law (the load-bearing formula):** DERIVED Little's-law staffing `reviewers_needed ≥ λ_review × E[review_time]`, λ_review = traffic × p_flag (from Guardrails/checker §5). Worked *illustration only* (hypothetical inputs, not measurements): 100 req/s × 1% flagged = 1 review/s; at 60 s/review → ≥60 reviewers. Queue age explodes non-linearly as utilisation →1 (standard queueing; the sim's queue vessel shows it).
- **Timeouts/escalation:** items exceeding SLA age → auto-approve / auto-reject / escalate-to-senior pool (model as priority boost or second HITL node). Abandonment = lost requests at queueLimit.
- **Reviewer error is a knob, not a constant:** reviewer accuracy/agreement UNMEASURED in fetched sources — learner-set slider, labelled assumption.

### Numbers
- **MEASURED mechanics (LangGraph Interrupts/HITL docs, Dec 2026):** execution suspends at `interrupt()`, state saved by checkpointer, waits indefinitely, resume via `Command(resume=...)` with the same `thread_id`; node restarts from the beginning on resume; pre-interrupt side effects re-run (idempotency requirement); parallel interrupts resume via ID→value map.
- **MEASURED feeder rate (prior core notes, Meta Llama Guard 3 card):** response-classification false-positive rate **0.040** (English, internal MLCommons test), tool-use categories 0.125–0.174. DERIVED queue input if all flags are reviewed: λ_review ≈ 0.04 × traffic (responses) — the staffing formula's p_flag input, with "internal vendor test" attached.
- **UNMEASURED:** human review-time distributions, per-domain reviewer accuracy, queue-age SLA attainment in production LLM systems. **No sourced review-time constant exists in this pass — encode review_time as an explicit learner assumption slider (seconds–hours), never a baked default presented as fact.** Anthropic's agent guidance (separate guardrail call, stopping conditions) is qualitative on this point.

### Learning value / placement
Late production module, after Guardrails (§5 checker), Evals, and Tool Executor (approval-before-irreversible-action is the canonical wiring: e.g. pause before `send_email`/payment/refund tool calls). Unique lesson: latency budget becomes *staffing* budget; risk-tiering (auto-approve low-risk, human-review high-risk) is a queue-design problem.

---

## 9. Code-execution sandbox tool

### Verdict
**Alias/composition — Tool Executor preset on `serverless`/`worker`, not a new block.** A sandbox is a tool backend with hard resource caps (CPU, RAM, wall-clock), cold-start/container-reuse semantics, and no-network isolation. The existing `serverless` kind already models cold starts, keep-warm, and concurrency ceilings — the preset differs only in caps and in returning stdout/stderr to the LLM loop. A dedicated block would duplicate `lambda` economics under a second name.

### Behaviour mechanics
- **Slot = container:** job occupies 1 container slot for execution duration; throughput ceiling = containers / E[exec_time] (DERIVED). Container reuse = warm pool (keep-warm knob); cold container = provisioning latency added to first job (serverless coldStartMs mapping).
- **Hard caps as failure modes:** timeout kill (job fails, stderr returned), memory kill, output-size cap. Failure returns to the LLM as tool output → retry loop (the model rewrites failing code and re-runs — OpenAI docs describe exactly this iterate-to-success loop). Loop iterations multiply sandbox + Inference slots; cap with max-tool-calls.
- **No-network isolation** is a security property to state in the inspector, and a mechanics constraint: jobs cannot fetch packages/data at runtime (Anthropic) — inputs must be uploaded as files beforehand (a `object-storage` edge in the wiring).
- **Two vendor shapes to contrast in presets:** Anthropic (in-request server tool, container reusable across requests, ~5 min checkpoint after inactivity, 30-day expiry) vs OpenAI (explicit/auto containers, 20-minute idle expiry). Same lesson, different constants — encode vendor snapshot in the preset label.

### Numbers
- **MEASURED vendor limits (Anthropic Code Execution docs, Dec 2026):** 5 GiB RAM, 5 GiB disk, 1 CPU, Python 3.11, Linux x86_64, **no internet**, 90-second wall-clock limit per REPL cell (programmatic tool calling), container checkpointed after ~5 min inactivity, expires 30 days after creation.
- **MEASURED vendor pricing (Anthropic Pricing, Dec 2026):** free when bundled with web search/fetch; otherwise billed by execution time, **5-minute minimum**, 1,550 free container-hours/month/org, then **$0.05/hour/container**. Files in request bill execution time even if the tool is never called (preload).
- **MEASURED vendor limits/pricing (OpenAI Code Interpreter guide + Pricing, Dec 2026):** container memory tiers 1/4/16/64 GB (default 1 GB); container expires if unused **20 minutes** (state lost); rate limit 100 RPM/org; pricing per 20-minute session per container: 1 GB **$0.03**, 4 GB **$0.12**, 16 GB **$0.48**, 64 GB **$1.92** (billed per minute, 5-minute minimum). DERIVED: 4 GB tier ≈ 4× the 1 GB price per session (linear in declared RAM in this snapshot).
- **UNMEASURED:** typical execution-time distribution; first-try code success rate in production; cold-start ms for hosted containers (vendor docs give expiry/checkpoint behaviour, not boot latency) — model cold start as the existing serverless knob, labelled assumption.

### Learning value / placement
Tool-use stage, immediately after Tool Executor basics. Teaches: untrusted generated code needs a blast radius (caps + isolation + timeouts), iteration loops spend slots, and "free with search" bundling changes effective cost — pricing-shape literacy.

---

## 10. Web search / fetch tool

### Verdict
**Alias/composition — two Tool Executor presets (Search, Fetch), not a new block.** Both are external tool backends behind the Tool Executor's slot/loop economics. They differ enough to warrant two presets (per-call vs per-token billing, different mechanics) but neither needs a new kind: Search = external `service` with per-call price + rate limit + fan-out count; Fetch = external `service` whose service time and token yield scale with page size.

### Behaviour mechanics
- **Model-triggered, probabilistic:** hosted tools decide when to search (current/changing/outside-training topics; Anthropic docs list triggers and note system-prompt steerability). In sim: route fraction `p_search` (learner knob) or Orchestrator rule; `tool_choice: required` variant = always.
- **Fan-out per turn:** 1 turn → up to `max_uses` searches (Anthropic: single-fact queries typically 1–3, comparative research 10+ — vendor guidance; failed searches count against the limit but are **not billed**). Each search returns result blocks loaded as **input tokens that persist into later turns** (Anthropic: results count as input tokens while searching and in later conversation turns) — context cost compounds across the conversation, a DERIVED O(turns × results) growth unless truncated.
- **Fetch scaling:** fetched page size → tokens (≈4 tokens/byte in Anthropic's examples below — DERIVED from their numbers); `max_content_tokens` truncates (hard gate knob). Fetch errors (URL not in prior context, robots/private-address blocks, >250-char URLs, content-type) return as tool errors the model must handle — model `error_rate` by source trust class.
- **Dynamic filtering (2026 vendor shape):** search/fetch results filtered *inside* a code-execution sandbox (§9) before entering context — reduces tokens, adds sandbox slot. Model as optional composition edge Search → Sandbox(filter) → Inference.
- **Security mechanic:** fetched/searched content is untrusted input (prompt injection); URL-validation rules (fetch only URLs previously in context) are a documented mitigation — inspector line, plus domain allow/block lists (OpenAI: up to 100 allowed/blocked domains).

### Numbers
- **MEASURED vendor pricing (both vendors, Dec 2026 snapshots):** web search **$10 per 1,000 calls** + search-content tokens at model rates (OpenAI Pricing "Web search incl. images"; Anthropic Web Search tool page identical headline price). Legacy OpenAI preview (non-reasoning models): $25/1k calls with content tokens free. DERIVED per-turn search fee at 3 searches/turn ≈ $0.03 + content-token cost.
- **MEASURED vendor limits (Anthropic Web Fetch docs):** no extra charge beyond tokens; typical yields — average webpage 10 kB ≈ **2,500 tokens**, large docs page 100 kB ≈ **25,000 tokens**, research-paper PDF 500 kB ≈ **125,000 tokens**; URL max 250 characters; `max_content_tokens` approximate truncation.
- **MEASURED vendor limits (OpenAI Web Search guide):** web-search context window limited to **128k** tokens even on larger-context models; `max_tool_calls` shared across built-in tools per response; `search_context_size ∈ {low, medium, high}` (qualitative, no token guarantee — vendor says so explicitly).
- **MEASURED paper usage (CRAG §4.5):** web search is the correction path when retrieval is judged Incorrect/Ambiguous — the canonical composition Search←Evaluator (§4). Google Search API used in the paper; no latency/$ reported.
- **UNMEASURED:** search/fetch latency p95; result relevance/quality distributions; injection success rates.

### Learning value / placement
Tool-use stage (with §9). Lessons: freshness is bought per-call, fetched context compounds across turns, per-call pricing punishes fan-out (max_uses is a budget knob), and web content is untrusted input. Revisit in the CRAG lesson as the escape hatch when the private corpus fails.

---

## 11. Structured-output validator (JSON Schema)

### Verdict
**Toggle on Inference Service — not a canvas block.** Two distinct mechanisms share the name, and neither needs a node:
1. **Constrained decoding** (OpenAI Structured Outputs / Anthropic structured outputs): the Inference Service constrains generation to the schema by construction. Sim treatment: a toggle on Inference (`structured: strict`) that (wrongly, if modelled naively, hides…) — correctly modelled as: schema-violation probability → ~0 for supported schemas, + first-request schema-compile latency, − citation compatibility.
2. **Post-hoc validate-and-retry:** a cheap `service` validator checks parse+schema; failures loop back to Inference. Model as an optional preset wiring (Inference → Validator(service) → retry edge with cap), reusing loop mechanics from §4. Expected calls DERIVED geometric: E[calls] = 1/(1−p_invalid), capped.

### Behaviour mechanics
- Constrained mode: no extra slot; cost moves *inside* Inference (grammar-constrained decode — vendor docs publish no ms delta: UNMEASURED). First use of a schema pays compile latency; repeats with the same schema do not (OpenAI docs). Anthropic caches the schema grammar up to 24 h since last use (structured-outputs feature metadata) — a cache-TTL knob exists but is vendor-internal; teach the shape, not the constant.
- Exceptions that survive strict mode (both vendors): **refusals** and **incomplete outputs** (max-token truncation) are not schema violations the constraint can prevent — sim must still route them as failures. Business-rule validation (ranges, cross-field rules) remains the app's job (OpenAI docs state this explicitly).
- Retry mode: validator service time ∝ output size (small; UNMEASURED ms — use serviceMs slider); retry re-occupies Inference slot with the error fed back. p_invalid is model/prompt dependent: UNMEASURED constant, learner knob with the retry-cap lesson.
- **Interaction:** strict structured output × citations = hard error on Anthropic (400) — encoding this conflict prevents a whole class of impossible student topologies (§5).

### Numbers
- **MEASURED vendor guarantees (docs, Dec 2026):** OpenAI — completed non-refusal output constrained to supplied JSON Schema; required fields/enums adhered to; JSON mode without schema guarantees valid JSON only (no adherence). Anthropic — "Always valid / Type safe / No retries needed for schema violations" via constrained decoding, over a *subset* of JSON Schema (unsupported constraints like `minimum` are stripped/transformed by SDKs). These are vendor guarantees for supported schemas, labelled as such — not independent benchmarks.
- **MEASURED vendor behaviour:** OpenAI — first request with a new schema has additional latency, subsequent same-schema requests do not (no ms published → UNMEASURED magnitude). Anthropic — schema cached up to 24 hours since last use.
- **UNMEASURED:** constrained-decoding latency/throughput delta vs unconstrained (no primary ms figure fetched); p_invalid for free-form JSON prompting by model; validator CPU cost. Do not encode a "% slower" constant.

### Learning value / placement
Early-mid, with the first tool-calling app (function strict-mode is the same machinery). Misconception corrections: schema-valid ≠ semantically correct; strict mode eliminates *format* retries, not *meaning* errors; and format guarantees are bought inside the model call, not bolted on after.

---

## 12. Speech-to-text (STT) block

### Verdict
**Alias — Inference Service preset in a deferred modality module, not a new block.** STT is a model endpoint whose slot economics are those of `service`, with service time and price scaling by *audio duration* instead of tokens. What it needs from the sim is a duration-scaled sizing formula on the Inference preset (and the `websocket` shape for live streams), not new queue semantics.

### Behaviour mechanics
- **Batch:** job service time ∝ audio minutes (real-time factor knob, UNMEASURED per-model in fetched docs — learner slider). Files >25 MB must be chunked into ≤25 MB pieces (OpenAI guide; avoid mid-sentence splits, accuracy warning in docs) → fan-out = ceil(bytes / 25 MB) DERIVED parallel/serial chunk jobs.
- **Streaming/realtime:** concurrent connections held for session duration — websocket-kind semantics (connection slots, Little's law from connectionMs), partial transcripts emitted incrementally. Model as preset over `websocket` wiring when live.
- **Pipeline position:** STT output is *text tokens* into the normal pipeline; its failure mode is transcript error propagating downstream (error-rate knob on words, UNMEASURED production WER by condition — docs/paper give training scale, not a deployable WER constant).

### Numbers
- **MEASURED vendor pricing (OpenAI Pricing, Dec 2026 snapshot):** Whisper **$0.006/min** estimated; gpt-4o-mini-transcribe **$0.003/min** ($1.25/$5.00 per 1M in/out tokens); gpt-transcribe **$0.0045/min**; gpt-4o-transcribe $0.006/min; live transcription (gpt-realtime-whisper / gpt-live-transcribe) **$0.017/min**. DERIVED: 1-hour meeting ≈ $0.18–$0.36 batch, ≈$1.02 live at these list rates.
- **MEASURED vendor limits (OpenAI Speech-to-Text guide):** files up to **25 MB**; formats flac/mp3/mp4/mpeg/mpga/m4a/ogg/wav/webm; longer audio → compress or split ≤25 MB.
- **MEASURED paper context (Whisper, arXiv:2212.04356 abstract):** trained on **680,000 hours** of multilingual/multitask supervision; zero-shot transfer competitive with supervised results on standard benchmarks (2022-era claim). No deployable WER constant quoted here — benchmark WERs are dataset/model-specific and were not fetched as sim constants.
- **UNMEASURED:** real-time factor / latency p95 by model; WER in production acoustic conditions.

### Learning value / placement
Late modality module (after text Inference + streaming/websocket basics). Lesson: media endpoints price by *duration*, chunking limits impose fan-out, and ASR errors are upstream data errors for everything downstream.

---

## 13. Text-to-speech (TTS) block

### Verdict
**Alias — Inference Service preset (output modality), deferred modality module.** Mirror of §12: a text-to-speech endpoint with character-scaled cost and streaming first-chunk behaviour. No new slot type.

### Behaviour mechanics
- **Batch:** service time ∝ input characters (DERIVED from per-character pricing shape); long text → split into request chunks (size caps are model/API-specific; the fetched 2026 guide text did not surface a character cap in extraction — treat cap as UNMEASURED/configured per preset, do not hardcode a stale 4096).
- **Streaming:** chunk-transfer encoding lets playback start before generation completes (OpenAI guide) — first-audio latency ≪ full-file latency; model as two-phase service (first-chunk + remainder), the audio analogue of TTFT/TPOT. Vendor guidance: wav/pcm fastest (avoid decode), opus for low-latency streaming, tts-1 lower latency than tts-1-hd (quality/latency tradeoff knob).
- **Pipeline symmetry:** LLM streams tokens → TTS consumes sentences incrementally (sentence-boundary chunking = natural fan-out unit); barge-in/interruption is a websocket-edge behaviour, not a TTS-block behaviour.

### Numbers
- **MEASURED vendor pricing (OpenAI Pricing, Dec 2026):** tts-1 **$15 / 1M characters**; tts-1-hd **$30 / 1M characters**; gpt-4o-mini-tts **$12 / 1M audio output tokens** + $0.60/1M text input tokens. DERIVED: a 5,000-character response ≈ $0.075 (tts-1) / $0.15 (tts-1-hd) at list.
- **MEASURED vendor guidance (docs):** 13 built-in voices (current guide); AI-voice disclosure required by usage policy (a compliance inspector line, worth encoding as text, not mechanics).
- **UNMEASURED:** speaking rate (words/sec → audio duration) in fetched docs — DERIVED duration needs a rate slider labelled assumption, never a baked constant presented as measured; TTS latency p95; quality deltas beyond vendor's "hd = higher quality, tts-1 = lower latency" ordering.

### Learning value / placement
Late modality module, taught paired with STT as one voice pipeline (STT → Inference → TTS) where end-to-end latency is the sum of three scaled services and interruption handling matters more than any single block's speed.

---

## 14. Vision / multimodal model block

### Verdict
**Alias — Inference Service toggle/preset (deferred modality module), not a new block.** Vision changes *input token accounting*, not queueing: same Inference slots, same streaming, but image inputs convert to visual tokens by vendor-specific formulas with resolution caps. The teachable content is a sizing formula + downscale knob on the existing Inference block. A separate "Vision Model" block would invite the misconception that images bypass the token budget.

### Behaviour mechanics
- **Token conversion first:** image → visual tokens by formula (§numbers) → these tokens occupy context and are billed as input tokens; prefill cost scales with visual-token count exactly like text (Inference model already handles it once tokens are counted).
- **Resolution is the cost knob:** downscaling before send caps tokens at the tier ceiling — model `image_resize` as a pre-processing config with a quality-risk note (small text legibility). Oversize handling differs (Anthropic downscales most images; computer-use screenshots error instead).
- **Fan-out by image count:** N images/request multiply visual tokens additively (DERIVED sum); multi-image requests hit stricter per-image dimension limits above 20 images (Anthropic) — a request-shape failure mode.
- **Serialization cost:** base64-in-payload resends full image bytes every turn (Anthropic warns payload/latency growth; Files-API file_id references avoid it) — model as payload-size effect on the client→Inference edge if edges ever carry size.

### Numbers
- **MEASURED vendor formula (Anthropic Vision docs, Dec 2026):** visual tokens = `⌈width/28⌉ × ⌈height/28⌉` (28×28 px patches), after downscaling to tier caps — Standard tier: max long edge **1,568 px**, max **1,568** visual tokens; High-resolution tier: **2,576 px**, max **4,784** tokens. Worked table (vendor): 1000×1000 → 1,296 tokens (both tiers); 1920×1080 → 1,560 standard vs 2,691 high-res; 3840×2160 → 1,560 vs 4,784.
- **MEASURED vendor formula (OpenAI Vision guide, Dec 2026):** tile-based on listed models — gpt-4o/gpt-4.1: **85 base + 170/tile** tokens; gpt-4o-mini: **2,833 + 5,667/tile**; gpt-5-class: 70 + 140/tile. Formulas differ by vendor *and* model — encode per-preset, never one universal "image = 765 tokens" constant.
- **MEASURED vendor limits (Anthropic):** up to 100 images/request (200k-context models) / 600 (others); max 8000×8000 px; 10 MB/image (Claude API); GIF = first frame only; cannot name people; counting/coordinate outputs approximate (vendor limitations list — encode as quality caveats, not numbers).
- **DERIVED cost examples (arithmetic on vendor tables):** Anthropic's own: 1000×1000 image = 1,296 tokens → at $1/1M input ≈ $1.30 per 1,000 images; at $4/1M ≈ $5.18 per 1,000; 4K high-res (4,784 tok) at $4/1M ≈ $19.14 per 1,000. Check: 4784×4/1e6×1000 = $19.14 ✓.
- **UNMEASURED:** vision-vs-text latency delta per model; accuracy by resolution/task (vendor gives guidance, not curves). Resolution→accuracy must be a learner slider labelled assumption.

### Learning value / placement
Late modality module, before/with STT+TTS (§12–13). Core lesson: *resolution is a budget dial* — the same semantic job can cost 1× or 3× (Anthropic: high-res ≈ up to ~3× visual tokens) depending on a resize decision made on the client.

---

## Cross-cutting sim prerequisites (load-bearing)

1. **Fan-out multiplier edges.** Candidates 1, 3, 5, 9-10, 12 need 1→N job multiplication with per-branch slot contention. Current edge `weight` splits share; `pubsub` and `transcoder.renditions` are the only multipliers. A general `fanout: M` edge (with optional cap) unlocks half this note; without it, presets must fake fan-out with parallel edges (misleading).
2. **Loop/cap primitive.** Candidates 4, 5, 9, 11 need bounded retry/regenerate loops with per-iteration slot re-occupation and a max-iterations stop (Anthropic agent guidance, core notes). Expected-iteration formulas are DERIVED geometric series — encode the formula, slider the probabilities.
3. **Blocking-wait state.** §8 (and §6 resume) need checkpointed requests that hold no slot. This is a new engine state, not a preset — the reason HITL is the one unconditional own-kind.
4. **Duration/size-scaled service.** §10 fetch, §12 STT, §13 TTS, §14 vision need service time ∝ payload size (bytes/minutes/chars/visual-tokens), i.e. job size as a first-class sim attribute alongside serviceMs draws.
5. **Branch probabilities everywhere.** Rewrite drift, CRAG branch, checker block, search trigger, invalid-JSON — all are learner-set probabilities whose *consequences* (slot load, cost, latency) the engine computes. No probability in this note is a measured production constant except where labelled with its paper/vendor context.

## Global gaps (do not encode as constants)

- Production latencies (p95) for: HyDE/rewrite calls, CRAG evaluator on named hardware, citation checkers, STT/TTS/vision deltas, hosted search/fetch. Vendor docs publish limits/prices, not latency percentiles, in every case fetched.
- Branch/trigger probabilities for CRAG actions, Self-RAG retrieval decisions, checker block rates, model search-triggering — all workload-specific; papers report accuracy on their benchmarks only.
- Human review times and reviewer accuracy world-wide (§8) — no primary source fetched; slider-only.
- GraphRAG dollar costs and query latencies — paper publishes elapsed indexing time (config-bound) and token counts; dollars are DERIVED-only from a dated price snapshot.
- All 2023–2024 paper deltas (HyDE vs Contriever, Self-RAG vs LLaMA2-chat, MemGPT vs GPT-4-32k) are era-bound; encode shapes/formulas, re-measure per scenario, and label model+year wherever a number reaches the canvas.

## Primary sources index

- Gao et al., HyDE, arXiv:2212.10496 (html Tables 1,2,4; Eqs. 6–8). https://arxiv.org/abs/2212.10496
- Rackauckas, RAG-Fusion, arXiv:2402.03367 (abstract; Table 1 timing). https://arxiv.org/abs/2402.03367
- Yan et al., CRAG, arXiv:2401.15884v3 (§4.2–4.5, §5.3–5.8, Tables 1,3,4,6). https://arxiv.org/abs/2401.15884
- Asai et al., Self-RAG, arXiv:2310.11511 (Table 1 reflection tokens; inference config). https://arxiv.org/abs/2310.11511
- Edge et al., GraphRAG, arXiv:2404.16130v2 (§3.1, §4.1, §5.1–5.2, Table 2); Microsoft GraphRAG docs (Global/Local/DRIFT/Basic search). https://microsoft.github.io/graphrag/
- LlamaIndex AutoMergingRetriever docs (hierarchy defaults, worked example, GPT-4 eval table). https://docs.llamaindex.ai/
- Gao et al., ALCE, arXiv:2305.14627v2 (abstract; §3.3 citation recall/precision; §5.1). https://arxiv.org/abs/2305.14627
- Anthropic Citations docs (cited_text token treatment; structured-output incompatibility). https://platform.claude.com/docs/en/build-with-claude/citations
- Ragas Faithfulness metric docs (0–1 statement-support definition). https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/
- LangGraph Memory docs (short- vs long-term, namespaces, hot-path vs background writes); LangGraph Interrupts/HITL docs (indefinite wait, checkpoint, node replay, parallel interrupt IDs). https://docs.langchain.com/
- Packer et al., MemGPT, arXiv:2310.08560 (Table 1 context/message counts; Table 2 DMR). https://arxiv.org/abs/2310.08560
- Chhikara et al., Mem0, arXiv:2504.19413 (abstract; §3.1 LOCOMO subset; §4.3 latency). https://arxiv.org/abs/2504.19413
- Maharana et al., LOCOMO, arXiv:2402.17753 (abstract; Table 1 statistics). https://arxiv.org/abs/2402.17753
- Anthropic Memory Tool, Code Execution Tool, Web Search Tool, Web Fetch Tool, Vision, Structured Outputs docs + Pricing page (limits, $0.05/container-hour, $10/1k searches, visual-token formula/tiers). https://platform.claude.com/docs/en/
- OpenAI Code Interpreter guide, Web Search guide, Structured Outputs guide, Function Calling guide, Speech-to-Text guide, Text-to-Speech guide, Images/Vision guide, Pricing page (container tiers/pricing/expiry, $10/1k search, 128k search context, schema latency behaviour, 25 MB STT limit, $/min transcription, $/char TTS, tile token counts). https://developers.openai.com/api/docs/
- Radford et al., Whisper, arXiv:2212.04356 (680k hours supervision, abstract). https://arxiv.org/abs/2212.04356
- ArchFlow internal: `src/lib/registry.ts`, `src/lib/sim/topology.ts` (kind map), `src/vendor/breakscale/sim/types.ts` (graphdb/vectordb/transcoder modelling choices).
