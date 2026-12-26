import { getComponentDefinition } from "./registry";

export interface ConnectionGuide {
  /** Typical upstream components that send traffic into this one. */
  from?: readonly string[];
  /** Typical downstream components this one sends traffic to. */
  to?: readonly string[];
  /** One-sentence hint on where this component sits in an architecture. */
  hint: string;
}

export const COMPONENT_CONNECTIONS: Readonly<Record<string, ConnectionGuide>> = {
  client: {
    to: ["api-gateway", "load-balancer", "cdn", "server"],
    hint: "Starts traffic at the edge of your diagram—usually connects into an API Gateway, CDN, Load Balancer, or directly to a Server.",
  },
  "api-gateway": {
    from: ["client", "cdn", "region-router"],
    to: ["load-balancer", "server", "rate-limiter", "serverless"],
    hint: "Sits in front of your backend services as the single entry point for routing, auth, and edge policies.",
  },
  "load-balancer": {
    from: ["client", "api-gateway", "cdn", "region-router"],
    to: ["server", "worker", "inference-service"],
    hint: "Spreads incoming traffic across a pool of Servers or other stateless compute nodes.",
  },
  server: {
    from: ["client", "api-gateway", "load-balancer", "rate-limiter"],
    to: ["database", "cache", "message-queue", "object-storage"],
    hint: "Core application tier—takes requests from a Client or Load Balancer and calls Databases, Caches, or Queues.",
  },
  worker: {
    from: ["message-queue", "stream-broker", "cron-scheduler", "retry-queue"],
    to: ["database", "object-storage", "server"],
    hint: "Pulls background jobs off a Message Queue or Stream Broker and writes results to storage or downstream services.",
  },
  serverless: {
    from: ["api-gateway", "message-queue", "pub-sub", "cron-scheduler"],
    to: ["database", "object-storage", "cache"],
    hint: "Runs on-demand behind an API Gateway, event topic, or Cron Scheduler without a permanent server pool.",
  },
  database: {
    from: ["server", "worker", "cache", "write-behind-cache"],
    to: ["read-replica"],
    hint: "Durable system of record at the back of your architecture—usually called by Servers, Workers, or on Cache misses.",
  },
  "read-replica": {
    from: ["server", "load-balancer", "cache"],
    hint: "Offloads read queries from a primary Database; wire read-heavy Servers or Caches here.",
  },
  cache: {
    from: ["server", "api-gateway", "load-balancer"],
    to: ["database", "read-replica", "object-storage"],
    hint: "Sits between a Server and a Database so hot reads return fast and only misses hit the store.",
  },
  "message-queue": {
    from: ["server", "api-gateway", "serverless"],
    to: ["worker", "serverless", "transcoder"],
    hint: "Decouples producers from consumers—Servers enqueue work and Workers drain it asynchronously.",
  },
  "stream-broker": {
    from: ["server", "api-gateway", "client"],
    to: ["worker", "search-index", "time-series-database"],
    hint: "Sits between event producers and multiple independent consumers that read the ordered log at their own pace.",
  },
  "object-storage": {
    from: ["server", "worker", "cdn", "transcoder"],
    to: ["cold-storage"],
    hint: "Stores uploads, media, and static assets—often fronted by a CDN for reads or fed by Servers and Workers.",
  },
  cdn: {
    from: ["client", "region-router"],
    to: ["object-storage", "load-balancer", "api-gateway", "edge-compute"],
    hint: "Sits right behind Clients to serve cached assets at the edge, forwarding misses to Object Storage or your origin.",
  },
  "rate-limiter": {
    from: ["client", "api-gateway", "load-balancer"],
    to: ["server", "inference-service", "database"],
    hint: "Place in front of expensive or public endpoints to cap request rate before traffic reaches your Servers.",
  },
  "circuit-breaker": {
    from: ["server", "api-gateway", "worker"],
    to: ["server", "database", "inference-service"],
    hint: "Wrap around an unreliable or slow downstream dependency so callers fail fast instead of piling up.",
  },
  autoscaler: {
    to: ["server", "worker", "inference-service"],
    hint: "Connect a control wire from the Autoscaler to the Server or Worker pool you want it to scale.",
  },
  "region-router": {
    from: ["client"],
    to: ["cdn", "api-gateway", "load-balancer"],
    hint: "Sits right after Clients to steer global traffic to the nearest healthy regional stack.",
  },
  "sharded-database": {
    from: ["server", "worker", "cache"],
    hint: "Replaces a single Database when write volume outgrows one machine; called by Servers or behind a Cache.",
  },
  "search-index": {
    from: ["server", "stream-broker", "worker"],
    hint: "Serves full-text and filtered queries from Servers, typically kept in sync by Workers or a Stream Broker.",
  },
  "time-series-database": {
    from: ["observability", "stream-broker", "server", "worker"],
    hint: "Ingests timestamped metrics and telemetry from Observability pipelines, Servers, or Stream Brokers.",
  },
  "graph-database": {
    from: ["server", "worker"],
    hint: "Back-end store for relationship-heavy queries, called directly by Servers or background Workers.",
  },
  "cold-storage": {
    from: ["object-storage", "worker", "database"],
    hint: "Archive tier behind Object Storage or batch Workers for backups and rarely read compliance data.",
  },
  "vector-database": {
    from: ["retriever", "embedding-model", "server"],
    hint: "Stores and searches embeddings—queried by a Hybrid Retriever or Server, and populated by an Embedding Model.",
  },
  "pub-sub": {
    from: ["server", "api-gateway", "worker"],
    to: ["worker", "serverless", "message-queue"],
    hint: "Broadcasts one event to many independent downstream subscribers like Workers or Serverless Functions.",
  },
  "websocket-gateway": {
    from: ["client", "load-balancer"],
    to: ["server", "pub-sub", "stream-broker"],
    hint: "Holds persistent Client connections at the edge and relays messages to Servers or a Pub/Sub backbone.",
  },
  sidecar: {
    from: ["load-balancer", "api-gateway", "server"],
    to: ["server", "database"],
    hint: "Sits directly beside a Server to handle mTLS, retries, and telemetry on every hop in or out.",
  },
  "cron-scheduler": {
    to: ["worker", "serverless", "message-queue"],
    hint: "Generates scheduled bursts—wire it into a Message Queue, Worker, or Serverless Function.",
  },
  bulkhead: {
    from: ["api-gateway", "load-balancer", "server"],
    to: ["server", "database", "inference-service"],
    hint: "Sits in front of a shared dependency to isolate concurrency pools so one caller cannot starve others.",
  },
  "retry-queue": {
    from: ["server", "worker", "api-gateway"],
    to: ["server", "worker", "database"],
    hint: "Acknowledges failed work immediately and retries delivery downstream with backoff.",
  },
  transcoder: {
    from: ["message-queue", "server"],
    to: ["object-storage"],
    hint: "Pulls heavy media jobs from a Message Queue and writes finished renditions to Object Storage.",
  },
  "edge-compute": {
    from: ["client", "cdn"],
    to: ["api-gateway", "server", "object-storage"],
    hint: "Runs lightweight logic at the CDN edge, answering simple requests locally and forwarding the rest to origin.",
  },
  "write-behind-cache": {
    from: ["server", "api-gateway"],
    to: ["database", "sharded-database"],
    hint: "Sits in front of a Database to acknowledge writes fast and flush them asynchronously in the background.",
  },
  "load-shedder": {
    from: ["client", "api-gateway", "load-balancer"],
    to: ["server", "inference-service"],
    hint: "Place directly ahead of a critical Server to drop low-priority traffic before the service collapses.",
  },
  observability: {
    from: ["api-gateway", "load-balancer", "server"],
    to: ["server", "time-series-database"],
    hint: "Sits inline on a request path to sample traces and metrics with configurable overhead.",
  },
  evals: {
    from: ["inference-service", "orchestrator", "ai-gateway"],
    to: ["human-review"],
    hint: "Sits on the model output path to sample and score responses, optionally flagging low scores for Human Review.",
  },
  guardrails: {
    from: ["client", "ai-gateway", "orchestrator"],
    to: ["inference-service", "pii-redaction", "human-review"],
    hint: "Place before or after an Inference Service to screen prompts and block unsafe outputs.",
  },
  "pii-redaction": {
    from: ["client", "ai-gateway", "guardrails"],
    to: ["inference-service", "embedding-model", "orchestrator"],
    hint: "Sits upstream of external models to mask sensitive entities before prompts leave your boundary.",
  },
  "inference-service": {
    from: ["ai-gateway", "continuous-batcher", "model-router", "orchestrator"],
    to: ["evals", "citation-verifier", "guardrails"],
    hint: "Core LLM serving node—typically behind an AI Gateway, Continuous Batcher, or Model Router.",
  },
  "embedding-model": {
    from: ["document-chunker", "server", "orchestrator"],
    to: ["vector-database", "retriever"],
    hint: "Turns documents or queries into vectors—feeds a Vector Database during ingestion or a Hybrid Retriever at query time.",
  },
  retriever: {
    from: ["orchestrator", "intent-classifier", "query-decomposer"],
    to: ["vector-database", "reranker", "recency-filter"],
    hint: "Fetches candidate passages from a Vector Database and passes them to a Reranker or Context Guard.",
  },
  "human-review": {
    from: ["message-queue", "guardrails", "evals"],
    to: ["database", "fine-tuning"],
    hint: "Pulls flagged items from a queue for human review and can feed verified labels into Fine-tuning.",
  },
  "fine-tuning": {
    from: ["message-queue", "human-review", "object-storage"],
    to: ["object-storage", "inference-service"],
    hint: "Pulls training jobs from a queue and produces model weights for Object Storage or Inference.",
  },
  "kv-router": {
    from: ["ai-gateway", "orchestrator", "continuous-batcher"],
    to: ["inference-service", "kv-cache-manager"],
    hint: "Routes prompts toward Inference Service replicas that likely already hold their cached prefix.",
  },
  "semantic-cache": {
    from: ["ai-gateway", "orchestrator", "server"],
    to: ["inference-service", "model-router"],
    hint: "Sits in front of an Inference Service to return cached answers for semantically similar prompts.",
  },
  reranker: {
    from: ["retriever", "recency-filter"],
    to: ["context-guard", "inference-service"],
    hint: "Sits right after a Hybrid Retriever to score and trim candidates before they enter the LLM prompt.",
  },
  "ai-gateway": {
    from: ["client", "server", "orchestrator"],
    to: ["guardrails", "semantic-cache", "model-router", "inference-service"],
    hint: "Front door for AI traffic—handles auth, spend budgets, and routing into Guardrails, caches, or models.",
  },
  orchestrator: {
    from: ["client", "api-gateway", "ai-gateway"],
    to: ["retriever", "inference-service", "tool-executor"],
    hint: "Coordinates multi-step agent or RAG flows by calling Retrievers, Inference Services, and Tool Executors.",
  },
  "tool-executor": {
    from: ["orchestrator", "message-queue", "agent"],
    to: ["server", "database", "api-gateway"],
    hint: "Runs external tool calls requested by an Orchestrator or Agent off the main model path.",
  },
  "continuous-batcher": {
    from: ["ai-gateway", "kv-router", "prompt-compressor"],
    to: ["inference-service", "kv-cache-manager"],
    hint: "Sits directly ahead of an Inference Service to group incoming requests into GPU-sized batches.",
  },
  "kv-cache-manager": {
    from: ["continuous-batcher", "kv-router", "ai-gateway"],
    to: ["inference-service"],
    hint: "Manages paged KV-cache blocks right beside or in front of an Inference Service.",
  },
  "speculative-decoder": {
    from: ["ai-gateway", "continuous-batcher", "model-router"],
    to: ["inference-service"],
    hint: "Sits on the decode path ahead of or in place of a target Inference Service to speed up token generation.",
  },
  "prompt-compressor": {
    from: ["context-guard", "orchestrator", "ai-gateway"],
    to: ["inference-service", "continuous-batcher"],
    hint: "Shrinks long prompts right before they hit an Inference Service or Continuous Batcher.",
  },
  "model-router": {
    from: ["ai-gateway", "orchestrator", "semantic-cache"],
    to: ["inference-service"],
    hint: "Splits easy and hard requests across multiple downstream Inference Services of different sizes.",
  },
  "rl-environment": {
    from: ["agent", "curriculum", "client"],
    to: ["reward-shaper", "reward-model", "replay-buffer"],
    hint: "Receives actions from an Agent and emits step transitions to a Reward Shaper or Replay Buffer.",
  },
  agent: {
    from: ["client", "curriculum", "self-play-arena"],
    to: ["rl-environment", "multi-agent-env", "vectorized-env", "tool-executor"],
    hint: "Chooses actions and blocks while the downstream RL Environment steps and returns a reward.",
  },
  "reward-model": {
    from: ["rl-environment", "inference-service", "agent"],
    to: ["replay-buffer", "rl-trainer"],
    hint: "Scores state-action pairs or model outputs into scalar rewards for a Replay Buffer or RL Trainer.",
  },
  "replay-buffer": {
    from: ["rl-environment", "vectorized-env", "reward-shaper", "reward-model"],
    to: ["rl-trainer"],
    hint: "Buffers environment transitions and feeds random minibatches to an RL Trainer.",
  },
  "rl-trainer": {
    from: ["replay-buffer", "reward-model", "sandbox-pool"],
    to: ["object-storage", "inference-service", "evals", "fine-tuning"],
    hint: "Pulls minibatches and runs a GRPO, PPO, or DPO step. A weight-sync edge publishes the new policy back to the rollout engine.",
  },
  "multi-agent-env": {
    from: ["agent", "curriculum", "self-play-arena"],
    to: ["reward-shaper", "replay-buffer"],
    hint: "Steps multiple Agents inside one shared environment and forwards transitions to a Replay Buffer.",
  },
  "vectorized-env": {
    from: ["agent", "curriculum", "client"],
    to: ["reward-shaper", "replay-buffer"],
    hint: "Runs many independent environment copies in parallel to feed a Replay Buffer faster.",
  },
  curriculum: {
    from: ["client"],
    to: ["agent", "rl-environment", "multi-agent-env", "vectorized-env"],
    hint: "Sits upstream of an Agent or RL Environment to ramp task difficulty as episodes complete.",
  },
  "self-play-arena": {
    from: ["client", "rl-trainer"],
    to: ["agent", "multi-agent-env", "replay-buffer"],
    hint: "Matches an Agent against past checkpoints to track Elo and generate training data.",
  },
  "reward-shaper": {
    from: ["rl-environment", "multi-agent-env", "vectorized-env"],
    to: ["replay-buffer", "rl-trainer"],
    hint: "Sits between an RL Environment and a Replay Buffer to turn sparse rewards into dense per-step signals.",
  },
  "document-chunker": {
    from: ["client", "object-storage", "worker"],
    to: ["embedding-model", "message-queue"],
    hint: "First stage of RAG ingestion—splits documents into chunks and sends them to an Embedding Model.",
  },
  "query-decomposer": {
    from: ["client", "orchestrator", "intent-classifier"],
    to: ["retriever", "embedding-model"],
    hint: "Breaks complex user questions into sub-queries before sending them to a Hybrid Retriever.",
  },
  "citation-verifier": {
    from: ["inference-service", "orchestrator"],
    to: ["evals", "human-review"],
    hint: "Sits after an Inference Service to check that generated answers are grounded in retrieved sources.",
  },
  "intent-classifier": {
    from: ["client", "ai-gateway", "orchestrator"],
    to: ["retriever", "query-decomposer", "inference-service"],
    hint: "Routes incoming queries by intent so only questions that need context go to the Retriever.",
  },
  "recency-filter": {
    from: ["retriever", "vector-database"],
    to: ["reranker", "context-guard"],
    hint: "Sits after a Hybrid Retriever to drop stale chunks before reranking or prompt assembly.",
  },
  "context-guard": {
    from: ["reranker", "retriever", "recency-filter"],
    to: ["prompt-compressor", "inference-service"],
    hint: "Checks that retrieved context plus prompt fits the model's window right before Inference.",
  },
  "rag-tracer": {
    from: ["client", "ai-gateway", "orchestrator"],
    to: ["retriever", "inference-service", "observability"],
    hint: "Sits on a RAG request path to attribute latency across embedding, retrieval, rerank, and generation.",
  },
  "sandbox-pool": {
    from: ["inference-service", "orchestrator"],
    to: ["replay-buffer", "reward-model", "rl-trainer"],
    hint: "Runs code or math checks on rollout completions. A failed test is a verdict; timeouts and OOM kills fail the run.",
  },
};

export function getConnectionGuide(type: string): ConnectionGuide | undefined {
  return COMPONENT_CONNECTIONS[type];
}

export function resolveConnectionNames(types?: readonly string[]): Array<{ type: string; name: string }> {
  if (!types) return [];
  const out: Array<{ type: string; name: string }> = [];
  for (const type of types) {
    const def = getComponentDefinition(type);
    if (def) out.push({ type, name: def.name });
  }
  return out;
}
