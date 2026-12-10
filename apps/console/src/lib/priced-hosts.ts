/**
 * The three visit states behind the price table (#795 / R137).
 *
 * R137 found the observatory's single `live` boolean carrying two facts at once: whether a priced host
 * was ever **visited**, and what the visit **measured**. 1,260 of 1,691 hosts the flag called down had
 * no check date at all while no host it called up lacked one — one boolean, two questions.
 *
 * This module publishes the three states as three states, never as a flag:
 *
 *   confirmed          a listed path or the observatory's own check answered a readable priced
 *                      challenge (a 402 whose amount decoded, or `valid x402 v1/v2 terms`);
 *   visited-unpriced   a listed path was called and answered without a readable price (200/400/401/
 *                      402-without-terms/404/…) or did not answer at all (timeout, DNS, TLS);
 *   never-visited      no listed path has ever been called. A failed probe is a visit and never
 *                      launders a host back into this state.
 *
 * Every visited host also carries the **last status seen** — code, URL and date where they exist, and
 * the exact failure kind where they do not. R137's probe (`scripts/capture-host-visits.mjs`) supplies
 * the URL; the observatory's `checkedAt`/`verifiedBy` supplies a date and usually a code but no URL, so
 * that URL stays null rather than being invented.
 */
import generated from "@/lib/provider-visits.generated.json";
import probeArtefact from "@/lib/not-live-probe.generated.json";
import { sentencesOf } from "@/lib/observatory-copy";
import { formatPrice } from "@/lib/price-label";

/** The exact three states. */
export const VISIT_STATES = ["confirmed", "visited-unpriced", "never-visited"] as const;
export type VisitState = (typeof VISIT_STATES)[number];

/** One observed status: a code (or null when none answered), the URL, the date and the failure kind. */
export interface VisitLastStatus {
  code: number | null;
  url: string | null;
  date: string | null;
  kind: string;
  note: string | null;
}

export interface PricedHostRow {
  host: string;
  priceUsd: number;
  priceText: string;
  /** The date the price was observed: the capture's date, never the row's `checkedAt`. */
  priceDate: string | null;
  visitState: VisitState;
  /** `probe` for a host R137 called, `observatory` for a recorded check, `observatory-unchecked` otherwise. */
  origin: "probe" | "observatory" | "observatory-unchecked";
  /** The last status seen, or null only when the host is never-visited. */
  lastStatus: VisitLastStatus | null;
  /** The listed path R137 called for a probed host; null for an observatory row, which publishes none. */
  listedPath: string | null;
  /** `YYYY-MM-DD` of the observatory's last check, a record date, not the price's date. */
  checkedOn: string | null;
  neverVisitedReason: string | null;
}

export interface VisitPopulation {
  priced: number;
  confirmed: number;
  visitedUnpriced: number;
  neverVisited: number;
  probed: number;
  probesAttempted: number;
  answered402: number;
  answeredPriced: number;
  answeredOther: number;
  errors: number;
  byStatus: Record<string, number>;
  byErrorKind: Record<string, number>;
}

export interface ProviderVisits {
  schema: string;
  sampledOn: string | null;
  source: Record<string, unknown> | null;
  population: VisitPopulation;
  providers: PricedHostRow[];
}

export const PROVIDER_VISITS = generated as unknown as ProviderVisits;
export const PRICED_HOST_POPULATION: VisitPopulation = PROVIDER_VISITS.population;

export interface NotLiveProbe {
  sampledOn: string;
  probes: number;
  answeringPriced: number;
  answeringShare: number;
  results: { pricedChallenge: number; notFound: number; wantsParameter: number; unreachableOrOther: number };
  liveSet: { answered: number; probes: number; measuredOn: string } | null;
  note: string;
}

export const NOT_LIVE_PROBE = (probeArtefact as unknown as { probe: NotLiveProbe }).probe;

/**
 * A priced host's cheapest call, chain-first (#944). The visit record carries no chain or asset, so
 * this is the explicit aggregate form — it says so instead of inventing a network.
 */
export function pricedHostPriceLabel(row: PricedHostRow): string {
  return formatPrice({ amountText: row.priceText, aggregate: "cheapest advertised call, chain not recorded" });
}

/** Every priced host, cheapest call first. Nothing is filtered for its state or its price. */
export function pricedHosts(rows: readonly PricedHostRow[] = PROVIDER_VISITS.providers): PricedHostRow[] {
  return [...rows].sort((a, b) => a.priceUsd - b.priceUsd || a.host.localeCompare(b.host));
}

const present = new Intl.NumberFormat("en-US");

/**
 * The state shown beside a host, with its finding named in one clause. Never a bare verdict: a reader
 * can see which code, which URL and which date produced it, or which failure prevented one.
 */
export function visitStatusLabel(row: PricedHostRow): string {
  if (row.visitState === "never-visited") {
    return `never visited — ${row.neverVisitedReason ?? "no listed path is known"}`;
  }
  const status = row.lastStatus;
  if (!status) return row.visitState;
  const code = status.code === null ? "no HTTP answer" : `HTTP ${status.code}`;
  const where = status.url ? ` at ${status.url}` : "";
  const date = status.date ? `, seen ${status.date}` : "";
  return `${row.visitState} — ${code}${where}${date}`;
}

/**
 * The published coverage sentence. Counts are read from the derived record, so the prose cannot drift
 * from the capture, and each state is named rather than folded into "live / not live".
 */
export function coverageSentence(population: VisitPopulation = PRICED_HOST_POPULATION, probe: NotLiveProbe = NOT_LIVE_PROBE): string {
  const priced = present.format(population.priced);
  const confirmed = present.format(population.confirmed);
  const visitedUnpriced = present.format(population.visitedUnpriced);
  const neverVisited = present.format(population.neverVisited);
  const sampledOn = PROVIDER_VISITS.sampledOn ?? "an unrecorded date";
  const captured = (PROVIDER_VISITS.source?.listings as { capturedOn?: string | null } | undefined)?.capturedOn ?? "an unrecorded date";
  return (
    `${priced} priced hosts, each recorded in one of three states. ${confirmed} are confirmed: a listed path or the ` +
    `observatory's own check answered a readable priced challenge. ${visitedUnpriced} are visited-unpriced: a listed ` +
    `path was called and answered without a readable price, or did not answer, and the last status (code, URL, date) ` +
    `is stored for each. ${neverVisited} are never-visited: no listed path has ever been called, so no status is claimed ` +
    `for them. The states come from the ${captured} listings capture; on ${sampledOn} we called ` +
    `${present.format(population.probesAttempted)} of the never-visited hosts at a listed path and recorded ` +
    `${present.format(population.answered402)} answering 402, ${present.format(population.answeredOther)} answering without a price and ` +
    `${present.format(population.errors)} giving no HTTP answer at all (timeout, DNS or TLS named per host). ` +
    `Every check date inside the record is a row's own, and no row's price is dated by it. ` +
    `R136's earlier re-probe of ${probe.probes} priced hosts the observatory had flagged down found ` +
    `${probe.answeringPriced} still answered a 402 on ${probe.sampledOn}.`
  );
}

/**
 * The three-state vocabulary, named once so a table cell or a sentence cannot call a visit a verdict.
 */
export function visitStateSentence(population: VisitPopulation = PRICED_HOST_POPULATION): string {
  return (
    "The three states describe a visit, not a price: confirmed means a readable priced challenge answered; " +
    "visited-unpriced means the host was called at a listed path and no readable price came back; never-visited " +
    "means no listed path has been called at all. A timeout, a DNS failure and an HTTP 404 are recorded as three " +
    "different findings, and a host with no visit is a host with no visit, not a host verdict. " +
    `In this record ${present.format(population.confirmed)} hosts are confirmed, ${present.format(population.visitedUnpriced)} ` +
    `visited-unpriced and ${present.format(population.neverVisited)} never-visited.`
  );
}

/**
 * The copy guard behind #795: a published sentence may not say a host is `live`, may not collapse the
 * three states into answered/not-answered, and may not fold never-visited into unreachable.
 *
 * Returned as `{rule, sentence}` so a failure points at the fix.
 */
export function providerVisitCopyProblems(text: string): { rule: string; sentence: string }[] {
  const problems: { rule: string; sentence: string }[] = [];
  for (const sentence of sentencesOf(text)) {
    if (/\blive\b/i.test(sentence) && /\b(host|hosts|provider|providers|seller|sellers)\b/i.test(sentence)) {
      problems.push({
        rule: "a bare live verdict on a host — publish confirmed / visited-unpriced / never-visited instead",
        sentence,
      });
    }
    if (/never[- ]visited/i.test(sentence) && /\b(unreachable|not live|dead host|not-answered)\b/i.test(sentence)) {
      problems.push({
        rule: "never-visited folded into unreachable/not-live — a failed probe is a visit, and no probe is not a verdict",
        sentence,
      });
    }
    if (/\d[\d,]*\s+(?:hosts?\s+)?(?:are|were|is|was)\s+live\b/i.test(sentence)) {
      problems.push({ rule: "a count of hosts called live — the count must name its state", sentence });
    }
    if (/\d[\d,]*\s+(?:[a-z-]+\s+){0,3}answered\b[^.]{0,40}\bdid\s+not\b/i.test(sentence)) {
      problems.push({
        rule: "the collapsed answered/not-answered count — name confirmed, visited-unpriced and never-visited",
        sentence,
      });
    }
    const named = ["confirmed", "visited-unpriced", "never-visited"].filter((state) => sentence.toLowerCase().includes(state)).length;
    if (named > 0 && named < 3 && /\bpriced hosts?\b/i.test(sentence)) {
      problems.push({
        rule: "a priced-host sentence names some of the three states but not all three — the missing state is hidden",
        sentence,
      });
    }
  }
  return problems;
}

/** Every provider record in the committed capture, checked for the three-state contract. */
export function allProviderVisitProblems(providers: readonly PricedHostRow[] = PROVIDER_VISITS.providers): string[] {
  const problems: string[] = [];
  for (const provider of providers) {
    if (!VISIT_STATES.includes(provider.visitState)) {
      problems.push(`${provider.host}: visitState is "${provider.visitState}", expected one of ${VISIT_STATES.join(" / ")}`);
    }
    if (provider.visitState === "never-visited") {
      if (provider.lastStatus !== null) problems.push(`${provider.host}: never-visited carries a last status`);
      if (!provider.neverVisitedReason) problems.push(`${provider.host}: never-visited has no reason`);
    } else {
      if (!provider.lastStatus) problems.push(`${provider.host}: "${provider.visitState}" has no last status`);
      else if (!provider.lastStatus.date) problems.push(`${provider.host}: the last status has no date`);
      if (provider.origin === "probe" && !provider.lastStatus?.url) problems.push(`${provider.host}: a probe recorded no URL`);
    }
  }
  return problems;
}

/** Rows whose probe produced no HTTP answer — the finding that used to be called "not live". */
export function unansweredRows(): PricedHostRow[] {
  return PROVIDER_VISITS.providers.filter((row) => row.lastStatus !== null && row.lastStatus.code === null);
}
