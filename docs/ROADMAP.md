# Roadmap

Only items grounded in the current codebase. A phase moves to “shipped” when
its behavior is implemented and verified; nothing here is implemented early
just by being listed.

## Shipped foundation

- Canvas-first workspace (Next.js App Router) with floating resizable panels,
  dark + light themes, and shared Base UI primitives.
- Registry-driven library (71 components), typed inspector configuration
  mirroring the vendor knobs, and learning-first inspector.
- Vendored simulation canvas + engine: live simulation (play/pause/reset,
  speed model, fault injection, traffic dots, sparklines), close-to-upstream
  component behavior for every registry kind, and batch simulation via
  `POST /api/simulate` with tally-exact results.
- Deterministic seeded runs; seeded behaviour/contract test suites
  (`src/lib/sim/*.test.ts`).
- Local persistence with real save status; example architecture; interface
  sound system.

- Guided lessons (top-bar "Lessons"): 10 foundation lessons and 25 AI
  component lessons, plus find-the-problem and the what-happened log.
- MCP server for creating, validating, and simulating designs.
- Navbar link to the public Buildsys Grok Bot.
- Temporary design links from the MCP server and permanent links to designs
  published in `public/designs/`.

## Next

- **Shareable runs:** saved-design links that replay a seeded run (upstream
  has a share/ system that is not vendored today).
- **Housekeeping:** delete the legacy XYFlow prototype
  (`src/features/canvas/BuildsysCanvas.tsx`, `src/features/canvas/TrafficDots.tsx`)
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
  stepping at preset scale (upstream ships 20+ node examples; Buildsys’s
  example has 8).
