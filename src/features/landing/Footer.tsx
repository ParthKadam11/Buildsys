"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import * as LucideIcons from "lucide-react";
import { Box, type LucideIcon } from "lucide-react";
import { BrandMark } from "../../components/brand/BrandMark";
import Gravity, { MatterBody } from "../../components/fancy/physics/gravity";
import { componentRegistry } from "../../lib/registry";

const COLUMNS = [
  {
    title: "Explore",
    links: [
      { label: "Library", href: "#library" },
      { label: "MCP", href: "#mcp" },
      { label: "Learn", href: "#learn" },
      { label: "FAQ", href: "#faq" },
    ],
  },
  {
    title: "Product",
    links: [
      { label: "Workspace", href: "/workspace" },
      { label: "GitHub", href: "https://github.com/ParthKadam11/Archflow" },
    ],
  },
] as const;

// Deterministic pseudo-random for a stable component selection.
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// 24 registry components (seeded shuffle, stable selection) for the gravity pool.
const shuffledRegistry = [...componentRegistry];
{
  const shuffleRand = seededRandom(20261215);
  for (let i = shuffledRegistry.length - 1; i > 0; i--) {
    const j = Math.floor(shuffleRand() * (i + 1));
    [shuffledRegistry[i], shuffledRegistry[j]] = [shuffledRegistry[j], shuffledRegistry[i]];
  }
}
const GRAVITY_ICONS = shuffledRegistry.slice(0, 24).map((entry) => ({
  name: entry.name,
  Icon: (LucideIcons as unknown as Record<string, LucideIcon | undefined>)[entry.icon] ?? Box,
}));

// Random spawn spots on every load, rejection-sampled so chips never
// start interpenetrating (which launches them apart).
function randomSpots(count: number) {
  const spots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    let spot = { x: 50, y: 20 };
    for (let attempt = 0; attempt < 90; attempt++) {
      const candidate = { x: 8 + Math.random() * 84, y: 6 + Math.random() * 58 };
      const clear = spots.every((other) => {
        const dx = (candidate.x - other.x) * 11.5;
        const dy = (candidate.y - other.y) * 2.4;
        return Math.hypot(dx, dy) > 105;
      });
      spot = candidate;
      if (clear) break;
    }
    spots.push(spot);
  }
  return spots.map((spot) => ({
    x: `${spot.x.toFixed(1)}%`,
    y: `${spot.y.toFixed(1)}%`,
    angle: Math.round(Math.random() * 28 - 14),
  }));
}

const SPOTS = randomSpots(GRAVITY_ICONS.length);

function subscribeMotion(callback: () => void) {
  const query = window.matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

export default function Footer() {
  const started = useSyncExternalStore(
    subscribeMotion,
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );

  return (
    <footer className="landing-footer">
      <div className="landing-wrap landing-footer-inner">
        <div className="landing-footer-grid">
          <div className="landing-footer-brandcol">
            <Link href="/" className="landing-brand" aria-label="Buildsys home">
              <BrandMark size={24} />
              <span>Buildsys</span>
            </Link>
            <p className="landing-footer-tagline">Build systems to understand them.</p>
            <p className="landing-footer-copy">© 2026 Buildsys. All rights reserved.</p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} className="landing-footer-col" aria-label={column.title}>
              <h3 className="landing-footer-col-title">{column.title}</h3>
              <ul className="landing-footer-links">
                {column.links.map((link) => (
                  <li key={link.label}>
                    {link.href.startsWith("/") ? (
                      <Link href={link.href}>{link.label}</Link>
                    ) : link.href.startsWith("http") ? (
                      <a href={link.href} target="_blank" rel="noreferrer">
                        {link.label}
                      </a>
                    ) : (
                      <a href={link.href}>{link.label}</a>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="landing-footer-col">
            <h3 className="landing-footer-col-title">Connect</h3>
            <p className="landing-footer-endpoint-label">MCP endpoint</p>
            <p className="landing-footer-endpoint">mcp.buildsys.xyz</p>
          </div>
        </div>

        <div className="landing-footer-bottom">
          <a href="#top" className="landing-footer-backtop">
            Back to top
          </a>
        </div>

        <div className="landing-footer-gravity" aria-hidden="true">
          <Gravity autoStart={started} grabCursor={false} gravity={{ x: 0, y: 1.15 }}>
            {GRAVITY_ICONS.map((item, i) => (
              <MatterBody
                key={item.name}
                className="landing-footer-body"
                x={SPOTS[i].x}
                y={SPOTS[i].y}
                angle={SPOTS[i].angle}
                matterBodyOptions={{ friction: 0.5, frictionAir: 0.04, restitution: 0.08, density: 0.0012 }}
              >
                <span className="landing-footer-chip">
                  <item.Icon size={14} aria-hidden="true" />
                  {item.name}
                </span>
              </MatterBody>
            ))}
          </Gravity>
        </div>
      </div>
    </footer>
  );
}
