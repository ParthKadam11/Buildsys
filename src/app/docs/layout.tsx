import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: { default: "Docs", template: "%s - Buildsys" },
  description:
    "Buildsys documentation: open the hosted workspace, connect your AI agent over MCP, and explore every component from foundations to applied AI.",
  alternates: { canonical: "/docs" },
  openGraph: {
    title: "Docs - Buildsys",
    description:
      "Open the hosted workspace, connect your agent over MCP, or pick a component to learn from. No installation, no account.",
    url: "https://buildsys.xyz/docs",
    type: "website",
  },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return children;
}
