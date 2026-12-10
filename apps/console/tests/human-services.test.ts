import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import PricingPage from "@/app/pricing/page";
import inputs from "@/lib/human-services.json";
import settlementSource from "@/lib/settlement-cost.source.json";
import { SETTLEMENT_COST } from "@/lib/settlement-cost";
import { SERVICES, gapsFor, marginsFor, resaleStatus, type ServiceRow } from "@/lib/human-services";

/**
 * #965 — three per-call services on `/pricing`, each with its third-party price, our price and a net
 * margin, or the quoted reason we may not resell it.
 *
 * The test fails in four ways a page like this can go wrong:
 *
 *  1. a row loses its source URL, exact sentence or read date — `gapsFor` names the gap and the render
 *     test checks the same URL/quote/date reached the page;
 *  2. a margin stops following its inputs — every rendered margin is recomputed here from the JSON and
 *     the settlement artefact, independently of the module the page uses;
 *  3. a not-resellable service grows a margin — the row must carry a reason and no margin at all;
 *  4. the settlement fee disappears from the net — every line is checked as `price − cost − fee`.
 */

const html = renderToStaticMarkup(createElement(PricingPage));
const decode = (value: string) =>
  value
    .replace(/<[^>]+>/g, " ")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&ndash;|&#x2013;/g, "–")
    .replace(/&minus;/g, "−")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
const text = decode(html);

/** Same exact-USD format the page uses, re-implemented so the test does not borrow the maths. */
function usd(value: number): string {
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) < 1e-9) return `$${value.toFixed(2)}`;
  return `$${value.toFixed(5).replace(/0+$/, "")}`;
}
const signedUsd = (value: number) => `${value < 0 ? "−" : "+"}${usd(Math.abs(value))}`;
const signedPct = (value: number) => `${value < 0 ? "−" : "+"}${Number(Math.abs(value).toFixed(1))}%`;

function cardFor(id: string): { chunk: string; attrs: Record<string, string> } {
  const needle = `data-service-id="${id}"`;
  const start = html.indexOf(needle);
  expect(start, `no card rendered for ${id}`).toBeGreaterThan(-1);
  const next = html.indexOf('data-service-id="', start + needle.length);
  const end = next === -1 ? html.indexOf("</section>", start) : next;
  const chunk = html.slice(start, end);
  const attrs: Record<string, string> = {};
  for (const match of chunk.matchAll(/data-([a-z-]+)="([^"]*)"/g)) attrs[match[1]] = match[2];
  return { chunk, attrs };
}

const services = inputs.services as ServiceRow[];

describe("/pricing — three per-call services", () => {
  it("renders exactly three rows and every row is complete", () => {
    expect(SERVICES).toHaveLength(3);
    expect(services).toHaveLength(3);
    for (const row of SERVICES) {
      expect(gapsFor(row), `${row.id} is incomplete`).toEqual([]);
      const { attrs } = cardFor(row.id);
      expect(attrs["gaps"]).toBe("");
      expect(attrs["source-url"]).toBeTruthy();
      expect(attrs["source-read-on"]).toBeTruthy();
      expect(attrs["third-party-usd"]).toBeTruthy();
    }
  });

  it("puts the source URL, the exact sentence and the read date beside every third-party price", () => {
    for (const row of SERVICES) {
      for (const price of row.thirdParty) {
        expect(text).toContain(price.quote);
        expect(text).toContain(price.url);
        expect(text).toContain(`read ${price.readOn}`);
      }
      expect(text).toContain(row.resale.url);
      expect(text).toContain(row.resale.quote);
      expect(text).toContain(`read ${row.resale.readOn}`);
      if (row.resale.secondQuote) expect(text).toContain(row.resale.secondQuote);
      if (row.resale.secondUrl) expect(text).toContain(row.resale.secondUrl);
    }
  });

  it("names the basis for each resellable row", () => {
    for (const row of SERVICES.filter((entry) => resaleStatus(entry) === "resellable")) {
      expect(row.resale.basis?.trim(), `${row.id} has no resale basis`).toBeTruthy();
      expect(text).toContain(row.resale.basis!);
    }
  });
});

describe("/pricing — the margin is price − cost − settlement, recomputed", () => {
  const settlementUsd = settlementSource.usdPerPayment;

  it("keeps the settlement constant matching its dated source", () => {
    expect(SETTLEMENT_COST.usdPerPayment).toBe(settlementUsd);
    expect(SETTLEMENT_COST.usdPerPayment).toBe(0.00124);
    expect(SETTLEMENT_COST.quote).toBe(settlementSource.quote);
    expect(SETTLEMENT_COST.sourceUrl).toBe(settlementSource.sourceUrl);
    expect(SETTLEMENT_COST.readOn).toBe(settlementSource.readOn);
    expect(text).toContain(settlementSource.quote);
    expect(text).toContain(settlementSource.sourceUrl);
    expect(text).toContain(`read ${settlementSource.readOn}`);
  });

  it("recomputes every rendered margin from the JSON and the fee, never from a typed figure", () => {
    for (const row of SERVICES.filter((entry) => resaleStatus(entry) === "resellable")) {
      const { attrs } = cardFor(row.id);
      expect(attrs["our-usd"]).toBeTruthy();
      expect(attrs["margin-usd"]).toBeTruthy();

      const ours = [row.our!.priceLowUsd, row.our!.priceHighUsd].filter((value, index, all) => all.indexOf(value) === index);
      const expected = row.thirdParty.flatMap((price) =>
        ours.map((our) => {
          const gross = our - price.priceUsd;
          const net = gross - settlementUsd;
          return {
            our,
            price: price.priceUsd,
            gross,
            net,
            percent: (net / our) * 100,
          };
        }),
      );

      expect(attrs["margin-usd"]).toBe(expected.map((line) => line.net).join("|"));

      for (const line of expected) {
        expect(text).toContain(usd(line.our));
        expect(text).toContain(usd(line.price));
        expect(text).toContain(signedUsd(line.gross));
        expect(text).toContain(usd(settlementUsd));
        expect(text).toContain(`${signedUsd(line.net)} (${signedPct(line.percent)})`);
      }
    }
  });

  it("shows the arithmetic for every line, so the net is checkable by hand", () => {
    for (const row of SERVICES.filter((entry) => resaleStatus(entry) === "resellable")) {
      for (const line of marginsFor(row)) {
        // Printed so the run's own output carries the sum the page publishes.
        console.log(
          `${row.id}: ${usd(line.ourUsd)} - ${usd(line.thirdPartyUsd)} - ${usd(settlementUsd)} = ${usd(line.netUsd)}`,
        );
        expect(text).toContain(usd(line.ourUsd));
        expect(line.grossUsd).toBeCloseTo(line.ourUsd - line.thirdPartyUsd, 10);
        expect(line.netUsd).toBeCloseTo(line.grossUsd - settlementUsd, 10);
      }
    }
  });

  it("does not let the page or the component type a margin instead of deriving it", () => {
    const sources = [
      join(import.meta.dirname, "..", "src/components/HumanServicesPricingSection.tsx"),
      join(import.meta.dirname, "..", "src/lib/human-services.ts"),
    ].map((path) => readFileSync(path, "utf8"));
    expect(sources[0]).toContain("marginsFor");
    expect(sources[1]).toContain("marginsFor");
    for (const row of SERVICES) {
      for (const line of marginsFor(row)) {
        for (const source of sources) {
          expect(source).not.toContain(String(line.netUsd));
          expect(source).not.toContain(line.netUsd.toFixed(5));
        }
      }
    }
  });
});

describe("/pricing — a service we may not resell is never shown with a margin", () => {
  it("renders the court-document row as not resellable, with the two quoted prohibitions", () => {
    const row = SERVICES.find((entry) => entry.id === "court-documents")!;
    expect(resaleStatus(row)).toBe("not-resellable");
    expect(row.our).toBeNull();
    expect(marginsFor(row)).toEqual([]);
    expect(row.resale.reason?.trim()).toBeTruthy();

    const { attrs } = cardFor(row.id);
    expect(attrs["resale-status"]).toBe("not-resellable");
    expect(attrs["our-usd"]).toBe("");
    expect(attrs["margin-usd"]).toBe("");
    expect(text).toContain(row.resale.reason!);
    expect(text).toContain("not resellable");
    expect(text).toContain("Margin: not computed");
    // Both prohibitions are quoted: PACER's fee schedule and Docket Alarm's terms.
    expect(text).toContain(row.resale.quote);
    expect(text).toContain(row.resale.secondQuote!);
    expect(text).toContain(`read ${row.resale.secondReadOn}`);
  });
});
