import { BOARD_PAGES, BOARD_SITE } from "@/lib/board-site";

export const dynamic = "force-static";

/**
 * `/robots.txt` — every public page may be crawled, and the sitemap is the one declared here.
 *
 * **One page is not public (2026-12-14):** `/sellers` answers `401` — it is the private Sift surface — so it is disallowed here and
 * filtered out of `sitemap.xml` by the same `indexable: false` flag in `board-site.json`. Before this, a crawler was invited to a login
 * wall while the page the plan's own audience needs sat behind it.
 */
export function GET() {
  const privatePages = BOARD_PAGES.filter((page) => page.indexable === false).map((page) => page.path);
  const body = `# 402board — public measurements of x402 settlements on Base.
User-agent: *
Allow: /
${privatePages.map((path) => `Disallow: ${path}`).join("\n")}

Sitemap: ${BOARD_SITE.host}/sitemap.xml
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
