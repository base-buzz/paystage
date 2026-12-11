/**
 * #734: the live strip's pure half — browser-safe, no server imports, no RPC.
 *
 * Two jobs:
 *
 *  1. **Render the committed capture when the stream is unavailable.** The row's done-when says the page degrades to
 *     `arena-capture.generated.json` rather than showing an empty arena. These helpers are what the client component
 *     prints in that state: the capture's own date and the numbers it actually holds, never a live-looking placeholder.
 *  2. **Format a decoded transfer for display.** `formatAtomicUsdc` works on the integer amount from the log, not on a
 *     float, so a 0.001 USDC transfer cannot render as `0.001000000000000000` or round to zero.
 */
import ARENA_CAPTURE from "@/lib/arena-capture.generated.json";
import { TRANSFERS_INDEX_LABEL } from "@/lib/transfers-index";

/** The provenance vocabulary the arena already uses. Re-declared here so the client bundle does not import `arena.ts`. */
export type LiveProvenance = "external" | "self-funded" | "unknown";

/** One decoded USDC Transfer as the strip renders it. `seller` is `null` unless the payee is in the committed registry. */
export interface LiveSettlement {
  id: string;
  payer: string;
  payee: string;
  /** The integer amount from the log, in USDC's 6-decimal units. */
  amountAtomic: string;
  /** The same amount rendered with `formatAtomicUsdc`, so the browser never divides by 10^6 in a float. */
  amountUsdc: string;
  txHash: string;
  block: number;
  logIndex: number;
  seller: string | null;
  sellerUrl: string | null;
  provenance: LiveProvenance;
}

/**
 * `1234` → `0.001234`; `1500000` → `1.5`; `1000000` → `1`. Integer division only, so nothing is lost before display.
 */
export function formatAtomicUsdc(atomic: string): string {
  let value: bigint;
  try {
    value = BigInt(atomic);
  } catch {
    return "0";
  }
  if (value < 0n) value = -value;
  const whole = value / 1_000_000n;
  const fraction = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return fraction.length > 0 ? `${whole}.${fraction}` : `${whole}`;
}

/** The committed capture's own totals, as printed in the degraded state. */
export interface CaptureSummary {
  /** The later capture date (`to`), which is the date the numbers belong to. */
  capturedOn: string;
  /** The capture's generation timestamp, so a reader can see how old the artefact is. */
  generatedAt: string;
  hosts: number;
  /**
   * Sum of the observatory's per-host reported 7-day transfer counts — a capture total, not a live reading.
   * Named with `reported` and rendered with `TRANSFERS_INDEX_LABEL`, because #940 forbids printing the bare field.
   */
  reportedTransfers7d: number;
}

export function captureSummary(snapshot: typeof ARENA_CAPTURE = ARENA_CAPTURE): CaptureSummary {
  const byHost = snapshot.byHost as Record<string, { transfers7d?: number } | undefined>;
  let reportedTransfers7d = 0;
  for (const entry of Object.values(byHost)) {
    const count = entry?.transfers7d;
    if (typeof count === "number" && Number.isFinite(count)) reportedTransfers7d += count;
  }
  return {
    capturedOn: snapshot.to,
    generatedAt: snapshot.generatedAt,
    hosts: Object.keys(byHost).length,
    reportedTransfers7d,
  };
}

/**
 * The line a reader sees instead of a live number. It names the artefact, its date, its numbers and the fact that the
 * stream is unavailable — so the page cannot look live while it is not.
 */
export function degradeLine(summary: CaptureSummary = captureSummary()): string {
  const generated = summary.generatedAt.slice(0, 10);
  return (
    `The live Base stream is unavailable, so this strip shows the committed capture of ${summary.capturedOn} ` +
    `(generated ${generated}): ${summary.hosts.toLocaleString("en-US")} hosts and ` +
    `${summary.reportedTransfers7d.toLocaleString("en-US")} (${TRANSFERS_INDEX_LABEL}) across the capture's ` +
    `7-day window. These are capture numbers, not a live reading.`
  );
}

/**
 * Why an unmapped settlement names no seller. The page prints the payee and this reason, because a Transfer carries
 * payer/payee/amount only — the join to a seller is ours, and it is only made when the payee is in the registry.
 */
export const UNMAPPED_PAYEE_REASON =
  "the payee is not in the committed seller registry, so no seller is named for this transfer";

/** `0xc64a…43bc` — enough of an address to tell two unattributed payees apart. */
export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
