import { BOARD_SITE } from "@/lib/board-site";

export const dynamic = "force-static";

/**
 * `/robots.txt` — every public page may be crawled, and the sitemap is the one declared here.
 *
 * There is nothing private to hide: no account area and no per-visitor content. The only thing this file has to agree
 * with is the sitemap location, which comes from the same host constant.
 */
export function GET() {
  const body = `# 402board — public measurements of x402 settlements on Base.
User-agent: *
Allow: /

Sitemap: ${BOARD_SITE.host}/sitemap.xml
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
