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

const edgesOf = (spec: ReturnType<typeof buildInfraDesignSpec>) =>
  new Set(spec.edges.map((e) => `${e.from}->${e.to}`));
const typesOf = (spec: ReturnType<typeof buildInfraDesignSpec>) =>
  Object.fromEntries(spec.nodes.map((n) => [n.id, n.type]));

describe("buildInfraDesignSpec on real-world repositories", () => {
  it("dockersamples/example-voting-app: redis is the vote queue, seed profile is skipped", () => {
    const compose = `
services:
  vote:
    build:
      context: ./vote
      target: dev
    depends_on:
      redis:
        condition: service_healthy
    ports:
      - "8080:80"
  result:
    build: ./result
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "8081:80"
      - "127.0.0.1:9229:9229"
  worker:
    build:
      context: ./worker
    depends_on:
      redis:
        condition: service_healthy
      db:
        condition: service_healthy
  redis:
    image: redis:alpine
  db:
    image: postgres:15-alpine
  seed:
    build: ./seed-data
    profiles: ["seed"]
    depends_on:
      vote:
        condition: service_healthy
    restart: "no"
`;
    const spec = buildInfraDesignSpec([{ path: "docker-compose.yml", content: compose }]);
    expect(typesOf(spec).redis).toBe("message-queue");
    expect(edgesOf(spec)).toEqual(
      new Set([
        "client->vote",
        "client->result",
        "vote->redis",
        "redis->worker",
        "worker->db",
        "result->db",
      ]),
    );
    expect(spec.skippedServices.map((s) => s.id)).toEqual(["seed"]);
  });

  it("mastodon: sidekiq consumes redis, web keeps its direct database edge, loopback ports are not public", () => {
    const compose = `
services:
  db:
    image: postgres:14-alpine
  redis:
    image: redis:7-alpine
  web:
    image: ghcr.io/mastodon/mastodon:v5.0.4
    env_file: .env.production
    ports:
      - '127.0.0.1:3000:3000'
    depends_on:
      - db
      - redis
  streaming:
    image: ghcr.io/mastodon/mastodon-streaming:v5.0.4
    ports:
      - '127.0.0.1:4000:4000'
    depends_on:
      - db
      - redis
  sidekiq:
    image: ghcr.io/mastodon/mastodon:v5.0.4
    command: bundle exec sidekiq
    depends_on:
      - db
      - redis
`;
    const spec = buildInfraDesignSpec([{ path: "docker-compose.yml", content: compose }]);
    const edges = edgesOf(spec);
    expect(edges.has("web->db")).toBe(true);
    expect(edges.has("redis->sidekiq")).toBe(true);
    expect(edges.has("sidekiq->redis")).toBe(false);
    expect(edges.has("redis->db")).toBe(false);
    expect(spec.assumptions.some((a) => a.includes(".env.production"))).toBe(true);
  });

  it("langfuse: depends_on and environment shared through YAML anchors and merge keys", () => {
    const compose = `
services:
  langfuse-worker:
    image: langfuse/langfuse-worker:3
    depends_on: &langfuse-depends-on
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
      clickhouse:
        condition: service_healthy
    ports:
      - 127.0.0.1:3030:3030
    environment: &langfuse-worker-env
      DATABASE_URL: \${DATABASE_URL:-postgresql://postgres:postgres@postgres:5432/postgres}
      CLICKHOUSE_URL: \${CLICKHOUSE_URL:-http://clickhouse:8123}
      LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT: \${LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT:-http://minio:9000}
      REDIS_HOST: \${REDIS_HOST:-redis}
  langfuse-web:
    image: langfuse/langfuse:3
    depends_on: *langfuse-depends-on
    ports:
      - 3000:3000
    environment:
      <<: *langfuse-worker-env
      NEXTAUTH_SECRET: mysecret
  clickhouse:
    image: clickhouse/clickhouse-server
  minio:
    image: minio/minio
  redis:
    image: redis:7
  postgres:
    image: postgres:17
`;
    const spec = buildInfraDesignSpec([{ path: "docker-compose.yml", content: compose }]);
    const edges = edgesOf(spec);
    expect(typesOf(spec).clickhouse).toBe("database");
    for (const target of ["postgres", "clickhouse", "minio", "redis"]) {
      expect(edges.has(`langfuse-web->${target}`)).toBe(true);
    }
    expect(edges.has("redis->langfuse-worker")).toBe(true);
    expect(edges.has("client->langfuse-web")).toBe(true);
    expect(edges.has("client->langfuse-worker")).toBe(false);
  });

  it("nginx-flask-mysql: a proxy built from ./proxy with its nginx config is the only entrypoint", () => {
    const compose = `
services:
  db:
    image: mariadb:11.8
  backend:
    build:
      context: backend
    ports:
      - 8000:8000
    depends_on:
      db:
        condition: service_healthy
  proxy:
    build: proxy
    ports:
      - 80:80
    depends_on:
      - backend
`;
    const conf = `server {
  listen 80;
  location / {
    proxy_pass http://backend:8000;
  }
}`;
    const spec = buildInfraDesignSpec([
      { path: "compose.yaml", content: compose },
      { path: "proxy/conf", content: conf },
    ]);
    expect(typesOf(spec).proxy).toBe("api-gateway");
    expect(edgesOf(spec)).toEqual(new Set(["client->proxy", "proxy->backend", "backend->db"]));
    expect(spec.connections.find((c) => c.from === "proxy")?.evidence).toBe("depends_on");
  });

  it("google microservices-demo: LoadBalancer Service is the entry and the load generator becomes the Client", () => {
    const k8s = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: frontend
spec:
  template:
    spec:
      containers:
        - name: server
          image: gcr.io/google-samples/microservices-demo/frontend:v0.10.0
          env:
            - name: CART_SERVICE_ADDR
              value: "cartservice:7070"
            - name: CHECKOUT_SERVICE_ADDR
              value: "checkoutservice:5050"
---
apiVersion: v1
kind: Service
metadata:
  name: frontend-external
spec:
  type: LoadBalancer
  selector:
    app: frontend
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cartservice
spec:
  template:
    spec:
      containers:
        - name: server
          image: gcr.io/google-samples/microservices-demo/cartservice:v0.10.0
          env:
            - name: REDIS_ADDR
              value: "redis-cart:6379"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: checkoutservice
spec:
  template:
    spec:
      containers:
        - name: server
          image: gcr.io/google-samples/microservices-demo/checkoutservice:v0.10.0
          env:
            - name: CART_SERVICE_ADDR
              value: "cartservice:7070"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: redis-cart
spec:
  template:
    spec:
      containers:
        - name: redis
          image: redis:alpine
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: loadgenerator
spec:
  template:
    spec:
      containers:
        - name: main
          image: gcr.io/google-samples/microservices-demo/loadgenerator:v0.10.0
          env:
            - name: FRONTEND_ADDR
              value: "frontend:80"
`;
    const spec = buildInfraDesignSpec([{ path: "release/kubernetes-manifests.yaml", content: k8s }]);
    expect(edgesOf(spec)).toEqual(
      new Set([
        "client->frontend",
        "frontend->cartservice",
        "frontend->checkoutservice",
        "checkoutservice->cartservice",
        "cartservice->redis-cart",
      ]),
    );
    expect(spec.nodes.some((n) => n.id === "loadgenerator")).toBe(false);
  });

  it("dify: COMPOSE_PROFILES in .env.example picks the optional database and vector store", () => {
    const compose = `
x-shared-api-config: &shared-api-config
  env_file:
    - path: ./envs/api-worker.env
      required: false
services:
  init_permissions:
    image: busybox:latest
    restart: "no"
  api:
    <<: *shared-api-config
    image: langgenius/dify-api:1.21.0
    depends_on:
      init_permissions:
        condition: service_completed_successfully
      db_postgres:
        condition: service_healthy
        required: false
      db_mysql:
        condition: service_healthy
        required: false
      redis:
        condition: service_started
  worker:
    <<: *shared-api-config
    image: langgenius/dify-api:1.21.0
    depends_on:
      - redis
      - db_postgres
  web:
    image: langgenius/dify-web:1.21.0
  db_postgres:
    image: postgres:15-alpine
    profiles:
      - postgresql
  db_mysql:
    image: mysql:8.0
    profiles:
      - mysql
  redis:
    image: redis:6-alpine
  weaviate:
    image: semitechnologies/weaviate:1.27.0
    profiles:
      - weaviate
  qdrant:
    image: langgenius/qdrant:v1.8.3
    profiles:
      - qdrant
  nginx:
    image: nginx:latest
    depends_on:
      - api
      - web
    ports:
      - "80:80"
`;
    const files = [
      { path: "docker/docker-compose.yaml", content: compose },
      { path: "docker/.env.example", content: "COMPOSE_PROFILES=weaviate,postgresql\nDB_TYPE=postgresql\n" },
      { path: "docker/envs/api-worker.env", content: "VECTOR_STORE=weaviate\nWEAVIATE_ENDPOINT=http://weaviate:8080\n" },
    ];
    const spec = buildInfraDesignSpec(files);
    const ids = new Set(spec.nodes.map((n) => n.id));
    expect(ids.has("db-postgres")).toBe(true);
    expect(ids.has("weaviate")).toBe(true);
    expect(ids.has("db-mysql")).toBe(false);
    expect(ids.has("qdrant")).toBe(false);
    expect(ids.has("init-permissions")).toBe(false);
    const edges = edgesOf(spec);
    expect(edges.has("client->nginx")).toBe(true);
    expect(edges.has("nginx->api")).toBe(true);
    expect(edges.has("api->db-postgres")).toBe(true);
    expect(edges.has("api->weaviate")).toBe(true);
    expect(spec.connections.find((c) => c.to === "weaviate")?.evidence).toContain("api-worker.env");

    const explicit = buildInfraDesignSpec(files.slice(0, 1), undefined, { profiles: ["mysql"] });
    const explicitIds = new Set(explicit.nodes.map((n) => n.id));
    expect(explicitIds.has("db-mysql")).toBe(true);
    expect(explicitIds.has("db-postgres")).toBe(false);
  });
});

describe("MCP design_from_infra end-to-end", () => {
  it("creates a valid, simulatable design from docker-compose.yml with cache-aside", async () => {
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
    const created = (await MCP_HANDLERS.design_from_infra({
      name: "Demo Stack",
      trafficRps: 100,
      files: [{ path: "docker-compose.yml", content: compose }],
    })) as {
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
