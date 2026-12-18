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
 * AI Training & RL component lessons (10 wave-3 RL components)
 * ------------------------------------------------------------------ */

const C_ENV: Question = {
  id: 'ai-c-env',
  name: 'RL Environment: steps, episodes, and returns',
  blurb: 'Each action advances one step; when an episode hits maxEpisodeSteps it finishes and records its return.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Actions', { rps: 60, timeoutMs: 5000 }),
        node('env', 'env', 'RL Environment', {
          stepMs: 5,
          maxEpisodeSteps: 5,
          rewardMean: 2,
          rewardStd: 0.2,
          resetPolicy: 'auto',
          capacity: 100,
        }),
        node('sink', 'service', 'Collector', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'env'), edge('env', 'sink')],
    ),
  steps: [
    step({
      id: 'env-short',
      name: '5-step episodes',
      banner: 'Each step gives ~2 reward; episodes end after 5 steps, so mean episode return is ~10.',
      predict: {
        ask: '5 steps × ~2 reward/step gives a mean episode return near…',
        choices: ['2', '10', '50'],
        answer: 1,
      },
      ring: 'env',
      watch: [{ when: [at(stat('env', 'meanReturn'), 7), at(stat('env', 'episodesRate'), 2)], holdMs: 1000 }],
      figs: [
        fig(stat('env', 'meanReturn'), 'mean return', 'count'),
        fig(stat('env', 'episodesRate'), 'episodes/s', 'rate'),
      ],
      facts: {
        ret: { probe: stat('env', 'meanReturn'), as: 'count' },
        ep: { probe: stat('env', 'episodesRate'), as: 'rate' },
      },
      why: 'Mean return is {ret} across {ep} episodes/s. Shorter horizons finish more episodes per second, giving faster feedback.',
    }),
    step({
      id: 'env-longer',
      name: 'Double episode length to 10 steps',
      banner: 'Raise maxEpisodeSteps from 5 to 10 with the same ~2 reward/step.',
      predict: {
        ask: 'Doubling episode length from 5 to 10 steps moves mean return toward…',
        choices: ['5', '10', '20'],
        answer: 2,
      },
      ring: 'env',
      act: patchAct('Max steps 5 → 10', 'env', { maxEpisodeSteps: 10 }),
      watch: [{ when: [at(stat('env', 'meanReturn'), 13)], holdMs: 1500 }],
      figs: [
        fig(stat('env', 'meanReturn'), 'mean return', 'count'),
        fig(stat('env', 'episodesRate'), 'episodes/s', 'rate'),
      ],
      facts: { ret: { probe: stat('env', 'meanReturn'), as: 'count' } },
      why: 'Mean return climbs toward {ret} while episode completion rate halves. Longer horizons accumulate more reward but slow down episode turnover.',
    }),
  ],
};

const C_AGENT: Question = {
  id: 'ai-c-agent',
  name: 'Agent / Policy: explore vs exploit',
  blurb: 'An epsilon-greedy agent picks random exploratory actions with probability ε and greedy actions the rest of the time.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Observations', { rps: 40, timeoutMs: 5000 }),
        node('ag', 'agent', 'Agent / Policy', {
          policyMs: 5,
          explorationPct: 10,
          capacity: 100,
        }),
        node('env', 'env', 'RL Environment', { stepMs: 5, maxEpisodeSteps: 10, capacity: 100 }),
        node('sink', 'service', 'Sink', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'ag'), edge('ag', 'env'), edge('env', 'sink')],
    ),
  steps: [
    step({
      id: 'ag-low-eps',
      name: 'Mostly greedy (10% exploration)',
      banner: 'With explorationPct at 10%, the agent exploits its learned policy 90% of the time.',
      predict: {
        ask: 'At explorationPct = 10%, measured explorationRate stays near…',
        choices: ['10%', '50%', '90%'],
        answer: 0,
      },
      ring: 'ag',
      watch: [{ when: [at(stat('ag', 'explorationRate'), 0.03), below(stat('ag', 'explorationRate'), 0.22)], holdMs: 1000 }],
      figs: [fig(stat('ag', 'explorationRate'), 'exploration rate', 'pct')],
      facts: { exp: { probe: stat('ag', 'explorationRate'), as: 'pct' } },
      why: 'Exploration rate is {exp}. Low ε exploits what the policy already knows, but can get stuck in a local optimum.',
    }),
    step({
      id: 'ag-high-eps',
      name: 'Raise exploration to 50%',
      banner: 'Crank explorationPct to 50% — half of all actions are now random probes.',
      predict: {
        ask: 'Setting explorationPct to 50% moves explorationRate to roughly…',
        choices: ['10%', '50%', '100%'],
        answer: 1,
      },
      ring: 'ag',
      act: patchAct('Exploration 10% → 50%', 'ag', { explorationPct: 50 }),
      watch: [{ when: [at(stat('ag', 'explorationRate'), 0.35)], holdMs: 1000 }],
      figs: [fig(stat('ag', 'explorationRate'), 'exploration rate', 'pct')],
      facts: { exp: { probe: stat('ag', 'explorationRate'), as: 'pct' } },
      why: 'Exploration jumps to {exp}. Training typically starts with high ε to discover good states, then decays it toward exploitation.',
    }),
  ],
};

const C_REWARDMODEL: Question = {
  id: 'ai-c-rewardmodel',
  name: 'Reward Model: pointwise vs pairwise scoring',
  blurb: 'Scores model outputs into a scalar reward; pairwise mode scores two candidates and keeps the higher one.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Responses', { rps: 40, timeoutMs: 5000 }),
        node('rm', 'rewardmodel', 'Reward Model', {
          scoreMs: 2,
          pairMode: 'off',
          rewardBias: 0,
          capacity: 100,
        }),
        node('sink', 'service', 'Trainer', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'rm'), edge('rm', 'sink')],
    ),
  steps: [
    step({
      id: 'rm-pointwise',
      name: 'Pointwise scoring (bias = 0)',
      banner: 'Each response gets a standard-normal score centered at 0.',
      predict: {
        ask: 'With pairMode off and bias 0, meanScore hovers around…',
        choices: ['0', '+5', '-5'],
        answer: 0,
      },
      ring: 'rm',
      watch: [{ when: [at(stat('rm', 'scoredPerS'), 25), below(stat('rm', 'meanScore'), 0.35)], holdMs: 1000 }],
      figs: [
        fig(stat('rm', 'meanScore'), 'mean score', 'count'),
        fig(stat('rm', 'scoredPerS'), 'scored/s', 'rate'),
      ],
      facts: { sc: { probe: stat('rm', 'meanScore'), as: 'count' } },
      why: 'Mean score is {sc}. Single-candidate scoring centers around the base reward distribution.',
    }),
    step({
      id: 'rm-pairwise',
      name: 'Turn on pairwise best-of-2',
      banner: 'Enable pairMode: the reward model scores two candidates and keeps max(z1, z2) (expected value ≈ +0.56).',
      predict: {
        ask: 'Taking the higher of two standard-normal draws shifts meanScore…',
        choices: ['Down below 0', 'Up toward +0.56', 'Unchanged at 0'],
        answer: 1,
      },
      ring: 'rm',
      act: patchAct('Pairwise mode on', 'rm', { pairMode: 'on' }),
      watch: [{ when: [at(stat('rm', 'meanScore'), 0.35)], holdMs: 1000 }],
      figs: [fig(stat('rm', 'meanScore'), 'mean score', 'count')],
      facts: { sc: { probe: stat('rm', 'meanScore'), as: 'count' } },
      why: 'Mean score rises to {sc}. Best-of-N selection boosts reward without retraining the policy, at the cost of generating and scoring extra candidates.',
    }),
  ],
};

const C_REPLAY: Question = {
  id: 'ai-c-replay',
  name: 'Replay Buffer: batch random transitions for training',
  blurb: 'Collects transitions until sampleBatchSize is reached, then emits a randomly sampled minibatch.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Transitions', { rps: 120, timeoutMs: 5000 }),
        node('rb', 'replay', 'Replay Buffer', {
          queueLimit: 10000,
          sampleBatchSize: 16,
          sampleMs: 1,
          serviceMs: 1,
        }),
        node('tr', 'service', 'Trainer', { serviceMs: 5, capacity: 100 }),
      ],
      [edge('c', 'rb'), edge('rb', 'tr')],
    ),
  steps: [
    step({
      id: 'rb-small-batch',
      name: 'Sample minibatches of 16',
      banner: '120 transitions/s arrive; every 16 transitions, the buffer samples a random minibatch.',
      predict: {
        ask: 'At 120 transitions/s, sampledPerS stabilizes near…',
        choices: ['0/s', 'About 120/s', '1,200/s'],
        answer: 1,
      },
      ring: 'rb',
      watch: [{ when: [at(stat('rb', 'sampledPerS'), 60)], holdMs: 1000 }],
      figs: [
        fig(stat('rb', 'sampledPerS'), 'sampled/s', 'rate'),
        fig(stat('rb', 'bufferedDepth'), 'buffer depth', 'count'),
      ],
      facts: { s: { probe: stat('rb', 'sampledPerS'), as: 'rate' } },
      why: 'The buffer samples {s} transitions/s in random minibatches. Random sampling breaks temporal correlation between consecutive steps so SGD converges cleanly.',
    }),
    step({
      id: 'rb-bigger-batch',
      name: 'Raise minibatch size to 64',
      banner: 'Increase sampleBatchSize from 16 to 64 — the buffer now holds more transitions before each emit.',
      predict: {
        ask: 'Raising sampleBatchSize from 16 to 64 changes…',
        choices: ['Buffer holds up to 64 items between emits', 'Throughput drops to zero', 'Buffer stops sampling'],
        answer: 0,
      },
      ring: 'rb',
      act: patchAct('Batch size 16 → 64', 'rb', { sampleBatchSize: 64 }),
      watch: [{ when: [at(stat('rb', 'sampledPerS'), 30)], holdMs: 1000 }],
      figs: [
        fig(stat('rb', 'sampledPerS'), 'sampled/s', 'rate'),
        fig(stat('rb', 'bufferedDepth'), 'buffer depth', 'count'),
      ],
      facts: { s: { probe: stat('rb', 'sampledPerS'), as: 'rate' } },
      why: 'Sampling continues at {s}/s, now emitted in 64-transition chunks. Larger minibatches give lower-variance gradients at the cost of waiting longer between updates.',
    }),
  ],
};

const C_RLTRAINER: Question = {
  id: 'ai-c-rltrainer',
  name: 'RL Trainer: minibatch cost scales with epochs',
  blurb: 'Each training step runs epochsPerBatch passes over batchSize × tokensPerSample tokens.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Minibatches', { rps: 2, timeoutMs: 10000 }),
        node('tr', 'rltrainer', 'RL Trainer', {
          batchSize: 32,
          tokensPerSample: 512,
          epochsPerBatch: 4,
          pricePer1M: 10,
          serviceMs: 100,
          capacity: 10,
        }),
        node('s3', 'objectstore', 'Checkpoints', { serviceMs: 10 }),
      ],
      [edge('c', 'tr'), edge('tr', 's3')],
    ),
  steps: [
    step({
      id: 'tr-base',
      name: '4 PPO epochs per batch',
      banner: '32 samples × 512 tokens × 4 epochs = 65,536 tokens/batch at $10/1M ≈ $0.655/batch.',
      predict: {
        ask: 'At 4 epochs per batch, costPerBatchUsd is roughly…',
        choices: ['$0.06', '$0.66', '$6.60'],
        answer: 1,
      },
      ring: 'tr',
      watch: [{ when: [at(stat('tr', 'costPerBatchUsd'), 0.5), at(stat('tr', 'jobsDonePerS'), 1)], holdMs: 1000 }],
      figs: [
        fig(stat('tr', 'costPerBatchUsd'), 'cost/batch $', 'count'),
        fig(stat('tr', 'jobsDonePerS'), 'batches/s', 'rate'),
      ],
      facts: { cost: { probe: stat('tr', 'costPerBatchUsd'), as: 'count' } },
      why: 'Each training step costs ${cost}. PPO reuses each collected rollout for multiple epochs to squeeze more learning out of expensive environment steps.',
    }),
    step({
      id: 'tr-more-epochs',
      name: 'Double epochsPerBatch to 8',
      banner: 'Raise epochsPerBatch from 4 to 8 on the same 32-sample batch.',
      predict: {
        ask: 'Doubling epochsPerBatch from 4 to 8 moves costPerBatchUsd to ≈',
        choices: ['$0.66', '$1.31', '$5.00'],
        answer: 1,
      },
      ring: 'tr',
      act: patchAct('Epochs 4 → 8', 'tr', { epochsPerBatch: 8 }),
      watch: [{ when: [at(stat('tr', 'costPerBatchUsd'), 1.1)], holdMs: 1000 }],
      figs: [fig(stat('tr', 'costPerBatchUsd'), 'cost/batch $', 'count')],
      facts: { cost: { probe: stat('tr', 'costPerBatchUsd'), as: 'count' } },
      why: 'Cost doubles to ${cost}/batch. Too many epochs per batch both doubles compute and risks overfitting the policy to stale rollouts.',
    }),
  ],
};

const C_MENV: Question = {
  id: 'ai-c-menv',
  name: 'Multi-Agent Environment: simultaneous vs round-robin',
  blurb: 'Multiple agents share one environment; stepping them round-robin multiplies step latency by nAgents.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Agent Actions', { rps: 40, timeoutMs: 5000 }),
        node('me', 'menv', 'Multi-Agent Env', {
          nAgents: 4,
          stepMs: 10,
          maxEpisodeSteps: 5,
          stepOrder: 'simultaneous',
          capacity: 100,
        }),
        node('sink', 'service', 'Sink', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'me'), edge('me', 'sink')],
    ),
  steps: [
    step({
      id: 'me-simul',
      name: 'Simultaneous stepping (4 agents)',
      banner: '4 agents act in parallel: one environment tick takes 10ms regardless of nAgents.',
      predict: {
        ask: 'In simultaneous mode with 4 agents, mean latency stays near…',
        choices: ['10ms', '40ms', '100ms'],
        answer: 0,
      },
      ring: 'me',
      watch: [{ when: [at(stat('me', 'jointEpisodesPerS'), 2), below({ of: 'p99' }, 30)], holdMs: 1000 }],
      figs: [
        fig({ of: 'p99' }, 'p99 latency', 'ms'),
        fig(stat('me', 'jointEpisodesPerS'), 'episodes/s', 'rate'),
      ],
      facts: { p99: { probe: { of: 'p99' }, as: 'ms' } },
      why: 'p99 stays at {p99} because all 4 agents step together in a single 10ms tick.',
    }),
    step({
      id: 'me-rr',
      name: 'Switch to round-robin stepping',
      banner: 'Change stepOrder to roundRobin: each of the 4 agents now steps sequentially (4 × 10ms = 40ms).',
      predict: {
        ask: 'Switching 4 agents to round-robin pushes p99 latency to ≈',
        choices: ['Still 10ms', 'About 40ms', '400ms'],
        answer: 1,
      },
      ring: 'me',
      act: patchAct('Step order → roundRobin', 'me', { stepOrder: 'roundRobin' }),
      watch: [{ when: [at({ of: 'p99' }, 35)], holdMs: 1000 }],
      figs: [fig({ of: 'p99' }, 'p99 latency', 'ms')],
      facts: { p99: { probe: { of: 'p99' }, as: 'ms' } },
      why: 'p99 jumps to {p99}. Turn-based (round-robin) environments scale step time linearly with agent count.',
    }),
  ],
};

const C_VENV: Question = {
  id: 'ai-c-venv',
  name: 'Vectorized Environment: N copies in one tick',
  blurb: 'Steps nEnvs independent environment copies per request to multiply experience throughput.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Policy', { rps: 20, timeoutMs: 5000 }),
        node('ve', 'venv', 'Vectorized Env', {
          nEnvs: 8,
          stepMs: 5,
          batchStep: 'off',
          capacity: 100,
        }),
        node('sink', 'service', 'Buffer', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 've'), edge('ve', 'sink')],
    ),
  steps: [
    step({
      id: 've-single',
      name: 'Single-env stepping (batchStep off)',
      banner: 'At 20 req/s with batchStep off, each request advances 1 environment → 20 env steps/s.',
      predict: {
        ask: 'With batchStep off at 20 req/s, throughputVsSingle is…',
        choices: ['1×', '8×', '20×'],
        answer: 0,
      },
      ring: 've',
      watch: [{ when: [at(stat('ve', 'stepsPerS'), 12), below(stat('ve', 'throughputVsSingle'), 1.5)], holdMs: 1000 }],
      figs: [
        fig(stat('ve', 'stepsPerS'), 'env steps/s', 'rate'),
        fig(stat('ve', 'throughputVsSingle'), 'throughput vs single', 'count'),
      ],
      facts: { st: { probe: stat('ve', 'stepsPerS'), as: 'rate' } },
      why: 'Only {st} env steps/s (1×). The policy waits a full round-trip for every single transition.',
    }),
    step({
      id: 've-batched',
      name: 'Enable vectorized stepping (8 envs)',
      banner: 'Turn batchStep on so each request advances all 8 environment copies in one 5ms tick.',
      predict: {
        ask: 'Vectorizing 8 environments multiplies env steps/s by…',
        choices: ['2×', '8× (~160 steps/s)', 'No change'],
        answer: 1,
      },
      ring: 've',
      act: patchAct('Batch step on (8 envs)', 've', { batchStep: 'on' }),
      watch: [{ when: [at(stat('ve', 'throughputVsSingle'), 7), at(stat('ve', 'stepsPerS'), 100)], holdMs: 1000 }],
      figs: [
        fig(stat('ve', 'stepsPerS'), 'env steps/s', 'rate'),
        fig(stat('ve', 'throughputVsSingle'), 'throughput vs single', 'count'),
      ],
      facts: {
        st: { probe: stat('ve', 'stepsPerS'), as: 'rate' },
        mult: { probe: stat('ve', 'throughputVsSingle'), as: 'count' },
      },
      why: 'Throughput jumps to {st} env steps/s ({mult}×). Vectorized environments keep the GPU trainer fed with transitions without multiplying policy round-trips.',
    }),
  ],
};

const C_CURRICULUM: Question = {
  id: 'ai-c-curriculum',
  name: 'Curriculum Scheduler: ramp difficulty over episodes',
  blurb: 'Starts training on easy tasks and linearly increases difficulty as episodes accumulate.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Agent steps', { rps: 30, timeoutMs: 5000 }),
        node('cur', 'curriculum', 'Curriculum Scheduler', {
          startDifficultyPct: 10,
          endDifficultyPct: 100,
          curriculumEpisodes: 60,
        }),
        // Buildsys patch: a real environment, so episodes finish and the
        // difficulty (episode horizon) actually applies.
        node('env', 'env', 'Env', { maxEpisodeSteps: 10, stepMs: 5, capacity: 100 }),
      ],
      [edge('c', 'cur'), edge('cur', 'env')],
    ),
  steps: [
    step({
      id: 'cur-ramp',
      name: 'Ramp from 10% to 100% over 60 episodes',
      banner: 'Each request is one environment step. Difficulty sets the episode horizon: 10% is a 1-step task, 100% the full 10 steps. Episodes get longer as difficulty climbs.',
      predict: {
        ask: 'Once 60 episodes have finished, currentDifficultyPct reaches…',
        choices: ['10%', '50%', '100%'],
        answer: 2,
      },
      ring: 'cur',
      watch: [{ when: [at(stat('cur', 'currentDifficultyPct'), 90)], holdMs: 1000 }],
      figs: [
        fig(stat('cur', 'currentDifficultyPct'), 'difficulty %', 'count'),
        fig(stat('cur', 'episodesScheduled'), 'episodes/s', 'rate'),
      ],
      facts: { diff: { probe: stat('cur', 'currentDifficultyPct'), as: 'count' } },
      why: 'Difficulty reaches {diff}%. Ramping difficulty lets the agent learn basic skills before facing full-hardness tasks.',
    }),
    step({
      id: 'cur-cap',
      name: 'Lower target difficulty to 50%',
      banner: 'Cap endDifficultyPct at 50% — useful when the agent struggles on the hardest tier.',
      predict: {
        ask: 'Capping endDifficultyPct at 50% brings currentDifficultyPct to…',
        choices: ['Still 100%', '50%', '0%'],
        answer: 1,
      },
      ring: 'cur',
      act: patchAct('End difficulty 100% → 50%', 'cur', { endDifficultyPct: 50 }),
      // The step reruns from episode 0, so wait for the ramp to reach the cap.
      watch: [{ when: [at(stat('cur', 'currentDifficultyPct'), 48), below(stat('cur', 'currentDifficultyPct'), 51)], holdMs: 1000 }],
      figs: [fig(stat('cur', 'currentDifficultyPct'), 'difficulty %', 'count')],
      facts: { diff: { probe: stat('cur', 'currentDifficultyPct'), as: 'count' } },
      why: 'Difficulty settles at {diff}%. A good curriculum keeps the agent in the sweet spot where tasks are neither trivial nor impossible.',
    }),
  ],
};

const C_SELFPLAY: Question = {
  id: 'ai-c-selfplay',
  name: 'Self-Play Arena: Elo tracks policy improvement',
  blurb: 'Pits the current policy against a baseline opponent; winning more than 50% drives Elo upward.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Matches', { rps: 20, timeoutMs: 5000 }),
        node('sp', 'selfplay', 'Self-Play Arena', {
          eloStart: 1500,
          winProbPct: 75,
          matchMs: 20,
          capacity: 100,
        }),
        node('sink', 'service', 'Leaderboard', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'sp'), edge('sp', 'sink')],
    ),
  steps: [
    step({
      id: 'sp-winning',
      name: 'Strong policy (75% win rate)',
      banner: 'Starting at 1500 Elo with a 75% win rate against the 1500 baseline.',
      predict: {
        ask: 'Winning 75% of matches against a 1500-Elo opponent pushes Elo…',
        choices: ['Down below 1400', 'Stays at 1500', 'Up above 1600'],
        answer: 2,
      },
      ring: 'sp',
      watch: [{ when: [at(stat('sp', 'currentElo'), 1600)], holdMs: 1000 }],
      figs: [
        fig(stat('sp', 'currentElo'), 'current Elo', 'count'),
        fig(stat('sp', 'winRate'), 'win rate', 'pct'),
      ],
      facts: {
        elo: { probe: stat('sp', 'currentElo'), as: 'count' },
        wr: { probe: stat('sp', 'winRate'), as: 'pct' },
      },
      why: 'Elo climbs to {elo} at a {wr} win rate. Self-play generates an automatic curriculum as you promote stronger checkpoints to become the new opponent.',
    }),
    step({
      id: 'sp-harder-opp',
      name: 'Promote a tougher opponent (win rate drops to 30%)',
      banner: 'Swap in a stronger opponent so winProbPct drops to 30%.',
      predict: {
        ask: 'When win rate drops to 30% against the baseline, Elo…',
        choices: ['Keeps climbing', 'Falls back down', 'Freezes'],
        answer: 1,
      },
      ring: 'sp',
      act: patchAct('Win prob 75% → 30%', 'sp', { winProbPct: 30 }),
      // The step reruns from 1500, so require a real fall below the start.
      watch: [{ when: [below(stat('sp', 'currentElo'), 1480)], holdMs: 1000 }],
      figs: [
        fig(stat('sp', 'currentElo'), 'current Elo', 'count'),
        fig(stat('sp', 'winRate'), 'win rate', 'pct'),
      ],
      facts: { elo: { probe: stat('sp', 'currentElo'), as: 'count' } },
      why: 'Elo drops to {elo}. Tracking Elo over time tells you whether a new checkpoint actually beat older versions instead of cycling.',
    }),
  ],
};

const C_REWARDSHAPER: Question = {
  id: 'ai-c-rewardshaper',
  name: 'Reward Shaper: densify sparse rewards',
  blurb: 'Adds a potential-based shaping term so the agent gets per-step signal without changing the optimal policy.',
  start: () =>
    topo(
      [
        node('c', 'client', 'Agent steps', { rps: 30, timeoutMs: 5000 }),
        // Buildsys patch: the shaper reshapes a real environment's reward.
        node('env', 'env', 'Env', { maxEpisodeSteps: 10, stepMs: 5, rewardSparse: 'on', capacity: 100 }),
        node('rs', 'rewardshaper', 'Reward Shaper', {
          shapingMode: 'off',
          potentialScale: 5,
          stepPenalty: 0.01,
        }),
        node('sink', 'service', 'Buffer', { serviceMs: 1, capacity: 100 }),
      ],
      [edge('c', 'env'), edge('env', 'rs'), edge('rs', 'sink')],
    ),
  steps: [
    step({
      id: 'rs-off',
      name: 'Shaping off (raw sparse reward)',
      banner: 'The environment pays ±1 only on the last of 10 steps, 0 otherwise. With shaping off, the agent sees exactly that.',
      predict: {
        ask: 'With shaping off, shapedRewardMean is about…',
        choices: ['0', '1.0', '5.0'],
        answer: 0,
      },
      ring: 'rs',
      watch: [{ when: [at(stat('rs', 'shapedRewardMean'), -0.3), below(stat('rs', 'shapedRewardMean'), 0.3)], holdMs: 1000 }],
      figs: [fig(stat('rs', 'shapedRewardMean'), 'shaped reward mean', 'count')],
      facts: { mean: { probe: stat('rs', 'shapedRewardMean'), as: 'count' } },
      why: 'Mean reward is {mean} — purely the raw signal. In sparse environments, agents can wander for thousands of steps before seeing a single non-zero reward.',
    }),
    step({
      id: 'rs-potential',
      name: 'Enable potential-based shaping',
      banner: 'Turn on potential shaping. Φ is episode progress, so each of the 10 steps adds 5 × 0.1 − 0.01 step penalty = +0.49.',
      predict: {
        ask: 'Enabling potential shaping shifts shapedRewardMean from about 0 to ≈',
        choices: ['0.05', '0.49', '5.0'],
        answer: 1,
      },
      ring: 'rs',
      act: patchAct('Potential shaping on', 'rs', { shapingMode: 'potential' }),
      watch: [{ when: [at(stat('rs', 'shapedRewardMean'), 0.35)], holdMs: 1000 }],
      figs: [
        fig(stat('rs', 'shapedRewardMean'), 'shaped reward mean', 'count'),
        fig(stat('rs', 'sparseToShapedRatio'), 'sparse/shaped ratio', 'count'),
      ],
      facts: { mean: { probe: stat('rs', 'shapedRewardMean'), as: 'count' } },
      why: 'Mean reward rises to {mean}. Potential-based shaping (Ng et al. 1999) gives dense progress feedback while mathematically preserving the optimal policy.',
    }),
  ],
};

export const RL_COMPONENT_QUESTIONS: readonly Question[] = [
  C_ENV,
  C_AGENT,
  C_REWARDMODEL,
  C_REPLAY,
  C_RLTRAINER,
  C_MENV,
  C_VENV,
  C_CURRICULUM,
  C_SELFPLAY,
  C_REWARDSHAPER,
];
