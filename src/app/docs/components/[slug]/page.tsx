import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowUpRight, Monitor } from "lucide-react";
import Navbar from "../../../../features/landing/Navbar";
import Footer from "../../../../features/landing/Footer";
import DocsSidebar from "../../../../features/landing/DocsSidebar";
import { COMPONENT_CATEGORIES, findComponent } from "../../../../features/landing/componentData";
import { getCategoryGuide, getComponentResources } from "../../../../features/landing/componentBlogData";
import "../../../../features/landing/landing.css";

export function generateStaticParams() {
  return COMPONENT_CATEGORIES.flatMap((category) => category.entries.map((entry) => ({ slug: entry.slug })));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const component = findComponent(slug);
  if (!component) return {};
  const url = `https://buildsys.xyz/docs/components/${slug}`;
  return {
    title: `${component.name} (${component.category})`,
    description: component.description,
    alternates: { canonical: `/docs/components/${slug}` },
    openGraph: {
      title: `${component.name} (${component.category}) - Buildsys`,
      description: component.description,
      url,
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title: `${component.name} (${component.category}) - Buildsys`,
      description: component.description,
    },
  };
}

async function ComponentArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const component = findComponent(slug);

  if (!component) notFound();

  const guide = getCategoryGuide(component.category, component.name);
  const resources = getComponentResources(slug, component.category);

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: component.name,
    description: component.description,
    url: `https://buildsys.xyz/docs/components/${slug}`,
    mainEntityOfPage: `https://buildsys.xyz/docs/components/${slug}`,
    inLanguage: "en-US",
    author: { "@id": "https://buildsys.xyz/#organization" },
    publisher: { "@id": "https://buildsys.xyz/#organization" },
    about: { "@type": "Thing", name: component.name, description: component.description },
    isPartOf: { "@id": "https://buildsys.xyz/#website" },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(articleSchema) }} />
      <DocsSidebar activeSlug={slug} />
      <article>
        <div className="landing-blog-meta">
          <span className="landing-build-card-kind">{component.category}</span>
          <span className="landing-blog-slug">{slug}</span>
        </div>
        <h1 className="landing-blog-title">{component.name}</h1>
        <p className="landing-blog-lede">{component.description}</p>

        <div className="landing-blog-body">
          <h2>What {component.name} does</h2>
          <p>{guide.overview}</p>
          <p>
            In a Buildsys design, a {component.name} sits in the {component.category} layer: wire it between its neighbours, tune its
            knobs in the inspector, then break it on purpose and watch what the measurement says.
          </p>

          <h2>When to reach for it</h2>
          <ul>
            {guide.when.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <h2>Watch out for</h2>
          <ul>
            {guide.watch.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <h2>Go deeper</h2>
          <ul className="landing-blog-resources">
            {resources.map((resource) => (
              <li key={resource.url}>
                <a href={resource.url} target="_blank" rel="noreferrer">
                  <span className="landing-blog-resource-text">
                    <span className="landing-blog-resource-title">{resource.title}</span>
                    <span className="landing-blog-resource-host">{resource.host}</span>
                  </span>
                  <ArrowUpRight size={15} aria-hidden="true" className="landing-blog-resource-arrow" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      </article>
    </>
  );
}

export default function ComponentBlogPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <div className="landing" id="top">
      <Navbar />

      <div className="landing-bigscreen" role="note">
        <span className="landing-bigscreen-chip" aria-hidden="true">
          <Monitor size={20} />
        </span>
        <p className="landing-bigscreen-title">Built for big screens</p>
        <p className="landing-bigscreen-text">
          The Buildsys workspace needs a desktop or laptop screen. Open this page on a larger display to use it.
        </p>
      </div>

      <main id="main-content" className="landing-blog">
        <div className="landing-wrap landing-blog-inner">
          <div className="landing-docs-head" aria-hidden="true">
            <span className="landing-eyebrow">Documentation</span>
            <p className="landing-docs-title">Docs</p>
            <p className="landing-docs-sub">Open the hosted workspace, connect your agent over MCP, or pick a component to learn from.</p>
          </div>
          <div className="landing-blog-layout">
            <Suspense fallback={null}>
              <ComponentArticle params={params} />
            </Suspense>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
