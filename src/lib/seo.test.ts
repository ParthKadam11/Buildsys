import { describe, expect, it } from "vitest";
import { clipMeta, componentSeoDescription, componentSeoTitle } from "./seo";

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
