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

function insertBetween(t: Topology, from: string, to: string, mid: SimNode): Topology {
  return layoutTopology({
    ...t,
    nodes: [...t.nodes, mid],
    edges: [...t.edges.filter((e) => !(e.from === from && e.to === to)), edge(from, mid.id), edge(mid.id, to)],
  });
}

/* ------------------------------------------------------------------ *
 * AI Inference component lessons (8 components)
 * ------------------------------------------------------------------ */

const C_FINETUNE: Question = {
  id: 'ai-c-finetune',
  name: 'Fine-Tuning: training cost vs serving premium',
  blurb: 'Training is a one-time bill per run; hosting the custom weights can carry an ongoing serving premium.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Training Jobs', { rps: 1, timeoutMs: 10000 }),
        node('ft', 'finetune', 'Fine-Tuning', {
          trainingTokens: 10_000_000,
          epochs: 3,
          pricePer1M: 8,
          serviceMs: 500,
          inferencePremiumPct: 50,
        }),
        node('s3', 'objectstore', 'Checkpoints', { serviceMs: 20 }),
      ],
      [edge('c', 'ft'), edge('ft', 's3')],
    ),
  steps: [
    step({
      id: 'ft-baseline',
      name: 'Price one training run',
      banner: '10M training tokens × 3 epochs at $8 per 1M tokens. Watch the per-run cost.',
      predict: {
        ask: '10M tokens × 3 epochs × $8/1M costs how much per run?',
        choices: ['$24', '$240', '$2,400'],
        answer: 1,
      },
      ring: 'ft',
      watch: [{ when: [at(stat('ft', 'costPerRunUsd'), 200)], holdMs: 1000 }],
      figs: [fig(stat('ft', 'costPerRunUsd'), 'cost per run $', 'count')],
      facts: { cost: { probe: stat('ft', 'costPerRunUsd'), as: 'count' } },
      why: 'Each run costs ${cost} (30M token-passes × $8/1M). Training cost scales linearly with dataset size and epochs.',
    }),
    step({
      id: 'ft-double-epochs',
      name: 'Double the epochs',
      banner: 'Raise epochs from 3 to 6 on the same 10M-token dataset.',
      predict: {
        ask: 'Doubling epochs from 3 to 6 moves the per-run cost to…',
        choices: ['Still $240', '$480', '$960'],
        answer: 1,
      },
      ring: 'ft',
      act: patchAct('Epochs 3 → 6', 'ft', { epochs: 6 }),
      watch: [{ when: [at(stat('ft', 'costPerRunUsd'), 450)], holdMs: 1000 }],
      figs: [
        fig(stat('ft', 'costPerRunUsd'), 'cost per run $', 'count'),
        fig(stat('ft', 'inferencePremiumPct'), 'serving premium %', 'count'),
      ],
      facts: {
        cost: { probe: stat('ft', 'costPerRunUsd'), as: 'count' },
        prem: { probe: stat('ft', 'inferencePremiumPct'), as: 'count' },
      },
      why: 'Cost doubles to ${cost} per run, while the hosted serving premium stays {prem}%. Fine-tuning is cheap to run once; the real bill is the ongoing serving premium if you deploy custom weights.',
    }),
  ],
};

const C_BATCH: Question = {
  id: 'ai-c-batch',
  name: 'Continuous Batcher: wait time vs batch size',
  blurb: 'Hold requests briefly so the GPU processes them together — trading a few milliseconds of wait for bigger batches.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 100, timeoutMs: 5000 }),
        node('b', 'batch', 'Continuous Batcher', { maxBatchSize: 16, maxWaitMs: 50, formMs: 1 }),
        node('svc', 'service', 'GPU Worker', { serviceMs: 10, capacity: 100 }),
      ],
      [edge('c', 'b'), edge('b', 'svc')],
    ),
  steps: [
    step({
      id: 'batch-small-wait',
      name: 'Short wait window',
      banner: '100 req/s arrive, maxBatchSize is 16, maxWaitMs is 50ms. In 50ms only ~5 requests arrive before the timer fires.',
      predict: {
        ask: 'At 100 req/s and a 50ms wait cap, mean batch size is roughly…',
        choices: ['1 request', 'About 5–6 requests', 'Full 16 requests'],
        answer: 1,
      },
      ring: 'b',
      watch: [{ when: [at(stat('b', 'meanBatchSize'), 3), below(stat('b', 'meanBatchSize'), 12)], holdMs: 1000 }],
      figs: [
        fig(stat('b', 'meanBatchSize'), 'mean batch size', 'count'),
        fig(stat('b', 'waitBeforeReleaseMs'), 'wait before release', 'ms'),
      ],
      facts: {
        bs: { probe: stat('b', 'meanBatchSize'), as: 'count' },
        wait: { probe: stat('b', 'waitBeforeReleaseMs'), as: 'ms' },
      },
      why: 'Mean batch size is {bs} with {wait} average wait. The timer fires before 16 requests arrive, so latency stays bounded at the cost of smaller batches.',
    }),
    step({
      id: 'batch-raise-load',
      name: 'Higher arrival rate fills the batch',
      banner: 'Raise client traffic to 400 req/s so 16 requests arrive in ~40ms — faster than the 50ms timer.',
      predict: {
        ask: 'When 16 requests arrive before maxWaitMs expires, what happens?',
        choices: ['Batches hit 16 and release early', 'Batches stay at 5', 'All requests are dropped'],
        answer: 0,
      },
      ring: 'c',
      act: patchAct('Traffic 100 → 400 req/s', 'c', { rps: 400 }),
      watch: [{ when: [at(stat('b', 'meanBatchSize'), 12)], holdMs: 1000 }],
      figs: [
        fig(stat('b', 'meanBatchSize'), 'mean batch size', 'count'),
        fig(stat('b', 'waitBeforeReleaseMs'), 'wait before release', 'ms'),
      ],
      facts: {
        bs: { probe: stat('b', 'meanBatchSize'), as: 'count' },
        wait: { probe: stat('b', 'waitBeforeReleaseMs'), as: 'ms' },
      },
      why: 'Mean batch size climbs to {bs} and average wait drops to {wait}. Under heavy load the batch fills before the timer, giving you both full GPU batches and lower queuing delay.',
    }),
  ],
};

const C_KVCACHE: Question = {
  id: 'ai-c-kvcache',
  name: 'KV Cache Manager: memory blocks and evictions',
  blurb: 'Paged KV blocks store attention state per sequence; when the pool fills up, cold blocks are evicted.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('kv', 'kvcache', 'KV Cache Manager', {
          maxBlocks: 500,
          blockTokens: 16,
          promptTokens: 1000,
          outputTokens: 500,
        }),
        node('svc', 'service', 'Inference', { serviceMs: 10, capacity: 100 }),
      ],
      [edge('c', 'kv'), edge('kv', 'svc')],
    ),
  steps: [
    step({
      id: 'kv-evict',
      name: 'Fill the block pool',
      banner: 'Each 1,500-token request needs 94 blocks (16 tokens/block) from a 500-block pool. A finished request leaves its blocks cached for reuse, so at 20 req/s the pool fills with cache in well under a second.',
      predict: {
        ask: 'Once cached blocks fill the 500-block pool, what happens to new requests?',
        choices: ['The pool grows automatically', 'Old blocks are evicted to make room', 'Requests skip attention'],
        answer: 1,
      },
      ring: 'kv',
      watch: [{ when: [at(stat('kv', 'evictionsPerS'), 100)], holdMs: 1000 }],
      figs: [
        fig(stat('kv', 'evictionsPerS'), 'evictions/s', 'rate'),
        fig(stat('kv', 'usedBlocks'), 'used blocks', 'count'),
      ],
      facts: {
        ev: { probe: stat('kv', 'evictionsPerS'), as: 'rate' },
        used: { probe: stat('kv', 'usedBlocks'), as: 'count' },
      },
      why: 'Only {used} blocks are in active use, yet the manager evicts {ev}/s of cold cached blocks to admit new sequences. Evicting a prefix block means the next call with that prefix must recompute its prefill.',
    }),
    step({
      id: 'kv-shorter-context',
      name: 'Cut prompt length in half',
      banner: 'Shrink promptTokens from 1,000 to 256 and outputTokens from 500 to 128 (now only 24 blocks per request).',
      predict: {
        ask: 'Requiring 4× fewer blocks per request changes evictions/s by…',
        choices: ['Increasing evictions 4×', 'Dropping evictions roughly 4×', 'No change'],
        answer: 1,
      },
      ring: 'kv',
      act: patchAct('Context 1500 → 384 tok', 'kv', { promptTokens: 256, outputTokens: 128 }),
      // The step reruns on an empty pool; wait for the cache to fill and churn.
      watch: [{ when: [at(stat('kv', 'evictionsPerS'), 300), below(stat('kv', 'evictionsPerS'), 700)], holdMs: 1000 }],
      figs: [fig(stat('kv', 'evictionsPerS'), 'evictions/s', 'rate')],
      facts: { ev: { probe: stat('kv', 'evictionsPerS'), as: 'rate' } },
      why: 'Evictions drop to {ev}/s. KV memory pressure is proportional to total tokens in flight — shorter contexts directly buy back cache residency.',
    }),
  ],
};

const C_SPECDECODE: Question = {
  id: 'ai-c-specdecode',
  name: 'Speculative Decoder: draft acceptance sets speedup',
  blurb: 'A small draft model guesses k tokens and the target verifies them in one pass; speedup rises with acceptance rate.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('sd', 'specdecode', 'Speculative Decoder', {
          draftTokensPerStep: 4,
          acceptanceRatePct: 80,
          draftLatencyMs: 2,
          targetLatencyMs: 20,
          rollbackCostMs: 2,
        }),
        node('svc', 'service', 'Sink', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'sd'), edge('sd', 'svc')],
    ),
  steps: [
    step({
      id: 'sd-high-accept',
      name: 'High draft acceptance (80%)',
      banner: 'Draft proposes 4 tokens at 80% acceptance. Drafts are kept until the first miss, so a step yields (1 − 0.8⁵)/0.2 ≈ 3.4 tokens in 4×2ms drafting + 20ms verify + rollback ≈ 31ms, vs 1 token per 20ms without drafting.',
      predict: {
        ask: 'At 80% acceptance on 4 draft tokens, speedup vs no-draft is roughly…',
        choices: ['1.0× (no gain)', 'About 2×', '4×'],
        answer: 1,
      },
      ring: 'sd',
      watch: [{ when: [at(stat('sd', 'speedupVsNoDraft'), 2)], holdMs: 1000 }],
      figs: [
        fig(stat('sd', 'speedupVsNoDraft'), 'speedup vs no-draft', 'count'),
        fig(stat('sd', 'acceptedPerS'), 'accepted tok/s', 'rate'),
      ],
      facts: { sp: { probe: stat('sd', 'speedupVsNoDraft'), as: 'count' } },
      why: 'Speedup is {sp}×. The target verifies all 4 draft tokens in one forward pass, so high acceptance turns one target pass into several output tokens, minus the cost of drafting them.',
    }),
    step({
      id: 'sd-low-accept',
      name: 'Domain mismatch drops acceptance to 20%',
      banner: 'Switch to an out-of-domain workload where the draft model only gets 20% of tokens right.',
      predict: {
        ask: 'At 20% acceptance, most drafts are wasted and rejected tokens add rollback cost — speedup becomes…',
        choices: ['Still ~2×', 'Below 1× (slower than no drafting)', 'Zero'],
        answer: 1,
      },
      ring: 'sd',
      act: patchAct('Acceptance 80% → 20%', 'sd', { acceptanceRatePct: 20 }),
      watch: [{ when: [below(stat('sd', 'speedupVsNoDraft'), 0.9)], holdMs: 1000 }],
      figs: [
        fig(stat('sd', 'speedupVsNoDraft'), 'speedup vs no-draft', 'count'),
        fig(stat('sd', 'rejectedPerS'), 'rejected tok/s', 'rate'),
      ],
      facts: {
        sp: { probe: stat('sd', 'speedupVsNoDraft'), as: 'count' },
        rej: { probe: stat('sd', 'rejectedPerS'), as: 'rate' },
      },
      why: 'Speedup falls to {sp}× with {rej} rejected tokens/s. Speculative decoding only pays off when the draft model closely matches the target distribution.',
    }),
  ],
};

const C_COMPRESS: Question = {
  id: 'ai-c-compress',
  name: 'Prompt Compressor: spend milliseconds to save tokens',
  blurb: 'Trim redundant prompt tokens before inference to cut prefill cost and KV pressure.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 20, timeoutMs: 5000 }),
        node('pc', 'compress', 'Prompt Compressor', {
          promptTokens: 2000,
          compressionRatio: 0.5,
          compressMsPerTok: 0.005,
          minPromptTokens: 64,
        }),
        node('svc', 'service', 'Inference', { serviceMs: 20, capacity: 100 }),
      ],
      [edge('c', 'pc'), edge('pc', 'svc')],
    ),
  steps: [
    step({
      id: 'pc-half',
      name: '50% compression on 2,000-token prompts',
      banner: '20 req/s × 2,000 tokens compressed to 50% saves 1,000 tokens per request at 10ms compression cost.',
      predict: {
        ask: 'At 20 req/s saving 1,000 tokens each, tokens saved per second is…',
        choices: ['2,000 tok/s', '20,000 tok/s', '200,000 tok/s'],
        answer: 1,
      },
      ring: 'pc',
      watch: [{ when: [at(stat('pc', 'tokensSavedRate'), 15000)], holdMs: 1000 }],
      figs: [
        fig(stat('pc', 'tokensSavedRate'), 'tokens saved/s', 'rate'),
        fig(stat('pc', 'meanCompressionRatio'), 'compression ratio', 'count'),
      ],
      facts: { saved: { probe: stat('pc', 'tokensSavedRate'), as: 'rate' } },
      why: 'The compressor strips {saved} tokens/s before inference. You pay a fixed 10ms pre-pass to avoid paying prefill and KV memory on half the prompt.',
    }),
    step({
      id: 'pc-aggressive',
      name: 'Tighter compression (25% kept)',
      banner: 'Lower compressionRatio from 0.5 to 0.25 so only 500 of 2,000 tokens survive.',
      predict: {
        ask: 'Keeping 25% instead of 50% increases tokens saved/s to roughly…',
        choices: ['10,000 tok/s', '30,000 tok/s', '100,000 tok/s'],
        answer: 1,
      },
      ring: 'pc',
      act: patchAct('Keep ratio 0.5 → 0.25', 'pc', { compressionRatio: 0.25 }),
      watch: [{ when: [at(stat('pc', 'tokensSavedRate'), 25000)], holdMs: 1000 }],
      figs: [
        fig(stat('pc', 'tokensSavedRate'), 'tokens saved/s', 'rate'),
        fig(stat('pc', 'meanCompressionRatio'), 'compression ratio', 'count'),
      ],
      facts: { saved: { probe: stat('pc', 'tokensSavedRate'), as: 'rate' } },
      why: 'Savings jump to {saved} tokens/s. The tradeoff is information loss: aggressive compression cuts cost, but can drop details the model needed.',
    }),
  ],
};

const C_MODELROUTER: Question = {
  id: 'ai-c-modelrouter',
  name: 'Model Router: send easy queries to the fast model',
  blurb: 'Route simple prompts to a small fast model and reserve the large slow model for hard queries.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 40, timeoutMs: 5000 }),
        node('mr', 'modelrouter', 'Model Router', {
          routeBy: 'difficultyRoll',
          easyThresholdPct: 80,
          capacity: 100,
        }),
        // Buildsys patch: the models own their latency (the router used to add it).
        node('small', 'service', 'Small Model', { serviceMs: 100, serviceCv: 0, capacity: 100 }),
        node('large', 'service', 'Large Model', { serviceMs: 800, serviceCv: 0, capacity: 100 }),
      ],
      [edge('c', 'mr'), edge('mr', 'small'), edge('mr', 'large')],
    ),
  steps: [
    step({
      id: 'mr-easy-heavy',
      name: '80% easy, 20% hard',
      banner: 'With 80% easy (100ms) and 20% hard (800ms), weighted average route latency is 0.8×100 + 0.2×800 = 240ms.',
      predict: {
        ask: 'Sending 80% of traffic to the 100ms model puts mean route latency near…',
        choices: ['100ms', '240ms', '800ms'],
        answer: 1,
      },
      ring: 'mr',
      // Slow calls finish 800ms late; wait until they are in the mean.
      watch: [{ when: [at(stat('mr', 'easyRate'), 20), at(stat('mr', 'meanRouteMs'), 200), below(stat('mr', 'meanRouteMs'), 300)], holdMs: 1500 }],
      figs: [
        fig(stat('mr', 'easyRate'), 'easy/s', 'rate'),
        fig(stat('mr', 'hardRate'), 'hard/s', 'rate'),
        fig(stat('mr', 'meanRouteMs'), 'mean route latency', 'ms'),
      ],
      facts: {
        easy: { probe: stat('mr', 'easyRate'), as: 'rate' },
        ms: { probe: stat('mr', 'meanRouteMs'), as: 'ms' },
      },
      why: '{easy}/s take the fast path, keeping mean latency at {ms}. Most production traffic is routine — routing avoids paying frontier-model latency on easy prompts.',
    }),
    step({
      id: 'mr-hard-heavy',
      name: 'Shift to 20% easy, 80% hard',
      banner: 'Now only 20% of prompts qualify as easy; 80% escalate to the 800ms large model.',
      predict: {
        ask: 'With 80% going to the 800ms model, mean route latency rises to ≈',
        choices: ['240ms', '660ms', '1,600ms'],
        answer: 1,
      },
      ring: 'mr',
      act: patchAct('Easy share 80% → 20%', 'mr', { easyThresholdPct: 20 }),
      watch: [{ when: [at(stat('mr', 'meanRouteMs'), 520), at(stat('mr', 'hardRate'), 20)], holdMs: 1000 }],
      figs: [
        fig(stat('mr', 'hardRate'), 'hard/s', 'rate'),
        fig(stat('mr', 'meanRouteMs'), 'mean route latency', 'ms'),
      ],
      facts: {
        hard: { probe: stat('mr', 'hardRate'), as: 'rate' },
        ms: { probe: stat('mr', 'meanRouteMs'), as: 'ms' },
      },
      why: 'Hard traffic climbs to {hard}/s and mean latency jumps to {ms}. A router only saves latency and money when the classifier can reliably keep most traffic on the small tier.',
    }),
  ],
};

const C_KVROUTER: Question = {
  id: 'ai-c-kvrouter',
  name: 'KV Router: spread load across inference replicas',
  blurb: 'A load balancer in front of inference replicas prevents a single GPU from saturating.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 120, timeoutMs: 500 }),
        node('r1', 'service', 'GPU Replica 1', { serviceMs: 15, instances: 1, capacity: 1, queueLimit: 5 }),
      ],
      [edge('c', 'r1')],
    ),
  steps: [
    step({
      id: 'kvr-overload',
      name: 'One replica saturates',
      banner: '120 req/s hit a single GPU replica that can only finish ~66 req/s (15ms per call). Watch failures climb.',
      predict: {
        ask: 'Offering 120 req/s to a 66 req/s replica causes…',
        choices: ['Zero failures', 'Queueing and timeouts', 'Automatic 2× speedup'],
        answer: 1,
      },
      ring: 'r1',
      watch: [{ when: [at({ of: 'failing' }, 0.1)], holdMs: 1000 }],
      figs: [fig({ of: 'failing' }, 'failing', 'pct')],
      facts: { fail: { probe: { of: 'failing' }, as: 'pct' } },
      why: '{fail} of requests fail. One replica cannot clear 120 req/s when each call takes 15ms.',
    }),
    step({
      id: 'kvr-add-router',
      name: 'Add a KV Router + second replica',
      banner: 'Place a KV Router in front of two GPU replicas so combined capacity becomes ~133 req/s.',
      predict: {
        ask: 'Splitting 120 req/s across two 66 req/s replicas drops failing to…',
        choices: ['Still >10%', 'Near 0%', '50%'],
        answer: 1,
      },
      ring: 'kvr',
      act: {
        label: 'Insert KV Router + 2nd replica',
        change: {
          kind: 'build',
          build: () =>
            topo(
              [
                node('c', 'client', 'Client', { rps: 120, timeoutMs: 500 }),
                node('kvr', 'lb', 'KV Router', { serviceMs: 1 }),
                node('r1', 'service', 'GPU Replica 1', { serviceMs: 15, instances: 1, capacity: 1, queueLimit: 50 }),
                node('r2', 'service', 'GPU Replica 2', { serviceMs: 15, instances: 1, capacity: 1, queueLimit: 50 }),
              ],
              [edge('c', 'kvr'), edge('kvr', 'r1'), edge('kvr', 'r2')],
            ),
        },
      },
      watch: [{ when: [below({ of: 'failing' }, 0.05)], holdMs: 1000 }],
      figs: [fig({ of: 'failing' }, 'failing', 'pct')],
      facts: { fail: { probe: { of: 'failing' }, as: 'pct' } },
      why: 'Failing drops to {fail}. In production, KV-aware routers go one step further: they hash the prompt prefix so repeated conversations land on the replica that already holds their KV blocks.',
    }),
  ],
};

const C_SEMCACHE: Question = {
  id: 'ai-c-semcache',
  name: 'Semantic Cache: skip inference on repeated questions',
  blurb: 'Caching answers to similar queries cuts tail latency and GPU load — as long as hit rate stays high.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Client', { rps: 60, timeoutMs: 500 }),
        node('inf', 'service', 'Inference', { serviceMs: 25, instances: 1, capacity: 1, queueLimit: 5 }),
      ],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'sc-uncached',
      name: 'No cache: inference saturates',
      banner: '60 req/s hit an inference tier that can only serve 40 req/s (25ms/call).',
      predict: {
        ask: 'Without a cache, 60 req/s against 40 req/s capacity leads to…',
        choices: ['Healthy 0% errors', 'Rising failures from saturation', 'Instant 1ms responses'],
        answer: 1,
      },
      ring: 'inf',
      watch: [{ when: [at({ of: 'failing' }, 0.1)], holdMs: 1000 }],
      figs: [fig({ of: 'failing' }, 'failing', 'pct')],
      facts: { fail: { probe: { of: 'failing' }, as: 'pct' } },
      why: 'Failing reaches {fail}. Every repeated question pays the full 25ms inference cost.',
    }),
    step({
      id: 'sc-insert',
      name: 'Insert Semantic Cache (60% hit rate)',
      banner: 'Put a Semantic Cache in front of inference: 60% of queries return in 2ms without touching the GPU.',
      predict: {
        ask: 'With 60% absorbed by the cache, inference only sees 24 req/s — failing drops to…',
        choices: ['Still >10%', 'Near 0%', '60%'],
        answer: 1,
      },
      ring: 'sc',
      act: {
        label: 'Insert Semantic Cache',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'inf', node('sc', 'cache', 'Semantic Cache', { hitRate: 0.6, serviceMs: 2 })),
        },
      },
      watch: [{ when: [below({ of: 'failing' }, 0.05)], holdMs: 1000 }],
      figs: [fig({ of: 'failing' }, 'failing', 'pct')],
      facts: { fail: { probe: { of: 'failing' }, as: 'pct' } },
      why: 'Failing falls to {fail}. The catch with semantic caches is false hits: setting the similarity threshold too loose returns a cached answer to a slightly different question.',
    }),
  ],
};

export const INFERENCE_COMPONENT_QUESTIONS: readonly Question[] = [
  C_FINETUNE,
  C_BATCH,
  C_KVCACHE,
  C_SPECDECODE,
  C_COMPRESS,
  C_MODELROUTER,
  C_KVROUTER,
  C_SEMCACHE,
];
