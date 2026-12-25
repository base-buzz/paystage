/**
 * The pre-event record for x402 {payload} North America 2027 (#1512, refreshed #1550, #1680).
 *
 * Two independent market figures, each with the exact source fields and a date, the dated safety findings
 * a reader can check from committed files, and the four 2026-12-16/17 findings that passed the R496 claim
 * audit. After #1680 the observatory carries its 2026-12-19 row beside the 2026-12-16 row, the counted
 * income carries the `developers.ethos.network` caveat (39.9% of the 12-19 total; 39.6% of 12-16), and
 * the deny-list matches are printed against the 2026-12-16 tracked EVM payee collection (0 of 2,463), the
 * 230 listed addresses split into 228 real addresses + 2 structural placeholders, and the historical
 * 2026-12-16 payee collection (230/2,570 = 8.95%) and the current collection (230/2,997 = 7.67%). The page derives every displayed figure from
 * `before-payload.source.json`; nothing is typed into the JSX.
 *
 * x402stats' unfiltered top-10 share (a raw-wallet share that includes facilitator settlement flow, not a
 * seller concentration — R494) and the unsourced product sentence about preflight stay dropped. The
 * observatory's top-10 host share is carried only as what it is: the top ten hostnames' share of 7-day
 * transfer count, including the excluded `api.cleave.fi` outlier and duplicate payees (R494). This module
 * is deliberately pure and does no `en-US` count formatting (the page formats, the hostile-reader count
 * registry stays honest).
 */

import RAW from "@/lib/before-payload.source.json";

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
    audit?: {
      research: string;
      measuredOn: string;
      note: string;
    };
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
      definitions?: { transfers7d?: string; income7dUsd?: string };
      transfers7dReproduction?: { label?: string; ratioChainOverSource?: number; sourceOverChain?: number; measuredAt?: string };
      snapshot?: string;
      snapshotSha256?: string;
      snapshotRows?: number;
    };
    previousRow?: {
      at: string;
      window: string;
      providers: number;
      transfers7d: number;
      payerAddresses7d: number;
      income7dCounted: number;
      income7dNaive: number;
      excludedProviders: Array<{ host: string; income7dUsd: number }>;
      concentration?: { top10Share: number };
      snapshot?: string;
      snapshotSha256?: string;
      snapshotRows?: number;
    };
    incomeCaveat?: {
      host: string;
      research: string;
      measuredOn: string;
      largeValueAddress: boolean;
      transfers7d: number;
      payerAddresses7d: number;
      income7dUsd: number;
      avgPerTransferUsd: number;
      listPriceUsd: number;
      shareOfCountedPct: number;
      withoutHostUsd: number;
      onChain?: {
        research: string;
        measuredOn: string;
        safeToSafeUsd: number;
        smallTransfersUsd: number;
        note: string;
      };
      previous?: {
        at: string;
        transfers7d: number;
        payerAddresses7d: number;
        income7dUsd: number;
        avgPerTransferUsd: number;
        shareOfCountedPct: number;
        withoutHostUsd: number;
      };
      note: string;
    };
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
      transfers1h: number;
      mapped826: { payees: number; transfers1h: number; shareByCountPct: number };
      extended2414: {
        payees: number;
        transfers1h: number;
        shareByCountPct: number;
        usdIncludingZeroAddress: number;
        usdExcludingZeroAddress: number;
      };
      recovered1588: { payees: number; transfersAdded: number; shareOfExtendedCountPct: number; shareOfAllTransfersPp: number };
      zeroAddress: {
        address: string;
        label: string;
        transfers1h: number;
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
      denominatorSource: string;
      denominatorDate: string;
      denominatorKind: string;
      generatedAt: string;
      listSize: number;
      /** #1711: the 230 unique addresses are 228 real addresses + 2 structural placeholders (the zero and 0x…dEaD). */
      realAddresses: number;
      structuralPlaceholders: number;
      placeholderList: string[];
      lists: number;
      matchedPayees: number;
      denominator: number;
      collectionPayees: number;
      nonEvmExcluded: number;
      sizePercent: number;
      payeeCollection?: {
        sourceFile: string;
        computedAt: string;
        payees: number;
        coveragePercent: number;
        note?: string;
      };
      currentCollection?: {
        sourceFile: string;
        computedAt: string;
        row?: number;
        payees: number;
        evm?: number;
        nonEvm?: number;
        coveragePercent: number;
      };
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
    top10Share: number | null;
    previous: {
      at: string;
      providers: number;
      transfers7d: number;
      payerAddresses7d: number;
      incomeCountedUsd: number;
      top10Share: number | null;
    } | null;
    incomeCaveat: NonNullable<BeforePayloadSource["observatory"]["incomeCaveat"]> | null;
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
  const previousRow = source.observatory.previousRow;
  const parity = source.parity;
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
      top10Share: row.concentration?.top10Share ?? null,
      previous: previousRow
        ? {
            at: previousRow.at,
            providers: previousRow.providers,
            transfers7d: previousRow.transfers7d,
            payerAddresses7d: previousRow.payerAddresses7d,
            incomeCountedUsd: previousRow.income7dCounted,
            top10Share: previousRow.concentration?.top10Share ?? null,
          }
        : null,
      incomeCaveat: source.observatory.incomeCaveat ?? null,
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
 * observation must carry its date beside its previous row, the two windows must be stated, the outlier must
 * still be excluded (counted never equals naive), the counted income must carry the `developers.ethos.network`
 * caveat with its without-it total and average-versus-list-price argument, the deny-list coverage must
 * carry the catalogue, historical and current payee-collection denominators, the 12-16/17 findings must add up to their
 * own denominators, and the dropped claims must not be presented as seller or trend claims.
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

  // #1680 — the 2026-12-19 row is carried beside the 2026-12-16 row, and the counted income must
  // carry the large-value provider caveat rather than stand as unqualified demand.
  if (!observatory.previousRow) {
    problems.push("observatory row has no previous row beside it (expected the 2026-12-16 row)");
  } else {
    const previous = observatory.previousRow;
    if (!isDate(previous.at)) problems.push("observatory previous row has no YYYY-MM-DD date");
    if (previous.at >= row.at) {
      problems.push(`observatory previous row ${previous.at} is not older than the current row ${row.at}`);
    }
    if (!(previous.providers > 0)) problems.push("observatory previous providers is not positive");
    if (!(previous.transfers7d > 0)) problems.push("observatory previous transfers is not positive");
    if (!(previous.income7dCounted > 0)) problems.push("observatory previous counted income is not positive");
    if (previous.income7dCounted === previous.income7dNaive) {
      problems.push("observatory previous counted income equals naive — the outlier was not excluded");
    }
  }

  const caveat = observatory.incomeCaveat;
  if (!caveat) {
    problems.push("observatory counted income carries no developers.ethos.network caveat");
  } else {
    if (caveat.host !== "developers.ethos.network") {
      problems.push("observatory income caveat does not name developers.ethos.network");
    }
    if (!isDate(caveat.measuredOn)) problems.push("observatory income caveat has no measuredOn date");
    if (!(caveat.income7dUsd > 0)) problems.push("observatory income caveat amount is not positive");
    if (!(caveat.income7dUsd < row.income7dCounted)) {
      problems.push("observatory income caveat amount is not below the counted total");
    }
    if (row.income7dCounted > 0 && caveat.income7dUsd > 0) {
      const caveatShare = percentOf(caveat.income7dUsd, row.income7dCounted);
      if (Math.abs(caveatShare - caveat.shareOfCountedPct) > 0.05) {
        problems.push(`observatory income caveat share ${caveat.shareOfCountedPct}% does not match the counted total`);
      }
    }
    if (Math.round(row.income7dCounted - caveat.income7dUsd) !== caveat.withoutHostUsd) {
      problems.push("observatory income caveat without-host total does not subtract the named provider");
    }
    if (!(caveat.transfers7d > 0) || !(caveat.payerAddresses7d > 0)) {
      problems.push("observatory income caveat transfer or payer count is not positive");
    }
    if (Math.round(caveat.income7dUsd / caveat.transfers7d) !== caveat.avgPerTransferUsd) {
      problems.push("observatory income caveat average per transfer does not divide the named amount");
    }
    if (!(caveat.listPriceUsd > 0)) problems.push("observatory income caveat list price is not positive");
    if (!(caveat.avgPerTransferUsd > caveat.listPriceUsd)) {
      problems.push("observatory income caveat average is not above the list price");
    }
    if (caveat.largeValueAddress !== true) {
      problems.push("observatory income caveat does not carry the source's largeValueAddress flag");
    }
    if (caveat.previous && observatory.previousRow) {
      const previousCaveat = caveat.previous;
      if (!isDate(previousCaveat.at)) problems.push("observatory income caveat previous row has no date");
      if (!(previousCaveat.transfers7d > 0) || !(previousCaveat.payerAddresses7d > 0)) {
        problems.push("observatory income caveat previous transfer or payer count is not positive");
      }
      if (Math.round(previousCaveat.income7dUsd / previousCaveat.transfers7d) !== previousCaveat.avgPerTransferUsd) {
        problems.push("observatory income caveat previous average does not divide the named amount");
      }
      if (!(previousCaveat.income7dUsd < observatory.previousRow!.income7dCounted)) {
        problems.push("observatory income caveat previous amount is not below the previous counted total");
      }
      const previousShare = percentOf(previousCaveat.income7dUsd, observatory.previousRow!.income7dCounted);
      if (Math.abs(previousShare - previousCaveat.shareOfCountedPct) > 0.05) {
        problems.push("observatory income caveat previous share does not match the previous counted total");
      }
      if (Math.round(observatory.previousRow!.income7dCounted - previousCaveat.income7dUsd) !== previousCaveat.withoutHostUsd) {
        problems.push("observatory income caveat previous without-host total does not subtract the named provider");
      }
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
  if (!(mapCoverage.hour.transfers1h > 0)) problems.push("map coverage hour transfers is not positive");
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
  if (hour.mapped826.transfers1h + hour.recovered1588.transfersAdded !== hour.extended2414.transfers1h) {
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
  if (!(hour.zeroAddress.usd > 0) || !(hour.zeroAddress.transfers1h > 0)) {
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
  if ("coveragePercent" in (deny as unknown as Record<string, unknown>)) {
    problems.push("safety deny-list still carries coveragePercent instead of matchedPayees and denominator");
  }
  if (!(deny.denominator > 0)) problems.push("safety deny-list EVM denominator is not positive");
  if (!(deny.listSize > 0)) problems.push("safety deny-list list size is not positive");
  if (!(deny.lists > 0)) problems.push("safety deny-list list count is not positive");
  if (!Number.isInteger(deny.realAddresses) || !Number.isInteger(deny.structuralPlaceholders)) {
    problems.push("safety deny-list real/placeholder split is not a pair of integers");
  }
  if (deny.realAddresses + deny.structuralPlaceholders !== deny.listSize) {
    problems.push("safety deny-list real addresses plus structural placeholders must equal the list size");
  }
  if (!Array.isArray(deny.placeholderList) || deny.placeholderList.length !== deny.structuralPlaceholders) {
    problems.push("safety deny-list placeholderList length must equal structuralPlaceholders");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deny.denominatorDate)) problems.push("safety deny-list denominator has no date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deny.generatedAt)) problems.push("safety deny-list generatedAt has no date");
  if (!Number.isInteger(deny.matchedPayees) || deny.matchedPayees < 0 || deny.matchedPayees > deny.listSize) {
    problems.push("safety deny-list matchedPayees is outside 0..listSize");
  }
  if (deny.matchedPayees !== 0) {
    problems.push("safety deny-list matchedPayees is nonzero but the published sentence states 0 matched payees");
  }
  if (!(deny.collectionPayees > 0)) problems.push("safety deny-list collection payee count is not positive");
  if (!Number.isInteger(deny.nonEvmExcluded) || deny.nonEvmExcluded < 0) {
    problems.push("safety deny-list non-EVM excluded count is not a non-negative integer");
  }
  if (deny.denominator !== deny.collectionPayees - deny.nonEvmExcluded) {
    problems.push("safety deny-list denominator must be the collection payees minus the non-EVM payees (the 107 non-EVM)");
  }
  if (!(deny.sizePercent > 0) || deny.sizePercent > 100) {
    problems.push("safety deny-list list-size percentage is outside 0..100");
  }
  if (Math.abs(deny.sizePercent - (deny.listSize / deny.denominator) * 100) > 0.01) {
    problems.push("safety deny-list list-size percentage is not listSize / denominator");
  }
  if (!deny.payeeCollection) {
    problems.push("safety deny-list coverage carries no payee-collection denominator");
  } else {
    const collection = deny.payeeCollection;
    if (!(collection.payees > 0)) problems.push("safety payee-collection denominator is not positive");
    if (!isIsoDateTime(collection.computedAt)) problems.push("safety payee collection has no computed timestamp");
    if (collection.payees > 0) {
      const collectionCoverage = percentOf(deny.listSize, collection.payees);
      if (Math.abs(collectionCoverage - collection.coveragePercent) > 1e-9) {
        problems.push("safety payee-collection coverage does not divide the listed addresses by that collection");
      }
    }
    const sizeCoverage = percentOf(deny.listSize, deny.denominator);
    if (!(collection.coveragePercent < sizeCoverage)) {
      problems.push("safety payee-collection coverage is not below the EVM list-size comparison");
    }
  }
  // #1680 follow-up — the committed collection has grown since 2026-12-16; the page must state the
  // coverage against the current denominator too, never present the historical 2,570 as today's count.
  const current = deny.currentCollection;
  if (!current) {
    problems.push("safety deny-list coverage carries no current payee-collection denominator");
  } else {
    if (!(current.payees > 0)) problems.push("safety current payee-collection denominator is not positive");
    if (!isIsoDateTime(current.computedAt)) problems.push("safety current payee collection has no computed timestamp");
    if (current.payees > 0) {
      const currentCoverage = percentOf(deny.listSize, current.payees);
      if (Math.abs(currentCoverage - current.coveragePercent) > 1e-9) {
        problems.push("safety current payee-collection coverage does not divide the listed addresses by that collection");
      }
    }
    if (current.evm !== undefined && current.nonEvm !== undefined && current.evm + current.nonEvm !== current.payees) {
      problems.push("safety current payee collection EVM and non-EVM counts do not add up");
    }
    const sizeCoverage = percentOf(deny.listSize, deny.denominator);
    if (!(current.coveragePercent < sizeCoverage)) {
      problems.push("safety current payee-collection coverage is not below the EVM list-size comparison");
    }
    if (deny.payeeCollection && Date.parse(current.computedAt) <= Date.parse(deny.payeeCollection.computedAt)) {
      problems.push("safety current payee collection is not newer than the 2026-12-16 historical collection");
    }
  }

  const probe = safety.checkedSellers;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(probe.verifiedOn)) problems.push("safety checked-seller probe has no date");
  if (probe.correct402 + probe.no402 + probe.error !== probe.topEntries) {
    problems.push("safety checked-seller outcomes do not add up to the top-100 sample");
  }
  if (probe.priceMatched > probe.priceCompared) problems.push("safety price matches exceed price comparisons");

  return problems;
}
