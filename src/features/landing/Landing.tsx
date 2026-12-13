"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Check, Copy, Rocket } from "lucide-react";
import { BrandMark } from "../../components/brand/BrandMark";
import { MorphText } from "../../components/ui/morph-text";

const MCP_LINK = "https://mcp.buildsys.xyz";
import { applyTheme, getServerThemeSnapshot, getThemeSnapshot, subscribeTheme } from "../../lib/theme";

export default function Landing() {
  const [scrolled, setScrolled] = useState(false);
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  const [heroTitle, setHeroTitle] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setHeroTitle("Build systems to\nunderstand them."), 150);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const toggleTheme = () => {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    applyTheme(theme === "light" ? "dark" : "light");
    void root.offsetHeight;
    window.setTimeout(() => root.classList.remove("theme-switching"), 100);
  };

  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    };
  }, []);

  const copyMcpLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(MCP_LINK);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = MCP_LINK;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable: nothing to copy with */
      }
      textarea.remove();
    }
    setCopied(true);
    if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="landing">
      <a className="landing-skip" href="#main-content">
        Skip to content
      </a>

      <header className="landing-nav" data-scrolled={scrolled || undefined}>
        <div className="landing-wrap landing-nav-inner">
          <Link href="/" className="landing-brand" aria-label="Buildsys home">
            <BrandMark size={26} />
            <span>Buildsys</span>
          </Link>
          <nav aria-label="Page sections">
            <a href="#library">Library</a>
            <a href="#mcp">MCP</a>
            <a href="#docs">Docs</a>
            <button
              type="button"
              aria-pressed={theme === "light"}
              className="landing-theme-toggle"
              onClick={toggleTheme}
            >
              {theme === "light" ? "Dark" : "Light"}
            </button>
          </nav>
          <Link href="/workspace" className="ui-button ui-button--primary landing-nav-cta">
            Launch
            <span className="learn-chevron" aria-hidden="true">
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path className="learn-arm learn-arm-top" d="M6 4L10 8" />
                <path className="learn-arm learn-arm-bot" d="M10 8L6 12" />
              </svg>
            </span>
          </Link>
        </div>
      </header>

      <main id="main-content">
        <section className="landing-hero" aria-label="Hero">
          <div className="landing-hero-content">
            <h1>
              <MorphText className="landing-hero-title" duration={600}>
                {heroTitle}
              </MorphText>
            </h1>
            <p className="landing-hero-sub" data-enter style={{ animationDelay: "80ms" }}>
              A working architecture canvas in your browser.
            </p>
            <div className="landing-hero-actions" data-enter style={{ animationDelay: "160ms" }}>
              <Link href="/workspace" className="ui-button ui-button--primary landing-hero-button">
                Get started
                <Rocket size={16} aria-hidden="true" />
              </Link>
              <button
                type="button"
                className="ui-button ui-button--secondary landing-hero-button"
                aria-label="Copy MCP link"
                title="Copy MCP link"
                onClick={copyMcpLink}
              >
                {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
                {copied ? "Copied" : "MCP"}
              </button>
              <span className="landing-sr-only" role="status">
                {copied ? "MCP link copied" : ""}
              </span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
