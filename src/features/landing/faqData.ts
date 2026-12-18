export const FAQS = [
  {
    q: "What is Buildsys?",
    a: "A canvas-first workspace for learning system design by building. Drag components from the library onto the canvas, wire them together, tune them in the inspector, and run a real simulation.",
  },
  {
    q: "Is Buildsys free?",
    a: "Yes. Buildsys is completely free with no paywall. Every component, lesson, and simulation is available without an account.",
  },
  {
    q: "Does it work on my phone?",
    a: "Yes. On a phone the workspace opens on the canvas with the side panels folded away, and the live numbers sit under the load slider. Building larger designs is still easier on a desktop or laptop screen.",
  },
  {
    q: "Can my AI agent use Buildsys?",
    a: "Yes. The MCP server lets hosts such as Claude Code, Cursor, and OpenCode list components, compose designs, validate them, and run simulations with the same engine. Connect your host to mcp.buildsys.xyz.",
  },
  {
    q: "What does the simulation measure?",
    a: "Latency percentiles, queueing, throughput, and failures from the actual topology you built, not estimates from a textbook diagram.",
  },
] as const;
