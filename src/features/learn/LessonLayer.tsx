"use client";

/**
 * Breakscale's guided interview lessons, hosted on Archflow's canvas.
 *
 * The lesson engine, copy, and card UI are vendored unchanged under
 * `src/vendor/breakscale/learn/interview/`. This layer only supplies the
 * three host operations a lesson needs (install a design, patch one node's
 * settings, inject a fault) and the live topology/snapshot it judges.
 */

import { useEffect, useRef, useState } from "react";
import "@/vendor/breakscale/learn/shared.css";
import { LearnCard } from "../../vendor/breakscale/learn/interview/LearnCard";
import { LearnPicker } from "../../vendor/breakscale/learn/interview/LearnPicker";
import { useLearn, type LearnHost } from "../../vendor/breakscale/learn/interview/useLearn";
import { useLiveFeed } from "../canvas/liveFeed";

export interface LessonLayerProps {
  host: LearnHost;
  /** Bumped by the workspace to open the lesson picker. */
  pickerSignal: number;
  /** The inspector is open below the card, so the card takes half the column. */
  stacked: boolean;
  /** Reports the card's height (0 when no lesson) so the inspector can sit below it. */
  onHeight: (px: number) => void;
}

export function LessonLayer({ host, pickerSignal, stacked, onHeight }: LessonLayerProps) {
  const { topology, snapshot } = useLiveFeed();
  const learn = useLearn(host, topology, snapshot, false);
  const layerRef = useRef<HTMLDivElement>(null);
  const isActive = Boolean(learn.active);

  useEffect(() => {
    const card = layerRef.current?.querySelector(".task");
    if (!isActive || !card) {
      onHeight(0);
      return;
    }
    const ro = new ResizeObserver(() => onHeight(card.getBoundingClientRect().height));
    ro.observe(card);
    return () => {
      ro.disconnect();
      onHeight(0);
    };
  }, [isActive, onHeight]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [seenSignal, setSeenSignal] = useState(pickerSignal);
  if (pickerSignal !== seenSignal) {
    setSeenSignal(pickerSignal);
    setPickerOpen(true);
  }

  return (
    <>
      {learn.active ? (
        <div ref={layerRef} className="lesson-layer" data-stacked={stacked || undefined}>
          <LearnCard
            state={learn.active}
            learn={learn}
            topology={topology}
            snapshot={snapshot}
            onOpenPicker={() => setPickerOpen(true)}
          />
        </div>
      ) : null}
      <LearnPicker
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onOpenQuestion={(id) => {
          setPickerOpen(false);
          learn.start(id);
        }}
      />
    </>
  );
}
