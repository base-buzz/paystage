/**
 * **The x402 share of Base USDC activity (#683).**
 *
 * The market figure answers "how much income did x402 sellers report". It does not answer "how much of
 * the USDC moving on Base is x402 at all". This module turns every USDC `Transfer` log in a window into
 * two sides — `to` a known x402 `payTo`, or `to` any other address — and publishes each side's **count**
 * and **value**, with an interval.
 *
 * Two facts are part of the figure, not footnotes:
 *
 *  1. **the map is incomplete.** 805 known payees is a small share of the x402 sellers on Base, so the
 *     measured x402 side is a **floor**: a real x402 seller whose payout address is absent from the
 *     watchlist is counted as "other".
 *  2. **a near-zero share is a finding.** The measurement is published with the window, the block range
 *     and the number of distinct recipients seen, so a reader can tell a tiny share from a broken read.
 *
 * Pure: no network, no clock, no React. The generator (`bin/x402-share.mjs`) does the RPC walk and feeds
 * decoded transfers into the accumulator; the page and the tests read the committed JSON.
 */
import type { DecodedTransfer, Watchlist } from "./settlements-feed";
import { formatPrice } from "@/lib/price-label";

export const X402_SHARE_SCHEMA = "paystage-x402-share/v1";

/** The label the page must render, so a share computed from a partial map cannot read as a census. */
export const FLOOR_LABEL = "known-address coverage: a floor";
/** USDC is a dollar stablecoin; the peg is stated rather than silently assumed. */
export const USD_PEG = "1 USDC = $1";
export const INTERVAL_CONFIDENCE = 0.95;
export const WILSON_Z = 1.96;
export const BOOTSTRAP_RESAMPLES = 2_000;
export const BOOTSTRAP_SEED = 683;

export interface ShareSide {
  /** Number of transfers to this side. */
  count: number;
  /** Sum of the side's USDC amounts, in USD (1 USDC = $1). */
  usd: number;
  /** The same sum as USDC atomic units (6 decimals), exact, for re-derivation. */
  atomic: string;
  /** Distinct `to` addresses seen on this side. */
  distinctRecipients: number;
}

export interface ShareMeasurement {
  /** Every decoded USDC Transfer in the window. */
  transfers: number;
  /** Distinct `to` addresses across both sides. */
  distinctRecipients: number;
  known: ShareSide;
  other: ShareSide;
  total: ShareSide;
  /** known.count / total count. Zero when the window held no transfer. */
  shareByCount: number;
  /** known.usd / total usd. Zero when the window moved no value. */
  shareByValue: number;
}

/** Per-transfer observations kept for the value bootstrap. Parallel arrays, not one object per transfer. */
export interface ShareSamples {
  /** 1 when the transfer went to a known payTo, 0 otherwise. */
  known: Uint8Array;
  /** USD amount of each transfer. */
  usd: Float64Array;
}

export interface ShareResult {
  measurement: ShareMeasurement;
  samples: ShareSamples;
}

/** The lower-cased address set the join uses; one `Set`, never a request per address. */
export function knownAddressSet(watchlist: Pick<Watchlist, "addresses">): Set<string> {
  const known = new Set<string>();
  for (const entry of watchlist.addresses) known.add(entry.payTo.toLowerCase());
  return known;
}

/**
 * Stream decoded transfers into counts and sums.
 *
 * The accumulator exists so the generator can decode one RPC chunk at a time and never hold a whole
 * hour of logs in memory; the test feeds it literals and gets the same bytes.
 */
export function createShareAccumulator(known: ReadonlySet<string>): {
  add(transfers: Iterable<DecodedTransfer>): void;
  finish(): ShareResult;
} {
  let transfers = 0;
  let knownCount = 0;
  let knownAtomic = 0n;
  let otherCount = 0;
  let otherAtomic = 0n;
  const recipients = new Set<string>();
  const knownRecipients = new Set<string>();
  const flags: number[] = [];
  const amounts: number[] = [];

  return {
    add(batch) {
      for (const transfer of batch) {
        const isKnown = known.has(transfer.to.toLowerCase());
        const atomic = BigInt(transfer.amountAtomic);
        transfers += 1;
        recipients.add(transfer.to);
        flags.push(isKnown ? 1 : 0);
        amounts.push(transfer.amountUsdc);
        if (isKnown) {
          knownCount += 1;
          knownAtomic += atomic;
          knownRecipients.add(transfer.to);
        } else {
          otherCount += 1;
          otherAtomic += atomic;
        }
      }
    },
    finish() {
      const totalAtomic = knownAtomic + otherAtomic;
      const known: ShareSide = {
        count: knownCount,
        usd: Number(knownAtomic) / 10 ** 6,
        atomic: knownAtomic.toString(),
        distinctRecipients: knownRecipients.size,
      };
      const other: ShareSide = {
        count: otherCount,
        usd: Number(otherAtomic) / 10 ** 6,
        atomic: otherAtomic.toString(),
        distinctRecipients: recipients.size - knownRecipients.size,
      };
      const total: ShareSide = {
        count: transfers,
        usd: Number(totalAtomic) / 10 ** 6,
        atomic: totalAtomic.toString(),
        distinctRecipients: recipients.size,
      };
      return {
        measurement: {
          transfers,
          distinctRecipients: recipients.size,
          known,
          other,
          total,
          shareByCount: transfers > 0 ? knownCount / transfers : 0,
          shareByValue: totalAtomic > 0n ? Number(knownAtomic) / Number(totalAtomic) : 0,
        },
        samples: { known: Uint8Array.from(flags), usd: Float64Array.from(amounts) },
      };
    },
  };
}

/**
 * Wilson score interval for a binomial proportion. Used for the **count** share: transfers are the unit,
 * and at a near-zero share the normal approximation would report a negative lower bound and a width the
 * data does not support. At `successes = 0` it returns `[0, z²/(n+z²)]`, not `[0, 0]`.
 */
export function wilsonInterval(successes: number, total: number, z = WILSON_Z): [number, number] {
  if (!(total > 0) || successes < 0 || successes > total) return [0, 0];
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const centre = (p + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denominator;
  return [Math.max(0, centre - margin), Math.min(1, centre + margin)];
}

/** Deterministic PRNG so the committed interval is reproducible from the same samples. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

/**
 * **Value is heavy-tailed, so its interval is bootstrapped, not approximated.** A single $10m transfer to
 * a non-x402 address can dominate the denominator; resampling the observed transfers with a fixed seed
 * shows the range the share would take under that noise instead of pretending the sums have a normal
 * distribution. When no known transfer exists the share is exactly zero in every resample and the
 * interval is `[0, 0]` — a finding, not an imputed range.
 */
export function bootstrapShareInterval(
  samples: ShareSamples,
  resamples = BOOTSTRAP_RESAMPLES,
  seed = BOOTSTRAP_SEED,
): [number, number] {
  const n = samples.usd.length;
  if (n === 0) return [0, 0];
  let knownCount = 0;
  for (let i = 0; i < n; i += 1) knownCount += samples.known[i];
  if (knownCount === 0) return [0, 0];
  const random = mulberry32(seed);
  const ratios: number[] = [];
  for (let r = 0; r < resamples; r += 1) {
    let knownSum = 0;
    let totalSum = 0;
    for (let i = 0; i < n; i += 1) {
      const j = Math.floor(random() * n);
      const amount = samples.usd[j];
      totalSum += amount;
      if (samples.known[j]) knownSum += amount;
    }
    ratios.push(totalSum > 0 ? knownSum / totalSum : 0);
  }
  ratios.sort((a, b) => a - b);
  const alpha = (1 - INTERVAL_CONFIDENCE) / 2;
  return [quantile(ratios, alpha), quantile(ratios, 1 - alpha)];
}

/** A side's interval, and whether a second window's point estimate falls inside it. */
export interface ReproductionCheck {
  side: "count" | "value";
  firstShare: number;
  firstInterval: [number, number];
  secondShare: number;
  /** True when `secondShare` lies inside `firstInterval` (the first window is the stated interval). */
  reproduced: boolean;
}

export function reproductionCheck(
  side: "count" | "value",
  firstShare: number,
  firstInterval: [number, number],
  secondShare: number,
): ReproductionCheck {
  return {
    side,
    firstShare,
    firstInterval,
    secondShare,
    reproduced: secondShare >= firstInterval[0] && secondShare <= firstInterval[1],
  };
}

function trimPercent(text: string): string {
  return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
}

/**
 * A percentage that stays honest at both ends. The measured value share can be far below one basis point,
 * and printing it as "0.0%" would turn a measurement into "nothing". Small shares keep enough significant
 * digits to be reproducible; a true zero is printed as `0%`.
 */
export function formatSharePercent(share: number): string {
  const percent = share * 100;
  if (percent === 0) return "0%";
  if (percent >= 1) return `${percent.toFixed(1)}%`;
  if (percent >= 0.01) return `${trimPercent(percent.toFixed(3))}%`;
  const decimals = Math.min(10, Math.max(2, -Math.floor(Math.log10(percent)) + 2));
  return `${trimPercent(percent.toFixed(decimals))}%`;
}

/** USDC on Base — the measure is Base USDC Transfer logs, so the label names that scope before the figure (#944). */
export function formatUsd(value: number): string {
  return formatPrice({ amountUsd: value, digits: 2, group: true, asset: "USDC", chain: "Base" });
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

export interface X402ShareWindow {
  id: string;
  /** Inclusive wall-clock boundary, ISO-8601 UTC. */
  from: string;
  /** Exclusive wall-clock boundary, ISO-8601 UTC. */
  to: string;
  fromBlock: number;
  toBlock: number;
  /** The timestamps of the boundary blocks, so the block range and the clock can be checked together. */
  fromBlockTime: string;
  toBlockTime: string;
  blockSeconds: number;
  transfers: number;
  distinctRecipients: number;
  known: ShareSide;
  other: ShareSide;
  total: ShareSide;
  shareByCount: number;
  shareByValue: number;
  countInterval: [number, number];
  valueInterval: [number, number];
  partial: boolean;
  chunks: number;
  failedChunks: number;
  endpoints: string[];
}

export interface X402ShareCoverage {
  knownPayees: number;
  providersListed: number | null;
  watchlistGeneratedAt: string;
  /** Always true: the map is partial, so the x402 side is a floor. */
  floor: boolean;
  statement: string;
  /** Distinct `to` addresses seen in the first window — the population the share was measured over. */
  distinctRecipients: number;
}

export interface X402ShareMeasurement {
  schema: string;
  generatedAt: string;
  method: string;
  asset: {
    address: string;
    symbol: string;
    network: string;
    decimals: number;
    usdPeg: string;
  };
  coverage: X402ShareCoverage;
  windows: X402ShareWindow[];
  reproduction: {
    intervalConfidence: number;
    count: ReproductionCheck;
    value: ReproductionCheck;
    summary: string;
  };
}

/** The narrow reader used by the page; throws at import if the committed bytes do not satisfy it. */
export function readX402Share(input: unknown): X402ShareMeasurement {
  if (input === null || typeof input !== "object") throw new Error("x402 share: not an object");
  const share = input as X402ShareMeasurement;
  if (share.schema !== X402_SHARE_SCHEMA) throw new Error(`x402 share: schema is not ${X402_SHARE_SCHEMA}`);
  if (!Array.isArray(share.windows) || share.windows.length < 2) throw new Error("x402 share: needs two windows");
  for (const window of share.windows) {
    if (!(window.fromBlock > 0) || !(window.toBlock >= window.fromBlock)) throw new Error(`x402 share: window ${window.id} has no block range`);
    if (!(window.transfers > 0)) throw new Error(`x402 share: window ${window.id} holds no transfer`);
    if (window.known.count + window.other.count !== window.total.count) throw new Error(`x402 share: window ${window.id} counts do not add up`);
    if (window.known.count + window.other.count !== window.transfers) throw new Error(`x402 share: window ${window.id} transfers do not add up`);
  }
  if (!(share.coverage.knownPayees > 0)) throw new Error("x402 share: no known payees named");
  return share;
}
