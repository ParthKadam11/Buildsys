import { describe, expect, it } from "vitest";
import {
  GPU_TIERS,
  MODEL_CARDS,
  decodeStepSeconds,
  gibToBytes,
  gpuCostPer1M,
  kvBytesPerToken,
  maxSequences,
  prefillSeconds,
} from "../../vendor/breakscale/sim/ai-math";

describe("ai-math substrate", () => {
  it("kv bytes/token match the GQA/MHA formula exactly", () => {
    expect(kvBytesPerToken(MODEL_CARDS["llama31-8b"])).toBe(131_072);
    expect(kvBytesPerToken(MODEL_CARDS["llama31-70b"])).toBe(327_680);
    expect(kvBytesPerToken(MODEL_CARDS["llama2-7b"])).toBe(524_288);
  });

  it("maxSequences @60 GiB 8B is 120 / 15 / 3 for 4k / 32k / 128k", () => {
    const pool = gibToBytes(60);
    const kv = kvBytesPerToken(MODEL_CARDS["llama31-8b"]);
    expect(maxSequences(pool, kv, 4096)).toBe(120);
    expect(maxSequences(pool, kv, 32768)).toBe(15);
    expect(maxSequences(pool, kv, 131072)).toBe(3);
  });

  it("prefill 8B 4k H100 fp16 MFU 0.4 is 0.166s ±5%", () => {
    const s = prefillSeconds(
      MODEL_CARDS["llama31-8b"],
      4096,
      GPU_TIERS.h100,
      "fp16",
      0.4,
    );
    expect(s).toBeGreaterThan(0.166 * 0.95);
    expect(s).toBeLessThan(0.166 * 1.05);
  });

  it("decode step batch-1 8B fp16 H100 is 4.78ms ±10%", () => {
    const s = decodeStepSeconds(
      MODEL_CARDS["llama31-8b"],
      "fp16",
      GPU_TIERS.h100,
      1,
      0,
      0.4,
    );
    expect(s * 1000).toBeGreaterThan(4.78 * 0.9);
    expect(s * 1000).toBeLessThan(4.78 * 1.1);
  });

  it("gpuCostPer1M $2 @ 2000 tok/s is $0.278 ±1%", () => {
    const c = gpuCostPer1M(2, 2000);
    expect(c).toBeGreaterThan(0.278 * 0.99);
    expect(c).toBeLessThan(0.278 * 1.01);
  });
});
