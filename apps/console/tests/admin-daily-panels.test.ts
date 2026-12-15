import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ChartsTab } from "@/components/admin/tabs/ChartsTab";
import { queueCharts, propertiesCharts } from "@/lib/admin-charts";
import { fixtureAdminDaily, fixturePropertyPerformance, fixtureQueue } from "@/lib/admin-fixtures";
import {
  ADMIN_DAILY_READERS,
  OLDEST_CLAIM_AGE_METRIC,
  PROPERTY_TRAFFIC_PREFIX,
  emptyAdminDaily,
} from "@/lib/admin-daily";
import { propertyOfTool } from "@/lib/admin-traffic";

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

describe("the wave-2 queue panels draw from admin_daily", () => {
  const daily = fixtureAdminDaily("7d");

  it("the fixture is a ready week with all three families", () => {
    expect(daily.ready).toBe(true);
    expect(daily.recordedDays).toBe(7);
    expect(daily.recordedDaysByFamily).toEqual({ queueStates: 7, oldestClaimAge: 7, propertyTraffic: 7 });
    expect(daily.recordingSince).toBe("2026-12-08");
  });

  it("queue state mix and oldest-claim age render as lines/bars with the named readers", () => {
    const charts = queueCharts(fixtureQueue("7d"), daily);
    const mix = charts.charts.find((chart) => chart.id === "queue-state-mix-day")!;
    expect(mix.hasSeries).toBe(true);
    expect(mix.kind).toBe("stacked-bars");
    expect(mix.source).toBe(ADMIN_DAILY_READERS.queueState.reader);
    expect(mix.series.map((line) => line.key)).toEqual(
      expect.arrayContaining(["queue.state.queued", "queue.state.taken", "queue.state.closed"]),
    );
    expect(mix.series.every((line) => line.points.length === 7)).toBe(true);
    expect(mix.valueRaw).toBe(
      daily.queueStates.reduce((sum, line) => sum + line.points.reduce((s, point) => s + point.value, 0), 0),
    );
    // The headline and the stacked legend are both window totals; the latest point is the newest day only.
    expect(mix.latestRaw).toBe(daily.queueStates.reduce((sum, line) => sum + (line.latest?.value ?? 0), 0));
    expect(mix.valueRaw).not.toBe(mix.latestRaw);

    const oldest = charts.charts.find((chart) => chart.id === "queue-oldest-claim-age")!;
    expect(oldest.hasSeries).toBe(true);
    expect(oldest.kind).toBe("line");
    expect(oldest.source).toBe(ADMIN_DAILY_READERS.oldestClaimAge.reader);
    expect(oldest.series[0]!.key).toBe(OLDEST_CLAIM_AGE_METRIC);
    expect(oldest.series[0]!.points).toHaveLength(7);
    expect(oldest.latestRaw).toBe(daily.oldestClaimAge!.latest!.value);
    expect(daily.oldestClaimAge!.latest!.value).toBe(2880);
    expect(oldest.valueText).toContain("min");

    const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));
    expect(markup).toContain('data-panel="queue-state-mix-day"');
    expect(markup).toContain('data-panel="queue-oldest-claim-age"');
    expect(markup).toContain("data-chart-svg");
    expect(markup).toContain("merge_health.lanes.oldest_claim_minutes");
  });

  it("before a week is recorded the panels keep the recording-since gap and draw no zero line", () => {
    const short = emptyAdminDaily("7d", NOW, "no_service_key");
    const charts = queueCharts(fixtureQueue("7d"), short);
    const oldest = charts.charts.find((chart) => chart.id === "queue-oldest-claim-age")!;
    const mix = charts.charts.find((chart) => chart.id === "queue-state-mix-day")!;
    expect(oldest.hasSeries).toBe(false);
    expect(oldest.series).toEqual([]);
    expect(oldest.emptyText).toContain("no series yet — recording since");
    expect(mix.hasSeries).toBe(false);
    expect(mix.series).toEqual([]);
    const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));
    expect(markup).toContain("no series yet — recording since");
  });
});

describe("the properties requests/day panel draws from admin_daily", () => {
  const daily = fixtureAdminDaily("7d");

  it("renders six property series from the shared events reader", () => {
    const charts = propertiesCharts(fixturePropertyPerformance(), daily);
    const requests = charts.charts.find((chart) => chart.id === "properties-requests-day")!;
    expect(requests.hasSeries).toBe(true);
    expect(requests.kind).toBe("stacked-bars");
    expect(requests.window).toBe("7d");
    expect(requests.source).toBe(ADMIN_DAILY_READERS.propertyTraffic.reader);
    expect(requests.series).toHaveLength(6);
    expect(requests.series.every((line) => line.points.length === 7)).toBe(true);
    expect(requests.series.map((line) => line.key)).toEqual([
      `${PROPERTY_TRAFFIC_PREFIX}402board.com`,
      `${PROPERTY_TRAFFIC_PREFIX}paystage.xyz`,
      `${PROPERTY_TRAFFIC_PREFIX}vouchguard.app`,
      `${PROPERTY_TRAFFIC_PREFIX}intel402.xyz`,
      `${PROPERTY_TRAFFIC_PREFIX}the402pump.fun`,
      `${PROPERTY_TRAFFIC_PREFIX}mint402.xyz`,
    ]);
    expect(requests.latestRaw).toBe(
      daily.propertyTraffic.reduce((sum, series) => sum + (series.latest?.value ?? 0), 0),
    );
    expect(requests.valueRaw).toBe(
      daily.propertyTraffic.reduce((sum, series) => sum + series.points.reduce((s, point) => s + point.value, 0), 0),
    );
    expect(requests.valueRaw).not.toBe(requests.latestRaw);
    const markup = renderToStaticMarkup(createElement(ChartsTab, { charts }));
    expect(markup).toContain('data-panel="properties-requests-day"');
    expect(markup).toContain("data-chart-svg");
  });

  it("without the rollup the requests panel stays a labelled gap", () => {
    const charts = propertiesCharts(fixturePropertyPerformance(), emptyAdminDaily("7d", NOW, "no_service_key"));
    const requests = charts.charts.find((chart) => chart.id === "properties-requests-day")!;
    expect(requests.hasSeries).toBe(false);
    expect(requests.emptyText).toContain("no series yet — recording since");
    const deploys = charts.charts.find((chart) => chart.id === "properties-deploys-day")!;
    expect(deploys.hasSeries).toBe(false);
    expect(deploys.note).toContain("deploy ledger is not reachable");
  });
});

describe("the tool→property mapping agrees with the admin_daily rollup", () => {
  it("attributes every observed hosted tool to paystage.xyz and each property prefix to its domain", () => {
    for (const tool of ["evaluate_mcp_payment", "evaluate_outstanding_auths", "nz_entity", "screen", "view", "paid/evaluate_mcp_payment", "x402_guard"]) {
      expect(propertyOfTool(tool), tool).toBe("paystage.xyz");
    }
    expect(propertyOfTool("intel402.seller")).toBe("intel402.xyz");
    expect(propertyOfTool("vouchguard.pass")).toBe("vouchguard.app");
    expect(propertyOfTool("board.leaderboard")).toBe("402board.com");
    expect(propertyOfTool("the402pump.arena")).toBe("the402pump.fun");
    expect(propertyOfTool("mint.register")).toBe("mint402.xyz");
    expect(propertyOfTool("a-future-tool")).toBe("paystage.xyz");
    expect(propertyOfTool(null)).toBe("unknown");
  });
});
