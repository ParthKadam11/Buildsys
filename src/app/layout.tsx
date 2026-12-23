import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import { BuildsysToaster } from "../components/ui/toasts";
import { AgentationDev } from "../components/ui/agentation-dev";
import { OG_IMAGE } from "../lib/seo";
import { UMAMI_DOMAINS, UMAMI_SCRIPT_URL, UMAMI_WEBSITE_ID } from "../lib/analytics";

const geistSans = localFont({
  src: "./fonts/geist-sans.woff2",
  variable: "--font-geist-sans",
  weight: "400 600",
  style: "normal",
  display: "swap",
  fallback: ["Geist", "system-ui", "Helvetica Neue", "Arial", "sans-serif"],
  adjustFontFallback: "Arial",
});

const jakartaSans = localFont({
  src: "./fonts/plus-jakarta-sans.woff2",
  variable: "--font-jakarta",
  weight: "400 800",
  style: "normal",
  display: "swap",
  fallback: ["Plus Jakarta Sans", "system-ui", "Helvetica Neue", "Arial", "sans-serif"],
  adjustFontFallback: "Arial",
});

const geistMono = localFont({
  src: "./fonts/geist-mono.woff2",
  variable: "--font-geist-mono",
  weight: "400 600",
  style: "normal",
  display: "swap",
  fallback: ["Geist Mono", "ui-monospace", "SFMono-Regular", "Consolas", "monospace"],
  adjustFontFallback: "Arial",
});

const SITE_DESCRIPTION =
  "Buildsys is a free system design learning workspace. Drag components onto a canvas, wire them together, and run a real simulation engine. No account needed.";

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      "@id": "https://buildsys.xyz/#website",
      name: "Buildsys",
      url: "https://buildsys.xyz/",
      description: SITE_DESCRIPTION,
      publisher: { "@id": "https://buildsys.xyz/#organization" },
      inLanguage: "en-US",
    },
    {
      "@type": "Organization",
      "@id": "https://buildsys.xyz/#organization",
      name: "Buildsys",
      url: "https://buildsys.xyz/",
      logo: "https://buildsys.xyz/icon.svg",
      description: SITE_DESCRIPTION,
      slogan: "Build systems to understand them.",
      knowsAbout: [
        "System design",
        "Distributed systems",
        "Software architecture",
        "Latency and queueing",
        "Caching strategies",
        "RAG pipelines",
        "AI inference",
        "AI safety and evals",
        "Model Context Protocol",
      ],
    },
    {
      "@type": "SoftwareApplication",
      "@id": "https://buildsys.xyz/#app",
      name: "Buildsys",
      url: "https://buildsys.xyz/workspace",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Any (web browser)",
      description: SITE_DESCRIPTION,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      featureList: [
        "Interactive architecture canvas with drag-and-drop components",
        "Real simulation engine measuring latency, queues, throughput, and failures",
        "Guided lessons from foundational system design to applied AI builds",
        "MCP server for AI agents at mcp.buildsys.xyz",
      ],
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL("https://buildsys.xyz"),
  title: {
    default: "Buildsys - Build Systems to Understand Them",
    template: "%s - Buildsys",
  },
  description: SITE_DESCRIPTION,
  keywords: [
    "system design",
    "learn system design",
    "system design simulator",
    "architecture canvas",
    "system design lessons",
    "RAG pipeline components",
    "AI inference components",
    "MCP server",
    "distributed systems learning",
  ],
  applicationName: "Buildsys",
  category: "technology",
  authors: [{ name: "Buildsys", url: "https://buildsys.xyz/" }],
  creator: "Buildsys",
  publisher: "Buildsys",
  alternates: { canonical: "/" },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  openGraph: {
    title: "Buildsys - Build Systems to Understand Them",
    description: SITE_DESCRIPTION,
    url: "https://buildsys.xyz/",
    siteName: "Buildsys",
    type: "website",
    locale: "en_US",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "Buildsys - Build Systems to Understand Them",
    description: SITE_DESCRIPTION,
    images: [OG_IMAGE],
  },
  appleWebApp: {
    capable: true,
    title: "Buildsys",
    statusBarStyle: "black-translucent",
  },
};

/** Phone/notch-safe viewport; never disable zoom (a11y). */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  /* Android Chrome: keyboard shrinks layout so 100dvh / bottom chrome track it. */
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#09090B" },
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${jakartaSans.variable} ${geistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* Sets data-theme before first paint so light mode never flashes dark.
            Keep the storage key in sync with THEME_STORAGE_KEY in lib/theme.ts. */}
        <Script
          id="theme-init"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html:
              "try{var w=location.hostname.indexOf('wishlist.')===0||location.pathname.indexOf('/wishlist')===0;var t=w?'light':localStorage.getItem('buildsys.theme.v1')||localStorage.getItem('archflow.theme.v1');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}",
          }}
        />
        {/* Answer engines: compact index and the full markdown corpus. */}
        <link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt" />
        <link rel="alternate" type="text/plain" href="/llms-full.txt" title="llms-full.txt" />
      </head>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        {children}
        <BuildsysToaster />
        <AgentationDev />
        <Script
          src={UMAMI_SCRIPT_URL}
          data-website-id={UMAMI_WEBSITE_ID}
          data-domains={UMAMI_DOMAINS}
          strategy="afterInteractive"
        />
      </body>
    </html>
  );
}
