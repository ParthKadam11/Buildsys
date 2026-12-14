"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Box, ChevronLeft, ChevronRight } from "lucide-react";
import { SHOT_ICONS } from "./Landing";
import { componentRegistry } from "../../lib/registry";

export default function LibrarySection() {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);

  // Auto-circulate through components every 4s; pause on hover.
  useEffect(() => {
    if (hovered) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % componentRegistry.length), 4000);
    return () => clearInterval(timer);
  }, [hovered]);

  const prev = () => setIndex((i) => (i - 1 + componentRegistry.length) % componentRegistry.length);
  const next = () => setIndex((i) => (i + 1) % componentRegistry.length);

  return (
    <section className="landing-library" aria-labelledby="library-title" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <div className="landing-wrap landing-library-inner">
        <div className="landing-library-head">
          <span className="landing-eyebrow">Component library</span>
          <h2 id="library-title">Components</h2>
          <p className="landing-library-sub">
            Everything you need to design systems: components, wires, and simulation knobs,
            all measured by the same engine.
          </p>
        </div>

        <div className="landing-library-track">
          {componentRegistry.map((component, i) => {
            const active = i === index;
            const Icon = SHOT_ICONS[component.icon] ?? Box;
            return (
              <Link
                key={component.type}
                href="/workspace"
                className={`landing-library-card ${active ? "is-active" : ""}`}
                aria-label={`Explore ${component.name}`}
                style={{ transitionDelay: `${i * 40}ms` }}
              >
                <span className="landing-library-card-chip">
                  <Icon size={12} />
                </span>
                <span className="landing-library-card-category">{component.category}</span>
                <h3 className="landing-library-card-title">{component.name}</h3>
                <p className="landing-library-card-description">{component.description}</p>
              </Link>
            );
          })}
        </div>

        <button className="landing-library-nav landing-library-nav-prev" onClick={prev} aria-label="Previous components">
          <ChevronLeft size={14} />
        </button>
        <button className="landing-library-nav landing-library-nav-next" onClick={next} aria-label="Next components">
          <ChevronRight size={14} />
        </button>

        <div className="landing-library-cta">
          <Link href="/workspace" className="ui-button ui-button--primary landing-library-button">
            Open the canvas
            <span className="landing-library-arrow" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 4L10 8M10 8L6 12" />
              </svg>
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
