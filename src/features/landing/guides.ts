export interface SystemDesignGuide {
  slug: string;
  title: string;
  description: string;
  lede: string;
  sections: { heading: string; paragraphs: string[]; bullets?: string[] }[];
  components: string[];
}

export const SYSTEM_DESIGN_GUIDES: SystemDesignGuide[] = [
  {
    slug: "cache-aside",
    title: "Cache-aside in system design",
    description:
      "How a cache-aside design serves hot reads from memory, falls back to the database on a miss, and what the Buildsys simulation measures when the hit rate changes.",
    lede: "Cache-aside keeps hot data in fast memory. A hit returns immediately. A miss fetches the record, stores it, and then answers the caller.",
    sections: [
      {
        heading: "What the pattern does",
        paragraphs: [
          "A cache keeps frequently used data close for fast reads. It returns a hit, or fetches and stores the value on a miss. The point is faster reads and less load on the database.",
          "At the cache default of 80% hits, the database sees only a fifth of reads. That figure is the configured hit rate, not a guess from the diagram.",
        ],
      },
      {
        heading: "Where it fails",
        paragraphs: [
          "A cache helps only while the working set stays hot and invalidation stays honest. Design for a cold cache, a thundering herd after a miss storm, and stale data after a write.",
        ],
        bullets: ["Session data", "Popular records", "Expensive query results"],
      },
      {
        heading: "How to see it in Buildsys",
        paragraphs: [
          "Place a client, a cache, and a database on the canvas, wire the read path through the cache, and run the simulation. Raise offered load and change the cache hit rate. The engine reports latency, queueing, throughput, and failures for that topology.",
        ],
      },
    ],
    components: ["client", "cache", "database"],
  },
  {
    slug: "rate-limiting",
    title: "Rate limiting in system design",
    description:
      "Rate limiters, load shedders, and circuit breakers protect capacity in different ways. This guide separates those jobs and shows what to simulate on the Buildsys canvas.",
    lede: "A rate limiter caps how many requests a caller can make. A load shedder drops extra work when the system is full. A circuit breaker stops calling a dependency that keeps failing.",
    sections: [
      {
        heading: "Three different protections",
        paragraphs: [
          "A rate limiter allows requests up to a limit and rejects the rest, so one caller cannot overload the system. The default limiter is a token bucket with a rate of 100 requests per second and a burst of 100.",
          "A load shedder rejects work above a set limit and passes everything until an allowed rate is set. A rate of 0 means no limit. When a limit is set, low-priority traffic is dropped first. Some users see errors so the requests that are accepted stay fast.",
          "A circuit breaker opens after repeated dependency failures, then tests the dependency again later. It fails fast instead of piling up waiting requests.",
        ],
      },
      {
        heading: "What to watch",
        paragraphs: [
          "These controls trade rejected requests for a healthy backend. The design fails when the limiter itself is down, when shedding starts too early, or when a breaker opens on a false alarm.",
        ],
        bullets: ["Public APIs and login paths", "Traffic spikes in front of a database", "Calls to a dependency that is already failing"],
      },
      {
        heading: "How to see it in Buildsys",
        paragraphs: [
          "Put the limiter, shedder, or breaker on the path between a client and a server, then raise offered load past the configured limit. The simulation reports latency, queueing, throughput, and failures for that topology.",
        ],
      },
    ],
    components: ["rate-limiter", "load-shedder", "circuit-breaker"],
  },
  {
    slug: "rag-pipeline",
    title: "RAG pipeline design",
    description:
      "A retrieval-augmented generation path turns a question into retrieved passages and then an answer. This guide covers embeddings, hybrid retrieval, and the components Buildsys simulates.",
    lede: "A RAG pipeline embeds the question, retrieves passages, and asks a model to answer from those passages. Each stage has its own latency and failure mode.",
    sections: [
      {
        heading: "The retrieval path",
        paragraphs: [
          "An embedding model turns text into a vector. Vector search needs that embedding, and the dimension must match the vector database. Service delay is tokens times milliseconds per token.",
          "A hybrid retriever combines dense search with BM25. Embeddings miss exact-match codes, IDs, and names, so keyword retrieval is part of the design. In Buildsys the hybrid mean latency is dense search plus BM25 plus fusion. The modelled failure ladder is 5.7%, then 3.7% with contextual embeddings, then 2.9% hybrid.",
        ],
      },
      {
        heading: "What to watch",
        paragraphs: [
          "Dense-only retrieval misses identifiers. A dimension mismatch between the embedding model and the vector database breaks retrieval. Doubling the token count doubles embedding service time.",
        ],
        bullets: ["RAG ingest and semantic search", "Support bots that must match product IDs", "Pipelines that rerank retrieved passages before generation"],
      },
      {
        heading: "How to see it in Buildsys",
        paragraphs: [
          "Build the path on the canvas: client, embedding or retriever, vector database or search index, then an inference service. Run the simulation and read latency and failures from the engine.",
        ],
      },
    ],
    components: ["embedding-model", "retriever", "vector-database", "inference-service"],
  },
  {
    slug: "inference-serving",
    title: "LLM inference serving",
    description:
      "Self-hosted and hosted inference spend latency differently. This guide explains TTFT, TPOT, KV memory, and how the Buildsys inference component models those limits.",
    lede: "An inference service turns prompts into tokens on a GPU or a hosted API. The costs that matter are time to first token, time per output token, and KV memory.",
    sections: [
      {
        heading: "Self-hosted and hosted paths",
        paragraphs: [
          "On the self-hosted path, the service reserves KV cache for the prompt and the output, admits the sequence if the pool and batch allow it, and otherwise queues it. Duration is prefill plus output tokens times step time.",
          "On the hosted path, KV is ignored and latency comes from the hosted latency setting. Tokens per second without batch, hardware, and the TTFT/TPOT split do not describe the system.",
        ],
      },
      {
        heading: "The capacity cliff",
        paragraphs: [
          "With 60 GiB and an 8B model, a 4k context fits about 120 sequences, and a 128k context fits about 3. TPOT is the step time. It is not divided by batch size. A full KV pool queues new sequences, and a long context collapses concurrency.",
        ],
      },
      {
        heading: "How to see it in Buildsys",
        paragraphs: [
          "Place an inference service behind a client or an AI gateway, choose hosted or self-hosted mode, and run the simulation. Watch queueing when the KV pool or batch fills, and keep TTFT and TPOT as separate readings.",
        ],
      },
    ],
    components: ["inference-service", "ai-gateway", "kv-cache-manager"],
  },
];

export function findGuide(slug: string): SystemDesignGuide | undefined {
  return SYSTEM_DESIGN_GUIDES.find((guide) => guide.slug === slug);
}
