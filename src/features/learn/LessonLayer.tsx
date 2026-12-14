"use client";

/**
 * the vendored engine's guided interview lessons, hosted on Buildsys's canvas.
 *
 * The lesson engine, copy, and card UI are vendored unchanged under
 * `src/vendor/sim/learn/interview/`. This layer only supplies the
 * three host operations a lesson needs (install a design, patch one node's
 * settings, inject a fault) and the live topology/snapshot it judges.
 */

import { useEffect, useState, type ReactNode } from "react";
import "@/vendor/sim/learn/shared.css";
import { SurfaceLabel } from "@/components/ui/primitives";
import { LearnCard } from "../../vendor/sim/learn/interview/LearnCard";
import { LearnPicker } from "../../vendor/sim/learn/interview/LearnPicker";
import { useLearn, type LearnHost } from "../../vendor/sim/learn/interview/useLearn";
import { useLiveFeed } from "../canvas/liveFeed";

export interface LessonLayerProps {
  host: LearnHost;
  /** Bumped by the workspace to open the lesson picker. */
  pickerSignal: number;
  /** Tells the workspace to reserve the lesson panel under the inspector. */
  onActiveChange: (active: boolean) => void;
  /** No inspector above: the lesson takes the whole right column. */
  alone: boolean;
  /** Separator on the top edge that moves the inspector/lesson split. */
  heightHandle: ReactNode;
  /** Separator on the leading edge; resizes the whole right column.
      Optional: the workspace shell may provide one shared separator. */
  widthHandle?: ReactNode;
  /**
   * The inspector takes this panel's place in the right column. The
   * lesson session keeps running underneath (hooks stay mounted); only
   * the card is hidden, so swapping back lands on the current step.
   */
  hidden?: boolean;
}

export function LessonLayer({ host, pickerSignal, onActiveChange, alone, heightHandle, widthHandle, hidden = false }: LessonLayerProps) {
  const { topology, snapshot } = useLiveFeed();
  const learn = useLearn(host, topology, snapshot, false);
  const isActive = Boolean(learn.active);

  useEffect(() => {
    onActiveChange(isActive);
  }, [isActive, onActiveChange]);
  useEffect(() => () => onActiveChange(false), [onActiveChange]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [seenSignal, setSeenSignal] = useState(pickerSignal);
  if (pickerSignal !== seenSignal) {
    setSeenSignal(pickerSignal);
    setPickerOpen(true);
  }

  return (
    <>
      {learn.active ? (
        <section
          className="lesson-layer lesson-panel"
          aria-label="Lesson"
          data-alone={alone || undefined}
          aria-hidden={hidden || undefined}
          inert={hidden || undefined}
          style={hidden ? { display: "none" } : undefined}
        >
          {alone ? null : heightHandle}
          {widthHandle}
          <div className="panel-heading"><SurfaceLabel>Lesson</SurfaceLabel></div>
          <div className="lesson-panel-body">
            <LearnCard
              state={learn.active}
              learn={learn}
              topology={topology}
              snapshot={snapshot}
              onOpenPicker={() => setPickerOpen(true)}
            />
          </div>
        </section>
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
