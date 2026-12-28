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
import type { AdmitAction, CompleteAction, ComponentBehaviour } from './behaviour';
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
    // Buildsys patch: a request leaks when any of its entities is missed,
    // each detected independently with probability `recall`. Was
    // entities/10 × (1 − recall), which capped at 10 entities and
    // understated multi-entity leaks.
    const leakP = clamp01(1 - recall ** entities);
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
  /** Work before the first token outside the scheduler: fetch, Self-RAG, KV transfer, STT. */
  preMs: number;
  /** Work after the last token outside the scheduler: TTS. */
  postMs: number;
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
  /** KV bytes each running request reserved, released exactly on drain. */
  reservedKv: WeakMap<ReqLike, number>;
  /** Buildsys patch: sampled output length and GRPO sequence count per request. */
  outTok: WeakMap<ReqLike, number>;
  reservedSeqs: WeakMap<ReqLike, number>;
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

/** Prompt tokens for `req`: a compressor's rewrite when one ran upstream, else the configured size. */
function promptOf(state: NodeStateLike, req: ReqLike): number {
  const own = req.promptTokens >= 0 ? req.promptTokens : num(state.config.promptTokens, 1000);
  return Math.max(0, own) + visualTokens(state);
}

function rolloutCount(state: NodeStateLike): number {
  return Math.max(1, Math.min(16, Math.floor(num(state.config.rolloutsPerPrompt, 1))));
}

/** Buildsys patch: heavy CoT tail. Log-normal, sigma 1.15 (assumption), clip 8192. */
function sampleOutTok(ctx: BehaviourCtx, state: NodeStateLike): number {
  const base = Math.max(0, num(state.config.outputTokens, 500));
  if (state.config.outputTokenTail !== 'heavy' || base <= 0) return base;
  const u1 = ctx.roll();
  const u2 = ctx.roll();
  const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, u1))) * Math.cos(2 * Math.PI * u2);
  return Math.max(1, Math.min(8192, Math.round(base * Math.exp(1.15 * z))));
}

function kvNeed(state: NodeStateLike, req: ReqLike): number {
  const prompt = promptOf(state, req);
  const sampled = infExt(state).outTok.get(req);
  const out = sampled ?? Math.max(0, num(state.config.outputTokens, 500));
  const gpus = Math.max(1, Math.floor(num(state.config.gpusPerReplica, 1)));
  return ((prompt + out) * kvBytesPerToken(cardOf(state)) * rolloutCount(state)) / gpus;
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
function canAdmit(ctx: BehaviourCtx, state: NodeStateLike, ext: InfExt, req: ReqLike): boolean {
  if (state.syncPausedUntil > ctx.now) return false;
  if (ext.activeSeqs + rolloutCount(state) > seqCap(ctx, state)) return false;
  if (hosted(state)) return true;
  return ext.activeKv + kvNeed(state, req) <= kvCap(ctx, state) + 1e-6;
}

function startInf(
  ctx: BehaviourCtx,
  state: NodeStateLike,
  req: ReqLike,
  drained: (ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike) => void,
): void {
  const ext = infExt(state);
  ext.busy++;
  const seqs = rolloutCount(state);
  ext.activeSeqs += seqs;
  ext.reservedSeqs.set(req, seqs);
  // Buildsys patch: remember what this request reserved. Releasing
  // kvNeed() re-read at drain time drifted the pool whenever token counts
  // or the mode were edited mid-run: lowering them leaked capacity for
  // good, raising them over-admitted.
  const reserved = hosted(state) ? 0 : kvNeed(state, req);
  ext.activeKv += reserved;
  ext.reservedKv.set(req, reserved);
  const queuedAt = ext.queuedAt.get(req) ?? ctx.now;
  ext.queuedAt.delete(req);
  const queueWaitMs = Math.max(0, ctx.now - queuedAt);

  const prompt = promptOf(state, req);
  // Buildsys patch: G rollouts share one prompt; the slowest sampled length
  // sets this generation's decode work. Rolls are taken even for a normal tail
  // only when the tail is heavy, so existing normal runs keep their stream.
  let outTok = ext.outTok.get(req);
  if (outTok === undefined) {
    outTok = sampleOutTok(ctx, state);
    if (seqs > 1) {
      for (let i = 1; i < seqs; i++) outTok = Math.max(outTok, sampleOutTok(ctx, state));
    }
    ext.outTok.set(req, outTok);
  }
  const mfu = Math.max(0.01, num(state.config.mfuPct, 40) / 100);
  const hitRoll = ctx.roll();
  const missRoll = ctx.roll();
  const cacheHit = hitRoll < prefixHitShare(state, prompt);
  const ttlMs = Math.max(0, num(state.config.promptCacheTtlSec, 60)) * 1000;
  const version = String(state.config.promptVersion ?? '@latest');
  const fetchMs = Math.max(0, num(state.config.promptFetchMs, 39));
  const cachedFresh = ctx.now - ext.promptCachedAt <= ttlMs && ext.promptVersionSeen === version;
  if (!cachedFresh && missRoll < 1) {
    ext.promptCachedAt = ctx.now;
    if (ext.promptVersionSeen && ext.promptVersionSeen !== version) {
      ctx.countCustom(state, 'staleServes', 1);
    }
    ext.promptVersionSeen = version;
  } else if (ext.promptVersionSeen && ext.promptVersionSeen !== version) {
    ctx.countCustom(state, 'staleServes', 1);
  }

  // Buildsys patch: work outside the model's own compute, split by which
  // side of generation it sits on, so TTFT and total include it. Both
  // used to omit it (fetch, Self-RAG, KV transfer and speech time were
  // charged to the request but missing from every latency readout).
  let preMs = !cachedFresh ? fetchMs : 0;
  if (state.config.selfRag === true) preMs += Math.max(0, num(state.config.selfRagMs, 25));
  preMs += Math.max(0, num(state.config.audioSecPerReq, 0)) * Math.max(0, num(state.config.sttMsPerSec, 0));
  if (state.config.phase === 'decode') {
    const bytes = prompt * kvBytesPerToken(cardOf(state));
    const gbs = Math.max(0.001, num(state.config.interconnectGBs, 100));
    preMs += (bytes / (gbs * 1e9)) * 1000;
  }
  const postMs =
    Math.max(0, num(state.config.charsPerReq, 0)) * Math.max(0, num(state.config.ttsMsPerChar, 0));
  ctx.addServiceDelay(req, preMs + postMs);

  ctx.countCustom(state, 'starts', 1);
  ctx.countCustom(state, 'inTokens', prompt);
  ctx.countCustom(state, 'outTokens', outTok);
  if (hosted(state)) {
    const hostedMs = Math.max(0, num(state.config.hostedLatencyMs, 800));
    // Buildsys topology normally maps hostedLatencyMs onto serviceMs (gamma
    // draw in serveWithin). If serviceMs is unset/0 (raw vendor preset), the
    // draw would be 0ms - fall back to a deterministic surcharge so hosted
    // duration never collapses to instant.
    if (num(state.config.serviceMs, 0) <= 0 && hostedMs > 0) ctx.addServiceDelay(req, hostedMs);
    ctx.countCustom(state, 'ttftMs', queueWaitMs + preMs + hostedMs);
    ctx.countCustom(state, 'tpotMs', 0);
    ctx.countCustom(state, 'totalMs', queueWaitMs + preMs + hostedMs + postMs);
    ctx.serveWithin(state, req, drained);
    return;
  }
  const card = cardOf(state);
  const precision = precOf(state);
  const tier = tierOf(state);
  let prefillMs = prefillSeconds(card, prompt, tier, precision, mfu) * 1000;
  prefillMs *= cacheHit ? 0 : 1;
  if (stepsMode(state)) {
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
      preMs,
      postMs,
    });
    if (!ext.ticking) {
      ext.ticking = true;
      ext.stepJobs = ext.jobs.slice();
      ext.stepDur = stepMs(state, ext);
      ctx.wakeAfter(state, req, ext.stepDur);
    }
    return;
  }
  const kv = kvBytesPerToken(card);
  const batch = Math.max(1, ext.activeSeqs);
  // Buildsys patch: per-instance share of the batch (see instancesOf).
  const perInstance = batch / instancesOf(state);
  let tpotMs =
    decodeStepSeconds(card, precision, tier, perInstance, perInstance * prompt * kv, mfu) * 1000;
  tpotMs = tpotMs / specFactor(state, req);
  ctx.addServiceDelay(req, prefillMs + outTok * tpotMs);
  ctx.countCustom(state, 'ttftMs', queueWaitMs + preMs + prefillMs);
  ctx.countCustom(state, 'tpotMs', tpotMs);
  ctx.countCustom(state, 'totalMs', queueWaitMs + preMs + prefillMs + outTok * tpotMs + postMs);
  ctx.serveWithin(state, req, drained);
}

/**
 * Share of requests whose prefix is served from cache. A prompt below the
 * provider's minimum cacheable length never hits.
 */
function prefixHitShare(state: NodeStateLike, promptTokens: number): number {
  const minTok = Math.max(0, num(state.config.minCacheableTokens, 0));
  if (promptTokens < minTok) return 0;
  return clamp01(num(state.config.prefixCacheHitPct, 0) / 100);
}

/**
 * Buildsys patch: instances share the batch. KV capacity already scaled with
 * the instance count (kvCap), but the step used to charge the whole batch to
 * one GPU, so four instances admitted a batch one GPU could never step and
 * nothing finished. Each instance now runs its share of the tokens and KV
 * reads; every instance still streams the full weights each step.
 */
function instancesOf(state: NodeStateLike): number {
  return Math.min(512, Math.max(1, Math.floor(num(state.config.instances, 1))));
}

function stepMs(state: NodeStateLike, ext: InfExt): number {
  const card = cardOf(state);
  const precision = precOf(state);
  const tier = tierOf(state);
  const mfu = Math.max(0.01, num(state.config.mfuPct, 40) / 100);
  const n = instancesOf(state);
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
  // Buildsys patch: per-instance share of the batch (see instancesOf).
  let step =
    decodeStepSeconds(card, precision, tier, tokens / n, kvBytes / n, mfu) * 1000;
  if (prefillTok > 0 && decodeTok === 0) step = Math.max(step, prefillOnlyMs);
  else if (prefillTok > 0) step = Math.max(step, prefillOnlyMs);
  if (decodeTok > 0 && prefillTok === 0) {
    // Buildsys patch: the batch steps together, so it runs at the mean
    // speedup of the sequences decoding in it.
    let sum = 0;
    let n2 = 0;
    for (const job of ext.jobs) {
      if (job.prompt - job.prefilled > 0 || job.decoded >= job.outTok) continue;
      sum += specFactor(state, job.req);
      n2++;
    }
    step = step / (n2 > 0 ? sum / n2 : specFactor(state, null));
  }
  return Math.max(0.01, step);
}

/**
 * Buildsys patch: decode speedup for one request. A Speculative Decoder
 * upstream tags the request with its measured speedup (which may be below 1
 * when drafting loses); otherwise the node's own speculativeDraft preset.
 */
function specFactor(state: NodeStateLike, req: ReqLike | null): number {
  if (req !== null && req.specSpeedup > 0) return req.specSpeedup;
  const draft = state.config.speculativeDraft ?? 'off';
  return Math.max(1, SPECULATIVE_FACTOR[draft] ?? 1);
}

function finishJob(ctx: BehaviourCtx, state: NodeStateLike, job: InfJob): void {
  // TTFT is queue wait + prompt-fetch + scheduler prefill, measured to the
  // first token - not the idealised prefillMs alone, which understates
  // latency exactly when the scheduler is busy (the case TTFT exists for).
  // The pre/post work is charged as service delay when the scheduler hands
  // the request back, so it is added here to sit on the right side of the
  // first and last token.
  const scheduled = job.firstTokenAt >= 0 ? job.firstTokenAt - job.queuedAt : ctx.now - job.queuedAt;
  const ttft = scheduled + job.preMs;
  const tpot = job.decodeSteps > 0 ? job.decodeSum / job.decodeSteps : 0;
  const total = Math.max(0, ctx.now - job.queuedAt) + job.preMs + job.postMs;
  const ext = infExt(state);
  ext.finishedN++;
  ext.ttftSum += ttft;
  ext.tpotSum += tpot;
  ext.totalSum += total;
  ctx.countCustom(state, 'finished', 1);
  ctx.countCustom(state, 'ttftMs', ttft);
  ctx.countCustom(state, 'tpotMs', tpot);
  ctx.countCustom(state, 'totalMs', total);
  ctx.serveWithin(state, job.req, infDrained);
}

function drainInfQueue(ctx: BehaviourCtx, state: NodeStateLike): void {
  const ext = infExt(state);
  while (state.syncPausedUntil <= ctx.now && ext.activeSeqs + rolloutCount(state) <= seqCap(ctx, state) && ext.head < ext.queue.length) {
    const next = ext.queue[ext.head];
    ext.queue[ext.head] = null;
    ext.head++;
    if (ext.head > 64 && ext.head * 2 >= ext.queue.length) {
      ext.queue.splice(0, ext.head);
      ext.head = 0;
    }
    if (!next) continue;
    if (!canAdmit(ctx, state, ext, next)) {
      ext.queue.splice(ext.head, 0, next);
      break;
    }
    startInf(ctx, state, next, infDrained);
  }
}

function inferenceWake(ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike): void {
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
}

const infDrained = (ctx: BehaviourCtx, state: NodeStateLike, req: ReqLike): void => {
  const ext = infExt(state);
  if (ext.busy > 0) ext.busy--;
  const seqs = ext.reservedSeqs.get(req) ?? 1;
  ext.reservedSeqs.delete(req);
  ext.outTok.delete(req);
  ext.activeSeqs = Math.max(0, ext.activeSeqs - seqs);
  const reserved = ext.reservedKv.get(req) ?? 0;
  ext.reservedKv.delete(req);
  ext.activeKv = Math.max(0, ext.activeKv - reserved);
  while (state.syncPausedUntil <= ctx.now && ext.activeSeqs + rolloutCount(state) <= seqCap(ctx, state) && ext.head < ext.queue.length) {
    const next = ext.queue[ext.head];
    ext.queue[ext.head] = null;
    ext.head++;
    if (ext.head > 64 && ext.head * 2 >= ext.queue.length) {
      ext.queue.splice(0, ext.head);
      ext.head = 0;
    }
    if (!next) continue;
    if (!canAdmit(ctx, state, ext, next)) {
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
    reservedKv: new WeakMap(),
    outTok: new WeakMap(),
    reservedSeqs: new WeakMap(),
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

  onAdmit(ctx, state, req): AdmitAction {
    const ext = infExt(state);
    if (!ext.outTok.has(req)) {
      let sampled = sampleOutTok(ctx, state);
      const g = rolloutCount(state);
      for (let i = 1; i < g; i++) sampled = Math.max(sampled, sampleOutTok(ctx, state));
      ext.outTok.set(req, sampled);
    }
    if (canAdmit(ctx, state, ext, req)) {
      startInf(ctx, state, req, infDrained);
      return 'handled';
    }
    if (ext.queue.length - ext.head >= ctx.effectiveQueueLimit(state)) return 'shed';
    ext.queue.push(req);
    ext.queuedAt.set(req, ctx.now);
    if (state.syncPausedUntil > ctx.now) ctx.wakeAfter(state, req, state.syncPausedUntil - ctx.now);
    return 'handled';
  },

  onWake(ctx, state, req) {
    const ext = infExt(state);
    if (ext.queuedAt.has(req) && !ext.jobs.some((job) => job.req === req)) {
      if (state.syncPausedUntil > ctx.now) {
        ctx.wakeAfter(state, req, state.syncPausedUntil - ctx.now);
        return;
      }
      drainInfQueue(ctx, state);
      return;
    }
    // existing scheduler wake continues below
    inferenceWake(ctx, state, req);
  },

  onServiceComplete(ctx, state, req) {
    const g = rolloutCount(state);
    if (g > 1 && state.out.length > 0) {
      for (let i = 0; i < g; i++) {
        for (const edge of state.out) ctx.emitDetached(state, edge, req.key, req);
      }
      return 'complete';
    }
    const fanout = Math.max(0, Math.floor(num(state.config.fanoutCount, 0)));
    if (fanout <= 0) return 'downstream';
    fanoutDetached(ctx, state, req, fanout);
    return 'complete';
  },

  onTick(ctx, state) {
    const ext = infExt(state);
    if (state.syncPausedUntil <= ctx.now) drainInfQueue(ctx, state);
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
    // Buildsys patch: the measured mean prompt (compressed prompts included)
    // decides cache eligibility, and hosted mode is repriced too - cache
    // read/write multipliers are a hosted-API price concept (§16.11).
    const prompt =
      starts > 0 ? inn / starts : Math.max(0, num(state.config.promptTokens, 1000)) + visualTokens(state);
    const hit = prefixHitShare(state, prompt);
    if (hit > 0) {
      // Cache multipliers reprice ONLY the input-token portion; media costs
      // above stay added (reassigning the whole cost would drop them).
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
    stats.policyVersion = state.rolloutVersion;
    stats.policyStaleness = Math.max(0, state.pendingRolloutVersion - state.rolloutVersion);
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
  // Buildsys patch: forwards to its downstream (default 'all') so a RAG
  // chain retriever -> reranker -> LLM runs end to end. It was
  // route 'none', leaving every node after it with zero calls.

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
  // Buildsys patch: forwards downstream like the retriever (was 'none').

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

  initState(): WeakSet<ReqLike> {
    return new WeakSet();
  },

  // Buildsys patch: escalation is per item against its own deadline, counted
  // from when it was queued. An item reviewed in time passes; one that would
  // overrun holds its reviewer only until the deadline; one already past it
  // escalates the moment a reviewer picks it up. Escalation used to be
  // all-or-nothing from config (reviewSec > escalateAfterSec) and ignored
  // the wait in the queue. Items still queued at their deadline escalate
  // when pulled, not at the deadline itself.
  onAdmit(ctx, state, req): AdmitAction {
    // Wired straight from a caller rather than pulled: no queue wait yet.
    reviewqueue.onPull?.(ctx, state, req, 0);
    return 'serve';
  },

  onPull(ctx, state, req, waitedMs) {
    const reviewMs = Math.max(0, num(state.config.reviewSec, 120)) * 1000;
    const escalateMs = Math.max(0, num(state.config.escalateAfterSec, 0)) * 1000;
    const escalated = state.ext as WeakSet<ReqLike>;
    let ms = reviewMs;
    escalated.delete(req);
    if (escalateMs > 0 && waitedMs + reviewMs > escalateMs) {
      escalated.add(req);
      ms = Math.max(0, escalateMs - waitedMs);
    }
    if (ms > 0) ctx.addServiceDelay(req, ms);
  },

  onServiceComplete(ctx, state, req) {
    const escalated = state.ext as WeakSet<ReqLike>;
    if (escalated.has(req)) {
      escalated.delete(req);
      ctx.countCustom(state, 'escalated', 1);
      ctx.reject(state, req, 'acquire-timeout');
      return 'complete';
    }
    ctx.countCustom(state, 'reviewed', 1);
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

/* ===================================================================== *
 * Wave 3: more inference-serving kinds
 * ===================================================================== */

/* ---- Continuous Batcher ------------------------------------------- *
 * Holds requests in a buffer and releases them as a group when the
 * buffer reaches maxBatchSize or maxWaitMs elapses since the first
 * waiting request. Released requests flow downstream in the same
 * admission tick so the serving scheduler can group them into one step.
 * ------------------------------------------------------------------ */

interface BatchExt {
  buffer: ReqLike[];
  arrivedAt: number[];
  /** The member the flush timer is armed on; null while the buffer is empty. */
  timerOwner: ReqLike | null;
  /** When the current batch flushes: first arrival + maxWaitMs. */
  deadlineAt: number;
  releasedSum: number;
  waitSum: number;
  batchCount: number;
}

function batchExt(state: NodeStateLike): BatchExt {
  return state.ext as BatchExt;
}

// Buildsys patch: buffered members hold a pool slot (holdPool) so a member
// whose caller gives up leaves the buffer through onPoolRelease. The flush
// timer is owned by one live member and moves to the next if it leaves:
// the engine never fires a wake for a resolved request, so a timed-out
// first member used to strand its partial batch until maxBatchSize filled.
// A wake from a batch that already left at maxBatchSize is ignored rather
// than flushing the next batch before its own maxWaitMs.
const batch: ComponentBehaviour = {
  kind: 'batch',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState(): BatchExt {
    return { buffer: [], arrivedAt: [], timerOwner: null, deadlineAt: 0, releasedSum: 0, waitSum: 0, batchCount: 0 };
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = batchExt(state);
    const maxBatch = Math.max(1, Math.floor(num(state.config.maxBatchSize, 16)));
    const qLimit = ctx.effectiveQueueLimit(state);
    if (qLimit > 0 && ext.buffer.length >= qLimit) return 'shed';
    if (!ctx.holdPool(state, req)) return 'handled';
    ext.buffer.push(req);
    ext.arrivedAt.push(ctx.now);
    if (ext.buffer.length >= maxBatch) {
      releaseBatch(ctx, state, ext);
      return 'handled';
    }
    if (ext.timerOwner === null) {
      const wait = Math.max(0, num(state.config.maxWaitMs, 50));
      ext.timerOwner = req;
      ext.deadlineAt = ctx.now + wait;
      ctx.wakeAfter(state, req, wait);
    }
    return 'handled';
  },

  onWake(ctx, state, req) {
    const ext = batchExt(state);
    if (req !== ext.timerOwner) return;
    releaseBatch(ctx, state, ext);
  },

  onPoolRelease(ctx, state, req) {
    const ext = batchExt(state);
    const i = ext.buffer.indexOf(req);
    if (i < 0) return;
    ext.buffer.splice(i, 1);
    ext.arrivedAt.splice(i, 1);
    if (ext.timerOwner !== req) return;
    const next = ext.buffer[0] ?? null;
    ext.timerOwner = next;
    if (next !== null) ctx.wakeAfter(state, next, Math.max(0, ext.deadlineAt - ctx.now));
  },

  onDiscard(ctx, state) {
    const ext = batchExt(state);
    const held = ext.buffer;
    ext.buffer = [];
    ext.arrivedAt = [];
    ext.timerOwner = null;
    for (const r of held) {
      ctx.releasePool(r);
      ctx.fail(r, 'no-route', 0);
    }
  },

  load(ctx, state) {
    const ext = batchExt(state);
    return ext.buffer.length / Math.max(1, ctx.effectiveQueueLimit(state));
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = batchExt(state);
    const started = Math.max(ext.batchCount, 0);
    stats.meanBatchSize = started > 0 ? ext.releasedSum / started : 0;
    stats.waitBeforeReleaseMs = ext.releasedSum > 0 ? ext.waitSum / ext.releasedSum : 0;
    stats.releasedRate = ctx.counterRate(state, 'released');
  },
};

function releaseBatch(
  ctx: BehaviourCtx,
  state: NodeStateLike,
  ext: BatchExt,
): void {
  const members = ext.buffer;
  const arrivals = ext.arrivedAt;
  ext.buffer = [];
  ext.arrivedAt = [];
  ext.timerOwner = null;
  if (members.length === 0) return;
  const formMs = Math.max(0, num(state.config.formMs, 1));
  ext.releasedSum += members.length;
  ext.batchCount += 1;
  ctx.countCustom(state, 'released', members.length);
  for (let i = 0; i < members.length; i++) {
    const r = members[i];
    ext.waitSum += Math.max(0, ctx.now - arrivals[i]);
    ctx.releasePool(r);
    // Buildsys patch: every member waits out the formation step, served
    // here without a slot. resumeAdmission's zero-service hop dropped the
    // delay, so formMs had no effect at all.
    if (formMs > 0) ctx.addServiceDelay(r, formMs);
    ctx.serveWithin(state, r, noDrain);
  }
}

/* ---- KV Cache Manager --------------------------------------------- *
 * Manages paged KV-cache blocks beside inference services. Owns the
 * memory budget, tracks hot/cold blocks, evicts on pressure (LRU),
 * and reports prefix-cache residency.
 * ------------------------------------------------------------------ */

interface KVCacheExt {
  /** Blocks held by requests still in flight. */
  activeBlocks: number;
  /** Blocks of finished requests kept resident as prefix cache until evicted. */
  cachedBlocks: number;
  /** Blocks each in-flight request took, returned when it resolves. */
  held: WeakMap<ReqLike, number>;
  totalBlocks: number;
  evictions: number;
  prefixHits: number;
  prefixLookups: number;
  prefixLastSeen: Map<number, number>;
}

function kvCacheExt(state: NodeStateLike): KVCacheExt {
  return state.ext as KVCacheExt;
}

function kvCacheMaxBlocks(state: NodeStateLike): number {
  // Buildsys patch: poolGiB / maxBlocks are one GPU's pool; a manager
  // tracking a fleet of N replicas tracks N pools. One 60 GiB pool used to
  // stand in for the whole fleet and shed requests the GPUs had room for.
  const pools = instancesOf(state);
  const explicit = Math.max(0, Math.floor(num(state.config.maxBlocks, 0)));
  if (explicit > 0) return explicit * pools;
  const poolGiB = Math.max(0, num(state.config.poolGiB, 60));
  const blockTok = Math.max(1, Math.floor(num(state.config.blockTokens, 16)));
  // Buildsys patch: bytes per token follow the selected model card (was
  // hardcoded to the 8B card).
  const bytesPerToken = kvBytesPerToken(cardOf(state));
  return Math.floor((poolGiB * (1024 ** 3)) / (blockTok * bytesPerToken)) * pools;
}

const kvcache: ComponentBehaviour = {
  kind: 'kvcache',
  // Buildsys patch: replicas are pools (see kvCacheMaxBlocks).
  scaleField: 'instances',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState(): KVCacheExt {
    return {
      activeBlocks: 0,
      cachedBlocks: 0,
      held: new WeakMap(),
      totalBlocks: 0,
      evictions: 0,
      prefixHits: 0,
      prefixLookups: 0,
      prefixLastSeen: new Map(),
    };
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = kvCacheExt(state);
    const blockTok = Math.max(1, Math.floor(num(state.config.blockTokens, 16)));
    const prompt = Math.max(0, req.promptTokens >= 0 ? req.promptTokens : num(state.config.promptTokens, 1000));
    const out = Math.max(0, num(state.config.outputTokens, 500));
    const blocksNeed = Math.ceil((prompt + out) / blockTok);
    const ttlMs = Math.max(0, num(state.config.prefixResidencyTtlSec, 300)) * 1000;
    const prevSeen = ext.prefixLastSeen.get(req.key);
    ext.prefixLookups += 1;
    if (prevSeen !== undefined && (ttlMs === 0 || ctx.now - prevSeen <= ttlMs)) {
      ext.prefixHits += 1;
    }
    ext.prefixLastSeen.set(req.key, ctx.now);
    // Buildsys patch: the pool is read live (editing poolGiB, blockTokens,
    // maxBlocks or the model resizes it; it froze at the first request), a
    // request's blocks return when it resolves and stay resident as prefix
    // cache, and eviction reclaims only those cached blocks. Blocks used to
    // be taken forever and "evicted" from nowhere, so the pool never
    // reflected in-flight load.
    ext.totalBlocks = kvCacheMaxBlocks(state);
    if (blocksNeed > ext.totalBlocks - ext.activeBlocks) {
      // Buildsys patch: wired beside the models (nothing downstream) the
      // manager is bookkeeping, not a gate. The models admit by their own KV
      // pools, so a full ledger is reported as overflow rather than failing
      // the fan-out it hangs off. Inline, it still sheds: that is the cliff.
      if (state.out.length === 0) {
        ctx.countCustom(state, 'overflow', 1);
        return 'passthru';
      }
      return 'shed';
    }
    const over = ext.activeBlocks + ext.cachedBlocks + blocksNeed - ext.totalBlocks;
    if (over > 0) {
      const evicted = Math.min(ext.cachedBlocks, over);
      ext.cachedBlocks -= evicted;
      ext.evictions += evicted;
      ctx.countCustom(state, 'evictions', evicted);
    }
    if (!ctx.holdPool(state, req)) return 'handled';
    ext.activeBlocks += blocksNeed;
    ext.held.set(req, blocksNeed);
    ctx.countCustom(state, 'blocksUsed', blocksNeed);
    return 'serve';
  },

  onPoolRelease(_ctx, state, req) {
    const ext = kvCacheExt(state);
    const blocks = ext.held.get(req) ?? 0;
    ext.held.delete(req);
    ext.activeBlocks = Math.max(0, ext.activeBlocks - blocks);
    ext.cachedBlocks += blocks;
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = kvCacheExt(state);
    // Cached blocks are reclaimable on demand, so they count as free here;
    // only blocks held by in-flight requests are used.
    const active = Math.min(ext.totalBlocks, ext.activeBlocks);
    stats.usedBlocks = active;
    stats.freeBlocks = Math.max(0, ext.totalBlocks - active);
    stats.cachedBlocks = Math.min(ext.cachedBlocks, stats.freeBlocks);
    stats.evictionsPerS = ctx.counterRate(state, 'evictions');
    stats.kvOverflowPerS = ctx.counterRate(state, 'overflow');
    stats.prefixHitRate =
      ext.prefixLookups > 0 ? ext.prefixHits / ext.prefixLookups : 0;
  },
};

/* ---- Speculative Decoder ------------------------------------------ *
 * Draft model proposes k tokens per step; target verifies them in one
 * forward pass. Accepted tokens skip a full target pass; rejected tokens
 * cause a rollback.
 * ------------------------------------------------------------------ */

const specdecode: ComponentBehaviour = {
  kind: 'specdecode',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const draftK = Math.max(1, Math.floor(num(state.config.draftTokensPerStep, 4)));
    const acc = clamp01(num(state.config.acceptanceRatePct, 75) / 100);
    const draftMs = Math.max(0, num(state.config.draftLatencyMs, 5));
    const targetMs = Math.max(0, num(state.config.targetLatencyMs, 20));
    const rollbackMs = Math.max(0, num(state.config.rollbackCostMs, 2));

    // Buildsys patch: standard speculative-decoding expectation (Leviathan
    // et al. 2023, eq. 1). Drafts are accepted in order until the first
    // rejection, so accepted drafts = α(1−α^k)/(1−α) and every step also
    // yields one target token: (1−α^(k+1))/(1−α) in total. The draft model
    // runs k sequential passes before the single target pass. This used to
    // be k·α + 1 tokens in max(draft, target) ms, which overstated speedup.
    const accepted = acc >= 1 ? draftK : (acc * (1 - acc ** draftK)) / (1 - acc);
    const rejected = draftK - accepted;
    const tokensPerStep = accepted + 1;
    const stepMs = draftK * draftMs + targetMs + rejected * rollbackMs;

    ctx.countCustom(state, 'accepted', accepted);
    ctx.countCustom(state, 'rejected', rejected);
    ctx.countCustom(state, 'tokensOut', tokensPerStep);
    ctx.countCustom(state, 'stepMs', stepMs);
    ctx.countCustom(state, 'steps', 1);

    // Buildsys patch: wired in front of a model, the draft-and-verify loop
    // runs inside that model's decode, so this node holds no slot and adds
    // no step of its own; it hands the speedup down and every Inference
    // Service below divides its decode step by it. It used to serve one
    // ~44 ms step here on 16 slots and leave the GPUs decoding at 1×, so it
    // only ever added latency and became the bottleneck before the fleet.
    // Standalone (nothing downstream) it still serves the one step.
    if (state.out.length > 0) {
      const speedup = stepMs > 0 ? (tokensPerStep * targetMs) / stepMs : 1;
      ctx.setSpecSpeedup(req, speedup);
      return 'passthru';
    }
    ctx.addServiceDelay(req, stepMs);
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const accepted = ctx.counterRate(state, 'accepted');
    const rejected = ctx.counterRate(state, 'rejected');
    const tokensOut = ctx.counterRate(state, 'tokensOut');
    const steps = ctx.counterRate(state, 'steps');
    const stepMsRate = ctx.counterRate(state, 'stepMs');
    stats.acceptedPerS = accepted;
    stats.rejectedPerS = rejected;
    stats.effectiveTokPerS = tokensOut;
    const targetMs = Math.max(1, num(state.config.targetLatencyMs, 20));
    const meanStepMs = steps > 0 ? stepMsRate / steps : 0;
    const meanTokPerStep = steps > 0 ? tokensOut / steps : 0;
    stats.speedupVsNoDraft =
      meanStepMs > 0 ? (meanTokPerStep * targetMs) / meanStepMs : 1;
  },
};

/* ---- Prompt Compressor -------------------------------------------- *
 * Compresses a long prompt into fewer tokens before inference, trading
 * a small compression cost for reduced prefill and KV pressure.
 * ------------------------------------------------------------------ */

const compress: ComponentBehaviour = {
  kind: 'compress',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const ratio = clamp01(num(state.config.compressionRatio, 0.5));
    const msPerTok = Math.max(0, num(state.config.compressMsPerTok, 0.005));
    const minTok = Math.max(0, Math.floor(num(state.config.minPromptTokens, 64)));
    const prompt = Math.max(0, req.promptTokens >= 0 ? req.promptTokens : num(state.config.promptTokens, 1000));
    // Never grows a prompt already shorter than the floor.
    const compressed = Math.min(prompt, Math.max(minTok, Math.floor(prompt * ratio)));
    const saved = Math.max(0, prompt - compressed);
    const costMs = prompt * msPerTok;
    if (costMs > 0) ctx.addServiceDelay(req, costMs);
    // Buildsys patch: downstream inference sees the compressed prompt
    // (it used to keep its own configured size, so compressing saved nothing).
    ctx.setPromptTokens(req, compressed);
    ctx.countCustom(state, 'tokensSaved', saved);
    ctx.countCustom(state, 'compressedCount', 1);
    ctx.countCustom(state, 'ratioSum', compressed / Math.max(1, prompt));
    // Buildsys patch: 'serve', not 'passthru' - a passthru hop never
    // consumes addServiceDelay, so the compress time was dropped.
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.tokensSavedRate = ctx.counterRate(state, 'tokensSaved');
    stats.compressedRate = ctx.counterRate(state, 'compressedCount');
    const n = ctx.counterRate(state, 'compressedCount');
    stats.meanCompressionRatio = n > 0 ? ctx.counterRate(state, 'ratioSum') / n : 1;
  },
};

/* ---- Model Router ------------------------------------------------- *
 * Routes each request to one downstream edge based on difficulty:
 * easy → small/cheap model, hard → large/expensive model.
 * ------------------------------------------------------------------ */

interface RouterExt {
  /** Requests classed hard; every other request is easy. */
  hard: WeakSet<ReqLike>;
  admittedAt: WeakMap<ReqLike, number>;
}

const modelrouter: ComponentBehaviour = {
  kind: 'modelrouter',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,
  route: () => 'one',
  initState(): RouterExt {
    return { hard: new WeakSet(), admittedAt: new WeakMap() };
  },

  // Buildsys patch: difficultyRoll sends easy requests down the first wired
  // edge and hard ones down the last; the chosen model owns the latency and
  // the router adds none. It used to add the easy/hard latency knobs at the
  // router and still route by edge weight, so the class never decided the
  // model. Weight mode routes by edge weights.
  pickEdge(ctx, state, req, out) {
    if (out.length === 0) return null;
    if (state.config.routeBy !== 'difficultyRoll') return ctx.pickWeightedOrLeastLoaded(out);
    return (state.ext as RouterExt).hard.has(req) ? out[out.length - 1] : out[0];
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = state.ext as RouterExt;
    const roll = ctx.roll();
    const easyPct = clamp01(num(state.config.easyThresholdPct, 60) / 100);
    // Held only to time the call through the chosen model.
    if (!ctx.holdPool(state, req)) return 'handled';
    ext.hard.delete(req);
    if (state.config.routeBy === 'difficultyRoll') {
      const easy = roll < easyPct;
      if (!easy) ext.hard.add(req);
      ctx.countCustom(state, easy ? 'easy' : 'hard', 1);
    }
    ext.admittedAt.set(req, ctx.now);
    ctx.countCustom(state, 'routed', 1);
    return 'serve';
  },

  onPoolRelease(ctx, state, req) {
    const ext = state.ext as RouterExt;
    ext.hard.delete(req);
    const at = ext.admittedAt.get(req);
    ext.admittedAt.delete(req);
    if (at === undefined) return;
    ctx.countCustom(state, 'routeMs', ctx.now - at);
    ctx.countCustom(state, 'routeDone', 1);
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.easyRate = ctx.counterRate(state, 'easy');
    stats.hardRate = ctx.counterRate(state, 'hard');
    const done = ctx.counterRate(state, 'routeDone');
    stats.meanRouteMs = done > 0 ? ctx.counterRate(state, 'routeMs') / done : 0;
  },
};

/* ===================================================================== *
 * Wave 3: RL environment kinds
 * ===================================================================== */

/* ---- RL Environment ------------------------------------------------- *
 * Receives an action, advances one simulated step, returns
 * (next observation, reward, done). One client key = one episode.
 * ------------------------------------------------------------------ */

interface EnvExt {
  episodes: Map<number, { steps: number; ret: number; done: boolean; len: number }>;
  returnsSum: number;
  stepsSum: number;
  epCount: number;
}

function runningEpisodes(episodes: Map<number, { done: boolean }>): number {
  let n = 0;
  for (const ep of episodes.values()) if (!ep.done) n += 1;
  return n;
}

function envExt(state: NodeStateLike): EnvExt {
  const e = state.ext as EnvExt | undefined;
  if (e) return e;
  const fresh: EnvExt = {
    episodes: new Map(),
    returnsSum: 0,
    stepsSum: 0,
    epCount: 0,
  };
  state.ext = fresh;
  return fresh;
}

const env: ComponentBehaviour = {
  kind: 'env',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const ext = envExt(state);
    const key = req.key;
    // Buildsys patch: a curriculum upstream sets the horizon. Each episode's
    // length is fixed at its start as ceil(maxEpisodeSteps × difficulty)
    // (assumption: horizon curriculum - easy tasks are short ones). Without
    // a curriculum the full maxEpisodeSteps applies, as before.
    const fullSteps = Math.max(1, Math.floor(num(state.config.maxEpisodeSteps, 500)));
    const horizon = () =>
      req.difficultyPct >= 0 ? Math.max(1, Math.ceil((fullSteps * Math.min(100, req.difficultyPct)) / 100)) : fullSteps;
    let ep = ext.episodes.get(key);
    if (!ep) {
      ep = { steps: 0, ret: 0, done: false, len: horizon() };
      ext.episodes.set(key, ep);
    }
    if (ep.done) {
      const reset = state.config.resetPolicy ?? 'auto';
      if (reset === 'reject') {
        ctx.reject(state, req, 'rejected');
        return 'handled';
      }
      // auto-reset: start a fresh episode
      ep = { steps: 0, ret: 0, done: false, len: horizon() };
      ext.episodes.set(key, ep);
    }
    const stepMs = Math.max(0, num(state.config.stepMs, 5));
    const maxSteps = ep.len;
    const sparse = state.config.rewardSparse === 'on';
    const mean = num(state.config.rewardMean, 1);
    const std = Math.max(0, num(state.config.rewardStd, 0.5));
    const roll = ctx.roll();
    const u2 = ctx.roll();
    let reward: number;
    if (sparse) {
      reward = ep.steps + 1 >= maxSteps ? (roll < 0.5 ? 1 : -1) : 0;
    } else {
      // Box-Muller for a normal draw from uniform rolls
      const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll))) * Math.cos(2 * Math.PI * u2);
      reward = mean + z * std;
    }
    ctx.addServiceDelay(req, stepMs);
    ep.steps += 1;
    ep.ret += reward;
    if (ep.steps >= maxSteps) {
      ep.done = true;
      ext.returnsSum += ep.ret;
      ext.stepsSum += ep.steps;
      ext.epCount += 1;
      ctx.countCustom(state, 'episodes', 1);
    }
    ctx.setStepResult(req, reward, ep.steps / maxSteps, ep.done);
    // Buildsys patch: 'serve' so stepMs is honoured (passthru dropped it).
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = envExt(state);
    stats.meanReturn = ext.epCount > 0 ? ext.returnsSum / ext.epCount : 0;
    stats.meanSteps = ext.epCount > 0 ? ext.stepsSum / ext.epCount : 0;
    stats.episodesRate = ctx.counterRate(state, 'episodes');
    // Buildsys patch: finished episodes stay in the map until their key
    // returns, so the map size overcounted; count only the running ones.
    stats.activeEpisodes = runningEpisodes(ext.episodes);
  },
};

/* ---- Agent / Policy ----------------------------------------------- *
 * Chooses an action (epsilon-greedy), calls the environment downstream,
 * and blocks while the step resolves. Accumulates episode return.
 * ------------------------------------------------------------------ */

const agent: ComponentBehaviour = {
  kind: 'agent',
  blocksOnDownstream: true,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const policyMs = Math.max(0, num(state.config.policyMs, 5));
    const exploration = clamp01(num(state.config.explorationPct, 10) / 100);
    const roll = ctx.roll();
    const exploratory = roll < exploration;
    ctx.addServiceDelay(req, policyMs);
    ctx.countCustom(state, exploratory ? 'exploratory' : 'greedy', 1);
    // Dispatch downstream; the env's result comes back through onServiceComplete.
    return 'serve';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    // The env's reward was booked by the env itself; here we just forward.
    // The return value to the caller is the reward from downstream.
    return 'downstream';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const expl = ctx.counterRate(state, 'exploratory');
    const total = expl + ctx.counterRate(state, 'greedy');
    stats.explorationRate = total > 0 ? expl / total : 0;
  },
};

/* ---- Reward Model ------------------------------------------------- *
 * Scores a (state, action) or preference pair into a scalar reward.
 * Always forwards the request (passthru), emitting a score side-metric.
 * ------------------------------------------------------------------ */

const rewardmodel: ComponentBehaviour = {
  kind: 'rewardmodel',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const scoreMs = Math.max(0, num(state.config.scoreMs, 2));
    const pair = state.config.pairMode ?? 'off';
    const bias = num(state.config.rewardBias, 0);
    const roll = ctx.roll();
    const u2 = ctx.roll();
    const roll2 = ctx.roll();
    const u2b = ctx.roll();
    const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll))) * Math.cos(2 * Math.PI * u2);
    let score = bias + z;
    if (pair === 'on') {
      // Score two candidates, keep the higher.
      const z2 = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll2))) * Math.cos(2 * Math.PI * u2b);
      score = Math.max(score, bias + z2);
    }
    if (scoreMs > 0) ctx.addServiceDelay(req, scoreMs);
    ctx.countCustom(state, 'scored', 1);
    ctx.countCustom(state, 'scoreSum', score);
    // Buildsys patch: stamp the score so a GRPO group barrier can see variance.
    ctx.setStepResult(req, score, 0, false);
    // Buildsys patch: 'serve' so scoreMs is honoured (passthru dropped it).
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const scored = ctx.counterRate(state, 'scored');
    stats.scoredPerS = scored;
    const n = scored > 0 ? scored : 1;
    stats.meanScore = ctx.counterRate(state, 'scoreSum') / n;
  },
};

/* ---- Replay Buffer ------------------------------------------------ *
 * Stores transitions (s, a, r, s', done) and serves them to a trainer
 * as random minibatches. Unlike the message queue, delivery is random
 * sampling, not FIFO.
 * ------------------------------------------------------------------ */

interface ReplayExt {
  /** Transitions stored; sampling reads them without removing any. */
  depth: number;
  /** Writes since the last minibatch was sampled. */
  sinceBatch: number;
  inSum: number;
  outSum: number;
  /** Minibatches sampled at admission, emitted when that write is acked. */
  pendingBatches: number;
  stragglerMax: number;
}

function replayExt(state: NodeStateLike): ReplayExt {
  const e = state.ext as ReplayExt | undefined;
  if (e) return e;
  const fresh: ReplayExt = { depth: 0, sinceBatch: 0, inSum: 0, outSum: 0, pendingBatches: 0, stragglerMax: 0 };
  state.ext = fresh;
  return fresh;
}

/** Ends a self-served request at this node; the behaviour owns no slots. */
const noDrain = (): void => {};

const replay: ComponentBehaviour = {
  kind: 'replay',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  // Buildsys patch: false, as for the transcoder - the write is booked by
  // the 'complete' path below, and detached minibatches must not count again.
  creditsJoinCompletion: false,

  // Buildsys patch: sample a random minibatch every sampleBatchSize buffered
  // transitions and emit a detached batch downstream via fanoutDetached.
  // The write itself is served here and acked: returning 'handled' without
  // resolving it failed every caller (measured 100% errors at 20 rps).
  onAdmit(ctx, state, req): AdmitAction {
    const ext = replayExt(state);
    // Buildsys patch: experience replay keeps transitions after sampling
    // (minibatches are drawn with replacement) and overwrites the oldest at
    // capacity. Sampling used to remove them, so depth hovered below one
    // batch and never reached capacity.
    const cap = Math.max(1, Math.floor(num(state.config.queueLimit, 100000)));
    ext.depth = Math.min(cap, ext.depth + 1);
    ext.sinceBatch += 1;
    ext.stragglerMax = Math.max(ext.stragglerMax, req.stragglerWaitMs);
    ext.inSum += 1;
    ctx.countCustom(state, 'in', 1);

    const batchSize = Math.max(1, Math.floor(num(state.config.sampleBatchSize, 32)));
    if (ext.sinceBatch >= batchSize && ext.depth >= batchSize) {
      ext.sinceBatch = 0;
      const sampleMs = Math.max(0, num(state.config.sampleMs, 1));
      if (sampleMs > 0) ctx.addServiceDelay(req, sampleMs);
      ext.outSum += batchSize;
      ctx.countCustom(state, 'out', batchSize);
      ctx.countCustom(state, 'sampled', batchSize);
      ext.pendingBatches = (ext.pendingBatches ?? 0) + 1;
    }
    ctx.serveWithin(state, req, noDrain);
    return 'handled';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    const ext = replayExt(state);
    if (ext.pendingBatches > 0) {
      ext.pendingBatches -= 1;
      // Buildsys patch: the minibatch carries the slowest group wait stored since the last sample.
      ctx.setStragglerWait(req, Math.max(req.stragglerWaitMs, ext.stragglerMax));
      ext.stragglerMax = 0;
      fanoutDetached(ctx, state, req, 1);
    }
    return 'complete';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = replayExt(state);
    stats.bufferedDepth = ext.depth;
    stats.inRate = ctx.counterRate(state, 'in');
    stats.outRate = ctx.counterRate(state, 'out');
    stats.sampledPerS = ctx.counterRate(state, 'sampled');
  },
};

/* ---- RL Trainer / PPO --------------------------------------------- *
 * Pulls minibatches from the replay buffer and runs one training step.
 * Modelled like Fine-tuning: a GPU job whose duration is tokens ÷ throughput.
 * ------------------------------------------------------------------ */

interface TrainerExt {
  jobs: number;
  costSum: number;
  inFlight: number;
  stepMsSum: number;
  stragglerSum: number;
  stragglerN: number;
}

function trainerExt(state: NodeStateLike): TrainerExt {
  const e = state.ext as TrainerExt | undefined;
  if (e) return e;
  const fresh: TrainerExt = { jobs: 0, costSum: 0, inFlight: 0, stepMsSum: 0, stragglerSum: 0, stragglerN: 0 };
  state.ext = fresh;
  return fresh;
}

/** Buildsys patch: step-time multipliers. Assumptions, labelled in the inspector. */
function trainerCostFactor(state: NodeStateLike): number {
  const algo = state.config.algorithm ?? 'grpo';
  let factor = algo === 'ppo' ? 1.25 : algo === 'dpo' ? 0.8 : 1;
  if (state.config.refModelKl !== false) factor += 0.3;
  return factor;
}

const rltrainer: ComponentBehaviour = {
  kind: 'rltrainer',
  blocksOnDownstream: true,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: true,
  buffersForConsumers: false,
  pump: 'sources',
  creditsJoinCompletion: true,

  initState(): TrainerExt {
    return { jobs: 0, costSum: 0, inFlight: 0, stepMsSum: 0, stragglerSum: 0, stragglerN: 0 };
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = trainerExt(state);
    ext.inFlight += 1;
    // Buildsys patch: colocated rollout and train share the GPUs, so a step
    // pauses rollout admission for the mapped step time.
    if (state.config.gpuMode === 'colocated') {
      ctx.pauseRollouts(state, Math.max(0, num(state.config.serviceMs, 0)) * trainerCostFactor(state));
    }
    void req;
    return 'serve';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    const ext = trainerExt(state);
    const batch = Math.max(1, Math.floor(num(state.config.batchSize ?? state.config.sampleBatchSize, 32)));
    const tokPerSample = Math.max(1, Math.floor(num(state.config.tokensPerSample, 512)));
    const epochs = Math.max(1, Math.floor(num(state.config.epochsPerBatch, 4)));
    const price = Math.max(0, num(state.config.pricePer1M, 0));

    const tokens = batch * tokPerSample * epochs;
    const cost = (tokens * price) / 1e6;

    ext.jobs += 1;
    ext.costSum += cost;
    ext.inFlight = Math.max(0, ext.inFlight - 1);
    ext.stepMsSum += Math.max(0, req.ownMs);
    if (req.stragglerWaitMs > 0) {
      ext.stragglerSum += req.stragglerWaitMs;
      ext.stragglerN += 1;
    }

    // Emit detached checkpoints: 1/frac per job
    const frac = Math.max(0.01, num(state.config.checkpointEveryFrac, 0.25));
    const checks = Math.max(1, Math.round(1 / frac));
    fanoutDetached(ctx, state, req, checks);

    const every = Math.max(1, Math.floor(num(state.config.syncEverySteps, 1)));
    if (ext.jobs % every === 0) ctx.beginWeightSync(state);

    ctx.countCustom(state, 'jobsDone', 1);
    ctx.countCustom(state, 'costUsd', cost);
    return 'complete';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = trainerExt(state);
    const jobsRate = ctx.counterRate(state, 'jobsDone');
    stats.jobsDonePerS = jobsRate;
    stats.costPerBatchUsd = jobsRate > 0 ? ctx.counterRate(state, 'costUsd') / jobsRate : 0;
    stats.inFlight = ext.inFlight;
    stats.stepTimeMs = ext.jobs > 0 ? ext.stepMsSum / ext.jobs : 0;
    stats.stragglerWaitMs = ext.stragglerN > 0 ? ext.stragglerSum / ext.stragglerN : 0;
    const stepMs = stats.stepTimeMs;
    const pause = state.syncPauseMsTotal;
    const denom = pause + stepMs * Math.max(1, ext.jobs);
    stats.weightSyncOverheadPct = denom > 0 && ext.jobs > 0 ? (pause / denom) * 100 : 0;
    stats.policyVersion = state.policyVersion;
    stats.policyStaleness = ctx.policyStalenessOf(state);
    const elapsed = Math.max(1, ctx.now);
    const bubble = state.config.syncMode === 'async' && state.config.gpuMode !== 'colocated' ? 0 : pause;
    stats.gpuIdleBubblePct = Math.min(100, (bubble / elapsed) * 100);
    const base = Math.max(0, num(state.config.serviceMs, 0));
    stats.refModelKlMs = state.config.refModelKl === false ? 0 : base * 0.3;
  },
};

/* ---- Multi-agent Environment -------------------------------------- *
 * Extends the single-agent env to nAgents acting in one shared env.
 * Each agent has its own key/episode; rewards are shared, competitive,
 * or independent.
 * ------------------------------------------------------------------ */

interface MEnvExt {
  episodes: Map<number, { steps: number; ret: number; done: boolean }>;
  returnsSum: number;
  stepsSum: number;
  epCount: number;
}

function menvExt(state: NodeStateLike): MEnvExt {
  const e = state.ext as MEnvExt | undefined;
  if (e) return e;
  const fresh: MEnvExt = {
    episodes: new Map(),
    returnsSum: 0,
    stepsSum: 0,
    epCount: 0,
  };
  state.ext = fresh;
  return fresh;
}

const menv: ComponentBehaviour = {
  kind: 'menv',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const ext = menvExt(state);
    const key = req.key;
    let ep = ext.episodes.get(key);
    if (!ep) {
      ep = { steps: 0, ret: 0, done: false };
      ext.episodes.set(key, ep);
    }
    if (ep.done) {
      const reset = state.config.resetPolicy ?? 'auto';
      if (reset === 'reject') {
        ctx.reject(state, req, 'rejected');
        return 'handled';
      }
      ep = { steps: 0, ret: 0, done: false };
      ext.episodes.set(key, ep);
    }
    const nAgents = Math.max(1, Math.floor(num(state.config.nAgents, 2)));
    const stepMs = Math.max(0, num(state.config.stepMs, 5));
    const maxSteps = Math.max(1, Math.floor(num(state.config.maxEpisodeSteps, 500)));
    const mode = state.config.rewardMode ?? 'shared';
    const stepOrder = state.config.stepOrder ?? 'simultaneous';
    const roll = ctx.roll();
    const u2 = ctx.roll();
    const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll))) * Math.cos(2 * Math.PI * u2);
    let reward = z; // standard normal base reward

    if (mode === 'competitive') {
      // Zero-sum: reward for this key, negated for others
      reward = z;
    } else if (mode === 'independent') {
      // Independent roll per agent (already have one roll)
      reward = z;
    }
    // shared: same reward for all agents

    const costMs = stepOrder === 'roundRobin' ? stepMs * nAgents : stepMs;
    if (costMs > 0) ctx.addServiceDelay(req, costMs);

    ep.steps += 1;
    ep.ret += reward;
    if (ep.steps >= maxSteps) {
      ep.done = true;
      ext.returnsSum += ep.ret;
      ext.stepsSum += ep.steps;
      ext.epCount += 1;
      ctx.countCustom(state, 'episodes', 1);
    }
    // Buildsys patch: return 'serve' so addServiceDelay(costMs) is honoured
    // by the engine instead of bypassed by passthru.
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = menvExt(state);
    // Buildsys patch: the episode map is keyed per client key, not per
    // agent, so its size grew with traffic and read as thousands of agents.
    stats.agentsActive = Math.max(1, Math.floor(num(state.config.nAgents, 2)));
    stats.activeEpisodes = runningEpisodes(ext.episodes);
    stats.meanReturn = ext.epCount > 0 ? ext.returnsSum / ext.epCount : 0;
    stats.jointEpisodesPerS = ctx.counterRate(state, 'episodes');
  },
};

/* ---- Vectorized Environment --------------------------------------- *
 * Runs nEnvs independent env copies in parallel; one admission tick
 * advances all of them (vectorized step).
 * ------------------------------------------------------------------ */

interface VEnvExt {
  envs: Map<number, { steps: number; ret: number; done: boolean }>;
  stepsSum: number;
  epCount: number;
}

function venvExt(state: NodeStateLike): VEnvExt {
  const e = state.ext as VEnvExt | undefined;
  if (e) return e;
  const fresh: VEnvExt = {
    envs: new Map(),
    stepsSum: 0,
    epCount: 0,
  };
  state.ext = fresh;
  return fresh;
}

const venv: ComponentBehaviour = {
  kind: 'venv',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const ext = venvExt(state);
    const nEnvs = Math.max(1, Math.floor(num(state.config.nEnvs, 8)));
    const stepMs = Math.max(0, num(state.config.stepMs, 5));
    const maxSteps = Math.max(1, Math.floor(num(state.config.maxEpisodeSteps, 500)));
    const batchStep = state.config.batchStep ?? 'on';

    if (batchStep === 'on') {
      // Step all nEnvs sub-envs in one tick
      let epDone = 0;
      for (let i = 0; i < nEnvs; i++) {
        const key = (req.key * 1000 + i) >>> 0; // derive sub-env key
        let ep = ext.envs.get(key);
        if (!ep) {
          ep = { steps: 0, ret: 0, done: false };
          ext.envs.set(key, ep);
        }
        if (ep.done) {
          ep = { steps: 0, ret: 0, done: false };
          ext.envs.set(key, ep);
        }
        const roll = ctx.roll();
        const u2 = ctx.roll();
        const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll))) * Math.cos(2 * Math.PI * u2);
        ep.steps += 1;
        ep.ret += z;
        ext.stepsSum += 1;
        if (ep.steps >= maxSteps) {
          ep.done = true;
          epDone += 1;
        }
      }
      ctx.countCustom(state, 'steps', nEnvs);
      if (stepMs > 0) ctx.addServiceDelay(req, stepMs);
    } else {
      // Single env step
      const key = req.key;
      let ep = ext.envs.get(key);
      if (!ep) {
        ep = { steps: 0, ret: 0, done: false };
        ext.envs.set(key, ep);
      }
      if (ep.done) {
        ep = { steps: 0, ret: 0, done: false };
        ext.envs.set(key, ep);
      }
      const roll = ctx.roll();
      const u2 = ctx.roll();
      const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, roll))) * Math.cos(2 * Math.PI * u2);
      ep.steps += 1;
      ep.ret += z;
      ext.stepsSum += 1;
      if (ep.steps >= maxSteps) {
        ep.done = true;
      }
      ctx.countCustom(state, 'steps', 1);
      if (stepMs > 0) ctx.addServiceDelay(req, stepMs);
    }
    // Buildsys patch: count admitted requests so throughputVsSingle is steps/req.
    ctx.countCustom(state, 'reqs', 1);
    // Buildsys patch: 'serve' so stepMs is honoured (passthru dropped it).
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const nEnvs = Math.max(1, Math.floor(num(state.config.nEnvs, 8)));
    const steps = ctx.counterRate(state, 'steps');
    const reqs = ctx.counterRate(state, 'reqs');
    stats.stepsPerS = steps;
    stats.throughputVsSingle = reqs > 0 ? steps / reqs : (state.config.batchStep === 'off' ? 1 : nEnvs);
  },
};

/* ---- Curriculum Scheduler ----------------------------------------- *
 * Ramps difficulty over episodes before the env/agent. Attaches
 * difficultyPct to the request context for downstream readers.
 * ------------------------------------------------------------------ */

function curriculumDifficulty(state: NodeStateLike): number {
  const start = clamp01(num(state.config.startDifficultyPct, 0) / 100) * 100;
  const end = clamp01(num(state.config.endDifficultyPct, 100) / 100) * 100;
  const totalEp = Math.max(1, Math.floor(num(state.config.curriculumEpisodes, 1000)));
  const seen = (state.ext as { epSeen: number } | undefined)?.epSeen ?? 0;
  return start + (end - start) * Math.min(1, seen / totalEp);
}

const curriculum: ComponentBehaviour = {
  kind: 'curriculum',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState(): { epSeen: number } {
    return { epSeen: 0 };
  },

  // Buildsys patch: progress counts finished episodes, reported back by the
  // environment downstream, and the difficulty rides on each request so the
  // environment applies it. It used to count every request (one env step)
  // as an episode and attach nothing, so no environment saw the ramp.
  onAdmit(ctx, state, req): AdmitAction {
    if (!ctx.holdPool(state, req)) return 'handled';
    const difficulty = curriculumDifficulty(state);
    ctx.setDifficulty(req, difficulty);
    ctx.countCustom(state, 'steps', 1);
    ctx.countCustom(state, 'difficultySum', difficulty);
    return 'passthru';
  },

  onPoolRelease(ctx, state, req) {
    if (!req.episodeEnded) return;
    (state.ext as { epSeen: number }).epSeen += 1;
    ctx.countCustom(state, 'episodes', 1);
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.currentDifficultyPct = curriculumDifficulty(state);
    stats.episodesScheduled = ctx.counterRate(state, 'episodes');
  },
};

/* ---- Self-Play Arena ---------------------------------------------- *
 * Pits an agent against a previous version of itself. Each match is an
 * episode; winner gets +1, loser -1, draw 0. Tracks ELO.
 * ------------------------------------------------------------------ */

interface SelfPlayExt {
  elo: number;
  matches: number;
  wins: number;
}

function selfplayExt(state: NodeStateLike): SelfPlayExt {
  const e = state.ext as SelfPlayExt | undefined;
  if (e) return e;
  const fresh: SelfPlayExt = {
    elo: num(state.config.eloStart, 1500),
    matches: 0,
    wins: 0,
  };
  state.ext = fresh;
  return fresh;
}

const selfplay: ComponentBehaviour = {
  kind: 'selfplay',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const ext = selfplayExt(state);
    const matchMs = Math.max(0, num(state.config.matchMs, 200));
    const winProb = clamp01(num(state.config.winProbPct, 50) / 100);
    const roll = ctx.roll();
    let outcome: 'win' | 'draw' | 'loss';
    if (roll < winProb) {
      outcome = 'win';
    } else if (roll < winProb + (1 - winProb) / 2) {
      outcome = 'draw';
    } else {
      outcome = 'loss';
    }
    const winReward = num(state.config.winReward, 1);
    const drawReward = num(state.config.drawReward, 0);
    let reward = 0;
    if (outcome === 'win') reward = winReward;
    else if (outcome === 'draw') reward = drawReward;
    else reward = -winReward;

    // ELO update (K=32, expected based on current vs start ELO)
    const myElo = ext.elo;
    const oppElo = num(state.config.eloStart, 1500);
    const expected = 1 / (1 + Math.pow(10, (oppElo - myElo) / 400));
    const actual = outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
    ext.elo = myElo + 32 * (actual - expected);
    ext.matches += 1;
    if (outcome === 'win') ext.wins += 1;

    if (matchMs > 0) ctx.addServiceDelay(req, matchMs);
    ctx.countCustom(state, 'matches', 1);
    ctx.countCustom(state, 'wins', outcome === 'win' ? 1 : 0);
    ctx.countCustom(state, 'eloSum', ext.elo);
    // Buildsys patch: 'serve' so matchMs is honoured (passthru dropped it).
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const ext = selfplayExt(state);
    stats.matchesPerS = ctx.counterRate(state, 'matches');
    const matches = ctx.counterRate(state, 'matches');
    const wins = ctx.counterRate(state, 'wins');
    stats.winRate = matches > 0 ? wins / matches : 0;
    stats.currentElo = ext.elo;
  },
};

/* ---- Reward Shaper ------------------------------------------------ *
 * Converts sparse terminal rewards into denser per-step shaped rewards
 * using potential-based shaping (preserves the optimal policy).
 * ------------------------------------------------------------------ */

interface ShaperExt {
  /** Last Φ seen per episode key; reset to 0 when an episode finishes. */
  lastProgress: Map<number, number>;
  visits: Map<number, number>;
}

const rewardshaper: ComponentBehaviour = {
  kind: 'rewardshaper',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState(): ShaperExt {
    return { lastProgress: new Map(), visits: new Map() };
  },

  // Buildsys patch: shapes the reward the environment upstream produced,
  // with Φ = episode progress (fraction of the horizon done), so
  // Φ(s') − Φ(s) is that step's real progress. It used to shape the
  // constant sparseReward with an invented 0.1 per-step delta. countBased
  // adds the count-based exploration bonus scale / √visits(key). Without an
  // environment upstream, raw is sparseReward and there is no progress.
  onAdmit(ctx, state, req): AdmitAction {
    const ext = state.ext as ShaperExt;
    const mode = state.config.shapingMode ?? 'potential';
    const scale = Math.max(0, num(state.config.potentialScale, 1));
    const stepPen = Math.max(0, num(state.config.stepPenalty, 0.01));
    const rawReward = Number.isNaN(req.stepReward) ? num(state.config.sparseReward, 1) : req.stepReward;
    let shaped = rawReward;
    if (mode === 'potential') {
      let delta = 0;
      if (req.stepProgress >= 0) {
        const prev = ext.lastProgress.get(req.key) ?? 0;
        // Progress falling back means a new episode began on this key.
        delta = req.stepProgress >= prev ? req.stepProgress - prev : req.stepProgress;
        ext.lastProgress.set(req.key, req.stepProgress >= 1 ? 0 : req.stepProgress);
      }
      shaped = rawReward + scale * delta - stepPen;
    } else if (mode === 'countBased') {
      const visits = (ext.visits.get(req.key) ?? 0) + 1;
      ext.visits.set(req.key, visits);
      shaped = rawReward + scale / Math.sqrt(visits) - stepPen;
    }
    // mode === 'off': shaped = rawReward
    ctx.countCustom(state, 'shaped', 1);
    ctx.countCustom(state, 'shapedSum', shaped);
    ctx.countCustom(state, 'rawSum', rawReward);
    return 'passthru';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const n = ctx.counterRate(state, 'shaped');
    const shapedSum = ctx.counterRate(state, 'shapedSum');
    const rawSum = ctx.counterRate(state, 'rawSum');
    stats.shapedPerS = n; // Buildsys patch: rate for the readout
    stats.shapedRewardMean = n > 0 ? shapedSum / n : 0;
    stats.sparseToShapedRatio = Math.abs(shapedSum) > 1e-9 ? rawSum / shapedSum : 0;
  },
};

/* ---- Document Chunker --------------------------------------------- *
 * Splits documents into overlapping chunks for offline ingestion.
 * Emits detached copies per chunk via fan-out.
 * ------------------------------------------------------------------ */

interface ChunkerExt {} // stateless

function chunkCount(state: NodeStateLike): number {
  const chunkSize = Math.max(1, Math.floor(num(state.config.chunkSize, 512)));
  const overlap = clamp01(num(state.config.overlapPct, 10) / 100);
  const maxFanout = Math.max(1, Math.floor(num(state.config.fanoutCount, 32)));
  const docTokens = Math.max(1, num(state.config.promptTokens, 1000));
  const effectiveStep = Math.max(1, Math.floor(chunkSize * (1 - overlap)));
  return Math.min(maxFanout, Math.ceil(docTokens / effectiveStep));
}

const chunker: ComponentBehaviour = {
  kind: 'chunker',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  // Buildsys patch: false - the document is booked by 'complete' below.
  creditsJoinCompletion: false,

  // Buildsys patch: the document is served and acked here, then its chunks
  // go downstream detached (ingestion acks the upload, embeds async).
  // Returning 'handled' without resolving failed every document.
  onAdmit(ctx, state, req): AdmitAction {
    const chunkSize = Math.max(1, Math.floor(num(state.config.chunkSize, 512)));
    const nChunks = chunkCount(state);
    ctx.countCustom(state, 'docs', 1);
    ctx.countCustom(state, 'chunks', nChunks);
    ctx.countCustom(state, 'chunkSizeSum', chunkSize * nChunks);
    ctx.serveWithin(state, req, noDrain);
    return 'handled';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    fanoutDetached(ctx, state, req, chunkCount(state));
    return 'complete';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const n = ctx.counterRate(state, 'chunks');
    const docs = ctx.counterRate(state, 'docs');
    // Buildsys patch: rates for the readout and the workspace top bar.
    stats.docsPerS = docs;
    stats.chunksPerS = n;
    stats.chunksPerDoc = docs > 0 ? n / docs : 0;
    stats.avgChunkSize = n > 0 ? ctx.counterRate(state, 'chunkSizeSum') / n : 0;
  },
};

/* ---- Query Decomposer --------------------------------------------- *
 * Splits complex queries into independent sub-queries for multi-hop RAG.
 * ------------------------------------------------------------------ */

function subQueryCount(state: NodeStateLike): number {
  const maxSub = Math.max(1, Math.floor(num(state.config.maxSubQueries, 3)));
  // Buildsys patch: the fallback was 100 tokens, which is one sub-query at
  // any maxSubQueries, so the cap never applied on a default node. 300 is an
  // assumption (three hops), matching the inspector default.
  const promptTokens = Math.max(1, num(state.config.promptTokens, 300));
  return Math.min(maxSub, Math.ceil(promptTokens / 100));
}

const decomposer: ComponentBehaviour = {
  kind: 'decomposer',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  // Buildsys patch: false - the query is booked by 'complete' below.
  creditsJoinCompletion: false,

  // Buildsys patch: the query is served here for decompositionLatencyMs and
  // completed; its sub-queries leave detached once it is decomposed.
  // Returning 'handled' without resolving failed every query.
  onAdmit(ctx, state, req): AdmitAction {
    const latency = Math.max(0, num(state.config.decompositionLatencyMs, 50));
    const nSub = subQueryCount(state);
    if (latency > 0) ctx.addServiceDelay(req, latency);
    ctx.countCustom(state, 'queries', 1);
    ctx.countCustom(state, 'subQueries', nSub);
    ctx.serveWithin(state, req, noDrain);
    return 'handled';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    fanoutDetached(ctx, state, req, subQueryCount(state));
    return 'complete';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const queries = ctx.counterRate(state, 'queries');
    // Buildsys patch: rates for the readout.
    stats.queriesPerS = queries;
    stats.subQueriesPerS = ctx.counterRate(state, 'subQueries');
    stats.subQueriesPerQuery = queries > 0 ? ctx.counterRate(state, 'subQueries') / queries : 0;
  },
};

/* ---- Citation Verifier -------------------------------------------- *
 * Checks if generated answers are grounded in retrieved citations.
 * ------------------------------------------------------------------ */

const citation: ComponentBehaviour = {
  kind: 'citation',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const latency = Math.max(0, num(state.config.verificationLatencyMs, 100));
    const threshold = clamp01(num(state.config.groundingThresholdPct, 70) / 100);
    const strict = state.config.strictMode === true;
    const roll = ctx.roll();
    const grounded = roll >= threshold;
    if (latency > 0) ctx.addServiceDelay(req, latency);
    ctx.countCustom(state, grounded ? 'grounded' : 'ungrounded', 1);
    if (strict && !grounded) {
      ctx.reject(state, req, 'rejected');
      return 'handled';
    }
    // Buildsys patch: 'serve' so verificationLatencyMs is honoured
    // (passthru dropped it).
    return 'serve';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const grounded = ctx.counterRate(state, 'grounded');
    const ungrounded = ctx.counterRate(state, 'ungrounded');
    const total = grounded + ungrounded;
    stats.checkedPerS = total; // Buildsys patch: rate for the readout
    stats.groundedRate = total > 0 ? grounded / total : 1;
    stats.ungroundedRate = total > 0 ? ungrounded / total : 0;
  },
};

/* ---- Intent Classifier -------------------------------------------- *
 * Classifies queries as retrieval / general / calculation.
 * ------------------------------------------------------------------ */

const intent: ComponentBehaviour = {
  kind: 'intent',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const latency = Math.max(0, num(state.config.classificationLatencyMs, 10));
    // Buildsys patch: the three shares are weights, normalised to their sum.
    // Calc used to be "whatever was left", so its own knob did nothing and
    // shares summing past 100 silently starved it.
    const retrieval = Math.max(0, num(state.config.retrievalSharePct, 60));
    const general = Math.max(0, num(state.config.generalSharePct, 30));
    const calc = Math.max(0, num(state.config.calcSharePct, 10));
    const total = retrieval + general + calc;
    const roll = ctx.roll() * total;
    let kind: 'retrieval' | 'general' | 'calc';
    if (total <= 0 || roll < retrieval) {
      kind = 'retrieval';
    } else if (roll < retrieval + general) {
      kind = 'general';
    } else {
      kind = 'calc';
    }
    if (latency > 0) ctx.addServiceDelay(req, latency);
    ctx.countCustom(state, kind, 1);
    // Buildsys patch: served here without a slot so the classify time is
    // honoured (a passthru hop dropped it) and capacity 1 never queues.
    ctx.serveWithin(state, req, noDrain);
    return 'handled';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.retrievalRate = ctx.counterRate(state, 'retrieval');
    stats.generalRate = ctx.counterRate(state, 'general');
    stats.calcRate = ctx.counterRate(state, 'calc');
  },
};

/* ---- Recency Filter ----------------------------------------------- *
 * Filters out retrieved chunks older than a TTL.
 * ------------------------------------------------------------------ */

interface DecayExt {
  lastSeen: Map<number, number>;
}

function decayExt(state: NodeStateLike): DecayExt {
  const e = state.ext as DecayExt | undefined;
  if (e) return e;
  const fresh: DecayExt = { lastSeen: new Map() };
  state.ext = fresh;
  return fresh;
}

const decay: ComponentBehaviour = {
  kind: 'decay',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  initState(): DecayExt {
    return { lastSeen: new Map() };
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = decayExt(state);
    const ttlMs = Math.max(0, num(state.config.ttlSec, 3600)) * 1000;
    const now = ctx.now;
    const last = ext.lastSeen.get(req.key);
    const stale = last !== undefined && ttlMs > 0 && now - last > ttlMs;
    ext.lastSeen.set(req.key, now);
    ctx.countCustom(state, stale ? 'stale' : 'fresh', 1);
    if (stale) {
      ctx.reject(state, req, 'rejected');
      return 'handled';
    }
    return 'passthru';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const fresh = ctx.counterRate(state, 'fresh');
    const stale = ctx.counterRate(state, 'stale');
    const total = fresh + stale;
    stats.checkedPerS = total; // Buildsys patch: rate for the readout
    stats.freshRate = total > 0 ? fresh / total : 1;
    stats.staleRate = total > 0 ? stale / total : 0;
  },
};

/* ---- Context Guard ------------------------------------------------- *
 * Ensures retrieved context + prompt fits context limit.
 * ------------------------------------------------------------------ */

const guard: ComponentBehaviour = {
  kind: 'guard',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const limit = Math.max(1, Math.floor(num(state.config.contextLimit, 4096)));
    const reserve = Math.max(0, Math.floor(num(state.config.reserveForOutput, 512)));
    const promptTokens = Math.max(0, num(state.config.promptTokens, 1000));
    const contextTokens = Math.max(0, num(state.config.outputTokens, 500));
    const available = limit - reserve - promptTokens;
    const fits = contextTokens <= available;
    ctx.countCustom(state, fits ? 'fits' : 'exceeds', 1);
    if (!fits && state.config.truncateOldest !== true) {
      ctx.reject(state, req, 'rejected');
      return 'handled';
    }
    return 'passthru';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    const fits = ctx.counterRate(state, 'fits');
    const exceeds = ctx.counterRate(state, 'exceeds');
    const total = fits + exceeds;
    stats.checkedPerS = total; // Buildsys patch: rate for the readout
    stats.contextFitRate = total > 0 ? fits / total : 1;
    stats.truncatedRate = total > 0 ? exceeds / total : 0;
  },
};

/* ---- RAG Tracer ---------------------------------------------------- *
 * Breaks down RAG latency into per-stage attribution.
 * ------------------------------------------------------------------ */

const ragtrace: ComponentBehaviour = {
  kind: 'ragtrace',
  blocksOnDownstream: false,
  servesRequests: false,
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  pump: 'none',
  creditsJoinCompletion: true,

  onAdmit(ctx, state, req): AdmitAction {
    const stages = [
      state.config.traceEmbedding !== false,
      state.config.traceRetrieve !== false,
      state.config.traceRerank !== false,
      state.config.traceGenerate !== false,
    ];
    const nStages = stages.filter(Boolean).length;
    const overhead = Math.max(0, num(state.config.overheadMsPerStage, 1));
    const totalMs = nStages * overhead;
    if (totalMs > 0) ctx.addServiceDelay(req, totalMs);
    ctx.countCustom(state, 'traced', 1);
    ctx.countCustom(state, 'stages', nStages);
    ctx.countCustom(state, 'overheadMs', totalMs);
    // Buildsys patch: served here without a slot so the trace overhead is
    // honoured (a passthru hop dropped it) and capacity 1 never queues.
    ctx.serveWithin(state, req, noDrain);
    return 'handled';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.tracedRate = ctx.counterRate(state, 'traced');
    const n = ctx.counterRate(state, 'traced');
    stats.avgStages = n > 0 ? ctx.counterRate(state, 'stages') / n : 0;
    stats.avgOverheadMs = n > 0 ? ctx.counterRate(state, 'overheadMs') / n : 0;
  },
};

/* ---- Sandbox pool ------------------------------------------------- *
 * Code / math verifier containers. A failed unit test is a verdict, not
 * a sandbox failure. Timeouts, OOM kills and a full container queue are.
 * ------------------------------------------------------------------ */

interface SandboxExt {
  busy: number;
  lastDone: number;
  outcome: WeakMap<ReqLike, 'ok' | 'timeout' | 'oom'>;
  passed: WeakMap<ReqLike, boolean>;
}

function sandboxExt(state: NodeStateLike): SandboxExt {
  const e = state.ext as SandboxExt | undefined;
  if (e) return e;
  const fresh: SandboxExt = { busy: 0, lastDone: -1e12, outcome: new WeakMap(), passed: new WeakMap() };
  state.ext = fresh;
  return fresh;
}

const sandbox: ComponentBehaviour = {
  kind: 'sandbox',
  blocksOnDownstream: false,
  servesRequests: true,
  instanceModel: 'slots',
  scaleField: 'instances',
  generatesLoad: false,
  pullsFromQueues: false,
  buffersForConsumers: false,
  // Buildsys patch: start the next waiting check when a container frees up.
  pump: 'own',
  creditsJoinCompletion: true,

  initState(): SandboxExt {
    return { busy: 0, lastDone: -1e12, outcome: new WeakMap(), passed: new WeakMap() };
  },

  onAdmit(ctx, state, req): AdmitAction {
    const ext = sandboxExt(state);
    const timeoutRoll = ctx.roll();
    const oomRoll = ctx.roll();
    const failRoll = ctx.roll();
    const z1 = ctx.roll();
    const z2 = ctx.roll();
    const mean = Math.max(1, num(state.config.execMeanMs, 800));
    const timeoutMs = Math.max(1, num(state.config.timeoutMs, 10000));
    const z = Math.sqrt(-2 * Math.log(Math.max(1e-9, z1))) * Math.cos(2 * Math.PI * z2);
    // Assumption: execution time is log-normal around execMeanMs, sigma 0.7.
    let exec = Math.max(1, mean * Math.exp(0.7 * z));
    const coldGap = Math.max(mean, num(state.config.coldStartMs, 150));
    if (ctx.now - ext.lastDone > coldGap) {
      exec += Math.max(0, num(state.config.coldStartMs, 150));
      ctx.countCustom(state, 'cold', 1);
    }
    let outcome: 'ok' | 'timeout' | 'oom' = 'ok';
    if (timeoutRoll < Math.max(0, num(state.config.timeoutRatePct, 2)) / 100 || exec >= timeoutMs) {
      outcome = 'timeout';
      exec = Math.min(exec, timeoutMs);
      ctx.countCustom(state, 'timeout', 1);
    } else if (oomRoll < Math.max(0, num(state.config.oomRatePct, 0.5)) / 100) {
      outcome = 'oom';
      ctx.countCustom(state, 'oom', 1);
    }
    const passed = failRoll >= Math.max(0, Math.min(100, num(state.config.testFailPct, 30))) / 100;
    ext.outcome.set(req, outcome);
    ext.passed.set(req, passed);
    ctx.addServiceDelay(req, exec);
    return 'serve';
  },

  onServiceComplete(ctx, state, req): CompleteAction {
    const ext = sandboxExt(state);
    ext.lastDone = ctx.now;
    const outcome = ext.outcome.get(req) ?? 'ok';
    if (outcome === 'timeout') {
      ctx.reject(state, req, 'timeout');
      return 'complete';
    }
    if (outcome === 'oom') {
      ctx.reject(state, req, 'error');
      return 'complete';
    }
    const passed = ext.passed.get(req) !== false;
    ctx.setStepResult(req, passed ? 1 : 0, 0, false);
    ctx.countCustom(state, 'verdict', 1);
    if (!passed) ctx.countCustom(state, 'testFail', 1);
    return 'downstream';
  },

  decorateStats(ctx, state, stats: NodeStats): void {
    stats.sandboxQueued = stats.queued;
    stats.coldStartsPerS = ctx.counterRate(state, 'cold');
    stats.timeoutsPerS = ctx.counterRate(state, 'timeout');
    stats.oomsPerS = ctx.counterRate(state, 'oom');
    const verdicts = ctx.counterRate(state, 'verdict');
    stats.testFailRate = verdicts > 0 ? ctx.counterRate(state, 'testFail') / verdicts : 0;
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
  batch,
  kvcache,
  specdecode,
  compress,
  modelrouter,
  env,
  agent,
  rewardmodel,
  replay,
  rltrainer,
  menv,
  venv,
  curriculum,
  selfplay,
  rewardshaper,
  chunker,
  decomposer,
  citation,
  intent,
  decay,
  guard,
  ragtrace,
  sandbox,
];

