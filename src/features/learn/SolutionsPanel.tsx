"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Circle, Play, Trash2 } from "lucide-react";
import { useLiveFeed } from "../canvas/liveFeed";
import { Button, SurfaceLabel } from "../../components/ui/primitives";
import { buildSolutions, holdSteady, type LiveRunStatus, type SolutionsModel } from "./solutionSteps";

/** How often the live snapshot is re-read; faster makes the steps flicker. */
const SAMPLE_MS = 1000;

export interface SolutionsPanelProps {
  status: LiveRunStatus;
  onPlay: () => void;
  onHeal: () => void;
  onSelect: (nodeId: string) => void;
  onDeleteWire: (fromId: string, toId: string) => void;
}

export function SolutionsPanel({ status, onPlay, onHeal, onSelect, onDeleteWire }: SolutionsPanelProps) {
  const { topology, snapshot } = useLiveFeed();
  const latest = useRef(snapshot);
  useEffect(() => {
    latest.current = snapshot;
  });
  const [sampled, setSampled] = useState(snapshot);
  useEffect(() => {
    const id = window.setInterval(() => setSampled(latest.current), SAMPLE_MS);
    return () => window.clearInterval(id);
  }, []);

  const fresh = useMemo(() => buildSolutions(topology, sampled, status), [topology, sampled, status]);
  const [held, setHeld] = useState<{ fresh: SolutionsModel; topology: typeof topology; model: SolutionsModel }>(() => ({ fresh, topology, model: fresh }));
  let model = held.model;
  if (held.fresh !== fresh) {
    model = holdSteady(held.topology === topology ? held.model : null, fresh);
    setHeld({ fresh, topology, model });
  }
  const nameOf = (id: string) => topology.nodes.find((n) => n.id === id)?.label ?? "component";
  const actionable = model.fixes.some((f) => f.steps.length > 0 && !f.onPurpose && !f.key.startsWith("setup:"));

  return (
    <div className="sol-panel">
      <section className="sol-checklist" aria-label="Flow checklist">
        <SurfaceLabel>Flow checklist</SurfaceLabel>
        <ol>
          {model.checklist.map((item) => (
            <li key={item.id} data-done={item.done || undefined}>
              {item.done ? <CheckCircle2 size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
              <span>{item.label}</span>
              <span className="sr-only">{item.done ? ", done" : ", to do"}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="sol-fixes" aria-label="Steps to complete the flow" aria-live="polite">
        {model.complete ? (
          <div className="sol-complete">
            <CheckCircle2 size={18} aria-hidden="true" />
            <p>Flow complete. Traffic is moving and every component is green.</p>
          </div>
        ) : model.fixes.length === 0 ? (
          <p className="sol-waiting">Reading the live run…</p>
        ) : null}
        {model.fixes.map((fix) => (
          <article key={fix.key} className="sol-fix" data-on-purpose={fix.onPurpose || undefined}>
            <h3>{fix.title}</h3>
            <p>{[fix.reason, ...fix.findings].filter(Boolean).join(" ")}</p>
            {fix.steps.length > 0 ? (
              <ol className="sol-steps">
                {fix.steps.map((step) => (
                  <li key={step.text}>
                    <span>{step.text}</span>
                    {step.detail ? <span className="sol-step-detail">{step.detail}</span> : null}
                  </li>
                ))}
              </ol>
            ) : null}
            {fix.canPlay || fix.canHeal || fix.targetId ? (
              <div className="sol-actions">
                {fix.canPlay ? (
                  <Button variant="primary" data-sound="play" onClick={onPlay}>
                    <Play size={16} aria-hidden="true" /> {status === "paused" ? "Resume" : "Play live simulation"}
                  </Button>
                ) : null}
                {fix.canHeal ? <Button variant="primary" onClick={onHeal}>Heal faults</Button> : null}
                {fix.wire ? (
                  <Button variant="danger" onClick={() => onDeleteWire(fix.wire!.fromId, fix.wire!.toId)}>
                    <Trash2 size={16} aria-hidden="true" /> Delete this wire
                  </Button>
                ) : null}
                {fix.targetId ? (
                  <Button variant="secondary" onClick={() => onSelect(fix.targetId!)}>Select {nameOf(fix.targetId)}</Button>
                ) : null}
              </div>
            ) : null}
          </article>
        ))}
        {actionable ? <p className="sol-note">After each change, give traffic a few seconds to settle. This list updates by itself.</p> : null}
      </section>
    </div>
  );
}
