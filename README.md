<div align="center">

<img src="public/icon-192.png" alt="Buildsys logo" width="72" height="72">

# Buildsys

**Learn system design by building systems and watching them run.**

[Live app](https://buildsys.xyz) · [Open the workspace](https://buildsys.xyz/workspace) · [User docs](https://buildsys.xyz/docs) · [Beta](https://beta.buildsys.xyz)

</div>

Buildsys is a free, open-source system design simulator. Drag components onto an infinite canvas, connect them, and run the architecture to see latency, queues, throughput, and failures. It covers traditional distributed systems as well as AI infrastructure: retrieval-augmented generation, LLM inference, AI safety, and reinforcement learning.

The hosted app needs no account. Your designs are saved in your browser.

![Buildsys workspace running a simulation with a web client, application server, cache, and database](docs/images/workspace.png)

## Try an example

These links open ready-made architectures that you can edit and simulate:

| Design | What to explore |
| --- | --- |
| [Chat inference service](https://buildsys.xyz/workspace?import=/designs/chat-inference-service.json) | How a chat request travels through an LLM serving pipeline |
| [LLM safety gateway](https://buildsys.xyz/workspace?import=/designs/llm-safety-gateway.json) | Input and output safety checks, with a circuit breaker that switches to a backup model |
| [Post-training RL feedback loop](https://buildsys.xyz/workspace?import=/designs/post-training-rl-feedback-loop.json) | Rollouts, rewards, training, and weight synchronization |

## Features

- **Visual architecture canvas.** Add components by dragging, clicking, or using the keyboard. Connect them with compatibility checks, group them, and use undo and redo. Each card shows live figures for that component.
- **Live simulation.** Play, pause, and change the speed. Raise traffic while the simulation runs, or inject a crash, slowdown, or stall, and watch how the failure spreads.
- **Bottleneck diagnosis.** **Find the problem** identifies the component holding the system back. The **What happened** tab records faults, growing queues, and failures during the run.
- **Batch simulation.** Run the same engine headlessly to get exact totals, latency percentiles, and the bottleneck.
- **Guided lessons.** 35 lessons: 10 foundations lessons on classic systems and 25 lessons on AI components. Each one asks you to predict what will happen, then runs the design so you can check.
- **Learning notes.** Select any component to read what it does, why it exists, its trade-offs, and how it fails. Configure it in the same inspector.
- **Import and export.** Save a design as JSON and share the file. Import it by dropping it onto the canvas, pasting it, or using the workspace menu.
- **MCP server.** Let Claude Code, Cursor, OpenCode, or another Model Context Protocol client create, validate, and simulate designs.
- **Local workspace preferences.** Dark and light themes, optional interface sounds, and resizable panels whose layout is remembered.

## Components

The library has 71 components.

| Category | Components |
| --- | --- |
| Compute (7) | Client, Server, Worker, Serverless Function, Autoscaler, Cron Scheduler, Transcoder |
| Networking (7) | API Gateway, Load Balancer, CDN, Region Router, WebSocket Gateway, Sidecar Proxy, Edge Compute |
| Databases (5) | Database, Read Replica, Sharded Database, Search Index, Graph Database |
| Caching (3) | Cache, Write-Behind Cache, Semantic Cache |
| Messaging (4) | Message Queue, Stream Broker, Pub/Sub, Replay Buffer |
| Storage (2) | Object Storage, Cold Storage |
| Reliability (5) | Rate Limiter, Circuit Breaker, Bulkhead, Retry Queue, Load Shedder |
| Observability (2) | Time-Series Database, Observability |
| RAG Pipeline (10) | Vector Database, Hybrid Retriever, Reranker, Document Chunker, Query Decomposer, Citation Verifier, Intent Classifier, Recency Filter, Context Guard, RAG Tracer |
| AI Safety & Evals (3) | Evals, Guardrails, PII Redaction |
| AI Inference (12) | Inference Service, Embedding Model, KV Router, AI Gateway, Orchestrator, Tool Executor, Continuous Batcher, KV Cache Manager, Speculative Decoder, Prompt Compressor, Model Router, Agent / Policy |
| AI Training & RL (11) | Human Review Queue, Fine-tuning, RL Environment, Reward Model, RL Trainer, Multi-agent Env, Vectorized Env, Curriculum, Self-Play Arena, Reward Shaper, Sandbox Pool |

See [docs/COMPONENTS.md](docs/COMPONENTS.md) for how each component behaves and how components interact.

## Getting started

Requirements: **Node.js 22 or later** and **pnpm 12**. The exact pnpm version is pinned in `package.json`.

```bash
git clone https://github.com/ParthKadam11/Archflow.git
cd Archflow
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000) for the landing page or [http://localhost:3000/workspace](http://localhost:3000/workspace) to start building. No environment variables or database are required.

If Corepack is unavailable, install pnpm 12 another way, for example with `npm install -g pnpm@12`.

### Production build

```bash
pnpm build
pnpm start
```

To run Buildsys with Docker Compose:

```bash
docker compose up -d --build
```

The Compose setup binds the app to `127.0.0.1:3000` and also starts the MCP server. See [docs/DEPLOY.md](docs/DEPLOY.md) for reverse proxies, systemd, and other hosting options.

## Use Buildsys from an AI client

Connect a remote MCP client to the hosted server:

```text
https://mcp.buildsys.xyz/mcp
```

For example, with Claude Code:

```bash
claude mcp add --transport http buildsys https://mcp.buildsys.xyz/mcp
```

To run the server locally over stdio, configure your client as follows:

```json
{
  "mcpServers": {
    "buildsys": {
      "command": "pnpm",
      "args": ["mcp"],
      "cwd": "/absolute/path/to/Archflow"
    }
  }
}
```

The tools can list and describe components, create designs, validate them, run simulations, and turn infrastructure files into a design. Links generated by the hosted MCP server expire after 24 hours. To publish a permanent link, commit the exported design to `public/designs/`. See [docs/MCP.md](docs/MCP.md) for details.

## How the simulation works

Live and batch simulations use one deterministic engine and one shared conversion from the canvas document. The same document, seed, and steps produce the same results.

The engine models finite processing slots, queues, caches, load balancing, replication, timeouts, retries, and circuit breakers. AI components add models for token prefill and decoding, KV-cache memory, retrieval, and training loops. Only a circuit breaker switches traffic to a fallback connection.

```text
Canvas document ──▶ topology builder ──▶ simulation engine ──┬──▶ live canvas
MCP design ─────────┘                                        └──▶ batch results
```

## Tech stack

- [Next.js](https://nextjs.org/) (App Router), React, and TypeScript
- Tailwind CSS, Base UI, and Zustand
- Vitest and ESLint
- Docker and GitHub Actions for deployment

## Project structure

```text
src/
  app/                 Next.js pages and API routes
  components/ui/       Shared interface components
  features/
    canvas/            Adapter between the workspace and the simulation canvas
    landing/           Landing page
    learn/             Lesson hosting and run diagnostics
    workspace/         Workspace shell, library, and inspector
  lib/
    domain.ts          Document types, categories, and configuration schemas
    registry.ts        Component definitions and learning content
    sim/               Topology builder and batch simulation
    mcp/               MCP tool implementations
    storage.ts         Browser persistence
  store/               Workspace state and undo history
  vendor/sim/          Vendored canvas, simulation engine, and lessons
mcp/                   MCP stdio and HTTP servers
public/designs/        Published example designs
docs/                  Project documentation
deploy/                Reverse proxy configuration
```

## Documentation

| Document | Contents |
| --- | --- |
| [Product](docs/PRODUCT.md) | What Buildsys is and how people use it |
| [Architecture](docs/ARCHITECTURE.md) | Runtime boundaries, data flow, and extension points |
| [Simulation](docs/SIMULATION.md) | Simulation model and the list of changes to the vendored engine |
| [Components](docs/COMPONENTS.md) | Component behavior reference |
| [MCP](docs/MCP.md) | Connecting AI clients and using the MCP tools |
| [Deployment](docs/DEPLOY.md) | Self-hosting and automatic deployment |
| [Design system](docs/DESIGN_SYSTEM.md) | Interface tokens and patterns |
| [Roadmap](docs/ROADMAP.md) | Shipped and planned work |
| [Decisions](docs/DECISIONS.md) | Reasons behind the current design |

## Branches

| Branch | Purpose |
| --- | --- |
| `main` | Default branch. Pushes deploy to [buildsys.xyz](https://buildsys.xyz). |
| `staging` | Testing branch. Pushes deploy to [beta.buildsys.xyz](https://beta.buildsys.xyz). |

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Limitations and privacy

- There are no accounts, cloud sync, or multi-user editing. Export a design to keep a copy outside your browser.
- The simulator is a learning model. Its results come from documented formulas and service-time models, not from profiling your infrastructure. Values without a measurement or published source are labeled in the inspector.
- The hosted production site collects anonymous usage counts. Self-hosted copies on other domains do not send these events.
- If a visitor joins the optional wishlist, the server stores their email address in a local file.

## License and credits

Buildsys is released under the [MIT License](LICENSE).

The canvas, simulation engine, and foundation lessons are based on [BreakScale](https://github.com/workersio/breakscale), which is MIT licensed. Its license is in [src/vendor/sim/LICENSE](src/vendor/sim/LICENSE). The bundled Geist and Plus Jakarta Sans fonts use the SIL Open Font License; see [src/app/fonts](src/app/fonts).
