import { headers } from "next/headers";

/**
 * `/robots.txt` per host this Worker serves as itself.
 *
 * It was a static `public/robots.txt` until 2026-12-20: Cloudflare serves a public asset before the Worker runs, so
 * 402board.com's host rewrite to its own robots never fired and the board advertised PayStage's sitemap. The file is
 * gone and this route answers per host — the same shape the root sitemap route uses (#651): the game and mint402
 * hosts name their own sitemap, everything else gets the PayStage one.
 */
export const dynamic = "force-dynamic";

const PUMPS = new Set(["the402pump.fun", "www.the402pump.fun"]);
const MINTS = new Set(["mint402.xyz", "www.mint402.xyz"]);

function paystageRobots(): string {
  return `User-agent: *
Allow: /
# A serial is a capability, not a directory entry: neither the form nor a record page is for crawlers.
Disallow: /verify
Disallow: /v/

Sitemap: https://paystage.xyz/sitemap.xml
`;
}

export function robotsFor(host: string): string {
  const clean = host.split(":")[0].toLowerCase();
  if (PUMPS.has(clean)) {
    return `# the402pump.fun — the game. PayStage's legal and serial pages are on paystage.xyz.
User-agent: *
Allow: /

Sitemap: https://the402pump.fun/sitemap.xml
`;
  }
  if (MINTS.has(clean)) {
    return `# mint402.xyz — the seller funnel. One URL to a paying x402 endpoint.
User-agent: *
Allow: /

Sitemap: https://mint402.xyz/sitemap.xml
`;
  }
  return paystageRobots();
}

export async function GET() {
  let host = "";
  try {
    host = (await headers()).get("host") ?? "";
  } catch {
    host = "";
  }
  return new Response(robotsFor(host), {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
