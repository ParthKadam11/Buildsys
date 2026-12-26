export const SITE_URL = "https://buildsys.xyz";

/** ISO date of the last content update. Bump when guides or docs copy change. */
export const CONTENT_UPDATED = "2026-12-26";

export function formatUpdatedDate(): string {
  return new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${CONTENT_UPDATED}T00:00:00Z`),
  );
}
