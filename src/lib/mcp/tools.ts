import { componentRegistry, getComponentDefinition } from "../registry";
import { workspaceDocumentSchema, type BuildsysEdge, type BuildsysNode, type WorkspaceDocument } from "../domain";
import { createNodeFromRegistry, isValidConnection } from "../workspace-actions";
import { spreadOverlappingCards } from "../spread-cards";
import { buildInfraDesignSpec, type InfraFile } from "./infra";
import { fetchGithubInfraFiles } from "./github";
import { assertRunnable, estimatedOffered, simulateArchitecture, type SimFault } from "../sim/engine";
import { getSimulationJob, startSimulationJob, SYNC_OFFERED_LIMIT } from "../sim/jobs";
import { documentFromTopology, OUR_TO_THEIRS, ourTypeForTheirKind, theirKindFor } from "../sim/topology";
import { sanitizeFaults } from "../../vendor/sim/sim/faults";
import type { NodeKind, Topology } from "../../vendor/sim/sim/types";

/**
 * MCP tool handlers: design canvases with a model, then simulate them.
 *
 * Everything here is pure document/engine work shared with the web app -
 * the same registry, connection rules, topology builder and batch engine
 * behind POST /api/simulate - so a design written over MCP simulates
 * exactly as it would on the canvas. Transports live in `mcp/server.ts`
 * (stdio) and `mcp/http.ts` (Streamable HTTP); this module is
 * transport-free and unit-tested.
 *
 * Designs cross a trust boundary (a model wrote them), so inputs are
 * validated like the fault schedules: bad entries become named errors
 * the caller can fix, never silent corruption.
 */

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

type Args = Record<string, unknown>;

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}
function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function record(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("expected an object argument");
  return v as Record<string, unknown>;
}
function arr(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Error("expected an array argument");
  return v;
}

/** Resolve a registry type or a vendor kind name to the registry type. */
function resolveType(raw: unknown): string {
  const type = str(raw);
  if (!type) throw new Error("a component type is required");
  if (getComponentDefinition(type)) return type;
  const ours = ourTypeForTheirKind(type);
  if (ours && getComponentDefinition(ours)) return ours;
  throw new Error(`unknown component type "${type}". Call list_components to see available types.`);
}

/* Designs from create_design, so a host passes a short designId instead of
   re-sending (or retyping) the whole document. In memory: a restart or the
   24h TTL forgets them, and create_design is cheap to call again. */
const DESIGN_TTL_MS = 24 * 60 * 60 * 1000;
const DESIGN_CAP = 500;
const designs = new Map<string, { document: WorkspaceDocument; at: number }>();

function storeDesign(document: WorkspaceDocument): string {
  const id = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  designs.set(id, { document, at: Date.now() });
  while (designs.size > DESIGN_CAP) designs.delete(designs.keys().next().value!);
  return id;
}

export function storedDesign(id: string): WorkspaceDocument | undefined {
  const hit = designs.get(id);
  if (!hit) return undefined;
  if (Date.now() - hit.at > DESIGN_TTL_MS) {
    designs.delete(id);
    return undefined;
  }
  return hit.document;
}

function designFromId(args: Args): Args {
  const id = str(args.designId);
  if (!id || args.document !== undefined || args.topology !== undefined) return args;
  const document = storedDesign(id);
  if (!document) throw new Error(`unknown or expired designId "${id}" - call create_design again`);
  return { ...args, document };
}

/** Links for a stored design, when the HTTP transport knows its public URL. */
function designLinks(id: string): { openUrl?: string; downloadUrl?: string } {
  const base = typeof process !== "undefined" ? process.env.MCP_PUBLIC_URL?.replace(/\/+$/, "") : undefined;
  if (!base) return {};
  return { openUrl: `${base}/open/${id}`, downloadUrl: `${base}/designs/${id}.json` };
}

const objectSchema = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: true,
});

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "list_components",
    description:
      "List the components that can be placed on an Buildsys canvas, optionally filtered by category or free-text query. Returns registry types to use in create_design.",
    inputSchema: objectSchema({
      category: { type: "string", description: "Exact category filter, e.g. Compute, Networking, Databases, Caching, Messaging, AI Infrastructure." },
      query: { type: "string", description: "Substring matched against name, type and description." },
    }),
  },
  {
    name: "get_component",
    description:
      "Describe one component: what it is, when to use it, its canvas behaviour, config schema key and registry defaults. Accepts a registry type (e.g. inference-service) or a vendor kind (e.g. inference).",
    inputSchema: objectSchema({ type: { type: "string" } }, ["type"]),
  },
  {
    name: "create_design",
    description:
      "Create an Buildsys canvas design from nodes and edges. Node types accept registry types or vendor kinds; positions are laid out automatically when omitted. Returns a designId, any warnings (invalid connections are skipped, not hidden) and the importable workspace document; over HTTP also openUrl (opens the design on the Buildsys canvas) and downloadUrl (the .json file). Give the user openUrl and downloadUrl exactly as returned - never retype or reformat the document JSON, it is easy to corrupt. Pass designId to simulate_design and validate_design instead of re-sending the document. A node calls every downstream edge and waits for them, so a chain (embedding -> retriever -> reranker -> inference) adds up its latencies; a node with two downstream edges calls both in parallel. The retriever's denseQueryMs already models the vector search, so wire retriever -> vector-database only with denseQueryMs 0. Clients time out at config.timeoutMs (default 1000ms) - set it above your latency target so slow paths are measured rather than cut off.",
    inputSchema: objectSchema(
      {
        name: { type: "string", description: "Design name shown in the workspace." },
        nodes: {
          type: "array",
          description: "Components to place. Each: {id?, type, label?, config?, x?, y?}.",
          items: { type: "object", additionalProperties: true },
        },
        edges: {
          type: "array",
          description: "Connections by node id: [{from, to, mode?, batchSize?, barrierMode?, zeroVarianceDropPct?}]. mode is request, tap, parallel, fallback, weight-sync, or batch.",
          items: { type: "object", additionalProperties: true },
        },
        trafficRps: {
          type: "number",
          description: "Optional starting Load slider rate (req/s) carried onto client nodes when opened on the canvas.",
        },
        groups: {
          type: "array",
          description: "Optional visual groups: [{id, label, nodeIds}]. Also accepted inside document.groups. Groups draw a labeled box and add no hop.",
          items: { type: "object", additionalProperties: true },
        },
        document: {
          type: "object",
          description: "Optional existing workspace document. groups inside it are preserved when top-level groups are omitted.",
        },
      },
      ["nodes"],
    ),
  },
  {
    name: "validate_design",
    description:
      "Validate an Buildsys workspace document or a vendor topology: schema/kind errors, invalid connections, unreachable components, missing client. Returns {ok, errors, warnings}.",
    inputSchema: objectSchema({
      designId: { type: "string", description: "designId returned by create_design (preferred over document)." },
      document: { type: "object", description: "Buildsys workspace document (as returned by create_design)." },
      topology: { type: "object", description: "Vendor topology {nodes, edges, faults?} as an alternative to document." },
    }),
  },
  {
    name: "simulate_design",
    description:
      "Simulate a design with the same engine as the canvas: offered load, duration and seed in; exact totals (completed/failed, failure reasons, p50/p95/p99), per-node table and the bottleneck out. Accepts designId, document or topology. p50/p95/p99 cover completed requests only: judge a latency target together with successRate, never from p95 alone. A node's avgLatencyMs is its mean over every request it completed in the run (p50LatencyMs is the trailing 5 s p50), including the downstream calls it waits on, so a node's own cost is its value minus its slowest child's. avgQueueDepth/maxQueueDepth are sampled once per simulated second; queueBuffered is the depth at the end. Runs above 200,000 offered requests (trafficRps x durationSec) start in the background and return {jobId, status: 'running'}: poll get_simulation with that jobId every few seconds until status is 'done'.",
    inputSchema: objectSchema({
      designId: { type: "string", description: "designId returned by create_design (preferred over document)." },
      document: { type: "object" },
      topology: { type: "object" },
      trafficRps: { type: "number", description: "Offered requests per second across all clients (default 100)." },
      durationSec: { type: "number", description: "Simulated seconds (default 10)." },
      seed: { type: "number", description: "Deterministic seed (default 42)." },
      timeoutMs: { type: "number", description: "Global downstream timeout override, 0 = per-node defaults. Does not apply to clients; set the client node's config.timeoutMs instead." },
      maxRetries: { type: "number", description: "Global retry override." },
      background: { type: "boolean", description: "Run in the background and poll get_simulation (automatic above 200,000 offered requests)." },
    }),
  },
  {
    name: "get_simulation",
    description:
      "Poll a background simulation started by simulate_design. Returns {status: 'running', progress 0..1} until the run finishes, then {status: 'done', summary, nodes, warnings} exactly as simulate_design returns inline, or {status: 'error', error}. Finished runs are kept 15 minutes.",
    inputSchema: objectSchema({ jobId: { type: "string", description: "jobId returned by simulate_design." } }, ["jobId"]),
  },
  {
    name: "design_from_infra",
    description:
      "Reverse-engineer a playable Buildsys architecture from a repository's infrastructure files. Either pass `repoUrl` (a public github.com URL or owner/repo — fetches only compose/k8s/proxy/.env.example files, max 12 files, never clones or stores anything) OR pass `files` directly (`[{path, content}]`). Returns designId, openUrl, downloadUrl, detectedServices, connections (each edge with its evidence), skippedServices, fetchedFiles (when repoUrl is used), assumptions, warnings, and document - ready for simulate_design.",
    inputSchema: objectSchema(
      {
        name: { type: "string", description: "Optional repository or architecture name." },
        repoUrl: {
          type: "string",
          description:
            "Optional public GitHub repository URL (e.g. https://github.com/owner/repo or owner/repo). Fetches only infra/manifest files (max 12 files); nothing is stored.",
        },
        files: {
          type: "array",
          description: "Optional infrastructure/manifest files read from the repo: [{path, content}]. Required if repoUrl is not given.",
          items: { type: "object", additionalProperties: true },
        },
        trafficRps: {
          type: "number",
          description: "Optional starting Load slider rate (req/s) carried onto the client node (default 100).",
        },
        profiles: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional docker compose profiles to treat as active (overrides COMPOSE_PROFILES found in a passed .env / .env.example).",
        },
      },
      [],
    ),
  },
];

function listComponents(args: Args) {
  const category = str(args.category)?.toLowerCase();
  const query = str(args.query)?.toLowerCase();
  const components = componentRegistry
    .filter((c) => !category || c.category.toLowerCase() === category)
    .filter((c) => !query || `${c.name} ${c.type} ${c.description}`.toLowerCase().includes(query))
    .map((c) => ({
      type: c.type,
      name: c.name,
      category: c.category,
      description: c.description,
      configSchema: c.configSchema,
      vendorKind: theirKindFor(c.type) ?? null,
    }));
  return { components, count: components.length };
}

function getComponent(args: Args) {
  const type = resolveType(args.type);
  const def = getComponentDefinition(type)!;
  return {
    type: def.type,
    vendorKind: theirKindFor(def.type) ?? null,
    name: def.name,
    category: def.category,
    description: def.description,
    configSchema: def.configSchema,
    defaultConfig: def.defaultConfig,
    learning: def.learning,
  };
}

interface SpecNode {
  id: string;
  type: string;
  label: string;
  config: Record<string, unknown>;
  x?: number;
  y?: number;
}

/** Depth from sources (longest path), for automatic layout columns. */
function depths(
  specs: readonly SpecNode[],
  edges: readonly { from?: string; source?: string; to?: string; target?: string; mode?: string; data?: { mode?: string } }[],
): Map<string, number> {
  const depth = new Map(specs.map((s) => [s.id, 0]));
  for (let i = 0; i < specs.length; i++) {
    let moved = false;
    for (const e of edges) {
      const from = e.from ?? e.source;
      const to = e.to ?? e.target;
      if (!from || !to) continue;
      if (e.mode === "weight-sync" || e.data?.mode === "weight-sync") continue;
      const want = (depth.get(from) ?? 0) + 1;
      if (want > (depth.get(to) ?? 0) && want <= specs.length) {
        depth.set(to, want);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return depth;
}

const KNOWN_TOPOLOGY_CONFIG_KEYS = new Set([
  "bsConfig", "capacity", "serviceMs", "serviceCv", "queueLimit", "errorRatePct",
  "lockMs", "readFractionPct", "replicationLagMs", "prefixRps", "coldStartMs",
  "keepWarmMs", "maxConcurrency", "partitions", "shardCount", "shardCapacity", "hotKeyPct",
  "hotKeyFraction", "authFailRatePct", "keySkew", "herdSize", "herdSpreadMs",
  "replicas", "rateLimitRps", "burst", "errorThresholdPct", "windowSec",
  "connectionSec", "messagesPerConnection", "lowPrioritySharePct", "priorityReservePct",
  "cooldownSec", "halfOpenProbes", "hitRatePct", "cacheKeys", "cacheTtlSec", "lookupMode",
  "budgetUsdPerWindow", "budgetWindowSec", "flushIntervalSec", "requestCostUsd",
  "abuseBlockAbovePct", "abuseChallengeAbovePct", "challengeMs", "sampleRatePct",
  "overheadMs", "trainingTokens", "epochs", "tokPerSecPerGpu", "pricePer1M",
  "checkpointEveryFrac", "reviewSec", "escalateAfterSec", "accuracyPct",
  "candidates", "keepTopK", "tokensPerPair", "msPerToken", "inputFailurePct",
  "rerankFactor", "retrieverMode", "contextualEmbeddings", "baseFailurePct",
  "denseQueryMs", "bm25QueryMs", "fusionMs", "indexSizeK", "recallTargetPct",
  "vectorDims", "quantizationTier", "tokensPerRequest", "dims", "inferenceMode",
  "modelCard", "precision", "gpuTier", "promptTokens", "outputTokens",
  "kvPoolGiB", "maxBatchSeqs", "mfuPct", "speculativeDraft", "hostedLatencyMs",
  "inputPricePer1M", "outputPricePer1M", "gpuHourUsd", "prefixCacheHitPct",
  "prefixCacheDiscountPct", "minCacheableTokens", "promptCacheTtlSec",
  "promptVersion", "promptFetchMs", "stepScheduler", "chunkedPrefillTokens",
  "selfRag", "selfRagMs", "phase", "interconnectGBs", "gpusPerReplica",
  "audioSecPerReq", "sttMsPerSec", "charsPerReq", "ttsMsPerChar", "imageCount",
  "imageWidthPx", "imageHeightPx", "fanoutCount", "maxBatchSize", "maxWaitMs",
  "minBatchSize", "formMs", "poolGiB", "blockTokens", "evictionPolicy",
  "prefixResidencyTtlSec", "maxBlocks", "draftTokensPerStep", "acceptanceRatePct",
  "draftMs", "verifyMs", "compressionRatio", "compressionMs", "qualityLossPct",
  "routerMode", "easySharePct", "easyLatencyMs", "hardLatencyMs", "qualityGainPct",
  "maxSubQueries", "decompositionLatencyMs", "classificationLatencyMs",
  "retrievalSharePct", "generalSharePct", "calcSharePct", "timeoutMs", "rps",
  "traffic", "trafficPeriodS", "burstSize",
  "prefixAware", "rolloutsPerPrompt", "outputTokenTail", "algorithm", "refModelKl",
  "gpuMode", "syncMode", "syncPauseMs", "syncEverySteps", "maxStalenessSteps",
  "execMeanMs", "timeoutRatePct", "oomRatePct", "testFailPct", "gpuSlots",
  "batchSize", "tokensPerSample", "epochsPerBatch", "sampleBatchSize", "scoreMs",
  "startDifficultyPct", "endDifficultyPct", "curriculumEpisodes",
]);

function parseGroups(raw: unknown, nodeIds: ReadonlySet<string>, warnings: string[]): WorkspaceDocument["groups"] {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    warnings.push("groups must be an array of {id, label, nodeIds}");
    return undefined;
  }
  const groups: NonNullable<WorkspaceDocument["groups"]> = [];
  for (const item of raw) {
    const g = record(item);
    const id = str(g.id);
    const label = str(g.label);
    const ids = Array.isArray(g.nodeIds) ? g.nodeIds.filter((n): n is string => typeof n === "string" && nodeIds.has(n)) : [];
    if (!id || !label || ids.length === 0) {
      warnings.push("skipped a group missing id, label, or known nodeIds");
      continue;
    }
    const frame = {
      ...(typeof g.x === "number" && Number.isFinite(g.x) ? { x: g.x } : {}),
      ...(typeof g.y === "number" && Number.isFinite(g.y) ? { y: g.y } : {}),
      ...(typeof g.width === "number" && Number.isFinite(g.width) && g.width > 0 ? { width: g.width } : {}),
      ...(typeof g.height === "number" && Number.isFinite(g.height) && g.height > 0 ? { height: g.height } : {}),
    };
    groups.push({ id, label: label.slice(0, 80), nodeIds: ids.slice(0, 200), ...frame });
  }
  return groups.length > 0 ? groups.slice(0, 50) : undefined;
}

function createDesign(args: Args) {
  const rawNodes = arr(args.nodes ?? []);
  if (rawNodes.length === 0) throw new Error("create_design needs at least one node");
  const warnings: string[] = [];
  const defaultTrafficRps = typeof args.trafficRps === "number" && Number.isFinite(args.trafficRps) && args.trafficRps >= 0 ? args.trafficRps : undefined;

  const counts = new Map<string, number>();
  const seenIds = new Set<string>();
  const specs: SpecNode[] = rawNodes.map((raw) => {
    const r = record(raw);
    const type = resolveType(r.type);
    const given = str(r.id);
    const n = (counts.get(type) ?? 0) + 1;
    counts.set(type, n);
    const id = given ?? `${type}-${n}`;
    if (seenIds.has(id)) throw new Error(`duplicate node id "${id}"`);
    seenIds.add(id);
    const def = getComponentDefinition(type)!;
    const rawCfg = r.config && typeof r.config === "object" && !Array.isArray(r.config) ? (r.config as Record<string, unknown>) : {};
    for (const k of Object.keys(rawCfg)) {
      if (!(k in def.defaultConfig) && !KNOWN_TOPOLOGY_CONFIG_KEYS.has(k)) {
        warnings.push(`node ${id} (${type}): unknown config key "${k}" (ignored by simulator)`);
      }
    }
    const mergedCfg: Record<string, unknown> = { ...def.defaultConfig, ...rawCfg };
    if (type === "client" && defaultTrafficRps !== undefined && mergedCfg.rps === undefined) {
      mergedCfg.rps = defaultTrafficRps;
    }
    if (mergedCfg.speculativeDraft !== undefined) {
      const draft = mergedCfg.speculativeDraft;
      const allowed = draft === "off" || draft === "on" || draft === "1b" || draft === "3b" || draft === "8b" || draft === true;
      if (!allowed) warnings.push(`node ${id} (${type}): speculativeDraft "${String(draft)}" is not off, on, 1b, 3b, or 8b`);
    }
    return {
      id,
      type,
      label: str(r.label) ?? def.name,
      config: mergedCfg,
      x: typeof r.x === "number" && Number.isFinite(r.x) ? r.x : undefined,
      y: typeof r.y === "number" && Number.isFinite(r.y) ? r.y : undefined,
    };
  });

  const rawEdges = args.edges === undefined ? [] : arr(args.edges);
  const byId = new Map(specs.map((s) => [s.id, s]));
  const edges: BuildsysEdge[] = [];
  const seenEdge = new Set<string>();
  for (const raw of rawEdges) {
    const r = record(raw);
    const from = str(r.from) ?? str(r.source);
    const to = str(r.to) ?? str(r.target);
    if (!from || !to) {
      warnings.push("skipped an edge without from/to endpoints");
      continue;
    }
    if (!byId.has(from) || !byId.has(to)) {
      warnings.push(`skipped edge ${from} -> ${to}: endpoint not in nodes`);
      continue;
    }
    if (from === to) {
      warnings.push(`skipped self-edge on ${from}`);
      continue;
    }
    const key = `${from}->${to}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    const a = byId.get(from)!;
    const b = byId.get(to)!;
    if (!isValidConnection(a.type, b.type)) {
      warnings.push(`skipped invalid connection ${a.type} -> ${b.type} (${from} -> ${to})`);
      continue;
    }
    const mode = str(r.mode);
    if (mode === "fallback" && theirKindFor(a.type) !== "breaker") warnings.push(fallbackWarning(from, to));
    const edgeMode = mode === "tap" || mode === "parallel" || mode === "fallback" || mode === "weight-sync" || mode === "batch" ? mode : undefined;
    if (mode && mode !== "request" && !edgeMode) warnings.push(`edge ${from} -> ${to}: unknown mode "${mode}" (using request)`);
    const batchSize = typeof r.batchSize === "number" && Number.isFinite(r.batchSize) ? Math.max(1, Math.min(10000, Math.round(r.batchSize))) : 16;
    const barrierMode = r.barrierMode === "group" ? "group" as const : "count" as const;
    const drop = typeof r.zeroVarianceDropPct === "number" && Number.isFinite(r.zeroVarianceDropPct) ? Math.max(0, Math.min(100, r.zeroVarianceDropPct)) : undefined;
    edges.push({
      id: `e-${from}-${to}`,
      source: from,
      target: to,
      type: "buildsys",
      data: {
        protocol: "HTTP",
        ...(edgeMode ? { mode: edgeMode } : {}),
        ...(edgeMode === "batch" ? { batchSize, barrierMode, ...(drop !== undefined ? { zeroVarianceDropPct: drop } : {}) } : {}),
      },
    });
  }

  // Automatic layout for nodes without a position: columns by depth,
  // barycenter-ordered to reduce edge crossings, with generous spacing so
  // edges and expanded drawers don't stack on top of each other.
  const needsLayout = specs.some((s) => s.x === undefined || s.y === undefined);
  const pos = new Map<string, { x: number; y: number }>();
  if (needsLayout) {
    // A card with its metrics drawer open is 224 tall; 300 leaves a 76px
    // corridor so wires keep full clearance between stacked cards.
    const ROW_PITCH = 300;
    const COL_GAP = 140;
    const estWidth = (label: string) => Math.min(340, Math.max(216, Math.ceil(label.length * 8.2 + 96)));

    const depth = depths(specs, edges);
    const cols = new Map<number, SpecNode[]>();
    for (const s of specs) {
      const d = depth.get(s.id) ?? 0;
      cols.set(d, [...(cols.get(d) ?? []), s]);
    }

    const parentsOf = new Map<string, string[]>();
    for (const e of edges) {
      const list = parentsOf.get(e.target) ?? [];
      list.push(e.source);
      parentsOf.set(e.target, list);
    }

    const sortedDepths = [...cols.keys()].sort((a, b) => a - b);
    const tallest = Math.max(1, ...[...cols.values()].map((c) => c.length));
    let cursorX = 80;

    for (const d of sortedDepths) {
      const col = cols.get(d)!;
      if (d > 0) {
        const bary = (id: string) => {
          const ys = (parentsOf.get(id) ?? [])
            .map((p) => pos.get(p)?.y)
            .filter((y): y is number => y !== undefined);
          return ys.length > 0 ? ys.reduce((a, b) => a + b, 0) / ys.length : Number.POSITIVE_INFINITY;
        };
        col.sort((a, b) => bary(a.id) - bary(b.id));
      }

      const lift = ((tallest - col.length) * ROW_PITCH) / 2;
      col.forEach((s, i) => pos.set(s.id, { x: cursorX, y: 80 + lift + i * ROW_PITCH }));
      const colMaxW = Math.max(216, ...col.map((s) => estWidth(s.label)));
      cursorX += colMaxW + COL_GAP;
    }
  }

  const placedNodes: BuildsysNode[] = specs.map((s) => {
    const base = createNodeFromRegistry(s.type, s.id, pos.get(s.id) ?? { x: s.x ?? 80, y: s.y ?? 80 })!;
    const placed = pos.get(s.id);
    const cfgReplicas = typeof s.config.replicas === "number" && Number.isFinite(s.config.replicas) && s.config.replicas >= 1 ? Math.round(s.config.replicas) : undefined;
    const resources = cfgReplicas !== undefined ? { ...base.data.resources, replicas: cfgReplicas } : base.data.resources;
    return {
      ...base,
      position: placed ?? { x: s.x ?? 80, y: s.y ?? 80 },
      data: { ...base.data, label: s.label, config: s.config, resources },
    };
  });
  // Agents pick coordinates without knowing a card grows to fit its name.
  const nodes = spreadOverlappingCards(placedNodes);

  if (!specs.some((s) => s.type === "client")) {
    warnings.push("the design has no client node - add one so traffic has a source");
  }

  const rawGroups = args.groups !== undefined
    ? args.groups
    : args.document && typeof args.document === "object" && !Array.isArray(args.document)
      ? (args.document as { groups?: unknown }).groups
      : undefined;
  const groups = parseGroups(rawGroups, seenIds, warnings);

  const document: WorkspaceDocument = {
    version: 1,
    name: str(args.name) ?? "Untitled design",
    nodes,
    edges,
    snapToGrid: true,
    selectedNodeId: null,
    onboardingDismissed: true,
    ...(groups ? { groups } : {}),
  };
  const parsed = workspaceDocumentSchema.safeParse(document);
  if (!parsed.success) throw new Error(`created document is invalid: ${parsed.error.issues.map((i) => i.message).join("; ")}`);
  const designId = storeDesign(parsed.data);
  return { designId, ...designLinks(designId), warnings, document: parsed.data };
}

function reachableFromClients(
  edges: readonly { from?: string; source?: string; to?: string; target?: string }[],
  clientIds: ReadonlySet<string>,
): Set<string> {
  const seen = new Set<string>(clientIds);
  const queue = [...clientIds];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const e of edges) {
      const to = e.to ?? e.target;
      if ((e.from ?? e.source) === cur && to && !seen.has(to)) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
}

function fallbackWarning(from: string, to: string): string {
  return `fallback connection ${from} -> ${to} is never used: only a circuit breaker switches to a fallback. Connect the fallback from a circuit breaker.`;
}

function validateDocument(document: unknown): { ok: boolean; errors: string[]; warnings: string[] } {
  const parsed = workspaceDocumentSchema.safeParse(document);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`), warnings: [] };
  }
  const doc = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];
  const types = new Map(doc.nodes.map((n) => [n.id, n.data.registryType]));
  for (const n of doc.nodes) {
    if (!getComponentDefinition(n.data.registryType)) errors.push(`node ${n.id}: unknown component type "${n.data.registryType}"`);
  }
  for (const e of doc.edges) {
    const a = types.get(e.source);
    const b = types.get(e.target);
    if (a && b && !isValidConnection(a, b)) warnings.push(`invalid connection ${a} -> ${b} (${e.source} -> ${e.target})`);
    if (a && e.data?.mode === "fallback" && theirKindFor(a) !== "breaker") warnings.push(fallbackWarning(e.source, e.target));
  }
  const clients = new Set(doc.nodes.filter((n) => n.data.registryType === "client").map((n) => n.id));
  if (clients.size === 0) warnings.push("no client node: nothing will generate traffic");
  const reach = reachableFromClients(doc.edges, clients);
  for (const n of doc.nodes) {
    if (!clients.has(n.id) && !reach.has(n.id)) warnings.push(`"${n.data.label}" (${n.id}) is not reachable from any client`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

const VENDOR_KINDS = new Set<NodeKind>(Object.values(OUR_TO_THEIRS));

function validateTopology(topology: unknown): { ok: boolean; errors: string[]; warnings: string[]; droppedFaults: string[]; cleaned?: Topology } {
  const t = record(topology);
  const nodes = arr(t.nodes ?? []).map((n) => record(n));
  const edges = arr(t.edges ?? []).map((n) => record(n));
  const errors: string[] = [];
  const warnings: string[] = [];
  const ids = new Set<string>();
  for (const n of nodes) {
    const id = str(n.id);
    const kind = str(n.kind);
    if (!id) { errors.push("a node is missing its id"); continue; }
    if (ids.has(id)) errors.push(`duplicate node id "${id}"`);
    ids.add(id);
    if (!kind || !VENDOR_KINDS.has(kind as NodeKind)) errors.push(`node ${id}: unknown kind "${kind ?? ""}"`);
  }
  for (const e of edges) {
    const from = str(e.from);
    const to = str(e.to);
    if (!from || !to || !ids.has(from) || !ids.has(to)) errors.push(`edge ${from ?? "?"} -> ${to ?? "?"}: endpoint not in nodes`);
    else if (e.mode === "fallback" && nodes.find((n) => n.id === from)?.kind !== "breaker") warnings.push(fallbackWarning(from, to));
  }
  const droppedFaults: string[] = [];
  const faults = sanitizeFaults(t.faults, topology as Topology, (index, why) => droppedFaults.push(`faults[${index}]: ${why}`));
  for (const d of droppedFaults) errors.push(`dropped ${d}`);
  const clients = new Set(nodes.filter((n) => n.kind === "client").map((n) => str(n.id)!));
  if (clients.size === 0) warnings.push("no client node: nothing will generate traffic");
  const reach = reachableFromClients(edges.map((e) => ({ from: str(e.from) ?? "", to: str(e.to) ?? "" })), clients);
  for (const n of nodes) {
    const id = str(n.id);
    if (id && !clients.has(id) && !reach.has(id)) warnings.push(`"${str(n.label) ?? id}" (${id}) is not reachable from any client`);
  }
  // Sanitized faults ride along even when droppedFaults make ok=false:
  // validation reports them as fixable errors, simulation proceeds
  // without them and surfaces them as warnings.
  const cleaned = ({ ...t, faults } as unknown as Topology);
  return { ok: errors.length === 0, errors, warnings, droppedFaults, cleaned };
}

function validateDesign(rawArgs: Args) {
  const args = designFromId(rawArgs);
  if (args.topology !== undefined) {
    const { cleaned, ...rest } = validateTopology(args.topology);
    void cleaned;
    return rest;
  }
  if (args.document !== undefined) return validateDocument(args.document);
  throw new Error("validate_design needs a document or a topology argument");
}

function simulateDesign(rawArgs: Args) {
  const args = designFromId(rawArgs);
  const warnings: string[] = [];
  let document: WorkspaceDocument;
  if (args.topology !== undefined) {
    const v = validateTopology(args.topology);
    const structural = v.errors.filter((e) => !e.startsWith("dropped "));
    if (structural.length > 0) throw new Error(`invalid topology: ${structural.join("; ")}`);
    warnings.push(...v.warnings, ...v.droppedFaults.map((d) => `dropped ${d} (simulation ran without it)`));
    const topo = v.cleaned ?? (args.topology as Topology);
    document = documentFromTopology(topo, "MCP design");
  } else if (args.document !== undefined) {
    const v = validateDocument(args.document);
    if (!v.ok) throw new Error(`invalid document: ${v.errors.join("; ")}`);
    warnings.push(...v.warnings);
    document = args.document as WorkspaceDocument;
  } else {
    throw new Error("simulate_design needs a document or a topology argument");
  }
  const options = {
    trafficRps: Math.max(1, num(args.trafficRps, 100)),
    durationSec: Math.min(3600, Math.max(1, num(args.durationSec, 10))),
    seed: Math.max(0, Math.round(num(args.seed, 42))),
    timeoutMs: num(args.timeoutMs, 0),
    maxRetries: num(args.maxRetries, 0),
    faults: (Array.isArray(args.faults) ? (args.faults as SimFault[]) : undefined),
  };
  // A long run outlasts an MCP client's per-call timeout, so it runs in the
  // background and is polled with get_simulation.
  if (args.background === true || estimatedOffered(options) > SYNC_OFFERED_LIMIT) {
    assertRunnable(document, options.trafficRps, options.durationSec);
    const job = startSimulationJob(document, options);
    jobWarnings.set(job.id, warnings);
    return {
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      warnings,
      next: `Background run (${estimatedOffered(options).toLocaleString()} offered requests). Call get_simulation with this jobId every few seconds until status is 'done'.`,
    };
  }
  const result = simulateArchitecture(document, options);
  return { summary: result.summary, nodes: result.nodes, warnings };
}

const jobWarnings = new Map<string, string[]>();

function getSimulation(args: Args) {
  const id = str(args.jobId);
  if (!id) throw new Error("get_simulation needs the jobId simulate_design returned");
  const job = getSimulationJob(id);
  if (!job) {
    jobWarnings.delete(id);
    throw new Error(`simulation ${id} not found or expired (finished runs are kept 15 minutes); run simulate_design again`);
  }
  if (job.status === "running") return { jobId: id, status: job.status, progress: Number(job.progress.toFixed(3)) };
  const warnings = jobWarnings.get(id) ?? [];
  if (job.status === "error") return { jobId: id, status: job.status, error: job.error, warnings };
  return { jobId: id, status: job.status, summary: job.result.summary, nodes: job.result.nodes, warnings };
}

async function designFromInfra(args: Args) {
  const repoUrl = str(args.repoUrl);
  const rawFiles = arr(args.files ?? []);
  if (!repoUrl && rawFiles.length === 0) {
    throw new Error("design_from_infra needs either repoUrl (public GitHub URL) or files ([{path, content}])");
  }

  let files: InfraFile[] = rawFiles.map((raw) => {
    const r = record(raw);
    const path = str(r.path);
    const content = typeof r.content === "string" ? r.content : "";
    if (!path) throw new Error("each file in files must have a non-empty path");
    return { path, content };
  });

  let defaultName = str(args.name);
  let fetchedFiles: string[] | undefined;
  if (repoUrl) {
    const fetched = await fetchGithubInfraFiles(repoUrl);
    files = [...fetched.files, ...files];
    fetchedFiles = fetched.files.map((f) => f.path);
    if (!defaultName) defaultName = fetched.repoLabel;
  }

  const profiles = arr(args.profiles ?? []).filter((p): p is string => typeof p === "string");
  const spec = buildInfraDesignSpec(files, defaultName, { profiles });
  const created = createDesign({
    name: spec.name,
    nodes: spec.nodes,
    edges: spec.edges,
    trafficRps: args.trafficRps,
  });
  return {
    ...created,
    detectedServices: spec.detectedServices,
    connections: spec.connections,
    skippedServices: spec.skippedServices,
    ...(fetchedFiles ? { fetchedFiles } : {}),
    assumptions: spec.assumptions,
  };
}

export type McpHandler = (args: Args) => unknown;

export const MCP_HANDLERS: Record<string, McpHandler> = {
  list_components: listComponents,
  get_component: getComponent,
  create_design: createDesign,
  design_from_infra: designFromInfra,
  validate_design: validateDesign,
  simulate_design: simulateDesign,
  get_simulation: getSimulation,
};

