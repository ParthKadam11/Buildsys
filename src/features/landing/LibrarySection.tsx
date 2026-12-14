"use client";

import Link from "next/link";
import { Box } from "lucide-react";
import { SHOT_ICONS } from "./Landing";
import { componentRegistry } from "../../lib/registry";

export default function LibrarySection() {
  return (
    <section className="landing-library" aria-labelledby="library-title">
      <div className="landing-wrap landing-library-inner">
        <div className="landing-library-head">
          <span className="landing-eyebrow">{componentRegistry.length} components</span>
          <h2 id="library-title">The library</h2>
          <p className="landing-library-sub">
            Everything you need to design systems — components, wires, and simulation knobs,
            all measured by the same engine.
          </p>
        </div>

        <div className="landing-library-grid">
          {componentRegistry.map((component) => {
            const Icon = SHOT_ICONS[component.icon] ?? Box;
            return (
              <a
                key={component.type}
                href="/workspace"
                className="landing-library-card"
                onMouseEnter={() => {}}
                onMouseLeave={() => {}}
              >
                <div className="landing-library-card-head">
                  <span className="landing-library-card-chip">
                    <Icon size={12} />
                  </span>
                  <span className="landing-library-card-category">
                    {component.category}
                  </span>
                </div>
                <h3 className="landing-library-card-title">{component.name}</h3>
                <p className="landing-library-card-description">
                  {component.description}
                </p>
              </a>
            );
          })}
        </div>

        <div className="landing-library-cta">
          <Link href="/workspace" className="ui-button ui-button--primary landing-library-button">
            Browse all in canvas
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
