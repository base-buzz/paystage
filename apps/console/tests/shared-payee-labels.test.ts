import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { GET as getProviderResources } from "@/app/api/provider-resources/route";
import {
  PROVIDER_RESOURCES,
  assertNoSharedPayeeAggregate,
  sharedPayeeAggregateProblems,
  sharedPayeeFigureGroups,
  type ProviderResourceRecord,
  type ProviderResources,
} from "@/lib/provider-resources";

/**
 * #1115 / R320 — the observatory reports one payee's 7-day totals on every host listing behind it.
 *
 * On 2026-12-01 all 68 `*.fmf-x402.workers.dev` host rows in the provider record carried exactly
 * `transfers7d: 388` and `income7dUsd: 0.75`. Rendering that as a per-host figure (or summing the rows)
 * overcounts by 68×; the page must show the figure once as a payee total, the population is "host
 * listings" (never "sellers"), and an aggregate over rows sharing a payee must fail.
 */
describe("#1115 shared-payee figures are per-payee, never summed per host", () => {
  const groups = sharedPayeeFigureGroups();

  it("finds the 68 fmf-x402 host listings behind one payee and labels the figure as a payee total", () => {
    const fmf = groups.find((group) => group.hosts.some((host) => host.endsWith("fmf-x402.workers.dev")));
    expect(fmf).toBeDefined();
    expect(fmf?.hostListings).toBe(68);
    expect(fmf?.transfers7d).toBe(388);
    expect(fmf?.income7dUsd).toBe(0.75);
    expect(fmf?.hosts.every((host) => host.endsWith("fmf-x402.workers.dev"))).toBe(true);
    expect(fmf?.label).toBe("68 host listings · 1 payee · 388 transfers (payee total)");
    expect(fmf?.label).toMatch(/host listings · 1 payee · 388 transfers \(payee total\)$/);
  });

  it("only calls a group one payee when the hosts share an address and an identical figure pair", () => {
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.payee.length).toBeGreaterThan(20);
      expect(group.payee).not.toMatch(/\s/);
      expect(group.hostListings).toBe(group.hosts.length);
      expect(group.hostListings).toBeGreaterThanOrEqual(2);
      expect(group.label).toMatch(/^\d[\d,]* host listings · 1 payee · [\d,]+ transfers \(payee total\)$/);
    }
  });

  it("renders the per-payee figure on the price index and never says sellers in its population", () => {
    const html = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(html).toContain("68 host listings · 1 payee · 388 transfers (payee total)");
    expect(html).toContain("data-shared-payee-figures");
    expect(html).toContain("data-payee-total");
    expect(html).toContain("providers (host listings)");
    expect(html).toContain("priced host listings");
    expect(html).not.toContain("priced sellers");
    // The page's own copy says host listings, never sellers (host names in the data may contain "seller").
    const source = readFileSync(new URL("../src/app/price-index/page.tsx", import.meta.url), "utf8");
    expect(source).toMatch(/host listings/);
    expect(source).not.toMatch(/\bsellers?\b/i);
  });

  it("fails an aggregate over the real shared-payee rows and reports which payee was summed twice", () => {
    const problems = sharedPayeeAggregateProblems(PROVIDER_RESOURCES.providers);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.some((problem) => problem.hosts.some((host) => host.endsWith("fmf-x402.workers.dev")))).toBe(true);
    expect(() => assertNoSharedPayeeAggregate(PROVIDER_RESOURCES.providers)).toThrow(/share one payee/);
  });

  it("serves every shared-payee group with its host listings from the provider record route", async () => {
    const response = await getProviderResources();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sharedPayeeFigures?: {
        population?: string;
        payeeSweepDate?: string;
        groups?: { payee: string; hosts: string[]; hostListings: number; label: string }[];
      };
    };
    const groups = body.sharedPayeeFigures?.groups ?? [];
    expect(groups).toHaveLength(sharedPayeeFigureGroups().length);
    expect(body.sharedPayeeFigures?.population).toMatch(/host listings/);
    expect(body.sharedPayeeFigures?.payeeSweepDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const fmf = groups.find((group) => group.hosts.some((host) => host.endsWith("fmf-x402.workers.dev")));
    expect(fmf?.hostListings).toBe(68);
    expect(fmf?.hosts).toHaveLength(68);
    expect(fmf?.label).toBe("68 host listings · 1 payee · 388 transfers (payee total)");
  });

  it("a two-host fixture with one payee's numbers fails an aggregate and passes the label", () => {
    const payees = new Map([
      ["a.example", "0xabc0000000000000000000000000000000000001"],
      ["b.example", "0xabc0000000000000000000000000000000000001"],
    ]);
    const row = (host: string): ProviderResourceRecord => ({
      host,
      name: host,
      endpointCount: 1,
      path: "/x",
      url: `https://${host}/x`,
      method: "GET",
      priceMicroUsd: 1000,
      priceUsd: 0.001,
      priceUsdText: "$0.001",
      networks: [],
      tiedPathCount: 1,
      settled: true,
      transfers7d: 388,
      income7dUsd: 0.75,
    });
    const fixture = { providers: [row("a.example"), row("b.example")] } as unknown as ProviderResources;

    const fixtureGroups = sharedPayeeFigureGroups(fixture, payees);
    expect(fixtureGroups).toHaveLength(1);
    expect(fixtureGroups[0].label).toBe("2 host listings · 1 payee · 388 transfers (payee total)");

    expect(sharedPayeeAggregateProblems(fixture.providers, ["transfers7d"], payees)).toHaveLength(1);
    expect(() => assertNoSharedPayeeAggregate(fixture.providers, ["transfers7d"], payees)).toThrow(/share one payee/);
    // The raw sum would be 776 and the payee total is 388 — the fixture distinguishes them.
    expect(fixture.providers.reduce((sum, provider) => sum + (provider.transfers7d ?? 0), 0)).toBe(776);
    expect(fixtureGroups[0].transfers7d).toBe(388);
  });
});
