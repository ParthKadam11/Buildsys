import { mkdir, readFile, appendFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

export const wishlistSignupSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .min(1, "Enter your email address.")
    .max(254, "Email address is too long.")
    .email("Enter a valid email address."),
});

export interface WishlistEntry {
  email: string;
  source?: string;
  createdAt: string;
}

export type SaveWishlistResult =
  | { status: "created"; entry: WishlistEntry }
  | { status: "duplicate"; entry: WishlistEntry };

/** Upper bound on the list file so a flood of signups cannot fill the disk (~50k entries). */
export const WISHLIST_MAX_BYTES = 5 * 1024 * 1024;

export class WishlistFullError extends Error {}

export function defaultWishlistPath(): string {
  return process.env.WISHLIST_FILE || path.join(process.cwd(), "data", "wishlist.jsonl");
}

async function readExisting(filePath: string): Promise<WishlistEntry[]> {
  try {
    const raw = await readFile(filePath, "utf8");
    const entries: WishlistEntry[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as WishlistEntry;
        if (typeof parsed.email === "string") entries.push(parsed);
      } catch {
        /* skip malformed line */
      }
    }
    return entries;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw err;
  }
}

async function fileSize(filePath: string): Promise<number> {
  try {
    return (await stat(filePath)).size;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return 0;
    throw err;
  }
}

let writeQueue: Promise<unknown> = Promise.resolve();

export function saveWishlistEmail(
  email: string,
  options?: { source?: string; filePath?: string; maxBytes?: number },
): Promise<SaveWishlistResult> {
  const run = async (): Promise<SaveWishlistResult> => {
    const filePath = options?.filePath ?? defaultWishlistPath();
    const normalized = email.trim().toLowerCase();
    const existing = await readExisting(filePath);
    const found = existing.find((entry) => entry.email === normalized);
    if (found) return { status: "duplicate", entry: found };
    if ((await fileSize(filePath)) >= (options?.maxBytes ?? WISHLIST_MAX_BYTES)) {
      throw new WishlistFullError("wishlist file is at its size limit");
    }

    const entry: WishlistEntry = {
      email: normalized,
      ...(options?.source ? { source: options.source } : {}),
      createdAt: new Date().toISOString(),
    };

    await mkdir(path.dirname(filePath), { recursive: true });
    await appendFile(filePath, `${JSON.stringify(entry)}\n`, "utf8");
    return { status: "created", entry };
  };
  const result = writeQueue.then(run, run);
  writeQueue = result.catch(() => undefined);
  return result;
}

/** Fixed-window limiter keyed by client address; in memory, so it resets on restart. */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.every((at) => t - at >= windowMs)) hits.delete(k);
    }
    return true;
  };
}
