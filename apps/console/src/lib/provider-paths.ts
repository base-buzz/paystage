/**
 * The provider's path list and its path-derived liveness (#778 / R127).
 *
 * The observatory publishes a provider's endpoints as a **count**. Every provider row already carries a
 * `page` URL, and that page lists the paths themselves. This module reads the committed capture of those
 * pages — one record per sampled provider, with the full path list kept beside the old count — and exposes
 * the two facts the count could not provide:
 *
 *  - the **402 amount at a listed path**, kept beside the `cheapestUsd` the record already carried, so a
 *    disagreement is visible rather than averaged;
 *  - **liveness from the listed path answering**, never from the host root. The root is read only when a
 *    path 404s, to tell a stale path from a dead host.
 *
 * The capture is dated and the sample is stated. It is not a census: 30 provider pages out of the
 * thousands, chosen deterministically from the provider record, so the same command re-reads the same rows.
 */
import generated from "@/lib/provider-paths.generated.json";

export type PathState = "live" | "stale-path" | "dead-host" | "unprobed";

export interface ProviderPathRow {
  method: string;
  url: string;
  path: string;
  pagePriceUsd: number | null;
  pagePriceText: string | null;
  networks: string | null;
  probe?: { pathStatus: number | null; pathError: string | null; rootStatus: number | null; rootError: string | null; readOn: string };
  challenge?: { status: number; amountsMicroUsd: number[]; source: string | null };
  state: PathState;
  observedMicroUsd: number | null;
  pageVerdict: string;
  storedCheapestUsdMicroUsd: number | null;
}

export interface ProviderPathRecord {
  host: string;
  name: string | null;
  page: string;
  pageStatus: number | null;
  pageError: string | null;
  endpointCount: number | null;
  pathCount: number;
  countAgreesWithList: boolean;
  storedCheapestUsdMicroUsd: number | null;
  storedCheapestUsd: number | null;
  storedCheapestObservedMicroUsd: number | null;
  storedCheapestObservedUsd: number | null;
  storedCheapestVerdict: "matched" | "mismatch" | "no-challenge";
  live: boolean;
  liveEvidence: string;
  paths: ProviderPathRow[];
  counts: { listed: number; probed: number; live: number; stalePath: number; deadHost: number; unprobed: number };
  pageVerdicts: { matched: number; mismatched: number; noPagePrice: number; noChallenge: number; unprobed: number };
}

export interface ProviderPaths {
  schema: string;
  sampledOn: string;
  source: { name: string; pageUrl: string; providerRecord: string; note: string };
  population: {
    providersSampled: number;
    pagesResolved: number;
    pagesWithPaths: number;
    pathsRead: number;
    pathsProbed: number;
    pathLive: number;
    pathStale: number;
    pathDead: number;
    pathUnprobed: number;
    providersWithCountAgreeing: number;
    challenges402: number;
    matchedPage: number;
    mismatchedPage: number;
    noPagePrice: number;
    noChallenge: number;
    storedCheapestMatched: number;
    storedCheapestMismatched: number;
    storedCheapestNoChallenge: number;
  };
  providers: ProviderPathRecord[];
}

export const PROVIDER_PATHS = generated as unknown as ProviderPaths;

/**
 * The sentence the price page renders. Every number is read from the committed record, so the prose cannot
 * drift from the capture, and the liveness wording names the path probe rather than the root.
 */
export function providerPathsSentence(): string {
  const p = PROVIDER_PATHS.population;
  return (
    `A separate capture read each sampled provider's own page URL for its path list: ${p.providersSampled} pages ` +
    `sampled, ${p.pagesResolved} answered, ${p.pathsRead} paths listed. ${p.pathsProbed} of those paths were called ` +
    `to re-derive a price: ${p.challenges402} answered 402, and ${p.matchedPage} of those matched the page's dollar ` +
    `figure while ${p.mismatchedPage} did not; ${p.noChallenge} gave no challenge. Liveness here is the listed path ` +
    `answering (${p.pathLive} live, ${p.pathStale} stale path, ${p.pathDead} dead host), never the root returning 200. ` +
    `The stored cheapest price matched a 402 at a listed path for ${p.storedCheapestMatched} of ${p.providersSampled} ` +
    `providers and differed for ${p.storedCheapestMismatched}; ${p.storedCheapestNoChallenge} answered no 402 at the ` +
    `probed paths.`
  );
}

/** Rows whose stored cheapest price differs from the cheapest 402 observed, so a reader can inspect the gap. */
export function storedPriceMismatches(): ProviderPathRecord[] {
  return PROVIDER_PATHS.providers.filter((provider) => provider.storedCheapestVerdict === "mismatch");
}
