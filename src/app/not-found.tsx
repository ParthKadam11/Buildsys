import type { Metadata } from "next";
import Link from "next/link";
import Navbar from "../features/landing/Navbar";
import Footer from "../features/landing/Footer";
import "../features/landing/landing.css";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: true },
};

export default function NotFound() {
  return (
    <div className="landing" id="top">
      <a className="landing-skip" href="#main-content">
        Skip to content
      </a>
      <Navbar />
      <main id="main-content" className="landing-missing">
        <div className="landing-wrap">
          <span className="landing-eyebrow">404</span>
          <h1>Page not found</h1>
          <p>That address is not a Buildsys page. Open the workspace, or start from the docs.</p>
          <div className="landing-hero-actions landing-missing-actions">
            <Link href="/" className="ui-button ui-button--primary">
              Go to homepage
            </Link>
            <Link href="/workspace" className="ui-button ui-button--secondary">
              Open workspace
            </Link>
            <Link href="/docs" className="ui-button ui-button--secondary">
              Read the docs
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
