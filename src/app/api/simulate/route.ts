import { NextResponse } from "next/server";
import { z } from "zod";
import { workspaceDocumentSchema } from "../../../lib/domain";
import { assertRunnable, estimatedOffered, simulateArchitecture, type SimFault } from "../../../lib/sim/engine";
import { getSimulationJob, startSimulationJob, SYNC_OFFERED_LIMIT } from "../../../lib/sim/jobs";

/* Inline runs stay small (see SYNC_OFFERED_LIMIT); this is headroom for platforms that honour it. */
export const maxDuration = 300;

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
  /** Run in the background and poll GET ?job=<id>. Large runs do this regardless. */
  background: z.boolean().optional(),
});

/**
 * POST runs a simulation. Up to SYNC_OFFERED_LIMIT offered requests it
 * answers with the result; above that (or with `background: true`) it
 * answers 202 with a job id, and GET /api/simulate?job=<id> reports progress
 * and, once done, the result. A long run used to hold the request for its
 * whole compute time and come back as a 504 from the proxy.
 */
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

  const { document, trafficRps, durationSec, seed, timeoutMs, maxRetries, faults, background } = parsed.data;
  const nodeIds = new Set(document.nodes.map((n) => n.id));
  const validFaults = (faults ?? []).filter((f: SimFault) => nodeIds.has(f.nodeId) && f.toSec >= f.fromSec);
  if (validFaults.length !== (faults ?? []).length) {
    return NextResponse.json({ error: "Each fault must target a node in the document with toSec >= fromSec." }, { status: 400 });
  }

  const options = { trafficRps, durationSec, seed, timeoutMs: timeoutMs ?? 0, maxRetries: maxRetries ?? 0, faults: validFaults };
  try {
    assertRunnable(document, trafficRps, durationSec);
    if (background || estimatedOffered(options) > SYNC_OFFERED_LIMIT) {
      const job = startSimulationJob(document, options);
      return NextResponse.json({ jobId: job.id, status: job.status, progress: job.progress }, { status: 202 });
    }
    return NextResponse.json(simulateArchitecture(document, options));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Simulation failed unexpectedly.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("job");
  if (!id) return NextResponse.json({ error: "Pass ?job=<id> from a background simulation." }, { status: 400 });
  const job = getSimulationJob(id);
  if (!job) {
    return NextResponse.json({ error: "Simulation not found or expired (finished runs are kept 15 minutes). Run it again." }, { status: 404 });
  }
  if (job.status === "done") return NextResponse.json({ jobId: job.id, status: job.status, progress: 1, result: job.result });
  if (job.status === "error") return NextResponse.json({ jobId: job.id, status: job.status, progress: job.progress, error: job.error });
  return NextResponse.json({ jobId: job.id, status: job.status, progress: job.progress }, { status: 202 });
}
