import type { MetadataRoute } from "next";

const SITE_URL = "https://stackcard-one.vercel.app";

const ROUTES = ["/", "/fund", "/card", "/guard", "/sandbox", "/benchmarks", "/mcp"];

export default function sitemap(): MetadataRoute.Sitemap {
  return ROUTES.map((route) => ({
    url: `${SITE_URL}${route}`,
  }));
}
