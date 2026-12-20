/**
 * Reverse-engineers a Buildsys architecture from repository infrastructure
 * files (docker-compose.yml, Kubernetes manifests, package.json,
 * requirements.txt / pyproject.toml). Pure TypeScript, zero external deps.
 */

export interface InfraFile {
  path: string;
  content: string;
}

export interface DetectedService {
  id: string;
  label: string;
  type: string;
  source: string;
  replicas?: number;
  config?: Record<string, unknown>;
}

export interface InfraDesignSpec {
  name: string;
  nodes: Array<{ id: string; type: string; label: string; config?: Record<string, unknown> }>;
  edges: Array<{ from: string; to: string }>;
  detectedServices: DetectedService[];
  assumptions: string[];
}

interface RawService {
  id: string;
  label: string;
  image: string;
  source: string;
  replicas?: number;
  dependsOn: string[];
  envText: string;
  isPublic?: boolean;
}

function slugId(raw: string): string {
  const s = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return s || "svc";
}

function titleCase(raw: string): string {
  return raw
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

/** Map a service name + image string to a Buildsys registry component type. */
export function classifyService(name: string, image: string): { type: string; config?: Record<string, unknown> } {
  const hay = `${name} ${image}`.toLowerCase();

  // Gateways & load balancers
  if (/\b(kong|traefik|envoy|apigateway|api-gateway|gateway|krakend|tyk)\b/.test(hay)) {
    return { type: "api-gateway" };
  }
  if (/\b(haproxy|nginx|caddy|ingress|lb|loadbalancer|load-balancer)\b/.test(hay)) {
    return { type: /\b(haproxy|lb|loadbalancer|load-balancer)\b/.test(hay) ? "load-balancer" : "api-gateway" };
  }

  // AI Inference & Vector DB
  if (/\b(vllm|ollama|triton|tgi|text-generation-inference|llama-server|sglang)\b/.test(hay)) {
    return { type: "inference-service", config: { inferenceMode: "selfHosted" } };
  }
  if (/\b(openai|anthropic|cohere|groq|bedrock|vertex)\b/.test(hay)) {
    return { type: "inference-service", config: { inferenceMode: "hosted", hostedLatencyMs: 300 } };
  }
  if (/\b(qdrant|milvus|weaviate|chroma|chromadb|pinecone|pgvector|vespa)\b/.test(hay)) {
    return { type: "vector-database" };
  }

  // Data stores
  if (/\b(redis|valkey|memcached|dragonfly|keydb|elasticache)\b/.test(hay)) {
    return { type: "cache" };
  }
  if (/\b(elasticsearch|opensearch|meilisearch|typesense|solr)\b/.test(hay)) {
    return { type: "search-index" };
  }
  if (/\b(kafka|redpanda|pulsar|kinesis|eventhub)\b/.test(hay)) {
    return { type: "stream-broker" };
  }
  if (/\b(rabbitmq|rabbit|amqp|nats|sqs|activemq|bullmq|celery-broker)\b/.test(hay)) {
    return { type: "message-queue" };
  }
  if (/\b(minio|s3|localstack|gcs|blob|object-storage)\b/.test(hay)) {
    return { type: "object-storage" };
  }
  if (/\b(postgres|postgresql|mysql|mariadb|mongo|mongodb|cockroach|sqlite|mssql|supabase-db|db|database)\b/.test(hay)) {
    return { type: "database" };
  }

  // Observability
  if (/\b(prometheus|grafana|jaeger|zipkin|otel|opentelemetry|datadog|loki|tempo)\b/.test(hay)) {
    return { type: "observability" };
  }

  // Workers / cron / async consumers
  if (/\b(worker|consumer|sidekiq|celery|bull|job|jobs|processor|scheduler|cron)\b/.test(hay)) {
    return { type: "worker" };
  }

  // Default: application server
  return { type: "server" };
}

/**
 * Lightweight parser for docker-compose.yml / compose.yaml.
 * Extracts service names, images, deploy.replicas, depends_on, ports, and env.
 */
function parseDockerCompose(content: string, source: string): RawService[] {
  const lines = content.split(/\r?\n/);
  const services: RawService[] = [];

  let inServices = false;
  let servicesIndent = -1;
  let current: RawService | null = null;
  let currentIndent = -1;
  let subSection: "" | "depends_on" | "deploy" | "environment" | "ports" | "links" = "";
  let subIndent = -1;

  for (const rawLine of lines) {
    const stripped = rawLine.replace(/#.*$/, "");
    if (!stripped.trim()) continue;
    const indent = stripped.search(/\S/);
    const trimmed = stripped.trim();

    if (/^services\s*:\s*$/.test(trimmed)) {
      inServices = true;
      servicesIndent = indent;
      current = null;
      subSection = "";
      continue;
    }

    if (inServices && indent <= servicesIndent && /^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
      inServices = false;
      current = null;
      subSection = "";
      continue;
    }

    if (!inServices) continue;

    // Top-level key under services:
    if (currentIndent < 0 && /^[a-zA-Z0-9_.-]+\s*:\s*$/.test(trimmed)) {
      currentIndent = indent;
    }

    if (indent === currentIndent && /^[a-zA-Z0-9_.-]+\s*:\s*$/.test(trimmed)) {
      const name = trimmed.slice(0, -1).trim();
      current = {
        id: slugId(name),
        label: titleCase(name),
        image: "",
        source,
        dependsOn: [],
        envText: "",
      };
      services.push(current);
      subSection = "";
      subIndent = -1;
      continue;
    }

    if (!current || indent <= currentIndent) continue;

    // Inside a service block
    if (subSection && indent <= subIndent) {
      subSection = "";
      subIndent = -1;
    }

    const kv = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/);
    if (kv && (!subSection || indent === subIndent)) {
      const key = kv[1];
      const val = kv[2].trim().replace(/^["']|["']$/g, "");
      if (key === "image") {
        current.image = val;
        subSection = "";
      } else if (key === "depends_on") {
        subSection = "depends_on";
        subIndent = indent;
        if (val.startsWith("[") && val.endsWith("]")) {
          for (const dep of val.slice(1, -1).split(",")) {
            const d = dep.trim().replace(/^["']|["']$/g, "");
            if (d) current.dependsOn.push(slugId(d));
          }
          subSection = "";
        }
      } else if (key === "links") {
        subSection = "links";
        subIndent = indent;
      } else if (key === "deploy") {
        subSection = "deploy";
        subIndent = indent;
      } else if (key === "environment") {
        subSection = "environment";
        subIndent = indent;
      } else if (key === "ports") {
        subSection = "ports";
        subIndent = indent;
        current.isPublic = true;
      } else if (key === "replicas") {
        const n = Number(val);
        if (Number.isFinite(n) && n >= 1) current.replicas = Math.round(n);
      }
      continue;
    }

    if (subSection === "depends_on" || subSection === "links") {
      const listItem = trimmed.match(/^-\s*["']?([a-zA-Z0-9_.-]+)/);
      if (listItem) {
        current.dependsOn.push(slugId(listItem[1].split(":")[0]));
      } else if (kv && indent === subIndent + 2) {
        current.dependsOn.push(slugId(kv[1]));
      }
    } else if (subSection === "deploy") {
      const rep = trimmed.match(/^replicas\s*:\s*(\d+)/);
      if (rep) {
        const n = Number(rep[1]);
        if (Number.isFinite(n) && n >= 1) current.replicas = n;
      }
    } else if (subSection === "environment") {
      current.envText += ` ${trimmed}`;
    } else if (subSection === "ports") {
      current.isPublic = true;
    }
  }

  return services;
}

/**
 * Lightweight parser for Kubernetes YAML manifests (Deployment, StatefulSet, Ingress).
 */
function parseKubernetesYaml(content: string, source: string): RawService[] {
  const docs = content.split(/^---\s*$/m);
  const services: RawService[] = [];

  for (const doc of docs) {
    const kindMatch = doc.match(/^\s*kind\s*:\s*(\w+)/m);
    if (!kindMatch) continue;
    const kind = kindMatch[1];
    if (!["Deployment", "StatefulSet", "DaemonSet", "Ingress"].includes(kind)) continue;

    const nameMatch = doc.match(/metadata\s*:[\s\S]*?\n\s+name\s*:\s*["']?([a-zA-Z0-9_.-]+)/);
    const name = nameMatch ? nameMatch[1] : kind.toLowerCase();
    const imageMatch = doc.match(/^\s*image\s*:\s*["']?([^\s"']+)/m);
    const replicasMatch = doc.match(/^\s*replicas\s*:\s*(\d+)/m);

    const isIngress = kind === "Ingress";
    const dependsOn: string[] = [];
    if (isIngress) {
      for (const m of doc.matchAll(/service\s*:\s*\n\s+name\s*:\s*["']?([a-zA-Z0-9_.-]+)/g)) {
        dependsOn.push(slugId(m[1]));
      }
      for (const m of doc.matchAll(/serviceName\s*:\s*["']?([a-zA-Z0-9_.-]+)/g)) {
        dependsOn.push(slugId(m[1]));
      }
    }

    services.push({
      id: slugId(name),
      label: titleCase(name),
      image: isIngress ? "ingress" : (imageMatch ? imageMatch[1] : ""),
      source,
      replicas: replicasMatch ? Math.max(1, Number(replicasMatch[1])) : undefined,
      dependsOn,
      envText: doc,
      isPublic: isIngress,
    });
  }

  return services;
}

/**
 * Fallback/enrichment parser for package.json, requirements.txt, and pyproject.toml.
 */
function parseAppManifest(content: string, path: string): RawService[] {
  const hay = content.toLowerCase();
  const out: RawService[] = [];
  const deps: Array<{ id: string; label: string; image: string; pattern: RegExp }> = [
    { id: "database", label: "Database", image: "postgres", pattern: /\b(pg|postgres|prisma|drizzle-orm|typeorm|sequelize|mongoose|mongodb|mysql2|sqlalchemy|psycopg|asyncpg|pymongo)\b/ },
    { id: "cache", label: "Cache", image: "redis", pattern: /\b(redis|ioredis|@upstash\/redis|memcached|aioredis)\b/ },
    { id: "queue", label: "Message Queue", image: "rabbitmq", pattern: /\b(bullmq|bull|amqplib|celery|pika|@aws-sdk\/client-sqs)\b/ },
    { id: "stream", label: "Stream Broker", image: "kafka", pattern: /\b(kafkajs|confluent-kafka|aiokafka)\b/ },
    { id: "vectordb", label: "Vector Database", image: "qdrant", pattern: /\b(qdrant|@pinecone-database|pinecone|weaviate|chromadb|pymilvus)\b/ },
    { id: "search", label: "Search Index", image: "elasticsearch", pattern: /\b(@elastic\/elasticsearch|elasticsearch|meilisearch|typesense)\b/ },
    { id: "storage", label: "Object Storage", image: "s3", pattern: /\b(@aws-sdk\/client-s3|minio|boto3)\b/ },
    { id: "llm", label: "Inference Service", image: "openai", pattern: /\b(openai|@anthropic-ai\/sdk|anthropic|@ai-sdk\/|langchain)\b/ },
  ];

  const foundDeps: string[] = [];
  for (const d of deps) {
    if (d.pattern.test(hay)) {
      foundDeps.push(d.id);
      out.push({ id: d.id, label: d.label, image: d.image, source: path, dependsOn: [], envText: "" });
    }
  }

  let appName = "App Server";
  if (path.toLowerCase().endsWith("package.json")) {
    try {
      const pkg = JSON.parse(content) as { name?: string };
      if (pkg.name) appName = titleCase(pkg.name.replace(/^@[^/]+\//, ""));
    } catch {
      // ignore malformed package.json
    }
  }

  out.unshift({
    id: "app",
    label: appName,
    image: "node",
    source: path,
    dependsOn: foundDeps,
    envText: "",
    isPublic: true,
  });

  return out;
}

/**
 * Convert a list of repository infra/manifest files into a Buildsys design spec
 * ready to pass into `create_design`.
 */
export function buildInfraDesignSpec(files: InfraFile[], name?: string): InfraDesignSpec {
  const assumptions: string[] = [];
  const rawServices: RawService[] = [];

  const composeOrK8s = files.filter((f) => /\.(ya?ml)$/i.test(f.path));
  const manifests = files.filter((f) => /(package\.json|requirements\.txt|pyproject\.toml)$/i.test(f.path));

  for (const f of composeOrK8s) {
    if (/^\s*services\s*:/m.test(f.content)) {
      rawServices.push(...parseDockerCompose(f.content, f.path));
    } else if (/^\s*apiVersion\s*:/m.test(f.content)) {
      rawServices.push(...parseKubernetesYaml(f.content, f.path));
    }
  }

  if (rawServices.length === 0 && manifests.length > 0) {
    assumptions.push("No docker-compose or Kubernetes files provided; inferred services from application dependencies.");
    for (const f of manifests) {
      rawServices.push(...parseAppManifest(f.content, f.path));
    }
  }

  if (rawServices.length === 0) {
    throw new Error(
      "No recognizable services found. Pass docker-compose.yml, Kubernetes YAML manifests, or package.json / requirements.txt.",
    );
  }

  // Deduplicate services by id
  const byId = new Map<string, RawService>();
  for (const svc of rawServices) {
    const existing = byId.get(svc.id);
    if (!existing) {
      byId.set(svc.id, { ...svc, dependsOn: [...new Set(svc.dependsOn)] });
    } else {
      if (!existing.image && svc.image) existing.image = svc.image;
      if (svc.replicas && !existing.replicas) existing.replicas = svc.replicas;
      existing.dependsOn = [...new Set([...existing.dependsOn, ...svc.dependsOn])];
      existing.envText += ` ${svc.envText}`;
      if (svc.isPublic) existing.isPublic = true;
    }
  }

  const allServices = [...byId.values()];
  const detectedServices: DetectedService[] = [];
  const nodes: InfraDesignSpec["nodes"] = [
    { id: "client", type: "client", label: "Client", config: { timeoutMs: 2000 } },
  ];

  const typeById = new Map<string, string>();
  for (const svc of allServices) {
    const { type, config } = classifyService(svc.id, svc.image);
    const mergedCfg: Record<string, unknown> = { ...(config ?? {}) };
    if (svc.replicas && svc.replicas > 1) mergedCfg.replicas = svc.replicas;
    typeById.set(svc.id, type);
    detectedServices.push({
      id: svc.id,
      label: svc.label,
      type,
      source: svc.source,
      replicas: svc.replicas,
      config: Object.keys(mergedCfg).length > 0 ? mergedCfg : undefined,
    });
    nodes.push({
      id: svc.id,
      type,
      label: svc.label,
      config: Object.keys(mergedCfg).length > 0 ? mergedCfg : undefined,
    });
  }

  // Wire edges from explicit depends_on and env-var host references
  const edges: Array<{ from: string; to: string }> = [];
  const seenEdge = new Set<string>();
  const addEdge = (from: string, to: string) => {
    if (from === to) return;
    const k = `${from}->${to}`;
    if (seenEdge.has(k)) return;
    seenEdge.add(k);
    edges.push({ from, to });
  };

  for (const svc of allServices) {
    for (const dep of svc.dependsOn) {
      if (byId.has(dep)) addEdge(svc.id, dep);
    }
    if (svc.envText) {
      const envLower = svc.envText.toLowerCase();
      for (const other of allServices) {
        if (other.id === svc.id || other.id.length < 2) continue;
        // Match hostname references like redis://redis:6379, http://api:8080, DB_HOST=postgres
        const hostRe = new RegExp(`(?://|@|=|\\b)${other.id.replace(/[-]/g, "[-_]")}(?:[:/\\s,"']|$)`);
        if (hostRe.test(envLower)) {
          addEdge(svc.id, other.id);
        }
      }
    }
  }

  // Wire Client -> entrypoints (gateways/LBs first, else public servers, else roots with in-degree 0)
  const inDegree = new Map<string, number>();
  for (const svc of allServices) inDegree.set(svc.id, 0);
  for (const e of edges) inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);

  const gateways = allServices.filter((s) => {
    const t = typeById.get(s.id);
    return t === "api-gateway" || t === "load-balancer";
  });
  const publicServers = allServices.filter((s) => s.isPublic && typeById.get(s.id) === "server");
  const rootServers = allServices.filter((s) => (inDegree.get(s.id) ?? 0) === 0 && typeById.get(s.id) === "server");

  const entrypoints =
    gateways.length > 0
      ? gateways
      : publicServers.length > 0
        ? publicServers
        : rootServers.length > 0
          ? rootServers
          : [allServices[0]];

  for (const ep of entrypoints) {
    addEdge("client", ep.id);
  }

  // If a gateway has no outgoing edges yet, wire it to the servers
  for (const gw of gateways) {
    const hasOut = edges.some((e) => e.from === gw.id);
    if (!hasOut) {
      const targets = allServices.filter((s) => typeById.get(s.id) === "server");
      for (const t of targets) addEdge(gw.id, t.id);
    }
  }

  assumptions.push(
    "Added a synthetic Client entry node (2000ms timeout) wired to detected ingress/gateway/web services.",
  );
  if (allServices.every((s) => !s.replicas)) {
    assumptions.push("No replica counts found in manifests; services start at 1 replica.");
  }

  return {
    name: name ?? "Repository architecture",
    nodes,
    edges,
    detectedServices,
    assumptions,
  };
}
