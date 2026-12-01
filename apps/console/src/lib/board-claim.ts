/**
 * A claim proves control of the payee, not of an email address (#600).
 *
 * The seller sends **0.01 USDC to the project's payout address from the address the board attributes settlements to**, and pastes the transaction hash. We read
 * the receipt from a public Base RPC and check the USDC `Transfer` log: `from` must be the seller's payee, `to` must be ours, the amount must be at least a
 * cent. Nothing else is accepted, and nothing is inferred — a hash that does not carry that transfer is refused with a reason.
 *
 * Why a transfer rather than a signature: a signature proves key control to a server that asks, for as long as the server remembers the nonce. A transfer is
 * on-chain, replay-proof by construction, and costs the claimant a cent — the same cent that makes a claim worth making.
 */

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/** `Transfer(address,address,uint256)` — the ERC-20 event signature. */
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** One cent in USDC's six decimals. */
export const CLAIM_MIN_ATOMIC = 10_000n;

const RPCS = ["https://base-rpc.publicnode.com", "https://1rpc.io/base", "https://mainnet.base.org"];

export interface ClaimCheck {
  ok: boolean;
  /** When `ok`, the payee that paid — the address that now owns the row. */
  payTo?: string;
  amountUsdc?: string;
  /** When not `ok`, one sentence a person can act on. */
  reason?: string;
}

async function rpc(method: string, params: unknown[]): Promise<unknown | null> {
  for (const url of RPCS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(8_000),
        cache: "no-store",
      });
      if (!res.ok) continue;
      const body = (await res.json()) as { result?: unknown };
      if (body.result !== undefined && body.result !== null) return body.result;
    } catch {
      /* try the next endpoint: one host refusing egress is not a chain stall */
    }
  }
  return null;
}

const topicToAddress = (topic: string) => `0x${topic.slice(26)}`.toLowerCase();

export async function verifyClaim(txHash: string, expectedPayTo: string, treasury: string): Promise<ClaimCheck> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { ok: false, reason: "that is not a transaction hash" };

  const receipt = (await rpc("eth_getTransactionReceipt", [txHash])) as {
    status?: string;
    logs?: { address: string; topics: string[]; data: string }[];
  } | null;
  if (!receipt) return { ok: false, reason: "the transaction is not on Base yet — a claim needs a mined transaction" };
  if (receipt.status !== "0x1") return { ok: false, reason: "that transaction reverted, so it moved nothing" };

  const wanted = expectedPayTo.toLowerCase();
  const payee = treasury.toLowerCase();

  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== USDC_BASE.toLowerCase()) continue;
    if ((log.topics[0] ?? "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (!log.topics[1] || !log.topics[2]) continue;
    const from = topicToAddress(log.topics[1]);
    const to = topicToAddress(log.topics[2]);
    if (to !== payee) continue;
    if (from !== wanted) return { ok: false, reason: `the payment came from ${from}, not from the payee ${expectedPayTo}` };
    const amount = BigInt(log.data === "0x" ? "0" : log.data);
    if (amount < CLAIM_MIN_ATOMIC) return { ok: false, reason: `the transfer was ${Number(amount) / 1e6} USDC — a claim needs at least 0.01` };
    return { ok: true, payTo: expectedPayTo, amountUsdc: (Number(amount) / 1e6).toString() };
  }

  return { ok: false, reason: "no USDC transfer from that payee to our address in this transaction" };
}
