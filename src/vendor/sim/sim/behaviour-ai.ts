/**
 * Applied-AI component behaviours.
 *
 * Buildsys-added vendor file: new kinds for the applied-AI family. The
 * event loop is not edited. Config is read live. RNG rolls at admission
 * are unconditional where a classification exists.
 *
 * Buildsys patch: this module itself is not upstream.
 */
import type { NodeStats } from './types';
import type { BehaviourCtx, NodeStateLike, ReqLike } from './engine-types';
import type { AdmitAction, ComponentBehaviour } from './behaviour';
import { clamp01 } from './behaviour';
import {
  GPU_TIERS,
  MODEL_CARDS,
  SPECULATIVE_FACTOR,
  decodeStepSeconds,
  gibToBytes,
  kvBytesPerToken,
  prefillSeconds,
  weightBytes,
  type GpuTierId,
  type ModelCardId,
  type Precision,
} from './ai-math';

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
    const deferred = state.config.evalMode === 'deferred';
    if (!deferred && roll < sample) {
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
    stats.driftScore = num(state.config.driftScore, 0);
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

const redactor: ComponentBehaviour = {
  kind: 'redactor',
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
    const entityRoll = ctx.roll();
    const fpRoll = ctx.roll();
    const entities = Math.max(0, num(state.config.entitiesPerRequest, 2));
    const recall = clamp01(num(state.config.detectionRecall, 0.9));
    const over = clamp01(num(state.config.overRedact, 0.05));
    const leakP = clamp01(entities / 10) * (1 - recall);
    if (entityRoll < leakP) ctx.countCustom(state, 'leaked', 1);
    else ctx.countCustom(state, 'redacted', 1);
    if (fpRoll < over) ctx.countCustom(state, 'overRedact', 1);
    const tokens = Math.max(0, num(state.config.tokensApprox, 500));
    const ms = Math.max(0, num(state.config.msPerToken, 0.01));
    if (tokens * ms > 0) ctx.addServiceDelay(req, tokens * ms);
    return 'serve';
  },

  onServiceComplete(ctx: BehaviourCtx, state: NodeStateLike) {
    ctx.countCustom(state, 'passed', 1);
    return 'downstream';
  },

  decorateStats(ctx: BehaviourCtx, state: NodeStateLike, stats: NodeStats): void {
    const passed = ctx.counterRate(state, 'passed');
    stats.leakRate = passed > 0 ? ctx.counterRate(state, 'leaked') / passed : 0;
    stats.redactedRate = ctx.counterRate(state, 'redacted');
    stats.overRedactRate = passed > 0 ? ctx.counterRate(state, 'overRedact') / passed : 0;
  },
};

interface InfJob {
  req: ReqLike;
  prompt: number;
  outTok: number;
  prefilled: number;
  decoded: number;
  prefillMs: number;
  decodeSum: number;
  decodeSteps: number;
  startedAt: number;
  queuedAt: number;
  firstTokenAt: number;
  cacheHit: boolean;
  fetchMs: number;
}

interface InfExt {
  busy: number;
  queue: (ReqLike | null)[];
  head: number;
  activeKv: number;
  activeSeqs: number;
  promptCachedAt: number;
  promptVersionSeen: string;
  jobs: InfJob[];
  ticking: boolean;
  ttftSum: number;
  tpotSum: number;
  totalSum: number;
  finishedN: number;
  stepJobs: InfJob[];
  stepDur: number;
  queuedAt: WeakMap<ReqLike, number>;
}

function infExt(state: NodeStateLike): InfExt {
  return state.ext as InfExt;
}

function cardOf(state: NodeStateLike) {
  const id = (state.config.modelCard ?? 'llama31-8b') as ModelCardId;
  return MODEL_CARDS[id] ?? MODEL_CARDS['llama31-8b'];
}
function precOf(state: NodeStateLike): Precision {
  const p = state.config.precision;
  return p === 'fp8' || p === 'int4' || p === 'fp16' ? p : 'fp16';
}
function tierOf(state: NodeStateLike) {
  const id = (state.config.gpuTier ?? 'h100') as GpuTierId;
  return GPU_TIERS[id] ?? GPU_TIERS.h100;
}
function hosted(state: NodeStateLike): boolean {
  return state.config.inferenceMode === 'hosted';
}
function stepsMode(state: NodeStateLike): boolean {
  return !hosted(state) && state.config.stepScheduler !== 'formula';
}
function visualTokens(state: NodeStateLike): number {
  const count = Math.max(0, Math.floor(num(state.config.imageCount, 0)));
  if (count <= 0) return 0;
  let w = Math.max(1, num(state.config.imageWidthPx, 1000));
  let h = Math.max(1, num(state.config.imageHeightPx, 1000));
  const long = Math.max(w, h);
  if (long > 1568) {
    const scale = 1568 / long;
    w *= scale;
    h *= scale;
  }
  let tokens = Math.ceil(w / 28) * Math.ceil(h / 28);
  if (tokens > 4784) tokens = 4784;
  return tokens * count;
}

function kvNeed(state: NodeStateLike): number {
  const prompt = Math.max(0, num(state.config.promptTokens, 1000)) + visualTokens(state);
  const out = Math.max(0, num(state.config.outputTokens, 500));
  const gpus = Math.max(1, Math.floor(num(state.config.gpusPerReplica, 1)));
  return ((prompt + out) * kvBytesPerToken(cardOf(state))) / gpus;
}
function kvCap(ctx: BehaviourCtx, state: NodeStateLike): number {
  return gibToBytes(Math.max(0, num(state.config.kvPoolGiB, 60))) * ctx.effectiveInstances(state);
}
function seqCap(ctx: BehaviourCtx, state: NodeStateLike): number {
  // Batch admission is governed by the KV pool (and the explicit batch cap
  // when set) - never by the generic slot count, which would silently cap
  // concurrency at an unrelated preset value (e.g. 256) before KV binds.
  if (hosted(state)) return Number.POSITIVE_INFINITY;
  const maxBatch = Math.max(0, Math.floor(num(state.config.maxBatchSeqs, 0)));
  return maxBatch > 0 ? maxBatch : Number.POSITIVE_INFINITY;
}
function canAdmit(ctx: BehaviourCtx, state: NodeStateLike, ext: InfExt): boolean {
  if (ext.activeSeqs >= seqCap(ctx, state)) return false;
  if (hosted(state)) return true;
  return ext.activeKv + kvNeed(state) <= kvCap(ctx, state) + 1e-6;
}

function startInf(
  ctx: BehaviourCtx,
  state: NodeStateLike,
  req: ReqLike,
  drained: (ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike) => void,
): void {
  const ext = infExt(state);
  ext.busy++;
  ext.activeSeqs++;
  if (!hosted(state)) ext.activeKv += kvNeed(state);
  const queuedAt = ext.queuedAt.get(req) ?? ctx.now;
  ext.queuedAt.delete(req);
  const queueWaitMs = Math.max(0, ctx.now - queuedAt);

    const imageTokens = visualTokens(state);
  const prompt = Math.max(0, num(state.config.promptTokens, 1000)) + imageTokens;
  if (state.config.selfRag === true) {
    ctx.addServiceDelay(req, Math.max(0, num(state.config.selfRagMs, 25)));
  }
  const mediaMs =
    Math.max(0, num(state.config.audioSecPerReq, 0)) * Math.max(0, num(state.config.sttMsPerSec, 0)) +
    Math.max(0, num(state.config.charsPerReq, 0)) * Math.max(0, num(state.config.ttsMsPerChar, 0));
  if (mediaMs > 0) ctx.addServiceDelay(req, mediaMs);
  if (state.config.phase === 'decode') {
    const bytes = Math.max(0, num(state.config.promptTokens, 1000)) * kvBytesPerToken(cardOf(state));
    const gbs = Math.max(0.001, num(state.config.interconnectGBs, 100));
    ctx.addServiceDelay(req, (bytes / (gbs * 1e9)) * 1000);
  }
  const outTok = Math.max(0, num(state.config.outputTokens, 500));
  const mfu = Math.max(0.01, num(state.config.mfuPct, 40) / 100);
  const hitRoll = ctx.roll();
  const missRoll = ctx.roll();
  const hitPct = clamp01(num(state.config.prefixCacheHitPct, 0) / 100);
  const cacheHit = hitRoll < hitPct;
  const ttlMs = Math.max(0, num(state.config.promptCacheTtlSec, 60)) * 1000;
  const version = String(state.config.promptVersion ?? '@latest');
  const fetchMs = Math.max(0, num(state.config.promptFetchMs, 39));
  const cachedFresh = ctx.now - ext.promptCachedAt <= ttlMs && ext.promptVersionSeen === version;
  if (!cachedFresh && missRoll < 1) {
    if (fetchMs > 0 && !stepsMode(state)) ctx.addServiceDelay(req, fetchMs);
    ext.promptCachedAt = ctx.now;
    if (ext.promptVersionSeen && ext.promptVersionSeen !== version) {
      ctx.countCustom(state, 'staleServes', 1);
    }
    ext.promptVersionSeen = version;
  } else if (ext.promptVersionSeen && ext.promptVersionSeen !== version) {
    ctx.countCustom(state, 'staleServes', 1);
  }
  let fetchAdd = 0;
  if (!cachedFresh && fetchMs > 0) fetchAdd = fetchMs;
  if (hosted(state)) {
    const hostedMs = Math.max(0, num(state.config.hostedLatencyMs, 800));
    // Buildsys topology normally maps hostedLatencyMs onto serviceMs (gamma
    // draw in serveWithin). If serviceMs is unset/0 (raw vendor preset), the
    // draw would be 0ms - fall back to a deterministic surcharge so hosted
    // duration never collapses to instant.
    if (num(state.config.serviceMs, 0) <= 0 && hostedMs > 0) ctx.addServiceDelay(req, hostedMs);
    ctx.countCustom(state, 'ttftMs', hostedMs + queueWaitMs);
    ctx.countCustom(state, 'tpotMs', 0);
    ctx.countCustom(state, 'totalMs', hostedMs + queueWaitMs);
    ctx.countCustom(state, 'starts', 1);
    ctx.countCustom(state, 'inTokens', prompt);
    ctx.countCustom(state, 'outTokens', outTok);
    ctx.serveWithin(state, req, drained);
    return;
  }
  const card = cardOf(state);
  const precision = precOf(state);
  const tier = tierOf(state);
  let prefillMs = prefillSeconds(card, prompt, tier, precision, mfu) * 1000;
  prefillMs *= cacheHit ? 0 : 1;
  if (stepsMode(state)) {
    ctx.countCustom(state, 'starts', 1);
    ctx.countCustom(state, 'inTokens', prompt);
    ctx.countCustom(state, 'outTokens', outTok);
    ext.jobs.push({
      req,
      prompt,
      outTok,
      prefilled: 0,
      decoded: 0,
      prefillMs,
      decodeSum: 0,
      decodeSteps: 0,
      startedAt: ctx.now,
      queuedAt,
      firstTokenAt: -1,
      cacheHit,
      fetchMs: fetchAdd,
    });
    if (!ext.ticking) {
      ext.ticking = true;
      ext.stepJobs = ext.jobs.slice();
      ext.stepDur = stepMs(state, ext);
      ctx.wakeAfter(state, req, fetchAdd + ext.stepDur);
    }
    return;
  }
  const kv = kvBytesPerToken(card);
  const batch = Math.max(1, ext.activeSeqs);
  let tpotMs =
    decodeStepSeconds(card, precision, tier, batch, batch * prompt * kv, mfu) * 1000;
  const draft = state.config.speculativeDraft ?? 'off';
  const factor = SPECULATIVE_FACTOR[draft] ?? 1;
  tpotMs = tpotMs / Math.max(1, factor);
  ctx.addServiceDelay(req, prefillMs + outTok * tpotMs);
  ctx.countCustom(state, 'ttftMs', prefillMs + queueWaitMs);
  ctx.countCustom(state, 'tpotMs', tpotMs);
  ctx.countCustom(state, 'totalMs', prefillMs + outTok * tpotMs + queueWaitMs);
  ctx.countCustom(state, 'starts', 1);
  ctx.countCustom(state, 'inTokens', prompt);
  ctx.countCustom(state, 'outTokens', outTok);
  ctx.serveWithin(state, req, drained);
}

function stepMs(state: NodeStateLike, ext: InfExt): number {
  const card = cardOf(state);
  const precision = precOf(state);
  const tier = tierOf(state);
  const mfu = Math.max(0.01, num(state.config.mfuPct, 40) / 100);
  const chunkCap = Math.max(0, Math.floor(num(state.config.chunkedPrefillTokens, 0)));
  let prefillTok = 0;
  let decodeTok = 0;
  let prefillOnlyMs = 0;
  const kv = kvBytesPerToken(card);
  let kvBytes = 0;
  for (const job of ext.jobs) {
    const left = Math.max(0, job.prompt - job.prefilled);
    if (left > 0) {
      const take = chunkCap > 0 ? Math.min(chunkCap, left) : left;
      // A prefix-cache hit skips prefill compute entirely - its tokens must
      // not enter the step's compute term (prefillMs is already zeroed).
      if (!job.cacheHit) prefillTok += take;
      prefillOnlyMs = Math.max(prefillOnlyMs, job.prefillMs * (take / Math.max(1, job.prompt)));
    } else if (job.decoded < job.outTok) {
      decodeTok += 1;
    }
    kvBytes += (job.prefilled + job.decoded) * kv;
  }
  const tokens = Math.max(1, prefillTok + decodeTok);
  let step =
    decodeStepSeconds(card, precision, tier, tokens, kvBytes, mfu) * 1000;
  if (prefillTok > 0 && decodeTok === 0) step = Math.max(step, prefillOnlyMs);
  else if (prefillTok > 0) step = Math.max(step, prefillOnlyMs);
  const draft = state.config.speculativeDraft ?? 'off';
  const factor = SPECULATIVE_FACTOR[draft] ?? 1;
  if (decodeTok > 0 && prefillTok === 0) step = step / Math.max(1, factor);
  return Math.max(0.01, step);
}

function finishJob(ctx: BehaviourCtx, state: NodeStateLike, job: InfJob): void {
  // TTFT is queue wait + prompt-fetch + scheduler prefill, measured to the
  // first token - not the idealised prefillMs alone, which understates
  // latency exactly when the scheduler is busy (the case TTFT exists for).
  const ttft = job.firstTokenAt >= 0 ? job.firstTokenAt - job.queuedAt : ctx.now - job.queuedAt;
  const tpot = job.decodeSteps > 0 ? job.decodeSum / job.decodeSteps : 0;
  const ext = infExt(state);
  ext.finishedN++;
  ext.ttftSum += ttft;
  ext.tpotSum += tpot;
  ext.totalSum += Math.max(0, ctx.now - job.startedAt);
  ctx.countCustom(state, 'finished', 1);
  ctx.countCustom(state, 'ttftMs', ttft);
  ctx.countCustom(state, 'tpotMs', tpot);
  ctx.countCustom(state, 'totalMs', Math.max(0, ctx.now - job.startedAt));
  ctx.serveWithin(state, job.req, infDrained);
}

const infDrained = (ctx: BehaviourCtx, state: NodeStateLike, _req: ReqLike): void => {
  const ext = infExt(state);
  if (ext.busy > 0) ext.busy--;
  if (ext.activeSeqs > 0) ext.activeSeqs--;
  if (!hosted(state)) ext.activeKv = Math.max(0, ext.activeKv - kvNeed(state));
  while (ext.busy < seqCap(ctx, state) && ext.head < ext.queue.length) {
    const next = ext.queue[ext.head];
    ext.queue[ext.head] = null;
    ext.head++;
    if (ext.head > 64 && ext.head * 2 >= ext.queue.length) {
      ext.queue.splice(0, ext.head);
      ext.head = 0;
    }
    if (!next) continue;
    if (!canAdmit(ctx, state, ext)) {
      ext.queue.splice(ext.head, 0, next);
      break;
    }
    startInf(ctx, state, next, infDrained);
  }
};

const inference: ComponentBehaviour = {
  kind: 'inference',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'custom',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState: (): InfExt => ({
    busy: 0,
    queue: [],
    head: 0,
    activeKv: 0,
    activeSeqs: 0,
    promptCachedAt: -1e12,
    promptVersionSeen: '',
    jobs: [],
    ticking: false,
    ttftSum: 0,
    tpotSum: 0,
    totalSum: 0,
    finishedN: 0,
    stepJobs: [],
    stepDur: 0,
    queuedAt: new WeakMap(),
  }),

  onDiscard(ctx, state) {
    const ext = infExt(state);
    const q = ext.queue;
    const head = ext.head;
    ext.queue = [];
    ext.head = 0;
    ext.ticking = false;
    const jobs = ext.jobs;
    ext.jobs = [];
    for (const job of jobs) ctx.fail(job.req, 'no-route', 0);
    for (let i = head; i < q.length; i++) {
      if (q[i]) ctx.fail(q[i]!, 'no-route', 0);
    }
  },

  onWake(ctx, state, req) {
    const ext = infExt(state);
    if (!ext.ticking) return;
    if (!ext.jobs.some((job) => job.req === req)) {
      if (ext.jobs.length === 0) {
        ext.ticking = false;
        return;
      }
      ext.stepJobs = ext.jobs.slice();
      ext.stepDur = stepMs(state, ext);
      ctx.wakeAfter(state, ext.jobs[0].req, ext.stepDur);
      return;
    }
    const elapsed = ext.stepDur > 0 ? ext.stepDur : stepMs(state, ext);
    const chunkCap = Math.max(0, Math.floor(num(state.config.chunkedPrefillTokens, 0)));
    const done: InfJob[] = [];
    const active = ext.stepJobs.length > 0 ? ext.stepJobs : ext.jobs;
    for (const job of active) {
      if (!ext.jobs.includes(job)) continue;
      if (job.prefilled < job.prompt) {
        const left = job.prompt - job.prefilled;
        const take = chunkCap > 0 ? Math.min(chunkCap, left) : left;
        job.prefilled += take;
        if (job.prefilled >= job.prompt && job.firstTokenAt < 0) job.firstTokenAt = ctx.now;
      } else if (job.decoded < job.outTok) {
        job.decoded += 1;
        job.decodeSum += elapsed;
        job.decodeSteps += 1;
      }
      if (job.prefilled >= job.prompt && job.decoded >= job.outTok) done.push(job);
    }
    if (done.length > 0) {
      ext.jobs = ext.jobs.filter((job) => !done.includes(job));
      for (const job of done) finishJob(ctx, state, job);
    }
    if (ext.jobs.length === 0) {
      ext.ticking = false;
      return;
    }
    ext.stepJobs = ext.jobs.slice();
    ext.stepDur = stepMs(state, ext);
    ctx.wakeAfter(state, ext.jobs[0].req, ext.stepDur);
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = infExt(state);
    if (canAdmit(ctx, state, ext) && ext.busy < seqCap(ctx, state)) {
      startInf(ctx, state, req, infDrained);
      return 'handled';
    }
    if (ext.queue.length - ext.head >= ctx.effectiveQueueLimit(state)) return 'shed';
    ext.queue.push(req);
    ext.queuedAt.set(req, ctx.now);
    return 'handled';
  },

  onServiceComplete(ctx, state, req) {
    const fanout = Math.max(0, Math.floor(num(state.config.fanoutCount, 0)));
    if (fanout <= 0) return 'downstream';
    fanoutDetached(ctx, state, req, fanout);
    return 'complete';
  },

  onTick(ctx, state) {
    const ext = infExt(state);
    const cap = Math.max(1, hosted(state) ? seqCap(ctx, state) : kvCap(ctx, state));
    const busy = hosted(state) ? ext.busy : ext.activeKv;
    ctx.reportOccupancy(state, busy, cap);
  },

  load(ctx, state) {
    const ext = infExt(state);
    if (hosted(state)) return (ext.busy + ext.queue.length - ext.head) / Math.max(1, seqCap(ctx, state));
    return ext.activeKv / Math.max(1, kvCap(ctx, state));
  },

  reportInstances(ctx, state) {
    const n = ctx.effectiveInstances(state);
    const util = this.load!(ctx, state);
    ctx.reportInstances(state, Array.from({ length: n }, () => util), 0);
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = infExt(state);
    stats.inFlight = ext.busy;
    stats.queued = ext.queue.length - ext.head;
    const started = ctx.counterRate(state, 'starts');
    if (stepsMode(state) && ext.finishedN > 0) {
      stats.ttftMeanMs = ext.ttftSum / ext.finishedN;
      stats.tpotMeanMs = ext.tpotSum / ext.finishedN;
    } else {
      stats.ttftMeanMs = started > 0 ? ctx.counterRate(state, 'ttftMs') / started : 0;
      stats.tpotMeanMs = started > 0 ? ctx.counterRate(state, 'tpotMs') / started : 0;
    }
    stats.inTokRate = ctx.counterRate(state, 'inTokens');
    stats.outTokRate = ctx.counterRate(state, 'outTokens');
    const inn = stats.inTokRate ?? 0;
    const out = stats.outTokRate ?? 0;
    const starts = Math.max(started, 0);
    const audioMin = (Math.max(0, num(state.config.audioSecPerReq, 0)) / 60) * starts;
    const chars = Math.max(0, num(state.config.charsPerReq, 0)) * starts;
    const mediaCost =
      audioMin * num(state.config.sttUsdPerMin, 0) + (chars / 1e6) * num(state.config.ttsUsdPer1MChars, 0);
    let cost =
      (inn * num(state.config.inputPricePer1M, 0) + out * num(state.config.outputPricePer1M, 0)) / 1e6 +
      mediaCost;
    if (!hosted(state) && num(state.config.prefixCacheHitPct, 0) > 0) {
      // Cache multipliers reprice ONLY the input-token portion; media costs
      // above stay added (reassigning the whole cost would drop them).
      const hit = clamp01(num(state.config.prefixCacheHitPct, 0) / 100);
      const readM = num(state.config.cacheReadMultiplier, 0.1);
      const writeM = num(state.config.cacheWriteMultiplier, 1.25);
      const inPrice = num(state.config.inputPricePer1M, 0);
      cost =
        (inn * inPrice * (hit * readM + (1 - hit) * writeM) +
          out * num(state.config.outputPricePer1M, 0)) /
          1e6 +
        mediaCost;
    }
    if (state.config.pricingMode === 'batch') cost *= 0.5;
    stats.costRateUsd = cost;
    stats.totalMeanMs = stepsMode(state) && ext.finishedN > 0
      ? ext.totalSum / ext.finishedN
      : started > 0 ? ctx.counterRate(state, 'totalMs') / started : 0;
    stats.staleServes = ctx.counterRate(state, 'staleServes');
    stats.kvOccupancy = hosted(state) ? 0 : ext.activeKv / Math.max(1, kvCap(ctx, state));
    // Buildsys patch: the generic footer "util" reads engine slot occupancy,
    // which is structurally 0 for this self-managed pool. Report KV
    // occupancy (self-hosted) or concurrent share of nominal capacity
    // (hosted) instead so the footer's busy number means something.
    if (!hosted(state)) stats.utilization = stats.kvOccupancy;
    else stats.utilization = Math.min(1, ext.busy / Math.max(1, ctx.effectiveCapacity(state)));
    const gpus = Math.max(1, Math.floor(num(state.config.gpusPerReplica, 1)));
    const mem = tierOf(state).gpuMemGiB * (1024 ** 3) * gpus;
    stats.fitsOnGpus = weightBytes(cardOf(state), precOf(state)) <= mem;
  },
};

const embedding: ComponentBehaviour = {
  kind: 'embedding',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'own',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req) {
    const tokens = Math.max(0, num(state.config.tokensPerRequest, 500));
    const ms = Math.max(0, num(state.config.msPerToken, 0.01));
    if (tokens * ms > 0) ctx.addServiceDelay(req, tokens * ms);
    return 'serve';
  },

  onServiceComplete(ctx, state) {
    ctx.countCustom(state, 'tokens', Math.max(0, num(state.config.tokensPerRequest, 500)));
    return 'downstream';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.tokenRate = ctx.counterRate(state, 'tokens');
    stats.costRateUsd = ((stats.tokenRate ?? 0) * num(state.config.pricePer1M, 0.02)) / 1e6;
  },
};

/** Anthropic retrieval ladder: 5.7 → 3.7 contextual → 2.9 +BM25. */
const CTX_FACTOR = 3.7 / 5.7;
const HYBRID_FACTOR = 2.9 / 3.7;

const retriever: ComponentBehaviour = {
  kind: 'retriever',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'own',
  creditsJoinCompletion: true,
  route: () => 'none',

  onAdmit(ctx, state, req) {
    const dense = Math.max(0, num(state.config.denseQueryMs, 50));
    const hybrid = state.config.retrieverMode !== 'dense';
    const bm25 = hybrid ? Math.max(0, num(state.config.bm25QueryMs, 5)) : 0;
    const fusion = Math.max(0, num(state.config.fusionMs, 1));
    ctx.addServiceDelay(req, dense + bm25 + fusion);
    return 'serve';
  },

  decorateStats(_ctx, state, stats: NodeStats): void {
    const base = num(state.config.baseFailurePct, 5.7);
    const ctxOn = state.config.contextualEmbeddings !== false;
    const hybrid = state.config.retrieverMode !== 'dense';
    stats.modelledFailurePct = base * (ctxOn ? CTX_FACTOR : 1) * (hybrid ? HYBRID_FACTOR : 1);
  },
};

// Cumulative rerank served totals, keyed by node state (one run's lifetime).
const rerankTotals = new WeakMap<object, { n: number; ms: number }>();

const reranker: ComponentBehaviour = {
  kind: 'reranker',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'own',
  creditsJoinCompletion: true,
  route: () => 'none',

  onAdmit(ctx, state, req) {
    const cand = Math.max(0, num(state.config.candidates, 150));
    const tok = Math.max(0, num(state.config.tokensPerPair, 500));
    const ms = Math.max(0, num(state.config.msPerToken, 0.002));
    ctx.addServiceDelay(req, cand * tok * ms);
    return 'serve';
  },

  onServiceComplete(_ctx, state, req) {
    // Cumulative totals for meanMs (see rerankTotals below): a windowed
    // rate ratio reads 0 between completion cohorts when services are
    // longer than the 1s rate window, flickering the stat and starving
    // any hold watched on it.
    let t = rerankTotals.get(state as object);
    if (!t) {
      t = { n: 0, ms: 0 };
      rerankTotals.set(state as object, t);
    }
    t.n += 1;
    t.ms += req.ownMs;
    return 'downstream';
  },

  decorateStats(_ctx, state, stats: NodeStats): void {
    const t = rerankTotals.get(state as object);
    stats.meanMs = t && t.n > 0 ? t.ms / t.n : 0;
    const cand = Math.max(0, num(state.config.candidates, 150));
    const tok = Math.max(0, num(state.config.tokensPerPair, 500));
    stats.costRateUsd = (stats.throughput * cand * tok * num(state.config.pricePer1M, 0.05)) / 1e6;
    stats.modelledFailurePct = num(state.config.inputFailurePct, 2.9) * num(state.config.rerankFactor, 0.655);
  },
};

export function fanoutDetached(
  ctx: BehaviourCtx,
  state: NodeStateLike,
  req: ReqLike,
  count: number,
): number {
  const n = Math.max(0, Math.floor(count));
  if (n <= 0 || state.out.length === 0) return 0;
  let sent = 0;
  for (let i = 0; i < n; i++) {
    const edge = state.out[i % state.out.length];
    if (!ctx.emitDetached(state, edge, req.key, req)) break;
    sent++;
    ctx.countCustom(state, 'fanout', 1);
  }
  return sent;
}

const reviewqueue: ComponentBehaviour = {
  kind: 'reviewqueue',
  blocksOnDownstream: true,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: true,
  buffersForConsumers: false,
  pump: 'sources',
  creditsJoinCompletion: true,

  onServiceComplete(ctx, state, req) {
    const reviewMs = Math.max(0, num(state.config.reviewSec, 120)) * 1000;
    const escalateMs = Math.max(0, num(state.config.escalateAfterSec, 0)) * 1000;
    ctx.countCustom(state, 'reviewed', 1);
    if (escalateMs > 0 && reviewMs > escalateMs) {
      ctx.countCustom(state, 'escalated', 1);
      ctx.reject(state, req, 'acquire-timeout');
      return 'complete';
    }
    return 'downstream';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.accuracyPct = num(state.config.accuracyPct, 98);
    stats.reviewedRate = ctx.counterRate(state, 'reviewed');
    stats.escalatedRate = ctx.counterRate(state, 'escalated');
  },
};

const finetune: ComponentBehaviour = {
  kind: 'finetune',
  blocksOnDownstream: true,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: true,
  buffersForConsumers: false,
  pump: 'sources',
  creditsJoinCompletion: false,

  onServiceComplete(ctx, state, req) {
    const tokens = Math.max(0, num(state.config.trainingTokens, 10_000_000));
    const epochs = Math.max(0, num(state.config.epochs, 3));
    const price = Math.max(0, num(state.config.pricePer1M, 0));
    const frac = Math.max(0.01, num(state.config.checkpointEveryFrac, 0.25));
    const checks = Math.max(1, Math.round(1 / frac));
    fanoutDetached(ctx, state, req, checks);
    ctx.countCustom(state, 'costUsd', (tokens * epochs * price) / 1e6);
    ctx.countCustom(state, 'jobs', 1);
    return 'complete';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const tokens = Math.max(0, num(state.config.trainingTokens, 10_000_000));
    const epochs = Math.max(0, num(state.config.epochs, 3));
    const price = Math.max(0, num(state.config.pricePer1M, 0));
    stats.meanMs = Math.max(0, num(state.config.serviceMs, 0));
    stats.costPerRunUsd = (tokens * epochs * price) / 1e6;
    stats.inferencePremiumPct = num(state.config.inferencePremiumPct, 50);
    void ctx;
  },
};

export const AI_BEHAVIOURS: ComponentBehaviour[] = [
  observability,
  evals,
  guardrail,
  redactor,
  inference,
  embedding,
  retriever,
  reranker,
  reviewqueue,
  finetune,
];

