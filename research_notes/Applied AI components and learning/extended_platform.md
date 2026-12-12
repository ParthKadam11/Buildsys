# Extended platform / operations / data-adjacent applied-AI candidates

Scope: candidates **beyond** the already-specified core list (Inference Service, Embedding Model, Vector DB, hybrid Retriever, Reranker, Ingestion Pipeline, AI Gateway, Guardrails, Evals, Observability, Orchestrator, Tool Executor, Prompt/KV Cache toggle, Semantic Cache). Sources fetched Dec 2026; `websearch` returned HTTP 402 in this environment, so every source below was fetched directly (`webfetch`) from vendor/official docs. Numbers are labelled **measured** (source states a measurement), **vendor-stated** (doc/FAQ typicals — treat as claim, not independent benchmark), **derived** (formula + cited inputs; arithmetic shown), or **unmeasured** (no reliable public figure found — never invent one for the simulator).

Existing-canvas facts used for verdicts (verified in repo): kinds available in `src/lib/registry.ts:3` / `src/lib/sim/topology.ts:12` / `src/vendor/breakscale/sim/types.ts:1` include `lb`, `queue`, `worker`, `cache`, `ratelimiter`, `breaker`, `cron`, `pubsub`, `streambroker`, `db`, `objectstore`, `transcoder`, `apigateway`, `edgecompute`. A verdict of "alias/composition" means: buildable today from those kinds with no new engine behaviour; "config knob" means: a toggle/fields on an existing block; "own component" means: new slot behaviour the generic kinds cannot express faithfully.

## Learning-path stages used below

| Stage | Meaning (unlock condition) |
|---|---|
| **S1** First LLM app | Single inference call, prompt in code. No retrieval, no ops wrapper yet. |
| **S2** Production RAG + inference | Embedding/VectorDB/Retriever/Reranker/Ingestion, batching/KV economics. |
| **S3** Operations wrapper | AI Gateway, Guardrails, Evals, Observability exist. Safe prompt/model/data *changes* become possible. |
| **S4** Agents + human/experiment loops | Orchestrator/Tool Executor, judge calibration, annotation, rollout experiments. |
| **S5** Lifecycle capstone | Training/fine-tuning, governance, classical-ML comparison. Not needed to ship an API-consumption LLM app. |

---

## 1. Prompt registry / versioning

### Verdict: **config knob on Inference Service / Orchestrator — not an own block**
Knobs: `promptSource: code|registry`, `promptName`, `label: production|staging|latest|<env>`, `cacheTtlSec`, `fallbackPrompt`. On the request path a registry is just a cached config fetch; the management UI (authoring, diffs) is off-path and not simulatable. Teaching it as a separate canvas block would duplicate the Cache kind. *However*, the **label-promotion/rollback pattern is shared with Model Registry (§13)** — teach the pattern once, on whichever artifact the learner is promoting.

### Behaviour mechanics (slot/queue/fan-out)
- Per request: resolve `label → version` (pointer lookup, ~free), then read SDK-local cache. Cache **fresh** → return immediately (no network, no slot occupied downstream). Cache **stale** (TTL expired) → serve stale instantly, fire **background revalidation** (async fan-out of 1, does not block the request slot). Cache **miss** (cold start) → blocking fetch; only this first fetch adds latency.
- Promotion/rollback is a control-plane pointer flip (`production` label moves to another version); propagation to running apps is bounded by cache TTL, not instant.
- Missing label is a hard 404 (measured behaviour in Langfuse docs: no silent fallback to `production`/`latest`) — model as failure mode, with optional configured fallback prompt.

### Numbers
- **Measured** (Langfuse, 1,000 sequential uncached fetches incl. network, Langfuse Cloud): mean **39 ms**, median **37 ms**, p99 **69 ms**, max 410 ms — [Langfuse prompt caching](https://langfuse.com/docs/prompt-management/features/caching).
- **Vendor-stated**: default SDK cache TTL **60 s**, stale-serve + background refresh; TTL configurable (e.g. 300 s in docs examples) — same page. Rollout/rollback propagation bound = TTL **(derived)** from that mechanism.
- Labels model: last-created version auto-carries `latest`; default (no label/version) serves `production`; `label`+`version` together = 400 error — [Langfuse version control](https://langfuse.com/docs/prompt-management/features/prompt-version-control).
- **Unmeasured**: registry fetch latency for self-hosted/other vendors; size limits per prompt.

### Learning value / stage
High value, but only once evals exist: "promote without a redeploy" is meaningless — and dangerous — until a version can be compared on a dataset first. **Unlocks S3** (after Evals). Misconception it kills: "prompt change = code deploy" and its inverse "label flip = instant global rollout" (TTL lag).

---

## 2. A/B testing & canary/shadow deployment router

### Verdict: **config knob on Load Balancer / AI Gateway + fan-out recipe — not a new kind**
Knobs on LB/Gateway: `splitPct` (canary weight), `stickyKey` (user/session hash), `mirrorPct` + mirror target (shadow). The canary *controller* (step schedule + auto-promote/abort on analysis) is a control loop, not a request-path block: model as a Cron/Worker recipe watching Evals metrics. A new kind would duplicate `lb` weighted routing + `pubsub` fan-out.

### Behaviour mechanics
- **Canary/A-B (split)**: each request slot-routed by weight `w` to new version, `1−w` to stable; optionally **sticky** by hashing user/session (same user always same arm — required for coherent multi-turn LLM sessions). Load on canary = `w × arrivalRate`; capacity must be provisioned for the *target* weight, not today's (Argo docs warn a 90% weight on 10% of pods overloads them).
- **Progressive steps**: schedule e.g. `setWeight 10 → pause 1h → setWeight 20 → pause → …` with an analysis gate between steps; failed gate → abort = weight back to 0, stable still at full scale (rollback is a routing flip, not a redeploy).
- **Shadow/mirror**: request fans out to primary (response returned) **and** silent copy (response discarded, logged for comparison). Primary latency unaffected (background task) — but the shadow still consumes a full inference slot + full token spend.
- Statistical guardrail: do not promote on noise — required sample per arm **(derived)** `n ≈ (z_{1−α/2}+z_{1−β})² · 2p(1−p) / Δ²`. At p=0.10, Δ=1 pt absolute, α=0.05, 80% power: **≈14,100/arm**; Δ=0.5 pt: **≈56,400/arm** (computed from the standard two-proportion formula). Sim implication: canary duration = `n / (w × rps)` — a 1%-weight canary at 10 rps needs ~1.6 days for the 1-pt case (14112 ÷ 0.1/s ≈ 141,120 s, computed) — and ~6.5 days for the 0.5-pt case. This is the single most valuable number here.

### Numbers
- **Measured/vendor-stated behaviour** (Argo Rollouts docs): `setWeight`/`pause` steps; example canary 10% → pause 1h → 20%; without a traffic router, weight is approximated by replica rounding (10 replicas, 41% → 4 pods) — [Argo Rollouts canary](https://argo-rollouts.readthedocs.io/en/stable/features/canary/).
- **Vendor-stated behaviour** (LiteLLM traffic mirroring): `silent_model` fires a background call per silent model (list supported), flagged `is_silent_experiment=true`, primary latency isolated — [LiteLLM traffic mirroring](https://docs.litellm.ai/docs/traffic_mirroring).
- **Derived**: shadow spend multiplier = `1 + mirrorPct×1` (100% mirror ⇒ **2.0× inference $**); canary extra capacity during rollout ≥ stable 100% + canary `w_max` if instant rollback is required.

### Learning value / stage
Very high: blast-radius thinking, "test on real traffic before you trust it", and the sample-size/time lesson above. **Shadow unlocks S3** (needs only Gateway + logging); **canary-with-auto-promotion unlocks S4** (needs Evals metrics trustworthy enough to abort on). Misconception killed: "5% canary for 10 minutes tells us it works."

---

## 3. Feedback collection pipeline (thumbs / production traces → datasets)

### Verdict: **alias/composition — Pub/Sub fan-out → Message Queue → Worker → Database (dataset store)**
No new kind: a tap on the Observability stream plus idempotent score writes. Expose as a *recipe/preset* ("Feedback loop"), not a palette block.

### Behaviour mechanics
- Fan-out tap: every completed trace emits a copy (1→N); primary response path never waits for feedback writes.
- **Explicit** thumbs arrive later, asynchronously, keyed by `traceId`; writes must be **idempotent** (same feedback id upserted — Langfuse examples use `user-feedback-{messageId}` as the score id) so retries/duplicates don't double-count.
- **Implicit** signals (retry, copy, ticket-closed) are derived server-side by a Worker consuming the stream — same queue, different producer.
- Curation step (Worker): filter (e.g. only negative or low-score traces) → human/LLM adds `expectedOutput` → write as dataset item linked to `sourceTraceId`. Volume = `arrival × responseRate` — queue depth is trivial vs. serving load, but the *dataset* grows at that rate × retained trace size.

### Numbers
- **Vendor-stated qualitative** (Langfuse user-feedback docs): explicit feedback has "low response rates" and unhappy users respond more — **no rate published**; treat response rate as **unmeasured/workload-specific**, a scenario slider — [Langfuse user feedback](https://langfuse.com/docs/observability/features/user-feedback).
- **Derived** examples (slider inputs, not facts): 100 rps × 2% response = **172,800 scores/day**; 1,000 rps × 5% = **4.32M/day** (computed: rps×rate×86,400). Storage/day = scores/day × retained bytes/item (slider).
- Scores attach late (any time after trace creation) and are updatable — [Langfuse scores](https://langfuse.com/docs/evaluation/scores/overview). Dataset-from-trace linking (`sourceTraceId`) is documented behaviour — [Langfuse datasets](https://langfuse.com/docs/evaluation/experiments/datasets).

### Learning value / stage
High: closes the lifecycle loop (production failures become regression tests). **Unlocks S3** — needs Observability traces first; dataset curation half unlocks with Dataset Versioning (§4). Misconception killed: "thumbs ratio = quality" (non-response + negativity bias make it a *sampling* signal, not a census).

---

## 4. Dataset versioning / lineage store

### Verdict: **config knob on Database / Object Storage (`versioning: none|snapshot|delta`, pointer/tag) — not an own block**
The store is a DB/object-store with immutable versions and a movable pointer; a separate block would just be the Database kind renamed. Lineage = metadata edges (dataset version → producing pipeline run → source traces), modelled as annotations, not flow.

### Behaviour mechanics
- Every mutation (`add/update/delete/archive`) mints a new version; reads pin `version` (timestamp or tag) so an experiment run is reproducible against the exact items that existed then.
- **Delta vs full snapshot** is the storage mechanic: delta stores only changed items (lakeFS zero-copy branch = metadata-only branch creation, commit = immutable snapshot, tag = named pointer); full-snapshot stores everything each version.
- Rollback = move `"latest"`/tag pointer to an older version — O(1) metadata op, no data movement. Merge/branch (lakeFS) only matters at lake scale (S5).

### Numbers
- **Vendor-stated behaviour**: Langfuse creates a new dataset version on every add/update/delete/archive, fetched by version timestamp, experiments runnable on pinned versions — [Langfuse datasets](https://langfuse.com/docs/evaluation/experiments/datasets). lakeFS: branch creation "does not duplicate objects", commit is an immutable snapshot, merges atomic — [lakeFS docs](https://lakefs.io/docs/).
- **Derived** (100k items × 2 KB, 30 versions, 1% churn/version): full snapshots = **6.0 GB**; delta = **0.26 GB** — 23× difference (computed). Teach: versioning cost is a *design choice*, not inherent.
- **Unmeasured**: branch/merge latency at lake scale in fetched sources.

### Learning value / stage
Medium-high: reproducibility ("which data produced this score?") is the dataset analogue of prompt/model versioning. **Versioned eval datasets unlock S3-late**; **lake-scale branching/lineage unlocks S5**. Misconception killed: "we'll just re-export the dataset later" — later has already changed it.

---

## 5. Experiment tracking

### Verdict: **split — LLM prompt/model experiments = config knob on Evals (already core); training-run tracking = alias/composition (Database + Object Storage + Queue)**
Two different things share the name. (a) *LLM experiments* (run app against a pinned dataset version, compare scores) already live inside the core Evals block. (b) *Training experiment tracking* (MLflow-style runs/params/metrics/artifacts) is a DB + artifact store fed asynchronously by training workers — no new request-path behaviour.

### Behaviour mechanics
- Producer side: each run emits small metadata (params/metrics — a few KB) synchronously-ish and large artifacts (checkpoints) asynchronously to object storage; tracking must never block the training slot (queue + flush).
- Consumer side: search/filter/order runs by metric (read-only queries against the DB kind).
- Concurrency: many parallel runs allowed; contention point is the backend DB (SQLite fine solo, Postgres for teams per MLflow docs).

### Numbers
- **Vendor-stated structure** (MLflow): run = metadata + artifacts; backend store (file/SQL) + artifact store (local/S3/Azure); parallel runs supported; model checkpoints loggable per-step with metric→model→dataset links — [MLflow tracking](https://mlflow.org/docs/latest/ml/tracking/).
- **Unmeasured**: tracking overhead (ms/run, % training wall-time) — no figure in fetched MLflow docs; do not encode a constant. **Derived** storage: `runs/day × (metadata KB + checkpoint GB)` is a slider.

### Learning value / stage
Low for LLM-app learners (Evals experiments cover the need); medium for S5 training module ("hyperparameter sweeps need a ledger"). **LLM experiments: S3 (with Evals). Training tracking: S5.** Misconception killed: "experiment tracking = A/B testing" — one compares *runs offline*, the other compares *traffic online* (§2).

---

## 6. Drift / quality monitor (online evals on live traffic)

### Verdict: **config knob on Evals/Observability (`onlineEvals: off|sampled`, sample %, judge model, alert threshold) + fan-out composition — not an own block**
Mechanically it is: tap → sampling gate → Queue → judge Worker pool → timeseries DB → breaker-style alert. Every piece exists. The knob makes sampling/cost visible where learners configure Evals anyway.

### Behaviour mechanics
- Sampling gate decides per-trace in/out before enqueue (**never** judge 100% by default — cost below). Trace-level rules fire only after the trace goes idle (Langfuse: default **10 min inactivity**), so agent traces judge once, whole.
- Judge execution is a queued worker pool with bounded concurrency; provider 429s trigger scheduled retries (below), so judge backlog is a queue-depth signal, not a request failure.
- Drift proper = compare live window vs reference window per column/metric; alert when share of drifted columns ≥ threshold (Evidently default 50%) or estimated quality drops.
- Feedback into §2: sustained drift/bad-score threshold is the abort signal for a canary.

### Numbers
- **Measured/defaults (Evidently)**: reference ≤1,000 rows → KS test (numeric) / chi-squared (categorical), 0.95 confidence, drift if p<0.05; >1,000 rows → Wasserstein / Jensen–Shannon distance, drift if ≥0.1; dataset drift default when **≥50% columns** drift — [Evidently drift explainer](https://docs.evidentlyai.com/metrics/explainer_drift) (via docs search API).
- **Vendor-stated defaults (Langfuse LLM-as-judge)**: execution worker concurrency **5** (self-hosted default); on 429/rate-limit, up to **4 queued retries + initial attempt over a 120-min window** (targets ≈5/43/82/120 min, ±20% jitter); typical judge cost **$0.01–0.10/assessment** (vendor FAQ range); rule cost estimated from 7-day matching volume — [Langfuse LLM-as-a-judge](https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge), [online evals](https://langfuse.com/docs/evaluation/get-started/online).
- **Vendor-stated popularity/accuracy claim**: strong judges reach 80–90% human agreement on many dimensions (Langfuse FAQ, citing research generally — **not** a per-task guarantee; calibrate per rubric).
- **Derived**: judge $/day = `traces/day × sample% × $/assessment` — e.g. 100k/day × 1% × $0.05 = **$50/day**; 10k/day × 5% × $0.05 = **$25/day** (computed). Judge throughput ceiling (self-hosted default) = concurrency ÷ mean judge latency: 5 workers × 3 s/judge ≈ **6,000/hr (derived)**; above that the queue grows unboundedly. Detection precision: margin of error on a proportion ≈ `1.96·√(0.25/n)` → n=100: **±9.8 pts**, n=400: **±4.9**, n=1,000: **±3.1** (computed) — small samples cannot detect small quality drops.

### Learning value / stage
High: "your app degrades silently; sampling is how you afford to watch it." **Unlocks S3** for sampled score monitoring; **S4** for drift-triggered canary abort/retrain loops. Misconception killed: "run the judge on everything" (cost + queue), and "drift alert = model broke" (input drift often ≠ quality drop — Evidently/NannyML frame performance estimation separately).

---

## 7. PII redaction block

### Verdict: **own canvas component (advanced palette) — S3**
Justification: unlike Guardrails (pass/block verdict), PII redaction *transforms* the payload in-flight (span replacement, optionally pseudonymised with a reversible mapping vault) and has two distinct failure costs (leak = false negative; over-redaction = false positive destroying utility). A generic Service slot cannot teach leak-vs-utility knobs without new behaviour fields. Internally it still runs on `service`-kind slots.

### Behaviour mechanics
- Inline slot on the request path (pre-ingestion / pre-logging / pre-LLM): scan (regex + NER recognizers) → score spans → replace/mask/pseudonymise → forward mutated payload. Adds service time ∝ payload length; slots saturate like any worker under long documents.
- Placement matters and must be drawable: (a) gateway-in (protects downstream LLMs/logs), (b) **fan-out tap on Observability** (protects stored traces — async, never blocks user), (c) ingestion (protects the index/dataset). Same block, three placements, three consequences.
- Pseudonymisation needs a mapping side-store (DB) so the same entity maps consistently within a session — a second edge, teaching stateful transform.
- Failure modes to model with knobs: `recallTarget` (miss rate → leak probability per entity), `precisionCost` (over-redaction corrupts downstream answers).

### Numbers
- **Measured**: none retrieved — Presidio docs publish **no latency or recall/precision numbers**; they explicitly warn detection is imperfect and recommend evaluating per use-case — [Presidio](https://data-privacy-stack.github.io/presidio/), [Presidio evaluation](https://data-privacy-stack.github.io/presidio/evaluation/). **Unmeasured** for simulation: ms/1k tokens, entity recall — sliders only.
- **Vendor-stated guidance**: weight recall over precision for PII (Fβ with β=2) — same evaluation page. Presidio recognizers = NER + regex + rule-based + checksum, multi-language; modules: Analyzer → Anonymizer — [Presidio](https://data-privacy-stack.github.io/presidio/).
- **Derived**: leak expectation per 1M requests = `entities/request × (1−recall) × 1e6` (formula; inputs are scenario sliders).

### Learning value / stage
High in regulated/health/finance scenarios; teaches "redact before you log" which beginners invert. **Unlocks S3** (with Guardrails). Misconception killed: "the LLM provider's privacy policy makes redaction unnecessary" and "redaction is free" (latency + utility loss scale with payload).

---

## 8. Translation / localisation block

### Verdict: **defer as own block — alias of Transcoder (+ Cache) in an i18n scenario**
Format conversion with a per-character price is exactly the existing `transcoder` kind's shape (convert input → output, slot-bound). Fan-out to N target languages = pubsub recipe. A separate palette block buys nothing simulatable.

### Behaviour mechanics
- Slot service time ∝ characters (or tokens); 1→N targets multiplies work/cost by N (fan-out).
- Cacheable per (text-hash, source, target) — identical strings across users hit cache; glossary/custom-model choice is a price/quality knob, not a flow difference.
- Batch variant = queue + worker (document translation), inline variant = gateway-adjacent slot.

### Numbers
- **Measured list prices** (Google Cloud Translation, fetched Dec 2026): NMT text **$20 / 1M characters** after first 500k chars/month free ($10 credit); Translation-LLM **$10 in + $10 out / 1M chars**; custom models from **$80 / 1M chars** (first tier); document translation $0.08/page (NMT) — [Google Translate pricing](https://cloud.google.com/translate/pricing). Worked example from same page: 310k chars NMT = **$6.20**.
- **Derived**: per-request cost = `chars × targets × $/char`; e.g. 3,100 chars × 5 languages × $20/1M = **$0.31/request (computed)** — i18n fan-out is a cost multiplier learners miss.
- **Unmeasured**: translation latency (ms/1k chars) and quality (BLEU/COMET) per pair — not in fetched pricing docs.

### Learning value / stage
Low-medium (niche). **Unlocks S4 as a scenario**, not a stage gate. Misconception killed: "just translate everything" (cost × languages × chars, cache first).

---

## 9. Abuse / anti-bot screen

### Verdict: **config knob on API Gateway (`botScoreThreshold`, action per band) — not an own block**
The screen is a scored verdict + routing action at the edge — gateway territory, composed with the existing Rate Limiter (per-IP/key token bucket). A standalone block would duplicate gateway auth/policy.

### Behaviour mechanics
- Per request: obtain score s∈[0,1] (external/browser-side signal; token TTL-bounded) → bands: allow / step-up challenge (CAPTCHA/2FA) / throttle / block. Threshold is a *policy* knob; score distribution is environment input (bots vs humans shift it).
- Token expiry forces execute-at-action-time (not page load), so stale-score replay is a modelled failure.
- Synergy to show: cheap score check first, expensive LLM slot only for survivors — abuse traffic is rejected at ~zero marginal cost vs. full inference cost per bot request.

### Numbers
- **Vendor-stated** (Google reCAPTCHA v3): score 1.0 = likely human, 0.0 = likely bot; default threshold recommendation **0.5**; tokens **expire after 2 minutes**; scores in staging/early deployment differ from production (cold-start learning) — [reCAPTCHA v3](https://developers.google.com/recaptcha/docs/v3).
- **Vendor-stated** (Cloudflare Bots): score-based per-request handling requires Bot Management (Enterprise); simpler modes are toggle challenge/block — [Cloudflare bot solutions](https://developers.cloudflare.com/bots/).
- **Unmeasured**: score distribution / false-positive rate per site — no transferable number in fetched docs; slider ("traffic bot fraction") only.
- **Derived**: wasted inference $ prevented = `botFraction × rps × $/request × duration` (formula).

### Learning value / stage
Medium: cost-abuse is the LLM-era version of credential stuffing. **Unlocks S3** (gateway). Misconception killed: "block low scores hard" (Google explicitly recommends graded, behind-the-scenes actions over blocking).

---

## 10. Cost budget / spend-cap controller

### Verdict: **config knob on AI Gateway — `budgetUsd`, `window` (e.g. 1mo), `onExceed: reject|throttle|fallback-cheaper-model`, scopes (key/team/global)**
Internally it is the Rate Limiter kind with **dollar-denominated tokens** and a cumulative counter; a separate block would hide that it lives inside the gateway on the request path.

### Behaviour mechanics
- Pre-call check: estimated (or reserved) cost vs. remaining budget in current window; post-call actual tokens deduct from the counter. **Strictest applicable scope wins** (key ⊂ team ⊂ org ⊂ proxy).
- Overshoot is structural: cost is only known after generation, and spend counters flush in batches — concurrent in-flight requests at the cap boundary all pass the pre-check. Reservation (hold estimated cost pre-call) shrinks but does not eliminate overshoot.
- Window reset is calendar-based (LiteLLM rolls budgets per `budget_duration` + timezone, with optional rollover/throttling/fallback-to-cheaper-model instead of hard reject).

### Numbers
- **Vendor-stated behaviour** (LiteLLM budgets): over-budget → HTTP **422 `budget_exceeded`** by default (router-enforced budgets 429); budgets distinct from RPM/TPM rate limits; $0-priced models skip checks — [LiteLLM budgets](https://docs.litellm.ai/docs/proxy/budgets).
- **Measured guidance** (LiteLLM production docs): batch spend DB writes every **60 s** by default; above ~1,000 rps route spend writes through a Redis transaction buffer (deadlock avoidance) — [LiteLLM production](https://docs.litellm.ai/docs/proxy/prod).
- **Derived overshoot bound**: `rps × flushInterval × $/request` worst-case uncounted spend — at 100 rps, 60 s flush, $0.01/req = **$60 (computed)** past the cap before counters converge. Budget set at exactly $X therefore guarantees spend ≈ $X + overshoot bound, not $X.

### Learning value / stage
High and immediate: the first production surprise for LLM apps is the bill. **Unlocks S3-early** (same lesson as AI Gateway). Misconception killed: "rate limit = budget" (1000 cheap requests ≠ 10 expensive ones — dollars, not requests) and "cap = ceiling" (see overshoot).

---

## 11. Feature store

### Verdict: **defer/reject for the LLM canvas — S5 classical-ML comparison scenario only, as composition (Cron materialise → Worker → online-store DB/Cache; offline = DB point-in-time join)**
Feast's own docs state LLM inference without features needs no feature store, and RAG embeddings-as-features is the exception — i.e. the product's own framing puts it off the beginner LLM path. No new kind justified.

### Behaviour mechanics
- **Push model**: producers write features to the online store ahead of time; serving = low-latency lookup (DB/cache read). Serving latency is *not* "slowest producer call" (pull model) — trade-off is staleness/consistency by design.
- **Offline path**: point-in-time-correct joins for training (no future leakage) — a batch job shape, not request flow.
- Freshness = push cadence (cron/stream) vs. TTL; stale features = silent quality decay, the feature-store analogue of a stale index.

### Numbers
- **Vendor-stated architecture** (Feast): push-to-online-store for real-time low-latency serving; precompute recommended ("reducing feature serving to a lightweight database lookup is the ideal pattern") — [Feast architecture](https://docs.feast.dev/getting-started/architecture/overview.md), [push vs pull](https://docs.feast.dev/getting-started/architecture/push-vs-pull-model.md), [model inference patterns](https://docs.feast.dev/getting-started/architecture/model-inference.md).
- **Derived** memory: `entities × features/entity × bytes/feature` — 1M entities × 100 float32 features ≈ **0.4 GB** raw (computed; excludes indexes/overhead).
- **Unmeasured**: online lookup latency / materialisation throughput — not in fetched Feast docs.

### Learning value / stage
Low for LLM apps; high only inside a "classical ML vs LLM app" comparison. **Unlocks S5.** Misconception killed: "embeddings need a feature store" (they need a vector DB; §13-lite pinning covers the rest).

---

## 12. Fine-tuning pipeline

### Verdict: **own canvas component — advanced palette only, S5**
Justification: job semantics differ fundamentally from request slots — one "job" occupies GPU slots for hours, succeeds by producing a checkpoint **artifact** (to Object Storage), then must pass an Evals gate before Registry promotion (§13). Modelling it as a generic Worker loses exactly the lessons (duration, epochs×tokens cost, checkpoint egress, base-model lock-in). Implementation can reuse worker-slot machinery with job-level (not request-level) admission.

### Behaviour mechanics
- Chain: Dataset (pinned version, §4) → Queue → **Training job** (slots = GPUs; duration derived below) → checkpoints to Object Storage per epoch → Evals gate (Worker) → promote to Registry → Inference (fine-tuned model carries an inference price premium).
- Admission is job-granular and preemptible/scheduled (cron-triggered retrains); queue wait for GPU capacity is normal, not failure — unlike request queueing.
- Data prerequisites are the real gate: enough (input, expectedOutput) pairs — which is why §3/§14 feed this stage.

### Numbers
- **Measured list prices** (OpenAI pricing, fetched Dec 2026; note: fine-tuning **closed to new users**, existing eligible customers only — a vendor-policy fact worth teaching): training **$3 / 1M tokens** (gpt-4o-mini-2024-07-18) to **$25 / 1M** (gpt-4.1-2025-04-14, gpt-4o-2024-08-06); gpt-4.1-mini $5/1M. Fine-tuned inference premium: gpt-4.1 fine-tuned $3.00 in / $12.00 out vs base $2.00 / $8.00 per 1M (**1.5×**) — [OpenAI pricing](https://developers.openai.com/api/docs/pricing.md), [fine-tuning guide](https://developers.openai.com/api/docs/guides/fine-tuning).
- **Derived** job cost = `datasetTokens × epochs × $/1M`: 10M tokens × 3 epochs = **$90 @ $3/1M … $750 @ $25/1M (computed)**. Self-hosted duration rule-of-thumb: FLOPs ≈ `6 × params × trainTokens` (standard training-cost formula; inputs are sliders — do not present as measured).
- **Vendor-stated uses** (OpenAI guide): format consistency, shorter prompts → lower latency/cost at scale, train smaller cheaper model for a narrow task; methods SFT/DPO/vision — same guide.

### Learning value / stage
High as capstone contrast ("fine-tune is the *last* lever, not the first"), near-zero before S3. **Unlocks S5** (after datasets exist). Misconception killed: "fine-tune to fix knowledge" (it teaches behaviour/format; knowledge belongs in retrieval) and "fine-tuning is a one-off cost" (inference premium forever).

---

## 13. Model registry / catalog

### Verdict: **alias/composition (Database metadata + Object Storage artifacts) + config knob on Inference Service (`modelPin: name@version|@alias`) — not an own block**
Same pattern as Prompt Registry (§1): immutable versions + movable alias (`@champion`) + rollback by pointer flip. Teach the *pattern* once (S3, on prompts), reuse it here (S5). For pure API-consumption apps this collapses to a version pin string — which is why previous notes rated it "core-lite".

### Behaviour mechanics
- Register version → immutable artifacts + lineage edge to producing run/dataset; alias/stage transitions (`staging → production`) are pointer moves gated by an Evals edge; rollback = move alias back (next fetch gets old version — propagation bounded by any client cache TTL, cf. §1).
- Inference resolves `alias → version` at deploy/load time, not per request (weights are loaded once) — so mis-promotion blast radius = all replicas until redeploy/rollback completes.

### Numbers
- **Vendor-stated structure** (MLflow Registry): lineage to experiment/run, versioning, aliases (e.g. `@champion`), tags, stage transitions, parallel staging/production versions — [MLflow model registry](https://mlflow.org/docs/latest/ml/model-registry/).
- **Vendor-stated** (HF Hub): model cards carry base-model/dataset/eval metadata (lineage by declaration) — [HF model cards](https://huggingface.co/docs/hub/model-cards).
- **Unmeasured**: registry lookup latency (irrelevant at load-time resolution — **derived** argument, not a number).

### Learning value / stage
Medium: governance/reproducibility for teams training their own models. **Alias pin knob: S3-lite; full registry pattern: S5.** Misconception killed: "latest model = production model" (unpinned `latest` is how bad checkpoints ship).

---

## 14. Data labelling / annotation queue

### Verdict: **alias/composition preset — Message Queue + Worker pool where "workers" are humans (or judge-as-first-pass) + Database (labels)**
The slot/queue maths is identical to a worker pool; what differs is service-time magnitude (seconds–minutes per item) and redundancy/agreement modelling, which are knobs (`annotators`, `secPerItem`, `redundancyK`), not new flow kinds.

### Behaviour mechanics
- Producer (trace sampler / dataset importer) enqueues items; annotator pool drains at `annotators/active × secPerItem`; queue wait dominates total turnaround at any real scale.
- **Redundancy K**: each item labelled by K annotators → cost ×K, majority/adjudication on disagreement (extra Worker step). Agreement (Cohen's κ) is the quality output — same metric Langfuse Score Analytics uses human-vs-judge.
- Outputs feed three consumers: corrected dataset items (§4), judge calibration set (§6), SFT pairs (§12). Skip/assign/backpressure = queue semantics already in canvas.

### Numbers
- **Vendor-stated behaviour**: Langfuse annotation queues (score configs, bulk add traces/observations, keyboard-driven processing, API-managed) — [Langfuse annotation queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues); Label Studio (tasks, assignments, ML pre-annotations, review) — [Label Studio docs](https://labelstud.io/guide/).
- **Unmeasured**: items/hour per annotator and per-item cost — entirely task-dependent; **never** encode a constant. **Derived** throughput formula: `annotators × 3600 / secPerItem` — e.g. 5 annotators × 30 s/item = **600 labels/hr**, ×K redundancy divides effective unique-item rate by K (computed).
- **Derived** queue lesson: to label 1% of 1,000 rps traffic = 864k items/day needs **300 annotators working flat-out @30 s/item** around the clock (computed: 864000×30/86400 = 300 at 100% utilisation; any realistic utilisation <100% needs more) — sampling must be tiny or labelling is the bottleneck. (Arithmetic shown; annotator count is illustrative, not measured.)

### Learning value / stage
Medium-high inside the evals loop: humans are the ground truth judges calibrate against. **Unlocks S4** (needs Evals + scores first). Misconception killed: "label everything" (sampling + redundancy maths forbids it) and "one label = truth" (κ quantifies disagreement).

---

## Cross-cutting simulation guidance

- **Fan-out is the dominant new shape**: shadow (§2), feedback tap (§3), online-eval tap (§6), PII-on-logs (§7) are all `1 primary + N async copies`. Model copies as queue-fed background jobs with their own slot pools; primary path latency must be provably unaffected (assert in tests).
- **Control plane ≠ data plane**: prompt/model/dataset promotion, canary weight schedules, budget resets are pointer flips + timers (Cron). Simulate them as scheduled config events, never as request-path nodes.
- **Counters have flush intervals**: spend (§10), judge scores (§6), feedback (§3) all batch-write; every such counter's overshoot/lag bound = `rate × flushInterval` **(derived)** — expose flush interval as a knob where it changes a lesson.
- **Sampling is a cost knob with a statistics price**: judge sample % (§6), canary weight (§2), labelling sample (§14) each trade $ for detection power via the same `n` maths — teach once, reuse thrice.
- Palette discipline: of 14 candidates, only **2 earn own blocks** (PII Redaction S3, Fine-Tuning Pipeline S5). 5 are config knobs on existing core blocks (prompt registry, canary/shadow, drift monitor, anti-bot, cost budget), 5 are compositions/presets of existing kinds (feedback, dataset versioning [knob+alias], experiment tracking, model registry, annotation), 1 is deferred (feature store), 1 is an alias scenario (translation→transcoder).

## Gaps (not fetched / not measurable here)
- Presidio latency & recall, translation latency/quality, anti-bot score distributions, feedback response rates, annotation throughput, feature-store serving latency, experiment-tracking overhead: **unmeasured in fetched primary sources** — encode as labelled scenario sliders, never constants.
- Istio mirroring docs fetched but page is navigation-heavy; shadow mechanics above rest on LiteLLM + Argo primary docs instead.
- Self-hosted variants (Langfuse/MLflow/Feast on own infra) may differ in defaults from fetched docs; re-verify at implementation time.
