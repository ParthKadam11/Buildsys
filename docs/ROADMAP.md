# Roadmap

This roadmap separates the implemented foundation from future product work. Update each phase only when its behavior is actually shipped and verified.

## Foundation (current build)

- Dark token system and shared controls.
- Resizable, collapsible canvas-first workspace.
- Registry-driven component library, typed configuration, and learning seeds.
- Interactive architecture canvas with persistence and undoable editing.
- Local document serialization, example architecture, and tests.

## Next: guided system design

- Step-by-step challenges with observable milestones and architecture constraints.
- More complete per-component learning material and curated architecture examples.
- Improved canvas navigation, grouping, and large-document performance checks.

## Request flow and simulation (started)

- Server-side discrete-event simulation shipped behind `POST /api/simulate` (see `docs/SIMULATION.md`): every registry component has functional behavior (slots, queues, cache hits, async jobs, rate limiting, circuit breaking, faults, timeouts/retries), with measured percentiles and bottleneck explanations. Inspired by BreakScale (workersio/breakscale); original implementation.
- Next: live animated traffic on the canvas and streaming metrics during a run (the engine already returns a per-second series).
- Later: traffic-shape presets (ramp/spike/cycle), pinned comparison runs, and guided challenges built on the same verify-style checks.

## Later: operations experiments

- Traffic profiles, failure injection, retries/timeouts, and resilience experiments.
- Live metrics derived from deterministic simulation runs.

## Later: applied AI infrastructure

- Add typed first-class AI registry entries for inference, routing, retrieval, vector stores, orchestration, tools, GPU capacity, usage/cost, and observability.
- Explain latency/cost/reliability trade-offs and failure behavior.
- Introduce AI-assisted building/explanation only after explicit user control, provenance, and safe edit previews are designed.

## Platform

- Replace the localStorage adapter with a backend only when account and collaboration requirements are defined.
- Add real-time collaboration after document identity, conflict semantics, and offline behavior are decided.
