import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Buildsys - Build Systems to Understand Them",
    short_name: "Buildsys",
    description:
      "A free system design learning workspace. Drag components onto a canvas, wire them together, and run a real simulation engine.",
    start_url: "/",
    display: "standalone",
    background_color: "#09090b",
    theme_color: "#09090b",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
