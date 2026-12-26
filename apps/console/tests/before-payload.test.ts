import { readFileSync } from "node:fs";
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
 * #1512, refreshed #1550 and #1680 — the pre-event record is dated, before the event, sourced, honest about
 * no travel spend, carries the 2026-12-19 observatory row beside the 2026-12-16 row and the
 * `developers.ethos.network` counted-income caveat, states the deny-list coverage against both
 * denominators, carries the four 2026-12-16/17 findings, and every number re-derives from the bytes it names.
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
    expect(html).toContain("2026-12-19");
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

  it("renders the 2026-12-19 observatory row beside the 2026-12-16 row", () => {
    expect(html).toContain("$980,706");
    expect(html).toContain("6,036");
    expect(html).toContain("3,039,428");
    expect(html).toContain("50,727");
    expect(html).toContain("$988,248");
    expect(html).toContain("5,801");
    expect(html).toContain("3,941,661");
    expect(html).toContain("71.88%");
    expect(html).toContain("64.42%");
    expect(attribute(html, "data-observatory-income")).toBe("980706");
    expect(attribute(html, "data-observatory-providers")).toBe("6036");
    expect(attribute(html, "data-observatory-transfers")).toBe("3039428");
    expect(attribute(html, "data-observatory-payers")).toBe("50727");
    expect(attribute(html, "data-observatory-rows")).toBe("2026-12-19:2026-12-16");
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
    expect(row.at).toBe("2026-12-19");
    expect(row.window).toBe("7 days");
    expect(row.providers).toBe(6036);
    expect(row.transfers7d).toBe(3039428);
    expect(row.payerAddresses7d).toBe(50727);
    expect(row.income7dCounted).toBe(980706);
    expect(row.income7dCounted).not.toBe(row.income7dNaive);
    expect(row.excludedProviders.map((provider) => provider.host)).toEqual(["api.cleave.fi"]);
    expect(row.concentration?.top10Share).toBeCloseTo(0.7187812970072001, 10);

    const previousRow = BEFORE_PAYLOAD.observatory.previousRow;
    expect(previousRow?.at).toBe("2026-12-16");
    expect(previousRow?.providers).toBe(5801);
    expect(previousRow?.transfers7d).toBe(3941661);
    expect(previousRow?.payerAddresses7d).toBe(48708);
    expect(previousRow?.income7dCounted).toBe(988248);
    expect(previousRow?.income7dCounted).not.toBe(previousRow?.income7dNaive);
    expect(previousRow?.concentration?.top10Share).toBeCloseTo(0.6442106512964966, 10);

    expect(figures.x402stats.rawUsd).toBe(2114080);
    expect(figures.x402stats.organicUsd).toBe(1573965);
    expect(figures.observatory.providers).toBe(6036);
    expect(figures.observatory.incomeCountedUsd).toBe(980706);
    expect(figures.observatory.previous?.providers).toBe(5801);
    expect(figures.observatory.previous?.incomeCountedUsd).toBe(988248);
  });

  it("drops the unsupported claims and carries the observatory top-10 only with its R494 caveat", () => {
    expect(html).not.toContain("89.4%");
    expect(html).not.toContain("The checkable unit is the payment before it signs");
    expect(html).not.toContain("data-x402stats-top10");
    expect(html).not.toContain("data-concentration-denominators");
    expect("top10SharePercent" in figures.x402stats).toBe(false);
    expect("top10SharePercent" in figures.observatory).toBe(false);
    expect(html).toContain("Top-10 is a host transfer share, not a seller concentration.");
    expect(html).toContain("not a share of income");
    expect(html).not.toContain("seller concentration is 71.88%");
  });

  it("prints no visible undefined, null, NaN or [object Object]", () => {
    expect(html).not.toMatch(/\bundefined\b/i);
    expect(html).not.toMatch(/\bNaN\b/);
    expect(html).not.toContain("[object Object]");
    expect(html).not.toMatch(/>\s*null\s*</i);
  });
});

describe("the counted income carries its developers.ethos.network caveat", () => {
  const caveat = BEFORE_PAYLOAD.observatory.incomeCaveat!;
  const row = BEFORE_PAYLOAD.observatory.row;

  it("re-derives the 2026-12-19 and 2026-12-16 caveat from the measured amounts", () => {
    expect(caveat.host).toBe("developers.ethos.network");
    expect(caveat.income7dUsd).toBeCloseTo(391432.94, 2);
    expect(caveat.shareOfCountedPct).toBe(39.9);
    expect(caveat.transfers7d).toBe(47);
    expect(caveat.payerAddresses7d).toBe(9);
    expect(caveat.avgPerTransferUsd).toBe(8328);
    expect(caveat.listPriceUsd).toBe(0.001);
    expect(caveat.withoutHostUsd).toBe(589273);
    expect(caveat.largeValueAddress).toBe(true);
    expect((caveat.income7dUsd / row.income7dCounted) * 100).toBeCloseTo(39.91, 2);
    expect(row.income7dCounted - caveat.income7dUsd).toBeCloseTo(589273.06, 2);
    expect(caveat.avgPerTransferUsd).toBe(Math.round(caveat.income7dUsd / caveat.transfers7d));
    expect(caveat.onChain?.safeToSafeUsd).toBeCloseTo(391432.9, 2);
    expect(caveat.onChain?.smallTransfersUsd).toBeCloseTo(0.042195, 6);
    expect(caveat.previous?.at).toBe("2026-12-16");
    expect(caveat.previous?.transfers7d).toBe(43);
    expect(caveat.previous?.payerAddresses7d).toBe(6);
    expect(caveat.previous?.shareOfCountedPct).toBe(39.6);
    expect(caveat.previous?.withoutHostUsd).toBe(596815);
    expect(caveat.previous?.avgPerTransferUsd).toBe(Math.round(caveat.income7dUsd / 43));
  });

  it("prints the caveat with the host, share, without-it total, transfer count and list price", () => {
    expect(attribute(html, "data-income-caveat")).toBe("developers.ethos.network");
    expect(html).toContain("developers.ethos.network");
    expect(html).toContain("$391,432.94");
    expect(html).toContain("$391,433");
    expect(html).toContain("39.9%");
    expect(html).toContain("$589,273");
    expect(html).toContain("47 transfers");
    expect(html).toContain("9 payers");
    expect(html).toContain("$8,328");
    expect(html).toContain("$0.001");
    expect(html).toContain("39.6%");
    expect(html).toContain("$596,815");
    expect(html).toContain("largeValueAddress: true");
    expect(html).toContain("Safe-to-Safe");
    expect(html.toLowerCase()).not.toContain("synthetic");
    expect(html.toLowerCase()).not.toContain("fake");
  });
});

/**
 * #1696 / R638: the counted income is payee receipts. The sales side is x402-list's measured
 * floor, printed beside the receipt total, and the one large-value host is named as the case.
 */
describe("#1696 the counted income is labelled payee receipts vs API sales", () => {
  const caveat = BEFORE_PAYLOAD.observatory.incomeCaveat!;
  const receipts = caveat.receiptsVsSales!;

  it("carries the two kinds, the definition and x402-list's measured sales floor", () => {
    expect(receipts.incomeKind).toBe("payee receipts");
    expect(receipts.apiSalesKind).toBe("API sales");
    expect(receipts.definition).toContain("treasury");
    expect(receipts.x402List.serviceSlug).toBe("ethos");
    expect(receipts.x402List.windowDays).toBe(30);
    expect(receipts.x402List.volumeUsd30d).toBeLessThan(1);
    expect(receipts.x402List.txCount30d).toBeGreaterThan(0);
    expect(receipts.x402List.maxSettlementUsd30d).toBeLessThanOrEqual(caveat.listPriceUsd);
    // The sales floor is a rounding error against the receipt: that is the row's point.
    expect(receipts.x402List.volumeUsd30d * 1000).toBeLessThan(caveat.income7dUsd);
  });

  it("prints the label and the x402-list figure beside the caveat", () => {
    expect(html).toContain("payee receipts, not API sales");
    expect(html).toContain("$0.162");
    expect(html).toContain("162 transfers");
    expect(html).toContain("7 buyers");
    expect(html).toContain("$0.001");
    expect(html).toContain("data/x402-list/2026-12-19.json.gz");
    expect(html).toContain("measured floor");
  });

  it("refuses an unlabelled receipt total or a sales figure that is not a fraction of it", () => {
    const unlabelled = structuredClone(BEFORE_PAYLOAD);
    delete (unlabelled.observatory.incomeCaveat as { receiptsVsSales?: unknown }).receiptsVsSales;
    expect(beforePayloadProblems(unlabelled)).toContain(
      "observatory income caveat does not label payee receipts vs API sales",
    );

    const tooBig = structuredClone(BEFORE_PAYLOAD);
    tooBig.observatory.incomeCaveat!.receiptsVsSales!.x402List.volumeUsd30d = caveat.income7dUsd;
    expect(beforePayloadProblems(tooBig)).toContain("x402-list sales volume is not a small fraction of the receipt total");

    const abovePrice = structuredClone(BEFORE_PAYLOAD);
    abovePrice.observatory.incomeCaveat!.receiptsVsSales!.x402List.maxSettlementUsd30d = caveat.listPriceUsd * 10;
    expect(beforePayloadProblems(abovePrice)).toContain(
      "x402-list max settlement is not a positive value at or below the listed price",
    );
  });
});

describe("the four 2026-12-16/17 findings are added with their caveats", () => {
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

  it("prints the deny-list coverage against the catalogue, the historical collection and the current collection", () => {
    const deny = BEFORE_PAYLOAD.safety.denyListCoverage;
    const collection = deny.payeeCollection!;
    const current = deny.currentCollection!;
    const committed = JSON.parse(
      readFileSync(new URL("../../../docs/state/payee-collection.json", import.meta.url), "utf8"),
    ) as { computed_at: string; payees: unknown[]; counts: { total: number; evm: number; non_evm: number } };
    // The 2026-12-16 collection is historical; the committed file has been re-derived since.
    expect(collection.payees).toBe(2570);
    expect(collection.computedAt).toBe("2026-12-16T13:55:25.702Z");
    expect(collection.coveragePercent).toBeCloseTo((deny.uniqueAddresses / collection.payees) * 100, 10);
    expect(collection.coveragePercent.toFixed(2)).toBe("8.95");
    // The current collection must match the committed bytes, not a remembered number.
    expect(committed.payees).toHaveLength(2997);
    expect(current.payees).toBe(committed.payees.length);
    expect(current.payees).toBe(committed.counts.total);
    expect(current.evm).toBe(committed.counts.evm);
    expect(current.nonEvm).toBe(committed.counts.non_evm);
    expect(current.computedAt).toBe(committed.computed_at);
    expect(current.sourceFile).toBe("docs/state/payee-collection.json");
    expect(current.coveragePercent).toBeCloseTo((deny.uniqueAddresses / current.payees) * 100, 10);
    expect(current.coveragePercent.toFixed(2)).toBe("7.67");
    expect(attribute(html, "data-observatory-rows")).toBe("2026-12-19:2026-12-16");
    expect(html).toContain("2,570 payees");
    expect(html).toContain("8.95%");
    expect(html).toContain("2,997 payees");
    expect(html).toContain("7.67%");
    expect(html).toContain("2026-12-05");
    expect(html).toContain("2026-12-16");
    expect(html).toContain("2026-12-18");
    expect(html).toContain("not today&#x27;s count");
    expect(attribute(html, "data-deny-current-payees")).toBe("2997");
    expect(attribute(html, "data-deny-current-coverage")).toBe("7.67%");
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

  it("refuses a stale market date that does not match the 2026-12-19 observatory row", () => {
    const record = doctored();
    record.record.marketMeasuredOn = "2026-12-16";
    expect(beforePayloadProblems(record).join(" ")).toMatch(
      /observatory row is 2026-12-19 but the market was measured 2026-12-16/,
    );
  });

  it("refuses a current observation that is not newer than the row beside it", () => {
    const record = doctored();
    record.record.marketMeasuredOn = "2026-12-16";
    record.observatory.row.at = "2026-12-16";
    record.observatory.previousRow!.at = "2026-12-16";
    expect(beforePayloadProblems(record).join(" ")).toMatch(
      /previous row 2026-12-16 is not older than the current row 2026-12-16/,
    );
  });

  it("refuses an uncaveated counted income or a caveat that does not subtract the named provider", () => {
    const uncaveated = doctored();
    delete uncaveated.observatory.incomeCaveat;
    expect(beforePayloadProblems(uncaveated).join(" ")).toMatch(
      /counted income carries no developers\.ethos\.network caveat/,
    );

    const wrong = doctored();
    wrong.observatory.incomeCaveat!.withoutHostUsd = 980706;
    wrong.observatory.incomeCaveat!.shareOfCountedPct = 10;
    const problems = beforePayloadProblems(wrong).join(" ");
    expect(problems).toMatch(/without-host total does not subtract the named provider/);
    expect(problems).toMatch(/share 10% does not match the counted total/);
  });

  it("refuses a deny-list coverage with no payee-collection denominator or a wrong denominator", () => {
    const missing = doctored();
    delete missing.safety.denyListCoverage.payeeCollection;
    expect(beforePayloadProblems(missing).join(" ")).toMatch(/carries no payee-collection denominator/);

    const wrong = doctored();
    wrong.safety.denyListCoverage.payeeCollection!.coveragePercent = 14.6;
    expect(beforePayloadProblems(wrong).join(" ")).toMatch(
      /payee-collection coverage does not divide the unique addresses/,
    );

    const missingCurrent = doctored();
    delete missingCurrent.safety.denyListCoverage.currentCollection;
    expect(beforePayloadProblems(missingCurrent).join(" ")).toMatch(
      /carries no current payee-collection denominator/,
    );

    const wrongCurrent = doctored();
    wrongCurrent.safety.denyListCoverage.currentCollection!.coveragePercent = 8.95;
    expect(beforePayloadProblems(wrongCurrent).join(" ")).toMatch(
      /current payee-collection coverage does not divide the unique addresses/,
    );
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
