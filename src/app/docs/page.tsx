"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight, Monitor } from "lucide-react";
import Navbar from "../../features/landing/Navbar";
import Footer from "../../features/landing/Footer";
import CodeBlock from "../../components/ui/code-block";
import { PRESETS } from "../../vendor/sim/sim/presets";
import { QUESTIONS } from "../../vendor/sim/learn/interview/questions";
import "../../features/landing/landing.css";

type DocsView = "workspace" | "mcp" | "foundation" | "ai";

const SIDE_LINKS: Array<{ label: string; view: DocsView }> = [
  { label: "Workspace", view: "workspace" },
  { label: "MCP server", view: "mcp" },
  { label: "Foundation builds", view: "foundation" },
  { label: "Applied AI builds", view: "ai" },
];

const MCP_TOOLS = [
  { name: "list_components", desc: "List placeable components" },
  { name: "get_component", desc: "One component in depth" },
  { name: "create_design", desc: "Compose nodes and edges" },
  { name: "validate_design", desc: "Check the graph" },
  { name: "simulate_design", desc: "Run the engine" },
] as const;

const FOUNDATION_BUILDS = PRESETS.map((preset) => ({
  slug: preset.id,
  name: preset.name,
  blurb: preset.tagline,
}));

const AI_BUILDS = QUESTIONS.filter((q) => q.id.startsWith("ai-p")).map((q) => ({
  slug: q.id,
  name: q.name,
  blurb: q.blurb,
}));

function subscribeView(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function viewFromUrl(): DocsView {
  const requested = new URLSearchParams(window.location.search).get("view");
  return requested === "mcp" || requested === "foundation" || requested === "ai" ? requested : "workspace";
}

export default function DocsPage() {
  // Blog pages link back here with ?view=foundation|ai so the matching
  // sidebar section opens on arrival; sidebar clicks pick a view locally.
  const urlView = useSyncExternalStore(subscribeView, viewFromUrl, () => "workspace" as DocsView);
  const [picked, setPicked] = useState<DocsView | null>(null);
  const view = picked ?? urlView;
  const setView = setPicked;

  return (
    <div className="landing" id="top">
      <Navbar />

      <div className="landing-bigscreen" role="note">
        <span className="landing-bigscreen-chip" aria-hidden="true">
          <Monitor size={20} />
        </span>
        <p className="landing-bigscreen-title">Built for big screens</p>
        <p className="landing-bigscreen-text">
          The Buildsys workspace needs a desktop or laptop screen. Open this page on a larger display to use it.
        </p>
      </div>

      <main id="main-content" className="landing-docs">
        <div className="landing-wrap landing-docs-inner">
          <div className="landing-docs-head">
            <span className="landing-eyebrow">Documentation</span>
            <h1 className="landing-docs-title">Docs</h1>
            <p className="landing-docs-sub">Open the hosted workspace, connect your agent over MCP, or pick a build to learn from.</p>
          </div>

          <div className="landing-docs-layout">
            <nav className="landing-docs-side" aria-label="Documentation sections">
              {SIDE_LINKS.map((link) => (
                <button
                  key={link.view}
                  type="button"
                  aria-pressed={view === link.view}
                  onClick={() => setView(link.view)}
                >
                  {link.label}
                </button>
              ))}
            </nav>

            <div className="landing-docs-content">
              {view === "workspace" && (
                <section className="landing-docs-section">
                  <h2>Workspace</h2>
                  <p>No installation and no account. The canvas is the product: drag components from the library, wire them together, tune typed configuration in the inspector, and watch the simulation engine answer with measured numbers. Your layout is saved in your browser.</p>
                  <Link href="/workspace" className="ui-button ui-button--primary landing-docs-cta">
                    Open workspace
                  </Link>
                </section>
              )}

              {view === "mcp" && (
                <section className="landing-docs-section">
                  <h2>MCP server</h2>
                  <p>Connect an MCP host once, then describe the system you want in plain words. Use the hosted endpoint in your host configuration.</p>
                  <CodeBlock code="https://mcp.buildsys.xyz" label="MCP endpoint" />
                  <ol className="landing-docs-tools">
                    {MCP_TOOLS.map((tool) => (
                      <li key={tool.name} className="landing-docs-toolrow">
                        <code>{tool.name}</code>
                        <span>{tool.desc}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              {view === "foundation" && (
                <section className="landing-docs-section">
                  <h2>Foundation builds</h2>
                  <p>Twenty-four guided builds that teach the classic vocabulary: bottlenecks, caching, queues, overload, failures, data at scale, correctness, and real systems like chat, streaming, and payments. Each one opens as a working design in the workspace.</p>
                  <div className="landing-builds-grid landing-docs-builds-grid" key="foundation">
                    {FOUNDATION_BUILDS.map((build, i) => (
                      <Link
                        key={build.name}
                        href={`/docs/builds/${build.slug}`}
                        className="landing-build-card"
                        style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
                      >
                        <span className="landing-build-card-top">
                          <span className="landing-build-card-kind">Foundation</span>
                          <ArrowUpRight size={15} aria-hidden="true" className="landing-build-card-arrow" />
                        </span>
                        <span className="landing-build-card-title">{build.name}</span>
                        <span className="landing-build-card-blurb">{build.blurb}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {view === "ai" && (
                <section className="landing-docs-section">
                  <h2>Applied AI builds</h2>
                  <p>Ten whole-product exercises that assemble the foundations into applied AI systems: a doc Q&amp;A copilot, a coding assistant, a moderation pipeline, a search index, and a support agent, each broken and rebuilt under measured constraints.</p>
                  <div className="landing-builds-grid landing-docs-builds-grid" key="ai">
                    {AI_BUILDS.map((build, i) => (
                      <Link
                        key={build.name}
                        href={`/docs/builds/${build.slug}`}
                        className="landing-build-card"
                        style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
                      >
                        <span className="landing-build-card-top">
                          <span className="landing-build-card-kind">Applied AI</span>
                          <ArrowUpRight size={15} aria-hidden="true" className="landing-build-card-arrow" />
                        </span>
                        <span className="landing-build-card-title">{build.name}</span>
                        <span className="landing-build-card-blurb">{build.blurb}</span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
