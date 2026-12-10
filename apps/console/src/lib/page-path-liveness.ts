/**
 * The page-path liveness record behind `/price-index` (#791).
 *
 * A page-derived price is only published when the path it belongs to answered. This module loads the
 * committed classification and exposes **live prices only**; the stale-path and dead-host rows stay in
 * `withheld`, with separate counts, because they are different faults:
 *
 *   - a stale path is a live host whose page outlived its route — the page can be fixed;
 *   - a dead host answers nothing — the directory is listing a seller that no longer exists.
 *
 * The page renders both counts and names the publisher behind the stale-path cluster rather than
 * averaging the two classes away. #777: the published label for a row whose path answered is
 * `answered`, never the internal `live` state id.
 */
import generated from "@/lib/page-path-liveness.generated.json";
import { formatPrice } from "@/lib/price-label";

export type PagePriceState = "live" | "stale-path" | "dead-host";

/**
 * #788/R131: the probe's own outcome is part of its evidence. Older rows predate these fields; a
 * row without them keeps the status-only rule, and a recorded failure can never read as live.
 */
export type FetchOutcome = "ok" | "fetch_failure" | "not_found" | "timeout";

export interface PagePriceProbe {
  pathStatus: number | null;
  pathError: string | null;
  pathBytes?: number;
  pathOutcome?: FetchOutcome;
  pathAttempts?: number;
  pathElapsedMs?: number;
  rootStatus: number | null;
  rootError: string | null;
  rootBytes?: number;
  rootOutcome?: FetchOutcome;
  rootAttempts?: number;
  rootElapsedMs?: number;
  readOn: string;
}

export interface PagePriceRow {
  host: string;
  url: string;
  method: string;
  priceUsd: number;
  priceText: string;
  state: PagePriceState;
  stateLabel: string;
  probe: PagePriceProbe;
}

export interface WithheldPagePrice extends PagePriceRow {
  reason: string;
}

export interface PublisherFinding {
  publisher: string;
  stalePathHosts: string[];
  stalePathCount: number;
  pageChallengeDisagreement:
    | { pageUsd: number; challengeUsd: number; hosts: number; source: string; note: string }
    | null;
}

export interface PagePriceSampleRow {
  index: number;
  host: string;
  page: string;
  method: string;
  url: string;
  pagePath: string;
  pagePriceUsd: number;
  pagePriceText: string;
  probe: PagePriceProbe;
  state: PagePriceState;
  stateLabel: string;
}

export interface PagePathLiveness {
  schema: string;
  source: {
    name: string;
    pagesUrl: string;
    snapshot: string;
    note: string;
    r133Published: { live: number; notFound: number; badRequest: number; other: number; stalePath: number; deadHost: number };
    correction: string;
  };
  sampledOn: string;
  population: { sampled: number; live: number; stalePath: number; deadHost: number };
  /** Rows whose path answered only. Every stale-path and dead-host row is in `withheld`, never here. */
  prices: PagePriceRow[];
  withheld: { stalePath: WithheldPagePrice[]; deadHost: WithheldPagePrice[] };
  operators: PublisherFinding[];
  rows: PagePriceSampleRow[];
}

export const PAGE_PATH_LIVENESS: PagePathLiveness = generated as unknown as PagePathLiveness;

/** A row is a usable price only when the path answered and the probe is dated. */
export function isLivePrice(row: PagePriceRow): boolean {
  return (
    row.state === "live" &&
    Number.isInteger(row.probe?.pathStatus) &&
    row.probe.pathStatus !== 404 &&
    row.probe?.pathOutcome !== "timeout" &&
    row.probe?.pathOutcome !== "fetch_failure" &&
    /^\d{4}-\d{2}-\d{2}$/.test(row.probe?.readOn ?? "")
  );
}

/** The pricing output: live rows only, defensively filtered even though the record is already filtered. */
export function livePagePrices(record: PagePathLiveness = PAGE_PATH_LIVENESS): PagePriceRow[] {
  return record.prices.filter(isLivePrice);
}

export function withheldPagePrices(record: PagePathLiveness = PAGE_PATH_LIVENESS): WithheldPagePrice[] {
  return [...record.withheld.stalePath, ...record.withheld.deadHost];
}

/** "72 of 80 page-derived prices answered; 4 stale paths and 4 dead hosts withheld." */
/**
 * The withheld page price, chain-first (#944). This record carries no chain or asset, so the label is
 * the explicit aggregate form: it names what the figure is and says the chain is not recorded, rather
 * than guessing a network.
 */
export function withheldPriceLabel(row: WithheldPagePrice): string {
  return formatPrice({
    amountText: row.priceText,
    aggregate: `page price, chain not recorded (${row.stateLabel})`,
  });
}

export function coverageSentence(record: PagePathLiveness = PAGE_PATH_LIVENESS): string {
  const { sampled, live, stalePath, deadHost } = record.population;
  return `${live} of ${sampled} page-derived prices answered; ${stalePath} stale path${stalePath === 1 ? "" : "s"} and ${deadHost} dead host${deadHost === 1 ? "" : "s"} withheld.`;
}

/** The named publisher whose pages list paths that 404, with its separate page/challenge disagreement. */
export function namedPublisher(record: PagePathLiveness = PAGE_PATH_LIVENESS): PublisherFinding | null {
  return record.operators[0] ?? null;
}
