import Link from "next/link";
import { Monitor } from "lucide-react";
import Navbar from "../../features/landing/Navbar";
import Footer from "../../features/landing/Footer";
import CodeBlock from "../../components/ui/code-block";
import "../../features/landing/landing.css";

const SIDE_LINKS = [
  { label: "Workspace", href: "#workspace" },
  { label: "MCP server", href: "#mcp-server" },
  { label: "Foundation builds", href: "#foundation-builds" },
  { label: "Applied AI builds", href: "#ai-builds" },
] as const;

const MCP_TOOLS = [
  { name: "list_components", desc: "List placeable components" },
  { name: "get_component", desc: "One component in depth" },
  { name: "create_design", desc: "Compose nodes and edges" },
  { name: "validate_design", desc: "Check the graph" },
  { name: "simulate_design", desc: "Run the engine" },
] as const;

export default function DocsPage() {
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
            <p className="landing-docs-sub">Open the hosted workspace, or connect your agent over MCP. Nothing to install.</p>
          </div>

          <div className="landing-docs-layout">
            <nav className="landing-docs-side" aria-label="Documentation sections">
              {SIDE_LINKS.map((link) => (
                <a key={link.href} href={link.href}>
                  {link.label}
                </a>
              ))}
            </nav>

            <div className="landing-docs-content">
              <section id="workspace" className="landing-docs-section">
                <h2>Workspace</h2>
                <p>No installation and no account. The canvas is the product: drag components from the library, wire them together, tune typed configuration in the inspector, and watch the simulation engine answer with measured numbers. Your layout is saved in your browser.</p>
                <Link href="/workspace" className="ui-button ui-button--primary landing-docs-cta">
                  Open workspace
                </Link>
              </section>

              <section id="mcp-server" className="landing-docs-section">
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

              <section id="foundation-builds" className="landing-docs-section">
                <h2>Foundation builds</h2>
                <p>Twenty-four guided builds that teach the classic vocabulary: bottlenecks, caching, queues, overload, failures, data at scale, correctness, and real systems like chat, streaming, and payments. Each one opens as a working design in the workspace.</p>
                <Link href="/#builds" className="ui-button ui-button--primary landing-docs-cta">
                  Browse foundation builds
                </Link>
              </section>

              <section id="ai-builds" className="landing-docs-section">
                <h2>Applied AI builds</h2>
                <p>Ten whole-product exercises that assemble the foundations into applied AI systems: a doc Q&amp;A copilot, a coding assistant, a moderation pipeline, a search index, and a support agent, each broken and rebuilt under measured constraints.</p>
                <Link href="/#builds" className="ui-button ui-button--primary landing-docs-cta">
                  Browse applied AI builds
                </Link>
              </section>

            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
