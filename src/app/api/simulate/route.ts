import { NextResponse } from "next/server";
import { z } from "zod";
import { workspaceDocumentSchema } from "../../../lib/domain";
import { simulateArchitecture, type SimFault } from "../../../lib/sim/engine";

const faultSchema = z.object({
  nodeId: z.string().min(1),
  type: z.enum(["crash", "slow", "stall"]),
  fromSec: z.number().min(0),
  toSec: z.number().min(0),
});

const simulateRequestSchema = z.object({
  document: workspaceDocumentSchema,
  trafficRps: z.number().positive().max(100000),
  durationSec: z.number().positive().max(3600),
  seed: z.number().int().min(0).max(2147483647),
  timeoutMs: z.number().min(0).max(600000).optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  faults: z.array(faultSchema).max(50).optional(),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  const parsed = simulateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid simulation request.", details: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
      { status: 400 },
    );
  }

  const { document, trafficRps, durationSec, seed, timeoutMs, maxRetries, faults } = parsed.data;
  const nodeIds = new Set(document.nodes.map((n) => n.id));
  const validFaults = (faults ?? []).filter((f: SimFault) => nodeIds.has(f.nodeId) && f.toSec >= f.fromSec);
  if (validFaults.length !== (faults ?? []).length) {
    return NextResponse.json({ error: "Each fault must target a node in the document with toSec >= fromSec." }, { status: 400 });
  }

  try {
    const result = simulateArchitecture(document, {
      trafficRps,
      durationSec,
      seed,
      timeoutMs: timeoutMs ?? 0,
      maxRetries: maxRetries ?? 0,
      faults: validFaults,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Simulation failed unexpectedly.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
