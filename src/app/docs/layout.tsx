import type { Metadata } from "next";
import type { ReactNode } from "react";
import { OG_IMAGE } from "../../lib/seo";

const DOCS_DESCRIPTION =
  "System design guides for the Buildsys canvas: component behavior, MCP setup, and worked designs for caching, rate limits, RAG, and inference.";

export const metadata: Metadata = {
  title: { default: "System design guides", template: "%s - Buildsys" },
  description: DOCS_DESCRIPTION,
  openGraph: {
    title: "System design guides - Buildsys",
    description: DOCS_DESCRIPTION,
    url: "https://buildsys.xyz/docs",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "System design guides - Buildsys",
    description: DOCS_DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return children;
}
