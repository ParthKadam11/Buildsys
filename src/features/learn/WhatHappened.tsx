"use client";

/**
 * "What happened": the run so far as dated lines, hosted on Archflow's
 * canvas. The vendored Timeline tracker is fed every live snapshot and
 * narrates transitions only (faults injected or cleared, parts filling
 * or recovering, load and setting edits, failures, slowness). The panel
 * opens by itself when something loud happens and folds to a pill when
 * closed; a healthy run stays quiet.
 *
 * First-party UI on design-system tokens; the tracker backend is
 * vendored unchanged.
 */

import { useEffect, useRef, useState } from "react";
import { History, X } from "lucide-react";
import { useLiveFeed } from "../canvas/liveFeed";
import {
  Timeline,
  firstAttention,
  formatAt,
  wantsAttention,
  type TimelineEvent,
} from "../../vendor/sim/learn/timeline";
import { IconButton } from "../../components/ui/primitives";

/** Lines on show. The tracker keeps more; the newest are the ones that matter. */
const SHOWN = 8;

export interface WhatHappenedProps {
  /** Lessons own the canvas narrative while active; the panel steps aside. */
  suppressed?: boolean;
}

export function WhatHappened({ suppressed = false }: WhatHappenedProps) {
  const { topology, snapshot } = useLiveFeed();
  const trackerRef = useRef<Timeline>(null);
  if (trackerRef.current === null) trackerRef.current = new Timeline();
  const [log, setLog] = useState<{ lines: readonly TimelineEvent[]; dropped: number }>({
    lines: [],
    dropped: 0,
  });
  /** Lines up to this id have been seen and closed. */
  const [seenId, setSeenId] = useState(0);
  const [userOpen, setUserOpen] = useState(false);

  useEffect(() => {
    if (!snapshot) return;
    const tracker = trackerRef.current;
    if (tracker && tracker.observe(topology, snapshot)) {
      setLog({ lines: [...tracker.events()], dropped: tracker.droppedCount() });
    }
  }, [topology, snapshot]);

  const { lines } = log;
  const alert = firstAttention(lines, seenId);
  // Announce the newest line, not the one that opened the panel: after a
  // fix, the opening line is history and repeating it would mislead.
  const latest = alert ? lines.reduce((a, e) => (e.id > a.id ? e : a), alert) : null;
  const status = (
    <div className="sr-only" role="status">
      {latest ? <span key={latest.id}>What happened: {latest.text}</span> : null}
    </div>
  );

  if (suppressed) return status;

  // Nothing worth a look yet: no pill, no panel. A healthy run stays quiet.
  if (!wantsAttention(lines, 0)) return status;

  const open = userOpen || alert !== null;
  const shown = lines.slice(-SHOWN);
  const earlier = lines.length - shown.length + log.dropped;

  const close = () => {
    setSeenId(lines.reduce((m, e) => Math.max(m, e.id), seenId));
    setUserOpen(false);
  };

  if (!open) {
    return (
      <>
        {status}
        <div className="wh-overlay">
          <button
            type="button"
            className="wh-pill"
            aria-expanded="false"
            aria-label="Show what happened"
            onClick={() => setUserOpen(true)}
          >
            <History size={16} strokeWidth={2} aria-hidden="true" />
            What happened
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {status}
      <div className="wh-overlay">
        <section
          className="wh-panel"
          aria-label="What happened"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <div className="wh-head">
            <h2 className="wh-title">What happened</h2>
            <IconButton aria-label="Close" title="Close (Esc)" onClick={close}>
              <X size={15} strokeWidth={2} aria-hidden="true" />
            </IconButton>
          </div>
          {earlier > 0 ? (
            <p className="wh-earlier">
              {earlier === 1 ? "1 earlier line" : `${earlier} earlier lines`} not shown
            </p>
          ) : null}
          <ol className="wh-list">
            {shown.map((e) => (
              <li key={e.id} className="wh-line" data-tone={e.tone}>
                <span className="wh-at code-value">{formatAt(e.atMs)}</span>
                <span className="wh-text">
                  <span className="wh-dot" aria-hidden="true" />
                  {e.text}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
