import { workspaceDocumentSchema, type WorkspaceDocument } from "./domain";

export interface WorkspaceStorageAdapter {
  load(): Promise<{ status: "ok"; document: WorkspaceDocument } | { status: "empty" } | { status: "error"; message: string }>;
  save(document: WorkspaceDocument): Promise<{ status: "ok" } | { status: "error"; message: string }>;
}

export interface StorageEnvironment {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const WORKSPACE_KEY = "buildsys.workspace.v1";
const LEGACY_WORKSPACE_KEY = "archflow.workspace.v1";

export class LocalWorkspaceStorage implements WorkspaceStorageAdapter {
  constructor(
    private readonly environment: StorageEnvironment,
    private readonly key = WORKSPACE_KEY,
    private readonly legacyKey = LEGACY_WORKSPACE_KEY,
  ) {}

  async load() {
    try {
      const raw =
        this.environment.getItem(this.key) ??
        this.environment.getItem(this.legacyKey);
      if (!raw) return { status: "empty" as const };
      const parsed: unknown = JSON.parse(raw);
      const result = workspaceDocumentSchema.safeParse(parsed);
      if (!result.success) {
        return { status: "error" as const, message: "The saved workspace is incompatible with this version." };
      }
      // Migrate legacy key forward so the next save lands on buildsys.*.
      if (!this.environment.getItem(this.key) && this.environment.getItem(this.legacyKey)) {
        try {
          this.environment.setItem(this.key, JSON.stringify(result.data));
        } catch {
          /* ignore quota; in-memory doc still loads */
        }
      }
      return { status: "ok" as const, document: result.data };
    } catch {
      return { status: "error" as const, message: "Unable to read the saved workspace." };
    }
  }

  async save(document: WorkspaceDocument) {
    const result = workspaceDocumentSchema.safeParse(document);
    if (!result.success) {
      return { status: "error" as const, message: "Unable to save: the workspace document is invalid." };
    }
    try {
      this.environment.setItem(this.key, JSON.stringify({ ...result.data, updatedAt: new Date().toISOString() }));
      return { status: "ok" as const };
    } catch {
      return { status: "error" as const, message: "Browser storage rejected the workspace save." };
    }
  }
}

export function createBrowserWorkspaceStorage(): WorkspaceStorageAdapter {
  if (typeof window === "undefined") {
    throw new Error("Browser storage is unavailable on the server.");
  }
  return new LocalWorkspaceStorage(window.localStorage);
}
