import { describe, expect, it } from "vitest";
import { fetchGithubInfraFiles, parseGithubRepoUrl, selectInfraPaths } from "./github";

describe("parseGithubRepoUrl", () => {
  it("parses full URLs, tree/branch/subpath URLs, and owner/repo slugs", () => {
    expect(parseGithubRepoUrl("https://github.com/langfuse/langfuse")).toEqual({
      owner: "langfuse",
      repo: "langfuse",
      branch: undefined,
      subpath: undefined,
    });
    expect(parseGithubRepoUrl("https://github.com/docker/awesome-compose/tree/master/nginx-flask-mysql")).toEqual({
      owner: "docker",
      repo: "awesome-compose",
      branch: "master",
      subpath: "nginx-flask-mysql",
    });
    expect(parseGithubRepoUrl("mastodon/mastodon.git")).toEqual({
      owner: "mastodon",
      repo: "mastodon",
      branch: undefined,
      subpath: undefined,
    });
  });

  it("rejects non-github hosts and malformed paths", () => {
    expect(() => parseGithubRepoUrl("https://evil.example.com/a/b")).toThrow(/github\.com/i);
    expect(() => parseGithubRepoUrl("http://127.0.0.1:8080/a/b")).toThrow(/github\.com/i);
    expect(() => parseGithubRepoUrl("only-one-segment")).toThrow();
  });
});

describe("selectInfraPaths", () => {
  it("picks compose, proxy, and .env.example while ignoring source, tests, and node_modules", () => {
    const paths = [
      "README.md",
      "src/index.ts",
      "node_modules/foo/docker-compose.yml",
      "examples/demo/docker-compose.yml",
      "docker-compose.yml",
      "nginx.conf",
      ".env.example",
      "package.json",
    ];
    expect(selectInfraPaths(paths)).toEqual(["docker-compose.yml", "nginx.conf", ".env.example"]);
  });

  it("falls back to root package.json when no compose or k8s files exist", () => {
    const paths = ["README.md", "src/app.ts", "package.json", "packages/ui/package.json"];
    expect(selectInfraPaths(paths)).toEqual(["package.json"]);
  });
});

describe("fetchGithubInfraFiles", () => {
  it("fetches only selected infra files from api.github.com + raw.githubusercontent.com", async () => {
    const calls: string[] = [];
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      calls.push(url);
      if (url === "https://api.github.com/repos/acme/demo") {
        return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
      }
      if (url === "https://api.github.com/repos/acme/demo/git/trees/main?recursive=1") {
        return new Response(
          JSON.stringify({
            tree: [
              { path: "src/server.ts", type: "blob", size: 1200 },
              { path: "docker-compose.yml", type: "blob", size: 300 },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === "https://raw.githubusercontent.com/acme/demo/main/docker-compose.yml") {
        return new Response("services:\n  api:\n    image: node:20\n", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const res = await fetchGithubInfraFiles("https://github.com/acme/demo", mockFetch);
    expect(res.repoLabel).toBe("acme/demo");
    expect(res.branch).toBe("main");
    expect(res.files).toHaveLength(1);
    expect(res.files[0].path).toBe("docker-compose.yml");
    expect(calls).not.toContain("https://raw.githubusercontent.com/acme/demo/main/src/server.ts");
  });
});
