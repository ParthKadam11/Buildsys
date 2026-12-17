import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createRateLimiter, saveWishlistEmail, wishlistSignupSchema, WishlistFullError } from "./wishlist";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("wishlistSignupSchema", () => {
  it("normalizes valid emails to lowercase", () => {
    const res = wishlistSignupSchema.safeParse({ email: "  Founder@Example.COM  " });
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.email).toBe("founder@example.com");
  });

  it("rejects empty and malformed emails", () => {
    expect(wishlistSignupSchema.safeParse({ email: "" }).success).toBe(false);
    expect(wishlistSignupSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
  });
});

describe("saveWishlistEmail", () => {
  it("persists new emails and deduplicates repeat submissions", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "buildsys-wishlist-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "wishlist.jsonl");

    const first = await saveWishlistEmail("Alice@Example.com", { source: "wishlist-page", filePath });
    expect(first.status).toBe("created");
    expect(first.entry.email).toBe("alice@example.com");

    const second = await saveWishlistEmail("alice@example.com", { source: "wishlist-page", filePath });
    expect(second.status).toBe("duplicate");
    expect(second.entry.createdAt).toBe(first.entry.createdAt);

    const lines = (await readFile(filePath, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(1);
  });

  it("does not duplicate an email submitted twice at the same moment", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "buildsys-wishlist-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "wishlist.jsonl");
    await Promise.all([
      saveWishlistEmail("same@example.com", { filePath }),
      saveWishlistEmail("same@example.com", { filePath }),
    ]);
    const lines = (await readFile(filePath, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(1);
  });

  it("refuses new emails once the file reaches its size limit", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "buildsys-wishlist-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "wishlist.jsonl");
    await saveWishlistEmail("first@example.com", { filePath, maxBytes: 10 });
    await expect(saveWishlistEmail("second@example.com", { filePath, maxBytes: 10 })).rejects.toBeInstanceOf(WishlistFullError);
    const again = await saveWishlistEmail("first@example.com", { filePath, maxBytes: 10 });
    expect(again.status).toBe("duplicate");
  });
});

describe("createRateLimiter", () => {
  it("allows up to the limit per key per window, then resets", () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(false);
    expect(allow("b")).toBe(true);
    t = 1000;
    expect(allow("a")).toBe(true);
  });
});
