"use client";

import Link from "next/link";
import Navbar from "../features/landing/Navbar";
import Footer from "../features/landing/Footer";
import "../features/landing/landing.css";

export default function ErrorPage({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="landing" id="top">
      <Navbar />
      <main id="main-content" className="landing-missing">
        <div className="landing-wrap">
          <span className="landing-eyebrow">Error</span>
          <h1>This page failed to load</h1>
          <p>Try again. If it keeps failing, open the workspace or return to the homepage.</p>
          <div className="landing-hero-actions landing-missing-actions">
            <button type="button" className="ui-button ui-button--primary" onClick={reset}>
              Try again
            </button>
            <Link href="/" className="ui-button ui-button--secondary">
              Go to homepage
            </Link>
            <Link href="/workspace" className="ui-button ui-button--secondary">
              Open workspace
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
