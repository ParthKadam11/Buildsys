"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { ArrowUpRight, Monitor } from "lucide-react";
import Navbar from "../../features/landing/Navbar";
import Footer from "../../features/landing/Footer";
import DocsSidebar from "../../features/landing/DocsSidebar";
import { COMPONENT_CATEGORIES } from "../../features/landing/componentData";
import CodeBlock from "../../components/ui/code-block";
import "../../features/landing/landing.css";

const MCP_TOOLS = [
  { name: "list_components", desc: "List placeable components" },
  { name: "get_component", desc: "One component in depth" },
  { name: "create_design", desc: "Compose nodes and edges" },
  { name: "validate_design", desc: "Check the graph" },
  { name: "simulate_design", desc: "Run the engine" },
] as const;

function subscribeView(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function viewFromUrl(): string {
  const requested = new URLSearchParams(window.location.search).get("view");
  if (requested === "workspace" || requested === "mcp") return requested;
  if (requested && COMPONENT_CATEGORIES.some((c) => c.name === requested)) return requested;
  return "workspace";
}

export default function DocsPage() {
  // Blog pages link back here with ?view=<category> so the matching
  // sidebar section opens on arrival; sidebar clicks pick a view locally.
  const urlView = useSyncExternalStore(subscribeView, viewFromUrl, () => "workspace");
  const [picked, setPicked] = useState<string | null>(null);
  const view = picked ?? urlView;

  const activeCategory = COMPONENT_CATEGORIES.find((c) => c.name === view);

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
            <p className="landing-docs-sub">Open the hosted workspace, connect your agent over MCP, or pick a component to learn from.</p>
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

              {activeCategory && (
                <section className="landing-docs-section">
                  <h2>{activeCategory.name}</h2>
                  <p>Every component in this category has its own page. Open one to see what it does, when to reach for it, and how it behaves under load.</p>
                  <div className="landing-builds-grid landing-docs-builds-grid" key={activeCategory.name}>
                    {activeCategory.entries.map((entry, i) => (
                      <Link
                        key={entry.slug}
                        href={`/docs/components/${entry.slug}`}
                        className="landing-build-card"
                        style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
                      >
                        <span className="landing-build-card-top">
                          <span className="landing-build-card-kind">{activeCategory.name}</span>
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
