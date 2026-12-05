import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { PricedHostsTable } from "@/components/PricedHostsTable";
import { MARKET } from "@/lib/listings";
import {
  NOT_LIVE_PROBE,
  PRICED_HOST_POPULATION,
  PROVIDER_VISITS,
  VISIT_STATES,
  allProviderVisitProblems,
  coverageSentence,
  pricedHosts,
  providerVisitCopyProblems,
  visitStateSentence,
  visitStatusLabel,
} from "@/lib/priced-hosts";

/**
 * #795 / R137 — the visit is a three-state fact, not one boolean.
 *
 * The population in the committed record is re-derived here from the listings capture itself, so a
 * filter added to `pricedHosts()` fails against the artefact count rather than shrinking the page
 * quietly. The three states must close, and the copy guard is proved in both directions: the published
 * sentence passes, and a sentence that collapses the states fails.
 */
const pricedInArtefact = MARKET.listings.filter(
  (row) =>
    (typeof row.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)) ||
    (typeof row.minPriceUsd === "number" && Number.isFinite(row.minPriceUsd)),
).length;

describe("priced hosts and their three visit states", () => {
  it("lists every priced host exactly once, in one of the three states", () => {
    const rows = pricedHosts();
    expect(PRICED_HOST_POPULATION.priced).toBe(pricedInArtefact);
    expect(rows).toHaveLength(pricedInArtefact);
    expect(new Set(rows.map((row) => row.host)).size).toBe(rows.length);
    for (const row of rows) expect(VISIT_STATES).toContain(row.visitState);
  });

  it("closes the three states against the population, with no hidden fourth state", () => {
    const rows = pricedHosts();
    const counts = {
      confirmed: rows.filter((row) => row.visitState === "confirmed").length,
      "visited-unpriced": rows.filter((row) => row.visitState === "visited-unpriced").length,
      "never-visited": rows.filter((row) => row.visitState === "never-visited").length,
    };
    expect(counts.confirmed).toBe(PRICED_HOST_POPULATION.confirmed);
    expect(counts["visited-unpriced"]).toBe(PRICED_HOST_POPULATION.visitedUnpriced);
    expect(counts["never-visited"]).toBe(PRICED_HOST_POPULATION.neverVisited);
    expect(counts.confirmed + counts["visited-unpriced"] + counts["never-visited"]).toBe(rows.length);
    expect(allProviderVisitProblems()).toEqual([]);
  });

  it("stores the last status seen rather than a boolean", () => {
    const rows = pricedHosts();
    for (const row of rows) {
      if (row.visitState === "never-visited") {
        expect(row.lastStatus).toBeNull();
        expect(row.neverVisitedReason).toBeTruthy();
        continue;
      }
      expect(row.lastStatus).not.toBeNull();
      expect(row.lastStatus?.date).toMatch(/^\d{4}-\d{2}-\d{2}/);
      expect(row.lastStatus?.kind).toEqual(expect.any(String));
    }
    const probed = rows.filter((row) => row.origin === "probe");
    expect(probed.length).toBe(PRICED_HOST_POPULATION.probed);
    for (const row of probed) expect(row.lastStatus?.url).toMatch(/^https:\/\//);
  });

  it("counts a failed probe as a visit, never as never-visited", () => {
    const rows = pricedHosts();
    const failed = rows.filter((row) => row.origin === "probe" && row.lastStatus?.code === null);
    for (const row of failed) {
      expect(row.visitState).toBe("visited-unpriced");
      expect(row.lastStatus?.kind).not.toBe("priced-402");
    }
    expect(PRICED_HOST_POPULATION.errors).toBe(failed.length);
  });

  it("renders one table row per priced host, with its state a test can count", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    const rendered = (markup.match(/data-priced-host=/g) ?? []).length;
    expect(rendered).toBe(pricedInArtefact);
    expect((markup.match(/data-visit-state=/g) ?? []).length).toBe(pricedInArtefact);
    expect(markup).toContain("priced hosts");
  });

  it("gives every price its own capture date, never the row's checkedAt", () => {
    const rows = pricedHosts();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.priceDate).toBe(MARKET.generatedAt.slice(0, 10));
    }
    const checkedDates = new Set(rows.map((row) => row.checkedOn).filter(Boolean));
    expect(checkedDates).toEqual(new Set(["2026-11-20"]));
    expect(MARKET.generatedAt.slice(0, 10)).not.toBe("2026-11-20");
  });

  it("states its coverage from the record's arithmetic, naming all three states", () => {
    const sentence = coverageSentence();
    expect(sentence).toContain(PRICED_HOST_POPULATION.priced.toLocaleString("en-US"));
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.confirmed.toLocaleString("en-US")} are confirmed`);
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.visitedUnpriced.toLocaleString("en-US")} are visited-unpriced`);
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.neverVisited.toLocaleString("en-US")} are never-visited`);
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.probesAttempted.toLocaleString("en-US")} of the never-visited hosts`);
    expect(sentence).toContain(`${NOT_LIVE_PROBE.answeringPriced} still answered a 402`);
    expect(providerVisitCopyProblems(sentence)).toEqual([]);
  });

  it("passes its own copy guard on the state vocabulary sentence", () => {
    expect(providerVisitCopyProblems(visitStateSentence())).toEqual([]);
    expect(visitStateSentence()).toContain("confirmed");
    expect(visitStateSentence()).toContain("visited-unpriced");
    expect(visitStateSentence()).toContain("never-visited");
  });

  it("fails a sentence that collapses the three states back into one boolean", () => {
    const collapsed = [
      "3,545 priced hosts answered and 438 did not.",
      "3,545 hosts are live and 438 are not.",
      "1,235 priced hosts are never-visited and unreachable.",
      "The confirmed hosts are those a live probe saw.",
    ];
    for (const sentence of collapsed) {
      expect(providerVisitCopyProblems(sentence).length, sentence).toBeGreaterThan(0);
    }
  });

  it("labels each state with the finding that produced it", () => {
    const confirmed = pricedHosts().find((row) => row.visitState === "confirmed");
    const unpriced = pricedHosts().find((row) => row.visitState === "visited-unpriced");
    const never = pricedHosts().find((row) => row.visitState === "never-visited");
    expect(confirmed).toBeDefined();
    expect(unpriced).toBeDefined();
    expect(never).toBeDefined();
    expect(visitStatusLabel(confirmed!)).toContain("confirmed");
    expect(visitStatusLabel(unpriced!)).toContain("visited-unpriced");
    expect(visitStatusLabel(never!)).toContain("never visited");
    for (const row of [confirmed!, unpriced!, never!]) expect(visitStatusLabel(row)).not.toMatch(/\blive\b/i);
    expect(PROVIDER_VISITS.schema).toBe("paystage-provider-visits/v1");
    expect(String(PROVIDER_VISITS.sampledOn)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
