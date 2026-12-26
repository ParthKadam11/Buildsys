import { z } from "zod";

export const componentCategories = [
  "Compute",
  "Networking",
  "Databases",
  "Caching",
  "Messaging",
  "Storage",
  "Reliability",
  "Observability",
  "AI Inference",
  "RAG Pipeline",
  "AI Training & RL",
  "AI Safety & Evals",
] as const;

export type ComponentCategory = (typeof componentCategories)[number];

export const componentConfigSchemas = {
  generic: z.object({}).passthrough(),
  client: z.object({
    traffic: z.enum(["steady", "ramp", "spike", "diurnal", "bursty", "herd"]).default("steady"),
    trafficPeriodS: z.number().int().min(1).max(86400).default(60),
    burstSize: z.number().int().min(1).max(50).default(10),
  }),
  cache: z.object({
    hitRatePct: z.number().int().min(0).max(100).default(80),
  }),
  replicas: z.object({
    replicas: z.number().int().min(1).max(100).default(1),
  }),
  ratelimit: z.object({
    rateLimitRps: z.number().int().min(1).max(1000000).default(100),
    burst: z.number().int().min(1).max(100000).default(100),
  }),
  breaker: z.object({
    errorThresholdPct: z.number().int().min(0).max(100).default(50),
    windowSec: z.number().int().min(1).max(3600).default(5),
    cooldownSec: z.number().int().min(1).max(3600).default(3),
    halfOpenProbes: z.number().int().min(1).max(100).default(3),
  }),
} as const;

export type ComponentConfigSchemaKey = keyof typeof componentConfigSchemas;
export type ComponentConfig = z.infer<(typeof componentConfigSchemas)[ComponentConfigSchemaKey]>;

export const learningContentSchema = z.object({
  what: z.string(),
  why: z.string(),
  behavior: z.string(),
  useCases: z.array(z.string()),
  pros: z.array(z.string()),
  cons: z.array(z.string()),
  performance: z.string(),
  failureScenarios: z.array(z.string()),
  realExamples: z.array(z.string()),
});

export type LearningContent = z.infer<typeof learningContentSchema>;

export const resourceSchema = z.object({
  capacity: z.string().max(80).default(""),
  latencyMs: z.number().int().min(0).max(100000).default(0),
  replicas: z.number().int().min(1).max(100).default(1),
});

export type ResourceConfig = z.infer<typeof resourceSchema>;

export interface ComponentDefinition {
  type: string;
  name: string;
  category: ComponentCategory;
  description: string;
  icon: string;
  configSchema: ComponentConfigSchemaKey;
  defaultConfig: Record<string, unknown>;
  learning: LearningContent;
  /** Palette placement. Absent means core. Advanced is a text badge only. */
  stage?: "core" | "later" | "advanced";
}

export const nodeDataSchema = z.object({
  registryType: z.string().min(1),
  label: z.string().trim().min(1).max(160),
  description: z.string().max(600).default(""),
  config: z.record(z.string(), z.unknown()).default({}),
  resources: resourceSchema,
});

export type BuildsysNodeData = z.infer<typeof nodeDataSchema>;

/** Accept legacy "archflow" node/edge type from pre-rename documents. */
const canvasElementTypeSchema = z.preprocess(
  (value) => (value === "archflow" ? "buildsys" : value),
  z.literal("buildsys"),
);

export const workspaceNodeSchema = z.object({
  id: z.string().min(1),
  type: canvasElementTypeSchema,
  position: z.object({ x: z.number(), y: z.number() }),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  data: nodeDataSchema,
});

export type BuildsysNode = z.infer<typeof workspaceNodeSchema>;

export const workspaceEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  type: canvasElementTypeSchema.default("buildsys"),
  label: z.string().max(100).optional(),
  animated: z.boolean().optional(),
  data: z.object({
    protocol: z.string().max(40).default("HTTP"),
    weight: z.number().positive().optional(),
    mode: z.enum(["request", "tap", "parallel", "fallback", "weight-sync", "batch"]).optional(),
    batchSize: z.number().int().min(1).max(10000).optional(),
    barrierMode: z.enum(["count", "group"]).optional(),
    zeroVarianceDropPct: z.number().min(0).max(100).optional(),
  }).optional(),
});

export type BuildsysEdge = z.infer<typeof workspaceEdgeSchema>;

// Lesson-installed documents carry the lesson topology's scheduled fault
// events (slow provider at 5s, ledger restarts, ...). Without them the
// hosted lessons lose the very conditions their steps teach.
export const faultEventSchema = z.object({
  atMs: z.number(),
  action: z.string().min(1),
  nodeId: z.string().optional(),
  edgeId: z.string().optional(),
  kind: z.string().optional(),
  rate: z.number().optional(),
  opts: z.record(z.string(), z.unknown()).optional(),
});

export const workspaceDocumentSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(160),
  nodes: z.array(workspaceNodeSchema).max(1000),
  edges: z.array(workspaceEdgeSchema).max(2000),
  snapToGrid: z.boolean(),
  selectedNodeId: z.string().nullable(),
  onboardingDismissed: z.boolean(),
  faults: z.array(faultEventSchema).max(500).optional(),
  groups: z.array(z.object({
    id: z.string().min(1),
    label: z.string().min(1).max(80),
    nodeIds: z.array(z.string().min(1)).min(1).max(200),
    x: z.number().finite().optional(),
    y: z.number().finite().optional(),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
  })).max(50).optional(),
  updatedAt: z.string().datetime({ offset: true }).optional(),
});

export type WorkspaceDocument = z.infer<typeof workspaceDocumentSchema>;

export const activityEventSchema = z.object({
  id: z.string(),
  kind: z.enum(["node-added", "node-updated", "edge-added", "edge-removed", "node-removed", "saved", "loaded", "error", "simulation"]),
  message: z.string(),
  timestamp: z.number(),
});

export type ActivityEvent = z.infer<typeof activityEventSchema>;
