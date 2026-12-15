import type { MetadataRoute } from "next";
import { SITE_URL } from "./robots";
import { componentRegistry } from "../lib/registry";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: "monthly", priority: 1 },
    { url: `${SITE_URL}/workspace`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${SITE_URL}/docs`, changeFrequency: "monthly", priority: 0.7 },
    ...componentRegistry.map((entry) => ({
      url: `${SITE_URL}/docs/components/${entry.type}`,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}
