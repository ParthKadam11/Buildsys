# Product

**Buildsys** teaches system design by letting people build systems. The main
workspace is a visual architecture canvas, supported by a searchable component
library and a contextual inspector with short learning notes - not a
general-purpose dashboard and not a chatbot. Visitors enter through the
landing page at `/`; the workspace itself is served at `/workspace`. Public
learning pages live at `/docs`, `/docs/components/[slug]`, and `/docs/guides`.
The landing navbar also links to the public Buildsys Grok Bot.
Search results, browser tabs, and shared links use the Buildsys mark.

## The user loop

1. Start with an empty canvas or load the example architecture.
2. Search or browse components and add them by click, keyboard, or drag.
3. Connect components, arrange the graph, and select a component to read what
   it is, why it exists, how it behaves, and to tune its configuration.
4. Press play in the top bar and watch requests flow; drag the offered-load
   slider until queues form and the system breaks; inject a crash or slowdown
   and watch the failure propagate (or get contained by a breaker you added).
5. Run a batch simulation from the bottom panel for exact totals and
   percentiles. Return later - the document and panel layout persist locally.

## Component families

71 components ship today, each with typed configuration and learning
content in the registry (`src/lib/registry.ts`). They cover classic
distributed systems, observability, RAG, AI inference, AI safety and
evaluation, and AI training and reinforcement learning. See the
[component list](../README.md#components).

## Simulation is the core promise

Both the live canvas and the server batch API run one simulation engine (the
vendored simulation engine, upstream behaviour preserved) through one shared
topology builder, so live and batch numbers agree for the same document and
seed. See `docs/SIMULATION.md` for the model and `docs/DESIGN_SYSTEM.md` for
how numbers are displayed.

## Learning content

Guided interview lessons (top-bar "Lessons") include 10 foundation lessons,
from "Scale from zero to millions of users" to hotel reservations, and 25
lessons on AI components across inference, retrieval, and RL training. A lesson replaces the
canvas design with its own, asks for a guess, then grades the guess against
the measured run. Leaving a lesson keeps its last design on the canvas.

The inspector surfaces short, registry-owned material per component: what it
is, why you would use it, how it behaves, use cases, trade-offs, performance
notes, failure scenarios, and real examples. It is reference material attached
to the component you selected, not a course platform.

## Explicit non-goals (current build)

No auth or cloud sync (documents live in browser localStorage), and no AI
assistant built into the workspace. External AI clients can use the
[MCP server](MCP.md), and the public Grok Bot is linked from the navbar. Designs can be exported as JSON or published through
temporary MCP links and permanent links to files in `public/designs/`;
there are no links that replay a recorded run. Applied-AI canvas components simulate through the vendored engine.
Shadow traffic, KV residency scoring, and GraphRAG-global are not shipped.
UI language must not suggest an assistant is operational.

## Quality bar

The canvas remains the primary surface and the workspace chrome floats around
it without competing. Components are identified by icon + label, never by
color. Every drag action has a keyboard/button alternative. Saved status
reflects the real persistence adapter. The initial theme follows the visitor's system preference. The theme toggle
switches between dark and light, and the choice persists across visits.
