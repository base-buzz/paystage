import permit2Usage from "../../../../docs/state/permit2-usage.json";

/**
 * #1023 — the Permit2 panel on `/lab`.
 *
 * Two measurements, each quoted from the committed scan file rather than re-entered here:
 *
 *   1. `x402 proxied settlements` — Permit events whose spender is either fixed x402
 *      proxy, from the scan cursor's `firstCodeBlock` to its `lastScannedBlock`;
 *   2. `USDC Permit2 permits` — the market-wide control window (no spender filter), with
 *      how many are at max `uint160` (the "unlimited" amount) and how many are above
 *      1 USDC (6 decimals).
 *
 * The rule is the one `/lab` applies to every probe: a number is printed only when the
 * file carries both the count **and** the window it was counted over. A missing count,
 * window, or scan date renders `not scanned`; it never renders `0`, because a zero we
 * cannot support is a lie that looks like a measurement. A real zero *with* a window and
 * a date is a measurement and is printed as `0`.
 *
 * The committed JSON is a snapshot of the ops-side scanner
 * (`base-buzz/paystage-ops` `bin/check-permit2-usage.mjs`, #1022). The file, not this
 * module, is the source of truth: the test in `tests/lab-permit2.test.ts` reads the same
 * file and recomputes the rendered strings from it.
 */

export const PERMIT2_SCAN_URL =
  "https://github.com/base-buzz/paystage/blob/main/docs/state/permit2-usage.json";

export const PERMIT2_METHOD =
  "Counts are Permit(address,address,address,uint160,uint48,uint48) logs on Permit2 " +
  "(0x000000000022D473030F116dDEE9F6B43aC78BA3) on Base. The x402 figure filters spender " +
  "to the two fixed x402 proxies and scans from their first code block to the saved cursor. " +
  "The market figure is the unfiltered control window; its USDC subset is matched on the " +
  "token topic, unlimited is amount = 2^160-1, and above 1 USDC is amount > 1,000,000 " +
  "atomic units.";

const MONTH = /^\d{4}-\d{2}-\d{2}/;
const fmt = (value: number) => value.toLocaleString("en-US");

type RecordLike = Record<string, unknown>;

function asRecord(value: unknown): RecordLike | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as RecordLike) : null;
}

function asCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function scanDateOf(raw: RecordLike): string | null {
  const updatedAt = raw.updatedAt;
  return typeof updatedAt === "string" && MONTH.test(updatedAt) ? updatedAt.slice(0, 10) : null;
}

export type Permit2X402 =
  | {
      state: "measured";
      count: number;
      fromBlock: number;
      toBlock: number;
      /** The chain tip at the last scan; `null` when the file does not record it. */
      tipAtLastScan: number | null;
      line: string;
    }
  | { state: "not-scanned"; reason: string; line: string };

export type Permit2Market =
  | {
      state: "measured";
      permits: number;
      unlimited: number;
      aboveOneUsdc: number | null;
      percent: number | null;
      fromBlock: number;
      toBlock: number;
      line: string;
    }
  | { state: "not-scanned"; reason: string; line: string };

export type Permit2View = {
  scanDate: string | null;
  x402: Permit2X402;
  market: Permit2Market;
};

const notScannedX402 = (reason: string): Permit2X402 => ({
  state: "not-scanned",
  reason,
  line: `x402 proxied settlements: not scanned — ${reason}`,
});

const notScannedMarket = (reason: string): Permit2Market => ({
  state: "not-scanned",
  reason,
  line: `USDC Permit2 permits: not scanned — ${reason}`,
});

/**
 * Build the panel's two lines from the raw JSON. Never throws on a partial file: an absent
 * object, absent field, or absent window is a `not scanned` state, which is what the page
 * must print. Passing `null` is the "file absent" case the test exercises.
 */
export function buildPermit2View(rawInput: unknown): Permit2View {
  const raw = asRecord(rawInput);

  if (raw === null) {
    const reason = "the scan file is absent";
    return { scanDate: null, x402: notScannedX402(reason), market: notScannedMarket(reason) };
  }

  const scanDate = scanDateOf(raw);
  if (scanDate === null) {
    const reason = "the scan file carries no scan date";
    return { scanDate: null, x402: notScannedX402(reason), market: notScannedMarket(reason) };
  }

  const count = asCount(raw.permitCount);
  const firstCodeBlock = asCount(raw.firstCodeBlock);
  const lastScannedBlock = asCount(raw.lastScannedBlock);

  let x402: Permit2X402;
  if (count === null) {
    x402 = notScannedX402("the scan file records no x402 permit count");
  } else if (firstCodeBlock === null || lastScannedBlock === null) {
    x402 = notScannedX402("the x402 scan window is missing");
  } else {
    x402 = {
      state: "measured",
      count,
      fromBlock: firstCodeBlock,
      toBlock: lastScannedBlock,
      tipAtLastScan: asCount(raw.tipAtLastScan),
      line:
        `x402 proxied settlements: ${fmt(count)} — blocks ` +
        `${fmt(firstCodeBlock)}..${fmt(lastScannedBlock)}, scanned ${scanDate}`,
    };
  }

  const control = asRecord(raw.control);
  const permits = asCount(control?.usdcPermits);
  const unlimited = asCount(control?.usdcUnlimited);
  const aboveOneUsdc = asCount(control?.usdcAboveOneUsdc);
  const fromBlock = asCount(control?.fromBlock);
  const toBlock = asCount(control?.toBlock);

  let market: Permit2Market;
  if (control === null) {
    market = notScannedMarket("the control window is missing");
  } else if (permits === null || unlimited === null) {
    market = notScannedMarket("the control window has no USDC uint160 breakdown");
  } else if (fromBlock === null || toBlock === null) {
    market = notScannedMarket("the control window is missing");
  } else {
    // The denominator is the same window's permit count. Never borrow another window's.
    const percent = permits === 0 ? null : Number(((unlimited / permits) * 100).toFixed(1));
    const share = percent === null ? "share not computable (no permits in window)" : `${percent.toFixed(1)}%`;
    market = {
      state: "measured",
      permits,
      unlimited,
      aboveOneUsdc,
      percent,
      fromBlock,
      toBlock,
      line:
        `USDC Permit2 permits: ${fmt(permits)}, unlimited ${fmt(unlimited)} (${share}) — blocks ` +
        `${fmt(fromBlock)}..${fmt(toBlock)}, scanned ${scanDate}`,
    };
  }

  return { scanDate, x402, market };
}

/** The committed scan file, validated at build/import time by the same function the test uses. */
export const PERMIT2_VIEW = buildPermit2View(permit2Usage);
