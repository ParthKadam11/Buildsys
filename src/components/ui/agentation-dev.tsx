"use client";

/**
 * Agentation (dev-only visual feedback for AI agents).
 * Mounted by the root layout only when NODE_ENV is "development";
 * production builds render nothing. Annotations copy as structured
 * markdown (element path, styles, nearby text) ready to paste to an agent.
 *
 * Lazy-mounted after first paint instead of next/dynamic(ssr:false):
 * the dynamic loader throws while Next outlines the route for instant
 * navigation validation in dev, which surfaces as a console error.
 */

import { useEffect, useState, type ComponentType } from "react";

type AgentationProps = {
  appName?: string;
  onCopy?: (output: string) => void;
};

export function AgentationDev() {
  const [Agentation, setAgentation] = useState<ComponentType<AgentationProps> | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    let cancelled = false;
    import("agentation")
      .then((mod) => {
        if (!cancelled) setAgentation(() => mod.Agentation as ComponentType<AgentationProps>);
      })
      .catch(() => {
        /* dev overlay unavailable: the page still works without it */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!Agentation) return null;

  return (
    <Agentation
      appName="Buildsys"
      onCopy={(output) => {
        try {
          localStorage.setItem("buildsys.agentation.lastCopy", output);
          (window as unknown as { __buildsysAgentationCopy?: string }).__buildsysAgentationCopy = output;
        } catch {
          // Clipboard mirror is best-effort; Agentation's own copy still runs.
        }
      }}
    />
  );
}
