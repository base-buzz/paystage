import { ARENA_HOST } from "@/lib/arena";

export const dynamic = "force-static";

/**
 * #651: the game host's sitemap. Two human pages, and the host named in every URL so a crawler cannot file them under the
 * wrong property — the same reason the canonical tag names one URL.
 */
export function GET() {
  const urls = ["/arena", "/arena/tape"]
    .map(
      (path) =>
        `  <url>\n    <loc>${ARENA_HOST}${path}</loc>\n    <changefreq>hourly</changefreq>\n    <priority>${path === "/arena" ? "1.0" : "0.6"}</priority>\n  </url>`,
    )
    .join("\n");

  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

  return new Response(body, { headers: { "content-type": "application/xml; charset=utf-8" } });
}
