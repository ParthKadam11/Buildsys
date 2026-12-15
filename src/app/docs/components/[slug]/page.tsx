import { Suspense } from "react";
import { notFound } from "next/navigation";
import { Monitor } from "lucide-react";
import Navbar from "../../../../features/landing/Navbar";
import Footer from "../../../../features/landing/Footer";
import DocsSidebar from "../../../../features/landing/DocsSidebar";
import { COMPONENT_CATEGORIES, findComponent } from "../../../../features/landing/componentData";
import "../../../../features/landing/landing.css";

const LOREM_PARAGRAPHS = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.",
  "Sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium, totam rem aperiam, eaque ipsa quae ab illo inventore veritatis et quasi architecto beatae vitae dicta sunt explicabo. Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores eos qui ratione voluptatem sequi nesciunt.",
  "Ut enim ad minima veniam, quis nostrum exercitationem ullam corporis suscipit laboriosam, nisi ut aliquid ex ea commodi consequatur. Quis autem vel eum iure reprehenderit qui in ea voluptate velit esse quam nihil molestiae consequatur, vel illum qui dolorem eum fugiat quo voluptas nulla pariatur.",
] as const;

const LOREM_LIST = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit.",
  "Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
  "Ut enim ad minim veniam, quis nostrud exercitation ullamco.",
] as const;

export function generateStaticParams() {
  return COMPONENT_CATEGORIES.flatMap((category) => category.entries.map((entry) => ({ slug: entry.slug })));
}

async function ComponentArticle({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const component = findComponent(slug);

  if (!component) notFound();

  return (
    <>
      <DocsSidebar activeSlug={slug} />
      <article>
        <div className="landing-blog-meta">
          <span className="landing-build-card-kind">{component.category}</span>
          <span className="landing-blog-slug">{slug}</span>
        </div>
        <h1 className="landing-blog-title">{component.name}</h1>
        <p className="landing-blog-lede">{component.description}</p>

        <div className="landing-blog-body">
          <p>{LOREM_PARAGRAPHS[0]}</p>
          <p>{LOREM_PARAGRAPHS[1]}</p>
          <h2>What you will build</h2>
          <ul>
            {LOREM_LIST.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <p>{LOREM_PARAGRAPHS[2]}</p>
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
