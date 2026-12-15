import type { Metadata } from "next";
import Workspace from "../../features/workspace/Workspace";
import { OG_IMAGE } from "../../lib/seo";

const DESCRIPTION =
  "Open the Buildsys canvas: drag components, wire them together, tune typed configuration, and run a real simulation in your browser. Free, no account needed.";

export const metadata: Metadata = {
  title: "Workspace",
  description: DESCRIPTION,
  alternates: { canonical: "/workspace" },
  openGraph: {
    title: "Workspace - Buildsys",
    description: DESCRIPTION,
    url: "https://buildsys.xyz/workspace",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "Workspace - Buildsys",
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default function WorkspacePage() {
  return <Workspace />;
}
