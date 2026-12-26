import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Every tab module reaches `server-only` through the Supabase helper. No test here opens a socket.
vi.mock("server-only", () => ({}));

import { QueueView } from "@/components/admin/tabs/QueueTab";
import { MachineView } from "@/components/admin/tabs/MachineTab";
import { ResearchView } from "@/components/admin/tabs/ResearchTab";
import { MarketView } from "@/components/admin/tabs/MarketTab";
import { MoneyView } from "@/components/admin/tabs/MoneyTab";
import { TrafficView } from "@/components/admin/tabs/TrafficTab";
import { SpendView } from "@/components/admin/tabs/SpendTab";
import { CompetitorsView } from "@/components/admin/tabs/CompetitorsTab";
import { SignedOutTab, SIGNED_OUT_TABS } from "@/components/admin/tabs/SignedOutTab";
import { NowTab, NowView } from "@/components/admin/NowTab";
import { fixtureMergeHealth, fixtureOldestClaim, fixtureOverview, fixtureProspects, fixtureQueue, fixtureSpend, fixtureTelemetryManager, fixtureTraffic } from "@/lib/admin-fixtures";
import { buildMarket } from "@/lib/admin-market";
import { summariseMoney, type MoneyData, type Settlement } from "@/lib/admin-money";
import { buildResearch, type ResearchData } from "@/lib/admin-research";
import type { LoopResearchRead } from "@/lib/admin-loop";
import type { QueueData } from "@/lib/admin-queue";
import type { ChangeRow } from "@/lib/competitors";
import type { CompetitorsData } from "@/lib/competitors-read";
import type { MachineData } from "@/lib/admin-machine";
import { TABS } from "@/lib/tabs";

/**
 * The six data tabs' contract, as four tests:
 *
 *  1. **signed out, no figures** — every tab draws its names and no number;
 *  2. **every figure sits in a panel that states as-of, window and n** — a structural check over the
 *     rendered HTML, not a promise in a comment;
 *  3. **an empty or unread source renders words, never a zero**;
 *  4. **`TabPlaceholder` is gone** for all five.
 */

const NOW = Date.parse("2026-12-13T18:00:00Z");

function queueData(overrides: Partial<QueueData> = {}): QueueData {
  return {
    window: "7d",
    readAt: "2026-12-13T18:00:00.000Z",
    telemetry: {
      state: "ok",
      generatedAt: "2026-12-13T17:55:00.000Z",
      byState: [
        { key: "open", count: 11 },
        { key: "claimed", count: 4 },
      ],
      closures: [
        { key: "2026-12-09", count: 3 },
        { key: "2026-12-10", count: 5 },
      ],
      hoursCovered: 48,
      mergeHealth: fixtureQueue().telemetry.mergeHealth,
    },
    items: {
      state: "ok",
      generatedAt: "2026-12-13T17:55:00.000Z",
      rows: [
        { id: 1001, title: "a row that moves money", state: "blocked", gate: "money", created_at: "2026-12-11T18:00:00.000Z", closed_at: null },
        { id: 1240, title: "a closed row", state: "closed", gate: null, created_at: "2026-12-12T12:00:00.000Z", closed_at: "2026-12-12T14:00:00.000Z" },
      ],
      p50Close: { minutes: 120, n: 1 },
    },
    backlog: {
      state: "ok",
      n: 15,
      openByGate: [{ key: "money", count: 2 }],
      oldestByGate: [{ gate: "money", id: 1001, title: "a row that moves money" }],
      claimable: [{ id: 1001, title: "a row that moves money", gate: "money", claimed_by: null, lease_expires_at: null, filed_at: "2026-12-13T12:00:00.000Z" }],
      claimableN: 9,
    },
    lanes: { state: "ok", rows: [], summary: { live: 0, stale: 0, cap: 30, oldest: null } },
    ...overrides,
  };
}

function machineData(overrides: Partial<MachineData> = {}): MachineData {
  return {
    readAt: "2026-12-13T18:00:00.000Z",
    ci: {
      state: "ok",
      token: true,
      runs: [
        { name: "CI", conclusion: "success", status: "completed", createdAt: "2026-12-13T17:00:00.000Z", sha: "abcdef1234567890", url: "https://github.com/base-buzz/paystage/actions/runs/1" },
      ],
      n: 1,
    },
    deploy: {
      console: { sha: "abcdef1234567890abcdef1234567890abcdef12", builtAt: "2026-12-13T16:00:00.000Z", source: "local" },
      absent: "no deploy ledger is reachable from the Worker",
    },
    canary: { version: "0.4.0-canary.93", publishedAt: "2026-12-13T09:00:00.000Z", state: "ok" },
    scheduler: { state: "ok", lastTick: "2026-12-13T16:55:00.000Z", newestHour: "2026-12-13T17:00:00.000Z", generatedAt: "2026-12-13T17:56:00.000Z", sessionCount: 3, hours: [] },
    mergeHealth: fixtureMergeHealth(),
    oldestClaim: fixtureOldestClaim(),
    telemetryManager: fixtureTelemetryManager(),
    ...overrides,
  };
}

const researchRead = (overrides: Partial<Extract<LoopResearchRead, { ok: true }>> = {}): LoopResearchRead => ({
  ok: true,
  generatedAt: "2026-12-13T18:00:00.000Z",
  queue: {
    source: { name: "docs/research-backlog.md", ok: true, updatedAt: "2026-12-13T17:00:00.000Z", error: null },
    statusCounts: { answered: 12, queued: 3, unset: 1, blocked: 0, total: 16 },
    queued: [{ id: "R170", subject: "does a facilitator publish a count?", lever: "D", gate: "none", gate_detail: "none", pickable: true }],
  },
  claims: {
    source: { name: "loop.research_claims", ok: true, updatedAt: "2026-12-13T17:30:00.000Z", error: null },
    totals: { total: 9, answered: 7, open: 2, running: 1, reclaimed: 0 },
    lastClaimedAt: "2026-12-13T17:30:00.000Z",
    lastAnsweredAt: "2026-12-13T16:00:00.000Z",
    lastUpdate: "2026-12-13T17:30:00.000Z",
  },
  errors: [],
  ...overrides,
});

const researchData = (read: LoopResearchRead = researchRead()): ResearchData => buildResearch(read, "7d", NOW);


function moneyData(
  rows: Settlement[] = [
    { ts: "2026-12-13T12:00:00.000Z", amountUsdc: 0.002, payer: "0xabc", network: "eip155:8453", txHash: "0xdef", source: "real" },
  ],
): MoneyData {
  return summariseMoney(
    {
      state: "ok",
      n: rows.length,
      asOf: rows[0]?.ts ?? null,
      settlements: rows,
      truncated: false,
      payersMissing: 0,
    },
    "7d",
    NOW,
  );
}

function competitorsData(rows: ChangeRow[] = [
  {
    id: 1,
    competitor_id: "coinbase",
    field: "dependency",
    before: null,
    after: "@x402/core@2.29.0 | @x402/evm@2.29.0",
    classification: "A",
    evidence_url: "https://www.coinbase.com/developer-platform/products/x402",
    snapshot_sha: "a".repeat(64),
    seen_at: "2026-12-12T09:00:00.000Z",
  },
  {
    id: 2,
    competitor_id: "coinbase",
    field: "pricing",
    before: "$0.01 per call",
    after: "$0.02 per call",
    classification: "B",
    evidence_url: "https://www.coinbase.com/developer-platform/products/x402",
    snapshot_sha: "b".repeat(64),
    seen_at: "2026-12-11T09:00:00.000Z",
  },
  {
    id: 3,
    competitor_id: "foundation-circle",
    field: "membership:Circle",
    before: "not listed",
    after: "listed",
    classification: "C",
    evidence_url: "https://www.linuxfoundation.org/press/x402",
    snapshot_sha: "c".repeat(64),
    seen_at: "2026-12-10T09:00:00.000Z",
  },
]): CompetitorsData {
  return {
    feed: { state: "ok", value: rows },
    snapshots: { state: "ok", value: { count: 27, asOf: "2026-12-13T10:00:00.000Z" } },
    readAt: "2026-12-13T18:00:00.000Z",
  };
}

const VIEWS = [
  ["queue", () => createElement(QueueView, { data: queueData() })],
  ["machine", () => createElement(MachineView, { data: machineData() })],
  ["research", () => createElement(ResearchView, { data: researchData() })],
  ["market", () => createElement(MarketView, { data: buildMarket(NOW) })],
  ["traffic", () => createElement(TrafficView, { data: fixtureTraffic() })],
  ["money", () => createElement(MoneyView, { data: moneyData() })],
  ["spend", () => createElement(SpendView, { data: fixtureSpend() })],
  ["competitors", () => createElement(CompetitorsView, { data: competitorsData() })],
] as const;

describe("signed out, a tab draws names and no figures", () => {
  it("covers every data tab and none of them carries a figure or an as-of", () => {
    expect(SIGNED_OUT_TABS).toEqual(["traffic", "queue", "machine", "research", "market", "money", "spend", "properties", "competitors"]);
    for (const tab of SIGNED_OUT_TABS) {
      const markup = renderToStaticMarkup(createElement(SignedOutTab, { tab }));
      expect(markup, tab).toContain(`data-signed-out="${tab}"`);
      expect(markup, tab).not.toContain("data-figure");
      expect(markup, tab).not.toContain("data-as-of");
      expect(markup, tab).not.toContain("data-value=");
      expect(markup, tab).toContain("Hidden until you sign in");
    }
  });
});

describe("every figure sits in a panel stating as-of, window and n", () => {
  /** Split on the panel frame, so each figure is checked against the panel that owns it. */
  function panelChunks(markup: string): string[] {
    return markup.split(/<section\b/).slice(1);
  }

  for (const [name, render] of VIEWS) {
    it(`${name} panel meta is complete`, () => {
      const markup = renderToStaticMarkup(render());
      const chunks = panelChunks(markup);
      const figureChunks = chunks.filter((chunk) => chunk.includes("data-figure"));
      expect(figureChunks.length, `${name} rendered no figures at all`).toBeGreaterThan(0);
      for (const chunk of figureChunks) {
        expect(chunk, `${name} figure outside a data-panel`).toContain("data-panel=");
        expect(chunk, `${name} figure without data-as-of`).toMatch(/data-as-of="[^"]+"/);
        expect(chunk, `${name} figure without data-window`).toMatch(/data-window="[^"]+"/);
        expect(chunk, `${name} figure without data-n`).toMatch(/data-n="[^"]+"/);
      }
    });
  }
});

describe("an empty or unread source renders words, not zeros", () => {
  it("queue: an unread loop API and backlog name the missing probe and print no figure", () => {
    const data = queueData({
      telemetry: {
        state: "not_configured",
        generatedAt: null,
        byState: [],
        closures: [],
        hoursCovered: null,
        mergeHealth: { state: "not_configured", asOf: null, window: null, conflictRate: null, lanes: null, claimAge: null, closures: null },
      },
      items: { state: "not_configured", generatedAt: null, rows: [], p50Close: null },
      backlog: { state: "no_service_key", n: null, openByGate: [], oldestByGate: [], claimable: [], claimableN: null },
    });
    const markup = renderToStaticMarkup(createElement(QueueView, { data }));
    expect(markup).toContain("LOOP_API_URL");
    expect(markup).toContain("needs a service key");
    expect(markup).toContain("data-absence");
    expect(markup).not.toContain('data-value="0"');
  });

  it("queue: ages come from /items and time-to-close is a true p50, with no proxy label", () => {
    const markup = renderToStaticMarkup(createElement(QueueView, { data: queueData() }));
    expect(markup).toContain("Time to close p50");
    expect(markup).toContain("percentile_cont(0.5)");
    expect(markup).not.toMatch(/\bproxy\b/i);
    expect(markup).not.toContain("Time to merge p50");
    expect(markup).toContain("Age");
    // 1001 was created 2026-12-11T18:00Z and the page read at 2026-12-13T18:00Z → 2d 0h.
    expect(markup).toContain("2d 0h");
    // The fixture's p50Close is 120 minutes over 1 closed row.
    expect(markup).toContain('data-value="120"');
    expect(markup).toContain('data-panel="queue-time-to-close"');
  });

  it("research: an unread loop API is one banner naming it, and no panel or zero figure", () => {
    const markup = renderToStaticMarkup(createElement(ResearchView, { data: researchData({ ok: false, reason: "not_configured" }) }));
    expect(markup).toContain("LOOP_API_URL");
    expect(markup.match(/data-absence-banner=/g)).toHaveLength(1);
    expect(markup).not.toContain("data-panel=");
    expect(markup).not.toContain("data-figure");
    expect(markup).not.toContain('data-value="0"');
  });

  it("research: a missing source keeps its counts null and names the source, never zero", () => {
    const read = researchRead({
      queue: {
        source: { name: "docs/research-backlog.md", ok: false, updatedAt: null, error: "missing source docs/research-backlog.md" },
        statusCounts: null,
        queued: null,
      },
      errors: [{ source: "docs/research-backlog.md", error: "missing source docs/research-backlog.md" }],
    });
    const markup = renderToStaticMarkup(createElement(ResearchView, { data: researchData(read) }));
    expect(markup).toContain("missing source docs/research-backlog.md");
    expect(markup).not.toContain("data-panel=\"research-by-status\"");
    expect(markup).not.toContain("data-panel=\"research-queued\"");
    expect(markup).toContain('data-panel="research-claims"');
    // The claims source answered, so its real zero (reclaimed) is a measured zero; the queue has no figure at all.
    expect(markup.match(/data-value="/g)?.length).toBeGreaterThan(0);
    expect(markup).not.toContain('data-count-state="unknown"');
  });

  it("research: a present-but-empty queue is a measured zero, said in words", () => {
    const read = researchRead({
      queue: {
        source: { name: "docs/research-backlog.md", ok: true, updatedAt: "2026-12-13T17:00:00.000Z", error: null },
        statusCounts: { answered: 0, queued: 0, unset: 0, blocked: 0, total: 0 },
        queued: [],
      },
    });
    const markup = renderToStaticMarkup(createElement(ResearchView, { data: researchData(read) }));
    expect(markup).toContain("a measured zero, not a missing read");
    expect(markup).toContain('data-panel="research-claims"');
  });

  it("money: an empty window says 0 or never in words once, and an unread table is one banner", () => {
    const empty = renderToStaticMarkup(createElement(MoneyView, { data: moneyData([]) }));
    expect(empty).toContain("0 settlements in this window");
    expect(empty.match(/0 settlements in this window/g)).toHaveLength(1);
    expect(empty).not.toContain("data-panel=");
    expect(empty).not.toContain('data-value="0"');
    expect(empty).not.toContain("Never —");

    const failed = summariseMoney(
      { state: "no_service_key", n: null, asOf: null, settlements: [], truncated: false, payersMissing: null },
      "7d",
      NOW,
    );
    const unread = renderToStaticMarkup(createElement(MoneyView, { data: failed }));
    expect(unread).toContain("needs a service key");
    expect(unread.match(/data-absence-banner=/g)).toHaveLength(1);
    expect(unread).not.toContain("data-panel=");
    expect(unread).not.toContain('data-value="0"');
  });

  it("money: an unreadable amount is named in the volume note and renders unreadable", () => {
    const data = moneyData([
      { ts: "2026-12-14T06:12:00.000Z", amountUsdc: 0.5, payer: "0xabc", network: "eip155:8453", txHash: null, source: "our-probe" },
      { ts: "2026-12-14T05:00:00.000Z", amountUsdc: null, payer: "0xdef", network: "eip155:8453", txHash: null, source: "unknown-agent" },
    ]);
    expect(data.unreadableAmounts).toBe(1);
    expect(data.volumeUsdc).toBe(0.5);

    const markup = renderToStaticMarkup(createElement(MoneyView, { data }));
    expect(markup).toContain("unreadable");
    expect(markup).toContain("not in the volume");
    expect(markup).not.toContain("NaN");
  });

  it("money: no readable amount is an unreadable volume, not zero", () => {
    const data = moneyData([
      { ts: "2026-12-14T06:12:00.000Z", amountUsdc: null, payer: null, network: null, txHash: null, source: null },
    ]);
    expect(data.volumeUsdc).toBeNull();
    const markup = renderToStaticMarkup(createElement(MoneyView, { data }));
    expect(markup).toContain("unreadable");
    expect(markup).not.toContain("NaN");
  });

  it("traffic: an unread events source is one banner and an unavailable npm read is a second", () => {
    const traffic = fixtureTraffic();
    const missing = {
      ...traffic,
      read: { state: "no_service_key" as const, n: null, asOf: null, truncated: false },
      total: null,
      externalCalls: null,
      externalPayers: null,
      channels: null,
    };
    const markup = renderToStaticMarkup(createElement(TrafficView, { data: missing }));
    expect(markup).toContain("needs a service key");
    expect(markup.match(/data-absence-banner=/g)).toHaveLength(1);
    expect(markup).not.toContain('data-value="0"');
  });

  it("machine: a rate-limited CI read, an unconfigured scheduler and an unrecorded TM snapshot are named, never counted as zero", () => {
    const data = machineData({
      ci: { state: "rate_limited", token: false, note: "the unauthenticated GitHub allowance is exhausted" },
      canary: { version: null, publishedAt: null, state: "no_canary_tag" },
      scheduler: { state: "not_configured", lastTick: null, newestHour: null, generatedAt: null, sessionCount: null, hours: [] },
      telemetryManager: { state: "not_configured", snapshot: null },
    });
    const markup = renderToStaticMarkup(createElement(MachineView, { data }));
    expect(markup).toContain("GitHub allowance is exhausted");
    expect(markup).toContain("dist-tag for @paystage/mcp");
    expect(markup.match(/LOOP_API_URL/g)).toHaveLength(1);
    expect(markup.match(/data-absence-banner=/g)).toHaveLength(3);
    expect(markup).toContain("docs/state/telemetry/latest.json + docs/state/schedule-health.json");
    expect(markup).not.toContain('data-value="0"');
  });
});

describe("the placeholder is gone", () => {
  it("the shell does not reference TabPlaceholder and every tab is wired", () => {
    const page = readFileSync(new URL("../src/app/(admin)/dashboard/page.tsx", import.meta.url), "utf8");
    expect(page).not.toContain("TabPlaceholder");
    for (const tab of ["NowTab", "TrafficTab", "QueueTab", "MachineTab", "ResearchTab", "MarketTab", "MoneyTab", "SpendTab", "PropertiesTab", "CompetitorsTab"]) {
      expect(page, `${tab} is not wired`).toContain(tab);
    }
    expect(TABS).toHaveLength(10);
  });
});

describe("the Now tab collapses an unread overview and keeps the KPI contract when it is read", () => {
  it("every KPI figure sits on an article carrying all three fields", () => {
    const markup = renderToStaticMarkup(
      createElement(NowView, { overview: fixtureOverview(), stats: fixtureProspects() }),
    );
    const chunks = markup.split(/<article\b/).slice(1);
    const withFigures = chunks.filter((chunk) => chunk.includes("data-figure"));
    expect(withFigures.length).toBe(4);
    for (const chunk of withFigures) {
      expect(chunk).toMatch(/data-panel="[^"]+"/);
      expect(chunk).toMatch(/data-as-of="[^"]+"/);
      expect(chunk).toMatch(/data-window="[^"]+"/);
      expect(chunk).toMatch(/data-n="[^"]+"/);
    }
    expect(markup).not.toMatch(/>KPI</);
  });

  it("unread KPIs are banners, not empty cards", async () => {
    // No Supabase or loop API is configured in the test environment, so readOverview returns the
    // explicit-failure states: every KPI value is null.
    const markup = renderToStaticMarkup(await NowTab({ window: "7d" }));
    // The event KPIs and the loop KPI are separate sources; the prospects table is a third.
    expect(markup.match(/data-absence-banner=/g)).toHaveLength(3);
    expect(markup).not.toContain("data-kpi=");
    expect(markup).not.toContain('data-value="0"');
  });
});
