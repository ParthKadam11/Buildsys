"use client";

/**
 * "Find the problem" in the canvas topbar: one press reads the latest
 * live snapshot through the vendored bottleneck judge (`findBottleneck`)
 * and says which part is holding the system back, in a sentence. The
 * answer card drops from the topbar (clear of the inspector), and the
 * canvas rings the named part via SimAdapter's spotlight.
 *
 * Read once per press, not live: a sentence whose numbers changed ten
 * times a second could not be read, and pressing again after a fix is
 * how to check. The UI is first-party (design-system tokens); only the
 * verdict backend is vendored.
 */

import { useEffect, useRef, useState } from "react";
import { ScanSearch, X } from "lucide-react";
import { useLiveFeed } from "../canvas/liveFeed";
import { diagnoseDangerNodes, type DangerDiagnosis } from "./diagnose";
import { findBottleneck, type Verdict } from "../../vendor/sim/learn/bottleneck";
import { currentFinding, type Finding } from "../../vendor/sim/learn/finding";
import type { Topology } from "../../vendor/sim/sim/types";
import { IconButton } from "../../components/ui/primitives";

export interface FindProblemProps {
  finding: Finding | null;
  onFindingChange: (finding: Finding | null) => void;
  /** Select the named part, which opens the inspector on it. */
  onSelect: (nodeId: string) => void;
  /** Heal every active fault in one press (the fix for fault diagnoses). */
  onHeal?: () => void;
  /** Lessons own the canvas narrative while active; the control steps aside. */
  suppressed?: boolean;
}

function nameOf(topology: Topology, id: string): string {
  return topology.nodes.find((n) => n.id === id)?.label ?? "it";
}

function headline(v: Verdict, topology: Topology): string {
  switch (v.kind) {
    case "problem":
      return `${nameOf(topology, v.nodeId)} is holding things back`;
    case "on-purpose":
      return "Working as designed";
    case "healthy":
      return "Running fine";
    case "idle":
      return "No traffic yet";
  }
}

/** The verdict without the part's name repeated in front of the sentence. */
function withoutName(v: Verdict, topology: Topology): string {
  if (v.kind !== "problem") return v.text;
  const prefix = `${nameOf(topology, v.nodeId)}: `;
  if (!v.text.startsWith(prefix)) return v.text;
  const rest = v.text.slice(prefix.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Split after a full stop and a space, so "1.5 a second" stays whole. */
function sentences(text: string): string[] {
  return text.split(/(?<=\.)\s+/).filter((s) => s.length > 0);
}

export function FindProblem({ finding, onFindingChange, onSelect, onHeal, suppressed = false }: FindProblemProps) {
  const { topology, snapshot } = useLiveFeed();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  /** Danger diagnosis from the last press (defined problem + fix), if any. */
  const [diagnosis, setDiagnosis] = useState<{ d: DangerDiagnosis; atMs: number } | null>(null);

  const current = currentFinding(finding, topology, snapshot);
  // A diagnosis stands only while its condition still stands: heal the
  // fault and the card clears itself instead of reporting yesterday.
  const liveDiagnosis =
    diagnosis !== null && snapshot !== null && snapshot.system.timeMs >= diagnosis.atMs
      ? (diagnoseDangerNodes(topology, snapshot).find((x) => x.key === diagnosis.d.key) ?? null)
      : null;
  const diagVisible = liveDiagnosis !== null;
  const open = current !== null || diagVisible;

  const close = () => {
    const active = document.activeElement;
    if (active && answerRef.current?.contains(active)) triggerRef.current?.focus();
    setDiagnosis(null);
    onFindingChange(null);
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });

  // Escape, or a press on the bare canvas, puts the answer away.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest(".cv-surface")) return;
      if (t.closest("button, input, select, textarea, a, [data-chrome]")) return;
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]);

  if (suppressed) return null;

  const find = () => {
    if (!snapshot) return;
    const verdict = findBottleneck(topology, snapshot);
    // A red card always wins: name its defined problem and the fix,
    // instead of a generic bottleneck sentence that may point elsewhere.
    const bottleneckId = verdict.kind === "problem" || verdict.kind === "on-purpose" ? verdict.nodeId : null;
    const [top] = diagnoseDangerNodes(topology, snapshot, { bottleneckId });
    if (top) {
      setDiagnosis({ d: top, atMs: snapshot.system.timeMs });
      onFindingChange(null);
      return;
    }
    setDiagnosis(null);
    onFindingChange({ verdict, atMs: snapshot.system.timeMs });
  };

  const v = current?.verdict ?? null;
  const target = v && v.kind !== "idle" ? v.nodeId : null;
  const [lead, ...rest] = v ? sentences(withoutName(v, topology)) : [];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="ui-button ui-button--ghost fp-trigger"
        aria-label="Find the problem"
        title="Find what is holding the system back"
        onClick={find}
        disabled={!snapshot}
      >
        <ScanSearch size={16} strokeWidth={2} aria-hidden="true" />
        <span className="fp-trigger-label">Find the problem</span>
      </button>
      {/* Always in the accessibility tree, so each new answer is announced.
          Keyed by the time it was read, so the same words twice still speak. */}
      <div className="sr-only" role="status">
        {diagVisible && diagnosis && liveDiagnosis ? (
          <span key={`${diagnosis.atMs}:${liveDiagnosis.key}`}>
            {liveDiagnosis.label} {liveDiagnosis.reason}. {liveDiagnosis.solution}
          </span>
        ) : current ? (
          <span key={current.atMs}>{current.verdict.text}</span>
        ) : null}
      </div>
      {diagVisible && liveDiagnosis ? (
        <div className="fp-answer" ref={answerRef} data-verdict="problem" data-titles-clear>
          <div className="fp-head">
            <p className="fp-title">
              <span className="fp-dot" data-kind="problem" aria-hidden="true" />
              {liveDiagnosis.label} needs attention
            </p>
            <IconButton aria-label="Close" title="Close (Esc)" onClick={close}>
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </IconButton>
          </div>
          <div className="fp-text">
            <p className="fp-lead">
              {liveDiagnosis.label} {liveDiagnosis.reason}.
            </p>
            <p className="fp-more">{liveDiagnosis.solution}</p>
          </div>
          <div className="fp-actions">
            {liveDiagnosis.canHeal && onHeal ? (
              <button
                type="button"
                className="ui-button ui-button--primary fp-select"
                onClick={onHeal}
              >
                Heal faults
              </button>
            ) : null}
            <button
              type="button"
              className="ui-button ui-button--secondary fp-select"
              onClick={() => onSelect(liveDiagnosis.targetId)}
            >
              Select {nameOf(topology, liveDiagnosis.targetId)}
            </button>
          </div>
        </div>
      ) : v ? (
        <div className="fp-answer" ref={answerRef} data-verdict={v.kind} data-titles-clear>
          <div className="fp-head">
            <p className="fp-title">
              <span className="fp-dot" data-kind={v.kind} aria-hidden="true" />
              {headline(v, topology)}
            </p>
            <IconButton aria-label="Close" title="Close (Esc)" onClick={close}>
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </IconButton>
          </div>
          <div className="fp-text">
            <p className="fp-lead">{lead}</p>
            {rest.length > 0 ? <p className="fp-more">{rest.join(" ")}</p> : null}
          </div>
          {target ? (
            <div className="fp-actions">
              <button
                type="button"
                className="ui-button ui-button--secondary fp-select"
                onClick={() => onSelect(target)}
              >
                Select {nameOf(topology, target)}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
