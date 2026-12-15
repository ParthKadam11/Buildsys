import Link from "next/link";
import { Monitor } from "lucide-react";
import Navbar from "../../features/landing/Navbar";
import Footer from "../../features/landing/Footer";
import "../../features/landing/landing.css";

const SIDE_LINKS = [
  { label: "Run locally", href: "#run" },
  { label: "Workspace", href: "#workspace" },
  { label: "MCP server", href: "#mcp-server" },
  { label: "Simulate API", href: "#api" },
  { label: "Deploy", href: "#deploy" },
] as const;

const MCP_TOOLS = [
  { name: "list_components", desc: "List placeable components" },
  { name: "get_component", desc: "One component in depth" },
  { name: "create_design", desc: "Compose nodes and edges" },
  { name: "validate_design", desc: "Check the graph" },
  { name: "simulate_design", desc: "Run the engine" },
] as const;

function CodeBlock({ lines }: { lines: string[] }) {
  return (
    <div className="landing-docs-code" aria-label="Commands">
      {lines.map((line) => (
        <p key={line} className="landing-docs-code-line">
          <span className="landing-docs-prompt">$</span> {line}
        </p>
      ))}
    </div>
  );
}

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
            <p className="landing-docs-sub">Run Buildsys locally, open the workspace, or connect your agent over MCP.</p>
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
              <section id="run" className="landing-docs-section">
                <h2>Run locally</h2>
                <p>Clone the repository, install dependencies, and start the dev server. The site root is the landing page and the workspace is served at /workspace.</p>
                <CodeBlock lines={["pnpm install", "pnpm dev"]} />
              </section>

              <section id="workspace" className="landing-docs-section">
                <h2>Workspace</h2>
                <p>The canvas is the product: drag components from the library, wire them together, tune typed configuration in the inspector, and watch the simulation engine answer with measured numbers.</p>
                <Link href="/workspace" className="ui-button ui-button--primary landing-docs-cta">
                  Open workspace
                </Link>
              </section>

              <section id="mcp-server" className="landing-docs-section">
                <h2>MCP server</h2>
                <p>Connect an MCP host once, then describe the system you want in plain words. Use the hosted endpoint or run the server locally.</p>
                <div className="landing-docs-code" aria-label="MCP endpoint">
                  <p className="landing-docs-code-line">https://mcp.buildsys.xyz</p>
                </div>
                <CodeBlock lines={["pnpm mcp", "pnpm mcp:http"]} />
                <ol className="landing-docs-tools">
                  {MCP_TOOLS.map((tool) => (
                    <li key={tool.name} className="landing-docs-toolrow">
                      <code>{tool.name}</code>
                      <span>{tool.desc}</span>
                    </li>
                  ))}
                </ol>
              </section>

              <section id="api" className="landing-docs-section">
                <h2>Simulate API</h2>
                <p>The same simulation engine that powers the workspace is available over HTTP.</p>
                <div className="landing-docs-rows">
                  <div className="landing-docs-row">
                    <span className="landing-docs-method">POST</span>
                    <code>/api/simulate</code>
                    <span>Run the simulation engine on a design</span>
                  </div>
                  <div className="landing-docs-row">
                    <span className="landing-docs-method">GET</span>
                    <code>/api/health</code>
                    <span>Check the server is up</span>
                  </div>
                </div>
              </section>

              <section id="deploy" className="landing-docs-section">
                <h2>Deploy</h2>
                <p>Host the app on your own server with Docker Compose or systemd, with measured resource usage. The deployment guide ships in the repository under docs/DEPLOY.md.</p>
              </section>
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
