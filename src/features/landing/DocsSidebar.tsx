"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { AI_COMPONENTS, FOUNDATION_COMPONENTS, type FlatComponent } from "./componentData";

export type DocsView = "workspace" | "mcp" | "foundation" | "ai";
type GroupId = "foundation" | "ai";

function GroupItems({ entries, activeSlug }: { entries: FlatComponent[]; activeSlug?: string }) {
  return (
    <>
      {entries.map((entry) => (
        <Link
          key={entry.slug}
          href={`/docs/components/${entry.slug}`}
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
  view?: string;
  onSelect?: (view: DocsView) => void;
  activeSlug?: string;
}) {
  const [openGroup, setOpenGroup] = useState<GroupId | null>(() =>
    activeSlug && AI_COMPONENTS.some((entry) => entry.slug === activeSlug) ? "ai" : "foundation",
  );

  const toggle = (group: GroupId) => {
    setOpenGroup((prev) => (prev === group ? null : group));
    onSelect?.(group);
  };

  const groups: Array<{ id: GroupId; label: string; entries: FlatComponent[] }> = [
    { id: "foundation", label: "Foundational Components", entries: FOUNDATION_COMPONENTS },
    { id: "ai", label: "AI Components", entries: AI_COMPONENTS },
  ];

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

      {groups.map((group) => {
        const containsActive = activeSlug ? group.entries.some((entry) => entry.slug === activeSlug) : false;
        return (
          <div key={group.id} className="landing-docs-group">
            <button
              type="button"
              aria-expanded={openGroup === group.id}
              data-active={view === group.id || containsActive || undefined}
              onClick={() => toggle(group.id)}
            >
              <span>{group.label}</span>
              <ChevronDown size={14} aria-hidden="true" className="landing-docs-group-chevron" />
            </button>
            <div className="landing-docs-group-panel" data-open={openGroup === group.id || undefined}>
              <div className="landing-docs-group-inner">
                <GroupItems entries={group.entries} activeSlug={activeSlug} />
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}
