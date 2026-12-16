/**
 * The dataset kind a seller marks on mint402, and the one measured pair behind the history default.
 *
 * **History is not a market-priced SKU.** R370 (2026-12-14) looked for a history endpoint across the 96 verified
 * priced resources in `https://402board.com/directory.json`: 0 of 96 sold a historical view. One seller publishes a
 * machine-readable catalogue and splits a subject into current and history:
 *
 *   `api.kadec0.xyz` (`https://api.kadec0.xyz/`, read 2026-12-14)
 *     /v1/exchange-rate  $0.02  "Latest central-bank reference exchange rate + inverse. params: from, to"
 *     /v1/forex-history  $0.05  "Daily FX reference-rate series with average/min/max/change. params: from, to, start_date"
 *
 * That matched pair is 2.5×. It is **one seller, one subject, one day**, so the listing text names the pair and says
 * "not a market rate" rather than implying a coefficient the market agreed on. The same seller's group median was
 * 1.5× (4 history-only routes vs 5 current-only), and three routes bundling "now + daily history" charged the current
 * price — direction consistent, magnitude unproven.
 */

export type MintKind = "current" | "history";

export const MINT_KINDS: readonly MintKind[] = ["current", "history"];

export function isMintKind(value: unknown): value is MintKind {
  return value === "current" || value === "history";
}

/** Absent kind defaults to `current`; any supplied value other than the two kinds is refused. */
export function parseMintKind(value: unknown): { ok: true; kind: MintKind } | { ok: false; detail: string } {
  if (value === undefined || value === null) return { ok: true, kind: "current" };
  if (isMintKind(value)) return { ok: true, kind: value };
  return { ok: false, detail: `data kind must be "current" or "history", got ${JSON.stringify(value)}` };
}

/** The measured matched-pair multiple. Not a market rate; see HISTORY_PAIR for the one observation behind it. */
export const HISTORY_MULTIPLE = 2.5;

export const HISTORY_PAIR = {
  seller: "api.kadec0.xyz",
  catalogue: "https://api.kadec0.xyz/",
  directory: "https://402board.com/directory.json",
  current: {
    path: "/v1/exchange-rate",
    priceUsd: 0.02,
    description: "Latest central-bank reference exchange rate + inverse",
  },
  history: {
    path: "/v1/forex-history",
    priceUsd: 0.05,
    description: "Daily FX reference-rate series with average/min/max/change",
  },
  matchedMultiple: 2.5,
  groupMedianMultiple: 1.5,
  bundledRoutesChargeCurrentPrice: 3,
  verifiedDirectoryResources: 96,
  verifiedDirectoryHistoryResources: 0,
  readOn: "2026-12-14",
} as const;

export interface HistoryBasisOptions {
  /** The comparable current-value band, e.g. `$0.003–$0.02`. */
  currentBandText?: string;
  /** The advertised-price sample the current median came from. */
  baseSample?: number;
  /** The advertised-price capture date. */
  baseReadOn?: string;
}

/**
 * The sentence that must travel with every history price and listing. It names the seller, both routes, both
 * dollar prices and the date, and says plainly that the multiple is not a market rate.
 */
export function historyBasis(options: HistoryBasisOptions = {}): string {
  const { seller, current, history, readOn } = HISTORY_PAIR;
  const base =
    options.baseSample !== undefined && options.baseReadOn
      ? ` The current value it multiplies is the median of ${options.baseSample} Base USDC advertised prices read ${options.baseReadOn}.`
      : "";
  const band = options.currentBandText ? ` (comparable current-value band ${options.currentBandText} per call)` : "";
  return (
    `History series — defaults to ${HISTORY_MULTIPLE}× the comparable current-value price${band}. ` +
    `The multiple comes from one measured pair, not a market rate: ${seller} priced ` +
    `${history.path} at $${history.priceUsd.toFixed(2)} against ${current.path} at ` +
    `$${current.priceUsd.toFixed(2)} on ${readOn} (one seller, one subject, one day; ` +
    `${HISTORY_PAIR.verifiedDirectoryHistoryResources} of ${HISTORY_PAIR.verifiedDirectoryResources} ` +
    `verified priced x402 resources sold a historical view that day).` +
    base
  );
}
