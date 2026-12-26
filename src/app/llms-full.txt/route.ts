import { componentRegistry } from "../../lib/registry";
import { COMPONENT_CATEGORIES } from "../../features/landing/componentData";
import { getCategoryGuide, getComponentResources } from "../../features/landing/componentBlogData";
import { FAQS } from "../../features/landing/faqData";
import { SYSTEM_DESIGN_GUIDES } from "../../features/landing/guides";
import { formatUpdatedDate } from "../../lib/site";

const UPDATED = formatUpdatedDate();

const SITE_SUMMARY =
  "Buildsys is a free system design simulator. Drag components onto an infinite canvas, wire them together, tune typed configuration in the inspector, and run a real simulation engine that measures latency percentiles, queueing, throughput, and failures. No account or installation is needed.";

function componentSection(slug: string, name: string, category: string, description: string): string[] {
  const guide = getCategoryGuide(category, name);
  const resources = getComponentResources(slug, category);
  return [
    `#### ${name}`,
    "",
    `URL: https://buildsys.xyz/docs/components/${slug}`,
    `Category: ${category}`,
    `Summary: ${description}`,
    "",
    guide.overview,
    "",
    "When to use it:",
    "",
    ...guide.when.map((item) => `- ${item}`),
    "",
    "Watch out for:",
    "",
    ...guide.watch.map((item) => `- ${item}`),
    "",
    "Further reading:",
    "",
    ...resources.map((resource) => `- [${resource.title}](${resource.url})`),
    "",
  ];
}

export function GET() {
  const lines: string[] = [
    "# Buildsys - Full Documentation",
    "",
    `> ${SITE_SUMMARY}`,
    "",
    `Last updated: ${UPDATED}`,
    "Canonical: https://buildsys.xyz/",
    "Compact index: https://buildsys.xyz/llms.txt",
    "",
    "## Key pages",
    "",
    "- Home: https://buildsys.xyz/ - product overview, component library explorer, MCP section, learning paths, and FAQ.",
    "- Workspace: https://buildsys.xyz/workspace - the interactive architecture canvas. Place components, connect them, tune typed configuration, and simulate.",
    "- Docs: https://buildsys.xyz/docs - system design guides for the workspace, MCP, and the full component library.",
    "- Guides: https://buildsys.xyz/docs/guides - cache-aside, rate limiting, RAG pipeline design, and LLM inference serving.",
    "- Foundational components: https://buildsys.xyz/docs?view=foundation - compute, networking, data, caching, messaging, storage, reliability, and observability.",
    "- AI components: https://buildsys.xyz/docs?view=ai - retrieval, inference, safety, evals, and training.",
    "",
    "## What the simulation measures",
    "",
    "Buildsys computes latency percentiles, queueing and backlog, throughput, error and failure rates, and per-component utilization from the topology the user actually built. Results are measured from the design, not estimated from a textbook diagram.",
    "",
    "## MCP server",
    "",
    "Buildsys ships an MCP (Model Context Protocol) server so AI hosts such as Claude Code, Cursor, and OpenCode can list components, compose designs, validate them, and simulate them with the same engine as the web app.",
    "",
    "- Endpoint: https://mcp.buildsys.xyz",
    "- Tools: `list_components`, `get_component`, `create_design`, `validate_design`, `simulate_design`, `get_simulation`, `design_from_infra`",
    "",
    "## Frequently asked questions",
    "",
    ...FAQS.flatMap((faq) => [`### ${faq.q}`, "", faq.a, ""]),
    "## System design guides",
    "",
    ...SYSTEM_DESIGN_GUIDES.flatMap((guide) => [
      `### ${guide.title}`,
      "",
      `URL: https://buildsys.xyz/docs/guides/${guide.slug}`,
      guide.lede,
      "",
      ...guide.sections.flatMap((section) => [
        `#### ${section.heading}`,
        "",
        ...section.paragraphs,
        "",
        ...(section.bullets ?? []).map((item) => `- ${item}`),
        section.bullets ? "" : "",
      ]),
    ]),
    "## Component guides",
    "",
  ];

  for (const category of COMPONENT_CATEGORIES) {
    lines.push(`### ${category.name}`, "");
    for (const entry of category.entries) {
      lines.push(...componentSection(entry.slug, entry.name, category.name, entry.description));
    }
  }

  lines.push(
    "## Source of truth",
    "",
    `This file is generated from the Buildsys component registry at build time. The registry contains ${componentRegistry.length} components. If this file and the live site disagree, the live site wins.`,
    "",
  );

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
}
