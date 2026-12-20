import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import BeforePayloadPage from "@/app/before-payload/page";
import {
  BEFORE_PAYLOAD,
  beforePayloadProblems,
  deriveBeforePayload,
  oneDecimalPercent,
  percentOf,
  wholeDollars,
  wholePercent,
} from "@/lib/before-payload";
import { CHECKED_SELLERS } from "@/lib/checked-sellers";
import { LISTS } from "@/lib/lists.generated";

/**
 * #1512, refreshed #1550 — the pre-event record is dated, before the event, sourced, honest about no travel
 * spend, carries the four 2026-12-17 findings, has dropped the three weak claims, and every number
 * re-derives from the bytes it names.
 */
const html = renderToStaticMarkup(createElement(BeforePayloadPage));
const figures = deriveBeforePayload();

function attribute(markup: string, name: string): string | null {
  const match = new RegExp(`${name}="([^"]*)"`).exec(markup);
  return match?.[1] ?? null;
}

describe("the pre-event record is publishable", () => {
  it("passes its own guard", () => {
    expect(beforePayloadProblems()).toEqual([]);
  });

  it("carries the measurement date, the market date, the publication date and the future event", () => {
    expect(html).toContain("2026-12-17");
    expect(html).toContain("2026-12-16");
    expect(attribute(html, "data-no-travel-spend")).toBe("true");
    expect(html).toContain("No travel spend is planned.");
    expect(html).toContain("not attending x402 Payload North America 2027");
    expect(html.toLowerCase()).not.toContain("we will be at");
    expect(html.toLowerCase()).not.toContain("countdown");
  });

  it("links to the event with its dates and location", () => {
    const event = BEFORE_PAYLOAD.record.event;
    expect(event.url).toBe("https://events.linuxfoundation.org/x402-payload-north-america/");
    expect(html).toContain(`href="${event.url}"`);
    expect(html).toContain("February 8–9, 2027");
    expect(html).toContain("San Francisco");
  });
});

describe("the two market figures carry sources and checkable fields", () => {
  it("renders x402stats' 30-day raw and organic volumes with the derived share and denominator", () => {
    expect(html).toContain("$2,114,080");
    expect(html).toContain("$1,573,965");
    expect(html).toContain("74%");
    expect(html).toContain("74.45%");
    expect(html).toContain("81 of 12,594");
    expect(html).toContain("$0.04");
    expect(attribute(html, "data-x402stats-raw")).toBe("2114080");
    expect(attribute(html, "data-x402stats-organic")).toBe("1573965");
    expect(attribute(html, "data-x402stats-organic-share")).toBe("74%");
    expect(html).toContain("https://x402stats.io/api/stats");
    expect(html).toContain("https://x402stats.io/methodology");
    expect(html).toContain("snapshot.volumeUsd");
    expect(html).toContain("snapshot.organicVolumeUsd");
  });

  it("renders our 7-day counted income, providers, transfers and payer addresses with the source row", () => {
    expect(html).toContain("$988,248");
    expect(html).toContain("5,801");
    expect(html).toContain("3,941,661");
    expect(html).toContain("48,708");
    expect(attribute(html, "data-observatory-income")).toBe("988248");
    expect(attribute(html, "data-observatory-providers")).toBe("5801");
    expect(attribute(html, "data-observatory-transfers")).toBe("3941661");
    expect(attribute(html, "data-observatory-payers")).toBe("48708");
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    expect(html).toContain("income7dCounted");
    expect(html).toContain("api.cleave.fi");
  });

  it("re-derives both figures from the committed source fields", () => {
    const snapshot = BEFORE_PAYLOAD.x402stats.snapshot;
    expect(wholeDollars(snapshot.volumeUsd)).toBe(2114080);
    expect(wholeDollars(snapshot.organicVolumeUsd)).toBe(1573965);
    expect(wholePercent(percentOf(snapshot.organicVolumeUsd, snapshot.volumeUsd))).toBe("74%");
    expect(percentOf(snapshot.organicVolumeUsd, snapshot.volumeUsd).toFixed(2)).toBe("74.45");
    expect(snapshot.sellers).toBe(12594);
    expect(snapshot.organicSellers).toBe(81);
    expect(snapshot.windowDays).toBe(30);

    const row = BEFORE_PAYLOAD.observatory.row;
    expect(row.at).toBe("2026-12-16");
    expect(row.window).toBe("7 days");
    expect(row.providers).toBe(5801);
    expect(row.transfers7d).toBe(3941661);
    expect(row.payerAddresses7d).toBe(48708);
    expect(row.income7dCounted).toBe(988248);
    expect(row.income7dCounted).not.toBe(row.income7dNaive);
    expect(row.excludedProviders.map((provider) => provider.host)).toEqual(["api.cleave.fi"]);

    expect(figures.x402stats.rawUsd).toBe(2114080);
    expect(figures.x402stats.organicUsd).toBe(1573965);
    expect(figures.observatory.providers).toBe(5801);
    expect(figures.observatory.incomeCountedUsd).toBe(988248);
  });

  it("drops the three unsupported claims: both top-10 shares and the unsourced preflight sentence", () => {
    expect(html).not.toContain("Top-10 share");
    expect(html).not.toContain("top-10 share");
    expect(html).not.toContain("89.4%");
    expect(html).not.toContain("64.4%");
    expect(html).not.toContain("The checkable unit is the payment before it signs");
    expect(html).not.toContain("data-x402stats-top10");
    expect(html).not.toContain("data-observatory-top10");
    expect(html).not.toContain("data-concentration-denominators");
    expect("top10SharePercent" in figures.x402stats).toBe(false);
    expect("top10SharePercent" in figures.observatory).toBe(false);
  });

  it("prints no visible undefined, null, NaN or [object Object]", () => {
    expect(html).not.toMatch(/\bundefined\b/i);
    expect(html).not.toMatch(/\bNaN\b/);
    expect(html).not.toContain("[object Object]");
    expect(html).not.toMatch(/>\s*null\s*</i);
  });
});

describe("the four 2026-12-17 findings are added with their caveats", () => {
  const operators = BEFORE_PAYLOAD.operators;
  const mapCoverage = BEFORE_PAYLOAD.mapCoverage;
  const parity = BEFORE_PAYLOAD.parity;
  const facilitators = BEFORE_PAYLOAD.facilitators;

  it("states the operator count as 4,367 tenants with 2,260 distinct payees, never sellers or teams", () => {
    expect(operators.split.operators).toBe(4367);
    expect(operators.split.workerTenants).toBe(1295);
    expect(operators.split.workerAccounts).toBe(433);
    expect(operators.split.operatorsWithPayee).toBe(3170);
    expect(operators.split.operatorsWithoutPayee).toBe(1197);
    expect(operators.split.distinctPayees).toBe(2260);
    expect(operators.split.sharedPayees).toBe(251);
    expect(operators.split.sharedPayeeCoverage).toBe(1250);
    expect(operators.split.workersCollapsedOperators).toBe(3505);
    expect(attribute(html, "data-operators-tenants")).toBe("4367");
    expect(attribute(html, "data-operators-payees")).toBe("2260");
    expect(attribute(html, "data-operators-workers")).toBe("1295:433");
    expect(html).toContain("4,367 operator tenants");
    expect(html).toContain("1,295");
    expect(html).toContain("433");
    expect(html).toContain("3,170");
    expect(html).toContain("2,260");
    expect(html).toContain("1,197");
    expect(html).toContain("282");
    expect(html).toContain("84");
    expect(html).toContain("68");
    expect(html.toLowerCase()).not.toContain("4,367 sellers");
    expect(html.toLowerCase()).not.toContain("4,367 teams");
  });

  it("states the map coverage with the 1,588 beyond and excludes the zero address from value", () => {
    expect(mapCoverage.coverage.censusPayees).toBe(2304);
    expect(mapCoverage.coverage.mappedPayees).toBe(826);
    expect(mapCoverage.coverage.censusInMap).toBe(716);
    expect(mapCoverage.coverage.recoveredBeyondMap).toBe(1588);
    expect(mapCoverage.coverage.hostsWithPayee).toBe(4037);
    expect(mapCoverage.coverage.hostsBeyondMap).toBe(2644);
    expect(mapCoverage.hour.recovered1588.transfersAdded).toBe(830);
    expect(mapCoverage.hour.zeroAddress.excludedFromValue).toBe(true);
    expect(attribute(html, "data-map-census")).toBe("2304");
    expect(attribute(html, "data-map-beyond")).toBe("1588");
    expect(attribute(html, "data-map-hosts")).toBe("2644:4037");
    expect(attribute(html, "data-map-share")).toBe("4.2891");
    expect(html).toContain("2,304");
    expect(html).toContain("1,588");
    expect(html).toContain("2,644 of 4,037");
    expect(html).toContain("3.6533%");
    expect(html).toContain("4.2891%");
    expect(html).toContain("830");
    expect(html).toContain("0x0 — not a seller");
    expect(html).toContain("0x0000000000000000000000000000000000000000");
    expect(html).toContain("$659,660.86");
    expect(html).toContain("excluded from value");
    expect(html).toContain("$259.19");
  });

  it("states same-day x402scan parity and that the gap is the 30-day vs 1-day window", () => {
    expect(parity.x402scan.window).toContain("1-day");
    expect(parity.x402scan.transactions).toBe(196474);
    expect(parity.x402stats.transactions).toBe(209970);
    expect(parity.x402scan.sellers).toBe(2245);
    expect(parity.x402stats.sellers).toBe(2301);
    expect(parity.x402scan.amountUsd).toBe(33408);
    expect(parity.x402stats.volumeUsd).toBe(41110);
    expect(parity.x402scan.buyers).toBe(4612);
    expect(parity.x402stats.buyers).toBe(7997);
    expect(attribute(html, "data-parity-transactions")).toBe("93.6");
    expect(attribute(html, "data-parity-sellers")).toBe("97.6");
    expect(attribute(html, "data-parity-volume")).toBe("81.3");
    expect(attribute(html, "data-parity-buyers")).toBe("57.7");
    expect(html).toContain("93.6%");
    expect(html).toContain("97.6%");
    expect(html).toContain("81.3%");
    expect(html).toContain("57.7%");
    expect(html).toContain("63.3×");
    expect(html).toContain("196,474");
    expect(html).toContain("209,970");
    expect(html).toContain("$33,408");
    expect(html).toContain("$41,110");
    expect(html).toContain("not a population gap");
    expect(html.toLowerCase()).not.toContain("1/60");
  });

  it("states the facilitator share swings as dated snapshots and our tx-sender join split", () => {
    expect(facilitators.reports.nov2026.fluxaPct).toBe(54);
    expect(facilitators.reports.nov2026.coinbasePct).toBe(37);
    expect(facilitators.reports.dec2026.coinbasePct).toBe(78);
    expect(facilitators.reports.dec2026.fluxaPct).toBe(16);
    expect(facilitators.live.coinbase.sharePct).toBe(70.6);
    expect(facilitators.live.fluxa.sharePct).toBe(24.6);
    expect(facilitators.ourAttribution.attributedPct).toBe(98.5);
    expect(facilitators.ourAttribution.attributedTransfers7d).toBe(214589);
    expect(facilitators.ourAttribution.selfSettledTransfers7d).toBe(868);
    expect(facilitators.ourAttribution.unattributedTransfers7d).toBe(2348);
    expect(facilitators.ourAttribution.operators[0]).toMatchObject({ operator: "Coinbase", transfers7d: 205935 });
    expect(facilitators.ourAttribution.operators.find((row) => row.operator === "FluxA")).toMatchObject({ transfers7d: 0 });
    expect(attribute(html, "data-facilitators-nov")).toBe("54:37");
    expect(attribute(html, "data-facilitators-dec")).toBe("78:16");
    expect(attribute(html, "data-facilitators-live")).toBe("70.6:24.6");
    expect(attribute(html, "data-facilitators-ours")).toBe("98.5");
    expect(html).toContain("54% / 37%");
    expect(html).toContain("78% / 16%");
    expect(html).toContain("70.6% / 24.6%");
    expect(html).toContain("98.5%");
    expect(html).toContain("217,805");
    expect(html).toContain("$15,292.26");
    expect(html).toContain("does not reproduce x402stats");
    expect(html).toContain("single-source citation");
    expect(html).toContain("not a direction");
    expect(html).toContain("not a trend");
    expect(html.toLowerCase()).not.toContain("fluxa took over");
    expect(html.toLowerCase()).not.toContain("coinbase is losing");
  });
});

describe("the safety findings are re-derived from the committed captures", () => {
  it("matches the deny-list coverage block on /lists", () => {
    const deny = BEFORE_PAYLOAD.safety.denyListCoverage;
    expect(deny.uniqueAddresses).toBe(LISTS.coverage.numerator);
    expect(deny.lists).toBe(LISTS.coverage.perList.length);
    expect(deny.cataloguePayees).toBe(LISTS.coverage.denominator);
    expect(deny.coveragePercent).toBeCloseTo(LISTS.coverage.percent, 10);
    expect(deny.catalogueSnapshot).toBe(LISTS.coverage.catalogueSnapshot.replace(/\.json$/, ""));
    expect(deny.generatedAt).toBe(LISTS.generatedAt);
    expect(html).toContain("230 unique addresses");
    expect(html).toContain("1,573 distinct payees");
    expect(html).toContain("14.6%");
  });

  it("matches the checked-sellers probe record on /lists", () => {
    const probe = BEFORE_PAYLOAD.safety.checkedSellers;
    expect(probe.verifiedOn).toBe(CHECKED_SELLERS.verifiedOn);
    expect(probe.topEntries).toBe(CHECKED_SELLERS.aggregate.topEntries);
    expect(probe.correct402).toBe(CHECKED_SELLERS.aggregate.result.correct402);
    expect(probe.no402).toBe(CHECKED_SELLERS.aggregate.result.no402);
    expect(probe.error).toBe(CHECKED_SELLERS.aggregate.result.error);
    expect(probe.priceCompared).toBe(CHECKED_SELLERS.aggregate.result.priceCompared);
    expect(probe.priceMatched).toBe(CHECKED_SELLERS.aggregate.result.priceMatched);
    expect(probe.correct402 + probe.no402 + probe.error).toBe(probe.topEntries);
    expect(html).toContain("95 returned a correct 402");
    expect(html).toContain("4 returned no 402");
    expect(html).toContain("1 errored");
  });
});

describe("the guard refuses a record that would misreport the position", () => {
  const doctored = () => structuredClone(BEFORE_PAYLOAD) as typeof BEFORE_PAYLOAD;

  it("refuses a record published on or after the event start", () => {
    const record = doctored();
    record.record.publishedOn = "2027-02-08";
    expect(beforePayloadProblems(record).join(" ")).toMatch(/not before the event start/);
  });

  it("refuses a market date after the record date", () => {
    const record = doctored();
    record.record.marketMeasuredOn = "2026-12-18";
    expect(beforePayloadProblems(record).join(" ")).toMatch(/market measured .* after the record date/);
  });

  it("refuses a record that implies attendance or travel spend", () => {
    const record = doctored();
    record.record.travel.attending = true;
    record.record.travel.travelSpendUsd = 299;
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/attending must be false/);
    expect(problems).toMatch(/travelSpendUsd must be 0/);
  });

  it("refuses a counted total that equals the naive one", () => {
    const record = doctored();
    record.observatory.row.income7dCounted = record.observatory.row.income7dNaive;
    expect(beforePayloadProblems(record).join(" ")).toMatch(/outlier was not excluded/);
  });

  it("refuses an event link that is not https and a probe whose outcomes do not add up", () => {
    const record = doctored();
    record.record.event.url = "http://example.com/payload";
    record.safety.checkedSellers.correct402 = 94;
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/event link is not an https URL/);
    expect(problems).toMatch(/do not add up/);
  });

  it("refuses calling 4,367 operator tenants sellers or teams, or a broken workers.dev collapse", () => {
    const record = doctored();
    record.operators.line = record.operators.line.replace("operator tenants", "sellers");
    record.operators.split.workersCollapsedOperators = 4367;
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/sellers or teams/);
    expect(problems).toMatch(/workers\.dev collapse/);
  });

  it("refuses a map coverage that sums wrong or keeps the zero address in value", () => {
    const record = doctored();
    record.mapCoverage.hour.recovered1588.transfersAdded = 999;
    record.mapCoverage.hour.zeroAddress.excludedFromValue = false;
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/does not equal the extended count/);
    expect(problems).toMatch(/must exclude the zero address/);
  });

  it("refuses a parity window that is not 1-day or is read on another day", () => {
    const record = doctored();
    record.parity.x402scan.window = "30-day total";
    record.parity.day = "2026-12-17";
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/not labelled 1-day/);
    expect(problems).toMatch(/not on the same day/);
  });

  it("refuses a facilitator attribution whose buckets do not add up or omits no-trend and single-source", () => {
    const record = doctored();
    record.facilitators.ourAttribution.attributedTransfers7d = 0;
    record.facilitators.ourAttribution.unattributedPct = 99;
    record.facilitators.note = "Facilitator shares only.";
    const problems = beforePayloadProblems(record).join(" ");
    expect(problems).toMatch(/claims no attributed transfers/);
    expect(problems).toMatch(/buckets do not add up/);
    expect(problems).toMatch(/shares add to/);
    expect(problems).toMatch(/no-trend and single-source/);
  });
});

/**
 * #1696 / R638 — the counted income is payee receipts, not API sales. The page publishes both numbers,
 * names `developers.ethos.network` as the large-value treasury case that moved the number, and the guard
 * refuses a record that drops the separation or misstates the case.
 */
describe("the counted income is labelled payee receipts vs API sales (#1696)", () => {
  const doctored = () => structuredClone(BEFORE_PAYLOAD) as typeof BEFORE_PAYLOAD;
  const classification = BEFORE_PAYLOAD.observatory.incomeClassification;
  const payee = classification.largeValuePayees[0];

  it("separates payee receipts, API sales and the large-value treasury receipts from the source bytes", () => {
    expect(payee.host).toBe("developers.ethos.network");
    expect(payee.largeValueAddress).toBe(true);
    expect(payee.income7dUsd).toBeCloseTo(391432.94, 2);
    expect(payee.income7dUsdExact).toBeCloseTo(391432.942195, 6);
    expect(payee.countedIncomeUsd).toBe(988248);
    expect(payee.shareOfCountedPct).toBe(39.6);
    expect(payee.withoutPayeeUsd).toBe(596815);
    expect(payee.transfers7d).toBe(47);
    expect(payee.payers7d).toBe(9);
    expect(payee.avgPerPayerUsd).toBe(43492);
    expect(payee.avgPerTransferUsd).toBe(8328);
    expect(payee.listPriceUsd).toBe(0.001);
    expect(payee.treasuryTransferUsd).toBeCloseTo(391432.9, 2);
    expect(payee.apiSalesUsd).toBeCloseTo(0.042195, 6);
    expect(payee.onChain.treasurySafeThreshold).toBe("3-of-5");
    expect(payee.onChain.payeeSafeThreshold).toBe("2-of-3");
    expect(payee.onChain.relayExecutorName).toBe("SafeRelayExecutor");
    expect(payee.onChain.at).toBe("2026-12-15T00:01:27Z");
    expect(payee.onChain.x402Transfers).toBe(47);
    expect(payee.x402List.windowDays).toBe(30);
    expect(payee.x402List.usd).toBe(0.161);
    expect(payee.x402List.transactions).toBe(161);
    expect(payee.x402List.maxSettlementUsd).toBe(0.001);
    expect(figures.observatory.payeeReceiptsUsd).toBe(988248);
    expect(figures.observatory.apiSalesUsd).toBe(596815);
    expect(figures.observatory.treasuryReceiptsUsd).toBeCloseTo(391432.94, 2);
    expect(figures.observatory.largeValueSharePct).toBeCloseTo(39.61, 1);
  });

  it("renders payee receipts and API sales separately and names the one Safe-to-Safe transfer + $0.042 x402", () => {
    expect(attribute(html, "data-observatory-income")).toBe("988248");
    expect(attribute(html, "data-observatory-api-sales")).toBe("596815");
    expect(attribute(html, "data-large-value-payee")).toBe("developers.ethos.network");
    expect(attribute(html, "data-api-sales-without-large-value")).toBe("596815");
    expect(html).toContain("Payee receipts · 7d (counted income)");
    expect(html).toContain("API sales · 7d (excl. large-value treasury)");
    expect(html).toContain("Payee receipts vs API sales");
    expect(html).toContain("developers.ethos.network");
    expect(html).toContain("$391,432.94");
    expect(html).toContain("39.6% of the $988,248 payee receipts");
    expect(html).toContain("$596,815");
    expect(html).toContain("$391,432.90");
    expect(html).toContain("one Safe-to-Safe treasury transfer");
    expect(html).toContain("3-of-5 Safe");
    expect(html).toContain(payee.onChain.treasurySafe);
    expect(html).toContain("SafeRelayExecutor");
    expect(html).toContain(payee.onChain.relayExecutor);
    expect(html).toContain("2-of-3 payee Safe");
    expect(html).toContain(payee.onChain.payeeSafe);
    expect(html).toContain("2026-12-15T00:01:27Z");
    expect(html).toContain("47 x402-scale transfers");
    expect(html).toContain("$0.042195");
    expect(html).toContain("largeValueAddress: true");
    expect(html).toContain("$43,492");
    expect(html).toContain("$20,000");
    expect(html).toContain("$0.161");
    expect(html).toContain("161 transactions");
    expect(html).toContain("$0.001");
    expect(html.toLowerCase()).not.toContain("synthetic");
    expect(html.toLowerCase()).not.toContain("fake");
  });

  it("refuses a record that drops the separation, misstates the case, or drops the treasury rule", () => {
    const noClassification = doctored();
    delete (noClassification.observatory as { incomeClassification?: unknown }).incomeClassification;
    expect(beforePayloadProblems(noClassification).join(" ")).toMatch(/no incomeClassification/);

    const notTreasury = doctored();
    notTreasury.observatory.incomeClassification.largeValuePayees[0].largeValueAddress = false;
    expect(beforePayloadProblems(notTreasury).join(" ")).toMatch(/not flagged largeValueAddress: true/);

    const wrongShare = doctored();
    wrongShare.observatory.incomeClassification.largeValuePayees[0].shareOfCountedPct = 12.3;
    expect(beforePayloadProblems(wrongShare).join(" ")).toMatch(/share of counted income does not match/);

    const wrongSafes = doctored();
    wrongSafes.observatory.incomeClassification.largeValuePayees[0].onChain.treasurySafeThreshold = "1-of-2";
    expect(beforePayloadProblems(wrongSafes).join(" ")).toMatch(/thresholds are not 3-of-5 and 2-of-3/);

    const wrongSales = doctored();
    wrongSales.observatory.incomeClassification.largeValuePayees[0].apiSalesUsd = 391432.9;
    expect(beforePayloadProblems(wrongSales).join(" ")).toMatch(/treasury transfer plus API sales/);

    const wrongList = doctored();
    wrongList.observatory.incomeClassification.largeValuePayees[0].x402List.transactions = 16;
    expect(beforePayloadProblems(wrongList).join(" ")).toMatch(/x402-list total exceeds/);
  });
});
