/**
 * **The x402 share of Base USDC activity (#683).**
 *
 * The market figure answers "how much income did x402 sellers report". It does not answer "how much of
 * the USDC moving on Base is x402 at all". This module turns every USDC `Transfer` log in a window into
 * two sides — `to` a known x402 `payTo`, or `to` any other address — and publishes each side's **count**
 * and **value**, with an interval.
 *
 * Three facts are part of the figure, not footnotes:
 *
 *  1. **the map is incomplete.** The watched and directory payees are a partial map of the x402 sellers
 *     on Base, so the measured x402 side is a **floor**: a real x402 seller whose payout address is
 *     absent is counted as "other".
 *  2. **a near-zero share is a finding.** The measurement is published with the window, the block range
 *     and the number of distinct recipients seen, so a reader can tell a tiny share from a broken read.
 *  3. **one seller can be most of the share (#1261).** The same pass names the largest single known
 *     `payTo` and its share of the x402 side, and publishes the share with that seller removed; a bare
 *     percentage would read as a category when it is one product.
 *
 * Pure: no network, no clock, no React. The generator (`bin/x402-share.mjs`) does the RPC walk and feeds
 * decoded transfers into the accumulator; the page and the tests read the committed JSON.
 */
import type { DecodedTransfer, Watchlist } from "./settlements-feed";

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

/**
 * The concentration of the x402 side (#1261): a bare share reads as a category when one seller is most
 * of it. `copyCount` is the single largest known `payTo`'s share of the known x402 transfers, and
 * `excludingTopSeller` is what the x402 share falls to once that one address is removed.
 */
export interface TopSellerConcentration {
  /** Lower-cased `payTo` address of the largest known x402 recipient in this window. */
  payTo: string;
  /** Hostnames that pay `payTo`, from the committed watchlist/directory; empty if none. */
  hosts: string[];
  /** Transfers to this address in the window. */
  count: number;
  /** Sum of USDC transferred to this address. */
  usd: number;
  /** Exact atomic units of `usd`, for re-derivation. */
  atomic: string;
  /** `count / known.count` — the top seller's share of the x402 side by count. */
  shareOfKnownByCount: number;
  /** `usd / known.usd` — the top seller's share of the x402 side by value. */
  shareOfKnownByValue: number;
}

export interface WindowConcentration {
  /** Distinct known payTo addresses that received at least one transfer in the window. */
  distinctKnownPayees: number;
  /** The largest single known payee, or null when no known transfer was seen. */
  topSeller: TopSellerConcentration | null;
  /** Alias of `topSeller.shareOfKnownByCount`, zero when there is no known transfer. */
  topSellerShareByCount: number;
  /** Alias of `topSeller.shareOfKnownByValue`, zero when there is no known transfer. */
  topSellerShareByValue: number;
  /** Known transfers that went to any address other than the top seller. */
  excludingTopSellerCount: number;
  /** Known USD that went to any address other than the top seller. */
  excludingTopSellerUsd: number;
  /** `excludingTopSellerCount / total.count` — the x402 share without the top seller. */
  excludingTopSellerShareByCount: number;
  /** `excludingTopSellerUsd / total.usd` — the value share without the top seller. */
  excludingTopSellerShareByValue: number;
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
  /** The single-seller concentration of the x402 side (#1261). */
  concentration: WindowConcentration;
  /** The same join split by transfer size (#1837) — the penny band is the machine-API band. */
  sizeBands: SizeBandRow[];
}

/**
 * **The transfer-size split R796 added (#1837):** the count share in one number hides that the x402
 * side is almost entirely small transfers. A band row is the same join, partitioned by amount:
 * `<= $0.05` is the machine-API band, and the dollar bands are ordinary USDC to a seller's wallet.
 * The bands are half-open `[min, max)` on the USD amount, in the order below; the last is open-ended.
 */
export const SIZE_BANDS = [
  { id: "penny", label: "<= $0.05", minUsd: 0, maxUsd: 0.05 },
  { id: "small", label: "$0.05–$1", minUsd: 0.05, maxUsd: 1 },
  { id: "dollar", label: "$1–$100", minUsd: 1, maxUsd: 100 },
  { id: "large", label: "> $100", minUsd: 100, maxUsd: null },
] as const;

export type SizeBandId = (typeof SIZE_BANDS)[number]["id"];

/** One size band: the whole population and the x402-known side inside it. */
export interface SizeBandRow {
  id: SizeBandId;
  /** The band as printed, e.g. `<= $0.05`. */
  label: string;
  /** Inclusive lower bound in USD; 0 for the first band. */
  minUsd: number;
  /** Exclusive upper bound in USD; null for the open-ended last band. */
  maxUsd: number | null;
  /** Every USDC transfer in the band. */
  transfers: number;
  /** Transfers in the band whose recipient is a known x402 payTo. */
  knownCount: number;
  /** `knownCount / transfers`; zero when the band holds none. */
  knownShareOfBand: number;
  /** USDC value moved in the band, all recipients. */
  usd: number;
  /** USDC value in the band that went to a known x402 payTo. */
  knownUsd: number;
}

/** The band a USD amount falls in; the last band is open-ended. */
export function sizeBandFor(amountUsd: number): (typeof SIZE_BANDS)[number] {
  for (const band of SIZE_BANDS) {
    if (band.maxUsd === null || amountUsd < band.maxUsd) return band;
  }
  return SIZE_BANDS[SIZE_BANDS.length - 1]!;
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
  /** Per-known-payTo count and atomic sum, so the concentration is measured by the same pass. */
  const knownByAddress = new Map<string, { count: number; atomic: bigint }>();
  const flags: number[] = [];
  const amounts: number[] = [];
  /** One bucket per size band, accumulated in the same pass as the share (#1837). */
  const bands = SIZE_BANDS.map((band) => ({ band, transfers: 0, knownCount: 0, atomic: 0n, knownAtomic: 0n }));

  return {
    add(batch) {
      for (const transfer of batch) {
        const key = transfer.to.toLowerCase();
        const isKnown = known.has(key);
        const atomic = BigInt(transfer.amountAtomic);
        transfers += 1;
        recipients.add(transfer.to);
        flags.push(isKnown ? 1 : 0);
        amounts.push(transfer.amountUsdc);
        const slot = bands.find((entry) => entry.band.maxUsd === null || transfer.amountUsdc < entry.band.maxUsd) ?? bands[bands.length - 1]!;
        slot.transfers += 1;
        slot.atomic += atomic;
        if (isKnown) {
          slot.knownCount += 1;
          slot.knownAtomic += atomic;
        }
        if (isKnown) {
          knownCount += 1;
          knownAtomic += atomic;
          knownRecipients.add(key);
          const seller = knownByAddress.get(key);
          if (seller) {
            seller.count += 1;
            seller.atomic += atomic;
          } else {
            knownByAddress.set(key, { count: 1, atomic });
          }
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
      let topSeller: TopSellerConcentration | null = null;
      for (const [payTo, seller] of knownByAddress) {
        if (
          topSeller === null ||
          seller.count > topSeller.count ||
          (seller.count === topSeller.count && seller.atomic > BigInt(topSeller.atomic)) ||
          (seller.count === topSeller.count && seller.atomic === BigInt(topSeller.atomic) && payTo < topSeller.payTo)
        ) {
          topSeller = {
            payTo,
            hosts: [],
            count: seller.count,
            /* seller.atomic is a BigInt aggregate computed in this pass, not a DB row field; Number() is safe at this scale. */
            usd: Number(seller.atomic) / 10 ** 6,
            atomic: seller.atomic.toString(),
            shareOfKnownByCount: knownCount > 0 ? seller.count / knownCount : 0,
            shareOfKnownByValue: knownAtomic > 0n ? Number(seller.atomic) / Number(knownAtomic) : 0,
          };
        }
      }
      const topCount = topSeller?.count ?? 0;
      const topAtomic = topSeller ? BigInt(topSeller.atomic) : 0n;
      const exclCount = knownCount - topCount;
      const exclAtomic = knownAtomic - topAtomic;
      const concentration: WindowConcentration = {
        distinctKnownPayees: knownRecipients.size,
        topSeller,
        topSellerShareByCount: topSeller?.shareOfKnownByCount ?? 0,
        topSellerShareByValue: topSeller?.shareOfKnownByValue ?? 0,
        excludingTopSellerCount: exclCount,
        excludingTopSellerUsd: Number(exclAtomic) / 10 ** 6,
        excludingTopSellerShareByCount: transfers > 0 ? exclCount / transfers : 0,
        excludingTopSellerShareByValue: totalAtomic > 0n ? Number(exclAtomic) / Number(totalAtomic) : 0,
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
          concentration,
          sizeBands: bands.map((entry) => ({
            id: entry.band.id,
            label: entry.band.label,
            minUsd: entry.band.minUsd,
            maxUsd: entry.band.maxUsd,
            transfers: entry.transfers,
            knownCount: entry.knownCount,
            knownShareOfBand: entry.transfers > 0 ? entry.knownCount / entry.transfers : 0,
            usd: Number(entry.atomic) / 10 ** 6,
            knownUsd: Number(entry.knownAtomic) / 10 ** 6,
          })),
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

/**
 * Plain dollars, deliberately unlabelled: this value is one side of a published fraction
 * ("$130.63 of $3,645,345,307.28", #975), and a "USDC on Base · " prefix inside a fraction reads as
 * two different units. The chain+asset label lives once, above the block, in the provenance line
 * (#974) — see `shareProvenance()`. That is also what #975's guard enforces.
 */
export function formatUsd(value: number): string {
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** A quoted interval as `lo–hi`, both ends already formatted as percentages. */
export function formatShareInterval(interval: [number, number]): string {
  return `${formatSharePercent(interval[0])}–${formatSharePercent(interval[1])}`;
}

export type ShareFractionKind = "count" | "value";

/**
 * **The one-line x402 share statement the market page must publish (#1261):**
 * `count X% · top-seller Y% · value Z%`.
 *
 * All three figures are read from the committed window: `count` is the known-payTo share of all USDC
 * transfers, `top-seller` is the largest single known payee's share of the x402 side by count, and
 * `value` is the known-payTo share of all USDC value. The concentration is never optional — a window
 * without a top-seller concentration throws instead of printing a bare share.
 */
export function shareStatement(window: X402ShareWindow): string {
  const concentration = window.concentration;
  if (!concentration) throw new Error("x402 share: the window carries no top-seller concentration");
  if (window.known.count > 0 && !concentration.topSeller) {
    throw new Error("x402 share: known transfers are present but no top seller is named");
  }
  return `count ${formatSharePercent(window.shareByCount)} · top-seller ${formatSharePercent(
    concentration.topSellerShareByCount,
  )} · value ${formatSharePercent(window.shareByValue)}`;
}

/**
 * The top seller as a readable label: its hostnames when known, else its lower-cased address.
 * The full address stays in the committed artefact rather than being forced into a narrow prose
 * column, where a 42-character hex string broke mid-token on mobile.
 */
export function topSellerLabel(concentration: WindowConcentration): string {
  const top = concentration.topSeller;
  if (!top) return "no known x402 payee";
  const hosts = Array.isArray(top.hosts) ? top.hosts.filter((host) => typeof host === "string" && host.length > 0) : [];
  return hosts.length > 0 ? hosts.join("\u00a0/\u00a0") : top.payTo;
}

/**
 * The concentration clause a share sentence must carry (#1261): the single seller's share of the x402
 * side. For `kind = "count"` it is the count concentration; for `"value"` it is the value
 * concentration. The seller's name is rendered once from the same window by the page, where it has
 * room not to break mid-hostname. A window without a concentration throws, so a share cannot render
 * bare.
 */
export function concentrationClause(window: X402ShareWindow, kind: ShareFractionKind): string {
  const concentration = window.concentration;
  if (!concentration || (window.known.count > 0 && !concentration.topSeller)) {
    throw new Error("x402 share: the window carries no top-seller concentration");
  }
  const share = kind === "count" ? concentration.topSellerShareByCount : concentration.topSellerShareByValue;
  return `top-seller ${formatSharePercent(share)} of the x402 ${kind}`;
}

/**
 * The excluding-top-seller share, stated with both sides and the denominator it came from (#1261).
 * `coverage.statement` says the measured share falls to this figure beside the top seller, so it must
 * be published rather than only stored in the artefact. Every percentage follows its own `N of M`
 * fraction, and the sentence names the top seller it excludes.
 */
export function excludingStatement(window: X402ShareWindow): string {
  const concentration = window.concentration;
  if (!concentration) throw new Error("x402 share: the window carries no top-seller concentration");
  const countPercent = formatSharePercent(concentration.excludingTopSellerShareByCount);
  const valuePercent = formatSharePercent(concentration.excludingTopSellerShareByValue);
  return (
    `Excluding the top seller, ${formatCount(concentration.excludingTopSellerCount)} of ${formatCount(window.total.count)} ` +
    `transfers (${countPercent}) and ${formatUsd(concentration.excludingTopSellerUsd)} of ${formatUsd(window.total.usd)} ` +
    `(${valuePercent}) remain.`
  );
}

/**
 * **The two names a published fraction must carry (#975).**
 *
 * A bare `0.175%` reads either as "the market is empty" or as "this is the market". The fraction it
 * came from — `515 of 294,168` — does not, but only if both sides are named: what the numerator
 * counts, and what population the denominator is. Both strings are constants here so the page cannot
 * drop one and still render, and the test asserts they appear beside the number.
 */
export const FRACTION_LABELS: Record<ShareFractionKind, { numerator: string; denominator: string }> = {
  count: {
    numerator: "x402-known payTo transfers",
    denominator: "all USDC transfers on Base",
  },
  value: {
    numerator: "USDC value to a x402-known payTo",
    denominator: "all USDC value moved on Base",
  },
};

/** The published fraction, in the shape both the page and its guard read. */
export interface ShareFraction {
  kind: ShareFractionKind;
  /** The numerator exactly as printed, thousands separators included (`515`, `$130.63`). */
  numeratorText: string;
  /** The denominator exactly as printed (`294,168`, `$3,645,345,307.28`). */
  denominatorText: string;
  /** `515 of 294,168` — never reduced to a smaller pair such as `1 in 570`. */
  text: string;
  /** The point estimate; it may render **only** beside `text`, never instead of it. */
  percent: string;
  /** The 95% interval, `0.161%–0.191%`. */
  interval: string;
  numeratorLabel: string;
  denominatorLabel: string;
}

/**
 * **The fraction the page prints first, derived from the committed window (#975).**
 *
 * Both sides come from the artefact's own counts and sums: the numerator is `known.count` /
 * `known.usd`, the denominator is the whole window (`known + other`), never a re-derived ratio. The
 * function throws instead of printing when the sides do not add up or a side is not a finite
 * integer, so a fraction that cannot be expressed exactly from the artefact stops the render rather
 * than being rounded into a different pair.
 */
export function shareFraction(window: X402ShareWindow, kind: ShareFractionKind): ShareFraction {
  const labels = FRACTION_LABELS[kind];
  if (!labels) throw new Error(`x402 share: "${kind}" is not a published fraction`);
  const share = kind === "count" ? window.shareByCount : window.shareByValue;
  const interval = kind === "count" ? window.countInterval : window.valueInterval;

  let numeratorText: string;
  let denominatorText: string;
  if (kind === "count") {
    const numerator = window.known.count;
    const denominator = window.total.count;
    if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator <= 0) {
      throw new Error("x402 share: the count fraction is not a pair of whole numbers");
    }
    if (numerator + window.other.count !== denominator || denominator !== window.transfers1h) {
      throw new Error("x402 share: the count fraction does not add up to the window's transfers");
    }
    numeratorText = formatCount(numerator);
    denominatorText = formatCount(denominator);
  } else {
    const numerator = window.known.usd;
    const denominator = window.total.usd;
    if (!(Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0)) {
      throw new Error("x402 share: the value fraction is not a pair of finite sums");
    }
    numeratorText = formatUsd(numerator);
    denominatorText = formatUsd(denominator);
  }

  return {
    kind,
    numeratorText,
    denominatorText,
    text: `${numeratorText} of ${denominatorText}`,
    percent: formatSharePercent(share),
    interval: formatShareInterval(interval),
    numeratorLabel: labels.numerator,
    denominatorLabel: labels.denominator,
  };
}

/** One band's known share as printed text; the component never formats a percentage itself. */
export function sizeBandPercent(band: Pick<SizeBandRow, "knownShareOfBand">): string {
  return formatSharePercent(band.knownShareOfBand);
}

/**
 * The size split as one sentence (#1837): the smallest band's share of the known count, and the
 * known share inside each larger band. R796 found 98.7% of the known transfers in the penny band;
 * the sentence is derived from the bands so it cannot keep saying that after the bytes change.
 */
export function sizeBandSentence(window: Pick<X402ShareWindow, "sizeBands" | "known">): string {
  const bands = Array.isArray(window.sizeBands) ? window.sizeBands : [];
  const penny = bands.find((band) => band.id === "penny");
  const rest = bands.filter((band) => band.id !== "penny");
  if (!penny || rest.length === 0) throw new Error("x402 share: the window does not carry the size bands");
  const known = window.known?.count ?? 0;
  const pennyPiece = known > 0 ? penny.knownCount / known : 0;
  const restText = rest.map((band) => `${band.label}: ${formatSharePercent(band.knownShareOfBand)}`).join(" · ");
  return (
    `${formatCount(penny.knownCount)} of ${formatCount(known)} known transfers (${formatSharePercent(pennyPiece)}) are ${penny.label} ` +
    `in size, where ${formatSharePercent(penny.knownShareOfBand)} of all transfers in that band go to a known payee. ` +
    `The larger bands are mostly ordinary USDC, not x402 calls: ${restText} of each band's transfers go to a known payee. ` +
    `A payee is an address, so a dollar-scale transfer to one is not evidence of an x402 call.`
  );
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
  transfers1h: number;
  distinctRecipients: number;
  known: ShareSide;
  other: ShareSide;
  total: ShareSide;
  shareByCount: number;
  shareByValue: number;
  /** The concentration of the x402 side (#1261): top-seller share and the share without it. */
  concentration: WindowConcentration;
  /** The same join split by transfer size (#1837); the bands partition `transfers1h`. */
  sizeBands: SizeBandRow[];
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

/** `eip155:8453` is Base; the page names the network rather than printing a CAIP id. */
const NETWORK_NAMES: Record<string, string> = { "eip155:8453": "Base" };

/** Two ISO instants as `from → to UTC`, both boundaries printed so the reader can check the interval. */
export function formatUtcWindow(from: string, to: string): string {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error("x402 share: the window is not a pair of timestamps");
  const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
  return `${stamp(start)} → ${stamp(end)} UTC`;
}

/** The read date, to the second, so a stale read is visible beside the number. */
export function formatReadDate(generatedAt: string): string {
  const at = Date.parse(generatedAt);
  if (!Number.isFinite(at)) throw new Error("x402 share: no read date — the figure must say when the artefact was read");
  return `${new Date(at).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/** The four facts that must sit beside the number: window, source clause, read date and the floor label. */
export interface ShareProvenance {
  /** `from → to UTC`. */
  window: string;
  /** One clause: asset, chain, read method, covered payees. */
  method: string;
  readDate: string;
  /** `FLOOR_LABEL` — rendered as a word, never a footnote symbol. */
  floor: string;
}

/**
 * **The published block's provenance, derived from the committed artefact (#974).**
 *
 * The share is a measurement, so it cannot render without the window it was measured over, the
 * method that produced it, the date it was read, and the statement that the partial map makes it
 * a **floor**. Each is read here — never typed into the page — and a missing one throws, so the
 * number cannot ship bare.
 */
export function shareProvenance(
  share: Pick<X402ShareMeasurement, "asset" | "method" | "coverage" | "generatedAt" | "windows">,
  window: X402ShareWindow | undefined = share.windows[0],
): ShareProvenance {
  if (!window) throw new Error("x402 share: no window to publish beside the number");
  const method = share.method ?? "";
  if (!/eth_getLogs/.test(method)) throw new Error("x402 share: the method does not name eth_getLogs");
  const network = NETWORK_NAMES[share.asset?.network ?? ""];
  if (!network) throw new Error(`x402 share: the asset network "${share.asset?.network ?? "missing"}" is not a named chain`);
  if (!share.asset?.symbol) throw new Error("x402 share: the asset has no symbol");
  if (!(share.coverage?.knownPayees > 0)) throw new Error("x402 share: the coverage names no known payees");
  if (share.coverage.floor !== true) throw new Error("x402 share: the coverage is not stated as a floor, so the floor label cannot be dropped");
  return {
    window: formatUtcWindow(window.from, window.to),
    method: `${share.asset.symbol} on ${network} · eth_getLogs · ${formatCount(share.coverage.knownPayees)} known payees`,
    readDate: formatReadDate(share.generatedAt),
    floor: FLOOR_LABEL,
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
    if (!(window.transfers1h > 0)) throw new Error(`x402 share: window ${window.id} holds no transfer`);
    if (window.known.count + window.other.count !== window.total.count) throw new Error(`x402 share: window ${window.id} counts do not add up`);
    if (window.known.count + window.other.count !== window.transfers1h) throw new Error(`x402 share: window ${window.id} transfers do not add up`);
    const concentration = window.concentration;
    if (!concentration || typeof concentration !== "object") {
      throw new Error(`x402 share: window ${window.id} publishes no top-seller concentration`);
    }
    const top = concentration.topSeller;
    if (window.known.count > 0 && !top) {
      throw new Error(`x402 share: window ${window.id} has known transfers but no top seller`);
    }
    if (top) {
      if (!(top.count > 0) || top.count > window.known.count) throw new Error(`x402 share: window ${window.id} top-seller count is not on the x402 side`);
      if (top.atomic !== BigInt(top.atomic).toString()) throw new Error(`x402 share: window ${window.id} top-seller atomic is not an integer string`);
      const countShare = window.known.count > 0 ? top.count / window.known.count : 0;
      const valueShare = window.known.usd > 0 ? top.usd / window.known.usd : 0;
      if (Math.abs(concentration.topSellerShareByCount - countShare) > 1e-12) {
        throw new Error(`x402 share: window ${window.id} top-seller count share does not re-derive`);
      }
      if (Math.abs(concentration.topSellerShareByValue - valueShare) > 1e-12) {
        throw new Error(`x402 share: window ${window.id} top-seller value share does not re-derive`);
      }
      if (top.count + concentration.excludingTopSellerCount !== window.known.count) {
        throw new Error(`x402 share: window ${window.id} top-seller exclusion count does not add up`);
      }
      const exclShare = window.transfers1h > 0 ? concentration.excludingTopSellerCount / window.transfers1h : 0;
      if (Math.abs(concentration.excludingTopSellerShareByCount - exclShare) > 1e-12) {
        throw new Error(`x402 share: window ${window.id} top-seller exclusion count share does not re-derive`);
      }
    } else if (window.known.count === 0 && concentration.topSellerShareByCount !== 0) {
      throw new Error(`x402 share: window ${window.id} has no top seller but a non-zero concentration`);
    }
    const bands = Array.isArray(window.sizeBands) ? window.sizeBands : null;
    if (!bands || bands.length !== SIZE_BANDS.length) {
      throw new Error(`x402 share: window ${window.id} does not carry the ${SIZE_BANDS.length} transfer-size bands`);
    }
    let bandTransfers = 0;
    let bandKnown = 0;
    for (const [index, band] of bands.entries()) {
      const expected = SIZE_BANDS[index]!;
      if (band.id !== expected.id) throw new Error(`x402 share: window ${window.id} band ${index + 1} is ${band.id}, expected ${expected.id}`);
      if (!Number.isInteger(band.transfers) || band.transfers < 0 || !Number.isInteger(band.knownCount) || band.knownCount < 0) {
        throw new Error(`x402 share: window ${window.id} band ${band.id} has no whole transfer counts`);
      }
      if (band.knownCount > band.transfers) throw new Error(`x402 share: window ${window.id} band ${band.id} has more known transfers than transfers`);
      if (band.transfers > 0 && Math.abs(band.knownShareOfBand - band.knownCount / band.transfers) > 1e-12) {
        throw new Error(`x402 share: window ${window.id} band ${band.id} share does not re-derive`);
      }
      if (!Number.isFinite(band.usd) || !Number.isFinite(band.knownUsd) || band.knownUsd > band.usd) {
        throw new Error(`x402 share: window ${window.id} band ${band.id} has an invalid value`);
      }
      bandTransfers += band.transfers;
      bandKnown += band.knownCount;
    }
    if (bandTransfers !== window.transfers1h) throw new Error(`x402 share: window ${window.id} size bands do not add up to its transfers`);
    if (bandKnown !== window.known.count) throw new Error(`x402 share: window ${window.id} size bands do not add up to its known side`);
  }
  if (!(share.coverage.knownPayees > 0)) throw new Error("x402 share: no known payees named");
  return share;
}
