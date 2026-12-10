import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import PriceIndexPage from "../src/app/price-index/page";
import {
  PRICE_HIGHLIGHT_RECORD,
  cheapestLabel,
  sourceDate,
  threeCheapest,
} from "../src/lib/price-highlights";
import { priceLabelProblem } from "../src/lib/price-label";
import { cheapestSellers, deriveX402Sellers } from "../../../scripts/lib/x402-sellers.mjs";
import { derivePassCap } from "../../../scripts/lib/pass-cap.mjs";

/**
 * #958: the price page shows the pass cap and the three cheapest endpoints, both derived from
 * committed artefacts at build time. Three failures are red here:
 *
 *  - the committed highlights stop matching a fresh derivation from
 *    `provider-resources.generated.json`, `market-chain-split-addresses.json` and the demo pass archive;
 *  - the page prints a price or a cap that did not come from the generated record (a typed literal);
 *  - the "three cheapest" list is not ascending, or a tie is not broken by host.
 *
 * The derivation is imported from `scripts/lib`, not re-implemented: this test would pass a second
 * selector that agreed with itself, which is the failure the row is about.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const readJson = (relative: string) => JSON.parse(readFileSync(`${ROOT}${relative}`, "utf8"));
const readSource = (relative: string) => readFileSync(`${ROOT}${relative}`, "utf8");

const prices = readJson("apps/console/src/lib/provider-resources.generated.json");
const payPairs = readJson("apps/console/src/lib/market-chain-split-addresses.json");
const observatory = readJson("apps/console/src/lib/market-observatory.generated.json");

const archiveCommittedOn = execFileSync("git", ["log", "-1", "--format=%cs", "--", "apps/vouchguard/public/demo/vouch-demo.pkpass"], {
  cwd: ROOT,
  encoding: "utf8",
}).trim();

const fresh = {
  cheapest: cheapestSellers(deriveX402Sellers({ prices, payPairs, observatory }), 3),
  passCap: derivePassCap({
    archive: readFileSync(`${ROOT}apps/vouchguard/public/demo/vouch-demo.pkpass`),
    committedOn: archiveCommittedOn,
  }),
};

const rendered = renderToStaticMarkup(PriceIndexPage());

describe("the price-page highlights derive from the committed artefacts", () => {
  it("matches a fresh derivation of the three cheapest endpoints", () => {
    const committed = PRICE_HIGHLIGHT_RECORD.cheapest;
    expect(committed).toHaveLength(3);
    expect(committed.map((row) => row.host)).toEqual(fresh.cheapest.map((row) => row.host));
    for (const [index, row] of committed.entries()) {
      const expected = fresh.cheapest[index];
      expect(row.rank).toBe(index + 1);
      expect(row.priceText).toBe(expected.priceText);
      expect(row.chain).toBe(expected.chain);
      expect(row.asset).toBe(expected.asset);
    }
  });

  it("matches a fresh derivation of the pass cap, including the archive's date and hash", () => {
    expect(PRICE_HIGHLIGHT_RECORD.passCap).toEqual(fresh.passCap);
    expect(PRICE_HIGHLIGHT_RECORD.passCap.pass.committedOn).toBe(archiveCommittedOn);
    expect(PRICE_HIGHLIGHT_RECORD.passCap.unit).toBe("USDC");
  });

  it("sorts ascending by price and breaks a tie by host", () => {
    const rows = PRICE_HIGHLIGHT_RECORD.cheapest;
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      expect(previous.priceUsd).toBeLessThanOrEqual(current.priceUsd);
      if (previous.priceUsd === current.priceUsd) expect(previous.host < current.host).toBe(true);
    }
  });

  it("carries each source date", () => {
    expect(sourceDate(PRICE_HIGHLIGHT_RECORD.sources.prices.detailReadOn)).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(sourceDate(PRICE_HIGHLIGHT_RECORD.sources.payPairs.generatedAt)).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    expect(sourceDate(PRICE_HIGHLIGHT_RECORD.sources.passCap.committedOn)).toMatch(/^\d{1,2} [A-Z][a-z]{2} \d{4}$/);
    for (const row of PRICE_HIGHLIGHT_RECORD.cheapest) {
      expect(row.priceAsOf).toBe(PRICE_HIGHLIGHT_RECORD.sources.prices.detailReadOn);
      expect(row.payPairAsOf).toBe(PRICE_HIGHLIGHT_RECORD.sources.payPairs.generatedAt);
    }
  });
});

describe("the price page renders those figures, never a typed copy", () => {
  it("renders exactly three labelled prices, each with the chain and asset before the $", () => {
    const cells = [...rendered.matchAll(/data-cheapest-price="([^"]+)"/g)].map((match) => match[1]);
    expect(cells).toHaveLength(3);
    expect(cells).toEqual(threeCheapest().map((row) => cheapestLabel(row)));
    for (const cell of cells) {
      expect(cell).toMatch(/^USDC on Base · \$/);
      expect(priceLabelProblem(cell), cell).toBeNull();
    }
  });

  it("renders the pass cap with its unit and both ceilings", () => {
    const amounts = [...rendered.matchAll(/data-pass-cap-amount="([^"]+)"/g)].map((match) => match[1]);
    expect(amounts).toEqual(PRICE_HIGHLIGHT_RECORD.passCap.caps.map((cap) => cap.amount));
    expect(rendered).toContain("The pass cap");
    expect(rendered).toContain("denominated in <strong>USDC</strong>");
    expect(rendered).toContain(PRICE_HIGHLIGHT_RECORD.passCap.pass.serial);
  });

  it("keeps the figures out of the page and formatter source", () => {
    const sources = [
      readSource("apps/console/src/app/price-index/page.tsx"),
      readSource("apps/console/src/lib/price-highlights.ts"),
    ].join("\n");
    for (const row of PRICE_HIGHLIGHT_RECORD.cheapest) {
      expect(sources).not.toContain(row.priceText);
      expect(sources).not.toContain(row.host);
    }
    for (const cap of PRICE_HIGHLIGHT_RECORD.passCap.caps) {
      expect(sources).not.toContain(cap.amountText);
      expect(sources).not.toContain(cap.amount);
    }
  });
});
