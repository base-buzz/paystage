/**
 * The pre-event record for x402 {payload} North America 2027 (#1512, refreshed #1550).
 *
 * Two independent market figures, each with the exact source fields and a date, the dated safety findings
 * a reader can check from committed files, and the four 2026-12-17 findings that passed the R496 claim
 * audit. The page derives every displayed figure from `before-payload.source.json`; nothing is typed into
 * the JSX.
 *
 * Three unsupported claims were dropped from the sheet: x402stats' unfiltered top-10 share (a raw-wallet
 * share that includes facilitator settlement flow, not a seller concentration — R494), our observatory
 * top-10 share (top-10 hosts by 7-day transfers, with ax1 counted twice — R494), and the unsourced product
 * sentence about preflight. This module is deliberately pure and does no `en-US` count formatting (the
 * page formats, the hostile-reader count registry stays honest).
 */

import RAW from "@/lib/before-payload.source.json";
import {
  INCOME_CLASSIFICATION_RULE,
  LARGE_VALUE_ADDRESS_SENTENCE,
  LARGE_VALUE_THRESHOLD_USD_PER_PAYER,
} from "@/lib/income-classification";

export interface LargeValuePayeeSource {
  host: string;
  largeValueAddress: boolean;
  classification: string;
  research: string;
  measuredOn: string;
  income7dUsd: number;
  income7dUsdExact: number;
  countedIncomeUsd: number;
  transfers7d: number;
  payers7d: number;
  avgPerPayerUsd: number;
  avgPerTransferUsd: number;
  listPriceUsd: number;
  shareOfCountedPct: number;
  withoutPayeeUsd: number;
  treasuryTransferUsd: number;
  apiSalesUsd: number;
  onChain: {
    research: string;
    measuredOn: string;
    at: string;
    tx: string;
    treasurySafe: string;
    treasurySafeThreshold: string;
    relayExecutor: string;
    relayExecutorName: string;
    payeeSafe: string;
    payeeSafeThreshold: string;
    treasuryTransferUsd: number;
    x402Transfers: number;
    x402TransfersUsd: number;
    x402PriceTransfers: number;
    dustTransfers: number;
    note: string;
  };
  x402List: {
    windowDays: number;
    usd: number;
    transactions: number;
    buyers: number;
    maxSettlementUsd: number;
  };
  reason: string;
}

export interface IncomeClassificationSource {
  rule: string;
  research: string;
  measuredOn: string;
  thresholdUsdPerPayer: number;
  labels: { payeeReceipts: string; apiSales: string };
  sourceSentence: string;
  sourceUrl: string;
  largeValuePayees: LargeValuePayeeSource[];
}

export interface BeforePayloadSource {
  schema: string;
  record: {
    measuredOn: string;
    marketMeasuredOn?: string;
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
      top10VolumeShare?: number;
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
      concentration?: { top10Share: number };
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
    incomeClassification: IncomeClassificationSource;
    fields: Record<string, string>;
  };
  operators: {
    research: string;
    sourceFile: string;
    measuredOn: string;
    readOn: string;
    split: {
      hostnames: number;
      operators: number;
      platformHosts: number;
      workerTenants: number;
      workerAccounts: number;
      workersCollapsedOperators: number;
      operatorsWithPayee: number;
      operatorsWithoutPayee: number;
      distinctPayees: number;
      sharedPayees: number;
      sharedPayeeCoverage: number;
      operatorsWithMultiplePayees: number;
    };
    topClusters: Array<{ payee: string; operators: number; cluster: string }>;
    method: string;
    caveats: string;
    line: string;
  };
  mapCoverage: {
    research: string;
    sourceFile: string;
    sweepFile: string;
    sweepAt: string;
    measuredOn: string;
    coverage: {
      censusPayees: number;
      mappedPayees: number;
      censusInMap: number;
      recoveredBeyondMap: number;
      watchedPayees: number;
      hostsWithPayee: number;
      hostsBeyondMap: number;
    };
    hour: {
      from: string;
      to: string;
      fromBlock: number;
      toBlock: number;
      transfers: number;
      mapped826: { payees: number; transfers: number; shareByCountPct: number };
      extended2414: {
        payees: number;
        transfers: number;
        shareByCountPct: number;
        usdIncludingZeroAddress: number;
        usdExcludingZeroAddress: number;
      };
      recovered1588: { payees: number; transfersAdded: number; shareOfExtendedCountPct: number; shareOfAllTransfersPp: number };
      zeroAddress: {
        address: string;
        label: string;
        transfers: number;
        usd: number;
        excludedFromValue: boolean;
        hosts: string[];
      };
    };
    note: string;
  };
  parity: {
    research: string;
    measuredOn: string;
    day: string;
    x402scan: {
      sourceUrl: string;
      readAt: string;
      latestBlockTimestamp: string;
      window: string;
      transactions: number;
      buyers: number;
      sellers: number;
      amountMicroUsdc: number;
      amountUsd: number;
    };
    x402stats: {
      sourceUrl: string;
      day: string;
      transactions: number;
      sellers: number;
      volumeUsd: number;
      buyers: number;
    };
    note: string;
  };
  facilitators: {
    research: string;
    measuredOn: string;
    sourceUrl: string;
    reports: {
      nov2026: {
        url: string;
        updatedAt: string;
        coinbasePct: number;
        fluxaPct: number;
        others: Record<string, number>;
      };
      dec2026: {
        url: string;
        coinbasePct: number;
        fluxaPct: number;
        others: Record<string, number>;
      };
    };
    live: {
      readAt: string;
      windowDays: number;
      coinbase: { sharePct: number; usd: number };
      fluxa: { sharePct: number; usd: number };
      others: Array<{ operator: string; sharePct: number; usd?: number }>;
    };
    ourAttribution: {
      sourceFile: string;
      readOn: string;
      window: string;
      transfers7d: number;
      usdc: number;
      addresses: number;
      payers7d: number;
      attributedTransfers7d: number;
      attributedUsdc: number;
      attributedPct: number;
      selfSettledTransfers7d: number;
      selfSettledUsdc: number;
      selfSettledPct: number;
      unattributedTransfers7d: number;
      unattributedUsdc: number;
      unattributedPct: number;
      unattributedShareOfUsdcPct: number;
      operators: Array<{
        operator: string;
        transfers7d: number;
        usdc: number;
        shareOfTransfersPct: number;
        shareOfUsdcPct: number;
      }>;
    };
    note: string;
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

/** Same-day agreement as the smaller count over the larger, in percent. */
export function agreementPercent(a: number, b: number): number {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    throw new Error("agreementPercent: both counts must be positive finite numbers");
  }
  return (Math.min(a, b) / Math.max(a, b)) * 100;
}

export interface BeforePayloadFigures {
  measuredOn: string;
  marketMeasuredOn: string;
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
    readAt: string;
    computedAt: string;
  };
  observatory: {
    at: string;
    window: string;
    providers: number;
    transfers7d: number;
    payerAddresses7d: number;
    incomeCountedUsd: number;
    excludedHosts: string[];
    excludedUsd: number;
    naiveUsd: number;
    transferReproductionLabel: string | null;
    sourceUrl: string;
    incomeClassification: IncomeClassificationSource;
    /** The observatory's counted income is payee receipts (all USDC to the payout address, whatever the source). */
    payeeReceiptsUsd: number;
    /** Payee receipts minus the largeValueAddress: true payees' receipts. */
    apiSalesUsd: number;
    /** The largeValueAddress: true payees' receipts and their share of the counted total. */
    treasuryReceiptsUsd: number;
    largeValueSharePct: number;
    largeValuePayees: LargeValuePayeeSource[];
  };
  operators: BeforePayloadSource["operators"];
  mapCoverage: BeforePayloadSource["mapCoverage"];
  parity: {
    source: BeforePayloadSource["parity"];
    transactionsPct: number;
    sellersPct: number;
    volumePct: number;
    buyersPct: number;
    windowRatio: number;
  };
  facilitators: BeforePayloadSource["facilitators"];
  safety: BeforePayloadSource["safety"];
}

export function deriveBeforePayload(source: BeforePayloadSource = BEFORE_PAYLOAD): BeforePayloadFigures {
  const xs = source.x402stats.snapshot;
  const row = source.observatory.row;
  const parity = source.parity;
  const classification = source.observatory.incomeClassification;
  const largeValuePayees = classification.largeValuePayees ?? [];
  const treasuryReceiptsUsd = largeValuePayees.reduce((sum, payee) => sum + payee.income7dUsd, 0);
  const apiSalesUsd = wholeDollars(row.income7dCounted - treasuryReceiptsUsd);
  return {
    measuredOn: source.record.measuredOn,
    marketMeasuredOn: source.record.marketMeasuredOn ?? source.record.measuredOn,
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
      readAt: source.x402stats.readAt,
      computedAt: xs.computedAt,
    },
    observatory: {
      at: row.at,
      window: row.window,
      providers: row.providers,
      transfers7d: row.transfers7d,
      payerAddresses7d: row.payerAddresses7d,
      incomeCountedUsd: row.income7dCounted,
      excludedHosts: row.excludedProviders.map((provider) => provider.host),
      excludedUsd: row.excludedProviders.reduce((sum, provider) => sum + provider.income7dUsd, 0),
      naiveUsd: row.income7dNaive,
      transferReproductionLabel: row.transfers7dReproduction?.label ?? null,
      sourceUrl: row.source || source.observatory.sourceUrl,
      incomeClassification: classification,
      payeeReceiptsUsd: row.income7dCounted,
      apiSalesUsd,
      treasuryReceiptsUsd,
      largeValueSharePct: row.income7dCounted > 0 ? percentOf(treasuryReceiptsUsd, row.income7dCounted) : 0,
      largeValuePayees,
    },
    operators: source.operators,
    mapCoverage: source.mapCoverage,
    parity: {
      source: parity,
      transactionsPct: agreementPercent(parity.x402scan.transactions, parity.x402stats.transactions),
      sellersPct: agreementPercent(parity.x402scan.sellers, parity.x402stats.sellers),
      volumePct: agreementPercent(parity.x402scan.amountUsd, parity.x402stats.volumeUsd),
      buyersPct: agreementPercent(parity.x402scan.buyers, parity.x402stats.buyers),
      windowRatio: xs.volumeUsd / parity.x402scan.amountUsd,
    },
    facilitators: source.facilitators,
    safety: source.safety,
  };
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isIsoDateTime(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/**
 * The record's own invariants. An empty list means the page may publish it.
 *
 * This is the guard against a stale or edited source line: the record must be dated before the event, the
 * observation must carry its date, the two windows must be stated, the outlier must still be excluded
 * (counted never equals naive), the 12-17 findings must add up to their own denominators, and the
 * dropped claims must not be presented as seller or trend claims.
 */
export function beforePayloadProblems(source: BeforePayloadSource = BEFORE_PAYLOAD): string[] {
  const problems: string[] = [];
  const { record, x402stats, observatory, operators, mapCoverage, parity, facilitators, safety } = source;
  const xs = x402stats.snapshot;
  const row = observatory.row;

  if (!isDate(record.measuredOn)) problems.push("record has no YYYY-MM-DD measuredOn date");
  if (!isDate(record.publishedOn)) problems.push("record has no YYYY-MM-DD publishedOn date");
  if (record.marketMeasuredOn !== undefined && !isDate(record.marketMeasuredOn)) {
    problems.push("record has no YYYY-MM-DD marketMeasuredOn date");
  }
  if (record.publishedOn >= EVENT_START_DATE) {
    problems.push(`record published ${record.publishedOn} is not before the event start ${EVENT_START_DATE}`);
  }
  if (record.measuredOn > record.publishedOn) {
    problems.push(`record measured ${record.measuredOn} after it was published ${record.publishedOn}`);
  }
  if ((record.marketMeasuredOn ?? record.measuredOn) > record.measuredOn) {
    problems.push(`market measured ${record.marketMeasuredOn} after the record date ${record.measuredOn}`);
  }
  if (xs.windowDays !== 30) problems.push(`x402stats window is ${xs.windowDays} days, expected 30`);
  if (row.window !== "7 days") problems.push(`observatory window is "${row.window}", expected "7 days"`);
  if (row.at !== (record.marketMeasuredOn ?? record.measuredOn)) {
    problems.push(`observatory row is ${row.at} but the market was measured ${record.marketMeasuredOn ?? record.measuredOn}`);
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

  // #1696 / R638 — payee receipts vs API sales, with the largeValueAddress treasury case named.
  const classification = observatory.incomeClassification;
  if (!classification) {
    problems.push("observatory has no incomeClassification — payee receipts and API sales are not separated");
  } else {
    if (classification.rule !== INCOME_CLASSIFICATION_RULE) {
      problems.push(`income classification rule is "${classification.rule}", expected "${INCOME_CLASSIFICATION_RULE}"`);
    }
    if (classification.thresholdUsdPerPayer !== LARGE_VALUE_THRESHOLD_USD_PER_PAYER) {
      problems.push(
        `income classification threshold is ${classification.thresholdUsdPerPayer}, expected ${LARGE_VALUE_THRESHOLD_USD_PER_PAYER}`,
      );
    }
    if (!/payee receipts/i.test(classification.labels?.payeeReceipts ?? "")) {
      problems.push("income classification does not define payee receipts");
    }
    if (!/API sales/i.test(classification.labels?.apiSales ?? "")) {
      problems.push("income classification does not define API sales");
    }
    if (!classification.sourceSentence?.includes(LARGE_VALUE_ADDRESS_SENTENCE)) {
      problems.push(`income classification does not quote the observatory sentence "${LARGE_VALUE_ADDRESS_SENTENCE}"`);
    }
    const payees = classification.largeValuePayees;
    if (!Array.isArray(payees) || payees.length === 0) {
      problems.push("income classification names no largeValueAddress payee");
    } else {
      if (!payees.some((payee) => payee.host === "developers.ethos.network")) {
        problems.push("income classification does not name developers.ethos.network as the large-value case");
      }
      for (const payee of payees) {
        if (!payee.host) problems.push("a large-value payee has no host");
        if (payee.largeValueAddress !== true) problems.push(`${payee.host} is not flagged largeValueAddress: true`);
        if (!(payee.payers7d > 0) || !(payee.transfers7d > 0)) {
          problems.push(`${payee.host} has no payer or transfer count`);
        } else {
          if (!(payee.income7dUsd / payee.payers7d > classification.thresholdUsdPerPayer)) {
            problems.push(`${payee.host} income per payer is not over $${classification.thresholdUsdPerPayer}`);
          }
          if (Math.abs(payee.avgPerPayerUsd - payee.income7dUsd / payee.payers7d) > 1) {
            problems.push(`${payee.host} average per payer does not match its receipts`);
          }
          if (Math.abs(payee.avgPerTransferUsd - payee.income7dUsd / payee.transfers7d) > 1) {
            problems.push(`${payee.host} average per transfer does not match its receipts`);
          }
        }
        if (payee.countedIncomeUsd !== row.income7dCounted) {
          problems.push(`${payee.host} counted income differs from the observatory row`);
        }
        if (Math.abs(percentOf(payee.income7dUsd, payee.countedIncomeUsd) - payee.shareOfCountedPct) > 0.1) {
          problems.push(`${payee.host} share of counted income does not match its receipts`);
        }
        if (payee.withoutPayeeUsd !== wholeDollars(payee.countedIncomeUsd - payee.income7dUsd)) {
          problems.push(`${payee.host} without-payee total does not equal counted income minus its receipts`);
        }
        if (Math.abs(payee.income7dUsdExact - (payee.treasuryTransferUsd + payee.apiSalesUsd)) > 0.000001) {
          problems.push(`${payee.host} treasury transfer plus API sales does not equal its exact receipts`);
        }
        const onChain = payee.onChain;
        if (!onChain) {
          problems.push(`${payee.host} has no on-chain classification`);
        } else {
          if (!/^\d{4}-\d{2}-\d{2}T/.test(onChain.at)) problems.push(`${payee.host} on-chain transfer has no timestamp`);
          if (!/^0x[0-9a-fA-F]{40}$/.test(onChain.treasurySafe) || !/^0x[0-9a-fA-F]{40}$/.test(onChain.payeeSafe)) {
            problems.push(`${payee.host} on-chain transfer does not name both Safes`);
          }
          if (!/^0x[0-9a-fA-F]{40}$/.test(onChain.relayExecutor)) {
            problems.push(`${payee.host} on-chain transfer does not name the relay executor`);
          }
          if (onChain.treasurySafeThreshold !== "3-of-5" || onChain.payeeSafeThreshold !== "2-of-3") {
            problems.push(`${payee.host} on-chain Safe thresholds are not 3-of-5 and 2-of-3`);
          }
          if (onChain.x402Transfers !== payee.transfers7d) {
            problems.push(`${payee.host} on-chain x402 transfer count differs from the observatory row`);
          }
          if (Math.abs(onChain.x402TransfersUsd - payee.apiSalesUsd) > 0.000001) {
            problems.push(`${payee.host} on-chain x402 total differs from API sales`);
          }
          if (Math.abs(onChain.treasuryTransferUsd - payee.treasuryTransferUsd) > 0.000001) {
            problems.push(`${payee.host} on-chain treasury transfer differs from the classified treasury amount`);
          }
        }
        const x402List = payee.x402List;
        if (!x402List) {
          problems.push(`${payee.host} has no x402-list 30-day reading`);
        } else {
          if (x402List.windowDays !== 30) problems.push(`${payee.host} x402-list window is not 30 days`);
          if (!(x402List.transactions > 0) || !(x402List.usd > 0) || !(x402List.maxSettlementUsd > 0)) {
            problems.push(`${payee.host} x402-list 30-day reading is not positive`);
          }
          if (x402List.usd > x402List.transactions * x402List.maxSettlementUsd + 0.001) {
            problems.push(`${payee.host} x402-list total exceeds transactions times the maximum settlement`);
          }
        }
        if (!/largeValueAddress/i.test(payee.reason ?? "") || !/\$20,000/.test(payee.reason ?? "")) {
          problems.push(`${payee.host} does not state the largeValueAddress over-$20,000 treasury rule`);
        }
      }
    }
    const totalLargeValue = payees.reduce((sum, payee) => sum + payee.income7dUsd, 0);
    if (wholeDollars(row.income7dCounted - totalLargeValue) >= row.income7dCounted) {
      problems.push("removing the large-value payees does not lower the counted income");
    }
  }

  // R448 — 4,367 operator tenants are not 4,367 sellers/teams.
  if (!isDate(operators.measuredOn)) problems.push("operators split has no measuredOn date");
  if (!isDate(operators.readOn)) problems.push("operators split has no readOn date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(operators.measuredOn)) problems.push("operators split has no date");
  if (operators.measuredOn > record.measuredOn) problems.push("operators split measured after the record");
  if (!(operators.split.operators > 0)) problems.push("operators count is not positive");
  if (!(operators.split.hostnames > 0)) problems.push("operators hostname count is not positive");
  if (operators.split.operatorsWithPayee + operators.split.operatorsWithoutPayee !== operators.split.operators) {
    problems.push("operators with and without a payee do not add up to the operator count");
  }
  if (
    operators.split.operators - operators.split.workerTenants + operators.split.workerAccounts !==
    operators.split.workersCollapsedOperators
  ) {
    problems.push("workers.dev collapse does not equal operators − tenants + accounts");
  }
  if (operators.split.workerAccounts <= 0 || operators.split.workerAccounts > operators.split.workerTenants) {
    problems.push("workers.dev accounts outside 1..tenants");
  }
  if (operators.split.workerTenants > operators.split.operators) problems.push("workers.dev tenants exceed operators");
  if (!(operators.split.distinctPayees > 0) || operators.split.distinctPayees > operators.split.operatorsWithPayee) {
    problems.push("distinct payees outside 1..operators with a payee");
  }
  if (operators.split.sharedPayees > operators.split.distinctPayees) problems.push("shared payees exceed distinct payees");
  if (operators.split.sharedPayeeCoverage > operators.split.operators) {
    problems.push("shared-payee operator coverage exceeds the operator count");
  }
  if (!Array.isArray(operators.topClusters) || operators.topClusters.length === 0) {
    problems.push("operators split names no top payee clusters");
  } else {
    for (const cluster of operators.topClusters) {
      if (!(cluster.operators > 0) || cluster.operators > operators.split.operators) {
        problems.push(`operator cluster ${cluster.payee} has an impossible operator count`);
      }
    }
  }
  if (!/tenants/.test(operators.line)) problems.push("operators line does not say tenants");
  if (/\b(sellers|teams)\b/i.test(operators.line)) problems.push("operators line calls tenant counts sellers or teams");
  if (!operators.line.includes("2,260")) problems.push("operators line omits the 2,260 distinct payees");

  // R449 — map coverage, with the zero address excluded from value.
  if (!isDate(mapCoverage.measuredOn)) problems.push("map coverage has no measuredOn date");
  if (!isIsoDateTime(mapCoverage.sweepAt)) problems.push("map coverage has no sweep timestamp");
  if (!isIsoDateTime(mapCoverage.hour.from) || !isIsoDateTime(mapCoverage.hour.to)) {
    problems.push("map coverage hour has no bounds");
  }
  if (!(mapCoverage.hour.fromBlock < mapCoverage.hour.toBlock)) problems.push("map coverage block range is empty");
  if (!(mapCoverage.hour.transfers > 0)) problems.push("map coverage hour transfers is not positive");
  if (mapCoverage.coverage.censusInMap + mapCoverage.coverage.recoveredBeyondMap !== mapCoverage.coverage.censusPayees) {
    problems.push("map coverage in-map plus beyond does not equal census payees");
  }
  if (mapCoverage.coverage.mappedPayees + mapCoverage.coverage.recoveredBeyondMap !== mapCoverage.coverage.watchedPayees) {
    problems.push("map coverage mapped plus beyond does not equal watched payees");
  }
  if (mapCoverage.coverage.hostsBeyondMap > mapCoverage.coverage.hostsWithPayee) {
    problems.push("map coverage beyond hosts exceed hosts with a payee");
  }
  const hour = mapCoverage.hour;
  if (hour.mapped826.payees !== mapCoverage.coverage.mappedPayees) problems.push("mapped-826 payee count differs from the map");
  if (hour.recovered1588.payees !== mapCoverage.coverage.recoveredBeyondMap) {
    problems.push("recovered-1588 payee count differs from the beyond-map count");
  }
  if (hour.extended2414.payees !== mapCoverage.coverage.watchedPayees) {
    problems.push("extended payee count differs from watched payees");
  }
  if (hour.mapped826.transfers + hour.recovered1588.transfersAdded !== hour.extended2414.transfers) {
    problems.push("map coverage mapped transfers plus added transfers does not equal the extended count");
  }
  if (!(hour.extended2414.shareByCountPct > hour.mapped826.shareByCountPct)) {
    problems.push("extended map share does not exceed the mapped share");
  }
  if (hour.mapped826.shareByCountPct <= 0 || hour.extended2414.shareByCountPct >= 100) {
    problems.push("map coverage share is outside 0..100");
  }
  if (hour.zeroAddress.excludedFromValue !== true) {
    problems.push("map coverage must exclude the zero address from value");
  }
  if (hour.zeroAddress.address.toLowerCase() !== "0x0000000000000000000000000000000000000000") {
    problems.push("map coverage zero address is not 0x0000…0000");
  }
  if (!(hour.zeroAddress.usd > 0) || !(hour.zeroAddress.transfers > 0)) {
    problems.push("map coverage zero-address transfer is not positive");
  }
  if (hour.extended2414.usdExcludingZeroAddress >= hour.extended2414.usdIncludingZeroAddress) {
    problems.push("map coverage value excluding the zero address is not smaller");
  }
  if (Math.abs(
    hour.extended2414.usdIncludingZeroAddress -
      hour.zeroAddress.usd -
      hour.extended2414.usdExcludingZeroAddress
  ) > 1) {
    problems.push("map coverage value does not subtract the zero address");
  }
  if (!/zero address/i.test(mapCoverage.note) || !/not a seller/i.test(hour.zeroAddress.label)) {
    problems.push("map coverage does not name the zero address as not a seller");
  }

  // R491 — x402scan /all is 1-day; same-day parity is the comparison.
  if (!isDate(parity.measuredOn)) problems.push("parity block has no measuredOn date");
  if (parity.day !== "2026-12-16" || parity.x402stats.day !== "2026-12-16") {
    problems.push("parity blocks are not on the same day");
  }
  if (parity.day > parity.measuredOn) problems.push("parity day is after the read date");
  if (!/1-day/i.test(parity.x402scan.window)) problems.push("x402scan window is not labelled 1-day");
  if (!/1-day/i.test(parity.note) || !/window/i.test(parity.note)) {
    problems.push("parity note does not state the window difference");
  }
  if (!(parity.x402scan.transactions > 0) || !(parity.x402stats.transactions > 0)) {
    problems.push("parity transactions is not positive");
  }
  if (!(parity.x402scan.sellers > 0) || !(parity.x402stats.sellers > 0)) problems.push("parity sellers is not positive");
  if (!(parity.x402scan.amountUsd > 0) || !(parity.x402stats.volumeUsd > 0)) problems.push("parity volume is not positive");
  if (!(parity.x402scan.buyers > 0) || !(parity.x402stats.buyers > 0)) problems.push("parity buyers is not positive");
  if (Math.abs(parity.x402scan.amountMicroUsdc / 1e6 - parity.x402scan.amountUsd) > 1) {
    problems.push("x402scan micro-USDC total does not convert to the stated dollars");
  }
  const txAgreement = agreementPercent(parity.x402scan.transactions, parity.x402stats.transactions);
  const sellerAgreement = agreementPercent(parity.x402scan.sellers, parity.x402stats.sellers);
  const volumeAgreement = agreementPercent(parity.x402scan.amountUsd, parity.x402stats.volumeUsd);
  if (!(txAgreement >= 90)) problems.push(`parity transactions agreement ${txAgreement.toFixed(1)}% is below 90%`);
  if (!(sellerAgreement >= 90)) problems.push(`parity sellers agreement ${sellerAgreement.toFixed(1)}% is below 90%`);
  if (!(volumeAgreement >= 75)) problems.push(`parity volume agreement ${volumeAgreement.toFixed(1)}% is below 75%`);

  // R492 / #1698 — facilitator shares swing; our tx-sender join is the second line, not 100% unattributed.
  if (!isDate(facilitators.measuredOn)) problems.push("facilitator block has no measuredOn date");
  if (!isIsoDateTime(facilitators.live.readAt)) problems.push("facilitator live split has no read timestamp");
  if (facilitators.live.windowDays !== 30) problems.push("facilitator live split is not a 30-day window");
  const total = (pct: number, others: number[]) => pct + others.reduce((sum, value) => sum + value, 0);
  const novOthers = Object.values(facilitators.reports.nov2026.others);
  const decOthers = Object.values(facilitators.reports.dec2026.others);
  const novTotal = total(facilitators.reports.nov2026.coinbasePct + facilitators.reports.nov2026.fluxaPct, novOthers);
  const decTotal = total(facilitators.reports.dec2026.coinbasePct + facilitators.reports.dec2026.fluxaPct, decOthers);
  const liveTotal = total(
    facilitators.live.coinbase.sharePct + facilitators.live.fluxa.sharePct,
    facilitators.live.others.map((row) => row.sharePct),
  );
  if (novTotal < 95 || novTotal > 101) problems.push(`November facilitator shares add to ${novTotal}%`);
  if (decTotal < 95 || decTotal > 101) problems.push(`December facilitator shares add to ${decTotal}%`);
  if (liveTotal < 99 || liveTotal > 101) problems.push(`live facilitator shares add to ${liveTotal}%`);
  if (Math.abs(facilitators.reports.dec2026.fluxaPct - facilitators.reports.nov2026.fluxaPct) < 30) {
    problems.push("facilitator fluxa swing is not documented");
  }
  if (Math.abs(facilitators.reports.dec2026.coinbasePct - facilitators.reports.nov2026.coinbasePct) < 30) {
    problems.push("facilitator coinbase swing is not documented");
  }
  const ours = facilitators.ourAttribution;
  if (!isDate(ours.readOn)) problems.push("our attribution block has no readOn date");
  if (!(ours.transfers7d > 0) || !(ours.usdc > 0)) problems.push("our facilitator attribution totals are not positive");
  if (!(ours.attributedTransfers7d > 0)) problems.push("our facilitator attribution claims no attributed transfers");
  if (ours.attributedTransfers7d + ours.selfSettledTransfers7d + ours.unattributedTransfers7d !== ours.transfers7d) {
    problems.push("our facilitator attribution buckets do not add up to transfers7d");
  }
  const usdcSum = ours.attributedUsdc + ours.selfSettledUsdc + ours.unattributedUsdc;
  if (Math.abs(usdcSum - ours.usdc) > 0.01) problems.push("our facilitator attribution USDC buckets do not add up to usdc");
  const shareSum = ours.attributedPct + ours.selfSettledPct + ours.unattributedPct;
  if (Math.abs(shareSum - 100) > 0.2) problems.push(`our facilitator attribution shares add to ${shareSum}%`);
  if (!/not a trend/i.test(facilitators.note) || !/single-source/i.test(facilitators.note)) {
    problems.push("facilitator note does not state no-trend and single-source");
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
