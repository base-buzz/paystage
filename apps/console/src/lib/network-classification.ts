/**
 * Backlog #941 — mainnet/testnet classification for the supply catalogue.
 *
 * The committed capture (`/work/ops/docs/state/supply/2026-12-05.json`) records a `network` string on every accept
 * row. Some are CAIP-2 identifiers, some are bare labels. A published catalogue total that counts all of them is a
 * mixed total: Base mainnet and Wanchain Testnet in one number, with no way for a reader to tell.
 *
 * The rule in `networks.json` is the fix: every string is classified against a cited source keyed by chain id, never
 * by the string's spelling; a string the sources cannot classify is `unclassified` and is reported as its own bucket.
 * This module only does the arithmetic and the disclosure wording, so the page and the test cannot disagree about what
 * "excluded" means.
 *
 * Pure: no clock, no network, no React.
 */
import classificationData from "@/lib/networks.json";

export type NetworkVerdict = "mainnet" | "testnet" | "unclassified";

export interface NetworkClassification {
  /** The chain id this string denotes, when a source maps it to one. */
  caip2: string;
  verdict: NetworkVerdict;
  name: string;
  /** The page the verdict was read from. */
  source: string;
  /** The sentence/field that carries the verdict. */
  evidence: string;
  /** The date the source was read (YYYY-MM-DD). */
  readOn: string;
}

const NETWORKS = classificationData.networks as Record<string, NetworkClassification>;

/** Every network string the committed capture contains, and the classifier's answer for each. */
export const NETWORK_CLASSIFICATIONS: Readonly<Record<string, NetworkClassification>> = NETWORKS;

export function classifyNetwork(network: string): NetworkClassification | null {
  return NETWORKS[network] ?? null;
}

/**
 * A missing classification is a **failure**, not an `unclassified` row. `unclassified` is a verdict a source could not
 * settle; absence means nobody looked, and a new network must not slip into a total just because it arrived after the
 * file was written. The census derivation calls this too, so the generator and the test share one gate.
 */
export function assertAllClassified(networks: readonly string[]): void {
  const missing = [...new Set(networks)].filter((network) => !(network in NETWORKS)).sort();
  if (missing.length > 0) {
    throw new Error(
      `network classification is missing ${missing.length} network(s) from the capture: ${missing.join(", ")} — add each to apps/console/src/lib/networks.json with its cited source`,
    );
  }
}

export interface NetworkCount {
  network: string;
  accepts: number;
}

export interface ListingTotals {
  /** Every accept row read, including the excluded ones. */
  all: number;
  /** The published figure: accepts whose network is classified mainnet. */
  mainnet: number;
  /** Excluded testnet accepts. */
  testnet: number;
  /** Excluded accepts whose network no cited source could settle. */
  unclassified: number;
}

/** Count a network breakdown into the three buckets, throwing on any string the classification file does not name. */
export function splitListingTotals(rows: readonly NetworkCount[]): ListingTotals {
  assertAllClassified(rows.map((row) => row.network));
  const totals: ListingTotals = { all: 0, mainnet: 0, testnet: 0, unclassified: 0 };
  for (const row of rows) {
    const verdict = NETWORKS[row.network].verdict;
    totals.all += row.accepts;
    totals[verdict] += row.accepts;
  }
  if (totals.mainnet + totals.testnet + totals.unclassified !== totals.all) {
    throw new Error("listing totals do not add up to the rows read — refusing to publish a partial total");
  }
  return totals;
}

/** The half of a total that is not mainnet, stated as a count, never folded into the mainnet figure. */
export function excludedSentence(totals: ListingTotals): string {
  return `${totals.testnet.toLocaleString("en-US")} testnet excluded · ${totals.unclassified.toLocaleString("en-US")} unclassified excluded`;
}

/** The one sentence every published catalogue total must carry: the mainnet figure, then what it excluded. */
export function mainnetOnlySentence(totals: ListingTotals, unit = "accepts"): string {
  if (totals.mainnet + totals.testnet + totals.unclassified !== totals.all) {
    throw new Error("refusing to publish a total whose parts do not add up to the rows read");
  }
  return `${totals.mainnet.toLocaleString("en-US")} mainnet ${unit} · ${excludedSentence(totals)}`;
}

export type TotalBasis = "mainnet-only" | "all-networks-not-separable";

/**
 * A value a page is about to publish. A mainnet-only total must state the excluded testnet and unclassified counts;
 * an all-networks total that the capture cannot split must say so in its own note. A total that does neither is the
 * defect this row exists to stop.
 */
export interface PublishedTotal {
  id: string;
  label: string;
  value: number | null;
  basis: TotalBasis;
  totals?: ListingTotals;
  note: string;
}

/** Throws when a total would be published without its exclusion disclosure. */
export function assertTotalDisclosure(total: PublishedTotal): void {
  if (total.basis === "mainnet-only") {
    if (total.totals === undefined) {
      throw new Error(`${total.id}: a mainnet-only total must carry the excluded counts`);
    }
    if (total.totals.testnet + total.totals.unclassified > 0) {
      const sentence = excludedSentence(total.totals);
      if (!total.note.includes(sentence)) {
        throw new Error(`${total.id}: note does not state "${sentence}"`);
      }
    }
    return;
  }
  if (!/not separable|cannot be separated|no per-network split/i.test(total.note)) {
    throw new Error(`${total.id}: an all-networks total must say that its networks cannot be separated`);
  }
}
