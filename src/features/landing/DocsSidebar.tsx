"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { COMPONENT_CATEGORIES, categoryOf } from "./componentData";

export type DocsView = "workspace" | "mcp" | (string & {});

export default function DocsSidebar({
  view,
  onSelect,
  activeSlug,
}: {
  view?: string;
  onSelect?: (view: string) => void;
  activeSlug?: string;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const activeCategory = activeSlug ? categoryOf(activeSlug) : undefined;
    return Object.fromEntries(
      COMPONENT_CATEGORIES.map((category) => [
        category.name,
        category.name === activeCategory || (!activeCategory && category === COMPONENT_CATEGORIES[0]),
      ]),
    );
  });

  const toggle = (name: string) => {
    setOpen((prev) => ({ ...prev, [name]: !prev[name] }));
    onSelect?.(name);
  };

  return (
    <nav className="landing-docs-side" aria-label="Documentation sections">
      {onSelect ? (
        <>
          <button type="button" aria-pressed={view === "workspace"} onClick={() => onSelect("workspace")}>
            Workspace
          </button>
          <button type="button" aria-pressed={view === "mcp"} onClick={() => onSelect("mcp")}>
            MCP server
          </button>
        </>
      ) : (
        <>
          <Link href="/docs?view=workspace">Workspace</Link>
          <Link href="/docs?view=mcp">MCP server</Link>
        </>
      )}

      {COMPONENT_CATEGORIES.map((category) => {
        const isActiveCategory =
          view === category.name ||
          (activeSlug ? category.entries.some((entry) => entry.slug === activeSlug) : false);
        return (
          <div key={category.name} className="landing-docs-group">
            <button
              type="button"
              aria-expanded={Boolean(open[category.name])}
              data-active={isActiveCategory || undefined}
              onClick={() => toggle(category.name)}
            >
              <span>{category.name}</span>
              <ChevronDown size={14} aria-hidden="true" className="landing-docs-group-chevron" />
            </button>
            <div className="landing-docs-group-panel" data-open={open[category.name] || undefined}>
              <div className="landing-docs-group-inner">
                {category.entries.map((entry) => (
                  <Link
                    key={entry.slug}
                    href={`/docs/components/${entry.slug}`}
                    className="landing-docs-group-item"
                    data-active={entry.slug === activeSlug || undefined}
                  >
                    {entry.name}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}
