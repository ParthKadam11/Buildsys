"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { LEARNING_PATH } from "../../vendor/sim/content/learningPath";

const KIND_LABEL = {
  example: "Example",
  challenge: "Challenge",
  incident: "Incident",
} as const;

const AI_PRODUCTS = [
  { name: "Design a doc Q&A copilot", blurb: "Retrieval quality first, then serving." },
  { name: "Design a coding assistant", blurb: "Generate, check, then apply code safely." },
  { name: "Design a moderation pipeline", blurb: "Score everything fast, queue the hard cases." },
  { name: "Design the search index", blurb: "Freshness, relevance, and scale tradeoffs." },
  { name: "Design a support agent", blurb: "Tools, guardrails, and human handoff." },
] as const;

export default function LearnSection() {
  const [trackId, setTrackId] = useState(LEARNING_PATH[0]?.id ?? "bottlenecks");
  const track = LEARNING_PATH.find((t) => t.id === trackId) ?? LEARNING_PATH[0];

  return (
    <section className="landing-learn" aria-labelledby="learn-title">
      <div className="landing-wrap landing-learn-inner">
        <div className="landing-learn-head">
          <span className="landing-eyebrow">Learn by building</span>
          <h2 id="learn-title">From first bottleneck to AI products</h2>
          <p className="landing-learn-sub">
            Guided tracks pair examples you watch with challenges you solve. Foundations first, then whole applied AI products.
          </p>
        </div>

        <div className="landing-learn-explorer">
          <div className="landing-learn-rail" role="group" aria-label="Learning tracks">
            {LEARNING_PATH.map((t) => (
              <button
                key={t.id}
                type="button"
                className="landing-library-cat landing-learn-cat"
                data-active={t.id === trackId || undefined}
                aria-pressed={t.id === trackId}
                onClick={() => setTrackId(t.id)}
              >
                <span>{t.title}</span>
                <span className="landing-library-cat-count">{t.steps.length}</span>
              </button>
            ))}
          </div>

          <div className="landing-learn-panel" key={track.id} aria-label={`${track.title} steps`}>
            <div className="landing-learn-panel-head">
              <h3>{track.title}</h3>
              <p>{track.about}</p>
            </div>
            <ol className="landing-learn-steps">
              {track.steps.map((step, i) => (
                <li
                  key={`${step.kind}-${step.id}`}
                  className="landing-learn-step"
                  style={{ animationDelay: `${Math.min(i * 35, 240)}ms` }}
                >
                  <span className="landing-learn-step-num">{String(i + 1).padStart(2, "0")}</span>
                  <span className="landing-learn-step-kind" data-kind={step.kind}>
                    {KIND_LABEL[step.kind]}
                  </span>
                  <span className="landing-learn-step-text">{step.learn}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="landing-learn-band">
          <h3 className="landing-learn-band-title">Then build AI products</h3>
          <div className="landing-learn-cards">
            {AI_PRODUCTS.map((product) => (
              <Link key={product.name} href="/workspace" className="landing-learn-card">
                <span className="landing-learn-card-head">
                  <span className="landing-learn-card-title">{product.name}</span>
                  <ArrowUpRight size={14} aria-hidden="true" className="landing-learn-card-arrow" />
                </span>
                <span className="landing-learn-card-blurb">{product.blurb}</span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
