/**
 * Applied-AI measurement substrate.
 *
 * Pure functions only: no engine, no RNG, no config objects. Every later
 * applied-AI kind imports from here. Units are in the names.
 *
 * Sources (Dec 2026 plan §1):
 * - KV bytes/token: 2·L·KVH·HD·bytes - exact arithmetic from published
 *   Llama 3.1 8B/70B and Llama 2 7B shapes.
 * - GPU ceilings: NVIDIA published dense peaks (A100 2039 GB/s, 312 TF fp16;
 *   H100 3350 GB/s, 989.5 TF fp16, 1979 TF fp8).
 * - Speculative factors: NVIDIA TensorRT-LLM 70B fp8 1×H200 batch-1
 *   (51.14 tok/s; +1B 3.55×, +3B 3.16×, +8B 2.63×) - batch-1 measured.
 */

export type Precision = 'fp16' | 'fp8' | 'int4';
export type GpuTierId = 'a100' | 'h100';
export type ModelCardId = 'llama31-8b' | 'llama31-70b' | 'llama2-7b';

export interface ModelCard {
  id: ModelCardId;
  paramsB: number;
  layers: number;
  kvHeads: number;
  headDim: number;
}

export interface GpuTier {
  id: GpuTierId;
  bandwidthGBs: number;
  flopsByPrecision: Record<Precision, number>;
  gpuMemGiB: number;
}

/** Hugging Face / Meta published shapes. 405B KV row is ~2× this formula - not encoded. */
export const MODEL_CARDS: Record<ModelCardId, ModelCard> = {
  'llama31-8b': { id: 'llama31-8b', paramsB: 8, layers: 32, kvHeads: 8, headDim: 128 },
  'llama31-70b': { id: 'llama31-70b', paramsB: 70, layers: 80, kvHeads: 8, headDim: 128 },
  'llama2-7b': { id: 'llama2-7b', paramsB: 7, layers: 32, kvHeads: 32, headDim: 128 },
};

export const PRECISION_BYTES: Record<Precision, number> = {
  fp16: 2,
  fp8: 1,
  int4: 0.5,
};

/**
 * NVIDIA published dense ceilings. A100 has no FP8 tensor cores - its fp8
 * column is the INT8 peak (624 TF) as a stand-in. int4 has no published
 * dense Tensor Core peak, so it conservatively reuses the fp8 peak (decode
 * int4 gains come from halved weight bytes, not from a FLOPS claim).
 * gpuMemGiB 80 is the SXM HBM snapshot used by F17 fit checks.
 */
export const GPU_TIERS: Record<GpuTierId, GpuTier> = {
  a100: {
    id: 'a100',
    bandwidthGBs: 2039,
    flopsByPrecision: { fp16: 312e12, fp8: 624e12, int4: 624e12 },
    gpuMemGiB: 80,
  },
  h100: {
    id: 'h100',
    bandwidthGBs: 3350,
    flopsByPrecision: { fp16: 989.5e12, fp8: 1979e12, int4: 1979e12 },
    gpuMemGiB: 80,
  },
};

/** NVIDIA TensorRT-LLM 70B fp8 1×H200 batch-1 measured speedups. Hint: batch-1 gain. */
export const SPECULATIVE_FACTOR: Record<'off' | '1b' | '3b' | '8b', number> = {
  off: 1,
  '1b': 3.55,
  '3b': 3.16,
  '8b': 2.63,
};

const GIB = 1024 ** 3;

export function paramsOf(card: ModelCard): number {
  return card.paramsB * 1e9;
}

/** 2 × layers × kvHeads × headDim × kvElemBytes. Default kvElemBytes = 2 (fp16 KV). */
export function kvBytesPerToken(card: ModelCard, kvElemBytes = 2): number {
  return 2 * card.layers * card.kvHeads * card.headDim * kvElemBytes;
}

export function weightBytes(card: ModelCard, precision: Precision): number {
  return paramsOf(card) * PRECISION_BYTES[precision];
}

/**
 * Prefill: 2·N·S / (MFU·peakFLOPS). MFU default 0.4 is an assumption knob.
 * 8B / 4k / H100 fp16 / 0.4 ≈ 0.166 s.
 */
export function prefillSeconds(
  card: ModelCard,
  promptTokens: number,
  tier: GpuTier,
  precision: Precision,
  mfu: number,
): number {
  const peak = tier.flopsByPrecision[precision];
  const work = mfu * peak;
  if (work <= 0) return 0;
  return (2 * paramsOf(card) * promptTokens) / work;
}

/**
 * Step time: max(weight/BW, 2·N·tok_step/(MFU·FLOPS)) + kvRead/BW.
 * TPOT is this duration - never divided by batch. Batch enters tok_step.
 */
export function decodeStepSeconds(
  card: ModelCard,
  precision: Precision,
  tier: GpuTier,
  batchTokens: number,
  kvReadBytes: number,
  mfu = 0.4,
): number {
  const bw = tier.bandwidthGBs * 1e9;
  const peak = tier.flopsByPrecision[precision];
  const mem = weightBytes(card, precision) / bw;
  const compute = (2 * paramsOf(card) * batchTokens) / (mfu * peak);
  const kv = kvReadBytes / bw;
  return Math.max(mem, compute) + kv;
}

export function maxSequences(
  kvPoolBytes: number,
  bytesPerToken: number,
  contextTokens: number,
): number {
  const den = bytesPerToken * contextTokens;
  if (den <= 0) return 0;
  return Math.floor(kvPoolBytes / den);
}

export function gibToBytes(gib: number): number {
  return gib * GIB;
}

export function costUsd(
  inTok: number,
  outTok: number,
  inPricePer1M: number,
  outPricePer1M: number,
): number {
  return (inTok * inPricePer1M + outTok * outPricePer1M) / 1e6;
}

/** GPU $/1M tok = $/hr × 1e6 / (3600 × tok/s). $2/hr @ 2000 tok/s = $0.278. */
export function gpuCostPer1M(gpuHourUsd: number, sustainedTokS: number): number {
  if (sustainedTokS <= 0) return 0;
  return (gpuHourUsd * 1e6) / (3600 * sustainedTokS);
}
