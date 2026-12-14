"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Asterisk,
  Bot,
  Check,
  Code2,
  Database,
  Link2,
  MessageSquare,
  Monitor,
  MousePointer2,
  Plus,
  Server,
  Terminal,
} from "lucide-react";

const MCP_URL = "https://mcp.buildsys.xyz";

const AGENTS = [
  { label: "Claude", tone: "claude", Icon: Asterisk },
  { label: "Cursor", tone: "cursor", Icon: MousePointer2 },
  { label: "OpenCode", tone: "opencode", Icon: Code2 },
  { label: "ChatGPT", tone: "chatgpt", Icon: MessageSquare },
] as const;

const RETURN_NODES = [
  { label: "Client", Icon: Monitor },
  { label: "Server", Icon: Server },
  { label: "Database", Icon: Database },
] as const;

const TOOLS = [
  { name: "list_components", desc: "list placeable components" },
  { name: "get_component", desc: "one component in depth" },
  { name: "create_design", desc: "compose nodes and edges" },
  { name: "validate_design", desc: "check the graph" },
  { name: "simulate_design", desc: "run the engine" },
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
            <div className="landing-mcp-agentrail" aria-label="Compatible agents">
              {AGENTS.map((agent) => (
                <span key={agent.tone} className="landing-mcp-agentchip" data-agent={agent.tone}>
                  <span className="landing-mcp-agentmark" aria-hidden="true">
                    <agent.Icon size={13} />
                  </span>
                  {agent.label}
                </span>
              ))}
              <span className="landing-mcp-agentchip is-more">
                <span className="landing-mcp-agentmark" aria-hidden="true">
                  <Plus size={13} />
                </span>
                Any MCP host
              </span>
            </div>
            <p className="landing-mcp-linkpill">
              <Link2 size={15} aria-hidden="true" />
              <span>{MCP_URL}</span>
              <span className="landing-mcp-endpoint-state">
                <Check size={13} aria-hidden="true" /> Connected
              </span>
            </p>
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
            <div className="landing-mcp-chat">
              <div className="landing-mcp-msg is-user">
                <p className="landing-mcp-bubble">Design a checkout with retries and cache. Simulate 400 req/s.</p>
              </div>
              <div className="landing-mcp-msg is-agent">
                <span className="landing-mcp-agentavatar" aria-hidden="true">
                  <Bot size={14} />
                </span>
                <div className="landing-mcp-agentbody">
                  <p className="landing-mcp-agentbubble">Building your checkout in Buildsys.</p>
                  <div className="landing-mcp-toolcalls" aria-hidden="true">
                    <code>create_design</code>
                    <code>validate_design</code>
                    <code>simulate_design</code>
                  </div>
                </div>
              </div>
              <div className="landing-mcp-composer" aria-hidden="true">
                <span>Ask for a system</span>
                <span className="landing-mcp-send">
                  <ArrowUp size={14} />
                </span>
              </div>
            </div>
          </article>

          <article className="landing-mcp-tile" data-span="5" data-tone="tools" style={{ transitionDelay: "270ms" }}>
            <TileHead step="03" title="Your agent works" />
            <ol className="landing-mcp-toolstack">
              {TOOLS.map((tool, i) => (
                <li key={tool.name} className="landing-mcp-toolrow" style={{ animationDelay: `${i * 90}ms` }}>
                  <span className="landing-mcp-tool-num">{String(i + 1).padStart(2, "0")}</span>
                  <code>{tool.name}</code>
                  <span className="landing-mcp-tool-desc">{tool.desc}</span>
                  <Check size={13} aria-hidden="true" className="landing-mcp-tool-done" />
                </li>
              ))}
            </ol>
          </article>

          <article className="landing-mcp-tile" data-span="3" data-tone="result" style={{ transitionDelay: "360ms" }}>
            <TileHead step="04" title="Design returned" />
            <div className="landing-mcp-return" aria-label="Returned design preview">
              <div className="landing-mcp-return-bar">
                <span className="landing-mcp-return-check" aria-hidden="true">
                  <Check size={12} />
                </span>
                <code>checkout.buildsys</code>
                <span>Saved</span>
              </div>
              <div className="landing-mcp-return-flow" aria-hidden="true">
                {RETURN_NODES.map((node) => (
                  <span key={node.label} className="landing-mcp-return-point">
                    <span className="landing-mcp-return-node">
                      <node.Icon size={14} />
                    </span>
                    {node.label}
                  </span>
                ))}
              </div>
              <p className="landing-mcp-return-meta">3 nodes · validated · simulated</p>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
