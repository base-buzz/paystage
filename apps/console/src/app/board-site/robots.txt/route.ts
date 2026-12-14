import { BOARD_PAGES, BOARD_SITE } from "@/lib/board-site";

export const dynamic = "force-static";

/**
 * `/robots.txt` — every public page may be crawled, and the sitemap is the one declared here.
 *
 * **A page behind auth is not a page a crawler should be invited to (2026-12-14).** `/sellers` was disallowed while it answered
 * `401`; #1159 un-gated the board hosts' seller table, so it is public again and no page carries `indexable: false` today. The
 * same flag still drives a `Disallow` in `robots.txt` and filters `sitemap.xml` if a private page is ever added.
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
