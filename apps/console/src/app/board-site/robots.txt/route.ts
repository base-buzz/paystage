import { BOARD_PAGES, BOARD_SITE } from "@/lib/board-site";

export const dynamic = "force-static";

/**
 * `/robots.txt` — every public page may be crawled, and the sitemap is the one declared here.
 *
 * A page that answers 401 (or is otherwise private) is disallowed here and filtered out of `sitemap.xml` by the same
 * `indexable: false` flag in `board-site.json`. `/sellers` is not one of them any more (#1159): the board host's
 * `/sellers` is the public seller table, so it is advertised rather than hidden.
 */
export function GET() {
  const privatePages = BOARD_PAGES.filter((page) => page.indexable === false).map((page) => page.path);
  const body = `# 402board — public measurements of x402 settlements on Base mainnet (eip155:8453).
# Public pages are open to crawlers: /sellers, /payers, /routes, /liveness, /method, /measurements, /citations.
# Machine files: /llms.txt, /sitemap.xml, /directory.json, /mcp-x402.json, /.well-known/mcp.json · MCP: /mcp
User-agent: *
Allow: /
${privatePages.map((path) => `Disallow: ${path}`).join("\n")}

Sitemap: ${BOARD_SITE.host}/sitemap.xml
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
