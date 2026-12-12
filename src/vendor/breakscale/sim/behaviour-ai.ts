/**
 * Applied-AI component behaviours.
 *
 * Archflow-added vendor file: new kinds for the applied-AI family. The
 * event loop is not edited. Config is read live. RNG rolls at admission
 * are unconditional where a classification exists.
 *
 * Archflow patch: this module itself is not upstream.
 */
import type { NodeStats } from './types';
import type { BehaviourCtx, NodeStateLike, ReqLike } from './engine-types';
import type { ComponentBehaviour } from './behaviour';
import { clamp01 } from './behaviour';

function num(v: number | undefined, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

const observability: ComponentBehaviour = {
  kind: 'observability',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'own',
  creditsJoinCompletion: true,

  onAdmit(ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike) {
    const roll = ctx.roll();
    const sample = clamp01(num(state.config.sampleRate, 1));
    const overhead = Math.max(0, num(state.config.overheadMs, 0));
    if (roll < sample) {
      if (overhead > 0) ctx.addServiceDelay(req, overhead);
      ctx.countCustom(state, 'traces', 1);
      ctx.countCustom(state, 'overheadMs', overhead);
    }
    return 'serve';
  },

  decorateStats(ctx: BehaviourCtx, state: NodeStateLike, stats: NodeStats): void {
    const traces = ctx.counterRate(state, 'traces');
    stats.traceRate = traces;
    stats.overheadMeanMs = traces > 0 ? ctx.counterRate(state, 'overheadMs') / traces : 0;
  },
};

const evals: ComponentBehaviour = {
  kind: 'evals',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'own',
  creditsJoinCompletion: true,

  onAdmit(ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike) {
    const roll = ctx.roll();
    const sample = clamp01(num(state.config.sampleRate, 0.1));
    const judgeMs = Math.max(0, num(state.config.judgeMsPerEval, 0));
    if (roll < sample) {
      if (judgeMs > 0) ctx.addServiceDelay(req, judgeMs);
      ctx.countCustom(state, 'scored', 1);
    }
    return 'serve';
  },

  decorateStats(ctx: BehaviourCtx, state: NodeStateLike, stats: NodeStats): void {
    const scored = ctx.counterRate(state, 'scored');
    stats.scoredRate = scored;
    const tokens = Math.max(0, num(state.config.tokensPerEval, 1000));
    const price = Math.max(0, num(state.config.judgePricePer1M, 8));
    stats.costRateUsd = (scored * tokens * price) / 1e6;
  },
};

const guardrail: ComponentBehaviour = {
  kind: 'guardrail',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike) {
    const attackRoll = ctx.roll();
    const outcomeRoll = ctx.roll();
    const share = clamp01(num(state.config.attackShare, 0.01));
    const detect = clamp01(num(state.config.detection, 0.95));
    const fpr = clamp01(num(state.config.falsePositive, 0.04));
    const malicious = attackRoll < share;
    if (malicious && outcomeRoll < detect) {
      ctx.countCustom(state, 'blocked', 1);
      ctx.reject(state, req, 'rejected');
      return 'handled';
    }
    if (!malicious && outcomeRoll < fpr) {
      ctx.countCustom(state, 'falsePositive', 1);
      ctx.reject(state, req, 'rejected');
      return 'handled';
    }
    ctx.countCustom(state, 'admitted', 1);
    if (!malicious) ctx.countCustom(state, 'benignPassed', 1);
    return 'passthru';
  },

  decorateStats(ctx: BehaviourCtx, state: NodeStateLike, stats: NodeStats): void {
    const fp = ctx.counterRate(state, 'falsePositive');
    const benign = ctx.counterRate(state, 'benignPassed');
    stats.blockedRate = ctx.counterRate(state, 'blocked') + fp;
    stats.fprMeasured = fp / Math.max(1e-9, fp + benign);
    stats.reviewQueueRate = fp;
    stats.passedRate = ctx.counterRate(state, 'admitted');
  },
};

export const AI_BEHAVIOURS: ComponentBehaviour[] = [observability, evals, guardrail];
