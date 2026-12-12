# RAG / Retrieval Stack and Adjacent Applied-AI Serving Components

Scope note: numbers below are as fetched Dec 2026 from primary vendor docs/benchmarks where possible. Every figure carries its model/hardware/corpus context. Items labelled **vendor claim**, **rule-of-thumb**, or **arithmetic** are not independent measurements. Several requested figures (embedding API p95 latency, ANN p95 at 100M vectors, cross-encoder ms/pair, semantic-cache production hit rates) could not be retrieved from reliable public sources in this pass — those are listed under Gaps per question rather than estimated.

## Embedding APIs and local embedding models: cost, dimensions, latency/throughput

### Takeaway
Hosted embeddings are extremely cheap per token (fractions of a cent to ~13 US cents per 1M tokens) and dimensions are the main cost driver downstream (storage/search), not the embedding call itself; no vendor in this pass published a reliable p95 latency or tokens/sec figure, so latency claims for canvas teaching should be labelled unmeasured.

### Cited Findings
- OpenAI `text-embedding-3-small` costs $0.02 per 1M tokens, `text-embedding-3-large` $0.13 per 1M, and `text-embedding-ada-002` $0.10 per 1M (input only) — [OpenAI API pricing](https://developers.openai.com/api/docs/pricing.md)
- OpenAI `text-embedding-3-small` defaults to 1536 dimensions and `text-embedding-3-large` to 3072 dimensions; both accept a `dimensions` parameter to shorten output, and a 256-dimension truncation of `text-embedding-3-large` still outperformed full-length 1536-dimension `text-embedding-ada-002` on MTEB per OpenAI — [OpenAI embeddings guide](https://platform.openai.com/docs/guides/embeddings)
- OpenAI reports MTEB scores of 62.3% (3-small), 64.6% (3-large), 61.0% (ada-002), with 8192-token max input for all three — [OpenAI embeddings guide](https://platform.openai.com/docs/guides/embeddings)
- OpenAI's "pages per dollar" at ~800 tokens/page: 62,500 pages/$ for 3-small, 9,615 pages/$ for 3-large — consistent with the per-1M-token prices above — [OpenAI embeddings guide](https://platform.openai.com/docs/guides/embeddings)
- Voyage `voyage-4-large`/`voyage-context-4`/`voyage-code-4` cost $0.12 per 1M tokens, `voyage-4` $0.06/M, `voyage-4-lite` $0.02/M, with the first 200M tokens free per account; older `voyage-3-large` was $0.18/M and `voyage-3.5-lite` $0.02/M — [Voyage pricing](https://docs.voyageai.com/docs/pricing)
- Voyage Batch API offers a 12-hour completion window at a 33% discount versus standard endpoints, with free-token credits not applying to batch usage — [Voyage pricing](https://docs.voyageai.com/docs/pricing)
- Pinecone integrated embedding (billed on the Pinecone invoice, Standard plan): `text-embedding-3-small` $0.02–0.022/M tokens, `text-embedding-3-large` $0.13–0.143/M, `multilingual-e5-large` $0.08/M, `llama-text-embed-v2` $0.16/M — [Pinecone pricing](https://www.pinecone.io/pricing/)
- Cohere Embed v3 models are 1024 dimensions (English and multilingual, 512-token context) or 384 dimensions (light variants); Embed v4 defaults to 1536 dimensions (options 256/512/1024/1536, 128k context) and Embed v5 defaults to 2048 (options 256–2048, 128k context) — [Cohere models overview](https://docs.cohere.com/docs/models)
- Local BGE models: `bge-large-en-v1.5` is 1024-dim/512-token with MTEB avg 64.23, `bge-base-en-v1.5` 768-dim avg 63.55, `bge-small-en-v1.5` 384-dim avg 62.17; `e5-large-v2` (1024-dim) scores 62.25 on the same table — [BAAI/bge-large-en-v1.5 model card](https://huggingface.co/BAAI/bge-large-en-v1.5)
- BGE model cards recommend fp16 (`use_fp16=True`) to speed up computation "with a slight performance degradation" but publish no tokens/sec — **vendor guidance, not a measurement** — [BAAI/bge-large-en-v1.5 model card](https://huggingface.co/BAAI/bge-large-en-v1.5)

### Inferences
- **Arithmetic (from cited prices):** embedding 100M tokens costs about $2 with `text-embedding-3-small`/`voyage-4-lite`, $6–13 with mid/large models. For a canvas, the embedding API line is usually a rounding error next to LLM generation; vector storage and search (dimension × count) dominate.
- **Rule-of-thumb for teaching:** halve dimensions ≈ halve raw vector memory, with a quality cost that must be measured on your corpus (OpenAI's 256-dim result above is a vendor benchmark, not a guarantee).

### Gaps
- No reliable published p95 latency or sustained tokens/sec for OpenAI/Voyage/Cohere embedding APIs was found (pricing/guide pages fetched contain none); do not teach a specific ms figure without measuring.
- No measured GPU throughput (docs/sec or tokens/sec on a named GPU) for local BGE/E5 was found in the fetched sources; the BGE card gives dimensions/quality only.
- Cohere's own Embed/Rerank pricing page (`cohere.com/pricing`) is JavaScript-rendered and returned no figures in this pass; use Pinecone/Azure marketplace listings as proxies and label them as such.

## Vector databases / ANN search: HNSW vs IVF, recall–latency, memory, sharding/replication

### Takeaway
HNSW dominates interactive search at 1M–10M-vector scale in benchmarks, with recall controlled by `ef` (query-time) and quality/memory controlled by `M` (graph degree); quantization is the main lever to cut memory 4–32×. Absolute p95 numbers are corpus/hardware-specific — ann-benchmarks shows recall-vs-QPS curves per dataset rather than a single transferable latency.

### Cited Findings
- ann-benchmarks evaluates algorithms including hnswlib, faiss-ivf, faiss-ivfpqfs, qdrant, weaviate, pgvector and DiskANN/Vamana, plotting **recall (fraction of true neighbours found, k=10 on listed datasets) against queries-per-second**, with index size and build time in the detail plots — [ann-benchmarks](https://ann-benchmarks.com/)
- HNSWlib defaults are `M=16`, `ef_construction=200`, `allow_replace_deleted=False`; the README states `ef` should always be > k, that higher `ef` gives better accuracy but slower search, and that `M` "strongly affects memory consumption (~M)" and gives "higher accuracy/run_time at fixed ef/efConstruction" — [hnswlib README](https://github.com/nmslib/hnswlib)
- Qdrant scalar quantization converts float32→uint8 (4× compression) with error "usually less than 1%" in Qdrant's experiments (dataset-dependent, vendor claim) — [Qdrant quantization](https://qdrant.tech/documentation/guides/quantization/)
- Qdrant binary quantization compresses 1 bit/dimension (32× vs float32) and claims "up to a 40x speedup compared to the original vectors" (vendor claim, high-dimensional centered distributions only) — [Qdrant quantization](https://qdrant.tech/documentation/guides/quantization/)
- Measured Qdrant binary-quantization recall (vendor sweep, DBpedia-entities 1M corpus): `text-embedding-3-large` 3072-dim achieved 0.9966 recall with 3× oversampling + rescoring; the same model at 1536-dim achieved 0.9826; `text-embedding-ada-002` 1536-dim achieved 0.98 recall@100 with 4× oversampling — [Qdrant quantization](https://qdrant.tech/documentation/guides/quantization/)
- Qdrant's smaller sweep (100K vectors sampled from DBpedia-1M, only 100 queries, limits 10–100, vendor-specified as indicative, not confidence intervals): binary-quantized accuracy overlap with exact search was 76–77% without rescoring vs 97–99% with rescoring at 3072-dim, and 53–55% vs 71–91% at 512-dim — [Qdrant quantization](https://qdrant.tech/documentation/guides/quantization/)
- Qdrant product quantization reaches up to 64× compression but "is slower than scalar quantization" (not SIMD-friendly) and is recommended for high-dimensional vectors only — [Qdrant quantization](https://qdrant.tech/documentation/guides/quantization/)
- Pinecone bills storage at $0.33/GB/mo (Standard) and charges reads per GB of namespace searched (1 read unit/GB, minimum 0.25) and writes per KB (1 write unit/KB, minimum 5/request): Standard list rates are $16–18 per 1M read units and $4–4.50 per 1M write units (varies by cloud/region) — [Pinecone pricing](https://www.pinecone.io/pricing/)
- Pinecone states splitting data into namespaces (e.g. one per tenant) keeps each search smaller and cheaper, and Dedicated Read Nodes replace per-read charges with a fixed hourly rate with "no noisy neighbors, no shared queues, no read rate limits" — [Pinecone pricing](https://www.pinecone.io/pricing/)
- Qdrant warns payload indexes cost memory/disk, recommends indexing only filter fields (ideally high-cardinality ones), and notes unindexed-field filtering degrades latency for other queries — [Qdrant indexing](https://qdrant.tech/documentation/manage-data/indexing/)

### Inferences
- **Arithmetic (raw vector memory, before graph/payload overhead):** float32 bytes = dimensions × 4. 1536-dim → 6,144 B/vector → ~61 GB per 10M vectors; 3072-dim → ~123 GB per 10M; 1024-dim → ~41 GB per 10M. Scalar quantization divides by 4, binary by 32. HNSW graph overhead scales roughly with `M` (per hnswlib above) on top of raw bytes — teach "raw bytes × (1 + graph factor)" and always measure index size on your corpus.
- **Teaching guidance (rule-of-thumb, not measured):** start HNSW at M=16, ef_construction=200 (library defaults); raise query `ef` until recall@10 plateaus on your data, then stop — ann-benchmarks curves characteristically show steep recall gains at low `ef` flattening well before exact search. For IVF, the equivalent knob is `nprobe` (cells scanned); neither source fetched gives a transferable default.
- Sharding rule-of-thumb supported by Pinecone's billing model: cost and per-query work scale with namespace size searched, so shard by tenant/filter boundary first, replicate/shard by size second.

### Gaps
- No text-extractable p95 latency at 1M/10M/100M vectors was retrieved: ann-benchmarks results are interactive plots/images, and Pinecone/Qdrant docs fetched publish pricing and knobs rather than p95 curves. Canvas numbers at 100M scale should be presented as "measure recall vs ef/nprobe on your corpus" rather than a fixed ms.
- IVF-specific recall/latency numbers (faiss-ivf appears in ann-benchmarks but its plots were not machine-readable in this pass) could not be quantified; HNSW-vs-IVF choice is therefore taught qualitatively (graph = higher memory, typically higher recall at low latency; IVF = lower memory, tune nprobe) — flag as general knowledge, not sourced here.
- Weaviate-specific HNSW/dynamic-filtering numbers were not retrieved in this pass.

## Rerankers (cross-encoders) and chunking/ingestion workers

### Takeaway
Reranking is a per-query cost that scales linearly with candidates × (query + document) tokens — it is priced and engineered by the token, not by the document — and the standard pattern is retrieve ~50–100 candidates, rerank, keep top 3–10 for the LLM. No reliable ms-per-pair figure was found; teach it as a measured budget item, not a constant.

### Cited Findings
- Cross-encoders "perform full-attention over the input pair, which is more accurate than embedding model (bi-encoder) but more time-consuming," and are used to re-rank top-k retrieved docs — [BAAI/bge-large-en-v1.5 model card](https://huggingface.co/BAAI/bge-large-en-v1.5)
- BGE's own worked example retrieves the top 100 documents with embeddings, then reranks to a final top-3 — **vendor example pattern (rule-of-thumb)** — [BAAI/bge-large-en-v1.5 model card](https://huggingface.co/BAAI/bge-large-en-v1.5)
- Cohere Rerank 5: `rerank-v5.0-pro` is ~2B parameters and `rerank-v5.0-fast` ~500M, both with 32,768-token combined query+document context per document; documents exceeding the combined limit are auto-chunked into multiple inferences — [Cohere Rerank docs](https://docs.cohere.com/docs/rerank-2)
- Voyage bills reranking on total processed tokens = (query tokens × number of documents) + sum of document tokens: `rerank-3` $0.05/1M tokens (estimated $0.0025/request at 100 docs × ~500 query+doc tokens), `rerank-3-lite` $0.02/1M (~$0.001/request) — [Voyage pricing](https://docs.voyageai.com/docs/pricing)
- Via Pinecone's integrated reranking (Standard/Enterprise): `bge-reranker-v2-m3` and `cohere-rerank-4-fast` are both $2 per 1,000 requests/rerank units — [Pinecone pricing](https://www.pinecone.io/pricing/)
- Pinecone Assistant ingestion (managed RAG pipeline) is billed at $0.0005 per ingestion unit ($0.001 multimodal) on Standard/Enterprise — [Pinecone pricing](https://www.pinecone.io/pricing/)

### Inferences
- **Arithmetic:** with Voyage's formula, reranking 100 candidates of ~500 tokens each costs ~$0.0025/query at `rerank-3` list price before network latency; doubling candidates or document length doubles it. The canvas lesson: reranker cost/latency is a knob tied to candidate count, not a fixed per-query fee (except where billed per request, e.g. Pinecone's $2/1k).
- Self-hosted cross-encoders (BGE reranker base/large) remove API fees but convert cost into GPU inference per pair; no sourced throughput figure — budget by timing your own top-k on your GPU.

### Gaps
- No measured cross-encoder latency (ms/query at top-50, GPU vs API) was found in fetched sources; Cohere/Voyage publish pricing and model sizes, not latency percentiles.
- No measured chunking/ingestion throughput (docs/sec) was found; Voyage's batch API (12h window, 33% discount) is the only throughput-adjacent ingestion figure sourced. Teach ingestion as "batch embedding API at ~$0.02–0.13/M tokens, bound by source parsing, not embedding" and label docs/sec as to-be-measured.

## Semantic caching and prompt/prefix KV caching

### Takeaway
Prefix (KV) caching is the production-proven lever — exact-prefix reuse at 0.05–0.5× input price with TTLs from 5 minutes to hours — while semantic caching trades a similarity threshold for hit rate and carries a real false-hit risk; the only concrete production hit rate found is ~70% token hit rate in one documented judge workload.

### Cited Findings
- Anthropic prompt caching: cache reads cost 0.1× base input price (newer models as low as 0.025–0.05× per footnotes), 5-minute writes cost 1.25× base input, 1-hour writes 2×; default TTL is 5 minutes (refreshed free on use), with a 1-hour TTL option; minimum cacheable prompt is 512–4,096 tokens depending on model — [Anthropic prompt caching](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching)
- Anthropic requires 100% identical prefix segments up to the breakpoint, placement order tools→system→messages, up to 4 breakpoints, and a 20-block lookback window for growing conversations — [Anthropic prompt caching](https://docs.anthropic.com/en/docs/build-with-claude/prompt-caching)
- OpenAI prompt caching is enabled by default, discounts cached input "up to 95%," requires exact prefix match, and caches live on individual machines (traffic above ~15 requests/minute per cache key can overflow routing — partition busy groups across keys at ~15 rpm each) — [OpenAI prompt caching](https://platform.openai.com/docs/guides/prompt-caching)
- OpenAI earlier-model retention: `in_memory` entries typically remain active 5–10 minutes of inactivity (up to 1 hour); `24h` extended retention is typically available ~30 minutes and up to 24 hours — [OpenAI prompt caching](https://platform.openai.com/docs/guides/prompt-caching)
- OpenAI documents one example deployment (single-turn LLM-as-judge with a fixed rubric prefix) reporting a **~70% token cache-hit rate**, explicitly caveated as workload-dependent — [OpenAI prompt caching](https://platform.openai.com/docs/guides/prompt-caching)
- vLLM automatic prefix caching reuses KV for the longest run of full cached blocks; it saves prefill compute only, "does not reduce the time of generating new tokens," and hit rate is measured as `vllm:prefix_cache_hits / vllm:prefix_cache_queries` (in tokens) — [vLLM automatic prefix caching](https://docs.vllm.ai/en/latest/features/automatic_prefix_caching.html)
- GPTCache (semantic cache) embeds queries, similarity-searches a vector store, and serves cached answers above a threshold; its README lists hit ratio, latency and recall as the metrics to tune, and warns "you may encounter false positives during cache hits and false negatives during cache misses" — [GPTCache README](https://github.com/zilliztech/gptcache)

### Inferences
- **Arithmetic (break-even, Anthropic 5-min pricing):** one write (1.25×) + one read (0.1×) = 1.35× the cost of processing the prefix once, vs 2× uncached — so a prefix reused just once already saves money; ten requests with nine reads cost 2.15× vs 10×. OpenAI's docs give the same shape of math for its 30-min/12h tiers. Teach: cache stable prefixes (system prompt, tools, few-shots, retrieved context placed early), never timestamps/per-user data before the breakpoint.
- Semantic caching's similarity threshold is its `ef`-equivalent: lower threshold → more hits, more false hits (wrong cached answer served). GPTCache's headline "10x cost / 100x speed" is a **marketing banner claim in its README, not a measurement** — do not teach it as a benchmark.

### Gaps
- No production semantic-cache hit-rate or false-hit-rate measurements (GPTCache/Redis) were retrieved; the GPTCache repo ships a benchmark script but the README fetched contains no numbers. Anthropic/OpenAI publish discounts/TTLs, not population-wide hit rates, beyond the single ~70% example above.
- vLLM/NVIDIA production prefix-cache hit rates for real chat traffic were not retrieved in this pass (docs give the measurement method, not results).

## Guardrails / moderation

### Takeaway
Hosted moderation is free and score-based (OpenAI), while self-hosted LLM guards like Llama Guard 3 trade a full extra LLM call for control — with measured false-positive rates of ~4% on English response classification but 13–17% on tool-use categories, which is the number that should appear on a canvas.

### Cited Findings
- OpenAI `omni-moderation-latest` is free to use, accepts text and images (images up to 20 MB), and returns per-category scores 0–1 plus a `flagged` boolean across 13 categories — [OpenAI moderation guide](https://platform.openai.com/docs/guides/moderation)
- With OpenAI inline moderation, scores for streamed output "arrive after the full generated output is available" and a refusal discussing harmful content can still be flagged — moderation scores are signals for your policy, not automatic blocks — [OpenAI moderation guide](https://platform.openai.com/docs/guides/moderation)
- OpenAI lists `omni-moderation-latest` at $0 (Free) in its pricing table — [OpenAI API pricing](https://developers.openai.com/api/docs/pricing.md)
- Llama Guard 3 is an 8B model fine-tuned from Llama-3.1-8B for input/response classification across 14 MLCommons hazard categories (S1–S13 plus S14 code-interpreter abuse), in 8 languages — [Llama Guard 3 model card](https://huggingface.co/meta-llama/Llama-Guard-3-8B)
- On Meta's internal English MLCommons test (response classification): Llama Guard 3 F1 0.939, AUPRC 0.985, **false-positive rate 0.040**, vs Llama Guard 2 FPR 0.081 and GPT-4 zero-shot FPR 0.152 (internal test set — vendor benchmark) — [Llama Guard 3 model card](https://huggingface.co/meta-llama/Llama-Guard-3-8B)
- On tool-use tests the same card reports much higher FPRs: search tool calls FPR 0.174 (F1 0.856) and code-interpreter abuse FPR 0.125 (F1 0.885) for Llama Guard 3 — [Llama Guard 3 model card](https://huggingface.co/meta-llama/Llama-Guard-3-8B)
- Llama Guard 3 INT8 quantization reduces checkpoint size by ~40% with F1/FPR nearly unchanged across prompt/response/tool tasks in Meta's table — [Llama Guard 3 model card](https://huggingface.co/meta-llama/Llama-Guard-3-8B)

### Inferences
- Because Llama Guard 3 *generates* a verdict as an LLM, a self-hosted guard adds roughly one extra (short-output) LLM inference per turn plus prefill of the guarded text; at 8B parameters that is a real GPU line item, unlike a hosted classifier call. No sourced ms figure — see Gaps.
- False-positive rate, not latency, is usually the binding constraint: at 4% FPR, 1 in 25 benign responses is flagged on the vendor's own test; tool-use categories are 3–4× worse. Canvas teaching point: budget a human-review queue proportional to FPR × traffic.

### Gaps
- No published latency (ms) for OpenAI's moderation endpoint or for self-hosted Llama Guard 3 on named hardware was found in fetched sources. Do not quote a guardrail latency number without local measurement.
- OpenAI does not publish moderation false-positive rates in the fetched docs; Llama Guard figures above are on Meta's internal test sets.

## LLM gateway routing/fallback, tool-use/agent loops, evaluation & observability overhead

### Takeaway
A well-provisioned gateway adds single-digit-ms p50 overhead (measured, mock backend) but degrades sharply past ~150 RPS/pod; agent loops multiply both latency and failure probability per step, which compounding arithmetic makes vivid even without a single "typical" step count.

### Cited Findings
- LiteLLM short-prompt benchmark (mock OpenAI backend, PostgreSQL, Redis disabled, 4 vCPU/8 GB per instance): with 4 instances, gateway overhead p50 2 ms / p95 8 ms / p99 13 ms at 1,170 RPS; with 2 instances overhead p95 rose to 29 ms at 1,036 RPS — [LiteLLM benchmarks](https://docs.litellm.ai/docs/benchmarks)
- LiteLLM high-throughput test (33 pods × 4 workers, in-process mock model, 50K/75K/100K-token prompts, 3,000 RPS for ~24 min): gateway latency p50 30.6 ms / p95 54.0 ms / p99 91.6 ms, client TTFT p50 31.7 ms — [LiteLLM benchmarks](https://docs.litellm.ai/docs/benchmarks)
- LiteLLM per-pod benchmark (v1.110.0, AWS c7a.2xlarge 8 vCPU/16 GiB, 4 workers, mock provider delaying 200 ms): plan ~100 combined RPS/pod; p99 gateway overhead 47 ms at 100 RPS, 91 ms at 150 RPS, 651 ms at 200 RPS — [LiteLLM benchmarks](https://docs.litellm.ai/docs/benchmarks)
- LiteLLM logging-callback test (mock backend): adding GCS or LangSmith logging callbacks left throughput essentially unchanged (~1,133 → 1,135–1,137 RPS, median latency 132–140 ms) — [LiteLLM benchmarks](https://docs.litellm.ai/docs/benchmarks)
- LiteLLM production guidance: start at 1 vCPU + 4 GiB per worker, batch spend writes to the DB every 60 s, and above ~1,000 RPS route spend writes through a Redis transaction buffer to avoid DB deadlocks; default routing is `simple-shuffle`, while usage-based routing "adds Redis lookups to the request path" — [LiteLLM production best practices](https://docs.litellm.ai/docs/proxy/prod)
- Anthropic's agent guidance: agents trade latency and cost for task performance, carry "the potential for compounding errors," need ground-truth feedback at each step, and should have stopping conditions such as a maximum iteration count — [Anthropic, Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- Pinecone Assistant bills evaluation separately on Standard/Enterprise: $8 per 1M evaluation input tokens and $15 per 1M evaluation output tokens (same rates as its regular input/output token meters) — [Pinecone pricing](https://www.pinecone.io/pricing/)

### Inferences
- **Compounding arithmetic (illustrative, not measured):** if each step succeeds independently with probability p, end-to-end success ≈ p^steps. At p=0.95: 10 steps → 0.60, 20 steps → 0.36. At p=0.99: 50 steps → 0.61. This is the quantitative version of Anthropic's "compounding errors" warning and is the right canvas formula; real systems beat it only via retries, verification steps, and ground-truth checks (which themselves cost latency).
- **Latency budgeting rule-of-thumb:** a RAG/agent turn is serial (embed → search → rerank → guard → LLM → guard → tool…), so p95s add; the gateway's measured 2–30 ms p50 overhead is small next to LLM generation, but its p99 blow-up past ~150 RPS/pod (47→651 ms) is the failure mode to teach.
- Evaluation/observability is not free: even where callbacks measured neutral in LiteLLM's mock test, managed eval token meters are billed at full token prices, and evaluator-optimizer loops (Anthropic pattern) by construction at least double LLM calls per task.

### Gaps
- No authoritative "typical steps per task" or measured per-step/tool-call latency share was found in fetched sources; Anthropic's post is qualitative. Present step counts as workload-specific and teach the p^steps model instead of a constant.
- LiteLLM gateway numbers are against **mock** model backends (documented above); with real providers, network/provider latency dominates and gateway overhead share shrinks, but retry/fallback storms can dominate tail latency — no sourced multi-provider fallback latency distribution was retrieved.
- No general "% overhead for observability" figure is supportable from fetched sources beyond the LiteLLM callback test and Pinecone's metered eval pricing above.
