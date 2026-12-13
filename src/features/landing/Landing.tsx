"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import {
  ArrowRight,
  Bug,
  Database,
  Hammer,
  Monitor,
  Network,
  Play,
  Server,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { clsx } from "clsx";
import { BrandMark } from "../../components/brand/BrandMark";
import {
  AccordionSection,
  SurfaceLabel,
  TabsIndicator,
  TabsList,
  TabsPanel,
  TabsRoot,
  TabsTab,
} from "../../components/ui/primitives";
import { componentRegistry } from "../../lib/registry";

interface StageNode {
  id: string;
  name: string;
  icon: LucideIcon;
  readout: string;
  util: number;
}

/** One believable run, fixed: the hero is a product shot, not a toy. */
const STAGE_NODES: ReadonlyArray<StageNode> = [
  { id: "client", name: "Client", icon: Monitor, readout: "320 req/s", util: 64 },
  { id: "gateway", name: "API Gateway", icon: Network, readout: "72%", util: 72 },
  { id: "balancer", name: "Load Balancer", icon: Waypoints, readout: "64%", util: 64 },
  { id: "server", name: "Server", icon: Server, readout: "93%", util: 93 },
  { id: "database", name: "Database", icon: Database, readout: "38%", util: 38 },
];

/** Dropped from the shot on narrow screens so it stays a crop, not a wall. */
const HIDE_ON_MOBILE = new Set(["gateway", "database"]);

function StageNodeCard({ node }: { node: StageNode }) {
  const Icon = node.icon;
  return (
    <div className="landing-node" data-hide-mobile={HIDE_ON_MOBILE.has(node.id) || undefined}>
      <div className="landing-node-head">
        <span className="landing-node-chip">
          <Icon size={15} />
        </span>
        <span className="landing-node-name">{node.name}</span>
      </div>
      <div className="landing-node-readout">
        <span className="landing-node-value">{node.readout}</span>
        <span className="landing-meter">
          <span className={clsx(node.util > 90 && "is-warn")} style={{ width: `${node.util}%` }} />
        </span>
      </div>
    </div>
  );
}

function Connector({ before }: { before: string }) {
  return (
    <div className="landing-connector" data-hide-mobile={HIDE_ON_MOBILE.has(before) || undefined}>
      <span className="landing-connector-line" />
      {[0, 1, 2].map((index) => (
        <span key={index} className="landing-dot" style={{ animationDelay: `${index * -0.9}s` }} />
      ))}
    </div>
  );
}

function HeroStage() {
  return (
    <figure className="landing-stage-figure" data-enter style={{ animationDelay: "300ms" }}>
      <div className="landing-stage" aria-hidden="true">
        <div className="landing-stage-top">
          <div className="landing-stage-brand">
            <BrandMark size={18} />
            <span>Buildsys</span>
          </div>
          <div className="landing-stage-live">
            <span>
              p95 <strong>142 ms</strong>
            </span>
            <span>
              failing <strong>0.3%</strong>
            </span>
            <span className="landing-stage-play">
              <Play size={11} />
            </span>
          </div>
        </div>

        <div className="landing-stage-canvas">
          {STAGE_NODES.map((node, index) => (
            <Fragment key={node.id}>
              {index > 0 && <Connector before={node.id} />}
              <StageNodeCard node={node} />
            </Fragment>
          ))}
        </div>
      </div>
      <figcaption className="landing-sr-only">
        A Buildsys workspace with a client, API gateway, load balancer, server and
        database connected in a row, reading 320 requests per second, p95 latency
        142 milliseconds and 0.3% failing requests.
      </figcaption>
    </figure>
  );
}

const STEPS: ReadonlyArray<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: Hammer,
    title: "Build the design",
    body: "Add components from the library, connect them, and tune each one in the inspector. Start from the example design if you want a head start.",
  },
  {
    icon: Play,
    title: "Send traffic through it",
    body: "Press play and drag the offered-load slider. Requests flow across the canvas while every component reports its load, queue, and latency.",
  },
  {
    icon: Bug,
    title: "Break it, then fix it",
    body: "Crash a server or slow a dependency. Watch the failure spread, add a circuit breaker or replicas, and run it again to see the difference.",
  },
];

const TAB_GROUPS: ReadonlyArray<{ id: string; label: string; categories: string[] }> = [
  { id: "compute", label: "Compute", categories: ["Compute"] },
  { id: "networking", label: "Networking", categories: ["Networking"] },
  { id: "data", label: "Data & storage", categories: ["Databases", "Caching", "Storage"] },
  { id: "messaging", label: "Messaging", categories: ["Messaging"] },
  { id: "reliability", label: "Reliability", categories: ["Reliability"] },
  { id: "observability", label: "Observability", categories: ["Observability"] },
  { id: "ai", label: "AI infrastructure", categories: ["AI Infrastructure"] },
];

const COMPONENT_GROUPS = TAB_GROUPS.map((group) => ({
  ...group,
  items: componentRegistry.filter((component) => group.categories.includes(component.category)),
})).filter((group) => group.items.length > 0);

const METRICS: ReadonlyArray<{ term: string; definition: string }> = [
  { term: "p95 latency", definition: "The slow tail. 95% of requests finish within this time." },
  { term: "Goodput", definition: "Requests that complete successfully, per second." },
  { term: "Failing", definition: "The share of requests that end in failure." },
  { term: "Lost", definition: "Requests dropped before they complete." },
];

const MCP_TOOLS: ReadonlyArray<{ name: string; description: string }> = [
  { name: "list_components", description: "read the registry" },
  { name: "get_component", description: "one definition" },
  { name: "create_design", description: "compose nodes and edges" },
  { name: "validate_design", description: "check the graph" },
  { name: "simulate_design", description: "run the engine" },
];

const FAQS: ReadonlyArray<{ question: string; answer: string }> = [
  {
    question: "Do I need an account?",
    answer:
      "No. Buildsys runs in your browser and stores your designs on this device. There is no sign-in and nothing to sync.",
  },
  {
    question: "Is the simulation real?",
    answer:
      "Yes. One simulation engine drives the live canvas and batch runs. Given the same design and seed, both produce the same numbers.",
  },
  {
    question: "What happens to my designs?",
    answer:
      "They are saved in browser storage on this device and restored when you return. Clearing site data removes them.",
  },
  {
    question: "Can I break a design on purpose?",
    answer:
      "Yes, and you should. Inject crashes and slowdowns, overload a component, then add capacity or a circuit breaker and compare the runs.",
  },
];

export default function Landing() {
  const [tab, setTab] = useState(COMPONENT_GROUPS[0]?.id ?? "compute");

  return (
    <div className="landing">
      <a className="landing-skip" href="#main-content">
        Skip to content
      </a>

      <header className="landing-nav">
        <div className="landing-wrap landing-nav-inner">
          <Link href="/" className="landing-brand" aria-label="Buildsys home">
            <BrandMark size={26} />
            <span>Buildsys</span>
          </Link>
          <nav aria-label="Page sections">
            <a href="#how">How it works</a>
            <a href="#components">Components</a>
            <a href="#mcp">MCP</a>
            <a href="#faq">FAQ</a>
          </nav>
          <Link href="/workspace" className="ui-button ui-button--primary landing-nav-cta">
            Open the canvas
          </Link>
        </div>
      </header>

      <main id="main-content">
        <section className="landing-hero">
          <div className="landing-wrap">
            <div data-enter>
              <SurfaceLabel className="landing-eyebrow">System design, by building</SurfaceLabel>
            </div>
            <h1 data-enter style={{ animationDelay: "60ms" }}>
              Build systems to
              <br />
              understand them.
            </h1>
            <p className="landing-hero-sub" data-enter style={{ animationDelay: "130ms" }}>
              Buildsys puts a working architecture canvas in your browser. Assemble components,
              send live traffic through them, and watch queues form, bottlenecks bite, and faults
              propagate — then fix the design and run it again.
            </p>
            <div className="landing-hero-actions" data-enter style={{ animationDelay: "200ms" }}>
              <Link href="/workspace" className="ui-button ui-button--primary landing-button-lg">
                Open the canvas
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <a href="#how" className="ui-button ui-button--secondary landing-button-lg">
                See how it works
              </a>
            </div>
            <p className="landing-hero-fact" data-enter style={{ animationDelay: "260ms" }}>
              Live canvas · Batch runs · MCP server
            </p>
            <HeroStage />
          </div>
        </section>

        <section className="landing-section" id="how" aria-labelledby="how-title">
          <div className="landing-wrap">
            <div className="landing-section-head">
              <SurfaceLabel className="landing-eyebrow">How it works</SurfaceLabel>
              <h2 id="how-title">From empty canvas to measured result</h2>
            </div>
            <ol className="landing-steps">
              {STEPS.map((step, index) => {
                const Icon = step.icon;
                return (
                  <li key={step.title}>
                    <div className="landing-step-top">
                      <span className="landing-step-number">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="landing-node-chip" aria-hidden="true">
                        <Icon size={15} />
                      </span>
                    </div>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        <section className="landing-section" id="components" aria-labelledby="components-title">
          <div className="landing-wrap">
            <div className="landing-section-head">
              <SurfaceLabel className="landing-eyebrow">Component library</SurfaceLabel>
              <h2 id="components-title">Components with behaviour attached</h2>
              <p>
                Every component in the library is simulated, not just drawn. Select one in the
                canvas to read what it does, why it exists, and how it fails.
              </p>
            </div>
            <TabsRoot
              className="landing-tabs"
              value={tab}
              onValueChange={(value) => setTab(String(value))}
            >
              <TabsList aria-label="Component categories">
                {COMPONENT_GROUPS.map((group) => (
                  <TabsTab key={group.id} value={group.id}>
                    {group.label}
                  </TabsTab>
                ))}
                <TabsIndicator />
              </TabsList>
              {COMPONENT_GROUPS.map((group) => (
                <TabsPanel key={group.id} value={group.id}>
                  <ul className="landing-component-list">
                    {group.items.map((component) => (
                      <li key={component.type}>
                        <span className="landing-component-name">{component.name}</span>
                        <span className="landing-component-desc">{component.description}</span>
                      </li>
                    ))}
                  </ul>
                </TabsPanel>
              ))}
            </TabsRoot>
          </div>
        </section>

        <section className="landing-section" id="mcp" aria-labelledby="mcp-title">
          <div className="landing-wrap landing-mcp-grid">
            <div>
              <SurfaceLabel className="landing-eyebrow">MCP server</SurfaceLabel>
              <h2 id="mcp-title">Your agent can build the design too</h2>
              <p className="landing-section-copy">
                Buildsys ships a local MCP server, so Claude Desktop, Cursor, OpenCode or any MCP
                host can list components, compose a design, validate it and simulate it with the
                same engine as the canvas.
              </p>
            </div>
            <div className="landing-terminal">
              <div className="landing-terminal-bar" aria-hidden="true">
                <span />
                <span />
                <span />
                <em>buildsys mcp</em>
              </div>
              <div className="landing-terminal-body">
                <p>
                  <span className="landing-terminal-prompt">$</span> pnpm mcp
                </p>
                <p className="landing-terminal-dim"># stdio, ready for your MCP host</p>
                <ul>
                  {MCP_TOOLS.map((tool) => (
                    <li key={tool.name}>
                      <code>{tool.name}</code>
                      <span>{tool.description}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        <section className="landing-section" id="simulation" aria-labelledby="simulation-title">
          <div className="landing-wrap">
            <div className="landing-section-head">
              <SurfaceLabel className="landing-eyebrow">Simulation</SurfaceLabel>
              <h2 id="simulation-title">Numbers you can defend</h2>
              <p>
                The live canvas and batch runs use the same engine and the same topology, so the
                numbers agree. Same design, same seed, same result — every run is deterministic.
              </p>
            </div>
            <dl className="landing-metrics">
              {METRICS.map((metric) => (
                <div key={metric.term}>
                  <dt>{metric.term}</dt>
                  <dd>{metric.definition}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="landing-section landing-section-alt" aria-labelledby="learn-title">
          <div className="landing-wrap landing-learn-grid">
            <div>
              <SurfaceLabel className="landing-eyebrow">Guided lessons</SurfaceLabel>
              <h2 id="learn-title">Learn by predicting</h2>
              <p className="landing-section-copy">
                A lesson hands you a design and a question. Make a prediction, run the simulation,
                and see how close you were. Leaving a lesson keeps its last design on your canvas.
              </p>
            </div>
            <div id="faq">
              <SurfaceLabel className="landing-eyebrow">Questions</SurfaceLabel>
              <h2 className="landing-faq-title">Before you build</h2>
              {FAQS.map((faq, index) => (
                <AccordionSection key={faq.question} title={faq.question} defaultOpen={index === 0}>
                  <p>{faq.answer}</p>
                </AccordionSection>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-cta" aria-labelledby="cta-title">
          <div className="landing-wrap">
            <div className="landing-cta-mark" aria-hidden="true">
              <BrandMark size={44} />
            </div>
            <h2 id="cta-title">Start with an empty canvas.</h2>
            <p>No account. Your designs stay in this browser.</p>
            <Link href="/workspace" className="ui-button ui-button--primary landing-button-lg">
              Open the canvas
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-wrap">
          <div className="landing-footer-main">
            <div>
              <Link href="/" className="landing-brand" aria-label="Buildsys home">
                <BrandMark size={24} />
                <span>Buildsys</span>
              </Link>
              <p>Learn system design by building systems, not just reading about them.</p>
            </div>
            <nav aria-label="Footer">
              <Link href="/workspace">Open the canvas</Link>
              <a href="#components">Components</a>
              <a href="#mcp">MCP server</a>
              <a href="#simulation">Simulation</a>
            </nav>
          </div>
          <div className="landing-footer-bottom">
            <span>© 2026 Buildsys</span>
            <span>Runs in your browser</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
