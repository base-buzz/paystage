import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import {
  PROVIDER_PAYEE_GROUPS,
  PROVIDER_RESOURCES,
  auditSharedPayeeMarkup,
  deriveActivityGroups,
  largestSharedActivityGroups,
  sharedPayeeActivityLabel,
} from "@/lib/provider-resources";

/**
 * #1115 — R320: 68 `*.fmf-x402.workers.dev` host rows carry the same transfers7d and income7dUsd, so the
 * figure is one payee's total repeated per listing. The price index must render that figure once with a
 * per-payee label, and the aggregate guard must fail any sum that counts it once per host.
 *
 * Fixtures cover three directions:
 *   - two hosts sharing a payee's numbers fail an aggregate over both rows, and a single row passes;
 *   - the shared row renders the label (host listings + payee/possibly-one-payee + payee total), while a
 *     shared row without it fails the render guard;
 *   - a group the capture grounds with payoutAddressShared says "1 payee"; an ungrounded one says
 *     "possibly one payee", never "one payee".
 */
const requireFromTest = createRequire(import.meta.url);
const {
  sharedPayeeAggregateProblems,
  sharedPayeeActivityLabel: jsSharedPayeeActivityLabel,
} = requireFromTest("../../../scripts/lib/provider-payee-groups.mjs") as {
  sharedPayeeAggregateProblems: (rows: { host: string; transfers7d: number; income7dUsd: number }[]) => string[];
  sharedPayeeActivityLabel: (group: {
    hostListings: number;
    transfers7d: number;
    payoutAddressShared: boolean;
  }) => string;
};

const sharedRow = { host: "a.example", priceUsd: 0.005, transfers7d: 388, income7dUsd: 0.75 };
const otherSharedRow = { host: "b.example", priceUsd: 0.01, transfers7d: 388, income7dUsd: 0.75 };
const singleRow = { host: "c.example", priceUsd: 0.02, transfers7d: 5, income7dUsd: 0.01 };
const fixtureProviders = { providers: [sharedRow, otherSharedRow, singleRow] };
const groundedPayeeGroups = {
  groups: [
    { hosts: ["a.example", "b.example"], payoutAddressShared: true },
    { hosts: ["c.example"], payoutAddressShared: false },
  ],
};
const ungroundedPayeeGroups = {
  groups: [
    { hosts: ["a.example", "b.example"], payoutAddressShared: false },
    { hosts: ["c.example"], payoutAddressShared: false },
  ],
};

const sharedGroup = (groups: ReturnType<typeof deriveActivityGroups>) => groups.find((group) => group.hostListings === 2);

describe("#1115 a shared-payee figure is labelled and an aggregate over it fails", () => {
  it("fails an aggregate that sums two host listings sharing one payee's figures", () => {
    expect(sharedPayeeAggregateProblems([sharedRow, otherSharedRow]).length).toBeGreaterThan(0);
    expect(sharedPayeeAggregateProblems([sharedRow])).toEqual([]);
    expect(sharedPayeeAggregateProblems([sharedRow, singleRow])).toEqual([]);
  });

  it("passes a shared row carrying the per-payee label and fails the same row without it", () => {
    const good =
      '<table><tbody><tr data-activity-row="true" data-shared-payee="2"><td>2 host listings · 1 payee · 388 transfers (payee total)</td></tr></tbody></table>';
    const bad =
      '<table><tbody><tr data-activity-row="true" data-shared-payee="2"><td>388 transfers</td></tr></tbody></table>';
    expect(auditSharedPayeeMarkup(good)).toEqual([]);
    expect(auditSharedPayeeMarkup(bad).length).toBeGreaterThan(0);
  });

  it("labels two hosts with identical figures as a payee total, grounded as 1 payee only when the capture supports it", () => {
    const grounded = sharedGroup(deriveActivityGroups(fixtureProviders, groundedPayeeGroups));
    expect(grounded?.label).toBe("2 host listings · 1 payee · 388 transfers (payee total)");
    expect(grounded?.payoutAddressShared).toBe(true);

    const ungrounded = sharedGroup(deriveActivityGroups(fixtureProviders, ungroundedPayeeGroups));
    expect(ungrounded?.label).toBe(
      "2 host listings · identical figures across 2 listings — possibly one payee · 388 transfers (payee total)",
    );
    expect(ungrounded?.label).not.toContain("· 1 payee ·");
    expect(ungrounded?.payoutAddressShared).toBe(false);
  });

  it("renders the committed R320 group as '68 host listings · 1 payee · 388 transfers (payee total)'", () => {
    const groups = deriveActivityGroups({ providers: PROVIDER_RESOURCES.providers }, PROVIDER_PAYEE_GROUPS);
    const group = groups.find(
      (candidate) =>
        candidate.hostListings === 68 &&
        candidate.transfers7d === 388 &&
        candidate.income7dUsd === 0.75,
    );
    expect(group).toBeDefined();
    expect(group?.label).toBe("68 host listings · 1 payee · 388 transfers (payee total)");
    expect(group?.label).toBe(
      jsSharedPayeeActivityLabel({ hostListings: 68, transfers7d: 388, payoutAddressShared: true }),
    );
    expect(group?.label).toBe(sharedPayeeActivityLabel({ hostListings: 68, transfers7d: 388, payoutAddressShared: true }));
    expect(
      largestSharedActivityGroups().some(
        (candidate) => candidate.label === "68 host listings · 1 payee · 388 transfers (payee total)",
      ),
    ).toBe(true);
  });

  it("renders the price index's activity rows with the label and a host-listing population line", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    expect(markup).toContain("data-activity-population");
    expect(markup).toContain("data-shared-payee");
    expect(markup).toContain("data-shared-activity-groups");
    expect(markup).toContain("transfers (payee total)");
    expect(markup).toContain("68 host listings · 1 payee · 388 transfers (payee total)");
    expect(auditSharedPayeeMarkup(markup)).toEqual([]);
    const population = /data-activity-population[^>]*>([\s\S]*?)<\/p>/.exec(markup)?.[1] ?? "";
    expect(population).toContain("host listings");
    expect(population).not.toMatch(/seller/i);
    expect(PROVIDER_PAYEE_GROUPS.groups.some((group) => group.payoutAddressShared === true)).toBe(true);
  });
});
