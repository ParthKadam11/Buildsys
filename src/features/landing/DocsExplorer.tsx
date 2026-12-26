"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight } from "lucide-react";
import Navbar from "./Navbar";
import Footer from "./Footer";
import DocsSidebar from "./DocsSidebar";
import { AI_COMPONENTS, FOUNDATION_COMPONENTS } from "./componentData";
import { SYSTEM_DESIGN_GUIDES } from "./guides";
import CodeBlock from "../../components/ui/code-block";
import "./landing.css";

const MCP_TOOLS = [
  { name: "list_components", desc: "List placeable components" },
  { name: "get_component", desc: "One component in depth" },
  { name: "create_design", desc: "Compose nodes and edges" },
  { name: "validate_design", desc: "Check the graph" },
  { name: "simulate_design", desc: "Run the engine" },
  { name: "get_simulation", desc: "Poll a background run" },
  { name: "design_from_infra", desc: "Build a design from infrastructure files" },
] as const;

function subscribeView(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function viewFromUrl(): string {
  const requested = new URLSearchParams(window.location.search).get("view");
  return requested === "mcp" || requested === "foundation" || requested === "ai" ? requested : "workspace";
}

export default function DocsExplorer() {
  // Blog pages link back here with ?view=<category> so the matching
  // sidebar section opens on arrival; sidebar clicks pick a view locally.
  const urlView = useSyncExternalStore(subscribeView, viewFromUrl, () => "workspace");
  const [picked, setPicked] = useState<string | null>(null);
  const view = picked ?? urlView;

  const buildView =
    view === "foundation"
      ? {
          title: "Foundational Components",
          kind: "Foundational",
          blurb: "The regular building blocks: compute, networking, data, caching, messaging, storage, reliability, and observability. Every component has its own page.",
          entries: FOUNDATION_COMPONENTS,
        }
      : view === "ai"
        ? {
            title: "AI Components",
            kind: "AI",
            blurb: "AI-related components for retrieval, inference, safety, evals, and training. Every component has its own page.",
            entries: AI_COMPONENTS,
          }
        : null;

  return (
    <div className="landing" id="top">
      <Navbar />

      <main id="main-content" className="landing-docs">
        <div className="landing-wrap landing-docs-inner">
          <div className="landing-docs-head">
            <span className="landing-eyebrow">Documentation</span>
            <h1 className="landing-docs-title">System design guides</h1>
            <p className="landing-docs-sub">Open the hosted workspace, connect your agent over MCP, or pick a component guide.</p>
          </div>

          <div className="landing-docs-layout">
            <DocsSidebar view={view} onSelect={setPicked} />

            <div className="landing-docs-content">
              {view === "workspace" && (
                <section className="landing-docs-section">
                  <h2>Workspace</h2>
                  <p>No installation and no account. The canvas is the product: drag components from the library, wire them together, tune typed configuration in the inspector, and watch the simulation engine answer with measured numbers. Your layout is saved in your browser.</p>
                  <Link href="/workspace" className="ui-button ui-button--primary landing-docs-cta">
                    Open workspace
                  </Link>
                  <h2>Guides</h2>
                  <p>Read a worked design, then build the same path on the canvas.</p>
                  <ul className="landing-blog-resources">
                    {SYSTEM_DESIGN_GUIDES.map((guide) => (
                      <li key={guide.slug}>
                        <Link href={`/docs/guides/${guide.slug}`}>
                          <span className="landing-blog-resource-text">
                            <span className="landing-blog-resource-title">{guide.title}</span>
                            <span className="landing-blog-resource-host">{guide.description}</span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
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

              {buildView && (
                <section className="landing-docs-section">
                  <h2>{buildView.title}</h2>
                  <p>{buildView.blurb}</p>
                  <div className="landing-builds-grid landing-docs-builds-grid" key={buildView.title}>
                    {buildView.entries.map((entry, i) => (
                      <Link
                        key={entry.slug}
                        href={`/docs/components/${entry.slug}`}
                        className="landing-build-card"
                        style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
                      >
                        <span className="landing-build-card-top">
                          <span className="landing-build-card-kind">{buildView.kind}</span>
                          <ArrowUpRight size={15} aria-hidden="true" className="landing-build-card-arrow" />
                        </span>
                        <span className="landing-build-card-title">{entry.name}</span>
                        <span className="landing-build-card-blurb">{entry.description}</span>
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
