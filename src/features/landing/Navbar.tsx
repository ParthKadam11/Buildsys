"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { BrandMark } from "../../components/brand/BrandMark";
import { SwapText } from "../../components/ui/swap-text";
import { applyTheme, getServerThemeSnapshot, getThemeSnapshot, subscribeTheme } from "../../lib/theme";

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();
  const onDocs = pathname === "/docs" || pathname.startsWith("/docs/");
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);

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

  return (
    <header className="landing-nav" data-scrolled={scrolled || undefined}>
      <div className="landing-wrap landing-nav-inner">
        <Link href="/" className="landing-brand" aria-label="Buildsys home">
          <BrandMark size={26} />
          <span>Buildsys</span>
        </Link>
        <nav aria-label="Site">
          <Link href="/#library">Library</Link>
          <Link href="/#mcp">MCP</Link>
          <Link href="/docs" aria-current={onDocs ? "page" : undefined}>Docs</Link>
          <a
            href="https://x.ai/bot/4sgYdSeXzBcFL4UeDDeeU"
            target="_blank"
            rel="noreferrer"
            className="landing-nav-grok"
          >
            Grok Bot
          </a>
          <button
            type="button"
            aria-pressed={theme === "light"}
            aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
            className="landing-theme-toggle"
            onClick={toggleTheme}
          >
            <SwapText text={theme === "light" ? "Dark" : "Light"} />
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
  );
}
