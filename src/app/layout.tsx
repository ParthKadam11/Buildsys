import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import Script from "next/script";
import "./globals.css";
import { BuildsysToaster } from "../components/ui/toasts";
import { AgentationDev } from "../components/ui/agentation-dev";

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

export const metadata: Metadata = {
  metadataBase: new URL("https://buildsys.xyz"),
  title: "Buildsys - Build systems to understand them",
  description: "Learn system design by building systems, not just reading about them.",
  applicationName: "Buildsys",
  openGraph: {
    title: "Buildsys - Build systems to understand them",
    description: "Learn system design by building systems, not just reading about them.",
    siteName: "Buildsys",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Buildsys - Build systems to understand them",
    description: "Learn system design by building systems, not just reading about them.",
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
              "try{var t=localStorage.getItem('buildsys.theme.v1')||localStorage.getItem('archflow.theme.v1');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}",
          }}
        />
      </head>
      <body>
        {children}
        <BuildsysToaster />
        <AgentationDev />
      </body>
    </html>
  );
}
