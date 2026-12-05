/**
 * The priced-host population behind `/price-index` (#794).
 *
 * R135/R136 asked whether the price page should drop the `live: false` rows. R136 measured 68 of 98
 * not-live-but-priced hosts answering a 402, so the answer is **no** — filtering to live would hide
 * most of the market to avoid a minority of dead hosts. This module therefore exposes **every priced
 * row in the committed listings capture**, with the observatory's live flag and the date of its last
 * check, and nothing is dropped for its flag.
 *
 * The vocabulary is #791's, not a second one: `live`, `stale path` and `dead host` are the three
 * states a *path probe* assigns, and the page renders them in its page-price section. The flag in
 * this table is the observatory's **live** flag — whether the host answered its last check — so a
 * `not live` row is not a `dead host` verdict, and the R136 re-probe is what keeps that distinction
 * visible. A row with no check date is `unchecked`, never live.
 */
import generated from "@/lib/not-live-probe.generated.json";
import listings from "@/lib/listings.generated.json";

export type PricedHostFlag = "live" | "not live" | "unchecked";

export interface PricedHostRow {
  host: string;
  priceUsd: number;
  priceText: string;
  /** The observatory's last answer, or null when the record carries no flag. */
  live: boolean | null;
  /** `YYYY-MM-DD` of the last check, or null when the record carries no date. */
  checkedOn: string | null;
  flag: PricedHostFlag;
}

export interface PricedHostPopulation {
  priced: number;
  live: number;
  notLive: number;
  unchecked: number;
  checkedOn: string | null;
  closes: boolean;
}

export interface NotLiveProbe {
  sampledOn: string;
  probes: number;
  answeringPriced: number;
  answeringShare: number;
  results: { pricedChallenge: number; notFound: number; wantsParameter: number; unreachableOrOther: number };
  liveSet: { answered: number; probes: number; measuredOn: string } | null;
  note: string;
}

export const PRICED_HOSTS = generated as unknown as {
  schema: string;
  source: { listings: { capturedOn: string | null; source: string; note: string }; probe: { name: string; report: string | null; method: string | null; population: string | null; sampledOn: string } };
  population: PricedHostPopulation;
  probe: NotLiveProbe;
};

export const PRICED_HOST_POPULATION: PricedHostPopulation = PRICED_HOSTS.population;
export const NOT_LIVE_PROBE: NotLiveProbe = PRICED_HOSTS.probe;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);

/**
 * The flag shown beside a price.
 *
 * A check date is the gate: without one the row is `unchecked`, even if a flag claims live. The R136
 * fixture's whole point is that the flag is a predictor, not a truth, so a row that cannot state when
 * it was checked may not read as live.
 */
export function hostFlag(row: { live: boolean | null | undefined; checkedOn: string | null | undefined }): PricedHostFlag {
  if (!isDate(row.checkedOn)) return "unchecked";
  if (row.live === true) return "live";
  if (row.live === false) return "not live";
  return "unchecked";
}

/** The price this row advertises: the observatory's cheapest call first, then the atlas minimum. */
function priceOf(row: { cheapestUsd?: number | null; minPriceUsd?: number | null }): number | null {
  if (isNumber(row.cheapestUsd)) return row.cheapestUsd;
  if (isNumber(row.minPriceUsd)) return row.minPriceUsd;
  return null;
}

/**
 * Every priced host in the committed capture, live or not. The only rows absent are rows with no
 * price at all; the count is asserted against the artefact in `tests/priced-hosts.test.ts`, so a
 * filter added here turns that test red rather than quietly shrinking the page.
 */
export function pricedHosts(capture: { listings: readonly Record<string, unknown>[] } = listings as { listings: Record<string, unknown>[] }): PricedHostRow[] {
  const rows: PricedHostRow[] = [];
  for (const raw of capture.listings) {
    const price = priceOf(raw as { cheapestUsd?: number | null; minPriceUsd?: number | null });
    if (price === null) continue;
    const live = typeof raw.live === "boolean" ? raw.live : null;
    const checkedOn = isDate(raw.checkedAt) ? raw.checkedAt.slice(0, 10) : null;
    rows.push({
      host: String(raw.host ?? ""),
      priceUsd: price,
      priceText: `$${price}`,
      live,
      checkedOn,
      flag: hostFlag({ live, checkedOn }),
    });
  }
  rows.sort((a, b) => a.priceUsd - b.priceUsd || a.host.localeCompare(b.host));
  return rows;
}

const present = new Intl.NumberFormat("en-US");

/**
 * The coverage sentence, with every number read from the committed record:
 *
 *   - priced / live / not live / unchecked, from the listings capture;
 *   - the 68-of-98 re-probe and its date, from R136's committed transcription.
 *
 * The two dates are kept separate on purpose: the flag was set on the capture's check date, and the
 * re-probe happened later. One date standing for both would overstate how fresh the flag is.
 */
export function coverageSentence(population: PricedHostPopulation = PRICED_HOST_POPULATION, probe: NotLiveProbe = NOT_LIVE_PROBE): string {
  const priced = present.format(population.priced);
  const live = present.format(population.live);
  const notLive = present.format(population.notLive);
  const unchecked = present.format(population.unchecked);
  const share = `${Math.round(probe.answeringShare * 100)}%`;
  return (
    `${priced} priced hosts; ${live} live and ${notLive} not live at the last check on ` +
    `${population.checkedOn ?? "an unrecorded date"}, and ${unchecked} with no check date that read unchecked. ` +
    `Of ${probe.probes} not-live-but-priced hosts re-probed on ${probe.sampledOn}, ${probe.answeringPriced} still ` +
    `answered a 402 (${share}) — so filtering this table to live would hide most of the market. ` +
    `The capture is dated ${PRICED_HOSTS.source.listings.capturedOn ?? "an unrecorded date"}; every check date inside it is a row's own.`
  );
}

/** The #791 vocabulary this page already renders, named once so the table's flag cannot be read as a fourth state. */
export function livenessVocabularySentence(): string {
  return (
    "The three states above — live, stale path and dead host — are what a path probe assigns. The flag in this table " +
    "is the observatory's live flag: it records whether the host answered its last check, not whether a listed path " +
    "still exists, so a not live row is not a dead-host verdict. The re-probe is what keeps the two apart."
  );
}
