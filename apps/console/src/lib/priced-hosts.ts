/**
 * The priced-host population behind `/price-index` (#794, #776).
 *
 * R135/R136 asked whether the price page should drop the `live: false` rows. R136 measured 68 of 98
 * not-live-but-priced hosts answering a 402, so the answer is **no** — filtering to live would hide
 * most of the market to avoid a minority of dead hosts. This module therefore exposes **every priced
 * row in the committed listings capture**, with the observatory's live flag and the date of its last
 * check, and nothing is dropped for its flag.
 *
 * The two dates are not the same date (#776). `priceDate` is the capture's own date — the date the
 * price was observed. `checkedOn` is the observatory's per-host `checkedAt`, a record date that did
 * not move across four captures while `cheapestUsd` did (R125: 0 of 3,832 against 22 of 5,005). A
 * price therefore never takes the check date, and a live flag never takes the price's date.
 *
 * The vocabulary is #791's, not a second one: `live`, `stale path` and `dead host` are the three
 * states a *path probe* assigns, and the page renders them in its page-price section. The flag in
 * this table is the observatory's **live** flag — whether the host answered its last check — so a
 * `not live` row is not a `dead host` verdict, and the R136 re-probe is what keeps that distinction
 * visible. A row with no check date is `unchecked`, never live.
 */
import generated from "@/lib/not-live-probe.generated.json";
import listings from "@/lib/listings.generated.json";

/** #777: what the last check measured — never a bare `live` verdict, and `unchecked` when unknown. */
export type PricedHostAnswer = "answered" | "not-answered" | "unchecked";

export interface PricedHostRow {
  host: string;
  priceUsd: number;
  priceText: string;
  /** The date the price was observed: the capture's date, never the row's `checkedAt`. */
  priceDate: string | null;
  /** The observatory's last answer, or null when the record carries no flag. */
  live: boolean | null;
  /** `YYYY-MM-DD` of the last check — a record date, not the price's date. */
  checkedOn: string | null;
  /** #777: answer recorded at that check, or `unchecked` when no check date exists. */
  answer: PricedHostAnswer;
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
export function hostAnswer(row: { live: boolean | null | undefined; checkedOn: string | null | undefined }): PricedHostAnswer {
  if (!isDate(row.checkedOn)) return "unchecked";
  if (row.live === true) return "answered";
  if (row.live === false) return "not-answered";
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
 *
 * **The price's date is carried, not rendered as "now".** A row that already carries
 * `cheapestUsdAt` uses it; otherwise the price is dated by the capture that observed it
 * (`generatedAt`). No other date is available upstream: the observatory row has no price timestamp.
 */
export function pricedHosts(
  capture: { generatedAt?: string | null; listings: readonly Record<string, unknown>[] } = listings as {
    generatedAt?: string | null;
    listings: Record<string, unknown>[];
  },
): PricedHostRow[] {
  const captureDate = isDate(capture.generatedAt) ? capture.generatedAt.slice(0, 10) : null;
  const rows: PricedHostRow[] = [];
  for (const raw of capture.listings) {
    const price = priceOf(raw as { cheapestUsd?: number | null; minPriceUsd?: number | null });
    if (price === null) continue;
    const live = typeof raw.live === "boolean" ? raw.live : null;
    const checkedOn = isDate(raw.checkedAt) ? raw.checkedAt.slice(0, 10) : null;
    const priceDate = isDate(raw.cheapestUsdAt) ? raw.cheapestUsdAt.slice(0, 10) : captureDate;
    rows.push({
      host: String(raw.host ?? ""),
      priceUsd: price,
      priceText: `$${price}`,
      priceDate,
      live,
      checkedOn,
      answer: hostAnswer({ live, checkedOn }),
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
 * The dates are kept separate on purpose. The live flag was set at the observatory's last check
 * (2026-11-20), which is a record date; the price each row carries was observed at the capture's
 * date (2026-11-30). One date standing for both is exactly the defect #776 corrects.
 */
export function coverageSentence(population: PricedHostPopulation = PRICED_HOST_POPULATION, probe: NotLiveProbe = NOT_LIVE_PROBE): string {
  const priced = present.format(population.priced);
  const live = present.format(population.live);
  const notLive = present.format(population.notLive);
  const unchecked = present.format(population.unchecked);
  const share = `${Math.round(probe.answeringShare * 100)}%`;
  const recorded = population.checkedOn ?? "an unrecorded date";
  const captured = PRICED_HOSTS.source.listings.capturedOn ?? "an unrecorded date";
  return (
    `${priced} priced hosts; at the observatory's last check on ${recorded}, ${live} answered and ${notLive} did not ` +
    `— a record date, not a probe of ours — and ${unchecked} with no check date read unchecked. ` +
    `Of ${probe.probes} hosts that did not answer that check, our own re-probe on ${probe.sampledOn} found ` +
    `${probe.answeringPriced} still answered a 402 (${share}) — so filtering this table to the answering rows ` +
    `would hide most of the market. ` +
    `The price each row publishes was observed in the ${captured} capture; every check date inside it is a row's own.`
  );
}

/**
 * The #791 vocabulary this page already renders, named once so the table's flag cannot be read as a
 * fourth state.
 *
 * The live flag is a record of the 2026-11-20 check, and the only evidence in this sentence that is
 * younger than that check is our own re-probe. Both dates are carried, because R125 found the flag
 * itself moved on none of 5,009 hosts across four captures.
 */
export function livenessVocabularySentence(
  population: PricedHostPopulation = PRICED_HOST_POPULATION,
  probe: NotLiveProbe = NOT_LIVE_PROBE,
): string {
  const recorded = population.checkedOn ?? "an unrecorded date";
  return (
    "The three states above — answered, stale path and dead host — are what a path probe assigns. The answer column " +
    `in this table is the observatory's own last check, set on ${recorded} (a record date, not a probe of ` +
    "ours): it records whether the host answered that check, not whether a listed path still exists, so a row recorded " +
    `as not answered is not a dead-host verdict. Our own re-probe on ${probe.sampledOn} is what keeps the two apart.`
  );
}
