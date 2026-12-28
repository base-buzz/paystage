/**
 * The relevant slice of `apps/console/src/lib/seller-pay.ts` (#1311) as it stood when
 * `check-env-vars` failed on it (#2016): the buyer-facing "how to pay" snippet.
 *
 * This is copy a reader pastes into their own script. `process.env.PAYER_PRIVATE_KEY` is the
 * reader's wallet key, not a setting PayStage reads, and it appears only inside template
 * literals. The scanner must not count it as a read by our process.
 *
 * Kept as a fixture rather than copied from the live file so the guard keeps testing the shape
 * that broke CI even if the page is rewritten. Do not add a SECURITY.md entry for it: the row's
 * decision (2026-12-26) was to fix the checker, not to document the buyer's variable.
 */

export const PREFLIGHT_CHECK_URL = "https://paystage.xyz/docs";

export interface PayChallenge {
  endpoint: string;
  method: string;
  payTo: string;
  network: string;
  priceLabel: string;
  recordedOn: string;
}

/** The @x402/fetch snippet: the same endpoint and terms, with the preflight check first. */
export function fetchSnippet(challenge: PayChallenge): string {
  const init = challenge.method === "POST" ? '\n  { method: "POST" }' : "";
  return [
    `// Check it first — read-only preflight before signing: ${PREFLIGHT_CHECK_URL}`,
    `// Recorded 402 terms (${challenge.recordedOn}): ${challenge.priceLabel} USDC to ${challenge.payTo} on ${challenge.network}`,
    `import { x402Client, wrapFetchWithPayment } from "@x402/fetch";`,
    `import { ExactEvmScheme } from "@x402/evm";`,
    `import { privateKeyToAccount } from "viem/accounts";`,
    ``,
    `const account = privateKeyToAccount(`,
    `  process.env.PAYER_PRIVATE_KEY,`,
    `);`,
    `const client = x402Client.fromConfig({`,
    `  schemes: [{ network: "${challenge.network}", client: new ExactEvmScheme(account) }],`,
    `});`,
    `const paidFetch = wrapFetchWithPayment(fetch, client);`,
    `const res = await paidFetch(`,
    `  ${JSON.stringify(challenge.endpoint)},${init}`,
    `);`,
    `console.log(res.status, await res.text());`,
  ].join("\n");
}
