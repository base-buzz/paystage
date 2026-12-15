import { BOARD_PAGES, BOARD_SITE, boardUrl } from "@/lib/board-site";

export const dynamic = "force-static";

/**
 * `/llms.txt` — the site in the form an agent can read without parsing the HTML.
 *
 * It repeats the one distinction the product depends on: these are settlements we attribute, not HTTP calls. Every
 * page is listed from the same inventory as the nav and the sitemap.
 */
export function GET() {
  const pages = BOARD_PAGES.map((page) => `- [${page.title}](${boardUrl(page.path)}): ${page.description}`).join("\n");
  const body = `# ${BOARD_SITE.name}

> A public scoreboard of x402 sellers ranked by USDC settlements we can attribute on Base mainnet (eip155:8453). \
Every ranked row links to its settlement on Basescan. These are settlements, not HTTP calls.

## What the numbers are

A settlement is one USDC transfer on Base mainnet to a payee a probed x402 seller lists. It is attributed to that seller \
when the payee matches the seller's listed payTo and the amount matches a price the seller quoted. A transfer that does \
not match is still counted as a settlement but is not attributed. A seller with no transfer in the window says \
\`no settlement attributed\` — a fact about our index, not a verdict on the seller.

The method, the populations and the limits: ${boardUrl("/method")}

## Pages

${pages}

## Machine-readable

- ${boardUrl("/.well-known/api-catalog")} — RFC 9727 API catalog linking this site's spec, docs and health.
- ${boardUrl("/directory.json")} — the free x402 merchant directory; search over HTTP with \`?q=<text>\` (also \`?host=\`, \`?category=\`, \`?method=\`, \`?minPrice=\`, \`?maxPrice=\`). No payment challenge.
- ${boardUrl("/llms.txt")} — this page.

## Add a project

A place cannot be bought. Add an origin through the public issue template: ${BOARD_SITE.issueTemplate}
A new origin reads \`no settlement attributed\` until a payment we can attribute arrives.

## Contact

- Security: ${boardUrl("/.well-known/security.txt")}
- Source code and listing issue: https://github.com/base-buzz/paystage
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
