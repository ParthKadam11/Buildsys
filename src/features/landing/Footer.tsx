"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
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

// Deterministic pseudo-random scatter so server/client renders match.
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const rand = seededRandom(20261215);
// Non-overlapping spawn grid (4 per row) so bodies never start interpenetrating.
const SPOTS = GRAVITY_ICONS.map((_, i) => {
  const col = i % 4;
  const row = Math.floor(i / 4);
  return {
    x: `${(11 + col * 26 + (rand() * 6 - 3)).toFixed(1)}%`,
    y: `${(20 + row * 28 + (rand() * 8 - 4)).toFixed(1)}%`,
    angle: Math.round(rand() * 16 - 8),
  };
});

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
  const [disconnected, setDisconnected] = useState<ReadonlySet<number>>(new Set());

  const connections = useMemo(
    () =>
      GRAVITY_ICONS.slice(0, -1)
        .map((_, i) => [`chip-${i}`, `chip-${i + 1}`] as const)
        .filter((_, i) => !disconnected.has(i)),
    [disconnected],
  );

  const toggleConnection = (event: React.MouseEvent<HTMLDivElement>) => {
    const chips = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".landing-footer-chip"));
    if (chips.length === 0) return;
    let nearest = 0;
    let nearestDist = Infinity;
    chips.forEach((chip, i) => {
      const rect = chip.getBoundingClientRect();
      const dx = event.clientX - (rect.left + rect.width / 2);
      const dy = event.clientY - (rect.top + rect.height / 2);
      const dist = dx * dx + dy * dy;
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = i;
      }
    });
    const pair = Math.min(nearest, chips.length - 2);
    setDisconnected((prev) => {
      const next = new Set(prev);
      if (next.has(pair)) {
        next.delete(pair);
      } else {
        next.add(pair);
      }
      return next;
    });
  };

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

        <div className="landing-footer-gravity" aria-hidden="true" onDoubleClick={toggleConnection}>
          <Gravity autoStart={started} grabCursor={false} connections={connections}>
            {GRAVITY_ICONS.map((item, i) => (
              <MatterBody
                key={item.name}
                id={`chip-${i}`}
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
        <p className="landing-footer-gravity-hint">Drag a component — its pipeline follows. Double-click to connect or disconnect.</p>
      </div>
    </footer>
  );
}
