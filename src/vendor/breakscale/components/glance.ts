/**
 * The glance line: a node's name and primary value, counter-scaled so they
 * stay readable when the canvas is zoomed out past DETAIL_ZOOM.
 *
 * Auto-fit on a phone lands between 0.38 and 0.7, and a wide example on a
 * laptop between 0.5 and 0.7, where the full card drops its numbers and the
 * name renders at 5 or 6 screen px. The reader then sees boxes, not a
 * system under load. Below DETAIL_ZOOM the card instead draws two lines
 * sized in SCREEN px: the name at 11 and the value at 12, so "99% busy"
 * reads at any fitted zoom. It was touch only, back when a laptop never
 * fitted below 0.7.
 *
 * Pure arithmetic, kept out of Canvas.tsx so it can be tested without
 * mounting the canvas.
 */

import { DETAIL_ZOOM, FIT_MIN_NARROW } from './fit';

/** Screen px of the three pieces of the glance line. */
export const GLANCE_NAME_PX = 11;
export const GLANCE_VALUE_PX = 12;
export const GLANCE_CAP_PX = 10;

/** The card's world height above its meter, which the two lines share. */
const TOP = 8;

/**
 * World px per screen px for the glance line, or 0 for no glance line.
 *
 * Clamped at the phone fit floor: further out than that the two lines no
 * longer fit above the meter, so they shrink with the zoom like everything
 * else. Quantised to 0.05 so a pinch re-renders the cards at a few dozen
 * steps rather than on every frame.
 */
export function glanceScale(k: number): number {
  if (!(k > 0) || k >= DETAIL_ZOOM) return 0;
  const s = 1 / Math.max(k, FIT_MIN_NARROW);
  return Math.round(s * 20) / 20;
}

export interface GlanceLayout {
  /** Font sizes in world px. */
  nameSize: number;
  valueSize: number;
  capSize: number;
  /** The name's central baseline, matching .cv-node-name. */
  nameY: number;
  /** The value's alphabetic baseline. */
  valueY: number;
  /** Where the meter sits in glance mode: near the card's bottom edge. */
  meterY: number;
  /** The gap between value and caption, in world px. */
  capGap: number;
  /** Tier A (moderate zoom-out): icon chip + kind label are shown. */
  showChip: boolean;
  /** Chip geometry in world px (only meaningful when showChip). */
  chipSize: number;
  chipY: number;
  glyphSize: number;
  /** Kind label baseline, or null when the tier drops it. */
  kindY: number | null;
}

export function glanceLayout(s: number): GlanceLayout {
  const nameSize = GLANCE_NAME_PX * s;
  const valueSize = GLANCE_VALUE_PX * s;
  const capSize = GLANCE_CAP_PX * s;
  const pad = 6 * s;
  // Tier A (s <= 1.82, k >= ~0.55): the card is tall enough on screen for a
  // chip + name + kind header. Below that the chip alone would eat the
  // card's screen height, so glance falls back to name + value only.
  const showChip = s <= 1.82;
  const chipSize = 28 * s;
  const glyphSize = 19 * s;
  const chipY = pad;
  let nameY: number;
  let kindY: number | null = null;
  let cursor: number;
  if (showChip) {
    const textH = nameSize * 1.25 + 2 * s + capSize * 1.3;
    const textTop = pad + Math.max(0, (chipSize - textH) / 2);
    nameY = textTop + nameSize * 0.62 + nameSize * 0.35;
    kindY = nameY + capSize * 1.15;
    cursor = pad + chipSize;
  } else {
    nameY = pad + nameSize * 0.6;
    cursor = pad + nameSize * 1.2;
  }
  const meterY = 148;
  const valueNatural = cursor + 6 * s + valueSize * 0.8;
  const valueSpread = nameY + (meterY - nameY) * 0.52;
  const valueY = Math.min(Math.max(valueNatural, valueSpread), meterY - valueSize * 1.2);
  return {
    nameSize,
    valueSize,
    capSize,
    nameY,
    valueY,
    meterY,
    capGap: 4 * s,
    showChip,
    chipSize,
    chipY,
    glyphSize,
    kindY,
  };
}

/** The smallest tap target a finger can hit reliably, in screen px. */
export const MIN_TAP_PX = 44;

/**
 * World px to add above and below a card so its tap target is at least
 * MIN_TAP_PX on screen. `s` is glanceScale's world px per screen px; zero
 * when the card is already tall enough.
 */
export function nodeHitPad(s: number, nodeH = 160): number {
  if (!(s > 0)) return 0;
  return Math.max(0, (MIN_TAP_PX * s - nodeH) / 2);
}
