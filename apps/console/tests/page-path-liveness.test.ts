import { describe, expect, it } from "vitest";

import {
  PAGE_PATH_LIVENESS,
  coverageSentence,
  isLivePrice,
  livePagePrices,
  namedPublisher,
  withheldPagePrices,
} from "../src/lib/page-path-liveness";

/**
 * #791 — the page-price record must not hand a price to the page unless its path answered.
 *
 * The state machine itself is tested offline in `scripts/page-path-liveness.test.mjs`; this test is
 * the surface half: the committed artefact the page renders, and the typed accessor that filters it.
 */
describe("page-path liveness", () => {
  it("classifies the R133 sample into the three states and no fourth bucket", () => {
    expect(PAGE_PATH_LIVENESS.population).toEqual({ sampled: 80, live: 72, stalePath: 4, deadHost: 4 });
    const states = new Set(PAGE_PATH_LIVENESS.rows.map((row) => row.state));
    expect([...states].sort()).toEqual(["dead-host", "live", "stale-path"]);
  });

  it("publishes live prices only", () => {
    const prices = livePagePrices();
    expect(prices.length).toBe(PAGE_PATH_LIVENESS.population.live);
    for (const price of prices) {
      expect(price.state).toBe("live");
      expect(isLivePrice(price)).toBe(true);
      expect(price.probe.pathStatus).not.toBe(404);
    }
    expect(prices.some((price) => price.probe.pathStatus === null)).toBe(false);
  });

  it("keeps both withheld causes separate and out of the prices", () => {
    const withheld = withheldPagePrices();
    expect(withheld.filter((row) => row.state === "stale-path")).toHaveLength(4);
    expect(withheld.filter((row) => row.state === "dead-host")).toHaveLength(4);
    const priceUrls = new Set(livePagePrices().map((row) => row.url));
    expect(withheld.every((row) => !priceUrls.has(row.url))).toBe(true);
    expect(withheld.find((row) => row.host === "nhl-games.kopachelli.workers.dev")?.reason).toMatch(/host answers/i);
    expect(withheld.find((row) => row.host === "genadd.riftwood.workers.dev")?.reason).toMatch(/root|404/i);
  });

  it("names the publisher whose page and challenge disagree instead of averaging", () => {
    const publisher = namedPublisher();
    expect(publisher?.publisher).toBe("kopachelli.workers.dev");
    expect(publisher?.stalePathCount).toBe(3);
    expect(publisher?.pageChallengeDisagreement?.pageUsd).toBe(0.001);
    expect(publisher?.pageChallengeDisagreement?.challengeUsd).toBe(0.005);
    expect(coverageSentence()).toMatch(/4 stale paths and 4 dead hosts withheld/);
  });
});
