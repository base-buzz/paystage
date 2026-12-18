import snapshot from "./payments-incoming.generated.json";

/**
 * The committed output of `bin/payments-incoming.mjs`, read by `/pricing`.
 *
 * The page does not hold a number: it formats the snapshot. Regenerating the snapshot is the only way the
 * sentence changes, and `apps/console/tests/payments-incoming.test.ts` fails when the published counts drift
 * without the test being updated deliberately.
 */
export type Bucket = "ours" | "external";

export type KnownPayer = {
  address: string;
  label: string;
  role: string;
  retired?: boolean;
  source: string;
};

export type IncomingTransfer = {
  tx: string;
  block: number;
  logIndex: number;
  at: string;
  payer: string | null;
  bucket: Bucket;
  oursLabel: string | null;
  amountAtomic: string | null;
  amountUsdc: string | null;
};

export type IncomingSnapshot = {
  schema: string;
  generatedAt: string;
  network: string;
  asset: { symbol: string; address: string; decimals: number };
  payTo: string;
  window: { days: number; start: string; end: string; label: string; fromBlock: number; toBlock: number };
  counts: { transfers30d: number; ours: number; external: number; unattributed: number; distinctPayers: number };
  totals: { amountAtomic: string; amountUsdc: string };
  lastExternal: { date: string; at: string; tx: string; payer: string | null } | null;
  knownPayers: KnownPayer[];
  knownPayersSource: string;
  payers30d: Array<{
    payer: string | null;
    bucket: Bucket;
    label: string | null;
    transfers30d: number;
    amountAtomic: string;
    amountUsdc: string;
    firstAt: string;
    lastAt: string;
  }>;
  transfers30d: IncomingTransfer[];
};

export const INCOMING = snapshot as unknown as IncomingSnapshot;

const BUCKETS = new Set<Bucket>(["ours", "external"]);
const ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

/** The exact sentence the pricing page publishes. One function, so the page and its test cannot drift. */
export function formatSentence(data: IncomingSnapshot = INCOMING): string {
  const count = data.counts.transfers30d;
  const noun = count === 1 ? "transfer" : "transfers";
  const last = data.lastExternal?.date ?? "none";
  const unattributed = data.counts.unattributed > 0 ? ` (${data.counts.unattributed} with no readable payer)` : "";
  return `${count} ${noun} to our payee in the last ${data.window.days} days: ${data.counts.ours} ours, ${data.counts.external} external${unattributed}. Last external payment: ${last}.`;
}

/**
 * Throw if any transfer is not classified exactly once against the published list.
 *
 * There are exactly two buckets (#490). A payer on the published list must be ours and every other transfer must be
 * external — including one whose log carries no readable payer. `counts.unattributed` says how many of the external
 * rows had no readable payer, so the count can be honest about what it includes without inventing a third bucket.
 */
export function assertClassified(data: IncomingSnapshot = INCOMING): void {
  const ours = new Set(data.knownPayers.map((entry) => entry.address.toLowerCase()));
  if (data.counts.transfers30d !== data.transfers30d.length) {
    throw new Error(`counts.transfers ${data.counts.transfers30d} does not match ${data.transfers30d.length} rows`);
  }
  if (data.counts.transfers30d !== data.counts.ours + data.counts.external) {
    throw new Error(`counts do not sum: ${data.counts.ours} ours + ${data.counts.external} external != ${data.counts.transfers30d}`);
  }
  const unattributed = data.transfers30d.filter((transfer) => transfer.payer === null).length;
  if (data.counts.unattributed !== unattributed) {
    throw new Error(`counts.unattributed ${data.counts.unattributed} does not match ${unattributed} transfers with no payer`);
  }
  for (const [index, transfer] of data.transfers30d.entries()) {
    const where = `transfers[${index}] ${transfer.tx ?? "(no tx)"}`;
    if (!BUCKETS.has(transfer.bucket)) throw new Error(`${where}: unclassified bucket ${JSON.stringify(transfer.bucket)}`);
    if (transfer.payer === null) {
      if (transfer.bucket !== "external") throw new Error(`${where}: no payer but bucket ${transfer.bucket}`);
      continue;
    }
    if (!ADDRESS_RE.test(transfer.payer)) throw new Error(`${where}: payer is not an address: ${transfer.payer}`);
    const expected = ours.has(transfer.payer.toLowerCase()) ? "ours" : "external";
    if (transfer.bucket !== expected) throw new Error(`${where}: payer ${transfer.payer} is ${expected}, snapshot says ${transfer.bucket}`);
  }
}
