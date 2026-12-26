import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketTable } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";
import { marketSellers } from "@/lib/listings";
import { REPEAT_SOURCE, payerMixForHost } from "@/lib/market-repeat-payers";

/**
 * #1100 — a seller row carries two different things with two different windows:
 *
 *   - `Addresses 7d` is the observatory's 7-day count of distinct addresses that paid the seller;
 *   - `Address concentration · 6 hours` is the top-1 / top-10 address share of the seller's
 *     transfers in the committed 6-hour eth_getLogs sample.
 *
 * The shares are published only where the sample measured the host; every other row says
 * `not measured` (never 0%). The two labels and their windows must never collapse into one
 * "concentration" figure — that was the ambiguity R305 measured.
 */
const NOW = Date.parse("2026-12-25T00:00:00Z");
const html = renderToStaticMarkup(createElement(MarketTable, { market: deriveMarket(marketSellers(), [], NOW) }));
const text = html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

const rows: Record<string, string> = Object.fromEntries(
  [...html.matchAll(/<tr data-row-key="([^"]+)">([\s\S]*?)<\/tr>/g)].map((match) => [match[1], match[2]]),
);

/** The one `<td>` whose data-source is the 6-hour probe: the address-concentration cell. */
function addressShareCell(row: string): string {
  const match = /<td[^>]*data-source="probe"[^>]*>([\s\S]*?)<\/td>/.exec(row);
  if (!match) throw new Error("the seller row has no address-concentration cell");
  return match[1];
}

describe("#1100 the seller table states both windows separately", () => {
  it("names the 7-day count and the 6-hour share column with their own windows", () => {
    expect(html).toContain('data-figure="board.addresses7d"');
    expect(html).toContain('data-figure="board.addressConcentration"');
    expect(text).toContain("Addresses 7d");
    expect(text).toContain("Address concentration · 6 hours");
    expect(text).toContain("top-1 / top-10 address share of transfers");
    expect(text).toContain(`6-hour sample to ${REPEAT_SOURCE.captureDate}`);
    expect(text).not.toContain("Wallets 7d");
    expect(text).not.toContain("Payers 7d");
  });

  it("never uses the bare word Concentration for the accepts figure on the market tab", () => {
    expect(text).not.toContain(">Concentration<");
  });

  it("publishes top-1 and top-10 address share for a measured seller, with the 6-hour window", () => {
    const measured = Object.keys(rows).find((host) => payerMixForHost(host)?.status === "measured");
    expect(measured, "the top rows include at least one host in the committed 6-hour sample").toBeDefined();
    const mix = payerMixForHost(measured as string);
    expect(mix?.topPayerShare).not.toBeNull();
    expect(mix?.topTenShare).not.toBeNull();

    const cell = addressShareCell(rows[measured as string]);
    expect(cell).toContain('data-address-share="measured"');
    expect(cell).toContain(`data-address-share-window="${REPEAT_SOURCE.windowLabel}"`);
    expect(cell).toContain(`top-1 address share of transfers ${((mix?.topPayerShare as number) * 100).toFixed(1)}%`);
    expect(cell).toContain(`top-10 address share of transfers ${((mix?.topTenShare as number) * 100).toFixed(1)}%`);
    expect(cell).toContain(`${REPEAT_SOURCE.windowLabel} to ${REPEAT_SOURCE.captureDate}`);
  });

  it("writes not measured — never 0% — for a seller outside the sample", () => {
    const unmeasured = Object.keys(rows).find((host) => {
      const mix = payerMixForHost(host);
      return mix === null || mix.status !== "measured";
    });
    expect(unmeasured, "the top rows include at least one host outside the sample").toBeDefined();

    const cell = addressShareCell(rows[unmeasured as string]);
    expect(cell).toContain('data-address-share="not measured"');
    expect(cell).toContain("not measured");
    expect(cell).not.toMatch(/\d+(?:\.\d+)?%/);
    expect(cell).not.toContain("0.0%");
  });

  it("says addresses, not payers or wallets, in the share cell", () => {
    for (const row of Object.values(rows)) {
      const cell = addressShareCell(row);
      expect(cell.toLowerCase()).not.toMatch(/\bpayer\b/);
      expect(cell.toLowerCase()).not.toMatch(/\bwallet\b/);
    }
  });
});
