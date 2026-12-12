import type { ComponentDefinition } from "./domain";

export const componentRegistry: readonly ComponentDefinition[] = [
  {
    type: "client", name: "Client", category: "Compute", icon: "Monitor", description: "A person or application initiating requests.", configSchema: "client", defaultConfig: { traffic: "steady", trafficPeriodS: 60, burstSize: 10 },
    learning: { what: "The user or app that sends requests.", why: "Shows where traffic starts.", behavior: "Sends requests, waits, and may retry.", useCases: ["Web applications", "Mobile applications", "Internal tools"], pros: ["Makes request origins explicit"], cons: ["Not a server-side capacity component"], performance: "More retries mean more load on everything behind it.", failureScenarios: ["Retry storms", "Offline or stale devices"], realExamples: ["A browser calling a public API"] },
  },
  {
    type: "api-gateway", name: "API Gateway", category: "Networking", icon: "Network", description: "Routes requests and applies edge policies.", configSchema: "generic", defaultConfig: {},
    learning: { what: "The single front door to your backend.", why: "One place for routing, auth, and limits.", behavior: "Takes each request and forwards it to the right service.", useCases: ["Public APIs", "Mobile backends", "Protocol translation"], pros: ["Central policy point", "Simplifies clients"], cons: ["Can become a bottleneck", "Adds network hop"], performance: "Every request passes through it, so its speed sets a floor.", failureScenarios: ["Misrouting", "Capacity saturation", "Certificate outage"], realExamples: ["A REST gateway for web and mobile clients"] },
  },
  {
    type: "load-balancer", name: "Load Balancer", category: "Networking", icon: "Waypoints", description: "Distributes traffic across healthy instances.", configSchema: "replicas", defaultConfig: { replicas: 1 },
    learning: { what: "Splits traffic across several servers.", why: "More capacity, and no single server failure takes you down.", behavior: "Picks a healthy server for each request and skips broken ones.", useCases: ["Web tiers", "Service pools", "Regional failover"], pros: ["Reduces single-instance risk", "Improves throughput"], cons: ["Adds routing complexity", "Needs health checks"], performance: "Throughput grows with the number of healthy servers.", failureScenarios: ["Sticky-session dependence", "Health-check false negatives"], realExamples: ["An application load balancer across service replicas"] },
  },
  {
    type: "server", name: "Server", category: "Compute", icon: "Server", description: "Runs application logic and handles requests.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Runs your app code for each request.", why: "Keeps business logic off the client.", behavior: "Takes a request, does the work, sends a response.", useCases: ["Web APIs", "Business workflows", "Authentication"], pros: ["Flexible", "Direct control over behavior"], cons: ["Horizontal scaling requires external state design"], performance: "Slows down when CPU, memory, or its dependencies are busy.", failureScenarios: ["Dependency timeout", "Memory pressure", "Deploy regression"], realExamples: ["An account service behind an API gateway"] },
  },
  {
    type: "worker", name: "Worker", category: "Compute", icon: "Cog", description: "Processes asynchronous jobs.", configSchema: "replicas", defaultConfig: { replicas: 1 },
    learning: { what: "Runs background jobs from a queue.", why: "Keeps slow work out of the user's request.", behavior: "Takes a job, runs it, and marks it done or retries.", useCases: ["Email delivery", "Video processing", "Data enrichment"], pros: ["Smooths traffic", "Keeps responses fast"], cons: ["Adds delivery and retry semantics"], performance: "More workers clear the queue faster.", failureScenarios: ["Poison messages", "Retry loops", "Duplicate processing"], realExamples: ["Image processing workers behind a message queue"] },
  },
  {
    type: "serverless", name: "Serverless Function", category: "Compute", icon: "Zap", description: "Runs event-triggered code on demand.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Code that runs only when an event fires.", why: "No server to manage for occasional work.", behavior: "The platform starts copies as events arrive.", useCases: ["Webhooks", "Scheduled jobs", "Image transforms"], pros: ["Low operational surface", "Fine-grained scaling"], cons: ["Cold starts", "Provider limits"], performance: "The first call after idle is slow (cold start).", failureScenarios: ["Cold-start spikes", "Timeout loops", "Vendor throttling"], realExamples: ["An upload event function that creates thumbnails"] },
  },
  {
    type: "database", name: "Database", category: "Databases", icon: "Database", description: "Stores durable application records.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Stores your data safely on disk.", why: "Keeps data correct and recoverable.", behavior: "Saves records, answers queries, and runs transactions.", useCases: ["Accounts", "Orders", "Inventory"], pros: ["Strong consistency options", "Rich querying"], cons: ["Scaling writes is difficult", "Schema changes need care"], performance: "Slow queries, missing indexes, and too many connections hurt it.", failureScenarios: ["Connection exhaustion", "Slow queries", "Disk saturation"], realExamples: ["A PostgreSQL database for customer accounts"] },
  },
  {
    type: "read-replica", name: "Read Replica", category: "Databases", icon: "Copy", description: "Replicates a primary database for read scale.", configSchema: "replicas", defaultConfig: { replicas: 3 },
    learning: { what: "A read-only copy of the database.", why: "More read capacity without loading the primary.", behavior: "Copies changes from the primary and answers reads.", useCases: ["Read-heavy feeds", "Reporting", "Search pages"], pros: ["Improves read throughput", "May reduce primary load"], cons: ["Reads can lag", "Routing logic is required"], performance: "Reads can be a little behind the primary.", failureScenarios: ["Replication lag", "Replica promotion confusion"], realExamples: ["Read replicas for a catalog browsing workload"] },
  },
  {
    type: "cache", name: "Cache", category: "Caching", icon: "Gauge", description: "Keeps frequently used data close for fast reads.", configSchema: "cache", defaultConfig: { hitRatePct: 80 },
    learning: { what: "Keeps hot data in fast memory.", why: "Faster reads and less load on the database.", behavior: "Returns a hit, or fetches and stores it on a miss.", useCases: ["Session data", "Popular records", "Expensive query results"], pros: ["Fast", "Reduces downstream load"], cons: ["Stale data", "Cache invalidation complexity"], performance: "At 80% hits, the database sees only a fifth of reads.", failureScenarios: ["Cold cache", "Thundering herd", "Inconsistent invalidation"], realExamples: ["A Redis cache for product metadata"] },
  },
  {
    type: "message-queue", name: "Message Queue", category: "Messaging", icon: "ListEnd", description: "Buffers work or events for asynchronous delivery.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Holds work until a worker is free.", why: "Absorbs spikes and decouples services.", behavior: "Producers add messages; consumers take them one by one.", useCases: ["Job queues", "Event ingestion", "Command execution"], pros: ["Decouples systems", "Handles bursts"], cons: ["Delivery semantics need design"], performance: "A growing queue means consumers are too slow.", failureScenarios: ["Consumer lag", "Dead-letter growth", "Duplicate delivery"], realExamples: ["An order processing queue"] },
  },
  {
    type: "stream-broker", name: "Stream Broker", category: "Messaging", icon: "Workflow", description: "Moves durable ordered event streams.", configSchema: "generic", defaultConfig: {},
    learning: { what: "An ordered, replayable log of events.", why: "Many services can read the same events at their own pace.", behavior: "Appends events to partitions that consumers read in order.", useCases: ["Audit events", "Change feeds", "Activity tracking"], pros: ["Replayable", "Supports fan-out"], cons: ["Schema evolution is critical"], performance: "Throughput scales with partitions.", failureScenarios: ["Consumer offset corruption", "Partition imbalance"], realExamples: ["A stream of inventory events"] },
  },
  {
    type: "object-storage", name: "Object Storage", category: "Storage", icon: "PackageOpen", description: "Stores durable files and large objects.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Stores files and large blobs.", why: "Cheap, durable storage for images, video, and backups.", behavior: "Save and fetch whole objects by key.", useCases: ["Uploads", "Backups", "Static assets"], pros: ["Durable", "Elastic capacity"], cons: ["Not a database for small records"], performance: "Fast for big files, slow for many tiny ones.", failureScenarios: ["Public access misconfiguration", "Lifecycle deletion"], realExamples: ["S3-style storage for user uploads"] },
  },
  {
    type: "cdn", name: "CDN", category: "Networking", icon: "Globe2", description: "Caches and serves content near users.", configSchema: "cache", defaultConfig: { hitRatePct: 92 },
    learning: { what: "Servers near users that cache content.", why: "Faster pages and less traffic to your origin.", behavior: "Serves cached copies; misses go to the origin.", useCases: ["Images", "Static bundles", "Streaming assets"], pros: ["Global latency reduction", "Origin protection"], cons: ["Cache invalidation and correctness"], performance: "Hit rate decides how much the origin is spared.", failureScenarios: ["Stale cache", "Origin outage", "Cache-key bloat"], realExamples: ["A CDN for static application assets"] },
  },
  {
    type: "rate-limiter", name: "Rate Limiter", category: "Reliability", icon: "GaugeCircle", description: "Constrains request rates per caller or endpoint.", configSchema: "ratelimit", defaultConfig: { rateLimitRps: 100, burst: 100 },
    learning: { what: "Caps how many requests a caller can make.", why: "Stops one caller from overloading the system.", behavior: "Allows requests up to a limit and rejects the rest.", useCases: ["Public APIs", "Login", "Cost-sensitive operations"], pros: ["Protects capacity", "Reduces abuse"], cons: ["Distributed state and policy tuning"], performance: "Rejected requests are cheap, so the backend stays healthy.", failureScenarios: ["Limiter outage", "Counter partition drift"], realExamples: ["A token-bucket limiter for API keys"] },
  },
  {
    type: "circuit-breaker", name: "Circuit Breaker", category: "Reliability", icon: "ShieldAlert", description: "Stops calls after repeated dependency failures.", configSchema: "breaker", defaultConfig: { errorThresholdPct: 50, windowSec: 5, cooldownSec: 3, halfOpenProbes: 3 },
    learning: { what: "Stops calling a dependency that keeps failing.", why: "Fail fast instead of piling up waiting requests.", behavior: "Opens after repeated failures, then tests again later.", useCases: ["External APIs", "Databases", "Third-party services"], pros: ["Prevents cascading failure", "Provides fast rejection"], cons: ["False positives need tuning"], performance: "Saves threads and time while a dependency is down.", failureScenarios: ["Premature opening", "Uncontrolled half-open probe volume"], realExamples: ["A breaker around a payment provider"] },
  },
  {
    type: "autoscaler", name: "Autoscaler", category: "Compute", icon: "Scaling", description: "Adds or removes instances as load changes.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Adds or removes servers as load changes.", why: "Pay for capacity only when you need it.", behavior: "Watches load and changes the server count.", useCases: ["Web tiers", "Worker pools", "Daily traffic cycles"], pros: ["Saves cost at low load", "Absorbs gradual growth"], cons: ["Reacts late to sudden spikes", "Warm-up lag"], performance: "New servers take time to start, so spikes still hurt briefly.", failureScenarios: ["Scaling too slowly for a spike", "Flapping between sizes"], realExamples: ["A cloud autoscaling group behind a load balancer"] },
  },
  {
    type: "region-router", name: "Region Router", category: "Networking", icon: "Earth", description: "Sends traffic to the nearest healthy region.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Sends users to the nearest healthy region.", why: "Lower latency and survives a region outage.", behavior: "Picks a region by location and health.", useCases: ["Global products", "Disaster recovery", "Data residency"], pros: ["Regional fault isolation", "Lower global latency"], cons: ["Cross-region data consistency", "Higher cost"], performance: "Failover moves all traffic to the remaining regions.", failureScenarios: ["Failover overloads the surviving region", "Stale health data"], realExamples: ["Geo DNS routing across two cloud regions"] },
  },
  {
    type: "sharded-database", name: "Sharded Database", category: "Databases", icon: "Grid3x3", description: "Splits data across partitions by key.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A database split into pieces by key.", why: "Scales writes past one machine.", behavior: "Each key lives on one shard.", useCases: ["Large user tables", "Multi-tenant SaaS", "High write volume"], pros: ["Horizontal write scaling", "Smaller failure blast radius"], cons: ["Cross-shard queries are hard", "Resharding is costly"], performance: "One popular key can overload a single shard.", failureScenarios: ["Hot key overloads one shard", "Uneven key distribution"], realExamples: ["User data partitioned by user ID"] },
  },
  {
    type: "search-index", name: "Search Index", category: "Databases", icon: "Search", description: "Answers full-text and filtered queries.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Finds records by text and filters.", why: "Fast search the main database can't do well.", behavior: "Builds an index from your data and queries it.", useCases: ["Product search", "Log search", "Autocomplete"], pros: ["Fast relevance queries", "Rich filtering"], cons: ["Index lag behind the source", "Heavy memory use"], performance: "New data shows up after a short indexing delay.", failureScenarios: ["Stale index", "Expensive queries saturating nodes"], realExamples: ["Elasticsearch behind a catalog search page"] },
  },
  {
    type: "time-series-database", name: "Time-Series Database", category: "Observability", icon: "Activity", description: "Stores timestamped metrics and events.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Stores values over time, like metrics.", why: "Fast writes and time-range queries.", behavior: "Appends timestamped points and rolls them up.", useCases: ["Metrics", "IoT telemetry", "Monitoring dashboards"], pros: ["High write rates", "Efficient range queries"], cons: ["Poor fit for relational data", "High-cardinality cost"], performance: "Too many unique labels slow it down.", failureScenarios: ["Cardinality explosion", "Ingest backlog"], realExamples: ["Prometheus storing service metrics"] },
  },
  {
    type: "graph-database", name: "Graph Database", category: "Databases", icon: "Share2", description: "Stores entities and their relationships.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Stores things and the links between them.", why: "Fast queries about relationships.", behavior: "Follows links from one node to the next.", useCases: ["Social graphs", "Recommendations", "Fraud detection"], pros: ["Fast multi-hop traversals", "Natural relationship model"], cons: ["Harder to scale horizontally", "Specialized query language"], performance: "Deep or wide traversals get expensive.", failureScenarios: ["Supernode traversals", "Unbounded query depth"], realExamples: ["A friends-of-friends recommendation query"] },
  },
  {
    type: "cold-storage", name: "Cold Storage", category: "Storage", icon: "Snowflake", description: "Archives rarely read data cheaply.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Very cheap storage for rarely read data.", why: "Keep old data for years at low cost.", behavior: "Writes are easy; reads can take minutes or hours.", useCases: ["Backups", "Compliance archives", "Old logs"], pros: ["Very low cost", "Durable"], cons: ["Slow, costly retrieval"], performance: "Cheap to keep, slow and costly to read back.", failureScenarios: ["Restore takes longer than the outage allows"], realExamples: ["Glacier-class archive storage for backups"] },
  },
  {
    type: "vector-database", name: "Vector Database", category: "AI Infrastructure", icon: "Sparkles", description: "Finds similar items by embedding.", configSchema: "generic", defaultConfig: { indexSizeK: 1000, recallTargetPct: 90, vectorDims: 1536, quantizationTier: "float32" },
    learning: { what: "Finds items similar to a query.", why: "Powers semantic search and recommendations.", behavior: "Stores embeddings and returns the nearest ones. Query cost is serviceMs × log2(2+K) / (1−recall).", useCases: ["Semantic search", "Retrieval-augmented generation", "Recommendations"], pros: ["Similarity search at scale"], cons: ["Approximate results", "Index rebuild cost"], performance: "Below ~200,000 tokens of knowledge, in-prompt context + prompt caching usually beats building this at all. At small scale, pgvector in Postgres is the honest default. Recall vs ef: measure on your corpus.", failureScenarios: ["Recall drop after index changes", "Memory exhaustion"], realExamples: ["Document retrieval for a support chatbot"] },
  },
  {
    type: "pub-sub", name: "Pub/Sub", category: "Messaging", icon: "Radio", description: "Fans one message out to many subscribers.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Sends each message to every subscriber.", why: "One event can trigger many services.", behavior: "Publishers post to a topic; all subscribers get a copy.", useCases: ["Notifications", "Event fan-out", "Cache invalidation"], pros: ["Loose coupling", "Easy fan-out"], cons: ["Slow subscribers fall behind", "Ordering is limited"], performance: "Work multiplies with the number of subscribers.", failureScenarios: ["Subscriber backlog", "Duplicate delivery"], realExamples: ["An order-placed event consumed by email and analytics"] },
  },
  {
    type: "websocket-gateway", name: "WebSocket Gateway", category: "Networking", icon: "Cable", description: "Holds long-lived connections for real-time updates.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Keeps live connections open to clients.", why: "Push updates instantly, like chat or live scores.", behavior: "Holds each connection and forwards messages both ways.", useCases: ["Chat", "Live dashboards", "Multiplayer games"], pros: ["Low-latency push", "Less polling traffic"], cons: ["Connection count limits", "Harder load balancing"], performance: "Limited by how many open connections it can hold.", failureScenarios: ["Reconnect storms after a restart", "Connection exhaustion"], realExamples: ["A chat service pushing new messages"] },
  },
  {
    type: "sidecar", name: "Sidecar Proxy", category: "Networking", icon: "Container", description: "Runs beside a service to handle network concerns.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A helper that runs next to each service.", why: "Handles retries, TLS, and metrics without app code.", behavior: "Every call in and out passes through it.", useCases: ["Service meshes", "mTLS", "Traffic shaping"], pros: ["Consistent policy", "No code changes"], cons: ["Extra hop per call", "Resource overhead"], performance: "Adds a small delay to each call.", failureScenarios: ["Misconfigured retries amplify load", "Proxy crash takes the service offline"], realExamples: ["Envoy sidecars in a service mesh"] },
  },
  {
    type: "cron-scheduler", name: "Cron Scheduler", category: "Compute", icon: "Clock", description: "Triggers jobs on a fixed schedule.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Starts jobs on a schedule.", why: "Runs reports, cleanups, and syncs automatically.", behavior: "Fires jobs at set times.", useCases: ["Nightly reports", "Data cleanup", "Billing runs"], pros: ["Simple", "Predictable"], cons: ["Creates bursts on the hour", "Missed runs need handling"], performance: "Many jobs at the same time cause load spikes.", failureScenarios: ["Every job firing at midnight", "Overlapping runs"], realExamples: ["A nightly invoice generation job"] },
  },
  {
    type: "bulkhead", name: "Bulkhead", category: "Reliability", icon: "Columns3", description: "Isolates capacity so one caller cannot starve others.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Gives each caller its own share of capacity.", why: "One slow caller can't starve the others.", behavior: "Splits slots into separate pools.", useCases: ["Per-tenant isolation", "Per-dependency thread pools"], pros: ["Contains failures", "Protects critical paths"], cons: ["Idle reserved capacity", "Sizing needs tuning"], performance: "Idle pools can't lend capacity to busy ones.", failureScenarios: ["Pools sized too small reject healthy traffic"], realExamples: ["Separate connection pools for payments and search"] },
  },
  {
    type: "retry-queue", name: "Retry Queue", category: "Reliability", icon: "RotateCw", description: "Retries failed work later with backoff.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Retries failed work later, with growing delays.", why: "Recovers from brief failures without hammering.", behavior: "Holds failed jobs and retries them after a delay.", useCases: ["Webhook delivery", "Payment retries", "Email sending"], pros: ["Survives transient faults", "Spreads retry load"], cons: ["Delayed completion", "Needs idempotent work"], performance: "Spreads retries out so they don't cause a spike.", failureScenarios: ["Retry storms", "Dead-letter growth"], realExamples: ["Webhook retries with exponential backoff"] },
  },
  {
    type: "transcoder", name: "Transcoder", category: "Compute", icon: "Film", description: "Converts media into other formats.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Converts video or audio into other formats.", why: "Makes media playable on every device.", behavior: "Takes a file and outputs new versions.", useCases: ["Video uploads", "Streaming renditions", "Podcast processing"], pros: ["Device compatibility", "Adaptive bitrate"], cons: ["CPU and cost heavy", "Long job times"], performance: "CPU-heavy; long files take a long time.", failureScenarios: ["Queue backlog after an upload spike", "Corrupt input files"], realExamples: ["Generating HLS renditions after a video upload"] },
  },
  {
    type: "edge-compute", name: "Edge Compute", category: "Networking", icon: "Cloud", description: "Runs code at edge locations near users.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Runs code on servers near users.", why: "Lower latency for simple logic.", behavior: "Handles requests at the edge without reaching the origin.", useCases: ["Personalization", "Auth checks", "A/B routing"], pros: ["Low latency", "Origin offload"], cons: ["Limited runtime and state"], performance: "Fast, but limited in memory and run time.", failureScenarios: ["Edge logic bug served globally", "Stale edge config"], realExamples: ["Edge functions rewriting requests by country"] },
  },
  {
    type: "write-behind-cache", name: "Write-Behind Cache", category: "Caching", icon: "PenLine", description: "Acknowledges writes fast and flushes them later.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Saves writes in memory, then writes to the database later.", why: "Fast writes and fewer database calls.", behavior: "Confirms writes right away and flushes them in batches.", useCases: ["Counters", "Activity tracking", "Session updates"], pros: ["Fast writes", "Batches database load"], cons: ["Data loss risk on crash", "Read-your-writes complexity"], performance: "Unflushed writes are lost if it crashes.", failureScenarios: ["Crash loses unflushed writes", "Buffer overflow"], realExamples: ["View counters buffered in Redis"] },
  },
  {
    type: "load-shedder", name: "Load Shedder", category: "Reliability", icon: "TrendingDown", description: "Drops excess requests to protect the system.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Drops extra requests when the system is full.", why: "Keeps the system up for the requests it does accept.", behavior: "Rejects work above a set limit.", useCases: ["Traffic spikes", "Protecting databases", "Priority traffic"], pros: ["Prevents collapse", "Fast rejection"], cons: ["Some users see errors"], performance: "Some users get errors so others get fast answers.", failureScenarios: ["Shedding too early", "Dropping important traffic"], realExamples: ["Rejecting low-priority API calls during a spike"] },
  },
  {
    type: "observability", name: "Observability", category: "Observability", icon: "Activity", description: "Samples traces and metrics from live traffic.", configSchema: "generic", defaultConfig: { sampleRatePct: 100, overheadMs: 0 },
    learning: { what: "A tap that records what happened on each request.", why: "You cannot debug or judge a system you cannot see.", behavior: "Samples a share of requests and adds a small recording delay. OpenTelemetry GenAI attributes live in the pipeline, not in this tap.", useCases: ["Request traces", "Latency dashboards", "Error budgets"], pros: ["Independent of the app code", "Sampling keeps cost down"], cons: ["Unsampled requests leave no trace", "Overhead is pipeline-specific"], performance: "At 100% sample and 0 ms overhead, downstream throughput matches an unwired path.", failureScenarios: ["Sampling too low to catch rare faults", "Trace export saturating the tap"], realExamples: ["An OpenTelemetry collector in front of a model gateway"] },
  },
  {
    type: "evals", name: "Evals", category: "AI Infrastructure", icon: "Gauge", description: "Samples traffic and scores it with a judge.", configSchema: "generic", defaultConfig: { sampleRatePct: 10, tokensPerEval: 1000, judgeMsPerEval: 0, judgePricePer1M: 8 },
    learning: { what: "A sampler that scores a share of live answers.", why: "Quality needs a measured sample, not a vibe.", behavior: "On a roll below the sample rate it books a scored eval and adds judge delay. Inline scoring is delay plus cost; offline evals are Cron → Queue → Worker → Inference.", useCases: ["Online quality checks", "Judge sampling", "Release gates"], pros: ["Catches regressions early", "Cost scales with sample rate"], cons: ["Unsampled answers are invisible", "Judge cost at full token price"], performance: "At 10% sample and 1000 rps, scored rate is about 100/s. Cost = scored × tokens × price / 1e6.", failureScenarios: ["Sample too small for rare failures", "Judge latency saturating the sampler"], realExamples: ["A 1% judge on production chat traces"] },
  },
  {
    type: "guardrails", name: "Guardrails", category: "AI Infrastructure", icon: "ShieldAlert", description: "Screens prompts and answers before they continue.", configSchema: "generic", defaultConfig: { attackSharePct: 1, detectionPct: 95, falsePositivePct: 4 },
    learning: { what: "A gate that blocks unsafe requests.", why: "The model that answers should not also police itself.", behavior: "Two rolls: is this an attack, and did the screen catch it or false-positive a benign one. Blocked requests never reach downstream. Place it twice for input and output.", useCases: ["Prompt injection screens", "Output policy checks", "Abuse gates"], pros: ["Stops known attack classes", "Independent of the model"], cons: ["False positives need human review", "Misses novel attacks"], performance: "The false-positive rate, not latency, sizes the human-review queue.", failureScenarios: ["High FPR floods review", "Screen crash fails requests as crashed"], realExamples: ["Llama Guard in front of a chat API"] },
  },
  {
    type: "pii-redaction", name: "PII Redaction", category: "AI Infrastructure", icon: "Fingerprint", description: "Masks or vaults personal data before it leaves.", configSchema: "generic", defaultConfig: { entitiesPerRequest: 2, detectionRecallPct: 90, overRedactPct: 5, tokensApprox: 500, msPerToken: 0.01, vaultEnabled: "off" },
    learning: { what: "A transform that strips personal data from text.", why: "Logs, prompts, and retrieval should not carry raw PII.", behavior: "Always forwards the request. Leak chance is a labelled sim choice: entities/10 × (1 − recall). Over-redact is a second roll. Vault on stores pseudonyms instead of masks.", useCases: ["Pre-ingestion", "Pre-LLM egress", "Pre-logging"], pros: ["Same kind, three placements", "Never drops the call"], cons: ["Recall vs over-redact trade-off", "Unmeasured latency"], performance: "Surcharge is tokens × ms/token. Redaction trades leaks against over-redaction; the knob pair is the whole design.", failureScenarios: ["Low recall leaks entities", "Over-redact breaks downstream parsers"], realExamples: ["A Presidio-style screen before a vector ingest"] },
  },
  {
    type: "inference-service", name: "Inference Service", category: "AI Infrastructure", icon: "BrainCircuit", description: "Runs a model: hosted API or self-hosted GPU.", configSchema: "generic", defaultConfig: { inferenceMode: "selfHosted", modelCard: "llama31-8b", precision: "fp16", gpuTier: "h100", promptTokens: 1000, outputTokens: 500, kvPoolGiB: 60, maxBatchSeqs: 0, mfuPct: 40, speculativeDraft: "off", hostedLatencyMs: 800, inputPricePer1M: 0, outputPricePer1M: 0, gpuHourUsd: 0 },
    learning: { what: "Turns prompts into tokens on a GPU or a hosted API.", why: "Every AI app pays here: TTFT, TPOT, and KV memory.", behavior: "Self-hosted: reserve KV for prompt+output, admit if the pool and batch allow, else queue. Duration is prefill plus output × step time. Hosted: ignore KV, draw latency from the hosted knob. Tokens/sec without batch, hardware, and TTFT/TPOT split is meaningless.", useCases: ["Chat APIs", "Batch generation", "Self-hosted models"], pros: ["KV cliff is visible", "TTFT and TPOT stay separate"], cons: ["Phase A freezes the batch at start", "Hosted latency is a placeholder"], performance: "60 GiB and 8B: 4k context ≈ 120 sequences, 128k ≈ 3. TPOT is the step time, never divided by batch.", failureScenarios: ["KV pool full queues new sequences", "Long context collapses concurrency"], realExamples: ["An 8B chat model on one H100", "HyDE rewrite: nDCG@10 44.5 → 61.3 on DL19. RAG-Fusion 1.77× is one deployment, n=10."] },
  },
  {
    type: "embedding-model", name: "Embedding Model", category: "AI Infrastructure", icon: "Binary", description: "Turns text into vectors for search.", configSchema: "generic", defaultConfig: { tokensPerRequest: 500, msPerToken: 0.01, dims: 1536, pricePer1M: 0.02 },
    learning: { what: "Turns text into a vector of numbers.", why: "Vector search needs embeddings, not raw text.", behavior: "Serves each request with delay = tokens × ms/token. Dimension is informational and must match the Vector DB.", useCases: ["RAG ingest", "Semantic search", "Clustering"], pros: ["Simple serve plus surcharge", "Price is list-citable"], cons: ["p95 unmeasured", "Dims mismatch breaks retrieval"], performance: "1536-dim float32 ≈ 6,144 B/vector ≈ 61 GB per 10M vectors.", failureScenarios: ["Token count doubling doubles service time", "Price 0 looks free"], realExamples: ["OpenAI text-embedding-3-small at $0.02/1M tokens"] },
  },
  {
    type: "retriever", name: "Hybrid Retriever", category: "AI Infrastructure", icon: "Search", description: "Combines dense and BM25 retrieval.", configSchema: "generic", defaultConfig: { retrieverMode: "hybrid", contextualEmbeddings: true, baseFailurePct: 5.7, denseQueryMs: 50, bm25QueryMs: 5, fusionMs: 1 },
    learning: { what: "Retrieves passages with dense search, optionally plus BM25.", why: "Embeddings miss exact-match codes, IDs, and names. BM25 is not optional garnish.", behavior: "Serves locally. Downstream wires to Vector DB / Search Index are annotation, not extra calls. Failure ladder: 5.7% → 3.7% contextual → 2.9% hybrid.", useCases: ["RAG retrieval", "Hybrid search", "Support bots"], pros: ["One latency model", "Ladder is measurable"], cons: ["Does not re-run vectordb corpus formula"], performance: "Hybrid mean = dense + BM25 + fusion.", failureScenarios: ["Dense-only miss on IDs", "Turning contextual off raises fail-est"], realExamples: ["Anthropic contextual retrieval setup"] },
  },
  {
    type: "human-review", name: "Human Review Queue", category: "Messaging", icon: "UserCheck", description: "People review flagged items; the queue waits.", configSchema: "generic", defaultConfig: { reviewSec: 120, escalateAfterSec: 0, accuracyPct: 98, capacity: 5 },
    learning: { what: "A worker pool whose slots are people.", why: "Review waits indefinitely unless you set an escalation deadline.", behavior: "Pulls from the queue. Review time is deterministic. Escalation 0 means never. Crash loses in-flight reviews; the source queue survives.", useCases: ["Guardrail false positives", "Label review", "Appeals"], pros: ["Backlog is the honest headline", "Staffing follows Little's law"], cons: ["Review time is unmeasured", "Accuracy is display-only"], performance: "reviewers ≥ flag rate × review time.", failureScenarios: ["One reviewer cannot keep up", "Escalation rejects at the deadline"], realExamples: ["A human queue behind a moderation screen"] },
  },
  {
    type: "fine-tuning", name: "Fine-tuning", category: "AI Infrastructure", icon: "GraduationCap", description: "Trains a model from a queued job.", configSchema: "generic", stage: "advanced", defaultConfig: { trainingTokens: 10000000, epochs: 3, tokPerSecPerGpu: 20000, pricePer1M: 0, checkpointEveryFrac: 0.25, capacity: 2 },
    learning: { what: "A pull worker whose job is a training run.", why: "Fine-tune time is tokens × epochs divided by GPU throughput.", behavior: "Pulls a job, holds a GPU slot for the computed duration, then emits checkpoint copies. Cost books on completion.", useCases: ["Domain adaptation", "Checkpointed training", "Batch GPU jobs"], pros: ["Duration is the formula", "Checkpoints are detached"], cons: ["tok/s is an assumption", "Price defaults to unpriced"], performance: "10M tokens × 3 epochs / (20000 tok/s × 2 GPUs) = 750 s.", failureScenarios: ["One GPU doubles the job", "Crash loses the in-flight run; the queue survives"], realExamples: ["A queued fine-tune writing checkpoints to object storage"] },
  },
  {
    type: "kv-router", name: "KV Router", category: "AI Infrastructure", icon: "Waypoints", description: "Sends a request toward a replica that may already hold the prefix.", configSchema: "generic", stage: "advanced", defaultConfig: {},
    learning: { what: "A load balancer alias for prefix-aware routing.", why: "A prefix hit skips prefill. On 8B H100 that is about 166 ms at 4k, and about 1449 ms if the alternative is a full miss path the scenario sets.", behavior: "Same machine as Load Balancer. Least-loaded pick. The residency scorer is not in this build.", useCases: ["Multi-replica inference", "Prefix reuse", "Session stickiness"], pros: ["Uses the existing balancer", "Hit worth is derived from prefill"], cons: ["No KV residency map yet"], performance: "Hit worth ≈ prefill seconds × 1000.", failureScenarios: ["Cold replica pays full prefill", "Scorer stays blocked until an engine patch is approved"], realExamples: ["Two inference replicas behind one router"] },
  },
  {
    type: "semantic-cache", name: "Semantic Cache", category: "Caching", icon: "Sparkles", description: "Caches answers by meaning, using the cache substrate.", configSchema: "cache", stage: "advanced", defaultConfig: { hitRatePct: 0 },
    learning: { what: "A cache alias whose hit rate is a probability you set.", why: "Semantic hits are not exact-key hits. Production hit rates are unmeasured here.", behavior: "Same machine as Cache. Keyed or probabilistic substrate. Marketing hit rates are not defaults.", useCases: ["Repeated questions", "FAQ answers", "Prompt reuse"], pros: ["Reuses cache latency", "Hit rate stays a knob"], cons: ["False hits return the wrong answer", "No embedding similarity in the engine"], performance: "Unmeasured. Start the hit-rate slider at 0.", failureScenarios: ["A near-duplicate returns a stale answer", "TTL expires the semantic entry"], realExamples: ["A cache in front of an inference service"] },
  },
  {
    type: "reranker", name: "Reranker", category: "AI Infrastructure", icon: "ListOrdered", description: "Reorders retrieved candidates by relevance.", configSchema: "generic", defaultConfig: { candidates: 150, keepTopK: 20, tokensPerPair: 500, msPerToken: 0.002, pricePer1M: 0.05, inputFailurePct: 2.9, rerankFactor: 0.655 },
    learning: { what: "Scores candidate passages and keeps the best.", why: "Buys the last point of failure reduction.", behavior: "Delay = candidates × tokens × ms/token. Downstream wires are annotation. Failure est = input × 0.655.", useCases: ["RAG rerank", "Search ranking", "Support retrieval"], pros: ["2.9% → 1.9% modelled failure", "Cost is arithmetic on a list price"], cons: ["Bills per candidate token", "ms/token unmeasured"], performance: "Defaults: 150 × 500 tok × $0.05/1M = $0.00375/query.", failureScenarios: ["Too many candidates saturates slots", "keepTopK is display-only"], realExamples: ["Voyage rerank-3 list $0.05/1M"] },
  },
  {
    type: "ai-gateway", name: "AI Gateway", category: "AI Infrastructure", icon: "Route", description: "Front door for model routing, limits, and spend.", configSchema: "generic", defaultConfig: { authFailRatePct: 0, budgetUsdPerWindow: 0, budgetWindowSec: 3600, flushIntervalSec: 60, requestCostUsd: 0, abuseBlockAbovePct: 90, abuseChallengeAbovePct: 50, challengeMs: 0 },
    learning: { what: "The API gateway alias, used as the AI front door.", why: "One place for routing, abuse bands, and a spend cap.", behavior: "Same machine as API Gateway. Edge weights split easy/hard traffic across Inference nodes - classification is the split, not a per-request model. Spend cap deducts once per request. Abuse bands: allow / challenge / block on a uniform score roll.", useCases: ["Model routing", "Spend caps", "Abuse screens"], pros: ["Weighted split", "Cap overshoot is visible"], cons: ["Prices 0 make the cap inert", "Score distribution unmeasured"], performance: "LiteLLM mock knee: p99 overhead 47 ms at 100 RPS/pod → 651 ms at 200. Teach the knee, not the absolute. Worst-case cap overshoot ≈ rps × flush × $/request ($60 at 100 rps × 60 s × $0.01).", failureScenarios: ["Cap rejects after the window fills", "Block band never reaches downstream"], realExamples: ["LiteLLM proxy in front of two model tiers"] },
  },
  {
    type: "orchestrator", name: "Orchestrator", category: "AI Infrastructure", icon: "Workflow", description: "Coordinates multi-step agent workflows.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A service alias that runs a workflow of steps.", why: "Prefer workflows before autonomy.", behavior: "Same machine as Server. Each step multiplies failure: 0.95^10 ≈ 0.60, 0.95^20 ≈ 0.36. The engine hop ceiling is 32.", useCases: ["Tool loops", "Multi-step agents", "Evaluator loops"], pros: ["Reuses service slots", "Makes compounding failure visible"], cons: ["No step telemetry yet"], performance: "Success compounds as p^steps.", failureScenarios: ["Long loops collapse success", "Hitting the 32-hop ceiling"], realExamples: ["A planner calling tools then a model"] },
  },
  {
    type: "tool-executor", name: "Tool Executor", category: "AI Infrastructure", icon: "Cog", description: "Runs tool calls off the request path.", configSchema: "replicas", defaultConfig: { replicas: 1 },
    learning: { what: "A worker alias that executes tools.", why: "Tools should not block the model thread.", behavior: "Same machine as Worker. Pulls jobs and runs them with worker slots.", useCases: ["Search tools", "Code sandboxes", "Fetch tools"], pros: ["Reuses worker pull discipline"], cons: ["Queue delay is the tool delay"], performance: "Throughput is reviewers-style: slots × 1/service time.", failureScenarios: ["Tool backlog", "Crash loses in-flight jobs; the queue survives"], realExamples: ["A worker pool running web search"] },
  },
];

export function getComponentDefinition(type: string): ComponentDefinition | undefined {
  return componentRegistry.find((component) => component.type === type);
}

export function getRegistryIconName(type: string): string {
  return getComponentDefinition(type)?.icon ?? "Box";
}

export const registryCategories = ["Compute", "Networking", "Databases", "Caching", "Messaging", "Storage", "Reliability", "Observability", "AI Infrastructure"] as const;
