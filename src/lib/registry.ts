import type { ComponentDefinition } from "./domain";

export const componentRegistry: readonly ComponentDefinition[] = [
  {
    type: "client", name: "Client", category: "Compute", icon: "Monitor", description: "A person or application initiating requests.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A client creates demand by sending requests to a system.", why: "Model the origin of traffic and user-facing behavior.", behavior: "Clients wait, retry, and consume responses according to their own protocol.", useCases: ["Web applications", "Mobile applications", "Internal tools"], pros: ["Makes request origins explicit"], cons: ["Not a server-side capacity component"], performance: "Client-side concurrency and retry behavior influence upstream load.", failureScenarios: ["Retry storms", "Offline or stale devices"], realExamples: ["A browser calling a public API"] },
  },
  {
    type: "api-gateway", name: "API Gateway", category: "Networking", icon: "Network", description: "Routes requests and applies edge policies.", configSchema: "service", defaultConfig: { port: 443, healthCheck: "/health" },
    learning: { what: "A gateway is the controlled entry point to backend services.", why: "Centralize routing, authentication, and edge protection.", behavior: "It accepts traffic, selects a route, and forwards a request to the appropriate service.", useCases: ["Public APIs", "Mobile backends", "Protocol translation"], pros: ["Central policy point", "Simplifies clients"], cons: ["Can become a bottleneck", "Adds network hop"], performance: "Gateway latency and capacity directly affect every request.", failureScenarios: ["Misrouting", "Capacity saturation", "Certificate outage"], realExamples: ["A REST gateway for web and mobile clients"] },
  },
  {
    type: "load-balancer", name: "Load Balancer", category: "Networking", icon: "Waypoints", description: "Distributes traffic across healthy instances.", configSchema: "replicas", defaultConfig: { replicas: 2 },
    learning: { what: "A load balancer spreads work across multiple targets.", why: "Improve availability and use capacity efficiently.", behavior: "It selects a target using a balancing policy and removes unhealthy targets.", useCases: ["Web tiers", "Service pools", "Regional failover"], pros: ["Reduces single-instance risk", "Improves throughput"], cons: ["Adds routing complexity", "Needs health checks"], performance: "Throughput depends on algorithm, pool health, and connection reuse.", failureScenarios: ["Sticky-session dependence", "Health-check false negatives"], realExamples: ["An application load balancer across service replicas"] },
  },
  {
    type: "server", name: "Server", category: "Compute", icon: "Server", description: "Runs application logic and handles requests.", configSchema: "service", defaultConfig: { port: 8080, healthCheck: "/health" },
    learning: { what: "A server executes application behavior in response to requests.", why: "Separate request handling and business logic from clients.", behavior: "It validates input, performs work, and returns a response.", useCases: ["Web APIs", "Business workflows", "Authentication"], pros: ["Flexible", "Direct control over behavior"], cons: ["Horizontal scaling requires external state design"], performance: "Latency is affected by CPU, dependencies, concurrency, and I/O.", failureScenarios: ["Dependency timeout", "Memory pressure", "Deploy regression"], realExamples: ["An account service behind an API gateway"] },
  },
  {
    type: "worker", name: "Worker", category: "Compute", icon: "Cog", description: "Processes asynchronous jobs.", configSchema: "replicas", defaultConfig: { replicas: 2 },
    learning: { what: "A worker consumes asynchronous work from a queue.", why: "Move expensive or background work outside request latency.", behavior: "It claims jobs, executes them, and acknowledges success or retries.", useCases: ["Email delivery", "Video processing", "Data enrichment"], pros: ["Smooths traffic", "Keeps responses fast"], cons: ["Adds delivery and retry semantics"], performance: "Queue depth determines delay; concurrency determines throughput.", failureScenarios: ["Poison messages", "Retry loops", "Duplicate processing"], realExamples: ["Image processing workers behind a message queue"] },
  },
  {
    type: "serverless", name: "Serverless Function", category: "Compute", icon: "Zap", description: "Runs event-triggered code on demand.", configSchema: "generic", defaultConfig: {},
    learning: { what: "A serverless function runs a small unit of code in response to an event.", why: "Avoid managing a continuously running server for intermittent work.", behavior: "The platform scales invocations and manages execution infrastructure.", useCases: ["Webhooks", "Scheduled jobs", "Image transforms"], pros: ["Low operational surface", "Fine-grained scaling"], cons: ["Cold starts", "Provider limits"], performance: "Cost and latency depend on concurrency, runtime, and cold starts.", failureScenarios: ["Cold-start spikes", "Timeout loops", "Vendor throttling"], realExamples: ["An upload event function that creates thumbnails"] },
  },
  {
    type: "database", name: "Database", category: "Databases", icon: "Database", description: "Stores durable application records.", configSchema: "database", defaultConfig: { engine: "PostgreSQL", storageGb: 100 },
    learning: { what: "A database is a durable source of structured application state.", why: "Preserve correctness, relationships, and recoverability.", behavior: "It indexes and persists records, executes queries, and enforces transaction semantics.", useCases: ["Accounts", "Orders", "Inventory"], pros: ["Strong consistency options", "Rich querying"], cons: ["Scaling writes is difficult", "Schema changes need care"], performance: "Indexes, row size, connection count, and disk I/O determine latency.", failureScenarios: ["Connection exhaustion", "Slow queries", "Disk saturation"], realExamples: ["A PostgreSQL database for customer accounts"] },
  },
  {
    type: "read-replica", name: "Read Replica", category: "Databases", icon: "Copy", description: "Replicates a primary database for read scale.", configSchema: "replicas", defaultConfig: { replicas: 2 },
    learning: { what: "A read replica serves reads from replicated database state.", why: "Increase read capacity without increasing primary write load.", behavior: "It receives replicated changes and answers read queries, often with replication lag.", useCases: ["Read-heavy feeds", "Reporting", "Search pages"], pros: ["Improves read throughput", "May reduce primary load"], cons: ["Reads can lag", "Routing logic is required"], performance: "Lag and replica health determine data freshness.", failureScenarios: ["Replication lag", "Replica promotion confusion"], realExamples: ["Read replicas for a catalog browsing workload"] },
  },
  {
    type: "cache", name: "Cache", category: "Caching", icon: "Gauge", description: "Keeps frequently used data close for fast reads.", configSchema: "cache", defaultConfig: { eviction: "LRU", ttlSeconds: 300 },
    learning: { what: "A cache stores a copy of data to reduce repeated expensive work.", why: "Lower latency and reduce load on slower backing systems.", behavior: "It checks a key, returns a hit, or obtains and stores the result on a miss.", useCases: ["Session data", "Popular records", "Expensive query results"], pros: ["Fast", "Reduces downstream load"], cons: ["Stale data", "Cache invalidation complexity"], performance: "Hit rate and eviction policy determine effectiveness.", failureScenarios: ["Cold cache", "Thundering herd", "Inconsistent invalidation"], realExamples: ["A Redis cache for product metadata"] },
  },
  {
    type: "message-queue", name: "Message Queue", category: "Messaging", icon: "ListEnd", description: "Buffers work or events for asynchronous delivery.", configSchema: "queue", defaultConfig: { delivery: "at-least-once", retentionHours: 72 },
    learning: { what: "A queue decouples producers from consumers with stored messages.", why: "Absorb bursts and allow independent scaling.", behavior: "It accepts messages, retains them, and tracks delivery to consumers.", useCases: ["Job queues", "Event ingestion", "Command execution"], pros: ["Decouples systems", "Handles bursts"], cons: ["Delivery semantics need design"], performance: "Queue depth, consumer speed, and partitioning affect delay.", failureScenarios: ["Consumer lag", "Dead-letter growth", "Duplicate delivery"], realExamples: ["An order processing queue"] },
  },
  {
    type: "stream-broker", name: "Stream Broker", category: "Messaging", icon: "Workflow", description: "Moves durable ordered event streams.", configSchema: "queue", defaultConfig: { delivery: "at-least-once", retentionHours: 168 },
    learning: { what: "A stream broker stores append-only event sequences for multiple consumers.", why: "Decouple event producers and replayable consumers.", behavior: "It accepts ordered events and lets consumers resume from offsets.", useCases: ["Audit events", "Change feeds", "Activity tracking"], pros: ["Replayable", "Supports fan-out"], cons: ["Schema evolution is critical"], performance: "Partition count and retention affect throughput and recovery.", failureScenarios: ["Consumer offset corruption", "Partition imbalance"], realExamples: ["A stream of inventory events"] },
  },
  {
    type: "object-storage", name: "Object Storage", category: "Storage", icon: "PackageOpen", description: "Stores durable files and large objects.", configSchema: "generic", defaultConfig: {},
    learning: { what: "Object storage keeps files as durable named objects.", why: "Scale storage independently of application servers.", behavior: "Applications read and write objects by key through an HTTP API.", useCases: ["Uploads", "Backups", "Static assets"], pros: ["Durable", "Elastic capacity"], cons: ["Not a database for small records"], performance: "Large objects favor parallel transfer; request costs favor batching.", failureScenarios: ["Public access misconfiguration", "Lifecycle deletion"], realExamples: ["S3-style storage for user uploads"] },
  },
  {
    type: "cdn", name: "CDN", category: "Networking", icon: "Globe2", description: "Caches and serves content near users.", configSchema: "cache", defaultConfig: { eviction: "TTL", ttlSeconds: 3600 },
    learning: { what: "A CDN distributes content through edge locations.", why: "Reduce latency and origin load for repeated content.", behavior: "The edge serves cached objects and fetches misses from an origin.", useCases: ["Images", "Static bundles", "Streaming assets"], pros: ["Global latency reduction", "Origin protection"], cons: ["Cache invalidation and correctness"], performance: "Cache hit rate controls origin traffic and latency.", failureScenarios: ["Stale cache", "Origin outage", "Cache-key bloat"], realExamples: ["A CDN for static application assets"] },
  },
  {
    type: "rate-limiter", name: "Rate Limiter", category: "Reliability", icon: "GaugeCircle", description: "Constrains request rates per caller or endpoint.", configSchema: "ratelimit", defaultConfig: { rateLimitRps: 1000, burst: 20 },
    learning: { what: "A rate limiter controls how many operations a caller may perform.", why: "Protect capacity and enforce fair usage.", behavior: "It counts attempts over windows and rejects requests that exceed policy.", useCases: ["Public APIs", "Login", "Cost-sensitive operations"], pros: ["Protects capacity", "Reduces abuse"], cons: ["Distributed state and policy tuning"], performance: "Decision latency and shared counters affect throughput.", failureScenarios: ["Limiter outage", "Counter partition drift"], realExamples: ["A token-bucket limiter for API keys"] },
  },
  {
    type: "circuit-breaker", name: "Circuit Breaker", category: "Reliability", icon: "ShieldAlert", description: "Stops calls after repeated dependency failures.", configSchema: "breaker", defaultConfig: { failureThreshold: 3, cooldownSec: 10 },
    learning: { what: "A circuit breaker stops calling a dependency after enough failures.", why: "Contain cascades and give failing dependencies time to recover.", behavior: "It moves among closed, open, and half-open states based on observed failures.", useCases: ["External APIs", "Databases", "Third-party services"], pros: ["Prevents cascading failure", "Provides fast rejection"], cons: ["False positives need tuning"], performance: "Failure threshold and recovery timeout affect availability.", failureScenarios: ["Premature opening", "Uncontrolled half-open probe volume"], realExamples: ["A breaker around a payment provider"] },
  },
];

export function getComponentDefinition(type: string): ComponentDefinition | undefined {
  return componentRegistry.find((component) => component.type === type);
}

export function getRegistryIconName(type: string): string {
  return getComponentDefinition(type)?.icon ?? "Box";
}

export const registryCategories = ["Compute", "Networking", "Databases", "Caching", "Messaging", "Storage", "Reliability", "Observability", "AI Infrastructure"] as const;
