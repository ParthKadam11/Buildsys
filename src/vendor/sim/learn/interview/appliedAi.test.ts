import { describe, expect, it } from 'vitest';
import { Engine } from '../../sim/engine';
import type { Topology } from '../../sim/types';
import { AI_COMPONENT_QUESTIONS } from './aiComponentLessons';
import { AI_QUESTIONS, PRODUCT_QUESTIONS } from './appliedAi';
import { doubleChargesAt } from './doubleCharges';
import { oldReadsAt } from './oldReads';
import { setDoubleChargeReader, setOldReadReader } from '../exampleTask';
import { QUESTIONS } from './questions';
import { acted, advanceSession, applyChange, asked, choose, designAt, enter, type Session } from './session';
import type { Question } from './types';

/* ------------------------------------------------------------------ *
 * Every lesson, played the way the browser plays it: the real session
 * functions (enter -> choose -> act -> advanceSession until the step
 * says its why), a fresh engine per step exactly as install() does
 * (designAt includes earlier steps' setups and acts), snapshots at
 * 100ms of sim time as the live view publishes them. What-ifs run too.
 * A lesson whose thresholds never tick - or whose phase machine can
 * never reach 'watch' - fails here, not in a user's face.
 * ------------------------------------------------------------------ */

const STEP_CAP_MS = 120_000;
const CHUNK_MS = 100;

// The host duties the browser adapter performs: the op-log readers follow
// whichever engine is currently playing the lesson.
let activeEngine: Engine | null = null;
setDoubleChargeReader((snap) => (activeEngine ? doubleChargesAt(activeEngine, snap.system.timeMs) : null));
setOldReadReader((snap) => (activeEngine ? oldReadsAt(activeEngine, snap.system.timeMs) : null));

function freshEngine(topology: Topology): Engine {
  const engine = new Engine(topology);
  engine.setEdgeOutcomes(true);
  engine.startOpLog();
  activeEngine = engine;
  return engine;
}

function playUntil(
  engine: Engine,
  session: Session,
  q: Question,
  stepIndex: number,
  topology: Topology,
  target: 'why' | 'asked',
): Session | null {
  const step = q.steps[stepIndex]!;
  let simMs = 0;
  while (simMs < STEP_CAP_MS) {
    engine.advance(CHUNK_MS);
    simMs += CHUNK_MS;
    session = advanceSession(session, step, topology, engine.snapshot());
    if (session.phase === target) return session;
  }
  return null;
}

function playQuestion(q: Question, seed: number): void {
  for (let i = 0; i < q.steps.length; i++) {
    const step = q.steps[i]!;
    // Opening a step installs designAt(q, i) on a fresh engine (runKey bump).
    let topology: Topology = { ...designAt(q, i), seed };
    let engine = freshEngine(topology);
    let session = enter(q, i);
    if (step.predict) session = choose(session, step.predict.answer);
    if (step.act) {
      const c = step.act.change;
      topology = applyChange(topology, c);
      if (c.kind === 'config') {
        const node = topology.nodes.find((n) => n.id === c.node);
        if (node) engine.updateNodeConfig(c.node, node.config);
      } else {
        // A build act reinstalls the whole design on a fresh engine.
        engine = freshEngine(topology);
      }
      session = acted(session);
    }
    const done = playUntil(engine, session, q, i, topology, 'why');
    expect(done, `${q.id}/${step.id} should reach why within ${STEP_CAP_MS}ms (stuck in ${session.phase})`).not.toBeNull();
    session = done!;
    if (step.whatIf) {
      const w = step.whatIf;
      session = asked(session);
      if (w.patch) {
        topology = applyChange(topology, { kind: 'config', node: w.node, patch: w.patch });
        const node = topology.nodes.find((n) => n.id === w.node);
        if (node) engine.updateNodeConfig(w.node, node.config);
      } else if (w.fault) {
        engine.injectFailure(w.node, w.fault, w.opts);
      }
      const askedDone = playUntil(engine, session, q, i, topology, 'asked');
      expect(askedDone, `${q.id}/${step.id} what-if should reach asked within ${STEP_CAP_MS}ms (stuck in ${session.phase})`).not.toBeNull();
    }
  }
}

describe('applied AI learning path', () => {
  it('has unique ids and at least one step each', () => {
    const all = [...AI_QUESTIONS, ...PRODUCT_QUESTIONS, ...AI_COMPONENT_QUESTIONS];
    const ids = all.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const q of all) {
      expect(q.steps.length, q.id).toBeGreaterThan(0);
      for (const s of q.steps) {
        if (s.predict) {
          expect(s.predict.answer, `${q.id}/${s.id} answer in range`).toBeGreaterThanOrEqual(0);
          expect(s.predict.answer, `${q.id}/${s.id} answer in range`).toBeLessThan(s.predict.choices.length);
        }
      }
    }
  });

  // The browser pins lessons to the workspace seed 42 (Workspace learnHost),
  // but 11 and 7 guard against threshold luck if that ever changes.
  for (const q of [...AI_QUESTIONS, ...PRODUCT_QUESTIONS, ...AI_COMPONENT_QUESTIONS]) {
    for (const seed of [11, 42, 7]) {
      it(`ticks every step: ${q.id} ${q.name} [seed ${seed}]`, () => {
        playQuestion(q, seed);
      }, 600_000);
    }
  }
});

describe('product exercises coverage', () => {
  it('collectively place every component kind in the library', () => {
    const used = new Set<string>();
    for (const q of PRODUCT_QUESTIONS) {
      for (const n of q.start().nodes) used.add(n.kind);
      const atLast = designAt(q, q.steps.length - 1);
      const lastAct = q.steps[q.steps.length - 1]?.act;
      const finalTopo = lastAct ? applyChange(atLast, lastAct.change) : atLast;
      for (const n of finalTopo.nodes) used.add(n.kind);
    }
    const ALL_KINDS = [
      'client', 'lb', 'service', 'cache', 'db', 'queue', 'worker', 'autoscaler', 'region',
      'cdn', 'ratelimiter', 'breaker', 'replica', 'shard', 'objectstore', 'searchindex',
      'timeseriesdb', 'graphdb', 'coldstorage', 'vectordb', 'streambroker', 'pubsub',
      'websocket', 'apigateway', 'sidecar', 'lambda', 'cron', 'bulkhead', 'retryqueue',
      'transcoder', 'edgecompute', 'writebehind', 'loadshedder', 'observability', 'evals',
      'guardrail', 'redactor', 'inference', 'embedding', 'retriever', 'reranker',
      'reviewqueue', 'finetune',
    ];
    expect(ALL_KINDS.filter((k) => !used.has(k))).toEqual([]);
  });
});

describe('foundations learning path', () => {
  for (const q of QUESTIONS.filter((x) => !x.id.startsWith('ai-'))) {
    it(`ticks every step: ${q.id} ${q.name} [seed 42]`, () => {
      playQuestion(q, 42);
    }, 600_000);
  }
});
