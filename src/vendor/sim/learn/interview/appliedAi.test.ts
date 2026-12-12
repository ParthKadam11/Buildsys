import { describe, expect, it } from 'vitest';
import { Engine } from '../../sim/engine';
import type { Topology } from '../../sim/types';
import { probeValue } from '../exampleTask';
import { AI_QUESTIONS } from './appliedAi';
import type { LearnStep } from './types';

/* ------------------------------------------------------------------ *
 * Every applied-AI lesson, played headlessly: apply the step's setup and
 * act change exactly as the session does, then advance the engine until
 * the step's watch stages hold (each for its holdMs of simulated time).
 * A lesson whose thresholds never tick fails here, not in a user's face.
 * ------------------------------------------------------------------ */

const STEP_CAP_MS = 120_000;
const CHUNK_MS = 100;

function applyAct(topology: Topology, engine: Engine, step: LearnStep): Topology {
  const act = step.act;
  if (!act) return topology;
  if (act.change.kind === 'config') {
    const nodeId = act.change.node;
    const target = topology.nodes.find((n) => n.id === nodeId);
    if (!target) return topology;
    target.config = { ...target.config, ...act.change.patch };
    engine.updateNodeConfig(nodeId, target.config);
    return topology;
  }
  const next = act.change.build(topology);
  engine.setTopology(next);
  return next;
}

function playStep(topology: Topology, engine: Engine, step: LearnStep): boolean {
  let stage = 0;
  let heldFor = 0;
  let simMs = 0;
  while (simMs < STEP_CAP_MS) {
    engine.advance(CHUNK_MS);
    simMs += CHUNK_MS;
    const snap = engine.snapshot();
    const current = step.watch[stage];
    if (!current) return true;
    const holds = current.when.every((c) => {
      const v = probeValue(c.probe, topology, snap);
      if (v === null) return false;
      if (c.atLeast !== undefined && v < c.atLeast) return false;
      if (c.below !== undefined && v >= c.below) return false;
      return true;
    });
    if (holds) {
      heldFor += CHUNK_MS;
      if (heldFor >= (current.holdMs ?? 0)) {
        stage += 1;
        heldFor = 0;
        if (stage >= step.watch.length) return true;
      }
    } else {
      heldFor = 0;
    }
  }
  return false;
}

describe('applied AI learning path', () => {
  it('has unique ids and at least one step each', () => {
    const ids = AI_QUESTIONS.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of AI_QUESTIONS) {
      expect(q.steps.length, q.id).toBeGreaterThan(0);
      for (const s of q.steps) {
        if (s.predict) {
          expect(s.predict.answer, `${q.id}/${s.id} answer in range`).toBeGreaterThanOrEqual(0);
          expect(s.predict.answer, `${q.id}/${s.id} answer in range`).toBeLessThan(s.predict.choices.length);
        }
      }
    }
  });

  for (const q of AI_QUESTIONS) {
    it(`ticks every step: ${q.id} ${q.name}`, () => {
      let topology = q.start();
      const engine = new Engine(topology);
      engine.setEdgeOutcomes(true);
      for (const step of q.steps) {
        if (step.setup) {
          topology = step.setup(topology);
          engine.setTopology(topology);
        }
        topology = applyAct(topology, engine, step);
        const passed = playStep(topology, engine, step);
        expect(passed, `${q.id}/${step.id} watch stages should tick within ${STEP_CAP_MS}ms`).toBe(true);
      }
    }, 180_000);
  }
});
