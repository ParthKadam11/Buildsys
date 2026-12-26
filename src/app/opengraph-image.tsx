import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { HOME_TITLE } from "../lib/seo";

/* Brand asset generated at build time. Hex mirrors the locked tokens in
   globals.css (Satori cannot read CSS variables). Geist TTF is required
   because ImageResponse cannot load the woff2 UI faces. */
export const alt = `Buildsys - ${HOME_TITLE}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const geistRegular = readFile(join(process.cwd(), "src/app/fonts/geist-sans-regular.ttf"));
const geistSemibold = readFile(join(process.cwd(), "src/app/fonts/geist-sans-semibold.ttf"));

export default async function OpenGraphImage() {
  const [regular, semibold] = await Promise.all([geistRegular, geistSemibold]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          padding: "0 96px",
          background: "#09090b",
          color: "#fafafa",
          fontFamily: "Geist",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <svg width="88" height="88" viewBox="0 0 32 32" fill="none">
            <path
              d="M8 16h7M15 16l9-6.5M15 16l9 6.5"
              stroke="#fafafa"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <circle cx="8" cy="16" r="3" fill="#fafafa" />
            <circle cx="15" cy="16" r="2.2" fill="#fafafa" />
            <circle cx="24" cy="9.5" r="3" fill="#60a5fa" />
            <circle cx="24" cy="22.5" r="3" fill="#fafafa" />
          </svg>
          <div style={{ fontSize: 92, fontWeight: 600, letterSpacing: -2 }}>Buildsys</div>
        </div>
        <div style={{ marginTop: 36, fontSize: 40, color: "#a1a1aa", letterSpacing: -0.5, fontWeight: 400 }}>
          Learn system design by building it.
        </div>
        <div style={{ marginTop: 64, fontSize: 26, color: "#71717a", fontWeight: 400 }}>
          buildsys.xyz
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Geist", data: regular, style: "normal", weight: 400 },
        { name: "Geist", data: semibold, style: "normal", weight: 600 },
      ],
    },
  );
}
