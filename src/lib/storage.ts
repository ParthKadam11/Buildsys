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

export class LocalWorkspaceStorage implements WorkspaceStorageAdapter {
  constructor(
    private readonly environment: StorageEnvironment,
    private readonly key = "archflow.workspace.v1",
  ) {}

  async load() {
    try {
      const raw = this.environment.getItem(this.key);
      if (!raw) return { status: "empty" as const };
      const parsed: unknown = JSON.parse(raw);
      const result = workspaceDocumentSchema.safeParse(parsed);
      if (!result.success) {
        return { status: "error" as const, message: "The saved workspace is incompatible with this version." };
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
