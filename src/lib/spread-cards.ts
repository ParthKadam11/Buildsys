import type { BuildsysNode } from "./domain";

/**
 * Card height with its metrics drawer open (104 header + 148 drawer in the
 * vendored canvas): drawers open by themselves at reading zoom, so spacing
 * planned for the 104px header alone overlaps as soon as a run starts.
 */
const CARD_H = 252;
/** Room kept between neighbouring cards so a wire and its arrow fit between them. */
const GAP_X = 64;
const GAP_Y = 28;

/**
 * Upper estimate of a card's canvas width: the canvas grows a card to fit
 * its name, from 216 up to 340px. Overestimating only adds spacing.
 */
export function estimateCardWidth(label: string): number {
  return Math.min(340, Math.max(240, Math.ceil(label.length * 8.2 + 96)));
}

interface Box {
  x: number;
  y: number;
  w: number;
}

const crowded = (a: Box, b: Box) =>
  a.x < b.x + b.w + GAP_X && b.x < a.x + a.w + GAP_X && Math.abs(a.y - b.y) < CARD_H + GAP_Y;

/**
 * Pull apart cards that sit on (or flush against) each other. The layout is
 * stretched rather than shuffled, so rows, columns and their order survive:
 * each crowded pair asks for the smaller stretch on the axis it is already
 * separated along most. Exact duplicates left over are stacked below.
 * Returns the input array unchanged when nothing is crowded.
 */
export function spreadOverlappingCards(nodes: BuildsysNode[]): BuildsysNode[] {
  const boxes: Box[] = nodes.map((n) => ({ x: n.position.x, y: n.position.y, w: estimateCardWidth(n.data.label) }));
  let sx = 1;
  let sy = 1;
  let any = false;
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (!crowded(a, b)) continue;
      any = true;
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      const left = a.x <= b.x ? a : b;
      const needX = dx > 0 ? (left.w + GAP_X) / dx : Infinity;
      const needY = dy > 0 ? (CARD_H + GAP_Y) / dy : Infinity;
      if (needX <= needY && Number.isFinite(needX)) sx = Math.max(sx, needX);
      else if (Number.isFinite(needY)) sy = Math.max(sy, needY);
    }
  }
  if (!any) return nodes;

  // A pair a few px apart would stretch the whole design enormously; those
  // are left to the stacking pass instead.
  sx = Math.min(sx, 3);
  sy = Math.min(sy, 3);
  const ox = Math.min(...boxes.map((b) => b.x));
  const oy = Math.min(...boxes.map((b) => b.y));
  const placed: Box[] = boxes.map((b) => ({ ...b, x: Math.round(ox + (b.x - ox) * sx), y: Math.round(oy + (b.y - oy) * sy) }));

  for (let i = 0; i < placed.length; i++) {
    for (let guard = 0; guard < placed.length; guard++) {
      const hit = placed.slice(0, i).find((p) => crowded(p, placed[i]!));
      if (!hit) break;
      placed[i]!.y = hit.y + CARD_H + GAP_Y;
    }
  }

  return nodes.map((n, i) => ({ ...n, position: { x: placed[i]!.x, y: placed[i]!.y } }));
}
