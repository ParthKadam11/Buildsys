import type { Metadata } from "next";
import type { ReactNode } from "react";
import { OG_IMAGE } from "../../lib/seo";

const DOCS_DESCRIPTION =
  "Buildsys documentation: open the hosted workspace, connect your AI agent over MCP, and explore every component from foundations to applied AI.";

export const metadata: Metadata = {
  title: { default: "Docs", template: "%s - Buildsys" },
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

export default function DocsLayout({ children }: { children: ReactNode }) {
  return children;
}
