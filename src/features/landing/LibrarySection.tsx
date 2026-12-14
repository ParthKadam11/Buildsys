"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties } from "react";
import { Box, ChevronLeft, ChevronRight } from "lucide-react";
import { SHOT_ICONS } from "./Landing";
import { componentRegistry } from "../../lib/registry";

const VISIBLE = 4;
const LOOP_ITEMS = [...componentRegistry, ...componentRegistry.slice(0, VISIBLE)];

export default function LibrarySection() {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [noAnim, setNoAnim] = useState(false);
  const total = componentRegistry.length;
  const displayIndex = index % total;

  useEffect(() => {
    if (hovered) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => setIndex((i) => i + 1), 3600);
    return () => clearInterval(timer);
  }, [hovered]);

  useEffect(() => {
    if (index !== total) return;
    const timer = setTimeout(() => {
      setNoAnim(true);
      setIndex(0);
    }, 580);
    return () => clearTimeout(timer);
  }, [index, total]);

  useEffect(() => {
    if (!noAnim) return;
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setNoAnim(false));
    });
    return () => {
      cancelAnimationFrame(outer);
      if (inner) cancelAnimationFrame(inner);
    };
  }, [noAnim]);

  const goPrev = () => {
    if (index > 0) {
      setIndex(index - 1);
      return;
    }
    setNoAnim(true);
    setIndex(total);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setNoAnim(false);
        setIndex(total - 1);
      });
    });
  };

  const goNext = () => setIndex((i) => i + 1);

  return (
    <section
      className="landing-library"
      aria-labelledby="library-title"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setHovered(true)}
      onBlurCapture={() => setHovered(false)}
    >
      <div className="landing-wrap landing-library-inner">
        <div className="landing-library-headrow">
          <div className="landing-library-head">
            <span className="landing-eyebrow">Component library</span>
            <h2 id="library-title">Components</h2>
          </div>
          <div className="landing-library-controls">
            <span className="landing-library-index" aria-hidden="true">
              {String(displayIndex + 1).padStart(2, "0")} / {total}
            </span>
            <button type="button" className="landing-library-navbtn" onClick={goPrev} aria-label="Previous components">
              <ChevronLeft size={16} />
            </button>
            <button type="button" className="landing-library-navbtn" onClick={goNext} aria-label="Next components">
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
        <p className="landing-library-sub">
          Everything you need to design systems: components, wires, and simulation knobs, all measured by the
          same engine.
        </p>

        <div className="landing-library-viewport">
          <div
            className="landing-library-track"
            data-no-anim={noAnim || undefined}
            style={{ "--lib-index": index } as CSSProperties}
          >
            {LOOP_ITEMS.map((component, i) => {
              const Icon = SHOT_ICONS[component.icon] ?? Box;
              const isClone = i >= total;
              const settings = Object.keys(component.defaultConfig).length;
              return (
                <Link
                  key={`${component.type}-${i}`}
                  href="/workspace"
                  className={`landing-library-card ${i === index ? "is-active" : ""}`}
                  aria-label={`Explore ${component.name}`}
                  aria-hidden={isClone || undefined}
                  tabIndex={isClone ? -1 : undefined}
                >
                  <span className="landing-library-card-head">
                    <span className="landing-library-card-chip">
                      <Icon size={14} />
                    </span>
                    <span className="landing-library-card-category">{component.category}</span>
                  </span>
                  <h3 className="landing-library-card-title">{component.name}</h3>
                  <p className="landing-library-card-description">{component.description}</p>
                  <span className="landing-library-card-meta">
                    {settings > 0 ? `${settings} setting${settings === 1 ? "" : "s"}` : "Ready to place"}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="landing-library-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${(displayIndex + 1) / total})` }} />
        </div>

        <div className="landing-library-cta">
          <Link href="/workspace" className="ui-button ui-button--primary landing-library-button">
            Open the canvas
            <span className="landing-library-arrow" aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M6 4L10 8M10 8L6 12" />
              </svg>
            </span>
          </Link>
        </div>
      </div>
    </section>
  );
}
