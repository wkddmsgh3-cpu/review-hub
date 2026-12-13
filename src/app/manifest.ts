import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "리뷰허브",
    short_name: "리뷰허브",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f7f9",
    theme_color: "#257de0",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
