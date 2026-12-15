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

// One representative component icon per library category, for the gravity pool.
const GRAVITY_ICONS = [...new Set(componentRegistry.map((entry) => entry.category))]
  .map((category) => componentRegistry.find((entry) => entry.category === category))
  .filter((entry) => Boolean(entry))
  .slice(0, 12)
  .map((entry) => ({
    name: entry!.name,
    Icon: (LucideIcons as unknown as Record<string, LucideIcon | undefined>)[entry!.icon] ?? Box,
  }));

// Random spawn spots on every load, rejection-sampled so chips never
// start interpenetrating (which launches them apart).
function randomSpots(count: number) {
  const spots: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < count; i++) {
    let spot = { x: 50, y: 20 };
    for (let attempt = 0; attempt < 60; attempt++) {
      const candidate = { x: 8 + Math.random() * 84, y: 10 + Math.random() * 55 };
      const clear = spots.every((other) => {
        const dx = (candidate.x - other.x) * 11.5;
        const dy = (candidate.y - other.y) * 2.1;
        return Math.hypot(dx, dy) > 130;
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
          <Gravity autoStart={started} grabCursor={false}>
            {GRAVITY_ICONS.map((item, i) => (
              <MatterBody
                key={item.name}
                x={SPOTS[i].x}
                y={SPOTS[i].y}
                angle={SPOTS[i].angle}
                matterBodyOptions={{ friction: 0.6, frictionAir: 0.08, restitution: 0.05, density: 0.001 }}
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
