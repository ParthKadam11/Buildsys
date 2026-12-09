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
  "AI Infrastructure",
] as const;

export type ComponentCategory = (typeof componentCategories)[number];

export const componentConfigSchemas = {
  generic: z.object({}).passthrough(),
  service: z.object({
    port: z.number().int().min(1).max(65535).default(8080),
    healthCheck: z.string().trim().max(200).default("/health"),
  }),
  database: z.object({
    engine: z.enum(["PostgreSQL", "MySQL", "Redis", "DynamoDB"]),
    storageGb: z.number().int().min(1).max(100000).default(100),
  }),
  cache: z.object({
    eviction: z.enum(["LRU", "LFU", "TTL"]),
    ttlSeconds: z.number().int().min(1).max(604800).default(300),
  }),
  queue: z.object({
    delivery: z.enum(["at-most-once", "at-least-once", "exactly-once"]),
    retentionHours: z.number().int().min(1).max(8760).default(72),
  }),
  replicas: z.object({
    replicas: z.number().int().min(1).max(100).default(2),
  }),
  ratelimit: z.object({
    rateLimitRps: z.number().int().min(1).max(1000000).default(1000),
    burst: z.number().int().min(1).max(100000).default(20),
  }),
  breaker: z.object({
    failureThreshold: z.number().int().min(1).max(100).default(3),
    cooldownSec: z.number().int().min(1).max(3600).default(10),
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
}

export const nodeDataSchema = z.object({
  registryType: z.string().min(1),
  label: z.string().trim().min(1).max(160),
  description: z.string().max(600).default(""),
  config: z.record(z.string(), z.unknown()).default({}),
  resources: resourceSchema,
});

export type ArchflowNodeData = z.infer<typeof nodeDataSchema>;

export const workspaceNodeSchema = z.object({
  id: z.string().min(1),
  type: z.literal("archflow"),
  position: z.object({ x: z.number(), y: z.number() }),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  data: nodeDataSchema,
});

export type ArchflowNode = z.infer<typeof workspaceNodeSchema>;

export const workspaceEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  type: z.literal("archflow").default("archflow"),
  label: z.string().max(100).optional(),
  animated: z.boolean().optional(),
  data: z.object({ protocol: z.string().max(40).default("HTTP") }).optional(),
});

export type ArchflowEdge = z.infer<typeof workspaceEdgeSchema>;

export const workspaceDocumentSchema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(160),
  nodes: z.array(workspaceNodeSchema).max(1000),
  edges: z.array(workspaceEdgeSchema).max(2000),
  snapToGrid: z.boolean(),
  selectedNodeId: z.string().nullable(),
  onboardingDismissed: z.boolean(),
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
