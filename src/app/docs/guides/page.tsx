import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../../../features/landing/Navbar";
import Footer from "../../../features/landing/Footer";
import { SYSTEM_DESIGN_GUIDES } from "../../../features/landing/guides";
import { OG_IMAGE } from "../../../lib/seo";
import "../../../features/landing/landing.css";

const DESCRIPTION =
  "Worked system design guides for cache-aside, rate limiting, RAG pipelines, and LLM inference serving, written from the Buildsys component model.";

export const metadata: Metadata = {
  title: "System design patterns",
  description: DESCRIPTION,
  alternates: { canonical: "/docs/guides" },
  openGraph: {
    title: "System design patterns - Buildsys",
    description: DESCRIPTION,
    url: "https://buildsys.xyz/docs/guides",
    type: "website",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "System design patterns - Buildsys",
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

export default function GuidesIndexPage() {
  return (
    <div className="landing" id="top">
      <Navbar />
      <main id="main-content" className="landing-blog">
        <div className="landing-wrap landing-blog-inner">
          <div className="landing-docs-head">
            <span className="landing-eyebrow">Documentation</span>
            <h1 className="landing-docs-title">System design patterns</h1>
            <p className="landing-docs-sub">Four designs you can read here and then build on the canvas.</p>
          </div>
          <ul className="landing-blog-resources">
            {SYSTEM_DESIGN_GUIDES.map((guide) => (
              <li key={guide.slug}>
                <Link href={`/docs/guides/${guide.slug}`}>
                  <span className="landing-blog-resource-text">
                    <span className="landing-blog-resource-title">{guide.title}</span>
                    <span className="landing-blog-resource-host">{guide.description}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
      <Footer />
    </div>
  );
}
