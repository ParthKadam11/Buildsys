import type { MetadataRoute } from "next";
import { SYSTEM_DESIGN_GUIDES } from "../features/landing/guides";
import { CONTENT_UPDATED, SITE_URL } from "../lib/site";
import { componentRegistry } from "../lib/registry";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date(`${CONTENT_UPDATED}T00:00:00Z`);
  return [
    { url: `${SITE_URL}/`, lastModified, changeFrequency: "monthly", priority: 1 },
    { url: `${SITE_URL}/workspace`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/docs`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/docs/guides`, lastModified, changeFrequency: "monthly", priority: 0.8 },
    ...SYSTEM_DESIGN_GUIDES.map((guide) => ({
      url: `${SITE_URL}/docs/guides/${guide.slug}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...componentRegistry.map((entry) => ({
      url: `${SITE_URL}/docs/components/${entry.type}`,
      lastModified,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}
