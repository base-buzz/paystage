/**
 * `/robots.txt` for the hosts this Worker serves as themselves (paystage.xyz and the other non-402board hosts).
 *
 * It used to be a static `public/robots.txt`. On Cloudflare Workers the assets binding serves a static file before
 * the Worker runs, so 402board.com's host-scoped rewrite (`next.config.ts`: `/robots.txt` → `/board-site/robots.txt`)
 * never fired — the live 402board.com/robots.txt was this PayStage file, pointing crawlers at paystage.xyz's sitemap
 * and disallowing paths that belong to a different site. Deleting the static file and serving this route from the
 * Worker lets the board host reach its own robots.txt again.
 */
export const dynamic = "force-static";

export function GET() {
  const body = `User-agent: *
Allow: /
# A serial is a capability, not a directory entry: neither the form nor a record page is for crawlers.
Disallow: /verify
Disallow: /v/

Sitemap: https://paystage.xyz/sitemap.xml
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
