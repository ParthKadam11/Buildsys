"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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
import { SwapText } from "../../components/ui/swap-text";
const MCP_URL = "https://mcp.buildsys.xyz";

// Coding-agent avatar images from icons.lobehub.com (@lobehub/icons-static-avatar),
// self-hosted under /lobe-icons.
const AGENTS = [
  { tone: "claudecode", label: "Claude Code", src: "/lobe-icons/claudecode.webp" },
  { tone: "codex", label: "Codex", src: "/lobe-icons/codex.webp" },
  { tone: "cursor", label: "Cursor", src: "/lobe-icons/cursor.webp" },
  { tone: "geminicli", label: "Gemini CLI", src: "/lobe-icons/geminicli.webp" },
] as const;

function AgentMark({
  tone,
  src,
  label,
  onMouseEnter,
}: {
  tone: string;
  src: string;
  label: string;
  onMouseEnter?: () => void;
}) {
  return (
    <span className="landing-mcp-agentmark t-avatar" data-agent={tone} aria-hidden="true" onMouseEnter={onMouseEnter}>
      {/* eslint-disable-next-line @next/next/no-img-element -- LobeHub avatar webp, fixed 24px display size */}
      <img src={src} alt={label} width={34} height={34} loading="lazy" decoding="async" />
    </span>
  );
}

const RETURN_NODES = [
  { label: "Client", Icon: Monitor },
  { label: "Server", Icon: Server },
  { label: "Database", Icon: Database },
] as const;

const TOOLS = [
  { name: "list_components", desc: "list components" },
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
  const agentRailRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);

  const setAgentShifts = useCallback((activeIdx: number | null, phase: "in" | "out") => {
    const root = agentRailRef.current;
    if (!root) return;
    const cs = getComputedStyle(root);
    const num = (name: string, fallback: number) => {
      const value = parseFloat(cs.getPropertyValue(name));
      return Number.isFinite(value) ? value : fallback;
    };
    const ease = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;

    const lift = -num("--distance-micro", 4);
    const falloff = 0.45;
    const scale = 1.05;
    const timing =
      phase === "out"
        ? ease("--ease-bounce-strong", "cubic-bezier(0.34, 3.85, 0.64, 1)")
        : ease("--ease-smooth-out", "cubic-bezier(0.22, 1, 0.36, 1)");

    root.querySelectorAll<HTMLElement>(".t-avatar").forEach((el, i) => {
      el.style.transitionTimingFunction = timing;
      if (activeIdx == null) {
        el.style.setProperty("--shift", "0px");
        el.style.setProperty("--scale-active", "1");
        return;
      }
      const distance = Math.abs(i - activeIdx);
      el.style.setProperty("--shift", `${(lift * Math.pow(falloff, distance)).toFixed(3)}px`);
      el.style.setProperty("--scale-active", i === activeIdx ? String(scale) : "1");
    });
  }, []);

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
              ref={agentRailRef}
              className="landing-mcp-agentrail"
              role="img"
              aria-label="Compatible with Claude Code, Codex, Cursor, and Gemini CLI"
              onMouseLeave={() => setAgentShifts(null, "out")}
            >
              {AGENTS.map((agent, index) => (
                <AgentMark
                  key={agent.tone}
                  tone={agent.tone}
                  src={agent.src}
                  label={agent.label}
                  onMouseEnter={() => setAgentShifts(index, "in")}
                />
              ))}
              <span
                className="landing-mcp-agentmore t-avatar"
                aria-hidden="true"
                onMouseEnter={() => setAgentShifts(AGENTS.length, "in")}
              >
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
                <span className="t-icon-swap landing-mcp-copyicon" data-state={copied ? "b" : "a"} aria-hidden="true">
                  <span className="t-icon" data-icon="a">
                    <Copy size={14} />
                  </span>
                  <span className="t-icon" data-icon="b">
                    <Check size={14} />
                  </span>
                </span>
                <SwapText text={copied ? "Copied" : "Copy"} />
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
            <TileHead step="02" title="Ask it to create a workflow with Buildsys" />
            <div className="landing-mcp-chat">
              <div className="landing-mcp-msg is-user">
                <p className="landing-mcp-bubble">Design a checkout with retries and cache. Simulate 400 req/s.</p>
              </div>
              <div className="landing-mcp-msg is-agent">
                <span className="landing-mcp-agentavatar" aria-hidden="true">
                  {/* eslint-disable-next-line @next/next/no-img-element -- LobeHub GrokBot avatar webp */}
                  <img src="/lobe-icons/grokbot.webp" alt="Grok" width={24} height={24} loading="lazy" decoding="async" />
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
                <code>checkout</code>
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
              <p className="landing-mcp-return-meta">3 nodes · validated</p>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
