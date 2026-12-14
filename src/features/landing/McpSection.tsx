"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Bot,
  Check,
  Database,
  Hammer,
  Link2,
  List,
  MessageSquare,
  Monitor,
  Play,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { MorphText } from "../../components/ui/morph-text";

const MCP_URL = "https://mcp.buildsys.xyz";
const HOSTS = ["Claude", "Cursor", "OpenCode", "Any MCP host"];

const TOOLS = [
  { name: "list_components", Icon: List, desc: "list placeable components" },
  { name: "get_component", Icon: BookOpen, desc: "one component in depth" },
  { name: "create_design", Icon: Hammer, desc: "compose nodes and edges" },
  { name: "validate_design", Icon: ShieldCheck, desc: "check the graph" },
  { name: "simulate_design", Icon: Play, desc: "run the engine" },
] as const;

function TileHead({ step, title }: { step: string; title: string }) {
  return (
    <div className="landing-mcp-tile-head">
      <span className="landing-mcp-step">{step}</span>
      <h3>{title}</h3>
    </div>
  );
}

export default function McpSection() {
  const sectionRef = useRef<HTMLElement>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={sectionRef}
      id="mcp"
      className="landing-mcp"
      aria-labelledby="mcp-title"
      data-inview={inView || undefined}
    >
      <div className="landing-wrap landing-mcp-inner">
        <div className="landing-mcp-head">
          <span className="landing-eyebrow">Model Context Protocol</span>
          <h2 id="mcp-title">Use MCP</h2>
          <p className="landing-mcp-sub">Connect a host once. Then describe the system you want in plain words.</p>
        </div>

        <div className="landing-mcp-grid">
          <article className="landing-mcp-tile" data-span="7" data-tone="connect" style={{ transitionDelay: "0ms" }}>
            <TileHead step="01" title="Connect" />
            <p className="landing-mcp-linkpill">
              <Link2 size={16} aria-hidden="true" />
              <span>{MCP_URL}</span>
            </p>
            <p className="landing-mcp-hosts">{HOSTS.join("  ·  ")}</p>
          </article>

          <article className="landing-mcp-tile" data-span="5" data-tone="local" style={{ transitionDelay: "90ms" }}>
            <TileHead step="01" title="Or run it locally" />
            <div className="landing-mcp-terminal">
              <div className="landing-mcp-terminal-bar">
                <span className="landing-mcp-term-dots" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <Terminal size={12} aria-hidden="true" />
              </div>
              <p className="landing-mcp-command">
                <span className="landing-mcp-prompt">$</span> pnpm mcp{" "}
                <span className="landing-mcp-caret" aria-hidden="true" />
              </p>
              <p className="landing-mcp-terminal-line">
                <span className="landing-mcp-prompt">$</span> pnpm mcp:http
              </p>
            </div>
          </article>

          <article className="landing-mcp-tile" data-span="4" data-tone="ask" style={{ transitionDelay: "180ms" }}>
            <TileHead step="02" title="Ask" />
            <div className="landing-mcp-chatwin">
              <div className="landing-mcp-chatbar">
                <span className="landing-mcp-agents" aria-hidden="true">
                  <span>
                    <Bot size={11} />
                  </span>
                  <span>
                    <MessageSquare size={11} />
                  </span>
                  <span>
                    <Terminal size={11} />
                  </span>
                </span>
                <span className="landing-mcp-chatbar-label">Agent</span>
              </div>
              <p className="landing-mcp-bubble">Design a checkout with retries and cache. Simulate 400 req/s.</p>
              <div className="landing-mcp-agentrow">
                <p className="landing-mcp-agentbubble">Building it in Buildsys</p>
                <div className="landing-mcp-typing" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          </article>

          <article className="landing-mcp-tile" data-span="5" data-tone="tools" style={{ transitionDelay: "270ms" }}>
            <TileHead step="03" title="Your agent works" />
            <ol className="landing-mcp-toolstack">
              {TOOLS.map((tool, i) => (
                <li key={tool.name} className="landing-mcp-toolrow" style={{ animationDelay: `${i * 90}ms` }}>
                  <span className="landing-mcp-tool-num">{String(i + 1).padStart(2, "0")}</span>
                  <tool.Icon size={13} aria-hidden="true" />
                  <code>{tool.name}</code>
                  <span className="landing-mcp-tool-desc">{tool.desc}</span>
                  <Check size={13} aria-hidden="true" className="landing-mcp-tool-done" />
                </li>
              ))}
            </ol>
          </article>

          <article className="landing-mcp-tile" data-span="3" data-tone="result" style={{ transitionDelay: "360ms" }}>
            <TileHead step="04" title="Get a design back" />
            <p className="landing-mcp-delivered">
              <span className="landing-mcp-delivered-check">
                <Check size={12} aria-hidden="true" />
              </span>
              Design ready
            </p>
            <div className="landing-mcp-diagram" aria-hidden="true">
              <span>
                <Monitor size={12} /> Client
              </span>
              <span className="landing-mcp-diagram-line" />
              <span>
                <Server size={12} /> Server
              </span>
              <span className="landing-mcp-diagram-line" />
              <span>
                <Database size={12} /> Database
              </span>
            </div>
            <div className="landing-mcp-stats">
              <span>
                <strong>
                  <MorphText duration={900}>{inView ? "48,120" : "0"}</MorphText>
                </strong>{" "}
                arrived
              </span>
              <span>
                <strong>
                  <MorphText duration={900}>{inView ? "47,933" : "0"}</MorphText>
                </strong>{" "}
                completed
              </span>
              <span>
                <strong>
                  <MorphText duration={900}>{inView ? "187" : "0"}</MorphText>
                </strong>{" "}
                failed
              </span>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
