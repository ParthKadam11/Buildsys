import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { Disclosure } from './Disclosure';
import { ExtLink } from './ExtLink';
import type { Intro } from './types';
import type { Learn } from './useLearn';
import { useSheetHeight } from './useSheetHeight';
import '../TaskCard.css';
import './LearnCard.css';

/* ==========================================================================
   "The question": the screen before step one.

   What the system must do, how well, and the rough sizes the good resources
   assume. Every figure here is quoted from a named source and labelled as that
   source's assumption, with a link. Nothing on this screen is measured by the
   simulator, and nothing here claims to be how a real company built it.
   ========================================================================== */

export interface QuestionScreenProps {
  name: string;
  intro: Intro;
  learn: Learn;
  onSheetResize?: (height: number | null) => void;
}

export function QuestionScreen({
  name,
  intro,
  learn,
  onSheetResize,
}: QuestionScreenProps) {
  const ref = useRef<HTMLElement | null>(null);
  useSheetHeight(ref, onSheetResize);
  // Focus lands on the card so a screen reader starts at its title.
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  const first = intro.quoted[0];
  const headline = intro.headline ?? (first ? `${first.by} ${first.say}` : '');
  return (
    <div className="task learn" data-chrome="learn">
      <section
        ref={ref}
        className="card-float task-card learn-card"
        data-spot-avoid
        aria-labelledby="learn-title"
        tabIndex={-1}
      >
        {/* Buildsys patch: the same head as the lesson's steps (LearnCard). */}
        <header className="lc-head">
          <p className="lc-lesson" title={name}>
            {name}
          </p>
          <button
            type="button"
            className="btn btn-sm btn-ghost lc-leave"
            aria-label="Leave lesson"
            onClick={learn.exit}
          >
            <X size={14} strokeWidth={2} aria-hidden="true" />
            Leave
          </button>
        </header>
        <h2 id="learn-title" className="card-float-title">
          {intro.title}
        </h2>

        <div className="learn-block">
          <h3 className="learn-more-title">What it must do</h3>
          <ul className="learn-list">
            {intro.does.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>

        <div className="learn-block">
          <p className="learn-headline num">{headline}</p>
          <p className="learn-note">A source&apos;s assumption, not measured here.</p>
        </div>

        <Disclosure summary="Sources and sizes">
          <div className="learn-block">
            <h3 className="learn-more-title">
              How well, as <ExtLink to={intro.how.by} /> puts it
            </h3>
            <ul className="learn-list">
              {intro.how.lines.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
          <div className="learn-block">
            <h3 className="learn-more-title">Rough size</h3>
            <p className="learn-note">
              These are the sources&apos; assumptions, not measurements. They differ,
              and that is fine.
            </p>
            <ul className="learn-list">
              {intro.quoted.map((q) => (
                <li key={q.by}>
                  {q.by} {q.say} (<ExtLink to={q.ref} />)
                </li>
              ))}
            </ul>
            <p className="learn-note">{intro.method}</p>
          </div>
          <p className="learn-note">
            {intro.framing.say} (<ExtLink to={intro.framing.ref} />)
          </p>
        </Disclosure>

        <div className="card-float-actions learn-start">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={learn.begin}
          >
            Start building
          </button>
        </div>
      </section>
    </div>
  );
}
