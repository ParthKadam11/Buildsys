"use client";

/**
 * Agentation (dev-only visual feedback for AI agents).
 * Mounted by the root layout only when NODE_ENV is "development";
 * production builds render nothing. Annotations copy as structured
 * markdown (element path, styles, nearby text) ready to paste to an agent.
 */

import dynamic from "next/dynamic";

const Agentation = dynamic(
  async () => {
    const mod = await import("agentation");
    return mod.Agentation;
  },
  { ssr: false },
);

export function AgentationDev() {
  if (process.env.NODE_ENV !== "development") return null;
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
