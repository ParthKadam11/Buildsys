# Roadmap

Only items grounded in the current codebase. A phase moves to “shipped” when
its behavior is implemented and verified; nothing here is implemented early
just by being listed.

## Shipped foundation

- Canvas-first workspace (Next.js App Router) with floating resizable panels,
  dark + light themes, and shared Base UI primitives.
- Registry-driven library (33 components, one per the vendored engine simulator kind), typed inspector configuration
  mirroring the vendor knobs, and learning-first inspector.
- Vendored simulation canvas + engine: live simulation (play/pause/reset,
  speed model, fault injection, traffic dots, sparklines), close-to-upstream
  component behavior for every registry kind, and batch simulation via
  `POST /api/simulate` with tally-exact results.
- Deterministic seeded runs; seeded behaviour/contract test suites
  (`src/lib/sim/*.test.ts`).
- Local persistence with real save status; example architecture; interface
  sound system.

## Next

- **Guided learning path:** the 10 interview lessons ship (top-bar "Lessons").
  the vendored engine's learning path, example tasks, tour, find-the-problem,
  what-happened log, challenges, and glossary are vendored under
  `src/vendor/sim/learn` and `content/` but not hosted yet. The lesson
  shares the right column with the inspector: either one alone fills it, both
  split it with a persisted, keyboard-adjustable separator, and the width
  separator on either panel resizes both. Lesson layouts are stretched to fit
  expanded cards.
- **Shareable runs:** saved-design links that replay a seeded run (upstream
  has a share/ system that is not vendored today).
- **Housekeeping:** delete the legacy XYFlow prototype
  (`src/features/canvas/ArchflowCanvas.tsx`, `src/features/canvas/TrafficDots.tsx`)
  once nothing references it, and re-verify vendor patches against newer
  upstream releases.

## Later

- **Backend persistence & collaboration:** replace the localStorage adapter
  only after document identity, conflict semantics, and offline behavior are
  decided.
- **Applied AI infrastructure:** shipped as registry kinds and aliases -
  inference, embedding, retriever, reranker, evals, guardrails, redaction,
  observability, AI gateway, review queue, fine-tuning, plus KV-router and
  semantic-cache aliases. Unmeasured knobs stay labelled. Not shipped:
  shadow traffic, KV residency scoring, GraphRAG-global, and AI-assisted
  canvas edits.
- **Larger-document performance:** profiling of canvas rendering and engine
  stepping at preset scale (upstream ships 20+ node examples; Archflow’s
  example has 8).
