"use client";

import Link from "next/link";
import { useState } from "react";
import { Box } from "lucide-react";
import { SHOT_ICONS } from "./Landing";
import { componentRegistry } from "../../lib/registry";

const CATEGORIES = [...new Set(componentRegistry.map((entry) => entry.category))];

function countFor(category: string) {
  return componentRegistry.filter((entry) => entry.category === category).length;
}

export default function LibrarySection() {
  const [category, setCategory] = useState(CATEGORIES[0] ?? "Compute");
  const items = componentRegistry.filter((entry) => entry.category === category);

  return (
    <section id="library" className="landing-library" aria-labelledby="library-title">
      <div className="landing-wrap landing-library-inner">
        <div className="landing-library-head">
          <span className="landing-eyebrow">Browse the catalog</span>
          <h2 id="library-title">The library</h2>
          <p className="landing-library-sub">
            Open a component guide, then place it on the canvas. The engine measures the rest.
          </p>
        </div>

        <div className="landing-library-explorer">
          <div className="landing-library-rail" role="group" aria-label="Component categories">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                className="landing-library-cat"
                data-active={cat === category || undefined}
                aria-pressed={cat === category}
                onClick={() => setCategory(cat)}
              >
                <span>{cat}</span>
                <span className="landing-library-cat-count">{countFor(cat)}</span>
              </button>
            ))}
          </div>

          <div className="landing-library-panel" key={category} aria-label={`${category} components`}>
            {items.map((component, i) => {
              const Icon = SHOT_ICONS[component.icon] ?? Box;
              return (
                <Link
                  key={component.type}
                  href={`/docs/components/${component.type}`}
                  className="landing-library-item"
                  style={{ animationDelay: `${Math.min(i * 35, 240)}ms` }}
                >
                  <span className="landing-library-item-chip">
                    <Icon size={15} />
                  </span>
                  <span className="landing-library-item-text">
                    <span className="landing-library-item-title">{component.name}</span>
                    <span className="landing-library-item-description">{component.description}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
