import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clipMeta, componentSeoDescription, componentSeoTitle, OG_IMAGE } from "./seo";

const ROOT = join(__dirname, "../..");

describe("seo helpers", () => {
  it("names a component for the search query people use", () => {
    expect(componentSeoTitle("Cache")).toBe("Cache in system design");
  });

  it("builds a component description from existing learning copy", () => {
    const description = componentSeoDescription(
      "Cache",
      "Keeps frequently used data close for fast reads.",
      "Keeps hot data in fast memory.",
      "Faster reads and less load on the database.",
    );
    expect(description.startsWith("Cache in system design:")).toBe(true);
    expect(description.length).toBeLessThanOrEqual(158);
  });

  it("clips a long description on a word boundary", () => {
    const clipped = clipMeta("alpha ".repeat(40), 40);
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.length).toBeLessThanOrEqual(40);
    expect(clipped.includes("  ")).toBe(false);
  });
});

describe("brand assets", () => {
  it("ships a multi-size Buildsys favicon instead of the Next starter icon", () => {
    const ico = readFileSync(join(ROOT, "src/app/favicon.ico"));
    expect(ico.subarray(0, 4)).toEqual(Buffer.from([0x00, 0x00, 0x01, 0x00]));
    expect(ico.readUInt16LE(4)).toBe(3);
    expect(ico.byteLength).toBeLessThan(12000);
  });

  it("ships crawlable PNG icons for search, Apple, and the manifest", () => {
    for (const file of [
      "src/app/icon1.png",
      "src/app/icon2.png",
      "src/app/apple-icon.png",
      "public/icon-192.png",
      "public/icon-512.png",
      "public/icon-512-maskable.png",
    ]) {
      const png = readFileSync(join(ROOT, file));
      expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    }
  });

  it("does not publish leftover starter marks", () => {
    for (const file of ["public/next.svg", "public/vercel.svg", "public/globe.svg", "public/file.svg", "public/window.svg"]) {
      expect(existsSync(join(ROOT, file))).toBe(false);
    }
  });

  it("keeps the social card alt aligned with the homepage title", () => {
    expect(OG_IMAGE.alt).toBe("Buildsys - System design simulator and learning canvas");
  });
});
