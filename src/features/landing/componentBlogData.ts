export interface GuideResource {
  title: string;
  url: string;
  host: string;
}

interface CategoryGuide {
  overview: string;
  when: string[];
  watch: string[];
}

const r = (title: string, url: string, host: string): GuideResource => ({ title, url, host });

export const CATEGORY_GUIDES: Record<string, CategoryGuide> = {
  Compute: {
    overview:
      "Compute components do the actual work of a system: they run code, hold state in memory, or change capacity as demand moves. Everything else exists to feed them work or get out of their way.",
    when: [
      "You need somewhere for requests, jobs, or streams to be executed.",
      "Load is uneven and the work should scale or shrink with it.",
      "A unit of work has a clear owner and a clear finish line.",
    ],
    watch: [
      "One unit doing three jobs hides the bottleneck until it is expensive.",
      "Unbounded concurrency turns a slow dependency into a pile-up.",
      "State kept only in memory disappears on the first restart or deploy.",
    ],
  },
  Networking: {
    overview:
      "Networking components decide where traffic goes before it arrives: which door it enters, which instance serves it, and how routes change when parts of the system fail. They are cheap at small scale and painful to retrofit later.",
    when: [
      "Traffic needs routing, balancing, or termination before it reaches your services.",
      "You need to shed, delay, or redirect load at the edge instead of at the core.",
      "Clients are far away and latency is dominated by distance.",
    ],
    watch: [
      "A single gateway is a single point of failure and a config bottleneck.",
      "Retries at every layer multiply into a self-inflicted denial of service.",
      "Sticky routing hides hotspots until one node melts.",
    ],
  },
  Databases: {
    overview:
      "Database components own durable truth. They decide how data is stored, copied, and found again under load — and they are usually the first thing to fill up when the system grows.",
    when: [
      "Data must survive restarts and be queried consistently.",
      "Reads or writes have outgrown what a single store can serve.",
      "You need a second copy for reads, a second region, or a second specialty.",
    ],
    watch: [
      "Sizing a database for average load instead of the cache-miss load it will actually see.",
      "One hot key or partition silently carrying a whole shard's traffic.",
      "Replication that looks healthy on error rate while data is quietly lost.",
    ],
  },
  Caching: {
    overview:
      "Caching components answer most requests before they reach the slow part. A cache is a bet about which data is hot, and the bet has to be re-placed as traffic changes.",
    when: [
      "The same reads repeat often enough that the origin feels them.",
      "A slow dependency should not slow every request that touches it.",
      "You can tolerate slightly stale answers in exchange for speed.",
    ],
    watch: [
      "An empty or cold cache dumping the entire load on the origin at once.",
      "Stale data served long after the source of truth moved on.",
      "Prefix and key design that turns one hot key into an outage.",
    ],
  },
  Messaging: {
    overview:
      "Messaging components decouple who produces work from who performs it. They trade immediacy for resilience: producers say 'got it', and the work happens when capacity shows up.",
    when: [
      "Work can happen later, in parallel, or exactly once per item.",
      "Two parts of the system must not fail at the same time.",
      "One event needs to fan out to many independent consumers.",
    ],
    watch: [
      "A queue only buys time: if workers never catch up, the backlog is the outage.",
      "At-least-once delivery means duplicates, so consumers must be idempotent.",
      "Ordering assumptions that the broker never promised.",
    ],
  },
  Storage: {
    overview:
      "Storage components hold bytes that are too big, too cold, or too old for the hot path. The job is to make the expensive tiers boring and the cheap tiers safe.",
    when: [
      "Payloads are large, infrequently read, or kept for compliance.",
      "Hot data belongs in memory or cache while originals belong here.",
      "Retention rules matter as much as retrieval speed.",
    ],
    watch: [
      "Egress and retrieval fees that dwarf the storage bill.",
      "Cold data with no tested restore path.",
      "Metadata in a database disagreeing with the objects it describes.",
    ],
  },
  Reliability: {
    overview:
      "Reliability components decide what happens when things go wrong: what gets refused, what waits, what fails fast, and what keeps serving. They turn outages into degradations.",
    when: [
      "A dependency can be slow or down and your system must notice quickly.",
      "Overload should shed work early instead of collapsing everything.",
      "One bad dependency must not take the whole request path with it.",
    ],
    watch: [
      "Retries without backoff or jitter amplifying the outage that caused them.",
      "Circuit breakers tuned so tight that normal latency trips them.",
      "Shedding the wrong work: protecting the system by dropping its most important requests.",
    ],
  },
  Observability: {
    overview:
      "Observability components record what the system actually did: metrics, traces, and logs. Without them every incident conversation is speculation, and every tuning decision is a guess.",
    when: [
      "You cannot explain the last incident from the data you kept.",
      "A queue, pool, or budget needs a number before it can be sized.",
      "Silent failures — data lost while error rates look clean — are possible.",
    ],
    watch: [
      "Sampling that throws away exactly the traces you need during incidents.",
      "Cardinality explosions that make the observability bill the next outage.",
      "Dashboards nobody watches until after the postmortem.",
    ],
  },
  "RAG Pipeline": {
    overview:
      "RAG pipeline components turn documents into grounded answers: they chunk, embed, retrieve, and verify before a model is allowed to speak. Retrieval quality is the ceiling on answer quality.",
    when: [
      "Answers must come from your documents, not the model's memory.",
      "You need citations a user can check, not fluent guesses.",
      "Freshness matters: knowledge changes faster than models retrain.",
    ],
    watch: [
      "Dense-only retrieval quietly missing exact codes, IDs, and names.",
      "Chunking that cuts answers in half at arbitrary token boundaries.",
      "Fluent answers with no grounding check on the retrieved evidence.",
    ],
  },
  "AI Safety & Evals": {
    overview:
      "Safety and eval components guard the boundary between users and models: they filter inputs and outputs, redact sensitive data, and score whether the system is actually working.",
    when: [
      "Untrusted users can reach the model or its tools.",
      "Outputs are shown to customers and must be checked before they ship.",
      "You need a number for quality, not a vibe from a few manual tests.",
    ],
    watch: [
      "Guardrails that block so aggressively that false positives become the queue.",
      "Evals nobody reruns after a prompt, model, or data change.",
      "PII reaching prompts, logs, or traces through a side door.",
    ],
  },
  "AI Inference": {
    overview:
      "AI inference components serve model output under latency and cost pressure: batching, caching prefixes, routing, and parallelizing the work between the user and the weights.",
    when: [
      "Tokens are generated one at a time and users are waiting on the first one.",
      "Many requests share prompts, prefixes, or tools that can be reused.",
      "Cost per request matters as much as milliseconds per token.",
    ],
    watch: [
      "Batching that improves throughput while quietly destroying time-to-first-token.",
      "Context length eating the KV cache until concurrency collapses.",
      "Tool-using agents whose errors compound across every step.",
    ],
  },
  "AI Training & RL": {
    overview:
      "Training and RL components close the loop: they collect experience, score it, and update the model or policy. The environment you simulate decides what behavior you actually get.",
    when: [
      "The system must improve from outcomes, not just prompts.",
      "Human judgement is the training signal and needs a queue.",
      "You need repeatable trials before touching real users or real money.",
    ],
    watch: [
      "Reward hacking: the policy optimizing your metric instead of your goal.",
      "Replay and human feedback that quietly drifts from production reality.",
      "Curricula that jump from toys to the full task with no middle rungs.",
    ],
  },
};

const CATEGORY_RESOURCES: Record<string, GuideResource[]> = {
  Compute: [
    r("Kubernetes: Workloads and Pods", "https://kubernetes.io/docs/concepts/workloads/pods/", "kubernetes.io"),
    r("Node.js HTTP Server Documentation", "https://nodejs.org/api/http.html", "nodejs.org"),
    r("AWS Lambda Developer Guide", "https://docs.aws.amazon.com/lambda/latest/dg/welcome.html", "docs.aws.amazon.com"),
  ],
  Networking: [
    r("NGINX HTTP Proxy Module", "https://nginx.org/en/docs/http/ngx_http_proxy_module.html", "nginx.org"),
    r("AWS Application Load Balancers", "https://docs.aws.amazon.com/elasticloadbalancing/latest/application/introduction.html", "docs.aws.amazon.com"),
    r("MDN: HTTP Caching", "https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching", "developer.mozilla.org"),
  ],
  Databases: [
    r("PostgreSQL Documentation", "https://www.postgresql.org/docs/current/index.html", "postgresql.org"),
    r("MySQL Replication Overview", "https://dev.mysql.com/doc/refman/8.4/en/replication.html", "dev.mysql.com"),
    r("SQLite Documentation", "https://www.sqlite.org/docs.html", "sqlite.org"),
  ],
  Caching: [
    r("Redis Documentation", "https://redis.io/docs/latest/", "redis.io"),
    r("Memcached: About", "https://memcached.org/about", "memcached.org"),
    r("MDN: HTTP Caching", "https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching", "developer.mozilla.org"),
  ],
  Messaging: [
    r("RabbitMQ Documentation", "https://www.rabbitmq.com/docs", "rabbitmq.com"),
    r("Apache Kafka Introduction", "https://kafka.apache.org/intro", "kafka.apache.org"),
    r("Amazon SQS Developer Guide", "https://docs.aws.amazon.com/AWSSQS/latest/developerguide/welcome.html", "docs.aws.amazon.com"),
  ],
  Storage: [
    r("Amazon S3 User Guide", "https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html", "docs.aws.amazon.com"),
    r("Cloudflare R2 Documentation", "https://developers.cloudflare.com/r2/", "developers.cloudflare.com"),
    r("MinIO Documentation", "https://min.io/docs/minio/linux/index.html", "min.io"),
  ],
  Reliability: [
    r("Resilience4j Circuit Breaker", "https://resilience4j.readme.io/docs/circuitbreaker", "resilience4j.readme.io"),
    r("NGINX Rate Limiting Module", "https://nginx.org/en/docs/http/ngx_http_limit_req_module.html", "nginx.org"),
    r("AWS Builders Library: Timeouts, Retries, Backoff", "https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/", "aws.amazon.com"),
  ],
  Observability: [
    r("Prometheus Introduction", "https://prometheus.io/docs/introduction/overview/", "prometheus.io"),
    r("OpenTelemetry Documentation", "https://opentelemetry.io/docs/", "opentelemetry.io"),
    r("Grafana Documentation", "https://grafana.com/docs/", "grafana.com"),
  ],
  "RAG Pipeline": [
    r("LlamaIndex Documentation", "https://docs.llamaindex.ai/en/stable/", "docs.llamaindex.ai"),
    r("LangChain: RAG Concepts", "https://python.langchain.com/docs/concepts/rag/", "python.langchain.com"),
    r("pgvector on GitHub", "https://github.com/pgvector/pgvector", "github.com"),
  ],
  "AI Safety & Evals": [
    r("NeMo Guardrails on GitHub", "https://github.com/NVIDIA/NeMo-Guardrails", "github.com"),
    r("Ragas Documentation", "https://docs.ragas.io/en/stable/", "docs.ragas.io"),
    r("OWASP Top 10 for LLM Applications", "https://owasp.org/www-project-top-10-for-large-language-model-applications/", "owasp.org"),
  ],
  "AI Inference": [
    r("vLLM Documentation", "https://docs.vllm.ai/en/latest/", "docs.vllm.ai"),
    r("Ollama on GitHub", "https://github.com/ollama/ollama", "github.com"),
    r("Hugging Face Inference Providers", "https://huggingface.co/docs/inference-providers/index", "huggingface.co"),
  ],
  "AI Training & RL": [
    r("Gymnasium Documentation", "https://gymnasium.farama.org/", "gymnasium.farama.org"),
    r("Stable Baselines3", "https://stable-baselines3.readthedocs.io/en/master/", "stable-baselines3.readthedocs.io"),
    r("Hugging Face TRL", "https://huggingface.co/docs/trl/index", "huggingface.co"),
  ],
};

const TYPE_RESOURCES: Record<string, GuideResource[]> = {
  client: [
    r("Using the Fetch API (MDN)", "https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch", "developer.mozilla.org"),
    r("MDN: REST architectural style", "https://developer.mozilla.org/en-US/docs/Web/API/REST", "developer.mozilla.org"),
    r("Postman Learning Center", "https://learning.postman.com/docs/introduction/overview/", "learning.postman.com"),
  ],
  "api-gateway": [
    r("Kong Gateway Documentation", "https://docs.konghq.com/gateway/latest/", "docs.konghq.com"),
    r("Amazon API Gateway Developer Guide", "https://docs.aws.amazon.com/apigateway/latest/developerguide/welcome.html", "docs.aws.amazon.com"),
    r("MDN: CORS", "https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS", "developer.mozilla.org"),
  ],
  "load-balancer": [
    r("NGINX HTTP Load Balancing", "https://nginx.org/en/docs/http/load_balancing.html", "nginx.org"),
    r("AWS Application Load Balancers", "https://docs.aws.amazon.com/elasticloadbalancing/latest/application/introduction.html", "docs.aws.amazon.com"),
    r("HAProxy Documentation", "https://docs.haproxy.org/", "docs.haproxy.org"),
  ],
  server: [
    r("Node.js HTTP Server API", "https://nodejs.org/api/http.html", "nodejs.org"),
    r("Express.js Documentation", "https://expressjs.com/", "expressjs.com"),
    r("Go net/http Package", "https://pkg.go.dev/net/http", "pkg.go.dev"),
  ],
  worker: [
    r("BullMQ Documentation", "https://docs.bullmq.io/", "docs.bullmq.io"),
    r("Celery Documentation", "https://docs.celeryq.dev/en/stable/", "docs.celeryq.dev"),
    r("Sidekiq Wiki", "https://github.com/sidekiq/sidekiq/wiki", "github.com"),
  ],
  serverless: [
    r("AWS Lambda Developer Guide", "https://docs.aws.amazon.com/lambda/latest/dg/welcome.html", "docs.aws.amazon.com"),
    r("Vercel Functions Documentation", "https://vercel.com/docs/functions", "vercel.com"),
    r("Cloudflare Workers Documentation", "https://developers.cloudflare.com/workers/", "developers.cloudflare.com"),
  ],
  database: [
    r("PostgreSQL Documentation", "https://www.postgresql.org/docs/current/index.html", "postgresql.org"),
    r("MySQL Reference Manual", "https://dev.mysql.com/doc/refman/8.4/en/", "dev.mysql.com"),
    r("SQLite Documentation", "https://www.sqlite.org/docs.html", "sqlite.org"),
  ],
  cache: [
    r("Redis Documentation", "https://redis.io/docs/latest/", "redis.io"),
    r("Memcached: About", "https://memcached.org/about", "memcached.org"),
    r("MDN: HTTP Caching", "https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching", "developer.mozilla.org"),
  ],
  cdn: [
    r("Cloudflare Cache Documentation", "https://developers.cloudflare.com/cache/", "developers.cloudflare.com"),
    r("Amazon CloudFront Developer Guide", "https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html", "docs.aws.amazon.com"),
    r("Fastly Documentation", "https://www.fastly.com/documentation", "fastly.com"),
  ],
  "rate-limiter": [
    r("NGINX Rate Limiting Module", "https://nginx.org/en/docs/http/ngx_http_limit_req_module.html", "nginx.org"),
    r("Cloudflare Rate Limiting Rules", "https://developers.cloudflare.com/waf/rate-limiting-rules/", "developers.cloudflare.com"),
    r("Token Bucket (Wikipedia)", "https://en.wikipedia.org/wiki/Token_bucket", "wikipedia.org"),
  ],
  "circuit-breaker": [
    r("Resilience4j Circuit Breaker", "https://resilience4j.readme.io/docs/circuitbreaker", "resilience4j.readme.io"),
    r("Polly Documentation", "https://www.polly.dev/", "polly.dev"),
    r("Circuit Breaker (Martin Fowler)", "https://martinfowler.com/bliki/CircuitBreaker.html", "martinfowler.com"),
  ],
  autoscaler: [
    r("Kubernetes Horizontal Pod Autoscaling", "https://kubernetes.io/docs/tasks/run-application/horizontal-pod-autoscale/", "kubernetes.io"),
    r("Amazon EC2 Auto Scaling", "https://docs.aws.amazon.com/autoscaling/ec2/userguide/as-what-is-auto-scaling.html", "docs.aws.amazon.com"),
    r("Karpenter Documentation", "https://karpenter.sh/docs/", "karpenter.sh"),
  ],
  "vector-database": [
    r("pgvector on GitHub", "https://github.com/pgvector/pgvector", "github.com"),
    r("Qdrant Documentation", "https://qdrant.tech/documentation/", "qdrant.tech"),
    r("Pinecone Documentation", "https://docs.pinecone.io/", "docs.pinecone.io"),
  ],
  "embedding-model": [
    r("OpenAI Embeddings Guide", "https://platform.openai.com/docs/guides/embeddings", "platform.openai.com"),
    r("Sentence Transformers", "https://sbert.net/", "sbert.net"),
    r("Cohere Embeddings Documentation", "https://docs.cohere.com/docs/embeddings", "docs.cohere.com"),
  ],
  retriever: [
    r("LlamaIndex RAG Concepts", "https://docs.llamaindex.ai/en/stable/getting_started/concepts/", "docs.llamaindex.ai"),
    r("LangChain Retrieval Concepts", "https://python.langchain.com/docs/concepts/retrieval/", "python.langchain.com"),
    r("Elasticsearch Documentation", "https://www.elastic.co/docs", "elastic.co"),
  ],
  reranker: [
    r("Cohere Rerank Documentation", "https://docs.cohere.com/docs/rerank-2", "docs.cohere.com"),
    r("Sentence Transformers Cross-Encoders", "https://sbert.net/examples/applications/cross-encoder/README.html", "sbert.net"),
    r("ColBERT on GitHub", "https://github.com/stanford-futuredata/ColBERT", "github.com"),
  ],
  agent: [
    r("Gymnasium Documentation", "https://gymnasium.farama.org/", "gymnasium.farama.org"),
    r("Stable Baselines3", "https://stable-baselines3.readthedocs.io/en/master/", "stable-baselines3.readthedocs.io"),
    r("Spinning Up in Deep RL (OpenAI)", "https://spinningup.openai.com/en/latest/", "spinningup.openai.com"),
  ],
  orchestrator: [
    r("LangGraph Documentation", "https://langchain-ai.github.io/langgraph/", "langchain-ai.github.io"),
    r("OpenAI Agents SDK (Python)", "https://openai.github.io/openai-agents-python/", "openai.github.io"),
    r("Building Effective Agents (Anthropic)", "https://docs.anthropic.com/en/docs/agents-and-tools/agent-cookbook", "docs.anthropic.com"),
  ],
  "semantic-cache": [
    r("RedisVL Semantic Cache", "https://docs.redisvl.com/en/latest/user_guide/llmcache.html", "docs.redisvl.com"),
    r("GPTCache on GitHub", "https://github.com/zilliztech/GPTCache", "github.com"),
    r("Redis Documentation", "https://redis.io/docs/latest/", "redis.io"),
  ],
  "replay-buffer": [
    r("Stable Baselines3 Buffers", "https://stable-baselines3.readthedocs.io/en/master/common/buffers.html", "stable-baselines3.readthedocs.io"),
    r("TorchRL Replay Buffers", "https://pytorch.org/rl/stable/reference/data.html", "pytorch.org"),
    r("Spinning Up: Experience Replay", "https://spinningup.openai.com/en/latest/", "spinningup.openai.com"),
  ],
  guardrails: [
    r("NeMo Guardrails on GitHub", "https://github.com/NVIDIA/NeMo-Guardrails", "github.com"),
    r("Guardrails AI Documentation", "https://www.guardrailsai.com/docs/introduction", "guardrailsai.com"),
    r("OWASP Top 10 for LLM Applications", "https://owasp.org/www-project-top-10-for-large-language-model-applications/", "owasp.org"),
  ],
  evals: [
    r("Ragas Documentation", "https://docs.ragas.io/en/stable/", "docs.ragas.io"),
    r("LangSmith Documentation", "https://docs.smith.langchain.com/", "docs.smith.langchain.com"),
    r("HELM (Stanford CRFM)", "https://crfm.stanford.edu/helm/latest/", "crfm.stanford.edu"),
  ],
  "fine-tuning": [
    r("Hugging Face TRL", "https://huggingface.co/docs/trl/index", "huggingface.co"),
    r("PyTorch Transfer Learning Tutorial", "https://pytorch.org/tutorials/beginner/transfer_learning_tutorial.html", "pytorch.org"),
    r("OpenAI Fine-tuning Guide", "https://platform.openai.com/docs/guides/fine-tuning", "platform.openai.com"),
  ],
  "rl-trainer": [
    r("Hugging Face TRL", "https://huggingface.co/docs/trl/index", "huggingface.co"),
    r("Stable Baselines3", "https://stable-baselines3.readthedocs.io/en/master/", "stable-baselines3.readthedocs.io"),
    r("Gymnasium Documentation", "https://gymnasium.farama.org/", "gymnasium.farama.org"),
  ],
  "document-chunker": [
    r("LlamaIndex Documents and Nodes", "https://docs.llamaindex.ai/en/stable/module_guides/loading/documents_and_nodes/", "docs.llamaindex.ai"),
    r("LangChain Text Splitters", "https://python.langchain.com/docs/concepts/text_splitters/", "python.langchain.com"),
    r("Unstructured Documentation", "https://unstructured.io/", "unstructured.io"),
  ],
  "citation-verifier": [
    r("Ragas Faithfulness Metric", "https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/", "docs.ragas.io"),
    r("TruLens Documentation", "https://www.trulens.org/", "trulens.org"),
    r("LangSmith Evaluation", "https://docs.smith.langchain.com/", "docs.smith.langchain.com"),
  ],
  "intent-classifier": [
    r("Hugging Face Sequence Classification", "https://huggingface.co/docs/transformers/tasks/sequence_classification", "huggingface.co"),
    r("SetFit on GitHub", "https://github.com/huggingface/setfit", "github.com"),
    r("spaCy Training a Model", "https://spacy.io/usage/training", "spacy.io"),
  ],
};

export function getCategoryGuide(category: string, name: string): CategoryGuide {
  const guide = CATEGORY_GUIDES[category];
  if (!guide) {
    return {
      overview: `${name} is a ${category} component in the Buildsys library.`,
      when: [`You need what a ${name} provides in a design.`, "The surrounding components pass work through it.", "Its behavior under load matters to the whole design."],
      watch: ["It becomes a bottleneck without a sized budget behind it.", "Its failure mode is not part of the design yet.", "It is copy-pasted into designs where a simpler component fits."],
    };
  }
  return {
    overview: guide.overview,
    when: guide.when,
    watch: guide.watch,
  };
}

export function getComponentResources(slug: string, category: string): GuideResource[] {
  const specific = TYPE_RESOURCES[slug] ?? [];
  const fallback = CATEGORY_RESOURCES[category] ?? [];
  const merged: GuideResource[] = [];
  for (const resource of [...specific, ...fallback]) {
    if (!merged.some((r) => r.url === resource.url)) merged.push(resource);
    if (merged.length === 3) break;
  }
  return merged;
}
