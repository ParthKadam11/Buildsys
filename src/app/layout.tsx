import type { Metadata } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";
import { ArchflowToaster } from "../components/ui/toasts";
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
  title: "Archflow — Build systems to understand them",
  description: "Learn system design by building systems, not just reading about them.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        {children}
        <ArchflowToaster />
        <AgentationDev />
      </body>
    </html>
  );
}
