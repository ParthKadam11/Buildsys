"use client";

import { useState } from "react";
import { Database, Eye, Gauge, Hammer, Layers, Monitor } from "lucide-react";
import { useSlidingPill } from "../../components/ui/sliding-pill";
import { SubtleNumber } from "../../components/ui/subtle-number";
import { SwapText } from "../../components/ui/swap-text";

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

const formatPercent = (value: number) => `${value}%`;

/** `cachedDbLoadPct`: engine-measured database load with the cache, as a share of the load without it. */
export default function LearnSection({ cachedDbLoadPct }: { cachedDbLoadPct: number | null }) {
  const [cacheOn, setCacheOn] = useState(true);
  const dbLoadPct = cacheOn ? cachedDbLoadPct : 100;
  const { barRef, pillRef, setItemRef } = useSlidingPill(cacheOn ? 1 : 0, 2);

  return (
    <section id="learn" className="landing-learn" aria-labelledby="learn-title">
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

          <div className="landing-learn-scene" data-cache={cacheOn ? "on" : "off"} aria-label="Lesson preview: Cache aside">
            <div className="landing-learn-scene-bar">
              <span className="landing-learn-scene-kind">Example</span>
              <strong>Cache aside</strong>
              <span className="landing-learn-scene-step">Step 2 of 4</span>
            </div>
            <div className="landing-learn-nodes">
              {SCENE_NODES.map((node, i) => (
                <span key={node.label} className="landing-learn-node-wrap">
                  {i > 0 ? <span className="landing-learn-wire" aria-hidden="true" /> : null}
                  <span
                    className="landing-learn-node"
                    data-node={node.label}
                    data-dim={node.label === "Database" && cacheOn ? true : undefined}
                    data-active={node.label === "Cache" && cacheOn ? true : undefined}
                  >
                    <node.Icon size={13} aria-hidden="true" />
                    {node.label}
                  </span>
                </span>
              ))}
            </div>
            <p className="landing-learn-question">
              <SwapText
                text={cacheOn ? "Most reads stop at the cache. The database only sees misses." : "Every request hits the database first."}
              />
            </p>
            <div className="landing-learn-choices" role="group" aria-label="Cache" ref={barRef}>
              <span ref={pillRef} className="t-tabs-pill landing-learn-choice-pill" aria-hidden="true" />
              <button
                ref={setItemRef(0)}
                type="button"
                className="landing-learn-choice"
                data-selected={!cacheOn || undefined}
                aria-pressed={!cacheOn}
                onClick={() => setCacheOn(false)}
              >
                Cache off
              </button>
              <button
                ref={setItemRef(1)}
                type="button"
                className="landing-learn-choice"
                data-selected={cacheOn || undefined}
                aria-pressed={cacheOn}
                onClick={() => setCacheOn(true)}
              >
                Cache on
              </button>
            </div>
            {dbLoadPct !== null ? (
              <div className="landing-learn-meter">
                <span className="landing-learn-meter-label">DB load</span>
                <span className="landing-learn-meter-track" aria-hidden="true">
                  <span className="landing-learn-meter-fill" style={{ transform: `scaleX(${dbLoadPct / 100})` }} />
                </span>
                <SubtleNumber className="landing-learn-meter-value" value={dbLoadPct} format={formatPercent} />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
