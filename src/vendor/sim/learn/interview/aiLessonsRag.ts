import { defaultConfig } from '../../sim/presets';
import type { NodeConfig, NodeKind, SimEdge, SimNode, Topology } from '../../sim/types';
import type { Cond, Fig, Probe, StatField } from '../exampleTask';
import { layoutTopology } from './layout';
import type { LearnStep, Question } from './types';

function node(
  id: string,
  kind: NodeKind,
  label: string,
  overrides: Partial<NodeConfig> = {},
): SimNode {
  return { id, kind, label, x: 0, y: 0, config: { ...defaultConfig(kind), ...overrides } };
}

function edge(from: string, to: string, weight = 1): SimEdge {
  return { id: `${from}->${to}`, from, to, weight };
}

function topo(nodes: SimNode[], edges: SimEdge[]): Topology {
  return layoutTopology({ nodes, edges, seed: 11 });
}

const stat = (nodeId: string, field: StatField): Probe => ({ of: 'stat', node: nodeId, field });
const at = (probe: Probe, atLeast: number, holdMs?: number): Cond => ({ probe, atLeast, ...(holdMs ? { holdMs } : {}) });
const below = (probe: Probe, value: number): Cond => ({ probe, below: value });

function fig(probe: Probe, label: string, format?: Fig['format']): Fig {
  return { probe, label, ...(format ? { format } : {}) };
}

type StepInit = Partial<LearnStep> & Pick<LearnStep, 'id' | 'name' | 'banner' | 'watch' | 'why'>;

function step(s: StepInit): LearnStep {
  return { figs: [], facts: {}, ...s };
}

function patchAct(label: string, nodeId: string, patch: Partial<NodeConfig>): LearnStep['act'] {
  return { label, change: { kind: 'config', node: nodeId, patch } };
}

/* ------------------------------------------------------------------ *
 * RAG Pipeline component lessons (7 wave-4 components)
 * ------------------------------------------------------------------ */

const C_CHUNKER: Question = {
  id: 'ai-c-chunker',
  name: 'Document Chunker: chunk size sets fan-out',
  blurb: 'Smaller chunks improve retrieval precision but multiply the number of vectors you must embed and store.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Ingest', { rps: 10, timeoutMs: 5000 }),
        node('ch', 'chunker', 'Document Chunker', {
          promptTokens: 2000,
          chunkSize: 512,
          overlapPct: 10,
          fanoutCount: 32,
        }),
        node('emb', 'service', 'Embedder', { serviceMs: 5, capacity: 100 }),
      ],
      [edge('c', 'ch'), edge('ch', 'emb')],
    ),
  steps: [
    step({
      id: 'ch-512',
      name: '512-token chunks',
      banner: 'A 2,000-token document split into 512-token chunks with 10% overlap (effective step 460 tokens).',
      predict: {
        ask: 'How many chunks does one 2,000-token document produce?',
        choices: ['2 chunks', '5 chunks', '20 chunks'],
        answer: 1,
      },
      ring: 'ch',
      watch: [{ when: [at(stat('ch', 'chunksPerDoc'), 4.5), below(stat('ch', 'chunksPerDoc'), 5.5)], holdMs: 1000 }],
      figs: [
        fig(stat('ch', 'chunksPerDoc'), 'chunks/doc', 'count'),
        fig(stat('ch', 'avgChunkSize'), 'chunk size (tok)', 'count'),
      ],
      facts: { chunks: { probe: stat('ch', 'chunksPerDoc'), as: 'count' } },
      why: 'Each document fans out into {chunks} chunks. Every chunk becomes a separate embedding call and vector index row.',
    }),
    step({
      id: 'ch-128',
      name: 'Shrink chunks to 128 tokens',
      banner: 'Cut chunkSize from 512 to 128 tokens for finer retrieval granularity.',
      predict: {
        ask: 'Quartering chunk size multiplies downstream embedding fan-out by…',
        choices: ['No change', 'About 3.5–4× (~18 chunks/doc)', 'Halves it'],
        answer: 1,
      },
      ring: 'ch',
      act: patchAct('Chunk size 512 → 128', 'ch', { chunkSize: 128 }),
      watch: [{ when: [at(stat('ch', 'chunksPerDoc'), 15)], holdMs: 1000 }],
      figs: [
        fig(stat('ch', 'chunksPerDoc'), 'chunks/doc', 'count'),
        fig(stat('ch', 'avgChunkSize'), 'chunk size (tok)', 'count'),
      ],
      facts: { chunks: { probe: stat('ch', 'chunksPerDoc'), as: 'count' } },
      why: 'Fan-out jumps to {chunks} chunks/doc. Smaller chunks pinpoint facts better, but multiply ingestion compute and vector storage.',
    }),
  ],
};

const C_DECOMPOSER: Question = {
  id: 'ai-c-decomposer',
  name: 'Query Decomposer: multi-hop fan-out',
  blurb: 'Complex questions are split into independent sub-queries so retrieval can fetch evidence for each part.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('dec', 'decomposer', 'Query Decomposer', {
          promptTokens: 300,
          maxSubQueries: 3,
          decompositionLatencyMs: 50,
        }),
        node('ret', 'service', 'Retriever', { serviceMs: 10, capacity: 200 }),
      ],
      [edge('c', 'dec'), edge('dec', 'ret')],
    ),
  steps: [
    step({
      id: 'dec-three',
      name: 'Split into 3 sub-queries',
      banner: 'Each 300-token multi-hop query splits into ceil(300/100) = 3 sub-queries (capped at maxSubQueries = 3).',
      predict: {
        ask: 'How many downstream retriever calls does each user query trigger?',
        choices: ['1 call', '3 calls', '10 calls'],
        answer: 1,
      },
      ring: 'dec',
      watch: [{ when: [at(stat('dec', 'subQueriesPerQuery'), 2.8)], holdMs: 1000 }],
      figs: [fig(stat('dec', 'subQueriesPerQuery'), 'sub-queries/query', 'count')],
      facts: { sub: { probe: stat('dec', 'subQueriesPerQuery'), as: 'count' } },
      why: 'Each query fans out into {sub} sub-queries. Multi-hop questions get better recall, at the cost of multiplying downstream retrieval load.',
    }),
    step({
      id: 'dec-cap',
      name: 'Cap fan-out at 1 sub-query',
      banner: 'Lower maxSubQueries from 3 to 1 to protect the retriever during a traffic spike.',
      predict: {
        ask: 'Capping maxSubQueries to 1 changes sub-queries/query to…',
        choices: ['Still 3', '1', '0'],
        answer: 1,
      },
      ring: 'dec',
      act: patchAct('Max sub-queries 3 → 1', 'dec', { maxSubQueries: 1 }),
      watch: [{ when: [below(stat('dec', 'subQueriesPerQuery'), 1.2)], holdMs: 1000 }],
      figs: [fig(stat('dec', 'subQueriesPerQuery'), 'sub-queries/query', 'count')],
      facts: { sub: { probe: stat('dec', 'subQueriesPerQuery'), as: 'count' } },
      why: 'Sub-queries/query drops to {sub}. Capping fan-out is a clean load-shedding lever when retrieval is near saturation.',
    }),
  ],
};

const C_CITATION: Question = {
  id: 'ai-c-citation',
  name: 'Citation Verifier: grounding threshold vs rejection',
  blurb: 'Checks whether generated answers are backed by retrieved sources; strict mode blocks ungrounded replies.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 100, timeoutMs: 5000 }),
        node('cit', 'citation', 'Citation Verifier', {
          verificationLatencyMs: 50,
          groundingThresholdPct: 30,
          strictMode: true,
          capacity: 100,
        }),
        node('out', 'service', 'Response', { serviceMs: 5, capacity: 100 }),
      ],
      [edge('c', 'cit'), edge('cit', 'out')],
    ),
  steps: [
    step({
      id: 'cit-lenient',
      name: 'Lenient grounding threshold (30%)',
      banner: 'Answers scoring above the 30% threshold pass as grounded (~70% pass rate).',
      predict: {
        ask: 'At a 30% threshold, roughly what share of answers pass as grounded?',
        choices: ['About 10%', 'About 70%', '100%'],
        answer: 1,
      },
      ring: 'cit',
      watch: [{ when: [at(stat('cit', 'groundedRate'), 0.62), below(stat('cit', 'groundedRate'), 0.78)], holdMs: 1000 }],
      figs: [
        fig(stat('cit', 'groundedRate'), 'grounded share', 'pct'),
        fig(stat('cit', 'ungroundedRate'), 'ungrounded share', 'pct'),
      ],
      facts: { g: { probe: stat('cit', 'groundedRate'), as: 'pct' } },
      why: '{g} of answers pass as grounded. In strict mode, the remaining ungrounded answers are blocked before reaching the user.',
    }),
    step({
      id: 'cit-strict',
      name: 'Raise threshold to 80%',
      banner: 'Tighten groundingThresholdPct from 30% to 80% so only high-confidence citations pass.',
      predict: {
        ask: 'Raising the grounding bar to 80% in strict mode causes…',
        choices: ['More answers pass', 'Grounded share drops to ~20% and rejections spike', 'No effect'],
        answer: 1,
      },
      ring: 'cit',
      act: patchAct('Threshold 30% → 80%', 'cit', { groundingThresholdPct: 80 }),
      watch: [{ when: [below(stat('cit', 'groundedRate'), 0.28), at(stat('cit', 'ungroundedRate'), 0.72)], holdMs: 1000 }],
      figs: [
        fig(stat('cit', 'groundedRate'), 'grounded share', 'pct'),
        fig(stat('cit', 'ungroundedRate'), 'ungrounded share', 'pct'),
      ],
      facts: {
        g: { probe: stat('cit', 'groundedRate'), as: 'pct' },
        u: { probe: stat('cit', 'ungroundedRate'), as: 'pct' },
      },
      why: 'Grounded share falls to {g} and {u} are rejected. Stricter grounding cuts hallucinations at the cost of refusing more user queries.',
    }),
  ],
};

const C_INTENT: Question = {
  id: 'ai-c-intent',
  name: 'Intent Classifier: skip retrieval when you can',
  blurb: 'A fast front-door classifier separates retrieval queries from general chat and calculations.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 50, timeoutMs: 5000 }),
        node('ic', 'intent', 'Intent Classifier', {
          classificationLatencyMs: 10,
          retrievalSharePct: 70,
          generalSharePct: 20,
        }),
        node('svc', 'service', 'Downstream', { serviceMs: 10, capacity: 100 }),
      ],
      [edge('c', 'ic'), edge('ic', 'svc')],
    ),
  steps: [
    step({
      id: 'ic-baseline',
      name: '70% retrieval workload',
      banner: '50 req/s arrive: 70% need retrieval (~35/s), 20% general chat (~10/s), 10% calculation (~5/s).',
      predict: {
        ask: 'At 50 req/s with 70% retrieval share, how many queries/s need RAG?',
        choices: ['About 10/s', 'About 35/s', 'All 50/s'],
        answer: 1,
      },
      ring: 'ic',
      watch: [{ when: [at(stat('ic', 'retrievalRate'), 25)], holdMs: 1000 }],
      figs: [
        fig(stat('ic', 'retrievalRate'), 'retrieval/s', 'rate'),
        fig(stat('ic', 'generalRate'), 'general/s', 'rate'),
      ],
      facts: {
        ret: { probe: stat('ic', 'retrievalRate'), as: 'rate' },
        gen: { probe: stat('ic', 'generalRate'), as: 'rate' },
      },
      why: '{ret}/s are classified as retrieval and {gen}/s as general chat. Paying 10ms up front lets you skip expensive vector search on non-retrieval queries.',
    }),
    step({
      id: 'ic-shift',
      name: 'Shift to 20% retrieval, 70% general',
      banner: 'Traffic shifts to mostly general chat (70% general, 20% retrieval).',
      predict: {
        ask: 'With only 20% needing retrieval, general/s rises above…',
        choices: ['5/s', '25/s', '100/s'],
        answer: 1,
      },
      ring: 'ic',
      act: patchAct('Retrieval 70% → 20%', 'ic', { retrievalSharePct: 20, generalSharePct: 70 }),
      watch: [{ when: [at(stat('ic', 'generalRate'), 25), below(stat('ic', 'retrievalRate'), 18)], holdMs: 1000 }],
      figs: [
        fig(stat('ic', 'retrievalRate'), 'retrieval/s', 'rate'),
        fig(stat('ic', 'generalRate'), 'general/s', 'rate'),
      ],
      facts: {
        ret: { probe: stat('ic', 'retrievalRate'), as: 'rate' },
        gen: { probe: stat('ic', 'generalRate'), as: 'rate' },
      },
      why: 'General traffic rises to {gen}/s while retrieval drops to {ret}/s. Intent classification protects your vector DB from answering questions that never needed docs.',
    }),
  ],
};

const C_DECAY: Question = {
  id: 'ai-c-decay',
  name: 'Recency Filter: drop stale context by TTL',
  blurb: 'Rejects retrieved items older than a configured TTL so time-sensitive answers stay fresh.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('dc', 'decay', 'Recency Filter', { ttlSec: 60 }),
        node('svc', 'service', 'Generator', { serviceMs: 10, capacity: 100 }),
      ],
      [edge('c', 'dc'), edge('dc', 'svc')],
    ),
  steps: [
    step({
      id: 'dc-long-ttl',
      name: 'Generous 60s TTL',
      banner: 'With a 60-second TTL, repeated keys arrive well within the freshness window.',
      predict: {
        ask: 'With a 60s TTL, almost all requests are…',
        choices: ['Fresh (accepted)', 'Stale (rejected)', 'Timed out'],
        answer: 0,
      },
      ring: 'dc',
      watch: [{ when: [at(stat('dc', 'freshRate'), 0.95)], holdMs: 1000 }],
      figs: [
        fig(stat('dc', 'freshRate'), 'fresh share', 'pct'),
        fig(stat('dc', 'staleRate'), 'stale share', 'pct'),
      ],
      facts: { fresh: { probe: stat('dc', 'freshRate'), as: 'pct' } },
      why: '{fresh} pass as fresh. A long TTL maximizes recall, but risks feeding outdated facts to the model.',
    }),
    step({
      id: 'dc-tight-ttl',
      name: 'Tighten TTL to 0.05s',
      banner: 'Shrink ttlSec to 0.05s so keys seen more than 50ms ago are treated as stale and rejected.',
      predict: {
        ask: 'Shrinking the TTL to 50ms causes stale rejections to…',
        choices: ['Stay at 0%', 'Rise sharply', 'Double throughput'],
        answer: 1,
      },
      ring: 'dc',
      act: patchAct('TTL 60s → 0.05s', 'dc', { ttlSec: 0.05 }),
      watch: [{ when: [at(stat('dc', 'staleRate'), 0.2)], holdMs: 1000 }],
      figs: [
        fig(stat('dc', 'freshRate'), 'fresh share', 'pct'),
        fig(stat('dc', 'staleRate'), 'stale share', 'pct'),
      ],
      facts: { stale: { probe: stat('dc', 'staleRate'), as: 'pct' } },
      why: 'Stale rejections climb to {stale}. Recency filtering is a freshness-vs-coverage dial: too tight and you drop valid context; too loose and you cite yesterday’s news.',
    }),
  ],
};

const C_GUARD: Question = {
  id: 'ai-c-guard',
  name: 'Context Guard: enforce the token budget',
  blurb: 'Checks whether prompt + retrieved context + output reserve fit inside the model’s context window.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('cg', 'guard', 'Context Guard', {
          contextLimit: 4096,
          reserveForOutput: 512,
          promptTokens: 1000,
          outputTokens: 1000,
          truncateOldest: false,
        }),
        node('svc', 'service', 'Inference', { serviceMs: 10, capacity: 100 }),
      ],
      [edge('c', 'cg'), edge('cg', 'svc')],
    ),
  steps: [
    step({
      id: 'cg-fits',
      name: 'Budget fits (2,512 ≤ 4,096)',
      banner: 'Prompt (1,000) + context (1,000) + output reserve (512) = 2,512 tokens, safely under the 4,096 limit.',
      predict: {
        ask: 'When total tokens are under the 4,096 context limit, contextFitRate is…',
        choices: ['0%', '50%', '100%'],
        answer: 2,
      },
      ring: 'cg',
      watch: [{ when: [at(stat('cg', 'contextFitRate'), 0.99)], holdMs: 1000 }],
      figs: [fig(stat('cg', 'contextFitRate'), 'fit rate', 'pct')],
      facts: { fit: { probe: stat('cg', 'contextFitRate'), as: 'pct' } },
      why: 'Fit rate is {fit}. Every request fits cleanly with room left for the model’s reply.',
    }),
    step({
      id: 'cg-overflow',
      name: 'Context blows past the window',
      banner: 'Retrieved context grows to 3,000 tokens (1,000 + 3,000 + 512 = 4,512 > 4,096) with truncateOldest off.',
      predict: {
        ask: 'With truncateOldest off, requests over the 4,096 limit are…',
        choices: ['Accepted anyway', 'Rejected (fit rate drops to 0%)', 'Compressed automatically'],
        answer: 1,
      },
      ring: 'cg',
      act: patchAct('Context 1000 → 3000 tok', 'cg', { outputTokens: 3000 }),
      watch: [{ when: [below(stat('cg', 'contextFitRate'), 0.05), at(stat('cg', 'truncatedRate'), 0.95)], holdMs: 1000 }],
      figs: [
        fig(stat('cg', 'contextFitRate'), 'fit rate', 'pct'),
        fig(stat('cg', 'truncatedRate'), 'overflow rate', 'pct'),
      ],
      facts: { ov: { probe: stat('cg', 'truncatedRate'), as: 'pct' } },
      why: 'Overflow rate hits {ov}. Without truncation, the guard rejects oversized prompts before they crash inference; turning truncateOldest on keeps requests flowing by dropping the oldest context.',
    }),
  ],
};

const C_RAGTRACE: Question = {
  id: 'ai-c-ragtrace',
  name: 'RAG Tracer: per-stage visibility and overhead',
  blurb: 'Instruments embedding, retrieval, reranking, and generation stages — each traced stage adds a small fixed overhead.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 30, timeoutMs: 5000 }),
        node('rt', 'ragtrace', 'RAG Tracer', {
          traceEmbedding: true,
          traceRetrieve: true,
          traceRerank: true,
          traceGenerate: true,
          overheadMsPerStage: 2,
        }),
        node('svc', 'service', 'RAG Pipeline', { serviceMs: 20, capacity: 100 }),
      ],
      [edge('c', 'rt'), edge('rt', 'svc')],
    ),
  steps: [
    step({
      id: 'rt-all-four',
      name: 'Trace all 4 stages',
      banner: 'All 4 stages enabled at 2ms overhead each = 8ms total tracing overhead per request.',
      predict: {
        ask: '4 traced stages × 2ms/stage adds how much overhead?',
        choices: ['2ms', '8ms', '40ms'],
        answer: 1,
      },
      ring: 'rt',
      watch: [{ when: [at(stat('rt', 'avgStages'), 3.9), at(stat('rt', 'avgOverheadMs'), 7.5)], holdMs: 1000 }],
      figs: [
        fig(stat('rt', 'avgStages'), 'stages traced', 'count'),
        fig(stat('rt', 'avgOverheadMs'), 'trace overhead', 'ms'),
      ],
      facts: {
        st: { probe: stat('rt', 'avgStages'), as: 'count' },
        ms: { probe: stat('rt', 'avgOverheadMs'), as: 'ms' },
      },
      why: '{st} stages traced at {ms} total overhead. Per-stage spans let you see whether latency came from retrieval, reranking, or generation.',
    }),
    step({
      id: 'rt-two-stages',
      name: 'Disable embedding and rerank spans',
      banner: 'Turn off traceEmbedding and traceRerank so only retrieval and generation are traced.',
      predict: {
        ask: 'Tracing 2 stages instead of 4 cuts tracing overhead to…',
        choices: ['Still 8ms', '4ms', '0ms'],
        answer: 1,
      },
      ring: 'rt',
      act: patchAct('Trace 4 → 2 stages', 'rt', { traceEmbedding: false, traceRerank: false }),
      watch: [{ when: [below(stat('rt', 'avgStages'), 2.2), below(stat('rt', 'avgOverheadMs'), 4.5)], holdMs: 1000 }],
      figs: [
        fig(stat('rt', 'avgStages'), 'stages traced', 'count'),
        fig(stat('rt', 'avgOverheadMs'), 'trace overhead', 'ms'),
      ],
      facts: {
        st: { probe: stat('rt', 'avgStages'), as: 'count' },
        ms: { probe: stat('rt', 'avgOverheadMs'), as: 'ms' },
      },
      why: 'Overhead halves to {ms} across {st} stages. Keep full tracing on while debugging; trim spans only when every millisecond counts.',
    }),
  ],
};

export const RAG_COMPONENT_QUESTIONS: readonly Question[] = [
  C_CHUNKER,
  C_DECOMPOSER,
  C_CITATION,
  C_INTENT,
  C_DECAY,
  C_GUARD,
  C_RAGTRACE,
];
