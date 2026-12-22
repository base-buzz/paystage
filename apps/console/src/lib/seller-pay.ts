/**
 * "How to pay this seller" — the 402 terms and a copyable command, built from the same directory row the board
 * already shows (#1311).
 *
 * The seller page shows the endpoint and the challenge we recorded for it. One function derives the challenge
 * amount (atomic USDC) from the row's price and derives the displayed price back from that integer, so the price
 * beside the snippet and the amount in the challenge cannot drift. The commands do not invite a signature on
 * their own: both start by pointing at PayStage's read-only preflight, which returns pay / review / do_not_pay
 * before anything is signed.
 */
import { formatPrice, type DirectoryRow } from "@/lib/directory";

/** Base mainnet, the only network the checked-seller probe prices. */
export const BASE_NETWORK = "eip155:8453";
/** USDC on Base — the asset the board's settlements are denominated in. */
export const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** The read-only preflight check: evaluate a 402 against a policy before signing it. */
export const PREFLIGHT_CHECK_URL = "https://paystage.xyz/docs";

export interface PayChallenge {
  endpoint: string;
  method: string;
  payTo: string;
  network: typeof BASE_NETWORK;
  asset: typeof BASE_USDC;
  /** Atomic USDC (6 decimals) — the integer the 402 quoted. */
  amountAtomic: string;
  /** `amountAtomic / 1e6`, the single number both the price label and the challenge description come from. */
  priceUsd: number;
  priceLabel: string;
  recordedOn: string;
  challengeBytes: number;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** True when a directory row can produce a Base-mainnet 402 snippet without inventing a field. */
export function isPayableRow(row: DirectoryRow): boolean {
  return (
    row.chain === "Base" &&
    row.resource.startsWith("https://") &&
    EVM_ADDRESS.test(row.payTo) &&
    Number.isFinite(row.priceUsd) &&
    row.priceUsd > 0
  );
}

/**
 * The 402 challenge recorded for one route. The probe's observed fields are price, payTo, method, resource and
 * date; the amount is the same price in six-decimal USDC, and the price label is derived from that integer.
 */
export function payChallengeForRow(row: DirectoryRow): PayChallenge | null {
  if (!isPayableRow(row)) return null;
  const amountAtomic = Math.round(row.priceUsd * 1_000_000);
  if (!Number.isSafeInteger(amountAtomic) || amountAtomic <= 0) return null;
  const priceUsd = amountAtomic / 1_000_000;
  return {
    endpoint: row.resource,
    method: row.method,
    payTo: row.payTo,
    network: BASE_NETWORK,
    asset: BASE_USDC,
    amountAtomic: String(amountAtomic),
    priceUsd,
    priceLabel: formatPrice(priceUsd),
    recordedOn: row.lastVerifiedOn,
    challengeBytes: row.challengeBytes,
  };
}

/** Single-quoted shell argument for the URL; the directory rows are https URLs with no quote characters. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** The curl command: fetch the live 402 challenge, after the preflight check link. */
export function curlCommand(challenge: PayChallenge): string {
  const method = challenge.method === "POST" ? " -X POST" : "";
  return [
    `# Check it first — read-only preflight before signing: ${PREFLIGHT_CHECK_URL}`,
    `# Recorded 402 terms (${challenge.recordedOn}): ${challenge.priceLabel} USDC to ${challenge.payTo} on ${challenge.network}`,
    `curl -i${method} ${shellQuote(challenge.endpoint)}`,
  ].join("\n");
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
