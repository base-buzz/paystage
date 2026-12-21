import { MINT_HOST } from "@/lib/mint/config";
import { MINT_BYTE_CAPS_COPY } from "@/lib/mint/limits";

export const dynamic = "force-static";

/**
 * `/llms.txt` on mint402.xyz — the seller funnel in the form an agent can read.
 *
 * Served on the mint host by the host-scoped rewrite in `next.config.ts`, the same way the game host gets its own
 * document (#651): without this route the mint host answered with PayStage's agent map, which is about a different
 * product. The byte caps are built from the same constants the wizard and the routes use.
 */
export function GET() {
  const body = `# mint402

> Turn one URL into a paying x402 endpoint: we inspect a source, price it against comparable x402 sellers, and put a 402 in front of it.

Host: ${MINT_HOST}. This document is about the mint on that host; the rest of PayStage is at https://paystage.xyz.

## Limits before you mint

${MINT_BYTE_CAPS_COPY}

## Pages

- [Mint](https://${MINT_HOST}/): paste the address of data you already publish, inspect what we see, and mint a priced 402 endpoint.
- [PayStage](https://paystage.xyz/llms.txt): the wider project's agent map, for the safety checks around the payment.
`;
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" },
  });
}
