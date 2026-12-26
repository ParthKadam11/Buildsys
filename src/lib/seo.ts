/** Shared social card. Served by src/app/opengraph-image.tsx. */
export const OG_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  alt: "Buildsys - system design simulator and learning canvas",
};

export const HOME_TITLE = "System design simulator and learning canvas";
export const HOME_DESCRIPTION =
  "Buildsys is a free system design simulator. Drag components onto a canvas, wire them together, and run a real simulation engine. No account needed.";

/** Trim a meta description on a word boundary. */
export function clipMeta(text: string, max = 158): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > 80 ? cut.slice(0, at) : cut).trim()}…`;
}

export function componentSeoTitle(name: string): string {
  return `${name} in system design`;
}

export function componentSeoDescription(name: string, description: string, what: string, why: string): string {
  return clipMeta(`${name} in system design: ${description} ${what} ${why}`);
}
