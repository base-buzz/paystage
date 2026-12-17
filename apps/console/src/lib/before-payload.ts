/**
 * The pre-event record for x402 {payload} North America 2027 (#1512).
 *
 * Two independent market figures, each with the exact source fields and a date, plus the two safety findings a
 * reader can check from committed files. The page derives every displayed figure from
 * `before-payload.source.json`; nothing is typed into the JSX.
 *
 * The source file holds the verbatim 2026-12-16 `market-series.jsonl` row and the 2026-12-16 x402stats
 * snapshot fields, so a reader can check each number against the source it names. This module is deliberately
 * pure and does no `en-US` count formatting (the page formats, the hostile-reader count registry stays honest).
 */

import RAW from "@/lib/before-payload.source.json";

export interface BeforePayloadSource {
  schema: string;
  record: {
    measuredOn: string;
    publishedOn: string;
    event: {
      title: string;
      dates: string;
      startDate: string;
      endDate: string;
      location: string;
      host: string;
      url: string;
      urlReadOn: string;
    };
    travel: {
      attending: boolean;
      travelSpendUsd: number;
      headline: string;
      statement: string;
    };
  };
  x402stats: {
    sourceUrl: string;
    methodologyUrl: string;
    methodologyVersion: string;
    updatedAt: string;
    readAt: string;
    snapshot: {
      windowDays: number;
      computedAt: string;
      sellers: number;
      volumeUsd: number;
      organicSellers: number;
      organicVolumeUsd: number;
      medianSellerRevenueUsd: number;
      avgPaymentUsd: number;
      top10VolumeShare: number;
    };
    organicRule: string;
    unitNote: string;
    fields: Record<string, string>;
  };
  observatory: {
    sourceFile: string;
    sourceUrl: string;
    row: {
      at: string;
      window: string;
      source: string;
      providers: number;
      withTransfer: number;
      transfers7d: number;
      transfersDeduplicated: number;
      payerAddresses7d: number;
      income7dCounted: number;
      income7dNaive: number;
      excludedProviders: Array<{ host: string; income7dUsd: number }>;
      outlierCutUsd: number;
      concentration: { top10Share: number };
      coverage?: {
        totalUsd?: number;
        countableProviders?: number;
        addressableUsd?: number;
        note?: string;
      };
      definitions?: { transfers?: string; income?: string };
      transfers7dReproduction?: { label?: string; ratioChainOverSource?: number; sourceOverChain?: number; measuredAt?: string };
      snapshot?: string;
      snapshotSha256?: string;
      snapshotRows?: number;
    };
    fields: Record<string, string>;
  };
  safety: {
    denyListCoverage: {
      sourcePage: string;
      sourceFile: string;
      catalogueSnapshot: string;
      generatedAt: string;
      uniqueAddresses: number;
      lists: number;
      cataloguePayees: number;
      coveragePercent: number;
    };
    checkedSellers: {
      sourcePage: string;
      sourceFile: string;
      verifiedOn: string;
      topEntries: number;
      correct402: number;
      no402: number;
      error: number;
      priceCompared: number;
      priceMatched: number;
    };
  };
}

export const BEFORE_PAYLOAD = RAW as unknown as BeforePayloadSource;

/** The event start date the record must be published before. */
export const EVENT_START_DATE = "2027-02-08";

export function wholeDollars(value: number): number {
  if (!Number.isFinite(value)) throw new Error("wholeDollars: not a finite number");
  return Math.round(value);
}

export function percentOf(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) {
    throw new Error("percentOf: whole must be a positive finite number");
  }
  return (part / whole) * 100;
}

export function oneDecimalPercent(value: number): string {
  if (!Number.isFinite(value)) throw new Error("oneDecimalPercent: not a finite number");
  return `${value.toFixed(1)}%`;
}

export function twoDecimalPercent(value: number): string {
  if (!Number.isFinite(value)) throw new Error("twoDecimalPercent: not a finite number");
  return `${value.toFixed(2)}%`;
}

export function wholePercent(value: number): string {
  if (!Number.isFinite(value)) throw new Error("wholePercent: not a finite number");
  return `${Math.round(value)}%`;
}

export interface BeforePayloadFigures {
  measuredOn: string;
  publishedOn: string;
  event: BeforePayloadSource["record"]["event"];
  travel: BeforePayloadSource["record"]["travel"];
  x402stats: {
    windowDays: number;
    rawUsd: number;
    organicUsd: number;
    organicSharePercent: number;
    sellers: number;
    organicSellers: number;
    medianSellerRevenueUsd: number;
    top10SharePercent: number;
    readAt: string;
    computedAt: string;
  };
  observatory: {
    at: string;
    window: string;
    providers: number;
    incomeCountedUsd: number;
    top10SharePercent: number;
    excludedHosts: string[];
    excludedUsd: number;
    naiveUsd: number;
    transferReproductionLabel: string | null;
    sourceUrl: string;
  };
  safety: BeforePayloadSource["safety"];
}

export function deriveBeforePayload(source: BeforePayloadSource = BEFORE_PAYLOAD): BeforePayloadFigures {
  const xs = source.x402stats.snapshot;
  const row = source.observatory.row;
  return {
    measuredOn: source.record.measuredOn,
    publishedOn: source.record.publishedOn,
    event: source.record.event,
    travel: source.record.travel,
    x402stats: {
      windowDays: xs.windowDays,
      rawUsd: wholeDollars(xs.volumeUsd),
      organicUsd: wholeDollars(xs.organicVolumeUsd),
      organicSharePercent: percentOf(xs.organicVolumeUsd, xs.volumeUsd),
      sellers: xs.sellers,
      organicSellers: xs.organicSellers,
      medianSellerRevenueUsd: xs.medianSellerRevenueUsd,
      top10SharePercent: xs.top10VolumeShare * 100,
      readAt: source.x402stats.readAt,
      computedAt: xs.computedAt,
    },
    observatory: {
      at: row.at,
      window: row.window,
      providers: row.providers,
      incomeCountedUsd: row.income7dCounted,
      top10SharePercent: row.concentration.top10Share * 100,
      excludedHosts: row.excludedProviders.map((provider) => provider.host),
      excludedUsd: row.excludedProviders.reduce((sum, provider) => sum + provider.income7dUsd, 0),
      naiveUsd: row.income7dNaive,
      transferReproductionLabel: row.transfers7dReproduction?.label ?? null,
      sourceUrl: row.source || source.observatory.sourceUrl,
    },
    safety: source.safety,
  };
}

/**
 * The record's own invariants. An empty list means the page may publish it.
 *
 * This is the guard against a stale or edited source line: the event must still be in the future, the
 * observation must carry the date, the two windows must be stated, the outlier must still be excluded (counted
 * never equals naive), and the safety figures must still add up to their denominators.
 */
export function beforePayloadProblems(source: BeforePayloadSource = BEFORE_PAYLOAD): string[] {
  const problems: string[] = [];
  const { record, x402stats, observatory, safety } = source;
  const xs = x402stats.snapshot;
  const row = observatory.row;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.measuredOn)) problems.push("record has no YYYY-MM-DD measuredOn date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(record.publishedOn)) problems.push("record has no YYYY-MM-DD publishedOn date");
  if (record.publishedOn >= EVENT_START_DATE) {
    problems.push(`record published ${record.publishedOn} is not before the event start ${EVENT_START_DATE}`);
  }
  if (record.measuredOn > record.publishedOn) {
    problems.push(`record measured ${record.measuredOn} after it was published ${record.publishedOn}`);
  }
  if (xs.windowDays !== 30) problems.push(`x402stats window is ${xs.windowDays} days, expected 30`);
  if (row.window !== "7 days") problems.push(`observatory window is "${row.window}", expected "7 days"`);
  if (row.at !== record.measuredOn) {
    problems.push(`observatory row is ${row.at} but the record is measured ${record.measuredOn}`);
  }

  if (!/^https:\/\//.test(record.event.url)) problems.push("event link is not an https URL");
  if (record.travel.attending !== false) problems.push("travel.attending must be false — no travel spend is planned");
  if (record.travel.travelSpendUsd !== 0) problems.push("travelSpendUsd must be 0");
  if (!/no travel spend is planned/i.test(record.travel.headline)) {
    problems.push("travel headline does not say no travel spend is planned");
  }

  if (!(xs.volumeUsd > 0)) problems.push("x402stats raw volume is not positive");
  if (!(xs.organicVolumeUsd >= 0)) problems.push("x402stats organic volume is negative");
  if (xs.organicVolumeUsd > xs.volumeUsd) problems.push("x402stats organic volume exceeds raw volume");
  if (!(xs.sellers > 0)) problems.push("x402stats sellers is not positive");
  if (xs.organicSellers < 0 || xs.organicSellers > xs.sellers) problems.push("x402stats organic sellers outside 0..sellers");
  if (!(Object.hasOwn(x402stats.fields, "volumeUsd") && Object.hasOwn(x402stats.fields, "organicVolumeUsd"))) {
    problems.push("x402stats field map does not name volumeUsd and organicVolumeUsd");
  }

  if (!(row.providers > 0)) problems.push("observatory providers is not positive");
  if (!(row.income7dCounted > 0)) problems.push("observatory counted income is not positive");
  if (row.income7dCounted === row.income7dNaive) problems.push("observatory counted income equals naive — the outlier was not excluded");
  if (!Array.isArray(row.excludedProviders) || row.excludedProviders.length === 0) {
    problems.push("observatory row names no excluded provider");
  }
  if (
    typeof row.concentration?.top10Share !== "number" ||
    row.concentration.top10Share < 0 ||
    row.concentration.top10Share > 1
  ) {
    problems.push("observatory top-10 share is not a share in [0,1]");
  }

  const deny = safety.denyListCoverage;
  if (!(deny.cataloguePayees > 0)) problems.push("safety deny-list denominator is not positive");
  if (deny.uniqueAddresses < 0 || deny.uniqueAddresses > deny.cataloguePayees) {
    problems.push("safety deny-list numerator is outside its denominator");
  }
  if (!(deny.lists > 0)) problems.push("safety deny-list list count is not positive");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deny.catalogueSnapshot)) problems.push("safety deny-list snapshot has no date");

  const probe = safety.checkedSellers;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(probe.verifiedOn)) problems.push("safety checked-seller probe has no date");
  if (probe.correct402 + probe.no402 + probe.error !== probe.topEntries) {
    problems.push("safety checked-seller outcomes do not add up to the top-100 sample");
  }
  if (probe.priceMatched > probe.priceCompared) problems.push("safety price matches exceed price comparisons");

  return problems;
}
