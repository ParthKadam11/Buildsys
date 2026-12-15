"use client";

import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";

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
  // User-built pipeline: connections start empty, dragging a chip onto
  // another connects them; pulling a connected chip far away (or
  // double-clicking it) disconnects.
  const [links, setLinks] = useState<Array<readonly [string, string]>>([]);
  const [preview, setPreview] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const dragRef = useRef<{ index: number } | null>(null);

  const chipCenters = (container: HTMLElement) => {
    const box = container.getBoundingClientRect();
    return Array.from(container.querySelectorAll<HTMLElement>(".landing-footer-chip")).map((chip) => {
      const rect = chip.getBoundingClientRect();
      return { x: rect.left + rect.width / 2 - box.left, y: rect.top + rect.height / 2 - box.top };
    });
  };

  const nearestChip = (centers: { x: number; y: number }[], x: number, y: number, exclude = -1) => {
    let best = -1;
    let bestDist = Infinity;
    centers.forEach((center, i) => {
      if (i === exclude) return;
      const dist = Math.hypot(center.x - x, center.y - y);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    return { index: best, dist: bestDist };
  };

  const SNAP_RADIUS = 110;
  const BREAK_DISTANCE = 300;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const centers = chipCenters(event.currentTarget);
    const { index, dist } = nearestChip(centers, event.clientX - box.left, event.clientY - box.top);
    if (index >= 0 && dist < 70) dragRef.current = { index };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const centers = chipCenters(event.currentTarget);
    const from = centers[drag.index];
    const { index, dist } = nearestChip(centers, from.x, from.y, drag.index);
    if (index >= 0 && dist <= SNAP_RADIUS) {
      setPreview({ x1: from.x, y1: from.y, x2: centers[index].x, y2: centers[index].y });
    } else {
      setPreview(null);
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setPreview(null);
    if (!drag) return;
    const centers = chipCenters(event.currentTarget);
    const from = centers[drag.index];
    const { index, dist } = nearestChip(centers, from.x, from.y, drag.index);
    if (index >= 0 && dist <= SNAP_RADIUS) {
      const a = `chip-${drag.index}`;
      const b = `chip-${index}`;
      setLinks((prev) =>
        prev.some(([x, y]) => (x === a && y === b) || (x === b && y === a)) ? prev : [...prev, [a, b] as const],
      );
      return;
    }
    // Pulled far from a connected partner: break that wire.
    setLinks((prev) =>
      prev.filter(([x, y]) => {
        const other = x === `chip-${drag.index}` ? y : y === `chip-${drag.index}` ? x : null;
        if (!other) return true;
        const partner = centers[Number(other.split("-")[1])];
        return !partner || Math.hypot(partner.x - from.x, partner.y - from.y) <= BREAK_DISTANCE;
      }),
    );
  };

  const disconnectNearest = (event: React.MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const centers = chipCenters(event.currentTarget);
    const { index } = nearestChip(centers, event.clientX - box.left, event.clientY - box.top);
    if (index < 0) return;
    const id = `chip-${index}`;
    setLinks((prev) => prev.filter(([x, y]) => x !== id && y !== id));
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

        <div
          className="landing-footer-gravity"
          aria-hidden="true"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={disconnectNearest}
        >
          <Gravity autoStart={started} grabCursor={false} connections={links}>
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
          {preview ? (
            <svg className="landing-footer-gravity-preview" aria-hidden="true">
              <line
                x1={preview.x1}
                y1={preview.y1}
                x2={preview.x2}
                y2={preview.y2}
                stroke="var(--color-text-secondary)"
                strokeWidth={1.5}
                strokeDasharray="4 3"
                strokeLinecap="round"
                opacity={0.7}
              />
            </svg>
          ) : null}
        </div>
        <p className="landing-footer-gravity-hint">Drag a component onto another to connect it. Pull a connected one far away, or double-click it, to disconnect.</p>
      </div>
    </footer>
  );
}
