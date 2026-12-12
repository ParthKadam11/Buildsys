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
import { Timeline, firstAttention, type TimelineEvent } from "../../vendor/sim/learn/timeline";

export interface WhatHappenedFeed {
  readonly lines: readonly TimelineEvent[];
  readonly dropped: number;
  /** Attention-worthy lines not yet seen while this tab was showing. */
  readonly unseen: boolean;
  /** Newest attention line, for the always-mounted status announcer. */
  readonly announcement: { readonly key: number; readonly text: string } | null;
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
  const onAttentionRef = useRef(onAttention);
  useEffect(() => {
    onAttentionRef.current = onAttention;
  }, [onAttention]);

  useEffect(() => {
    if (!snapshot) return;
    const tracker = trackerRef.current;
    if (tracker && tracker.observe(topology, snapshot)) {
      setLines([...tracker.events()]);
      setDropped(tracker.droppedCount());
    }
  }, [topology, snapshot]);

  // While the tab shows, everything is seen. Adjusted during render
  // (the React-endorsed pattern) so no effect mirrors the lines.
  const maxId = lines.reduce((m, e) => Math.max(m, e.id), 0);
  if (active && maxId > seenId) setSeenId(maxId);

  const alert = firstAttention(lines, seenId);
  const unseen = alert !== null;

  // Surface the tab once per new attention line (not on every render).
  useEffect(() => {
    if (!alert || active || suppressed) return;
    if (notifiedFor.current === alert.id) return;
    notifiedFor.current = alert.id;
    onAttentionRef.current?.();
  }, [alert, active, suppressed]);

  const latest = alert ? lines.reduce((a, e) => (e.id > a.id ? e : a), alert) : null;

  return {
    lines,
    dropped,
    unseen,
    announcement: latest ? { key: latest.id, text: latest.text } : null,
  };
}
