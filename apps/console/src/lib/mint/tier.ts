/**
 * Size tiers for a minted dataset (#1279).
 *
 * The preview mint is unchanged: a source up to 256 KB is inspected, the paid reply returns at most 64 KB from the
 * start, and the price is the advertised-price median (`mintPrice`). A dataset mint is the larger product: the source
 * is snapshotted at mint (up to the storage cap), a paid call can read it in 64 KB slices with `?offset=` or
 * `?range=`, and the seller sets the price for the snapshot.
 *
 * The tier bounds and prices below are **not** derived from the market median. The advertised median is the price of
 * a single call; a full dataset is a different resource. The suggested prices come from the operator's size-tier
 * proposal ($0.05 / $0.25 / $1 for ≤1 MB / ≤10 MB / ≤100 MB), and the seller may override them at mint. The storage
 * cap is the smallest honest claim we can make today: a snapshot is stored in Supabase and read through the Worker,
 * so the largest tier is 10 MB (10,485,760 bytes) and a larger source is refused with that number named.
 */
import {
  HOSTED_PRICE_MAX_MICROS,
  HOSTED_PRICE_MIN_MICROS,
  formatPriceMicros,
  parsePriceMicros,
} from "@/lib/hosted-endpoints";

/** The inspection cap of a preview mint. Kept in step with `INSPECT_MAX_BYTES` in inspect.ts. */
export const PREVIEW_MAX_BYTES = 256 * 1024;

/** The reply cap of one preview paid call. Kept in step with `MAX_UPSTREAM` in hosted-handlers.ts. */
export const PREVIEW_REPLY_MAX_BYTES = 64 * 1024;

/** The largest snapshot the mint storage holds. Refused above this, with the number named. */
export const DATASET_MAX_BYTES = 10 * 1024 * 1024;
export const DATASET_MAX_LABEL = "10 MB (10,485,760 bytes)";

/**
 * The arithmetic behind every $/MB on this page is our own: a per-call price divided by the tier's maximum bytes.
 * R396 (2026-12-15) found no x402 seller quoting a price per MB, so the copy says which number is derived and
 * never calls it a market rate.
 */
export const DERIVED_RATE_NOTE =
  "Derived from the per-call price and the tier's maximum bytes; no x402 seller we measured quotes a price per MB.";

export const BYTES_PER_MB = 1024 * 1024;

export interface PayloadTier {
  id: "preview" | DatasetTierId;
  label: string;
  maxBytes: number;
}

/** The preview paid reply is a size class too: one call returns at most 64 KB. */
export const PREVIEW_TIER: PayloadTier = {
  id: "preview",
  label: "up to 64 KB",
  maxBytes: PREVIEW_REPLY_MAX_BYTES,
};

export type DatasetTierId = "tier-1mb" | "tier-10mb";

export interface DatasetTier {
  id: DatasetTierId;
  /** The size bound a person reads, e.g. `up to 10 MB`. */
  label: string;
  maxBytes: number;
  /** Suggested seller price in micro-USDC; the seller may set another valid price at mint. */
  suggestedPriceMicroUsd: number;
}

export const DATASET_TIERS: readonly DatasetTier[] = [
  { id: "tier-1mb", label: "up to 1 MB", maxBytes: 1 * 1024 * 1024, suggestedPriceMicroUsd: 50_000 },
  { id: "tier-10mb", label: "up to 10 MB", maxBytes: 10 * 1024 * 1024, suggestedPriceMicroUsd: 250_000 },
];

export type DatasetTierLookup =
  | { ok: true; tier: DatasetTier }
  | { ok: false; reason: "empty" | "too_large"; detail: string };

/**
 * Pick the smallest dataset tier whose bound holds `bytes`. A source over the storage cap is refused, never clamped
 * into the largest tier — a mint that cannot store the snapshot must not register an endpoint that promises it.
 */
export function datasetTierForBytes(bytes: number): DatasetTierLookup {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    return { ok: false, reason: "empty", detail: "the snapshot is empty; there is no dataset to mint" };
  }
  if (bytes > DATASET_MAX_BYTES) {
    return {
      ok: false,
      reason: "too_large",
      detail: `the snapshot is ${bytes.toLocaleString("en-US")} bytes; the largest dataset tier holds ${DATASET_MAX_LABEL} and a larger source is refused`,
    };
  }
  const tier = DATASET_TIERS.find((candidate) => bytes <= candidate.maxBytes);
  if (!tier) {
    return {
      ok: false,
      reason: "too_large",
      detail: `the snapshot is ${bytes.toLocaleString("en-US")} bytes; the largest dataset tier holds ${DATASET_MAX_LABEL}`,
    };
  }
  return { ok: true, tier };
}

/**
 * A derived $/MB: the per-call price in micro-USDC divided by how many MB the tier holds at its maximum.
 *
 * The arithmetic is exact integer nano-dollars per MB (rounded once), never a float dollar string, and trailing zeros
 * are trimmed. The figure is a derivation for comparison, not a quoted market price.
 */
export function derivedPerMbNanoUsd(priceMicroUsd: number, maxBytes: number): bigint {
  if (!Number.isSafeInteger(priceMicroUsd) || priceMicroUsd <= 0) {
    throw new Error("derived $/MB needs a positive integer price in micro-USDC");
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("derived $/MB needs a positive tier maximum in bytes");
  }
  const numerator = BigInt(priceMicroUsd) * BigInt(BYTES_PER_MB) * 1000n;
  const denominator = BigInt(maxBytes);
  return (numerator + denominator / 2n) / denominator;
}

/** `$0.025/MB` — the derived rate, never rounded into a market claim. */
export function derivedPerMbText(priceMicroUsd: number, maxBytes: number): string {
  const nano = derivedPerMbNanoUsd(priceMicroUsd, maxBytes);
  const whole = nano / 1_000_000_000n;
  const fraction = (nano % 1_000_000_000n).toString().padStart(9, "0").replace(/0+$/, "");
  return `$${whole}${fraction ? `.${fraction}` : ""}/MB`;
}

/** `up to 10 MB — derived $0.025/MB at the tier maximum` — the sentence the receipt and mint page print. */
export function derivedRateSentence(
  priceMicroUsd: number,
  tier: { label: string; maxBytes: number },
): string {
  return `${tier.label} — derived ${derivedPerMbText(priceMicroUsd, tier.maxBytes)} at the tier maximum`;
}

/**
 * Which size tier a receipt row belongs to. Dataset mints carry the tier label in `price_basis`; a preview mint has
 * no dataset tier and uses the preview reply's 64 KB size class. A row whose bytes fit no dataset tier gets null
 * rather than a guessed rate.
 */
export function payloadTierForRow(row: { bytes: number; price_basis?: string | null }): PayloadTier | null {
  if (/dataset tier/i.test(row.price_basis ?? "")) {
    const lookup = datasetTierForBytes(row.bytes);
    return lookup.ok ? { id: lookup.tier.id, label: lookup.tier.label, maxBytes: lookup.tier.maxBytes } : null;
  }
  return PREVIEW_TIER;
}

export type DatasetPriceInput = {
  /** A dollar amount typed by the seller, e.g. `0.05` or `$1.25`. */
  price?: unknown;
  /** The same price in micro-USDC (an integer), when a caller uses the schema's unit directly. */
  priceMicroUsd?: unknown;
};

export type DatasetPriceResolution =
  | { ok: true; priceMicroUsd: number; sellerSet: boolean }
  | { ok: false; detail: string };

/**
 * Resolve the seller's price for a dataset mint. A supplied price is validated in micro-USDC; an absent one falls
 * back to the tier's suggested price. The returned `sellerSet` flag lets the basis sentence say which one it was.
 */
export function resolveDatasetPrice(input: DatasetPriceInput, tier: DatasetTier): DatasetPriceResolution {
  const hasMicros = input.priceMicroUsd !== undefined && input.priceMicroUsd !== null && input.priceMicroUsd !== "";
  const hasDollars = input.price !== undefined && input.price !== null && input.price !== "";

  if (hasMicros) {
    const raw = input.priceMicroUsd;
    const value =
      typeof raw === "number"
        ? raw
        : typeof raw === "string" && /^\d+$/.test(raw.trim())
          ? Number(raw.trim())
          : NaN;
    if (!Number.isSafeInteger(value) || value < HOSTED_PRICE_MIN_MICROS || value > HOSTED_PRICE_MAX_MICROS) {
      return {
        ok: false,
        detail: `priceMicroUsd must be an integer between ${HOSTED_PRICE_MIN_MICROS} and ${HOSTED_PRICE_MAX_MICROS}`,
      };
    }
    return { ok: true, priceMicroUsd: value, sellerSet: true };
  }

  if (hasDollars) {
    const raw = input.price;
    const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
    const parsed = parsePriceMicros(text);
    if (parsed === null) {
      return {
        ok: false,
        detail: "price must be a dollar amount between $0.000001 and $10,000 with at most 6 decimal places",
      };
    }
    return { ok: true, priceMicroUsd: parsed, sellerSet: true };
  }

  return { ok: true, priceMicroUsd: tier.suggestedPriceMicroUsd, sellerSet: false };
}

/**
 * Count the rows a snapshot contains, when the bytes are structured enough to count them honestly. Returns `null`
 * rather than a guess: binary and HTML documents have no row count, and a JSON object is not a row list.
 */
export function countSnapshotRows(
  bytes: Uint8Array,
  contentType: string | null,
  bodyKind: "html" | "json" | "text" | "binary",
): number | null {
  if (bodyKind === "binary" || bodyKind === "html" || bytes.byteLength === 0) return null;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (bodyKind === "json") {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.length;
      return null;
    } catch {
      // Fall through to newline-delimited JSON / text.
    }
  }
  const type = (contentType ?? "").toLowerCase();
  if (type.includes("ndjson") || type.includes("jsonl")) {
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return lines.length || null;
  }
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return null;
  // A CSV/TSV header is not a data row.
  if (type.includes("csv") || type.includes("tab-separated")) {
    return Math.max(0, lines.length - 1);
  }
  return lines.length;
}

export interface DatasetBasisInput {
  tier: DatasetTier;
  bytes: number;
  rows: number | null;
  priceMicroUsd: number;
  sellerSet: boolean;
}

/**
 * The sentence that travels with a full-tier price onto the receipt and the listing. It states the snapshot's size
 * and row count and who set the price, and says plainly that the price is not derived from the advertised median.
 */
export function datasetBasis(input: DatasetBasisInput): string {
  const sizeText = `${input.bytes.toLocaleString("en-US")} bytes`;
  const rowsText =
    input.rows === null
      ? "row count not readable from this document"
      : `${input.rows.toLocaleString("en-US")} ${input.rows === 1 ? "row" : "rows"}`;
  const who = input.sellerSet ? "Seller-set price" : "Tier price";
  const choice = input.sellerSet
    ? "The seller set this price for the snapshot's size"
    : "The seller may override this suggested price for the snapshot's size";
  return (
    `${who} ${formatPriceMicros(input.priceMicroUsd)} for the ${input.tier.label} dataset tier: ` +
    `the snapshot stored at mint is ${sizeText}; ${rowsText}. ` +
    `${choice}; it is not derived from the advertised-price median ` +
    `(the preview mint stays at that median).`
  );
}

export interface DatasetQuote {
  mode: "dataset";
  tier: DatasetTier;
  bytes: number;
  rows: number | null;
  suggestedPriceMicroUsd: number;
  suggestedPriceText: string;
  maxBytes: number;
  maxBytesLabel: string;
  basis: string;
}

export type DatasetQuoteResult =
  | { ok: true; quote: DatasetQuote }
  | { ok: false; reason: "empty" | "too_large"; detail: string };

/** What `/api/mint/inspect` returns for a dataset-mode inspection. */
export function datasetQuoteFor(input: { bytes: number; rows: number | null }): DatasetQuoteResult {
  const lookup = datasetTierForBytes(input.bytes);
  if (!lookup.ok) return lookup;
  const suggested = lookup.tier.suggestedPriceMicroUsd;
  return {
    ok: true,
    quote: {
      mode: "dataset",
      tier: lookup.tier,
      bytes: input.bytes,
      rows: input.rows,
      suggestedPriceMicroUsd: suggested,
      suggestedPriceText: formatPriceMicros(suggested),
      maxBytes: DATASET_MAX_BYTES,
      maxBytesLabel: DATASET_MAX_LABEL,
      basis: datasetBasis({
        tier: lookup.tier,
        bytes: input.bytes,
        rows: input.rows,
        priceMicroUsd: suggested,
        sellerSet: false,
      }),
    },
  };
}

export type MintMode = "preview" | "dataset";

/** Absent mode is the preview mint (the existing behaviour); only preview and dataset are accepted. */
export function parseMintMode(value: unknown): { ok: true; mode: MintMode } | { ok: false; detail: string } {
  if (value === undefined || value === null || value === "") return { ok: true, mode: "preview" };
  if (value === "preview" || value === "dataset") return { ok: true, mode: value };
  return { ok: false, detail: `mode must be "preview" or "dataset", got ${JSON.stringify(value)}` };
}
