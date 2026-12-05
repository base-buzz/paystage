import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PriceIndexPage from "@/app/price-index/page";
import { PricedHostsTable } from "@/components/PricedHostsTable";
import { MARKET } from "@/lib/listings";
import {
  NOT_LIVE_PROBE,
  PRICED_HOST_POPULATION,
  coverageSentence,
  hostFlag,
  pricedHosts,
  type PricedHostRow,
} from "@/lib/priced-hosts";

/**
 * #794 — the price page may not filter to live.
 *
 * The population in the committed record is re-derived here from the listings capture itself, so a
 * filter added to `pricedHosts()` fails against the artefact count rather than shrinking the page
 * quietly. The second property is the one the flag's name gets wrong: a row with no check date is
 * `unchecked`, never live.
 */
const pricedInArtefact = MARKET.listings.filter(
  (row) =>
    (typeof row.cheapestUsd === "number" && Number.isFinite(row.cheapestUsd)) ||
    (typeof row.minPriceUsd === "number" && Number.isFinite(row.minPriceUsd)),
).length;

describe("priced hosts", () => {
  it("lists every priced host in the artefact, live or not", () => {
    const rows = pricedHosts();
    expect(PRICED_HOST_POPULATION.priced).toBe(pricedInArtefact);
    expect(rows).toHaveLength(pricedInArtefact);
    expect(rows).toHaveLength(PRICED_HOST_POPULATION.priced);
  });

  it("accounts for every row as live, not live or unchecked", () => {
    const rows = pricedHosts();
    const live = rows.filter((row) => row.flag === "live").length;
    const notLive = rows.filter((row) => row.flag === "not live").length;
    const unchecked = rows.filter((row) => row.flag === "unchecked").length;
    expect({ live, notLive, unchecked }).toEqual({
      live: PRICED_HOST_POPULATION.live,
      notLive: PRICED_HOST_POPULATION.notLive,
      unchecked: PRICED_HOST_POPULATION.unchecked,
    });
    expect(live + notLive + unchecked).toBe(rows.length);
    expect(PRICED_HOST_POPULATION.closes).toBe(true);
  });

  it("renders one table row per artefact row on the page", () => {
    const markup = renderToStaticMarkup(createElement(PriceIndexPage));
    const rendered = (markup.match(/data-priced-host=/g) ?? []).length;
    expect(rendered).toBe(pricedInArtefact);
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

  it("renders a host with no check date as unchecked, never live", () => {
    const undated: PricedHostRow = {
      host: "undated.example",
      priceUsd: 0.01,
      priceText: "$0.01",
      priceDate: MARKET.generatedAt.slice(0, 10),
      live: true,
      checkedOn: null,
      flag: hostFlag({ live: true, checkedOn: null }),
    };
    expect(undated.flag).toBe("unchecked");
    const markup = renderToStaticMarkup(createElement(PricedHostsTable, { rows: [undated] }));
    expect(markup).toContain("unchecked");
    expect(markup).toContain("no check date");
    expect(markup).not.toContain(">live<");
  });

  it("states its coverage from the artefact's arithmetic, not typed numbers", () => {
    const sentence = coverageSentence();
    expect(sentence).toContain(PRICED_HOST_POPULATION.priced.toLocaleString("en-US"));
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.live.toLocaleString("en-US")} live`);
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.notLive.toLocaleString("en-US")} not live`);
    expect(sentence).toContain(`${PRICED_HOST_POPULATION.unchecked.toLocaleString("en-US")} with no check date`);
    expect(sentence).toContain(PRICED_HOST_POPULATION.checkedOn ?? "an unrecorded date");
    expect(sentence).toContain(`${NOT_LIVE_PROBE.answeringPriced} still answered a 402`);
    expect(sentence).toContain(NOT_LIVE_PROBE.sampledOn);
    expect(sentence).toContain(`Of ${NOT_LIVE_PROBE.probes}`);
  });
});
