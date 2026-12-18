import { BOARD_PAGES, BOARD_SITE, boardUrl } from "@/lib/board-site";
import { X402SCAN_TOLL, formatTollUsd } from "@/lib/x402scan-toll";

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

## Our index is free; a paid read is a toll on the discovery step

Our index is free to read — no account and no per-read payment; /directory.json is free. x402scan's paid API charges ${formatTollUsd(X402SCAN_TOLL.pricePerReadUsd)} a read (${formatTollUsd(X402SCAN_TOLL.searchPriceUsd)} on \`resources/search\`). Measured ${X402SCAN_TOLL.measuredOn} with \`eth_getLogs\` on Base USDC \`Transfer\` logs over ${X402SCAN_TOLL.windowDays} days to one payTo (\`${X402SCAN_TOLL.payTo}\`): ${X402SCAN_TOLL.transfers.toLocaleString("en-US")} payments from ${X402SCAN_TOLL.distinctWallets.toLocaleString("en-US")} wallets, ${formatTollUsd(X402SCAN_TOLL.totalUsdc)}. A dated level on one payee, not a verdict on the paid-read model, and not a measure of x402scan's business. The chain cannot split a payment by path.

## Pages

${pages}

## Free APIs

- ${boardUrl("/directory.json")} — the checked-seller directory as JSON, schema \`x402-merchant-directory/v1\`: host, resource, price, method, chain, payee, verified dates, and x402scan demand when it has one.
- ${boardUrl("/lists")} — the deny lists the evaluator enforces (OFAC SDN, known drainers, non-receivable sinks, Circle's on-chain Base blacklist): every address with its source and retrieval date. Send \`Accept: application/json\` (or \`?format=json\`) for the same rows as JSON.

## Keyed data feed

Both free APIs above stay public and answer without a key at the anonymous rate (120 requests per 60 seconds per caller IP, per Worker instance, stated in the \`RateLimit\` and \`X-RateLimit\` headers). The key is the feed, not a paywall on the public number.

- \`Authorization: Bearer psk_…\` (an API key account from https://paystage.xyz/developers/resources) raises the limit to 1,200 requests per 60 seconds per account, same in-memory per-instance scope, and echoes \`X-Paystage-Key-Prefix\`.
- Every JSON response carries a strong \`ETag\`; send \`If-None-Match\` to receive \`304 Not Modified\` when the snapshot has not changed.
- Change feed: ${boardUrl("/api/board/changes")} returns both resources with their ETags and a cursor. Pass \`?since=<cursor>\` to receive only the resources whose ETag changed (an unknown cursor returns both with \`sinceValid: false\`).
- Usage: every keyed feed call writes one row to the account's \`developer_usage\` ledger (account id, key prefix, path, method, status, decision, UTC time; no IP, user agent or email). Read your rows with \`Authorization: Bearer psk_…\` at ${boardUrl("/api/board/usage")}.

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
