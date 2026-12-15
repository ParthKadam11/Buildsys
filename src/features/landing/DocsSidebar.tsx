"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { AI_BUILDS, FOUNDATION_BUILDS, type BuildEntry } from "./buildData";

export type DocsView = "workspace" | "mcp" | "foundation" | "ai";

function GroupItems({
  entries,
  activeSlug,
}: {
  entries: BuildEntry[];
  activeSlug?: string;
}) {
  return (
    <>
      {entries.map((entry) => (
        <Link
          key={entry.slug}
          href={`/docs/builds/${entry.slug}`}
          className="landing-docs-group-item"
          data-active={entry.slug === activeSlug || undefined}
        >
          {entry.name}
        </Link>
      ))}
    </>
  );
}

export default function DocsSidebar({
  view,
  onSelect,
  activeSlug,
}: {
  view?: DocsView;
  onSelect?: (view: DocsView) => void;
  activeSlug?: string;
}) {
  const [open, setOpen] = useState<Record<"foundation" | "ai", boolean>>({
    foundation: true,
    ai: false,
  });

  const toggle = (group: "foundation" | "ai") => {
    setOpen((prev) => ({ ...prev, [group]: !prev[group] }));
    onSelect?.(group);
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

      <div className="landing-docs-group">
        <button
          type="button"
          aria-expanded={open.foundation}
          data-active={view === "foundation" || activeSlug?.startsWith("ai-") === false ? true : undefined}
          onClick={() => toggle("foundation")}
        >
          <span>Foundation builds</span>
          <ChevronDown size={14} aria-hidden="true" className="landing-docs-group-chevron" />
        </button>
        <div className="landing-docs-group-panel" data-open={open.foundation || undefined}>
          <div className="landing-docs-group-inner">
            <GroupItems entries={FOUNDATION_BUILDS} activeSlug={activeSlug} />
          </div>
        </div>
      </div>

      <div className="landing-docs-group">
        <button
          type="button"
          aria-expanded={open.ai}
          data-active={view === "ai" || activeSlug?.startsWith("ai-") ? true : undefined}
          onClick={() => toggle("ai")}
        >
          <span>Applied AI builds</span>
          <ChevronDown size={14} aria-hidden="true" className="landing-docs-group-chevron" />
        </button>
        <div className="landing-docs-group-panel" data-open={open.ai || undefined}>
          <div className="landing-docs-group-inner">
            <GroupItems entries={AI_BUILDS} activeSlug={activeSlug} />
          </div>
        </div>
      </div>
    </nav>
  );
}
