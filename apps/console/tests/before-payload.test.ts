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
 * #1512 — the pre-event record is dated, before the event, sourced, honest about no travel spend, and every
 * number re-derives from the bytes it names.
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

  it("carries the measurement date, the publication date and the future event", () => {
    expect(html).toContain("2026-12-16");
    expect(html).toContain("2026-12-17");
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
    expect(html).toContain("89.4%");
    expect(attribute(html, "data-x402stats-raw")).toBe("2114080");
    expect(attribute(html, "data-x402stats-organic")).toBe("1573965");
    expect(attribute(html, "data-x402stats-organic-share")).toBe("74%");
    expect(attribute(html, "data-x402stats-top10")).toBe("89.4%");
    expect(html).toContain("https://x402stats.io/api/stats");
    expect(html).toContain("https://x402stats.io/methodology");
    expect(html).toContain("snapshot.volumeUsd");
    expect(html).toContain("snapshot.organicVolumeUsd");
  });

  it("renders our 7-day counted income, provider count and top-10 share with the source row", () => {
    expect(html).toContain("$988,248");
    expect(html).toContain("5,801");
    expect(html).toContain("64.4%");
    expect(attribute(html, "data-observatory-income")).toBe("988248");
    expect(attribute(html, "data-observatory-providers")).toBe("5801");
    expect(attribute(html, "data-observatory-top10")).toBe("64.4%");
    expect(html).toContain("https://logicnodes.io/v1/observatory/providers");
    expect(html).toContain("income7dCounted");
    expect(html).toContain("concentration.top10Share");
    expect(html).toContain("api.cleave.fi");
  });

  it("re-derives both figures from the committed source fields", () => {
    const snapshot = BEFORE_PAYLOAD.x402stats.snapshot;
    expect(wholeDollars(snapshot.volumeUsd)).toBe(2114080);
    expect(wholeDollars(snapshot.organicVolumeUsd)).toBe(1573965);
    expect(wholePercent(percentOf(snapshot.organicVolumeUsd, snapshot.volumeUsd))).toBe("74%");
    expect(percentOf(snapshot.organicVolumeUsd, snapshot.volumeUsd).toFixed(2)).toBe("74.45");
    expect(oneDecimalPercent(snapshot.top10VolumeShare * 100)).toBe("89.4%");
    expect(snapshot.sellers).toBe(12594);
    expect(snapshot.organicSellers).toBe(81);
    expect(snapshot.windowDays).toBe(30);

    const row = BEFORE_PAYLOAD.observatory.row;
    expect(row.at).toBe("2026-12-16");
    expect(row.window).toBe("7 days");
    expect(row.providers).toBe(5801);
    expect(row.income7dCounted).toBe(988248);
    expect(row.income7dCounted).not.toBe(row.income7dNaive);
    expect(row.excludedProviders.map((provider) => provider.host)).toEqual(["api.cleave.fi"]);
    expect(oneDecimalPercent(row.concentration.top10Share * 100)).toBe("64.4%");

    expect(figures.x402stats.rawUsd).toBe(2114080);
    expect(figures.x402stats.organicUsd).toBe(1573965);
    expect(figures.observatory.providers).toBe(5801);
    expect(figures.observatory.incomeCountedUsd).toBe(988248);
  });

  it("keeps the two concentration percentages labelled with different windows and populations", () => {
    expect(html).toContain('data-concentration-denominators="true"');
    expect(html).toContain("Two percentages, two measures.");
    expect(html).toContain("not a trend");
    expect(html).toContain("seller wallets");
    expect(html).toContain("provider hostnames");
  });

  it("prints no visible undefined, null, NaN or [object Object]", () => {
    expect(html).not.toMatch(/\bundefined\b/i);
    expect(html).not.toMatch(/\bNaN\b/);
    expect(html).not.toContain("[object Object]");
    expect(html).not.toMatch(/>\s*null\s*</i);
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
});
