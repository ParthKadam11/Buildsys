import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Navbar from "../../../../features/landing/Navbar";
import Footer from "../../../../features/landing/Footer";
import { findComponent } from "../../../../features/landing/componentData";
import { SYSTEM_DESIGN_GUIDES, findGuide } from "../../../../features/landing/guides";
import { CONTENT_UPDATED, formatUpdatedDate } from "../../../../lib/site";
import { OG_IMAGE, clipMeta } from "../../../../lib/seo";
import "../../../../features/landing/landing.css";

const UPDATED_LABEL = formatUpdatedDate();

export function generateStaticParams() {
  return SYSTEM_DESIGN_GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const guide = findGuide(slug);
  if (!guide) return {};
  const url = `https://buildsys.xyz/docs/guides/${slug}`;
  const description = clipMeta(guide.description);
  return {
    title: guide.title,
    description,
    alternates: { canonical: `/docs/guides/${slug}` },
    openGraph: {
      title: `${guide.title} - Buildsys`,
      description,
      url,
      type: "article",
      publishedTime: CONTENT_UPDATED,
      modifiedTime: CONTENT_UPDATED,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: `${guide.title} - Buildsys`,
      description,
      images: [OG_IMAGE],
    },
  };
}

export default async function GuidePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = findGuide(slug);
  if (!guide) notFound();

  const schema = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: guide.title,
    description: guide.description,
    url: `https://buildsys.xyz/docs/guides/${slug}`,
    datePublished: CONTENT_UPDATED,
    dateModified: CONTENT_UPDATED,
    inLanguage: "en-US",
    author: { "@id": "https://buildsys.xyz/#organization" },
    publisher: { "@id": "https://buildsys.xyz/#organization" },
    isPartOf: { "@id": "https://buildsys.xyz/#website" },
  };

  return (
    <div className="landing" id="top">
      <Navbar />
      <main id="main-content" className="landing-blog">
        <div className="landing-wrap landing-blog-inner">
          <article>
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
            <div className="landing-blog-meta">
              <span className="landing-build-card-kind">Guide</span>
              <time className="landing-blog-updated" dateTime={CONTENT_UPDATED}>
                Updated {UPDATED_LABEL}
              </time>
            </div>
            <h1 className="landing-blog-title">{guide.title}</h1>
            <p className="landing-blog-lede">{guide.lede}</p>
            <div className="landing-blog-body">
              {guide.sections.map((section) => (
                <section key={section.heading}>
                  <h2>{section.heading}</h2>
                  {section.paragraphs.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                  {section.bullets ? (
                    <ul>
                      {section.bullets.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              ))}
              <h2>Components in this design</h2>
              <ul>
                {guide.components.map((componentSlug) => {
                  const component = findComponent(componentSlug);
                  if (!component) return null;
                  return (
                    <li key={componentSlug}>
                      <Link href={`/docs/components/${componentSlug}`}>{component.name}</Link>
                    </li>
                  );
                })}
              </ul>
              <p>
                <Link href="/workspace">Open the workspace</Link>
                {" · "}
                <Link href="/docs/guides">All guides</Link>
              </p>
            </div>
          </article>
        </div>
      </main>
      <Footer />
    </div>
  );
}
