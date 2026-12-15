import { privateKeyToAccount } from "viem/accounts";

/**
 * A signed `_x402-payto` DNS proof fixture for the free-mode trust check (#1340).
 *
 * Everything is offline: the DNS-over-HTTPS response and Settle Watch seller file are served by the
 * injected fetch, and the proof is signed with a throwaway viem account. No real network, no real key.
 */

export const SELLER_DOMAIN = "seller.example";
export const RESOURCE_URL = `https://${SELLER_DOMAIN}/paid`;
export const ISSUED = "2026-12-15";

export const PROVEN_ACCOUNT = privateKeyToAccount(`0x${"33".repeat(32)}`);
export const PROVEN_ADDRESS = PROVEN_ACCOUNT.address;
export const SWAPPED_PAY_TO = "0x4444444444444444444444444444444444444444";

/** The exact signed message in the x402 payout-proof spec (section 4). */
export function payoutProofMessage(domain: string, address: string, issued: string): string {
  return `x402 payout verification\n\nDomain: ${domain.toLowerCase()}\nPay-to: ${
    address.startsWith("0x") ? address.toLowerCase() : address
  }\nIssued: ${issued}`;
}

/** A viem-signed `v=x402payto1;…` TXT record proving `address` for `domain`. */
export async function signedPayoutRecord(
  domain = SELLER_DOMAIN,
  address = PROVEN_ADDRESS,
  issued = ISSUED,
): Promise<string> {
  const signature = await PROVEN_ACCOUNT.signMessage({
    message: payoutProofMessage(domain, address, issued),
  });
  return `v=x402payto1;a=${address};d=${issued};s=${signature}`;
}

export interface PayoutProofFetchOptions {
  domain?: string;
  /** The address the seller's signed DNS proof covers. */
  proven?: string;
  /** If set, serve this body for the board's seller file instead of a 404. */
  seller?: Record<string, unknown>;
}

/**
 * An injected fetch that serves only the URLs the free-mode check uses, and fails on anything else
 * so a test cannot accidentally reach the network.
 */
export function createPayoutProofFetch(options: PayoutProofFetchOptions = {}) {
  const domain = options.domain ?? SELLER_DOMAIN;
  const proven = options.proven ?? PROVEN_ADDRESS;
  const calls: string[] = [];

  const fetchImpl = async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);

    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      const record = await signedPayoutRecord(domain, proven);
      return new Response(
        JSON.stringify({
          Status: 0,
          Answer: [
            {
              name: `_x402-payto.${domain}`,
              type: 16,
              TTL: 300,
              // DoH TXT data is a quoted character-string, which x402-trust-guard joins.
              data: JSON.stringify(record),
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/dns-json" } },
      );
    }

    if (url === `https://settlewatch.com/seller/${domain}.json`) {
      if (options.seller) {
        return new Response(JSON.stringify(options.seller), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }

    if (url === `https://${domain}/.well-known/x402-payto.json`) {
      return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
    }

    throw new Error(`unexpected fetch in payout-proof fixture: ${url}`);
  };

  return { fetch: fetchImpl as typeof fetch, calls };
}
