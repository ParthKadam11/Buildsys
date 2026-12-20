import { describe, expect, it } from "vitest";
import { buildInfraDesignSpec, classifyService } from "./infra";
import { MCP_HANDLERS } from "./tools";
import type { WorkspaceDocument } from "../domain";

describe("classifyService", () => {
  it("maps common infra images and service names to Buildsys component types", () => {
    expect(classifyService("nginx", "nginx:alpine").type).toBe("api-gateway");
    expect(classifyService("db", "postgres:16").type).toBe("database");
    expect(classifyService("cache", "redis:7").type).toBe("cache");
    expect(classifyService("broker", "confluentinc/cp-kafka:7.6").type).toBe("stream-broker");
    expect(classifyService("mq", "rabbitmq:3-management").type).toBe("message-queue");
    expect(classifyService("vectors", "qdrant/qdrant:latest").type).toBe("vector-database");
    expect(classifyService("llm", "vllm/vllm-openai:latest")).toEqual({
      type: "inference-service",
      config: { inferenceMode: "selfHosted" },
    });
    expect(classifyService("bg-worker", "myorg/app:latest").type).toBe("worker");
    expect(classifyService("api", "myorg/api:latest").type).toBe("server");
  });
});

describe("buildInfraDesignSpec", () => {
  it("parses docker-compose.yml with cache-aside routing and worker consumer direction", () => {
    const compose = `
services:
  nginx:
    image: nginx:alpine
    ports:
      - "80:80"
    depends_on:
      - api
  api:
    image: myorg/api:latest
    deploy:
      replicas: 3
    depends_on:
      - postgres
      - rabbitmq
    environment:
      - REDIS_URL=redis://redis:6379
  worker:
    image: myorg/worker:latest
    depends_on:
      - rabbitmq
      - postgres
  postgres:
    image: postgres:16
  redis:
    image: redis:7
  rabbitmq:
    image: rabbitmq:3
`;
    const spec = buildInfraDesignSpec([{ path: "docker-compose.yml", content: compose }], "My App");
    expect(spec.name).toBe("My App");
    const byId = new Map(spec.nodes.map((n) => [n.id, n]));
    expect(byId.get("client")?.type).toBe("client");
    expect(byId.get("nginx")?.type).toBe("api-gateway");
    expect(byId.get("api")?.type).toBe("server");
    expect(byId.get("api")?.config?.replicas).toBe(3);
    expect(byId.get("worker")?.type).toBe("worker");
    expect(byId.get("postgres")?.type).toBe("database");
    expect(byId.get("redis")?.type).toBe("cache");
    expect(byId.get("rabbitmq")?.type).toBe("message-queue");

    const edgeSet = new Set(spec.edges.map((e) => `${e.from}->${e.to}`));
    expect(edgeSet.has("client->nginx")).toBe(true);
    expect(edgeSet.has("nginx->api")).toBe(true);
    // Cache-aside: api -> redis -> postgres (not api -> postgres directly)
    expect(edgeSet.has("api->redis")).toBe(true);
    expect(edgeSet.has("redis->postgres")).toBe(true);
    expect(edgeSet.has("api->postgres")).toBe(false);
    // Queue consumer direction: api -> rabbitmq -> worker -> postgres
    expect(edgeSet.has("api->rabbitmq")).toBe(true);
    expect(edgeSet.has("rabbitmq->worker")).toBe(true);
    expect(edgeSet.has("worker->rabbitmq")).toBe(false);
    expect(edgeSet.has("worker->postgres")).toBe(true);
  });

  it("resolves Kubernetes Service selector aliases from Ingress to Deployment", () => {
    const k8s = `
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web-ingress
spec:
  rules:
    - http:
        paths:
          - backend:
              service:
                name: api-svc
---
apiVersion: v1
kind: Service
metadata:
  name: api-svc
spec:
  selector:
    app: api
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  replicas: 4
  template:
    spec:
      containers:
        - name: api
          image: myorg/api:1.0
          env:
            - name: DATABASE_URL
              value: postgres://db:5432/app
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: db
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: postgres
          image: postgres:16
`;
    const spec = buildInfraDesignSpec([{ path: "k8s/deploy.yaml", content: k8s }]);
    const byId = new Map(spec.nodes.map((n) => [n.id, n]));
    expect(byId.get("web-ingress")?.type).toBe("api-gateway");
    expect(byId.get("api")?.config?.replicas).toBe(4);
    expect(byId.get("db")?.type).toBe("database");
    const edgeSet = new Set(spec.edges.map((e) => `${e.from}->${e.to}`));
    expect(edgeSet.has("client->web-ingress")).toBe(true);
    expect(edgeSet.has("web-ingress->api")).toBe(true);
    expect(edgeSet.has("api->db")).toBe(true);
  });

  it("extracts proxy_pass targets from nginx.conf and handles 4-space compose depends_on objects", () => {
    const compose = `
services:
    nginx:
        image: nginx:alpine
        ports:
            - "80:80"
    api:
        image: myorg/api:latest
        depends_on:
            db:
                condition: service_healthy
    db:
        image: postgres:16
`;
    const nginxConf = `
server {
  location /api {
    proxy_pass http://api:8000;
  }
}
`;
    const spec = buildInfraDesignSpec([
      { path: "docker-compose.yml", content: compose },
      { path: "nginx.conf", content: nginxConf },
    ]);
    const edgeSet = new Set(spec.edges.map((e) => `${e.from}->${e.to}`));
    expect(edgeSet.has("client->nginx")).toBe(true);
    expect(edgeSet.has("nginx->api")).toBe(true);
    expect(edgeSet.has("api->db")).toBe(true);
  });

  it("falls back to package.json dependencies when no compose or k8s files exist", () => {
    const pkg = JSON.stringify({
      name: "@acme/rag-api",
      dependencies: {
        express: "^4.19.0",
        ioredis: "^5.4.0",
        prisma: "^5.0.0",
        openai: "^4.0.0",
        "@qdrant/js-client-rest": "^1.9.0",
      },
    });
    const spec = buildInfraDesignSpec([{ path: "package.json", content: pkg }]);
    const types = new Set(spec.nodes.map((n) => n.type));
    expect(types.has("client")).toBe(true);
    expect(types.has("server")).toBe(true);
    expect(types.has("cache")).toBe(true);
    expect(types.has("database")).toBe(true);
    expect(types.has("inference-service")).toBe(true);
    expect(types.has("vector-database")).toBe(true);
    // Cache-aside also applies to package.json fallback: app -> cache -> database
    const edgeSet = new Set(spec.edges.map((e) => `${e.from}->${e.to}`));
    expect(edgeSet.has("app->cache")).toBe(true);
    expect(edgeSet.has("cache->database")).toBe(true);
    expect(edgeSet.has("app->database")).toBe(false);
  });
});

describe("MCP design_from_infra end-to-end", () => {
  it("creates a valid, simulatable design from docker-compose.yml with cache-aside", () => {
    const compose = `
services:
  api:
    image: myorg/api:latest
    ports: ["3000:3000"]
    deploy:
      replicas: 2
    depends_on: [redis, db]
  redis:
    image: redis:7
  db:
    image: postgres:16
`;
    const created = MCP_HANDLERS.design_from_infra({
      name: "Demo Stack",
      trafficRps: 100,
      files: [{ path: "docker-compose.yml", content: compose }],
    }) as {
      designId: string;
      document: WorkspaceDocument;
      detectedServices: Array<{ id: string; type: string }>;
      assumptions: string[];
      warnings: string[];
    };

    expect(created.designId).toBeTruthy();
    expect(created.detectedServices.length).toBe(3);
    expect(created.assumptions.some((a) => a.includes("cache-aside"))).toBe(true);

    const sim = MCP_HANDLERS.simulate_design({
      designId: created.designId,
      trafficRps: 100,
      durationSec: 10,
    }) as { summary: { offered: number; successRate: number } };

    expect(sim.summary.offered).toBeGreaterThan(500);
    expect(sim.summary.successRate).toBeGreaterThan(0.95);
  });
});
