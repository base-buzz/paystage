import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MoneyView } from "@/components/admin/tabs/MoneyTab";
import { NowView } from "@/components/admin/NowTab";
import { fixtureEffortConversion, fixtureMoney, fixtureOverview, fixtureProspects } from "@/lib/admin-fixtures";
import { summariseMoney, type MoneyData } from "@/lib/admin-money";
import { PROVENANCE_LABELS } from "@/lib/provenance";

/**
 * The Money surface's load-bearing rule: every money figure prints its four-label provenance split
 * in the same view. `moneyFiguresWithoutSplit` is the guard; the negative case proves the guard can
 * fail, which is what makes it a test rather than a promise.
 */

function moneyFigures(markup: string): string[] {
  return markup
    .split(/<figure\b/)
    .slice(1)
    .map((chunk) => chunk.split("</figure>")[0] ?? chunk)
    .filter((chunk) => chunk.includes("data-money-figure"));
}

export function moneyFiguresWithoutSplit(markup: string): string[] {
  const missing: string[] = [];
  for (const chunk of moneyFigures(markup)) {
    const id = /data-money-figure="([^"]+)"/.exec(chunk)?.[1] ?? "unnamed";
    if (!chunk.includes("data-provenance-split")) {
      missing.push(id);
      continue;
    }
    const labels = [...chunk.matchAll(/data-provenance-label="([^"]+)"/g)].map((match) => match[1]);
    const complete =
      labels.length === PROVENANCE_LABELS.length && PROVENANCE_LABELS.every((label) => labels.includes(label));
    if (!complete) missing.push(id);
  }
  // A money figure rendered with a bare `data-figure` and no money-figure frame is also a failure.
  const outsideFigures = markup.replace(/<figure\b[^>]*data-money-figure[\s\S]*?<\/figure>/g, "");
  if (outsideFigures.includes("data-figure")) missing.push("unframed-figure");
  return missing;
}

function emptyData(ever: boolean | null): MoneyData {
  return summariseMoney(
    { state: "ok", n: 0, asOf: null, settlements: [], truncated: false, payersMissing: 0 },
    "7d",
    Date.parse("2026-12-14T09:00:00Z"),
    { ever: { settled: ever, payingAddress: ever, paidCalls: ever } },
  );
}

describe("every money figure prints its four-label provenance split", () => {
  it("fixture Money figures all carry dev-loadgen, our-probe, operator-agent and unknown-agent", () => {
    const markup = renderToStaticMarkup(createElement(MoneyView, { data: fixtureMoney() }));
    const figures = moneyFigures(markup);
    expect(figures.length).toBeGreaterThanOrEqual(4);
    expect(moneyFiguresWithoutSplit(markup)).toEqual([]);
    for (const chunk of figures) {
      for (const label of PROVENANCE_LABELS) expect(chunk).toContain(`data-provenance-label="${label}"`);
    }
    expect(markup).toContain('data-provenance-split="money-last-five"');
  });

  it("the Now tab's money KPI cards carry the same four-label split", () => {
    const markup = renderToStaticMarkup(
      createElement(NowView, { overview: fixtureOverview(), stats: fixtureProspects(), effort: fixtureEffortConversion() }),
    );
    for (const key of ["paid_calls", "usdc_settled"]) {
      const article = markup.split(/<article\b/).slice(1).find((chunk) => chunk.includes(`data-kpi="${key}"`));
      expect(article, `${key} card missing`).toBeDefined();
      expect(article).toContain(`data-provenance-split="now-${key}"`);
      for (const label of PROVENANCE_LABELS) expect(article).toContain(`data-provenance-label="${label}"`);
    }
  });

  it("fails when a money figure renders without its split", () => {
    const unsplit = '<figure data-money-figure="money-unsplit"><strong data-figure data-value="5">5</strong></figure>';
    expect(moneyFiguresWithoutSplit(unsplit)).toEqual(["money-unsplit"]);

    const unframed = '<div data-panel="x"><strong data-figure data-value="5">5</strong></div>';
    expect(moneyFiguresWithoutSplit(unframed)).toEqual(["unframed-figure"]);

    const partial =
      '<figure data-money-figure="money-partial"><div data-provenance-split="money-partial">' +
      '<span data-provenance-label="unknown-agent">unknown agent</span></div></figure>';
    expect(moneyFiguresWithoutSplit(partial)).toEqual(["money-partial"]);
  });

  it("a figure missing only one of the four labels is still a failure", () => {
    const missingOne =
      '<figure data-money-figure="money-three">' +
      '<div data-provenance-split="money-three">' +
      PROVENANCE_LABELS.slice(0, 3)
        .map((label) => `<span data-provenance-label="${label}">${label}</span>`)
        .join("") +
      '</div></figure>';
    expect(moneyFiguresWithoutSplit(missingOne)).toEqual(["money-three"]);
  });

  it("renormalises legacy stored source values into the four-label split", () => {
    const data = summariseMoney(
      {
        state: "ok",
        n: 1,
        asOf: "2026-12-13T12:00:00.000Z",
        settlements: [
          {
            ts: "2026-12-13T12:00:00.000Z",
            amountUsdc: 0.002,
            payer: "0xabc",
            network: "eip155:8453",
            txHash: "0xdef",
            source: "real",
          },
        ],
        truncated: false,
        payersMissing: 0,
      },
      "7d",
      Date.parse("2026-12-14T09:00:00Z"),
    );
    expect(data.provenance.counts).toEqual({
      "dev-loadgen": 0,
      "our-probe": 0,
      "operator-agent": 0,
      "unknown-agent": 1,
    });
    expect(data.provenance.usdc["unknown-agent"]).toBe(0.002);
  });
});

describe("0 and never are distinguishable in words on Money", () => {
  it("an empty window with rows outside it is a zero, not never", () => {
    const markup = renderToStaticMarkup(createElement(MoneyView, { data: emptyData(true) }));
    expect(markup).toContain("0 settlements in this window");
    expect(markup).toContain("a measured zero, not never");
    expect(markup).not.toContain("Never — no settlement");
  });

  it("an empty history says never in words", () => {
    const markup = renderToStaticMarkup(createElement(MoneyView, { data: emptyData(false) }));
    expect(markup).toContain("Never — no settlement has ever been recorded");
    expect(markup).not.toContain(">0 settlements in this window<");
  });
});
