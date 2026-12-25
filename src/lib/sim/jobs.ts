import { randomUUID } from "node:crypto";
import type { WorkspaceDocument } from "../domain";
import { simulateArchitectureAsync, type SimResult, type SimulateOptions } from "./engine";

/**
 * Background simulation runs for the hosted API and the MCP server.
 *
 * A large run takes longer than a proxy or an MCP client waits for one
 * response (~93 s of compute for 1,000 req/s × 1,000 s), so it starts here,
 * returns an id at once, and is polled. Jobs live in this process's memory
 * only: a restart drops them, and a finished one is kept for JOB_TTL_MS.
 */

/** Offered requests above which callers run in the background instead of answering inline. */
export const SYNC_OFFERED_LIMIT = 200_000;

const JOB_TTL_MS = 15 * 60 * 1000;
const MAX_RUNNING = 4;

export type SimJob =
  | { id: string; status: "running"; progress: number; startedAt: number }
  | { id: string; status: "done"; progress: 1; startedAt: number; finishedAt: number; result: SimResult }
  | { id: string; status: "error"; progress: number; startedAt: number; finishedAt: number; error: string };

const jobs = new Map<string, SimJob>();

function sweep(now: number): void {
  for (const [id, job] of jobs) {
    if (job.status !== "running" && now - job.finishedAt > JOB_TTL_MS) jobs.delete(id);
  }
}

/** Start a run in the background. Throws when too many are already running. */
export function startSimulationJob(document: WorkspaceDocument, options: SimulateOptions): SimJob {
  const now = Date.now();
  sweep(now);
  const running = [...jobs.values()].filter((j) => j.status === "running").length;
  if (running >= MAX_RUNNING) {
    throw new Error(`${running} simulations are already running on this server. Try again when one finishes.`);
  }
  const id = randomUUID();
  const job: SimJob = { id, status: "running", progress: 0, startedAt: now };
  jobs.set(id, job);
  void simulateArchitectureAsync(document, options, (done) => {
    const current = jobs.get(id);
    if (current?.status === "running") current.progress = done;
  }).then(
    (result) => {
      jobs.set(id, { id, status: "done", progress: 1, startedAt: now, finishedAt: Date.now(), result });
    },
    (error: unknown) => {
      const progress = jobs.get(id)?.progress ?? 0;
      jobs.set(id, {
        id,
        status: "error",
        progress,
        startedAt: now,
        finishedAt: Date.now(),
        error: error instanceof Error ? error.message : "Simulation failed unexpectedly.",
      });
    },
  );
  return job;
}

export function getSimulationJob(id: string): SimJob | undefined {
  sweep(Date.now());
  return jobs.get(id);
}
