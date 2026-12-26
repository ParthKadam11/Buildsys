import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import Navbar from "../../../../features/landing/Navbar";
import Footer from "../../../../features/landing/Footer";
import DocsSidebar from "../../../../features/landing/DocsSidebar";
import { COMPONENT_CATEGORIES, findComponent } from "../../../../features/landing/componentData";
import { getCategoryGuide, getComponentResources } from "../../../../features/landing/componentBlogData";
import { SYSTEM_DESIGN_GUIDES } from "../../../../features/landing/guides";
import { CONTENT_UPDATED, formatUpdatedDate } from "../../../../lib/site";
import { OG_IMAGE, componentSeoDescription, componentSeoTitle } from "../../../../lib/seo";
import "../../../../features/landing/landing.css";

const CONTENT_UPDATED_LABEL = formatUpdatedDate();

export function generateStaticParams() {
  return COMPONENT_CATEGORIES.flatMap((category) => category.entries.map((entry) => ({ slug: entry.slug })));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const component = findComponent(slug);
  if (!component) return {};
  const url = `https://buildsys.xyz/docs/components/${slug}`;
  const title = componentSeoTitle(component.name);
  const description = componentSeoDescription(
    component.name,
    component.description,
    component.learning.what,
    component.learning.why,
  );
  return {
    title,
    description,
    alternates: { canonical: `/docs/components/${slug}` },
    openGraph: {
      title: `${title} - Buildsys`,
      description,
      url,
      type: "article",
      publishedTime: CONTENT_UPDATED,
      modifiedTime: CONTENT_UPDATED,
      section: component.category,
      tags: [component.name, component.category, "system design"],
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} - Buildsys`,
      description,
      images: [OG_IMAGE],
    },
  };
}

async function ComponentArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const component = findComponent(slug);

  if (!component) notFound();

  const { learning } = component;
  const resources = getComponentResources(slug, component.category);
  const categoryGuide = getCategoryGuide(component.category, component.name);
  const related = COMPONENT_CATEGORIES.find((category) => category.name === component.category)?.entries.filter(
    (entry) => entry.slug !== slug,
  ) ?? [];
  const topicGuides = SYSTEM_DESIGN_GUIDES.filter((guide) => guide.components.includes(slug));
  const pageTitle = componentSeoTitle(component.name);
  const pageDescription = componentSeoDescription(component.name, component.description, learning.what, learning.why);

  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: pageTitle,
    description: pageDescription,
    url: `https://buildsys.xyz/docs/components/${slug}`,
    mainEntityOfPage: `https://buildsys.xyz/docs/components/${slug}`,
    inLanguage: "en-US",
    datePublished: CONTENT_UPDATED,
    dateModified: CONTENT_UPDATED,
    articleSection: component.category,
    keywords: [component.name, component.category, "system design", "architecture", "simulation"],
    proficiencyLevel: "Beginner",
    isAccessibleForFree: true,
    audience: {
      "@type": "Audience",
      audienceType: "Software engineers and students learning system design",
    },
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
          <time className="landing-blog-updated" dateTime={CONTENT_UPDATED}>
            Updated {CONTENT_UPDATED_LABEL}
          </time>
        </div>
        <h1 className="landing-blog-title">{pageTitle}</h1>
        <p className="landing-blog-lede">{component.description}</p>

        <aside className="landing-blog-answer" aria-label="Quick answer">
          <p className="landing-blog-answer-label">Quick answer</p>
          <p className="landing-blog-answer-text">
            {learning.what} {learning.why}
          </p>
        </aside>

        <div className="landing-blog-body">
          <h2>{component.category} in a design</h2>
          <p>{categoryGuide.overview}</p>
          <ul>
            {categoryGuide.when.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <h2>How does {component.name} work?</h2>
          <p>{learning.behavior}</p>
          <p>{learning.performance}</p>
          <p>
            Place {component.name} on the Buildsys canvas and run the simulation. The engine reports latency, queueing, throughput, and failures for the design you built.
          </p>

          <h2>When should you use {component.name}?</h2>
          <ul>
            {learning.useCases.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>

          <h2>Tradeoffs</h2>
          <ul>
            {learning.pros.map((item) => (
              <li key={`pro-${item}`}>Strength: {item}</li>
            ))}
            {learning.cons.map((item) => (
              <li key={`con-${item}`}>Tradeoff: {item}</li>
            ))}
          </ul>

          <h2>What should you watch out for?</h2>
          <ul>
            {learning.failureScenarios.map((item) => (
              <li key={item}>{item}</li>
            ))}
            {categoryGuide.watch.map((item) => (
              <li key={`guide-${item}`}>{item}</li>
            ))}
          </ul>

          {topicGuides.length > 0 && (
            <>
              <h2>Guides that use {component.name}</h2>
              <ul className="landing-blog-resources">
                {topicGuides.map((guide) => (
                  <li key={guide.slug}>
                    <Link href={`/docs/guides/${guide.slug}`}>
                      <span className="landing-blog-resource-text">
                        <span className="landing-blog-resource-title">{guide.title}</span>
                        <span className="landing-blog-resource-host">buildsys.xyz</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}

          {related.length > 0 && (
            <>
              <h2>Related components in {component.category}</h2>
              <ul className="landing-blog-resources">
                {related.slice(0, 6).map((entry) => (
                  <li key={entry.slug}>
                    <Link href={`/docs/components/${entry.slug}`}>
                      <span className="landing-blog-resource-text">
                        <span className="landing-blog-resource-title">{entry.name}</span>
                        <span className="landing-blog-resource-host">{entry.description}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}

          {learning.realExamples.length > 0 && (
            <>
              <h2>Real-world examples</h2>
              <ul>
                {learning.realExamples.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </>
          )}

          <h2>Where can you learn more about {component.name}?</h2>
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

      <main id="main-content" className="landing-blog">
        <div className="landing-wrap landing-blog-inner">
          <div className="landing-docs-head" aria-hidden="true">
            <span className="landing-eyebrow">Documentation</span>
            <p className="landing-docs-title">System design guides</p>
            <p className="landing-docs-sub">Open the hosted workspace, connect your agent over MCP, or pick a component guide.</p>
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
