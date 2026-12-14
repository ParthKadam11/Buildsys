"use client";

import { useState } from "react";
import { Database, Eye, Gauge, Hammer, Layers, Monitor } from "lucide-react";

const FEATURES = [
  {
    Icon: Eye,
    title: "Predict first",
    desc: "Call the number before you run it. Then watch the engine prove you wrong.",
  },
  {
    Icon: Hammer,
    title: "Break it yourself",
    desc: "Remove the cache, kill a region, and watch the outage land.",
  },
  {
    Icon: Gauge,
    title: "Read the measurement",
    desc: "p95, queues, and failures turn opinions into numbers.",
  },
] as const;

const SCENE_NODES = [
  { label: "Client", Icon: Monitor },
  { label: "Cache", Icon: Layers },
  { label: "Database", Icon: Database },
] as const;

const CHOICES = [
  { label: "12%", load: 12 },
  { label: "48%", load: 48 },
  { label: "96%", load: 96 },
] as const;

export default function LearnSection() {
  const [choice, setChoice] = useState(1);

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

        <div className="landing-learn-grid">
          <div className="landing-learn-features">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="landing-learn-feature">
                <span className="landing-learn-feature-chip">
                  <feature.Icon size={15} aria-hidden="true" />
                </span>
                <span className="landing-learn-feature-text">
                  <span className="landing-learn-feature-title">{feature.title}</span>
                  <span className="landing-learn-feature-desc">{feature.desc}</span>
                </span>
              </div>
            ))}
          </div>

          <div className="landing-learn-scene" aria-label="Lesson preview: Cache aside">
            <div className="landing-learn-scene-bar">
              <span className="landing-learn-scene-kind">Example</span>
              <strong>Cache aside</strong>
              <span className="landing-learn-scene-step">Step 2 of 4</span>
            </div>
            <div className="landing-learn-progress" aria-hidden="true">
              <span data-done="true" />
              <span data-done="true" />
              <span />
              <span />
            </div>
            <div className="landing-learn-nodes" aria-hidden="true">
              {SCENE_NODES.map((node, i) => (
                <span key={node.label} className="landing-learn-node-wrap">
                  {i > 0 ? <span className="landing-learn-wire" /> : null}
                  <span className="landing-learn-node">
                    <node.Icon size={13} />
                    {node.label}
                  </span>
                </span>
              ))}
            </div>
            <p className="landing-learn-question">Database load with the cache on ≈</p>
            <div className="landing-learn-choices" role="group" aria-label="Predicted database load">
              {CHOICES.map((option, i) => (
                <button
                  key={option.label}
                  type="button"
                  className="landing-learn-choice"
                  data-selected={i === choice || undefined}
                  aria-pressed={i === choice}
                  onClick={() => setChoice(i)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <div className="landing-learn-meter">
              <span className="landing-learn-meter-label">DB load</span>
              <span className="landing-learn-meter-track" aria-hidden="true">
                <span
                  className="landing-learn-meter-fill"
                  style={{ transform: `scaleX(${CHOICES[choice].load / 100})` }}
                />
              </span>
              <span className="landing-learn-meter-value">{CHOICES[choice].label}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
