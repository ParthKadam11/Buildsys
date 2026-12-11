import type { ComponentDefinition } from "./domain";

export const componentRegistry: readonly ComponentDefinition[] = [
  {
    type: "client", name: "Client", category: "Compute", icon: "Monitor", description: "A person or application initiating requests.", configSchema: "client", defaultConfig: { traffic: "steady", trafficPeriodS: 60, burstSize: 10 },
    learning: { what: "A client creates demand by sending requests to a system.", why: "Model the origin of traffic and user-facing behavior.", behavior: "Clients wait, retry, and consume responses according to their own protocol.", useCases: ["Web applications", "Mobile applications", "Internal tools"], pros: ["Makes request origins explicit"], cons: ["Not a server-side capacity component"], performance: "Client-side concurrency and retry behavior influence upstream load.", failureScenarios: ["Retry storms", "Offline or stale devices"], realExamples: ["A browser calling a public API"] },
  },
  {
    type: "api-gateway", name: "API Gateway", category: "Networking", icon: "Network", description: "Routes requests and applies edge policies.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A gateway is the controlled entry point to backend services.", why: "Centralize routing, authentication, and edge protection.", behavior: "It accepts traffic, selects a route, and forwards a request to the appropriate service.", useCases: ["Public APIs", "Mobile backends", "Protocol translation"], pros: ["Central policy point", "Simplifies clients"], cons: ["Can become a bottleneck", "Adds network hop"], performance: "Gateway latency and capacity directly affect every request.", failureScenarios: ["Misrouting", "Capacity saturation", "Certificate outage"], realExamples: ["A REST gateway for web and mobile clients"] },
  },
  {
    type: "load-balancer", name: "Load Balancer", category: "Networking", icon: "Waypoints", description: "Distributes traffic across healthy instances.", configSchema: "replicas", defaultConfig: { replicas: 1 },
    learning: { what: "A load balancer spreads work across multiple targets.", why: "Improve availability and use capacity efficiently.", behavior: "It selects a target using a balancing policy and removes unhealthy targets.", useCases: ["Web tiers", "Service pools", "Regional failover"], pros: ["Reduces single-instance risk", "Improves throughput"], cons: ["Adds routing complexity", "Needs health checks"], performance: "Throughput depends on algorithm, pool health, and connection reuse.", failureScenarios: ["Sticky-session dependence", "Health-check false negatives"], realExamples: ["An application load balancer across service replicas"] },
  },
  {
    type: "server", name: "Server", category: "Compute", icon: "Server", description: "Runs application logic and handles requests.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A server executes application behavior in response to requests.", why: "Separate request handling and business logic from clients.", behavior: "It validates input, performs work, and returns a response.", useCases: ["Web APIs", "Business workflows", "Authentication"], pros: ["Flexible", "Direct control over behavior"], cons: ["Horizontal scaling requires external state design"], performance: "Latency is affected by CPU, dependencies, concurrency, and I/O.", failureScenarios: ["Dependency timeout", "Memory pressure", "Deploy regression"], realExamples: ["An account service behind an API gateway"] },
  },
  {
    type: "worker", name: "Worker", category: "Compute", icon: "Cog", description: "Processes asynchronous jobs.", configSchema: "replicas", defaultConfig: { replicas: 1 },
    learning: { what: "A worker consumes asynchronous work from a queue.", why: "Move expensive or background work outside request latency.", behavior: "It claims jobs, executes them, and acknowledges success or retries.", useCases: ["Email delivery", "Video processing", "Data enrichment"], pros: ["Smooths traffic", "Keeps responses fast"], cons: ["Adds delivery and retry semantics"], performance: "Queue depth determines delay; concurrency determines throughput.", failureScenarios: ["Poison messages", "Retry loops", "Duplicate processing"], realExamples: ["Image processing workers behind a message queue"] },
  },
  {
    type: "serverless", name: "Serverless Function", category: "Compute", icon: "Zap", description: "Runs event-triggered code on demand.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A serverless function runs a small unit of code in response to an event.", why: "Avoid managing a continuously running server for intermittent work.", behavior: "The platform scales invocations and manages execution infrastructure.", useCases: ["Webhooks", "Scheduled jobs", "Image transforms"], pros: ["Low operational surface", "Fine-grained scaling"], cons: ["Cold starts", "Provider limits"], performance: "Cost and latency depend on concurrency, runtime, and cold starts.", failureScenarios: ["Cold-start spikes", "Timeout loops", "Vendor throttling"], realExamples: ["An upload event function that creates thumbnails"] },
  },
  {
    type: "database", name: "Database", category: "Databases", icon: "Database", description: "Stores durable application records.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A database is a durable source of structured application state.", why: "Preserve correctness, relationships, and recoverability.", behavior: "It indexes and persists records, executes queries, and enforces transaction semantics.", useCases: ["Accounts", "Orders", "Inventory"], pros: ["Strong consistency options", "Rich querying"], cons: ["Scaling writes is difficult", "Schema changes need care"], performance: "Indexes, row size, connection count, and disk I/O determine latency.", failureScenarios: ["Connection exhaustion", "Slow queries", "Disk saturation"], realExamples: ["A PostgreSQL database for customer accounts"] },
  },
  {
    type: "read-replica", name: "Read Replica", category: "Databases", icon: "Copy", description: "Replicates a primary database for read scale.", configSchema: "replicas", defaultConfig: { replicas: 3 },
    learning: { what: "A read replica serves reads from replicated database state.", why: "Increase read capacity without increasing primary write load.", behavior: "It receives replicated changes and answers read queries, often with replication lag.", useCases: ["Read-heavy feeds", "Reporting", "Search pages"], pros: ["Improves read throughput", "May reduce primary load"], cons: ["Reads can lag", "Routing logic is required"], performance: "Lag and replica health determine data freshness.", failureScenarios: ["Replication lag", "Replica promotion confusion"], realExamples: ["Read replicas for a catalog browsing workload"] },
  },
  {
    type: "cache", name: "Cache", category: "Caching", icon: "Gauge", description: "Keeps frequently used data close for fast reads.", configSchema: "cache", defaultConfig: { hitRatePct: 80 },
    learning: { what: "A cache stores a copy of data to reduce repeated expensive work.", why: "Lower latency and reduce load on slower backing systems.", behavior: "It checks a key, returns a hit, or obtains and stores the result on a miss.", useCases: ["Session data", "Popular records", "Expensive query results"], pros: ["Fast", "Reduces downstream load"], cons: ["Stale data", "Cache invalidation complexity"], performance: "Hit rate determines effectiveness: at 80% hits the database sees a fifth of the reads.", failureScenarios: ["Cold cache", "Thundering herd", "Inconsistent invalidation"], realExamples: ["A Redis cache for product metadata"] },
  },
  {
    type: "message-queue", name: "Message Queue", category: "Messaging", icon: "ListEnd", description: "Buffers work or events for asynchronous delivery.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A queue decouples producers from consumers with stored messages.", why: "Absorb bursts and allow independent scaling.", behavior: "It accepts messages, retains them, and tracks delivery to consumers.", useCases: ["Job queues", "Event ingestion", "Command execution"], pros: ["Decouples systems", "Handles bursts"], cons: ["Delivery semantics need design"], performance: "Queue depth, consumer speed, and partitioning affect delay.", failureScenarios: ["Consumer lag", "Dead-letter growth", "Duplicate delivery"], realExamples: ["An order processing queue"] },
  },
  {
    type: "stream-broker", name: "Stream Broker", category: "Messaging", icon: "Workflow", description: "Moves durable ordered event streams.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A stream broker stores append-only event sequences for multiple consumers.", why: "Decouple event producers and replayable consumers.", behavior: "It accepts ordered events and lets consumers resume from offsets.", useCases: ["Audit events", "Change feeds", "Activity tracking"], pros: ["Replayable", "Supports fan-out"], cons: ["Schema evolution is critical"], performance: "Partition count and retention affect throughput and recovery.", failureScenarios: ["Consumer offset corruption", "Partition imbalance"], realExamples: ["A stream of inventory events"] },
  },
  {
    type: "object-storage", name: "Object Storage", category: "Storage", icon: "PackageOpen", description: "Stores durable files and large objects.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Object storage keeps files as durable named objects.", why: "Scale storage independently of application servers.", behavior: "Applications read and write objects by key through an HTTP API.", useCases: ["Uploads", "Backups", "Static assets"], pros: ["Durable", "Elastic capacity"], cons: ["Not a database for small records"], performance: "Large objects favor parallel transfer; request costs favor batching.", failureScenarios: ["Public access misconfiguration", "Lifecycle deletion"], realExamples: ["S3-style storage for user uploads"] },
  },
  {
    type: "cdn", name: "CDN", category: "Networking", icon: "Globe2", description: "Caches and serves content near users.", configSchema: "cache", defaultConfig: { hitRatePct: 92 },
    learning: { what: "A CDN distributes content through edge locations.", why: "Reduce latency and origin load for repeated content.", behavior: "The edge serves cached objects and fetches misses from an origin.", useCases: ["Images", "Static bundles", "Streaming assets"], pros: ["Global latency reduction", "Origin protection"], cons: ["Cache invalidation and correctness"], performance: "Cache hit rate controls origin traffic and latency.", failureScenarios: ["Stale cache", "Origin outage", "Cache-key bloat"], realExamples: ["A CDN for static application assets"] },
  },
  {
    type: "rate-limiter", name: "Rate Limiter", category: "Reliability", icon: "GaugeCircle", description: "Constrains request rates per caller or endpoint.", configSchema: "ratelimit", defaultConfig: { rateLimitRps: 100, burst: 100 },
    learning: { what: "A rate limiter controls how many operations a caller may perform.", why: "Protect capacity and enforce fair usage.", behavior: "It counts attempts over windows and rejects requests that exceed policy.", useCases: ["Public APIs", "Login", "Cost-sensitive operations"], pros: ["Protects capacity", "Reduces abuse"], cons: ["Distributed state and policy tuning"], performance: "Decision latency and shared counters affect throughput.", failureScenarios: ["Limiter outage", "Counter partition drift"], realExamples: ["A token-bucket limiter for API keys"] },
  },
  {
    type: "circuit-breaker", name: "Circuit Breaker", category: "Reliability", icon: "ShieldAlert", description: "Stops calls after repeated dependency failures.", configSchema: "breaker", defaultConfig: { errorThresholdPct: 50, windowSec: 5, cooldownSec: 3, halfOpenProbes: 3 },
    learning: { what: "A circuit breaker stops calling a dependency after enough failures.", why: "Contain cascades and give failing dependencies time to recover.", behavior: "It moves among closed, open, and half-open states based on observed failures.", useCases: ["External APIs", "Databases", "Third-party services"], pros: ["Prevents cascading failure", "Provides fast rejection"], cons: ["False positives need tuning"], performance: "Failure threshold and recovery timeout affect availability.", failureScenarios: ["Premature opening", "Uncontrolled half-open probe volume"], realExamples: ["A breaker around a payment provider"] },
  },
  {
    type: "autoscaler", name: "Autoscaler", category: "Compute", icon: "Scaling", description: "Adds or removes instances as load changes.", configSchema: "generic", defaultConfig: {},
    learning: { what: "An autoscaler adjusts instance counts from observed load.", why: "Match capacity to demand without manual intervention.", behavior: "It watches utilization, then launches or retires instances after a warm-up delay.", useCases: ["Web tiers", "Worker pools", "Daily traffic cycles"], pros: ["Saves cost at low load", "Absorbs gradual growth"], cons: ["Reacts late to sudden spikes", "Warm-up lag"], performance: "Scaling delay and thresholds decide how long overload lasts.", failureScenarios: ["Scaling too slowly for a spike", "Flapping between sizes"], realExamples: ["A cloud autoscaling group behind a load balancer"] },
  },
  {
    type: "region-router", name: "Region Router", category: "Networking", icon: "Earth", description: "Sends traffic to the nearest healthy region.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A region router directs users to one of several regional deployments.", why: "Lower latency for distant users and survive a regional outage.", behavior: "It picks a region by proximity and health, failing over when a region degrades.", useCases: ["Global products", "Disaster recovery", "Data residency"], pros: ["Regional fault isolation", "Lower global latency"], cons: ["Cross-region data consistency", "Higher cost"], performance: "Failover speed and cross-region hops shape tail latency.", failureScenarios: ["Failover overloads the surviving region", "Stale health data"], realExamples: ["Geo DNS routing across two cloud regions"] },
  },
  {
    type: "sharded-database", name: "Sharded Database", category: "Databases", icon: "Grid3x3", description: "Splits data across partitions by key.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A sharded database spreads rows across independent partitions by key.", why: "Scale writes and storage beyond one machine.", behavior: "Each request is routed to the shard that owns its key.", useCases: ["Large user tables", "Multi-tenant SaaS", "High write volume"], pros: ["Horizontal write scaling", "Smaller failure blast radius"], cons: ["Cross-shard queries are hard", "Resharding is costly"], performance: "Throughput is capped by the hottest shard, not the average.", failureScenarios: ["Hot key overloads one shard", "Uneven key distribution"], realExamples: ["User data partitioned by user ID"] },
  },
  {
    type: "search-index", name: "Search Index", category: "Databases", icon: "Search", description: "Answers full-text and filtered queries.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A search index stores inverted indexes for fast text and filter queries.", why: "Serve search that a primary database cannot answer efficiently.", behavior: "Documents are indexed asynchronously and queried by relevance.", useCases: ["Product search", "Log search", "Autocomplete"], pros: ["Fast relevance queries", "Rich filtering"], cons: ["Index lag behind the source", "Heavy memory use"], performance: "Query cost grows with result size and index fan-out.", failureScenarios: ["Stale index", "Expensive queries saturating nodes"], realExamples: ["Elasticsearch behind a catalog search page"] },
  },
  {
    type: "time-series-database", name: "Time-Series Database", category: "Observability", icon: "Activity", description: "Stores timestamped metrics and events.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A time-series database is optimized for appending and querying timestamped points.", why: "Keep metrics and telemetry queryable over time windows.", behavior: "It ingests high-rate writes and aggregates them by time range.", useCases: ["Metrics", "IoT telemetry", "Monitoring dashboards"], pros: ["High write rates", "Efficient range queries"], cons: ["Poor fit for relational data", "High-cardinality cost"], performance: "Series cardinality and retention drive memory and query time.", failureScenarios: ["Cardinality explosion", "Ingest backlog"], realExamples: ["Prometheus storing service metrics"] },
  },
  {
    type: "graph-database", name: "Graph Database", category: "Databases", icon: "Share2", description: "Stores entities and their relationships.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A graph database models data as nodes and edges.", why: "Answer relationship queries that need many joins elsewhere.", behavior: "Queries traverse edges from a starting node.", useCases: ["Social graphs", "Recommendations", "Fraud detection"], pros: ["Fast multi-hop traversals", "Natural relationship model"], cons: ["Harder to scale horizontally", "Specialized query language"], performance: "Traversal depth and node degree dominate query cost.", failureScenarios: ["Supernode traversals", "Unbounded query depth"], realExamples: ["A friends-of-friends recommendation query"] },
  },
  {
    type: "cold-storage", name: "Cold Storage", category: "Storage", icon: "Snowflake", description: "Archives rarely read data cheaply.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Cold storage keeps data at low cost with slow retrieval.", why: "Retain archives and backups without paying for fast storage.", behavior: "Writes are cheap; reads may take minutes to hours to restore.", useCases: ["Backups", "Compliance archives", "Old logs"], pros: ["Very low cost", "Durable"], cons: ["Slow, costly retrieval"], performance: "Retrieval latency is measured in minutes, not milliseconds.", failureScenarios: ["Restore takes longer than the outage allows"], realExamples: ["Glacier-class archive storage for backups"] },
  },
  {
    type: "vector-database", name: "Vector Database", category: "AI Infrastructure", icon: "Sparkles", description: "Finds similar items by embedding.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A vector database indexes embeddings for nearest-neighbour search.", why: "Power semantic search and retrieval for AI features.", behavior: "Queries return the stored vectors closest to an input embedding.", useCases: ["Semantic search", "Retrieval-augmented generation", "Recommendations"], pros: ["Similarity search at scale"], cons: ["Approximate results", "Index rebuild cost"], performance: "Index type trades recall against query latency.", failureScenarios: ["Recall drop after index changes", "Memory exhaustion"], realExamples: ["Document retrieval for a support chatbot"] },
  },
  {
    type: "pub-sub", name: "Pub/Sub", category: "Messaging", icon: "Radio", description: "Fans one message out to many subscribers.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Pub/sub delivers each published message to every subscriber of a topic.", why: "Let many consumers react to one event independently.", behavior: "Publishers send to a topic; each subscription receives its own copy.", useCases: ["Notifications", "Event fan-out", "Cache invalidation"], pros: ["Loose coupling", "Easy fan-out"], cons: ["Slow subscribers fall behind", "Ordering is limited"], performance: "Fan-out multiplies delivery work by the subscriber count.", failureScenarios: ["Subscriber backlog", "Duplicate delivery"], realExamples: ["An order-placed event consumed by email and analytics"] },
  },
  {
    type: "websocket-gateway", name: "WebSocket Gateway", category: "Networking", icon: "Cable", description: "Holds long-lived connections for real-time updates.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A WebSocket gateway keeps persistent two-way connections with clients.", why: "Push real-time updates without polling.", behavior: "Each client holds an open connection; the gateway routes messages both ways.", useCases: ["Chat", "Live dashboards", "Multiplayer games"], pros: ["Low-latency push", "Less polling traffic"], cons: ["Connection count limits", "Harder load balancing"], performance: "Open connection count, not request rate, is the main limit.", failureScenarios: ["Reconnect storms after a restart", "Connection exhaustion"], realExamples: ["A chat service pushing new messages"] },
  },
  {
    type: "sidecar", name: "Sidecar Proxy", category: "Networking", icon: "Container", description: "Runs beside a service to handle network concerns.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A sidecar proxy runs next to each service instance and handles its traffic.", why: "Add retries, TLS, and telemetry without changing service code.", behavior: "All inbound and outbound calls pass through the local proxy.", useCases: ["Service meshes", "mTLS", "Traffic shaping"], pros: ["Consistent policy", "No code changes"], cons: ["Extra hop per call", "Resource overhead"], performance: "Adds a small latency cost to every request.", failureScenarios: ["Misconfigured retries amplify load", "Proxy crash takes the service offline"], realExamples: ["Envoy sidecars in a service mesh"] },
  },
  {
    type: "cron-scheduler", name: "Cron Scheduler", category: "Compute", icon: "Clock", description: "Triggers jobs on a fixed schedule.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A cron scheduler starts jobs at set times or intervals.", why: "Run periodic work such as reports and cleanups.", behavior: "At each tick it emits a batch of work downstream.", useCases: ["Nightly reports", "Data cleanup", "Billing runs"], pros: ["Simple", "Predictable"], cons: ["Creates bursts on the hour", "Missed runs need handling"], performance: "Batch size per tick decides the downstream burst.", failureScenarios: ["Every job firing at midnight", "Overlapping runs"], realExamples: ["A nightly invoice generation job"] },
  },
  {
    type: "bulkhead", name: "Bulkhead", category: "Reliability", icon: "Columns3", description: "Isolates capacity so one caller cannot starve others.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A bulkhead reserves separate capacity pools for different callers or dependencies.", why: "Stop one slow dependency from consuming every thread.", behavior: "Each pool has its own limit; overflow is rejected instead of shared.", useCases: ["Per-tenant isolation", "Per-dependency thread pools"], pros: ["Contains failures", "Protects critical paths"], cons: ["Idle reserved capacity", "Sizing needs tuning"], performance: "Pool sizes cap concurrency per partition.", failureScenarios: ["Pools sized too small reject healthy traffic"], realExamples: ["Separate connection pools for payments and search"] },
  },
  {
    type: "retry-queue", name: "Retry Queue", category: "Reliability", icon: "RotateCw", description: "Retries failed work later with backoff.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A retry queue holds failed work and replays it after a delay.", why: "Recover from transient failures without hammering the dependency.", behavior: "Failed items wait with growing backoff, then retry or move to a dead-letter queue.", useCases: ["Webhook delivery", "Payment retries", "Email sending"], pros: ["Survives transient faults", "Spreads retry load"], cons: ["Delayed completion", "Needs idempotent work"], performance: "Backoff and retry limits decide added load during an outage.", failureScenarios: ["Retry storms", "Dead-letter growth"], realExamples: ["Webhook retries with exponential backoff"] },
  },
  {
    type: "transcoder", name: "Transcoder", category: "Compute", icon: "Film", description: "Converts media into other formats.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A transcoder converts video or audio into formats and bitrates for playback.", why: "Serve media that plays well on every device and network.", behavior: "It processes long CPU-heavy jobs, usually pulled from a queue.", useCases: ["Video uploads", "Streaming renditions", "Podcast processing"], pros: ["Device compatibility", "Adaptive bitrate"], cons: ["CPU and cost heavy", "Long job times"], performance: "Job duration is long, so concurrency decides backlog.", failureScenarios: ["Queue backlog after an upload spike", "Corrupt input files"], realExamples: ["Generating HLS renditions after a video upload"] },
  },
  {
    type: "edge-compute", name: "Edge Compute", category: "Networking", icon: "Cloud", description: "Runs code at edge locations near users.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Edge compute runs small functions at CDN locations close to users.", why: "Answer some requests without a round trip to the origin.", behavior: "It handles requests at the edge and forwards the rest to the origin.", useCases: ["Personalization", "Auth checks", "A/B routing"], pros: ["Low latency", "Origin offload"], cons: ["Limited runtime and state"], performance: "The share of requests answered at the edge sets origin load.", failureScenarios: ["Edge logic bug served globally", "Stale edge config"], realExamples: ["Edge functions rewriting requests by country"] },
  },
  {
    type: "write-behind-cache", name: "Write-Behind Cache", category: "Caching", icon: "PenLine", description: "Acknowledges writes fast and flushes them later.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A write-behind cache accepts writes in memory and persists them asynchronously.", why: "Absorb write bursts and cut write latency.", behavior: "Writes are buffered and flushed to the database in batches.", useCases: ["Counters", "Activity tracking", "Session updates"], pros: ["Fast writes", "Batches database load"], cons: ["Data loss risk on crash", "Read-your-writes complexity"], performance: "Flush rate must keep up with incoming writes or the buffer grows.", failureScenarios: ["Crash loses unflushed writes", "Buffer overflow"], realExamples: ["View counters buffered in Redis"] },
  },
  {
    type: "load-shedder", name: "Load Shedder", category: "Reliability", icon: "TrendingDown", description: "Drops excess requests to protect the system.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A load shedder rejects some requests when the system is overloaded.", why: "Keep serving most users instead of failing everyone.", behavior: "Past a load threshold it drops low-priority or excess requests early.", useCases: ["Traffic spikes", "Protecting databases", "Priority traffic"], pros: ["Prevents collapse", "Fast rejection"], cons: ["Some users see errors"], performance: "The threshold trades rejected requests against latency for the rest.", failureScenarios: ["Shedding too early", "Dropping important traffic"], realExamples: ["Rejecting low-priority API calls during a spike"] },
  },
];

export function getComponentDefinition(type: string): ComponentDefinition | undefined {
  return componentRegistry.find((component) => component.type === type);
}

export function getRegistryIconName(type: string): string {
  return getComponentDefinition(type)?.icon ?? "Box";
}

export const registryCategories = ["Compute", "Networking", "Databases", "Caching", "Messaging", "Storage", "Reliability", "Observability", "AI Infrastructure"] as const;
