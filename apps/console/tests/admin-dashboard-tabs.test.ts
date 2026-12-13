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
import { CompetitorsView } from "@/components/admin/tabs/CompetitorsTab";
import { SignedOutTab, SIGNED_OUT_TABS } from "@/components/admin/tabs/SignedOutTab";
import { NowTab } from "@/components/admin/NowTab";
import { buildMarket } from "@/lib/admin-market";
import { summariseMoney, type MoneyData } from "@/lib/admin-money";
import { buildResearch, type ResearchData } from "@/lib/admin-research";
import type { QueueData } from "@/lib/admin-queue";
import type { ChangeRow } from "@/lib/competitors";
import type { CompetitorsData } from "@/lib/competitors-read";
import type { MachineData } from "@/lib/admin-machine";
import type { Seed } from "@/lib/seeds";
import { TABS } from "@/lib/tabs";

/**
 * The five new tabs' contract, as four tests:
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
      p50Merge: { minutes: 41, hour: "2026-12-13T16:00:00.000Z" },
      p50Sample: 48,
    },
    backlog: {
      state: "ok",
      n: 15,
      openByGate: [{ key: "money", count: 2 }],
      oldestByGate: [{ gate: "money", id: 1001, title: "a row that moves money" }],
      claimable: [{ id: 1001, title: "a row that moves money", gate: "money", claimed_by: null, lease_expires_at: null }],
      claimableN: 9,
    },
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
    scheduler: { state: "ok", newestHour: "2026-12-13T17:00:00.000Z", generatedAt: "2026-12-13T17:56:00.000Z", sessionCount: 3 },
    ...overrides,
  };
}

function seed(overrides: Partial<Seed> = {}): Seed {
  return {
    id: "R160",
    lever: "R",
    question: "does the gateway serve a priced challenge?",
    settled_by: "one probe",
    feeds: null,
    status: "answered",
    promoted_to: null,
    produced_rows: ["#1101"],
    rejected_reason: null,
    source: null,
    created_at: "2026-12-10T00:00:00.000Z",
    updated_at: "2026-12-12T00:00:00.000Z",
    ...overrides,
  };
}

const researchData = (seeds: Seed[]): ResearchData => buildResearch({ state: "ok", seeds }, "7d", NOW);

function moneyData(rows = [{ ts: "2026-12-13T12:00:00.000Z", amountUsdc: 0.002, payer: "0xabc", network: "eip155:8453", txHash: "0xdef", source: "real" }]): MoneyData {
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
  ["research", () => createElement(ResearchView, { data: researchData([seed()]) })],
  ["market", () => createElement(MarketView, { data: buildMarket(NOW) })],
  ["money", () => createElement(MoneyView, { data: moneyData() })],
  ["competitors", () => createElement(CompetitorsView, { data: competitorsData() })],
] as const;

describe("signed out, a tab draws names and no figures", () => {
  it("covers all six tabs and none of them carries a figure or an as-of", () => {
    expect(SIGNED_OUT_TABS).toEqual(["queue", "machine", "research", "market", "money", "competitors"]);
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
        p50Merge: null,
        p50Sample: null,
      },
      backlog: { state: "no_service_key", n: null, openByGate: [], oldestByGate: [], claimable: [], claimableN: null },
    });
    const markup = renderToStaticMarkup(createElement(QueueView, { data }));
    expect(markup).toContain("LOOP_API_URL");
    expect(markup).toContain("needs a service key");
    expect(markup).toContain("data-absence");
    expect(markup).not.toContain('data-value="0"');
  });

  it("research: an empty seed table is words, not zero subjects opened and closed", () => {
    const markup = renderToStaticMarkup(createElement(ResearchView, { data: researchData([]) }));
    expect(markup).toContain("no subjects in the research seed table");
    expect(markup).toContain("no subject was opened in this window");
    expect(markup).toContain("no subject was closed in this window");
    expect(markup).not.toContain('data-value="0"');
  });

  it("money: an empty window says so, and an unread table says not instrumented", () => {
    const empty = renderToStaticMarkup(createElement(MoneyView, { data: moneyData([]) }));
    expect(empty).toContain("no settlements in this window");
    expect(empty).not.toContain('data-value="0"');

    const failed = summariseMoney(
      { state: "no_service_key", n: null, asOf: null, settlements: [], truncated: false, payersMissing: null },
      "7d",
      NOW,
    );
    const unread = renderToStaticMarkup(createElement(MoneyView, { data: failed }));
    expect(unread).toContain("not instrumented");
    expect(unread).not.toContain('data-value="0"');
  });

  it("machine: a rate-limited CI read and an unconfigured scheduler are named, never counted as zero", () => {
    const data = machineData({
      ci: { state: "rate_limited", token: false, note: "the unauthenticated GitHub allowance is exhausted" },
      canary: { version: null, publishedAt: null, state: "no_canary_tag" },
      scheduler: { state: "not_configured", newestHour: null, generatedAt: null, sessionCount: null },
    });
    const markup = renderToStaticMarkup(createElement(MachineView, { data }));
    expect(markup).toContain("GitHub allowance is exhausted");
    expect(markup).toContain("no `canary` dist-tag");
    expect(markup).toContain("LOOP_API_URL");
    expect(markup).not.toContain('data-value="0"');
  });
});

describe("the placeholder is gone", () => {
  it("the shell does not reference TabPlaceholder and every tab is wired", () => {
    const page = readFileSync(new URL("../src/app/(admin)/dashboard/page.tsx", import.meta.url), "utf8");
    expect(page).not.toContain("TabPlaceholder");
    for (const tab of ["NowTab", "QueueTab", "MachineTab", "ResearchTab", "MarketTab", "MoneyTab", "CompetitorsTab"]) {
      expect(page, `${tab} is not wired`).toContain(tab);
    }
    expect(TABS).toHaveLength(7);
  });
});

describe("the Now tab's KPI cards also state as-of, window and n", () => {
  it("every KPI figure sits on an article carrying all three fields", async () => {
    // No Supabase or loop API is configured in the test environment, so readOverview returns the
    // explicit-failure states: every KPI value is null and n/as-of render as "unknown" — which is
    // exactly the honest shape this test pins. It proves the attributes exist even when unread.
    const markup = renderToStaticMarkup(await NowTab({ window: "7d" }));
    const chunks = markup.split(/<article\b/).slice(1);
    const withFigures = chunks.filter((chunk) => chunk.includes("data-figure"));
    expect(withFigures.length).toBe(4);
    for (const chunk of withFigures) {
      expect(chunk).toMatch(/data-panel="[^"]+"/);
      expect(chunk).toMatch(/data-as-of="[^"]+"/);
      expect(chunk).toMatch(/data-window="7d"/);
      expect(chunk).toMatch(/data-n="[^"]+"/);
    }
    expect(markup).not.toMatch(/>KPI</);
  });
});
