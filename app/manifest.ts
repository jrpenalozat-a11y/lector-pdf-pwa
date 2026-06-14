import type { MetadataRoute } from "next";

// Next.js sirve esto en /manifest.webmanifest automáticamente.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Lector PDF en voz alta",
    short_name: "Lector PDF",
    description: "Lee tus PDFs en voz alta. Instalable y funciona sin conexión.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0b0b0f",
    theme_color: "#0b0b0f",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
