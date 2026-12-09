import { describe, expect, it } from "vitest";
import { GET } from "../../app/api/health/route";
import { POST } from "../../app/api/simulate/route";
import { createExampleArchitecture } from "../example";

function request(body: unknown) {
  return new Request("http://localhost/api/simulate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("simulation API", () => {
  it("reports health", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean };
    expect(json.ok).toBe(true);
  });

  it("runs a simulation for a valid document", async () => {
    const res = await POST(request({
      document: createExampleArchitecture(),
      trafficRps: 50,
      durationSec: 5,
      seed: 42,
    }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { summary: { completed: number; successRate: number }; nodes: unknown[] };
    expect(json.summary.completed).toBeGreaterThan(0);
    expect(json.summary.successRate).toBeGreaterThanOrEqual(0);
    expect(json.nodes).toHaveLength(8);
  });

  it("rejects invalid documents and oversized runs", async () => {
    const bad = await POST(request({ document: { version: 99 }, trafficRps: 10, durationSec: 5, seed: 1 }));
    expect(bad.status).toBe(400);

    const huge = await POST(request({
      document: createExampleArchitecture(),
      trafficRps: 100000,
      durationSec: 3600,
      seed: 1,
    }));
    expect(huge.status).toBe(400);
  });

  it("rejects faults targeting unknown nodes", async () => {
    const res = await POST(request({
      document: createExampleArchitecture(),
      trafficRps: 10,
      durationSec: 5,
      seed: 1,
      faults: [{ nodeId: "nope", type: "crash", fromSec: 0, toSec: 2 }],
    }));
    expect(res.status).toBe(400);
  });
});
