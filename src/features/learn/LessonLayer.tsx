"use client";

/**
 * Breakscale's guided interview lessons, hosted on Archflow's canvas.
 *
 * The lesson engine, copy, and card UI are vendored unchanged under
 * `src/vendor/breakscale/learn/interview/`. This layer only supplies the
 * three host operations a lesson needs (install a design, patch one node's
 * settings, inject a fault) and the live topology/snapshot it judges.
 */

import { useState } from "react";
import "@/vendor/breakscale/learn/shared.css";
import { LearnCard } from "../../vendor/breakscale/learn/interview/LearnCard";
import { LearnPicker } from "../../vendor/breakscale/learn/interview/LearnPicker";
import { useLearn, type LearnHost } from "../../vendor/breakscale/learn/interview/useLearn";
import { useLiveFeed } from "../canvas/liveFeed";

export interface LessonLayerProps {
  host: LearnHost;
  /** Bumped by the workspace to open the lesson picker. */
  pickerSignal: number;
}

export function LessonLayer({ host, pickerSignal }: LessonLayerProps) {
  const { topology, snapshot } = useLiveFeed();
  const learn = useLearn(host, topology, snapshot, false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [seenSignal, setSeenSignal] = useState(pickerSignal);
  if (pickerSignal !== seenSignal) {
    setSeenSignal(pickerSignal);
    setPickerOpen(true);
  }

  return (
    <>
      {learn.active ? (
        <div className="lesson-layer">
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
