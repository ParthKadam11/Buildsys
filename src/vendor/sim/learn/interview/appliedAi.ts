import { defaultConfig } from '../../sim/presets';
import type { NodeConfig, NodeKind, SimEdge, SimNode, Topology } from '../../sim/types';
import type { Cond, Fig, Probe, StatField } from '../exampleTask';
import { layoutTopology } from './layout';
import type { Fact, LearnStep, Question } from './types';

/* ------------------------------------------------------------------ *
 * "Applied AI": Buildsys's own learning path (docs/APPLIED_AI_LEARNING_PATH.md).
 *
 * Experiment-first lessons over the applied-AI kinds in behaviour-ai.ts:
 * predict -> break one knob -> watch a measured stat -> explain. Every
 * threshold below was set from the verified numbers in
 * docs/FINAL_AI_IMPLEMENTATION_PLAN.md §1 and is exercised headlessly by
 * appliedAi.test.ts at several seeds.
 * ------------------------------------------------------------------ */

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

/** Buildsys patch helpers: integration steps insert a component into the
 * live design so the learner watches it appear and traffic reroute through
 * it, instead of only turning a knob on a pre-built graph. */
function insertBetween(t: Topology, from: string, to: string, mid: SimNode): Topology {
  return layoutTopology({
    ...t,
    nodes: [...t.nodes, mid],
    edges: [...t.edges.filter((e) => !(e.from === from && e.to === to)), edge(from, mid.id), edge(mid.id, to)],
  });
}

function appendAfter(t: Topology, from: string, added: SimNode[]): Topology {
  return layoutTopology({
    ...t,
    nodes: [...t.nodes, ...added],
    edges: [...t.edges, ...added.map((n, i) => edge(i === 0 ? from : added[i - 1].id, n.id))],
  });
}

/* Shared inference configs for the lesson topologies. */
const INF_FORMULA = { stepScheduler: 'formula' } as Partial<NodeConfig>;
const inf = (id: string, label: string, o: Partial<NodeConfig> = {}) =>
  node(id, 'inference', label, { ...INF_FORMULA, promptTokens: 1000, outputTokens: 500, ...o });
const client_ = (id: string, rps: number, o: Partial<NodeConfig> = {}) =>
  node(id, 'client', 'Client', { rps, timeoutMs: 5000, ...o });

/* ------------------------------------------------------------------ */

const AI00: Question = {
  id: 'ai-00',
  name: 'Diagnostic: slots, queues, p95',
  blurb: 'Five minutes that route you: if the classic vocabulary is shaky, start with the tour instead.',
  start: () =>
    topo(
      [client_('c', 50), node('svc', 'service', 'Service', { capacity: 8, serviceMs: 25, queueLimit: 256 })],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'slots-first',
      name: 'What fills first',
      banner: 'A service with 8 slots doing 25ms of work each. Traffic is about to jump past what it can do.',
      predict: {
        ask: 'At 400 requests a second offered, what fills up first?',
        choices: ['The service’s 8 slots', 'The network connection', 'The client’s timeout'],
        answer: 0,
      },
      act: patchAct('Offer 400 a second', 'c', { rps: 400 }),
      watch: [{ when: [{ probe: { of: 'waiting', node: 'svc' }, atLeast: 10 }], holdMs: 1000 }],
      figs: [
        fig({ of: 'waiting', node: 'svc' }, 'waiting in line'),
        fig({ of: 'busy', node: 'svc' }, 'service busy'),
        fig({ of: 'p99' }, 'p99 latency', 'ms'),
      ],
      facts: {
        waiting: { probe: { of: 'waiting', node: 'svc' }, as: 'count', peak: true },
        busy: { probe: { of: 'busy', node: 'svc' }, as: 'pct', peak: true },
      },
      why: 'The line reached {waiting} waiting while the service sat at {busy} busy: 8 slots × 25ms caps at about 320 a second, and everything past that queues.',
    }),
    step({
      id: 'p99-follows-queue',
      name: 'p99 follows the queue',
      banner: 'Same service, now twice as slow per request (50ms). The ceiling halves with it.',
      predict: {
        ask: 'What happens to p99 latency as the queue builds?',
        choices: ['Stays near 25ms', 'Explodes past 200ms', 'Falls, the service tries harder'],
        answer: 1,
      },
      act: patchAct('Slow the service to 50ms', 'svc', { serviceMs: 50 }),
      watch: [{ when: [{ probe: { of: 'p99' }, atLeast: 200 }], holdMs: 1000 }],
      figs: [fig({ of: 'p99' }, 'p99 latency', 'ms'), fig({ of: 'waiting', node: 'svc' }, 'waiting in line')],
      facts: { p99: { probe: { of: 'p99' }, as: 'ms', peak: true } },
      why: 'p99 peaked at {p99}. Near saturation, latency is queueing, not work - that is the vocabulary the AI lessons build on.',
    }),
  ],
};

const AI01: Question = {
  id: 'ai-01',
  name: 'Tokens are money and time',
  blurb: 'Input tokens are parallel and cheap; output tokens are serial and priced like it.',
  start: () =>
    topo(
      [
        client_('c', 50),
        inf('inf', 'Inference (hosted)', {
          inferenceMode: 'hosted',
          serviceMs: 300,
          inputPricePer1M: 3,
          outputPricePer1M: 15,
        }),
      ],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'prompt-cost',
      name: 'Bigger prompt',
      banner: 'Every call carries a 1,000-token prompt. Quadruple it and watch the token rate - the cost meter follows.',
      predict: {
        ask: 'Prompt 1,000 → 4,000 tokens at 50 calls/s: input tokens a second become…',
        choices: ['50,000', '200,000', 'Unchanged - prompts are free'],
        answer: 1,
      },
      act: patchAct('Prompt = 4,000 tokens', 'inf', { promptTokens: 4000 }),
      watch: [{ when: [at(stat('inf', 'inTokRate'), 150000)], holdMs: 1500 }],
      figs: [
        fig(stat('inf', 'inTokRate'), 'input tok/s', 'rate'),
        fig(stat('inf', 'outTokRate'), 'output tok/s', 'rate'),
        fig(stat('inf', 'costRateUsd'), 'cost $/s', 'rate'),
      ],
      facts: { inTok: { probe: stat('inf', 'inTokRate'), as: 'rate' } },
      why: 'Input runs at {inTok} - 50 calls times 4,000 tokens. Boring arithmetic, but it is the whole bill for the prompt half.',
    }),
    step({
      id: 'output-cost',
      name: 'Longer answers',
      banner: 'Answers are priced 5× input here ($15 vs $3 per 1M) because they are generated one token at a time.',
      predict: {
        ask: 'Answers 500 → 2,000 tokens: total cost rate becomes about…',
        choices: ['$0.60/s', '$2.10/s', '$6.00/s'],
        answer: 1,
      },
      act: patchAct('Answers = 2,000 tokens', 'inf', { outputTokens: 2000 }),
      watch: [{ when: [at(stat('inf', 'costRateUsd'), 1.2)], holdMs: 1500 }],
      figs: [fig(stat('inf', 'costRateUsd'), 'cost $/s', 'rate'), fig(stat('inf', 'outTokRate'), 'output tok/s', 'rate')],
      facts: { cost: { probe: stat('inf', 'costRateUsd'), as: 'rate' } },
      why: 'About {cost} now: 50 calls × (4,000×$3 + 2,000×$15)/1M. Output length is the lever nobody watches.',
    }),
  ],
};

const AI02: Question = {
  id: 'ai-02',
  name: 'First token ≠ finished',
  blurb: 'TTFT and total time are different clocks. Streaming shows the first one.',
  start: () =>
    topo(
      [client_('c', 2), inf('inf', 'Inference', { promptTokens: 1000, outputTokens: 500 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'ttft-vs-total',
      name: 'Two clocks',
      banner: '1,000 prompt tokens, 500 out. Prefill is parallel; decode is one token per step (~4.8ms each on H100).',
      predict: {
        ask: 'Time to first token vs time to finish: which pair is right?',
        choices: ['~40ms vs ~2.4s', '~2.4s both', '~40ms both'],
        answer: 0,
      },
      act: patchAct('Turn streaming on', 'inf', { streamOutput: true }),
      watch: [{ when: [at(stat('inf', 'ttftMeanMs'), 25), at(stat('inf', 'totalMeanMs'), 1500)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms'),
        fig(stat('inf', 'totalMeanMs'), 'total time', 'ms'),
      ],
      facts: {
        ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' },
        total: { probe: stat('inf', 'totalMeanMs'), as: 'ms' },
      },
      why: 'First token at {ttft}; finished at {total}. Streaming moves the user’s wait from the second number to the first.',
    }),
  ],
};

const AI03: Question = {
  id: 'ai-03',
  name: 'The batch-1 roofline',
  blurb: 'One user, one step: every decode token streams all the weights. Precision is bandwidth.',
  start: () =>
    topo(
      [client_('c', 2), inf('inf', 'Inference', { promptTokens: 64, outputTokens: 8, maxBatchSeqs: 1 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'fp16-tpot',
      name: 'FP16 baseline',
      banner: '8B in FP16 = 16GB of weights. H100 streams 3,350GB/s. One token per sequence per step.',
      predict: {
        ask: 'Single-user decode time per token (TPOT) on H100, FP16?',
        choices: ['~0.5ms', '~4.8ms', '~48ms'],
        answer: 1,
      },
      watch: [{ when: [at(stat('inf', 'tpotMeanMs'), 3.5), below(stat('inf', 'tpotMeanMs'), 6)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms')],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: 'TPOT is {tpot}: 16GB ÷ 3,350GB/s. The weights are the workload; compute is nearly free at batch 1.',
    }),
    step({
      id: 'fp8-halves',
      name: 'FP8 halves the stream',
      banner: 'FP8 halves the bytes per weight. Nothing else changes.',
      predict: {
        ask: 'FP8 TPOT becomes about…',
        choices: ['~4.8ms (same)', '~2.4ms', '~0.5ms'],
        answer: 1,
      },
      act: patchAct('Switch to FP8', 'inf', { precision: 'fp8' }),
      watch: [{ when: [below(stat('inf', 'tpotMeanMs'), 3.2)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms')],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: 'Now {tpot} per token. Halve the bytes, halve the stream time - at batch 1, precision is bandwidth.',
    }),
    step({
      id: 'int4-again',
      name: 'INT4 again',
      banner: 'INT4 halves the bytes once more.',
      act: patchAct('Switch to INT4', 'inf', { precision: 'int4' }),
      watch: [{ when: [below(stat('inf', 'tpotMeanMs'), 1.8)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms')],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: '{tpot} per token. Decode at batch 1 is a memory-streaming problem - that is the whole trick, and its limit.',
    }),
  ],
};

const AI04: Question = {
  id: 'ai-04',
  name: 'The batching knee',
  blurb: 'Batching is nearly free - until the step turns compute-bound and TPOT climbs.',
  start: () =>
    topo(
      [client_('c', 100), inf('inf', 'Inference', { promptTokens: 64, outputTokens: 20, stepScheduler: 'steps' })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'free-throughput',
      name: 'Free throughput',
      banner: '100 calls a second, short answers. The scheduler batches them: one weight stream serves everyone.',
      predict: {
        ask: 'At ~10 sequences in flight, TPOT vs batch-1 (4.8ms) is…',
        choices: ['About the same', '10× slower', '10× faster'],
        answer: 0,
      },
      watch: [{ when: [at(stat('inf', 'tpotMeanMs'), 3.5), below(stat('inf', 'tpotMeanMs'), 5.6)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'inFlight'), 'sequences live', 'count'),
        fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms'),
        fig(stat('inf', 'outTokRate'), 'output tok/s', 'rate'),
      ],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: 'TPOT holds at {tpot} while throughput stacks up sequences. Free - because the step was bandwidth-bound and extra tokens ride along.',
    }),
    step({
      id: 'past-the-knee',
      name: 'Past the knee',
      banner: 'Now offer 2,000 a second. The step turns compute-bound around batch ~118 on this GPU.',
      predict: {
        ask: 'TPOT now…',
        choices: ['Still ~4.8ms', 'Climbs past 8ms', 'Collapses to zero'],
        answer: 1,
      },
      act: patchAct('Offer 2,000 a second', 'c', { rps: 2000, timeoutMs: 60000 }),
      watch: [{ when: [at(stat('inf', 'tpotMeanMs'), 8)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'inFlight'), 'sequences live', 'count'),
        fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms'),
      ],
      facts: {
        tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' },
        live: { probe: stat('inf', 'inFlight'), as: 'count', peak: true },
      },
      why: 'With {live} sequences live, TPOT is {tpot}: the compute term (2·N·tokens per step) now dominates the bandwidth term. That crossover is the knee - computable before you ever run it.',
    }),
  ],
};

const AI05: Question = {
  id: 'ai-05',
  name: 'The KV cliff',
  blurb: 'Context length divides concurrency. The KV pool, not compute, is the hard wall.',
  start: () =>
    topo(
      [client_('c', 5), inf('inf', 'Inference', { promptTokens: 4096, outputTokens: 10, kvPoolGiB: 2 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'count-the-pool',
      name: 'Count the pool',
      banner: 'KV pool: 2 GiB. Each 4k sequence holds 4096 × 131,072B ≈ 0.5 GiB of KV cache.',
      predict: {
        ask: 'How many 4k sequences fit in the pool at once?',
        choices: ['About 4', 'About 40', 'About 400'],
        answer: 0,
      },
      act: patchAct('Offer 30 a second', 'c', { rps: 30, timeoutMs: 60000 }),
      watch: [{ when: [at(stat('inf', 'queued'), 2)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'kvOccupancy'), 'KV pool used', 'pct'),
        fig(stat('inf', 'queued'), 'waiting for KV', 'count'),
      ],
      facts: {
        queued: { probe: stat('inf', 'queued'), as: 'count', peak: true },
        kv: { probe: stat('inf', 'kvOccupancy'), as: 'pct', peak: true },
      },
      why: 'The pool pins at {kv} and {queued} requests wait for KV space. Four sequences was the whole budget - compute had room to spare.',
    }),
    step({
      id: 'longer-context',
      name: 'Longer context',
      banner: 'Now make every prompt 32k tokens - eight times the KV per sequence.',
      predict: {
        ask: 'Sequences that fit now…',
        choices: ['Still 4', 'Not even one', 'About 32'],
        answer: 1,
      },
      act: patchAct('Prompts = 32k tokens', 'inf', { promptTokens: 32768 }),
      watch: [{ when: [at(stat('inf', 'queued'), 20)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'queued'), 'waiting for KV', 'count')],
      facts: { queued: { probe: stat('inf', 'queued'), as: 'count', peak: true } },
      why: 'One 32k sequence needs 4 GiB - more than the whole pool. {queued} requests are queued forever: the cliff is not slow, it is a wall.',
    }),
  ],
};

const AI06: Question = {
  id: 'ai-06',
  name: 'Speculative decoding',
  blurb: 'A tiny draft model guesses, the big model verifies in parallel. Measured 3.55× - at batch 1.',
  start: () =>
    topo(
      [client_('c', 2), inf('inf', 'Inference', { promptTokens: 64, outputTokens: 20, maxBatchSeqs: 1 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'draft-gain',
      name: 'The draft gain',
      banner: 'A 1B draft model proposes tokens; the 8B verifier checks them in one parallel pass.',
      predict: {
        ask: 'Batch-1 speed-up from the 1B draft?',
        choices: ['About 1.2×', 'About 3.5×', 'About 10×'],
        answer: 1,
      },
      act: patchAct('Add the 1B draft model', 'inf', { speculativeDraft: '1b' }),
      watch: [{ when: [below(stat('inf', 'tpotMeanMs'), 2)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms')],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: 'TPOT falls to {tpot} - on the measured anchor (70B fp8/H200: 51.14 → 181.74 tok/s) that is the same 3.55×. Verification is parallel; drafting is the serial part that remains.',
    }),
    step({
      id: 'draft-off',
      name: 'Draft off',
      banner: 'Remove the draft and the step returns to streaming every weight per token.',
      act: patchAct('Turn the draft off', 'inf', { speculativeDraft: 'off' }),
      watch: [{ when: [at(stat('inf', 'tpotMeanMs'), 3.5)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'tpotMeanMs'), 'ms per token', 'ms')],
      facts: { tpot: { probe: stat('inf', 'tpotMeanMs'), as: 'ms' } },
      why: 'Back to {tpot}. And the caveat travels with the number: at high batch the verifier is already compute-saturated, so the same draft buys far less - the 3.55× is a batch-1 measurement, not a constant.',
    }),
  ],
};

const AI07: Question = {
  id: 'ai-07',
  name: 'Tokens before auth',
  blurb: 'Admission order is a security property: the bucket spends before credentials are checked.',
  start: () =>
    topo(
      [
        client_('c', 500),
        node('svc', 'service', 'Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'bucket-first',
      name: 'The bucket first',
      banner: 'The service is taking the full 500/s. Insert the gateway in front of it: 300 tokens/s sustained, burst 300, 1% bad credentials.',
      predict: {
        ask: 'How many a second actually get through once the gateway is in?',
        choices: ['500', 'About 300', 'About 50'],
        answer: 1,
      },
      ring: 'gw',
      act: {
        label: 'Insert the AI gateway',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'svc',
              node('gw', 'apigateway', 'AI Gateway', { rateLimitRps: 300, burst: 300, authFailRate: 0.01 }),
            ),
        },
      },
      watch: [
        { when: [at(stat('gw', 'admittedRate'), 250), below(stat('gw', 'admittedRate'), 340), at(stat('gw', 'throttledRate'), 100)], holdMs: 1500 },
      ],
      figs: [
        fig(stat('gw', 'admittedRate'), 'admitted/s', 'rate'),
        fig(stat('gw', 'throttledRate'), 'throttled/s', 'rate'),
        fig(stat('gw', 'authRejectRate'), 'bad auth/s', 'rate'),
      ],
      facts: {
        admitted: { probe: stat('gw', 'admittedRate'), as: 'rate' },
        throttled: { probe: stat('gw', 'throttledRate'), as: 'rate' },
      },
      why: 'About {admitted} a second admitted, {throttled} throttled. The bucket is spent before the auth roll - bad credentials burn real tokens, so an attacker’s junk traffic costs the defender twice.',
    }),
    step({
      id: 'auth-share',
      name: 'The 5% tax',
      banner: 'Raise bad credentials to 5% of admitted traffic — watch who pays for them.',
      act: patchAct('Bad auth = 5%', 'gw', { authFailRate: 0.05 }),
      watch: [{ when: [at(stat('gw', 'authRejectRate'), 10)], holdMs: 1500 }],
      figs: [fig(stat('gw', 'authRejectRate'), 'bad auth/s', 'rate')],
      facts: { bad: { probe: stat('gw', 'authRejectRate'), as: 'rate' } },
      why: '{bad} a second rejected for bad auth - the configured share of admitted, spent from the bucket before credentials were even checked. Admission order decides who pays for junk traffic.',
    }),
  ],
};

const AI08: Question = {
  id: 'ai-08',
  name: 'Spend caps overshoot',
  blurb: 'A dollar bucket with a flush interval spends past its cap between resets. Production gateways flush; this one pre-checks.',
  start: () =>
    topo(
      [
        client_('c', 10),
        node('gw', 'apigateway', 'AI Gateway', {
          rateLimitRps: 100000,
          burst: 100000,
          authFailRate: 0,
          budgetUsdPerWindow: 0.05,
          budgetWindowSec: 60,
          flushIntervalSec: 60,
          requestCostUsd: 0.01,
        }),
        node('svc', 'service', 'Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'gw'), edge('gw', 'svc')],
    ),
  steps: [
    step({
      id: 'cap-binds',
      name: 'The cap binds',
      banner: 'Budget: $0.05 per 60s window. Each request costs $0.01. Offer 100 a second.',
      predict: {
        ask: 'How far past $0.05 can spend go in one window?',
        choices: ['Exactly $0.05 - five requests', 'About $60 - a flush interval of traffic', 'Unbounded'],
        answer: 0,
      },
      act: patchAct('Offer 100 a second', 'c', { rps: 100 }),
      watch: [{ when: [at(stat('gw', 'budgetRejectRate'), 50)], holdMs: 1500 }],
      figs: [
        fig(stat('gw', 'budgetRejectRate'), 'budget rejects/s', 'rate'),
        fig(stat('gw', 'spentUsd'), 'spent $ window', 'count'),
      ],
      facts: {
        rejects: { probe: stat('gw', 'budgetRejectRate'), as: 'rate' },
        spent: { probe: stat('gw', 'spentUsd'), as: 'count' },
      },
      why: '{rejects} a second rejected once {spent} was spent. This gateway pre-checks, so overshoot is one request at most. Flush-based gateways (LiteLLM flushes spend every 60s) overshoot by rate × flush × price - $60 at 100rps × $0.01 before the flush lands. Same budget, opposite failure.',
    }),
  ],
};

const AI09: Question = {
  id: 'ai-09',
  name: 'Abuse bands',
  blurb: 'Score traffic in bands: challenge the middle, block the top - cheaply, before any model slot is spent.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('gw', 'apigateway', 'AI Gateway', {
          rateLimitRps: 100000,
          burst: 100000,
          authFailRate: 0,
          abuseBlockAbovePct: 90,
          abuseChallengeAbovePct: 50,
          challengeMs: 2000,
        }),
        node('svc', 'service', 'Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'gw'), edge('gw', 'svc')],
    ),
  steps: [
    step({
      id: 'block-band',
      name: 'The block band',
      banner: 'Scores here are uniform 0–100 (a labelled stand-in - real score distributions are unmeasured).',
      predict: {
        ask: 'Offer 200/s: blocked at the door ≈',
        choices: ['2/s', '20/s', '100/s'],
        answer: 1,
      },
      act: patchAct('Offer 200 a second', 'c', { rps: 200 }),
      watch: [{ when: [at(stat('gw', 'abuseBlockRate'), 10)], holdMs: 1500 }],
      figs: [
        fig(stat('gw', 'abuseBlockRate'), 'blocked/s', 'rate'),
        fig(stat('gw', 'admittedRate'), 'admitted/s', 'rate'),
      ],
      facts: { blocked: { probe: stat('gw', 'abuseBlockRate'), as: 'rate' } },
      why: '{blocked} a second blocked before touching a model slot. The challenge band pays its surcharge instead of dying - a score is a price, not a verdict.',
    }),
    step({
      id: 'raise-the-bar',
      name: 'Raise the bar',
      banner: 'Block only above 99. Almost everything passes; the middle band still pays the challenge delay.',
      act: patchAct('Block only above 99', 'gw', { abuseBlockAbovePct: 99 }),
      watch: [{ when: [below(stat('gw', 'abuseBlockRate'), 5)], holdMs: 1500 }],
      figs: [fig(stat('gw', 'abuseBlockRate'), 'blocked/s', 'rate')],
      facts: { blocked: { probe: stat('gw', 'abuseBlockRate'), as: 'rate' } },
      why: 'Blocked falls to {blocked}/s. Moving one threshold trades abuse caught for friction imposed - there is no free setting, only a chosen point on the curve.',
    }),
  ],
};

const AI10: Question = {
  id: 'ai-10',
  name: 'Guardrails size the human queue',
  blurb: 'The false-positive rate, not screen latency, decides how many humans you need.',
  start: () =>
    topo(
      [
        client_('c', 200),
        node('inf', 'inference', 'Inference', { inferenceMode: 'hosted', serviceMs: 100 }),
      ],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'fp-queue',
      name: 'False positives are a queue',
      banner: 'Insert the guardrail (FPR 4% - Llama Guard 3, English responses, measured) in front of inference. Traffic is already 200/s.',
      predict: {
        ask: 'False positives a second needing human review ≈',
        choices: ['0.8/s', '8/s', '80/s'],
        answer: 1,
      },
      ring: 'gr',
      act: {
        label: 'Insert guardrails',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'inf',
              node('gr', 'guardrail', 'Guardrails', { attackShare: 0.005, detection: 0.95, falsePositive: 0.04 }),
            ),
        },
      },
      watch: [{ when: [at(stat('gr', 'reviewQueueRate'), 5)], holdMs: 1500 }],
      figs: [
        fig(stat('gr', 'reviewQueueRate'), 'to review/s', 'rate'),
        fig(stat('gr', 'fprMeasured'), 'measured FPR', 'pct'),
        fig(stat('gr', 'blockedRate'), 'blocked/s', 'rate'),
      ],
      facts: {
        review: { probe: stat('gr', 'reviewQueueRate'), as: 'rate' },
        fpr: { probe: stat('gr', 'fprMeasured'), as: 'pct' },
      },
      why: 'Measured FPR {fpr} sends {review}/s to humans. At 200 rps that queue needs reviewers around the clock - the guardrail’s price is staffing, and FPR is the dial that sets it.',
    }),
    step({
      id: 'fpr-dial',
      name: 'Turn the dial',
      banner: 'Drop the false-positive rate to 1% (a better screen, or a narrower policy).',
      act: patchAct('FPR = 1%', 'gr', { falsePositive: 0.01 }),
      watch: [{ when: [below(stat('gr', 'reviewQueueRate'), 3)], holdMs: 1500 }],
      figs: [fig(stat('gr', 'reviewQueueRate'), 'to review/s', 'rate')],
      facts: { review: { probe: stat('gr', 'reviewQueueRate'), as: 'rate' } },
      why: 'Review load falls to {review}/s. One point of FPR at this traffic is about 2 human reviews every second - staffing arithmetic nobody does until the queue is already on fire.',
    }),
  ],
};

const AI11: Question = {
  id: 'ai-11',
  name: 'Redaction is a tradeoff dial',
  blurb: 'Masking personal data trades leaks against over-redaction. Both dials are yours to set.',
  start: () =>
    topo(
      [
        // 500/s keeps the windowed leak share within a few points of 1 − recall^entities.
        client_('c', 500),
        node('inf', 'inference', 'Inference', { inferenceMode: 'hosted', serviceMs: 100 }),
      ],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'leak-math',
      name: 'Leak arithmetic',
      banner: 'Insert the redactor: 2 entities per request, detector recall 90%. A request leaks if any entity is missed: 1 − recall^entities.',
      predict: {
        ask: 'Share of requests leaking at least one entity ≈',
        choices: ['2%', '19%', '50%'],
        answer: 1,
      },
      ring: 'red',
      act: {
        label: 'Insert PII redaction',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'inf',
              node('red', 'redactor', 'PII Redaction', {
                entitiesPerRequest: 2,
                detectionRecall: 0.9,
                overRedact: 0.05,
                tokensApprox: 500,
                msPerToken: 0.01,
              }),
            ),
        },
      },
      watch: [{ when: [at(stat('red', 'leakRate'), 0.15), below(stat('red', 'leakRate'), 0.23)], holdMs: 1500 }],
      figs: [
        fig(stat('red', 'leakRate'), 'leak share', 'pct'),
        fig(stat('red', 'overRedactRate'), 'over-redacted', 'pct'),
      ],
      facts: {
        leak: { probe: stat('red', 'leakRate'), as: 'pct' },
        over: { probe: stat('red', 'overRedactRate'), as: 'pct' },
      },
      why: 'Leak {leak} against over-redact {over}. The modelling choice (labelled in the inspector) is independent detection per entity - the honest output is the measured leak counter, not the formula.',
    }),
    step({
      id: 'recall-trade',
      name: 'Recall trades both ways',
      banner: 'Drop recall to 50% - a cheaper, weaker detector.',
      act: patchAct('Recall = 50%', 'red', { detectionRecall: 0.5 }),
      watch: [{ when: [at(stat('red', 'leakRate'), 0.68), below(stat('red', 'leakRate'), 0.82)], holdMs: 1500 }],
      figs: [fig(stat('red', 'leakRate'), 'leak share', 'pct')],
      facts: { leak: { probe: stat('red', 'leakRate'), as: 'pct' } },
      why: 'Leak climbs to {leak}. Every point of recall you give up is paid in leaked entities; every point you buy is paid in over-redacted text and latency. There is no safe corner, only a chosen exposure.',
    }),
  ],
};

const AI12: Question = {
  id: 'ai-12',
  name: 'Ingestion decides quality early',
  blurb: 'Chunks, context and freshness are set before any model call - and they gate everything after.',
  start: () =>
    topo(
      [
        client_('c', 20),
        node('q', 'queue', 'Ingest Queue', { queueLimit: 5000 }),
        node('w', 'worker', 'Chunk Worker', { capacity: 4, serviceMs: 50 }),
        node('emb', 'embedding', 'Embedding', { tokensPerRequest: 500, msPerToken: 0.01 }),
        node('vec', 'vectordb', 'Vector Index', { indexSizeK: 1000, recallTarget: 0.9 }),
      ],
      [edge('c', 'q'), edge('q', 'w'), edge('w', 'emb'), edge('emb', 'vec')],
    ),
  steps: [
    step({
      id: 'ingest-gate',
      name: 'The gate is the worker',
      banner: 'Documents arrive at 20/s. Workers chunk+embed them (50ms of work, 4 slots ≈ 80/s).',
      predict: {
        ask: 'Slow each chunk job to 400ms: what happens to the queue?',
        choices: ['Nothing - workers catch up', 'It grows without bound', 'Clients time out'],
        answer: 1,
      },
      act: patchAct('Chunk jobs take 400ms', 'w', { serviceMs: 400 }),
      watch: [{ when: [at({ of: 'waiting', node: 'q' }, 40)], holdMs: 1000 }],
      figs: [
        fig({ of: 'waiting', node: 'q' }, 'documents waiting', 'count'),
        fig({ of: 'busy', node: 'w' }, 'workers busy'),
      ],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count', peak: true } },
      why: 'The queue peaks at {waiting} waiting. Drain fell to 10/s against 20/s arriving - ingestion throughput is the freshness budget: everything downstream answers from whatever this stage managed to index.',
    }),
    step({
      id: 'add-workers',
      name: 'More workers',
      banner: 'Four times the slots (16 total ≈ 40/s) outruns arrivals again.',
      act: patchAct('16 worker slots', 'w', { capacity: 16 }),
      watch: [{ when: [below({ of: 'waiting', node: 'q' }, 5)], holdMs: 1500 }],
      figs: [fig({ of: 'waiting', node: 'q' }, 'documents waiting', 'count')],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count' } },
      why: 'Waiting drains to {waiting}. Chunk size, overlap and contextualisation all spend from this same stage budget - the expensive place to be stingy is the first one.',
    }),
  ],
};

const AI13: Question = {
  id: 'ai-13',
  name: 'Dimensions are a storage price',
  blurb: '1536 float32 dimensions × 10M vectors ≈ 61 GB. Width is a bill, not a detail.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('emb', 'embedding', 'Embedding', { tokensPerRequest: 500, msPerToken: 0.01, dims: 1536 }),
        node('vec', 'vectordb', 'Vector Index', { indexSizeK: 1000, recallTarget: 0.9, vectorDims: 1536 }),
      ],
      [edge('c', 'emb'), edge('emb', 'vec')],
    ),
  steps: [
    step({
      id: 'memory-math',
      name: 'Memory arithmetic',
      banner: 'Float32 is 4 bytes per dimension. Grow the index: 1M → 100M vectors (indexSizeK 1000 → 100000).',
      predict: {
        ask: '100M vectors × 1536 dims × 4B ≈ how much RAM?',
        choices: ['About 6 GB', 'About 61 GB', 'About 614 GB'],
        answer: 2,
      },
      act: patchAct('Index = 100M vectors', 'vec', { indexSizeK: 100000 }),
      watch: [{ when: [at({ of: 'setting', node: 'vec', field: 'indexSizeK' }, 100000)], holdMs: 500 }],
      figs: [
        fig({ of: 'served', node: 'vec' }, 'queries/s', 'rate'),
        fig({ of: 'setting', node: 'vec', field: 'vectorDims' }, 'dimensions', 'count'),
      ],
      facts: {
        dims: { probe: { of: 'setting', node: 'vec', field: 'vectorDims' }, as: 'count' },
        served: { probe: { of: 'served', node: 'vec' }, as: 'rate' },
      },
      why: 'At {dims} dimensions, 100M float32 vectors are about 614 GB before any graph overhead; scalar quantization cuts it 4×, binary 32× (vendor claims). Width trades memory and search cost against quality on your corpus - a price, not a spec.',
    }),
    step({
      id: 'dims-double',
      name: 'Double the width',
      banner: '3072 dimensions (the large embedding tier) doubles every byte above.',
      act: patchAct('Dimensions = 3072', 'vec', { vectorDims: 3072 }),
      watch: [{ when: [at({ of: 'setting', node: 'vec', field: 'vectorDims' }, 3072)], holdMs: 500 }],
      figs: [fig({ of: 'setting', node: 'vec', field: 'vectorDims' }, 'dimensions', 'count')],
      facts: { dims: { probe: { of: 'setting', node: 'vec', field: 'vectorDims' }, as: 'count' } },
      why: 'At {dims} the same index is ≈1,228 GB float32. Model choice here is an infrastructure decision wearing a modelling costume - and the two nodes’ dimensions must agree or nothing matches.',
    }),
  ],
};

const AI14: Question = {
  id: 'ai-14',
  name: 'Do you even need a Vector DB?',
  blurb: 'Under ~200k tokens of knowledge, stuffing the prompt usually beats building retrieval.',
  start: () =>
    topo(
      [client_('c', 5), inf('inf', 'Inference', { promptTokens: 20000, outputTokens: 100, prefixCacheHitPct: 90 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'stuff-it',
      name: 'Stuff the prompt',
      banner: 'Everything you know fits in 20k tokens; a 90% prefix cache makes the repeated context cheap to reuse.',
      predict: {
        ask: 'Time to first token with the cache warm ≈',
        choices: ['About 8ms', 'About 80ms', 'About 800ms'],
        answer: 1,
      },
      watch: [{ when: [at(stat('inf', 'ttftMeanMs'), 40), below(stat('inf', 'ttftMeanMs'), 200)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms')],
      facts: { ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' } },
      why: 'First token at {ttft}: uncached that prefill is ~0.8s, the 90% prefix hit cuts it to ~80ms. When the corpus fits the window, the simplest architecture is often the fastest.',
    }),
    step({
      id: 'then-retrieve',
      name: 'Then retrieve instead',
      banner: 'Swap to retrieval: embed the question, fetch a few chunks, prompt with 2k tokens.',
      act: {
        label: 'Swap to retrieval',
        change: {
          kind: 'build',
          build: (t) =>
            topo(
              [
                client_('c', 10),
                node('emb', 'embedding', 'Embedding', { tokensPerRequest: 500, msPerToken: 0.01 }),
                node('vec', 'vectordb', 'Vector Index', { indexSizeK: 1000, recallTarget: 0.9 }),
                inf('inf', 'Inference', { promptTokens: 2000, outputTokens: 200 }),
              ],
              [edge('c', 'emb'), edge('emb', 'vec'), edge('vec', 'inf')],
            ),
        },
      },
      watch: [{ when: [below(stat('inf', 'ttftMeanMs'), 300)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms')],
      facts: { ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' } },
      why: 'Now {ttft} - retrieval wins as the corpus grows past the window, and loses on simplicity while it fits. “Do you need a Vector DB?” is a sizing question with a numeric answer (~200k tokens), not a fashion choice.',
    }),
  ],
};

const AI15: Question = {
  id: 'ai-15',
  name: 'Hybrid beats dense-only',
  blurb: 'The measured ladder: 5.7% retrieval failure → 3.7 contextual → 2.9 with BM25.',
  start: () =>
    topo(
      [client_('c', 100), node('rr', 'retriever', 'Hybrid Retriever', { retrieverMode: 'dense', contextualEmbeddings: false })],
      [edge('c', 'rr')],
    ),
  steps: [
    step({
      id: 'base-failure',
      name: 'Dense-only base',
      banner: 'Dense embeddings only, no contextualisation. (Modelled estimate - Anthropic’s measured setup.)',
      predict: {
        ask: 'Estimated retrieval failure for dense-only ≈',
        choices: ['0.57%', '5.7%', '57%'],
        answer: 1,
      },
      watch: [{ when: [at(stat('rr', 'modelledFailurePct'), 5.5), below(stat('rr', 'modelledFailurePct'), 6)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: 'Modelled failure {fail}% - roughly one retrieval in eighteen misses. Embeddings also blur exact strings: codes, IDs and names are where dense-only quietly fails.',
    }),
    step({
      id: 'add-context',
      name: 'Add context',
      banner: 'Contextual embeddings: each chunk is embedded with its surrounding document context.',
      act: patchAct('Contextual embeddings on', 'rr', { contextualEmbeddings: true }),
      watch: [{ when: [below(stat('rr', 'modelledFailurePct'), 4)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: 'Failure drops to {fail}% (measured factor 3.7/5.7). The cost is paid once at ingestion (AI-12) - this stage just collects it.',
    }),
    step({
      id: 'add-bm25',
      name: 'Add BM25',
      banner: 'Fuse keyword search with dense: exact-match traffic gets its own path.',
      act: patchAct('Hybrid fusion on', 'rr', { retrieverMode: 'hybrid' }),
      watch: [{ when: [below(stat('rr', 'modelledFailurePct'), 3.1)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: '{fail}% now (factor 2.9/3.7). Two imperfect retrievers fused beat either alone - the ladder is measured on one production setup, so treat the decimals as that setup’s, and the ordering as the lesson.',
    }),
  ],
};

const AI16: Question = {
  id: 'ai-16',
  name: 'The reranker pays per candidate',
  blurb: 'The last quality point costs latency and money per candidate token - price it before you buy it.',
  start: () =>
    // The reranker takes the shortlist as given: inserted live between
    // client and service so its cost/latency is the whole lesson (the
    // Retriever's route:'none' never calls downstream — see AI-15).
    topo(
      [
        client_('c', 100),
        node('svc', 'service', 'Answer Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'rerank-cost',
      name: 'Price the rerank',
      banner: 'Insert the reranker: 150 candidates × ~500 tokens a pair per query, at 100 queries a second. Price $0.05/1M tokens (Voyage list).',
      predict: {
        ask: 'Cost per query at these defaults ≈',
        choices: ['$0.0004', '$0.0038', '$0.038'],
        answer: 1,
      },
      ring: 'rk',
      act: {
        label: 'Insert the reranker',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'svc',
              node('rk', 'reranker', 'Reranker', { candidates: 150, keepTopK: 20, tokensPerPair: 500, msPerToken: 0.002 }),
            ),
        },
      },
      watch: [{ when: [at(stat('rk', 'costRateUsd'), 0.25)], holdMs: 1500 }],
      figs: [
        fig(stat('rk', 'costRateUsd'), 'rerank $/s', 'rate'),
        fig(stat('rk', 'meanMs'), 'ms per query', 'ms'),
        fig(stat('rk', 'modelledFailurePct'), 'est. failure %', 'count'),
      ],
      facts: {
        cost: { probe: stat('rk', 'costRateUsd'), as: 'rate' },
        fail: { probe: stat('rk', 'modelledFailurePct'), as: 'count' },
      },
      why: 'About {cost} a second at 100 queries - $0.00375 each, pure arithmetic on a measured list price - for failure down to {fail}%. Measured setup, measured price; the latency per pair is unmeasured, so the ms knob is yours to benchmark.',
    }),
    step({
      id: 'over-rerank',
      name: 'Over-reranking',
      banner: 'Ten times the candidates: 1,500 pairs scored per query.',
      act: patchAct('Candidates = 1,500', 'rk', { candidates: 1500 }),
      watch: [{ when: [at(stat('rk', 'meanMs'), 1000)], holdMs: 1000 }],
      figs: [fig(stat('rk', 'meanMs'), 'ms per query', 'ms')],
      facts: { ms: { probe: stat('rk', 'meanMs'), as: 'ms' } },
      why: 'Now {ms} per query for the same modelled failure. Past the shortlist depth the money buys milliseconds, not answers - shortlist depth is a budget dial, not a quality dial.',
    }),
  ],
};

const AI17: Question = {
  id: 'ai-17',
  name: 'Prompt cache economics',
  blurb: 'Exact-prefix reuse: reads at 0.1×, writes at 1.25×. Break-even after one reuse - arithmetic, not magic.',
  start: () =>
    topo(
      // 20/s, not 10/s: at 90% hits a 10-call window is all hits a third of
      // the time, so mean TTFT flickered to 0ms. 50/s saturates the GPU.
      [client_('c', 20), inf('inf', 'Inference', { promptTokens: 4096, outputTokens: 100, promptFetchMs: 0, inputPricePer1M: 3 })],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'cache-hit-sweep',
      name: 'Sweep the hit rate',
      banner: 'Same 4k prefix every call. Uncached prefill is ~166ms; a hit skips it.',
      predict: {
        ask: 'At 90% prefix hits, mean prefill time becomes ≈',
        choices: ['Still 166ms', 'About 17ms', 'About 1.7ms'],
        answer: 1,
      },
      act: patchAct('Prefix hit rate 90%', 'inf', { prefixCacheHitPct: 90 }),
      // ttftMeanMs reads 0 before the first call finishes; that is not a hit.
      watch: [{ when: [at(stat('inf', 'ttftMeanMs'), 5), below(stat('inf', 'ttftMeanMs'), 60)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms'),
        fig(stat('inf', 'costRateUsd'), 'cost $/s', 'rate'),
      ],
      facts: {
        ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' },
        cost: { probe: stat('inf', 'costRateUsd'), as: 'rate' },
      },
      why: 'TTFT falls to {ttft} and cost to {cost}/s. The multipliers (read 0.1×, write 1.25× - Anthropic list mechanics) make a reused prefix pay for its write after a single hit; below that reuse rate, caching is a small tax.',
    }),
    step({
      id: 'cache-off',
      name: 'Cache off',
      banner: 'Turn the prefix cache off: every call prefills the full 4k again.',
      predict: {
        ask: 'TTFT goes back to about…',
        choices: ['17ms', '166ms', '1.7s'],
        answer: 1,
      },
      act: patchAct('Prefix hit rate 0%', 'inf', { prefixCacheHitPct: 0 }),
      watch: [{ when: [at(stat('inf', 'ttftMeanMs'), 120)], holdMs: 1000 }],
      figs: [fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms')],
      facts: { ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' } },
      why: 'TTFT returns to {ttft} — the uncached prefill, every single call. The cache was never free speed; it was prefill work you stopped repeating.',
    }),
  ],
};

const AI18: Question = {
  id: 'ai-18',
  name: 'The semantic cache trap',
  blurb: 'Advanced: similar is not identical. No production hit/false-hit rates exist to copy - this lesson is qualitative on purpose.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('cache', 'cache', 'Semantic Cache', { hitRate: 0.5 }),
        inf('inf', 'Inference', { inferenceMode: 'hosted', serviceMs: 200 }),
      ],
      [edge('c', 'cache'), edge('cache', 'inf')],
    ),
  steps: [
    step({
      id: 'semantic-hit',
      name: 'Hits feel free',
      banner: 'Half of similar questions are served from cache without calling the model.',
      predict: {
        ask: 'Cache hit share at hitRate 0.5, then raised to 0.9…',
        choices: ['Stays 50%', 'About 90%', 'Collapses to 0%'],
        answer: 1,
      },
      act: patchAct('Hit rate 90%', 'cache', { hitRate: 0.9 }),
      watch: [{ when: [at({ of: 'hits', node: 'cache' }, 0.8)], holdMs: 1500 }],
      figs: [fig({ of: 'hits', node: 'cache' }, 'cache hit share', 'pct')],
      facts: { hits: { probe: { of: 'hits', node: 'cache' }, as: 'pct' } },
      why: 'Hit share {hits}, model untouched. Free speed - bought with a risk no dial here measures: a near-duplicate question gets a near-identical answer, which may be wrong for it. Similarity thresholds trade hit rate against false hits, and no production rates are published to steal.',
    }),
    step({
      id: 'semantic-off',
      name: 'Turn it down',
      banner: 'Drop the hit rate to 0.1: most similar questions go back to the model.',
      act: patchAct('Hit rate 10%', 'cache', { hitRate: 0.1 }),
      watch: [{ when: [below({ of: 'hits', node: 'cache' }, 0.2)], holdMs: 1500 }],
      figs: [fig({ of: 'hits', node: 'cache' }, 'cache hit share', 'pct')],
      facts: { hits: { probe: { of: 'hits', node: 'cache' }, as: 'pct' } },
      why: 'Share falls to {hits} and the model answers again. Exact-prefix caching (AI-17) is safe because hits are identical; semantic caching is a correctness dial disguised as a speed dial.',
    }),
  ],
};

const AI19: Question = {
  id: 'ai-19',
  name: 'Evals are a budgeted sample',
  blurb: 'Judge calls cost money and confidence saturates. Sampling is an economic decision.',
  start: () =>
    topo(
      [
        client_('c', 200),
        node('svc', 'service', 'Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'sample-cost',
      name: 'Sample at 10%',
      banner: 'Insert the evals tap: 200 calls/s, judge samples 10%, each judgement 1,000 tokens at $8/1M (Pinecone list).',
      predict: {
        ask: 'Judged a second, and judge spend a second ≈',
        choices: ['20/s · $0.16', '200/s · $1.60', '2/s · $0.02'],
        answer: 0,
      },
      ring: 'ev',
      act: {
        label: 'Insert evals tap',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'svc',
              node('ev', 'evals', 'Evals', { sampleRate: 0.1, tokensPerEval: 1000, judgeMsPerEval: 25, judgePricePer1M: 8 }),
            ),
        },
      },
      watch: [{ when: [at(stat('ev', 'scoredRate'), 14), below(stat('ev', 'scoredRate'), 28)], holdMs: 1000 }],
      figs: [
        fig(stat('ev', 'scoredRate'), 'judged/s', 'rate'),
        fig(stat('ev', 'costRateUsd'), 'judge $/s', 'rate'),
      ],
      facts: {
        scored: { probe: stat('ev', 'scoredRate'), as: 'rate' },
        cost: { probe: stat('ev', 'costRateUsd'), as: 'rate' },
      },
      why: '{scored} judged/s costing {cost}/s. Scale that sampling to 100k traces a day at $0.05/eval and the same arithmetic is about $50/day at 1% (1,000 evals, margin of error ±3.1 points — versus ±9.8 points at n=100). Confidence is bought by the thousand judged examples, not by turning the sample to 100%.',
    }),
    step({
      id: 'sample-all',
      name: 'Judge everything',
      banner: 'Sample 100% with a 25ms judge on the path.',
      act: patchAct('Sample 100%', 'ev', { sampleRate: 1 }),
      watch: [{ when: [at(stat('ev', 'scoredRate'), 150)], holdMs: 1000 }],
      figs: [fig(stat('ev', 'scoredRate'), 'judged/s', 'rate'), fig({ of: 'p99' }, 'p99 latency', 'ms')],
      facts: { scored: { probe: stat('ev', 'scoredRate'), as: 'rate' } },
      why: '{scored} judged/s now, and the judge queue is the new bottleneck long before confidence improves. Evals belong off the serving path (deferred mode, Stage 8’s pipeline) - sampling is how inline judging stays affordable.',
    }),
  ],
};

const AI20: Question = {
  id: 'ai-20',
  name: 'Observability is ~free',
  blurb: 'A trace tap at 100% sampling, measured overhead ≈ 0 on a mock backend. Blindness is the expensive part.',
  start: () =>
    topo(
      [
        client_('c', 200),
        node('svc', 'service', 'Service', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'tap-everything',
      name: 'Tap everything',
      banner: 'Insert the observability tap: every call traced with token/cost attribution, zero added overhead configured.',
      predict: {
        ask: 'Downstream throughput with the tap in vs out…',
        choices: ['About the same', 'Half', 'Double'],
        answer: 0,
      },
      ring: 'obs',
      act: {
        label: 'Insert observability tap',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'svc',
              node('obs', 'observability', 'Observability', { sampleRate: 1, overheadMs: 0 }),
            ),
        },
      },
      watch: [{ when: [at(stat('obs', 'traceRate'), 150)], holdMs: 1000 }],
      figs: [
        fig(stat('obs', 'traceRate'), 'traces/s', 'rate'),
        fig({ of: 'served', node: 'svc' }, 'served/s', 'rate'),
        fig(stat('obs', 'overheadMeanMs'), 'overhead ms', 'ms'),
      ],
      facts: {
        traces: { probe: stat('obs', 'traceRate'), as: 'rate' },
        served: { probe: { of: 'served', node: 'svc' }, as: 'rate' },
      },
      why: '{traces} traces a second while the service still serves {served}/s. Logging callbacks measured ≈0 overhead on a mock backend (LiteLLM) - the real cost of observability is storage, and the real cost of skipping it is debugging blind.',
    }),
    step({
      id: 'overhead-dial',
      name: 'Pay for overhead',
      banner: 'Now charge 40ms per traced call on the path.',
      act: patchAct('Overhead = 40ms', 'obs', { overheadMs: 40 }),
      watch: [{ when: [at(stat('obs', 'overheadMeanMs'), 30)], holdMs: 1000 }],
      figs: [fig(stat('obs', 'overheadMeanMs'), 'overhead ms', 'ms'), fig({ of: 'p99' }, 'p99 latency', 'ms')],
      facts: { overhead: { probe: stat('obs', 'overheadMeanMs'), as: 'ms' } },
      why: 'Overhead reads {overhead} per call. Real pipelines buffer and sample instead of taxing the request path - the dial exists so you can see exactly what synchronous tracing would cost.',
    }),
  ],
};

const AI21: Question = {
  id: 'ai-21',
  name: 'Workflows before agents',
  blurb: 'Chaining, routing and evaluator loops first. Autonomous loops last - errors compound per step.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('s1', 'service', 'Step 1', { capacity: 64, serviceMs: 10, errorRate: 0.05 }),
        node('s2', 'service', 'Step 2', { capacity: 64, serviceMs: 10, errorRate: 0.05 }),
        node('s3', 'service', 'Step 3', { capacity: 64, serviceMs: 10, errorRate: 0.05 }),
        node('s4', 'service', 'Step 4', { capacity: 64, serviceMs: 10, errorRate: 0.05 }),
        node('s5', 'service', 'Step 5', { capacity: 64, serviceMs: 10, errorRate: 0.05 }),
      ],
      [edge('c', 's1'), edge('s1', 's2'), edge('s2', 's3'), edge('s3', 's4'), edge('s4', 's5')],
    ),
  steps: [
    step({
      id: 'compounding',
      name: 'Errors compound',
      banner: 'Five chained steps, each failing 5% of the time on its own.',
      predict: {
        ask: 'End-to-end success ≈ 0.95^5 =',
        choices: ['95%', '77%', '50%'],
        answer: 1,
      },
      act: patchAct('Offer 200 a second', 'c', { rps: 200 }),
      watch: [{ when: [at({ of: 'failing' }, 0.19), below({ of: 'failing' }, 0.27)], holdMs: 1500 }],
      figs: [fig({ of: 'failing' }, 'failing share', 'pct'), fig({ of: 'goodput' }, 'goodput/s', 'rate')],
      facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
      why: 'Failing share is {failing} - one minus the product of five 95%s. At 10 steps it is 0.95^10 ≈ 60% success, at 20 steps ≈ 36%: autonomy spends reliability exponentially, which is why predefined workflows come first.',
    }),
    step({
      id: 'fix-one-step',
      name: 'Fix one step',
      banner: 'Make the last step reliable (0% errors). Four 95%s remain.',
      act: patchAct('Step 5 made reliable', 's5', { errorRate: 0 }),
      // whatIf-style check via watch on below is in the step below; this step
      // watches the improvement land.
      watch: [{ when: [below({ of: 'failing' }, 0.21)], holdMs: 1500 }],
      figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
      facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
      why: 'Failing drops to {failing} - exactly 1 − 0.95^4. In a chain, reliability is multiplication: improving the worst step beats adding steps, every time.',
    }),
  ],
};

const AI22: Question = {
  id: 'ai-22',
  name: 'Tools are budgeted calls',
  blurb: 'Fan-out multiplies downstream work and bills. A sandbox cell and a search call are line items, not magic.',
  start: () =>
    topo(
      [
        client_('c', 100),
        inf('inf', 'Orchestrator', { inferenceMode: 'hosted', serviceMs: 20, fanoutCount: 1 }),
        node('q', 'queue', 'Tool Queue', { queueLimit: 5000 }),
        node('w', 'worker', 'Sandbox', { capacity: 4, serviceMs: 900 }),
      ],
      [edge('c', 'inf'), edge('inf', 'q'), edge('q', 'w')],
    ),
  steps: [
    step({
      id: 'fanout-multiplies',
      name: 'Fan-out multiplies',
      banner: 'The orchestrator fans each request out to tool workers (sandbox jobs scaled 100× down for the canvas: 900ms ≈ a 90s cell).',
      predict: {
        ask: 'Fan-out 1 → 3 copies: sandbox jobs a second become…',
        choices: ['100', '300', 'Unchanged'],
        answer: 1,
      },
      act: patchAct('Fan out 3 copies', 'inf', { fanoutCount: 3 }),
      watch: [{ when: [at({ of: 'waiting', node: 'q' }, 100)], holdMs: 1000 }],
      figs: [
        fig({ of: 'waiting', node: 'q' }, 'tool jobs waiting', 'count'),
        fig({ of: 'busy', node: 'w' }, 'sandbox busy'),
      ],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count', peak: true } },
      why: 'Tool queue peaks at {waiting} waiting. Fan-out is a multiplier on somebody else’s capacity and bill: 3 copies at 4 slots × 900ms is a queue forming in seconds. Web search prices the same way today: $10 per 1,000 calls (both vendors, Dec 2026 snapshot) plus content tokens.',
    }),
    step({
      id: 'pay-for-capacity',
      name: 'Pay for capacity',
      banner: 'Scale the sandbox fleet until it drains: 300 slots × 900ms ≈ 333 jobs/s.',
      act: patchAct('300 sandbox slots', 'w', { capacity: 300 }),
      watch: [{ when: [below({ of: 'waiting', node: 'q' }, 10)], holdMs: 1500 }],
      figs: [fig({ of: 'waiting', node: 'q' }, 'tool jobs waiting', 'count')],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count' } },
      why: 'Waiting drains to {waiting}. Every fan-out decision is a capacity purchase order - make it with the multiplication done, not discovered in the queue.',
    }),
  ],
};

const AI23: Question = {
  id: 'ai-23',
  name: 'Corrective retrieval',
  blurb: 'Let an evaluator grade retrieval and branch: correct, fall back, or answer directly.',
  start: () =>
    topo(
      [
        client_('c', 50),
        inf('inf', 'Inference + Self-RAG', { inferenceMode: 'hosted', serviceMs: 10, promptTokens: 2000, outputTokens: 300 }),
        node('svc', 'service', 'Answer', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'inf'), edge('inf', 'svc')],
    ),
  steps: [
    step({
      id: 'evaluator-surcharge',
      name: 'The evaluator tax',
      banner: 'Self-RAG mode adds a reflection/evaluator branch to every call (+40ms here).',
      predict: {
        ask: 'Passing through the evaluator branch adds per call ≈',
        choices: ['Nothing measurable', '40ms', '400ms'],
        answer: 1,
      },
      act: patchAct('Self-RAG on (+40ms)', 'inf', { selfRag: true, selfRagMs: 40 }),
      watch: [{ when: [at({ of: 'p99' }, 45)], holdMs: 1000 }],
      figs: [fig({ of: 'p99' }, 'p99 latency', 'ms'), fig({ of: 'goodput' }, 'goodput/s', 'rate')],
      facts: { p99: { probe: { of: 'p99' }, as: 'ms' } },
      why: 'p99 rises to {p99} - the evaluator call is a real LLM call with real latency and tokens. In the CRAG study the small evaluator itself scored 84.3% accuracy (PopQA) against ChatGPT’s 58.0%, lifting answers 52.8 → 59.8 - verification quality is bought per call, which is why evaluators are small models, not the answer model grading itself.',
    }),
    step({
      id: 'evaluator-expensive',
      name: 'Expensive evaluator',
      banner: 'Now the branch costs 200ms - as if the evaluator were frontier-sized.',
      act: patchAct('Evaluator = 200ms', 'inf', { selfRagMs: 200 }),
      watch: [{ when: [at({ of: 'p99' }, 180)], holdMs: 1000 }],
      figs: [fig({ of: 'p99' }, 'p99 latency', 'ms')],
      facts: { p99: { probe: { of: 'p99' }, as: 'ms' } },
      why: 'p99 {p99}. Same branch, same questions - the verifier’s size is a budget line. Corrective loops pay twice per request by design; the win has to outrun the second call.',
    }),
  ],
};

const AI24: Question = {
  id: 'ai-24',
  name: 'Staffing is Little’s law',
  blurb: 'Reviewers needed = flag rate × review time. The queue makes the arithmetic visible.',
  start: () =>
    topo(
      [
        client_('c', 300),
        node('gr', 'guardrail', 'Guardrails', { attackShare: 0, detection: 0.95, falsePositive: 0.04 }),
        node('inf', 'inference', 'Inference', { inferenceMode: 'hosted', serviceMs: 100 }),
      ],
      [edge('c', 'gr'), edge('gr', 'inf')],
    ),
  steps: [
    step({
      id: 'little-law',
      name: 'Little’s law, live',
      banner: '300 calls/s hit the guardrail; its 4% false positives (12/s) go to human review. One reviewer needs 12s per item (scaled down from minutes of real human review).',
      // The lesson this step joins may have left other rates behind.
      setup: (t) => ({
        ...t,
        nodes: t.nodes.map((n) =>
          n.id === 'c' ? { ...n, config: { ...n.config, rps: 300 } }
            : n.id === 'gr' ? { ...n, config: { ...n.config, falsePositive: 0.04 } }
              : n,
        ),
      }),
      predict: {
        ask: 'Reviewers needed to hold the line (12/s × 12s) ≈',
        choices: ['12', '144', '1,440'],
        answer: 1,
      },
      ring: 'q',
      act: {
        label: 'Add review queue + reviewers',
        change: {
          kind: 'build',
          // The guardrail drops what it flags rather than forwarding it, so
          // the flagged stream enters as its own source at the same 12/s.
          build: (t) =>
            layoutTopology({
              ...t,
              nodes: [
                ...t.nodes,
                node('fl', 'client', 'Flagged items (4% of 300/s)', { rps: 12, timeoutMs: 0 }),
                node('q', 'queue', 'Review Queue', { queueLimit: 100000 }),
                node('rev', 'reviewqueue', 'Reviewers', { capacity: 1, reviewSec: 12 }),
              ],
              edges: [...t.edges, edge('fl', 'q'), edge('q', 'rev')],
            }),
        },
      },
      watch: [{ when: [at({ of: 'waiting', node: 'q' }, 50)], holdMs: 800 }],
      figs: [
        fig({ of: 'waiting', node: 'q' }, 'items waiting', 'count'),
        fig(stat('rev', 'reviewedRate'), 'reviewed/s', 'rate'),
      ],
      facts: {
        waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count', peak: true },
        reviewed: { probe: stat('rev', 'reviewedRate'), as: 'rate' },
      },
      why: 'Backlog peaks past {waiting} while one reviewer finishes a single item every 12s. λ×W = 12/s × 12s = 144 reviewers at this scaled review time - with real 2-minute reviews it would be 1,440. Either the FPR or the review time has to move (AI-10’s dial); wishing is not a staffing plan.',
    }),
    step({
      id: 'staff-up',
      name: 'Staff up',
      banner: '200 reviewers at 12s each ≈ 16 reviews/s - finally ahead of the 12/s inflow.',
      act: patchAct('200 reviewers', 'rev', { capacity: 200 }),
      // The first reviews finish 12s in; then completions track the inflow.
      watch: [{ when: [at(stat('rev', 'reviewedRate'), 9), below({ of: 'waiting', node: 'q' }, 5)], holdMs: 1000 }],
      figs: [
        fig(stat('rev', 'reviewedRate'), 'reviewed/s', 'rate'),
        fig({ of: 'waiting', node: 'q' }, 'items waiting', 'count'),
      ],
      facts: {
        reviewed: { probe: stat('rev', 'reviewedRate'), as: 'rate' },
        waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count' },
      },
      why: 'Reviewers keep pace at {reviewed}/s with {waiting} waiting: 200 ÷ 12s ≈ 16.7/s of capacity against 12/s flagged. Staffing must sit above λ×W with headroom for variance - at exactly λ×W the queue still grows on every unlucky minute.',
    }),
  ],
};

const AI25: Question = {
  id: 'ai-25',
  name: 'The feedback loop',
  blurb: 'Thumbs-down becomes training data only through a pipeline: ingest, label, calibrate.',
  start: () =>
    topo(
      [
        client_('c', 100),
        node('ps', 'pubsub', 'Feedback Events', {}),
        node('q', 'queue', 'Feedback Queue', { queueLimit: 100000 }),
        node('w', 'worker', 'Curator', { capacity: 1, serviceMs: 2000 }),
        node('db', 'db', 'Dataset', { capacity: 32, serviceMs: 15 }),
      ],
      [edge('c', 'ps'), edge('ps', 'q'), edge('q', 'w'), edge('w', 'db')],
    ),
  steps: [
    step({
      id: 'feedback-backs-up',
      name: 'Feedback backs up',
      banner: 'Users rate 100 answers/s. One curator writes each record in 2s.',
      predict: {
        ask: 'The feedback queue…',
        choices: ['Stays empty', 'Grows without bound', 'Rejects users'],
        answer: 1,
      },
      watch: [{ when: [at({ of: 'waiting', node: 'q' }, 50)], holdMs: 800 }],
      figs: [
        fig({ of: 'waiting', node: 'q' }, 'feedback waiting', 'count'),
        fig({ of: 'busy', node: 'w' }, 'curator busy'),
      ],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count', peak: true } },
      why: 'Waiting peaks past {waiting}. Producers were acked instantly (pub/sub) - the backlog is invisible to users and fatal to the dataset: uncurated feedback is just storage. Scale the curator or sample the stream; “collect everything” is a queueing decision.',
    }),
    step({
      id: 'feedback-drains',
      name: 'Drain the loop',
      banner: '300 curator slots at 2s each ≈ 150 records/s - ahead of the 100/s inflow.',
      act: patchAct('300 curator slots', 'w', { capacity: 300 }),
      watch: [{ when: [below({ of: 'waiting', node: 'q' }, 10)], holdMs: 1500 }],
      figs: [fig({ of: 'waiting', node: 'q' }, 'feedback waiting', 'count')],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count' } },
      why: 'Waiting drains to {waiting}. From here the loop closes: labelled items feed judge calibration (AI-19) and future fine-tunes (AI-29) - the dataset is a downstream of the queue maths, every time.',
    }),
  ],
};

const AI26: Question = {
  id: 'ai-26',
  name: 'Batch inference economics',
  blurb: 'Offline bulk at half price, deadline instead of TTFT. Not every call must answer in 300ms.',
  start: () =>
    // Wired straight into Inference: a worker in front would gate
    // concurrency at its slot count and hide the batch economics.
    topo(
      [
        client_('c', 10),
        inf('inf', 'Inference', { promptTokens: 1000, outputTokens: 500, inputPricePer1M: 3, outputPricePer1M: 15 }),
      ],
      [edge('c', 'inf')],
    ),
  steps: [
    step({
      id: 'batch-half-price',
      name: 'Half price, eventually',
      banner: 'Interactive pricing first: 10 jobs/s × (1k×$3 + 500×$15)/1M.',
      predict: {
        ask: 'Switching to batch pricing halves the cost rate to ≈',
        choices: ['$0.105/s', '$0.053/s', '$0.011/s'],
        answer: 1,
      },
      act: patchAct('Batch pricing on', 'inf', { pricingMode: 'batch' }),
      watch: [{ when: [at(stat('inf', 'costRateUsd'), 0.03), below(stat('inf', 'costRateUsd'), 0.08)], holdMs: 1500 }],
      figs: [fig(stat('inf', 'costRateUsd'), 'cost $/s', 'rate')],
      facts: { cost: { probe: stat('inf', 'costRateUsd'), as: 'rate' } },
      why: 'Cost rate {cost}/s - exactly half, the measured batch discount (both big providers, 24h completion windows). The trade is latency for money, taken by routing work through a queue whose deadline is hours, not milliseconds.',
    }),
    step({
      id: 'batch-window',
      name: 'Inside the window',
      banner: 'Slow the inflow to 2 jobs/s: the batch window idles happily - deadlines, not responsiveness, are the SLO.',
      act: patchAct('Offer 2 a second', 'c', { rps: 2 }),
      watch: [{ when: [below(stat('inf', 'costRateUsd'), 0.02)], holdMs: 1500 }],
      figs: [fig(stat('inf', 'costRateUsd'), 'cost $/s', 'rate')],
      facts: { cost: { probe: stat('inf', 'costRateUsd'), as: 'rate' } },
      why: 'Cost {cost}/s at this trickle. Batch APIs exist for work whose deadline is hours (backfills, labelling, eval sweeps) - forcing it through the interactive path pays 2× for urgency nobody asked for.',
    }),
  ],
};

const AI27: Question = {
  id: 'ai-27',
  name: 'Splitting prefill from decode',
  blurb: 'Two pools, two physics - and a KV transfer between them priced in milliseconds.',
  start: () =>
    topo(
      [
        client_('c', 5),
        inf('pre', 'Prefill Pool', { modelCard: 'llama31-70b', precision: 'fp16', promptTokens: 4096, outputTokens: 0, gpusPerReplica: 1 }),
        inf('dec', 'Decode Pool', {
          modelCard: 'llama31-70b',
          precision: 'fp16',
          promptTokens: 4096,
          outputTokens: 50,
          phase: 'decode',
          interconnectGBs: 100,
          gpusPerReplica: 2,
        }),
      ],
      [edge('c', 'pre'), edge('pre', 'dec')],
    ),
  steps: [
    step({
      id: 'fit-check',
      name: 'Does it fit?',
      banner: '70B in FP16 is 140GB of weights. One 80GB GPU per replica here.',
      predict: {
        ask: 'Does 70B FP16 fit on one 80GB GPU?',
        choices: ['Yes, comfortably', 'No - 140GB > 80GB', 'Exactly at 80GB'],
        answer: 1,
      },
      watch: [{ when: [below(stat('pre', 'fitsOnGpus'), 0.5)], holdMs: 800 }],
      figs: [fig(stat('pre', 'fitsOnGpus'), 'fits on GPUs', 'count')],
      facts: { fits: { probe: stat('pre', 'fitsOnGpus'), as: 'count' } },
      why: 'Fit flag {fits}: 140GB never fits one 80GB card - sharding across 2+ GPUs (tensor parallel) is not an optimisation, it is the entry fee. FP8 (70GB) is what makes single-GPU 70B possible at all.',
    }),
    step({
      id: 'two-gpus',
      name: 'Two GPUs',
      banner: 'Mirror the decode pool: 2 GPUs per replica on the prefill side too.',
      act: patchAct('2 GPUs per replica', 'pre', { gpusPerReplica: 2 }),
      watch: [{ when: [at(stat('pre', 'fitsOnGpus'), 0.5)], holdMs: 800 }],
      figs: [
        fig(stat('pre', 'fitsOnGpus'), 'fits on GPUs', 'count'),
        fig(stat('dec', 'totalMeanMs'), 'decode total ms', 'ms'),
      ],
      facts: {
        fits: { probe: stat('pre', 'fitsOnGpus'), as: 'count' },
        total: { probe: stat('dec', 'totalMeanMs'), as: 'ms' },
      },
      why: 'Fit {fits} on 160GB across 2 GPUs. The handoff between pools transfers the KV state - at 8B/4k that is 0.5GiB ≈ 5.4ms at 100GB/s (labelled assumption); DistServe’s 7.4×/12.6× and Splitwise’s 1.4× @ −20% cost are paper claims about exactly this trade, cited, not encoded.',
    }),
  ],
};

const AI28: Question = {
  id: 'ai-28',
  name: 'Canaries without illusions',
  blurb: 'A 1% canary needs ~14,700 samples per arm to see a 1-point effect. That is days, by arithmetic.',
  start: () =>
    topo(
      [
        client_('c', 100),
        node('gw', 'apigateway', 'AI Gateway', { rateLimitRps: 100000, burst: 100000, authFailRate: 0 }),
        inf('infa', 'Model A (90%)', { inferenceMode: 'hosted', serviceMs: 100 }),
        inf('infb', 'Model B (10%)', { inferenceMode: 'hosted', serviceMs: 100 }),
      ],
      [edge('c', 'gw'), edge('gw', 'infa', 9), edge('gw', 'infb', 1)],
    ),
  steps: [
    step({
      id: 'canary-math',
      name: 'The sample arithmetic',
      banner: '10% to model B at 100 calls/s. Detecting a 1-point quality difference (p=0.10) needs ~14,700 samples per arm.',
      predict: {
        ask: 'How long until the 10% arm fills its 14,700 samples?',
        choices: ['About 25 minutes', 'About 4 hours', 'About 17 hours'],
        answer: 0,
      },
      watch: [{ when: [at({ of: 'served', node: 'infb' }, 5)], holdMs: 1000 }],
      figs: [
        fig({ of: 'served', node: 'infa' }, 'A served/s', 'rate'),
        fig({ of: 'served', node: 'infb' }, 'B served/s', 'rate'),
      ],
      facts: {
        a: { probe: { of: 'served', node: 'infa' }, as: 'rate' },
        b: { probe: { of: 'served', node: 'infb' }, as: 'rate' },
      },
      why: 'B is getting {b}/s against A’s {a}/s. At a 1% canary and 10 calls/s offered, the same arithmetic is 100× slower - ≈1.7 days to fill the small arm. Canaries feel inconclusive because they are: the sample size is the schedule, and no dashboard fixes binomial variance.',
    }),
    step({
      id: 'canary-half',
      name: 'Half the traffic',
      banner: 'Promote B toward parity - weights 3:2 (unequal weights pick weighted-random; equal weights would least-load everything onto A).',
      setup: (t) => ({
        ...t,
        edges: t.edges.map((e) => (e.to === 'infb' ? { ...e, weight: 2 } : e.to === 'infa' ? { ...e, weight: 3 } : e)),
      }),
      watch: [{ when: [at({ of: 'served', node: 'infb' }, 30)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'infb' }, 'B served/s', 'rate')],
      facts: { b: { probe: { of: 'served', node: 'infb' }, as: 'rate' } },
      why: 'B now takes {b}/s. Promotion isn’t a vibe - it’s the moment both arms cross the sample size your effect threshold requires. Set the threshold (and the days) before you ship, or you’ll ship on noise.',
    }),
  ],
};

const AI29: Question = {
  id: 'ai-29',
  name: 'Capstone: support copilot',
  blurb: 'Build the whole stack under constraints: latency, cost, PII, citations, humans. The rubric is measured, not guessed.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('gw', 'apigateway', 'AI Gateway', { rateLimitRps: 1000, burst: 1000, authFailRate: 0 }),
        node('gr', 'guardrail', 'Guardrails', { attackShare: 0.005, detection: 0.95, falsePositive: 0.02 }),
        node('cache', 'cache', 'Prompt Cache', { hitRate: 0.8 }),
        inf('inf', 'Inference', { promptTokens: 2000, outputTokens: 150, prefixCacheHitPct: 50, promptFetchMs: 0 }),
      ],
      [edge('c', 'gw'), edge('gw', 'gr'), edge('gr', 'cache'), edge('cache', 'inf')],
    ),
  steps: [
    step({
      id: 'capstone-load',
      name: 'Under load',
      banner: 'The copilot: gateway → guardrails → prompt cache → inference. Offer the full 200/s.',
      predict: {
        ask: 'At 200/s with a 50% prefix hit rate, goodput lands…',
        choices: ['Near 200/s, failing under 15%', 'Near 20/s - the KV pool saturates', 'Exactly 100/s'],
        answer: 0,
      },
      act: patchAct('Offer 200 a second', 'c', { rps: 200 }),
      // Loose bounds on purpose: guardrail/cache rolls vary by seed, and the
      // lesson ticks on the regime (healthy goodput, low failing), not a
      // point estimate. Verified across seeds 11/42/7 in appliedAi.test.
      watch: [{ when: [at({ of: 'goodput' }, 100), below({ of: 'failing' }, 0.15)], holdMs: 1500 }],
      figs: [
        fig({ of: 'goodput' }, 'goodput/s', 'rate'),
        fig({ of: 'failing' }, 'failing share', 'pct'),
        fig(stat('inf', 'ttftMeanMs'), 'TTFT ms', 'ms'),
      ],
      facts: {
        goodput: { probe: { of: 'goodput' }, as: 'rate' },
        failing: { probe: { of: 'failing' }, as: 'pct' },
      },
      why: 'Goodput {goodput}/s at failing {failing}. The cache takes 80% before inference, the prefix hit halves prefill, and the pool holds the rest - each stage you placed earlier in the path is doing one job here.',
    }),
    step({
      id: 'capstone-crash',
      name: 'Crash the model',
      banner: 'Now kill the inference tier and watch the front door’s numbers, not its intentions.',
      whatIf: {
        label: 'Crash inference',
        node: 'inf',
        fault: 'crash',
        // The cache absorbs most calls, so the crash lands diluted: failing
        // climbs from a <15% baseline to roughly a quarter to a third
        // (seed-dependent), never near total. 0.22 ticks on that regime.
        watch: [{ when: [at({ of: 'failing' }, 0.22)], holdMs: 1500 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing} - diluted, because the cache absorbs most calls before they ever reach the dead tier. The gateway and guardrail are still “healthy” - health is per-tier, and only the end-to-end number tells the user’s truth.',
      },
      watch: [{ when: [at({ of: 'goodput' }, 100)], holdMs: 1000 }],
      figs: [fig({ of: 'goodput' }, 'goodput/s', 'rate')],
      facts: { goodput: { probe: { of: 'goodput' }, as: 'rate' } },
      why: 'Baseline goodput {goodput}/s before the crash. A copilot is a chain: every tier you added is either protecting this number or spending it.',
    }),
    step({
      id: 'capstone-fpr',
      name: 'Tune the front door',
      banner: 'Last dial: guardrail false positives from 2% to 0.5% - the review queue is staffing, not software.',
      act: patchAct('Guardrail FPR = 0.5%', 'gr', { falsePositive: 0.005 }),
      watch: [{ when: [below(stat('gr', 'reviewQueueRate'), 3)], holdMs: 1500 }],
      figs: [fig(stat('gr', 'reviewQueueRate'), 'to review/s', 'rate')],
      facts: { review: { probe: stat('gr', 'reviewQueueRate'), as: 'rate' } },
      why: 'Reviews drop to {review}/s. You now own the whole loop: physics (Stage 1), admission (2), safety (3), retrieval economics (4), caching (5), measurement (6) - the capstone is graded by the transport numbers, not by resemblance to any canonical diagram.',
    }),
  ],
};

/* ------------------------------------------------------------------ *
 * The 15-lesson cut (Dec 2026): only lessons where the learner acts on
 * the canvas — inserts a component, breaks a knob, injects a fault —
 * survive. Pure calculation quizzes (diagnostic, spend-cap arithmetic,
 * dims/canary sizing, semantic-cache theory, disaggregation theory)
 * were dropped or folded into the lesson that makes them tangible.
 * Step objects are reused from the originals above where the topology
 * is compatible; merged lessons are composed here.
 * ------------------------------------------------------------------ */

const M01: Question = {
  id: 'ai-01',
  name: 'Tokens, time and money',
  blurb: 'Calls are priced per token and paced per token. First on a hosted API, then on your own GPU.',
  start: AI01.start,
  steps: [
    ...AI01.steps,
    step({
      id: 'run-it-yourself',
      name: 'Run it yourself',
      banner: 'Now leave the hosted API: the same 1,000/500-token calls on your own 8B GPU, streamed token by token, at 5 calls/s - one GPU, not a hosted fleet.',
      predict: {
        ask: 'First token vs finished, self-hosted 8B:',
        choices: ['~40ms vs ~2.4s', '~2.4s both', '~40ms both'],
        answer: 0,
      },
      ring: 'inf',
      // 50 calls/s of 2.5s decodes saturates one GPU (KV pool full, every
      // call times out), so the step runs at a rate one GPU can hold.
      act: {
        label: 'Self-hosted + streaming',
        change: {
          kind: 'build',
          build: (t) => ({
            ...t,
            nodes: t.nodes.map((n) =>
              n.id === 'c'
                ? { ...n, config: { ...n.config, rps: 5 } }
                : n.id === 'inf'
                  ? {
                      ...n,
                      config: {
                        ...n.config,
                        inferenceMode: 'selfHosted',
                        stepScheduler: 'formula',
                        streamOutput: true,
                        promptTokens: 1000,
                        outputTokens: 500,
                      },
                    }
                  : n,
            ),
          }),
        },
      },
      watch: [{ when: [at(stat('inf', 'ttftMeanMs'), 25), at(stat('inf', 'totalMeanMs'), 1500)], holdMs: 1000 }],
      figs: [
        fig(stat('inf', 'ttftMeanMs'), 'time to first token', 'ms'),
        fig(stat('inf', 'totalMeanMs'), 'total time', 'ms'),
      ],
      facts: {
        ttft: { probe: stat('inf', 'ttftMeanMs'), as: 'ms' },
        total: { probe: stat('inf', 'totalMeanMs'), as: 'ms' },
      },
      why: 'First token at {ttft}, finished at {total}. On your own GPU the prefill is parallel and fast; the 500 decode steps are the long tail — streaming moves the user’s wait from the second number to the first.',
    }),
  ],
};

const M02: Question = {
  id: 'ai-02',
  name: 'Inference physics: precision and drafts',
  blurb: 'Decode streams weights; precision sets the stream size, a draft model shortcuts it. Both measured, both bounded.',
  start: AI03.start,
  steps: [
    AI03.steps[0],
    AI03.steps[1],
    AI06.steps[0],
    // Draft-off watch retuned for this lesson's path: precision is FP8 by
    // now, so the no-draft TPOT is ~2.4ms, not AI-06's fp16 ~4.8ms.
    { ...AI06.steps[1], watch: [{ when: [at(stat('inf', 'tpotMeanMs'), 2)], holdMs: 1000 }] },
  ],
};

const M03: Question = {
  id: 'ai-03',
  name: 'Batching knee and the KV cliff',
  blurb: 'Batching is nearly free until the compute knee — and the KV pool is a hard wall behind it.',
  start: AI04.start,
  steps: [
    ...AI04.steps,
    step({
      id: 'pool-shrink',
      name: 'Shrink the pool',
      banner: 'Now the lesson turns: 4k prompts against a 2 GiB KV pool at 30 calls/s (formula scheduler).',
      predict: AI05.steps[0].predict,
      ring: 'inf',
      act: {
        label: '4k prompts, 2GiB pool, 30/s',
        change: {
          kind: 'build',
          build: (t) => ({
            ...t,
            nodes: t.nodes.map((n) =>
              n.id === 'c'
                ? { ...n, config: { ...n.config, rps: 30, timeoutMs: 60000 } }
                : n.id === 'inf'
                  ? { ...n, config: { ...n.config, promptTokens: 4096, outputTokens: 10, kvPoolGiB: 2, stepScheduler: 'formula' } }
                  : n,
            ),
          }),
        },
      },
      watch: [{ when: [at(stat('inf', 'queued'), 2)], holdMs: 1000 }],
      figs: AI05.steps[0].figs,
      facts: AI05.steps[0].facts,
      why: AI05.steps[0].why,
    }),
    AI05.steps[1],
  ],
};

const M05: Question = {
  id: 'ai-05',
  name: 'Guardrails to humans',
  blurb: 'Insert the guardrail, watch false positives become a queue, then staff the queue it creates.',
  start: AI10.start,
  steps: [...AI10.steps, AI24.steps[0], AI24.steps[1]],
};

const M11: Question = {
  id: 'ai-20',
  name: 'Measure everything',
  blurb: 'Trace every call for ~free, then sample judgements inside a budget that confidence math sets.',
  start: AI20.start,
  steps: [
    AI20.steps[0],
    step({
      id: 'insert-evals',
      name: 'Insert the evals tap',
      banner: 'Now tap a sample for judging: insert evals between observability and the service, sampling 10%.',
      predict: AI19.steps[0].predict,
      ring: 'ev',
      act: {
        label: 'Insert evals tap',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'obs',
              'svc',
              node('ev', 'evals', 'Evals', { sampleRate: 0.1, tokensPerEval: 1000, judgeMsPerEval: 25, judgePricePer1M: 8 }),
            ),
        },
      },
      watch: AI19.steps[0].watch,
      figs: AI19.steps[0].figs,
      facts: AI19.steps[0].facts,
      why: AI19.steps[0].why,
    }),
    AI19.steps[1],
  ],
};

const M12: Question = {
  id: 'ai-21',
  name: 'Agents: chains compound, tools multiply',
  blurb: 'Five 95%-reliable steps are a 77% workflow. Then fan out to tools and watch the bill multiply.',
  start: AI21.start,
  steps: [
    AI21.steps[0],
    AI21.steps[1],
    step({
      id: 'fanout-tools',
      name: 'Fan out to tools',
      banner: 'Rebuild as an orchestrator: fan each request out to three sandbox workers (jobs scaled 100x down for the canvas).',
      predict: AI22.steps[0].predict,
      ring: 'w',
      act: {
        label: 'Rebuild: orchestrator + sandbox',
        change: {
          kind: 'build',
          build: () => {
            const t = AI22.start();
            const infNode = t.nodes.find((n) => n.id === 'inf');
            if (infNode) infNode.config = { ...infNode.config, fanoutCount: 3 };
            return t;
          },
        },
      },
      watch: AI22.steps[0].watch,
      figs: AI22.steps[0].figs,
      facts: AI22.steps[0].facts,
      why: AI22.steps[0].why,
    }),
    AI22.steps[1],
  ],
};

/* ------------------------------------------------------------------ *
 * Product exercises: whole applied-AI products designed end to end,
 * in the manner of the Foundations questions (1-10). Each assembles
 * proven steps from the mechanics lessons above into one product
 * pipeline, then breaks it. Thresholds are the mechanics lessons'
 * own, verified across seeds by appliedAi.test.ts.
 * ------------------------------------------------------------------ */

const P1: Question = {
  id: 'ai-p1',
  name: 'Design a doc Q&A copilot',
  blurb: 'Answers grounded in your documents: retrieval quality first, then serving - and a crash to prove which stage the customer actually depends on.',
  start: AI16.start,
  steps: [
    step({
      id: 'retrieve-first',
      name: 'Retrieve first',
      banner: 'The copilot answers from your docs, not from memory. Insert a dense-only retriever in front of the answer service.',
      predict: {
        ask: 'Estimated retrieval failure, dense-only ≈',
        choices: ['0.6%', '5.7%', '57%'],
        answer: 1,
      },
      ring: 'rr',
      act: {
        label: 'Insert the retriever',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'svc',
              node('rr', 'retriever', 'Retriever', { retrieverMode: 'dense', contextualEmbeddings: false }),
            ),
        },
      },
      watch: [{ when: [at(stat('rr', 'modelledFailurePct'), 5.5), below(stat('rr', 'modelledFailurePct'), 6)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: 'Modelled failure {fail}% - about one answer in eighteen is grounded in the wrong chunk, before the model says a word. Dense embeddings also blur exact strings, so codes and IDs are where this quietly fails.',
    }),
    step({
      id: 'contextual-chunks',
      name: 'Contextual chunks',
      banner: 'Embed each chunk with its surrounding document context: the same chunk next to its neighbours retrieves better.',
      act: patchAct('Contextual embeddings on', 'rr', { contextualEmbeddings: true }),
      watch: [{ when: [below(stat('rr', 'modelledFailurePct'), 4)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: 'Failure drops to {fail}%. The cost is paid once, at ingestion - this stage just collects it. Product implication: your indexing pipeline is a quality lever, not plumbing.',
    }),
    step({
      id: 'hybrid-search',
      name: 'Hybrid search',
      banner: 'Fuse keyword (BM25) search with dense vectors: exact-match questions get their own path.',
      act: patchAct('Hybrid fusion on', 'rr', { retrieverMode: 'hybrid' }),
      watch: [{ when: [below(stat('rr', 'modelledFailurePct'), 3.1)], holdMs: 800 }],
      figs: [fig(stat('rr', 'modelledFailurePct'), 'est. failure %', 'count')],
      facts: { fail: { probe: stat('rr', 'modelledFailurePct'), as: 'count' } },
      why: '{fail}% now. Two imperfect retrievers fused beat either alone. The ladder is measured on one production setup - treat the decimals as that setup\u2019s and the ordering as the lesson.',
    }),
    step({
      id: 'rerank-scope',
      name: 'Rerank the shortlist',
      banner: 'Score the shortlist properly: insert a reranker between retrieval and the answer service.',
      predict: {
        ask: 'Modelled failure after reranking ≈',
        choices: ['Still 2.9%', 'About 1.9%', 'Zero'],
        answer: 1,
      },
      ring: 'rk',
      act: {
        label: 'Insert the reranker',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'rr',
              'svc',
              node('rk', 'reranker', 'Reranker', { candidates: 150, keepTopK: 20, tokensPerPair: 500, msPerToken: 0.002 }),
            ),
        },
      },
      watch: [{ when: [below(stat('rk', 'modelledFailurePct'), 2.2)], holdMs: 1000 }],
      figs: [
        fig(stat('rk', 'modelledFailurePct'), 'est. failure %', 'count'),
        fig(stat('rk', 'costRateUsd'), 'rerank $/s', 'rate'),
      ],
      facts: { fail: { probe: stat('rk', 'modelledFailurePct'), as: 'count' } },
      why: 'Failure falls to {fail}% - the cheapest quality point in the pipeline, bought per candidate token. Retrieval decides what the product can know; the reranker decides which of it the user actually gets.',
      whatIf: {
        label: 'Crash the retriever',
        node: 'rr',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. The reranker and answer service are healthy and idle - every question dies at the first stage it touches, before ranking or answering can even start.',
      },
    }),
  ],
};

const P2: Question = {
  id: 'ai-p2',
  name: 'Design a coding assistant',
  blurb: 'A long system prompt and repo prefix on every call: survive first-token latency with prefix caching behind one gateway front door.',
  start: AI17.start,
  steps: [
    ...AI17.steps,
    step({
      id: 'gateway-front-door',
      name: 'One front door',
      banner: 'Put the AI gateway in front of inference: auth and the rate limit happen before a single token is spent.',
      predict: {
        ask: 'At 10 completions/s against a 1000/s limit, admitted ≈',
        choices: ['All 10/s', 'Half', 'None'],
        answer: 0,
      },
      ring: 'gw',
      act: {
        label: 'Insert the AI gateway',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'c',
              'inf',
              node('gw', 'apigateway', 'AI Gateway', { rateLimitRps: 1000, burst: 1000, authFailRate: 0 }),
            ),
        },
      },
      watch: [{ when: [at(stat('gw', 'admittedRate'), 8)], holdMs: 1500 }],
      figs: [fig(stat('gw', 'admittedRate'), 'admitted/s', 'rate')],
      facts: { admitted: { probe: stat('gw', 'admittedRate'), as: 'rate' } },
      why: '{admitted}/s admitted at the front door. The cache made each call cheap; the gateway is where abuse, auth and spend are stopped before they become someone else\u2019s inference bill.',
      whatIf: {
        label: 'Crash inference',
        node: 'inf',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. The gateway is healthy and still admitting - health is per tier, and only the end-to-end number tells the user\u2019s truth.',
      },
    }),
  ],
};

const P3: Question = {
  id: 'ai-p3',
  name: 'Design a moderation pipeline',
  blurb: 'Screen everything, staff the false positives the screen creates, and audit the decisions with sampled evals.',
  start: AI10.start,
  steps: [
    ...M05.steps,
    step({
      id: 'audit-decisions',
      name: 'Audit the decisions',
      banner: 'Tap 10% of what passes the guardrail for judged evals, so moderation quality is measured continuously, not assumed.',
      predict: AI19.steps[0].predict,
      ring: 'ev',
      act: {
        label: 'Insert evals tap',
        change: {
          kind: 'build',
          build: (t) =>
            insertBetween(
              t,
              'gr',
              'inf',
              node('ev', 'evals', 'Evals', { sampleRate: 0.1, tokensPerEval: 1000, judgeMsPerEval: 25, judgePricePer1M: 8 }),
            ),
        },
      },
      watch: AI19.steps[0].watch,
      figs: AI19.steps[0].figs,
      facts: AI19.steps[0].facts,
      why: 'The tap judges a sample of live decisions for a few cents a second. A moderation product without this loop is flying blind on its own false-positive rate - the dial that sizes the human queue upstream.',
    }),
  ],
};

const P4: Question = {
  id: 'ai-p4',
  name: 'Design the search index',
  blurb: 'Freshness is an ingestion budget: chunk workers gate everything downstream answers from, before any query runs.',
  start: AI12.start,
  steps: [
    AI12.steps[0],
    {
      ...AI12.steps[1],
      whatIf: {
        label: 'Crash the chunk workers',
        node: 'w',
        fault: 'crash',
        watch: [{ when: [at(stat('w', 'errorRate'), 0.9)], holdMs: 1000 }],
        figs: [fig(stat('w', 'errorRate'), 'chunk error rate', 'pct')],
        facts: { err: { probe: stat('w', 'errorRate'), as: 'pct' } },
        say: 'Chunk error rate hits {err} - every job the workers touch now fails, and dead jobs drain the queue so it looks calm. The index silently stops learning while search keeps answering from yesterday\u2019s documents.',
      },
    },
  ],
};

const P5: Question = {
  id: 'ai-p5',
  name: 'Design a support agent',
  blurb: 'A five-step workflow compounds its errors; rebuild it as an orchestrator fanning out to tool sandboxes, then crash the orchestrator to see what the customer feels.',
  start: AI21.start,
  steps: [
    ...M12.steps.slice(0, 3),
    {
      ...M12.steps[3],
      whatIf: {
        label: 'Crash the orchestrator',
        node: 'inf',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. The sandbox fleet is idle and healthy - without the orchestrator there is no workflow left to protect.',
      },
    },
  ],
};

const P6: Question = {
  id: 'ai-p6',
  name: 'Design a photo-sharing backend',
  blurb: 'Static files at the edge, hot data in cache, originals in object storage, metadata in the database - the classic media stack, assembled live.',
  start: () =>
    topo(
      [
        client_('c', 100),
        node('svc', 'service', 'Application Server', { capacity: 64, serviceMs: 10 }),
        node('db', 'db', 'Primary Database', { capacity: 32, serviceMs: 8 }),
      ],
      [edge('c', 'svc'), edge('svc', 'db')],
    ),
  steps: [
    step({
      id: 'cdn-front',
      name: 'CDN in front',
      banner: 'Most photo views are the same popular pictures. Put a CDN in front of everything.',
      predict: {
        ask: 'CDN hit share at this config ≈',
        choices: ['About 8%', 'About 50%', 'Exactly 92%'],
        answer: 1,
      },
      ring: 'cdn',
      act: {
        label: 'Insert CDN',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'svc', node('cdn', 'cdn', 'Static CDN', { hitRate: 0.5 })),
        },
      },
      watch: [{ when: [at({ of: 'hits', node: 'cdn' }, 0.4)], holdMs: 1000 }],
      figs: [fig({ of: 'hits', node: 'cdn' }, 'cdn hit share', 'pct')],
      facts: { hits: { probe: { of: 'hits', node: 'cdn' }, as: 'pct' } },
      why: 'Hit share {hits}. Only misses pay the origin trip - edge caching is the cheapest capacity you will ever buy, and it is spent on the read side only.',
    }),
    step({
      id: 'cache-hot-data',
      name: 'Cache the hot data',
      banner: 'Feeds and profiles are read far more than written. Cache between the CDN and the service.',
      act: {
        label: 'Insert session cache',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'cdn', 'svc', node('cache', 'cache', 'Session Cache', { hitRate: 0.5 })),
        },
      },
      watch: [{ when: [at({ of: 'hits', node: 'cache' }, 0.4)], holdMs: 1000 }],
      figs: [fig({ of: 'hits', node: 'cache' }, 'cache hit share', 'pct')],
      facts: { hits: { probe: { of: 'hits', node: 'cache' }, as: 'pct' } },
      why: 'Cache hit share {hits} - most reads never reach the service or the database. Two cache layers multiply: misses at the edge still get a second chance here.',
    }),
    step({
      id: 'search-tags',
      name: 'Index the tags',
      banner: 'Every upload and view feeds the search index: put a search index behind the service.',
      act: {
        label: 'Add search index',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'svc', 'db', node('si', 'searchindex', 'Search Index', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'si' }, 15)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'si' }, 'indexed/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'si' }, as: 'rate' } },
      why: 'The index keeps up at {served}/s. Search freshness is a write-path budget: index writes compete with reads on the same service that serves the feed.',
    }),
    step({
      id: 'originals-to-object-storage',
      name: 'Originals to object storage',
      banner: 'Original photos do not belong in the database. Append object storage behind the service.',
      act: {
        label: 'Add object storage',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'si', 'db', node('os', 'objectstore', 'Object Storage', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'os' }, 15)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'os' }, 'stored/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'os' }, as: 'rate' } },
      why: 'Originals land in object storage at {served}/s while the database keeps only metadata. Blobs in the OLTP store are how a photo app becomes a database-shaped outage.',
      whatIf: {
        label: 'Crash the CDN',
        node: 'cdn',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. Cache, search, storage and database are all healthy - the edge cache in front of them was the single point every request still walks through.',
      },
    }),
  ],
};

const P7: Question = {
  id: 'ai-p7',
  name: 'Design a realtime chat backend',
  blurb: 'Long-lived connections, fan-out delivery, an edge layer and a proxy in front of the core - the pieces a chat product is actually made of.',
  start: () =>
    topo(
      [
        client_('c', 50),
        node('svc', 'service', 'Chat Core', { capacity: 64, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'tap-the-traffic',
      name: 'Tap the traffic',
      banner: 'Before it scales, see it: put an observability tap in front of everything, sampling every trace.',
      predict: {
        ask: 'Traces sampled at 100% of 50/s ≈',
        choices: ['5/s', '50/s', '500/s'],
        answer: 1,
      },
      ring: 'obs',
      act: {
        label: 'Insert observability tap',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'svc', node('obs', 'observability', 'Observability', { sampleRate: 1, overheadMs: 0 })),
        },
      },
      watch: [{ when: [at(stat('obs', 'traceRate'), 40)], holdMs: 1000 }],
      figs: [fig(stat('obs', 'traceRate'), 'traces/s', 'rate')],
      facts: { traces: { probe: stat('obs', 'traceRate'), as: 'rate' } },
      why: '{traces} traces/s at near-zero overhead. You cannot tune what you cannot see - the tap is in the design from day one, not bolted on after the first outage.',
    }),
    step({
      id: 'edge-first',
      name: 'Edge first',
      banner: 'Most message handling happens near users: put the edge compute layer in front of the core.',
      act: {
        label: 'Insert edge compute',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'obs', 'svc', node('edge', 'edgecompute', 'Edge Compute', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'edge' }, 30)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'edge' }, 'handled/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'edge' }, as: 'rate' } },
      why: 'The edge handles {served}/s locally. Presence, typing indicators and local fan-out live here; only durable history pays the trip to the core.',
    }),
    step({
      id: 'hold-the-sockets',
      name: 'Hold the sockets',
      banner: 'Chat is held connections, not requests: put the websocket tier in front of the core.',
      act: {
        label: 'Insert websocket gateway',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'edge', 'svc', node('ws', 'websocket', 'WebSocket Gateway', {})),
        },
      },
      watch: [{ when: [at({ of: 'connections', node: 'ws' }, 40)], holdMs: 1000 }],
      figs: [fig({ of: 'connections', node: 'ws' }, 'open connections', 'count')],
      facts: { conns: { probe: { of: 'connections', node: 'ws' }, as: 'count' } },
      why: '{conns} connections held open. The scarce resource changed from requests per second to connections held - capacity planning for chat is a socket budget, not a CPU budget.',
    }),
    step({
      id: 'fan-out-delivery',
      name: 'Fan out delivery',
      banner: 'One send must reach every subscriber: put the pub/sub fan-out between sockets and core.',
      act: {
        label: 'Insert pub/sub',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'ws', 'svc', node('ps', 'pubsub', 'Pub/Sub', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'ps' }, 20)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'ps' }, 'delivered/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'ps' }, as: 'rate' } },
      why: 'Fan-out delivers {served}/s. Delivery cost multiplies with subscribers per room, not with senders - that asymmetry is the whole scaling story of chat.',
    }),
    step({
      id: 'proxy-the-core',
      name: 'Proxy the core',
      banner: 'Guard the core with a sidecar proxy: retries and outlier ejection live at the edge of the service, not inside it.',
      act: {
        label: 'Insert sidecar proxy',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'ps', 'svc', node('sc', 'sidecar', 'Sidecar Proxy', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'sc' }, 20)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'sc' }, 'proxied/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'sc' }, as: 'rate' } },
      why: 'The proxy fronts {served}/s of core traffic. When the core starts failing, ejection and retries happen here - the chat core itself never learns it is being protected.',
      whatIf: {
        label: 'Crash the socket tier',
        node: 'ws',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. Every tier behind the sockets is healthy - a realtime product is only as alive as its held connections.',
      },
    }),
  ],
};

const P8: Question = {
  id: 'ai-p8',
  name: 'Design a rate-limited public API',
  blurb: 'Regions, a token bucket, a load balancer, a breaker and an autoscaler in front of one service - the public API platform, layer by layer.',
  start: () =>
    topo(
      [
        client_('c', 200),
        node('svc', 'service', 'Application Server', { capacity: 8, serviceMs: 10 }),
      ],
      [edge('c', 'svc')],
    ),
  steps: [
    step({
      id: 'route-by-region',
      name: 'Route by region',
      banner: 'Public traffic is global: put the region router in front so calls land near their users.',
      predict: {
        ask: 'Healthy regions behind the preset router ≈',
        choices: ['1 of 1', 'All regions it knows', 'None - it only fails over'],
        answer: 1,
      },
      ring: 'reg',
      act: {
        label: 'Insert region router',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'svc', node('reg', 'region', 'Region Router', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'reg' }, 100)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'reg' }, 'routed/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'reg' }, as: 'rate' } },
      why: 'The router fronts {served}/s. Geography is a latency feature and an outage boundary - but on this canvas it is one region doing all the work until you give it more.',
    }),
    step({
      id: 'bucket-the-abuse',
      name: 'Bucket the abuse',
      banner: 'One runaway client must not starve everyone: put a 100 rps token bucket behind the router.',
      act: {
        label: 'Insert rate limiter 100/s',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'reg', 'svc', node('rl', 'ratelimiter', 'Rate Limiter', { rateLimitRps: 100, burst: 50 })),
        },
      },
      watch: [{ when: [at({ of: 'refused', node: 'rl' }, 50)], holdMs: 1000 }],
      figs: [fig({ of: 'refused', node: 'rl' }, 'refused/s', 'rate')],
      facts: { refused: { probe: { of: 'refused', node: 'rl' }, as: 'rate' } },
      why: 'About {refused}/s refused: offered load is 200/s, the bucket admits a 100/s sustained trickle plus bursts. A limiter does not make the system faster - it decides who gets in.',
    }),
    step({
      id: 'raise-the-limit',
      name: 'Raise the limit',
      banner: 'The refused traffic was legitimate launch-day growth, not abuse. Raise the bucket to 2000/s.',
      act: patchAct('Rate limit 2000/s', 'rl', { rateLimitRps: 2000 }),
      watch: [{ when: [below({ of: 'refused', node: 'rl' }, 5)], holdMs: 1500 }],
      figs: [fig({ of: 'refused', node: 'rl' }, 'refused/s', 'rate')],
      facts: { refused: { probe: { of: 'refused', node: 'rl' }, as: 'rate' } },
      why: 'Refusals fall to {refused}/s. Limits are product decisions wearing config clothes: too tight and you turn away your launch, too loose and the limit protects nobody.',
    }),
    step({
      id: 'balance-the-fleet',
      name: 'Balance the fleet',
      banner: 'One service instance is a single point of queueing: put the load balancer in front of it.',
      act: {
        label: 'Insert load balancer',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'rl', 'svc', node('lb', 'lb', 'Load Balancer', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'lb' }, 150)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'lb' }, 'balanced/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'lb' }, as: 'rate' } },
      why: 'The balancer spreads {served}/s across the fleet and skips crashed backends when alternatives exist - the health-check behaviour that makes one dead instance a non-event.',
    }),
    step({
      id: 'break-the-circuit',
      name: 'Break the circuit',
      banner: 'When the service dies, fail fast instead of piling timeouts on clients: put a breaker in front of it.',
      act: {
        label: 'Insert circuit breaker',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'lb', 'svc', node('brk', 'breaker', 'Circuit Breaker', {})),
        },
      },
      watch: [{ when: [below({ of: 'breakerOpen', node: 'brk' }, 0.5)], holdMs: 800 }],
      figs: [fig({ of: 'breakerOpen', node: 'brk' }, 'circuit open', 'count')],
      facts: { trips: { probe: { of: 'breakerOpen', node: 'brk' }, as: 'count' } },
      why: 'Circuit closed and calm at {trips} trips. The breaker earns its keep in the next ten seconds - try the what-if.',
      whatIf: {
        label: 'Crash the service',
        node: 'svc',
        fault: 'crash',
        watch: [{ when: [at({ of: 'breakerOpen', node: 'brk' }, 1)], holdMs: 1000 }],
        figs: [fig({ of: 'breakerOpen', node: 'brk' }, 'circuit open', 'count')],
        facts: { open: { probe: { of: 'breakerOpen', node: 'brk' }, as: 'count' } },
        say: 'The circuit opens ({open}) and calls now fail fast instead of stacking timeouts. Clients get a fast no; the dead service gets room to recover.',
      },
    }),
    step({
      id: 'floor-the-load',
      name: 'Floor the load',
      banner: 'Launch traffic at 1200/s against one small instance: watch it pin.',
      act: patchAct('Offer 1200 a second', 'c', { rps: 1200 }),
      watch: [{ when: [at({ of: 'busy', node: 'svc' }, 0.9)], holdMs: 1000 }],
      figs: [fig({ of: 'busy', node: 'svc' }, 'service busy', 'pct')],
      facts: { busy: { probe: { of: 'busy', node: 'svc' }, as: 'pct' } },
      why: 'The service is {busy} busy and the queue does the talking now. Everything upstream of it - router, limiter, balancer, breaker - is healthy and irrelevant to this number.',
    }),
    step({
      id: 'autoscaler-answers',
      name: 'Let it scale',
      banner: 'Beside the service (never in front of it), an autoscaler watches utilisation and steps the fleet up.',
      act: {
        label: 'Add autoscaler beside service',
        change: {
          kind: 'build',
          build: (t) =>
            layoutTopology({
              ...t,
              nodes: [...t.nodes, node('as', 'autoscaler', 'Autoscaler', { targetUtil: 0.7, cooldownMs: 1000, warmupMs: 3000 })],
              edges: [...t.edges, edge('as', 'svc')],
            }),
        },
      },
      watch: [{ when: [at({ of: 'running', node: 'svc' }, 2)], holdMs: 1000 }],
      figs: [fig({ of: 'running', node: 'svc' }, 'instances', 'count')],
      facts: { running: { probe: { of: 'running', node: 'svc' }, as: 'count' } },
      why: 'The fleet steps up to {running} instances after warm-up. The lag is the lesson: scaling answers in seconds-to-minutes, while the spike arrives in milliseconds - headroom is what covers the gap.',
    }),
  ],
};

const P9: Question = {
  id: 'ai-p9',
  name: 'Design a job-processing platform',
  blurb: 'Shedding, bulkheading, retrying and transcoding - the platform that turns uploads into finished work without dropping the honest failures.',
  start: () =>
    topo(
      [
        client_('c', 20),
        node('ls', 'loadshedder', 'Load Shedder', {}),
        node('q', 'queue', 'Job Queue', { queueLimit: 5000 }),
        node('w', 'worker', 'Chunk Worker', { capacity: 4, serviceMs: 50 }),
        node('sink', 'service', 'Done Service', { capacity: 64, serviceMs: 5 }),
      ],
      [edge('c', 'ls'), edge('ls', 'q'), edge('q', 'w'), edge('w', 'sink')],
    ),
  steps: [
    step({
      id: 'jobs-pile-up',
      name: 'Jobs pile up',
      banner: 'Media jobs arrive at 20/s; each takes the worker 400ms after a format change. Watch the queue.',
      predict: {
        ask: 'Slow each job to 400ms: what happens to the queue?',
        choices: ['Nothing - workers catch up', 'It grows without bound', 'Clients time out'],
        answer: 1,
      },
      act: patchAct('Jobs take 400ms', 'w', { serviceMs: 400 }),
      watch: [{ when: [at({ of: 'waiting', node: 'q' }, 40)], holdMs: 1000 }],
      figs: [fig({ of: 'waiting', node: 'q' }, 'jobs waiting', 'count')],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count', peak: true } },
      why: 'The queue peaks at {waiting} waiting. The load shedder at the door protects the system from collapse, but honest backlog still has to drain somewhere - that somewhere is worker capacity.',
    }),
    step({
      id: 'bulkhead-the-workers',
      name: 'Bulkhead the workers',
      banner: 'One slow job class must not starve the rest: put a bulkhead pool in front of the workers.',
      ring: 'bh',
      act: {
        label: 'Insert bulkhead pool',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'ls', 'q', node('bh', 'bulkhead', 'Bulkhead', { capacity: 16 })),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'bh' }, 5)], holdMs: 1000 }],
      figs: [
        fig({ of: 'waiting', node: 'q' }, 'jobs waiting', 'count'),
        fig({ of: 'served', node: 'bh' }, 'admitted/s', 'rate'),
      ],
      facts: { admitted: { probe: { of: 'served', node: 'bh' }, as: 'rate' } },
      why: 'The bulkhead admits {admitted}/s into a bounded pool. One slow job class can now saturate its own pool without starving the platform - that isolation is the entire point of the bulkhead pattern.',
    }),
    step({
      id: 'drain-and-retry',
      name: 'Retry what fails',
      banner: 'Scale the workers back up and route finished work through a retry queue into the transcoders.',
      act: {
        label: 'Workers 16 slots + retry path',
        change: {
          kind: 'build',
          build: (t) => {
            const scaled = {
              ...t,
              nodes: t.nodes.map((n) => (n.id === 'w' ? { ...n, config: { ...n.config, capacity: 16 } } : n)),
            };
            const withRetry = insertBetween(scaled, 'w', 'sink', node('rq', 'retryqueue', 'Retry Queue', {}));
            return insertBetween(withRetry, 'rq', 'sink', node('tc', 'transcoder', 'Transcoder', { capacity: 16, serviceMs: 200 }));
          },
        },
      },
      watch: [{ when: [below({ of: 'waiting', node: 'q' }, 5)], holdMs: 1500 }],
      figs: [fig({ of: 'waiting', node: 'q' }, 'jobs waiting', 'count')],
      facts: { waiting: { probe: { of: 'waiting', node: 'q' }, as: 'count' } },
      why: 'Waiting drains to {waiting} through bulkhead, workers, retry queue and transcoders in series. Each stage here is a place work can wait safely instead of failing - that is the whole platform.',
      whatIf: {
        label: 'Crash the workers',
        node: 'w',
        fault: 'crash',
        watch: [{ when: [at(stat('w', 'errorRate'), 0.9)], holdMs: 1000 }],
        figs: [fig(stat('w', 'errorRate'), 'worker error rate', 'pct')],
        facts: { err: { probe: stat('w', 'errorRate'), as: 'pct' } },
        say: 'Worker error rate hits {err}: jobs drain into a dead stage and vanish from the queue\u2019s calm surface. The retry path cannot retry what never arrives.',
      },
    }),
  ],
};

const P10: Question = {
  id: 'ai-p10',
  name: 'Design the data platform',
  blurb: 'The capstone build: events in, streams and lambdas, privacy at the edge, every store behind one service, a training loop and a schedule - the whole catalogue in one design.',
  start: () =>
    topo(
      [
        client_('c', 100),
        node('svc', 'service', 'Core Service', { capacity: 64, serviceMs: 10 }),
        node('db', 'db', 'Primary Database', { capacity: 32, serviceMs: 8 }),
      ],
      [edge('c', 'svc'), edge('svc', 'db')],
    ),
  steps: [
    step({
      id: 'lambda-first-touch',
      name: 'Lambda first touch',
      banner: 'Lightweight transforms (auth checks, shaping) belong in functions, not the core: insert a lambda stage in front.',
      act: {
        label: 'Insert function stage',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'svc', node('fn', 'lambda', 'Function', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'fn' }, 50)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'fn' }, 'invoked/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'fn' }, as: 'rate' } },
      why: 'The function stage fronts {served}/s. Cold starts are its price: watch the cold share in the drawer when traffic idles between bursts.',
    }),
    step({
      id: 'events-in',
      name: 'Events in',
      banner: 'User actions are events first, queries second: put a stream broker at the door.',
      act: {
        label: 'Insert stream broker',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'c', 'fn', node('brk', 'streambroker', 'Event Stream', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'brk' }, 50)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'brk' }, 'delivered/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'brk' }, as: 'rate' } },
      why: 'The stream delivers {served}/s into the function stage. Retention is the budget: lag past retention drops history, so consumer speed is a correctness property here, not a performance nicety.',
    }),
    step({
      id: 'privacy-first',
      name: 'Privacy first',
      banner: 'Personal data enters here: redact before anything downstream can store it.',
      act: {
        label: 'Insert PII redaction',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'brk', 'fn', node('red', 'redactor', 'PII Redaction', {})),
        },
      },
      watch: [{ when: [at(stat('red', 'redactedRate'), 50)], holdMs: 1000 }],
      figs: [fig(stat('red', 'redactedRate'), 'redacted/s', 'rate')],
      facts: { redacted: { probe: stat('red', 'redactedRate'), as: 'rate' } },
      why: '{redacted}/s scanned and redacted at the boundary. Privacy placed after storage is archaeology; placed at the door it is architecture.',
    }),
    step({
      id: 'durable-writes',
      name: 'Durable writes',
      banner: 'Writes the caller was told are safe must survive a crash: buffer them through write-behind before the database.',
      act: {
        label: 'Insert write-behind cache',
        change: {
          kind: 'build',
          build: (t) => insertBetween(t, 'svc', 'db', node('wb', 'writebehind', 'Write-Behind Cache', {})),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'wb' }, 20)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'wb' }, 'acked/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'wb' }, as: 'rate' } },
      why: 'Writes ack at {served}/s through the buffer. The population at risk is the dirty set between ack and flush - durability is a window you size, not a switch you flip.',
    }),
    step({
      id: 'reads-at-scale',
      name: 'Reads at scale',
      banner: 'Reads dwarf writes: fan reads out to a replica set beside the primary.',
      act: {
        label: 'Add read replicas',
        change: {
          kind: 'build',
          build: (t) => appendAfter(t, 'svc', [node('rep', 'replica', 'Read Replicas', {})]),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'rep' }, 20)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'rep' }, 'reads/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'rep' }, as: 'rate' } },
      why: 'Replicas carry {served}/s of reads. Their price is lag: a read can trail the last confirmed write, and that stale window is a product decision, not a bug.',
    }),
    step({
      id: 'shard-the-writes',
      name: 'Shard the writes',
      banner: 'Writes outgrow one primary: shard them by key behind the service.',
      act: {
        label: 'Add sharded store',
        change: {
          kind: 'build',
          build: (t) => appendAfter(t, 'svc', [node('sh', 'shard', 'Sharded Store', {})]),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'sh' }, 20)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'sh' }, 'writes/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'sh' }, as: 'rate' } },
      why: 'The shard set absorbs {served}/s. Sharding buys write scale with routing complexity - and a hot key turns one shard into the whole bottleneck while the rest idle.',
    }),
    step({
      id: 'metrics-and-graphs',
      name: 'Metrics and graphs',
      banner: 'Telemetry and relationships are stores too: append the time-series and graph databases beside the service.',
      act: {
        label: 'Add timeseries + graph stores',
        change: {
          kind: 'build',
          build: (t) => appendAfter(t, 'svc', [node('ts', 'timeseriesdb', 'Metrics Store', {}), node('grf', 'graphdb', 'Graph Store', {})]),
        },
      },
      watch: [
        { when: [at({ of: 'served', node: 'ts' }, 10)] },
        { when: [at({ of: 'served', node: 'grf' }, 10)] },
      ],
      figs: [
        fig({ of: 'served', node: 'ts' }, 'points/s', 'rate'),
        fig({ of: 'served', node: 'grf' }, 'queries/s', 'rate'),
      ],
      facts: {
        ts: { probe: { of: 'served', node: 'ts' }, as: 'rate' },
        grf: { probe: { of: 'served', node: 'grf' }, as: 'rate' },
      },
      why: 'Metrics ingest at {ts}/s and graph queries at {grf}/s behind the same service. Workload shape picks the store: appends, traversals and documents are different physics, so they live in different engines.',
    }),
    step({
      id: 'cold-archive',
      name: 'Cold archive',
      banner: 'Old data stops earning its SSD rent: append cold storage for restores and archives.',
      act: {
        label: 'Add cold storage',
        change: {
          kind: 'build',
          build: (t) => appendAfter(t, 'svc', [node('cold', 'coldstorage', 'Cold Storage', {})]),
        },
      },
      watch: [{ when: [at({ of: 'served', node: 'cold' }, 1)], holdMs: 1000 }],
      figs: [fig({ of: 'served', node: 'cold' }, 'restores/s', 'rate')],
      facts: { served: { probe: { of: 'served', node: 'cold' }, as: 'rate' } },
      why: 'Restores complete at {served}/s - slow on purpose. Tiering is an access-pattern bet: pay restore latency later to stop paying SSD prices now.',
    }),
    step({
      id: 'train-on-it',
      name: 'Train on it',
      banner: 'The platform learns from its own exhaust: append a job queue and fine-tuning behind the service.',
      act: {
        label: 'Add training loop',
        change: {
          kind: 'build',
          build: (t) =>
            appendAfter(t, 'svc', [
              node('tq', 'queue', 'Training Queue', { queueLimit: 5000 }),
              node('ft', 'finetune', 'Fine-Tuning', {}),
            ]),
        },
      },
      watch: [{ when: [at(stat('ft', 'inFlight'), 1)], holdMs: 1000 }],
      figs: [fig(stat('ft', 'inFlight'), 'training jobs', 'count')],
      facts: { jobs: { probe: stat('ft', 'inFlight'), as: 'count' } },
      why: '{jobs} training job(s) running off the live path. Training is a batch tenant: it must never compete with serving for the same machines at the same instant.',
    }),
    step({
      id: 'schedule-the-rest',
      name: 'Schedule the rest',
      banner: 'Finally, the clock: a cron trigger feeds the stream on a schedule, no client required.',
      act: {
        label: 'Add scheduled ingest',
        change: {
          kind: 'build',
          build: (t) =>
            layoutTopology({
              ...t,
              nodes: [...t.nodes, node('cron', 'cron', 'Scheduled Ingest', { intervalMs: 3000, burstSize: 50 })],
              edges: [...t.edges, edge('cron', 'brk')],
            }),
        },
      },
      watch: [{ when: [at(stat('cron', 'batchEmitted'), 1)], holdMs: 500 }],
      figs: [fig(stat('cron', 'batchEmitted'), 'batches emitted', 'count')],
      facts: { batches: { probe: stat('cron', 'batchEmitted'), as: 'count' } },
      why: '{batches} batches emitted into the stream. Every stage in this design has a driver - clients, consumers, trainers, and now the clock. That is the whole catalogue, wired as one product.',
      whatIf: {
        label: 'Crash the event stream',
        node: 'brk',
        fault: 'crash',
        watch: [{ when: [at({ of: 'failing' }, 0.5)], holdMs: 1000 }],
        figs: [fig({ of: 'failing' }, 'failing share', 'pct')],
        facts: { failing: { probe: { of: 'failing' }, as: 'pct' } },
        say: 'Failing jumps to {failing}. Ten stages of platform behind one stream - and the stream is the front door every request still has to walk through.',
      },
    }),
  ],
};

/** Product exercises: whole applied-AI products, after the mechanics path. */
export const PRODUCT_QUESTIONS: readonly Question[] = [P1, P2, P3, P4, P5, P6, P7, P8, P9, P10];

/** The applied-AI path: 15 interactive lessons, in course order. */
export const AI_QUESTIONS: readonly Question[] = [
  M01,
  M02,
  M03,
  AI07,
  M05,
  AI11,
  AI15,
  AI16,
  AI12,
  AI17,
  M11,
  M12,
  AI23,
  AI25,
  AI29,
];
