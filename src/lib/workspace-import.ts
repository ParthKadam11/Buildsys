import { workspaceDocumentSchema, type WorkspaceDocument } from "./domain";
import { getComponentDefinition } from "./registry";
import { documentFromTopology, OUR_TO_THEIRS } from "./sim/topology";
import type { NodeKind, Topology } from "../vendor/sim/sim/types";

/**
 * Turn dropped or pasted text into a workspace document.
 *
 * Accepts the three shapes a design travels in: a workspace document
 * (Export workspace JSON), the MCP `create_design` result
 * (`{ document, warnings }`), and a vendor topology (`{ nodes: [{ kind }],
 * edges: [{ from, to }] }`). Text copied out of a chat often arrives
 * wrapped in a markdown code fence or surrounded by prose, so the first
 * JSON object in the text is used.
 */

export type WorkspaceImportResult =
  | { ok: true; document: WorkspaceDocument; source: "document" | "mcp" | "topology" }
  | { ok: false; message: string };

const VENDOR_KINDS = new Set<string>(Object.values(OUR_TO_THEIRS));

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [trimmed, fenced?.[1]?.trim()];
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(trimmed.slice(start, end + 1));
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the next candidate */
    }
  }
  return undefined;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function asDocument(value: unknown): WorkspaceDocument | string {
  const parsed = workspaceDocumentSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `${issue.path.join(".") || "document"}: ${issue.message}`;
  }
  const unknown = parsed.data.nodes.find((n) => !getComponentDefinition(n.data.registryType));
  if (unknown) return `unknown component type "${unknown.data.registryType}"`;
  return { ...parsed.data, selectedNodeId: null, onboardingDismissed: true };
}

function isTopology(value: Record<string, unknown>): value is Record<string, unknown> & Topology {
  if (!Array.isArray(value.nodes) || !Array.isArray(value.edges)) return false;
  return value.nodes.length > 0 && value.nodes.every((n) => isRecord(n) && typeof n.id === "string" && typeof n.kind === "string");
}

export function parseWorkspaceImport(text: string): WorkspaceImportResult {
  const data = extractJson(text);
  if (!isRecord(data)) return { ok: false, message: "The file does not contain a JSON design." };

  if (isRecord(data.document)) {
    const doc = asDocument(data.document);
    return typeof doc === "string" ? { ok: false, message: `Invalid design: ${doc}` } : { ok: true, document: doc, source: "mcp" };
  }

  if (data.version !== undefined) {
    const doc = asDocument(data);
    return typeof doc === "string" ? { ok: false, message: `Invalid design: ${doc}` } : { ok: true, document: doc, source: "document" };
  }

  if (isTopology(data)) {
    const bad = data.nodes.find((n) => !VENDOR_KINDS.has(n.kind as NodeKind));
    if (bad) return { ok: false, message: `Invalid design: unknown kind "${bad.kind}"` };
    const positioned = data.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
    const topology: Topology = {
      ...data,
      nodes: data.nodes.map((n, i) => ({
        ...n,
        label: n.label ?? n.id,
        config: n.config ?? {},
        x: positioned ? n.x : (i % 4) * 280,
        y: positioned ? n.y : Math.floor(i / 4) * 160,
      })),
      edges: data.edges.map((e, i) => ({ ...e, id: e.id ?? `e-${i}`, weight: e.weight ?? 1 })),
    };
    const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Imported design";
    const doc = asDocument(documentFromTopology(topology, name));
    return typeof doc === "string" ? { ok: false, message: `Invalid design: ${doc}` } : { ok: true, document: doc, source: "topology" };
  }

  return { ok: false, message: "This JSON is not an Buildsys design." };
}
