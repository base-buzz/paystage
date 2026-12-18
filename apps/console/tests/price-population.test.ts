import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import {
  HOST_LISTING_DISTRIBUTION,
  PAYEE_GROUP_DISTRIBUTION,
  PAYEE_PROXY_NOTE,
  PRICE_DISTRIBUTIONS,
  PROVIDER_PAYEE_GROUPS,
  PROVIDER_RESOURCES,
} from "@/lib/provider-resources";
import providerRecord from "../src/lib/provider-resources.generated.json";
import figuresCapture from "../src/lib/provider-payee-figures.volume.json";
import payeeGroups from "../src/lib/provider-payee-groups.generated.json";

/**
 * #1116 — the price index states the population for every percentile, and publishes the payee-de-duplicated
 * distribution beside the host-listing one (R323).
 *
 * The fixture below is the falsifier from the row, in both directions:
 *   - two hosts sharing their three 7-day figures are two rows in the host-listing set and one group in the
 *     payee set; a check that counts them twice in the payee set must fail;
 *   - a percentile printed without its population must fail the guard, while the same figure with its
 *     population passes.
 */
const requireFromTest = createRequire(import.meta.url);
const {
  deriveProviderPayeeGroups,
  payeeGroupProblems,
  PAYEE_GROUPS_SCHEMA,
  PAYEE_FIGURES_SCHEMA,
} = requireFromTest("../../../scripts/lib/provider-payee-groups.mjs") as {
  deriveProviderPayeeGroups: (providerRecord: unknown, figuresCapture: unknown) => PayeeGroupsRecord;
  payeeGroupProblems: (providerRecord: unknown, figuresCapture: unknown, artefact: unknown) => string[];
  PAYEE_GROUPS_SCHEMA: string;
  PAYEE_FIGURES_SCHEMA: string;
  percentageOf?: unknown;
};
const { percentileMarkupProblems, percentileSourceProblems } = requireFromTest(
  "../../../scripts/lib/provider-resources.mjs",
) as {
  percentileMarkupProblems: (html: string) => string[];
  percentileSourceProblems: (source: string) => string[];
};

interface PayeeGroupsRecord {
  schema: string;
  hostListings: { population: number; p50Usd: number | null; p90Usd: number | null; p95Usd: number | null };
  payeeGroups: { population: number; p50Usd: number | null; p90Usd: number | null; p95Usd: number | null; multiHostGroups: number; hostsSharingFigures: number };
  groups: { signature: string | null; hosts: string[]; priceUsd: number }[];
  grouping: { label: string; proxy: boolean };
}

const fixtureProviders = {
  source: { capturedOn: "2026-12-13", detailReadOn: "2026-12-04" },
  providers: [
    { host: "a.example", priceUsd: 0.005 },
    { host: "b.example", priceUsd: 0.01 },
    { host: "c.example", priceUsd: 0.02 },
    { host: "d.example", priceUsd: 0.05 },
  ],
};
const sharedFigures = { payers7d: 10, income7dUsd: 5, transfers7d: 20, payoutAddressShared: true };
const fixtureCapture = {
  schema: PAYEE_FIGURES_SCHEMA,
  capture: { at: "2026-12-13", file: "fixture", rows: 4 },
  rows: [
    { host: "a.example", ...sharedFigures },
    { host: "b.example", ...sharedFigures },
    { host: "c.example", payers7d: 11, income7dUsd: 5, transfers7d: 20, payoutAddressShared: false },
    { host: "d.example", payers7d: 12, income7dUsd: 6, transfers7d: 21, payoutAddressShared: false },
  ],
  missingHosts: [],
};

const pageMarkup = renderToStaticMarkup(createElement(PriceIndexPage));

describe("#1116 the price index states the population for every percentile", () => {
  it("publishes host listings 4,723 and payee groups 1,310 with p50/p90/p95 for each", () => {
    expect(HOST_LISTING_DISTRIBUTION.population).toBe(4723);
    expect(PAYEE_GROUP_DISTRIBUTION.population).toBe(1310);
    expect(HOST_LISTING_DISTRIBUTION.p50Usd).toBe(0.005);
    expect(HOST_LISTING_DISTRIBUTION.p90Usd).toBe(0.05);
    expect(HOST_LISTING_DISTRIBUTION.p95Usd).toBe(0.1);
    expect(PAYEE_GROUP_DISTRIBUTION.p50Usd).toBe(0.004);
    expect(PAYEE_GROUP_DISTRIBUTION.p90Usd).toBe(0.03);
    expect(PAYEE_GROUP_DISTRIBUTION.p95Usd).toBe(0.1);
    expect(PRICE_DISTRIBUTIONS.map((distribution) => distribution.population)).toEqual([4723, 1310]);
  });

  it("labels the identical-figures grouping as a proxy, beside the host-listing distribution", () => {
    expect(PAYEE_GROUP_DISTRIBUTION.proxy).toBe(true);
    expect(HOST_LISTING_DISTRIBUTION.proxy).toBe(false);
    expect(PROVIDER_PAYEE_GROUPS.grouping.label).toMatch(/proxy/i);
    expect(pageMarkup).toContain("host listings");
    expect(pageMarkup).toContain("payee groups");
    expect(pageMarkup).toContain("identical-figures proxy");
    expect(pageMarkup).toContain(PAYEE_PROXY_NOTE);
    expect(pageMarkup).toContain('data-distribution="host-listings"');
    expect(pageMarkup).toContain('data-distribution="payee-groups"');
  });

  it("renders no percentile without its population", () => {
    const tags = [...pageMarkup.matchAll(/<[^>]*\sdata-percentile="[^"]*"[^>]*>/g)].map((match) => match[0]);
    expect(tags.length).toBeGreaterThanOrEqual(12);
    for (const tag of tags) {
      expect(tag, tag).toMatch(/\sdata-population="[^"]+"/);
    }
    expect(percentileMarkupProblems(pageMarkup)).toEqual([]);
  });

  it("re-derives the committed payee-groups record from its committed inputs", () => {
    expect(PROVIDER_PAYEE_GROUPS.schema).toBe(PAYEE_GROUPS_SCHEMA);
    expect(payeeGroupProblems(providerRecord, figuresCapture, payeeGroups)).toEqual([]);
    const hostPrices = PROVIDER_RESOURCES.providers.map((provider) => provider.priceUsd).sort((a, b) => a - b);
    expect(HOST_LISTING_DISTRIBUTION.population).toBe(hostPrices.length);
    expect(HOST_LISTING_DISTRIBUTION.p95Usd).toBe(hostPrices[Math.max(0, Math.ceil(0.95 * hostPrices.length) - 1)]);
  });
});

describe("#1116 the fixture covers both directions", () => {
  it("counts two hosts sharing three figures once in the payee set and twice in the host-listing set", () => {
    const derived = deriveProviderPayeeGroups(fixtureProviders, fixtureCapture);
    expect(derived.hostListings.population).toBe(4);
    expect(derived.payeeGroups.population).toBe(3);
    expect(derived.payeeGroups.multiHostGroups).toBe(1);
    expect(derived.payeeGroups.hostsSharingFigures).toBe(2);
    const shared = derived.groups.find((group) => group.hosts.length === 2);
    expect(shared?.hosts).toEqual(["a.example", "b.example"]);
    expect(shared?.priceUsd).toBe(0.005);
    expect(derived.hostListings.p50Usd).toBe(0.01);
    expect(derived.payeeGroups.p50Usd).toBe(0.02);
    expect(payeeGroupProblems(fixtureProviders, fixtureCapture, derived)).toEqual([]);
  });

  it("fails when the two hosts sharing three figures are counted twice in the payee set", () => {
    const derived = deriveProviderPayeeGroups(fixtureProviders, fixtureCapture);
    const shared = derived.groups.find((group) => group.hosts.length === 2);
    const doubled: PayeeGroupsRecord = {
      ...derived,
      groups: derived.groups.flatMap((group) =>
        group === shared ? shared.hosts.map((host) => ({ ...group, hosts: [host], priceUsd: host === "a.example" ? 0.005 : 0.01 })) : [group],
      ),
      payeeGroups: {
        ...derived.payeeGroups,
        population: 4,
        p50Usd: 0.01,
        p90Usd: 0.05,
        p95Usd: 0.05,
        multiHostGroups: 0,
        hostsSharingFigures: 0,
      },
    };
    const problems = payeeGroupProblems(fixtureProviders, fixtureCapture, doubled);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.some((problem) => /counted twice|duplicate|sharing three figures/i.test(problem))).toBe(true);
  });

  it("fails when a percentile is printed without a population, and passes the same figure with one", () => {
    const badMarkup = '<table><tr><td data-percentile="p50">$0.005</td></tr></table>';
    const badText = "<p>Across all sellers the p90 is $0.05.</p>";
    const goodMarkup =
      '<table><tr data-population="payee groups (1,310)"><td data-percentile="p50" data-population="payee groups (1,310)">$0.004</td></tr></table>';
    expect(percentileMarkupProblems(badMarkup).length).toBeGreaterThan(0);
    expect(percentileMarkupProblems(badText).length).toBeGreaterThan(0);
    expect(percentileMarkupProblems('<p>Median over 4,723 host listings is $0.005.</p>')).toEqual([]);
    expect(percentileMarkupProblems(goodMarkup)).toEqual([]);

    expect(percentileSourceProblems("<td>p50 is $0.005</td>").length).toBeGreaterThan(0);
    expect(percentileSourceProblems('<td data-percentile="p50">$0.005</td>').length).toBeGreaterThan(0);
    expect(percentileSourceProblems('<td data-percentile="p50" data-population="">$0.005</td>').length).toBeGreaterThan(0);
    expect(
      percentileSourceProblems(
        '<td data-percentile="p50" data-population="host listings (4,723)">$0.005</td>',
      ),
    ).toEqual([]);
  });
});
