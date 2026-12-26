import type { Metadata } from "next";
import Link from "next/link";
import Workspace from "../../features/workspace/Workspace";
import { OG_IMAGE } from "../../lib/seo";

const DESCRIPTION =
  "Open the Buildsys system design workspace: drag components, wire them together, tune typed configuration, and run a real simulation in your browser. Free, no account needed.";

export const metadata: Metadata = {
  title: "System design workspace",
  description: DESCRIPTION,
  alternates: { canonical: "/workspace" },
  openGraph: {
    title: "System design workspace - Buildsys",
    description: DESCRIPTION,
    url: "https://buildsys.xyz/workspace",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "System design workspace - Buildsys",
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default function WorkspacePage() {
  return (
    <>
      <p className="sr-only">
        Buildsys is a free system design workspace. Place components on the canvas, wire them, tune configuration, and run a simulation that measures latency, queueing, throughput, and failures.{" "}
        <Link href="/docs/guides">Read the system design guides</Link>.
      </p>
      <Workspace />
    </>
  );
}
