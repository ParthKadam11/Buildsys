import type { MetadataRoute } from "next";
import { SITE_URL } from "../lib/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: "/api/",
      },
      {
        // Explicitly welcome AI answer engines so Buildsys content can be
        // cited in generated answers (AEO). Full corpus: /llms-full.txt.
        userAgent: [
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "Claude-SearchBot",
          "Claude-User",
          "anthropic-ai",
          "PerplexityBot",
          "Perplexity-User",
          "Google-Extended",
          "CCBot",
          "Applebot",
          "Applebot-Extended",
          "MistralAI-User",
          "DuckAssistBot",
          "Amazonbot",
          "YouBot",
          "cohere-ai",
          "meta-externalagent",
          "Diffbot",
        ],
        allow: "/",
        disallow: "/api/",
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
