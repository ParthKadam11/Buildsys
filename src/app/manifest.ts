import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Buildsys - System design simulator",
    short_name: "Buildsys",
    description:
      "A free system design learning workspace. Drag components onto a canvas, wire them together, and run a real simulation engine.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "landscape",
    lang: "en",
    dir: "ltr",
    categories: ["education", "developer tools", "productivity"],
    background_color: "#09090b",
    theme_color: "#09090b",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
