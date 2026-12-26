import { describe, expect, it } from "vitest";
import { dragCompanionDelta } from "./pointerInput";

describe("dragCompanionDelta", () => {
  it("moves companions by the grabbed object's real displacement", () => {
    // A group frame padded by 28px from a card at x=56 sits at x=28, off the
    // 8px grid. Snapping that origin to 32 before measuring the delta used to
    // slide the cards 4px relative to the frame.
    const origin = 28;
    const next = 48;
    expect(dragCompanionDelta(next, origin)).toBe(20);
    expect(next - Math.round(origin / 8) * 8).toBe(16);
  });

  it("matches a plain snap when the origin is already on the grid", () => {
    expect(dragCompanionDelta(64, 32)).toBe(32);
  });
});
