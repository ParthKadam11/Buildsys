"use client";

/**
 * Host hook for "What happened": feeds every live snapshot to the
 * vendored Timeline tracker and exposes the narrated lines to the
 * bottom dock's tab. The tracker always observes (even while the tab
 * is hidden) so history is complete; `active` marks lines seen while
 * the tab is showing, and a fresh attention-worthy line calls
 * `onAttention` once so the shell can surface the tab - the dock
 * equivalent of the panel opening by itself.
 */

import { useEffect, useRef, useState } from "react";
import { useLiveFeed } from "../canvas/liveFeed";
import { diagnoseDangerNodes, diagnosisLine } from "./diagnose";
import { sourceBacklogs } from "../../vendor/sim/components/Canvas";
import { Timeline, firstAttention, type TimelineEvent } from "../../vendor/sim/learn/timeline";

export interface WhatHappenedFeed {
  readonly lines: readonly TimelineEvent[];
  readonly dropped: number;
  /** Attention-worthy lines not yet seen while this tab was showing. */
  readonly unseen: boolean;
  /**
   * How bad the unseen lines are: "loud" when requests are failing,
   * refusing or giving up right now (red badge, dock surfaces itself);
   * "cause" for things done to the system - faults and cuts, often
   * deliberate experiments (amber badge, no dock switch).
   */
  readonly level: "loud" | "cause" | null;
  /** Newest attention line, for the always-mounted status announcer. */
  readonly announcement: { readonly key: number; readonly text: string } | null;
}

/** Severity of the lines after `seenId`: loud trouble outranks causes. */
export function unseenLevel(lines: readonly TimelineEvent[], seenId: number): "loud" | "cause" | null {
  let level: "loud" | "cause" | null = null;
  for (const e of lines) {
    if (e.id <= seenId) continue;
    if (e.tone === "trouble" && e.loud) return "loud";
    if (e.tone === "cause" || e.tone === "trouble") level = "cause";
  }
  return level;
}

/** The first unseen loud line - the one that surfaces the dock tab. */
export function firstLoud(lines: readonly TimelineEvent[], seenId: number): TimelineEvent | null {
  return lines.find((e) => e.id > seenId && e.tone === "trouble" && e.loud) ?? null;
}

/**
 * After the user deliberately leaves this tab, loud lines stop pulling
 * the dock back for a cooling-off window: transient one-second spikes
 * must not keep re-stealing the panel they just put away. The badge
 * still accumulates; hard fault states bypass (see the hook).
 */
export const SURFACE_COOLDOWN_MS = 15_000;

export function shouldSurfaceLoud(args: {
  readonly loudId: number | null;
  readonly active: boolean;
  readonly suppressed: boolean;
  readonly now: number;
  readonly cooldownUntil: number;
  readonly notifiedFor: number;
}): boolean {
  return (
    args.loudId !== null &&
    !args.active &&
    !args.suppressed &&
    args.now >= args.cooldownUntil &&
    args.notifiedFor !== args.loudId
  );
}

export interface UseWhatHappenedOptions {
  /** The dock tab is on screen: lines arriving now are seen at once. */
  readonly active: boolean;
  /** Lessons own the canvas narrative: never pull the dock away. */
  readonly suppressed?: boolean;
  readonly onAttention?: () => void;
}

export function useWhatHappened({ active, suppressed = false, onAttention }: UseWhatHappenedOptions): WhatHappenedFeed {
  const { topology, snapshot } = useLiveFeed();
  const trackerRef = useRef<Timeline>(null);
  if (trackerRef.current === null) trackerRef.current = new Timeline();
  const [lines, setLines] = useState<readonly TimelineEvent[]>([]);
  const [dropped, setDropped] = useState(0);
  /** Lines up to this id have been seen while the tab was showing. */
  const [seenId, setSeenId] = useState(0);
  const notifiedFor = useRef(0);
  // Danger-entry lines synthesized from the shared diagnosis (every red
  // card gets a defined-problem line), kept apart from tracker ids.
  const syntheticRef = useRef<{ lines: TimelineEvent[]; seq: number; lastMs: number }>({
    lines: [],
    seq: 0,
    lastMs: -1,
  });
  const dangerKeysRef = useRef<Map<string, string>>(new Map());
  /** Hard-state diagnosis keys already surfaced (faults, fits, open states). */
  const notifiedDangerRef = useRef<string | null>(null);
  const onAttentionRef = useRef(onAttention);
  useEffect(() => {
    onAttentionRef.current = onAttention;
  }, [onAttention]);

  useEffect(() => {
    if (!snapshot) return;
    const tracker = trackerRef.current;
    if (!tracker) return;
    const now = snapshot.system.timeMs;
    const synth = syntheticRef.current;
    if (now < synth.lastMs) {
      // Clock rewound (reset or newly installed design): start clean,
      // matching the tracker's own restart.
      synth.lines = [];
      synth.lastMs = -1;
      dangerKeysRef.current.clear();
      notifiedDangerRef.current = null;
    }
    synth.lastMs = now;
    const trackedChanged = tracker.observe(topology, snapshot);
    if (trackedChanged) setDropped(tracker.droppedCount());

    // Every red card announces its defined problem once, on entry.
    const diagnoses = diagnoseDangerNodes(topology, snapshot, {
      backlogs: sourceBacklogs(topology, snapshot.nodes),
    });
    const currentKeys = new Map(diagnoses.map((d) => [d.nodeId, d.key]));
    let synthChanged = false;
    const trackLines = tracker.events();
    for (const d of diagnoses) {
      if (dangerKeysRef.current.get(d.nodeId) === d.key) continue;
      dangerKeysRef.current.set(d.nodeId, d.key);
      const alreadyTold = [...trackLines, ...synth.lines].some(
        (e) => e.text.includes(d.label) && now - e.atMs >= 0 && now - e.atMs <= 5000,
      );
      if (alreadyTold) continue;
      synth.lines.push({
        id: 1_000_000 + synth.seq++,
        atMs: now,
        text: diagnosisLine(d),
        tone: "trouble",
        loud: true,
      });
      synthChanged = true;
    }
    for (const nodeId of [...dangerKeysRef.current.keys()]) {
      if (!currentKeys.has(nodeId)) dangerKeysRef.current.delete(nodeId);
    }

    // A hard danger state (fault, non-fitting model, open breaker, dark
    // region) surfaces the tab even when the tracker already told it as a
    // cause line: the card is red, so the narration must be in front of
    // the user. Deliberate experiments still switch - that is the point
    // of listening to every red alert - but only once per diagnosis key.
    const hard = diagnoses.find((d) => d.priority <= 2);
    if (hard && !active && !suppressed && notifiedDangerRef.current !== hard.key) {
      notifiedDangerRef.current = hard.key;
      onAttentionRef.current?.();
    }

    if (trackedChanged || synthChanged) {
      const merged = [...trackLines, ...synth.lines].sort((a, b) => a.atMs - b.atMs || a.id - b.id);
      setLines(merged);
    }
  }, [topology, snapshot, active, suppressed]);

  // While the tab shows, everything is seen. Adjusted during render
  // (the React-endorsed pattern) so no effect mirrors the lines.
  const maxId = lines.reduce((m, e) => Math.max(m, e.id), 0);
  if (active && maxId > seenId) setSeenId(maxId);

  const alert = firstAttention(lines, seenId);
  const unseen = alert !== null;
  const level = unseenLevel(lines, seenId);
  const loud = firstLoud(lines, seenId);

  // Leaving the tab starts the cooling-off window for loud surfacing.
  const cooldownUntilRef = useRef(0);
  const prevActiveRef = useRef(active);
  useEffect(() => {
    if (prevActiveRef.current && !active) {
      cooldownUntilRef.current = performance.now() + SURFACE_COOLDOWN_MS;
    }
    prevActiveRef.current = active;
  }, [active]);

  // Surface the tab once per new LOUD line (not on every render, and not
  // for deliberate fault injections, which are causes, not emergencies).
  useEffect(() => {
    if (
      !shouldSurfaceLoud({
        loudId: loud?.id ?? null,
        active,
        suppressed,
        now: performance.now(),
        cooldownUntil: cooldownUntilRef.current,
        notifiedFor: notifiedFor.current,
      })
    )
      return;
    notifiedFor.current = loud!.id;
    onAttentionRef.current?.();
  }, [loud, active, suppressed]);

  const latest = alert ? lines.reduce((a, e) => (e.id > a.id ? e : a), alert) : null;

  return {
    lines,
    dropped,
    unseen,
    level,
    announcement: latest ? { key: latest.id, text: latest.text } : null,
  };
}
