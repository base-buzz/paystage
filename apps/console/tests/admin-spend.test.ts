import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// `admin-spend` reaches `server-only` through the Supabase helper; the pure functions under test do not.
vi.mock("server-only", () => ({}));

import { SpendView, spendCoverage } from "@/components/admin/tabs/SpendTab";
import { formatSpendUsd } from "@/lib/admin-format";
import { summariseSpend, type SpendRead, type SpendRow } from "@/lib/admin-spend";

/** Coverage uses a non-breaking space so "agent turns" never splits onto two lines; compare as prose. */
const prose = (value: string) => value.replace(/\u00a0/g, " ");

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

function row(overrides: Partial<SpendRow> = {}): SpendRow {
  return {
    id: 1,
    at: "2026-12-14T08:12:00.000Z",
    provider: "openai",
    model: "o4-mini",
    tokens_in: "1000",
    tokens_out: "20",
    usd: "0.000081",
    source: "lane",
    session_id: "lane/admin-spend-panel",
    row_id: 1233,
    note: null,
    pricing_source: "LIST",
    pricing_read_at: "2026-12-14T00:40:53.012Z",
    ...overrides,
  };
}

function read(rows: SpendRow[]): SpendRead {
  return { state: "ok", n: rows.length, asOf: rows.at(-1)?.at ?? null, rows, truncated: false };
}

/** The five rows the live ledger held on 2026-12-14: $0.000153, 0 unpriced. */
function todayRows(): SpendRow[] {
  return [
    row({ id: 1, at: "2026-12-14T02:09:00.000Z", usd: "0.000081" }),
    row({ id: 2, at: "2026-12-14T03:21:00.000Z", model: "gemini-3-flash-preview", provider: "google", usd: "0.000027" }),
    row({ id: 3, at: "2026-12-14T04:44:00.000Z", model: "glm-5.3-flash-ultrafast", provider: "z-ai", usd: "0.000018" }),
    row({ id: 4, at: "2026-12-14T06:12:00.000Z", model: "deepseek-v4.1-flash-ultrafast", provider: "deepseek", usd: "0.000015" }),
    row({ id: 5, at: "2026-12-14T08:12:00.000Z", usd: "0.000012" }),
  ];
}

describe("formatSpendUsd keeps unknown and zero different", () => {
  it("renders null as — (unpriced), never $0.00", () => {
    expect(formatSpendUsd(null)).toBe("— (unpriced)");
    expect(formatSpendUsd(undefined)).toBe("— (unpriced)");
    expect(formatSpendUsd(Number.NaN)).toBe("— (unpriced)");
  });

  it("renders a quoted-free call as $0.00", () => {
    expect(formatSpendUsd(0)).toBe("$0.00");
  });

  it("keeps six places for a sub-cent amount rather than rounding a real bill to zero", () => {
    expect(formatSpendUsd(0.000153)).toBe("$0.000153");
    expect(formatSpendUsd(0.000001)).toBe("$0.000001");
  });

  it("renders ordinary money with two places", () => {
    expect(formatSpendUsd(1.5)).toBe("$1.50");
    expect(formatSpendUsd(12.345)).toBe("$12.35");
  });
});

describe("summariseSpend reports the floor with its coverage", () => {
  it("totals five calls at $0.000153 with 0 unpriced, as the live table did", () => {
    const data = summariseSpend(read(todayRows()), NOW);
    expect(data.today.calls).toBe(5);
    expect(data.today.unpriced).toBe(0);
    expect(data.today.usd).toBeCloseTo(0.000153, 12);
    expect(formatSpendUsd(data.today.usd)).toBe("$0.000153");
    expect(prose(spendCoverage(data.today))).toBe("5 calls · 0 unpriced · excludes agent turns");
  });

  it("counts an unpriced row beside the money and never adds it to the total", () => {
    const data = summariseSpend(
      read([...todayRows(), row({ id: 6, at: "2026-12-14T08:30:00.000Z", usd: null })]),
      NOW,
    );
    expect(data.today.calls).toBe(6);
    expect(data.today.unpriced).toBe(1);
    expect(formatSpendUsd(data.today.usd)).toBe("$0.000153");
    expect(prose(spendCoverage(data.today))).toBe("6 calls · 1 unpriced · excludes agent turns");
  });

  it("a day whose every row is unpriced has usd null, not zero", () => {
    const data = summariseSpend(
      read([row({ at: "2026-12-14T08:30:00.000Z", usd: null }), row({ id: 2, at: "2026-12-14T08:31:00.000Z", usd: null })]),
      NOW,
    );
    expect(data.today.unpriced).toBe(2);
    expect(data.today.usd).toBeNull();
    expect(formatSpendUsd(data.today.usd)).toBe("— (unpriced)");
  });

  it("a quoted-free row sums to $0.00, which is a measurement", () => {
    const data = summariseSpend(read([row({ usd: "0" })]), NOW);
    expect(data.today.calls).toBe(1);
    expect(data.today.usd).toBe(0);
    expect(formatSpendUsd(data.today.usd)).toBe("$0.00");
  });

  it("an empty read is no calls and no total, not $0.00", () => {
    const data = summariseSpend(read([]), NOW);
    expect(data.totalCalls).toBe(0);
    expect(data.totalUsd).toBeNull();
    expect(data.today.usd).toBeNull();
  });

  it("agrees with the live ledger's 7-day total when no row is unpriced", () => {
    const data = summariseSpend(read(todayRows()), NOW);
    expect(data.totalCalls).toBe(5);
    expect(data.totalUsd).toBeCloseTo(0.000153, 12);
    expect(data.unpricedTotal).toBe(0);
  });

  it("groups tokens by provider/model and sorts by priced money", () => {
    const data = summariseSpend(
      read([
        row({ id: 1, provider: "openai", model: "o4-mini", tokens_in: "1000", tokens_out: "20", usd: "0.000081" }),
        row({ id: 2, provider: "openai", model: "o4-mini", tokens_in: "500", tokens_out: "10", usd: "0.000012" }),
        row({ id: 3, provider: "google", model: "gemini-3-flash-preview", tokens_in: "200", tokens_out: "5", usd: "0.000027" }),
      ]),
      NOW,
    );
    expect(data.models[0].model).toBe("o4-mini");
    expect(data.models[0].calls).toBe(2);
    expect(data.models[0].tokensIn).toBe(1500);
    expect(data.models[0].tokensOut).toBe(30);
    expect(data.models[0].usd).toBeCloseTo(0.000093, 12);
  });

  it("names every included source, including a zero count", () => {
    const data = summariseSpend(read(todayRows()), NOW);
    expect(data.bySource.map((source) => source.key)).toEqual(["lane", "cos", "research", "probe", "backfill"]);
  });

  it("flags a price quote older than the window as stale", () => {
    const stale = summariseSpend(
      read([row({ pricing_read_at: "2026-12-12T00:00:00.000Z" })]),
      NOW,
    );
    expect(stale.pricingStale).toBe(true);
    const fresh = summariseSpend(read([row({ pricing_read_at: "2026-12-14T08:00:00.000Z" })]), NOW);
    expect(fresh.pricingStale).toBe(false);
  });
});

describe("the Spend view never prints a floor as the bill", () => {
  it("shows the total with coverage in the same block", () => {
    const markup = renderToStaticMarkup(createElement(SpendView, { data: summariseSpend(read(todayRows()), NOW) }));
    expect(markup).toContain("data-spend-total-row");
    expect(markup).toContain("$0.000153");
    expect(prose(markup)).toContain("5 calls · 0 unpriced · excludes agent turns");
    expect(markup).toContain("agent turns are not in this total yet.");
  });

  it("renders `n unpriced` beside the money and never folds it in", () => {
    const data = summariseSpend(
      read([...todayRows(), row({ id: 6, at: "2026-12-14T08:30:00.000Z", usd: null })]),
      NOW,
    );
    const markup = renderToStaticMarkup(createElement(SpendView, { data }));
    expect(prose(markup)).toContain("6 calls · 1 unpriced · excludes agent turns");
    expect(markup).toContain("$0.000153");
    expect(markup).not.toContain("$0.00<");
  });

  it("an empty table says no spend recorded and does not print $0.00", () => {
    const markup = renderToStaticMarkup(createElement(SpendView, { data: summariseSpend(read([]), NOW) }));
    expect(markup).toContain("No spend recorded");
    expect(markup).toContain("nothing recorded");
    expect(markup).not.toContain("$0.00");
    expect(markup).not.toContain("data-figure");
  });

  it("an unreadable ledger is one banner, no figures and no zero", () => {
    const markup = renderToStaticMarkup(
      createElement(SpendView, {
        data: summariseSpend({ state: "no_service_key", n: null, asOf: null, rows: [], truncated: false }, NOW),
      }),
    );
    expect(markup).toContain("needs a service key");
    expect(markup).toContain("data-absence-banner");
    expect(markup).not.toContain("data-panel=");
    expect(markup).not.toContain("$0.00");
  });

  it("keeps #1233 in the source as a comment and out of the UI", () => {
    const source = readFileSync(new URL("../src/components/admin/tabs/SpendTab.tsx", import.meta.url), "utf8");
    expect(source).toContain("#1233");
    const markup = renderToStaticMarkup(createElement(SpendView, { data: summariseSpend(read(todayRows()), NOW) }));
    expect(markup).not.toContain("#1233");
  });
});
