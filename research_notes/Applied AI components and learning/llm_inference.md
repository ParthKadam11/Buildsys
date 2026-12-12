# LLM Inference Serving: Quantified Behavior for Teaching

Research method note: `websearch` was unavailable during this pass (HTTP 402), so sources were fetched directly (`webfetch`) from primary/vendor/paper URLs. Two arXiv IDs guessed from memory (Sarathi/speculative-decoding papers) resolved to unrelated papers and were discarded — see Gaps. Every number below carries its hardware + model + batch conditions where the source states them; numbers labelled **[derived]** are arithmetic from cited specs/tables, not measurements, and must be taught as roofline/rule-of-thumb estimates, not benchmarks.

## Typical TTFT and tokens/sec for 7B–70B models on A100/H100 at low vs high batch sizes

### Takeaway
There is no single "tokens/sec" for a model+GPU pair: single-user (batch=1) decode is memory-bandwidth-bound and comparatively slow per token, while aggregate throughput at large batch is 10–100× higher because weight reads are amortized across the batch — at the cost of higher per-request latency (TPOT/TTFT). Absolute measured points are sparse in primary sources retrieved; the defensible teaching approach is bandwidth/FLOP rooflines **[derived]** anchored to the few vendor measurements below.

### Cited Findings
- Measured, batch=1, per-user decode: Llama 3.3 70B, FP8, 1× NVIDIA H200, TensorRT-LLM 0.15.0, no speculative decoding = **51.14 output tok/s** (tok/s defined inclusive of TTFT: total generated tokens / total latency); measured 2024-12-11 — [NVIDIA Developer Blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/)
- Hardware ceilings that bound decode speed: H100 SXM = 80GB HBM3, **3.35 TB/s** bandwidth, FP16 Tensor Core 1,979 TFLOPS *with sparsity* (989.5 dense), FP8 3,958 TFLOPS *with sparsity* — [NVIDIA H100](https://www.nvidia.com/en-us/data-center/h100/); A100 80GB SXM = 80GB HBM2e, **2,039 GB/s**, FP16 312 TFLOPS dense / 624 sparse, INT8 624 TOPS dense / 1,248 sparse — [NVIDIA A100](https://www.nvidia.com/en-us/data-center/a100/)
- **[derived]** Batch=1 decode roofline: max tok/s ≈ memory_bandwidth ÷ weight_bytes (each decode step must stream all weights once; ignores KV reads and overheads, so real numbers land below this):
  - 8B FP16 (16GB weights): A100 ≈ 2039/16 ≈ **127 tok/s**; H100 ≈ 3350/16 ≈ **209 tok/s** — inputs: [NVIDIA A100](https://www.nvidia.com/en-us/data-center/a100/), [NVIDIA H100](https://www.nvidia.com/en-us/data-center/h100/), [HF Llama 3.1 memory table](https://huggingface.co/blog/llama31)
  - 8B INT8 (8GB): A100 ≈ 255 tok/s; H100 ≈ 419 tok/s. 8B INT4 (4GB): A100 ≈ 510 tok/s; H100 ≈ 838 tok/s **[derived]** — same sources as above
  - 70B FP8 (70GB, 1 GPU): H100 ≈ 3350/70 ≈ **48 tok/s** **[derived]** — consistent with the measured 51.14 tok/s on 1×H200 FP8 batch=1 above (H200 has higher bandwidth than H100, so this is order-of-magnitude agreement, not a contradiction)
  - 70B FP16 (140GB) does not fit one 80GB GPU: HF recommends Llama 3.1 70B FP16 on 4×A100, or AWQ/GPTQ-INT4 on 2×A100 — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
- Vendor aggregate-throughput claims (batch and prompt/output mix often unspecified in the announcement — treat as marketing ceilings, not per-user latency): TensorRT-LLM news list reports "24,000 tokens per second" for Meta Llama 3 (2024-05-07), "nearly 12,000 tok/sec on Llama2-13B" on H200 (2023-11-13), and ">40,000 tokens per second on B200" for Llama 4 (2025-04-05); none of these items states batch size in the README text retrieved — [TensorRT-LLM README](https://raw.githubusercontent.com/NVIDIA/TensorRT-LLM/main/README.md)
- NVIDIA states H100 NVL systems increase Llama 2 70B performance "up to 5x over NVIDIA A100 systems" — a *system* comparison (multi-GPU NVL vs A100 systems), not single-GPU peak — [NVIDIA H100](https://www.nvidia.com/en-us/data-center/h100/); TensorRT-LLM README separately claims "6.7x faster Llama-70B over A100" in a 2023-12-04 item about Falcon-180B on a single H200 — [TensorRT-LLM README](https://raw.githubusercontent.com/NVIDIA/TensorRT-LLM/main/README.md). Conflict explained: different GPU (H100 NVL system vs H200), different year/software, different baseline config.
- Llama 3.1 405B on 1 "node" with TensorRT-LLM: 400 tok/s aggregate, 37 tok/s per user (2024-07-23 news item; node GPU count/precision not stated in the README snippet) — [TensorRT-LLM README](https://raw.githubusercontent.com/NVIDIA/TensorRT-LLM/main/README.md)
- SemiAnalysis InferenceX (as reported in NVIDIA's H100 FAQ, April 2026): GPT-OSS-120B on H100 with vLLM ≈ **$0.09 per 1M tokens at 66 TPS/user**; on B200 with TensorRT-LLM ≈ $0.02 per 1M tokens at 55 TPS/user — [NVIDIA H100 FAQ](https://www.nvidia.com/en-us/data-center/h100/); benchmark program itself: [SemiAnalysis InferenceX](https://inferencex.semianalysis.com/)
- TTFT **[derived]** from prefill FLOPs ≈ 2 × params × prompt_tokens (dense matmuls; ignores attention quadratic term, see §5): on H100 FP16 dense (989.5 TFLOPS), 8B with 4k prompt ≈ 65.5 TFLOP ≈ 0.07s at 100% MFU, ≈0.17s at an assumed 40% MFU; 70B with 4k prompt ≈ 573 TFLOP ≈ 0.58s / 1.45s resp.; 8B with 32k prompt ≈ 524 TFLOP ≈ 1.33s at 40% MFU — inputs: [NVIDIA H100 specs](https://www.nvidia.com/en-us/data-center/h100/). These exclude queueing delay, which dominates TTFT under load (see §3, §7).

### Inferences
- Teach TTFT as: `queue_wait + prefill_time(prompt_tokens, model, precision, current_batch)` with prefill_time ≈ `2·N·S / (MFU × peak_FLOPS)`; teach TPOT at low batch as ≈ weight_bytes ÷ bandwidth (plus KV-read term at long context, §2/§5) and let batching divide the weight-streaming cost across users until the FLOPs roofline or KV-memory ceiling binds.
- Reasonable *simulation defaults* (labelled rule-of-thumb, **[derived]** from the rooflines above): 8B FP16 single-user TPOT ≈ 8–15ms/token on A100, ≈5–10ms on H100; 70B FP8 single-user TPOT ≈ 20ms/token class on H100/H200 (measured 51 tok/s ≈ 19.6ms/token incl. TTFT on 1×H200 FP8 — [NVIDIA blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/)). Do not present these as measured A100/H100 numbers.

### Gaps
- LMSYS Chatbot Arena serving-speed statistics and Artificial Analysis per-provider TTFT/TPS tables could not be retrieved this pass (search API returned HTTP 402; guessed LMSYS blog URLs 404'd). No absolute A100/H100 TTFT-vs-batch measured table for 7B/8B/70B was obtained from a primary source — the table above substitutes rooflines anchored to one measured batch=1 point and vendor aggregate claims. Report writer should not invent the missing LMSYS/AA numbers.

## KV cache bytes per token: formula and worked numbers

### Takeaway
KV-cache size grows linearly with total tokens resident (batch × sequence length) and is often the binding constraint on concurrency — larger than the weights at long context. The formula is exact arithmetic from the model config; GQA/MQA models (Llama 2 70B, Llama 3.x) shrink it 4–8× vs MHA (Llama 2 7B/13B).

### Cited Findings
- Formula **[derived, definitional]**: `bytes/token = 2 (K and V) × n_layers × n_kv_heads × head_dim × bytes_per_element`. HF states the KV cache "contains keys and values of all the tokens in the model's context such that they don't need to be recomputed when generating a new token" and warns it "becomes a significant factor" at long context — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31); cache mechanics: [HF Transformers KV-cache docs](https://huggingface.co/docs/transformers/main/en/kv_cache)
- Worked numbers, FP16 (2 bytes/elem) **[derived]** from configs stated/implied by sources:
  - Llama-2-7B (MHA: 32 layers, hidden 4096, 32 KV heads × 128 head_dim): 2×32×32×128×2 = **524,288 B/token = 0.5 MiB/token** → 2,048-token sequence ≈ 1.0 GiB; 128k context ≈ 64 GiB/sequence (exceeds most training-era context limits — shown to make the scaling visceral)
  - Llama-2-13B (40 layers, hidden 5120, 40 KV heads): **819,200 B/token ≈ 0.78 MiB/token**; ×2,048 tokens ≈ 1.68GB — matches vLLM's statement that KV cache "takes up to 1.7GB for a single sequence in LLaMA-13B" — [vLLM blog](https://blog.vllm.ai/2023/06/20/vllm.html)
  - Llama 3.1 8B (GQA: 32 layers, 8 KV heads): **131,072 B/token = 0.125 MiB/token** → HF table: 0.125GB @1k, 1.95GB @16k, 15.62GB @128k tokens (HF uses decimal-style rounding; formula gives 0.125/2.00/16.00 GiB) — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
  - Llama 3.1 70B / Llama-2-70B (GQA: 80 layers, 8 KV heads): **327,680 B/token = 0.3125 MiB/token** → HF table: 0.313GB @1k, 4.88GB @16k, 39.06GB @128k — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
- **Source conflict (flagged, not silently resolved):** HF's table gives Llama 3.1 405B KV cache as 0.984GB @1k / 123.05GB @128k, but the formula with its config (126 layers, 8 KV heads, head_dim 128) gives 516,096 B/token → 0.492 GiB @1k and 63 GiB @128k — i.e., HF's 405B row is ~2× the formula. Commenters on the HF post flag the same discrepancy ("405b at 128k should be in the ~66gb ballpark") — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31). Teach the formula value; note the table row is suspect (possibly computed at FP32 or with 16 KV heads).
- At max context the cache rivals the weights: HF notes for 8B "the cache uses as much memory as the weights when approaching the context length maximum" (15.62GB cache @128k vs 16GB FP16 weights) — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
- Inefficient allocation wastes 60–80% of KV memory in pre-PagedAttention systems; PagedAttention cuts waste to <4% (last-block only), enabling larger batches — [vLLM blog](https://blog.vllm.ai/2023/06/20/vllm.html); paper: vLLM improves throughput 2–4× at equal latency vs FasterTransformer/Orca, "more pronounced with longer sequences, larger models" — [PagedAttention paper](https://arxiv.org/abs/2309.06180)
- **[derived]** Concurrency ceiling example (60 GiB KV budget): 8B-GQA at 4k context/seq → 60GiB ÷ (131,072×4,096 B) ≈ **120 sequences**; at 32k → ≈15; at 128k → ≈3. 70B-GQA at 4k → ≈48 sequences. This is the single most important KV-cache teaching number: context length divides concurrency.
- KV cache can be quantized (int4/int8/FP8 backends in HF Transformers) to trade memory for speed; HF warns quantizing the cache "can harm latency if the context length is short and there is enough GPU memory" — [HF KV-cache docs](https://huggingface.co/docs/transformers/main/en/kv_cache)

### Inferences
- Simulation must reserve KV memory per active sequence as `tokens_so_far × bytes_per_token(model, kv_dtype)` and admit/schedule/defer requests when the pool is exhausted (waiting queue, or preemption in vLLM-style systems). Bytes/token belongs in the model-card layer, not hardcoded per component instance.

### Gaps
- None for the formula; head_dim/KV-head counts for Llama 2/3.1 were taken from the models' well-known configs as reflected in HF's tables — the 405B row conflict above is unresolved in the source itself.

## How batching changes per-request latency vs total throughput (the tradeoff curve)

### Takeaway
Batching is nearly free throughput at first (decode is bandwidth-bound, so extra batch members ride along on the same weight stream), then TPOT degrades roughly linearly once compute-bound, and TTFT suffers interference from other requests' prefills. Continuous (in-flight) batching — swapping finished sequences out mid-batch — is what makes this tradeoff usable in production.

### Cited Findings
- TensorRT-LLM "in-flight batching": finished requests are evicted from the batch and new requests join while older ones are still generating, interleaving context (prefill) and generation phases to raise utilization — [NVIDIA Developer Blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/)
- PagedAttention/vLLM vs naive HF serving: up to 24× throughput (LLaMA-13B on A100-40GB, ShareGPT-sampled lengths) and 2.2–3.5× vs TGI — [vLLM blog](https://blog.vllm.ai/2023/06/20/vllm.html). **Conflict to flag:** the SOSP paper reports a more conservative 2–4× vs FasterTransformer/Orca — [PagedAttention paper](https://arxiv.org/abs/2309.06180). The 24× figure is against *unbatched/naive* HF Transformers generation, not against a tuned serving system; teach students to ask "compared to what baseline?"
- Colocating prefill+decode in one batch "leads to strong prefill-decoding interferences" and forces a choice between TTFT and TPOT SLOs — [DistServe paper](https://arxiv.org/abs/2401.09670)
- Splitwise characterization: prompt computation is compute-intensive; token generation is memory-intensive and "underutilizes compute resources" even with state-of-the-art batching — [Splitwise paper](https://arxiv.org/abs/2311.18677)
- **[derived]** Tradeoff shape from rooflines: at batch B ≤ B* (bandwidth-bound regime), step time ≈ weight_bytes/BW ≈ constant, so aggregate tok/s ≈ B × (1/step_time) grows ~linearly while per-user TPOT stays flat; beyond B* (compute-bound), step time ≈ 2·N·B/(MFU·peak_FLOPS) grows linearly in B, aggregate tok/s saturates at peak_FLOPS/(2N), and per-user TPOT grows ~linearly in B. The knee B* is where the two bounds cross. KV-pool exhaustion (§2) can cap B below B*.

### Inferences
- Simulation model: per scheduler step (one forward pass), `step_time = max(bandwidth_term, compute_term) + attention_term(context)`; recompute when batch composition changes (continuous batching). Report both aggregate tok/s and per-request TTFT/TPOT; a component that only models "service time per request" without batch composition cannot reproduce the knee.

### Gaps
- No primary-source TTFT/TPOT-vs-batch-size curve (measured, A100 or H100, specified model) was retrieved this pass — the curve above is derived from the bandwidth/compute bounds whose inputs are cited. vLLM chunked-prefill documentation/blog URL guesses 404'd; quantified chunked-prefill latency gains are therefore not cited here (see §7 Gaps).

## Quantization: memory and speed factors FP16 → INT8/FP8 → INT4, quality caveats

### Takeaway
Memory scales exactly with bits (FP16→INT8/FP8 halves, →INT4 quarters, plus small scale/zero-point overhead). Speed gains follow only where the workload is bound by the resource quantization relieves: decode at low batch is bandwidth-bound so speedup ≈ byte reduction; compute-bound prefill gains only up to the tensor-core rate ratio (2× for FP8/INT8 on H100/A100); INT4 gains need dequantization kernels and shrink at high batch.

### Cited Findings
- Weight memory (checkpoint only, excludes runtime/KV): 8B = 16GB FP16 / 8GB FP8 / 4GB INT4; 70B = 140 / 70 / 35GB; 405B = 810 / 405 / 203GB — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31). Rule: `weight_GB ≈ params_B × bytes_per_param` (2 / 1 / 0.5), with INT4 group scales adding a few % overhead (203GB vs 202.5GB ideal for 405B in the same table).
- Fit consequences: Llama 3.1 70B FP16 recommended on 4×A100 vs AWQ/GPTQ INT4 on 2×A100; 405B FP8 on 8×H100 — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
- Quality caveat, FP8: Meta's official Llama 3.1 405B FP8 applied quantization "only to the major linear operators… (covering 75% of the inference FLOPs)" with "minimal accuracy degradation" — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31)
- Quality caveat, INT4: HF warns "lower precision (e.g., INT4) may result in some loss of accuracy but can significantly reduce memory requirements and increase inference speed" — [HF Llama 3.1 blog](https://huggingface.co/blog/llama31). (No perplexity deltas retrieved; AWQ/GPTQ-INT4 checkpoints with group size 128 are the reference points named in the same post.)
- Tensor-core rates that cap compute-bound gains: H100 FP8 = 2× FP16 (3,958 vs 1,979 TFLOPS, both *with sparsity*) — [NVIDIA H100](https://www.nvidia.com/en-us/data-center/h100/); A100 INT8 = 2× FP16 (624 vs 312 TOPS/TFLOPS dense) — [NVIDIA A100](https://www.nvidia.com/en-us/data-center/a100/)
- Worked quantization example, measured: Llama 3.3 70B FP8 on 1×H200 batch=1 = 51 tok/s without speculation (see §1) — FP8 is what makes 70B fit one 80GB-class GPU at all (70GB weights) — [NVIDIA blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/); memory from [HF table](https://huggingface.co/blog/llama31)
- KV-cache quantization is a separate knob from weight quantization, with its own latency warning at short context — [HF KV-cache docs](https://huggingface.co/docs/transformers/main/en/kv_cache)

### Inferences
- **[derived]** Teach speed factors as regime-dependent: batch=1 decode speedup FP16→INT8 ≈ 2×, →INT4 ≈ 4× (bandwidth-bound, until dequant overheads); large-batch prefill speedup FP16→FP8/INT8 ≈ ≤2× (tensor-core ratio), FP16→INT4 ≈ small-to-none without native INT4 tensor paths. Memory factors are exact (2×/4×) minus scale overhead — always safe to teach.

### Gaps
- No primary-source perplexity/quality deltas for INT4 vs FP16 on a named model were retrieved; "minimal degradation" (FP8, partial-layer) and "some loss" (INT4) are the strongest citable statements. GPTQ/AWQ paper abstracts could not be fetched (arXiv API/title guesses failed this pass).

## Prefill cost scaling with prompt tokens, decode cost per token, and context-length effects

### Takeaway
Prefill is compute-bound and processes all prompt tokens in parallel: cost ≈ 2·N·S FLOPs for the matmuls plus an O(S²·d) attention term that matters at long context. Decode generates one token per forward pass, streaming all weights (and, at long context, all KV) each step — so per-token cost is roughly constant in output length but grows with context already accumulated.

### Cited Findings
- Phase characterization: prompt computation is compute-intensive, token generation is memory-intensive — [Splitwise paper](https://arxiv.org/abs/2311.18677); the two phases have different TTFT vs TPOT latency emphases, motivating separate optimization — [DistServe paper](https://arxiv.org/abs/2401.09670)
- **[derived]** Matmul FLOPs: prefill ≈ `2 × params × prompt_tokens`; decode ≈ `2 × params` per token *per sequence in batch*, but the weight-streaming (bandwidth) cost is paid once per step for the whole batch (see §3). Attention adds ~`O(S²·d)` total in prefill and ~`O(S·d)` reads per decode token; with FlashAttention-style kernels the S² term is FLOPs/memory-traffic, not memory blowup — the quadratic *cost* claim is standard but no primary source quantifying the crossover context length was retrieved → treat crossover points as regime-dependent, not universal constants.
- **[derived]** Long-context decode penalty via KV reads: each decode step reads the full KV cache, `KV_bytes/token × current_context`. Llama 3.1 8B (131,072 B/token): at 128k context ≈ **17.2GB read per generated token** — comparable to the 16GB FP16 weights, i.e., decode step time roughly doubles vs short context on bandwidth grounds. 70B-GQA (327,680 B/token): at 128k ≈ **42.9GB/token** vs 70GB FP8 weights. Inputs: KV bytes/token from §2 [HF blog](https://huggingface.co/blog/llama31); bandwidth framing from [Splitwise](https://arxiv.org/abs/2311.18677)
- Context length also caps concurrency through the KV pool (§2 derived example: 8B-GQA falls from ~120 sequences at 4k to ~3 at 128k in a 60GiB pool) — derived from [HF KV table](https://huggingface.co/blog/llama31)
- Long-context serving needed dedicated kernels for speed: TensorRT-LLM "Multiblock Attention Boosts Throughput by More Than 3x for Long Sequence Lengths on NVIDIA HGX H200" (2024-11-21 news item; exact lengths/batch not in snippet) — [TensorRT-LLM README](https://raw.githubusercontent.com/NVIDIA/TensorRT-LLM/main/README.md)
- Cost implication: input tokens are processed by prefill (parallel, compute-bound, cheap per token at scale) while output tokens are generated serially by decode (bandwidth-bound) — which is why hosted APIs price output tokens above input tokens; see §6 Gaps for retrieved price points.

### Inferences
- Simulation service-time model per request: `TTFT ≈ queue + (2·N·S_in + attn(S_in)) / (MFU·peak)`; `per-token decode time ≈ max(weight_bytes/BW, 2·N·B_active/(MFU·peak)) + kv_bytes_per_token·S_current/BW`, all divided appropriately by batch sharing for the weight term. Chunked prefill (§7) slices the first term across steps.

### Gaps
- The exact context length at which the O(S²) attention term overtakes matmul FLOPs depends on hidden size/layers and kernel efficiency; no primary source with that crossover was retrieved. MFU values used above (40%) are stated assumptions, not measurements.

## Cost per 1M tokens: hosted vs self-hosted (rough current ranges)

### Takeaway
Only one citable, dated, hardware-specific cost point was retrieved (SemiAnalysis via NVIDIA, April 2026). General hosted-API price ranges could not be verified from primary sources this pass and are recorded as gaps rather than repeated from memory — the report writer must source them before teaching any range.

### Cited Findings
- Self-hosted efficiency frontier (SemiAnalysis InferenceX, April 2026, via NVIDIA FAQ): GPT-OSS-120B on H100/vLLM ≈ **$0.09 per 1M tokens at 66 TPS/user**; on B200/TensorRT-LLM ≈ **$0.02 per 1M tokens at 55 TPS/user** (~4.5× cheaper) — [NVIDIA H100 FAQ](https://www.nvidia.com/en-us/data-center/h100/)
- InferenceX is a reproducible public benchmark (GitHub Actions runs on real hardware, recipes committed) covering H100/H200/B200/GB200/GB300/TPU/Trainium — [SemiAnalysis InferenceX](https://inferencex.semianalysis.com/)
- **[derived]** Self-host cost formula for teaching: `$/1M tokens = (GPU $/hr × 1e6) / (3600 × achieved_tok/s)` where achieved_tok/s is *aggregate* throughput at the chosen batch/latency point — using §1's numbers makes clear why cost/token falls with batch (until the compute knee) and why "$/1M" without TPS/user and batch is meaningless.

### Inferences
- Teach students to demand three numbers with any $/1M claim: hardware, TPS/user (latency point), and input/output mix (prefill vs decode tokens are not interchangeable cost-wise, §5).

### Gaps
- Hosted API $/1M ranges (OpenAI/Anthropic/Gemini/open-weight providers) and Artificial Analysis price/output-speed tables: **not retrieved** — websearch was down (HTTP 402) and Artificial Analysis pages were not fetched this pass. Do not publish specific hosted price ranges from this note; re-source from provider pricing pages or Artificial Analysis before synthesis. Cloud GPU $/hr for A100/H100 rental also not retrieved from a primary source.

## What an "LLM inference service" simulation component should model (+ chunked prefill, speculative decoding, disaggregated serving)

### Takeaway
A faithful simulation needs: two service phases with different resource bounds (compute-bound prefill, bandwidth-bound decode), continuous batching with a KV-memory admission constraint, queueing when the KV pool or batch slots saturate, and optional knobs for chunked prefill, speculative decoding, quantization, and prefill/decode disaggregation — each changing a different term of the latency equations.

### Cited Findings
- **Chunked prefill (mechanism):** splitting a long prompt's prefill across scheduler steps so decode steps for other requests are not blocked behind one huge prefill; motivation is the prefill–decode interference documented by DistServe (colocated phases interfere and couple resource allocation) — [DistServe](https://arxiv.org/abs/2401.09670) and [Splitwise](https://arxiv.org/abs/2311.18677). NVIDIA Dynamo (production framework) ships Disaggregated Serving, KV-Aware Routing, and KV Cache Offloading as first-class features — [Dynamo docs index](https://docs.nvidia.com/dynamo/latest/llms.txt). **Gap:** the Sarathi/vLLM chunked-prefill papers and docs could not be fetched this pass (guessed arXiv IDs were unrelated papers; vLLM docs URL 404'd), so no quantified chunked-prefill gain (e.g., "x% lower TPOT at y% TTFT cost") is cited — model it qualitatively as capping prefill tokens per step.
- **Speculative decoding (measured, batch=1):** Llama 3.3 70B target, FP8, 1×H200, TensorRT-LLM: no draft = 51.14 tok/s; +Llama 3.2 1B draft = 181.74 tok/s (**3.55×**); +3.2 3B draft = 161.53 (3.16×); +3.1 8B draft = 134.38 (2.63×). Smaller/faster drafts win at batch=1 because verification is parallel while drafting is serial — [NVIDIA Developer Blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/). NVIDIA headlines "up to 3.6x" speculative throughput generally — [TensorRT-LLM README](https://raw.githubusercontent.com/NVIDIA/TensorRT-LLM/main/README.md). **Caveat for teaching:** these gains are largest at low batch; at high batch the system is already compute-saturated, so speculative verification typically helps far less (inference from the roofline regimes in §3; no primary high-batch speculative table retrieved).
- **Disaggregated prefill/decode (measured claims):** DistServe (separate GPUs per phase, co-optimized placement/parallelism per phase) serves **7.4× more requests or 12.6× tighter SLO** than state-of-the-art colocated systems at >90% SLO attainment — [DistServe](https://arxiv.org/abs/2401.09670). Splitwise (phase-split machines, state transfer over fast backplane) reports **1.4× throughput at 20% lower cost, or 2.35× throughput at equal cost/power** vs current designs — [Splitwise](https://arxiv.org/abs/2311.18677). Cost of disaggregation: KV state must be transferred prefill→decode (both papers optimize placement/interconnect for this).
- **Continuous batching + paged KV:** batch composition changes per step (evict finished, admit new) — [NVIDIA blog](https://developer.nvidia.com/blog/boost-llama-3-3-70b-inference-throughput-3x-with-nvidia-tensorrt-llm-speculative-decoding/); KV pool sized by bytes/token (§2) with <4% fragmentation waste under paging vs 60–80% without — [vLLM blog](https://blog.vllm.ai/2023/06/20/vllm.html)
- **Recommended simulation state and equations** (synthesis of the above; parameters from cited sections):
  - Per-request: `prompt_tokens`, `output_tokens` (unknown until EOS — simulate length distributions), arrival time, priority/SLO class.
  - Admission: admit iff `Σ_active (current_len × kv_bytes/token) + new_prompt_kv ≤ KV_pool` and batch slots free; else queue (FCFS or SLO-aware) — pool size = GPU_mem − weight_mem − runtime_overhead.
  - Step time: `t_step = max(weight_bytes/BW, 2·N·tokens_this_step/(MFU·peak_FLOPS)) + kv_read_bytes/BW`, where `tokens_this_step` includes chunked-prefill chunks + decode tokens (+ speculative verification tokens).
  - TTFT = queue_wait + Σ prefill-only steps before first token; TPOT = t_step/B_decode_effective under load; expose both — never a single "latency".
  - Knobs: precision (weight bytes + peak FLOPS tier, §4), max_batch_tokens / chunk size (chunked prefill), speculative draft model + acceptance rate (effective tokens/step < draft_len+1; batch=1 ceiling ≈3.5× per NVIDIA measurement above), disaggregation toggle (separate prefill/decode pools + KV transfer time = kv_bytes ÷ interconnect_BW).
  - Metrics to surface: TTFT p50/p99, TPOT p50/p99, aggregate tok/s, goodput (requests meeting both TTFT+TPOT SLOs — DistServe's framing [DistServe](https://arxiv.org/abs/2401.09670)), KV-pool occupancy, queue length.

### Inferences
- The highest-value teaching behaviors to reproduce: (1) TTFT blowing up under load from queueing + prefill interference, fixable by chunked prefill at small TTFT cost; (2) throughput/latency knee (§3); (3) KV-pool cliff where long contexts collapse concurrency (§2); (4) disaggregation trading a KV-transfer cost for SLO isolation (§7). A component exposing these four behaviors teaches more than one with "realistic" constant tok/s.

### Gaps
- Chunked-prefill quantified gains (Sarathi-Serve / vLLM docs): not retrieved — primary URLs guessed this pass 404'd or were wrong papers; re-fetch before citing numbers.
- Orca (iteration-level scheduling) and the original speculative-decoding papers (Leviathan et al.; Chen et al.): arXiv IDs guessed from memory resolved to unrelated papers and were discarded; continuous-batching and speculative claims above rest on the vLLM paper, DistServe/Splitwise, and NVIDIA's measured blog instead.
- LMSYS serving-speed stats, Artificial Analysis TTFT/TPS/$ tables, MLPerf Inference LLM results, and hosted-API pricing: not retrieved (search outage); all are listed here so the report writer can re-source them rather than rely on this note's rooflines.
