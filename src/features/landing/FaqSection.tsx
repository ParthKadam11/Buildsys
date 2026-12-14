import { Plus } from "lucide-react";

const FAQS = [
  {
    q: "What is Buildsys?",
    a: "A canvas-first workspace for learning system design by building. Drag components from the library onto the canvas, wire them together, tune them in the inspector, and run a real simulation.",
  },
  {
    q: "Do I need an account?",
    a: "No. The workspace runs entirely in your browser and your layout is saved locally on your device.",
  },
  {
    q: "Do I need a big screen?",
    a: "Yes. The workspace is built for desktop and laptop screens. On smaller screens this page shows a notice instead of the app.",
  },
  {
    q: "Can my AI agent use Buildsys?",
    a: "Yes. The MCP server lets hosts such as Claude Code, Cursor, and OpenCode list components, compose designs, validate them, and run simulations with the same engine. Connect to mcp.buildsys.xyz or run pnpm mcp locally.",
  },
  {
    q: "What does the simulation measure?",
    a: "Latency percentiles, queueing, throughput, and failures from the actual topology you built, not estimates from a textbook diagram.",
  },
  {
    q: "Can I run it locally?",
    a: "Yes. Run pnpm install and pnpm dev, then open the workspace at /workspace. The source is on GitHub.",
  },
] as const;

export default function FaqSection() {
  return (
    <section id="faq" className="landing-faq" aria-labelledby="faq-title">
      <div className="landing-wrap landing-faq-inner">
        <div className="landing-faq-head">
          <span className="landing-eyebrow">FAQ</span>
          <h2 id="faq-title">Common questions</h2>
        </div>

        <div className="landing-faq-list">
          {FAQS.map((faq) => (
            <details key={faq.q} className="landing-faq-item">
              <summary className="landing-faq-summary">
                <span>{faq.q}</span>
                <Plus size={16} aria-hidden="true" className="landing-faq-icon" />
              </summary>
              <p className="landing-faq-answer">{faq.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
