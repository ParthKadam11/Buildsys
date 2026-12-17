import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight } from 'lucide-react';
import { usePresence } from '../../components/presence';
import { CloseButton } from '../../components/CloseButton';
import { trapTab } from '../../components/trapTab';
import { ExtLink } from './ExtLink';
import { hasStarted, isFinished, reachedStep } from './progress';
import { QUESTIONS } from './questions';
import type { Question, Ref } from './types';
import '../../components/Examples.css';
import '../LearningPath.css';

/* ==========================================================================
   Buildsys patch: the lesson index, redesigned.

   Two chapters (Foundations, then one lesson per AI component), each with
   its own count. Every lesson is one row and the row is the button: an
   index, the name and what it teaches, a strip with one segment per step,
   and where the learner stands. Nothing is locked, so any row opens.
   ========================================================================== */

const BREAKSCALE: Ref = { text: 'BreakScale', href: 'https://github.com/workersio/breakscale' };

export interface LearnPickerProps {
  open: boolean;
  onClose: () => void;
  onOpenQuestion: (id: string) => void;
}

type Standing =
  | { readonly kind: 'new' }
  | { readonly kind: 'going'; readonly step: number }
  | { readonly kind: 'done' };

/** Where the student stands in one question, from what progress.ts keeps. */
export function standingOf(q: Question): Standing {
  if (isFinished(q.id)) return { kind: 'done' };
  if (hasStarted(q.id)) {
    return { kind: 'going', step: Math.min(reachedStep(q.id), q.steps.length - 1) + 1 };
  }
  return { kind: 'new' };
}

function wordsOf(s: Standing, total: number): string {
  if (s.kind === 'done') return 'Done';
  if (s.kind === 'going') return `Step ${s.step} of ${total}`;
  return `${total} steps`;
}

function verbOf(s: Standing): string {
  if (s.kind === 'going') return 'Continue';
  if (s.kind === 'done') return 'Open';
  return 'Start';
}

/** Steps finished, for the segment strip: a lesson in progress is on step n, so n - 1 are behind it. */
function stepsBehind(s: Standing, total: number): number {
  if (s.kind === 'done') return total;
  if (s.kind === 'going') return s.step - 1;
  return 0;
}

interface Chapter {
  readonly title: string;
  readonly about: string;
  readonly credit?: Ref;
  readonly from: number;
  readonly to: number;
}

export function LearnPicker({ open, onClose, onOpenQuestion }: LearnPickerProps) {
  const { mounted, closing, unmount } = usePresence(open);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  // Component lessons are the ones marked `ai-c-`; everything before them is a foundation.
  const firstComponent = QUESTIONS.findIndex((q) => q.id.startsWith('ai-c-'));
  const split = firstComponent < 0 ? QUESTIONS.length : firstComponent;

  useEffect(() => {
    if (!open) return;
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const card = cardRef.current;
    (firstRef.current ?? card)?.focus();
    return () => {
      const active = document.activeElement;
      const inside = card?.contains(active as Node) ?? false;
      if (inside || active === document.body || active === null) opener?.focus();
    };
  }, [open]);

  if (!mounted) return null;

  const standings = QUESTIONS.map(standingOf);
  const done = standings.filter((s) => s.kind === 'done').length;
  // Focus goes to the first question not yet finished.
  const focusAt = standings.findIndex((s) => s.kind !== 'done');

  const chapters: Chapter[] = [
    {
      title: 'Foundations',
      about: 'How systems behave under load: slots, queues, caches and failures.',
      credit: BREAKSCALE,
      from: 0,
      to: split,
    },
    {
      title: 'Component lessons',
      about: 'One lesson per AI component, across inference serving, retrieval and RL training.',
      from: split,
      to: QUESTIONS.length,
    },
  ].filter((c) => c.to > c.from);

  return createPortal(
    <div
      className={`ex-root${closing ? ' is-closing' : ''}`}
      inert={closing || undefined}
    >
      <div className="ex-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={cardRef}
        className="ex-card lp-card lsn-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="learn-picker-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          trapTab(e, cardRef.current);
        }}
        onAnimationEnd={(e) => {
          if (closing && e.target === e.currentTarget) unmount();
        }}
      >
        <div className="ex-head lsn-head">
          <div className="lsn-head-text">
            <h2 id="learn-picker-title" className="ex-title">
              Lessons
            </h2>
            <p className="ex-sub">
              Each lesson builds a design on the canvas, asks what will break, then runs it. Open any one.
            </p>
            <div className="lsn-overall">
              <div
                className="lp-bar lsn-bar"
                role="progressbar"
                aria-label="Lessons done"
                aria-valuemin={0}
                aria-valuemax={QUESTIONS.length}
                aria-valuenow={done}
              >
                <span
                  className="lp-bar-fill"
                  style={{ width: `${(done / QUESTIONS.length) * 100}%` }}
                />
              </div>
              <span className="lsn-count">
                {done}/{QUESTIONS.length} done
              </span>
            </div>
          </div>
          <CloseButton onClick={onClose} />
        </div>

        <div className="lp-body lsn-body">
          {chapters.map((chapter) => {
            const chapterDone = standings.slice(chapter.from, chapter.to).filter((s) => s.kind === 'done').length;
            const headingId = `lsn-ch-${chapter.from}`;
            return (
              <section key={chapter.title} className="lsn-chapter" aria-labelledby={headingId}>
                <header className="lsn-chapter-head">
                  <div className="lsn-chapter-line">
                    <h3 id={headingId} className="lsn-chapter-title">{chapter.title}</h3>
                    <span className="lsn-count">
                      {chapterDone}/{chapter.to - chapter.from}
                    </span>
                  </div>
                  <p className="lsn-chapter-about">
                    {chapter.about}
                    {chapter.credit && (
                      <>
                        {' '}From <ExtLink to={chapter.credit} />.
                      </>
                    )}
                  </p>
                </header>
                <ol className="lsn-list">
                  {QUESTIONS.slice(chapter.from, chapter.to).map((q, k) => {
                    const i = chapter.from + k;
                    const s = standings[i]!;
                    const total = q.steps.length;
                    const behind = stepsBehind(s, total);
                    return (
                      <li key={q.id}>
                        <button
                          ref={i === focusAt ? firstRef : undefined}
                          type="button"
                          className="lsn-row"
                          data-status={s.kind}
                          data-next={i === focusAt || undefined}
                          aria-label={`${verbOf(s)} question ${i + 1}, ${q.name}. ${wordsOf(s, total)}`}
                          onClick={() => {
                            onOpenQuestion(q.id);
                            onClose();
                          }}
                        >
                          <span className="lsn-index" aria-hidden="true">
                            {s.kind === 'done' ? (
                              <Check size={14} strokeWidth={2} />
                            ) : (
                              String(k + 1).padStart(2, '0')
                            )}
                          </span>
                          <span className="lsn-main">
                            <span className="lsn-title">{q.name}</span>
                            <span className="lsn-blurb">{q.blurb}</span>
                          </span>
                          <span className="lsn-meta">
                            <span className="lsn-state">{wordsOf(s, total)}</span>
                            <span className="lsn-pips" aria-hidden="true">
                              {q.steps.map((_, n) => (
                                <span key={n} className="lsn-pip" data-on={n < behind || undefined} />
                              ))}
                            </span>
                          </span>
                          <ChevronRight className="lsn-chev" size={16} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
