"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { AI_COMPONENTS, FOUNDATION_COMPONENTS, type FlatComponent } from "./componentData";
import { prefersReducedMotion, readMotionMs } from "../../components/ui/motion";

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

function SidebarGroup({
  label,
  entries,
  activeSlug,
  active,
  open,
  onToggle,
}: {
  label: string;
  entries: FlatComponent[];
  activeSlug?: string;
  active?: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(open);
  const renderedRef = useRef(open);
  const closeTimer = useRef<number | null>(null);
  const frames = useRef<number[]>([]);
  const panelId = useId();

  useEffect(() => {
    const clearFrames = () => {
      frames.current.forEach((frame) => cancelAnimationFrame(frame));
      frames.current = [];
    };
    const clearCloseTimer = () => {
      if (closeTimer.current) {
        window.clearTimeout(closeTimer.current);
        closeTimer.current = null;
      }
    };

    if (open) {
      clearCloseTimer();
      if (!renderedRef.current) {
        renderedRef.current = true;
        const reduce = prefersReducedMotion();
        clearFrames();
        setRendered(true);
        setVisible(reduce);
        if (!reduce) {
          frames.current.push(
            requestAnimationFrame(() => {
              frames.current.push(requestAnimationFrame(() => setVisible(true)));
            }),
          );
        }
      } else {
        clearFrames();
        setVisible(true);
      }
    } else {
      clearFrames();
      if (renderedRef.current) {
        setVisible(false);
        closeTimer.current = window.setTimeout(
          () => {
            closeTimer.current = null;
            renderedRef.current = false;
            setRendered(false);
          },
          prefersReducedMotion() ? 0 : readMotionMs("--duration-fast", 250),
        );
      }
    }

    return () => {
      clearFrames();
      clearCloseTimer();
    };
  }, [open]);

  return (
    <div className="landing-docs-group t-acc" data-open={open && visible ? "true" : "false"}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        data-active={active || undefined}
        onClick={onToggle}
      >
        <span>{label}</span>
        <span className="t-acc-chevron landing-docs-group-chevron" aria-hidden="true">
          <ChevronDown size={14} />
        </span>
      </button>
      {rendered ? (
        <div id={panelId} className="t-acc-panel landing-docs-group-panel" aria-hidden={!open} inert={!open || undefined}>
          <div className="t-acc-panel-inner landing-docs-group-inner">
            <GroupItems entries={entries} activeSlug={activeSlug} />
          </div>
        </div>
      ) : null}
    </div>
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
  const [openGroup, setOpenGroup] = useState<GroupId | null>(() => {
    if (activeSlug) {
      if (AI_COMPONENTS.some((entry) => entry.slug === activeSlug)) return "ai";
      if (FOUNDATION_COMPONENTS.some((entry) => entry.slug === activeSlug)) return "foundation";
    }
    if (view === "foundation" || view === "ai") return view;
    return null;
  });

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
          <Link href="/docs/guides">Guides</Link>
        </>
      ) : (
        <>
          <Link href="/docs?view=workspace">Workspace</Link>
          <Link href="/docs?view=mcp">MCP server</Link>
          <Link href="/docs/guides">Guides</Link>
        </>
      )}

      {groups.map((group) => {
        const containsActive = activeSlug ? group.entries.some((entry) => entry.slug === activeSlug) : false;
        return (
          <SidebarGroup
            key={group.id}
            label={group.label}
            entries={group.entries}
            activeSlug={activeSlug}
            active={view === group.id || containsActive}
            open={openGroup === group.id}
            onToggle={() => toggle(group.id)}
          />
        );
      })}
    </nav>
  );
}
