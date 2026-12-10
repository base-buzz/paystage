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
import { formatPrice, formatRecordedPrice } from "@/lib/price-label";

export type PathState = "live" | "stale-path" | "dead-host" | "unprobed";

/** #783: why a host has no challenge price, or null when a 402 was read. */
export type ChallengeState = "priced" | "unreadable" | "no-listed-path" | "unprobed";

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
  /** The figure the page renders: the 402 amount, dated by the same fetch (#783). */
  challengePriceMicroUsd: number | null;
  challengePriceUsd: number | null;
  challengePriceText: string | null;
  challengeSource: string | null;
  challengeReadOn: string | null;
  pageVerdict: string;
  /** True only when the page's figure and the 402 differ; the page renders this beside the price. */
  disagreement: boolean;
  disagreementText: string | null;
  storedCheapestUsdMicroUsd: number | null;
}

export interface ProviderPathRecord {
  host: string;
  name: string | null;
  page: string;
  /** A resource path read from `page`, and the URL a reader can call. */
  path: string | null;
  pathUrl: string | null;
  /** The date `page` was read for the path list. */
  pathReadOn: string | null;
  /** What the recorded probe measured: answered / not-answered / unchecked. */
  answerState: "answered" | "not-answered" | "unchecked";
  /** The date a listed path answered, or null when none did. */
  answeredOn: string | null;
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
  /** Whether this host's price came from a readable 402, or the finding that it did not (#783). */
  challengeState: ChallengeState;
  challengeNote: string | null;
  pricedPathCount: number;
  disagreementCount: number;
  paths: ProviderPathRow[];
  counts: { listed: number; probed: number; answered: number; stalePath: number; deadHost: number; unprobed: number; priced: number; disagreements: number };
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
    pathAnswered: number;
    pathStale: number;
    pathDead: number;
    pathUnprobed: number;
    pricedPaths: number;
    providersWithChallenge: number;
    providersWithoutReadableChallenge: number;
    pageAidDisagreements: number;
    challengeFromBody: number;
    challengeFromHeader: number;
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
  const readOn = PROVIDER_PATHS.sampledOn ?? "an unrecorded date";
  return (
    `A separate capture read each sampled provider's own page URL for its path list on ${readOn}: ${p.providersSampled} pages ` +
    `sampled, ${p.pagesResolved} answered, ${p.pathsRead} paths listed. Every record keeps the first listed path and that ` +
    `read date. ${p.pathsProbed} of those paths were called to re-derive a price: ${p.challenges402} answered 402, and ` +
    `${p.matchedPage} of those matched the page's dollar figure while ${p.mismatchedPage} did not; ${p.noChallenge} gave ` +
    `no challenge. What the probes measured is stated, not a flag: ${p.pathAnswered} paths answered, ${p.pathStale} ` +
    `returned 404 while the host answered, and ${p.pathDead} answered nothing — the listed path, never the root returning 200, is the evidence. ` +
    `The stored cheapest price matched a 402 at a listed path for ${p.storedCheapestMatched} of ${p.providersSampled} ` +
    `providers and differed for ${p.storedCheapestMismatched}; ${p.storedCheapestNoChallenge} answered no 402 at the ` +
    `probed paths.`
  );
}


/**
 * #777: the guard behind a provider record. A record is publishable only when it carries a resource
 * path read from its page URL, the date that page was read, and an answer state derived from a probe
 * — or `unchecked` when there is no date. Returns every reason, so a test names the missing field.
 */
export function providerRecordProblems(record: ProviderPathRecord): string[] {
  const problems: string[] = [];
  const date = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (record.paths.length > 0) {
    if (typeof record.path !== "string" || record.path === "") problems.push(`${record.host}: no resource path from the page URL`);
    if (typeof record.pathUrl !== "string" || !/^https:\/\//.test(record.pathUrl)) problems.push(`${record.host}: no resource URL from the page URL`);
  } else if (!record.pageError) {
    problems.push(`${record.host}: no listed path and no recorded page failure`);
  }
  if (!date(record.pathReadOn)) problems.push(`${record.host}: no read date beside the resource path`);
  if (!["answered", "not-answered", "unchecked"].includes(record.answerState)) {
    problems.push(`${record.host}: answerState is "${record.answerState}", expected answered / not-answered / unchecked`);
  }
  if (record.answerState === "answered" && !date(record.answeredOn)) problems.push(`${record.host}: answered with no answeredOn date`);
  return problems;
}

/** Every provider record in the committed capture, checked for the #777 fields. */
export function allProviderRecordProblems(providers: readonly ProviderPathRecord[] = PROVIDER_PATHS.providers): string[] {
  return providers.flatMap(providerRecordProblems);
}

/** Rows whose stored cheapest price differs from the cheapest 402 observed, so a reader can inspect the gap. */
export function storedPriceMismatches(): ProviderPathRecord[] {
  return PROVIDER_PATHS.providers.filter((provider) => provider.storedCheapestVerdict === "mismatch");
}

export interface ChallengePriceRow {
  host: string;
  method: string;
  url: string;
  path: string;
  /** The figure: decoded from the 402, never from the page. */
  challengePriceText: string;
  /** The recorded network list for the path, as the capture wrote it (`Base`, `Polygon, Base`, …). */
  networks: string | null;
  /** The aid: what the provider's page says beside it. */
  pagePriceText: string | null;
  readOn: string;
  source: string | null;
  state: PathState;
  disagree: boolean;
  disagreementText: string | null;
}

/**
 * Every listed path whose price was decoded from its own 402 (#783).
 *
 * The returned `challengePriceText` is the only figure the page may present as the price; `pagePriceText`
 * travels beside it as an aid. A row is included only when the challenge amount is an integer — a path
 * with no readable challenge is absent here and appears in `hostsWithoutChallenge` with its cause.
 */
export function challengePriceRows(): ChallengePriceRow[] {
  return PROVIDER_PATHS.providers.flatMap((provider) =>
    provider.paths
      .filter((path) => path.challengePriceText !== null && path.challengePriceMicroUsd !== null)
      .map((path) => ({
        host: provider.host,
        method: path.method,
        url: path.url,
        path: path.path,
        challengePriceText: path.challengePriceText as string,
        networks: path.networks,
        pagePriceText: path.pagePriceText,
        readOn: path.challengeReadOn ?? "",
        source: path.challengeSource,
        state: path.state,
        disagree: path.disagreement,
        disagreementText: path.disagreementText,
      })),
  );
}

/**
 * The chain scope a recorded `networks` string describes (#944). A dollar quote carries no asset in
 * the capture, so the label is `USD quote`; the chain is the one the row recorded, a count when the
 * path advertised several, and an explicit aggregate when the capture recorded none.
 */
function quoteLabels(networks: string | null): { asset: string; chain: string } | { aggregate: string } {
  const chains = (networks ?? "")
    .split(",")
    .map((chain) => chain.trim())
    .filter(Boolean);
  if (chains.length === 1) return { asset: "USD quote", chain: chains[0] };
  if (chains.length > 1) return { asset: "USD quote", chain: `${chains.length} chains` };
  return { aggregate: "quoted price, chain not recorded" };
}

/** The 402 figure with its chain scope first — the only form the page may render as the price (#944). */
export function challengePriceLabel(row: ChallengePriceRow): string {
  return formatRecordedPrice(row.challengePriceText, quoteLabels(row.networks));
}

/** The page's figure as an aid, chain-first like the 402 figure it sits beside (#944). */
export function pagePriceLabel(row: ChallengePriceRow): string | null {
  return row.pagePriceText === null ? null : formatRecordedPrice(row.pagePriceText, quoteLabels(row.networks));
}

/**
 * The disagreement sentence with the chain scope before its first dollar figure (#944). The digits
 * are the recorded digits; the label is the scoped quote the two figures are being compared as.
 */
export function disagreementLabel(row: ChallengePriceRow): string {
  const labels = quoteLabels(row.networks);
  const prefix = "asset" in labels ? `${labels.asset} on ${labels.chain}` : `aggregate: ${labels.aggregate}`;
  return `${prefix} · ${row.disagreementText ?? "page and 402 disagree"}`;
}

/** Paths where the page's figure differs from the 402 — each is flagged, never smoothed. */
export function disagreementRows(): ChallengePriceRow[] {
  return challengePriceRows().filter((row) => row.disagree);
}

/** Hosts with no challenge price, each with the finding that explains it (#783). */
export function hostsWithoutChallenge(): ProviderPathRecord[] {
  return PROVIDER_PATHS.providers.filter((provider) => provider.challengeState !== "priced");
}

/** One sentence naming the challenge-derived population, dated, with its disagreement count. */
export function challengePriceSentence(): string {
  const p = PROVIDER_PATHS.population;
  return (
    `The price index is now built from the 402 itself: ${p.pricedPaths} listed paths on ${p.providersWithChallenge} hosts carry an amount ` +
    `decoded from the challenge (${p.challengeFromBody} from the response body, ${p.challengeFromHeader} from the PAYMENT-REQUIRED header), ` +
    `each dated with the fetch that read it on ${PROVIDER_PATHS.sampledOn}. ${p.pageAidDisagreements} of those paths disagree with the ` +
    `provider page's figure and are flagged beside the price; ${p.providersWithoutReadableChallenge} hosts answered no readable 402 and ` +
    `are named with their status rather than priced at zero.`
  );
}
