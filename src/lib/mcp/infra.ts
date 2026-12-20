/**
 * Reverse-engineers a Buildsys architecture from repository infrastructure
 * files (docker-compose.yml, Kubernetes manifests, nginx/Caddy/HAProxy configs,
 * .env files, package.json, requirements.txt / pyproject.toml).
 * Pure TypeScript, zero external deps.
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

export interface InfraConnection {
  from: string;
  to: string;
  evidence: string;
}

export interface InfraDesignSpec {
  name: string;
  nodes: Array<{ id: string; type: string; label: string; config?: Record<string, unknown> }>;
  edges: Array<{ from: string; to: string }>;
  connections: InfraConnection[];
  detectedServices: DetectedService[];
  skippedServices: Array<{ id: string; reason: string }>;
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
  buildContext?: string;
  optional?: boolean;
  profiles?: string[];
  envFiles?: string[];
  restartNo?: boolean;
}

export interface InfraOptions {
  /** Compose profiles to treat as active (overrides COMPOSE_PROFILES from env files). */
  profiles?: string[];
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

function normPath(p: string): string {
  const parts: string[] = [];
  for (const seg of p.replace(/\\/g, "/").toLowerCase().split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function dirOf(p: string): string {
  return normPath(p).split("/").slice(0, -1).join("/");
}

function joinPath(dir: string, rel: string): string {
  return normPath(dir ? `${dir}/${rel}` : rel);
}

/** `${VAR:-default}` → `default`; bare `${VAR}` → empty. */
function envDefault(raw: string): string {
  return raw.replace(/\$\{[A-Za-z0-9_]+(?::?-([^}]*))?\}/g, (_, d: string | undefined) => d ?? "");
}

/** Map a service name + image string to a Buildsys registry component type. */
export function classifyService(name: string, image: string): { type: string; config?: Record<string, unknown> } {
  const hay = `${name} ${image}`.toLowerCase();
  const slug = slugId(name);

  // LLM gateways proxy model calls; they are not the app's front door
  if (/\b(ai-gateway|llm-gateway|litellm|portkey|one-api)\b/.test(hay)) {
    return { type: "server" };
  }

  // Gateways & load balancers
  if (/\b(kong|traefik|envoy|apigateway|api-gateway|gateway|krakend|tyk)\b/.test(hay)) {
    return { type: "api-gateway" };
  }
  if (/^(proxy|reverse-proxy|edge|edge-proxy|frontend-proxy|web-proxy)$/.test(slug)) {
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
  if (/\b(qdrant|milvus|weaviate|chroma|chromadb|pinecone|pgvector|pgvecto|vespa|myscale|seekdb|lancedb|vald|marqo)\b/.test(hay)) {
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
  if (
    /\b(postgres|postgresql|mysql|mariadb|mongo|mongodb|cockroach|cockroachdb|sqlite|mssql|supabase-db|clickhouse|cassandra|scylla|scylladb|neo4j|influxdb|timescale|timescaledb|couchbase|couchdb|etcd|oceanbase|vastbase|opengauss|matrixone|tidb|questdb|arangodb|surrealdb|oracle|intersystems|db|database)\b/.test(
      hay,
    )
  ) {
    return { type: "database" };
  }

  // Observability
  if (/\b(prometheus|grafana|jaeger|zipkin|otel|opentelemetry|datadog|loki|tempo)\b/.test(hay)) {
    return { type: "observability" };
  }

  // Workers / cron / async consumers
  if (/\b(worker|consumer|sidekiq|celery|bull|job|jobs|processor|scheduler|cron|beat)\b/.test(hay)) {
    return { type: "worker" };
  }

  // Default: application server
  return { type: "server" };
}

const DEV_TOOL_RE =
  /\b(adminer|pgadmin|phpmyadmin|mailhog|mailpit|mailcatcher|redis-commander|redisinsight|kafka-ui|kafdrop|akhq|kibana|dashboards|portainer|certbot|watchtower|dozzle|swagger-ui|mongo-express|flower)\b/;
const LOADGEN_RE = /\b(loadgenerator|load-generator|locust|k6|artillery|vegeta|gatling|loadtest|load-test)\b/;
const ONESHOT_RE = /\b(init|migrate|migration|migrations|seed|seeder|setup|bootstrap|createbuckets|create-buckets|permissions)\b/;

/**
 * Expand YAML anchors (`&name`), aliases (`*name`) and merge keys (`<<: *name`)
 * at the text level so the line-based parsers see shared blocks.
 */
export function expandYamlAnchors(content: string): string {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|\s)#.*$/, ""))
    .filter((l) => l.trim().length > 0);
  const indentOf = (l: string) => l.search(/\S/);
  const blocks = new Map<string, string[]>();
  const scalars = new Map<string, string>();

  const cleaned: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^(\s*(?:-\s+)?[^\s:][^:]*?\s*:\s*)&([\w.-]+)\s*(.*)$/);
    if (!m) {
      cleaned.push(line);
      continue;
    }
    const [, head, anchor, rest] = m;
    if (rest) {
      scalars.set(anchor, rest);
      cleaned.push(`${head}${rest}`);
      continue;
    }
    const base = indentOf(line);
    const body: string[] = [];
    for (let j = i + 1; j < lines.length && indentOf(lines[j]) > base; j++) body.push(lines[j]);
    const minIndent = body.length ? Math.min(...body.map(indentOf)) : 0;
    blocks.set(
      anchor,
      body.map((b) => b.slice(minIndent)),
    );
    cleaned.push(head.trimEnd());
  }

  const expand = (input: string[], depth: number): string[] => {
    if (depth > 5) return input;
    const out: string[] = [];
    for (const line of input) {
      const merge = line.match(/^(\s*)<<\s*:\s*\*([\w.-]+)\s*$/);
      if (merge && blocks.has(merge[2])) {
        const pad = " ".repeat(merge[1].length);
        out.push(...expand(blocks.get(merge[2])!, depth + 1).map((b) => pad + b));
        continue;
      }
      const alias = line.match(/^(\s*(?:-\s+)?)([^\s:][^:]*?)\s*:\s*\*([\w.-]+)\s*$/);
      if (alias) {
        const [, lead, key, name] = alias;
        if (blocks.has(name)) {
          const pad = " ".repeat(lead.length + 2);
          out.push(`${lead}${key}:`);
          out.push(...expand(blocks.get(name)!, depth + 1).map((b) => pad + b));
          continue;
        }
        if (scalars.has(name)) {
          out.push(`${lead}${key}: ${scalars.get(name)}`);
          continue;
        }
      }
      out.push(line);
    }
    return out;
  };

  return expand(cleaned, 0).join("\n");
}

function isLoopbackPort(item: string): boolean {
  return /^["']?(127\.0\.0\.1|localhost|\[::1\]|::1):/.test(item.trim());
}

/**
 * Lightweight parser for docker-compose.yml / compose.yaml.
 * Extracts service names, images, build context, replicas, depends_on, ports,
 * profiles, restart policy, env and command text.
 */
function parseDockerCompose(content: string, source: string): RawService[] {
  const lines = expandYamlAnchors(content).split(/\r?\n/);
  const services: RawService[] = [];

  let inServices = false;
  let servicesIndent = -1;
  let current: RawService | null = null;
  let currentIndent = -1;
  let subSection: "" | "depends_on" | "deploy" | "environment" | "ports" | "links" | "build" | "profiles" | "env_file" =
    "";
  const composeDir = dirOf(source);
  let subIndent = -1;
  let depEntryIndent = -1;

  for (const rawLine of lines) {
    const stripped = rawLine.replace(/(^|\s)#.*$/, "");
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
      depEntryIndent = -1;
      continue;
    }

    if (!current || indent <= currentIndent) continue;

    if (subSection && indent <= subIndent) {
      subSection = "";
      subIndent = -1;
      depEntryIndent = -1;
    }

    const kv = trimmed.match(/^([a-zA-Z0-9_.-]+)\s*:\s*(.*)$/);
    if (kv && (!subSection || indent === subIndent)) {
      const key = kv[1];
      const rawVal = kv[2].trim();
      const val = rawVal.replace(/^["']|["']$/g, "");
      const inlineList =
        rawVal.startsWith("[") && rawVal.endsWith("]")
          ? rawVal
              .slice(1, -1)
              .split(",")
              .map((s) => s.trim().replace(/^["']|["']$/g, ""))
              .filter(Boolean)
          : null;
      subSection = "";
      if (key === "image") {
        current.image = val;
      } else if (key === "build") {
        if (val) current.buildContext = val;
        else {
          subSection = "build";
          subIndent = indent;
        }
      } else if (key === "depends_on" || key === "links") {
        if (inlineList) {
          for (const d of inlineList) current.dependsOn.push(slugId(d.split(":")[0]));
        } else {
          subSection = key;
          subIndent = indent;
          depEntryIndent = -1;
        }
      } else if (key === "deploy") {
        subSection = "deploy";
        subIndent = indent;
      } else if (key === "environment") {
        subSection = "environment";
        subIndent = indent;
      } else if (key === "command" || key === "entrypoint") {
        current.envText += ` ${val}`;
      } else if (key === "ports") {
        if (inlineList) {
          if (inlineList.some((p) => !isLoopbackPort(p))) current.isPublic = true;
        } else {
          subSection = "ports";
          subIndent = indent;
        }
      } else if (key === "profiles") {
        current.optional = true;
        current.profiles = inlineList ?? (val ? [val] : []);
        if (!inlineList && !val) {
          subSection = "profiles";
          subIndent = indent;
        }
      } else if (key === "env_file") {
        current.envFiles ??= [];
        const listed = inlineList ?? (val ? [val] : []);
        for (const p of listed) current.envFiles.push(joinPath(composeDir, p));
        if (!inlineList && !val) {
          subSection = "env_file";
          subIndent = indent;
        }
      } else if (key === "restart") {
        if (val === "no" || val === "false") current.restartNo = true;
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
      } else if (kv) {
        if (depEntryIndent < 0) depEntryIndent = indent;
        if (indent === depEntryIndent) current.dependsOn.push(slugId(kv[1]));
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
      const item = trimmed.match(/^-\s*(.+)$/);
      if (item && (/^target\s*:/.test(item[1]) || !isLoopbackPort(item[1]))) current.isPublic = true;
      const hostIp = trimmed.match(/^host_ip\s*:\s*["']?([^"'\s]+)/);
      if (hostIp && /^(127\.0\.0\.1|localhost|::1)$/.test(hostIp[1])) current.isPublic = false;
    } else if (subSection === "build") {
      const ctx = trimmed.match(/^context\s*:\s*["']?([^"'\s]+)/);
      if (ctx) current.buildContext = ctx[1];
    } else if (subSection === "profiles") {
      const item = trimmed.match(/^-\s*["']?([^"'\s]+)/);
      if (item) current.profiles?.push(item[1]);
    } else if (subSection === "env_file") {
      const item = trimmed.match(/^-\s*(?:path\s*:\s*)?["']?([^"'\s]+)/);
      if (item) current.envFiles?.push(joinPath(composeDir, item[1]));
    }
  }

  return services;
}

/**
 * Lightweight parser for Kubernetes YAML manifests (Deployment, StatefulSet,
 * DaemonSet, Ingress, and Service selector / exposure mapping).
 */
function parseKubernetesYaml(
  content: string,
  source: string,
): { services: RawService[]; k8sServiceAliases: Map<string, string>; exposed: Set<string> } {
  const docs = expandYamlAnchors(content).split(/^---\s*$/m);
  const services: RawService[] = [];
  const k8sServiceAliases = new Map<string, string>();
  const exposed = new Set<string>();

  for (const doc of docs) {
    const kindMatch = doc.match(/^\s*kind\s*:\s*(\w+)/m);
    if (!kindMatch) continue;
    const kind = kindMatch[1];

    const nameMatch = doc.match(/metadata\s*:[\s\S]*?\n\s+name\s*:\s*["']?([a-zA-Z0-9_.-]+)/);
    const name = nameMatch ? nameMatch[1] : kind.toLowerCase();

    if (kind === "Service") {
      const selectorMatch = doc.match(
        /selector\s*:[\s\S]*?\n\s+(?:app|app\.kubernetes\.io\/name|name)\s*:\s*["']?([a-zA-Z0-9_.-]+)/,
      );
      if (selectorMatch) {
        const target = slugId(selectorMatch[1]);
        k8sServiceAliases.set(slugId(name), target);
        if (/^\s*type\s*:\s*["']?(LoadBalancer|NodePort)/m.test(doc)) exposed.add(target);
      }
      continue;
    }

    if (!["Deployment", "StatefulSet", "DaemonSet", "Ingress"].includes(kind)) continue;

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

  return { services, k8sServiceAliases, exposed };
}

const PROXY_CONFIG_RE = /\b(proxy_pass|reverse_proxy|fastcgi_pass|grpc_pass)\b|^\s*upstream\s+\S+\s*\{|^\s*backend\s+\S+/m;

/** Extract upstream target hostnames from nginx.conf, Caddyfile, or haproxy.cfg. */
function extractProxyTargets(content: string): string[] {
  const targets = new Set<string>();
  for (const m of content.matchAll(/(?:proxy_pass|fastcgi_pass|grpc_pass)\s+(?:(?:https?|grpcs?):\/\/)?([a-zA-Z0-9_.-]+)/gi)) {
    targets.add(slugId(m[1]));
  }
  for (const m of content.matchAll(/^\s*server\s+(?:[a-zA-Z0-9_-]+\s+)?([a-zA-Z0-9_.-]+):\d+/gm)) {
    targets.add(slugId(m[1]));
  }
  for (const m of content.matchAll(/reverse_proxy\s+(?:https?:\/\/)?([a-zA-Z0-9_.-]+)(?::\d+)?/gi)) {
    targets.add(slugId(m[1]));
  }
  return [...targets];
}

/** True when `envLower` references `targetId` as a host/URL (strict for short names). */
function envReferencesHost(envLower: string, targetId: string): boolean {
  const pattern = targetId.replace(/[-]/g, "[-_]");
  const strongRe = new RegExp(
    `(?:://|@)${pattern}(?:[:/\\s,"'}]|$)|(?:_host|_addr|_server|_endpoint|_url)\\s*[:=]\\s*["']?(?:\\$\\{[a-z0-9_]+:?-)?(?:[a-z+]+://)?${pattern}(?:[:/\\s,"'}]|$)|\\b${pattern}:\\d{2,5}\\b`,
  );
  if (strongRe.test(envLower)) return true;
  if (targetId.length >= 4) {
    const mediumRe = new RegExp(`(?:=|:)\\s*["']?${pattern}(?:[:/\\s,"'}]|$)`);
    if (mediumRe.test(envLower)) return true;
  }
  return false;
}

/** Fallback parser for package.json, requirements.txt, and pyproject.toml. */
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

/** Why a service is left out of the runtime graph, or null to keep it. */
function skipReason(svc: RawService, activeProfiles: Set<string> | null, profileFallback: Set<string>): string | null {
  const hay = `${svc.id} ${svc.image} ${svc.buildContext ?? ""}`.toLowerCase();
  if (svc.optional) {
    const names = svc.profiles ?? [];
    if (activeProfiles) {
      if (!names.some((p) => activeProfiles.has(p.toLowerCase()))) {
        return `profile ${names.join("/") || "?"} not active`;
      }
    } else if (!profileFallback.has(svc.id)) {
      return `behind compose profile ${names.join("/") || "?"} (not started by default)`;
    }
  }
  if (DEV_TOOL_RE.test(hay)) return "admin/dev tool, not on the request path";
  if (ONESHOT_RE.test(svc.id) || (svc.restartNo && ONESHOT_RE.test(hay))) return "one-shot init/migration job";
  return null;
}

function composeProfilesFrom(envFiles: InfraFile[]): Set<string> | null {
  for (const f of envFiles) {
    const m = f.content.match(/^\s*COMPOSE_PROFILES\s*=\s*["']?([^"'\r\n#]*)/m);
    if (m) {
      return new Set(
        envDefault(m[1])
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      );
    }
  }
  return null;
}

/**
 * Convert a list of repository infra/manifest files into a Buildsys design spec
 * ready to pass into `create_design`.
 */
export function buildInfraDesignSpec(files: InfraFile[], name?: string, options: InfraOptions = {}): InfraDesignSpec {
  const assumptions: string[] = [];
  const rawServices: RawService[] = [];
  const k8sAliases = new Map<string, string>();
  const k8sExposed = new Set<string>();

  const yamlFiles = files.filter((f) => /\.(ya?ml)$/i.test(f.path));
  const manifests = files.filter((f) => /(package\.json|requirements\.txt|pyproject\.toml)$/i.test(f.path));
  const proxyConfigs = files.filter(
    (f) =>
      !/\.(ya?ml|json|toml|txt)$/i.test(f.path) &&
      (/(nginx\.conf|caddyfile|haproxy\.cfg|\.conf)$/i.test(f.path) || PROXY_CONFIG_RE.test(f.content)),
  );
  const envFiles = files.filter((f) => /(^|\/)(\.env(\.[a-z]+)?|[^/]+\.env)$/i.test(normPath(f.path)));

  for (const f of yamlFiles) {
    if (/^\s*services\s*:/m.test(f.content)) {
      rawServices.push(...parseDockerCompose(f.content, f.path));
    } else if (/^\s*apiVersion\s*:/m.test(f.content)) {
      const parsed = parseKubernetesYaml(f.content, f.path);
      rawServices.push(...parsed.services);
      for (const [k, v] of parsed.k8sServiceAliases) k8sAliases.set(k, v);
      for (const id of parsed.exposed) k8sExposed.add(id);
    }
  }

  if (rawServices.length === 0 && manifests.length > 0) {
    assumptions.push("No docker-compose or Kubernetes files provided; inferred services from application dependencies.");
    for (const f of manifests) rawServices.push(...parseAppManifest(f.content, f.path));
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
      if (!existing.buildContext && svc.buildContext) existing.buildContext = svc.buildContext;
      if (svc.replicas && !existing.replicas) existing.replicas = svc.replicas;
      existing.dependsOn = [...new Set([...existing.dependsOn, ...svc.dependsOn])];
      existing.envText += ` ${svc.envText}`;
      if (svc.isPublic) existing.isPublic = true;
      if (svc.optional === false) existing.optional = false;
    }
  }
  for (const id of k8sExposed) {
    const svc = byId.get(id);
    if (svc) svc.isPublic = true;
  }

  // Active compose profiles: explicit option, else COMPOSE_PROFILES from an env file
  const activeProfiles = options.profiles?.length
    ? new Set(options.profiles.map((p) => p.toLowerCase()))
    : composeProfilesFrom(envFiles);
  const profileFallback = new Set<string>();
  if (activeProfiles) {
    assumptions.push(`Active compose profiles: ${[...activeProfiles].join(", ") || "(none)"}.`);
  } else {
    // Unknown profiles: keep the first optional dependency of each kind that a default service needs
    const seenKind = new Set<string>();
    for (const svc of byId.values()) {
      if (svc.optional) continue;
      for (const dep of svc.dependsOn) {
        const target = byId.get(dep);
        if (!target?.optional || profileFallback.has(dep)) continue;
        const kind = classifyService(target.id, target.image).type;
        if (seenKind.has(kind)) continue;
        seenKind.add(kind);
        profileFallback.add(dep);
      }
    }
    if (profileFallback.size > 0) {
      assumptions.push(
        `Compose profiles unknown; kept ${[...profileFallback].join(", ")} as the first optional dependency of each kind. Pass .env.example (COMPOSE_PROFILES) or the profiles argument to choose exactly.`,
      );
    }
  }

  // Drop services that are not on the runtime request path
  const skippedServices: Array<{ id: string; reason: string }> = [];
  const loadGenerators = new Set<string>();
  for (const svc of [...byId.values()]) {
    if (LOADGEN_RE.test(`${svc.id} ${svc.image}`.toLowerCase())) {
      loadGenerators.add(svc.id);
      continue;
    }
    const reason = skipReason(svc, activeProfiles, profileFallback);
    if (reason) {
      skippedServices.push({ id: svc.id, reason });
      byId.delete(svc.id);
    }
  }
  if (skippedServices.length > 0) {
    assumptions.push(
      `Left out ${skippedServices.length} service(s) not on the request path: ${skippedServices.map((s) => `${s.id} (${s.reason})`).join(", ")}.`,
    );
  }

  const typeById = new Map<string, string>();
  for (const svc of byId.values()) {
    if (loadGenerators.has(svc.id)) continue;
    typeById.set(svc.id, classifyService(svc.id, svc.image || svc.buildContext || "").type);
  }

  // A proxy config that lives inside a service's build context makes it a gateway
  const configOwners = new Map<InfraFile, string[]>();
  for (const pf of proxyConfigs) {
    const p = normPath(pf.path);
    const owners = [...byId.values()]
      .filter((s) => s.buildContext && normPath(s.buildContext) && p.startsWith(`${normPath(s.buildContext)}/`))
      .map((s) => s.id);
    for (const o of owners) {
      const t = typeById.get(o);
      if (t !== "api-gateway" && t !== "load-balancer") typeById.set(o, "api-gateway");
    }
    configOwners.set(pf, owners);
  }

  const resolveTarget = (rawTarget: string): string | null => {
    if (byId.has(rawTarget)) return rawTarget;
    const aliased = k8sAliases.get(rawTarget);
    if (aliased && byId.has(aliased)) return aliased;
    return null;
  };

  // Edges with evidence
  const edgeEvidence = new Map<string, InfraConnection>();
  const addEdge = (from: string, to: string, evidence: string) => {
    if (from === to) return;
    const k = `${from}->${to}`;
    if (!edgeEvidence.has(k)) edgeEvidence.set(k, { from, to, evidence });
  };
  const removeEdge = (from: string, to: string) => edgeEvidence.delete(`${from}->${to}`);
  const currentEdges = () => [...edgeEvidence.values()];

  const services = [...byId.values()];
  for (const svc of services) {
    for (const dep of svc.dependsOn) {
      const target = resolveTarget(dep);
      if (target) addEdge(svc.id, target, "depends_on");
    }
    if (svc.envText) {
      const envLower = svc.envText.toLowerCase();
      for (const other of services) {
        if (other.id === svc.id || other.id.length < 2) continue;
        if (envReferencesHost(envLower, other.id)) addEdge(svc.id, other.id, "env host reference");
      }
      for (const [alias, targetId] of k8sAliases) {
        if (targetId === svc.id || !byId.has(targetId)) continue;
        if (envReferencesHost(envLower, alias)) addEdge(svc.id, targetId, `env reference to Service ${alias}`);
      }
    }
  }

  // Gateway upstreams from nginx.conf / Caddyfile / haproxy.cfg
  const isGateway = (id: string) => {
    const t = typeById.get(id);
    return t === "api-gateway" || t === "load-balancer";
  };
  const gateways = services.filter((s) => isGateway(s.id));
  for (const pf of proxyConfigs) {
    const owners = configOwners.get(pf)?.length ? configOwners.get(pf)! : gateways.map((g) => g.id);
    for (const t of extractProxyTargets(pf.content)) {
      const resolved = resolveTarget(t);
      if (!resolved) continue;
      for (const gw of owners) addEdge(gw, resolved, `proxy upstream in ${pf.path}`);
    }
  }

  // Env files: attribute to services that load them via env_file, else by build context, else the only server
  const providedEnv = new Set(envFiles.map((f) => normPath(f.path)));
  for (const ef of envFiles) {
    const p = normPath(ef.path);
    const dir = dirOf(ef.path);
    const servers = services.filter((s) => typeById.get(s.id) === "server");
    let owners = services.filter((s) => s.envFiles?.includes(p));
    if (owners.length === 0 && dir) {
      owners = services.filter((s) => s.buildContext && normPath(s.buildContext) === dir);
    }
    if (owners.length === 0 && servers.length === 1) owners = servers;
    const envLower = ef.content.toLowerCase();
    if (owners.length === 0) {
      if (services.some((o) => o.id.length >= 2 && envReferencesHost(envLower, o.id))) {
        assumptions.push(`Could not tell which service reads ${ef.path}; its hosts were not wired.`);
      }
      continue;
    }
    for (const owner of owners) {
      for (const other of services) {
        if (other.id === owner.id || other.id.length < 2) continue;
        if (envReferencesHost(envLower, other.id)) addEdge(owner.id, other.id, `host in ${ef.path}`);
      }
    }
  }

  // Load generators stand in for real users: their targets become entrypoints
  const loadgenTargets = new Set<string>();
  for (const lg of loadGenerators) {
    for (const e of currentEdges()) {
      if (e.from === lg) loadgenTargets.add(e.to);
      if (e.from === lg || e.to === lg) removeEdge(e.from, e.to);
    }
    byId.delete(lg);
    skippedServices.push({ id: lg, reason: "load generator (replaced by Client)" });
  }
  const runtime = services.filter((s) => !loadGenerators.has(s.id));

  // Redis used by a worker is a job broker, not a cache
  const brokers: string[] = [];
  for (const e of currentEdges()) {
    if (typeById.get(e.from) === "worker" && typeById.get(e.to) === "cache" && !brokers.includes(e.to)) {
      typeById.set(e.to, "message-queue");
      brokers.push(e.to);
    }
  }
  if (brokers.length > 0) {
    assumptions.push(
      `Treated ${brokers.join(", ")} as a job queue because a worker depends on it (Sidekiq/Celery/BullMQ pattern).`,
    );
  }

  // Workers consume from queues/streams: depends_on is startup order, not data flow
  const reversed: string[] = [];
  for (const e of currentEdges()) {
    const toType = typeById.get(e.to);
    if (typeById.get(e.from) === "worker" && (toType === "message-queue" || toType === "stream-broker")) {
      removeEdge(e.from, e.to);
      addEdge(e.to, e.from, `consumer of ${e.to} (reversed ${e.evidence})`);
      reversed.push(`${e.to} → ${e.from}`);
    }
  }
  if (reversed.length > 0) {
    assumptions.push(`Workers read from their queue, so edges run queue → worker (${reversed.join(", ")}).`);
  }

  // Cache-aside: a server talking to one cache and a database reads through the cache
  const cacheRouted: string[] = [];
  for (const svc of runtime) {
    if (typeById.get(svc.id) !== "server") continue;
    const outTargets = currentEdges().filter((e) => e.from === svc.id).map((e) => e.to);
    const caches = outTargets.filter((id) => typeById.get(id) === "cache");
    const dbs = outTargets.filter((id) => typeById.get(id) === "database");
    if (caches.length !== 1 || dbs.length === 0) continue;
    for (const dbId of dbs) {
      removeEdge(svc.id, dbId);
      addEdge(caches[0], dbId, `inferred cache-aside for ${svc.id}`);
      cacheRouted.push(`${svc.id} → ${caches[0]} → ${dbId}`);
    }
  }
  if (cacheRouted.length > 0) {
    assumptions.push(
      `Guessed cache-aside reads (${cacheRouted.join(", ")}): only cache misses reach the database. If the cache is only for sessions or rate limits, connect the service to the database directly.`,
    );
  }

  // Gateways with no discovered upstream front every server
  for (const gw of runtime.filter((s) => isGateway(s.id))) {
    if (!currentEdges().some((e) => e.from === gw.id)) {
      for (const t of runtime.filter((s) => typeById.get(s.id) === "server")) {
        addEdge(gw.id, t.id, "assumed: gateway with no upstream config");
      }
    }
  }

  // Entrypoints: front-most gateways, public servers no gateway fronts, load generator targets
  const edgesNow = currentEdges();
  const gatewayTargets = new Set(edgesNow.filter((e) => isGateway(e.from)).map((e) => e.to));
  const nonObs = runtime.filter((s) => typeById.get(s.id) !== "observability");
  const inDegree = new Map<string, number>();
  for (const s of runtime) inDegree.set(s.id, 0);
  for (const e of edgesNow) {
    if (typeById.get(e.from) === "observability") continue;
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const entry = new Map<string, string>();
  for (const gw of nonObs.filter((s) => isGateway(s.id) && !gatewayTargets.has(s.id))) {
    entry.set(gw.id, "front-most gateway");
  }
  for (const s of nonObs) {
    if (typeById.get(s.id) === "server" && s.isPublic && !gatewayTargets.has(s.id)) {
      entry.set(s.id, "publishes a public port");
    }
  }
  for (const t of loadgenTargets) {
    if (byId.has(t) && !gatewayTargets.has(t)) entry.set(t, "load generator target");
  }
  if (entry.size === 0) {
    for (const s of nonObs) {
      if (typeById.get(s.id) === "server" && (inDegree.get(s.id) ?? 0) === 0) entry.set(s.id, "no inbound edges");
    }
  }
  if (entry.size === 0) {
    const fallback = nonObs[0] ?? runtime[0];
    if (fallback) entry.set(fallback.id, "fallback: first service");
  }
  for (const [id, why] of entry) addEdge("client", id, `client entry (${why})`);

  const detectedServices: DetectedService[] = [];
  const nodes: InfraDesignSpec["nodes"] = [
    { id: "client", type: "client", label: "Client", config: { timeoutMs: 2000 } },
  ];
  for (const svc of runtime) {
    const type = typeById.get(svc.id)!;
    const base = classifyService(svc.id, svc.image || svc.buildContext || "");
    const mergedCfg: Record<string, unknown> = base.type === type ? { ...(base.config ?? {}) } : {};
    if (svc.replicas && svc.replicas > 1) mergedCfg.replicas = svc.replicas;
    const config = Object.keys(mergedCfg).length > 0 ? mergedCfg : undefined;
    detectedServices.push({ id: svc.id, label: svc.label, type, source: svc.source, replicas: svc.replicas, config });
    nodes.push({ id: svc.id, type, label: svc.label, config });
  }

  const connections = currentEdges();
  const isolated = runtime.filter((s) => !connections.some((e) => e.from === s.id || e.to === s.id));
  if (isolated.length > 0) {
    assumptions.push(
      `No connection evidence for ${isolated.map((s) => s.id).join(", ")}; they appear on the canvas unwired.`,
    );
  }
  const missingEnv = [
    ...new Set(runtime.flatMap((s) => s.envFiles ?? []).filter((p) => !providedEnv.has(p))),
  ];
  if (missingEnv.length > 0) {
    assumptions.push(
      `Services load env files that were not provided (${missingEnv.join(", ")}); pass them (or their .example) to find more connections.`,
    );
  }

  assumptions.push("Added a synthetic Client entry node (2000ms timeout) wired to the detected entrypoints.");
  if (runtime.every((s) => !s.replicas)) {
    assumptions.push("No replica counts found in manifests; services start at 1 replica.");
  }

  return {
    name: name ?? "Repository architecture",
    nodes,
    edges: connections.map(({ from, to }) => ({ from, to })),
    connections,
    detectedServices,
    skippedServices,
    assumptions,
  };
}
