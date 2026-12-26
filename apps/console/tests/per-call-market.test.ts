import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import {
  BENCHMARKS,
  LICENCE_VERDICTS,
  LICENCE_VERDICT_ROWS,
  RESALE_WALL,
  assertLicenceVerdicts,
  assertMarketBenchmarks,
  gapsFor as gapsForBenchmark,
  gapsForLicenceVerdict,
  wrappableVendors,
  type LicenceVerdictRow,
  type MarketBenchmark,
} from "@/lib/per-call-market";
import { SERVICES, gapsFor as gapsForService } from "@/lib/human-services";
import { CATALOGUE, gapsForCatalogueRow } from "@/lib/service-catalogue";

/**
 * R371 (#1250) — the measured per-call market on `/pricing` beside the human-services catalogue.
 *
 * The test attacks the block in four ways:
 *
 *  1. a benchmark or wall term typed into JSX instead of the JSON — the rendered text must contain
 *     every JSON URL/quote/read date, and the component source must contain none of them;
 *  2. a benchmark missing its URL, exact sentence or read date — `gapsFor()` names the gap;
 *  3. a paid benchmark row (third-party price above zero) with no resale basis — `gapsFor()` refuses
 *     it, and the catalogue's own gate refuses the same shape;
 *  4. the resale wall absent from the page — the Lob, Google Maps §3.2.1 and FCRA §1681b(f)
 *     sentences must reach the rendered page beside the band.
 *  5. a #1956 licence row missing its vendor, verdict, quoted clause or read date, or a closed
 *     vendor marked wrappable — `gapsForLicenceVerdict()` names the gap and the rendered table must
 *     show every row's vendor, verdict, quote and date.
 */

const html = renderToStaticMarkup(createElement(PricingPage));
const decode = (value: string) =>
  value
    .replace(/<[^>]+>/g, " ")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&ndash;|&#x2013;/g, "–")
    .replace(/&minus;|&#x2212;/g, "−")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const text = decode(html);

function benchmarkHtml(id: string): string {
  const needle = `data-benchmark-id="${id}"`;
  const start = html.indexOf(needle);
  expect(start, `no benchmark rendered for ${id}`).toBeGreaterThan(-1);
  const next = html.indexOf('data-benchmark-id="', start + needle.length);
  return html.slice(start, next === -1 ? html.indexOf("</section>", start) : next);
}

describe("/pricing — the measured per-call market is read from the JSON", () => {
  it("renders every benchmark with its vendor, price, source URL, quote and read date", () => {
    expect(BENCHMARKS.length).toBeGreaterThanOrEqual(4);
    for (const row of BENCHMARKS) {
      expect(gapsForBenchmark(row), `${row.id} is incomplete`).toEqual([]);
      const chunk = benchmarkHtml(row.id);
      const decoded = decode(chunk);
      expect(decoded).toContain(row.vendor);
      expect(decoded).toContain(row.category);
      expect(decoded).toContain(row.unit);
      expect(decoded).toContain(row.priceText);
      expect(decoded).toContain(row.quote);
      expect(decoded).toContain(row.url);
      expect(decoded).toContain(`read ${row.readOn}`);
      expect(chunk).toContain(`data-vendor="${row.vendor}"`);
      expect(chunk).toContain(`data-source-url="${row.url}"`);
      expect(chunk).toContain(`data-source-read-on="${row.readOn}"`);
    }
  });

  it("renders the resale-wall sentence beside the band, quoting the forbidding vendor terms", () => {
    expect(text).toContain(RESALE_WALL.sentence);
    for (const term of RESALE_WALL.terms) {
      const marker = `data-wall-term-id="${term.id}"`;
      const start = html.indexOf(marker);
      expect(start, `no resale-wall term rendered for ${term.id}`).toBeGreaterThan(-1);
      const end = html.indexOf("</li>", start);
      const chunk = decode(html.slice(start, end === -1 ? undefined : end));
      expect(chunk).toContain(term.vendor);
      expect(chunk).toContain(term.term);
      expect(chunk).toContain(term.quote);
      expect(chunk).toContain(term.url);
      expect(chunk).toContain(`read ${term.readOn}`);
    }
    const terms = RESALE_WALL.terms.map((term) => `${term.vendor} ${term.term}`).join(" | ");
    expect(terms).toContain("Lob");
    expect(terms).toContain("Google Maps");
    expect(terms).toContain("§1681b(f)");
    // R708/R856 found the old USPS sentence is not on the page read today; it must not be retyped.
    expect(text).not.toContain("Reselling the Service is strictly prohibited.");
  });

  it("renders the per-call vendor licence table with every vendor, verdict, quote and read date", () => {
    expect(LICENCE_VERDICT_ROWS.length).toBeGreaterThanOrEqual(6);
    const expected: Record<string, string> = {
      lob: "forbids",
      "google-maps": "forbids",
      twilio: "no blanket ban",
      telnyx: "no blanket ban",
      "credit-bureaus": "not re-read",
      usps: "no clause",
    };
    for (const [id, verdict] of Object.entries(expected)) {
      const row = LICENCE_VERDICT_ROWS.find((entry) => entry.id === id);
      expect(row, `missing licence row ${id}`).toBeTruthy();
      expect(row!.verdict).toBe(verdict);
      expect(gapsForLicenceVerdict(row!), `${id} is incomplete`).toEqual([]);
      const needle = `data-licence-row-id="${id}"`;
      const start = html.indexOf(needle);
      expect(start, `no licence table row rendered for ${id}`).toBeGreaterThan(-1);
      const next = html.indexOf('data-licence-row-id="', start + needle.length);
      const end = next === -1 ? html.indexOf("</tbody>", start) : next;
      const chunk = decode(html.slice(start, end === -1 ? undefined : end));
      expect(chunk).toContain(row!.vendor);
      expect(chunk).toContain(row!.verdict);
      expect(chunk).toContain(row!.quote);
      expect(chunk).toContain(row!.url);
      expect(chunk).toContain(`read ${row!.readOn}`);
    }
    expect(text).toContain(LICENCE_VERDICTS.sentence);
    expect(text).toContain(LICENCE_VERDICTS.wrapRule);
    expect(text).toContain("Open-upstream vendors alone can be wrapped");
  });

  it("does not type a benchmark or wall quote into the JSX", () => {
    const source = readFileSync(
      join(import.meta.dirname, "..", "src", "components", "PerCallMarketSection.tsx"),
      "utf8",
    );
    expect(source).toContain("BENCHMARKS");
    expect(source).toContain("RESALE_WALL");
    for (const row of BENCHMARKS) {
      expect(source).not.toContain(row.url);
      expect(source).not.toContain(row.priceText);
      expect(source).not.toContain(row.quote.slice(0, 40));
    }
    for (const term of RESALE_WALL.terms) {
      expect(source).not.toContain(term.url);
      expect(source).not.toContain(term.quote.slice(0, 40));
    }
    for (const row of LICENCE_VERDICT_ROWS) {
      expect(source).not.toContain(row.url);
      expect(source).not.toContain(row.quote.slice(0, 40));
    }
  });
});

describe("per-call vendor licence table — gapsFor refuses an unsourced or unread row", () => {
  const row = LICENCE_VERDICT_ROWS.find((entry) => entry.id === "lob")!;

  it("fails a licence row missing its vendor, verdict, quote or read date", () => {
    for (const field of ["vendor", "verdict", "quote", "readOn"] as const) {
      const broken: LicenceVerdictRow = { ...row, [field]: "" };
      const gaps = gapsForLicenceVerdict(broken);
      expect(gaps.join(" "), `missing ${field} was not caught`).toMatch(
        /no (vendor|verdict|quoted clause|read date)/,
      );
      expect(() => assertLicenceVerdicts([broken])).toThrow(/incomplete licence verdict/);
    }
    const unknown: LicenceVerdictRow = { ...row, verdict: "maybe" };
    expect(gapsForLicenceVerdict(unknown).join(" ")).toContain("unknown verdict");
  });

  it("refuses a closed or unread vendor marked wrappable, and requires an open-upstream row to be wrappable", () => {
    const closedMarkedWrappable: LicenceVerdictRow = { ...row, wrappable: true };
    expect(gapsForLicenceVerdict(closedMarkedWrappable).join(" ")).toContain("closed vendor marked wrappable");
    expect(() => assertLicenceVerdicts([closedMarkedWrappable])).toThrow(/closed vendor marked wrappable/);

    const openNotMarked: LicenceVerdictRow = { ...row, verdict: "open upstream", wrappable: false };
    expect(gapsForLicenceVerdict(openNotMarked).join(" ")).toContain("open-upstream vendor not marked wrappable");
  });

  it("allows only open-upstream vendors to be wrapped — none of the R856 vendors is one", () => {
    expect(wrappableVendors()).toEqual([]);
    expect(wrappableVendors(LICENCE_VERDICT_ROWS)).toEqual([]);
    for (const entry of LICENCE_VERDICT_ROWS) {
      expect(entry.wrappable, `${entry.id} is closed and must not be wrappable`).toBe(false);
      expect(entry.verdict).not.toBe("open upstream");
    }
  });
});

describe("per-call market — gapsFor refuses an unsourced or unlicensed row", () => {
  const row = BENCHMARKS[0];

  it("fails a benchmark missing its URL, quote or read date", () => {
    for (const field of ["url", "quote", "readOn"] as const) {
      const broken: MarketBenchmark = { ...row, [field]: "" };
      const gaps = gapsForBenchmark(broken);
      expect(gaps.join(" "), `missing ${field} was not caught`).toMatch(
        /no (source URL|quoted sentence|read date)/,
      );
      expect(() => assertMarketBenchmarks([broken], RESALE_WALL)).toThrow(/incomplete benchmark/);
    }
  });

  it("fails a paid benchmark row with no resale basis", () => {
    const paid = BENCHMARKS.find((entry) => entry.priceUsd > 0)!;
    expect(paid).toBeTruthy();
    const noResale: MarketBenchmark = { ...paid, resale: undefined as unknown as MarketBenchmark["resale"] };
    expect(gapsForBenchmark(noResale).join(" ")).toContain("third-party price above zero without a resale basis");

    const resellableWithoutBasis: MarketBenchmark = {
      ...paid,
      resale: { ...paid.resale, status: "resellable", basis: "" },
    };
    expect(gapsForBenchmark(resellableWithoutBasis).join(" ")).toContain("no resale basis");
  });

  it("fails the human-services catalogue gate when a row carries a third-party price above zero without a resale basis", () => {
    const paidService = SERVICES.find((service) => service.thirdParty.some((price) => price.priceUsd > 0))!;
    expect(paidService).toBeTruthy();
    const noResale = { ...paidService, resale: undefined as unknown as typeof paidService.resale };
    expect(gapsForService(noResale).join(" ")).toContain("third-party price above zero without a resale basis");

    const resellableWithoutBasis = {
      ...SERVICES[0],
      thirdParty: [{ ...SERVICES[0].thirdParty[0], priceUsd: 0.05 }],
      resale: { ...SERVICES[0].resale, status: "resellable", basis: "" },
    };
    expect(gapsForService(resellableWithoutBasis).join(" ")).toContain("without a resale basis");
  });

  it("fails the service-catalogue gate when a paid vendor price has no resale basis", () => {
    const covered = CATALOGUE.find((entry) => entry.status === "covered")!;
    const withPaidVendor = {
      ...covered,
      quotedVendors: [{ ...covered.quotedVendors[0], priceUsd: 0.05 }],
      resale: { ...covered.resale, basis: "" },
    };
    expect(gapsForCatalogueRow(withPaidVendor).join(" ")).toContain(
      "third-party price above zero without a resale basis",
    );

    const blocked = CATALOGUE.find((entry) => entry.status === "not resellable")!;
    const blockedWithoutReason = { ...blocked, resale: { ...blocked.resale, reason: "" } };
    expect(gapsForCatalogueRow(blockedWithoutReason).join(" ")).toContain(
      "third-party price above zero without a resale basis",
    );
  });
});
