import { ImageResponse } from "next/og";

/* Brand asset generated at build time. Hex mirrors the locked tokens in
   globals.css (Satori cannot read CSS variables). */
export const alt = "Buildsys — Build systems to understand them";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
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
          fontFamily: "sans-serif",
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
        <div style={{ marginTop: 36, fontSize: 40, color: "#a1a1aa", letterSpacing: -0.5 }}>
          Build systems to understand them.
        </div>
        <div style={{ marginTop: 64, fontSize: 26, color: "#71717a" }}>
          Live architecture canvas · simulation · guided lessons
        </div>
      </div>
    ),
    size,
  );
}
