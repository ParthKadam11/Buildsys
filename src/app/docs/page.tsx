import type { Metadata } from "next";
import DocsExplorer from "../../features/landing/DocsExplorer";
import { AI_COMPONENTS, FOUNDATION_COMPONENTS } from "../../features/landing/componentData";
import { OG_IMAGE } from "../../lib/seo";

const DOCS_DESCRIPTION =
  "Buildsys documentation: open the hosted workspace, connect your AI agent over MCP, and explore every component from foundations to applied AI.";

export const metadata: Metadata = {
  title: "Docs",
  description: DOCS_DESCRIPTION,
  alternates: { canonical: "/docs" },
  openGraph: {
    title: "Docs - Buildsys",
    description: DOCS_DESCRIPTION,
    url: "https://buildsys.xyz/docs",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "Docs - Buildsys",
    description: DOCS_DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const ALL_COMPONENTS = [...FOUNDATION_COMPONENTS, ...AI_COMPONENTS];

const docsSchema = {
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  "@id": "https://buildsys.xyz/docs#page",
  url: "https://buildsys.xyz/docs",
  name: "Buildsys Documentation",
  description: DOCS_DESCRIPTION,
  inLanguage: "en-US",
  isPartOf: { "@id": "https://buildsys.xyz/#website" },
  about: { "@id": "https://buildsys.xyz/#app" },
  mainEntity: {
    "@type": "ItemList",
    name: "Buildsys component library",
    numberOfItems: ALL_COMPONENTS.length,
    itemListElement: ALL_COMPONENTS.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      description: entry.description,
      url: `https://buildsys.xyz/docs/components/${entry.slug}`,
    })),
  },
};

export default function DocsPage() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(docsSchema) }} />
      <DocsExplorer />
    </>
  );
}
