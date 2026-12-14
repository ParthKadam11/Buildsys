"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  Copy,
  Database,
  Monitor,
  Plus,
  Server,
  Terminal,
} from "lucide-react";
import ClaudeCodeColor from "@lobehub/icons/es/ClaudeCode/components/Color";
import CodexColor from "@lobehub/icons/es/Codex/components/Color";
import CursorMono from "@lobehub/icons/es/Cursor/components/Mono";
import GeminiCLIColor from "@lobehub/icons/es/GeminiCLI/components/Color";
import GithubCopilotMono from "@lobehub/icons/es/GithubCopilot/components/Mono";
import WindsurfMono from "@lobehub/icons/es/Windsurf/components/Mono";
import ClineMono from "@lobehub/icons/es/Cline/components/Mono";
import OpenCodeMono from "@lobehub/icons/es/OpenCode/components/Mono";
import GrokBotMono from "@lobehub/icons/es/GrokBot/components/Mono";

const MCP_URL = "https://mcp.buildsys.xyz";

// Coding-agent icons from LobeHub (@lobehub/icons): Color variants where
// LobeHub ships them, Mono otherwise (coloured via CSS on the mark).
const AGENTS = [
  { tone: "claudecode", label: "Claude Code", Icon: ClaudeCodeColor },
  { tone: "codex", label: "Codex", Icon: CodexColor },
  { tone: "cursor", label: "Cursor", Icon: CursorMono },
  { tone: "geminicli", label: "Gemini CLI", Icon: GeminiCLIColor },
  { tone: "copilot", label: "GitHub Copilot", Icon: GithubCopilotMono },
  { tone: "windsurf", label: "Windsurf", Icon: WindsurfMono },
  { tone: "cline", label: "Cline", Icon: ClineMono },
  { tone: "opencode", label: "OpenCode", Icon: OpenCodeMono },
] as const;

function AgentMark({ tone, Icon }: { tone: string; Icon: (props: { size?: number }) => React.ReactNode }) {
  return (
    <span className="landing-mcp-agentmark" data-agent={tone} aria-hidden="true">
      <Icon size={20} />
    </span>
  );
}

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
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyMcpLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(MCP_URL);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = MCP_URL;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable: nothing to copy with */
      }
      textarea.remove();
    }
    setCopied(true);
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
  };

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
            <TileHead step="01" title="Connect to your agent" />
            <div
              className="landing-mcp-agentrail"
              role="img"
              aria-label="Compatible with Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot, Windsurf, Cline, and OpenCode"
            >
              {AGENTS.map((agent) => (
                <AgentMark key={agent.tone} tone={agent.tone} Icon={agent.Icon} />
              ))}
              <span className="landing-mcp-agentmore" aria-hidden="true">
                <Plus size={16} />
              </span>
            </div>
            <p className="landing-mcp-linkpill">
              <span>{MCP_URL}</span>
              <button
                type="button"
                className="landing-mcp-copybtn"
                onClick={copyMcpLink}
                aria-label="Copy MCP link"
                title="Copy MCP link"
                data-copied={copied || undefined}
              >
                <span key={copied ? "check" : "copy"} className="landing-mcp-copyicon" aria-hidden="true">
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                </span>
                {copied ? "Copied" : "Copy"}
              </button>
              <span className="landing-sr-only" role="status">
                {copied ? "MCP link copied" : ""}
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
                  <GrokBotMono size={15} color="#ffffff" />
                </span>
                <div className="landing-mcp-agentbody">
                  <p className="landing-mcp-agentbubble">Building your checkout in Buildsys.</p>
                </div>
              </div>
              <div className="landing-mcp-composer" aria-hidden="true">
                <span>Ask the agent</span>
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
            <div className="landing-mcp-return" role="img" aria-label="Returned design preview: checkout with Client, Server, and Database nodes">
              <div className="landing-mcp-return-bar">
                <span className="landing-mcp-return-check" aria-hidden="true">
                  <Check size={12} />
                </span>
                <code>checkout.buildsys</code>
                <span>Saved</span>
              </div>
              <div className="landing-mcp-return-flow" aria-hidden="true">
                {RETURN_NODES.map((node, i) => (
                  <div key={node.label} className="landing-mcp-return-step">
                    {i > 0 ? <span className="landing-mcp-return-wire" /> : null}
                    <span className="landing-mcp-return-node">
                      <node.Icon size={14} />
                      {node.label}
                      <i />
                    </span>
                  </div>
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
