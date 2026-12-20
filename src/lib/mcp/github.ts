/**
 * Lightweight, stateless public GitHub infra-file fetcher.
 * Never clones or indexes a repo — it lists paths via the GitHub tree API,
 * picks only infrastructure/manifest files (capped at 12 files / 256 KB each),
 * and fetches them from raw.githubusercontent.com.
 */

import type { InfraFile } from "./infra";

export interface ParsedGithubRepo {
  owner: string;
  repo: string;
  branch?: string;
  subpath?: string;
}

const MAX_FILES = 12;
const MAX_FILE_BYTES = 256 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/;

/**
 * Parse and strictly validate a public GitHub repository URL or `owner/repo` slug.
 * Rejects non-GitHub hosts to prevent SSRF.
 */
export function parseGithubRepoUrl(raw: string): ParsedGithubRepo {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("repoUrl must not be empty");

  let pathname: string;
  if (/^https?:\/\//i.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      throw new Error(`Invalid repoUrl: "${trimmed}"`);
    }
    if (url.hostname !== "github.com" && url.hostname !== "www.github.com") {
      throw new Error(`Only public github.com repositories are supported (got "${url.hostname}")`);
    }
    pathname = url.pathname;
  } else {
    pathname = `/${trimmed.replace(/^\/+/, "")}`;
  }

  const parts = pathname
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);

  if (parts.length < 2) {
    throw new Error(`Expected github.com/<owner>/<repo> (got "${trimmed}")`);
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  if (!SAFE_SEGMENT.test(owner) || !SAFE_SEGMENT.test(repo) || owner === ".." || repo === "..") {
    throw new Error(`Invalid GitHub owner or repo name in "${trimmed}"`);
  }

  let branch: string | undefined;
  let subpath: string | undefined;
  if (parts[2] === "tree" && parts[3]) {
    branch = parts[3];
    if (parts.length > 4) subpath = parts.slice(4).join("/");
  }

  return { owner, repo, branch, subpath };
}

const IGNORED_DIR_RE =
  /(?:^|\/)(node_modules|\.git|vendor|dist|build|out|target|__pycache__|tests?|__tests__|fixtures?|examples?|docs?)(?:\/|$)/i;

const COMPOSE_FILE_RE = /(?:^|\/)(docker-compose|compose)(\.(prod|production))?\.ya?ml$/i;
const K8S_PATH_RE = /(?:^|\/)(k8s|kubernetes|deploy|deployments|manifests|release)\/.*\.ya?ml$/i;
const PROXY_FILE_RE = /(?:^|\/)(nginx\.conf|default\.conf|caddyfile|haproxy\.cfg|proxy\/conf)$/i;
const ENV_EXAMPLE_RE = /(?:^|\/)\.env\.(example|sample)$/i;
const MANIFEST_FILE_RE = /^(package\.json|requirements\.txt|pyproject\.toml)$/i;

/**
 * Filter a repository's file tree down to just the infrastructure/manifest files
 * needed by `buildInfraDesignSpec` (max 12 files, shallowest paths first).
 */
export function selectInfraPaths(allPaths: string[], subpath?: string): string[] {
  const prefix = subpath ? `${subpath.replace(/^\/+|\/+$/g, "")}/` : "";
  const scoped = allPaths.filter((p) => {
    if (prefix && !p.startsWith(prefix)) return false;
    const rel = prefix ? p.slice(prefix.length) : p;
    if (IGNORED_DIR_RE.test(rel)) return false;
    return true;
  });

  const depth = (p: string) => p.split("/").length;
  const byDepth = (a: string, b: string) => depth(a) - depth(b) || a.localeCompare(b);

  const compose = scoped.filter((p) => COMPOSE_FILE_RE.test(p)).sort(byDepth);
  const k8s = scoped.filter((p) => K8S_PATH_RE.test(p) && !COMPOSE_FILE_RE.test(p)).sort(byDepth);
  const proxy = scoped.filter((p) => PROXY_FILE_RE.test(p)).sort(byDepth);
  const envs = scoped.filter((p) => ENV_EXAMPLE_RE.test(p)).sort(byDepth);

  const picked: string[] = [];
  const addUpTo = (list: string[], limit: number) => {
    for (const p of list) {
      if (picked.length >= MAX_FILES || limit <= 0) break;
      if (!picked.includes(p)) {
        picked.push(p);
        limit--;
      }
    }
  };

  addUpTo(compose, 3);
  addUpTo(k8s, 5);
  addUpTo(proxy, 2);
  addUpTo(envs, 2);

  if (compose.length === 0 && k8s.length === 0) {
    const manifests = scoped
      .filter((p) => {
        const rel = prefix ? p.slice(prefix.length) : p;
        return MANIFEST_FILE_RE.test(rel);
      })
      .sort(byDepth);
    addUpTo(manifests, 3);
  }

  return picked;
}

export async function fetchGithubInfraFiles(
  repoUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ files: InfraFile[]; repoLabel: string; branch: string }> {
  const parsed = parseGithubRepoUrl(repoUrl);
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "buildsys-mcp",
  };

  let branch = parsed.branch;
  if (!branch) {
    const metaRes = await fetchImpl(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
    );
    if (!metaRes.ok) {
      throw new Error(
        `Could not read public GitHub repo ${parsed.owner}/${parsed.repo} (HTTP ${metaRes.status}). Make sure the repo is public.`,
      );
    }
    const meta = (await metaRes.json()) as { default_branch?: string };
    branch = meta.default_branch || "main";
  }

  const treeRes = await fetchImpl(
    `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
    { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
  );
  if (!treeRes.ok) {
    throw new Error(
      `Could not list files for ${parsed.owner}/${parsed.repo}@${branch} (HTTP ${treeRes.status}).`,
    );
  }
  const treeJson = (await treeRes.json()) as { tree?: Array<{ path?: string; type?: string; size?: number }> };
  const blobPaths = (treeJson.tree ?? [])
    .filter((entry) => entry.type === "blob" && typeof entry.path === "string" && (entry.size ?? 0) <= MAX_FILE_BYTES)
    .map((entry) => entry.path!);

  const selected = selectInfraPaths(blobPaths, parsed.subpath);
  if (selected.length === 0) {
    throw new Error(
      `No docker-compose.yml, Kubernetes manifests, or root package.json/requirements.txt found in ${parsed.owner}/${parsed.repo}@${branch}.`,
    );
  }

  const fetched = await Promise.all(
    selected.map(async (path): Promise<InfraFile | null> => {
      const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/${encodeURIComponent(branch)}/${path
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;
      const res = await fetchImpl(rawUrl, {
        headers: { "User-Agent": "buildsys-mcp" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const content = await res.text();
      if (content.length > MAX_FILE_BYTES) return null;
      return { path, content };
    }),
  );

  const files = fetched.filter((f): f is InfraFile => f !== null);
  if (files.length === 0) {
    throw new Error(`Failed to download infra files from ${parsed.owner}/${parsed.repo}@${branch}.`);
  }

  return { files, repoLabel: `${parsed.owner}/${parsed.repo}`, branch };
}
