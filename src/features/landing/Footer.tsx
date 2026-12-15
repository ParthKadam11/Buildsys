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

const SPOTS = ["8%", "22%", "36%", "50%", "64%", "78%", "90%"] as const;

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
                bodyType="circle"
                x={SPOTS[i % SPOTS.length]}
                y={i < SPOTS.length ? "12%" : "38%"}
                matterBodyOptions={{ friction: 0.4, restitution: 0.35, density: 0.001 }}
              >
                <span className="landing-footer-chip">
                  <item.Icon size={18} />
                </span>
              </MatterBody>
            ))}
          </Gravity>
        </div>
      </div>
    </footer>
  );
}
