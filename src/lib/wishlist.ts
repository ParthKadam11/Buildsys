import { mkdir, readFile, appendFile } from "node:fs/promises";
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
  source: z.string().trim().max(64).optional(),
});

export interface WishlistEntry {
  email: string;
  source?: string;
  createdAt: string;
}

export type SaveWishlistResult =
  | { status: "created"; entry: WishlistEntry }
  | { status: "duplicate"; entry: WishlistEntry };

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

export async function saveWishlistEmail(
  email: string,
  options?: { source?: string; filePath?: string },
): Promise<SaveWishlistResult> {
  const filePath = options?.filePath ?? defaultWishlistPath();
  const normalized = email.trim().toLowerCase();
  const existing = await readExisting(filePath);
  const found = existing.find((entry) => entry.email === normalized);
  if (found) return { status: "duplicate", entry: found };

  const entry: WishlistEntry = {
    email: normalized,
    ...(options?.source ? { source: options.source } : {}),
    createdAt: new Date().toISOString(),
  };

  await mkdir(path.dirname(filePath), { recursive: true });
  await appendFile(filePath, `${JSON.stringify(entry)}\n`, "utf8");
  return { status: "created", entry };
}
