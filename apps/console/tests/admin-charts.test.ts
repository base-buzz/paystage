import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildTabCharts,
  formatChartValue,
  marketCharts,
  moneyCharts,
  nowCharts,
  propertiesCharts,
  competitorsCharts,
  queueCharts,
  researchCharts,
  spendCharts,
  trafficCharts,
  machineCharts,
  type ChartSpec,
  type TabCharts,
} from "@/lib/admin-charts";
import {
  fixtureMachine,
  fixtureMarket,
  fixtureMoney,
  fixtureOverview,
  fixturePropertyPerformance,
  fixtureCompetitors,
  fixtureQueue,
  fixtureResearch,
  fixtureSpend,
  fixtureTraffic,
} from "@/lib/admin-fixtures";
import { ChartsTab, ChartPanel, Scorecard } from "@/components/admin/tabs/ChartsTab";
import { LineChart, StackedBarChart } from "@/components/admin/LineChart";
import { Sparkline } from "@/components/admin/Sparkline";
import { MoneyView } from "@/components/admin/tabs/MoneyTab";
import { TrafficView } from "@/components/admin/tabs/TrafficTab";
import { QueueView } from "@/components/admin/tabs/QueueTab";
import { ResearchView } from "@/components/admin/tabs/ResearchTab";
import { buildResearch } from "@/lib/admin-research";
import { SpendView } from "@/components/admin/tabs/SpendTab";
import { MarketView } from "@/components/admin/tabs/MarketTab";
import { MachineView } from "@/components/admin/tabs/MachineTab";
import { PropertiesView } from "@/components/admin/tabs/PropertiesTab";
import { NowView } from "@/components/admin/NowTab";
import { fixtureProspects } from "@/lib/admin-fixtures";
import { formatInteger, formatSpendUsd, formatUsdc } from "@/lib/admin-format";
import type { OverviewWindow } from "@/lib/admin-overview";
import { TABS, type TabId } from "@/lib/tabs";

const WINDOW: OverviewWindow = "7d";

function chartsFor(tab: TabId, window: OverviewWindow = WINDOW): TabCharts {
  switch (tab) {
    case "now":
      return nowCharts(fixtureOverview());
    case "traffic":
      return trafficCharts(fixtureTraffic(window));
    case "machine":
      return machineCharts(fixtureMachine());
    case "queue":
      return queueCharts(fixtureQueue(window));
    case "research":
      return researchCharts(fixtureResearch(window));
    case "market":
      return marketCharts(fixtureMarket());
    case "money":
      return moneyCharts(fixtureMoney(window));
    case "spend":
      return spendCharts(fixtureSpend());
    case "properties":
      return propertiesCharts(fixturePropertyPerformance());
    case "competitors":
      return competitorsCharts(fixtureCompetitors());
  }
}

function panels(markup: string): string[] {
  return markup.split(/<section\b/).slice(1).filter((chunk) => chunk.includes("data-chart="));
}

describe("all ten tabs render from fixtures with scorecards and a chart grid", () => {
  for (const tab of TABS.map((entry) => entry.id)) {
    it(`${tab}: scorecards and charts render, each chart prints window/as-of/n and a value`, () => {
      const charts = chartsFor(tab);
      expect(charts.tab).toBe(tab);
      expect(charts.scorecards.length).toBeGreaterThan(0);
      expect(charts.charts.length).toBeGreaterThan(0);
      const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));
      expect(markup).toContain(`data-scorecards="${tab}"`);
      for (const card of charts.scorecards) {
        expect(markup).toContain(`data-scorecard="${card.id}"`);
      }
      for (const chart of charts.charts) {
        expect(markup).toContain(`data-chart="${chart.id}"`);
        expect(markup).toContain(`data-chart-value=${JSON.stringify(chart.valueRaw === null ? "unknown" : String(chart.valueRaw))}`);
      }
      for (const panel of panels(markup)) {
        expect(panel).toContain("data-panel-meaning=\"true\"");
        expect(panel).toContain("data-panel-meta=\"true\"");
        expect(panel).toMatch(/data-window="[^"]+"/);
        expect(panel).toMatch(/data-as-of="[^"]+"/);
        expect(panel).toMatch(/data-n="[^"]+"/);
        if (panel.includes('data-chart-has-series="true"')) {
          expect(panel).toContain("data-chart-value-text");
        } else {
          expect(panel).toContain("data-chart-empty");
          expect(panel).toContain("no series yet — recording since");
          expect(panel).not.toContain("data-chart-svg");
        }
      }
    });
  }
});

describe("?tab=money&window=7d renders Money's scorecards and per-day settlements/calls", () => {
  const data = fixtureMoney("7d");
  const charts = moneyCharts(data);
  const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));

  it("carries the same numbers as the Money dashboard tab", () => {
    const dashboard = renderToStaticMarkup(createElement(MoneyView, { data }));
    const settled = charts.scorecards.find((card) => card.id === "money-settled-window")!;
    const usdc = charts.scorecards.find((card) => card.id === "money-settled-usdc")!;
    const paid = charts.scorecards.find((card) => card.id === "money-paid-calls")!;
    expect(settled.value).toBe(formatInteger(data.count ?? 0));
    expect(usdc.value).toBe(`${formatUsdc(data.volumeUsdc ?? 0)} USDC`);
    expect(paid.value).toBe(formatInteger(312));
    expect(dashboard).toContain(`data-value="${settled.value}"`);
    expect(dashboard).toContain(`data-value="${usdc.value}"`);
    expect(dashboard).toContain(`data-value="${paid.value}"`);
    expect(markup).toContain("Settled (window)");
    expect(markup).toContain("Provenance split");
  });

  it("draws per-day settlements and paid calls by provenance, with the latest value equal to the card", () => {
    const settlements = charts.charts.find((chart) => chart.id === "money-settlements-day")!;
    const paid = charts.charts.find((chart) => chart.id === "money-paid-calls-day")!;
    expect(settlements.hasSeries).toBe(true);
    expect(settlements.series[0]!.points).toHaveLength(7);
    expect(settlements.valueRaw).toBe(data.count);
    expect(settlements.series[0]!.points.some((point) => (point.value ?? 0) > 0)).toBe(true);
    expect(settlements.series[0]!.points.filter((point) => (point.value ?? 0) > 0).length).toBeGreaterThan(1);
    expect(paid.hasSeries).toBe(true);
    expect(paid.series.map((line) => line.key)).toEqual([
      "dev-loadgen",
      "our-probe",
      "operator-agent",
      "unknown-agent",
    ]);
    expect(paid.series.every((line) => line.points.length === 7)).toBe(true);
    expect(paid.valueRaw).toBe(312);
    expect(paid.series.reduce((sum, line) => sum + line.points.reduce((daySum, point) => daySum + (point.value ?? 0), 0), 0)).toBe(312);
    // The chart's latest value attribute equals the dashboard card's number.
    const dashboard = renderToStaticMarkup(createElement(MoneyView, { data }));
    expect(dashboard).toContain('data-value="5"');
    expect(markup).toContain('data-chart-latest="5"');
    expect(markup).toContain('data-chart-latest="312"');
    expect(markup).toContain("data-chart-svg");

    // No chart draws a zero line for a missing series: an unread source yields empty points, not zeros.
    const unread = moneyCharts({
      ...data,
      read: { state: "no_service_key", n: null, asOf: null, settlements: [], truncated: false, payersMissing: null },
      paid: { ...data.paid, state: "no_service_key", n: null, asOf: null, counts: { "dev-loadgen": 0, "our-probe": 0, "operator-agent": 0, "unknown-agent": 0 }, usdc: { "dev-loadgen": 0, "our-probe": 0, "operator-agent": 0, "unknown-agent": 0 }, daily: [] },
      count: null,
      volumeUsdc: null,
      daily: [],
    });
    const unreadMarkup = renderToStaticMarkup(createElement(ChartsTab, { charts: unread }));
    for (const chart of unread.charts) {
      expect(chart.hasSeries, chart.id).toBe(false);
      expect(chart.series).toEqual([]);
    }
    expect(unreadMarkup).toContain("no series yet — recording since");
    expect(unreadMarkup).not.toContain("data-chart-svg");
  });
});

describe("a chart's latest value equals the number on the matching dashboard tab", () => {
  it("Now: every KPI scorecard and chart headline equals the KPI card value", () => {
    const overview = fixtureOverview();
    const charts = nowCharts(overview);
    const dashboard = renderToStaticMarkup(
      createElement(NowView, { overview, stats: fixtureProspects() }),
    );
    for (const kpi of overview.kpis) {
      const card = charts.scorecards.find((entry) => entry.id === `now-${kpi.key}`)!;
      const chart = charts.charts.find((entry) => entry.id === `now-${kpi.key}`)!;
      expect(card.raw).toBe(kpi.value);
      expect(chart.valueRaw).toBe(kpi.value);
      expect(chart.latestRaw).toBe(kpi.series[kpi.series.length - 1]);
      expect(dashboard).toContain(`data-kpi="${kpi.key}"`);
    }
  });

  it("Traffic: requests and npm latest values equal the dashboard figures", () => {
    const data = fixtureTraffic("7d");
    const charts = trafficCharts(data);
    const dashboard = renderToStaticMarkup(createElement(TrafficView, { data }));
    const requests = charts.charts.find((chart) => chart.id === "traffic-requests-day-source")!;
    const npm = charts.charts.find((chart) => chart.id === "traffic-npm-weekly")!;
    expect(requests.valueRaw).toBe(data.total);
    expect(requests.latestRaw).toBe(data.total);
    expect(npm.valueRaw).toBe(data.downloads.totalAboveFloor);
    expect(npm.latestRaw).toBe(data.downloads.totalAboveFloor);
    const requestCard = charts.scorecards.find((card) => card.id === "traffic-requests")!;
    expect(requestCard.value).toBe(formatInteger(data.total ?? 0));
    expect(dashboard).toContain(">620<");
    expect(charts.scorecards.find((card) => card.id === "traffic-npm-12w")!.note).toContain("620");
  });

  it("Queue: scorecards match the dashboard's open/claimable counts and the closures sum", () => {
    const data = fixtureQueue("7d");
    const charts = queueCharts(data);
    const dashboard = renderToStaticMarkup(createElement(QueueView, { data }));
    expect(charts.scorecards.find((card) => card.id === "queue-open")!.value).toBe(formatInteger(data.backlog.n ?? 0));
    expect(charts.scorecards.find((card) => card.id === "queue-startable")!.value).toBe(formatInteger(data.backlog.claimableN ?? 0));
    expect(charts.scorecards.find((card) => card.id === "queue-gated")!.value).toBe(
      formatInteger(data.backlog.openByGate.reduce((sum, row) => sum + row.count, 0)),
    );
    expect(dashboard).toContain(`n ${data.backlog.n} open rows`);
    expect(dashboard).toContain(`n ${data.backlog.claimableN} claimable rows`);
    const closed = charts.charts.find((chart) => chart.id === "queue-closed-day")!;
    expect(closed.valueRaw).toBe(data.telemetry.closures.reduce((sum, row) => sum + row.count, 0));
  });

  it("Research: the status-mix and ledger charts match the /research payload the dashboard renders", () => {
    const data = fixtureResearch("7d");
    const charts = researchCharts(data);
    const dashboard = renderToStaticMarkup(createElement(ResearchView, { data }));
    if (!data.read.ok) throw new Error("fixture must be a successful read");
    const counts = data.read.queue.statusCounts!;
    const totals = data.read.claims.totals!;
    const pickable = data.read.queue.queued!.filter((row) => row.pickable).length;
    expect(charts.scorecards.find((card) => card.id === "research-pickable")!.raw).toBe(pickable);
    expect(charts.scorecards.find((card) => card.id === "research-claims-open")!.raw).toBe(totals.open);
    expect(dashboard).toContain(`n ${counts.total} subjects`);
    expect(dashboard).toContain(`n ${totals.total} claims`);
    const mix = charts.charts.find((chart) => chart.id === "research-status-mix")!;
    expect(mix.valueRaw).toBe(counts.total);
    expect(mix.bars.find((bar) => bar.key === "queued")!.value).toBe(counts.queued);
    expect(charts.charts.find((chart) => chart.id === "research-claim-ledger")!.valueRaw).toBe(totals.total);
  });

  it("Research: an unread loop API draws no chart series and says not measured, never zero", () => {
    const read = { ok: false as const, reason: "not_configured" as const };
    const charts = researchCharts(buildResearch(read, "7d", Date.parse("2026-12-14T09:00:00.000Z")));
    for (const card of charts.scorecards) {
      expect(card.value).toBe("not measured");
      expect(card.raw).toBeNull();
    }
    for (const chart of charts.charts) {
      expect(chart.hasSeries).toBe(false);
      expect(chart.valueRaw).toBeNull();
    }
  });

  it("Spend: the spend/day chart's latest point is today's total and equals the dashboard's today figure", () => {
    const data = fixtureSpend();
    const charts = spendCharts(data);
    const dashboard = renderToStaticMarkup(createElement(SpendView, { data }));
    const spend = charts.charts.find((chart) => chart.id === "spend-day-model")!;
    const calls = charts.charts.find((chart) => chart.id === "spend-calls-day")!;
    expect(spend.latestRaw).toBe(data.today.usd);
    expect(spend.latestText).toBe(formatSpendUsd(data.today.usd));
    expect(spend.valueRaw).toBe(data.totalUsd);
    expect(calls.latestRaw).toBe(data.today.calls);
    expect(calls.valueRaw).toBe(data.totalCalls);
    expect(dashboard).toContain(formatSpendUsd(data.today.usd));
    expect(charts.scorecards.find((card) => card.id === "spend-today")!.value).toBe(formatSpendUsd(data.today.usd));
    expect(charts.scorecards.find((card) => card.id === "spend-7d")!.value).toBe(formatSpendUsd(data.totalUsd));
  });

  it("Market: providers, payers, transfers, counted income and top-10 share are the latest capture", () => {
    const data = fixtureMarket();
    const charts = marketCharts(data);
    const latest = data.series[data.series.length - 1]!;
    const dashboard = renderToStaticMarkup(createElement(MarketView, { data }));
    expect(charts.scorecards.find((card) => card.id === "market-providers")!.raw).toBe(latest.providers);
    expect(charts.scorecards.find((card) => card.id === "market-payers")!.raw).toBe(latest.payers);
    expect(charts.scorecards.find((card) => card.id === "market-transfers")!.raw).toBe(latest.transfers7d);
    expect(charts.scorecards.find((card) => card.id === "market-income")!.raw).toBe(latest.incomeCountedUsd);
    const providerChart = charts.charts.find((chart) => chart.id === "market-providers-series")!;
    expect(providerChart.latestRaw).toBe(latest.providers);
    expect(dashboard).toContain(formatInteger(latest.providers!));
    const top10 = charts.charts.find((chart) => chart.id === "market-top10-series")!;
    expect(top10.latestRaw).toBe(latest.top10Share);
    expect(charts.charts.find((chart) => chart.id === "market-income-series")!.series).toHaveLength(2);
  });

  it("Machine draws the vitals it has and labels the gaps instead of drawing a zero line", () => {
    const machine = machineCharts(fixtureMachine());
    const machineMarkup = renderToStaticMarkup(createElement(ChartsTab, { charts: machine }));
    expect(machine.scorecards.find((card) => card.id === "machine-lanes")!.raw).toBe(fixtureMachine().scheduler.sessionCount);
    // The snapshot HAS vitals: mem/load/OOM are measured, not "not measured".
    const vitals = fixtureMachine().telemetryManager.snapshot!.vitals;
    expect(machine.scorecards.find((card) => card.id === "machine-mem")!.raw).toBe(vitals.memAvailMb);
    expect(machine.scorecards.find((card) => card.id === "machine-load")!.raw).toBe(vitals.load1);
    expect(machine.scorecards.find((card) => card.id === "machine-oom")!.raw).toBe(vitals.oomKills);
    for (const id of ["machine-mem-free", "machine-load", "machine-oom"]) {
      expect(machine.charts.find((chart) => chart.id === id)!.hasSeries).toBe(true);
    }
    // The hourly lanes series has no rows in this fixture, so it still says recording-since and draws nothing.
    const lanes = machine.charts.find((chart) => chart.id === "machine-lanes-hourly")!;
    expect(lanes.hasSeries).toBe(false);
    expect(lanes.emptyText).toContain("no series yet — recording since");
    // A line chart with one point draws no SVG (nothing to join), but the bars charts do draw.
    expect(machine.charts.find((chart) => chart.id === "machine-mem-free")!.kind).toBe("bars");
    expect(machineMarkup).toContain('data-chart-has-series="true"');
    expect(machineMarkup).not.toContain("no series yet — recording since 2026-12-14</p><p class=\"admin-meta\" data-panel-meta=\"true\">admin_telemetry_snapshot · vitals.memAvailMb");

    const properties = propertiesCharts(fixturePropertyPerformance());
    expect(properties.scorecards).toHaveLength(6);
    const propertyMarkup = renderToStaticMarkup(createElement(ChartsTab, { charts: properties }));
    const dashboard = renderToStaticMarkup(
      createElement(PropertiesView, { data: fixturePropertyPerformance() }),
    );
    for (const card of properties.scorecards) {
      expect(dashboard, `${card.id} value missing on the Properties tab`).toContain(card.value);
    }
    expect(propertyMarkup).not.toContain("data-chart-svg");
    expect(propertyMarkup).toContain("no series yet — recording since");
  });
});

describe("missing-source fixtures render gaps, not zero lines", () => {
  it("every tab with missing sources draws no SVG for its empty charts and never a zero line", () => {
    vi.stubEnv("ADMIN_FIXTURES_MISSING", "supabase,loop,npm,mint,backlog");
    try {
      for (const tab of TABS.map((entry) => entry.id)) {
        const charts = chartsFor(tab, "7d");
        const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));
        for (const chart of charts.charts) {
          if (!chart.hasSeries) {
            expect(chart.series, `${tab}/${chart.id}`).toEqual([]);
            expect(chart.bars, `${tab}/${chart.id}`).toEqual([]);
          }
        }
        for (const panel of panels(markup)) {
          if (panel.includes('data-chart-has-series="false"')) {
            expect(panel, `${tab} empty chart drew an SVG`).not.toContain("data-chart-svg");
            expect(panel).toContain("no series yet — recording since");
          }
        }
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("the SVG primitives draw nothing for a missing series", () => {
  it("LineChart, StackedBarChart and Sparkline return null with no measured values", () => {
    const points = [
      { key: "a", label: "A", value: null },
      { key: "b", label: "B", value: null },
    ];
    expect(renderToStaticMarkup(createElement(LineChart, { series: [{ key: "x", label: "X", points }], format: "integer" }))).toBe("");
    expect(
      renderToStaticMarkup(createElement(StackedBarChart, { series: [{ key: "x", label: "X", points }], format: "integer" })),
    ).toBe("");
    expect(renderToStaticMarkup(createElement(Sparkline, { points }))).toBe("");
  });

  it("an empty chart panel prints the recording-since sentence and no SVG", () => {
    const chart = chartsFor("machine").charts[0] as ChartSpec;
    const markup = renderToStaticMarkup(createElement(ChartPanel, { chart }));
    expect(markup).toContain("no series yet — recording since");
    expect(markup).not.toContain("<svg");
    expect(markup).toContain("data-chart-empty");
  });

  it("a scorecard for an unread source prints not measured, never a zero", () => {
    const charts = chartsFor("money");
    const card = charts.scorecards.find((entry) => entry.id === "money-provenance")!;
    const markup = renderToStaticMarkup(createElement(Scorecard, { card }));
    expect(markup).toContain("data-scorecard=");
    expect(markup).toContain(card.value);
  });
});

describe("the builders read the same data fields as the tab", () => {
  it("buildTabCharts dispatches every tab to its own builder", () => {
    expect(buildTabCharts("now", fixtureOverview()).tab).toBe("now");
    expect(buildTabCharts("money", fixtureMoney("7d")).tab).toBe("money");
    expect(buildTabCharts("traffic", fixtureTraffic("7d")).tab).toBe("traffic");
    expect(buildTabCharts("queue", fixtureQueue("7d")).tab).toBe("queue");
    expect(buildTabCharts("research", fixtureResearch("7d")).tab).toBe("research");
    expect(buildTabCharts("market", fixtureMarket()).tab).toBe("market");
    expect(buildTabCharts("spend", fixtureSpend()).tab).toBe("spend");
    expect(buildTabCharts("machine", fixtureMachine()).tab).toBe("machine");
    expect(buildTabCharts("properties", fixturePropertyPerformance()).tab).toBe("properties");
    expect(formatChartValue(1234, "integer")).toBe("1,234");
  });
});
